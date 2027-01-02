/**
 * Read-only presentation helpers for system prompt inspection.
 *
 * The official SystemPrompt API exposes names, order, text, and variables, but
 * not the contributing plugin or package. Known repository names list only a
 * reference package; anything else is marked unknown rather than guessed.
 */
import { CUSTOM_SECTION } from './state.js';
import { countTokens } from './tokens.js';

/**
 * Reference package names verified against the installed 0.3.0-rc.5 runtime
 * and the repository sources. A same-name override from another plugin is
 * always possible, so the UI labels these as reference packages, not proof.
 */
export const SECTION_REFERENCES = Object.freeze({
  'harness:identity': 'dsh-system-prompt',
  'deployment:persona-prefix': 'dsh-system-prompt / dsh-persona（可被覆盖）',
  'deployment:persona-suffix': 'dsh-system-prompt / dsh-persona（可被覆盖）',
  'tools:ptc-only': 'dsh-tool-registry-ptc',
  'tools:sdk': 'dsh-tool-registry-ptc',
  'tool:bash': 'dsh-tool-bash',
  'tool:pwsh': 'dsh-tool-pwsh',
  'tool:read': 'dsh-tool-fs',
  'tool:write': 'dsh-tool-fs',
  'tool:edit': 'dsh-tool-fs',
  'tool:apply_patch': 'dsh-tool-fs',
  'tool:glob': 'dsh-tool-fs',
  'tool:grep': 'dsh-tool-fs',
  'tool:read_image': 'dsh-tool-fs',
  'tool:jobs': 'dsh-tool-jobs',
  'tool:goal': 'dsh-tool-goal',
  'tool:schedule': 'dsh-tool-schedule',
  'tool:web_search': 'dsh-tool-web',
  'tool:web_fetch': 'dsh-tool-web',
  'tool:lsp': 'dsh-tool-lsp',
  'tool:session-query': 'dsh-tool-session-query',
  'tool:pty': 'dsh-tool-terminal',
  'tool:pty-panel': 'dsh-tool-terminal-panel',
  'tool:workflow': 'dsh-tool-workflow',
  'tool:ralph': 'dsh-tool-ralph',
  'tool:subagent': 'dsh-tool-subagent',
  'tool:im': 'dsh-im',
  'context:file-reference': 'dsh-file-reference-local',
  'mcp-resource-servers': 'dsh-mcp-resources',
  'structured-output': 'dsh-structured-output（参考）',
  [CUSTOM_SECTION]: 'dsh-prompt-manager（本插件）',
});

export const CONTEXT_REFERENCES = Object.freeze({
  'working-directory': 'dsh-working-directory-context',
  'context:file-reference': 'dsh-file-reference-local',
  'sandbox:policy': 'dsh-sandbox-policy',
  'approval:policy': 'dsh-user-approval',
  'subagent:delegation': 'dsh-subagent',
  'subagent:identity': 'dsh-tool-subagent-control',
  'harness:source': 'dsh-harness-dev-context',
  'web-surface': 'dsh-harness-dev-context',
  'plugin:cli': 'dsh-plugin-manager（参考）',
});

const PROTECTED_NAME = /(?:^|[^a-z0-9])(?:safety|security|policy|policies|approval|approvals|permission|permissions|sandbox|guardrails?|authorization|trust|identity|protocol|structured-output|output-format)(?:$|[^a-z0-9])/i;

function referenceGroup(reference) {
  return String(reference || '').split(' / ')[0].replace(/（.*?）/g, '').trim();
}

function prefixGroup(name) {
  const at = name.indexOf(':');
  return at > 0 ? name.slice(0, at) : '';
}

export function sectionSource(name) {
  if (Object.hasOwn(SECTION_REFERENCES, name)) {
    const reference = SECTION_REFERENCES[name];
    const group = referenceGroup(reference) || reference;
    return {
      known: true,
      inferred: false,
      reference,
      group,
      groupLabel: `参考插件：${group}（非实际注册者证明，同名段可被覆盖）`,
      label: `参考包：${reference}（非实际注册者证明，同名段可被覆盖）`,
    };
  }
  const prefix = prefixGroup(name);
  const group = prefix ? `前缀 ${prefix}` : '未归属段';
  return {
    known: false,
    inferred: true,
    reference: null,
    group,
    groupLabel: prefix
      ? `推断插件分组：段名前缀 ${prefix}:*（官方 API 不提供实际注册者）`
      : '推断插件分组：未归属段（官方 API 不提供实际注册者）',
    label: '未知（官方 API 仅提供段名，不提供来源插件或源文件）',
  };
}

