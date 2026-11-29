export type AppLocale = 'zh-CN' | 'en';

export type BuiltInExpertId =
  | 'software_architect'
  | 'product_manager'
  | 'research_analyst'
  | 'copywriting_strategist'
  | 'visual_director'
  | 'general_structurer';

export type ExpertId = BuiltInExpertId | string;

export type ExpertSelection = 'auto' | ExpertId;

/**
 * 借鉴 VPet (Start/Loop/End) + BongoCat (逐键脉冲) + Shimeji (翻墙吸附与中枢转移) 的 11 态动作体系：
 * - P0 直接交互/AI：pat (摸头单次), thinking (角色重构中), happy (生成/复制完成)
 * - P1 实时键盘输入：
 *    - peeking (翻墙扒在外部输入框/对话框上沿伴写，左右肉爪交替拍框！)
 *    - typing (桌面星月软垫上全息键盘逐键左右敲击)
 *    - dancing (心流双星棒热舞)
 *    - cooldown (停手 750ms Wink 收尾)
 * - P2 鼠标浏览伴读：browsing (滚轮/点击阅读时托腮看屏幕)
 * - P3 自主环境待机：idle (中性正坐中枢), fidget (35-55s 随机抖耳小动作), sleepy (60s 久置抱尾打盹)
 */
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

export interface ModelSettings {
  apiBaseUrl: string;
  apiKey: string;
  modelName: string;
}

export interface ModelProviderPreset {
  id: string;
  labelZh: string;
  labelEn: string;
  apiBaseUrl: string;
  modelName: string;
  keyless?: boolean;
  hintZh: string;
  hintEn: string;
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
