import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, '..', 'lib', 'client.js'), 'utf8');

test('client bundle registers main, sidebar, and composer input slots', () => {
  let loader;
  const sandbox = {
    window: { __ModuleLoader__: { load(definition) { loader = definition; } } },
  };
  vm.runInNewContext(source, sandbox, { filename: 'lib/client.js' });
  assert.equal(loader.id, 'dsh-prompt-manager');
  const react = {
    createElement: () => null,
    useCallback: fn => fn,
    useEffect: () => {},
    useMemo: fn => fn(),
    useRef: value => ({ current: value }),
    useState: value => [value, () => {}],
  };
  const plugin = loader.factory(name => {
    assert.equal(name, 'react');
    return react;
  });
  assert.deepEqual(Array.from(plugin.inject), ['slots']);
  const registrations = [];
  const slots = {
    inject(owner, callback) {
      if (callback.constructor.name === 'GeneratorFunction') {
        const iterator = callback();
        let step = iterator.next();
        while (!step.done) step = iterator.next();
        return () => {};
      }
      return callback();
    },
    register(options, component) {
      registrations.push({ options, component });
      return () => {};
    },
  };
  plugin.apply({ slots });
  const names = registrations.map(item => item.options.name);
  assert.deepEqual(names, ['main', 'sidebar.panellist', 'conversation.input.left']);
  assert.equal(registrations[0].options.key, 'prompt-manager');
  assert.equal(registrations[1].options.id, 'prompt-manager');
  assert.equal(registrations[2].options.id, 'prompt-manager-presets');
  assert.ok(registrations.every(item => typeof item.component === 'function'));
  assert.equal(source.includes('shell.bottom'), false, 'the page-level bottom slot must not be used');
  assert.equal(source.includes('新会话默认提示词预设'), false, 'the new-session default is edited in settings only');
  assert.equal(source.includes('conversation.composer.dock'), false, 'the preset picker must not occupy the stats dock');
  assert.match(source, /跟随默认/);
});

test('client uses token metrics and exposes skill description management', () => {
  assert.match(source, /Token 多 → 少/);
  assert.match(source, /action: 'count'/);
  assert.match(source, /Skill 说明/);
  assert.match(source, /skillsOff/);
  assert.match(source, /skillEdits/);
  assert.equal(source.includes('字符量 多 → 少'), false);
});

function createHookRuntime() {
  const slots = [];
  let cursor = 0;
  let pending = [];
  const sameDeps = (a, b) => Array.isArray(a) && Array.isArray(b)
    && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
  const react = {
    Fragment: 'fragment',
    createElement(type, rawProps, ...children) {
      const props = { ...(rawProps || {}) };
      if (children.length === 1) props.children = children[0];
      else if (children.length > 1) props.children = children;
      return { type, props };
    },
    useState(initial) {
      const index = cursor++;
      const slot = slots[index] || (slots[index] = {});
      if (!('value' in slot)) slot.value = typeof initial === 'function' ? initial() : initial;
      return [slot.value, next => {
        slot.value = typeof next === 'function' ? next(slot.value) : next;
      }];
    },
    useCallback(fn, deps) {
      const index = cursor++;
      const slot = slots[index] || (slots[index] = {});
      if (!('deps' in slot) || !sameDeps(slot.deps, deps)) {
        slot.deps = deps;
        slot.value = fn;
      }
      return slot.value;
    },
    useMemo(fn, deps) {
      const index = cursor++;
      const slot = slots[index] || (slots[index] = {});
      if (!('deps' in slot) || !sameDeps(slot.deps, deps)) {
        slot.deps = deps;
        slot.value = fn();
      }
      return slot.value;
    },
    useRef(initial) {
      const index = cursor++;
      const slot = slots[index] || (slots[index] = { value: initial });
      return slot;
    },
    useEffect(fn, deps) {
      const index = cursor++;
      const slot = slots[index] || (slots[index] = {});
      if (!('deps' in slot) || !sameDeps(slot.deps, deps)) pending.push({ index, fn, deps });
    },
  };
  const runtime = {
    react,
    render(component, props) {
      cursor = 0;
      pending = [];
      const tree = component(props);
      for (const effect of pending) {
        const slot = slots[effect.index];
        if (typeof slot.cleanup === 'function') slot.cleanup();
        slot.deps = effect.deps;
        slot.cleanup = effect.fn();
      }
      return tree;
    },
    destroy() {
      for (const slot of slots) if (typeof slot?.cleanup === 'function') slot.cleanup();
    },
  };
  return runtime;
}

function findNode(node, predicate) {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findNode(child, predicate);
      if (found) return found;
    }
    return null;
  }
  if (!node || typeof node !== 'object') return null;
  if (predicate(node)) return node;
  return findNode(node.props?.children, predicate);
}

const flush = async () => {
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
};

test('composer edge picker changes only the current session preset', async () => {
  let loader;
  let posted = [];
  let state = {
    version: 1,
    revision: 0,
    activePreset: 'original',
    sessionOverrides: {},
    presets: [
      { id: 'original', name: '原版' },
      { id: 'light', name: '轻量' },
      { id: 'minimal', name: '极简' },
    ],
  };
  const clone = value => JSON.parse(JSON.stringify(value));
  const fetchStub = async (_url, options) => {
    if (!options || options.method === 'GET') {
      return { ok: true, json: async () => ({ state: clone(state), warning: '' }) };
    }
    const body = JSON.parse(options.body);
    posted.push(body);
    state = { ...clone(body.state), revision: state.revision + 1 };
    return { ok: true, json: async () => ({ state: clone(state), warning: '' }) };
  };
  const sandbox = {
    URLSearchParams,
    CustomEvent: class CustomEvent { constructor(type) { this.type = type; } },
    fetch: fetchStub,
    window: {
      __ModuleLoader__: { load(definition) { loader = definition; } },
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {},
    },
  };
  vm.runInNewContext(source, sandbox, { filename: 'lib/client.js' });
  const runtime = createHookRuntime();
  const plugin = loader.factory(name => {
    assert.equal(name, 'react');
    return runtime.react;
  });
  const registrations = [];
  plugin.apply({
    slots: {
      inject(_owner, callback) { return callback(); },
      register(options, component) { registrations.push({ options, component }); return () => {}; },
    },
  });
  const PresetSelect = registrations.find(item => item.options.name === 'conversation.input.left').component;
  const props = { sessionId: 'test-current' };
  runtime.render(PresetSelect, props);
  await flush();
  let tree = runtime.render(PresetSelect, props);
  assert.equal(findNode(tree, node => node.type === 'select'
    && node.props['aria-label'] === '新会话默认提示词预设'), null);
  const sessionSelect = findNode(tree, node => node.type === 'select'
    && node.props['aria-label'] === '当前会话提示词预设');
  assert.equal(sessionSelect.props.value, '');
  sessionSelect.props.onChange({ target: { value: 'light' } });
  await flush();
  runtime.render(PresetSelect, props);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].state.activePreset, 'original');
  assert.equal(posted[0].state.sessionOverrides['session:test-current'], 'light');
  runtime.destroy();
});
