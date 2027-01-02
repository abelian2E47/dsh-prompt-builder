/**
 * dsh-prompt-manager — Host half.
 *
 * Observes and adjusts the officially assembled system prompt through the
 * `system-prompt/assemble` waterfall, projects the native PTC SDK declaration
 * maps, applies preset skill-catalog overrides, and serves an owner-only
 * settings API. It does not unload tools, change permissions/approval rules,
 * edit session logs, or call a model.
 */
import { observeAssembly, projectNative } from './native.js';
import { orderSections, sortByTokens } from './order.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  CUSTOM_SECTION, ORIGINAL_ID, STATE_VERSION, defaultState, defaultPresets, parseImport, resolvePreset, sectionEdit, storage,
  toolSelection, validate,
} from './state.js';
import { describeTools, parseSdk, projectSdk } from './sdk.js';
import { clearTokenCache, countTokens, tokenizerInfo } from './tokens.js';
import { describeSkillCatalog, rawSkillSnapshot, wrapSkillService } from './skills.js';
import {
  contextSource, hasTemplateVariables, lockReason, renderPromptLikeOfficial,
  renderText, scopeInfo, sectionSource, toolSource, variableSummary,
} from './sources.js';

export const CUSTOM = CUSTOM_SECTION;
export const name = 'dsh-prompt-manager';
export const inject = ['systemPrompt'];
export const API_PATH = '/api/dsh-prompt-manager';

/** Private marker for a no-session inspection assembly (bypasses normal transform). */
const INSPECT = Symbol('dsh-prompt-manager.inspect');

const MAX_VIEWS = 8;
const MAX_PROMPT_STORE = 2_000_000;
const MAX_SECTION_STORE = 1_000_000;
const MAX_SDK_PREVIEW_STORE = 4_000_000;
const MAX_BODY = 1_500_000;

