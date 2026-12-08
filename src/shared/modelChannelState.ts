import {
  DEFAULT_DEEPSEEK_MODEL,
  resolveActiveEndpoint,
  sanitizeRelayQuotaSnapshot,
} from './promptService.ts';
import type {
  AppLocale,
  ConnectionTestResult,
  ModelProviderMode,
  ModelSettings,
  RelayQuotaSnapshot,
} from './types.ts';

export const MODEL_PROVIDER_ORDER: readonly ModelProviderMode[] = [
  'official_relay',
  'deepseek',
  'custom',
] as const;

export const LOW_RELAY_QUOTA_WARN_THRESHOLD = 10;
export const LOW_RELAY_DAILY_WARN_THRESHOLD = 3;

export type ChannelHealthStatus =
  | 'active_ready'
  | 'active_warning'
  | 'standby_ready'
  | 'verifying'
  | 'unconfigured';

export type ToolbarHealthDotTone = 'green' | 'amber' | 'red';
export type CardHealthDotTone = 'green' | 'amber' | 'red' | 'gray';

export interface ModelDraftFields {
  relayBaseUrl: string;
  deepseekApiKey: string;
  customBaseUrl: string;
  customModelName: string;
  customApiKey: string;
}

export interface ChannelSnapshot {
  mode: ModelProviderMode;
  isActive: boolean;
  isInspecting: boolean;
  isComplete: boolean;
  isDraftComplete: boolean;
  isDirty: boolean;
  healthStatus: ChannelHealthStatus;
  cardDotTone: CardHealthDotTone;
  title: string;
  summaryText: string;
  toolbarLabel: string;
  badgeText: string;
  canQuickSwitch: boolean;
  lastError: string | null;
}

/**
 * 模型接口板块默认检视态：`null` 表示所有接口卡片默认全部收起。
 */
export const INITIAL_INSPECTING_CHANNEL_MODE: ModelProviderMode | null = null;

export interface ModelChannelViewState {
  activeMode: ModelProviderMode;
  inspectingMode: ModelProviderMode | null;
  toolbarDotTone: ToolbarHealthDotTone;
  toolbarLabel: string;
  toolbarStatusHint: string;
  channels: Record<ModelProviderMode, ChannelSnapshot>;
  orderedChannels: ChannelSnapshot[];
}

export function createModelDraftFromSettings(
  settings: ModelSettings
): ModelDraftFields {
  return {
    relayBaseUrl: (settings.relayBaseUrl ?? '').trim(),
    deepseekApiKey: settings.deepseekApiKey ?? '',
    customBaseUrl: settings.customBaseUrl ?? '',
    customModelName: settings.customModelName ?? '',
    customApiKey: settings.customApiKey ?? '',
  };
}

export function updateModelDraftFields(
  draft: ModelDraftFields,
  patch: Partial<ModelDraftFields>
): ModelDraftFields {
  return {
    ...draft,
    ...patch,
  };
}

/**
 * 显式深链打开某张接口卡片（如从底栏「去配置」或耗尽引导跳入），绝不修改已生效的 settings.providerMode。
 */
export function inspectChannelCard(
  _currentInspecting: ModelProviderMode | null,
  targetMode: ModelProviderMode | null
): ModelProviderMode | null {
  return targetMode;
}

/**
 * 点击模型接口卡片头部时切换展开/收起（手风琴折叠态）：
 * - 若当前已展开该卡片，再次点击收起为 `null`；
 * - 若当前处于全收起或展开其他卡片，切换展开目标卡片；
 * - 全程纯检视态，绝不修改已生效的 `settings.providerMode`。
 */
export function toggleInspectChannelCard(
  currentInspecting: ModelProviderMode | null,
  targetMode: ModelProviderMode
): ModelProviderMode | null {
  return currentInspecting === targetMode ? null : targetMode;
}

export function applyDraftToChannelSettings(
  committed: ModelSettings,
  draft: ModelDraftFields,
  targetMode: ModelProviderMode
): ModelSettings {
  if (targetMode === 'official_relay') {
    const cleanRelay = draft.relayBaseUrl.trim();
    return {
      ...committed,
      providerMode: 'official_relay',
      relayBaseUrl: cleanRelay || undefined,
    };
  }
  if (targetMode === 'deepseek') {
    return {
      ...committed,
      providerMode: 'deepseek',
      deepseekApiKey: draft.deepseekApiKey.trim(),
    };
  }
  return {
    ...committed,
    providerMode: 'custom',
    customBaseUrl: draft.customBaseUrl.trim(),
    customModelName: draft.customModelName.trim(),
    customApiKey: draft.customApiKey.trim(),
  };
}

