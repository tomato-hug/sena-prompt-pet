import { getChannelTitle } from './modelChannelState.ts';
import {
  classifyRelayExhaustionError,
  currentChinaMonthNextResetIso,
  type RelayExhaustionKind,
  resolveActiveEndpoint,
  sanitizeRelayQuotaSnapshot,
} from './promptService.ts';
import type {
  AppLocale,
  DeviceAnchorStatus,
  ModelProviderMode,
  ModelSettings,
  RelayQuotaSnapshot,
} from './types.ts';

export type ByokFallbackMode = Exclude<ModelProviderMode, 'official_relay'>;

export interface PreferredByokTarget {
  action: 'quick_switch' | 'open_setup';
  targetMode: ByokFallbackMode;
  targetTitle: string;
}

export interface RelayExhaustionCalloutView {
  kind: Exclude<RelayExhaustionKind, null>;
  headline: string;
  resetScheduleText: string;
  ctaAction: 'quick_switch' | 'open_setup';
  ctaTargetMode: ByokFallbackMode;
  ctaLabel: string;
}

export interface OfficialRelayGovernanceDisclosure {
  maskedAnchorId: string;
  dailyQuotaBadge: string;
  nextResetUtc8Text: string;
  anchorSummaryLine: string;
  resetRuleLine: string;
  zeroLogAndByokLine: string;
}

/**
 * 综合服务端配额快照与最新报错文本，判定当前官方免费通道的耗尽/限流/熔断细分状态。
 */
export function resolveRelayExhaustionKind(
  quota?: Partial<RelayQuotaSnapshot> | null,
  explicitErrorOrKind?: string | null
): RelayExhaustionKind {
  if (explicitErrorOrKind) {
    const trimmed = explicitErrorOrKind.trim();
    if (
      trimmed === 'monthly_exhausted' ||
      trimmed === 'daily_limit' ||
      trimmed === 'budget_circuit_open'
    ) {
      return trimmed;
    }
    const classified = classifyRelayExhaustionError(trimmed);
    if (classified) {
      return classified;
    }
    const lower = trimmed.toLowerCase();
    if (lower.includes('relay_budget_circuit') || lower.includes('预算已达上限')) {
      return 'budget_circuit_open';
    }
    if (lower.includes('relay_daily_limit') || lower.includes('防刷限额已用完')) {
      return 'daily_limit';
    }
    if (lower.includes('relay_quota') || lower.includes('免费额度已全部用完')) {
      return 'monthly_exhausted';
    }
  }

  const clean = sanitizeRelayQuotaSnapshot(quota);
  if (clean.circuitOpen) {
    return 'budget_circuit_open';
  }
  if (clean.monthlyRemaining <= 0) {
    return 'monthly_exhausted';
  }
  if (clean.dailyRemaining <= 0) {
    return 'daily_limit';
  }
  return null;
}

/**
 * 将服务端返回的 ISO 重置时间固定格式化为东八区（UTC+8）可读时刻，不受本机时区影响。
 */
