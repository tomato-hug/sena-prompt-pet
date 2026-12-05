export type HaloThemeOverride = 'auto' | 'dark' | 'light';

export type HaloBackdropTheme = 'dark' | 'light';

export type HaloMotionMode = 'whisper' | 'static';

export interface StarlightHaloConfig {
  haloVersion?: number;
  enabled: boolean;
  motionMode: HaloMotionMode;
  fpsCap: number;
  /** 单颗微星绕四边细框流动速度（圈/秒），默认 0.125 = 8 秒/圈 */
  flowSpeedCyclesPerSec: number;
  tubeWidthPt: number;
  cornerRadiusPt: number;
  /** 深色背景静止待命四边细框基础不透明度（默认 0.38） */
  darkPeakOpacity: number;
  /** 浅色背景静止待命四边细框基础不透明度（默认 0.30） */
  lightPeakOpacity: number;
  /** 深色背景专注打字期静态细框不透明度（默认 0.15） */
  typingOpacity: number;
  /** 浅色背景专注打字期静态细框不透明度（默认 0.12） */
  lightTypingOpacity: number;
  themeOverride: HaloThemeOverride;
  lumaEnterDark: number;
  lumaEnterLight: number;
}

export const DEFAULT_STARLIGHT_HALO_CONFIG: StarlightHaloConfig = {
  haloVersion: 3,
  enabled: true,
  motionMode: 'whisper',
  fpsCap: 24,
  flowSpeedCyclesPerSec: 0.125,
  tubeWidthPt: 1.35,
  cornerRadiusPt: 11.0,
  darkPeakOpacity: 0.38,
  lightPeakOpacity: 0.3,
  typingOpacity: 0.15,
  lightTypingOpacity: 0.12,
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
  const rawVer = typeof r.haloVersion === 'number' ? r.haloVersion : 0;
  // 旧版 v1（0.9/0.8 双彗星粗霓虹）与 v2（0.22/0.16 短弦微锚）默认光学参数平滑升级至 v3 轻盈四边全包围
  const isLegacyOptical =
    rawVer < 3 &&
    ((r.darkPeakOpacity === 0.9 && r.lightPeakOpacity === 0.8) ||
      (r.darkPeakOpacity === 0.22 && r.lightPeakOpacity === 0.16));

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
    haloVersion: 3,
    enabled:
      typeof r.enabled === 'boolean'
        ? r.enabled
        : DEFAULT_STARLIGHT_HALO_CONFIG.enabled,
    motionMode,
    fpsCap: Math.round(
      clampFinite(
        isLegacyOptical ? undefined : r.fpsCap,
        15,
        60,
        DEFAULT_STARLIGHT_HALO_CONFIG.fpsCap
      )
    ),
    flowSpeedCyclesPerSec: clampFinite(
      isLegacyOptical ? undefined : r.flowSpeedCyclesPerSec,
      0.04,
      1.0,
      DEFAULT_STARLIGHT_HALO_CONFIG.flowSpeedCyclesPerSec
    ),
    tubeWidthPt: clampFinite(
      isLegacyOptical ? undefined : r.tubeWidthPt,
      0.8,
      3.0,
      DEFAULT_STARLIGHT_HALO_CONFIG.tubeWidthPt
    ),
    cornerRadiusPt: clampFinite(
      r.cornerRadiusPt,
      4.0,
      24.0,
      DEFAULT_STARLIGHT_HALO_CONFIG.cornerRadiusPt
    ),
    darkPeakOpacity: clampFinite(
      isLegacyOptical ? undefined : r.darkPeakOpacity,
      0.1,
      0.75,
      DEFAULT_STARLIGHT_HALO_CONFIG.darkPeakOpacity
    ),
    lightPeakOpacity: clampFinite(
      isLegacyOptical ? undefined : r.lightPeakOpacity,
      0.1,
      0.65,
      DEFAULT_STARLIGHT_HALO_CONFIG.lightPeakOpacity
    ),
    typingOpacity: clampFinite(
      isLegacyOptical ? undefined : r.typingOpacity,
      0.0,
      0.35,
      DEFAULT_STARLIGHT_HALO_CONFIG.typingOpacity
    ),
    lightTypingOpacity: clampFinite(
      isLegacyOptical ? undefined : r.lightTypingOpacity,
      0.0,
      0.3,
      DEFAULT_STARLIGHT_HALO_CONFIG.lightTypingOpacity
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
