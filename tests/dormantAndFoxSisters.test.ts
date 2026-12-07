import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DORMANT_EMERGE_MS,
  DORMANT_RETRACT_MS,
  RightClickDoubleTapDetector,
  SenaDormantController,
  resolveDormantSafeBubbleText,
} from '../src/shared/senaDormantMode.ts';
import {
  DEFAULT_FOX_SISTERS_CONFIG,
  FOX_ATLAS_CELL_W,
  FOX_ATLAS_SRC_H,
  FOX_ATLAS_SRC_W,
  FoxSistersController,
  SISTER_SIGNATURE_ANTICS,
  drawFoxSistersLayer,
  resolveFoxAtlasFrameCol,
  resolveFoxAtlasRow,
} from '../src/components/foxSistersEasterEgg.ts';

test('RightClickDoubleTapDetector enforces [45ms, 420ms] window, <=24px spatial drift, and modifier exclusions', () => {
  const det = new RightClickDoubleTapDetector();

  // 1) Modifier + right-click is ignored so Shift/Cmd quick menu stays intact
  assert.equal(
    det.recordTap({ nowMs: 1000, x: 90, y: 100, shiftKey: true }),
    'ignored'
  );

  // 2) First clean right-click -> single_tap; <45ms duplicate jitter -> ignored; valid second tap at +190ms -> double_toggle
  assert.equal(det.recordTap({ nowMs: 2000, x: 92, y: 105 }), 'single_tap');
  assert.equal(det.recordTap({ nowMs: 2018, x: 92, y: 105 }), 'ignored');
  assert.equal(det.recordTap({ nowMs: 2190, x: 96, y: 108 }), 'double_toggle');

  // 3) Third click right after toggle starts a fresh single_tap rather than chaining another toggle
  assert.equal(det.recordTap({ nowMs: 2350, x: 96, y: 108 }), 'single_tap');

  // 4) Too slow (>420ms) or too far (>24px) resets as single_tap without false toggle
  assert.equal(det.recordTap({ nowMs: 2900, x: 96, y: 108 }), 'single_tap');
  assert.equal(det.recordTap({ nowMs: 3100, x: 140, y: 140 }), 'single_tap');
});

test('SenaDormantController transitions normal -> retracting -> dormant -> emerging -> normal, twinkles star during optimization, and blocks all bubbles', () => {
  const ctrl = new SenaDormantController();
  const t0 = 10_000;

  const initEnv = ctrl.step(t0, false);
  assert.equal(initEnv.phase, 'normal');
  assert.equal(initEnv.suppressAllBubbles, false);
  assert.equal(resolveDormantSafeBubbleText(initEnv.phase, '✦ 正在优化提示词…'), '✦ 正在优化提示词…');

  // Enter dormant mode -> retracting (520ms) -> body shrinks into star & bubbles blocked immediately
  assert.equal(ctrl.toggle(t0), true);
  const midRetract = ctrl.step(t0 + 280, false);
  assert.equal(midRetract.phase, 'retracting');
  assert.equal(midRetract.suppressAllBubbles, true);
  assert.ok(midRetract.pullToStarProgress > 0.2 && midRetract.pullToStarProgress < 1);
  assert.ok(midRetract.bodyScaleX < 1 && midRetract.bodyScaleX > 0);
  assert.equal(resolveDormantSafeBubbleText(midRetract.phase, '✦ 正在优化提示词…'), undefined);

  // Settles into dormant after 520ms: body hidden (scale=0, alpha=0), star forced visible
  const settled = ctrl.step(t0 + DORMANT_RETRACT_MS + 10, false);
  assert.equal(settled.phase, 'dormant');
  assert.equal(settled.bodyScaleX, 0);
  assert.equal(settled.bodyAlpha, 0);
  assert.equal(settled.suppressAllBubbles, true);
  assert.equal(settled.starModulation?.forceVisible, true);
  assert.equal(settled.starModulation?.twinkleIntensity, 0);
  assert.equal(resolveDormantSafeBubbleText(settled.phase, '✦ 优化完成！'), undefined);

  // Prompt optimization while dormant triggers star twinkle (twinkleIntensity === 1) with bubbles still blocked
  const optimizing = ctrl.step(t0 + 1000, true);
  assert.equal(optimizing.phase, 'dormant');
  assert.equal(optimizing.starModulation?.twinkleIntensity, 1);
  assert.equal(optimizing.suppressAllBubbles, true);

  // Completion afterglow twinkles then decays cleanly
  ctrl.triggerCompletionTwinkle(t0 + 1200, 1500);
  const afterglow = ctrl.step(t0 + 1600, false);
  assert.ok((afterglow.starModulation?.twinkleIntensity ?? 0) > 0.4);

  // Double-right-click again -> emerging (460ms) -> back to normal
  assert.equal(ctrl.toggle(t0 + 3000), false);
  const midEmerge = ctrl.step(t0 + 3220, false);
  assert.equal(midEmerge.phase, 'emerging');
  assert.ok(midEmerge.bodyScaleX > 0);

  const awake = ctrl.step(t0 + 3000 + DORMANT_EMERGE_MS + 10, false);
  assert.equal(awake.phase, 'normal');
  assert.equal(awake.suppressAllBubbles, false);
  assert.equal(awake.bodyScaleX, 1);
});

