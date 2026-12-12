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

test('dynamic frame-step selector locks active clips to 60Hz VSync and drops to 15fps only when quiet', () => {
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
        continuousTransformActive: false,
        quietLowFpsLoop: false,
      }) -
        1000 / 60
    ) < 0.01,
    'all non-quiet clips and transitions must step on 60Hz VSync to prevent 30Hz pulldown judder'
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

test('all 75 sprite clips are partitioned across 3 prewarm tiers and urgent AtlasCache.get jumps to front of queue', async () => {
  const {
    AMBIENT_AND_FLOW_CLIPS,
    TRANSITION_AND_INTERACTION_CLIPS,
  } = await import('../src/companion/animation.ts');
  const all = new Set([
    ...CORE_RESIDENT_CLIPS,
    ...TRANSITION_AND_INTERACTION_CLIPS,
    ...AMBIENT_AND_FLOW_CLIPS,
  ]);
  assert.equal(all.size, 75, 'all 75 baked sprite strips must be covered across resident + prewarm tiers');

  const loadOrder: string[] = [];
  let releaseGate!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });

  const cache = new AtlasCache<{ id: string }>(
    48,
    async (url) => {
      loadOrder.push(url);
      await gate;
      return { id: url };
    },
    { maxConcurrent: 1 }
  );

  cache.prewarm(['bg_1', 'bg_2', 'bg_3']);
  assert.equal(cache.get('urgent_pat_single'), undefined);
  releaseGate();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(loadOrder[0], 'bg_1');
  assert.equal(loadOrder[1], 'urgent_pat_single');
  assert.equal(cache.has('urgent_pat_single'), true);
});

