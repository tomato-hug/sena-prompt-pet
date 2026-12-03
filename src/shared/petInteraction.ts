import type {
  CircadianPeriod,
  PetMotionState,
  PetTouchZone,
  PointerSide,
} from './types';

/**
 * Explicit pet spatial mode decoupled from sprite rendering and audio playback.
 */
export type PetSpatialMode = 'free_desktop' | 'wall_perched';

/**
 * Semantic hit-test zones inside the 180x220 logical pet window.
 */
export type PetHitRegion = 'transparent_through' | 'body_invoke_zone';

/**
 * Source metadata attached to a validated pet click event.
 */
export type PetClickTriggerSource =
  | 'perched_body_click'
  | 'perched_alt_pat'
  | 'desktop_body_click'
  | 'desktop_alt_pat';

/**
 * Dispatched high-level command produced by the pet click state machine.
 */
export type PetClickDispatchAction =
  | { type: 'none'; reason: 'transparent' | 'drag_active' | 'debounced' }
  | { type: 'toggle_optimizer'; source: PetClickTriggerSource }
  | { type: 'pat_head'; source: PetClickTriggerSource }
  | { type: 'poke_cheek'; source: PetClickTriggerSource }
  | { type: 'touch_tail'; source: PetClickTriggerSource };

export interface PetPoint {
  x: number;
  y: number;
}

export const PET_WINDOW_LOGICAL_WIDTH = 180;
export const PET_WINDOW_LOGICAL_HEIGHT = 220;
export const PERCHED_VISIBLE_TOP_Y = 42;
export const PERCHED_RIM_CLIP_Y = 179;
export const PET_DRAG_HYSTERESIS_PX = 6;
export const PET_CLICK_DEBOUNCE_MS = 180;

export function resolvePetSpatialMode(
  motionState: PetMotionState,
  hasCompanionWallPose: boolean
): PetSpatialMode {
  if (motionState === 'peeking' || hasCompanionWallPose) {
    return 'wall_perched';
  }
  return 'free_desktop';
}

/**
 * Pure deterministic hit-test geometry synchronized 1:1 with Rust `window_manager::pet_window_opaque_hit_logical`.
 * In ALL states (both `wall_perched` and `free_desktop`), every non-transparent pixel of Sena
 * maps to `body_invoke_zone` so any plain left-click unconditionally opens the Prompt Optimizer!
 */
export function classifyPetHitRegion(
  x: number,
  y: number,
  spatialMode: PetSpatialMode,
  pointerSide: PointerSide = 'none'
): PetHitRegion {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    x < 0 ||
    x > PET_WINDOW_LOGICAL_WIDTH ||
    y < 0 ||
    y > PET_WINDOW_LOGICAL_HEIGHT
  ) {
    return 'transparent_through';
  }

  if (spatialMode === 'wall_perched') {
    // Bottom rim strip (177, 220] overlaps the host composer input box and MUST pass clicks through.
    // Top strip [0, 42) sits above Sena's fox ears and also passes clicks through.
    if (y < PERCHED_VISIBLE_TOP_Y || y > PERCHED_RIM_CLIP_Y) {
      return 'transparent_through';
    }
    const inPerchedBody = x >= 34 && x <= 152;
    const inPerchedTail = x >= 18 && x <= 74 && y >= 92;
    if (!inPerchedBody && !inPerchedTail) {
      return 'transparent_through';
    }
    return 'body_invoke_zone';
  }

  // Free desktop mode: character body [28, 154]x[22, 202] + fluffy tail [18, 78]x[90, 188] + optional bubble
  const inCharBody = x >= 28 && x <= 154 && y >= 22 && y <= 202;
  const inCharTail = x >= 18 && x <= 78 && y >= 90 && y <= 188;
  const inLeftBubble = pointerSide === 'left' && x >= 4 && x <= 52 && y >= 94 && y <= 148;
  const inRightBubble = pointerSide === 'right' && x >= 128 && x <= 176 && y >= 94 && y <= 148;

  if (!inCharBody && !inCharTail && !inLeftBubble && !inRightBubble) {
    return 'transparent_through';
  }

  return 'body_invoke_zone';
}

/**
 * Synchronized 1:1 with Rust `window_manager::classify_pet_touch_zone_logical`.
 * Partitioned only for secondary touch (`Alt + Click` or Right-Click); plain Left-Click
 * always invokes `toggle_optimizer`.
 */
export function classifyPetTouchZone(
  x: number,
  y: number,
  spatialMode: PetSpatialMode
): PetTouchZone {
  if (spatialMode === 'wall_perched') {
    if (x >= 18 && x < 64 && y >= 112 && y <= PERCHED_RIM_CLIP_Y) {
      return 'tail';
    }
    return y <= 136 ? 'head' : 'cheek';
  }
  if (x >= 18 && x < 66 && y >= 96 && y <= 188) {
    return 'tail';
  }
  return y <= 98 ? 'head' : 'cheek';
}

