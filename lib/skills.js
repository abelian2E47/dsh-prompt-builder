/**
 * Skill catalog inspection and preset overrides.
 *
 * DSH publishes skill summaries to the model as a durable user-role
 * <available_skills> catalog (tool-skill), separate from system prompt
 * sections. The registry is the single source for those summaries, so the
 * plugin wraps its snapshot/get methods and applies the active preset's
 * skill switches, description edits, and token-based order at that boundary.
 * Cached registry output is never rebuilt; only the returned view is adjusted.
 */
import { countTokens, tokenizerInfo } from './tokens.js';
import { resolvePreset, skillEdit } from './state.js';

export const SKILL_CATALOG_DESCRIPTION_MAX = 500;

const SOURCE_LABELS = Object.freeze({
  'project-dsh': '项目 · .dsh/skills',
  'project-agents': '项目 · .agents/skills',
  'user-dsh': '用户 · .dsh/skills',
  'user-agents': '用户 · .agents/skills',
  bundled: '内置 Skill',
  runtime: '运行时 Skill',
  custom: '自定义来源',
});

export function skillSourceLabel(source) {
  const value = typeof source === 'string' ? source : '';
  if (Object.hasOwn(SOURCE_LABELS, value)) return SOURCE_LABELS[value];
  return value ? '其他来源 · ' + value : '来源未知';
}

/** Mirrors tool-skill's catalogDescription(): collapse whitespace and cap length. */
export function normalizeSkillDescription(value, maxLength = SKILL_CATALOG_DESCRIPTION_MAX) {
  const normalized = String(value ?? '').replace(/\s+/g, ' ').trim();
  const limit = Number.isFinite(maxLength) && maxLength >= 3 ? maxLength : SKILL_CATALOG_DESCRIPTION_MAX;
  return normalized.length <= limit ? normalized : `${normalized.slice(0, limit - 3)}...`;
}

