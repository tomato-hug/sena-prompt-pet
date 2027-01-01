import type { RoleShelfState } from './roleShelf.ts';

export type { RoleShelfState };

export type AppLocale = 'zh-CN' | 'en';

export type PointerSide = 'right' | 'left' | 'none';

export type BuiltInExpertId =
  | 'software_architect'
  | 'product_manager'
  | 'research_analyst'
  | 'official_document'
  | 'copywriting_strategist'
  | 'image_generator'
  | 'video_generator'
  | 'visual_director'
  | 'general_structurer';

export type ExpertId = BuiltInExpertId | string;

export type ExpertSelection = 'auto' | ExpertId;

export type PetMotionState =
  | 'idle'
  | 'typing'
  | 'peeking'
  | 'dancing'
  | 'cooldown'
  | 'browsing'
  | 'fidget'
  | 'sleepy'
  | 'pat'
  | 'poke_cheek'
  | 'tail_flick'
  | 'dizzy'
  | 'combo_cheer'
  | 'wake_blink'
  | 'lifted'
  | 'walking'
  | 'edge_peek'
  | 'inspire_nod'
  | 'thinking'
  | 'magic_cast'
  | 'happy'
  | 'wave_hello'
  | 'stretch_break'
  | 'sip_cocoa'
  | 'groom_ear'
  | 'waiting_perk'
  | 'console_concern'
  | 'read_book'
  | 'catch_star'
  | 'rest_morning_wake'
  | 'rest_breakfast'
  | 'rest_noon_meal'
  | 'rest_afternoon_tea'
  | 'rest_evening_dinner'
  | 'rest_bedtime_sleep'
  | 'rest_bedtime_toss';

export type PetTouchZone = 'head' | 'cheek' | 'tail';

export type CircadianPeriod = 'morning' | 'afternoon' | 'late_night';

export interface PetStrollPayload {
  phase: 'walking' | 'edge_peek' | 'stopped';
  dir: 1 | -1;
}

export interface PetTouchFeedbackPayload {
  zone: PetTouchZone;
  comboCount?: number;
  comboTriggered?: boolean;
}

export interface PetDragMotionPayload {
  phase: 'started' | 'moving' | 'landed';
  vx: number;
  vy: number;
  railSliding?: boolean;
}

export interface PetGazePayload {
  gx: number;
  gy: number;
}

export interface PetParticleBurst {
  kind: 'heart' | 'blush' | 'tail_star' | 'dizzy_star' | 'confetti' | 'sleep_pop';
  seq: number;
}

export interface KeyStrikePayload {
  hand: 'left' | 'right' | 'both';
  seq: number;
  kpm: number;
  state: PetMotionState;
}

export interface PerchSettingsStatus {
  autoPerchEnabled: boolean;
  accessibilityTrusted: boolean;
  currentlyPerched: boolean;
  targetApp?: string | null;
  targetSource?: string | null;
}

export type PerchAnomalyCode =
  | 'healthy_perched'
  | 'companion_or_perch_disabled'
  | 'ax_permission_untrusted'
  | 'secure_input_locked'
  | 'stale_state_gate_cleared'
  | 'ax_tree_cold_or_stale'
  | 'target_vetoed_by_safety_rule'
  | 'top_clearance_clamped'
  | 'no_external_window'
  | 'no_writable_composer_found';

export type PerchRecoveryOutcome =
  | 'already_healthy'
  | 'recovered'
  | 'blocked_by_environment'
  | 'vetoed_intentionally'
  | 'unresolved_needs_click';

export interface PerchSelfCheckReport {
  trigger: 'manual_ui' | 'quick_menu' | 'passive_watchdog' | string;
  anomalyCode: PerchAnomalyCode;
  outcome: PerchRecoveryOutcome;
  perchedAfter: boolean;
  targetApp?: string | null;
  targetPid?: number | null;
  targetSource?: string | null;
  actionsTaken: string[];
  userHintZh: string;
  userHintEn: string;
}

export interface ActivitySnapshotPayload {
  ewmaKpm: number;
  state: PetMotionState;
  sustainedTypingSecs: number;
  idleSecs: number;
  clipboardJustCopied: boolean;
}

export interface ExpertPersona {
  id: ExpertId;
  labelZh: string;
  labelEn: string;
  roleTitleZh: string;
  roleTitleEn: string;
  roleSystemSpecZh: string;
  roleSystemSpecEn: string;
  accentHex: string;
  accentSoftBg: string;
  accentBorder: string;
  keywords: string[];
  isCustom?: boolean;
  customRules?: string;
}

export type ModelProviderMode = 'official_relay' | 'deepseek' | 'custom';

export type ThinkingDepthMode = 'direct' | 'deep';

export type MagicThinkingSetting = 'auto' | ThinkingDepthMode;

export type TriageMode = 'auto' | 'on' | 'off';

