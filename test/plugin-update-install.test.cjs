'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createPluginUpdater } = require('../src/lib/plugin-update');

function profileFor(t, name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qip-update-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const profile = { name: 'web', dir, home: dir, installAnchor: path.join(dir, 'dsh.js') };
  const manifest = { name, version: '2.0.58', dsh: { bundle: { patch: './cordis.patch.yml' } } };
  const pkg = path.join(dir, 'node_modules', name);
  fs.mkdirSync(pkg, { recursive: true });
  const select = selected => fs.writeFileSync(path.join(dir, 'package.json'),
    JSON.stringify({ dsh: { profile: { bundles: selected ? [name] : [] } } }));
  select(true);
  const setVersion = version => fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ ...manifest, version }));
  setVersion(manifest.version);
  const operations = path.join(dir, 'node_modules', '@deepseek-ai', 'dsh-plugin-manager');
  fs.mkdirSync(operations, { recursive: true });
  fs.writeFileSync(path.join(operations, 'package.json'), JSON.stringify({ exports: { './operations': './operations.mjs' } }));
  fs.writeFileSync(path.join(operations, 'operations.mjs'), `
    export function runPluginCommand(ctx, args, options) {
      return options.run(ctx, args, options);
    }
  `);
  return { profile, manifest, setVersion, select };
}

for (const name of ['dsh-total-quality', 'qip-real-workbench']) {
  test(name + ' upgrades in place using its original source, without uninstalling', async t => {
    const { profile, manifest, setVersion } = profileFor(t, name);
    let calls = 0;
    profile.packageManager = { run(ctx, args, options) {
      calls++;
      assert.equal(ctx.dir, profile.dir);
      assert.equal(options.activateNewBundles, false);
      const spec = name === 'dsh-total-quality' ? 'dsh-total-quality@2.0.61' :
        'https://github.com/total-quality/dsh-total-quality/releases/download/v2.0.61/qip-real-workbench-2.0.61.tgz';
      assert.deepEqual(args, ['add', spec, '--save-exact', '--registry=https://registry.npmjs.org']);
      if (calls === 1) return { exitCode: 1 };
      setVersion('2.0.61');
      return { exitCode: 0 };
    } };
    const updater = createPluginUpdater(profile, manifest, async from => ({ from, to: '2.0.61' }));
    assert.equal(updater.staged(), null);
    for (const v of ['2.0.58', '2.0.57', '2.0.61-beta.1', 'latest', '3', '2.0.60']) {
      await assert.rejects(updater.install(v), { status: v === '2.0.60' && name === 'qip-real-workbench' ? 409 : 400 });
    }
    assert.equal(calls, 0);
    await assert.rejects(updater.install('2.0.61'), { status: 502 });
    assert.equal(updater.staged(), null);
    const pending = updater.install('2.0.61');
    await assert.rejects(updater.install('2.0.61'), { status: 409 });
    const expected = { from: '2.0.58', to: '2.0.61' };
    assert.deepEqual(await pending, expected);
    assert.deepEqual(updater.staged(), expected);
    assert.deepEqual(await updater.install('2.0.61'), expected);
    assert.equal(calls, 2);
  });
}

test('a deselected or changed bundle cannot be silently reinstalled', async t => {
  const { profile, manifest, select, setVersion } = profileFor(t, 'dsh-total-quality');
  const updater = createPluginUpdater(profile, manifest);
  select(false);
  await assert.rejects(updater.install('2.0.61'), { status: 409 });
  select(true);
  setVersion('2.0.60');
  assert.equal(updater.staged(), null);
  await assert.rejects(updater.install('2.0.61'), { status: 409 });
  assert.equal(createPluginUpdater(null, manifest), null);
  assert.equal(createPluginUpdater(profile, { name: 'another-package' }), null);
});