export function formatUtc8ResetTimestamp(resetAtIso?: string | null): string {
  const candidate = (resetAtIso || '').trim() || currentChinaMonthNextResetIso();
  const parsedMs = Date.parse(candidate);
  const safeMs = Number.isFinite(parsedMs)
    ? parsedMs
    : Date.parse(currentChinaMonthNextResetIso());
  const utc8 = new Date(safeMs + 8 * 3600 * 1000);
  const yyyy = utc8.getUTCFullYear();
  const mm = String(utc8.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc8.getUTCDate()).padStart(2, '0');
  const hh = String(utc8.getUTCHours()).padStart(2, '0');
  const min = String(utc8.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min} (UTC+8)`;
}

/**
 * 智能推导一键切自有 API Key 的最优目标通道：
 * 1) 若自带 DeepSeek 已配置完整 -> 一键秒切至 DeepSeek；
 * 2) 若自定义兼容接口已配置完整 -> 一键秒切至自定义接口（避免忽略用户已填好的自定义通道）；
 * 3) 若均未配置完整，但自定义接口已有草稿字段且 DeepSeek 为空 -> 跳转展开自定义接口配置卡；
 * 4) 默认跳转展开自带 DeepSeek 配置卡并自动聚焦密钥输入框。
 */
export function resolvePreferredByokTarget(
  settings: ModelSettings,
  locale: AppLocale,
  clientId?: string
): PreferredByokTarget {
  const deepseekReady = resolveActiveEndpoint(
    { ...settings, providerMode: 'deepseek' },
    clientId
  ).isComplete;
  if (deepseekReady) {
    return {
      action: 'quick_switch',
      targetMode: 'deepseek',
      targetTitle: getChannelTitle('deepseek', locale),
    };
  }

  const customReady = resolveActiveEndpoint(
    { ...settings, providerMode: 'custom' },
    clientId
  ).isComplete;
  if (customReady) {
    const customTitle =
      settings.customModelName.trim() || getChannelTitle('custom', locale);
    return {
      action: 'quick_switch',
      targetMode: 'custom',
      targetTitle: customTitle,
    };
  }

  const hasPartialCustom = Boolean(
    settings.customBaseUrl.trim() ||
      settings.customModelName.trim() ||
      settings.customApiKey.trim()
  );
  if (hasPartialCustom && !settings.deepseekApiKey.trim()) {
    return {
      action: 'open_setup',
      targetMode: 'custom',
      targetTitle: getChannelTitle('custom', locale),
    };
  }

  return {
    action: 'open_setup',
    targetMode: 'deepseek',
    targetTitle: getChannelTitle('deepseek', locale),
  };
}

/**
 * 构建额度耗尽 / 单日限额 / 公共预算熔断时的可执行引导卡片视图状态。
 */
export function buildRelayExhaustionCallout(params: {
  settings: ModelSettings;
  quota?: Partial<RelayQuotaSnapshot> | null;
  explicitErrorOrKind?: string | null;
  clientId?: string;
  locale: AppLocale;
}): RelayExhaustionCalloutView | null {
  const { settings, quota, explicitErrorOrKind, clientId, locale } = params;
  const isEn = locale === 'en';
  const cleanQuota = sanitizeRelayQuotaSnapshot(quota);
  const kind = resolveRelayExhaustionKind(cleanQuota, explicitErrorOrKind);
  if (!kind) {
    return null;
  }

  const preferred = resolvePreferredByokTarget(settings, locale, clientId);
  const resetUtc8 = formatUtc8ResetTimestamp(cleanQuota.resetAtIso);

  let headline: string;
  let resetScheduleText: string;

  if (kind === 'budget_circuit_open') {
    headline = isEn
      ? 'Official free relay pool reached its monthly budget cap'
      : '官方免费公共体验池本月预算已达上限';
    resetScheduleText = isEn
      ? `Pool resets on ${resetUtc8}. Connect your own API Key to continue right away with unlimited direct calls.`
      : `公共体验池将于 ${resetUtc8} 重置；接入自有 API Key 可立即恢复直连，免费且不限次数。`;
  } else if (kind === 'daily_limit') {
    headline = isEn
      ? `Today’s ${cleanQuota.dailyLimit} free uses have been reached`
      : `今日 ${cleanQuota.dailyLimit} 次免费防刷限额已用完`;
    resetScheduleText = isEn
      ? `Automatically recovers tomorrow at 00:00 (UTC+8) (${cleanQuota.monthlyRemaining}/${cleanQuota.monthlyLimit} monthly uses still left), or use your own API Key now without limits.`
      : `将于明日 00:00 (UTC+8) 自动恢复（本月仍余 ${cleanQuota.monthlyRemaining}/${cleanQuota.monthlyLimit} 次）；切至自有 API Key 可立即不限次使用。`;
  } else {
    headline = isEn
      ? `All ${cleanQuota.monthlyLimit} free monthly optimizations are spent`
      : `本月 ${cleanQuota.monthlyLimit} 次官方免费额度已全部用完`;
    resetScheduleText = isEn
      ? `Automatically resets on ${resetUtc8} (server time). Connect your own API Key for unlimited direct access.`
      : `将于 ${resetUtc8} 按服务端权威时间自动重置；接入自有 API Key 可直连模型平台，不限次使用。`;
  }

  const ctaLabel =
    preferred.action === 'quick_switch'
      ? isEn
        ? `Switch to ${preferred.targetTitle} Now`
        : `一键切换至「${preferred.targetTitle}」`
      : isEn
        ? 'Configure Own API Key (Unlimited) →'
        : '一键配置自有 API Key（免费不限次）→';

  return {
    kind,
    headline,
    resetScheduleText,
    ctaAction: preferred.action,
    ctaTargetMode: preferred.targetMode,
    ctaLabel,
  };
}

/**
 * 将匿名设备锚点 ID 脱敏为前后短摘要（绝不展示完整凭证或任何原始硬件标识）。
 */
export function maskAnonymousAnchorId(rawId?: string | null): string {
  const trimmed = (rawId || '').trim();
  if (!trimmed || trimmed.length < 10) {
    return 'anon-local';
  }
  if (trimmed.startsWith('sena_hw_') && trimmed.length >= 20) {
    return `${trimmed.slice(0, 12)}…${trimmed.slice(-4)}`;
  }
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
}

/**
 * 构建设置页「官方免费通道」内的脱敏设备标识、重置周期与隐私透明说明。
 */
export function buildOfficialRelayGovernanceDisclosure(params: {
  quota?: Partial<RelayQuotaSnapshot> | null;
  anchorStatus?: Partial<DeviceAnchorStatus> | null;
  fallbackClientId?: string;
  locale: AppLocale;
}): OfficialRelayGovernanceDisclosure {
  const { quota, anchorStatus, fallbackClientId, locale } = params;
  const isEn = locale === 'en';
  const cleanQuota = sanitizeRelayQuotaSnapshot(quota);
  const rawAnchor = anchorStatus?.anchorId || fallbackClientId || '';
  const maskedAnchorId = maskAnonymousAnchorId(rawAnchor);
  const nextResetUtc8Text = formatUtc8ResetTimestamp(cleanQuota.resetAtIso);
  const hasHw = Boolean(anchorStatus?.hasHardwareDigest);
  const hasToken = Boolean(anchorStatus?.hasDeviceToken);

  const dailyQuotaBadge = isEn
    ? `${cleanQuota.dailyRemaining}/${cleanQuota.dailyLimit} today`
    : `今日余 ${cleanQuota.dailyRemaining}/${cleanQuota.dailyLimit} 次`;

  const protectionDetailZh = hasHw
    ? hasToken
      ? '单向加盐 HMAC 硬件摘要 + 系统钥匙串凭证（不读取或上传硬件明文，卸载重装延续当月额度）'
      : '单向加盐 HMAC 硬件摘要 + 系统钥匙串绑定（不存储硬件明文，卸载重装延续当月额度）'
    : '本机匿名随机标识绑定（免注册，不采集个人身份信息）';

  const protectionDetailEn = hasHw
    ? hasToken
      ? 'one-way salted HMAC hardware digest + OS Keychain token (raw hardware ID never leaves memory; quota persists across reinstalls)'
      : 'one-way salted HMAC hardware digest + OS Keychain anchor (raw hardware ID never stored; quota persists across reinstalls)'
    : 'local anonymous device identifier (no sign-up or personal data collected)';

  const anchorSummaryLine = isEn
    ? `Anonymized Device ID: ${maskedAnchorId} · Protected via ${protectionDetailEn}.`
    : `脱敏设备标识：${maskedAnchorId} · 采用${protectionDetailZh}。`;

  const resetRuleLine = isEn
    ? `Quota & Reset Rule: ${cleanQuota.monthlyLimit}/month (${cleanQuota.dailyLimit}/day anti-abuse cap), auto-resets at 00:00 (UTC+8) on the 1st of each month by authoritative server clock (next reset: ${nextResetUtc8Text}; connection pings & failed calls deduct 0).`
    : `额度与重置规则：每月 ${cleanQuota.monthlyLimit} 次（单日防刷上限 ${cleanQuota.dailyLimit} 次），以服务端东八区每月 1 日 00:00 权威时间为准自动重置（下次重置：${nextResetUtc8Text}；改本机时间无效，测试连接与异常请求零扣减）。`;

  const zeroLogAndByokLine = isEn
    ? 'Zero-Log & Direct BYOK: Official relay streams in memory with zero prompt logs; switching to your own API Key connects directly to your provider without touching our servers.'
    : '零日志与直连隔离：官方中转仅在内存流式转发、零提示词文本落盘；切至「自带 Key」后请求直连模型平台，不经我方服务器。';

  return {
    maskedAnchorId,
    dailyQuotaBadge,
    nextResetUtc8Text,
    anchorSummaryLine,
    resetRuleLine,
    zeroLogAndByokLine,
  };
}
