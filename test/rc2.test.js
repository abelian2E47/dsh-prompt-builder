import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { SystemPrompt, renderPrompt } from '@deepseek-ai/dsh-system-prompt';
import { renderToolsSdk } from '@deepseek-ai/dsh-tool-registry-ptc';
import { apply } from '../lib/index.js';
import { parseSdk } from '../lib/sdk.js';
import { countTokens } from '../lib/tokens.js';

const schema = (name, description) => ({
  name, description, parameters: { type: 'object', properties: { path: { type: 'string' } } },
});
const schemas = [schema('read', 'Read'), schema('example', 'Long description'.repeat(12))];

async function host(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dpm-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ctx = new Context();
  let route;
  ctx.provide('profileContext', { dir });
  ctx.provide('connection', { fetch: { register(r) { route = r; return () => {}; } } });
  const value = x => ({ get: () => x });
  new SystemPrompt(ctx, {
    includeHarnessIdentity: value(true), includeRuntimeContext: value(true),
    personaPrefix: value(''), personaSuffix: value(''), toolOrder: value(),
  });
  ctx.systemPrompt.tools(() => ({ schemas }));
  apply(ctx);
  await new Promise(resolve => setImmediate(resolve));
  async function api(body, query = '') {
    const res = await route.fetch(new Request('http://localhost/' + query, body && {
      method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
    }));
    const data = await res.json();
    assert.equal(res.status, 200, data.error);
    return data;
  }
  const { state } = await api();
  const save = () => api({ state, expectedRevision: state.revision });
  const inspect = async (mode, preset) => {
    const result = await api({ action: 'inspect', mode, preset });
    assert.equal(result.ok, true, result.reason);
    return result.snapshot;
  };
  return { prompt: ctx.systemPrompt, api, state, inspect, save, ctx };
}

test('rc2 Native preview uses final schemas and counts only injected declarations', async t => {
  const { inspect, state } = await host(t);
  const snapshot = await inspect('native', state.presets.find(p => p.id === 'minimal'));
  assert.equal(snapshot.tools.length, 2);
  assert.equal(snapshot.sdk.afterTokens, 0);
  assert.equal(snapshot.tools[0].afterTokens, 0);
  assert.ok(snapshot.sdk.beforeTokens > 0);
});

for (const placeholder of [false, true]) {
  test('rc2 Native projection applies to assembly with SDK placeholder = ' + placeholder, async t => {
    const { prompt, state, save } = await host(t);
    if (placeholder) prompt.section({ name: 'tools:sdk', order: 500, text: '' });
    state.activePreset = 'minimal';
    await save();
    const assembly = await prompt.assemble({});
    assert.deepEqual(assembly.tools, []);
    assert.deepEqual(assembly.systemUpdates(), []);
  });
}

test('rc2 PTC parser accepts JSDoc with quotes and unmatched punctuation', () => {
  const tool = schema('my-tool', '# heading');
  tool.parameters.properties.path.description = "don't use ) or >";
  const parsed = parseSdk(renderToolsSdk([tool]));
  assert.equal(parsed.ok, true, parsed.reason);
});

test('rc2 PTC sorting measures projected blocks and leaves direct tools alone', async t => {
  const { prompt, state, save, inspect } = await host(t);
  const text = renderToolsSdk(schemas);
  prompt.section({ name: 'tools:sdk', order: 520, text, interpolate: false });
  assert.equal((await prompt.assemble()).sections.find(s => s.name === 'tools:sdk').text, text);
  const preset = state.presets[0];
  preset.ptcOrder = 'asc';
  const snapshot = await inspect('ptc', preset);
  assert.equal(snapshot.tools[0].name, 'read');
  assert.equal(snapshot.tools[0].afterTokens, countTokens(parseSdk(text).tools[1].fullText));
  preset.tools.example = { description: false, parameters: false };
  preset.ptcOrder = 'desc';
  await save();
  const assembly = await prompt.assemble();
  assert.equal(assembly.tools.length, 2);
  const injected = parseSdk(assembly.sections.find(s => s.name === 'tools:sdk').text);
  assert.deepEqual(injected.names, ['read', 'example']);
  assert.equal(injected.tools[1].description, '');
});

test('sort by rendered text, preserving protected sections and custom tail', async t => {
  const { prompt, state, save, inspect } = await host(t);
  for (const [name, text] of [['a', 'long'], ['b', 'short'], ['c', 'xx']]) {
    prompt.section({ name, text, order: 540 });
  }
  const preset = state.presets[0];
  preset.promptOrder = 'asc';
  preset.sectionEdits = { a: '1234567890', 'harness:identity': 'override' };
  preset.sectionsOff = ['b'];
  preset.prompt = '!';
  await save();
  const assembly = await prompt.assemble();
  assert.match(renderPrompt(assembly), /DeepSeek Harness\.\n\nxx\n\n1234567890\n\n!$/);
  const snapshot = await inspect('native', preset);
  assert.equal(snapshot.sections.find(s => s.isCustom).locked, true);
  assert.equal(snapshot.totals.afterTokens, countTokens(renderPrompt(assembly)));
});

test('invalid interpolated overrides cannot break rc2 rendering', async t => {
  const { prompt, state, save, inspect } = await host(t);
  prompt.section({ name: 'notes', text: 'ok', order: 555 });
  state.presets[0].sectionEdits.notes = '{{missing}}';
  await save();
  assert.match(renderPrompt(await prompt.assemble()), /ok$/);
  const snapshot = await inspect('native');
  assert.match(snapshot.sections.find(s => s.id === 'notes').renderedErrorAfter, /missing/);
});

test('rc2 new sessions use the saved default preset while explicit session overrides win', async t => {
  const { prompt, state, api } = await host(t);
  const saved = await api({
    expectedRevision: state.revision,
    state: {
      ...state,
      activePreset: 'minimal',
      sessionOverrides: { 'session:existing': 'original' },
    },
  });
  assert.equal(saved.state.activePreset, 'minimal');
  const scoped = id => ({ toolStep: { agent: { session: { id } } } });
  const fresh = await prompt.assemble(scoped('fresh-session'));
  assert.deepEqual(fresh.tools, [], 'a new session should inherit the saved default preset');
  const existing = await prompt.assemble(scoped('existing'));
  assert.equal(existing.tools.length, 2, 'an explicit session override should remain unchanged');
});

test('inspect reports token metrics and exposes a live token count endpoint', async t => {
  const { api, inspect, prompt } = await host(t);
  const snapshot = await inspect('native');
  assert.equal(snapshot.tokenizer.encoding, 'o200k_base');
  assert.equal(snapshot.totals.afterTokens, countTokens(renderPrompt(await prompt.assemble())));
  const counted = await api({ action: 'count', text: 'hello world' });
  assert.equal(counted.ok, true);
  assert.equal(counted.tokens, 2);
  assert.equal(counted.tokenizer.library, 'gpt-tokenizer');
});

test('inspect counts special-token literals in prompt text without failing', async t => {
  const { prompt, inspect } = await host(t);
  prompt.section({ name: 'special-tokens', text: 'before <|endoftext|> after', order: 555 });
  const snapshot = await inspect('native');
  const section = snapshot.sections.find(item => item.id === 'special-tokens');
  assert.ok(section.afterTokens > 0);
});
