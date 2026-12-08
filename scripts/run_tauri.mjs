import fs from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

export const DEFAULT_OFFICIAL_RELAY_URL = 'https://relay.douqu.online/v1';

export function parseDotEnvText(raw) {
  const out = {};
  for (const line of String(raw || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const cleaned = trimmed.startsWith('export ')
      ? trimmed.slice(7).trim()
      : trimmed;
    const eqIdx = cleaned.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = cleaned.slice(0, eqIdx).trim();
    let val = cleaned.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) out[key] = val;
  }
  return out;
}

export function resolveTauriBuildEnv(baseEnv, rootDir = ROOT) {
  const env = { ...baseEnv };
  const explicitKeys = new Set(
    Object.keys(baseEnv).filter((k) => baseEnv[k] !== undefined && baseEnv[k] !== '')
  );

  // 依次加载 .env 与 .env.local（.env.local 优先于 .env，但显式传入的进程环境变量优先级最高）
  for (const filename of ['.env', '.env.local']) {
    const filePath = path.join(rootDir, filename);
    if (!fs.existsSync(filePath)) continue;
    try {
      const parsed = parseDotEnvText(fs.readFileSync(filePath, 'utf8'));
      for (const [k, v] of Object.entries(parsed)) {
        if (!explicitKeys.has(k) && v !== '') {
          env[k] = v;
        }
      }
    } catch {
      // ignore malformed local env files
    }
  }

  const disableDefaultRelay = env.SENA_DISABLE_DEFAULT_RELAY === '1';
  const resolvedRelayUrl = (
    env.SENA_OFFICIAL_RELAY_URL ||
    env.VITE_SENA_RELAY_URL ||
    env.SENA_BUILD_OFFICIAL_RELAY_URL ||
    (disableDefaultRelay ? '' : DEFAULT_OFFICIAL_RELAY_URL)
  ).trim();

  if (resolvedRelayUrl) {
    if (!env.VITE_SENA_RELAY_URL) {
      env.VITE_SENA_RELAY_URL = resolvedRelayUrl;
    }
    if (!env.SENA_BUILD_OFFICIAL_RELAY_URL) {
      env.SENA_BUILD_OFFICIAL_RELAY_URL = resolvedRelayUrl;
    }
  }

  return env;
}

const isMainModule =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const env = resolveTauriBuildEnv(process.env, ROOT);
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
  env[pathKey] = [...extraPaths, currentPath]
    .filter(Boolean)
    .join(path.delimiter);

  const tauriCli = path.join(ROOT, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
  const child = spawn(process.execPath, [tauriCli, ...process.argv.slice(2)], {
    cwd: ROOT,
    env,
    stdio: 'inherit',
  });

  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}
