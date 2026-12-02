// Two-tier sprite atlas cache (Pinned Core Resident Set + Bounded LRU Working Set)
// with off-main-thread ImageBitmap pre-decoding and safe GPU texture disposal.
export type DecodedAtlasSurface = HTMLImageElement | ImageBitmap;

export const CORE_RESIDENT_CLIPS: readonly string[] = [
  'idle_loop',
  'typing_start',
  'typing_loop',
  'typing_end',
  'peeking_start',
  'peeking_loop',
  'peeking_listen_loop',
  'peeking_rest_loop',
  'peeking_end',
  'lifted_start',
  'lifted_loop',
  'land_bounce',
  'happy_loop',
  'magic_cast_loop',
];

export function atlasPixelWidth(surface: DecodedAtlasSurface): number {
  return 'naturalWidth' in surface ? surface.naturalWidth : surface.width;
}

export function disposeDecodedAtlas(surface: DecodedAtlasSurface): void {
  if (typeof (surface as ImageBitmap).close === 'function') {
    try {
      (surface as ImageBitmap).close();
    } catch {
      // Ignore already-closed ImageBitmap handles.
    }
  }
}

export class AtlasCache<T> {
  private readonly pinnedKeys = new Set<string>();
  private readonly pinned = new Map<string, T>();
  private readonly ready = new Map<string, T>();
  private readonly loading = new Set<string>();
  private readonly prewarmQueue: string[] = [];
  private readonly failed = new Set<string>();
  private readonly limit: number;
  private readonly maxConcurrent: number;
  private readonly load: (url: string) => Promise<T>;
  private readonly dispose?: (item: T) => void;

  constructor(
    limit: number,
    load: (url: string) => Promise<T>,
    options?: { maxConcurrent?: number; dispose?: (item: T) => void }
  ) {
    this.limit = Math.max(1, limit);
    this.maxConcurrent = Math.max(2, options?.maxConcurrent ?? 4);
    this.load = load;
    this.dispose = options?.dispose;
  }

  get size(): number {
    return this.ready.size;
  }

  get totalResidentSize(): number {
    return this.pinned.size + this.ready.size;
  }

  has(url?: string): boolean {
    if (!url) return false;
    return this.pinned.has(url) || this.ready.has(url);
  }

  /** Mark URLs as non-evictable core resident strips and schedule background pre-decoding. */
  pin(urls: readonly string[]): void {
    for (const url of urls) {
      if (!url) continue;
      this.pinnedKeys.add(url);
      const existing = this.ready.get(url);
      if (existing !== undefined) {
        this.ready.delete(url);
        this.pinned.set(url, existing);
      } else if (!this.pinned.has(url) && !this.loading.has(url) && !this.failed.has(url)) {
        this.enqueuePrewarm(url);
      }
    }
    this.pumpPrewarm();
  }

  /** Warm URLs into the bounded LRU pool without blocking urgent active clip requests. */
  prewarm(urls: readonly string[]): void {
    for (const url of urls) {
      if (!url || this.has(url) || this.loading.has(url) || this.failed.has(url)) continue;
      this.enqueuePrewarm(url);
    }
    this.pumpPrewarm();
  }

  clear(): void {
    if (this.dispose) {
      for (const item of this.pinned.values()) this.dispose(item);
      for (const item of this.ready.values()) this.dispose(item);
    }
    this.pinnedKeys.clear();
    this.pinned.clear();
    this.ready.clear();
    this.prewarmQueue.length = 0;
    this.failed.clear();
  }

  get(url?: string): T | undefined {
    if (!url) return undefined;
    const pinnedItem = this.pinned.get(url);
    if (pinnedItem !== undefined) return pinnedItem;

    const item = this.ready.get(url);
    if (item !== undefined) {
      this.ready.delete(url);
      this.ready.set(url, item);
      return item;
    }
    if (
      this.loading.size >= this.maxConcurrent ||
      this.loading.has(url) ||
      this.failed.has(url)
    ) {
      return undefined;
    }
    this.startLoad(url);
    return undefined;
  }

  private enqueuePrewarm(url: string): void {
    if (!this.prewarmQueue.includes(url)) {
      this.prewarmQueue.push(url);
    }
  }

  private pumpPrewarm(): void {
    while (this.loading.size < Math.max(1, this.maxConcurrent - 1) && this.prewarmQueue.length > 0) {
      const next = this.prewarmQueue.shift()!;
      if (this.has(next) || this.loading.has(next) || this.failed.has(next)) continue;
      this.startLoad(next);
    }
  }

  private startLoad(url: string): void {
    this.loading.add(url);
    void this.load(url)
      .then(
        (value) => {
          if (this.pinnedKeys.has(url)) {
            this.pinned.set(url, value);
            return;
          }
          if (this.ready.size >= this.limit) {
            const oldest = this.ready.keys().next().value;
            if (oldest !== undefined) {
              const evicted = this.ready.get(oldest);
              this.ready.delete(oldest);
              if (evicted !== undefined && this.dispose) {
                this.dispose(evicted);
              }
            }
          }
          this.ready.set(url, value);
        },
        () => this.failed.add(url)
      )
      .finally(() => {
        this.loading.delete(url);
        this.pumpPrewarm();
      });
  }
}

export function loadAtlas(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      if (typeof image.decode === 'function') {
        image.decode().then(() => resolve(image), () => resolve(image));
      } else {
        resolve(image);
      }
    };
    image.onerror = () => reject(new Error('Atlas unavailable'));
    image.src = url;
  });
}

/**
 * Prefer off-main-thread `fetch -> createImageBitmap(blob)` so switching into a
 * 32-frame `@2x` strip never stalls the WebView main thread on first `drawImage`.
 * Gracefully falls back to `loadAtlas` for `data:` URLs or non-ImageBitmap runtimes.
 */
export async function loadDecodedAtlas(url: string): Promise<DecodedAtlasSurface> {
  if (
    !url.startsWith('data:') &&
    typeof fetch === 'function' &&
    typeof createImageBitmap === 'function'
  ) {
    try {
      const resp = await fetch(url, { cache: 'force-cache' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      return await createImageBitmap(blob);
    } catch {
      return loadAtlas(url);
    }
  }
  return loadAtlas(url);
}

export function gestureAmount(elapsedMs: number, durationMs: number): number {
  if (durationMs <= 0 || elapsedMs <= 0 || elapsedMs >= durationMs) return 0;
  return Math.sin((Math.PI * elapsedMs) / durationMs) ** 2;
}
