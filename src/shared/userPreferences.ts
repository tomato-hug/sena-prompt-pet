import {
  isValidPianoPieceId,
} from './repertoireCatalog.ts';
import type {
  AgentStatusEventPayload,
  AppLocale,
  AudioSettings,
  ClientProfileMirror,
  LoadedUserPreferences,
  MagicOptimizeSettings,
  MagicOptimizeStats,
  MagicThinkingSetting,
  OnboardingMilestone,
  OnboardingState,
  OnboardingStatus,
  PianoPieceId,
  ReleaseChannel,
  StarPromptAction,
  StarPromptRuntimeStatus,
  StarPromptState,
  StarPromptStatus,
  StoredUserPreferences,
  TriageMode,
  TypingToneMode,
} from './types.ts';

export const CURRENT_PREFS_SCHEMA_VERSION = 2;
export const USER_PREFS_LOCAL_KEY_V1 = 'sena_user_prefs_mirror_v1';
export const INSTALL_CLIENT_ID_LOCAL_KEY_V1 = 'sena_install_client_id_v1';

let cachedRuntimeInstallClientId = '';

export function isValidInstallClientId(raw?: string | null): boolean {
  if (typeof raw !== 'string') return false;
  return /^[a-zA-Z0-9_-]{16,128}$/.test(raw.trim());
}

export function generateAnonymousInstallClientId(): string {
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function ensureInstallClientId(preferred?: string | null): string {
  if (isValidInstallClientId(preferred)) {
    const clean = preferred!.trim();
    cachedRuntimeInstallClientId = clean;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(INSTALL_CLIENT_ID_LOCAL_KEY_V1, clean);
      } catch {
        // ignore storage quota errors
      }
    }
    return clean;
  }
  if (typeof localStorage !== 'undefined') {
    try {
      const stored = localStorage.getItem(INSTALL_CLIENT_ID_LOCAL_KEY_V1);
      if (isValidInstallClientId(stored)) {
        cachedRuntimeInstallClientId = stored!.trim();
        return cachedRuntimeInstallClientId;
      }
    } catch {
      // ignore storage read errors
    }
  }
  if (isValidInstallClientId(cachedRuntimeInstallClientId)) {
    return cachedRuntimeInstallClientId;
  }
  const generated = generateAnonymousInstallClientId();
  cachedRuntimeInstallClientId = generated;
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(INSTALL_CLIENT_ID_LOCAL_KEY_V1, generated);
    } catch {
      // ignore storage quota errors
    }
  }
  return generated;
}
export const AGENT_BRIDGE_PORT = 27431;
export const DEFAULT_MAGIC_SHORTCUT = 'Alt+E';
export const SENA_GITHUB_REPO_URL = 'https://github.com/tomato-hug/sena-prompt-pet';
export const STAR_PROMPT_PRIMARY_THRESHOLD = 10;
export const STAR_PROMPT_FALLBACK_THRESHOLD = 3;
export const STAR_PROMPT_SEVEN_DAYS_SECS = 7 * 24 * 60 * 60;
export const STAR_PROMPT_MAX_SHOWN_COUNT = 3;
export const STAR_PROMPT_MIN_IDLE_MS = 3000;
export const STAR_PROMPT_BUBBLE_AUTO_RETIRE_MS = 18000;

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = {
  enabled: true,
  typingSoundEnabled: true,
  streamSoundEnabled: false,
  typingToneMode: 'pebble',
  pianoPiece: 'fur_elise',
  typingVolume: 0.42,
  interactionVolume: 0.58,
};

export const DEFAULT_MAGIC_STATS: MagicOptimizeStats = {
  exposures: 0,
  triggered: 0,
  succeeded: 0,
  fallbackCopied: 0,
  undone: 0,
  autoMuted: 0,
};

export const DEFAULT_MAGIC_OPTIMIZE_SETTINGS: MagicOptimizeSettings = {
  enabled: true,
  consentGranted: false,
  idleThresholdSecs: 10,
  shortcut: DEFAULT_MAGIC_SHORTCUT,
  defaultRole: 'auto',
  thinkingMode: 'auto',
  triageMode: 'auto',
  stats: DEFAULT_MAGIC_STATS,
};

export const DEFAULT_ONBOARDING_STATE: OnboardingState = {
  status: 'pending',
  completedVersion: null,
  updatedAtMs: 0,
  keyVerifiedAtMs: 0,
  firstOptimizeAtMs: 0,
  lastReminderAtMs: 0,
};

/** 跳过引导且仍没配好模型时，启动时最多每 7 天自动重新打开一次。 */
export const ONBOARDING_REMINDER_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

export const DEFAULT_STAR_PROMPT_STATE: StarPromptState = {
  optimize_count: 0,
  first_launch_at: 0,
  state: 'pending',
  shown_count: 0,
  last_shown_at: 0,
};

