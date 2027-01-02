import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { SystemPrompt, renderPrompt } from '@deepseek-ai/dsh-system-prompt';
import { renderToolsSdk } from '@deepseek-ai/dsh-tool-registry-ptc';
import { apply } from '../lib/index.js';
import { orderSections } from '../lib/order.js';
import { parseSdk, projectSdk } from '../lib/sdk.js';
import { countTokens } from '../lib/tokens.js';
import {
  COMPUTER_USE_SECTION, defaultPresets, defaultState, nativeSelection, resolvePreset, storage, toolSelection, validate,
} from '../lib/state.js';
import { renderPromptLikeOfficial } from '../lib/sources.js';

const schema = (name, description) => ({
  name, description, parameters: { type: 'object', properties: { path: { type: 'string' } } },
});
const schemas = [schema('read', 'Read'), schema('example', 'Long description'.repeat(12))];

test('prompt sorting reorders sections with different original orders and keeps anchors', () => {
  const sections = [
    { name: 'harness:identity', order: -1000, text: 'You are an AI agent powered by DeepSeek Harness.' },
    { name: 'c', order: 100, text: '1234567890' },
    { name: 'a', order: 200, text: 'xx' },
    { name: 'b', order: 300, text: '1234' },
    { name: 'tools:sdk', order: 5000, text: 'SDK', interpolate: false },
    { name: 'prompt-manager:custom-prompt', order: 10201, text: '!', interpolate: false },
  ];
  assert.equal(orderSections(sections, {}, 'asc'), true);
  sections.sort((a, b) => a.order - b.order || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  assert.equal(renderPromptLikeOfficial({ sections }).text,
    'You are an AI agent powered by DeepSeek Harness.\n\nxx\n\n1234\n\n1234567890\n\nSDK\n\n!');
  assert.equal(sections.at(-1).name, 'prompt-manager:custom-prompt');
  assert.equal(sections.at(-1).order, 10201);
});

test('prompt sorting is a no-op for default order and does not split equal-order anchors', () => {
  const sections = [
    { name: 'a', order: 10, text: 'long text' },
    { name: 'harness:identity', order: 20, text: 'anchor' },
    { name: 'b', order: 30, text: 'x' },
    { name: 'tools:sdk', order: 20, text: 'sdk', interpolate: false },
    { name: 'c', order: 40, text: 'yy' },
  ];
  assert.equal(orderSections(sections, {}, 'default'), false);
  assert.equal(orderSections(sections, {}, 'asc'), false);
  assert.deepEqual(sections.map(section => section.order), [10, 20, 30, 20, 40]);
});

test('token counting uses the o200k_base BPE encoding and treats special-token text as ordinary prose', () => {
  assert.equal(countTokens(''), 0);
  assert.equal(countTokens(null), 0);
  assert.equal(countTokens('hello world'), 2);
  assert.equal(countTokens('你好世界'), 2);
  assert.equal(countTokens('<|endoftext|>'), 7);
});

test('prompt sorting orders sections by token count rather than UTF-16 length', () => {
  const sections = [
    { name: 'short-cjk', order: 10, text: '这是一段中文' },
    { name: 'long-ascii', order: 20, text: 'abcdefghij' },
  ];
  assert.ok('abcdefghij'.length > '这是一段中文'.length);
  assert.ok(countTokens('abcdefghij') < countTokens('这是一段中文'));
  assert.equal(orderSections(sections, {}, 'asc'), true);
  sections.sort((a, b) => a.order - b.order);
  assert.deepEqual(sections.map(section => section.name), ['long-ascii', 'short-cjk']);
});

test('legacy map SDK parser handles comments/slashes and projects hidden tools', () => {
  const legacy = [
    '```ts',
    'interface ToolArgsMap {',
    '  /** Read a file */',
    '  "read": { path: string; /* / comment */ };',
    '  "bash": { command: string; };',
    '}',
    'interface ToolOutputMap {',
    '  /** Read output */',
    '  "read": string;',
    '  "bash": string;',
    '}',
    '```',
    'type ToolName = keyof ToolArgsMap | keyof ToolOutputMap',
    'type ToolMap = { [K in ToolName]: (args: ToolArgsMap[K]) => Promise<ToolOutputMap[K]>; }',
  ].join('\n');
  const parsed = parseSdk(legacy);
  assert.equal(parsed.ok, true, parsed.reason);
  assert.deepEqual(parsed.names, ['read', 'bash']);
  const projected = projectSdk(parsed, name => name === 'read'
    ? { description: false, parameters: false, output: false }
    : { description: true, parameters: true, output: true });
  assert.equal(projected.ok, true, projected.reason);
  assert.equal(projected.changed, true);
  assert.equal(projected.text.includes('"read"'), false);
  assert.equal(projected.text.includes('"bash"'), true);
  assert.equal(projected.stats.byName.get('read').afterTokens, 0);
});

test('rc2 section SDK supports projection by aspect and token sorting', () => {
  const toolSchemas = [
    { ...schema('alpha', 'alpha tool'), output: { type: 'string' } },
    { ...schema('beta', 'a much longer beta description'), output: { type: 'string' } },
  ];
  const text = renderToolsSdk(toolSchemas);
  const parsed = parseSdk(text);
  assert.equal(parsed.ok, true, parsed.reason);
  const projected = projectSdk(parsed,
    name => name === 'alpha'
      ? { description: false, parameters: true, output: false }
      : { description: true, parameters: false, output: false },
    'asc');
  assert.equal(projected.ok, true, projected.reason);
  assert.equal(projected.changed, true);
  const first = projected.text.indexOf('Available `run_code` tool `alpha`');
  const second = projected.text.indexOf('Available `run_code` tool `beta`');
  assert.ok(first > 0 && second > first, 'shorter projected block should be injected first');
  assert.match(projected.text, /tools\.alpha: \(args: \{[\s\S]*?\) => Promise<unknown>/);
});

test('rc2 default presets migrate and keep Native declarations intact', () => {
  const old = {
    version: 1, revision: 2, activePreset: 'light', sessionOverrides: {},
    presets: [
      { id: 'original', name: '原版', sdkDefault: { description: true, parameters: true, output: true }, tools: {} },
      { id: 'light', name: '轻量', sdkDefault: { description: false, parameters: false, output: false },
        tools: { read: { description: true, parameters: true, output: true } } },
    ],
  };
  const normalized = validate(old);
  assert.equal(normalized.version, 2);
  assert.equal(normalized.presets[0].promptOrder, 'default');
  assert.equal(normalized.presets[0].nativeDefault.description, true);
  assert.equal(normalized.presets[1].nativeTools.read.description, true);
  assert.equal(normalized.presets[1].description, '');
  assert.ok(normalized.presets[1].sectionsOff.includes(COMPUTER_USE_SECTION));
  for (const name of ['cua', 'cua_run_code', 'computer_use']) {
    assert.deepEqual(toolSelection(normalized.presets[1], name), { description: false, parameters: false, output: false });
    assert.deepEqual(nativeSelection(normalized.presets[1], name), { description: false, parameters: false, output: false });
  }

  const templates = defaultPresets();
  const compact = templates.find(p => p.id === 'compact');
  assert.equal(compact.nativeDefault.description, true);
  assert.equal(compact.nativeDefault.parameters, true);
  assert.equal(compact.sdkDefault.description, true);
  assert.equal(compact.sdkDefault.output, false);
  assert.ok(compact.description.length > 0);
  assert.equal(templates.find(p => p.id === 'minimal').name, '极简（仅文本）');
  assert.ok(templates.find(p => p.id === 'light').tools.str_replace_editor);
  assert.ok(templates.find(p => p.id === 'light').tools.todo_write);
  const lightTemplate = templates.find(p => p.id === 'light');
  assert.ok(lightTemplate.sectionsOff.includes(COMPUTER_USE_SECTION));
  assert.deepEqual(toolSelection(lightTemplate, 'cua'), { description: false, parameters: false, output: false });
  assert.deepEqual(nativeSelection(lightTemplate, 'cua_run_code'), { description: false, parameters: false, output: false });
});

test('new sessions resolve to the saved default preset while explicit overrides stay isolated', () => {
  const state = defaultState();
  state.activePreset = 'minimal';
  state.sessionOverrides['session:existing'] = 'original';
  assert.equal(resolvePreset(state, 'session:new').preset.id, 'minimal');
  assert.equal(resolvePreset(state, 'session:new').source, 'global');
  assert.equal(resolvePreset(state, 'session:existing').preset.id, 'original');
  state.activePreset = 'light';
  assert.equal(resolvePreset(state, 'session:another-new').preset.id, 'light');
});

test('storage preserves a corrupt file and repair re-enables saving', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dpm-core-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'dsh-prompt-manager.json');
  writeFileSync(file, '{ not-json', 'utf8');
  const store = storage(file);
  assert.equal(store.corrupt, true);
  assert.ok(store.warning.length > 0);
  assert.throws(() => store.save(defaultState(), 0), error => error.status === 423);
  const repaired = store.repair();
  assert.ok(repaired.backup && repaired.backup.includes('.corrupt-'));
  assert.equal(readFileSync(repaired.backup, 'utf8'), '{ not-json');
  assert.equal(store.corrupt, false);
  assert.equal(store.warning, '');
  assert.equal(repaired.state.revision, 1);
  const saved = store.save({ ...repaired.state, activePreset: 'light' }, repaired.state.revision);
  assert.equal(saved.revision, 2);
  assert.equal(saved.activePreset, 'light');
  assert.equal(readFileSync(file, 'utf8').includes('"activePreset": "light"'), true);
  const healthy = storage(file);
  const noop = healthy.repair();
  assert.equal(noop.backup, null);
  assert.equal(noop.state.revision, 2);
});

