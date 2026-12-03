// Native adapters and the workbench deliver the same bounded, anonymous batch.
export interface ActivitySample {
  seq: number;
  count: number;
  elapsedMs: number;
  idleMs: number;
  perched: boolean;
  targetChanged: boolean;
  enabled: boolean;
}

export interface KeyboardActivityEvent extends ActivitySample {
  rateHz: number;
  streak: number;
  sustainedMs: number;
  quietMs: number;
  sessionMs: number;
}

export const WALL_STATES = ['offWall', 'ready', 'ack', 'rhythm', 'focus', 'listening', 'resting'] as const;
export type WallSubState = typeof WALL_STATES[number];
export const SCENES = ['arrive', 'tap', 'run', 'burst', 'sustain', 'pause', 'rest', 'idle', 'longIdle', 'break', 'night', 'leave'] as const;
export type Scene = typeof SCENES[number];
export const EMOTIONS = ['calm', 'curious', 'playful', 'focused', 'caring', 'sleepy'] as const;
export type Emotion = typeof EMOTIONS[number];
export const LOOPS = ['peeking_loop', 'peeking_listen_loop', 'peeking_rest_loop'] as const;
export type WallClip = typeof LOOPS[number];
export const GESTURES = ['still', 'nod', 'ear', 'spark'] as const;
export type Gesture = typeof GESTURES[number];
export type Locale = 'zh-CN' | 'en';
export type Localized = Record<Locale, string>;

export interface StateMeta {
  clip: WallClip;
  speed: number;
  fallback: WallClip;
}
export interface PersonaProfile {
  name: Localized;
  role: Localized;
  traits: { warmth: number; curiosity: number; playfulness: number; reserve: number; patience: number; };
  voice: { oralRatio: number; maxChars: Record<Locale, number>; catchphrase: Localized; emoticons: boolean; };
  baseline: Emotion;
}
export interface Thresholds {
  comboGapMs: number; comboCount: number; burstHz: number; sustainMs: number;
  listenMs: number; restMs: number; idleMs: number; longIdleMs: number;
  breakMs: number; breakResetMs: number; nightStart: number; nightEnd: number;
  gestureGapMs: number; speechGapMs: number; maxSpeechPerMinute: number; historySize: number;
}
export interface ReactionRule {
  id: string;
  scene: Scene;
  from: WallSubState[];
  to: WallSubState | 'keep';
  emotion: Emotion;
  gesture: Gesture;
  priority: number;
  weight: number;
  cooldownMs: number;
  durationMs: number;
  speakChance: number;
}
export interface DialogueLine {
  id: string;
  scenes: Scene[];
  emotions: Emotion[];
  length: 'short' | 'medium' | 'long';
  text: Localized;
  weight: number;
  cooldownMs: number;
  minQuietMs: number;
}
export interface CompanionConfig {
  version: 1;
  persona: PersonaProfile;
  thresholds: Thresholds;
  states: Record<WallSubState, StateMeta>;
  rules: ReactionRule[];
  dialogue: DialogueLine[];
}
export interface GestureCue {
  gesture: Gesture;
  serial: number;
  durationMs: number;
}
export interface WallPose extends StateMeta, GestureCue {}
export interface CompanionDecision {
  ambient: GestureCue | null;
  state: WallSubState;
  emotion: Emotion;
  /** The face of a current line, gesture or continuing posture. Null delegates to the underlying art. */
  expression: Emotion | null;
  pose: WallPose | null;
  speech: { id: string; text: string; durationMs: number } | null;
  clearSpeech: boolean;
  /** Earliest remaining display deadline on the monotonic clock used by step(). */
  nextChangeAtMs: number | null;
}

// ============================================================================
// v2.1.0 Orthogonal Persona, Mountable Tone Packs & Incremental Patch Contracts
// ============================================================================

export const BUILTIN_TEMPERAMENT_IDS = [
  'fox_gentle',
  'sharp_reviewer',
  'energetic_junior',
  'guochao_keeper',
  'minimal_hacker',
  'lazy_nightowl',
] as const;
export type BuiltinTemperamentId = (typeof BUILTIN_TEMPERAMENT_IDS)[number];
export type TemperamentId = BuiltinTemperamentId | string;

export const PRESENCE_TEMPOS = ['silent', 'balanced', 'lively'] as const;
export type PresenceTempo = (typeof PRESENCE_TEMPOS)[number];