test('FoxSistersController spawns 3 sisters sequentially at 15s / 30s / 45s continuous typing, tolerates <=3.5s micro-pauses, retreats in reverse order after >4.5s idle, and enforces 15s cooldown & dormant block', () => {
  const ctrl = new FoxSistersController(DEFAULT_FOX_SISTERS_CONFIG);
  let now = 100_000;

  // Mouse/idle ticks without keystrokes NEVER spawn any fox sister
  ctrl.step({ nowMs: now, blocked: false, liveKpm: 0 });
  assert.deepEqual(ctrl.getSnapshot().activeIds, []);

  // Type steadily at 3 keys/sec (~180 KPM, well above 20/28/35 KPM gates)
  const typeSeconds = (secs: number) => {
    const steps = Math.round(secs * 4); // every 250ms
    for (let i = 0; i < steps; i++) {
      now += 250;
      ctrl.notifyKeyStrike(now, 48, 1);
      ctrl.step({ nowMs: now, blocked: false, liveKpm: 48 });
    }
  };

  // At 14s: still 0 sisters
  typeSeconds(14);
  assert.deepEqual(ctrl.getSnapshot().activeIds, []);

  // Brief 2.5s thinking pause (<= 3.5s maxPauseGraceMs) preserves accumulated progress
  now += 2500;
  ctrl.notifyKeyStrike(now, 48, 1);
  typeSeconds(2);
  // Total active typing >= 15s & >= 35 keys -> Sister #1 (kohina 星小绯) appears!
  assert.deepEqual(ctrl.getSnapshot().activeIds, ['kohina']);

  // Continue typing past 30s -> Sister #2 (koyuki 星小雪) appears!
  typeSeconds(15);
  assert.deepEqual(ctrl.getSnapshot().activeIds, ['kohina', 'koyuki']);

  // Continue typing past 45s -> Sister #3 (koruri 星小璃) appears!
  typeSeconds(15);
  const fullSamples = ctrl.step({ nowMs: now, blocked: false, liveKpm: 48 });
  assert.deepEqual(ctrl.getSnapshot().activeIds, ['kohina', 'koyuki', 'koruri']);
  assert.equal(fullSamples.filter((s) => s.visible).length, 3);

  // Stop typing for > 4.5s -> staggered reverse retreat (koruri leaves first, then koyuki, then kohina)
  now += 4600;
  ctrl.step({ nowMs: now, blocked: false, liveKpm: 0 });
  assert.deepEqual(ctrl.getSnapshot().activeIds, ['kohina', 'koyuki']);

  now += 350;
  ctrl.step({ nowMs: now, blocked: false, liveKpm: 0 });
  assert.deepEqual(ctrl.getSnapshot().activeIds, ['kohina']);

  now += 800;
  ctrl.step({ nowMs: now, blocked: false, liveKpm: 0 });
  assert.deepEqual(ctrl.getSnapshot().activeIds, []);

  // During 15s retrigger cooldown, even fast typing with lowered custom thresholds waits until cooldown expires
  const snapAfterRetreat = ctrl.getSnapshot();
  assert.ok(snapAfterRetreat.cooldownUntilMs > now);

  // Advance past 15s cooldown, summon Sister #1 again, then verify entering Dormant Mode (`blocked: true`) immediately retreats all sisters
  now = snapAfterRetreat.cooldownUntilMs + 100;
  typeSeconds(16);
  assert.deepEqual(ctrl.getSnapshot().activeIds, ['kohina']);

  ctrl.step({ nowMs: now + 16, blocked: true, liveKpm: 48 });
  assert.deepEqual(ctrl.getSnapshot().activeIds, []);
});