test('rc2 inspect discovers presets through public list/acquireScope and releases leases', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dpm-presets-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ctx = new Context();
  let route;
  const ptcScope = { id: 'ptc-scope' };
  const nativeScope = { id: 'native-scope' };
  const released = [];
  const runCode = { name: 'run_code', description: 'Run code', parameters: { type: 'object', properties: {} } };
  const toolSchemas = [schema('read', 'Read'), schema('example', 'Long description'.repeat(8))];
  ctx.provide('profileContext', { dir });
  ctx.provide('connection', { fetch: { register(r) { route = r; return () => {}; } } });
  ctx.provide('tools', {
    getAll(scope) { return scope === ptcScope ? [runCode] : toolSchemas; },
  });
  ctx.provide('agentPresets', {
    list: async () => [{ id: 'ptc-preset' }, { id: 'native-preset' }, { id: 'broken-preset', broken: 'bad' }],
    acquireScope: async id => {
      const key = id === 'ptc-preset' ? ptcScope : nativeScope;
      return { key, [Symbol.asyncDispose]: async () => { released.push(id); } };
    },
  });
  const value = x => ({ get: () => x });
  new SystemPrompt(ctx, {
    includeHarnessIdentity: value(true), includeRuntimeContext: value(false),
    personaPrefix: value(''), personaSuffix: value(''), toolOrder: value(),
  });
  ctx.systemPrompt.tools(({ scope }) => ({
    schemas: scope === ptcScope ? [runCode] : toolSchemas,
    knownNames: ['run_code', ...toolSchemas.map(tool => tool.name)],
  }));
  ctx.systemPrompt.section({
    name: 'tools:sdk', order: 5000, interpolate: false,
    text: ({ scope }) => scope === ptcScope ? renderToolsSdk(toolSchemas) : '',
  });
  apply(ctx);
  await new Promise(resolve => setImmediate(resolve));
  const api = async body => {
    const res = await route.fetch(new Request('http://localhost/', body && {
      method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
    }));
    const data = await res.json();
    assert.equal(res.status, 200, data.error);
    return data;
  };
  const ptc = await api({ action: 'inspect', mode: 'ptc' });
  assert.equal(ptc.ok, true, ptc.reason);
  assert.equal(ptc.mode, 'ptc');
  assert.equal(ptc.snapshot.sdkStatus, 'ready');
  assert.equal(ptc.snapshot.sdk.visibleCount, 2);
  assert.deepEqual(released, ['ptc-preset']);
  const native = await api({ action: 'inspect', mode: 'native' });
  assert.equal(native.ok, true, native.reason);
  assert.equal(native.mode, 'native');
  assert.equal(native.snapshot.tools.length, 2);
  assert.equal(native.snapshot.totals.sdkAfterTokens, native.snapshot.tools.reduce((sum, tool) => sum + tool.afterTokens, 0));
  assert.deepEqual(released, ['ptc-preset', 'ptc-preset', 'native-preset']);
});