export const DEFAULT_USER_PREFERENCES: StoredUserPreferences = {
  schemaVersion: CURRENT_PREFS_SCHEMA_VERSION,
  autoClearOnOpen: true,
  agentBridgeEnabled: true,
  autoPerchEnabled: true,
  audio: DEFAULT_AUDIO_SETTINGS,
  magicOptimize: DEFAULT_MAGIC_OPTIMIZE_SETTINGS,
  onboarding: DEFAULT_ONBOARDING_STATE,
  star_prompt: DEFAULT_STAR_PROMPT_STATE,
  releaseChannel: 'stable',
  installClientId: '',
  preferredRimRatios: {},
  clientProfile: null,
};

export function sanitizeAudioSettings(
  raw?: Partial<AudioSettings> | null
): AudioSettings {
  const clamp = (v: unknown, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v)
      ? Math.min(1, Math.max(0, v))
      : fallback;
  const mode: TypingToneMode =
    raw?.typingToneMode === 'piano' ||
    raw?.typingToneMode === 'music_box' ||
    raw?.typingToneMode === 'chord_flow'
      ? raw.typingToneMode
      : 'pebble';
  const piece: PianoPieceId = isValidPianoPieceId(raw?.pianoPiece)
    ? raw.pianoPiece
    : 'fur_elise';
  return {
    enabled:
      typeof raw?.enabled === 'boolean'
        ? raw.enabled
        : DEFAULT_AUDIO_SETTINGS.enabled,
    typingSoundEnabled:
      typeof raw?.typingSoundEnabled === 'boolean'
        ? raw.typingSoundEnabled
        : DEFAULT_AUDIO_SETTINGS.typingSoundEnabled,
    streamSoundEnabled:
      typeof raw?.streamSoundEnabled === 'boolean'
        ? raw.streamSoundEnabled
        : false,
    typingToneMode: mode,
    pianoPiece: piece,
    typingVolume: clamp(raw?.typingVolume, DEFAULT_AUDIO_SETTINGS.typingVolume),
    interactionVolume: clamp(
      raw?.interactionVolume,
      DEFAULT_AUDIO_SETTINGS.interactionVolume
    ),
  };
}

export function sanitizeMagicOptimizeSettings(
  raw?: Partial<MagicOptimizeSettings> | null
): MagicOptimizeSettings {
  const clampCount = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0
      ? Math.floor(v)
      : 0;
  const idleSecs =
    typeof raw?.idleThresholdSecs === 'number' &&
    Number.isFinite(raw.idleThresholdSecs)
      ? Math.min(30, Math.max(5, Math.round(raw.idleThresholdSecs)))
      : DEFAULT_MAGIC_OPTIMIZE_SETTINGS.idleThresholdSecs;
  const shortcut =
    typeof raw?.shortcut === 'string' && raw.shortcut.trim().length > 0
      ? raw.shortcut.trim()
      : DEFAULT_MAGIC_SHORTCUT;
  const defaultRole =
    typeof raw?.defaultRole === 'string' && raw.defaultRole.trim().length > 0
      ? raw.defaultRole.trim()
      : 'auto';
  const thinkingMode: MagicThinkingSetting =
    raw?.thinkingMode === 'direct' || raw?.thinkingMode === 'deep'
      ? raw.thinkingMode
      : 'auto';
  const triageMode: TriageMode =
    raw?.triageMode === 'on' || raw?.triageMode === 'off'
      ? raw.triageMode
      : 'auto';
  const rawStats = raw?.stats;
  return {
    enabled:
      typeof raw?.enabled === 'boolean'
        ? raw.enabled
        : DEFAULT_MAGIC_OPTIMIZE_SETTINGS.enabled,
    consentGranted:
      typeof raw?.consentGranted === 'boolean' ? raw.consentGranted : false,
    idleThresholdSecs: idleSecs,
    shortcut,
    defaultRole,
    thinkingMode,
    triageMode,
    stats: {
      exposures: clampCount(rawStats?.exposures),
      triggered: clampCount(rawStats?.triggered),
      succeeded: clampCount(rawStats?.succeeded),
      fallbackCopied: clampCount(rawStats?.fallbackCopied),
      undone: clampCount(rawStats?.undone),
      autoMuted: clampCount(rawStats?.autoMuted),
    },
  };
}

export function sanitizeOnboardingState(
  raw?: Partial<OnboardingState> | null
): OnboardingState {
  const status: OnboardingStatus =
    raw?.status === 'completed' || raw?.status === 'skipped'
      ? raw.status
      : 'pending';
  const completedVersion =
    typeof raw?.completedVersion === 'string' &&
    raw.completedVersion.trim().length > 0
      ? raw.completedVersion.trim()
      : null;
  return {
    status,
    completedVersion,
    updatedAtMs: clampTimestamp(raw?.updatedAtMs),
    keyVerifiedAtMs: clampTimestamp(raw?.keyVerifiedAtMs),
    firstOptimizeAtMs: clampTimestamp(raw?.firstOptimizeAtMs),
    lastReminderAtMs: clampTimestamp(raw?.lastReminderAtMs),
  };
}

