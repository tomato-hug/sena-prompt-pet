export type HaloThemeOverride = 'auto' | 'dark' | 'light';

export type HaloBackdropTheme = 'dark' | 'light';

export interface StarlightHaloConfig {
  enabled: boolean;
  fpsCap: number;
  flowSpeedCyclesPerSec: number;
  tubeWidthPt: number;
  cornerRadiusPt: number;
  darkPeakOpacity: number;
  lightPeakOpacity: number;
  themeOverride: HaloThemeOverride;
  lumaEnterDark: number;
  lumaEnterLight: number;
}

export const DEFAULT_STARLIGHT_HALO_CONFIG: StarlightHaloConfig = {
  enabled: true,
  fpsCap: 30,
  flowSpeedCyclesPerSec: 0.24,
  tubeWidthPt: 2.0,
  cornerRadiusPt: 11.0,
  darkPeakOpacity: 0.9,
  lightPeakOpacity: 0.8,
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
  const lumaEnterLight = Math.max(rawEnterLight, Number((lumaEnterDark + 0.1).toFixed(4)));

  return {
    enabled:
      typeof r.enabled === 'boolean'
        ? r.enabled
        : DEFAULT_STARLIGHT_HALO_CONFIG.enabled,
    fpsCap: Math.round(
      clampFinite(r.fpsCap, 15, 60, DEFAULT_STARLIGHT_HALO_CONFIG.fpsCap)
    ),
    flowSpeedCyclesPerSec: clampFinite(
      r.flowSpeedCyclesPerSec,
      0.05,
      1.2,
      DEFAULT_STARLIGHT_HALO_CONFIG.flowSpeedCyclesPerSec
    ),
    tubeWidthPt: clampFinite(
      r.tubeWidthPt,
      1.2,
      4.0,
      DEFAULT_STARLIGHT_HALO_CONFIG.tubeWidthPt
    ),
    cornerRadiusPt: clampFinite(
      r.cornerRadiusPt,
      4.0,
      24.0,
      DEFAULT_STARLIGHT_HALO_CONFIG.cornerRadiusPt
    ),
    darkPeakOpacity: clampFinite(
      r.darkPeakOpacity,
      0.15,
      1.0,
      DEFAULT_STARLIGHT_HALO_CONFIG.darkPeakOpacity
    ),
    lightPeakOpacity: clampFinite(
      r.lightPeakOpacity,
      0.15,
      1.0,
      DEFAULT_STARLIGHT_HALO_CONFIG.lightPeakOpacity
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
