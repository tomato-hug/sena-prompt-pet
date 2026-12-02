import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyPetHitRegion,
  evaluatePetClickDispatch,
  PET_CLICK_DEBOUNCE_MS,
  resolvePetSpatialMode,
} from '../src/shared/petInteraction.ts';
import type { PetMotionState } from '../src/shared/types.ts';

const ALL_PET_STATES: PetMotionState[] = [
  'idle',
  'typing',
  'peeking',
  'dancing',
  'cooldown',
  'browsing',
  'fidget',
  'sleepy',
  'pat',
  'thinking',
  'magic_cast',
  'happy',
  'wave_hello',
  'stretch_break',
  'sip_cocoa',
  'groom_ear',
  'waiting_perk',
  'console_concern',
];

test('clicking Sena anywhere on head, face, body, or tail in EVERY state opens toggle_optimizer', () => {
  let clock = 1000;
  let lastAccepted = 0;

  for (const state of ALL_PET_STATES) {
    const mode = resolvePetSpatialMode(state, state === 'peeking');
    const points =
      mode === 'wall_perched'
        ? [
            { x: 92, y: 46 },
            { x: 92, y: 72 },
            { x: 92, y: 148 },
            { x: 32, y: 126 },
          ]
        : [
            { x: 90, y: 46 },
            { x: 90, y: 132 },
            { x: 32, y: 132 },
          ];

    for (const pt of points) {
      clock += PET_CLICK_DEBOUNCE_MS + 30;
      const res = evaluatePetClickDispatch({
        x: pt.x,
        y: pt.y,
        spatialMode: mode,
        dragMovedBeyondThreshold: false,
        nowMs: clock,
        lastAcceptedClickAtMs: lastAccepted,
      });
      lastAccepted = res.nextAcceptedClickAtMs;
      assert.equal(
        res.action.type,
        'toggle_optimizer',
        `Expected toggle_optimizer in state=${state} at (${pt.x}, ${pt.y})`
      );
    }
  }
});

test('wall_perched passes through rim strip y > 179 and sky strip y < 42 while supporting debounce & Alt+Click pat', () => {
  const mode = resolvePetSpatialMode('peeking', true);
  assert.equal(mode, 'wall_perched');

  assert.equal(classifyPetHitRegion(92, 188, mode), 'transparent_through');
  assert.equal(classifyPetHitRegion(92, 180.5, mode), 'transparent_through');
  assert.equal(classifyPetHitRegion(92, 178.5, mode), 'body_invoke_zone');
  assert.equal(classifyPetHitRegion(92, 34, mode), 'transparent_through');
  assert.equal(classifyPetHitRegion(92, 46, mode), 'body_invoke_zone');

  const first = evaluatePetClickDispatch({
    x: 92,
    y: 88,
    spatialMode: mode,
    dragMovedBeyondThreshold: false,
    nowMs: 5000,
    lastAcceptedClickAtMs: 0,
  });
  assert.equal(first.action.type, 'toggle_optimizer');

  const rapidRes = evaluatePetClickDispatch({
    x: 92,
    y: 140,
    spatialMode: mode,
    dragMovedBeyondThreshold: false,
    nowMs: 5000 + PET_CLICK_DEBOUNCE_MS - 40,
    lastAcceptedClickAtMs: first.nextAcceptedClickAtMs,
  });
  assert.deepEqual(rapidRes.action, {
    type: 'none',
    reason: 'debounced',
  });

  const altPerched = evaluatePetClickDispatch({
    x: 92,
    y: 88,
    spatialMode: 'wall_perched',
    altKey: true,
    dragMovedBeyondThreshold: false,
    nowMs: 5400,
    lastAcceptedClickAtMs: first.nextAcceptedClickAtMs,
  });
  assert.deepEqual(altPerched.action, {
    type: 'pat_head',
    source: 'perched_alt_pat',
  });

  const altDesktop = evaluatePetClickDispatch({
    x: 90,
    y: 48,
    spatialMode: 'free_desktop',
    altKey: true,
    dragMovedBeyondThreshold: false,
    nowMs: 5800,
    lastAcceptedClickAtMs: altPerched.nextAcceptedClickAtMs,
  });
  assert.deepEqual(altDesktop.action, {
    type: 'pat_head',
    source: 'desktop_alt_pat',
  });

  const dragged = evaluatePetClickDispatch({
    x: 90,
    y: 132,
    spatialMode: 'free_desktop',
    dragMovedBeyondThreshold: true,
    nowMs: 6200,
    lastAcceptedClickAtMs: altDesktop.nextAcceptedClickAtMs,
  });
  assert.deepEqual(dragged.action, {
    type: 'none',
    reason: 'drag_active',
  });
});