export interface TriageResolutionMeta {
  triggered: boolean;
  intent?: string | null;
  ambiguities?: string | null;
}

export interface RelayQuotaSnapshot {
  monthlyLimit: number;
  monthlyUsed: number;
  monthlyRemaining: number;
  dailyLimit: number;
  dailyRemaining: number;
  resetAtIso: string;
  circuitOpen?: boolean;
  providerUsed?: string;
  updatedAtMs: number;
  serverEpochMs?: number;
  clockOffsetMs?: number;
}

export interface DeviceAnchorStatus {
  anchorId: string;
  platform: string;
  hasHardwareDigest: boolean;
  hwDigestPrefix?: string | null;
  hasDeviceToken: boolean;
  clockCalibrated: boolean;
  clockOffsetMs: number;
  calibratedServerEpochMs: number;
}

export interface ModelSettings {
  providerMode: ModelProviderMode;
  deepseekApiKey: string;
  customBaseUrl: string;
  customModelName: string;
  customApiKey: string;
  relayBaseUrl?: string;
}

export type TypingToneMode = 'pebble' | 'piano' | 'music_box' | 'chord_flow';

export type PianoPieceId =
  | 'fur_elise'
  | 'turkish_march'
  | 'minuet_in_g'
  | 'spring_vivaldi'
  | 'la_campanella'
  | 'moonlight'
  | 'clair_de_lune'
  | 'chopin_nocturne'
  | 'gymnopedie_no1'
  | 'traumerei'
  | 'canon_in_d'
  | 'swan_lake'
  | 'liebestraum'
  | 'greensleeves'
  | 'ode_to_joy'
  | 'hungarian_dance_5'
  | 'twinkle_variations'
  | 'auto_cycle';

export type RepertoireCategory = 'all' | 'lively' | 'serene' | 'lyrical' | 'joyful';

export interface AudioSettings {
  enabled: boolean;
  typingSoundEnabled: boolean;
  streamSoundEnabled?: boolean;
  typingToneMode?: TypingToneMode;
  pianoPiece?: PianoPieceId;
  typingVolume: number;
  interactionVolume: number;
}

export interface MagicOptimizeStats {
  exposures: number;
  triggered: number;
  succeeded: number;
  fallbackCopied: number;
  undone: number;
  autoMuted: number;
}

export interface MagicOptimizeSettings {
  enabled: boolean;
  consentGranted: boolean;
  idleThresholdSecs: number;
  shortcut: string;
  defaultRole: ExpertSelection;
  thinkingMode: MagicThinkingSetting;
  triageMode: TriageMode;
  stats: MagicOptimizeStats;
}

export type MagicPhaseKind =
  | 'idle'
  | 'suggest_ready'
  | 'awaiting_consent'
  | 'casting'
  | 'pasting_back'
  | 'review_ready'
  | 'success_undoable'
  | 'clipboard_fallback'
  | 'failed_recover';

export interface MagicStatePayload {
  phase: MagicPhaseKind;
  shortcutLabel: string;
  targetApp?: string | null;
  matchedRoleTitle?: string | null;
  bubbleText?: string | null;
  canConfirmConsent: boolean;
  canTriggerCast: boolean;
  canCancel: boolean;
  canUndo: boolean;
  canMuteApp: boolean;
}

export interface ProgressiveGuidesState {
  /** L2-1：首次主动切换到「思辨」深度模式的微提示已触达时间戳（0 = 尚未触达） */
  deepModeTipAckAtMs: number;
  /** L2-2：免费中转额度低于 15 次非阻断提醒已确认的自然月标识（如 '2026-12'） */
  lowQuotaNudgeAckMonth: string;
  /** L3：老用户升级后单条 What's New 增量气泡已触达的应用版本号（如 '2.2.2'） */
  whatsNewSeenVersion: string;
}

export interface ClientProfileMirror {
  locale?: AppLocale;
  modelSettings?: ModelSettings;
  customPersonas?: ExpertPersona[];
  thinkingDepthMap?: Record<string, ThinkingDepthMode>;
  triageMode?: TriageMode;
  roleShelf?: RoleShelfState;
  progressiveGuides?: ProgressiveGuidesState;
}

export type AgentStatusKind = 'thinking' | 'waiting' | 'done' | 'error' | 'idle';

export interface AgentStatusEventPayload {
  status: AgentStatusKind;
  agent?: string | null;
  message?: string | null;
}

export type OnboardingStatus = 'pending' | 'completed' | 'skipped';

export interface OnboardingState {
  status: OnboardingStatus;
  completedVersion?: string | null;
  updatedAtMs: number;
  /** 首次测试连接通过的时间，0 = 尚未通过 */
  keyVerifiedAtMs?: number;
  /** 首次在面板或引导里成功生成的时间，0 = 尚未成功 */
  firstOptimizeAtMs?: number;
  /** 最近一次启动时自动重新打开引导的时间 */
  lastReminderAtMs?: number;
}

