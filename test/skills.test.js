import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { SystemPrompt } from '@deepseek-ai/dsh-system-prompt';
import { apply } from '../lib/index.js';
import {
  applySkillOverrides, normalizeSkillDescription, renderInitialSkillCatalog, skillCatalogLine, wrapSkillService,
} from '../lib/skills.js';
import { defaultState, validate } from '../lib/state.js';
import { countTokens } from '../lib/tokens.js';

const skill = (name, description, extra = {}) => ({
  name,
  description,
  invocation: { modelInvocable: true, userInvocable: true },
  provider: 'test-provider',
  source: 'bundled',
  ...extra,
});

test('skill catalog lines mirror tool-skill normalization, escaping, and framing', () => {
  assert.equal(normalizeSkillDescription('  a\n  b\tc  '), 'a b c');
  const long = 'x'.repeat(510);
  assert.equal(normalizeSkillDescription(long).length, 500);
  assert.ok(normalizeSkillDescription(long).endsWith('...'));
  assert.equal(skillCatalogLine('demo', 'a < b & c > d'), '- `demo`: a &lt; b &amp; c &gt; d');
  const message = renderInitialSkillCatalog([{ name: 'demo', description: 'hello' }], false);
  assert.ok(message.includes('<available_skills>'));
  assert.ok(message.includes('- `demo`: hello'));
  assert.ok(message.endsWith('</system-reminder>'));
});

test('skill overrides filter, edit, and token-sort the catalog summaries', () => {
  const skills = [
    skill('alpha', 'this is a much longer description with several words'),
    skill('beta', 'tiny'),
    skill('gamma', 'hidden', { invocation: { modelInvocable: false, userInvocable: true } }),
  ];
  const preset = { skillsOff: ['gamma'], skillEdits: { beta: 'edited tiny' }, skillOrder: 'asc' };
  const out = applySkillOverrides(skills, preset);
  assert.deepEqual(out.map(item => item.name), ['beta', 'alpha']);
  assert.equal(out[0].description, 'edited tiny');
  assert.equal(out.some(item => item.name === 'gamma'), false);
});

test('wrapping a skill registry applies the session preset and blocks disabled loads', async () => {
  const raw = {
    skills: [skill('alpha', 'original alpha'), skill('beta', 'original beta')],
    async snapshot() { return { skills: this.skills.map(item => ({ ...item })), complete: true }; },
    async get(name) { return this.skills.find(item => item.name === name); },
  };
  const state = defaultState();
  const preset = state.presets[0];
  preset.skillsOff = ['beta'];
  preset.skillEdits = { alpha: 'edited alpha' };
  const restore = wrapSkillService(raw, () => state);
  assert.equal(typeof restore, 'function');
  const unscoped = await raw.snapshot({});
  assert.deepEqual(unscoped.skills.map(item => item.name), ['alpha', 'beta']);
  const scoped = await raw.snapshot({ scope: { session: { id: 'session-1' } } });
  assert.deepEqual(scoped.skills.map(item => item.name), ['alpha']);
  assert.equal(scoped.skills[0].description, 'edited alpha');
  assert.equal(await raw.get('beta', { scope: { session: { id: 'session-1' } } }), undefined);
  const loaded = await raw.get('alpha', { scope: { session: { id: 'session-1' } } });
  assert.equal(loaded.description, 'edited alpha');
  restore();
  const after = await raw.snapshot({ scope: { session: { id: 'session-1' } } });
  assert.deepEqual(after.skills.map(item => item.name), ['alpha', 'beta']);
  assert.equal(after.skills[0].description, 'original alpha');
});

test('preset validation accepts skill overrides and rejects invalid skill names', () => {
  const state = defaultState();
  const preset = state.presets[0];
  preset.skillsOff = ['alpha'];
  preset.skillEdits = { alpha: 'edited' };
  preset.skillOrder = 'desc';
  const normalized = validate(state);
  assert.deepEqual(normalized.presets[0].skillsOff, ['alpha']);
  assert.equal(normalized.presets[0].skillEdits.alpha, 'edited');
  assert.equal(normalized.presets[0].skillOrder, 'desc');
  assert.throws(
    () => validate({ ...state, presets: [{ ...state.presets[0], skillsOff: ['Bad Name'] }] }),
    /Skill/,
  );
});

test('inspect collects skill summaries and exposes full descriptions for editing', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dpm-skills-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ctx = new Context();
  let route;
  ctx.provide('profileContext', { dir });
  ctx.provide('connection', { fetch: { register(r) { route = r; return () => {}; } } });
  ctx.provide('workingDirectory', { defaultDirectory: dir, get: () => dir, host: () => undefined });
  const registry = {
    skills: [skill('alpha', 'Alpha skill description'), skill('beta', 'Beta skill description')],
    async snapshot() { return { skills: this.skills.map(item => ({ ...item })), complete: true }; },
    async get(name) { return this.skills.find(item => item.name === name); },
  };
  ctx.provide('skills', registry);
  const value = x => ({ get: () => x });
  new SystemPrompt(ctx, {
    includeHarnessIdentity: value(true), includeRuntimeContext: value(false),
    personaPrefix: value(''), personaSuffix: value(''), toolOrder: value(),
  });
  ctx.systemPrompt.tools(() => ({ schemas: [] }));
  apply(ctx);
  await new Promise(resolve => setImmediate(resolve));
  const api = async (body, query = '') => {
    const res = await route.fetch(new Request('http://localhost/' + query, body && {
      method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
    }));
    const data = await res.json();
    assert.equal(res.status, 200, data.error);
    return data;
  };
  const { state } = await api();
  const preset = state.presets.find(item => item.id === 'original');
  preset.skillsOff = ['beta'];
  preset.skillEdits = { alpha: 'Edited alpha description' };
  const result = await api({ action: 'inspect', mode: 'native', preset });
  assert.equal(result.ok, true, result.reason);
  const snapshot = result.snapshot;
  assert.equal(snapshot.skills.available, true);
  assert.equal(snapshot.skills.count, 2);
  assert.equal(snapshot.skills.visibleCount, 1);
  const alpha = snapshot.skills.entries.find(item => item.name === 'alpha');
  const beta = snapshot.skills.entries.find(item => item.name === 'beta');
  assert.equal(alpha.effectiveDescription, 'Edited alpha description');
  assert.equal(alpha.rawDescriptionTokens, countTokens('Alpha skill description'));
  assert.equal(beta.disabled, true);
  assert.equal(
    snapshot.skills.catalogTokens,
    countTokens(renderInitialSkillCatalog([{ name: 'alpha', description: 'Edited alpha description' }], false)),
  );
  const detail = await api(undefined,
    '?view=' + encodeURIComponent(snapshot.key) + '&time=' + snapshot.time + '&part=skill&id=alpha');
  assert.equal(detail.description, 'Alpha skill description');
  assert.equal(detail.effectiveDescription, 'Edited alpha description');
  assert.equal(detail.rawDescriptionTokens, countTokens('Alpha skill description'));
});
