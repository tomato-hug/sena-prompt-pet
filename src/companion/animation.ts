// Two-tier sprite atlas cache (Pinned Core Resident Set + Bounded LRU Working Set)
// with off-main-thread ImageBitmap pre-decoding, urgent active-clip prioritization, and safe GPU texture disposal.
import { PERCH_LOOP_FPS, PERCH_LOOP_FRAMES } from '../shared/perchMotion.ts';

export type DecodedAtlasSurface = HTMLImageElement | ImageBitmap;

export interface ClipSpec {
  frames: number;
  fps: number;
  loop: boolean;
}

export const CLIP_MANIFEST: Record<string, ClipSpec> = {
  idle_loop: { frames: 24, fps: 10, loop: true },
  fidget_single: { frames: 16, fps: 14, loop: false },
  pat_single: { frames: 14, fps: 22, loop: false },
  poke_cheek_single: { frames: 16, fps: 18, loop: false },
  tail_flick_single: { frames: 16, fps: 18, loop: false },
  dizzy_single: { frames: 18, fps: 16, loop: false },
  lifted_start: { frames: 4, fps: 24, loop: false },
  lifted_loop: { frames: 16, fps: 18, loop: true },
  land_bounce: { frames: 8, fps: 24, loop: false },
  walk_start: { frames: 4, fps: 24, loop: false },
  walk_loop: { frames: 16, fps: 18, loop: true },
  walk_end: { frames: 5, fps: 24, loop: false },
  edge_peek_single: { frames: 20, fps: 15, loop: false },
  inspire_nod_single: { frames: 16, fps: 18, loop: false },
  combo_cheer_single: { frames: 20, fps: 18, loop: false },
  sleepy_pop_wake_single: { frames: 18, fps: 16, loop: false },
  wave_hello_single: { frames: 24, fps: 16, loop: false },
  stretch_break_single: { frames: 28, fps: 14, loop: false },
  sip_cocoa_single: { frames: 36, fps: 14, loop: false },
  groom_ear_single: { frames: 22, fps: 14, loop: false },
  waiting_perk_loop: { frames: 24, fps: 10, loop: true },
  console_concern_single: { frames: 24, fps: 14, loop: false },

  typing_start: { frames: 6, fps: 28, loop: false },
  typing_loop: { frames: 16, fps: 22, loop: true },
  typing_end: { frames: 6, fps: 26, loop: false },

  peeking_start: { frames: 8, fps: 24, loop: false },
  typing_to_peeking: { frames: 6, fps: 26, loop: false },
  peeking_loop: { frames: PERCH_LOOP_FRAMES, fps: PERCH_LOOP_FPS, loop: true },
  peeking_listen_loop: { frames: PERCH_LOOP_FRAMES, fps: PERCH_LOOP_FPS, loop: true },
  peeking_rest_loop: { frames: PERCH_LOOP_FRAMES, fps: PERCH_LOOP_FPS, loop: true },
  peeking_magic_loop: { frames: PERCH_LOOP_FRAMES, fps: 18, loop: true },
  peeking_end: { frames: 7, fps: 24, loop: false },
  peeking_to_dancing: { frames: 6, fps: 24, loop: false },

  typing_to_dancing: { frames: 6, fps: 24, loop: false },
  dancing_start: { frames: 6, fps: 24, loop: false },
  dancing_loop: { frames: 32, fps: 18, loop: true },
  dancing_end: { frames: 6, fps: 24, loop: false },

  typing_to_cooldown: { frames: 5, fps: 24, loop: false },
  dancing_to_cooldown: { frames: 6, fps: 24, loop: false },
  cooldown_loop: { frames: 12, fps: 18, loop: true },
  cooldown_end: { frames: 5, fps: 24, loop: false },

  browsing_start: { frames: 6, fps: 24, loop: false },
  browsing_loop: { frames: 16, fps: 14, loop: true },
  browsing_end: { frames: 6, fps: 28, loop: false },

  sleepy_start: { frames: 6, fps: 20, loop: false },
  sleepy_loop: { frames: 24, fps: 8, loop: true },
  sleepy_end: { frames: 6, fps: 26, loop: false },

  thinking_start: { frames: 6, fps: 24, loop: false },
  thinking_loop: { frames: 16, fps: 20, loop: true },
  thinking_end: { frames: 6, fps: 24, loop: false },

  magic_cast_start: { frames: 6, fps: 24, loop: false },
  magic_cast_loop: { frames: 20, fps: 20, loop: true },
  magic_cast_end: { frames: 6, fps: 24, loop: false },
  magic_cast_to_happy: { frames: 5, fps: 24, loop: false },

  thinking_to_happy: { frames: 5, fps: 24, loop: false },
  happy_start: { frames: 6, fps: 24, loop: false },
  happy_loop: { frames: 16, fps: 20, loop: true },
  happy_end: { frames: 6, fps: 24, loop: false },

  morning_wake_single: { frames: 40, fps: 16, loop: false },
  breakfast_meal_start: { frames: 8, fps: 20, loop: false },
  breakfast_meal_loop: { frames: 38, fps: 16, loop: true },
  breakfast_meal_end: { frames: 8, fps: 20, loop: false },
  noon_meal_start: { frames: 8, fps: 20, loop: false },
  noon_meal_loop: { frames: 36, fps: 16, loop: true },
  noon_meal_end: { frames: 8, fps: 20, loop: false },
  afternoon_tea_single: { frames: 42, fps: 16, loop: false },
  evening_dinner_start: { frames: 10, fps: 20, loop: false },
  evening_dinner_loop: { frames: 40, fps: 16, loop: true },
  evening_dinner_end: { frames: 10, fps: 20, loop: false },
  read_book_single: { frames: 44, fps: 16, loop: false },
  catch_star_single: { frames: 42, fps: 16, loop: false },
  bedtime_quilt_start: { frames: 14, fps: 18, loop: false },
  bedtime_quilt_loop: { frames: 40, fps: 15, loop: true },
  bedtime_quilt_end: { frames: 16, fps: 18, loop: false },
  bedtime_toss_single: { frames: 28, fps: 15, loop: false },
};