export function escapeCatalogText(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function skillCatalogLine(name, description, maxLength = SKILL_CATALOG_DESCRIPTION_MAX) {
  return `- \`${name}\`: ${escapeCatalogText(normalizeSkillDescription(description, maxLength))}`;
}

export function renderInitialSkillCatalog(skills, incomplete = false, maxLength = SKILL_CATALOG_DESCRIPTION_MAX) {
  const lines = [
    '<system-reminder>',
    skills.length === 0
      ? 'No skills could be confirmed in this discovery attempt.'
      : 'A skill is a reusable set of task-specific instructions. The following skills are available in this session:',
    '',
    '<available_skills>',
    ...skills.map(skill => skillCatalogLine(skill.name, skill.description, maxLength)),
    '</available_skills>',
    '',
  ];
  if (incomplete) {
    lines.push('Some skills could not be checked. Only confirmed skills are listed; a lower-priority definition of the same name may be selected when a preferred source is unavailable. Discovery will be retried on the next request.', '');
  }
  lines.push(
    skills.length === 0
      ? 'Wait for an updated catalog before calling the `skill` tool. Do not infer skill instructions from an empty catalog.'
      : "If the user names a skill, or the task clearly matches a skill's description, call the `skill` tool with the exact skill name before taking task actions. Load all applicable skills, then follow their full instructions. This catalog contains summaries only; do not infer or follow a skill's instructions until it has been loaded.",
    'A user may also invoke a skill directly; its <skill_content> block then appears in this conversation. Follow it, and do not call the `skill` tool again for that skill.',
    '</system-reminder>',
  );
  return lines.join('\n');
}

function measureSkill(skill, maxLength) {
  return countTokens(skillCatalogLine(skill.name, skill.description, maxLength));
}

function sortSkillList(items, order, measure) {
  if (order !== 'asc' && order !== 'desc') return items;
  const sign = order === 'asc' ? 1 : -1;
  return items
    .map((item, index) => ({ item, index, size: measure(item) }))
    .sort((a, b) => sign * (a.size - b.size) || a.index - b.index)
    .map(entry => entry.item);
}

/** Apply one preset's skill switches, description edits, and order to a summary list. */
export function applySkillOverrides(skills, preset, maxLength = SKILL_CATALOG_DESCRIPTION_MAX) {
  if (!Array.isArray(skills)) return [];
  const off = new Set(Array.isArray(preset?.skillsOff) ? preset.skillsOff : []);
  const edits = preset?.skillEdits && typeof preset.skillEdits === 'object' ? preset.skillEdits : {};
  const kept = [];
  for (const skill of skills) {
    if (!skill || typeof skill.name !== 'string' || off.has(skill.name)) continue;
    const edited = Object.hasOwn(edits, skill.name);
    kept.push(edited ? { ...skill, description: edits[skill.name] } : skill);
  }
  return sortSkillList(kept, preset?.skillOrder, skill => measureSkill(skill, maxLength));
}

/** Preset resolved for a skill lookup, only when the lookup names a live Agent. */
export function presetForSkillLookup(state, options) {
  const sessionId = options?.scope?.session?.id;
  if (typeof sessionId !== 'string' || sessionId.length === 0) return null;
  return resolvePreset(state, `session:${sessionId}`).preset;
}

/**
 * Inspect the raw registry snapshot and describe it for the management UI.
 * Disabled skills stay visible (marked off) so they can be re-enabled.
 */
export function describeSkillCatalog(rawSkills, complete, preset, options = {}) {
  const maxLength = Number.isFinite(options.catalogDescriptionMaxLength) && options.catalogDescriptionMaxLength >= 3
    ? options.catalogDescriptionMaxLength
    : SKILL_CATALOG_DESCRIPTION_MAX;
  const off = new Set(Array.isArray(preset?.skillsOff) ? preset.skillsOff : []);
  const edits = preset?.skillEdits && typeof preset.skillEdits === 'object' ? preset.skillEdits : {};
  const entries = (Array.isArray(rawSkills) ? rawSkills : []).map(skill => {
    const name = typeof skill?.name === 'string' ? skill.name : '';
    const rawDescription = typeof skill?.description === 'string' ? skill.description : '';
    const edited = Object.hasOwn(edits, name);
    const effectiveDescription = edited ? edits[name] : rawDescription;
    const line = skillCatalogLine(name, effectiveDescription, maxLength);
    const invocation = skill?.invocation ?? {};
    return {
      name,
      description: rawDescription,
      effectiveDescription,
      edited,
      disabled: off.has(name),
      modelInvocable: invocation.modelInvocable === true,
      userInvocable: invocation.userInvocable === true,
      provider: typeof skill?.provider === 'string' ? skill.provider : '',
      source: typeof skill?.source === 'string' ? skill.source : '',
      sourceLabel: skillSourceLabel(skill?.source),
      path: typeof skill?.path === 'string' ? skill.path : null,
      whenToUse: typeof skill?.whenToUse === 'string' ? skill.whenToUse : '',
      descriptionTokens: countTokens(effectiveDescription),
      rawDescriptionTokens: countTokens(rawDescription),
      catalogLine: line,
      catalogTokens: countTokens(line),
      rawCatalogTokens: countTokens(skillCatalogLine(name, rawDescription, maxLength)),
    };
  });
  const ordered = sortSkillList(entries, preset?.skillOrder, entry => entry.catalogTokens);
  const visible = ordered.filter(entry => entry.modelInvocable && !entry.disabled);
  const catalogEntries = visible.map(entry => ({ name: entry.name, description: entry.effectiveDescription }));
  const isComplete = complete !== false;
  const catalogTokens = (visible.length === 0 && isComplete)
    ? 0
    : countTokens(renderInitialSkillCatalog(catalogEntries, !isComplete, maxLength));
  return {
    available: true,
    complete: isComplete,
    descriptionMaxLength: maxLength,
    entries: ordered,
    count: ordered.length,
    visibleCount: visible.length,
    catalogEntryTokens: visible.reduce((sum, entry) => sum + entry.catalogTokens, 0),
    catalogTokens,
    catalogNote: '目录 Token 按 tool-skill 默认的 500 字符描述上限与初始目录模板计算；实际以宿主配置和历史目录替换为准。',
    tokenizer: tokenizerInfo(),
  };
}

const originals = new WeakMap();

function methodOf(service, name) {
  let cursor = service;
  while (cursor && cursor !== Object.prototype) {
    const descriptor = Object.getOwnPropertyDescriptor(cursor, name);
    if (descriptor && typeof descriptor.value === 'function') return descriptor;
    cursor = Object.getPrototypeOf(cursor);
  }
  return null;
}

/** Bound original registry snapshot, or the current method when not wrapped. */
export function rawSkillSnapshot(service) {
  if (!service) return null;
  const entry = originals.get(service);
  const fn = entry?.snapshot ?? methodOf(service, 'snapshot')?.value;
  return typeof fn === 'function' ? fn.bind(service) : null;
}

/**
 * Wrap one SkillRegistry instance so model-facing lookups follow the preset of
 * the Agent in options.scope. Returns a disposer, or null when unavailable.
 */
export function wrapSkillService(service, getState) {
  if (!service || typeof service !== 'object' || originals.has(service)) return null;
  const ownSnapshot = Object.getOwnPropertyDescriptor(service, 'snapshot');
  const ownGet = Object.getOwnPropertyDescriptor(service, 'get');
  const rawSnapshot = methodOf(service, 'snapshot')?.value;
  const rawGet = methodOf(service, 'get')?.value;
  if (typeof rawSnapshot !== 'function' || typeof rawGet !== 'function') return null;
  originals.set(service, { snapshot: rawSnapshot, get: rawGet });

  const wrappedSnapshot = async function snapshotWithPreset(options = {}) {
    const result = await rawSnapshot.call(service, options);
    let preset = null;
    try { preset = presetForSkillLookup(getState(), options); } catch { preset = null; }
    if (!preset || !result || !Array.isArray(result.skills)) return result;
    return { ...result, skills: applySkillOverrides(result.skills, preset) };
  };
  const wrappedGet = async function getWithPreset(name, options = {}) {
    let preset = null;
    try { preset = presetForSkillLookup(getState(), options); } catch { preset = null; }
    if (preset && Array.isArray(preset.skillsOff) && preset.skillsOff.includes(name)) return undefined;
    const skill = await rawGet.call(service, name, options);
    if (!skill || !preset) return skill;
    const edited = skillEdit(preset, name);
    return edited === undefined ? skill : { ...skill, description: edited };
  };

  Object.defineProperty(service, 'snapshot', { configurable: true, writable: true, value: wrappedSnapshot });
  Object.defineProperty(service, 'get', { configurable: true, writable: true, value: wrappedGet });
  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    let removed = false;
    try {
      if (Object.getOwnPropertyDescriptor(service, 'snapshot')?.value === wrappedSnapshot) {
        if (ownSnapshot) Object.defineProperty(service, 'snapshot', ownSnapshot);
        else delete service.snapshot;
        removed = true;
      }
      if (Object.getOwnPropertyDescriptor(service, 'get')?.value === wrappedGet) {
        if (ownGet) Object.defineProperty(service, 'get', ownGet);
        else delete service.get;
        removed = true;
      }
    } catch { /* the service may already be disposed */ }
    if (removed) originals.delete(service);
  };
}
