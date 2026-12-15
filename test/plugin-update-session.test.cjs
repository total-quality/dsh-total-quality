'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../client.js'), 'utf8');
const origin = 'http://127.0.0.1:3080';
const channel = 'qip-workbench-update';
const flush = () => new Promise(resolve => setImmediate(resolve));

function browser(manager, fetch = async () => ({ ok: true, json: async () => ({ update: null }) }), bundleId = 'dsh-total-quality', layout) {
  const bundle = source.replace("}))('qip-real-workbench')", `}))('${bundleId}')`);
  const events = new Set();
  let activate, render, mount, plugin, allowed = false;
  const frame = { isConnected: true, contentDocument: { location: { pathname: '/qip-real-workbench/', hash: '#init' } } };
  const messages = [];
  frame.contentWindow = { postMessage: (message) => messages.push(message) };
  const window = {
    __ModuleLoader__: { load: ({ id, factory }) => { assert.equal(id, bundleId); plugin = factory(() => React); } },
    location: { origin },
    addEventListener: (name, listener) => events.add(listener),
    removeEventListener: (name, listener) => events.delete(listener),
    confirm: () => allowed,
  };
  const React = {
    createElement: (component, props, child) => ({ component, props, child }),
    useRef: () => ({ current: frame }),
    useState: (init) => [init()],
    useLayoutEffect: effect => { mount = effect; },
  };
  vm.runInNewContext(bundle, { window, fetch, AbortController, AbortSignal, setTimeout });
  plugin.apply({
    get: key => key === 'layout' ? layout : undefined,
    inject: (_, callback) => callback({ remote: { pluginManager: manager }, remoteAccess: {
      whenAccess(action, start) { assert.equal(action, 'pluginManager/listBundles'); activate = start; },
    } }),
    slots: { inject: (slot, cb) => { if (slot === 'main') cb(); }, register: (_, component) => { render = component; } },
  });
  return {
    login: () => activate(), messages, frame,
    open() {
      const { component, props } = render();
      this.src = component(props).child.props.src;
      return mount();
    },
    send(action, properties = {}) {
      for (const listener of events) listener({ origin, source: frame.contentWindow, data: { channel, action }, ...properties });
    },
    permitUpdate: () => { allowed = true; },
  };
}

test('one authenticated session checks before the panel opens and reuses the same compatible result', async () => {
  let checks = 0;
  let installs = 0;
  const app = browser({
    async listVersions(name) {
      checks++;
      assert.equal(name, 'dsh-total-quality');
      return { ok: true, value: { status: 'listed', installed: '2.0.55', registry: 'https://registry.npmjs.org', versions: [
        { version: '2.1.0', bundle: true, incompatible: true },
        { version: '2.0.60', bundle: true },
        { version: '2.0.57', bundle: true, deprecated: 'retired' },
        { version: '2.0.57-beta.1', bundle: true, prerelease: true },
        { version: '2.0.56', bundle: true },
      ] } };
    },
    updateBundle() { assert.fail('must not unload the active bundle'); },
  }, async (url, options) => {
    if (url.endsWith('/staged')) return { ok: true, json: async () => ({ update: null }) };
    installs++;
    assert.equal(url, '/qip-real-workbench/api/plugin-update/install');
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), { version: '2.0.56' });
    return { ok: true, json: async () => ({ ok: true, update: { from: '2.0.55', to: '2.0.56' } }) };
  });
  assert.equal(checks, 0);
  const logout = app.login();
  await flush();
  assert.equal(checks, 1);
  const close = app.open();
  app.send('read');
  assert.equal(app.messages.at(-1).to, '2.0.56');
  close();
  const closeAgain = app.open();
  app.send('read');
  assert.equal(checks, 1);
  app.send('update');
  assert.equal(installs, 0);
  app.permitUpdate();
  app.send('update', { origin: 'https://example.invalid' });
  app.send('update', { source: {} });
  assert.equal(installs, 0);
  app.send('update');
  await flush();
  assert.equal(installs, 1);
  assert.equal(app.messages.at(-1).status, 'restart-required');
  logout();
  assert.equal(app.messages.at(-1).status, 'hidden');
  app.login();
  await flush();
  assert.equal(checks, 2);
  closeAgain();
});

test('a staged update remains visible after reconnecting before restart', async () => {
  const app = browser({ listVersions: () => assert.fail('already staged') }, async url => {
    assert.equal(url, '/qip-real-workbench/api/plugin-update/staged');
    return { ok: true, json: async () => ({ update: { from: '2.0.58', to: '2.0.61' } }) };
  });
  app.login();
  const close = app.open();
  app.send('read');
  await flush();
  assert.equal(app.messages.at(-1).status, 'restart-required');
  close();
});

