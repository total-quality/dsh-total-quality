import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const tmp = fs.realpathSync(os.tmpdir());
const staging = fs.mkdtempSync(path.join(tmp, 'quanzhi-pack-'));
const output = path.resolve(process.argv[2] || '.');
const manifest = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
const name = 'dsh-total-quality';
const npm = process.env.npm_execpath;

function replaceOnce(filename, before, after) {
  const target = path.join(staging, filename);
  const text = fs.readFileSync(target, 'utf8');
  if (text.split(before).length !== 2) throw new Error('Unexpected bundle reference in ' + filename);
  fs.writeFileSync(target, text.replace(before, after));
}

try {
  if (!npm) throw new Error('Run with npm run pack:npm');
  for (const entry of new Set(manifest.files.map(file => file.split('/')[0]))) {
    fs.cpSync(path.join(repo, entry), path.join(staging, entry), { recursive: true });
  }
  fs.writeFileSync(path.join(staging, 'package.json'), JSON.stringify({ ...manifest, name }, null, 2) + '\n');
  replaceOnce('cordis.patch.yml', "name: 'qip-real-workbench'", "name: 'dsh-total-quality'");
  replaceOnce('client.js', "}))('qip-real-workbench')", "}))('dsh-total-quality')");
  fs.mkdirSync(output, { recursive: true });
  execFileSync(process.execPath, [npm, 'pack', '--ignore-scripts', '--pack-destination', output], {
    cwd: staging, stdio: 'inherit',
  });
} finally {
  const directory = fs.realpathSync(staging);
  if (path.dirname(directory) === tmp && path.basename(directory).startsWith('quanzhi-pack-')) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}
