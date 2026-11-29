export type AppLocale = 'zh-CN' | 'en';

export type PointerSide = 'right' | 'left' | 'none';

export type BuiltInExpertId =
  | 'software_architect'
  | 'product_manager'
  | 'research_analyst'
  | 'copywriting_strategist'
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
  | 'thinking'
  | 'happy';

export interface KeyStrikePayload {
  hand: 'left' | 'right';
  seq: number;
  kpm: number;
  state: PetMotionState;
}

export interface PerchGreetPayload {
  appName: string;
}

export interface PerchSettingsStatus {
  autoPerchEnabled: boolean;
  accessibilityTrusted: boolean;
  currentlyPerched: boolean;
  targetApp?: string | null;
  targetSource?: string | null;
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

export type ModelProviderMode = 'deepseek' | 'custom';

export interface ModelSettings {
  providerMode: ModelProviderMode;
  deepseekApiKey: string;
  customBaseUrl: string;
  customModelName: string;
  customApiKey: string;
}

export interface CandidateRoleItem {
  id: string;
  title: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
}

export interface SharedPetBusMessage {
  type:
    | 'PET_STATE_SYNC'
    | 'OPTIMIZER_THINKING_START'
    | 'OPTIMIZER_DONE'
    | 'OPTIMIZER_COPIED'
    | 'OPTIMIZER_TOGGLE'
    | 'PERSONAS_UPDATED'
    | 'CUSTOM_ART_UPDATED'
    | 'LOCALE_CHANGED';
  motionState?: PetMotionState;
  activeExpert?: ExpertId;
  locale?: AppLocale;
  bubbleText?: string;
}
