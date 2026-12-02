import { defaultConfig, parseCompanionConfig } from './config';
import type { CompanionConfig } from './contracts';
import { isTauriRuntime } from '../shared/bridge';
import { readCompanionConfig } from './preferences';

let lastValid: CompanionConfig | null = null;
export const lastValidCompanionConfig = () => lastValid;

// Editors can save via rename or transiently write invalid JSON. Only whole,
// validated revisions replace a profile. Errors contain no activity or input.
export function watchCompanionConfig(update: (config: CompanionConfig) => void, invalid = () => {}) {
  let alive = true;
  let pending = false;
  let stamp: string | undefined;
  let last: string | null | undefined;
  let ioFailed = false;
  async function refresh() {
    if (pending) return;
    pending = true;
    try {
      let observed: string | undefined;
      if (isTauriRuntime()) {
        const { invoke } = await import('@tauri-apps/api/core');
        observed = await invoke<string>('companion_config_stamp').catch(() => undefined);
        if (observed !== undefined && observed === stamp && !ioFailed) return;
      }
      const raw = await readCompanionConfig().catch(error => { ioFailed = true; throw error; });
      if (!alive) return;
      stamp = observed;
      if (raw === last && !ioFailed) return;
      ioFailed = false;
      last = raw;
      const config = raw === null ? defaultConfig : parseCompanionConfig(raw);
      lastValid = config;
      update(config);
    } catch { if (alive) invalid(); }
    finally { pending = false; }
  }
  void refresh();
  const timer = window.setInterval(refresh, 3000);
  window.addEventListener('storage', refresh);
  return () => { alive = false; window.clearInterval(timer); window.removeEventListener('storage', refresh); };
}
