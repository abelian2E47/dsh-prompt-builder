import { AsyncLocalStorage } from 'node:async_hooks';
import { sortByTokens } from './order.js';
import { nativeSelection } from './state.js';
import { toolSource } from './sources.js';
import { countTokens } from './tokens.js';

export function projectNative(schemas, preset) {
  const planned = [];
  const projected = [];
  let changed = false;
  for (const schema of schemas) {
    const selected = nativeSelection(preset, schema.name);
    const description = schema.description ?? '';
    const source = toolSource(schema.name);
    const hidden = !selected.description && !selected.parameters;
    let next = schema;
    if (!selected.description && description) next = { ...next, description: '' };
    if (!selected.parameters) next = { ...next, parameters: { type: 'object', properties: {} } };
    const before = JSON.stringify(schema);
    const after = hidden ? '' : next === schema ? before : JSON.stringify(next);
    const totalTokens = countTokens(before);
    const afterTokens = after ? countTokens(after) : 0;
    planned.push({
      name: schema.name, group: source.group, source, sourceLabel: source.label, sourceKnown: source.known,
      description: description.slice(0, 2000), descriptionTruncated: description.length > 2000,
      descriptionTokens: countTokens(description), argsTokens: countTokens(JSON.stringify(schema.parameters ?? {})),
      outputTokens: 0, totalTokens, afterTokens,
      selected, hidden, native: true,
    });
    if (hidden || next !== schema) changed = true;
    if (!hidden) projected.push({ schema: next, tokens: afterTokens });
  }
  sortByTokens(planned, preset.nativeOrder, item => item.afterTokens);
  sortByTokens(projected, preset.nativeOrder, item => item.tokens);
  changed ||= projected.some((item, i) => item.schema !== schemas[i]);
  return { planned, tools: changed ? projected.map(item => item.schema) : schemas };
}

// rc2 deliberately keeps tools outside the presentation waterfall. Decorate
// only this service instance, before the agent constructs its immutable header.
// Async-local state pairs each result with its own waterfall (including nested
// calls) without mutating the context, the tool registry or the ToolStep.
export function observeAssembly(ctx, finish) {
  const calls = new AsyncLocalStorage();
  const service = ctx.systemPrompt;
  const own = Object.getOwnPropertyDescriptor(service, 'assemble');
  const assemble = own?.value ?? Object.getPrototypeOf(service)?.assemble;
  if (typeof assemble !== 'function') return () => false;
  ctx.effect(() => {
    let active = true;
    async function wrapped(context = {}, ...rest) {
      if (!active) return assemble.call(this, context, ...rest);
      const frame = { context };
      const result = await calls.run(frame, () => assemble.call(this, context, ...rest));
      if (!active || !frame.transformed) return result;
      try { return await finish(result, context, frame.transformed); }
      catch { return result; }
    }
    Object.defineProperty(service, 'assemble', { configurable: true, writable: true, value: wrapped });
    return () => {
      active = false;
      if (Object.getOwnPropertyDescriptor(service, 'assemble')?.value !== wrapped) return;
      if (own) Object.defineProperty(service, 'assemble', own);
      else delete service.assemble;
    };
  }, 'prompt-manager: native schema projection');
  return (context, transformed) => {
    const frame = calls.getStore();
    if (!frame || frame.context !== context) return false;
    frame.transformed = transformed;
    return true;
  };
}
