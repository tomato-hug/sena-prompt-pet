import type {
  AppLocale,
  ExpertPersona,
  ModelSettings,
  ThinkingDepthMode,
  TriageMode,
} from './types.ts';
import type { PetSkinId } from './petSkin.ts';

/**
 * 星奈移动端三级视口比例与精灵帧裁切规范：
 * 1) 主工作台顶栏伴侣台（`workbench_stage`）：保留 180×220 完整二头身设定并按 0.52 等比微缩，软键盘弹起时收拢为 42px 扒沿窄条；
 * 2) 伴写辅助键盘 48dp 顶栏（`ime_peeking_bar`）：直接裁切 360×440 `peeking_loop.webp` 上半身（y: 76..356），露出狐耳、头顶星芒与扒沿双爪；
 * 3) Android 跨应用贴边悬浮微章（`floating_star_badge`）：44×44dp 灵动圆章，空闲 3 秒后自动贴边半隐露出 24dp（0.68 透明度）。
 */
export const SENA_SPRITE_FRAME_WIDTH_PX = 360;
export const SENA_SPRITE_FRAME_HEIGHT_PX = 440;

export const SENA_MOBILE_PROPORTIONS = {
  workbenchStage: {
    expandedHeightPx: 96,
    keyboardCollapsedHeightPx: 42,
    characterScaleExpanded: 0.52,
    characterScaleCollapsed: 0.34,
  },
  imePeekingBar: {
    barHeightDp: 48,
    avatarSlotWidthDp: 56,
    cropOffsetX: 48,
    cropOffsetY: 76,
    cropWidth: 264,
    cropHeight: 280,
  },
  floatingStarBadge: {
    sizeDp: 44,
    tuckedVisibleWidthDp: 24,
    idleTuckDelayMs: 3000,
    activeAlpha: 0.96,
    idleAlpha: 0.68,
    safeMarginVerticalDp: 72,
  },
} as const;

export interface SpriteCropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * 计算 `peeking_loop.webp`（360×440 每帧）在移动端 48dp 伴写键盘顶栏或 44dp 悬浮微章中的精确源像素裁切框。
 */
export function computePeekingCropRect(
  frameIndex: number,
  totalFrames = 32,
  mode: 'ime_bar' | 'round_avatar' = 'ime_bar'
): SpriteCropRect {
  const safeTotal = Math.max(1, Math.floor(totalFrames));
  const normalizedFrame =
    ((Math.floor(frameIndex) % safeTotal) + safeTotal) % safeTotal;
  const frameOriginX = normalizedFrame * SENA_SPRITE_FRAME_WIDTH_PX;

  if (mode === 'round_avatar') {
    // 聚焦头部、狐耳与头顶星芒中心正方形裁切框（用于 44dp 贴边圆形悬浮微章）
    return {
      x: frameOriginX + 76,
      y: 84,
      width: 224,
      height: 224,
    };
  }

  const cfg = SENA_MOBILE_PROPORTIONS.imePeekingBar;
  return {
    x: frameOriginX + cfg.cropOffsetX,
    y: cfg.cropOffsetY,
    width: cfg.cropWidth,
    height: cfg.cropHeight,
  };
}

export interface FloatingBadgeDockResult {
  dockSide: 'left' | 'right';
  targetX: number;
  targetY: number;
  alpha: number;
}

/**
 * 计算 Android 贴边悬浮微章松手磁吸与空闲半隐坐标（确保不遮挡状态栏、底部手势条与中央输入视野）。
 */
export function computeFloatingBadgeDockPosition(params: {
  releaseX: number;
  releaseY: number;
  screenWidthPx: number;
  screenHeightPx: number;
  density: number;
  isIdleTucked: boolean;
}): FloatingBadgeDockResult {
  const d = Math.max(1, params.density || 1);
  const cfg = SENA_MOBILE_PROPORTIONS.floatingStarBadge;
  const badgePx = Math.round(cfg.sizeDp * d);
  const tuckedVisiblePx = Math.round(cfg.tuckedVisibleWidthDp * d);
  const tuckHidePx = Math.max(0, badgePx - tuckedVisiblePx);
  const marginV = Math.round(cfg.safeMarginVerticalDp * d);
  const edgeGapPx = Math.round(6 * d);

  const centerX = params.releaseX + badgePx * 0.5;
  const dockSide: 'left' | 'right' =
    centerX <= params.screenWidthPx * 0.5 ? 'left' : 'right';

  const minY = marginV;
  const maxY = Math.max(minY, params.screenHeightPx - badgePx - marginV);
  const clampedY = Math.min(maxY, Math.max(minY, Math.round(params.releaseY)));

  const targetX =
    dockSide === 'left'
      ? params.isIdleTucked
        ? -tuckHidePx
        : edgeGapPx
      : params.isIdleTucked
        ? params.screenWidthPx - tuckedVisiblePx
        : params.screenWidthPx - badgePx - edgeGapPx;

  return {
    dockSide,
    targetX: Math.round(targetX),
    targetY: clampedY,
    alpha: params.isIdleTucked ? cfg.idleAlpha : cfg.activeAlpha,
  };
}