function clampTimestamp(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0
    ? Math.floor(raw)
    : 0;
}

/** 激活 = 第一次 ⌥E/Alt+E 成功（原地写回或复制到剪贴板），或第一次在面板/引导里生成成功。 */
export function isOnboardingActivated(prefs: StoredUserPreferences): boolean {
  const stats = prefs.magicOptimize?.stats;
  const magicWins = (stats?.succeeded ?? 0) + (stats?.fallbackCopied ?? 0);
  return magicWins > 0 || (prefs.onboarding?.firstOptimizeAtMs ?? 0) > 0;
}

export type OnboardingChecklistItemId = 'model' | 'permission' | 'first_magic';

export interface OnboardingChecklistItem {
  id: OnboardingChecklistItemId;
  done: boolean;
}

/**
 * 设置页里的引导待办清单。授权一项只在 macOS 出现（Windows 不需要系统授权）。
 */
export function buildOnboardingChecklist(params: {
  prefs: StoredUserPreferences;
  hasModelConfig: boolean;
  isMac: boolean;
  accessibilityTrusted: boolean;
}): OnboardingChecklistItem[] {
  const { prefs, hasModelConfig, isMac, accessibilityTrusted } = params;
  const stats = prefs.magicOptimize?.stats;
  const usingOfficialRelay =
    prefs.clientProfile?.modelSettings?.providerMode === 'official_relay';
  const items: OnboardingChecklistItem[] = [
    {
      id: 'model',
      done:
        (usingOfficialRelay && hasModelConfig) ||
        (hasModelConfig && (prefs.onboarding?.keyVerifiedAtMs ?? 0) > 0),
    },
  ];
  if (isMac) {
    items.push({ id: 'permission', done: accessibilityTrusted });
  }
  items.push({
    id: 'first_magic',
    done: (stats?.succeeded ?? 0) + (stats?.fallbackCopied ?? 0) > 0,
  });
  return items;
}

export function sanitizePreferredRimRatios(
  raw?: Record<string, unknown> | null
): Record<string, number> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, number> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    const key = k.trim();
    if (!key || typeof v !== 'number' || !Number.isFinite(v)) continue;
    out[key] = Math.min(1, Math.max(0, v));
    count += 1;
    if (count >= 64) break;
  }
  return out;
}

export function hasConfiguredApiKey(
  profile?: ClientProfileMirror | null
): boolean {
  const ms = profile?.modelSettings;
  if (!ms) return false;
  return (
    Boolean(ms.deepseekApiKey && ms.deepseekApiKey.trim().length > 0) ||
    Boolean(ms.customApiKey && ms.customApiKey.trim().length > 0)
  );
}