for (const mode of ['applied', 'changed-panel', 'old-host', 'restart-required']) {
  test('live upgrade preserves navigation and verifies the loaded version: ' + mode, async () => {
    let activePanelId = 'qip-real-workbench';
    const navigation = new AbortController();
    const layout = {
      panelInfo: { getSnapshot: () => ({ activePanelId }) },
      beginNavigation: () => navigation.signal,
      selectPanel(id) { activePanelId = id; navigation.abort(); },
    };
    const app = browser({
      listVersions: async () => ({ ok: true, value: { status: 'listed', installed: '2.0.58', versions: [
        { version: '2.0.61', bundle: true },
      ] } }),
      async setBundleEnabled(name, enabled) {
        assert.deepEqual([name, enabled], ['dsh-total-quality', true]);
        if (mode === 'restart-required') return { ok: true, value: { application: mode } };
        app.frame.isConnected = false;
        activePanelId = null;
        if (mode === 'changed-panel') layout.selectPanel('plugins');
        return { ok: true, value: { application: 'applied' } };
      },
    }, async url => {
      if (url.endsWith('/staged')) return { ok: true, json: async () => ({ update: null }) };
      if (url.endsWith('/health')) return { ok: true, json: async () => ({ version: mode === 'old-host' ? '2.0.58' : '2.0.61' }) };
      return { ok: true, json: async () => ({ ok: true, update: { from: '2.0.58', to: '2.0.61' } }) };
    }, 'dsh-total-quality', layout);
    app.login();
    const close = app.open();
    app.send('read');
    app.permitUpdate();
    await flush();
    app.send('update');
    await flush();
    close();
    assert.equal(activePanelId, mode === 'changed-panel' ? 'plugins' : 'qip-real-workbench');
    const reopen = app.open();
    app.send('read');
    assert.equal(app.src.endsWith('#init'), ['applied', 'old-host'].includes(mode));
    assert.equal(app.messages.at(-1).status, mode === 'applied' ? 'updated' : mode === 'changed-panel' ? 'hidden' : 'restart-required');
    reopen();
  });
}

test('a failed install leaves the current workbench able to retry', async () => {
  const app = browser({
    listVersions: async () => ({ ok: true, value: { status: 'listed', installed: '2.0.58', versions: [
      { version: '2.0.61', bundle: true },
    ] } }),
  }, async url => url.endsWith('/staged') ? { ok: true, json: async () => ({ update: null }) } :
    { ok: false, json: async () => ({ ok: false, error: '安装失败' }) });
  app.login();
  const close = app.open();
  app.send('read');
  app.permitUpdate();
  await flush();
  app.send('update');
  await flush();
  assert.equal(app.messages.at(-1).status, 'failed');
  assert.equal(app.messages.at(-1).error, '安装失败');
  close();
});

test('failed checks and up-to-date packages keep the button hidden', async () => {
  for (const listVersions of [async () => { throw Error('offline'); },
    async () => ({ ok: true, value: { status: 'listed', versions: [] } })]) {
    const app = browser({ listVersions });
    app.login();
    const close = app.open();
    app.send('read');
    await flush();
    assert.equal(app.messages.at(-1).status, 'hidden');
    close();
  }
});

test('marketplace and GitHub bundles install their own release without switching to the npm package', async () => {
  let installs = 0;
  const app = browser({
    listVersions: () => assert.fail('a tarball install does not query another installed npm package'),
    updateBundle: () => assert.fail('local package cannot use the npm updater'),
  }, async (url, options) => {
    if (url.endsWith('/staged')) return { ok: true, json: async () => ({ update: null }) };
    if (url.endsWith('/install')) {
      assert.deepEqual(JSON.parse(options.body), { version: '2.0.56' });
      installs++;
      return { ok: true, json: async () => ({ ok: true, update: { from: '2.0.55+local.4', to: '2.0.56' } }) };
    }
    assert.equal(url, '/qip-real-workbench/api/plugin-update/release');
    return { ok: true, json: async () => ({ update: { from: '2.0.55+local.4', to: '2.0.56' } }) };
  }, 'qip-real-workbench');
  app.login();
  const close = app.open();
  app.send('read');
  await flush();
  assert.equal(app.messages.at(-1).mode, 'release');
  app.permitUpdate();
  app.send('update');
  await flush();
  assert.equal(installs, 1);
  assert.equal(app.messages.at(-1).status, 'restart-required');
  close();
});