export function contextSource(name) {
  if (Object.hasOwn(CONTEXT_REFERENCES, name)) {
    const reference = CONTEXT_REFERENCES[name];
    const group = referenceGroup(reference) || reference;
    return {
      known: true,
      inferred: false,
      reference,
      group,
      groupLabel: `参考插件：${group}（非实际注册者证明）`,
      label: `参考包：${reference}（非实际注册者证明）`,
    };
  }
  const prefix = prefixGroup(name);
  return {
    known: false,
    inferred: true,
    reference: null,
    group: prefix ? `前缀 ${prefix}` : '未归属上下文',
    groupLabel: '推断插件分组：未归属上下文（官方 API 仅提供上下文名）',
    label: '未知（官方 API 仅提供上下文名）',
  };
}

/**
 * Reference/inferred source metadata for one PTC SDK binding. The official SDK
 * text and tool definitions do not expose the registering plugin, so known
 * built-in tools use the verified reference table and everything else is an
 * explicit name-prefix/MCP inference.
 */
export function toolSource(name) {
  const key = `tool:${name}`;
  if (Object.hasOwn(SECTION_REFERENCES, key)) {
    const reference = SECTION_REFERENCES[key];
    const group = referenceGroup(reference) || reference;
    return {
      known: true,
      inferred: false,
      reference,
      group,
      groupLabel: `参考插件：${group}（非实际注册者证明）`,
      label: `参考包：${reference}（非实际注册者证明；官方 API 不提供工具来源插件）`,
    };
  }
  const mcp = /^mcp__([^_](?:.*?))__(.+)$/.exec(name);
  if (mcp) {
    const group = `MCP · ${mcp[1]}`;
    return {
      known: false,
      inferred: true,
      reference: null,
      group,
      groupLabel: `推断插件分组：${group}（按工具名推断，非实际注册者证明）`,
      label: `未知（按 MCP 前缀推断：${mcp[1]}；官方 API 不提供来源插件）`,
    };
  }
  const prefix = /^([A-Za-z][A-Za-z0-9-]*)(?:[_.:/-])(.+)$/.exec(name);
  if (prefix) {
    const group = `前缀 · ${prefix[1]}`;
    return {
      known: false,
      inferred: true,
      reference: null,
      group,
      groupLabel: `推断插件分组：${group}（按工具名前缀推断，非实际注册者证明）`,
      label: `未知（按工具名前缀推断：${prefix[1]}；官方 API 不提供来源插件）`,
    };
  }
  return {
    known: false,
    inferred: true,
    reference: null,
    group: '未分组工具',
    groupLabel: '推断插件分组：未分组工具（官方 API 不提供来源插件）',
    label: '未知（官方 API 不提供来源插件；按名称无法推断分组）',
  };
}

/**
 * Reason a section must stay untouched by user toggles. Unknown sections are
 * not locked (the user can inspect their raw content before disabling), but
 * safety/permission/runtime-protocol names and complete/retire sections are.
 */
export function lockReason(section) {
  if (section.complete === true) return '完整提示词（complete）模式：宿主独占最终提示词，插件不能修改。';
  if (section.name === CUSTOM_SECTION) return '由预设的“追加系统提示词”管理；清空追加文本即可撤回本插件段。';
  if (section.retire === true) return '宿主撤销通知（retire）：由注册生命周期产生，不能修改。';
  if (section.name === 'tools:sdk') return '由下方 SDK 面板管理；段级开关锁定以保留 run_code 调用指南。';
  if (section.name === 'tools:ptc-only') return 'PTC 路由协议：声明只有 run_code 可直接调用，保留运行协议。';
  if (section.name === 'harness:identity') return 'harness 身份段：运行协议与身份相关，避免破坏。';
  if (PROTECTED_NAME.test(section.name)) return '名称命中安全/权限/策略/运行协议保护规则，避免破坏。';
  return '';
}

export function idOf(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' || typeof value === 'number') return String(value).slice(0, 256);
  if (typeof value === 'object' && (typeof value.id === 'string' || typeof value.id === 'number')) {
    return String(value.id).slice(0, 256);
  }
  return null;
}

