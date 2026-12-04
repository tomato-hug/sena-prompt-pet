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
  StoredUserPreferences,
  TriageMode,
  TypingToneMode,
} from './types.ts';

export const CURRENT_PREFS_SCHEMA_VERSION = 2;
export const USER_PREFS_LOCAL_KEY_V1 = 'sena_user_prefs_mirror_v1';
export const AGENT_BRIDGE_PORT = 27431;
export const DEFAULT_MAGIC_SHORTCUT = 'Alt+E';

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

export const DEFAULT_USER_PREFERENCES: StoredUserPreferences = {
  schemaVersion: CURRENT_PREFS_SCHEMA_VERSION,
  autoClearOnOpen: true,
  agentBridgeEnabled: true,
  autoPerchEnabled: true,
  audio: DEFAULT_AUDIO_SETTINGS,
  magicOptimize: DEFAULT_MAGIC_OPTIMIZE_SETTINGS,
  onboarding: DEFAULT_ONBOARDING_STATE,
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
  const items: OnboardingChecklistItem[] = [
    {
      id: 'model',
      done: hasModelConfig && (prefs.onboarding?.keyVerifiedAtMs ?? 0) > 0,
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

  const releaseChannel: ReleaseChannel =
    raw?.releaseChannel === 'beta' ? 'beta' : 'stable';
  const installClientId =
    typeof raw?.installClientId === 'string' ? raw.installClientId.trim() : '';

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
    audio: sanitizeAudioSettings(raw?.audio),
    magicOptimize: sanitizeMagicOptimizeSettings(raw?.magicOptimize),
    onboarding,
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
  const hasModelConfig =
    opts.hasModelConfig ?? hasConfiguredApiKey(prefs.clientProfile);
  if (hasModelConfig || isOnboardingActivated(prefs)) return false;
  const onboarding = prefs.onboarding ?? DEFAULT_ONBOARDING_STATE;
  if (onboarding.status === 'pending') return true;
  if (onboarding.status !== 'skipped') return false;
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

export function triggerInteractionSfx(cue: InteractionSfxName): void {
  if (!inTauri()) return;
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
