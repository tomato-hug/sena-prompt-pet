import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyPetHitRegion,
  classifyPetTouchZone,
  evaluatePetClickDispatch,
  PET_CLICK_DEBOUNCE_MS,
  POST_DRAG_CLICK_SUPPRESSION_MS,
  resolveCircadianGreetingPeriod,
  resolvePetSpatialMode,
  shouldSuppressPostDragClick,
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
  'poke_cheek',
  'tail_flick',
  'dizzy',
  'combo_cheer',
  'wake_blink',
  'lifted',
  'walking',
  'edge_peek',
  'inspire_nod',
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
    // Test ears/crown (y = 46 in perched & desktop), face (y = 72), torso (y = 148), and tail (x = 32, y = 126)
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

  // 1) Bottom composer-overlap strip (y > 179) and top sky strip (y < 42) must pass clicks through, while keyboard edge y = 178.5 hits
  assert.equal(classifyPetHitRegion(92, 188, mode), 'transparent_through');
  assert.equal(classifyPetHitRegion(92, 180.5, mode), 'transparent_through');
  assert.equal(classifyPetHitRegion(92, 178.5, mode), 'body_invoke_zone');
  assert.equal(classifyPetHitRegion(92, 34, mode), 'transparent_through');
  assert.equal(classifyPetHitRegion(92, 46, mode), 'body_invoke_zone');

  // 2) Rapid double-click within PET_CLICK_DEBOUNCE_MS is debounced cleanly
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

  // 3) Alt+click in both wall_perched and free_desktop triggers intentional pat_head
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

  // 4) Drag beyond hysteresis suppresses click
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

test('Alt+Click and Right-Click partition head, cheek, and tail zones in both desktop and perched modes', () => {
  assert.equal(classifyPetTouchZone(92, 56, 'free_desktop'), 'head');
  assert.equal(classifyPetTouchZone(104, 118, 'free_desktop'), 'cheek');
  assert.equal(classifyPetTouchZone(38, 148, 'free_desktop'), 'tail');

  assert.equal(classifyPetTouchZone(92, 88, 'wall_perched'), 'head');
  assert.equal(classifyPetTouchZone(98, 152, 'wall_perched'), 'cheek');
  assert.equal(classifyPetTouchZone(36, 142, 'wall_perched'), 'tail');

  let t = 8000;
  let last = 0;

  const cheekDesktop = evaluatePetClickDispatch({
    x: 104,
    y: 118,
    spatialMode: 'free_desktop',
    rightButton: true,
    dragMovedBeyondThreshold: false,
    nowMs: (t += 300),
    lastAcceptedClickAtMs: last,
  });
  last = cheekDesktop.nextAcceptedClickAtMs;
  assert.deepEqual(cheekDesktop.action, {
    type: 'poke_cheek',
    source: 'desktop_alt_pat',
  });

  const tailDesktop = evaluatePetClickDispatch({
    x: 38,
    y: 148,
    spatialMode: 'free_desktop',
    altKey: true,
    dragMovedBeyondThreshold: false,
    nowMs: (t += 300),
    lastAcceptedClickAtMs: last,
  });
  last = tailDesktop.nextAcceptedClickAtMs;
  assert.deepEqual(tailDesktop.action, {
    type: 'touch_tail',
    source: 'desktop_alt_pat',
  });

  const cheekPerched = evaluatePetClickDispatch({
    x: 98,
    y: 152,
    spatialMode: 'wall_perched',
    altKey: true,
    dragMovedBeyondThreshold: false,
    nowMs: (t += 300),
    lastAcceptedClickAtMs: last,
  });
  last = cheekPerched.nextAcceptedClickAtMs;
  assert.deepEqual(cheekPerched.action, {
    type: 'poke_cheek',
    source: 'perched_alt_pat',
  });

  const tailPerched = evaluatePetClickDispatch({
    x: 36,
    y: 142,
    spatialMode: 'wall_perched',
    rightButton: true,
    dragMovedBeyondThreshold: false,
    nowMs: (t += 300),
    lastAcceptedClickAtMs: last,
  });
  assert.deepEqual(tailPerched.action, {
    type: 'touch_tail',
    source: 'perched_alt_pat',
  });
});

test('shouldSuppressPostDragClick blocks WebKit synthetic click on drag drop even when clientX/Y stayed fixed', () => {
  // 1) Window moved from screen (1200, 700) to (640, 520) while clientX/Y stayed (90, 110)
  assert.equal(
    shouldSuppressPostDragClick({
      dragging: false,
      nowMs: 5000,
      lastDragEndedAtMs: 0,
      screenDown: { x: 1200, y: 700 },
      screenUp: { x: 640, y: 520 },
    }),
    true
  );

  // 2) Immediately after drag landed (e.g. +12ms WebKit click synthesis), cooldown blocks toggle_optimizer
  assert.equal(
    shouldSuppressPostDragClick({
      dragging: false,
      nowMs: 5012,
      lastDragEndedAtMs: 5000,
    }),
    true
  );

  // 3) Deliberate stationary click after cooldown expires is cleanly allowed
  assert.equal(
    shouldSuppressPostDragClick({
      dragging: false,
      nowMs: 5000 + POST_DRAG_CLICK_SUPPRESSION_MS + 20,
      lastDragEndedAtMs: 5000,
      screenDown: { x: 640, y: 520 },
      screenUp: { x: 642, y: 521 },
    }),
    false
  );
});

test('resolveCircadianGreetingPeriod maps morning, afternoon, and late-night windows cleanly', () => {
  assert.equal(resolveCircadianGreetingPeriod(7), 'morning');
  assert.equal(resolveCircadianGreetingPeriod(11), null);
  assert.equal(resolveCircadianGreetingPeriod(15), 'afternoon');
  assert.equal(resolveCircadianGreetingPeriod(20), null);
  assert.equal(resolveCircadianGreetingPeriod(23), 'late_night');
  assert.equal(resolveCircadianGreetingPeriod(2), 'late_night');
});
