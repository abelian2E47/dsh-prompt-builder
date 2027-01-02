/**
 * Persistent configuration for dsh-prompt-manager.
 *
 * Only prompt/SDK preferences and named presets live here. The file contains no
 * session history and no model text: snapshots are memory-only in the Host.
 */
import { existsSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

export const STATE_VERSION = 2;
export const CUSTOM_SECTION = 'prompt-manager:custom-prompt';
export const ORIGINAL_ID = 'original';
export const COMPUTER_USE_SECTION = 'computer-use:dsh-cua';
export const COMPUTER_USE_TOOLS = Object.freeze(['cua', 'cua_run_code', 'computer_use']);

/** Names kept visible by the lightweight coding template (name-based; editable). */
export const LIGHT_TOOLS = Object.freeze([
  'bash', 'pwsh', 'read', 'write', 'edit', 'apply_patch', 'str_replace_editor', 'glob', 'grep', 'read_image',
  'job_kill', 'job_list', 'job_output', 'skill', 'ask_user_question', 'todo_write',
]);

const RESEARCH_TOOLS = Object.freeze([
  'read', 'read_image', 'glob', 'grep', 'web_search', 'web_fetch', 'ask_user_question',
]);

export const ASPECTS = Object.freeze(['description', 'parameters', 'output']);
const MAX_PRESETS = 64;
const MAX_TOOLS_PER_PRESET = 4096;
const MAX_SECTIONS_OFF = 1024;
const MAX_PROMPT = 24000;
const MAX_SECTION_EDITS = 256;
const MAX_SECTION_EDIT = 200000;
const MAX_SECTION_EDIT_TOTAL = 500000;
const MAX_SKILLS_OFF = 1024;
const MAX_SKILL_EDITS = 1024;
const MAX_SKILL_EDIT = 20000;
const MAX_SKILL_EDIT_TOTAL = 200000;
const MAX_SKILL_NAME = 128;
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_NAME = 80;
const MAX_DESCRIPTION = 240;
const MAX_ID = 64;
const MAX_TOOL_NAME = 256;
const MAX_SECTION_NAME = 320;
const MAX_SESSION_KEY = 256;
const MAX_SESSION_OVERRIDES = 256;

const isRecord = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const printable = (value, max) => typeof value === 'string'
  && value.length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/.test(value);
const bool = value => typeof value === 'boolean';

function bad(message) {
  const error = new TypeError(message || '配置格式无效。');
  error.status = 422;
  throw error;
}

/** One-time v1 migration: the lightweight coding preset no longer injects Computer Use guidance or tools. */
function hideComputerUseInLightPreset(preset) {
  if (!isRecord(preset) || preset.id !== 'light') return preset;
  const hideTools = (map, defaults) => {
    const next = { ...(map ?? {}) };
    for (const name of COMPUTER_USE_TOOLS) {
      const override = {};
      for (const aspect of ASPECTS) {
        if (defaults[aspect] === true) override[aspect] = false;
      }
      if (Object.keys(override).length > 0) next[name] = { ...(next[name] ?? {}), ...override };
      else delete next[name];
    }
    return next;
  };
  return {
    ...preset,
    sectionsOff: [...new Set([...(preset.sectionsOff ?? []), COMPUTER_USE_SECTION])].sort(),
    tools: hideTools(preset.tools, preset.sdkDefault),
    nativeTools: hideTools(preset.nativeTools, preset.nativeDefault ?? preset.sdkDefault),
  };
}

function aspects(value, fallback) {
  const out = { description: false, parameters: false, output: false };
  for (const aspect of ASPECTS) {
    const raw = value?.[aspect];
    if (raw === undefined) out[aspect] = fallback[aspect];
    else if (bool(raw)) out[aspect] = raw;
    else bad(`预设的工具开关 "${aspect}" 必须是布尔值。`);
  }
  return out;
}

function order(value, label = '注入顺序') {
  if (value === undefined) return 'default';
  if (!['default', 'asc', 'desc'].includes(value)) bad(`${label}必须是 default、asc 或 desc。`);
  return value;
}

function normalizePreset(raw, index) {
  if (!isRecord(raw)) bad(`预设 #${index + 1} 不是对象。`);
  const id = raw.id;
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/i.test(id) || id.length > MAX_ID) {
    bad(`预设 #${index + 1} 的 id 无效。`);
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name || name.length > MAX_NAME || /[\x00-\x1f\x7f]/.test(name)) bad(`预设 "${id}" 的名称无效。`);
  const description = typeof raw.description === 'string' ? raw.description.trim() : '';
  if (description.length > MAX_DESCRIPTION || /[\x00-\x1f\x7f]/.test(description)) {
    bad(`预设 "${id}" 的说明无效或过长。`);
  }
  const normalizeToolMap = (rawDefault, rawMap, fallbackDefault, fallbackMap) => {
    const def = aspects(rawDefault, fallbackDefault);
    if (!isRecord(rawMap ?? {})) bad(`预设 "${id}" 的 tools 必须是对象。`);
    const sourceMap = rawMap ?? fallbackMap ?? {};
    const entries = Object.entries(sourceMap);
    if (entries.length > MAX_TOOLS_PER_PRESET) bad(`预设 "${id}" 的工具项过多。`);
    const out = Object.create(null);
    for (const [toolName, value] of entries) {
      if (!printable(toolName, MAX_TOOL_NAME)) bad(`预设 "${id}" 含无效工具名。`);
      if (!isRecord(value)) bad(`预设 "${id}" 的工具 "${toolName}" 配置必须是对象。`);
      const resolved = aspects(value, def);
      const override = {};
      for (const aspect of ASPECTS) {
        if (resolved[aspect] !== def[aspect]) override[aspect] = resolved[aspect];
      }
      if (Object.keys(override).length > 0) out[toolName] = override;
    }
    return { def, tools: out };
  };
  const ptc = normalizeToolMap(raw.sdkDefault, raw.tools, { description: true, parameters: true, output: true }, {});
  const sdkDefault = ptc.def;
  const tools = ptc.tools;
  const native = normalizeToolMap(raw.nativeDefault, raw.nativeTools, sdkDefault, tools);
  const nativeDefault = native.def;
  const nativeTools = native.tools;
  const rawOff = raw.sectionsOff ?? [];
  if (!Array.isArray(rawOff) || rawOff.length > MAX_SECTIONS_OFF) bad(`预设 "${id}" 的段落开关列表无效。`);
  const sectionsOff = [];
  const seenOff = new Set();
  for (const entry of rawOff) {
    if (!printable(entry, MAX_SECTION_NAME)) bad(`预设 "${id}" 含无效段名。`);
    if (!seenOff.has(entry)) { seenOff.add(entry); sectionsOff.push(entry); }
  }
  sectionsOff.sort();
  const prompt = raw.prompt ?? '';
  if (typeof prompt !== 'string' || prompt.length > MAX_PROMPT || prompt.includes('\0')) {
    bad(`预设 "${id}" 的追加提示词无效或过长。`);
  }
  if (!isRecord(raw.sectionEdits ?? {})) bad(`预设 "${id}" 的段落改写必须是对象。`);
  const rawEdits = raw.sectionEdits ?? {};
  const editEntries = Object.entries(rawEdits);
  if (editEntries.length > MAX_SECTION_EDITS) bad(`预设 "${id}" 的段落改写过多。`);
  const sectionEdits = Object.create(null);
  let editTotal = 0;
  for (const [sectionName, text] of editEntries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!printable(sectionName, MAX_SECTION_NAME)) bad(`预设 "${id}" 含无效的改写段名。`);
    if (typeof text !== 'string' || text.includes('\0') || text.length > MAX_SECTION_EDIT) {
      bad(`预设 "${id}" 的段落 "${sectionName}" 改写无效或过长。`);
    }
    editTotal += text.length;
    if (editTotal > MAX_SECTION_EDIT_TOTAL) bad(`预设 "${id}" 的段落改写总长度过长。`);
    sectionEdits[sectionName] = text;
  }
  const rawSkillsOff = raw.skillsOff ?? [];
  if (!Array.isArray(rawSkillsOff) || rawSkillsOff.length > MAX_SKILLS_OFF) bad(`预设 "${id}" 的 Skill 关闭列表无效。`);
  const skillsOff = [];
  const seenSkills = new Set();
  for (const entry of rawSkillsOff) {
    if (typeof entry !== 'string' || entry.length > MAX_SKILL_NAME || !SKILL_NAME.test(entry)) {
      bad(`预设 "${id}" 含无效 Skill 名称。`);
    }
    if (!seenSkills.has(entry)) { seenSkills.add(entry); skillsOff.push(entry); }
  }
  skillsOff.sort();
  if (!isRecord(raw.skillEdits ?? {})) bad(`预设 "${id}" 的 Skill 说明改写必须是对象。`);
  const skillEditEntries = Object.entries(raw.skillEdits ?? {});
  if (skillEditEntries.length > MAX_SKILL_EDITS) bad(`预设 "${id}" 的 Skill 说明改写过多。`);
  const skillEdits = Object.create(null);
  let skillEditTotal = 0;
  for (const [skillName, text] of skillEditEntries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (skillName.length > MAX_SKILL_NAME || !SKILL_NAME.test(skillName)) bad(`预设 "${id}" 含无效的 Skill 改写名。`);
    if (typeof text !== 'string' || text.includes('\0') || text.length > MAX_SKILL_EDIT) {
      bad(`预设 "${id}" 的 Skill "${skillName}" 说明改写无效或过长。`);
    }
    skillEditTotal += text.length;
    if (skillEditTotal > MAX_SKILL_EDIT_TOTAL) bad(`预设 "${id}" 的 Skill 说明改写总长度过长。`);
    skillEdits[skillName] = text;
  }
  return {
    id, name, description, sdkDefault, tools, nativeDefault, nativeTools, sectionsOff, sectionEdits, prompt,
    promptOrder: order(raw.promptOrder), ptcOrder: order(raw.ptcOrder), nativeOrder: order(raw.nativeOrder),
    skillsOff, skillEdits, skillOrder: order(raw.skillOrder, 'Skill 目录顺序'),
  };
}