test('Mochi Kitsune Pups redesign keeps all 3 sisters safely inside [0, 180] viewport and maps atlas rows/columns cleanly', () => {
  assert.equal(resolveFoxAtlasRow('kohina'), 0);
  assert.equal(resolveFoxAtlasRow('koyuki'), 1);
  assert.equal(resolveFoxAtlasRow('koruri'), 2);

  assert.equal(
    resolveFoxAtlasFrameCol({ blinkClosed: false, happyCheer: false, lookProgressX: 0 }),
    0
  );
  assert.equal(
    resolveFoxAtlasFrameCol({ blinkClosed: false, happyCheer: false, lookProgressX: -1.4 }),
    1
  );
  assert.equal(
    resolveFoxAtlasFrameCol({ blinkClosed: false, happyCheer: false, lookProgressX: 1.4 }),
    2
  );
  assert.equal(
    resolveFoxAtlasFrameCol({ blinkClosed: false, happyCheer: true, lookProgressX: 1.4 }),
    3
  );
  assert.equal(
    resolveFoxAtlasFrameCol({ blinkClosed: true, happyCheer: true, lookProgressX: -1.4 }),
    4
  );

  for (const sister of DEFAULT_FOX_SISTERS_CONFIG.sisters) {
    const halfVisualSpan = (FOX_ATLAS_CELL_W * 0.5 - 8) * sister.scale;
    assert.ok(
      sister.anchorX - halfVisualSpan >= 2 && sister.anchorX + halfVisualSpan <= 178,
      `${sister.id} anchorX=${sister.anchorX} stays safely inside [2, 178]`
    );
  }

  const ctrl = new FoxSistersController(DEFAULT_FOX_SISTERS_CONFIG);
  let now = 200_000;
  for (let i = 0; i < 46 * 4; i++) {
    now += 250;
    ctrl.notifyKeyStrike(now, 72, 1);
    ctrl.step({ nowMs: now, blocked: false, liveKpm: 72 });
  }
  const samples = ctrl.step({ nowMs: now, blocked: false, liveKpm: 72 });
  const drawCalls: number[][] = [];
  const mockCtx = {
    globalAlpha: 1,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    save() {},
    restore() {},
    beginPath() {},
    rect() {},
    clip() {},
    translate() {},
    scale() {},
    rotate() {},
    moveTo() {},
    quadraticCurveTo() {},
    closePath() {},
    fill() {},
    drawImage(_img: unknown, ...coords: number[]) {
      drawCalls.push(coords);
    },
  } as unknown as CanvasRenderingContext2D;

  const fakeAtlas = { width: 560, height: 312 } as unknown as HTMLImageElement;
  drawFoxSistersLayer(mockCtx, samples, {
    perched: true,
    rimY: 177.5,
    atlas: fakeAtlas,
  });

  assert.equal(drawCalls.length, 3);
  for (const coords of drawCalls) {
    const [sx, sy, sw, sh] = coords;
    assert.equal(sw, FOX_ATLAS_SRC_W);
    assert.equal(sh, FOX_ATLAS_SRC_H);
    assert.ok(sx >= 0 && sx <= 4 * FOX_ATLAS_SRC_W);
    assert.ok(sy >= 0 && sy <= 2 * FOX_ATLAS_SRC_H);
  }
});

