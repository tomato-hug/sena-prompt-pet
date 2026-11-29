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
 * 统一星月软垫 7 态治愈系动作状态（全姿态同重心 + 420ms 平滑交叉淡入淡出）：
 * - idle: 平静坐垫陪伴（微呼吸、慢摆尾、自然眨眼）
 * - browsing: 鼠标点击/滚轮浏览网页文档（歪头单手托腮陪看屏幕）
 * - typing: 持续键盘输入（趴在云朵手枕上温柔交替轻拍伴写）
 * - copied: 系统剪贴板发生复制 Cmd+C（竖耳星星眼，双手捧起金星）
 * - thinking: 正在按专业角色设定重构提示词（闭目双手捧起青色星轨）
 * - happy: 提示词生成完成 / 点击复制发送给 AI / 摸头互动（双手捧红扑扑脸颊弯眼笑）
 * - sleepy: 电脑久置无键鼠活动 >=45s（把蓬松狐尾抱在怀里安静打盹）
 */
export type PetMotionState =
  | 'idle'
  | 'browsing'
  | 'typing'
  | 'copied'
  | 'thinking'
  | 'happy'
  | 'sleepy';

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

export interface ActivitySnapshotPayload {
  ewmaKpm: number;
  state: PetMotionState;
  sustainedTypingSecs: number;
  idleSecs: number;
  clipboardJustCopied: boolean;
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