test('async decode frame hold, scene-aware ambient rotation, transition bridges, and all 6 expert overlays work end-to-end', async () => {
  const {
    AMBIENT_IDLE_ROTATION,
    MAX_ASYNC_CLIP_DECODE_HOLD_MS,
    selectContextualAmbientIdlePose,
    shouldHoldClipFrameWhileLoading,
  } = await import('../src/shared/motionStateMachine.ts');
  const {
    drawDeliveryCheckmarkBadge,
    drawExpertPropOverlay,
    drawThemedArcaneMagicCircle,
    resolveClipHeadAnchor,
    shouldShowExpertOverlay,
  } = await import('../src/components/expertOverlay.ts');
  const { BUILTIN_EXPERT_LIST, createCustomPersonaObject } = await import(
    '../src/shared/personas.ts'
  );

  assert.deepEqual(
    AMBIENT_IDLE_ROTATION.map((item) => item.state),
    ['groom_ear', 'stretch_break', 'read_book', 'sip_cocoa']
  );

  // Late night (23:00) skips read_book & sip_cocoa; post-meal (<20m) skips sip_cocoa
  assert.equal(
    selectContextualAmbientIdlePose({ cursor: 2, hourOfDay: 23 }).step.state,
    'groom_ear'
  );
  assert.equal(
    selectContextualAmbientIdlePose({
      cursor: 3,
      hourOfDay: 13,
      msSinceLastDiningOrTea: 5 * 60_000,
    }).step.state,
    'groom_ear'
  );
  assert.equal(
    selectContextualAmbientIdlePose({
      cursor: 3,
      hourOfDay: 16,
      msSinceLastDiningOrTea: 35 * 60_000,
    }).step.state,
    'sip_cocoa'
  );

  assert.equal(
    shouldHoldClipFrameWhileLoading({
      sheetReady: false,
      clipWaitMs: 120,
    }),
    true
  );
  assert.equal(
    shouldHoldClipFrameWhileLoading({
      sheetReady: false,
      clipWaitMs: MAX_ASYNC_CLIP_DECODE_HOLD_MS + 10,
    }),
    false
  );
  assert.equal(
    shouldHoldClipFrameWhileLoading({
      sheetReady: true,
      clipWaitMs: 50,
    }),
    false
  );

  assert.deepEqual(
    planPreemptiveTransition('thinking', 'happy').queue.map((q) => q.clip),
    ['thinking_to_happy', 'happy_loop']
  );
  assert.deepEqual(
    planPreemptiveTransition('magic_cast', 'happy').queue.map((q) => q.clip),
    ['magic_cast_to_happy', 'happy_loop']
  );
  assert.deepEqual(
    planPreemptiveTransition('peeking', 'dancing').queue.map((q) => q.clip),
    ['peeking_to_dancing', 'dancing_loop']
  );

  assert.equal(
    shouldShowExpertOverlay({
      expertShowcase: false,
      castingNow: false,
      activeClipName: 'thinking_loop',
      hasCopyGlow: false,
    }),
    true
  );
  assert.equal(
    shouldShowExpertOverlay({
      expertShowcase: true,
      castingNow: false,
      activeClipName: 'idle_loop',
      hasCopyGlow: false,
    }),
    true
  );
  assert.equal(
    shouldShowExpertOverlay({
      expertShowcase: false,
      castingNow: false,
      activeClipName: 'lifted_loop',
      hasCopyGlow: false,
    }),
    false
  );

  const deskAnchor = resolveClipHeadAnchor('thinking_loop', 4, false);
  const perchAnchor = resolveClipHeadAnchor('peeking_magic_loop', 6, true);
  assert.ok(deskAnchor.x > 60 && deskAnchor.x < 130);
  assert.ok(perchAnchor.y > deskAnchor.y);

  let drawOps = 0;
  const noop = () => {
    drawOps += 1;
  };
  const mockCtx = new Proxy(
    {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'round',
      lineJoin: 'round',
      font: '',
      textAlign: 'center',
      textBaseline: 'middle',
      globalAlpha: 1,
      createLinearGradient: () => ({ addColorStop: noop }),
      createRadialGradient: () => ({ addColorStop: noop }),
    },
    {
      get(target, prop) {
        if (prop in target) return (target as Record<string | symbol, unknown>)[prop];
        return noop;
      },
      set(target, prop, value) {
        (target as Record<string | symbol, unknown>)[prop] = value;
        return true;
      },
    }
  ) as unknown as CanvasRenderingContext2D;

  const {
    hasExpertPropOverlay,
  } = await import('../src/components/expertOverlay.ts');
  assert.equal(hasExpertPropOverlay('general_structurer'), false);
  assert.equal(
    shouldShowExpertOverlay({
      expertShowcase: true,
      castingNow: false,
      activeClipName: 'idle_loop',
      hasCopyGlow: false,
      expertId: 'general_structurer',
    }),
    false
  );

  const customPersona = createCustomPersonaObject({
    name: '安全审计官',
    accentHex: '#ec4899',
    customRules: '审计安全漏洞',
    keywordsRaw: 'security,audit',
  });
  assert.equal(hasExpertPropOverlay(customPersona.id), false);

  for (const persona of [...BUILTIN_EXPERT_LIST, customPersona]) {
    const beforeCircle = drawOps;
    drawThemedArcaneMagicCircle(mockCtx, 1200, false, persona.accentHex, 0.9);
    assert.ok(
      drawOps > beforeCircle + 10,
      `magic circle for ${persona.id} must emit canvas draw primitives`
    );

    const beforeProps = drawOps;
    drawExpertPropOverlay(mockCtx, {
      expertId: persona.id,
      accentHex: persona.accentHex,
      head: deskAnchor,
      perched: false,
      nowMs: 1200,
      alpha: 0.95,
    });
    drawExpertPropOverlay(mockCtx, {
      expertId: persona.id,
      accentHex: persona.accentHex,
      head: perchAnchor,
      perched: true,
      nowMs: 1200,
      alpha: 0.95,
    });
    if (hasExpertPropOverlay(persona.id)) {
      assert.ok(
        drawOps > beforeProps + 10,
        `domain persona ${persona.id} must emit dedicated prop draw primitives`
      );
    } else {
      assert.equal(
        drawOps,
        beforeProps,
        `persona ${persona.id} must not render overhead star halo ring or floating cube`
      );
    }
  }
  const beforeBadge = drawOps;
  drawDeliveryCheckmarkBadge(mockCtx, 0.5, false, deskAnchor.y, 96, 20);
  assert.ok(drawOps > beforeBadge + 3);
});