export function hasReadyModelChannel(
  profile?: ClientProfileMirror | null,
  opts: { relayGatewayConfigured?: boolean } = {}
): boolean {
  const ms = profile?.modelSettings;
  if (!ms) return false;
  if (ms.providerMode === 'official_relay') {
    if (typeof opts.relayGatewayConfigured === 'boolean') {
      return opts.relayGatewayConfigured;
    }
    const envUrl =
      typeof import.meta !== 'undefined'
        ? (import.meta as unknown as { env?: Record<string, string> }).env
            ?.VITE_SENA_RELAY_URL
        : undefined;
    const candidate = (ms.relayBaseUrl || '').trim() || (envUrl || '').trim();
    return Boolean(candidate && /^https?:\/\//i.test(candidate));
  }
  return hasConfiguredApiKey(profile);
}

export function sanitizeUserPreferences(
  raw?: Partial<StoredUserPreferences> | null
): StoredUserPreferences {
  const wasLegacyV1 =
    Boolean(raw) &&
    (raw?.schemaVersion === undefined || Number(raw.schemaVersion) < 2);
  const clientProfile =
    raw?.clientProfile && typeof raw.clientProfile === 'object'
      ? raw.clientProfile
      : null;

  let onboarding = sanitizeOnboardingState(raw?.onboarding);
  if (
    wasLegacyV1 &&
    !raw?.onboarding &&
    hasConfiguredApiKey(clientProfile)
  ) {
    onboarding = {
      status: 'completed',
      completedVersion: '1.8.0',
      updatedAtMs: Date.now(),
    };
  }

  const rawAny = raw as Record<string, unknown> | null | undefined;
  const starPrompt = sanitizeStarPromptState(
    (raw?.star_prompt ??
      (rawAny?.starPrompt as Partial<StarPromptState> | undefined)) ??
      null
  );

  const releaseChannel: ReleaseChannel =
    raw?.releaseChannel === 'beta' ? 'beta' : 'stable';
  const installClientId = ensureInstallClientId(
    typeof raw?.installClientId === 'string' ? raw.installClientId : null
  );

  return {
    schemaVersion: CURRENT_PREFS_SCHEMA_VERSION,
    autoClearOnOpen:
      typeof raw?.autoClearOnOpen === 'boolean' ? raw.autoClearOnOpen : true,
    agentBridgeEnabled:
      typeof raw?.agentBridgeEnabled === 'boolean'
        ? raw.agentBridgeEnabled
        : true,
    autoPerchEnabled:
      typeof raw?.autoPerchEnabled === 'boolean' ? raw.autoPerchEnabled : true,
    circadianRestEnabled:
      typeof raw?.circadianRestEnabled === 'boolean'
        ? raw.circadianRestEnabled
        : true,
    audio: sanitizeAudioSettings(raw?.audio),
    magicOptimize: sanitizeMagicOptimizeSettings(raw?.magicOptimize),
    onboarding,
    star_prompt: starPrompt,
    releaseChannel,
    installClientId,
    preferredRimRatios: sanitizePreferredRimRatios(raw?.preferredRimRatios),
    clientProfile,
  };
}

/**
 * 启动时是否自动打开完整引导：
 * - 已激活、已完成、或已配好模型的用户：不打开；
 * - pending：打开；
 * - skipped 且仍没配好模型：距上次跳过/提醒满 7 天才再打开一次。
 * 用户主动触发时（没密钥就按 ⌥E 或点生成）的“填密钥”卡片不受此限制。
 */
export function shouldAutoOpenOnboarding(
  prefs: StoredUserPreferences,
  opts: { nowMs?: number; hasModelConfig?: boolean } = {}
): boolean {
  const hasByokKey = hasConfiguredApiKey(prefs.clientProfile);
  if (hasByokKey || isOnboardingActivated(prefs)) return false;
  const onboarding = prefs.onboarding ?? DEFAULT_ONBOARDING_STATE;
  const hasModelConfig =
    opts.hasModelConfig ?? hasReadyModelChannel(prefs.clientProfile);
  if (onboarding.status === 'pending') {
    const isOfficialRelay =
      (prefs.clientProfile?.modelSettings?.providerMode ?? 'official_relay') ===
      'official_relay';
    if (!isOfficialRelay && hasModelConfig) return false;
    return true;
  }
  if (onboarding.status !== 'skipped') return false;
  if (hasModelConfig) return false;
  const nowMs = opts.nowMs ?? Date.now();
  const lastNudge = Math.max(
    onboarding.updatedAtMs,
    onboarding.lastReminderAtMs ?? 0
  );
  return nowMs - lastNudge >= ONBOARDING_REMINDER_INTERVAL_MS;
}

export function redactPreferencesForLocalMirror(
  prefs: StoredUserPreferences
): StoredUserPreferences {
  const clean = sanitizeUserPreferences(prefs);
  if (clean.clientProfile?.modelSettings) {
    clean.clientProfile = {
      ...clean.clientProfile,
      modelSettings: {
        ...clean.clientProfile.modelSettings,
        deepseekApiKey: '',
        customApiKey: '',
      },
    };
  }
  return clean;
}

export function buildAgentHookSnippet(locale: AppLocale): string {
  const doneMsg = locale === 'en' ? 'Task complete!' : '任务已完成！';
  const waitMsg =
    locale === 'en' ? 'Waiting for confirmation~' : '等待你的确认～';
  const binPath =
    '$HOME/Applications/SenaPromptPet.app/Contents/MacOS/sena-prompt-pet';
  return [
    `# Claude Code (~/.claude/settings.json hooks) & Codex CLI (127.0.0.1:${AGENT_BRIDGE_PORT}/agent-event)`,
    `# 1) Stop / Done:`,
    `"${binPath}" --notify done "${doneMsg}" --agent Claude`,
    `# 2) Notification / Waiting:`,
    `"${binPath}" --notify waiting "${waitMsg}" --agent Claude`,
  ].join('\n');
}

export function formatAgentStatusBubble(
  payload: AgentStatusEventPayload,
  locale: AppLocale
): string | undefined {
  if (payload.status === 'idle') return undefined;
  const custom = payload.message?.trim();
  const who = payload.agent?.trim();
  if (custom) {
    return who ? `✦ ${who}：${custom}` : `✦ ${custom}`;
  }
  const tag = who || 'AI';
  if (locale === 'en') {
    switch (payload.status) {
      case 'thinking':
        return `✦ ${tag} is working…`;
      case 'waiting':
        return `✦ ${tag} awaits confirmation~`;
      case 'done':
        return `✦ ${tag} task complete!`;
      case 'error':
        return `✦ ${tag} hit an error~`;
    }
  }
  switch (payload.status) {
    case 'thinking':
      return `✦ ${tag} 正在思考执行…`;
    case 'waiting':
      return `✦ ${tag} 等待你的确认～`;
    case 'done':
      return `✦ ${tag} 任务已完成！`;
    case 'error':
      return `✦ ${tag} 执行遇到问题～`;
  }
}

export interface OpenSessionResetDecision {
  shouldClear: boolean;
  savedDraft: string | null;
}

export function computeOpenSessionReset(params: {
  focusSignal: number;
  autoClearOnOpen: boolean;
  isGenerating: boolean;
  rawInput: string;
  copied: boolean;
}): OpenSessionResetDecision {
  if (params.focusSignal <= 0 || !params.autoClearOnOpen || params.isGenerating) {
    return { shouldClear: false, savedDraft: null };
  }
  const trimmed = params.rawInput.trim();
  const savedDraft = trimmed.length > 0 && !params.copied ? params.rawInput : null;
  return { shouldClear: true, savedDraft };
}

export function loadLocalUserPrefsMirror(): StoredUserPreferences {
  if (typeof localStorage === 'undefined') return DEFAULT_USER_PREFERENCES;
  try {
    const raw = localStorage.getItem(USER_PREFS_LOCAL_KEY_V1);
    if (!raw) return DEFAULT_USER_PREFERENCES;
    return sanitizeUserPreferences(JSON.parse(raw));
  } catch {
    return DEFAULT_USER_PREFERENCES;
  }
}

export function saveLocalUserPrefsMirror(prefs: StoredUserPreferences): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      USER_PREFS_LOCAL_KEY_V1,
      JSON.stringify(redactPreferencesForLocalMirror(prefs))
    );
  } catch {
    // ignore storage quota errors
  }
}