export function isChannelDraftDirty(
  draft: ModelDraftFields,
  committed: ModelSettings,
  mode: ModelProviderMode
): boolean {
  if (mode === 'official_relay') {
    return draft.relayBaseUrl.trim() !== (committed.relayBaseUrl ?? '').trim();
  }
  if (mode === 'deepseek') {
    return draft.deepseekApiKey.trim() !== committed.deepseekApiKey.trim();
  }
  return (
    draft.customBaseUrl.trim() !== committed.customBaseUrl.trim() ||
    draft.customModelName.trim() !== committed.customModelName.trim() ||
    draft.customApiKey.trim() !== committed.customApiKey.trim()
  );
}

export function revertChannelDraft(
  draft: ModelDraftFields,
  committed: ModelSettings,
  mode: ModelProviderMode
): ModelDraftFields {
  if (mode === 'official_relay') {
    return {
      ...draft,
      relayBaseUrl: (committed.relayBaseUrl ?? '').trim(),
    };
  }
  if (mode === 'deepseek') {
    return {
      ...draft,
      deepseekApiKey: committed.deepseekApiKey ?? '',
    };
  }
  return {
    ...draft,
    customBaseUrl: committed.customBaseUrl ?? '',
    customModelName: committed.customModelName ?? '',
    customApiKey: committed.customApiKey ?? '',
  };
}

export function maskApiKeySummary(rawKey: string, locale: AppLocale): string {
  const trimmed = (rawKey || '').trim();
  if (!trimmed) {
    return locale === 'en' ? 'No API key' : '未填写密钥';
  }
  if (trimmed.length <= 4) {
    return '••••';
  }
  const tail = trimmed.slice(-4);
  if (trimmed.startsWith('sk-') && trimmed.length >= 8) {
    return `sk-****${tail}`;
  }
  return `****${tail}`;
}

export function extractHostSummary(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.host;
  } catch {
    return trimmed.replace(/^https?:\/\//i, '').split('/')[0] || '';
  }
}

export function isRelayQuotaExhausted(quota?: RelayQuotaSnapshot | null): boolean {
  const clean = sanitizeRelayQuotaSnapshot(quota);
  return (
    Boolean(clean.circuitOpen) ||
    clean.monthlyRemaining <= 0 ||
    clean.dailyRemaining <= 0
  );
}

export function isRelayQuotaLowWarning(
  quota?: RelayQuotaSnapshot | null
): boolean {
  const clean = sanitizeRelayQuotaSnapshot(quota);
  if (isRelayQuotaExhausted(clean)) return false;
  return (
    clean.monthlyRemaining <= LOW_RELAY_QUOTA_WARN_THRESHOLD ||
    clean.dailyRemaining <= LOW_RELAY_DAILY_WARN_THRESHOLD
  );
}

export function getChannelTitle(
  mode: ModelProviderMode,
  locale: AppLocale
): string {
  const isEn = locale === 'en';
  if (mode === 'official_relay') {
    return isEn ? 'Official Free Relay' : '官方免费通道';
  }
  if (mode === 'deepseek') {
    return isEn ? 'BYOK DeepSeek' : '自带 DeepSeek';
  }
  return isEn ? 'Custom OpenAI API' : '自定义兼容接口';
}

