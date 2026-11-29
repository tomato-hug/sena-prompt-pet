import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const env = { ...process.env };
const SANDBOX_USER_HOME = '/Users/fanqiege/.gemini/users/user1';
const TOOLCHAIN_BIN = `${SANDBOX_USER_HOME}/.rustup/toolchains/stable-aarch64-apple-darwin/bin`;
const CARGO_BIN = `${SANDBOX_USER_HOME}/.cargo/bin`;

if (fs.existsSync(`${SANDBOX_USER_HOME}/.rustup`)) {
  env.RUSTUP_HOME = `${SANDBOX_USER_HOME}/.rustup`;
  env.CARGO_HOME = `${SANDBOX_USER_HOME}/.cargo`;
  env.RUSTUP_TOOLCHAIN = 'stable-aarch64-apple-darwin';
}

if (!env.CARGO_TARGET_DIR) {
  env.CARGO_TARGET_DIR = `${SANDBOX_USER_HOME}/.sena-cargo-target`;
}

const extraPaths = ['/opt/homebrew/bin', TOOLCHAIN_BIN, CARGO_BIN].filter((p) =>
  fs.existsSync(p)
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
