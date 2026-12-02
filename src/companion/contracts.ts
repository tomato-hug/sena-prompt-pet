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