export interface MobileStageLayoutState {
  keyboardOpen: boolean;
  stageHeightPx: number;
  characterScale: number;
}

/**
 * 根据移动端 `visualViewport` 高度变化判定软键盘是否弹出，弹出时自动将顶栏星奈收拢为 42px 窄条防挤压输入框。
 */
export function resolveMobileStageLayout(params: {
  layoutViewportHeight: number;
  visualViewportHeight: number;
  forceCompact?: boolean;
}): MobileStageLayoutState {
  const baseH = Math.max(1, params.layoutViewportHeight);
  const visH = Math.max(1, params.visualViewportHeight || baseH);
  const heightDropRatio = (baseH - visH) / baseH;
  const keyboardOpen = Boolean(params.forceCompact) || heightDropRatio >= 0.22;
  const cfg = SENA_MOBILE_PROPORTIONS.workbenchStage;

  return {
    keyboardOpen,
    stageHeightPx: keyboardOpen
      ? cfg.keyboardCollapsedHeightPx
      : cfg.expandedHeightPx,
    characterScale: keyboardOpen
      ? cfg.characterScaleCollapsed
      : cfg.characterScaleExpanded,
  };
}

export interface AndroidRuntimeStatus {
  isAndroidHost: boolean;
  overlayPermissionGranted: boolean;
  floatingBadgeActive: boolean;
  imeEnabled: boolean;
  imeSelected: boolean;
  rustCoreLoaded: boolean;
  appVersion: string;
}

export interface AndroidNativeSyncPayload {
  locale: AppLocale;
  skin: PetSkinId;
  providerMode: 'deepseek' | 'custom';
  apiBaseUrl: string;
  modelName: string;
  apiKey: string;
  triageMode: TriageMode;
  defaultThinkingMode: ThinkingDepthMode;
  customRoles: Array<{
    id: string;
    name: string;
    roleTitle: string;
    systemSpec: string;
    accentHex: string;
  }>;
}

interface RawSenaAndroidBridge {
  getIntegrationStatusJson?: () => string;
  syncNativeConfigJson?: (payloadJson: string) => boolean;
  consumePendingDraft?: () => string;
  requestOverlayPermission?: () => void;
  setFloatingBadgeEnabled?: (enabled: boolean) => boolean;
  openImeSettings?: () => void;
  showImePicker?: () => void;
  copyToClipboard?: (text: string) => boolean;
  shareText?: (text: string) => boolean;
  openExternalUrl?: (url: string) => boolean;
}

function getRawAndroidBridge(): RawSenaAndroidBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SenaAndroidBridge?: RawSenaAndroidBridge };
  return w.SenaAndroidBridge ?? null;
}

export function isAndroidWebViewHost(): boolean {
  return getRawAndroidBridge() !== null;
}

export function isMobileViewport(): boolean {
  if (isAndroidWebViewHost()) return true;
  if (typeof window === 'undefined') return false;
  return window.innerWidth <= 560;
}

export function fetchAndroidRuntimeStatus(): AndroidRuntimeStatus {
  const bridge = getRawAndroidBridge();
  if (!bridge?.getIntegrationStatusJson) {
    return {
      isAndroidHost: false,
      overlayPermissionGranted: false,
      floatingBadgeActive: false,
      imeEnabled: false,
      imeSelected: false,
      rustCoreLoaded: false,
      appVersion: '2.1.10',
    };
  }
  try {
    const raw = JSON.parse(bridge.getIntegrationStatusJson()) as Partial<AndroidRuntimeStatus>;
    return {
      isAndroidHost: true,
      overlayPermissionGranted: Boolean(raw.overlayPermissionGranted),
      floatingBadgeActive: Boolean(raw.floatingBadgeActive),
      imeEnabled: Boolean(raw.imeEnabled),
      imeSelected: Boolean(raw.imeSelected),
      rustCoreLoaded: Boolean(raw.rustCoreLoaded),
      appVersion: typeof raw.appVersion === 'string' ? raw.appVersion : '2.1.10',
    };
  } catch {
    return {
      isAndroidHost: true,
      overlayPermissionGranted: false,
      floatingBadgeActive: false,
      imeEnabled: false,
      imeSelected: false,
      rustCoreLoaded: false,
      appVersion: '2.1.10',
    };
  }
}