export const CORE_RESIDENT_CLIPS: readonly string[] = [
  'idle_loop',
  'typing_start',
  'typing_loop',
  'typing_end',
  'peeking_start',
  'peeking_loop',
  'peeking_listen_loop',
  'peeking_rest_loop',
  'peeking_magic_loop',
  'peeking_end',
  'lifted_start',
  'lifted_loop',
  'land_bounce',
  'happy_loop',
  'thinking_loop',
  'magic_cast_loop',
];

export const TRANSITION_AND_INTERACTION_CLIPS: readonly string[] = [
  'wave_hello_single',
  'pat_single',
  'poke_cheek_single',
  'tail_flick_single',
  'combo_cheer_single',
  'dizzy_single',
  'sleepy_pop_wake_single',
  'fidget_single',
  'inspire_nod_single',
  'edge_peek_single',
  'walk_start',
  'walk_loop',
  'walk_end',
  'thinking_start',
  'thinking_end',
  'thinking_to_happy',
  'magic_cast_start',
  'magic_cast_end',
  'magic_cast_to_happy',
  'happy_start',
  'happy_end',
  'typing_to_peeking',
];

export const AMBIENT_AND_FLOW_CLIPS: readonly string[] = [
  'stretch_break_single',
  'sip_cocoa_single',
  'groom_ear_single',
  'waiting_perk_loop',
  'console_concern_single',
  'typing_to_dancing',
  'peeking_to_dancing',
  'dancing_start',
  'dancing_loop',
  'dancing_end',
  'typing_to_cooldown',
  'dancing_to_cooldown',
  'cooldown_loop',
  'cooldown_end',
  'browsing_start',
  'browsing_loop',
  'browsing_end',
  'sleepy_start',
  'sleepy_loop',
  'sleepy_end',
  'morning_wake_single',
  'breakfast_meal_start',
  'breakfast_meal_loop',
  'breakfast_meal_end',
  'noon_meal_start',
  'noon_meal_loop',
  'noon_meal_end',
  'afternoon_tea_single',
  'evening_dinner_start',
  'evening_dinner_loop',
  'evening_dinner_end',
  'read_book_single',
  'catch_star_single',
  'bedtime_quilt_start',
  'bedtime_quilt_loop',
  'bedtime_quilt_end',
  'bedtime_toss_single',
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

  hasFailed(url?: string): boolean {
    return Boolean(url && this.failed.has(url));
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
        this.enqueuePrewarm(url, false);
      }
    }
    this.pumpPrewarm();
  }

  /** Warm URLs into the bounded LRU pool without blocking urgent active clip requests. */
  prewarm(urls: readonly string[]): void {
    for (const url of urls) {
      if (!url || this.has(url) || this.loading.has(url) || this.failed.has(url)) continue;
      this.enqueuePrewarm(url, false);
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
    if (this.loading.has(url) || this.failed.has(url)) {
      return undefined;
    }
    // Urgent active clip request: jump ahead of background prewarm queue if concurrency slots are full
    if (this.loading.size >= this.maxConcurrent) {
      this.enqueuePrewarm(url, true);
      return undefined;
    }
    const existingIdx = this.prewarmQueue.indexOf(url);
    if (existingIdx >= 0) {
      this.prewarmQueue.splice(existingIdx, 1);
    }
    this.startLoad(url);
    return undefined;
  }

  private enqueuePrewarm(url: string, urgentFront: boolean): void {
    const idx = this.prewarmQueue.indexOf(url);
    if (idx >= 0) {
      if (urgentFront && idx > 0) {
        this.prewarmQueue.splice(idx, 1);
        this.prewarmQueue.unshift(url);
      }
      return;
    }
    if (urgentFront) {
      this.prewarmQueue.unshift(url);
    } else {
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