/**
 * Validate and normalize a state document. Revision is normalized only for
 * persistence; callers enforce optimistic concurrency with expectedRevision.
 */
export function validate(raw) {
  if (!isRecord(raw)) bad('配置必须是对象。');
  if (raw.version !== 1 && raw.version !== STATE_VERSION) bad(`不支持的配置版本：${String(raw.version)}。`);
  if (!Number.isSafeInteger(raw.revision) || raw.revision < 0 || raw.revision >= Number.MAX_SAFE_INTEGER) {
    bad('配置修订号无效。');
  }
  if (!Array.isArray(raw.presets) || raw.presets.length === 0 || raw.presets.length > MAX_PRESETS) {
    bad('预设列表为空或过多。');
  }
  const presets = raw.presets.map(normalizePreset)
    .map(preset => raw.version === 1 ? hideComputerUseInLightPreset(preset) : preset);
  const ids = new Set();
  const names = new Set();
  for (const preset of presets) {
    if (ids.has(preset.id)) bad(`预设 id 重复：${preset.id}`);
    ids.add(preset.id);
    const lower = preset.name.toLowerCase();
    if (names.has(lower)) bad(`预设名称重复：${preset.name}`);
    names.add(lower);
  }
  if (!ids.has(ORIGINAL_ID)) bad('预设中必须保留 id 为 original 的原版预设（可一键恢复原生行为）。');
  if (typeof raw.activePreset !== 'string' || !ids.has(raw.activePreset)) bad('全局默认预设不存在。');
  if (!isRecord(raw.sessionOverrides ?? {})) bad('会话级覆盖必须是对象。');
  const overrides = raw.sessionOverrides ?? {};
  const overrideEntries = Object.entries(overrides);
  if (overrideEntries.length > MAX_SESSION_OVERRIDES) bad('会话级覆盖过多。');
  const sessionOverrides = Object.create(null);
  for (const [key, presetId] of overrideEntries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!printable(key, MAX_SESSION_KEY)) bad('会话级覆盖的键无效。');
    if (typeof presetId !== 'string' || !ids.has(presetId)) bad(`会话级覆盖引用了不存在的预设：${String(presetId)}`);
    sessionOverrides[key] = presetId;
  }
  return {
    version: STATE_VERSION,
    revision: raw.revision,
    activePreset: raw.activePreset,
    sessionOverrides,
    presets,
  };
}

