import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const DEFAULT_OFFICIAL_RELAY_URL = 'https://relay.douqu.online/v1';
const host = process.env.TAURI_DEV_HOST;
const pkg = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8')
) as { version?: string };

export default defineConfig(({ mode }) => {
  const fileEnv = loadEnv(mode, process.cwd(), '');
  const merged = { ...fileEnv, ...process.env };
  const disableDefaultRelay = merged.SENA_DISABLE_DEFAULT_RELAY === '1';
  const resolvedRelayUrl = (
    merged.VITE_SENA_RELAY_URL ||
    merged.SENA_OFFICIAL_RELAY_URL ||
    merged.SENA_BUILD_OFFICIAL_RELAY_URL ||
    (disableDefaultRelay ? '' : DEFAULT_OFFICIAL_RELAY_URL)
  ).trim();

  return {
    plugins: [react()],
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version ?? '0.0.0'),
      'import.meta.env.VITE_SENA_RELAY_URL': JSON.stringify(resolvedRelayUrl),
    },
    clearScreen: false,
    server: {
      port: 1420,
      strictPort: true,
      host: host || '127.0.0.1',
      hmr: host
        ? {
            protocol: 'ws',
            host,
            port: 1421,
          }
        : undefined,
      watch: {
        ignored: ['**/src-tauri/**', '**/._*'],
      },
    },
    build: {
      target: ['es2022', 'chrome105', 'safari15'],
      rollupOptions: {
        input: {
          main: resolve(__dirname, 'index.html'),
          pet: resolve(__dirname, 'pet.html'),
          optimizer: resolve(__dirname, 'optimizer.html'),
        },
      },
    },
  };
});