function inTauri(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as unknown as Record<string, unknown>).__TAURI_INTERNALS__)
  );
}

export async function hydrateOrMigrateNativePreferences(
  seedProfile: ClientProfileMirror
): Promise<LoadedUserPreferences> {
  const local = loadLocalUserPrefsMirror();
  if (!inTauri()) {
    return { existsOnDisk: false, preferences: local };
  }
  const { invoke } = await import('@tauri-apps/api/core');
  const loaded = await invoke<LoadedUserPreferences>('get_user_preferences');
  if (loaded.existsOnDisk) {
    const clean = sanitizeUserPreferences(loaded.preferences);
    saveLocalUserPrefsMirror(clean);
    return { existsOnDisk: true, preferences: clean };
  }

  const seedHasKey = hasConfiguredApiKey(seedProfile);
  const initial: StoredUserPreferences = sanitizeUserPreferences({
    schemaVersion: CURRENT_PREFS_SCHEMA_VERSION,
    autoClearOnOpen: local.autoClearOnOpen,
    agentBridgeEnabled: local.agentBridgeEnabled,
    autoPerchEnabled: local.autoPerchEnabled ?? true,
    audio: local.audio,
    magicOptimize: local.magicOptimize,
    onboarding: seedHasKey
      ? {
          status: 'completed',
          completedVersion: '1.8.0',
          updatedAtMs: Date.now(),
        }
      : local.onboarding,
    star_prompt: local.star_prompt ?? DEFAULT_STAR_PROMPT_STATE,
    releaseChannel: local.releaseChannel ?? 'stable',
    clientProfile: seedProfile,
  });
  const saved = await invoke<StoredUserPreferences>('save_user_preferences', {
    preferences: initial,
  });
  const cleanSaved = sanitizeUserPreferences(saved);
  saveLocalUserPrefsMirror(cleanSaved);
  return { existsOnDisk: true, preferences: cleanSaved };
}

export async function persistNativePreferences(
  prefs: StoredUserPreferences
): Promise<StoredUserPreferences> {
  const clean = sanitizeUserPreferences(prefs);
  saveLocalUserPrefsMirror(clean);
  if (!inTauri()) return clean;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const saved = await invoke<StoredUserPreferences>('save_user_preferences', {
      preferences: clean,
    });
    return sanitizeUserPreferences(saved);
  } catch {
    return clean;
  }
}

export async function updateNativeOnboardingStatus(
  status: OnboardingStatus,
  currentPrefs: StoredUserPreferences
): Promise<OnboardingState> {
  const fallback: OnboardingState = {
    ...sanitizeOnboardingState(currentPrefs.onboarding),
    status,
    completedVersion: status === 'pending' ? null : '1.8.0',
    updatedAtMs: Date.now(),
  };
  const nextLocal: StoredUserPreferences = {
    ...currentPrefs,
    onboarding: fallback,
  };
  saveLocalUserPrefsMirror(nextLocal);
  if (!inTauri()) return fallback;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const saved = await invoke<OnboardingState>('set_onboarding_status', {
      status,
    });
    return sanitizeOnboardingState(saved);
  } catch {
    return fallback;
  }
}

export function applyOnboardingMilestone(
  current: OnboardingState | undefined,
  milestone: OnboardingMilestone,
  nowMs: number
): OnboardingState {
  const next = sanitizeOnboardingState(current);
  if (milestone === 'key_verified') {
    if (!next.keyVerifiedAtMs) next.keyVerifiedAtMs = nowMs;
  } else if (milestone === 'first_optimize') {
    if (!next.firstOptimizeAtMs) next.firstOptimizeAtMs = nowMs;
  } else {
    next.lastReminderAtMs = nowMs;
  }
  return next;
}

