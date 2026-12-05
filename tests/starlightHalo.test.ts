import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_STARLIGHT_HALO_CONFIG,
  evaluateBackdropSchmittSwitch,
  sanitizeStarlightHaloConfig,
} from '../src/shared/starlightHaloConfig.ts';
import { sanitizeUserPreferences } from '../src/shared/userPreferences.ts';

test('sanitizeStarlightHaloConfig clamps v3 fields, preserves motionMode, and enforces hysteresis gap', () => {
  const clean = sanitizeStarlightHaloConfig({
    haloVersion: 3,
    enabled: false,
    motionMode: 'static',
    fpsCap: 240,
    flowSpeedCyclesPerSec: -2,
    tubeWidthPt: 99,
    cornerRadiusPt: 1,
    darkPeakOpacity: 4,
    lightPeakOpacity: 0.01,
    typingOpacity: 0.9,
    lightTypingOpacity: 0.8,
    themeOverride: 'light',
    lumaEnterDark: 0.47,
    lumaEnterLight: 0.52,
  });

  assert.equal(clean.haloVersion, 3);
  assert.equal(clean.enabled, false);
  assert.equal(clean.motionMode, 'static');
  assert.equal(clean.fpsCap, 60);
  assert.equal(clean.flowSpeedCyclesPerSec, 0.04);
  assert.equal(clean.tubeWidthPt, 3.0);
  assert.equal(clean.cornerRadiusPt, 4.0);
  assert.equal(clean.darkPeakOpacity, 0.75);
  assert.equal(clean.lightPeakOpacity, 0.1);
  assert.equal(clean.typingOpacity, 0.35);
  assert.equal(clean.lightTypingOpacity, 0.3);
  assert.equal(clean.themeOverride, 'light');
  assert.equal(clean.lumaEnterDark, 0.47);
  assert.ok(
    clean.lumaEnterLight >= clean.lumaEnterDark + 0.1 - 1e-6,
    `expected hysteresis gap >= 0.10, got dark=${clean.lumaEnterDark} light=${clean.lumaEnterLight}`
  );
});

test('sanitizeStarlightHaloConfig migrates legacy v1 and v2 defaults cleanly to v3 gentle 4-sided silk frame', () => {
  const fromV1 = sanitizeStarlightHaloConfig({
    enabled: true,
    fpsCap: 30,
    flowSpeedCyclesPerSec: 0.24,
    tubeWidthPt: 2.0,
    cornerRadiusPt: 11.0,
    darkPeakOpacity: 0.9,
    lightPeakOpacity: 0.8,
    themeOverride: 'dark',
    lumaEnterDark: 0.42,
    lumaEnterLight: 0.58,
  });

  assert.equal(fromV1.haloVersion, 3);
  assert.equal(fromV1.flowSpeedCyclesPerSec, 0.125);
  assert.equal(fromV1.tubeWidthPt, 1.35);
  assert.equal(fromV1.darkPeakOpacity, 0.38);
  assert.equal(fromV1.lightPeakOpacity, 0.3);
  assert.equal(fromV1.typingOpacity, 0.15);
  assert.equal(fromV1.lightTypingOpacity, 0.12);
  assert.equal(fromV1.themeOverride, 'dark');

  const fromV2 = sanitizeStarlightHaloConfig({
    haloVersion: 2,
    enabled: true,
    motionMode: 'static',
    fpsCap: 24,
    flowSpeedCyclesPerSec: 0.24,
    tubeWidthPt: 1.0,
    cornerRadiusPt: 11.0,
    darkPeakOpacity: 0.22,
    lightPeakOpacity: 0.16,
    typingOpacity: 0.06,
    themeOverride: 'auto',
  });

  assert.equal(fromV2.haloVersion, 3);
  assert.equal(fromV2.motionMode, 'static');
  assert.equal(fromV2.flowSpeedCyclesPerSec, 0.125);
  assert.equal(fromV2.tubeWidthPt, 1.35);
  assert.equal(fromV2.darkPeakOpacity, 0.38);
  assert.equal(fromV2.lightPeakOpacity, 0.3);
  assert.equal(fromV2.typingOpacity, 0.15);
  assert.equal(fromV2.lightTypingOpacity, 0.12);
});

test('evaluateBackdropSchmittSwitch prevents oscillation inside deadband and respects cooldown', () => {
  assert.equal(
    evaluateBackdropSchmittSwitch({
      currentTheme: 'dark',
      medianLuma: 0.54,
      elapsedSinceLastSwitchMs: 5000,
    }),
    'dark'
  );
  assert.equal(
    evaluateBackdropSchmittSwitch({
      currentTheme: 'light',
      medianLuma: 0.46,
      elapsedSinceLastSwitchMs: 5000,
    }),
    'light'
  );
  assert.equal(
    evaluateBackdropSchmittSwitch({
      currentTheme: 'dark',
      medianLuma: 0.92,
      elapsedSinceLastSwitchMs: 800,
    }),
    'dark'
  );
  assert.equal(
    evaluateBackdropSchmittSwitch({
      currentTheme: 'dark',
      medianLuma: 0.62,
      elapsedSinceLastSwitchMs: 1600,
    }),
    'light'
  );
  assert.equal(
    evaluateBackdropSchmittSwitch({
      currentTheme: 'light',
      medianLuma: 0.35,
      elapsedSinceLastSwitchMs: 1600,
    }),
    'dark'
  );
  assert.equal(
    evaluateBackdropSchmittSwitch({
      currentTheme: 'dark',
      medianLuma: 0.05,
      elapsedSinceLastSwitchMs: 100,
      config: { ...DEFAULT_STARLIGHT_HALO_CONFIG, themeOverride: 'light' },
    }),
    'light'
  );
});

test('sanitizeUserPreferences preserves and defaults v3 starlightHalo cleanly', () => {
  const defaulted = sanitizeUserPreferences(null);
  assert.deepEqual(defaulted.starlightHalo, DEFAULT_STARLIGHT_HALO_CONFIG);

  const customized = sanitizeUserPreferences({
    autoClearOnOpen: true,
    agentBridgeEnabled: true,
    audio: defaulted.audio,
    magicOptimize: defaulted.magicOptimize,
    starlightHalo: {
      ...DEFAULT_STARLIGHT_HALO_CONFIG,
      enabled: true,
      motionMode: 'static',
      themeOverride: 'dark',
      fpsCap: 24,
    },
  });
  assert.equal(customized.starlightHalo?.enabled, true);
  assert.equal(customized.starlightHalo?.motionMode, 'static');
  assert.equal(customized.starlightHalo?.themeOverride, 'dark');
  assert.equal(customized.starlightHalo?.fpsCap, 24);
});
