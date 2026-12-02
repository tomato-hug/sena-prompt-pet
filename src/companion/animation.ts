// Loading is demand driven. Retain a bounded working set and never retry a
// known missing local atlas on every animation frame.
export class AtlasCache<T> {
  private readonly ready = new Map<string, T>();
  private readonly loading = new Set<string>();
  private readonly failed = new Set<string>();
  private readonly limit: number;
  private readonly load: (url: string) => Promise<T>;

  constructor(limit: number, load: (url: string) => Promise<T>) {
    this.limit = Math.max(1, limit);
    this.load = load;
  }
  get size() { return this.ready.size; }

  get(url?: string): T | undefined {
    if (!url) return undefined;
    const item = this.ready.get(url);
    if (item !== undefined) {
      this.ready.delete(url);
      this.ready.set(url, item);
      return item;
    }
    if (this.loading.size >= 2 || this.loading.has(url) || this.failed.has(url)) return undefined;
    this.loading.add(url);
    void this.load(url).then(value => {
      if (this.ready.size >= this.limit) {
        const oldest = this.ready.keys().next().value;
        if (oldest !== undefined) this.ready.delete(oldest);
      }
      this.ready.set(url, value);
    }, () => this.failed.add(url)).finally(() => this.loading.delete(url));
    return undefined;
  }
}

export function loadAtlas(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Atlas unavailable'));
    image.src = url;
  });
}

export function gestureAmount(elapsedMs: number, durationMs: number): number {
  if (durationMs <= 0 || elapsedMs <= 0 || elapsedMs >= durationMs) return 0;
  return Math.sin(Math.PI * elapsedMs / durationMs) ** 2;
}
