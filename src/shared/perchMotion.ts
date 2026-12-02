import type { WallClip } from '../companion/contracts.ts';

export type PerchLoop = WallClip;

export const PERCH_LOOP_FRAMES = 32;
export const PERCH_LOOP_FPS = 8;
export const PERCH_HOLD_MS = 12_000;

export function isPerchLoop(clip: string): clip is PerchLoop {
  return clip === 'peeking_loop' || clip === 'peeking_listen_loop' || clip === 'peeking_rest_loop';
}

// The strips share the same grip at the loop seam. Take the shorter route so
// an interrupted gesture reaches it in at most 200 ms of animation time.
export function approachPerchGrip(frame: number, dt: number): number {
  const forward = frame >= PERCH_LOOP_FRAMES / 2;
  const remaining = forward ? PERCH_LOOP_FRAMES - frame : frame;
  const step = dt * (PERCH_LOOP_FRAMES / 2) / 0.2;
  if (remaining <= step) return 0;
  return forward ? frame + step : frame - step;
}

export function advanceToPerchClip(clip: PerchLoop, frame: number, target: PerchLoop, speed: number, dt: number) {
  if (target === clip) {
    return { clip, frame: (frame + dt * PERCH_LOOP_FPS * speed) % PERCH_LOOP_FRAMES };
  }
  const gripFrame = approachPerchGrip(frame, dt);
  return { clip: gripFrame === 0 ? target : clip, frame: gripFrame };
}
