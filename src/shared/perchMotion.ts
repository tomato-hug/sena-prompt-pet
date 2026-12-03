import type { WallClip } from '../companion/contracts.ts';

export type PerchLoop = WallClip;

export const PERCH_LOOP_FRAMES = 32;
export const PERCH_LOOP_FPS = 8;
export const PERCH_HOLD_MS = 12_000;
export const FAST_PERCH_EXIT_SECONDS = 0.08;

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

// Fast 80ms grip release used when leaving wall-perch or entering arcane magic cast,
// eliminating the 200ms perceptible exit lag while keeping paw release continuous.
export function approachPerchExitGrip(frame: number, dt: number): number {
  const forward = frame >= PERCH_LOOP_FRAMES / 2;
  const remaining = forward ? PERCH_LOOP_FRAMES - frame : frame;
  const step = dt * (PERCH_LOOP_FRAMES / 2) / FAST_PERCH_EXIT_SECONDS;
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

/**
 * Phase-matched zero-latency handoff across quiet wall-perch postures:
 * All 32-frame wall strips share identical paw rim coordinates (`y = 178`),
 * so switching between `peeking_loop`, `peeking_listen_loop`, and `peeking_rest_loop`
 * inherits normalized phase immediately without rewinding up to 200ms to frame 0.
 */
export function handoffPerchClipPhaseMatched(
  _clip: PerchLoop,
  frame: number,
  target: PerchLoop,
  speed: number,
  dt: number
): { clip: PerchLoop; frame: number } {
  const nextFrame = (frame + dt * PERCH_LOOP_FPS * speed) % PERCH_LOOP_FRAMES;
  return { clip: target, frame: nextFrame < 0 ? 0 : nextFrame };
}

/**
 * Computes bounded sway tilt angle (degrees) during pet drag:
 * - Free-desktop lifted drag: pivots around upper collar up to ±14°
 * - Wall-perched horizontal rail slide: pivots around paw rim (`y = 178`) up to ±4.5°
 */
export function computeDragBodyTiltDeg(
  dragVx: number,
  isLifted: boolean,
  isRailSliding: boolean
): number {
  if (!Number.isFinite(dragVx)) return 0;
  if (isLifted) {
    return Math.max(-14, Math.min(14, -dragVx * 0.016));
  }
  if (isRailSliding) {
    return Math.max(-4.5, Math.min(4.5, dragVx * 0.0055));
  }
  return 0;
}
