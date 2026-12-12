import {
  isGenerativeMediaRole,
  resolveActiveEndpoint,
  sanitizeRelayQuotaSnapshot,
} from './promptService.ts';
import {
  hasConfiguredApiKey,
  isOnboardingActivated,
} from './userPreferences.ts';
import type {
  ExpertId,
  ModelProviderMode,
  ModelSettings,
  ProgressiveGuidesState,
  RelayQuotaSnapshot,
  StoredUserPreferences,
  ThinkingDepthMode,
} from './types.ts';

/** L2-2：官方免费中转通道月剩余次数严格低于 15 次（1..14）时触发单月一次非阻断提醒 */
export const FREE_RELAY_LOW_QUOTA_NUDGE_THRESHOLD = 15;

/** L3：增量 What's New 气泡最小空闲静默门槛（>= 3s，严禁在打字或施法中途抢焦点） */
export const PROGRESSIVE_BUBBLE_MIN_IDLE_MS = 3000;

/** L2-1：首次思辨切换微提示自动消隐时长 */
export const DEEP_MODE_TIP_AUTO_DISMISS_MS = 8000;

/** L3：桌宠侧单条 What's New 增量气泡展示后自动温和收起时长 */
export const WHATS_NEW_PET_BUBBLE_AUTO_RETIRE_MS = 12000;

export const DEFAULT_PROGRESSIVE_GUIDES_STATE: ProgressiveGuidesState = {
  deepModeTipAckAtMs: 0,
  lowQuotaNudgeAckMonth: '',
  whatsNewSeenVersion: '',
};

export function sanitizeProgressiveGuidesState(
  raw?: Partial<ProgressiveGuidesState> | null
): ProgressiveGuidesState {
  const deepModeTipAckAtMs =
    typeof raw?.deepModeTipAckAtMs === 'number' &&
    Number.isFinite(raw.deepModeTipAckAtMs) &&
    raw.deepModeTipAckAtMs >= 0
      ? Math.floor(raw.deepModeTipAckAtMs)
      : 0;
  const lowQuotaNudgeAckMonth =
    typeof raw?.lowQuotaNudgeAckMonth === 'string' &&
    /^\d{4}-\d{2}$/.test(raw.lowQuotaNudgeAckMonth.trim())
      ? raw.lowQuotaNudgeAckMonth.trim()
      : '';
  const whatsNewSeenVersion = normalizeAppVersion(raw?.whatsNewSeenVersion);
  return {
    deepModeTipAckAtMs,
    lowQuotaNudgeAckMonth,
    whatsNewSeenVersion,
  };
}

export function normalizeAppVersion(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/^v/i, '');
  if (!trimmed) return '';
  return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(trimmed) ? trimmed : '';
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

function parseSemver(raw?: string | null): ParsedSemver | null {
  const clean = normalizeAppVersion(raw);
  if (!clean) return null;
  const [core, pre] = clean.split('-', 2);
  const parts = core.split('.').map((n) => Number(n));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) {
    return null;
  }
  return {
    major: parts[0],
    minor: parts[1],
    patch: parts[2],
    prerelease: pre ? pre.split('.').filter(Boolean) : [],
  };
}

/**
 * 语义化版本比较：a < b 返回 -1，a === b 返回 0，a > b 返回 1。
 * 正式版高于同号预发布版（如 2.2.2 > 2.2.2-beta.2 > 2.2.1）。
 */
export function compareSemver(aRaw?: string | null, bRaw?: string | null): number {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  const len = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < len; i += 1) {
    const pa = a.prerelease[i];
    const pb = b.prerelease[i];
    if (pa === undefined) return -1;
    if (pb === undefined) return 1;
    if (pa === pb) continue;
    const na = /^\d+$/.test(pa) ? Number(pa) : NaN;
    const nb = /^\d+$/.test(pb) ? Number(pb) : NaN;
    if (Number.isFinite(na) && Number.isFinite(nb)) {
      return na < nb ? -1 : 1;
    }
    return pa < pb ? -1 : 1;
  }
  return 0;
}

