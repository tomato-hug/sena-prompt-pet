import type { ActivitySample } from './contracts.ts';

export interface NativeEnvelope {
  sample: ActivitySample;
  observedAtMs: number;
}

export function freshNativeTime(observedAtMs: number, wallNow: number) {
  const age = wallNow - observedAtMs;
  return Number.isFinite(age) && age >= -50 && age <= 500;
}

// WebKit can queue evaluations after AppKit has already accepted them. Date.now
// only aligns process clocks; rate, duration and cooldown use monotonic time.
export class NativeBatchClock {
  private seq = -1;
  private barrier = -Infinity;
  private stale = false;
  private offset: number | null = null;

  interrupt(epoch: number) {
    this.barrier = epoch;
    this.stale = true;
  }
  receive(event: NativeEnvelope, wallNow: number, monoNow: number): { reset: boolean; at: number | null } {
    if (!event?.sample || !Number.isSafeInteger(event.sample.seq) || event.sample.seq <= this.seq) {
      return { reset: false, at: null };
    }
    this.seq = event.sample.seq;
    const offset = wallNow - monoNow;
    const jump = this.offset !== null && Math.abs(offset - this.offset) > 1000;
    if (jump) this.barrier = -Infinity;
    this.offset = offset;
    if (!freshNativeTime(event.observedAtMs, wallNow) || event.observedAtMs < this.barrier) {
      const reset = !this.stale;
      this.stale = true;
      return { reset, at: null };
    }
    this.stale = false;
    return { reset: jump, at: Math.max(0, monoNow - Math.max(0, wallNow - event.observedAtMs)) };
  }
}