export interface PetClickEvaluationInput {
  x: number;
  y: number;
  spatialMode: PetSpatialMode;
  pointerSide?: PointerSide;
  altKey?: boolean;
  rightButton?: boolean;
  dragMovedBeyondThreshold: boolean;
  nowMs: number;
  lastAcceptedClickAtMs: number;
}

/**
 * Pure event-to-action resolver:
 * - Plain primary click on Sena in ANY state (`free_desktop` or `wall_perched`) -> `toggle_optimizer` (singleton open/focus)
 * - `Alt + Click` or Right-Click -> zoned touch (`pat_head` / `poke_cheek` / `touch_tail`)
 * - Drag beyond hysteresis or transparent margin -> `'none'`
 */
export function evaluatePetClickDispatch(input: PetClickEvaluationInput): {
  action: PetClickDispatchAction;
  nextAcceptedClickAtMs: number;
} {
  if (input.dragMovedBeyondThreshold) {
    return {
      action: { type: 'none', reason: 'drag_active' },
      nextAcceptedClickAtMs: input.lastAcceptedClickAtMs,
    };
  }

  const region = classifyPetHitRegion(
    input.x,
    input.y,
    input.spatialMode,
    input.pointerSide ?? 'none'
  );
  if (region === 'transparent_through') {
    return {
      action: { type: 'none', reason: 'transparent' },
      nextAcceptedClickAtMs: input.lastAcceptedClickAtMs,
    };
  }

  if (
    input.lastAcceptedClickAtMs > 0 &&
    input.nowMs - input.lastAcceptedClickAtMs < PET_CLICK_DEBOUNCE_MS
  ) {
    return {
      action: { type: 'none', reason: 'debounced' },
      nextAcceptedClickAtMs: input.lastAcceptedClickAtMs,
    };
  }

  if (input.altKey || input.rightButton) {
    const source: PetClickTriggerSource =
      input.spatialMode === 'wall_perched' ? 'perched_alt_pat' : 'desktop_alt_pat';
    const zone = classifyPetTouchZone(input.x, input.y, input.spatialMode);
    if (zone === 'cheek') {
      return {
        action: { type: 'poke_cheek', source },
        nextAcceptedClickAtMs: input.nowMs,
      };
    }
    if (zone === 'tail') {
      return {
        action: { type: 'touch_tail', source },
        nextAcceptedClickAtMs: input.nowMs,
      };
    }
    return {
      action: { type: 'pat_head', source },
      nextAcceptedClickAtMs: input.nowMs,
    };
  }

  return {
    action: {
      type: 'toggle_optimizer',
      source: input.spatialMode === 'wall_perched' ? 'perched_body_click' : 'desktop_body_click',
    },
    nextAcceptedClickAtMs: input.nowMs,
  };
}

export const POST_DRAG_CLICK_SUPPRESSION_MS = 520;

/**
 * Pure guard preventing synthetic WebView `click` events after dragging the pet window:
 * During native 8ms window dragging, the OS window moves along with the cursor so
 * viewport-local `(clientX, clientY)` stays constant on `.sena-pet-stage`, causing WebKit
 * to synthesize a `click` right after `mouseup`. Checking both screen-space travel and a
 * post-drag cooldown window blocks 100% of drop-triggered false clicks.
 */
export function shouldSuppressPostDragClick(params: {
  dragging: boolean;
  nowMs: number;
  lastDragEndedAtMs: number;
  screenDown?: PetPoint | null;
  screenUp?: PetPoint | null;
  hysteresisPx?: number;
}): boolean {
  if (params.dragging) {
    return true;
  }
  if (
    params.lastDragEndedAtMs > 0 &&
    params.nowMs - params.lastDragEndedAtMs < POST_DRAG_CLICK_SUPPRESSION_MS
  ) {
    return true;
  }
  if (
    params.screenDown &&
    params.screenUp &&
    Number.isFinite(params.screenDown.x) &&
    Number.isFinite(params.screenDown.y) &&
    Number.isFinite(params.screenUp.x) &&
    Number.isFinite(params.screenUp.y)
  ) {
    const threshold = params.hysteresisPx ?? PET_DRAG_HYSTERESIS_PX;
    const travel = Math.hypot(
      params.screenUp.x - params.screenDown.x,
      params.screenUp.y - params.screenDown.y
    );
    if (travel > threshold) {
      return true;
    }
  }
  return false;
}

/**
 * Pure circadian greeting classifier for non-intrusive time-of-day desktop care.
 */
export function resolveCircadianGreetingPeriod(hour: number): CircadianPeriod | null {
  if (!Number.isFinite(hour)) return null;
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  if (h >= 6 && h < 10) return 'morning';
  if (h >= 14 && h < 17) return 'afternoon';
  if (h >= 23 || h < 4) return 'late_night';
  return null;
}
