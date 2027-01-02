import { lockReason, renderText } from './sources.js';
import { countTokens } from './tokens.js';

/** Stable in-place sort by a derived token count. */
export function sortByTokens(items, order, measure) {
  if (order !== 'asc' && order !== 'desc') return items;
  const sign = order === 'asc' ? 1 : -1;
  const keyed = items.map((item, index) => ({ item, index, size: measure(item) }));
  keyed.sort((a, b) => sign * (a.size - b.size) || a.index - b.index);
  for (let i = 0; i < keyed.length; i++) items[i] = keyed[i].item;
  return items;
}

function assignGap(entries, order, lower, upper) {
  const n = entries.length;
  if (n === 0) return null;
  const sorted = [...entries].sort((a, b) => {
    const diff = (a.size - b.size) * (order === 'asc' ? 1 : -1);
    return diff || a.index - b.index;
  });
  const values = [];
  if (Number.isFinite(lower) && Number.isFinite(upper)) {
    if (upper <= lower) return null;
    const width = upper - lower;
    for (let rank = 0; rank < n; rank++) values.push(lower + width * (rank + 1) / (n + 1));
  } else if (Number.isFinite(lower)) {
    for (let rank = 0; rank < n; rank++) values.push(lower + rank + 1);
  } else if (Number.isFinite(upper)) {
    for (let rank = 0; rank < n; rank++) values.push(upper - (n - rank));
  } else {
    for (let rank = 0; rank < n; rank++) values.push(rank + 1);
  }
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i])) return null;
    if (Number.isFinite(lower) && values[i] <= lower) return null;
    if (Number.isFinite(upper) && values[i] >= upper) return null;
    if (i > 0 && values[i] <= values[i - 1]) return null;
  }
  return { sorted, values };
}

/**
 * Sort injected, editable prompt sections by their rendered token count.
 *
 * The host re-sorts the waterfall result by numeric `order` and then name. We
 * therefore keep protected / empty / error sections untouched and only assign
 * fresh fractional orders to movable sections inside each gap between two
 * protected anchors. This reorders real sections whose original orders differ
 * (the normal case) instead of only sections sharing an identical order.
 *
 * Returns true when at least one section was reassigned. A gap whose anchors
 * have equal order numbers has no numeric room to interleave and is left as-is.
 */
export function orderSections(sections, variables, order) {
  if (order !== 'asc' && order !== 'desc') return false;
  const items = sections.map((section, index) => {
    if (!section) return { section, index, kind: 'skip' };
    if (lockReason(section)) {
      const rendered = renderText(section, variables);
      return { section, index, kind: section.retire || rendered.text ? 'anchor' : 'skip' };
    }
    const rendered = renderText(section, variables);
    if (rendered.error) return { section, index, kind: 'anchor' };
    if (!rendered.text) return { section, index, kind: 'skip' };
    return { section, index, kind: 'move', size: countTokens(rendered.text) };
  });

  let changed = false;
  let previousAnchor = null;
  let buffer = [];
  const flush = upperAnchor => {
    if (buffer.length < 2) { buffer = []; return; }
    const lower = previousAnchor?.section?.order;
    const upper = upperAnchor?.section?.order;
    const numeric = (lower === undefined || (typeof lower === 'number' && Number.isFinite(lower)))
      && (upper === undefined || (typeof upper === 'number' && Number.isFinite(upper)));
    const result = numeric ? assignGap(buffer, order, lower, upper) : null;
    if (result !== null && result.sorted.some((entry, i) => entry.index !== buffer[i].index)) {
      for (let i = 0; i < result.sorted.length; i++) {
        const entry = result.sorted[i];
        sections[entry.index] = { ...entry.section, order: result.values[i] };
        changed = true;
      }
    }
    buffer = [];
  };

  for (const item of items) {
    if (item.kind === 'anchor') {
      flush(item);
      previousAnchor = item;
    } else if (item.kind === 'move') {
      buffer.push(item);
    }
  }
  flush(null);
  return changed;
}
