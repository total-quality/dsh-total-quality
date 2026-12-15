'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');

const NPM = 'dsh-total-quality';
const MARKET = 'qip-real-workbench';
const RELEASES = 'https://github.com/total-quality/dsh-total-quality/releases/download';
const REGISTRY = 'https://registry.npmjs.org';
const BROKEN = '2.0.60';
const STABLE = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;

function newer(candidate, running) {
  running = String(running).split('+')[0];
  if (typeof candidate !== 'string' || !STABLE.test(candidate) || !STABLE.test(running)) return false;
  const before = running.split('.').map(Number);
  const after = candidate.split('.').map(Number);
  const first = after.findIndex((part, index) => part !== before[index]);
  return first !== -1 && after[first] > before[first];
}

function error(message, status) {
  return Object.assign(new Error(message), { status });
}

function createPluginUpdater(profile, manifest, latestRelease) {
  const { name, version: from } = manifest;
  if (!profile?.dir || !profile.installAnchor || ![NPM, MARKET].includes(name)) return null;
  const blocked = version => name === NPM && version === BROKEN;
  const read = (...parts) => JSON.parse(fs.readFileSync(path.join(profile.dir, ...parts), 'utf8'));
  const selected = () => read('package.json').dsh?.profile?.bundles?.includes(name);
  const installed = () => {
    const pkg = read('node_modules', name, 'package.json');
    return pkg.name === name && pkg.dsh?.bundle?.patch ? pkg.version : null;
  };
  let inProgress = false;

  const staged = () => {
    try {
      const to = installed();
      return !blocked(to) && selected() && newer(to, from) ? { from, to } : null;
    } catch {
      return null;
    }
  };

  return {
    staged,
    async install(to) {
      if (!newer(to, from)) throw error('请选择比当前版本更新的正式版本。', 400);
      if (blocked(to)) throw error('npm 的 2.0.60 安装包入口有误，请选择更新的版本。', 400);
      if (inProgress) throw error('插件正在更新，请等待当前安装完成。', 409);
      inProgress = true;
      try {
        const existing = staged();
        if (existing) return existing;
        if (name === MARKET && (await latestRelease?.(from))?.to !== to) {
          throw error('无法确认 GitHub 正式发布包，请检查网络并重新打开 DSH 后再试。', 409);
        }
        if (!selected() || installed() !== from) throw error('当前插件安装状态已变化，请重启 DSH 后再试。', 409);

        let runPluginCommand;
        try {
          const resolve = createRequire(profile.installAnchor).resolve;
          const operations = resolve('@deepseek-ai/dsh-plugin-manager/operations');
          ({ runPluginCommand } = await import(pathToFileURL(operations).href));
        } catch {
          throw error('当前 DSH 版本不支持在此更新，请升级 DSH 后重试。', 501);
        }

        // Use the profile's package operation and write lock without removing or hot-unloading the running bundle.
        const spec = name === MARKET ? `${RELEASES}/v${to}/${MARKET}-${to}.tgz` : `${NPM}@${to}`;
        const result = await runPluginCommand({
          profile: profile.name, dir: profile.dir, installAnchor: profile.installAnchor,
          cwd: profile.dir, home: profile.home,
        }, ['add', spec, '--save-exact', '--registry=' + REGISTRY], {
          ...profile.packageManager,
          execution: 'service', activateNewBundles: false,
          outputBytes: 4096, lockWaitMs: 120000, lookupTimeoutMs: 15000, idleTimeoutMs: 45000,
        });
        if (result.exitCode !== 0 || !selected() || installed() !== to) {
          throw error('新版安装未完成，请检查网络和 DSH 插件管理后重试。', 502);
        }
        return { from, to };
      } finally {
        inProgress = false;
      }
    },
  };
}

module.exports = { createPluginUpdater };
