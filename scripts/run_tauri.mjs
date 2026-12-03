import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const env = { ...process.env };
const isWindows = process.platform === 'win32';
const userHome = process.env.HOME || process.env.USERPROFILE || '';
const rustupHome = env.RUSTUP_HOME || path.join(userHome, '.rustup');
const cargoHome = env.CARGO_HOME || path.join(userHome, '.cargo');
const cargoBin = path.join(cargoHome, 'bin');

if (userHome && fs.existsSync(rustupHome)) {
  env.RUSTUP_HOME = rustupHome;
}
if (userHome && fs.existsSync(cargoHome)) {
  env.CARGO_HOME = cargoHome;
}

const candidatePaths = isWindows
  ? [cargoBin]
  : ['/opt/homebrew/bin', '/usr/local/bin', cargoBin];
const extraPaths = candidatePaths.filter((p) => p && fs.existsSync(p));

const pathKey =
  Object.keys(env).find((key) => key.toLowerCase() === 'path') ||
  (isWindows ? 'Path' : 'PATH');
const currentPath =
  env[pathKey] || (isWindows ? '' : '/usr/bin:/bin:/usr/sbin:/sbin');
env[pathKey] = [...extraPaths, currentPath].filter(Boolean).join(path.delimiter);

const tauriCli = path.join(ROOT, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
const child = spawn(process.execPath, [tauriCli, ...process.argv.slice(2)], {
  cwd: ROOT,
  env,
  stdio: 'inherit',
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