const response = (status, payload) => new Response(JSON.stringify(payload), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

function clip(text, max) {
  const value = typeof text === 'string' ? text : '';
  if (value.length <= max) return { text: value, truncated: false };
  return { text: value.slice(0, max), truncated: true };
}

function makeStore(ctx) {
  const profile = ctx.get('profileContext');
  const dir = typeof profile?.dir === 'string' && profile.dir.length > 0
    ? profile.dir
    : join(homedir(), '.dsh');
  return storage(join(dir, 'dsh-prompt-manager.json'));
}

function needsCustomSection(state) {
  return state.presets.some(preset => typeof preset.prompt === 'string' && preset.prompt.length > 0);
}

function createViewStore() {
  const map = new Map();
  let lastTime = 0;
  const nextTime = () => {
    const now = Date.now();
    lastTime = Math.max(now, lastTime + 1);
    return lastTime;
  };
  return {
    put(record) {
      map.delete(record.key);
      map.set(record.key, record);
      while (map.size > MAX_VIEWS) map.delete(map.keys().next().value);
    },
    get(key) {
      if (key) return map.get(key);
      let latest;
      for (const record of map.values()) if (latest === undefined || record.time > latest.time) latest = record;
      return latest;
    },
    index() {
      return [...map.values()].sort((a, b) => b.time - a.time).map(record => ({
        key: record.key,
        time: record.time,
        label: record.scope.label,
        scopeKind: record.scope.scopeKind,
        sessionId: record.scope.sessionId,
        agentId: record.scope.agentId,
        presetId: record.preset.id,
        presetName: record.preset.name,
        presetSource: record.presetSource,
        mode: record.mode,
        beforeTokens: record.totals.beforeTokens,
        afterTokens: record.totals.afterTokens,
        sdkBeforeTokens: record.totals.sdkBeforeTokens,
        sdkAfterTokens: record.totals.sdkAfterTokens,
      }));
    },
    clear() { map.clear(); },
    nextTime,
  };
}

function listLiveSessions(ctx) {
  try {
    const sessions = ctx.get('sessions')?.list?.();
    if (!Array.isArray(sessions)) return [];
    return sessions.slice(0, 100).map(session => ({
      id: String(session?.id ?? ''),
      key: `session:${String(session?.id ?? '')}`,
      presetId: typeof session?.header?.agentPreset === 'string' ? session.header.agentPreset : null,
    })).filter(item => item.id.length > 0);
  } catch {
    return [];
  }
}

/**
 * Read only the committed system nodes of one Session (never the conversation
 * log or stored history) to describe what the official admission will compare
 * against. Uses public Session APIs; unavailable/failed reads stay unknown.
 */
async function readCommittedSections(session) {
  if (!session || !session.surface || !Array.isArray(session.surface.systemNodes) || typeof session.readEvents !== 'function') {
    return { available: false, reason: '未提供可读的会话对象。', sections: [], systemNodeCount: 0 };
  }
  const nodes = session.surface.systemNodes.slice(-64);
  const sections = new Map();
  let unknownFormat = false;
  let systemNodeCount = 0;
  let incrementalContent = false;
  try {
    for (const node of nodes) {
      if (!node || typeof node.seq !== 'number') continue;
      systemNodeCount++;
      const events = await session.readEvents(node.seq, node.seq + 1);
      const event = Array.isArray(events) ? events[0] : undefined;
      if (!event || event.type !== 'system/message') continue;
      const message = event.data?.message;
      const source = message?.source;
      if (!source || !Array.isArray(source.sections)) {
        // Older/whole-prompt messages carry no attributed section records.
        unknownFormat = true;
        continue;
      }
      if (source.reset === true) sections.clear();
      const content = Array.isArray(message.content) ? message.content : [];
      for (const record of source.sections) {
        if (!record || typeof record.name !== 'string') continue;
        if (record.state === 'retired') { sections.delete(record.name); continue; }
        const block = content[record.contentIndex];
        const text = block && block.type === 'text' && typeof block.text === 'string' ? block.text : '';
        sections.set(record.name, {
          name: record.name,
          order: typeof record.order === 'number' ? record.order : null,
          text,
          tokens: countTokens(text),
        });
      }
      if (systemNodeCount > 1 && content.some(block => block && block.type === 'text' && typeof block.text === 'string' && block.text.length > 0)) {
        incrementalContent = true;
      }
    }
  } catch (error) {
    return {
      available: false,
      reason: `读取已提交系统状态失败：${error?.message ?? String(error)}`,
      sections: [],
      systemNodeCount,
    };
  }
  return {
    available: true,
    partial: unknownFormat || session.surface.systemNodes.length > 64,
    sections: [...sections.values()],
    systemNodeCount,
    incrementalContent,
  };
}

function analyzeHistory(committed, out, variables) {
  if (!committed.available) {
    return {
      available: false,
      reason: committed.reason ?? '无法读取已提交历史。',
      committedSections: [],
      updates: [],
      oldInstructionsRemain: false,
      systemNodeCount: committed.systemNodeCount ?? 0,
      incrementalContent: false,
      note: '未绑定可读会话或读取失败：无法检查该会话已提交的系统段；这里只代表本次组装结果。新会话直接使用当前文本。',
    };
  }
  const committedMap = new Map(committed.sections.map(section => [section.name, section]));
  const updates = [];
  for (const section of out.sections) {
    if (!section || typeof section.name !== 'string') continue;
    const previous = committedMap.get(section.name);
    if (section.retire === true) {
      if (previous !== undefined) {
        const notice = renderText(section, variables, `section "${section.name}"`).text;
        updates.push({
          name: section.name,
          action: 'retire',
          notice,
          oldTokens: previous.tokens,
          newTokens: 0,
          oldTextRemains: previous.text.length > 0,
        });
      }
      continue;
    }
    const planned = renderText(section, variables, `section "${section.name}"`).text;
    if (previous === undefined) {
      // First admission: nonempty text is new, empty text is skipped by admission.
      continue;
    }
    if (previous.text === planned && previous.order === section.order) continue;
    if (previous.text === planned) {
      // Order-only update: official admission adds no replacement notice.
      continue;
    }
    const replacement = typeof section.replacement === 'string' ? section.replacement.trim() : undefined;
    const notice = replacement !== undefined
      ? (replacement.length > 0 ? replacement : null)
      : (planned.length === 0
        ? `The earlier instructions from ${section.name} no longer apply.`
        : `The following replaces the earlier instructions from ${section.name}.`);
    updates.push({
      name: section.name,
      action: planned.length === 0 ? 'withdraw' : 'replace',
      notice,
      oldTokens: previous.tokens,
      newTokens: countTokens(planned),
      oldTextRemains: previous.text.length > 0,
    });
  }
  const oldInstructionsRemain = updates.some(update => update.oldTextRemains);
  let note;
  if (oldInstructionsRemain) {
    note = '官方 system-prompt 准入不会删除历史消息：下一轮会追加一条系统更新（撤回/替换通知 + 新文本或空文本），旧指令仍留在会话历史中并可被模型看到，直到压缩后的首次请求重建系统头。当前会话 Token 不会立即按新会话的幅度下降；新会话直接只含调整后的文本。';
  } else if (updates.length > 0) {
    note = '下一轮会追加系统更新（旧文本为空，不保留旧指令内容）。';
  } else if (committed.partial === true) {
    note = '部分历史系统消息格式无法辨识（旧格式或整段提示词）；无法完整确认历史撤销状态，请以新会话对照，且旧文本可能仍保留到压缩重建。';
  } else if (committed.incrementalContent) {
    note = '此会话已有增量系统消息；此前被替换/撤回的旧文本若尚未经压缩重建清除，仍可能留在历史中。';
  } else {
    note = '此会话已提交的系统段与本次组装一致，不会追加系统更新。';
  }
  return {
    available: true,
    partial: committed.partial === true,
    committedSections: committed.sections.map(section => ({
      name: section.name,
      order: section.order,
      tokens: section.tokens,
    })),
    updates,
    oldInstructionsRemain,
    systemNodeCount: committed.systemNodeCount,
    incrementalContent: committed.incrementalContent,
    note,
  };
}

const SNAPSHOT_SKILL_DESCRIPTION_MAX = 2000;

function snapshotSkills(skills) {
  if (!skills) return null;
  return {
    ...skills,
    entries: (skills.entries ?? []).map(entry => {
      const descriptionTruncated = typeof entry.description === 'string'
        && entry.description.length > SNAPSHOT_SKILL_DESCRIPTION_MAX;
      const effectiveDescriptionTruncated = typeof entry.effectiveDescription === 'string'
        && entry.effectiveDescription.length > SNAPSHOT_SKILL_DESCRIPTION_MAX;
      return {
        ...entry,
        description: descriptionTruncated
          ? `${entry.description.slice(0, SNAPSHOT_SKILL_DESCRIPTION_MAX)}…`
          : entry.description,
        effectiveDescription: effectiveDescriptionTruncated
          ? `${entry.effectiveDescription.slice(0, SNAPSHOT_SKILL_DESCRIPTION_MAX)}…`
          : entry.effectiveDescription,
        descriptionTruncated,
        effectiveDescriptionTruncated,
      };
    }),
  };
}

function snapshotMeta(record) {
  return {
    key: record.key,
    time: record.time,
    scope: record.scope,
    preset: { id: record.preset.id, name: record.preset.name },
    presetSource: record.presetSource,
    mode: record.mode,
    complete: record.complete,
    sdkStatus: record.sdk.status,
    sdkReason: record.sdk.reason,
    variables: record.variables,
    sections: record.sections.map(section => ({
      id: section.id,
      kind: section.kind,
      source: section.source,
      order: section.order,
      beforeTokens: section.beforeTokens,
      afterTokens: section.afterTokens,
      changed: section.changed,
      disabledByPreset: section.disabledByPreset,
      editedByPreset: section.editedByPreset,
      hasVariables: section.hasVariables,
      locked: section.locked,
      lockReason: section.lockReason,
      retired: section.retired,
      complete: section.complete,
      sdk: section.sdk,
      isCustom: section.isCustom,
      renderedErrorBefore: section.renderedErrorBefore,
      renderedErrorAfter: section.renderedErrorAfter,
      truncatedBefore: section.truncatedBefore,
      truncatedAfter: section.truncatedAfter,
    })),
    contexts: record.contexts.map(context => ({
      id: context.id,
      kind: 'context',
      source: context.source,
      order: context.order,
      beforeTokens: context.beforeTokens,
      afterTokens: context.afterTokens,
      locked: true,
      lockReason: context.lockReason,
      hasVariables: context.hasVariables,
      renderedError: context.renderedError,
      truncated: context.truncated,
    })),
    tools: record.tools,
    sdk: record.sdk.public,
    totals: record.totals,
    tokenizer: record.tokenizer,
    skills: snapshotSkills(record.skills),
    changes: record.changes,
    history: record.history,
    promptBefore: record.promptBefore ? {
      tokens: record.promptBefore.tokens,
      errors: record.promptBefore.errors,
      truncated: record.promptBefore.truncated,
    } : null,
    promptAfter: record.promptAfter ? {
      tokens: record.promptAfter.tokens,
      errors: record.promptAfter.errors,
      truncated: record.promptAfter.truncated,
    } : null,
    transformError: record.transformError,
  };
}

function buildChanges(input, out, variables) {
  const beforeMap = new Map((input.sections ?? []).filter(Boolean).map(section => [section.name, section]));
  const afterMap = new Map((out.sections ?? []).filter(Boolean).map(section => [section.name, section]));
  const names = [...new Set([...beforeMap.keys(), ...afterMap.keys()])];
  const ordered = names.map(id => ({ id, before: beforeMap.get(id), after: afterMap.get(id) }))
    .sort((a, b) => {
      const ao = a.before?.order ?? a.after?.order ?? 0;
      const bo = b.before?.order ?? b.after?.order ?? 0;
      return ao - bo || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
  const changes = [];
  for (const { id, before, after } of ordered) {
    const b = before ? renderText(before, variables, `section "${id}"`) : { text: '' };
    const a = after ? renderText(after, variables, `section "${id}"`) : { text: '' };
    let status = 'unchanged';
    if (!before) status = a.text.length > 0 ? 'added' : 'unchanged';
    else if (!after) status = b.text.length > 0 ? 'removed' : 'unchanged';
    else if (b.text !== a.text) status = a.text.length === 0 ? 'withdrawn' : b.text.length === 0 ? 'enabled' : 'changed';
    else if (before.order !== after.order) status = 'reordered';
    if (status === 'unchanged') continue;
    const beforeTokens = countTokens(b.text);
    const afterTokens = countTokens(a.text);
    changes.push({
      id,
      status,
      beforeTokens,
      afterTokens,
      deltaTokens: afterTokens - beforeTokens,
    });
  }
  return changes;
}

export function apply(ctx) {
  const store = makeStore(ctx);
  const views = createViewStore();
  const parseCache = new Map();

  let customDispose = null;

  // Skill summaries are a durable user-role catalog outside the system prompt
  // waterfall. Decorate the skill registry so each live session's catalog and
  // skill loading follow the preset resolved for that session.
  const skillRestorers = new Set();
  let skillService = null;
  const wrapSkill = service => {
    if (!service) return;
    if (!skillService) skillService = service;
    const restore = wrapSkillService(service, () => store.value);
    if (restore) skillRestorers.add(restore);
  };
  const releaseSkillHooks = () => {
    for (const restore of [...skillRestorers]) {
      try { restore(); } catch { /* the service may already be disposed */ }
    }
    skillRestorers.clear();
  };
  if (typeof ctx.inject === 'function') {
    ctx.inject(['skills'], skillCtx => {
      const service = skillCtx.skills ?? (typeof skillCtx.get === 'function' ? skillCtx.get('skills') : undefined);
      if (service) wrapSkill(service);
    });
    ctx.inject(['agentPresets', 'agents'], scopedCtx => {
      const presets = scopedCtx.agentPresets ?? (typeof scopedCtx.get === 'function' ? scopedCtx.get('agentPresets') : undefined);
      const agents = scopedCtx.agents ?? (typeof scopedCtx.get === 'function' ? scopedCtx.get('agents') : undefined);
      const wrapAgent = agent => {
        try {
          const service = presets?.serviceFor?.(agent, 'skills');
          if (service) wrapSkill(service);
        } catch { /* optional scoped registry */ }
      };
      try { for (const agent of agents?.list?.() ?? []) wrapAgent(agent); } catch { /* optional */ }
      if (typeof scopedCtx.on === 'function') scopedCtx.on('agent/created', ({ agent }) => wrapAgent(agent));
    });
    ctx.effect(() => releaseSkillHooks, 'prompt-manager: release skill preset hooks');
  }

  const getParsed = text => {
    let parsed = parseCache.get(text);
    if (parsed !== undefined) {
      parseCache.delete(text);
      parseCache.set(text, parsed);
      return parsed;
    }
    parsed = parseSdk(text);
    parseCache.set(text, parsed);
    if (parseCache.size > 8) parseCache.delete(parseCache.keys().next().value);
    return parsed;
  };

  const resolutionFor = context => {
    const scope = scopeInfo(context);
    const resolved = resolvePreset(store.value, scope.resolutionKey);
    return { scope, ...resolved };
  };

  const collectSkillCatalog = async (preset, context, options = {}) => {
    const unavailable = reason => ({
      available: false, reason, complete: false, descriptionMaxLength: 500, cwd: null,
      entries: [], count: 0, visibleCount: 0, catalogEntryTokens: 0, catalogTokens: 0,
      tokenizer: tokenizerInfo(),
    });
    const agent = options.skillScope ? null : context?.toolStep?.agent;
    let service = skillService;
    if (agent) {
      try {
        const presetsService = typeof ctx.get === 'function' ? ctx.get('agentPresets') : undefined;
        const scoped = presetsService?.serviceFor?.(agent, 'skills');
        if (scoped) service = scoped;
      } catch { /* fall back to the host registry */ }
    }
    if (!service && typeof ctx.get === 'function') service = ctx.get('skills');
    if (!service) return unavailable('当前组合未挂载 skill 注册表服务（ctx.skills）。');
    const snapshot = rawSkillSnapshot(service);
    if (!snapshot) return unavailable('skill 注册表没有可用的 snapshot 方法。');
    const workingDirectory = typeof ctx.get === 'function' ? ctx.get('workingDirectory') : undefined;
    const session = context?.session ?? agent?.session;
    let cwd;
    let host;
    let hostIsOnlyMachine = false;
    if (session && workingDirectory) {
      try {
        const hostInfo = workingDirectory.host?.(session);
        if (hostInfo) { cwd = hostInfo.cwd; host = hostInfo.id; }
        else cwd = workingDirectory.get?.(session);
        const policy = typeof ctx.get === 'function' ? ctx.get('execHostPolicy') : undefined;
        if (policy?.canSwitchHosts?.(session) === false) hostIsOnlyMachine = true;
      } catch { /* fall back to the default directory */ }
    }
    if (!cwd) cwd = workingDirectory?.defaultDirectory;
    if (!cwd) cwd = process.cwd();
    const scope = options.skillScope ?? agent;
    const lookup = { cwd, ...(scope ? { scope } : {}), ...(host ? { host, hostIsOnlyMachine } : {}) };
    try {
      const result = await snapshot(lookup);
      return { ...describeSkillCatalog(result?.skills, result?.complete, preset), cwd };
    } catch (error) {
      return unavailable(`读取 skill 目录失败：${error?.message ?? String(error)}`);
    }
  };

  const customOrder = (() => {
    try { return ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX') + 1; } catch { return 10201; }
  })();

  const syncCustomSection = () => {
    const want = needsCustomSection(store.value);
    if (want && customDispose === null) {
      customDispose = ctx.systemPrompt.section({
        name: CUSTOM_SECTION,
        order: customOrder,
        interpolate: false,
        text: context => {
          try {
            const { preset } = resolutionFor(context);
            return typeof preset.prompt === 'string' ? preset.prompt : '';
          } catch {
            return '';
          }
        },
      });
    } else if (!want && customDispose !== null) {
      const dispose = customDispose;
      customDispose = null;
      try { dispose(); } catch { /* the owning fiber may already be disposing */ }
    }
  };
  syncCustomSection();

  const transform = (input, context, presetOverride) => {
    const resolved = presetOverride
      ? { scope: scopeInfo(context), preset: presetOverride, source: 'draft', overrideId: null }
      : resolutionFor(context);
    const preset = resolved.preset;
    const complete = Array.isArray(input.sections) && input.sections.some(section => section && section.complete === true);
    const off = new Set(preset.sectionsOff ?? []);
    let changed = false;
    let sdkStatus = 'native';
    let sdkReason = '';
    let sdkOriginalText = null;
    let sdkParsed = null;
    let sdkProjection = null;
    let nativeTools = null;
    let nativeChanged = false;
    let outTools = input.tools;
    const errors = new Map();
    const hasSdkSection = (input.sections ?? []).some(section => section?.name === 'tools:sdk'
      && !section.retire && section.text?.trim());
    const ptcRoot = input.tools?.some(tool => tool.name === 'run_code')
      || context?.toolStep?.declarations?.some(tool => tool.name === 'run_code');
    const outSections = [];

    for (const section of input.sections ?? []) {
      if (!section) { outSections.push(section); continue; }
      if (complete || section.retire === true) { outSections.push(section); continue; }
      if (section.name === CUSTOM_SECTION) {
        const want = typeof preset.prompt === 'string' ? preset.prompt : '';
        const current = typeof section.text === 'string' ? section.text : '';
        if (want !== current) {
          changed = true;
          outSections.push({ ...section, text: want });
        } else {
          outSections.push(section);
        }
        continue;
      }
      if (section.name === 'tools:sdk') {
        const text = typeof section.text === 'string' ? section.text : '';
        if (text.trim().length === 0) {
          if (!ptcRoot) { outSections.push(section); continue; }
          sdkStatus = 'empty';
          sdkReason = text.length === 0 ? 'tools:sdk 段为空（当前步骤未声明 PTC 根或处于 Native 模式）。' : 'tools:sdk 段只有空白。';
          outSections.push(section);
          continue;
        }
        if (text.length <= MAX_SDK_PREVIEW_STORE) sdkOriginalText = text;
        const parsed = getParsed(text);
        if (!parsed.ok) {
          sdkStatus = 'unsupported';
          sdkReason = parsed.reason;
          outSections.push(section);
          continue;
        }
        sdkParsed = parsed;
        sdkStatus = 'ready';
        const projection = projectSdk(parsed, toolName => toolSelection(preset, toolName), preset.ptcOrder);
        if (!projection.ok) {
          sdkStatus = 'unsupported';
          sdkReason = projection.reason;
          outSections.push(section);
          continue;
        }
        sdkProjection = projection;
        if (projection.changed && projection.text !== section.text) {
          changed = true;
          outSections.push({ ...section, text: projection.text });
        } else {
          outSections.push(section);
        }
        continue;
      }
      const locked = lockReason(section);
      if (!locked) {
        if (off.has(section.name)) {
          if (section.text !== '') {
            changed = true;
            outSections.push({ ...section, text: '' });
          } else {
            outSections.push(section);
          }
          continue;
        }
        const edited = sectionEdit(preset, section.name);
        if (edited !== undefined && edited !== section.text) {
          const candidate = { ...section, text: edited };
          const { error } = renderText(candidate, input.variables);
          if (error) {
            errors.set(section.name, error);
            outSections.push(section);
            continue;
          }
          changed = true;
          outSections.push(candidate);
          continue;
        }
      }
      outSections.push(section);
    }

    // Previewing a draft preset may add the custom section even when no saved
    // preset currently has custom prompt text (so the section is not registered).
    const hasCustom = outSections.some(section => section?.name === CUSTOM_SECTION);
    if (!complete && !hasCustom && typeof preset.prompt === 'string' && preset.prompt.length > 0) {
      changed = true;
      outSections.push({
        name: CUSTOM_SECTION,
        order: customOrder,
        interpolate: false,
        text: preset.prompt,
      });
      outSections.sort((a, b) => (a?.order ?? 0) - (b?.order ?? 0));
    }

    if (!complete && orderSections(outSections, input.variables, preset.promptOrder)) changed = true;
    // Earlier DSH versions include schemas directly in the waterfall.
    if (!complete && !hasSdkSection && !ptcRoot && Array.isArray(input.tools)) {
      const projected = projectNative(input.tools, preset);
      outTools = projected.tools;
      nativeChanged = outTools !== input.tools;
      nativeTools = projected.planned;
    }

    const out = (changed || nativeChanged)
      ? {
        ...input,
        ...(changed ? { sections: outSections } : {}),
        ...(nativeChanged ? { tools: outTools } : {}),
      }
      : input;
    if (complete) {
      sdkStatus = 'complete';
      sdkReason = '完整提示词（complete）模式下宿主恢复唯一完整段，插件不修改任何段。';
    } else if (sdkStatus === 'native') {
      if (hasSdkSection || ptcRoot) {
        sdkStatus = 'empty';
        if (!sdkReason) sdkReason = 'tools:sdk 段为空（当前步骤未声明 PTC 根）。';
      } else {
        sdkStatus = 'native';
        sdkReason = '非 PTC（Native）模式：没有 tools:sdk 段，按预设的非 PTC 工具声明配置投影原生工具 schema。';
      }
    }
    return {
      input, out, resolved, preset, complete, off, errors, sdkStatus, sdkReason, sdkOriginalText,
      sdkParsed, sdkProjection, nativeTools, ptcRoot,
    };
  };

  const recordSnapshot = async (input, transformed, context, options = {}) => {
    const { resolved, preset } = transformed;
    // In complete mode the official service restores the single complete section
    // AFTER the waterfall. For inspection, mirror that final presentation rather
    // than reporting other sections that will be discarded.
    const completeSections = transformed.complete === true
      ? (input.sections ?? []).filter(section => section && section.complete === true)
      : null;
    const effectiveInput = completeSections !== null && completeSections.length > 0
      ? { ...input, sections: completeSections }
      : input;
    const out = completeSections !== null && completeSections.length > 0
      ? effectiveInput
      : transformed.out;
    const variables = input.variables ?? {};
    const promptBeforeRender = renderPromptLikeOfficial(effectiveInput);
    const promptAfterRender = renderPromptLikeOfficial(out);
    const promptBeforeClip = clip(promptBeforeRender.text, MAX_PROMPT_STORE);
    const promptAfterClip = clip(promptAfterRender.text, MAX_PROMPT_STORE);
    const afterMap = new Map((out.sections ?? []).filter(Boolean).map(section => [section.name, section]));
    const contextMapBefore = new Map((input.contexts ?? []).filter(Boolean).map(entry => [entry.name, entry]));
    const contextMapAfter = new Map((out.contexts ?? []).filter(Boolean).map(entry => [entry.name, entry]));

    const sections = [];
    const ids = new Set();
    for (const section of effectiveInput.sections ?? []) {
      if (!section || typeof section.name !== 'string') continue;
      ids.add(section.name);
      const before = section;
      const after = afterMap.get(section.name) ?? section;
      const renderedBefore = renderText(before, variables, `section "${before.name}"`);
      const renderedAfter = renderText(after, variables, `section "${after.name}"`);
      const isCompleteMode = transformed.complete === true;
      let locked = lockReason(before);
      if (isCompleteMode && before.complete !== true) locked = '当前为完整提示词（complete）模式：宿主会忽略其他段和插件修改。';
      if (isCompleteMode && before.complete === true) locked = '完整提示词（complete）模式：宿主独占最终提示词，插件不能修改。';
      const rawBefore = typeof before.text === 'string' ? before.text : '';
      const rawAfter = typeof after.text === 'string' ? after.text : '';
      const storedBefore = clip(rawBefore, MAX_SECTION_STORE);
      const storedAfter = clip(rawAfter, MAX_SECTION_STORE);
      const renderedBeforeClip = clip(renderedBefore.text, MAX_SECTION_STORE);
      const renderedAfterClip = clip(renderedAfter.text, MAX_SECTION_STORE);
      const beforeTokens = countTokens(renderedBefore.text);
      const afterTokens = countTokens(renderedAfter.text);
      sections.push({
        id: section.name,
        kind: 'section',
        source: sectionSource(section.name),
        order: typeof after.order === 'number' ? after.order : null,
        beforeTokens,
        afterTokens,
        rawBefore: storedBefore.text,
        rawAfter: storedAfter.text,
        renderedBefore: renderedBeforeClip.text,
        renderedAfter: renderedAfterClip.text,
        truncatedBefore: storedBefore.truncated || renderedBeforeClip.truncated,
        truncatedAfter: storedAfter.truncated || renderedAfterClip.truncated,
        changed: renderedBefore.text !== renderedAfter.text || before.order !== after.order,
        disabledByPreset: before.name === 'tools:sdk' ? false : recordedDisabled(before.name, transformed),
        editedByPreset: sectionEdit(preset, before.name) !== undefined,
        hasVariables: hasTemplateVariables(rawBefore),
        locked: locked.length > 0,
        lockReason: locked,
        retired: before.retire === true,
        complete: before.complete === true,
        sdk: before.name === 'tools:sdk',
        isCustom: before.name === CUSTOM_SECTION,
        renderedErrorBefore: renderedBefore.error,
        renderedErrorAfter: transformed.errors?.get(before.name) || renderedAfter.error,
      });
    }
    // A section that exists only after the waterfall (e.g. another plugin added one).
    for (const section of out.sections ?? []) {
      if (!section || typeof section.name !== 'string' || ids.has(section.name)) continue;
      const rendered = renderText(section, variables, `section "${section.name}"`);
      const stored = clip(typeof section.text === 'string' ? section.text : '', MAX_SECTION_STORE);
      const renderedClip = clip(rendered.text, MAX_SECTION_STORE);
      const afterTokens = countTokens(rendered.text);
      sections.push({
        id: section.name,
        kind: 'section',
        source: sectionSource(section.name),
        order: typeof section.order === 'number' ? section.order : null,
        beforeTokens: 0,
        afterTokens,
        rawBefore: '',
        rawAfter: stored.text,
        renderedBefore: '',
        renderedAfter: renderedClip.text,
        truncatedBefore: false,
        truncatedAfter: stored.truncated || renderedClip.truncated,
        changed: true,
        disabledByPreset: false,
        editedByPreset: sectionEdit(preset, section.name) !== undefined,
        hasVariables: hasTemplateVariables(section.text),
        locked: Boolean(lockReason(section)),
        lockReason: lockReason(section),
        retired: section.retire === true,
        complete: section.complete === true,
        sdk: section.name === 'tools:sdk',
        isCustom: section.name === CUSTOM_SECTION,
        renderedErrorBefore: '',
        renderedErrorAfter: rendered.error,
      });
    }
    sections.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    const contexts = [];
    const contextNames = new Set([...(input.contexts ?? []), ...(out.contexts ?? [])].filter(Boolean).map(entry => entry.name));
    for (const contextName of contextNames) {
      const before = contextMapBefore.get(contextName);
      const after = contextMapAfter.get(contextName);
      const sample = before ?? after;
      const renderedBefore = before ? renderText(before, variables, `context "${contextName}"`) : { text: '', error: '' };
      const renderedAfter = after ? renderText(after, variables, `context "${contextName}"`) : { text: '', error: '' };
      const storedBefore = clip(renderedBefore.text, MAX_SECTION_STORE);
      const storedAfter = clip(renderedAfter.text, MAX_SECTION_STORE);
      contexts.push({
        id: contextName,
        name: contextName,
        source: contextSource(contextName),
        order: typeof sample?.order === 'number' ? sample.order : null,
        beforeTokens: countTokens(renderedBefore.text),
        afterTokens: countTokens(renderedAfter.text),
        renderedBefore: storedBefore.text,
        renderedAfter: storedAfter.text,
        truncated: storedBefore.truncated || storedAfter.truncated,
        locked: true,
        lockReason: '运行时上下文以 user 角色快照单独发送，不属于系统提示词正文；本插件不改写。',
        hasVariables: hasTemplateVariables(typeof sample?.text === 'string' ? sample.text : ''),
        renderedError: renderedBefore.error || renderedAfter.error,
      });
    }

    let tools = [];
    if (Array.isArray(transformed.nativeTools)) {
      tools = transformed.nativeTools;
    } else if (transformed.sdkStatus === 'ready' && transformed.sdkParsed?.ok) {
      tools = describeTools(transformed.sdkParsed).map(tool => {
        const selected = toolSelection(preset, tool.name);
        const stats = transformed.sdkProjection?.stats?.byName?.get(tool.name);
        const source = toolSource(tool.name);
        return {
          ...tool,
          group: source.group,
          selected,
          afterTokens: stats?.afterTokens ?? tool.totalTokens,
          selectedArgsTokens: stats?.argsTokens ?? 0,
          selectedOutputTokens: stats?.outputTokens ?? 0,
          hidden: !selected.description && !selected.parameters && !selected.output,
          source,
          sourceKnown: false,
          sourceLabel: source.label,
        };
      });
      sortByTokens(tools, preset.ptcOrder, tool => tool.afterTokens);
    }

    const sdkIn = (effectiveInput.sections ?? []).find(section => section?.name === 'tools:sdk' && section.retire !== true);
    const sdkOut = (out.sections ?? []).find(section => section?.name === 'tools:sdk' && section.retire !== true);
    const native = Array.isArray(transformed.nativeTools);
    const sdkBefore = native
      ? tools.reduce((sum, t) => sum + t.totalTokens, 0)
      : countTokens(typeof sdkIn?.text === 'string' ? sdkIn.text : '');
    const sdkAfter = native
      ? tools.reduce((sum, t) => sum + t.afterTokens, 0)
      : countTokens(typeof sdkOut?.text === 'string' ? sdkOut.text : '');
    const sdkSaved = sdkBefore - sdkAfter;
    const promptBeforeTokens = countTokens(promptBeforeRender.text);
    const promptAfterTokens = countTokens(promptAfterRender.text);
    const savedTokens = promptBeforeTokens - promptAfterTokens;
    const changes = buildChanges(effectiveInput, out, variables);
    const skills = options.skillCatalog ?? null;

    const committed = await readCommittedSections(context?.session);
    let history = analyzeHistory(committed, out, out.variables ?? variables);
    if (transformed.complete) {
      history = {
        ...history,
        note: '当前为完整提示词（complete）模式：宿主恢复唯一完整段并负责完整替换/撤回通知；插件不修改段落。历史替换由官方机制处理，旧内容仍保留到压缩重建。',
      };
    }

    const totals = {
      beforeTokens: promptBeforeTokens,
      afterTokens: promptAfterTokens,
      savedTokens,
      savedRatio: promptBeforeTokens > 0 ? savedTokens / promptBeforeTokens : 0,
      tokenizer: tokenizerInfo(),
      sdkBeforeTokens: sdkBefore,
      sdkAfterTokens: sdkAfter,
      sdkSavedTokens: sdkSaved,
      sdkSavedRatio: sdkBefore > 0 ? sdkSaved / sdkBefore : 0,
    };

    const sdkPublic = {
      status: transformed.sdkStatus,
      reason: transformed.sdkReason,
      toolCount: Array.isArray(transformed.nativeTools)
        ? transformed.nativeTools.length
        : transformed.sdkParsed?.ok ? transformed.sdkParsed.names.length : 0,
      beforeTokens: sdkBefore,
      afterTokens: sdkAfter,
      savedTokens: sdkSaved,
      savedRatio: sdkBefore > 0 ? sdkSaved / sdkBefore : 0,
      visibleCount: tools.filter(tool => !tool.hidden).length,
      changed: native ? input.tools !== out.tools : sdkIn?.text !== sdkOut?.text,
      mode: transformed.complete ? 'complete' : transformed.ptcRoot === true ? 'ptc' : 'native',
    };

    const scope = options.scope ?? resolved.scope;
    const record = {
      key: options.key ?? scope.key,
      time: views.nextTime(),
      scope,
      preset: { id: preset.id, name: preset.name },
      presetSource: options.presetSource ?? resolved.source,
      mode: transformed.complete ? 'complete' : transformed.ptcRoot === true ? 'ptc' : 'native',
      complete: transformed.complete,
      variables: variableSummary(variables),
      sections,
      contexts,
      tools,
      sdk: {
        status: transformed.sdkStatus,
        reason: transformed.sdkReason,
        public: sdkPublic,
      },
      totals,
      tokenizer: tokenizerInfo(),
      skills,
      changes,
      history,
      promptBefore: {
        tokens: promptBeforeTokens,
        text: promptBeforeClip.text,
        truncated: promptBeforeClip.truncated,
        errors: promptBeforeRender.errors,
      },
      promptAfter: {
        tokens: promptAfterTokens,
        text: promptAfterClip.text,
        truncated: promptAfterClip.truncated,
        errors: promptAfterRender.errors,
      },
      sdkOriginalText: transformed.sdkStatus === 'ready' ? transformed.sdkOriginalText : null,
      transformError: transformed.transformError ?? null,
    };
    if (options.store !== false) views.put(record);
    return record;
  };

  const recordedDisabled = (name, transformed) => {
    if (transformed.complete) return false;
    if (name === 'tools:sdk') return false;
    if (lockReason({ name }) !== '') return false;
    return transformed.off.has(name);
  };

  const deferNative = observeAssembly(ctx, async (assembly, context, transformed) => {
    if (!Array.isArray(assembly.tools) || assembly.tools.some(tool => tool.name === 'run_code')) return assembly;
    const { tools, planned } = projectNative(assembly.tools, transformed.preset);
    const out = tools === assembly.tools ? assembly : { ...assembly, tools };
    const input = { ...transformed.input, tools: assembly.tools };
    try {
      await recordSnapshot(input, { ...transformed, out, nativeTools: planned }, context);
    } catch { /* inspection is optional */ }
    return out;
  });

  ctx.on('system-prompt/assemble', async (_presentation, context, next) => {
    const input = await next();
    if (context?.[INSPECT]) return input;
    let transformed;
    try {
      transformed = transform(input, context);
    } catch (error) {
      // Fail open: never break a model request because of this plugin.
      try {
        await recordSnapshot(input, {
          input, out: input, resolved: resolutionFor(context), preset: resolvePreset(store.value, null).preset,
          complete: input.sections?.some(section => section?.complete === true) === true,
          off: new Set(), sdkStatus: 'error', sdkReason: `变换异常，已保持原样：${error?.message ?? String(error)}`,
          sdkOriginalText: null, sdkParsed: null, sdkProjection: null,
          transformError: error?.message ?? String(error),
        }, context);
      } catch { /* inspection must not fail the assembly */ }
      return input;
    }
    if (transformed.sdkStatus === 'native' && !Array.isArray(input.tools) && deferNative(context, transformed)) {
      return transformed.out;
    }
    try {
      await recordSnapshot(input, transformed, context);
    } catch { /* snapshot recording is read-only; never break assembly */ }
    try { return transformed.out; } catch { return input; }
  }, { prepend: true });

  // Owner-only settings/inspection API; registered only while Connection exists.
  ctx.inject(['connection'], scope => {
    scope.effect(() => scope.connection.fetch.register({
      path: API_PATH,
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      async fetch(request) {
        try {
          const url = new URL(request.url);
          if (request.method === 'GET') {
            const viewKey = url.searchParams.get('view') || '';
            const part = url.searchParams.get('part') || '';
            if (!part) {
              const record = views.get(viewKey);
              const payload = {
                state: store.value,
                templates: defaultPresets(),
                warning: store.warning,
                views: views.index(),
                liveSessions: listLiveSessions(ctx),
                snapshot: record ? snapshotMeta(record) : null,
              };
              return response(200, payload);
            }
            const record = views.get(viewKey);
            if (!record) return response(404, { error: '没有找到该会话快照；请刷新快照列表。' });
            const time = url.searchParams.get('time');
            if (time && String(record.time) !== time) return response(409, { error: '快照已更新，请刷新后查看。' });
            if (part === 'prompt') {
              const which = url.searchParams.get('which') === 'before' ? 'before' : 'after';
              const stored = which === 'before' ? record.promptBefore : record.promptAfter;
              return response(200, {
                which,
                text: stored.text,
                truncated: stored.truncated,
                tokens: stored.tokens,
                errors: stored.errors,
              });
            }
            if (part === 'section') {
              const id = url.searchParams.get('id') || '';
              const kind = url.searchParams.get('kind') || 'section';
              if (kind === 'context') {
                const entry = record.contexts.find(context => context.id === id);
                if (!entry) return response(404, { error: '此快照中无此运行时上下文。' });
                return response(200, {
                  id: entry.id,
                  kind: 'context',
                  source: entry.source,
                  order: entry.order,
                  rawBefore: entry.renderedBefore,
                  rawAfter: entry.renderedAfter,
                  renderedBefore: entry.renderedBefore,
                  renderedAfter: entry.renderedAfter,
                  truncatedBefore: entry.truncated,
                  truncatedAfter: entry.truncated,
                  beforeTokens: entry.beforeTokens,
                  afterTokens: entry.afterTokens,
                  locked: true,
                  lockReason: entry.lockReason,
                  renderedErrorBefore: entry.renderedError,
                  renderedErrorAfter: entry.renderedError,
                });
              }
              const entry = record.sections.find(section => section.id === id);
              if (!entry) return response(404, { error: '此快照中无此段。' });
              return response(200, {
                id: entry.id,
                kind: 'section',
                source: entry.source,
                order: entry.order,
                rawBefore: entry.rawBefore,
                rawAfter: entry.rawAfter,
                renderedBefore: entry.renderedBefore,
                renderedAfter: entry.renderedAfter,
                truncatedBefore: entry.truncatedBefore,
                truncatedAfter: entry.truncatedAfter,
                beforeTokens: entry.beforeTokens,
                afterTokens: entry.afterTokens,
                locked: entry.locked,
                lockReason: entry.lockReason,
                renderedErrorBefore: entry.renderedErrorBefore,
                renderedErrorAfter: entry.renderedErrorAfter,
              });
            }
            if (part === 'skill') {
              const id = url.searchParams.get('id') || '';
              const entry = record.skills?.entries?.find(item => item.name === id);
              if (!entry) return response(404, { error: '此快照中无此 Skill。' });
              return response(200, {
                name: entry.name,
                description: entry.description,
                effectiveDescription: entry.effectiveDescription,
                edited: entry.edited,
                disabled: entry.disabled,
                modelInvocable: entry.modelInvocable,
                userInvocable: entry.userInvocable,
                provider: entry.provider,
                source: entry.source,
                sourceLabel: entry.sourceLabel,
                path: entry.path,
                whenToUse: entry.whenToUse,
                descriptionTokens: entry.descriptionTokens,
                rawDescriptionTokens: entry.rawDescriptionTokens,
                catalogLine: entry.catalogLine,
                catalogTokens: entry.catalogTokens,
                rawCatalogTokens: entry.rawCatalogTokens,
              });
            }
            return response(400, { error: '未知的查询类型。' });
          }

          if (request.method !== 'POST') return response(405, { error: 'Method not allowed' });
          if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
            return response(415, { error: '需要 application/json 请求。' });
          }
          const bodyText = await request.text();
          if (bodyText.length > MAX_BODY) return response(413, { error: '请求内容过大。' });
          let body;
          try { body = JSON.parse(bodyText); } catch { return response(400, { error: 'JSON 无法解析。' }); }
          if (!body || typeof body !== 'object' || Array.isArray(body)) return response(400, { error: '请求体必须是对象。' });

          if (body.action === 'count') {
            if (typeof body.text !== 'string') return response(400, { error: '缺少 text。' });
            return response(200, { ok: true, tokens: countTokens(body.text), tokenizer: tokenizerInfo() });
          }

          if (body.action === 'inspect') {
            // No-session live assembly: ask the official SystemPrompt service to
            // assemble the current registry, with a synthetic ToolStep so PTC
            // renders tools:sdk, without creating/appending any Session log.
            let preset;
            let draftPreview = false;
            try {
              if (body.preset && typeof body.preset === 'object') {
                draftPreview = true;
                const normalized = validate({
                  version: STATE_VERSION, revision: 0, activePreset: ORIGINAL_ID, sessionOverrides: {},
                  presets: [{ ...body.preset, id: ORIGINAL_ID, name: body.preset?.name || 'preview' }],
                });
                preset = { ...normalized.presets[0], id: body.preset.id ?? ORIGINAL_ID };
              } else {
                preset = resolvePreset(store.value, null).preset;
              }
            } catch (error) {
              return response(error.status ?? 422, { error: error.message || '预设无效。' });
            }
            const requestedMode = body.mode === 'ptc' || body.mode === 'native' ? body.mode : null;
            const toolsService = typeof ctx.get === 'function' ? ctx.get('tools') : undefined;
            const agentPresetService = typeof ctx.get === 'function' ? ctx.get('agentPresets') : undefined;
            const probe = async (scopeKey, agentPresetId) => {
              let declarations = [];
              try {
                if (toolsService && typeof toolsService.getAll === 'function') {
                  declarations = toolsService.getAll(scopeKey).filter(Boolean);
                }
              } catch { declarations = []; }
              const toolStep = declarations.length > 0 ? {
                agent: scopeKey,
                get declarations() { return declarations; },
                declares: definition => declarations.includes(definition),
              } : undefined;
              const inspectContext = {
                scope: scopeKey,
                toolStep,
                [INSPECT]: true,
              };
              const rawInput = await ctx.systemPrompt.assemble(inspectContext);
              const hasSdk = (rawInput.sections ?? []).some(section => section?.name === 'tools:sdk' && typeof section.text === 'string' && section.text.trim().length > 0);
              const hasPtcRoot = Array.isArray(rawInput.tools) && rawInput.tools.some(tool => tool?.name === 'run_code');
              const mode = hasPtcRoot || hasSdk ? 'ptc' : 'native';
              return { scopeKey, agentPresetId, inspectContext, rawInput, mode };
            };
            const candidates = [];
            let presetError = null;
            try {
              if (agentPresetService && typeof agentPresetService.list === 'function') {
                const presets = await agentPresetService.list();
                for (const candidate of Array.isArray(presets) ? presets : []) {
                  if (!candidate || typeof candidate.id !== 'string' || candidate.broken) continue;
                  candidates.push({ id: candidate.id, lease: typeof agentPresetService.acquireScope === 'function' });
                }
              }
            } catch (error) { presetError = error; }
            // Compatibility fallback for preview builds that exposed the
            // generation map instead of list()/acquireScope().
            if (candidates.length === 0) try {
              if (agentPresetService && agentPresetService.generations && typeof agentPresetService.generations.values === 'function') {
                for (const generation of agentPresetService.generations.values()) {
                  if (!generation || generation.retired || generation.key === undefined || !generation.mount?.presetId) continue;
                  candidates.push({ id: generation.mount.presetId, key: generation.key });
                }
              }
            } catch { /* no agent preset service in this composition */ }
            let selected = null;
            let assembleError = null;
            if (!candidates.length) candidates.push({ key: undefined, id: null });
            for (const candidate of candidates) {
              let lease = null;
              try {
                let scopeKey = candidate.key;
                if (candidate.id !== null && candidate.lease) {
                  lease = await agentPresetService.acquireScope(candidate.id);
                  scopeKey = lease.key;
                }
                const result = await probe(scopeKey, candidate.id);
                if (!requestedMode || result.mode === requestedMode) {
                  // Collect while the preset-scope lease is still held: project skills
                  // and their providers are owned by this generation.
                  result.skills = await collectSkillCatalog(preset, result.inspectContext, { skillScope: scopeKey });
                  selected = result;
                  break;
                }
              } catch (error) {
                assembleError = error;
              } finally {
                if (lease) {
                  try { await lease[Symbol.asyncDispose]?.(); } catch { /* lease release must not hide the probe result */ }
                }
              }
            }
            if (!selected) {
              return response(200, {
                ok: false,
                reason: assembleError ? `实时组装失败：${assembleError.message}`
                  : presetError ? `读取 Agent 预设失败：${presetError.message}`
                    : `当前没有可用的 ${requestedMode === 'ptc' ? 'PTC' : 'Native'} Agent 预设，请切换模式。`,
              });
            }
            const inspectContext = selected.inspectContext;
            const rawInput = selected.rawInput;
            const transformed = transform(rawInput, inspectContext, preset);
            const mode = selected.mode;
            const previewKey = selected.agentPresetId ? `live:${mode}` : 'live:unscoped';
            const previewScope = {
              key: previewKey,
              resolutionKey: null,
              sessionId: null,
              agentId: null,
              scopeId: null,
              label: `实时组装预览（无会话 · ${mode === 'ptc' ? 'PTC' : '非 PTC'}${selected.agentPresetId ? ` · ${selected.agentPresetId}` : ''}）`,
              scopeKind: 'live',
            };
            const record = await recordSnapshot(rawInput, transformed, inspectContext, {
              key: previewKey,
              scope: previewScope,
              presetSource: draftPreview ? 'draft' : 'global',
              skillCatalog: selected.skills,
            });
            record.history = {
              ...record.history,
              note: '实时预览（无会话）：直接调用官方 systemPrompt.assemble 读取当前注册表与插件/工具贡献；不会创建会话、不会追加系统消息、不会调用模型。实际会话下一次组装时才生效并可能触发官方撤回/替换通知。',
            };
            return response(200, {
              ok: true,
              snapshot: snapshotMeta(record),
              views: views.index(),
              mode,
              requestedMode,
              agentPreset: selected.agentPresetId,
              note: record.history.note,
            });
          }

          if (body.action === 'preview') {
            const record = views.get(typeof body.view === 'string' ? body.view : '');
            if (!record) return response(404, { error: '没有找到该快照；请刷新快照列表。' });
            if (body.time !== undefined && String(record.time) !== String(body.time)) {
              return response(409, { error: '快照已更新，请刷新后查看。' });
            }
            if (!record.sdkOriginalText) return response(200, { ok: false, reason: '此快照未保留可预览的原始 SDK 文本（Native 模式、格式不受支持或文本过大）。' });
            // Validate the supplied preset the same way persistence does.
            let preset;
            try {
              const normalized = validate({
                version: STATE_VERSION, revision: 0, activePreset: ORIGINAL_ID, sessionOverrides: {},
                presets: [{ ...(body.preset ?? {}), id: ORIGINAL_ID, name: body.preset?.name || 'preview' }],
              });
              preset = normalized.presets[0];
            } catch (error) {
              return response(error.status ?? 422, { error: error.message || '预设无效。' });
            }
            const parsed = getParsed(record.sdkOriginalText);
            if (!parsed.ok) return response(200, { ok: false, reason: parsed.reason });
            const projection = projectSdk(parsed, toolName => toolSelection(preset, toolName), preset.ptcOrder);
            if (!projection.ok) return response(200, { ok: false, reason: projection.reason });
            const beforeTokens = countTokens(record.sdkOriginalText);
            const afterTokens = countTokens(projection.text);
            const savedTokens = beforeTokens - afterTokens;
            return response(200, {
              ok: true,
              changed: projection.changed,
              beforeTokens,
              afterTokens,
              savedTokens,
              savedRatio: beforeTokens > 0 ? savedTokens / beforeTokens : 0,
              tokenizer: tokenizerInfo(),
              hiddenTools: projection.stats.hiddenTools,
              visibleTools: projection.stats.toolNames.length,
              note: '基于此快照采集到的实际 SDK 文本预算；不是一次新的模型请求。',
            });
          }

          if (body.action === 'repair') {
            const repaired = store.repair();
            syncCustomSection();
            return response(200, { state: repaired.state, warning: store.warning, backup: repaired.backup });
          }

          const expectedRevision = body.expectedRevision;
          if (!Number.isSafeInteger(expectedRevision)) return response(400, { error: '缺少有效的 expectedRevision。' });
          let saved;
          if (body.action === 'reset') {
            saved = store.save(defaultState(), expectedRevision);
          } else if (body.action === 'import') {
            if (typeof body.json !== 'string' || body.json.length > 1_000_000) return response(413, { error: '导入的 JSON 缺失或过大。' });
            saved = store.save(parseImport(body.json), expectedRevision);
          } else {
            if (!body.state || typeof body.state !== 'object') return response(400, { error: '缺少 state。' });
            saved = store.save(body.state, expectedRevision);
          }
          syncCustomSection();
          return response(200, { state: saved, warning: store.warning });
        } catch (error) {
          const status = error?.status
            ?? (error instanceof SyntaxError ? 400 : error instanceof TypeError ? 422 : 500);
          return response(status, { error: error?.message || store.warning || '请求失败。' });
        }
      },
    }), 'prompt-manager: owner settings route');
  });

  ctx.effect(() => () => {
    views.clear();
    parseCache.clear();
    customDispose = null;
    clearTokenCache();
  }, 'prompt-manager: release memory snapshots');
}
