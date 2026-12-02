import { isTauriRuntime } from '../shared/bridge';

export const COMPANION_CONFIG_KEY = 'sena.companion.config.v1';
export const COMPANION_ENABLED_KEY = 'sena.companion.enabled';
export const COMPANION_PREFERENCE_EVENT = 'sena-companion-preference';

export function subscribeBrowserPreference(update: () => void) {
  const storage = (event: StorageEvent) => { if (!event.key || event.key === COMPANION_ENABLED_KEY) update(); };
  window.addEventListener('storage', storage);
  window.addEventListener(COMPANION_PREFERENCE_EVENT, update);
  return () => {
    window.removeEventListener('storage', storage);
    window.removeEventListener(COMPANION_PREFERENCE_EVENT, update);
  };
}

export function browserCompanionEnabled(): boolean {
  try {
    const stored = localStorage.getItem(COMPANION_ENABLED_KEY);
    return stored === null || stored === 'true';
  }
  catch { return false; }
}

export async function readCompanionPreference(): Promise<boolean> {
  if (!isTauriRuntime()) return browserCompanionEnabled();
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<boolean>('get_companion_enabled');
}

export async function saveCompanionPreference(enabled: boolean): Promise<boolean> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<boolean>('set_companion_enabled', { enabled });
  }
  localStorage.setItem(COMPANION_ENABLED_KEY, String(enabled));
  window.dispatchEvent(new Event(COMPANION_PREFERENCE_EVENT));
  return enabled;
}

export async function readCompanionConfig(): Promise<string | null> {
  if (!isTauriRuntime()) return localStorage.getItem(COMPANION_CONFIG_KEY);
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('read_companion_config');
}