export const TIMING_GROUPS = [
  'arrival_leave',
  'typing_flow',
  'pause_think',
  'break_care',
  'late_night',
] as const;
export type TimingGroupId = (typeof TIMING_GROUPS)[number];

export const SOLAR_TERMS = [
  'lichun', 'yushui', 'jingzhe', 'chunfen', 'qingming', 'guyu',
  'lixia', 'xiaoman', 'mangzhong', 'xiazhi', 'xiaoshu', 'dashu',
  'liqiu', 'chushu', 'bailu', 'qiufen', 'hanlu', 'shuangjiang',
  'lidong', 'xiaoxue', 'daxue', 'dongzhi', 'xiaohan', 'dahan',
] as const;
export type SolarTermId = (typeof SOLAR_TERMS)[number];

export interface DialogueTimeCondition {
  solarTerms?: SolarTermId[];
  /** Local day of week: 0 = Sunday, 1 = Monday, ..., 6 = Saturday */
  weekdays?: number[];
  /** Local [startHour, endHour) in 0..24; supports overnight spans such as [22, 6] */
  hourRange?: readonly [number, number];
}

export interface PackDialogueEntry {
  id: string;
  scenes: Scene[];
  emotions: Emotion[];
  length?: 'short' | 'medium' | 'long';
  text: Partial<Localized> | string;
  weight?: number;
  cooldownMs?: number;
  minQuietMs?: number;
  when?: DialogueTimeCondition;
}

export interface CompanionTonePack {
  format: 'senapack-v1';
  id: string;
  name: Localized;
  description?: Localized;
  author?: string;
  recommendedSkins?: string[];
  builtin?: boolean;
  skinAutoBound?: string;
  dialogue: PackDialogueEntry[];
}

export interface BipolarSliders {
  /** -1 (Gentle / Healing) .. +1 (Sharp / Direct) */
  sharpness: number;
  /** -1 (Quiet / Reserved) .. +1 (Playful / Expressive) */
  liveliness: number;
  /** -1 (Crisp Short) .. +1 (Warm Long) */
  verbosity: number;
}

export interface TemperamentPresetDefinition {
  id: BuiltinTemperamentId;
  badgeEmoji: string;
  accentHex: string;
  title: Localized;
  subtitle: Localized;
  recommendedSkin: string;
  recommendedTempo: PresenceTempo;
  defaultSliders: BipolarSliders;
  persona: PersonaProfile;
  ruleEmotionMultipliers?: Partial<Record<Emotion, number>>;
  ruleGestureMultipliers?: Partial<Record<Gesture, number>>;
  dialogue: DialogueLine[];
}

export interface UserCustomPreset {
  id: string;
  basePresetId: BuiltinTemperamentId;
  name: Localized;
  catchphrase: Localized;
  emoticons: boolean;
  sliders: BipolarSliders;
}

export type PinnedLineFrequency = 'occasional' | 'normal' | 'signature';

export interface UserPinnedLine {
  id: string;
  text: Partial<Localized> | string;
  timingGroup: TimingGroupId;
  scenes?: Scene[];
  emotion: Emotion;
  frequency: PinnedLineFrequency;
  enabled?: boolean;
}

export interface CompanionCustomOverlay {
  version: 2;
  activePresetId: TemperamentId;
  tempoMode: PresenceTempo;
  /** Optional epoch timestamp (ms) until which speech bubbles are muted ("Pause Speech 1h"). */
  muteUntilMs?: number | null;
  skinToneLinkEnabled: boolean;
  activePackIds: string[];
  overrides?: {
    name?: Partial<Localized>;
    catchphrase?: Partial<Localized>;
    emoticons?: boolean;
    sliders?: BipolarSliders;
  };
  customPresets: UserCustomPreset[];
  pinnedLines: UserPinnedLine[];
  mutedLineIds: string[];
  starredLineIds: string[];
}

export interface QuarantineNotice {
  source: string;
  entryId?: string;
  reason: string;
}

export interface ExternalPackFile {
  filename: string;
  content: string;
}

export interface CompanionDiskSnapshot {
  stamp: string;
  customOverlay: string | null;
  legacyOverride: string | null;
  externalPacks: ExternalPackFile[];
  configDir: string;
}

export interface SynthesizedCompanionBundle {
  config: CompanionConfig;
  overlay: CompanionCustomOverlay;
  externalPacks: CompanionTonePack[];
  quarantined: QuarantineNotice[];
  legacyRawOverride: boolean;
}