/** 与官方免费中转自然月重置对齐（UTC+8 YYYY-MM）。 */
export function currentNaturalMonthKey(nowMs = Date.now()): string {
  const utc8 = new Date(nowMs + 8 * 3600 * 1000);
  const year = utc8.getUTCFullYear();
  const month = String(utc8.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/**
 * L2-1：首次手动切换到「思辨（deep）」模式时的情境微提示判定。
 * - 仅在用户主动由 direct -> deep 时触发；
 * - 纯生图/生视频角色不注入对话式思辨协议，故跳过不误导；
 * - 触发即刻写入 deepModeTipAckAtMs，生命周期内严格只出现 1 次。
 */
export function resolveFirstDeepSwitchTrigger(params: {
  prevMode: ThinkingDepthMode;
  nextMode: ThinkingDepthMode;
  roleId: ExpertId;
  guides?: Partial<ProgressiveGuidesState> | null;
  nowMs?: number;
}): {
  shouldTrigger: boolean;
  nextGuides: ProgressiveGuidesState;
} {
  const { prevMode, nextMode, roleId, guides, nowMs = Date.now() } = params;
  const clean = sanitizeProgressiveGuidesState(guides);
  if (
    prevMode !== 'direct' ||
    nextMode !== 'deep' ||
    isGenerativeMediaRole(roleId) ||
    clean.deepModeTipAckAtMs > 0
  ) {
    return {
      shouldTrigger: false,
      nextGuides: clean,
    };
  }
  return {
    shouldTrigger: true,
    nextGuides: {
      ...clean,
      deepModeTipAckAtMs: Math.max(1, Math.floor(nowMs)),
    },
  };
}

export interface LowRelayQuotaNudgeEvaluation {
  shouldShow: boolean;
  remaining: number;
  limit: number;
  monthKey: string;
  standbyReadyMode: Exclude<ModelProviderMode, 'official_relay'> | null;
}

/**
 * L2-2：官方免费中转额度低于 15 次（1..14）的非阻断温和提醒。
 * - 0 次属于已耗尽态（由红灯与耗尽错误条承接），此处仅覆盖 1..14 的耗尽前预警；
 * - 同一自然月内用户关闭或点击配置/切换后不再重复提示；
 * - 生成流式输出期间不弹出。
 */
export function evaluateLowRelayQuotaNudge(params: {
  settings: ModelSettings;
  relayQuota?: RelayQuotaSnapshot | null;
  clientId?: string;
  guides?: Partial<ProgressiveGuidesState> | null;
  isGenerating: boolean;
  nowMs?: number;
}): LowRelayQuotaNudgeEvaluation {
  const {
    settings,
    relayQuota,
    clientId,
    guides,
    isGenerating,
    nowMs = Date.now(),
  } = params;
  const cleanGuides = sanitizeProgressiveGuidesState(guides);
  const cleanQuota = sanitizeRelayQuotaSnapshot(relayQuota, nowMs);
  const monthKey = currentNaturalMonthKey(nowMs);

  const deepseekReady = resolveActiveEndpoint(
    { ...settings, providerMode: 'deepseek' },
    clientId
  ).isComplete;
  const customReady = resolveActiveEndpoint(
    { ...settings, providerMode: 'custom' },
    clientId
  ).isComplete;
  const standbyReadyMode: Exclude<ModelProviderMode, 'official_relay'> | null =
    deepseekReady ? 'deepseek' : customReady ? 'custom' : null;

  if (isGenerating || settings.providerMode !== 'official_relay') {
    return {
      shouldShow: false,
      remaining: cleanQuota.monthlyRemaining,
      limit: cleanQuota.monthlyLimit,
      monthKey,
      standbyReadyMode,
    };
  }

  const relayEp = resolveActiveEndpoint(settings, clientId);
  const inLowWindow =
    relayEp.isComplete &&
    !cleanQuota.circuitOpen &&
    cleanQuota.dailyRemaining > 0 &&
    cleanQuota.monthlyRemaining > 0 &&
    cleanQuota.monthlyRemaining < FREE_RELAY_LOW_QUOTA_NUDGE_THRESHOLD;

  const alreadyAckedThisMonth = cleanGuides.lowQuotaNudgeAckMonth === monthKey;

  return {
    shouldShow: inLowWindow && !alreadyAckedThisMonth,
    remaining: cleanQuota.monthlyRemaining,
    limit: cleanQuota.monthlyLimit,
    monthKey,
    standbyReadyMode,
  };
}

export function acknowledgeLowRelayQuotaNudge(
  guides?: Partial<ProgressiveGuidesState> | null,
  nowMs = Date.now()
): ProgressiveGuidesState {
  const clean = sanitizeProgressiveGuidesState(guides);
  return {
    ...clean,
    lowQuotaNudgeAckMonth: currentNaturalMonthKey(nowMs),
  };
}

export type WhatsNewUpgradeDecision =
  | {
      kind: 'seed_baseline_silently';
      eligible: false;
      nextGuides: ProgressiveGuidesState;
    }
  | {
      kind: 'eligible_upgrade';
      eligible: true;
      targetVersion: string;
      nextGuides: ProgressiveGuidesState;
    }
  | {
      kind: 'already_seen';
      eligible: false;
      nextGuides: ProgressiveGuidesState;
    };

/**
 * L3：判定当前用户是否属于「老用户升级到新版本」且尚未看过本版本单条 What's New 增量气泡。
 * - 全新安装首启用户（onboarding === 'pending' 且无历史激活/Key 记录）：静默写入当前版本基线，严禁在 3 步引导后再弹 What's New 双重打扰；
 * - 同版本刚完成首启引导的用户（onboarding.completedVersion >= currentVersion）：静默对齐基线；
 * - 存量老用户（已完成旧版引导、已有优化激活记录或已配过自带 Key）升级至更高版本：精确返回 eligible_upgrade，单版本至多触达 1 次。
 */
export function evaluateWhatsNewUpgradeState(params: {
  prefs: StoredUserPreferences;
  currentVersion: string;
}): WhatsNewUpgradeDecision {
  const { prefs, currentVersion } = params;
  const cleanVer = normalizeAppVersion(currentVersion);
  const cleanGuides = sanitizeProgressiveGuidesState(
    prefs.clientProfile?.progressiveGuides
  );
  if (!cleanVer) {
    return {
      kind: 'already_seen',
      eligible: false,
      nextGuides: cleanGuides,
    };
  }

  if (cleanGuides.whatsNewSeenVersion) {
    if (compareSemver(cleanGuides.whatsNewSeenVersion, cleanVer) < 0) {
      return {
        kind: 'eligible_upgrade',
        eligible: true,
        targetVersion: cleanVer,
        nextGuides: cleanGuides,
      };
    }
    return {
      kind: 'already_seen',
      eligible: false,
      nextGuides: cleanGuides,
    };
  }

  // whatsNewSeenVersion 尚为空：区分「全新首装用户」与「从历史旧版本升级上来的老用户」
  const onboardingStatus = prefs.onboarding?.status ?? 'pending';
  const completedVer = normalizeAppVersion(prefs.onboarding?.completedVersion);
  const isReturningUser =
    onboardingStatus === 'completed' ||
    isOnboardingActivated(prefs) ||
    hasConfiguredApiKey(prefs.clientProfile);

  if (!isReturningUser) {
    // 全新安装用户：由 L1 首启 3 步向导承接，静默种下当前版本基线避免引导结束后连环弹窗
    return {
      kind: 'seed_baseline_silently',
      eligible: false,
      nextGuides: {
        ...cleanGuides,
        whatsNewSeenVersion: cleanVer,
      },
    };
  }

  if (completedVer && compareSemver(completedVer, cleanVer) >= 0) {
    return {
      kind: 'seed_baseline_silently',
      eligible: false,
      nextGuides: {
        ...cleanGuides,
        whatsNewSeenVersion: cleanVer,
      },
    };
  }

  return {
    kind: 'eligible_upgrade',
    eligible: true,
    targetVersion: cleanVer,
    nextGuides: cleanGuides,
  };
}

export function acknowledgeWhatsNewVersion(
  guides: Partial<ProgressiveGuidesState> | null | undefined,
  currentVersion: string
): ProgressiveGuidesState {
  const clean = sanitizeProgressiveGuidesState(guides);
  const cleanVer = normalizeAppVersion(currentVersion);
  if (!cleanVer) return clean;
  if (
    clean.whatsNewSeenVersion &&
    compareSemver(clean.whatsNewSeenVersion, cleanVer) >= 0
  ) {
    return clean;
  }
  return {
    ...clean,
    whatsNewSeenVersion: cleanVer,
  };
}

export function shouldRenderWhatsNewPetBubble(params: {
  prefs: StoredUserPreferences;
  currentVersion: string;
  petBubbleAvailable: boolean;
  isDormant: boolean;
  isBusy: boolean;
  starBubbleVisible: boolean;
  idleMs: number;
  sessionActive?: boolean;
}): boolean {
  const {
    prefs,
    currentVersion,
    petBubbleAvailable,
    isDormant,
    isBusy,
    starBubbleVisible,
    idleMs,
    sessionActive = false,
  } = params;
  if (
    !petBubbleAvailable ||
    isDormant ||
    isBusy ||
    starBubbleVisible ||
    (!sessionActive && idleMs < PROGRESSIVE_BUBBLE_MIN_IDLE_MS)
  ) {
    return false;
  }
  if ((prefs.onboarding?.status ?? 'pending') === 'pending') {
    return false;
  }
  return evaluateWhatsNewUpgradeState({ prefs, currentVersion }).eligible;
}

export type ActivePanelContextualGuideKind =
  | 'none'
  | 'deep_mode_tip'
  | 'low_quota_nudge'
  | 'whats_new_banner';

/**
 * 面板内单槽位渐进式引导仲裁器：
 * 同一时刻至多展示 1 条非阻断微提示，严格禁止多条横幅堆叠或打断设置/向导/流式生成。
 * 优先级：当前动作即时反馈（首次切思辨） > 资源耗尽前预警（免费余量 < 15） > 升级增量提示（What's New）。
 */
export function resolveActivePanelContextualGuide(params: {
  showSettings: boolean;
  showHelpManual: boolean;
  showOnboarding: boolean;
  isGenerating: boolean;
  deepTipActive: boolean;
  lowQuotaShouldShow: boolean;
  whatsNewEligible: boolean;
  whatsNewIdleReady: boolean;
}): ActivePanelContextualGuideKind {
  const {
    showSettings,
    showHelpManual,
    showOnboarding,
    isGenerating,
    deepTipActive,
    lowQuotaShouldShow,
    whatsNewEligible,
    whatsNewIdleReady,
  } = params;

  if (showSettings || showHelpManual || showOnboarding || isGenerating) {
    return 'none';
  }
  if (deepTipActive) {
    return 'deep_mode_tip';
  }
  if (lowQuotaShouldShow) {
    return 'low_quota_nudge';
  }
  if (whatsNewEligible && whatsNewIdleReady) {
    return 'whats_new_banner';
  }
  return 'none';
}
