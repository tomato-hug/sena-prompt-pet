import { SharedPetBusMessage } from './types';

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
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      this.channel = new BroadcastChannel(CHANNEL_NAME);
      this.channel.onmessage = (ev: MessageEvent<SharedPetBusMessage>) => {
        this.listeners.forEach((cb) => cb(ev.data));
      };
    }
  }

  emit(msg: SharedPetBusMessage): void {
    this.listeners.forEach((cb) => cb(msg));
    this.channel?.postMessage(msg);

    if (isTauriRuntime()) {
      import('@tauri-apps/api/event')
        .then(({ emit }) => emit('sena://bus', msg))
        .catch(() => {});
    }
  }

  subscribe(callback: (msg: SharedPetBusMessage) => void): () => void {
    this.listeners.add(callback);
    let unlistenTauri: (() => void) | null = null;

    if (isTauriRuntime()) {
      import('@tauri-apps/api/event')
        .then(({ listen }) =>
          listen<SharedPetBusMessage>('sena://bus', (event) => {
            callback(event.payload);
          })
        )
        .then((unlisten) => {
          unlistenTauri = unlisten;
        })
        .catch(() => {});
    }

    return () => {
      this.listeners.delete(callback);
      if (unlistenTauri) unlistenTauri();
    };
  }
}

export const petBridge = new DesktopPetBridge();