export function defaultPresets() {
  const full = { description: true, parameters: true, output: true };
  const hidden = { description: false, parameters: false, output: false };
  const compact = { description: true, parameters: true, output: false };
  const allow = (names, selection) => Object.fromEntries(names.map(name => [name, { ...selection }]));
  return [
    { id: ORIGINAL_ID, name: '原版', description: '完整保留 DSH 原生行为，适合对照与排障。' },
    {
      id: 'compact', name: '精简声明',
      description: '保留说明与参数类型，隐藏 PTC 返回类型；Native 维持原生完整声明。',
      sdkDefault: compact, nativeDefault: full,
    },
    {
      id: 'light', name: '轻量编程',
      description: '只保留文件读写、终端、搜索、后台任务与待办等常用工具，并排除 computer use 提示词与工具声明。',
      sdkDefault: hidden, nativeDefault: hidden,
      tools: allow(LIGHT_TOOLS, compact), nativeTools: allow(LIGHT_TOOLS, full),
      sectionsOff: [COMPUTER_USE_SECTION],
    },
    {
      id: 'research', name: '查阅与检索',
      description: '只保留文件读取、搜索、网页检索与提问工具。',
      sdkDefault: hidden, nativeDefault: hidden,
      tools: allow(RESEARCH_TOOLS, compact), nativeTools: allow(RESEARCH_TOOLS, full),
    },
    {
      id: 'minimal', name: '极简（仅文本）',
      description: '隐藏全部工具声明，仅保留 DSH 运行协议，适合纯问答对照。',
      sdkDefault: hidden, nativeDefault: hidden,
    },
  ].map(normalizePreset);
}