test('preview sorting uses projected token counts for both prompt and native tools', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dpm-sort-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ctx = new Context();
  let route;
  ctx.provide('profileContext', { dir });
  ctx.provide('connection', { fetch: { register(r) { route = r; return () => {}; } } });
  const value = x => ({ get: () => x });
  new SystemPrompt(ctx, {
    includeHarnessIdentity: value(true), includeRuntimeContext: value(false),
    personaPrefix: value(''), personaSuffix: value(''), toolOrder: value(),
  });
  ctx.systemPrompt.tools(() => ({ schemas }));
  const disposeA = ctx.systemPrompt.section({ name: 'zeta', order: 100, text: '1234567890' });
  const disposeB = ctx.systemPrompt.section({ name: 'alpha', order: 200, text: 'xx' });
  t.after(() => { disposeA(); disposeB(); });
  apply(ctx);
  await new Promise(resolve => setImmediate(resolve));
  const api = async body => {
    const res = await route.fetch(new Request('http://localhost/', {
      method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
    }));
    return res.json();
  };
  const { state } = await (await route.fetch(new Request('http://localhost/'))).json();
  const preset = state.presets[0];
  preset.nativeOrder = 'asc';
  const native = await api({ action: 'inspect', mode: 'native', preset });
  assert.equal(native.ok, true, native.reason);
  assert.equal(native.snapshot.tools[0].name, 'read');
  assert.ok(native.snapshot.tools[0].afterTokens < native.snapshot.tools[1].afterTokens);
  preset.promptOrder = 'asc';
  const ptc = await api({ action: 'inspect', mode: 'native', preset });
  assert.equal(ptc.ok, true, ptc.reason);
  const names = ptc.snapshot.sections.filter(section => section.afterTokens && section.id !== 'harness:identity').map(section => section.id);
  assert.equal(names[0], 'alpha');
  assert.equal(names.at(-1), 'zeta');
});
