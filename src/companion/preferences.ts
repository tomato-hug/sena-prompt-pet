import { isTauriRuntime, petBridge } from '../shared/bridge';
import type {
  CompanionCustomOverlay,
  CompanionDiskSnapshot,
  ExternalPackFile,
} from './contracts';

export const COMPANION_CONFIG_KEY = 'sena.companion.config.v1';
export const COMPANION_CUSTOM_OVERLAY_KEY = 'sena.companion.overlay.v2';
export const COMPANION_CUSTOM_BACKUP_KEY = 'sena.companion.overlay.backup.v2';
export const COMPANION_EXTERNAL_PACKS_KEY = 'sena.companion.packs.v2';
export const COMPANION_ENABLED_KEY = 'sena.companion.enabled';
export const COMPANION_PREFERENCE_EVENT = 'sena-companion-preference';
export const COMPANION_OVERLAY_EVENT = 'sena-companion-overlay-updated';

export function subscribeBrowserPreference(update: () => void) {
  const storage = (event: StorageEvent) => {
    if (!event.key || event.key === COMPANION_ENABLED_KEY) update();
  };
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
  } catch {
    return false;
  }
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

function readBrowserExternalPacks(): ExternalPackFile[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(COMPANION_EXTERNAL_PACKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ExternalPackFile =>
        Boolean(item) &&
        typeof item.filename === 'string' &&
        typeof item.content === 'string'
    );
  } catch {
    return [];
  }
}

function saveBrowserExternalPacks(packs: ExternalPackFile[]) {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(COMPANION_EXTERNAL_PACKS_KEY, JSON.stringify(packs));
}

export async function readCompanionSnapshot(): Promise<CompanionDiskSnapshot> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<CompanionDiskSnapshot>('read_companion_snapshot');
  }
  const customOverlay =
    typeof localStorage !== 'undefined'
      ? localStorage.getItem(COMPANION_CUSTOM_OVERLAY_KEY)
      : null;
  const legacyOverride =
    typeof localStorage !== 'undefined'
      ? localStorage.getItem(COMPANION_CONFIG_KEY)
      : null;
  const externalPacks = readBrowserExternalPacks();
  const stamp = `web|${legacyOverride?.length ?? 0}|${customOverlay ?? ''}|${externalPacks
    .map((p) => `${p.filename}:${p.content.length}`)
    .join(',')}`;
  return {
    stamp,
    customOverlay,
    legacyOverride,
    externalPacks,
    configDir: 'localStorage://sena.companion',
  };
}

function broadcastOverlayChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(COMPANION_OVERLAY_EVENT));
  }
  petBridge.emit({ type: 'COMPANION_OVERLAY_UPDATED' });
}

export async function saveCompanionOverlay(
  overlay: CompanionCustomOverlay
): Promise<void> {
  const json = JSON.stringify(overlay, null, 2);
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke<string>('save_companion_overlay', { json });
    broadcastOverlayChanged();
    return;
  }
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(COMPANION_CUSTOM_OVERLAY_KEY, json);
  }
  broadcastOverlayChanged();
}

export async function resetCompanionOverlay(): Promise<void> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke<string>('reset_companion_overlay');
    broadcastOverlayChanged();
    return;
  }
  if (typeof localStorage !== 'undefined') {
    const existing = localStorage.getItem(COMPANION_CUSTOM_OVERLAY_KEY);
    if (existing) {
      localStorage.setItem(COMPANION_CUSTOM_BACKUP_KEY, existing);
    }
    localStorage.removeItem(COMPANION_CUSTOM_OVERLAY_KEY);
  }
  broadcastOverlayChanged();
}

export async function importCompanionPack(
  filename: string,
  content: string
): Promise<void> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke<string>('import_companion_pack', { filename, content });
    broadcastOverlayChanged();
    return;
  }
  const cleanName = filename.endsWith('.senapack.json')
    ? filename
    : filename.endsWith('.json')
      ? `${filename.slice(0, -5)}.senapack.json`
      : `${filename}.senapack.json`;
  const list = readBrowserExternalPacks().filter((p) => p.filename !== cleanName);
  list.push({ filename: cleanName, content });
  saveBrowserExternalPacks(list);
  broadcastOverlayChanged();
}

export async function deleteCompanionPack(filename: string): Promise<void> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke<string>('delete_companion_pack', { filename });
    broadcastOverlayChanged();
    return;
  }
  const list = readBrowserExternalPacks().filter((p) => p.filename !== filename);
  saveBrowserExternalPacks(list);
  broadcastOverlayChanged();
}
