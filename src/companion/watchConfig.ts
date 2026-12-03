import { isTauriRuntime, petBridge } from '../shared/bridge';
import { loadPetSkin, PET_SKIN_STORAGE_KEY } from '../shared/petSkin';
import { defaultConfig } from './config';
import type { CompanionConfig, SynthesizedCompanionBundle } from './contracts';
import {
  COMPANION_OVERLAY_EVENT,
  readCompanionSnapshot,
} from './preferences';
import {
  createDefaultCustomOverlay,
  synthesizeCompanionBundle,
} from './synthesizer';

let lastValid: CompanionConfig | null = null;
let lastBundle: SynthesizedCompanionBundle | null = null;

export const lastValidCompanionConfig = () => lastValid;
export const lastValidCompanionBundle = () => lastBundle;

/**
 * Watches composite companion state (`companion.custom.json`, `packs/*.senapack.json`,
 * legacy `companion.json`, active pet skin linkage, and hourly solar-term/weekday window ticks).
 * Only whole, validated revisions replace the live profile.
 */
export function watchCompanionBundle(
  update: (bundle: SynthesizedCompanionBundle) => void,
  invalid = () => {}
) {
  let alive = true;
  let pending = false;
  let queued = false;
  let lastKey: string | undefined;
  let ioFailed = false;

  async function refresh(force = false) {
    if (pending) {
      queued = true;
      return;
    }
    pending = true;
    try {
      const now = new Date();
      const hourBucket = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}`;
      const skin = loadPetSkin();

      if (isTauriRuntime() && !force && !ioFailed && lastKey) {
        const { invoke } = await import('@tauri-apps/api/core');
        const observed = await invoke<string>('companion_config_stamp').catch(() => undefined);
        if (observed !== undefined && `${observed}|${skin}|${hourBucket}` === lastKey) {
          return;
        }
      }

      const snapshot = await readCompanionSnapshot().catch((err) => {
        ioFailed = true;
        throw err;
      });
      if (!alive) return;

      const compositeKey = `${snapshot.stamp}|${skin}|${hourBucket}`;
      if (!force && compositeKey === lastKey && !ioFailed) return;
      ioFailed = false;
      lastKey = compositeKey;

      const bundle = synthesizeCompanionBundle({
        snapshot,
        activeSkin: skin,
        now,
      });
      lastValid = bundle.config;
      lastBundle = bundle;
      update(bundle);
    } catch {
      if (alive) invalid();
    } finally {
      pending = false;
      if (queued && alive) {
        queued = false;
        void refresh(true);
      }
    }
  }

  void refresh(true);
  const timer = window.setInterval(() => void refresh(false), 3000);
  const onImmediateChange = () => void refresh(true);
  const onStorage = (ev: StorageEvent) => {
    if (!ev.key || ev.key.startsWith('sena.companion') || ev.key === PET_SKIN_STORAGE_KEY) {
      void refresh(true);
    }
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(COMPANION_OVERLAY_EVENT, onImmediateChange);
  const stopBus = petBridge.subscribe((msg) => {
    if (msg.type === 'COMPANION_OVERLAY_UPDATED' || msg.type === 'PET_SKIN_CHANGED') {
      void refresh(true);
    }
  });

  let unlistenNative: (() => void) | null = null;
  if (isTauriRuntime()) {
    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen('sena://companion-overlay-updated', () => {
          if (alive) void refresh(true);
        })
      )
      .then((unlisten) => {
        if (alive) unlistenNative = unlisten;
        else unlisten();
      })
      .catch(() => {});
  }

  return () => {
    alive = false;
    window.clearInterval(timer);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(COMPANION_OVERLAY_EVENT, onImmediateChange);
    stopBus();
    unlistenNative?.();
  };
}

export function watchCompanionConfig(
  update: (config: CompanionConfig) => void,
  invalid = () => {}
) {
  return watchCompanionBundle((bundle) => update(bundle.config), invalid);
}

export function fallbackCompanionBundle(): SynthesizedCompanionBundle {
  return (
    lastBundle ?? {
      config: lastValid ?? defaultConfig,
      overlay: createDefaultCustomOverlay(),
      externalPacks: [],
      quarantined: [],
      legacyRawOverride: false,
    }
  );
}