/** 记一个引导里程碑。只写本机偏好文件，不上传。 */
export async function markNativeOnboardingMilestone(
  milestone: OnboardingMilestone,
  currentPrefs: StoredUserPreferences
): Promise<OnboardingState> {
  const fallback = applyOnboardingMilestone(
    currentPrefs.onboarding,
    milestone,
    Date.now()
  );
  saveLocalUserPrefsMirror({ ...currentPrefs, onboarding: fallback });
  if (!inTauri()) return fallback;
  const { invoke } = await import('@tauri-apps/api/core');
  const saved = await invoke<OnboardingState>('mark_onboarding_milestone', {
    milestone,
  });
  return sanitizeOnboardingState(saved);
}

export type InteractionSfxName =
  | 'magic_suggest'
  | 'star_shrink'
  | 'star_bloom'
  | 'fox_peek'
  | 'fox_retreat'
  | 'fox_antic'
  | 'pet_pat'
  | 'pet_lift'
  | 'pet_land'
  | 'pet_poke'
  | 'pet_tail'
  | 'pet_dizzy'
  | 'pet_combo'
  | 'bubble_pop'
  | 'panel_open'
  | 'optimize_done'
  | 'prompt_copied'
  | 'typing_key_local';

let webCelestaCtx: AudioContext | null = null;

function playWebCelestaFallback(cue: InteractionSfxName): void {
  if (typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  const prefs = loadLocalUserPrefsMirror();
  if (!prefs.audio.enabled || prefs.audio.interactionVolume <= 0.01) return;

  const seqMap: Partial<Record<InteractionSfxName, Array<[number, number, number]>>> = {
    // [delaySec, midiNote, gainScale]
    star_shrink: [
      [0.0, 84, 0.42],
      [0.048, 81, 0.38],
      [0.100, 79, 0.35],
      [0.156, 76, 0.32],
      [0.455, 72, 0.30],
    ],
    star_bloom: [
      [0.0, 72, 0.34],
      [0.042, 76, 0.38],
      [0.086, 79, 0.42],
      [0.132, 81, 0.45],
      [0.182, 84, 0.50],
    ],
    fox_peek: [
      [0.0, 81, 0.22],
      [0.038, 84, 0.25],
    ],
    fox_retreat: [
      [0.0, 81, 0.18],
      [0.044, 76, 0.15],
    ],
    fox_antic: [[0.0, 79, 0.17]],
  };

  const notes = seqMap[cue];
  if (!notes) return;

  try {
    if (!webCelestaCtx) webCelestaCtx = new AudioCtx();
    if (webCelestaCtx.state === 'suspended') {
      void webCelestaCtx.resume().catch(() => {});
    }
    const baseNow = webCelestaCtx.currentTime;
    const masterVol = Math.min(0.85, prefs.audio.interactionVolume);
    for (const [delay, midi, scale] of notes) {
      const freq = 440 * Math.pow(2, (midi - 69) / 12);
      const t0 = baseNow + delay;
      const osc = webCelestaCtx.createOscillator();
      const overtone = webCelestaCtx.createOscillator();
      const gain = webCelestaCtx.createGain();
      const overGain = webCelestaCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      overtone.type = 'triangle';
      overtone.frequency.setValueAtTime(freq * 2.0, t0);

      const peak = Math.max(0.001, masterVol * scale * 0.28);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.34);

      overGain.gain.setValueAtTime(0.0001, t0);
      overGain.gain.exponentialRampToValueAtTime(peak * 0.22, t0 + 0.005);
      overGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);

      osc.connect(gain);
      gain.connect(webCelestaCtx.destination);
      overtone.connect(overGain);
      overGain.connect(webCelestaCtx.destination);

      osc.start(t0);
      osc.stop(t0 + 0.36);
      overtone.start(t0);
      overtone.stop(t0 + 0.14);
    }
  } catch {
    // ignore browser autoplay policy errors
  }
}

export function triggerInteractionSfx(cue: InteractionSfxName): void {
  if (!inTauri()) {
    playWebCelestaFallback(cue);
    return;
  }
  void import('@tauri-apps/api/core')
    .then(({ invoke }) => invoke('play_interaction_sfx', { cue }))
    .catch(() => {});
}

export function triggerTypingModePreview(
  mode: TypingToneMode,
  pianoPiece?: PianoPieceId
): void {
  if (!inTauri()) return;
  void import('@tauri-apps/api/core')
    .then(({ invoke }) =>
      invoke('preview_typing_tone_mode', {
        mode,
        pianoPiece: pianoPiece ?? null,
      })
    )
    .catch(() => {});
}

/**
 * 应用内 Star 引导本地配置清洗：旧配置升级后 `optimize_count` 严格从 0 开始，绝不回填历史统计防误触发。
 */