test('Natural Star-Shrink & Star-Bloom curves include star descent greeting, elongated comet stretch, spiral arc, and soft landing cushion', () => {
  const ctrl = new SenaDormantController();
  const t0 = 50_000;
  ctrl.toggle(t0);

  // Stage 1 (95ms): anticipation crouch + overhead star actively dips down (>7px) to greet Sena
  const crouch = ctrl.step(t0 + 95, false);
  assert.ok(crouch.bodyScaleX > 1.04 && crouch.bodyScaleY < 0.94);
  assert.ok(crouch.landingOffsetY > 1.5);
  assert.ok((crouch.starModulation?.approachOffsetY ?? 0) > 7);

  // Stage 2 (260ms): fluid comet stretch (longitudinal scaleY > transverse scaleX) along S-curve arc
  const beam = ctrl.step(t0 + 260, false);
  assert.ok(beam.bodyScaleY > beam.bodyScaleX);
  assert.ok(Math.abs(beam.pullArcOffsetX) > 2.5);
  assert.ok(beam.starlightGlowAlpha > 0.4);
  assert.ok(beam.stardustTrailIntensity > 0.5);

  // Stage 3 (520ms): star catch cushion + dual concentric ripple
  const caught = ctrl.step(t0 + 520, false);
  assert.equal(caught.bodyAlpha, 0);
  assert.ok((caught.starModulation?.secondaryRingProgress ?? -1) >= 0);

  // Settle dormant, then wake -> verify mid-air unfurl & soft landing cushion (435ms)
  ctrl.step(t0 + DORMANT_RETRACT_MS + 20, false);
  const wakeAt = t0 + 2000;
  ctrl.toggle(wakeAt);
  const landing = ctrl.step(wakeAt + 435, false);
  assert.equal(landing.phase, 'emerging');
  assert.ok(landing.bodyScaleX > 1.03 && landing.bodyScaleY < 0.96);
  assert.ok(landing.landingOffsetY > 1.8);
});

test('Fox sisters exhibit paw-first entrance, distinct farewell exits, audio events, and unique signature mischievous antics', () => {
  const ctrl = new FoxSistersController(DEFAULT_FOX_SISTERS_CONFIG);
  let now = 300_000;
  for (let i = 0; i < 47 * 4; i++) {
    now += 250;
    ctrl.notifyKeyStrike(now, 64, 1);
    ctrl.step({ nowMs: now, blocked: false, liveKpm: 64 });
  }

  // All 3 sisters spawned and emitted 3 'fox_peek' audio events
  const peekEvents = ctrl.consumeAudioEvents().filter((e) => e === 'fox_peek');
  assert.equal(peekEvents.length, 3);

  // Advance past spawnDurationMs so all 3 sisters are settled in 'peeking'
  now += 800;
  ctrl.notifyKeyStrike(now, 64, 1);
  ctrl.step({ nowMs: now, blocked: false, liveKpm: 64 });

  // Trigger and verify each sister's unique signature mischievous antics
  for (const id of ['kohina', 'koyuki', 'koruri'] as const) {
    const [anticA, anticB] = SISTER_SIGNATURE_ANTICS[id];
    assert.notEqual(anticA, anticB);
    assert.equal(ctrl.triggerPlayfulAntic(id, now, anticA), true);
    const midA = ctrl
      .step({ nowMs: now + 600, blocked: false, liveKpm: 64 })
      .find((s) => s.id === id)!;
    assert.equal(midA.anticKind, anticA);
    assert.ok(midA.x >= 2 && midA.x <= 178);

    assert.equal(ctrl.triggerPlayfulAntic(id, now + 700, anticB), true);
    const midB = ctrl
      .step({ nowMs: now + 1200, blocked: false, liveKpm: 64 })
      .find((s) => s.id === id)!;
    assert.equal(midB.anticKind, anticB);
    assert.ok(midB.x >= 2 && midB.x <= 178);
  }

  // Verify distinct farewell exit details: Kohina waves paw, Koyuki bows with closed eyes, Koruri hangs paws last
  ctrl.forceRetreatAll(now + 2000, false);
  const exitEarly = ctrl.step({ nowMs: now + 2120, blocked: false, liveKpm: 0 });
  const kohinaExit = exitEarly.find((s) => s.id === 'kohina')!;
  const koyukiExit = exitEarly.find((s) => s.id === 'koyuki')!;
  assert.ok(kohinaExit.pawRightLiftPx > 2 && kohinaExit.happyCheer);
  assert.equal(koyukiExit.blinkClosed, true);

  const exitLate = ctrl.step({ nowMs: now + 2340, blocked: false, liveKpm: 0 });
  const koruriLate = exitLate.find((s) => s.id === 'koruri')!;
  assert.ok(koruriLate.rimPawGripAlpha > 0.5);
});
