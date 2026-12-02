import type { PetMotionState, PointerSide } from './types';

export type PetSpatialMode = 'free_desktop' | 'wall_perched';
export type PetHitRegion = 'transparent_through' | 'body_invoke_zone';
export type PetClickTriggerSource =
  | 'perched_body_click'
  | 'perched_alt_pat'
  | 'desktop_body_click'
  | 'desktop_alt_pat';

export type PetClickDispatchAction =
  | { type: 'none'; reason: 'transparent' | 'drag_active' | 'debounced' }
  | { type: 'toggle_optimizer'; source: PetClickTriggerSource }
  | { type: 'pat_head'; source: PetClickTriggerSource };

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

  const inCharBody = x >= 28 && x <= 154 && y >= 22 && y <= 202;
  const inCharTail = x >= 18 && x <= 78 && y >= 90 && y <= 188;
  const inLeftBubble = pointerSide === 'left' && x >= 4 && x <= 52 && y >= 94 && y <= 148;
  const inRightBubble = pointerSide === 'right' && x >= 128 && x <= 176 && y >= 94 && y <= 148;

  if (!inCharBody && !inCharTail && !inLeftBubble && !inRightBubble) {
    return 'transparent_through';
  }

  return 'body_invoke_zone';
}

export interface PetClickEvaluationInput {
  x: number;
  y: number;
  spatialMode: PetSpatialMode;
  pointerSide?: PointerSide;
  altKey?: boolean;
  dragMovedBeyondThreshold: boolean;
  nowMs: number;
  lastAcceptedClickAtMs: number;
}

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

  if (input.altKey) {
    return {
      action: {
        type: 'pat_head',
        source: input.spatialMode === 'wall_perched' ? 'perched_alt_pat' : 'desktop_alt_pat',
      },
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
