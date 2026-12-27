/**
 * Persistent configuration for dsh-prompt-manager.
 *
 * Only prompt/SDK preferences and named presets live here. The file contains no
 * session history and no model text: snapshots are memory-only in the Host.
 */
import { readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

export const STATE_VERSION = 1;
export const CUSTOM_SECTION = 'prompt-manager:custom-prompt';
export const ORIGINAL_ID = 'original';

/** Names kept visible by the lightweight coding template (name-based; editable). */
export const LIGHT_TOOLS = Object.freeze([
  'bash', 'pwsh', 'read', 'write', 'edit', 'apply_patch', 'glob', 'grep', 'read_image',
  'job_kill', 'job_list', 'job_output',
]);

export const ASPECTS = Object.freeze(['description', 'parameters', 'output']);
const MAX_PRESETS = 64;
const MAX_TOOLS_PER_PRESET = 4096;
const MAX_SECTIONS_OFF = 1024;
const MAX_PROMPT = 24000;
const MAX_SECTION_EDITS = 256;
const MAX_SECTION_EDIT = 200000;
const MAX_SECTION_EDIT_TOTAL = 500000;
const MAX_NAME = 80;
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

function normalizePreset(raw, index) {
  if (!isRecord(raw)) bad(`预设 #${index + 1} 不是对象。`);
  const id = raw.id;
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/i.test(id) || id.length > MAX_ID) {
    bad(`预设 #${index + 1} 的 id 无效。`);
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name || name.length > MAX_NAME || /[\x00-\x1f\x7f]/.test(name)) bad(`预设 "${id}" 的名称无效。`);
  const normalizeToolMap = (rawDefault, rawMap, fallbackDefault, fallbackMap) => {
    const def = aspects(rawDefault, fallbackDefault);
    if (!isRecord(rawMap ?? {})) bad(`预设 "${id}" 的 tools 必须是对象。`);
    const sourceMap = rawMap ?? fallbackMap ?? {};
    const entries = Object.entries(sourceMap);
    if (entries.length > MAX_TOOLS_PER_PRESET) bad(`预设 "${id}" 的工具项过多。`);
    const out = {};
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
  const sectionEdits = {};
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
  return { id, name, sdkDefault, tools, nativeDefault, nativeTools, sectionsOff, sectionEdits, prompt };
}

/**
 * Validate and normalize a state document. Revision is normalized only for
 * persistence; callers enforce optimistic concurrency with expectedRevision.
 */
export function validate(raw) {
  if (!isRecord(raw)) bad('配置必须是对象。');
  if (raw.version !== STATE_VERSION) bad(`不支持的配置版本：${String(raw.version)}。`);
  if (!Number.isSafeInteger(raw.revision) || raw.revision < 0 || raw.revision >= Number.MAX_SAFE_INTEGER) {
    bad('配置修订号无效。');
  }
  if (!Array.isArray(raw.presets) || raw.presets.length === 0 || raw.presets.length > MAX_PRESETS) {
    bad('预设列表为空或过多。');
  }
  const presets = raw.presets.map(normalizePreset);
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
  const sessionOverrides = {};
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
  const lightTools = {};
  for (const name of LIGHT_TOOLS) {
    lightTools[name] = { description: true, parameters: true, output: true };
  }
  return [
    {
      id: ORIGINAL_ID,
      name: '原版',
      sdkDefault: { description: true, parameters: true, output: true },
      tools: {},
      nativeDefault: { description: true, parameters: true, output: true },
      nativeTools: {},
      sectionsOff: [],
      sectionEdits: {},
      prompt: '',
    },
    {
      id: 'light',
      name: '轻量编程',
      // New/unlisted tools stay hidden; the common coding tools are enabled.
      sdkDefault: { description: false, parameters: false, output: false },
      tools: lightTools,
      nativeDefault: { description: false, parameters: false, output: false },
      nativeTools: lightTools,
      sectionsOff: [],
      sectionEdits: {},
      prompt: '',
    },
    {
      id: 'minimal',
      name: '最小 SDK',
      sdkDefault: { description: false, parameters: false, output: false },
      tools: {},
      nativeDefault: { description: false, parameters: false, output: false },
      nativeTools: {},
      sectionsOff: [],
      sectionEdits: {},
      prompt: '',
    },
  ];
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
  try {
    value = validate(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      warning = '配置文件无法读取或格式无效；已保留原文件并停用写入。修复或移走该文件后重新加载插件。';
    }
  }
  return {
    path,
    get value() { return value; },
    get warning() { return warning; },
    /**
     * Store a validated state. `expectedRevision` must match the current file.
     * The stored revision always advances by one.
     */
    save(next, expectedRevision) {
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
