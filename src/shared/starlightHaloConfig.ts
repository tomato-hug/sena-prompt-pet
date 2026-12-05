export type HaloThemeOverride = 'auto' | 'dark' | 'light';

export type HaloBackdropTheme = 'dark' | 'light';

export type HaloMotionMode = 'whisper' | 'static';

export interface StarlightHaloConfig {
  haloVersion?: number;
  enabled: boolean;
  motionMode: HaloMotionMode;
  fpsCap: number;
  flowSpeedCyclesPerSec: number;
  tubeWidthPt: number;
  cornerRadiusPt: number;
  darkPeakOpacity: number;
  lightPeakOpacity: number;
  typingOpacity: number;
  themeOverride: HaloThemeOverride;
  lumaEnterDark: number;
  lumaEnterLight: number;
}

export const DEFAULT_STARLIGHT_HALO_CONFIG: StarlightHaloConfig = {
  haloVersion: 2,
  enabled: true,
  motionMode: 'whisper',
  fpsCap: 24,
  flowSpeedCyclesPerSec: 0.24,
  tubeWidthPt: 1.0,
  cornerRadiusPt: 11.0,
  darkPeakOpacity: 0.22,
  lightPeakOpacity: 0.16,
  typingOpacity: 0.06,
  themeOverride: 'auto',
  lumaEnterDark: 0.42,
  lumaEnterLight: 0.58,
};

function clampFinite(v: unknown, min: number, max: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v)
    ? Math.min(max, Math.max(min, v))
    : fallback;
}

export function sanitizeStarlightHaloConfig(
  raw?: Partial<StarlightHaloConfig> | Record<string, unknown> | null
): StarlightHaloConfig {
  const r = (raw ?? {}) as Record<string, unknown>;
  const isLegacyV1 =
    typeof r.haloVersion !== 'number' &&
    r.motionMode === undefined &&
    r.darkPeakOpacity === 0.9 &&
    r.lightPeakOpacity === 0.8;

  const motionMode: HaloMotionMode =
    r.motionMode === 'static' ? 'static' : 'whisper';

  const themeOverride: HaloThemeOverride =
    r.themeOverride === 'dark' || r.themeOverride === 'light'
      ? r.themeOverride
      : 'auto';

  const lumaEnterDark = clampFinite(
    r.lumaEnterDark,
    0.2,
    0.48,
    DEFAULT_STARLIGHT_HALO_CONFIG.lumaEnterDark
  );
  const rawEnterLight = clampFinite(
    r.lumaEnterLight,
    0.52,
    0.85,
    DEFAULT_STARLIGHT_HALO_CONFIG.lumaEnterLight
  );
  const lumaEnterLight = Math.max(
    rawEnterLight,
    Number((lumaEnterDark + 0.1).toFixed(4))
  );

  return {
    haloVersion: 2,
    enabled:
      typeof r.enabled === 'boolean'
        ? r.enabled
        : DEFAULT_STARLIGHT_HALO_CONFIG.enabled,
    motionMode,
    fpsCap: Math.round(
      clampFinite(
        isLegacyV1 ? undefined : r.fpsCap,
        15,
        60,
        DEFAULT_STARLIGHT_HALO_CONFIG.fpsCap
      )
    ),
    flowSpeedCyclesPerSec: clampFinite(
      r.flowSpeedCyclesPerSec,
      0.05,
      1.2,
      DEFAULT_STARLIGHT_HALO_CONFIG.flowSpeedCyclesPerSec
    ),
    tubeWidthPt: clampFinite(
      isLegacyV1 ? undefined : r.tubeWidthPt,
      0.75,
      2.5,
      DEFAULT_STARLIGHT_HALO_CONFIG.tubeWidthPt
    ),
    cornerRadiusPt: clampFinite(
      r.cornerRadiusPt,
      4.0,
      24.0,
      DEFAULT_STARLIGHT_HALO_CONFIG.cornerRadiusPt
    ),
    darkPeakOpacity: clampFinite(
      isLegacyV1 ? undefined : r.darkPeakOpacity,
      0.08,
      0.48,
      DEFAULT_STARLIGHT_HALO_CONFIG.darkPeakOpacity
    ),
    lightPeakOpacity: clampFinite(
      isLegacyV1 ? undefined : r.lightPeakOpacity,
      0.06,
      0.38,
      DEFAULT_STARLIGHT_HALO_CONFIG.lightPeakOpacity
    ),
    typingOpacity: clampFinite(
      r.typingOpacity,
      0.0,
      0.16,
      DEFAULT_STARLIGHT_HALO_CONFIG.typingOpacity
    ),
    themeOverride,
    lumaEnterDark,
    lumaEnterLight,
  };
}

export function evaluateBackdropSchmittSwitch(params: {
  currentTheme: HaloBackdropTheme;
  medianLuma: number;
  elapsedSinceLastSwitchMs: number;
  config?: StarlightHaloConfig;
  cooldownMs?: number;
}): HaloBackdropTheme {
  const cfg = params.config ?? DEFAULT_STARLIGHT_HALO_CONFIG;
  if (cfg.themeOverride === 'dark') return 'dark';
  if (cfg.themeOverride === 'light') return 'light';
  const cooldown = params.cooldownMs ?? 1500;
  if (params.elapsedSinceLastSwitchMs < cooldown || !Number.isFinite(params.medianLuma)) {
    return params.currentTheme;
  }
  if (params.currentTheme === 'dark' && params.medianLuma >= cfg.lumaEnterLight) {
    return 'light';
  }
  if (params.currentTheme === 'light' && params.medianLuma <= cfg.lumaEnterDark) {
    return 'dark';
  }
  return params.currentTheme;
}