test('StarCursorController orchestrates 460ms 3-stage spawn, 320ms despawn on sleep/dizzy/farewell, 90ms lag spring, and 36-frame sip_cocoa anchors', async () => {
  const {
    drawStarCursorLayer,
    resolveClipHeadAnchor,
    STAR_BOOT_DELAY_MS,
    STAR_DESPAWN_MS,
    STAR_SPAWN_MS,
    StarCursorController,
  } = await import('../src/components/expertOverlay.ts');
  const { AMBIENT_IDLE_ROTATION } = await import(
    '../src/shared/motionStateMachine.ts'
  );

  // 1. 36-frame sip_cocoa_single baked into senaFaceRig.json and 2650ms holdMs
  const sipHold = AMBIENT_IDLE_ROTATION.find((s) => s.state === 'sip_cocoa');
  assert.equal(sipHold?.holdMs, 2650);
  const sipFrame0 = resolveClipHeadAnchor('sip_cocoa_single', 0, false);
  const sipFrame18 = resolveClipHeadAnchor('sip_cocoa_single', 18, false);
  const sipFrame35 = resolveClipHeadAnchor('sip_cocoa_single', 35, false);
  assert.equal(sipFrame0.x, 94);
  assert.equal(sipFrame35.x, 94);
  assert.ok(sipFrame18.y > sipFrame0.y + 1.0, 'sip frame 18 nods forward to meet the tilted cup');

  // 2. Boot wait -> 460ms 3-stage spawn (core flash -> easeOutBack overshoot -> damped settle)
  const ctrl = new StarCursorController({ immediate: false, bootNowMs: 1000 });
  const baseHead = { x: 94, y: 91, angleDeg: 2.6, clipY: 220 };
  const sBoot = ctrl.step({
    nowMs: 1050,
    dt: 0.016,
    head: baseHead,
    perched: false,
    clipName: 'idle_loop',
    motionState: 'idle',
    castingOrThinking: false,
    accentHex: '#38BDF8',
  });
  assert.equal(sBoot.phase, 'boot_wait');
  assert.equal(sBoot.visible, false);

  const tSpawnStart = 1000 + STAR_BOOT_DELAY_MS + 5;
  const sFlash = ctrl.step({
    nowMs: tSpawnStart,
    dt: 0.016,
    head: baseHead,
    perched: false,
    clipName: 'idle_loop',
    motionState: 'idle',
    castingOrThinking: false,
    accentHex: '#38BDF8',
  });
  assert.equal(sFlash.phase, 'spawning');
  assert.equal(sFlash.visible, true);
  assert.ok(sFlash.flashRingProgress >= 0);

  // Stage 2 (110..280ms): easeOutBack overshoot exceeds settled 0.84 scale
  const sPop = ctrl.step({
    nowMs: tSpawnStart + 250,
    dt: 0.016,
    head: baseHead,
    perched: false,
    clipName: 'idle_loop',
    motionState: 'idle',
    castingOrThinking: false,
    accentHex: '#38BDF8',
  });
  assert.equal(sPop.phase, 'spawning');
  assert.ok(sPop.scaleX > 0.92, `expected overshoot > 0.92, got ${sPop.scaleX}`);

  // After 460ms: settled into 'visible' and quiet idle allows 15fps power-saving throttle
  const tVisible = tSpawnStart + STAR_SPAWN_MS + 10;
  const sSettled = ctrl.step({
    nowMs: tVisible,
    dt: 0.016,
    head: baseHead,
    perched: false,
    clipName: 'idle_loop',
    motionState: 'idle',
    castingOrThinking: false,
    accentHex: '#38BDF8',
  });
  assert.equal(sSettled.phase, 'visible');
  assert.equal(
    ctrl.isAnimatingContinuously({
      nowMs: tVisible,
      clipName: 'idle_loop',
      motionState: 'idle',
      castingOrThinking: false,
    }),
    false
  );

  // 3. Pat polite duck (+5pt Y) & 2nd-order horizontal lag spring
  ctrl.notifyPat(tVisible + 20);
  const sPat = ctrl.step({
    nowMs: tVisible + 230,
    dt: 0.016,
    head: { x: 112, y: 91, angleDeg: 2.6, clipY: 220 },
    perched: false,
    clipName: 'pat_single',
    motionState: 'pat',
    castingOrThinking: false,
    accentHex: '#38BDF8',
  });
  assert.ok(sPat.y > sSettled.y + 3.0, 'pat_single ducks star politely downward');
  assert.ok(sPat.x > 94 && sPat.x < 112, '2nd-order spring lags smoothly behind sudden head X shift');

  // 4. Entering sleepy triggers 320ms 3-stage despawn -> hidden, waking respawns
  const tSleep = tVisible + 600;
  const sDespawnMid = ctrl.step({
    nowMs: tSleep,
    dt: 0.016,
    head: baseHead,
    perched: false,
    clipName: 'sleepy_loop',
    motionState: 'sleepy',
    castingOrThinking: false,
    accentHex: '#38BDF8',
  });
  assert.equal(sDespawnMid.phase, 'despawning');
  const sEmbers = ctrl.step({
    nowMs: tSleep + 250,
    dt: 0.016,
    head: baseHead,
    perched: false,
    clipName: 'sleepy_loop',
    motionState: 'sleepy',
    castingOrThinking: false,
    accentHex: '#38BDF8',
  });
  assert.ok(sEmbers.emberProgress > 0.2, 'final stage emits dual fading embers');
  const sHidden = ctrl.step({
    nowMs: tSleep + STAR_DESPAWN_MS + 15,
    dt: 0.016,
    head: baseHead,
    perched: false,
    clipName: 'sleepy_loop',
    motionState: 'sleepy',
    castingOrThinking: false,
    accentHex: '#38BDF8',
  });
  assert.equal(sHidden.phase, 'hidden');
  assert.equal(sHidden.visible, false);

  const sWake = ctrl.step({
    nowMs: tSleep + STAR_DESPAWN_MS + 40,
    dt: 0.016,
    head: baseHead,
    perched: false,
    clipName: 'sleepy_pop_wake_single',
    motionState: 'wake_blink',
    castingOrThinking: false,
    accentHex: '#38BDF8',
  });
  assert.equal(sWake.phase, 'spawning');

  // 5. Farewell despawn on quit & Canvas draw verification
  const sQuit = ctrl.step({
    nowMs: tSleep + 900,
    dt: 0.016,
    head: baseHead,
    perched: false,
    clipName: 'idle_loop',
    motionState: 'idle',
    castingOrThinking: false,
    accentHex: '#38BDF8',
    farewell: true,
  });
  assert.equal(sQuit.phase, 'despawning');

  let starOps = 0;
  const noop = () => {
    starOps += 1;
  };
  const mockCtx = new Proxy(
    {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineJoin: 'round',
      globalAlpha: 1,
      createLinearGradient: () => ({ addColorStop: noop }),
      createRadialGradient: () => ({ addColorStop: noop }),
    },
    {
      get(target, prop) {
        if (prop in target) return (target as Record<string | symbol, unknown>)[prop];
        return noop;
      },
      set(target, prop, value) {
        (target as Record<string | symbol, unknown>)[prop] = value;
        return true;
      },
    }
  ) as unknown as CanvasRenderingContext2D;
  drawStarCursorLayer(mockCtx, sPop, false);
  drawStarCursorLayer(mockCtx, sEmbers, false);
  assert.ok(starOps > 12);
});

