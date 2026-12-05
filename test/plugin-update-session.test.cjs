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

function browser(manager, fetch, bundleId = 'dsh-total-quality') {
  const bundle = source.replace("}))('qip-real-workbench')", `}))('${bundleId}')`);
  const events = new Set();
  let activate, render, mount, plugin, allowed = false;
  const frame = { contentDocument: { location: { pathname: '/qip-real-workbench/' } } };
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
    createElement: (component, props) => ({ component, props }),
    useRef: () => ({ current: frame }),
    useState: (init) => [init()],
    useLayoutEffect: effect => { mount = effect; },
  };
  vm.runInNewContext(bundle, { window, fetch, AbortController });
  plugin.apply({
    inject: (_, callback) => callback({ remote: { pluginManager: manager }, remoteAccess: {
      whenAccess(action, start) { assert.equal(action, 'pluginManager/listBundles'); activate = start; },
    } }),
    slots: { inject: (slot, cb) => { if (slot === 'main') cb(); }, register: (_, component) => { render = component; } },
  });
  return {
    login: () => activate(), messages,
    open() {
      const { component, props } = render();
      component(props);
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
        { version: '2.0.57', bundle: true, deprecated: 'retired' },
        { version: '2.0.57-beta.1', bundle: true, prerelease: true },
        { version: '2.0.56', bundle: true },
      ] } };
    },
    async updateBundle(name, version, { registry }) {
      installs++;
      assert.equal(name, 'dsh-total-quality');
      assert.equal(version, '2.0.56');
      assert.equal(registry, 'https://registry.npmjs.org');
      return { ok: true, value: { result: { application: 'applied' } } };
    },
  });
  assert.equal(checks, 0);
  const logout = app.login();
  assert.equal(checks, 1);
  await flush();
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
  assert.equal(app.messages.at(-1).status, 'applied');
  logout();
  assert.equal(app.messages.at(-1).status, 'hidden');
  app.login();
  assert.equal(checks, 2);
  closeAgain();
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

test('tarball installs get their release link without invoking npm updates', async () => {
  const app = browser({
    listVersions: () => assert.fail('a tarball install does not query another installed npm package'),
    updateBundle: () => assert.fail('local package cannot use the npm updater'),
  }, async url => {
    assert.equal(url, '/qip-real-workbench/api/plugin-update/release');
    return { ok: true, json: async () => ({ update: { from: '2.0.55+local.4', to: '2.0.56' } }) };
  }, 'qip-real-workbench');
  app.login();
  const close = app.open();
  app.send('read');
  await flush();
  assert.equal(app.messages.at(-1).mode, 'release');
  app.send('update');
  close();
});