export function deriveModelChannelViewState(params: {
  committedSettings: ModelSettings;
  draft: ModelDraftFields;
  inspectingMode: ModelProviderMode | null;
  relayQuota?: RelayQuotaSnapshot | null;
  clientId?: string;
  verifyingMode?: ModelProviderMode | null;
  lastErrorByMode?: Partial<Record<ModelProviderMode, string | null>>;
  locale: AppLocale;
}): ModelChannelViewState {
  const {
    committedSettings,
    draft,
    inspectingMode,
    relayQuota,
    clientId,
    verifyingMode = null,
    lastErrorByMode = {},
    locale,
  } = params;
  const isEn = locale === 'en';
  const cleanQuota = sanitizeRelayQuotaSnapshot(relayQuota);
  const relayExhausted = isRelayQuotaExhausted(cleanQuota);
  const relayLow = isRelayQuotaLowWarning(cleanQuota);

  const buildOne = (mode: ModelProviderMode): ChannelSnapshot => {
    const isActive = committedSettings.providerMode === mode;
    const isInspecting = inspectingMode === mode;
    const committedForMode: ModelSettings = {
      ...committedSettings,
      providerMode: mode,
    };
    const draftForMode = applyDraftToChannelSettings(
      committedSettings,
      draft,
      mode
    );
    const epCommitted = resolveActiveEndpoint(committedForMode, clientId);
    const epDraft = resolveActiveEndpoint(draftForMode, clientId);
    const isComplete = epCommitted.isComplete;
    const isDraftComplete = epDraft.isComplete;
    const isDirty = isChannelDraftDirty(draft, committedSettings, mode);
    const lastError = (lastErrorByMode[mode] ?? null) || null;
    const title = getChannelTitle(mode, locale);

    let healthStatus: ChannelHealthStatus;
    let cardDotTone: CardHealthDotTone;
    let badgeText: string;

    if (verifyingMode === mode) {
      healthStatus = 'verifying';
      cardDotTone = 'amber';
      badgeText = isEn ? 'Verifying…' : '验证中…';
    } else if (!isComplete) {
      healthStatus = 'unconfigured';
      cardDotTone = isActive ? 'red' : 'gray';
      badgeText = isActive
        ? isEn
          ? 'Active · Needs Setup'
          : '当前在用 · 待补全'
        : isEn
          ? 'Not Configured'
          : '未配置';
    } else if (mode === 'official_relay' && relayExhausted) {
      healthStatus = 'active_warning';
      cardDotTone = 'red';
      badgeText = isActive
        ? isEn
          ? 'Active · Quota Full'
          : '当前在用 · 额度已满'
        : isEn
          ? 'Quota Full'
          : '额度已满';
    } else if (lastError) {
      healthStatus = isActive ? 'active_warning' : 'standby_ready';
      cardDotTone = isActive ? 'red' : 'amber';
      badgeText = isActive
        ? isEn
          ? 'Active · Check Failed'
          : '当前在用 · 连接异常'
        : isEn
          ? 'Verify Failed'
          : '上次验证失败';
    } else if (isActive) {
      if (mode === 'official_relay' && relayLow) {
        healthStatus = 'active_warning';
        cardDotTone = 'amber';
        badgeText = isEn ? '✓ Active · Low Quota' : '✓ 当前在用 · 余额偏低';
      } else {
        healthStatus = 'active_ready';
        cardDotTone = 'green';
        badgeText = isEn ? '✓ Active' : '✓ 当前在用';
      }
    } else {
      healthStatus = 'standby_ready';
      cardDotTone = mode === 'official_relay' && relayLow ? 'amber' : 'green';
      badgeText = isEn ? 'Standby Ready' : '已就绪';
    }

    let summaryText: string;
    let toolbarLabel: string;
    if (mode === 'official_relay') {
      if (!isComplete) {
        summaryText = isEn
          ? 'Gateway URL not set'
          : '需配置中转网关或切换自带 Key';
      } else if (cleanQuota.circuitOpen) {
        summaryText = isEn
          ? 'Free pool reached monthly cap'
          : '公共体验池本月已满';
      } else if (cleanQuota.dailyRemaining <= 0 && cleanQuota.monthlyRemaining > 0) {
        summaryText = isEn
          ? `Daily limit used · ${cleanQuota.monthlyRemaining}/${cleanQuota.monthlyLimit} monthly`
          : `今日额度已满 · 本月余 ${cleanQuota.monthlyRemaining}/${cleanQuota.monthlyLimit}`;
      } else {
        summaryText = isEn
          ? `${cleanQuota.monthlyRemaining}/${cleanQuota.monthlyLimit} free left this month`
          : `本月剩余 ${cleanQuota.monthlyRemaining}/${cleanQuota.monthlyLimit} 次 · 免注册`;
      }
      toolbarLabel = isComplete
        ? isEn
          ? `Free · ${cleanQuota.monthlyRemaining}/${cleanQuota.monthlyLimit}`
          : `官方免费 · ${cleanQuota.monthlyRemaining}/${cleanQuota.monthlyLimit}`
        : isEn
          ? 'Free · Setup'
          : '官方免费 · 待配';
    } else if (mode === 'deepseek') {
      const masked = maskApiKeySummary(committedSettings.deepseekApiKey, locale);
      summaryText = isComplete
        ? `${DEFAULT_DEEPSEEK_MODEL} · ${masked}`
        : isEn
          ? 'Paste sk-... key for unlimited direct access'
          : '填入 sk-... 密钥即可直连无限使用';
      toolbarLabel = isComplete
        ? 'DeepSeek'
        : isEn
          ? 'DeepSeek · No Key'
          : 'DeepSeek · 未配';
    } else {
      const modelId = committedSettings.customModelName.trim();
      const host = extractHostSummary(committedSettings.customBaseUrl);
      const masked = maskApiKeySummary(committedSettings.customApiKey, locale);
      summaryText = isComplete
        ? [modelId, host, masked].filter(Boolean).join(' · ')
        : isEn
          ? 'Set Base URL, Model ID & API Key'
          : '填写 Base URL、Model ID 与密钥';
      toolbarLabel = isComplete
        ? modelId || (isEn ? 'Custom API' : '自定义接口')
        : isEn
          ? 'Custom · Setup'
          : '自定义 · 未配';
    }

    const canQuickSwitch =
      !isActive &&
      isComplete &&
      !(mode === 'official_relay' && relayExhausted) &&
      verifyingMode !== mode;

    return {
      mode,
      isActive,
      isInspecting,
      isComplete,
      isDraftComplete,
      isDirty,
      healthStatus,
      cardDotTone,
      title,
      summaryText,
      toolbarLabel,
      badgeText,
      canQuickSwitch,
      lastError,
    };
  };

  const officialSnap = buildOne('official_relay');
  const deepseekSnap = buildOne('deepseek');
  const customSnap = buildOne('custom');

  const channels: Record<ModelProviderMode, ChannelSnapshot> = {
    official_relay: officialSnap,
    deepseek: deepseekSnap,
    custom: customSnap,
  };

  const activeSnap = channels[committedSettings.providerMode];
  const toolbarDotTone: ToolbarHealthDotTone =
    activeSnap.cardDotTone === 'green'
      ? 'green'
      : activeSnap.cardDotTone === 'amber'
        ? 'amber'
        : 'red';

  const toolbarStatusHint =
    toolbarDotTone === 'green'
      ? isEn
        ? `${activeSnap.title} is active (click to switch)`
        : `当前在用：${activeSnap.title}（点击速切通道）`
      : toolbarDotTone === 'amber'
        ? isEn
          ? `${activeSnap.title} (${activeSnap.badgeText}) — click to switch`
          : `${activeSnap.title}（${activeSnap.badgeText}，点击可切换）`
        : isEn
          ? `${activeSnap.title} needs attention — click to switch or configure`
          : `${activeSnap.title}暂不可用（点击切换或补全配置）`;

  return {
    activeMode: committedSettings.providerMode,
    inspectingMode,
    toolbarDotTone,
    toolbarLabel: activeSnap.toolbarLabel,
    toolbarStatusHint,
    channels,
    orderedChannels: MODEL_PROVIDER_ORDER.map((m) => channels[m]),
  };
}

