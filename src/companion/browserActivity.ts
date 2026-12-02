import type { ActivitySample } from './contracts.ts';

export const SAMPLE_MS = 225;
type KeyFlags = Pick<KeyboardEvent, 'repeat' | 'isComposing' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'> & { location?: number };

// No event objects, individual timestamps or character strings are retained.
export class BrowserActivity {
  private count = 0;
  private pointerActive = false;
  private compositionCandidateUntil = -Infinity;
  private lastFlush: number;
  private activeAt: number;
  private seq = 0;

  constructor(now: number) {
    this.lastFlush = this.activeAt = now;
  }
  key(flags: KeyFlags, now = performance.now()) {
    this.compositionCandidateUntil = -Infinity;
    if (flags.repeat || flags.isComposing || flags.metaKey || flags.altKey || flags.ctrlKey) return;
    if (flags.shiftKey && (flags.location === 1 || flags.location === 2)) return;
    if (this.count < 12) {
      this.count++;
      this.compositionCandidateUntil = now + 32;
    }
  }
  startComposition(now = performance.now()) {
    // UI Events may deliver the opening keydown before isComposing becomes true.
    if (now <= this.compositionCandidateUntil && this.count > 0) this.count--;
    this.compositionCandidateUntil = -Infinity;
  }
  committedComposition() {
    this.count = Math.min(12, this.count + 1);
  }
  pointer() {
    this.pointerActive = true;
  }
  reset(now: number) {
    this.lastFlush = this.activeAt = now;
    this.count = 0;
    this.pointerActive = false;
    this.compositionCandidateUntil = -Infinity;
  }
  flush(now: number, perched: boolean): ActivitySample {
    const elapsedMs = Math.max(1, Math.round(now - this.lastFlush));
    if (elapsedMs > 2000) this.reset(now);
    if (this.count || this.pointerActive) this.activeAt = now;
    const sample = { seq: ++this.seq, count: this.count, elapsedMs, idleMs: Math.round(now - this.activeAt),
      perched, targetChanged: false, enabled: true };
    this.count = 0;
    this.pointerActive = false;
    this.lastFlush = now;
    this.compositionCandidateUntil = -Infinity;
    return sample;
  }
}