export function scopeInfo(context) {
  const sessionId = idOf(context?.session?.id)
    ?? idOf(context?.toolStep?.agent?.session?.id)
    ?? idOf(context?.scope?.session?.id);
  const agentId = idOf(context?.toolStep?.agent?.id) ?? idOf(context?.scope?.agent?.id) ?? null;
  const scopeId = idOf(context?.scope?.id) ?? (typeof context?.scope === 'string' ? context.scope : null);
  const resolutionKey = sessionId ? `session:${sessionId}` : agentId ? `agent:${agentId}` : null;
  const key = resolutionKey ?? 'unscoped';
  let label;
  if (sessionId) label = `会话 ${sessionId}`;
  else if (agentId) label = `Agent ${agentId}（未提供会话 id）`;
  else if (scopeId) label = `作用域 ${scopeId}`;
  else label = '无作用域（仅注册表组装）';
  return {
    key,
    resolutionKey,
    sessionId,
    agentId,
    scopeId,
    label,
    scopeKind: sessionId ? 'session' : agentId ? 'agent' : scopeId ? 'scope' : 'unscoped',
  };
}

const VARIABLE_NAME = /^[a-z][a-z0-9_]*$/;
const GROUP_AT = /^\{\{([^{}]*)\}\}/;

function interpolateText(text, variables, label) {
  let result = '';
  let last = 0;
  for (let open = text.indexOf('{{'); open >= 0; open = text.indexOf('{{', last)) {
    const group = GROUP_AT.exec(text.slice(open));
    if (group === null) {
      if (text.indexOf('}}', open + 2) >= 0) throw new Error(`malformed prompt variable reference in "${label}"`);
      result += text.slice(last, open + 2);
      last = open + 2;
      continue;
    }
    const name = group[0].slice(2, -2);
    if (!VARIABLE_NAME.test(name)) throw new Error(`malformed prompt variable "{{${name}}}" in "${label}"`);
    if (!Object.hasOwn(variables, name)) throw new Error(`unknown prompt variable "{{${name}}}" in "${label}"`);
    const value = variables[name];
    if (value === undefined) throw new Error(`prompt variable "{{${name}}}" has no value in "${label}"`);
    result += text.slice(last, open) + value;
    last = open + group[0].length;
  }
  return result + text.slice(last);
}

/**
 * Resolve one section/context text like the official renderer, returning an
 * error instead of throwing so inspection never breaks a model request.
 */
export function renderText(entry, variables, label = entry.name) {
  try {
    const raw = typeof entry?.text === 'string' ? entry.text : String(entry?.text ?? '');
    const interpolated = entry?.interpolate === false ? raw : interpolateText(raw, variables ?? {}, label);
    return { text: interpolated.trim(), error: '' };
  } catch (error) {
    const raw = typeof entry?.text === 'string' ? entry.text : String(entry?.text ?? '');
    return { text: raw.trim(), error: error?.message ?? String(error) };
  }
}

/** Render a full system prompt the same way official `renderPrompt()` does. */
export function renderPromptLikeOfficial(presentation) {
  const variables = presentation?.variables ?? {};
  const errors = [];
  const parts = [];
  for (const section of presentation?.sections ?? []) {
    if (section?.retire) continue;
    const rendered = renderText(section, variables);
    if (rendered.error) errors.push({ name: section.name, error: rendered.error });
    if (rendered.text.length > 0) parts.push(rendered.text);
  }
  return { text: parts.join('\n\n'), errors };
}

export function renderContextSnapshotLikeOfficial(presentation) {
  const variables = presentation?.variables ?? {};
  const parts = [];
  for (const context of presentation?.contexts ?? []) {
    const rendered = renderText(context, variables, `context "${context.name}"`);
    if (rendered.text.length > 0) parts.push(rendered.text);
  }
  if (parts.length === 0) return '';
  return `Current runtime context. This snapshot supersedes earlier runtime-context snapshots.\n\n${parts.join('\n\n')}`;
}

export function hasTemplateVariables(text) {
  return typeof text === 'string' && /\{\{[^{}]*\}\}/.test(text);
}

export function variableSummary(variables) {
  return Object.entries(variables ?? {}).map(([name, value]) => ({
    name,
    defined: value !== undefined,
    tokens: typeof value === 'string' ? countTokens(value) : 0,
  }));
}

export function compactPreview(text, max = 120) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}
