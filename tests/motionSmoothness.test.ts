import assert from 'node:assert/strict';
import test from 'node:test';
import { AtlasCache, CORE_RESIDENT_CLIPS } from '../src/companion/animation.ts';
import {
  getMotionPriority,
  MotionPriority,
  planPreemptiveTransition,
  PreemptiveMotionArbitrator,
  SAME_TIER_COMMITMENT_MS,
  selectTargetFrameStepMs,
} from '../src/shared/motionStateMachine.ts';
import {
  approachPerchExitGrip,
  handoffPerchClipPhaseMatched,
  PERCH_LOOP_FRAMES,
} from '../src/shared/perchMotion.ts';

test('four-tier priority preempts exit clips on upward transitions while keeping soft landing and natural exits', () => {
  assert.equal(getMotionPriority('lifted'), MotionPriority.P3_DRAG);
  assert.equal(getMotionPriority('combo_cheer'), MotionPriority.P2_EXPLICIT);
  assert.equal(getMotionPriority('peeking'), MotionPriority.P1_ACTIVE);
  assert.equal(getMotionPriority('sleepy'), MotionPriority.P0_AMBIENT);

  // P0 sleepy -> P2 pat: zero-wait preemption skips sleepy_end
  const wakePat = planPreemptiveTransition('sleepy', 'pat');
  assert.equal(wakePat.preemptImmediate, true);
  assert.ok(wakePat.impulseBounce >= 0.02);
  assert.deepEqual(
    wakePat.queue.map((q) => q.clip),
    ['pat_single', 'idle_loop']
  );

  // P1 typing -> P3 lifted: zero-wait preemption skips typing_end
  const dragLift = planPreemptiveTransition('typing', 'lifted');
  assert.equal(dragLift.preemptImmediate, true);
  assert.deepEqual(
    dragLift.queue.map((q) => q.clip),
    ['lifted_start', 'lifted_loop']
  );

  // P3 lifted -> P0 idle: retains land_bounce soft landing
  const land = planPreemptiveTransition('lifted', 'idle');
  assert.deepEqual(
    land.queue.map((q) => q.clip),
    ['land_bounce', 'idle_loop']
  );

  // Natural downward transition P1 typing -> P0 idle keeps typing_end
  const naturalStop = planPreemptiveTransition('typing', 'idle');
  assert.equal(naturalStop.preemptImmediate, false);
  assert.deepEqual(
    naturalStop.queue.map((q) => q.clip),
    ['typing_end', 'idle_loop']
  );
});

test('arbitrator prevents 2-frame stutter within 90ms commitment window, allows combo escalation, and eliminates stale timer flashback', () => {
  const arb = new PreemptiveMotionArbitrator();
  const t0 = 1_000;

  // First touch starts clip cleanly
  const first = arb.requestOverride('pat', 950, t0);
  assert.equal(first.accepted, true);
  assert.equal(first.restartClip, true);
  assert.equal(first.effectiveState, 'pat');

  // Rapid second pat 40ms later (< 90ms commitment window): extends lease + fires impulse WITHOUT resetting frame 0
  const rapidSecond = arb.requestOverride('pat', 950, t0 + 40);
  assert.equal(rapidSecond.accepted, true);
  assert.equal(rapidSecond.restartClip, false);
  assert.ok(rapidSecond.impulseBounce > 0);
  assert.notEqual(rapidSecond.token, first.token);

  // Escalating to higher P2 sub-rank `combo_cheer` inside 90ms window immediately restarts into cheer!
  const combo = arb.requestOverride('combo_cheer', 1350, t0 + 70);
  assert.equal(combo.accepted, true);
  assert.equal(combo.restartClip, true);
  assert.equal(combo.effectiveState, 'combo_cheer');

  // Ambient P0 wave_hello cannot interrupt active P2 combo_cheer
  const blockedAmbient = arb.requestOverride('wave_hello', 1600, t0 + 200);
  assert.equal(blockedAmbient.accepted, false);
  assert.equal(arb.current(t0 + 200), 'combo_cheer');

  // While combo_cheer is playing, underlying Rust base state transitions to `typing`;
  // old stale timer firing must be a no-op, and combo expiry lands on `typing` instead of flashing stale `idle`!
  arb.setBaseState('typing', t0 + 500);
  assert.equal(arb.completeToken(first.token, t0 + 990), 'combo_cheer');
  assert.equal(arb.completeToken(combo.token, t0 + 1420), 'typing');
  assert.ok(SAME_TIER_COMMITMENT_MS >= 80);
});

test('phase-matched perch handoff switches quiet wall clips in 0ms and exit grip finishes within 80ms', () => {
  const switched = handoffPerchClipPhaseMatched(
    'peeking_loop',
    19.5,
    'peeking_listen_loop',
    1,
    1 / 60
  );
  assert.equal(switched.clip, 'peeking_listen_loop');
  assert.ok(switched.frame > 19.5 && switched.frame < 20.0);

  for (let start = 0; start < PERCH_LOOP_FRAMES; start++) {
    let f = start;
    for (let step = 0; step < 5; step++) {
      f = approachPerchExitGrip(f, 1 / 60);
    }
    assert.equal(f, 0, `frame ${start} must reach neutral grip within 5 frames (~83ms)`);
  }
});

test('two-tier AtlasCache keeps pinned core strips resident, evicts only LRU items, and disposes evicted surfaces', async () => {
  const disposed: string[] = [];
  const cache = new AtlasCache<{ id: string }>(
    2,
    async (url) => ({ id: url }),
    {
      maxConcurrent: 4,
      dispose: (item) => disposed.push(item.id),
    }
  );

  cache.pin(['core_idle', 'core_peeking']);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(cache.has('core_idle'), true);
  assert.equal(cache.has('core_peeking'), true);
  assert.equal(cache.size, 0);
  assert.equal(cache.totalResidentSize, 2);

  cache.prewarm(['extra_1', 'extra_2', 'extra_3']);
  await new Promise((r) => setTimeout(r, 15));
  // Pinned strips are untouched; LRU holds 2 newest extras and disposed extra_1
  assert.equal(cache.get('core_idle')?.id, 'core_idle');
  assert.equal(cache.get('core_peeking')?.id, 'core_peeking');
  assert.equal(cache.size, 2);
  assert.deepEqual(disposed, ['extra_1']);
  assert.ok(CORE_RESIDENT_CLIPS.length >= 12);
});

test('dynamic frame-step selector escalates to 60fps during continuous transforms and drops to 15fps when quiet', () => {
  assert.equal(
    selectTargetFrameStepMs({
      reducedMotion: true,
      continuousTransformActive: true,
      quietLowFpsLoop: false,
    }),
    125
  );
  assert.ok(
    Math.abs(
      selectTargetFrameStepMs({
        reducedMotion: false,
        continuousTransformActive: true,
        quietLowFpsLoop: false,
      }) -
        1000 / 60
    ) < 0.01
  );
  assert.ok(
    Math.abs(
      selectTargetFrameStepMs({
        reducedMotion: false,
        continuousTransformActive: false,
        quietLowFpsLoop: true,
      }) -
        1000 / 15
    ) < 0.01
  );
});
