/**
 * dsh-prompt-manager — Host half.
 *
 * Observes and adjusts the officially assembled system prompt through the
 * `system-prompt/assemble` waterfall, projects the native PTC SDK declaration
 * maps, and serves an owner-only settings API. It does not unload tools,
 * change permissions/approval rules, edit session logs, or call a model.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  CUSTOM_SECTION, ORIGINAL_ID, defaultState, nativeSelection, parseImport, resolvePreset, sectionEdit, storage,
  toolSelection, validate,
} from './state.js';
import { describeTools, estimateTokens, parseSdk, projectSdk } from './sdk.js';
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
        beforeChars: record.totals.beforeChars,
        afterChars: record.totals.afterChars,
        sdkBeforeChars: record.totals.sdkBeforeChars,
        sdkAfterChars: record.totals.sdkAfterChars,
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
          chars: text.length,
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
          oldChars: previous.text.length,
          newChars: 0,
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
      oldChars: previous.text.length,
      newChars: planned.length,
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
      chars: section.chars,
    })),
    updates,
    oldInstructionsRemain,
    systemNodeCount: committed.systemNodeCount,
    incrementalContent: committed.incrementalContent,
    note,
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
      beforeChars: section.beforeChars,
      afterChars: section.afterChars,
      beforeTokensEstimate: section.beforeTokensEstimate,
      afterTokensEstimate: section.afterTokensEstimate,
      rawBeforeChars: section.rawBeforeChars,
      rawAfterChars: section.rawAfterChars,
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
      beforeChars: context.beforeChars,
      afterChars: context.afterChars,
      beforeTokensEstimate: context.beforeTokensEstimate,
      afterTokensEstimate: context.afterTokensEstimate,
      locked: true,
      lockReason: context.lockReason,
      hasVariables: context.hasVariables,
      renderedError: context.renderedError,
      truncated: context.truncated,
    })),
    tools: record.tools,
    sdk: record.sdk.public,
    totals: record.totals,
    changes: record.changes,
    history: record.history,
    promptBefore: record.promptBefore ? {
      chars: record.promptBefore.fullChars,
      tokensEstimate: record.promptBefore.tokensEstimate,
      errors: record.promptBefore.errors,
      truncated: record.promptBefore.truncated,
    } : null,
    promptAfter: record.promptAfter ? {
      chars: record.promptAfter.fullChars,
      tokensEstimate: record.promptAfter.tokensEstimate,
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
    changes.push({
      id,
      status,
      beforeChars: b.text.length,
      afterChars: a.text.length,
      deltaChars: a.text.length - b.text.length,
      deltaTokensEstimate: estimateTokens(a.text) - estimateTokens(b.text),
    });
  }
  return changes;
}

export function apply(ctx) {
  const store = makeStore(ctx);
  const views = createViewStore();
  const parseCache = new Map();
  const presetModeCache = new Map();
  let customDispose = null;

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
    const hasSdkSection = (input.sections ?? []).some(section => section?.name === 'tools:sdk');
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
        const projection = projectSdk(parsed, toolName => toolSelection(preset, toolName));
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
          changed = true;
          outSections.push({ ...section, text: edited });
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

    // Non-PTC (Native) mode: project the native tool schemas injected into the
    // model request using the preset's native configuration.
    if (!complete && !hasSdkSection && Array.isArray(input.tools)) {
      const planned = [];
      outTools = [];
      for (const schema of input.tools) {
        if (!schema || typeof schema.name !== 'string') { outTools.push(schema); continue; }
        const selected = nativeSelection(preset, schema.name);
        const description = typeof schema.description === 'string' ? schema.description : '';
        const paramsText = JSON.stringify(schema.parameters ?? {});
        const source = toolSource(schema.name);
        const hidden = !selected.description && !selected.parameters;
        planned.push({
          name: schema.name,
          description: description.length > 2000 ? `${description.slice(0, 2000)}…` : description,
          descriptionTruncated: description.length > 2000,
          group: source.group,
          descriptionChars: description.length,
          argsChars: paramsText.length,
          outputChars: 0,
          totalChars: description.length + paramsText.length,
          totalTokensEstimate: estimateTokens(description + paramsText),
          selected: { description: selected.description, parameters: selected.parameters, output: selected.output },
          hidden,
          source,
          sourceKnown: false,
          sourceLabel: source.label,
          native: true,
        });
        if (hidden) { nativeChanged = true; continue; }
        let next = schema;
        if (!selected.description && description.length > 0) { next = { ...next, description: '' }; nativeChanged = true; }
        if (!selected.parameters) { next = { ...next, parameters: { type: 'object', properties: {} } }; nativeChanged = true; }
        outTools.push(next);
      }
      nativeTools = planned;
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
      if (hasSdkSection) {
        sdkStatus = 'empty';
        if (!sdkReason) sdkReason = 'tools:sdk 段为空（当前步骤未声明 PTC 根）。';
      } else {
        sdkStatus = 'native';
        sdkReason = '非 PTC（Native）模式：没有 tools:sdk 段，按预设的非 PTC 工具声明配置投影原生工具 schema。';
      }
    }
    return { input, out, resolved, preset, complete, off, sdkStatus, sdkReason, sdkOriginalText, sdkParsed, sdkProjection, nativeTools };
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
      sections.push({
        id: section.name,
        kind: 'section',
        source: sectionSource(section.name),
        order: typeof section.order === 'number' ? section.order : null,
        beforeChars: renderedBefore.text.length,
        afterChars: renderedAfter.text.length,
        beforeTokensEstimate: estimateTokens(renderedBefore.text),
        afterTokensEstimate: estimateTokens(renderedAfter.text),
        rawBeforeChars: rawBefore.length,
        rawAfterChars: rawAfter.length,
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
        renderedErrorAfter: renderedAfter.error,
      });
    }
    // A section that exists only after the waterfall (e.g. another plugin added one).
    for (const section of out.sections ?? []) {
      if (!section || typeof section.name !== 'string' || ids.has(section.name)) continue;
      const rendered = renderText(section, variables, `section "${section.name}"`);
      const stored = clip(typeof section.text === 'string' ? section.text : '', MAX_SECTION_STORE);
      const renderedClip = clip(rendered.text, MAX_SECTION_STORE);
      sections.push({
        id: section.name,
        kind: 'section',
        source: sectionSource(section.name),
        order: typeof section.order === 'number' ? section.order : null,
        beforeChars: 0,
        afterChars: rendered.text.length,
        beforeTokensEstimate: 0,
        afterTokensEstimate: estimateTokens(rendered.text),
        rawBeforeChars: 0,
        rawAfterChars: typeof section.text === 'string' ? section.text.length : 0,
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
        locked: false,
        lockReason: transformed.complete ? '当前为完整提示词（complete）模式。' : '',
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
        beforeChars: renderedBefore.text.length,
        afterChars: renderedAfter.text.length,
        beforeTokensEstimate: estimateTokens(renderedBefore.text),
        afterTokensEstimate: estimateTokens(renderedAfter.text),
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
          selectedArgsChars: stats?.argsChars ?? 0,
          selectedOutputChars: stats?.outputChars ?? 0,
          hidden: !selected.description && !selected.parameters && !selected.output,
          source,
          sourceKnown: false,
          sourceLabel: source.label,
        };
      });
    }

    const sdkIn = (effectiveInput.sections ?? []).find(section => section?.name === 'tools:sdk' && section.retire !== true);
    const sdkOut = (out.sections ?? []).find(section => section?.name === 'tools:sdk' && section.retire !== true);
    const sdkBefore = typeof sdkIn?.text === 'string' ? sdkIn.text.length : 0;
    const sdkAfter = typeof sdkOut?.text === 'string' ? sdkOut.text.length : 0;
    const sdkSaved = sdkBefore - sdkAfter;
    const promptBeforeChars = promptBeforeRender.text.length;
    const promptAfterChars = promptAfterRender.text.length;
    const savedChars = promptBeforeChars - promptAfterChars;
    const changes = buildChanges(effectiveInput, out, variables);

    const committed = await readCommittedSections(context?.session);
    let history = analyzeHistory(committed, out, out.variables ?? variables);
    if (transformed.complete) {
      history = {
        ...history,
        note: '当前为完整提示词（complete）模式：宿主恢复唯一完整段并负责完整替换/撤回通知；插件不修改段落。历史替换由官方机制处理，旧内容仍保留到压缩重建。',
      };
    }

    const totals = {
      beforeChars: promptBeforeChars,
      afterChars: promptAfterChars,
      savedChars,
      savedRatio: promptBeforeChars > 0 ? savedChars / promptBeforeChars : 0,
      beforeTokensEstimate: estimateTokens(promptBeforeRender.text),
      afterTokensEstimate: estimateTokens(promptAfterRender.text),
      tokensEstimateNote: '粗估：CJK 字符约 1 token、其他约 4 字符/token；非宿主实际分词或计费 token。字符数为实际组装文本长度。',
      sdkBeforeChars: sdkBefore,
      sdkAfterChars: sdkAfter,
      sdkSavedChars: sdkSaved,
      sdkSavedRatio: sdkBefore > 0 ? sdkSaved / sdkBefore : 0,
    };

    const sdkPublic = {
      status: transformed.sdkStatus,
      reason: transformed.sdkReason,
      toolCount: Array.isArray(transformed.nativeTools)
        ? transformed.nativeTools.length
        : transformed.sdkParsed?.ok ? transformed.sdkParsed.names.length : 0,
      beforeChars: sdkBefore,
      afterChars: sdkAfter,
      savedChars: sdkSaved,
      savedRatio: sdkBefore > 0 ? sdkSaved / sdkBefore : 0,
      beforeTokensEstimate: estimateTokens(typeof sdkIn?.text === 'string' ? sdkIn.text : ''),
      afterTokensEstimate: estimateTokens(typeof sdkOut?.text === 'string' ? sdkOut.text : ''),
      changed: sdkBefore !== sdkAfter,
      mode: transformed.complete ? 'complete' : transformed.sdkStatus === 'native' ? 'native' : 'ptc',
    };

    const scope = options.scope ?? resolved.scope;
    const record = {
      key: options.key ?? scope.key,
      time: views.nextTime(),
      scope,
      preset: { id: preset.id, name: preset.name },
      presetSource: options.presetSource ?? resolved.source,
      mode: transformed.complete ? 'complete' : transformed.sdkStatus === 'native' ? 'native' : transformed.sdkStatus === 'empty' ? 'native' : 'ptc',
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
      changes,
      history,
      promptBefore: {
        fullChars: promptBeforeChars,
        text: promptBeforeClip.text,
        truncated: promptBeforeClip.truncated,
        errors: promptBeforeRender.errors,
        tokensEstimate: estimateTokens(promptBeforeRender.text),
      },
      promptAfter: {
        fullChars: promptAfterChars,
        text: promptAfterClip.text,
        truncated: promptAfterClip.truncated,
        errors: promptAfterRender.errors,
        tokensEstimate: estimateTokens(promptAfterRender.text),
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

  ctx.on('system-prompt/assemble', async (_presentation, context, next) => {
    const input = await next();
    if (context && context[INSPECT] === true) {
      try { context[INSPECT] = { raw: input }; } catch { /* marker is a plain extensible object */ }
      return input;
    }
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
                chars: stored.fullChars,
                tokensEstimate: stored.tokensEstimate,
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
                  beforeChars: entry.beforeChars,
                  afterChars: entry.afterChars,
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
                beforeChars: entry.beforeChars,
                afterChars: entry.afterChars,
                locked: entry.locked,
                lockReason: entry.lockReason,
                renderedErrorBefore: entry.renderedErrorBefore,
                renderedErrorAfter: entry.renderedErrorAfter,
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
                  version: 1, revision: 0, activePreset: ORIGINAL_ID, sessionOverrides: {},
                  presets: [{ ...body.preset, id: ORIGINAL_ID, name: body.preset?.name || 'preview' }],
                });
                preset = normalized.presets[0];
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
              const rawAssembly = await ctx.systemPrompt.assemble(inspectContext);
              const rawInput = inspectContext[INSPECT]?.raw ?? rawAssembly;
              const hasSdk = (rawInput.sections ?? []).some(section => section?.name === 'tools:sdk' && typeof section.text === 'string' && section.text.trim().length > 0);
              const mode = hasSdk ? 'ptc' : 'native';
              return { scopeKey, agentPresetId, inspectContext, rawInput, mode };
            };
            const candidates = [];
            try {
              if (agentPresetService && agentPresetService.generations && typeof agentPresetService.generations.values === 'function') {
                for (const generation of agentPresetService.generations.values()) {
                  if (!generation || generation.key === undefined || !generation.mount?.presetId) continue;
                  candidates.push({ key: generation.key, id: generation.mount.presetId });
                }
              }
            } catch { /* no agent preset service in this composition */ }
            let selected = null;
            let assembleError = null;
            try {
              if (candidates.length > 0) {
                for (const candidate of candidates) {
                  const cachedMode = presetModeCache.get(candidate.id);
                  if (requestedMode && cachedMode !== undefined && cachedMode !== requestedMode) continue;
                  const result = await probe(candidate.key, candidate.id);
                  presetModeCache.set(candidate.id, result.mode);
                  if (!selected) selected = result;
                  if (!requestedMode || result.mode === requestedMode) { selected = result; break; }
                }
              } else {
                selected = await probe(undefined, null);
              }
            } catch (error) {
              assembleError = error;
            }
            if (assembleError || !selected) {
              return response(200, {
                ok: false,
                reason: `实时组装失败：${assembleError?.message ?? String(assembleError)}`,
              });
            }
            const inspectContext = selected.inspectContext;
            const rawAssembly = null;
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
                version: 1, revision: 0, activePreset: ORIGINAL_ID, sessionOverrides: {},
                presets: [{ ...(body.preset ?? {}), id: ORIGINAL_ID, name: body.preset?.name || 'preview' }],
              });
              preset = normalized.presets[0];
            } catch (error) {
              return response(error.status ?? 422, { error: error.message || '预设无效。' });
            }
            const parsed = getParsed(record.sdkOriginalText);
            if (!parsed.ok) return response(200, { ok: false, reason: parsed.reason });
            const projection = projectSdk(parsed, toolName => toolSelection(preset, toolName));
            if (!projection.ok) return response(200, { ok: false, reason: projection.reason });
            const beforeChars = record.sdkOriginalText.length;
            const afterChars = projection.text.length;
            const savedChars = beforeChars - afterChars;
            return response(200, {
              ok: true,
              changed: projection.changed,
              beforeChars,
              afterChars,
              savedChars,
              savedRatio: beforeChars > 0 ? savedChars / beforeChars : 0,
              afterTokensEstimate: estimateTokens(projection.text),
              hiddenTools: projection.stats.hiddenTools,
              visibleTools: projection.stats.toolNames.length,
              note: '基于此快照采集到的实际 SDK 文本预算；不是一次新的模型请求。',
            });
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
  }, 'prompt-manager: release memory snapshots');
}