export function sanitizeStarPromptState(
  raw?: Partial<StarPromptState> | Record<string, unknown> | null
): StarPromptState {
  const r = (raw ?? {}) as Record<string, unknown>;
  const optimizeCount = clampTimestamp(r.optimize_count ?? r.optimizeCount);
  const firstLaunchAt = clampTimestamp(r.first_launch_at ?? r.firstLaunchAt);
  const shownCount = clampTimestamp(r.shown_count ?? r.shownCount);
  const lastShownAt = clampTimestamp(r.last_shown_at ?? r.lastShownAt);
  const rawState = r.state;
  let state: StarPromptStatus =
    rawState === 'done' || rawState === 'dismissed_forever'
      ? rawState
      : 'pending';
  if (state === 'pending' && shownCount >= STAR_PROMPT_MAX_SHOWN_COUNT) {
    state = 'dismissed_forever';
  }
  return {
    optimize_count: optimizeCount,
    first_launch_at: firstLaunchAt,
    state,
    shown_count: shownCount,
    last_shown_at: lastShownAt,
  };
}

function starStatusRank(status: StarPromptStatus): number {
  if (status === 'done') return 2;
  if (status === 'dismissed_forever') return 1;
  return 0;
}

export function mergeStarPromptMonotonic(
  current?: StarPromptState | null,
  incoming?: StarPromptState | null
): StarPromptState {
  const a = sanitizeStarPromptState(current);
  const b = sanitizeStarPromptState(incoming);
  let state =
    starStatusRank(a.state) >= starStatusRank(b.state) ? a.state : b.state;
  const shownCount = Math.max(a.shown_count, b.shown_count);
  if (state === 'pending' && shownCount >= STAR_PROMPT_MAX_SHOWN_COUNT) {
    state = 'dismissed_forever';
  }
  const firstLaunchAt =
    a.first_launch_at > 0 && b.first_launch_at > 0
      ? Math.min(a.first_launch_at, b.first_launch_at)
      : Math.max(a.first_launch_at, b.first_launch_at);
  return {
    optimize_count: Math.max(a.optimize_count, b.optimize_count),
    first_launch_at: firstLaunchAt,
    state,
    shown_count: shownCount,
    last_shown_at: Math.max(a.last_shown_at, b.last_shown_at),
  };
}

export function canTriggerStarPrompt(
  raw: StarPromptState | undefined | null,
  nowSecs: number
): boolean {
  const s = sanitizeStarPromptState(raw);
  if (s.state !== 'pending' || s.shown_count >= STAR_PROMPT_MAX_SHOWN_COUNT) {
    return false;
  }
  if (
    s.last_shown_at > 0 &&
    nowSecs - s.last_shown_at < STAR_PROMPT_SEVEN_DAYS_SECS
  ) {
    return false;
  }
  const primaryMet = s.optimize_count >= STAR_PROMPT_PRIMARY_THRESHOLD;
  const fallbackMet =
    s.first_launch_at > 0 &&
    nowSecs - s.first_launch_at >= STAR_PROMPT_SEVEN_DAYS_SECS &&
    s.optimize_count >= STAR_PROMPT_FALLBACK_THRESHOLD;
  return primaryMet || fallbackMet;
}

export function shouldRenderStarPromptSurface(params: {
  starPrompt?: StarPromptState | null;
  sessionActive: boolean;
  nowSecs: number;
  idleMs: number;
  isBusy: boolean;
}): boolean {
  const { starPrompt, sessionActive, nowSecs, idleMs, isBusy } = params;
  if (isBusy) return false;
  const clean = sanitizeStarPromptState(starPrompt);
  if (clean.state !== 'pending') return false;
  // 已锁存展示中的会话气泡在用户移动鼠标靠近点击时绝不因 idleMs 重置而闪退消失
  if (sessionActive) return true;
  if (idleMs < STAR_PROMPT_MIN_IDLE_MS) return false;
  return canTriggerStarPrompt(clean, nowSecs);
}

export function recordStarOptimizeSuccessLocal(
  current: StarPromptState | undefined | null,
  nowSecs: number
): StarPromptState {
  const next = sanitizeStarPromptState(current);
  if (next.first_launch_at <= 0 && nowSecs > 0) {
    next.first_launch_at = Math.floor(nowSecs);
  }
  next.optimize_count += 1;
  return next;
}

export function recordStarPromptShownLocal(
  current: StarPromptState | undefined | null,
  nowSecs: number
): StarPromptState {
  const next = sanitizeStarPromptState(current);
  if (next.first_launch_at <= 0 && nowSecs > 0) {
    next.first_launch_at = Math.floor(nowSecs);
  }
  if (next.state !== 'pending') return next;
  next.shown_count += 1;
  if (nowSecs > 0) {
    next.last_shown_at = Math.floor(nowSecs);
  }
  if (next.shown_count >= STAR_PROMPT_MAX_SHOWN_COUNT) {
    next.state = 'dismissed_forever';
  }
  return next;
}

