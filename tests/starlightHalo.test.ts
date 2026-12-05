import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_STARLIGHT_HALO_CONFIG,
  evaluateBackdropSchmittSwitch,
  sanitizeStarlightHaloConfig,
} from '../src/shared/starlightHaloConfig.ts';
import { sanitizeUserPreferences } from '../src/shared/userPreferences.ts';

test('sanitizeStarlightHaloConfig clamps out-of-range fields, preserves motionMode, and enforces hysteresis gap', () => {
  const clean = sanitizeStarlightHaloConfig({
    haloVersion: 2,
    enabled: false,
    motionMode: 'static',
    fpsCap: 240,
    flowSpeedCyclesPerSec: -2,
    tubeWidthPt: 99,
    cornerRadiusPt: 1,
    darkPeakOpacity: 4,
    lightPeakOpacity: 0.01,
    typingOpacity: 0.9,
    themeOverride: 'light',
    lumaEnterDark: 0.47,
    lumaEnterLight: 0.52,
  });

  assert.equal(clean.haloVersion, 2);
  assert.equal(clean.enabled, false);
  assert.equal(clean.motionMode, 'static');
  assert.equal(clean.fpsCap, 60);
  assert.equal(clean.flowSpeedCyclesPerSec, 0.05);
  assert.equal(clean.tubeWidthPt, 2.5);
  assert.equal(clean.cornerRadiusPt, 4.0);
  assert.equal(clean.darkPeakOpacity, 0.48);
  assert.equal(clean.lightPeakOpacity, 0.06);
  assert.equal(clean.typingOpacity, 0.16);
  assert.equal(clean.themeOverride, 'light');
  assert.equal(clean.lumaEnterDark, 0.47);
  assert.ok(
    clean.lumaEnterLight >= clean.lumaEnterDark + 0.1 - 1e-6,
    `expected hysteresis gap >= 0.10, got dark=${clean.lumaEnterDark} light=${clean.lumaEnterLight}`
  );
});

test('sanitizeStarlightHaloConfig migrates legacy v1 neon border defaults to Direction A whisper arc', () => {
  const migrated = sanitizeStarlightHaloConfig({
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

  assert.equal(migrated.haloVersion, 2);
  assert.equal(migrated.enabled, true);
  assert.equal(migrated.motionMode, 'whisper');
  assert.equal(migrated.tubeWidthPt, 1.0);
  assert.equal(migrated.darkPeakOpacity, 0.22);
  assert.equal(migrated.lightPeakOpacity, 0.16);
  assert.equal(migrated.typingOpacity, 0.06);
  assert.equal(migrated.themeOverride, 'dark');
});

test('evaluateBackdropSchmittSwitch prevents oscillation inside deadband and respects cooldown', () => {
  // 1) Deadband [0.42, 0.58] holds current theme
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

  // 2) Cooldown (<1500ms) blocks premature flip even past threshold
  assert.equal(
    evaluateBackdropSchmittSwitch({
      currentTheme: 'dark',
      medianLuma: 0.92,
      elapsedSinceLastSwitchMs: 800,
    }),
    'dark'
  );

  // 3) Switches cleanly once threshold and cooldown are both satisfied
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

  // 4) Manual override takes strict precedence regardless of luma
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

test('sanitizeUserPreferences preserves and defaults starlightHalo cleanly', () => {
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
