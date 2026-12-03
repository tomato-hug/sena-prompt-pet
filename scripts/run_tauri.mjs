import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const env = { ...process.env };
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

const extraPaths = ['/opt/homebrew/bin', '/usr/local/bin', cargoBin].filter(
  (p) => p && fs.existsSync(p)
);
env.PATH = [...extraPaths, env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin'].join(':');

const tauriCli = path.join(ROOT, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
const child = spawn(process.execPath, [tauriCli, ...process.argv.slice(2)], {
  cwd: ROOT,
  env,
  stdio: 'inherit',
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