export function applyStarPromptActionLocal(
  current: StarPromptState | undefined | null,
  action: StarPromptAction,
  nowSecs: number,
  alreadyCountedInSession = true
): StarPromptState {
  let next = sanitizeStarPromptState(current);
  if (next.first_launch_at <= 0 && nowSecs > 0) {
    next.first_launch_at = Math.floor(nowSecs);
  }
  if (action === 'open_star' || action === 'support_about') {
    next.state = 'done';
    if (nowSecs > 0) next.last_shown_at = Math.floor(nowSecs);
    return next;
  }
  if (action === 'dismiss_forever') {
    if (next.state !== 'done') {
      next.state = 'dismissed_forever';
    }
    if (nowSecs > 0) next.last_shown_at = Math.floor(nowSecs);
    return next;
  }
  if (next.state !== 'pending') return next;
  if (!alreadyCountedInSession) {
    next = recordStarPromptShownLocal(next, nowSecs);
  } else {
    if (nowSecs > 0) next.last_shown_at = Math.floor(nowSecs);
    if (next.shown_count >= STAR_PROMPT_MAX_SHOWN_COUNT) {
      next.state = 'dismissed_forever';
    }
  }
  return next;
}

export async function fetchStarPromptRuntimeStatus(
  fallbackPrefs?: StoredUserPreferences
): Promise<StarPromptRuntimeStatus> {
  const local = fallbackPrefs ?? loadLocalUserPrefsMirror();
  const fallbackStar = sanitizeStarPromptState(local.star_prompt);
  if (!inTauri()) {
    return {
      starPrompt: fallbackStar,
      petBubbleAvailable: false,
      sessionCounted: false,
    };
  }
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const res = await invoke<StarPromptRuntimeStatus>('get_star_prompt_status');
    return {
      starPrompt: sanitizeStarPromptState(res.starPrompt),
      petBubbleAvailable: Boolean(res.petBubbleAvailable),
      sessionCounted: Boolean(res.sessionCounted),
    };
  } catch {
    return {
      starPrompt: fallbackStar,
      petBubbleAvailable: true,
      sessionCounted: false,
    };
  }
}

export async function recordNativeStarOptimizeSuccess(
  currentPrefs: StoredUserPreferences
): Promise<StarPromptState> {
  const nowSecs = Math.floor(Date.now() / 1000);
  const fallback = recordStarOptimizeSuccessLocal(
    currentPrefs.star_prompt,
    nowSecs
  );
  saveLocalUserPrefsMirror({ ...currentPrefs, star_prompt: fallback });
  if (!inTauri()) return fallback;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const saved = await invoke<StarPromptState>('record_star_optimize_success');
    const clean = sanitizeStarPromptState(saved);
    saveLocalUserPrefsMirror({ ...currentPrefs, star_prompt: clean });
    return clean;
  } catch {
    return fallback;
  }
}

export async function markNativeStarPromptShown(
  currentPrefs: StoredUserPreferences
): Promise<StarPromptState> {
  const nowSecs = Math.floor(Date.now() / 1000);
  const fallback = recordStarPromptShownLocal(
    currentPrefs.star_prompt,
    nowSecs
  );
  saveLocalUserPrefsMirror({ ...currentPrefs, star_prompt: fallback });
  if (!inTauri()) return fallback;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const saved = await invoke<StarPromptState>('mark_star_prompt_shown');
    const clean = sanitizeStarPromptState(saved);
    saveLocalUserPrefsMirror({ ...currentPrefs, star_prompt: clean });
    return clean;
  } catch {
    return fallback;
  }
}

export async function dispatchNativeStarPromptAction(
  action: StarPromptAction,
  currentPrefs: StoredUserPreferences,
  alreadyCountedInSession = true
): Promise<StarPromptState> {
  const nowSecs = Math.floor(Date.now() / 1000);
  const fallback = applyStarPromptActionLocal(
    currentPrefs.star_prompt,
    action,
    nowSecs,
    alreadyCountedInSession
  );
  saveLocalUserPrefsMirror({ ...currentPrefs, star_prompt: fallback });
  if (!inTauri()) {
    if (
      (action === 'open_star' || action === 'support_about') &&
      typeof window !== 'undefined'
    ) {
      window.open(SENA_GITHUB_REPO_URL, '_blank', 'noopener,noreferrer');
    }
    return fallback;
  }
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const saved = await invoke<StarPromptState>('act_star_prompt', { action });
    const clean = sanitizeStarPromptState(saved);
    saveLocalUserPrefsMirror({ ...currentPrefs, star_prompt: clean });
    return clean;
  } catch {
    return fallback;
  }
}

export function notifyNativeStarBubbleHeight(heightPx: number): void {
  if (!inTauri()) return;
  const clamped = Math.max(0, Math.min(160, Math.ceil(heightPx)));
  void import('@tauri-apps/api/core')
    .then(({ invoke }) => invoke('set_star_bubble_active', { heightPx: clamped }))
    .catch(() => {});
}