export type QuickSwitchDecision =
  | {
      kind: 'blocked_generating';
      committedSettings: ModelSettings;
      message: string;
    }
  | {
      kind: 'noop_already_active';
      committedSettings: ModelSettings;
    }
  | {
      kind: 'redirect_to_settings';
      committedSettings: ModelSettings;
      inspectMode: ModelProviderMode;
    }
  | {
      kind: 'switched';
      committedSettings: ModelSettings;
      toastMessage: string;
    };

export function attemptQuickSwitchChannel(params: {
  targetMode: ModelProviderMode;
  committedSettings: ModelSettings;
  relayQuota?: RelayQuotaSnapshot | null;
  clientId?: string;
  isGenerating: boolean;
  locale: AppLocale;
  magicShortcutLabel?: string;
}): QuickSwitchDecision {
  const {
    targetMode,
    committedSettings,
    relayQuota,
    clientId,
    isGenerating,
    locale,
    magicShortcutLabel = '⌥E',
  } = params;
  const isEn = locale === 'en';

  if (isGenerating) {
    return {
      kind: 'blocked_generating',
      committedSettings,
      message: isEn
        ? 'Wait for the current optimization stream to finish before switching APIs.'
        : '当前正在生成中，请待本轮输出结束后再切换接口。',
    };
  }

  if (targetMode === committedSettings.providerMode) {
    return {
      kind: 'noop_already_active',
      committedSettings,
    };
  }

  const candidate: ModelSettings = {
    ...committedSettings,
    providerMode: targetMode,
  };
  const ep = resolveActiveEndpoint(candidate, clientId);
  const relayBlocked =
    targetMode === 'official_relay' && isRelayQuotaExhausted(relayQuota);

  if (!ep.isComplete || relayBlocked) {
    return {
      kind: 'redirect_to_settings',
      committedSettings,
      inspectMode: targetMode,
    };
  }

  const targetTitle =
    targetMode === 'custom'
      ? candidate.customModelName.trim() || getChannelTitle(targetMode, locale)
      : getChannelTitle(targetMode, locale);

  const toastMessage = isEn
    ? `✓ Switched to ${targetTitle} (applies to panel & ${magicShortcutLabel})`
    : `✓ 已切换至「${targetTitle}」（面板与 ${magicShortcutLabel} 同步生效）`;

  return {
    kind: 'switched',
    committedSettings: candidate,
    toastMessage,
  };
}