export function defaultState() {
  return {
    version: STATE_VERSION,
    revision: 0,
    activePreset: ORIGINAL_ID,
    sessionOverrides: {},
    presets: defaultPresets(),
  };
}

/** Explicit raw-text edit for one section under a preset, or undefined when unedited. */
export function sectionEdit(preset, sectionName) {
  const edits = preset?.sectionEdits;
  return edits && Object.hasOwn(edits, sectionName) ? edits[sectionName] : undefined;
}

/** Explicit description override for one skill under a preset, or undefined when unedited. */
export function skillEdit(preset, skillName) {
  const edits = preset?.skillEdits;
  return edits && Object.hasOwn(edits, skillName) ? edits[skillName] : undefined;
}

/** Effective selection for one SDK tool under a preset. */
export function toolSelection(preset, toolName) {
  const override = preset.tools?.[toolName] ?? {};
  const def = preset.sdkDefault;
  return {
    description: override.description ?? def.description,
    parameters: override.parameters ?? def.parameters,
    output: override.output ?? def.output,
  };
}

/** Effective selection for one non-PTC (native) tool under a preset. */
export function nativeSelection(preset, toolName) {
  const override = preset.nativeTools?.[toolName] ?? {};
  const def = preset.nativeDefault ?? preset.sdkDefault;
  return {
    description: override.description ?? def.description,
    parameters: override.parameters ?? def.parameters,
    output: override.output ?? def.output,
  };
}

export function findPreset(state, id) {
  return state.presets.find(preset => preset.id === id);
}

/** Resolve the effective preset for one assembly/session key. */
export function resolvePreset(state, resolutionKey) {
  const overrideId = resolutionKey ? state.sessionOverrides?.[resolutionKey] : undefined;
  if (overrideId !== undefined) {
    const preset = findPreset(state, overrideId);
    if (preset !== undefined) return { preset, source: 'session', overrideId };
  }
  const preset = findPreset(state, state.activePreset) ?? state.presets[0];
  return { preset, source: 'global', overrideId: null };
}

/**
 * Load a state file. A corrupt/unreadable file is preserved and write-disabled;
 * the in-memory fallback is the native default state.
 */
export function storage(path) {
  let value = defaultState();
  let warning = '';
  let corrupt = false;
  try {
    value = validate(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      corrupt = true;
      warning = '配置文件无法读取或格式无效；已保留原文件并停用写入。可点击“备份并重置”自动保留损坏文件并恢复默认预设，或修复/移走该文件后重新加载插件。';
    }
  }
  const save = (next, expectedRevision) => {
    if (warning) {
      const error = new Error(warning);
      error.status = 423;
      throw error;
    }
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== value.revision) {
      const error = new Error('配置已在别处更新；请刷新后再编辑。');
      error.status = 409;
      throw error;
    }
    const normalized = validate(next);
    normalized.revision = value.revision + 1;
    const tmp = `${path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(tmp, `${JSON.stringify(normalized, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      renameSync(tmp, path);
    } finally {
      try { unlinkSync(tmp); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
    }
    value = normalized;
    return value;
  };
  return {
    path,
    get value() { return value; },
    get warning() { return warning; },
    get corrupt() { return corrupt; },
    /**
     * Store a validated state. `expectedRevision` must match the current file.
     * The stored revision always advances by one.
     */
    save,
    /**
     * Preserve a corrupt file beside the original path and recreate defaults.
     * Nothing is deleted: the broken JSON stays available for manual recovery.
     */
    repair() {
      if (!corrupt && !warning) return { state: value, backup: null };
      let backup = null;
      if (existsSync(path)) {
        backup = `${path}.corrupt-${new Date().toISOString().replace(/[^0-9A-Za-z_-]/g, '-')}.bak`;
        try {
          renameSync(path, backup);
        } catch (error) {
          const failure = new Error(`备份损坏配置失败：${error?.message ?? String(error)}`);
          failure.status = 500;
          throw failure;
        }
      }
      warning = '';
      corrupt = false;
      value = defaultState();
      const state = save(defaultState(), value.revision);
      return { state, backup };
    },
  };
}

/** Parse an imported JSON payload; accepts the stored state or an export envelope. */
export function parseImport(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    const error = new TypeError('导入的 JSON 无法解析。');
    error.status = 400;
    throw error;
  }
  const state = isRecord(parsed) && isRecord(parsed.state) ? parsed.state : parsed;
  if (!isRecord(state)) bad('导入的 JSON 不是预设配置。');
  // Revision in an import is advisory; the live expectedRevision owns concurrency.
  return validate({ ...state, revision: 0 });
}