export type OnboardingMilestone = 'key_verified' | 'first_optimize' | 'reminder_shown';

export type ReleaseChannel = 'stable' | 'beta';

export type StarPromptStatus = 'pending' | 'done' | 'dismissed_forever';

export type StarPromptAction =
  | 'open_star'
  | 'support_about'
  | 'dismiss_forever'
  | 'dismiss_later';

export interface StarPromptState {
  optimize_count: number;
  first_launch_at: number;
  state: StarPromptStatus;
  shown_count: number;
  last_shown_at: number;
}

export interface StarPromptRuntimeStatus {
  starPrompt: StarPromptState;
  petBubbleAvailable: boolean;
  sessionCounted: boolean;
}

export interface StoredUserPreferences {
  schemaVersion?: number;
  autoClearOnOpen: boolean;
  agentBridgeEnabled: boolean;
  autoPerchEnabled?: boolean;
  /** 时段休息姿态模块开关（默认开启，设为 false 可一键回退） */
  circadianRestEnabled?: boolean;
  audio: AudioSettings;
  magicOptimize: MagicOptimizeSettings;
  onboarding?: OnboardingState;
  star_prompt?: StarPromptState;
  releaseChannel?: ReleaseChannel;
  customUpdateEndpoint?: string;
  installClientId?: string;
  preferredRimRatios?: Record<string, number>;
  clientProfile?: ClientProfileMirror | null;
}

export interface LoadedUserPreferences {
  existsOnDisk: boolean;
  preferences: StoredUserPreferences;
}

export interface AppUpdateInfo {
  version: string;
  currentVersion: string;
  notes: string;
  pubDate?: string | null;
  downloadUrl: string;
  fallbackUrls?: string[];
  signature: string;
  mandatory: boolean;
  minSupportedVersion?: string | null;
  isRollback: boolean;
  channel: ReleaseChannel;
  endpointUsed: string;
  fallbackBrowserUrl: string;
}

export interface AppUpdateCheckResult {
  available: boolean;
  currentVersion: string;
  channel: ReleaseChannel;
  rolloutBucket: number;
  checkedAtMs: number;
  update?: AppUpdateInfo | null;
  errorCode?: string | null;
  errorMessage?: string | null;
}

export interface AppUpdateInstallResult {
  ok: boolean;
  installedVersion?: string | null;
  stagedPath?: string | null;
  requiresManualDownload: boolean;
  fallbackBrowserUrl?: string | null;
  errorCode?: string | null;
  message: string;
}

export interface AppUpdateProgressPayload {
  phase: 'downloading' | 'verifying' | 'extracting' | 'installing' | 'done' | 'error';
  downloadedBytes: number;
  totalBytes?: number | null;
  percent?: number | null;
}

export interface AppUpdateConfigStatus {
  currentVersion: string;
  channel: ReleaseChannel;
  customUpdateEndpoint?: string;
  installClientId: string;
  rolloutBucket: number;
  primaryEndpoint: string;
  fallbackEndpoint: string;
  canWriteAppBundle: boolean;
}

export interface CandidateRoleItem {
  id: string;
  title: string;
  spec?: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  relayQuota?: RelayQuotaSnapshot | null;
}

export interface SharedPetBusMessage {
  type:
    | 'PET_STATE_SYNC'
    | 'OPTIMIZER_THINKING_START'
    | 'OPTIMIZER_DONE'
    | 'OPTIMIZER_COPIED'
    | 'OPTIMIZER_KEYSTROKE'
    | 'OPTIMIZER_TOGGLE'
    | 'OPTIMIZER_ROLE_CHANGED'
    | 'OPTIMIZER_CLOSED'
    | 'PERSONAS_UPDATED'
    | 'CUSTOM_ART_UPDATED'
    | 'SKIN_PACKS_UPDATED'
    | 'PET_SKIN_CHANGED'
    | 'COMPANION_OVERLAY_UPDATED'
    | 'COMPANION_GREET_FLASH'
    | 'OPEN_COMPANION_SETTINGS'
    | 'OPEN_HELP_MANUAL'
    | 'PROGRESSIVE_GUIDES_UPDATED'
    | 'RELAY_QUOTA_UPDATED'
    | 'STAR_PROMPT_UPDATED'
    | 'LOCALE_CHANGED';
  motionState?: PetMotionState;
  activeExpert?: ExpertId;
  locale?: AppLocale;
  bubbleText?: string;
  skinId?: import('./petSkin').PetSkinId;
  relayQuota?: RelayQuotaSnapshot;
  starPrompt?: StarPromptState;
  progressiveGuides?: ProgressiveGuidesState;
  helpTab?: 'core' | 'gestures' | 'roles' | 'whats_new';
}