export function buildAndroidNativeSyncPayload(params: {
  locale: AppLocale;
  skin?: PetSkinId;
  settings: ModelSettings;
  triageMode: TriageMode;
  thinkingMap?: Record<string, ThinkingDepthMode>;
  customRoles: ExpertPersona[];
}): AndroidNativeSyncPayload {
  const isCustom = params.settings.providerMode === 'custom';
  const apiBaseUrl = isCustom
    ? params.settings.customBaseUrl.trim() || 'https://api.openai.com/v1'
    : 'https://api.deepseek.com';
  const modelName = isCustom
    ? params.settings.customModelName.trim() || 'gpt-4o-mini'
    : 'deepseek-chat';
  const apiKey = isCustom
    ? params.settings.customApiKey.trim()
    : params.settings.deepseekApiKey.trim();

  return {
    locale: params.locale,
    skin: params.skin ?? 'classic',
    providerMode: isCustom ? 'custom' : 'deepseek',
    apiBaseUrl,
    modelName,
    apiKey,
    triageMode: params.triageMode,
    defaultThinkingMode:
      params.thinkingMap?.general === 'deep' ? 'deep' : 'direct',
    customRoles: params.customRoles.map((r) => ({
      id: r.id,
      name: params.locale === 'en' ? r.labelEn : r.labelZh,
      roleTitle: params.locale === 'en' ? r.roleTitleEn : r.roleTitleZh,
      systemSpec:
        r.customRules ||
        (params.locale === 'en' ? r.roleSystemSpecEn : r.roleSystemSpecZh),
      accentHex: r.accentHex,
    })),
  };
}

export function syncProfileToAndroidNative(params: {
  locale: AppLocale;
  skin?: PetSkinId;
  settings: ModelSettings;
  triageMode: TriageMode;
  thinkingMap?: Record<string, ThinkingDepthMode>;
  customRoles: ExpertPersona[];
}): boolean {
  const bridge = getRawAndroidBridge();
  if (!bridge?.syncNativeConfigJson) return false;
  try {
    const payload = buildAndroidNativeSyncPayload(params);
    return Boolean(bridge.syncNativeConfigJson(JSON.stringify(payload)));
  } catch {
    return false;
  }
}

export function requestAndroidOverlayPermission(): void {
  getRawAndroidBridge()?.requestOverlayPermission?.();
}

export function setAndroidFloatingBadgeEnabled(enabled: boolean): boolean {
  const bridge = getRawAndroidBridge();
  if (!bridge?.setFloatingBadgeEnabled) return false;
  return Boolean(bridge.setFloatingBadgeEnabled(enabled));
}

export function openAndroidImeSettings(): void {
  getRawAndroidBridge()?.openImeSettings?.();
}

export function consumeAndroidPendingDraft(): string {
  try {
    return getRawAndroidBridge()?.consumePendingDraft?.()?.trim() ?? '';
  } catch {
    return '';
  }
}

export function showAndroidImePicker(): void {
  getRawAndroidBridge()?.showImePicker?.();
}

export async function copyTextCrossPlatform(text: string): Promise<boolean> {
  if (!text.trim()) return false;
  const bridge = getRawAndroidBridge();
  if (bridge?.copyToClipboard) {
    try {
      if (bridge.copyToClipboard(text)) return true;
    } catch {
      // fall through to browser clipboard
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  if (typeof document !== 'undefined') {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  }
  return false;
}

export async function sharePromptCrossPlatform(
  text: string,
  title = '星奈优化提示词'
): Promise<boolean> {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const bridge = getRawAndroidBridge();
  if (bridge?.shareText) {
    try {
      if (bridge.shareText(trimmed)) return true;
    } catch {
      // fall through to Web Share API
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text: trimmed });
      return true;
    } catch {
      return false;
    }
  }
  return copyTextCrossPlatform(trimmed);
}