test('CLIP_MANIFEST parity, opaque-core micro-crossfade, sub-frame head interpolation, and zero idle-seam continuity', async () => {
  const { CLIP_MANIFEST } = await import('../src/companion/animation.ts');
  const { CLIP_CATALOG } = await import('../scripts/clip_catalog.mjs');
  const {
    computeOpaqueCrossfadeWeights,
    MICRO_CROSSFADE_DURATION_MS,
  } = await import('../src/shared/motionStateMachine.ts');
  const { resolveClipHeadAnchor } = await import(
    '../src/components/expertOverlay.ts'
  );

  // 1. Exact 75/75 parity between CLIP_MANIFEST and CLIP_CATALOG
  const catalogByClip = new Map(
    (
      CLIP_CATALOG as Array<{
        clip: string;
        frames: number;
        fps: number;
        loop: boolean;
      }>
    ).map((item) => [item.clip, item])
  );
  assert.equal(Object.keys(CLIP_MANIFEST).length, 75);
  assert.equal(catalogByClip.size, 75);
  for (const [name, spec] of Object.entries(CLIP_MANIFEST)) {
    const cat = catalogByClip.get(name);
    assert.ok(cat, `missing ${name} in CLIP_CATALOG`);
    assert.equal(spec.frames, cat.frames, `${name} frame count mismatch`);
    assert.equal(spec.fps, cat.fps, `${name} fps mismatch`);
    assert.equal(spec.loop, cat.loop, `${name} loop mismatch`);
  }

  // 2. Opaque-core micro-crossfade never dips below 97% combined core opacity
  assert.equal(MICRO_CROSSFADE_DURATION_MS, 72);
  assert.deepEqual(computeOpaqueCrossfadeWeights(0), {
    outgoingAlpha: 1,
    incomingAlpha: 0,
  });
  assert.deepEqual(computeOpaqueCrossfadeWeights(1), {
    outgoingAlpha: 0,
    incomingAlpha: 1,
  });
  for (let i = 0; i <= 40; i++) {
    const p = i / 40;
    const { outgoingAlpha, incomingAlpha } = computeOpaqueCrossfadeWeights(p);
    const combinedCoreAlpha = 1 - (1 - outgoingAlpha) * (1 - incomingAlpha);
    assert.ok(
      combinedCoreAlpha >= 0.97,
      `crossfade progress ${p} dropped core opacity to ${combinedCoreAlpha}`
    );
  }

  // 3. Sub-frame fractional head anchor interpolation + loop wrap vs one-shot clamp
  const h0 = resolveClipHeadAnchor('thinking_loop', 4, false, 'classic', true);
  const h1 = resolveClipHeadAnchor('thinking_loop', 5, false, 'classic', true);
  const hMid = resolveClipHeadAnchor('thinking_loop', 4.5, false, 'classic', true);
  assert.ok(Math.abs(hMid.x - (h0.x + h1.x) * 0.5) < 0.02);
  assert.ok(Math.abs(hMid.y - (h0.y + h1.y) * 0.5) < 0.02);

  const loopWrap = resolveClipHeadAnchor('idle_loop', 23.5, false, 'classic', true);
  const idle0 = resolveClipHeadAnchor('idle_loop', 0, false, 'classic', true);
  const idle23 = resolveClipHeadAnchor('idle_loop', 23, false, 'classic', true);
  assert.ok(Math.abs(loopWrap.y - (idle23.y + idle0.y) * 0.5) < 0.02);

  const clampEnd = resolveClipHeadAnchor('pat_single', 13.7, false, 'classic', false);
  const patEnd = resolveClipHeadAnchor('pat_single', 13, false, 'classic', false);
  assert.equal(clampEnd.x, patEnd.x);
  assert.equal(clampEnd.y, patEnd.y);

  // 4. Zero head-anchor seam between idle_loop Frame 0 and all desktop idle-origin one-shots
  const idleZero = resolveClipHeadAnchor('idle_loop', 0, false, 'classic', true);
  const seamlessOneShots: Array<[string, number]> = [
    ['fidget_single', 16],
    ['pat_single', 14],
    ['poke_cheek_single', 16],
    ['tail_flick_single', 16],
    ['dizzy_single', 18],
    ['combo_cheer_single', 20],
    ['edge_peek_single', 20],
    ['inspire_nod_single', 16],
    ['wave_hello_single', 24],
    ['stretch_break_single', 28],
    ['sip_cocoa_single', 36],
    ['groom_ear_single', 22],
    ['console_concern_single', 24],
    ['morning_wake_single', 40],
    ['afternoon_tea_single', 42],
    ['read_book_single', 44],
    ['catch_star_single', 42],
  ];
  for (const [clipName, totalFrames] of seamlessOneShots) {
    const startAnchor = resolveClipHeadAnchor(clipName, 0, false, 'classic', false);
    const endAnchor = resolveClipHeadAnchor(
      clipName,
      totalFrames - 1,
      false,
      'classic',
      false
    );
    assert.ok(
      Math.abs(startAnchor.x - idleZero.x) <= 0.15 &&
        Math.abs(startAnchor.y - idleZero.y) <= 0.15 &&
        Math.abs(startAnchor.angleDeg - idleZero.angleDeg) <= 0.15,
      `${clipName} frame 0 (${JSON.stringify(startAnchor)}) must match idle_loop frame 0 (${JSON.stringify(idleZero)})`
    );
    assert.ok(
      Math.abs(endAnchor.x - idleZero.x) <= 0.15 &&
        Math.abs(endAnchor.y - idleZero.y) <= 0.15 &&
        Math.abs(endAnchor.angleDeg - idleZero.angleDeg) <= 0.15,
      `${clipName} last frame (${JSON.stringify(endAnchor)}) must match idle_loop frame 0 (${JSON.stringify(idleZero)})`
    );
  }
});
