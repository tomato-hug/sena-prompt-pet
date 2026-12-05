import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAndroidNativeSyncPayload,
  computeFloatingBadgeDockPosition,
  computePeekingCropRect,
  resolveMobileStageLayout,
  SENA_MOBILE_PROPORTIONS,
  SENA_SPRITE_FRAME_HEIGHT_PX,
  SENA_SPRITE_FRAME_WIDTH_PX,
} from '../src/shared/mobilePlatform.ts';
import { BUILTIN_EXPERT_PERSONAS } from '../src/shared/personas.ts';

test('computePeekingCropRect crops upper peeking body within valid 360x440 sprite strip bounds', () => {
  const f0 = computePeekingCropRect(0, 32, 'ime_bar');
  assert.equal(f0.x, 48);
  assert.equal(f0.y, 76);
  assert.equal(f0.width, 264);
  assert.equal(f0.height, 280);
  assert.ok(f0.y + f0.height <= SENA_SPRITE_FRAME_HEIGHT_PX);

  // Frame 33 wraps cleanly to frame 1
  const f33 = computePeekingCropRect(33, 32, 'ime_bar');
  assert.equal(f33.x, SENA_SPRITE_FRAME_WIDTH_PX + 48);

  // Round avatar mode centers on ears & star cursor for 44dp floating badge
  const round = computePeekingCropRect(5, 32, 'round_avatar');
  assert.equal(round.width, 224);
  assert.equal(round.height, 224);
  assert.equal(round.x, 5 * SENA_SPRITE_FRAME_WIDTH_PX + 76);
});

test('computeFloatingBadgeDockPosition snaps magnetically to nearest screen edge and tucks cleanly on idle', () => {
  const screenW = 1080;
  const screenH = 2400;
  const density = 3; // 44dp -> 132px, tucked visible 24dp -> 72px

  const activeRight = computeFloatingBadgeDockPosition({
    releaseX: 760,
    releaseY: 900,
    screenWidthPx: screenW,
    screenHeightPx: screenH,
    density,
    isIdleTucked: false,
  });
  assert.equal(activeRight.dockSide, 'right');
  assert.equal(activeRight.targetX, 1080 - 132 - 18);
  assert.equal(activeRight.alpha, SENA_MOBILE_PROPORTIONS.floatingStarBadge.activeAlpha);

  const tuckedRight = computeFloatingBadgeDockPosition({
    releaseX: 760,
    releaseY: 900,
    screenWidthPx: screenW,
    screenHeightPx: screenH,
    density,
    isIdleTucked: true,
  });
  assert.equal(tuckedRight.dockSide, 'right');
  assert.equal(tuckedRight.targetX, 1080 - 72);
  assert.equal(tuckedRight.alpha, SENA_MOBILE_PROPORTIONS.floatingStarBadge.idleAlpha);

  // Clamps Y away from top status bar and bottom gesture navigation bar
  const clampedLeft = computeFloatingBadgeDockPosition({
    releaseX: 30,
    releaseY: 10,
    screenWidthPx: screenW,
    screenHeightPx: screenH,
    density,
    isIdleTucked: true,
  });
  assert.equal(clampedLeft.dockSide, 'left');
  assert.equal(clampedLeft.targetX, -(132 - 72));
  assert.equal(
    clampedLeft.targetY,
    SENA_MOBILE_PROPORTIONS.floatingStarBadge.safeMarginVerticalDp * density
  );
});

test('resolveMobileStageLayout collapses Sena header stage when mobile soft keyboard opens', () => {
  const normal = resolveMobileStageLayout({
    layoutViewportHeight: 844,
    visualViewportHeight: 844,
  });
  assert.equal(normal.keyboardOpen, false);
  assert.equal(normal.stageHeightPx, 96);
  assert.equal(normal.characterScale, 0.52);

  const kbOpen = resolveMobileStageLayout({
    layoutViewportHeight: 844,
    visualViewportHeight: 512,
  });
  assert.equal(kbOpen.keyboardOpen, true);
  assert.equal(kbOpen.stageHeightPx, 42);
  assert.equal(kbOpen.characterScale, 0.34);
});

test('buildAndroidNativeSyncPayload normalizes DeepSeek and Custom endpoints for Android services', () => {
  const deepseekPayload = buildAndroidNativeSyncPayload({
    locale: 'zh-CN',
    skin: 'qingci',
    settings: {
      providerMode: 'deepseek',
      deepseekApiKey: '  sk-test-mobile-key  ',
      customBaseUrl: '',
      customModelName: '',
      customApiKey: '',
    },
    triageMode: 'auto',
    thinkingMap: { general: 'deep' },
    customRoles: [BUILTIN_EXPERT_PERSONAS.software_architect],
  });
  assert.equal(deepseekPayload.providerMode, 'deepseek');
  assert.equal(deepseekPayload.apiBaseUrl, 'https://api.deepseek.com');
  assert.equal(deepseekPayload.modelName, 'deepseek-chat');
  assert.equal(deepseekPayload.apiKey, 'sk-test-mobile-key');
  assert.equal(deepseekPayload.defaultThinkingMode, 'deep');
  assert.equal(deepseekPayload.skin, 'qingci');
  assert.equal(deepseekPayload.customRoles.length, 1);
});
