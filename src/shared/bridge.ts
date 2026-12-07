import type { SharedPetBusMessage } from './types.ts';

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

const CHANNEL_NAME = 'sena-prompt-pet-bus';

class DesktopPetBridge {
  private channel: BroadcastChannel | null = null;
  private listeners = new Set<(msg: SharedPetBusMessage) => void>();

  constructor() {
    if (typeof window !== 'undefined' && !isTauriRuntime() && 'BroadcastChannel' in window) {
      this.channel = new BroadcastChannel(CHANNEL_NAME);
      this.channel.onmessage = (ev: MessageEvent<SharedPetBusMessage>) => {
        this.listeners.forEach((cb) => cb(ev.data));
      };
    }
  }

  emit(msg: SharedPetBusMessage): void {
    if (isTauriRuntime()) {
      import('@tauri-apps/api/event')
        .then(({ emit }) => emit('sena://bus', msg))
        .catch(() => this.listeners.forEach(cb => cb(msg)));
      return;
    }
    this.listeners.forEach(cb => cb(msg));
    this.channel?.postMessage(msg);
  }

  subscribe(callback: (msg: SharedPetBusMessage) => void): () => void {
    this.listeners.add(callback);
    let active = true;
    let unlistenTauri: (() => void) | null = null;

    if (isTauriRuntime()) {
      import('@tauri-apps/api/event')
        .then(({ listen }) =>
          listen<SharedPetBusMessage>('sena://bus', (event) => {
            if (active) callback(event.payload);
          })
        )
        .then((unlisten) => {
          if (active) unlistenTauri = unlisten; else unlisten();
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      this.listeners.delete(callback);
      if (unlistenTauri) unlistenTauri();
    };
  }
}

export const petBridge = new DesktopPetBridge();