export type VerifyAndCommitOutcome =
  | {
      committed: false;
      reason: 'blocked_generating' | 'incomplete_draft' | 'verify_failed_rollback';
      nextCommittedSettings: ModelSettings;
      message: string;
    }
  | {
      committed: true;
      nextCommittedSettings: ModelSettings;
      toastMessage: string;
    };

/**
 * 验证并提交目标通道：
 * - 若测试失败且未显式强制跳过，严格执行「失败回滚锁」：保持原已生效通道不变，不把线上请求切到坏接口；
 * - 若测试成功（或用户点击次级「强制设为在用」），才将草稿写入 committedSettings 并切换 providerMode。
 */
export function resolveVerifyAndCommitChannel(params: {
  targetMode: ModelProviderMode;
  committedSettings: ModelSettings;
  draft: ModelDraftFields;
  testResult: ConnectionTestResult | null;
  forceSkipVerify?: boolean;
  clientId?: string;
  isGenerating: boolean;
  locale: AppLocale;
  magicShortcutLabel?: string;
}): VerifyAndCommitOutcome {
  const {
    targetMode,
    committedSettings,
    draft,
    testResult,
    forceSkipVerify = false,
    clientId,
    isGenerating,
    locale,
    magicShortcutLabel = '⌥E',
  } = params;
  const isEn = locale === 'en';

  if (isGenerating) {
    return {
      committed: false,
      reason: 'blocked_generating',
      nextCommittedSettings: committedSettings,
      message: isEn
        ? 'Wait for the current optimization stream to finish before changing APIs.'
        : '当前正在生成中，请待本轮输出结束后再变更接口。',
    };
  }

  const candidate = applyDraftToChannelSettings(
    committedSettings,
    draft,
    targetMode
  );
  const ep = resolveActiveEndpoint(candidate, clientId);
  if (!ep.isComplete) {
    return {
      committed: false,
      reason: 'incomplete_draft',
      nextCommittedSettings: committedSettings,
      message:
        targetMode === 'custom'
          ? isEn
            ? 'Please fill in Base URL, Model ID, and API Key first.'
            : '请先完整填写自定义接口的 Base URL、Model ID 与 API Key。'
          : targetMode === 'deepseek'
            ? isEn
              ? 'Please enter your DeepSeek API Key first.'
              : '请先填写 DeepSeek API Key。'
            : isEn
              ? 'Enter a valid https:// relay gateway URL, or leave empty to use the built-in free relay.'
              : '请填写以 https:// 开头的中转网关地址，或留空使用默认官方免费通道。',
    };
  }

  if (!forceSkipVerify && !testResult?.ok) {
    const prevTitle = getChannelTitle(committedSettings.providerMode, locale);
    const errDetail = testResult?.message
      ? ` (${testResult.message})`
      : '';
    return {
      committed: false,
      reason: 'verify_failed_rollback',
      nextCommittedSettings: committedSettings,
      message: isEn
        ? `Verification failed${errDetail}. Kept "${prevTitle}" as your active API.`
        : `连接验证未通过${errDetail}，已保留「${prevTitle}」继续作为当前生效接口。`,
    };
  }

  const targetTitle =
    targetMode === 'custom'
      ? candidate.customModelName.trim() || getChannelTitle(targetMode, locale)
      : getChannelTitle(targetMode, locale);

  return {
    committed: true,
    nextCommittedSettings: candidate,
    toastMessage: isEn
      ? `✓ Active API set to ${targetTitle} (synced with ${magicShortcutLabel})`
      : `✓ 已将「${targetTitle}」设为当前使用（与 ${magicShortcutLabel} 同步生效）`,
  };
}
