import { AppLocale, PetMotionState } from './types';

const LOCALE_STORAGE_KEY = 'sena_locale_v1';

export function loadAppLocale(): AppLocale {
  if (typeof localStorage === 'undefined') return 'zh-CN';
  const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
  return saved === 'en' ? 'en' : 'zh-CN';
}

export function saveAppLocale(locale: AppLocale): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // ignore storage write errors
  }
}

export interface UiDictionary {
  appName: string;
  panelTitle: string;
  langToggleLabel: string;
  pinTip: string;
  unpinTip: string;
  settingsTip: string;
  closeTip: string;

  roleBarLabel: string;
  autoRoleLabel: string;
  autoMatchedPrefix: string;
  autoMatchingBadge: string;
  addCustomRoleBtn: string;
  customRoleModalTitleNew: string;
  customRoleModalTitleEdit: string;
  customRoleNameLabel: string;
  customRoleNamePlaceholder: string;
  customRoleSpecLabel: string;
  customRoleSpecPlaceholder: string;
  customRoleKeywordsLabel: string;
  customRoleKeywordsPlaceholder: string;
  saveRoleBtn: string;
  deleteRoleBtn: string;
  cancelBtn: string;

  apiKeyBannerDeepseek: string;
  apiKeyBannerCustom: string;
  apiKeyPlaceholder: string;
  apiSettingsTitle: string;
  modeDeepseekLabel: string;
  modeCustomLabel: string;
  modelNameLabel: string;
  customModelPlaceholder: string;
  apiBaseUrlLabel: string;
  customBaseUrlPlaceholder: string;
  testConnBtn: string;
  testingConnBtn: string;
  shortcutLabel: string;
  shortcutApplyBtn: string;
  shortcutApplied: string;

  perchToggleLabel: string;
  perchAxGrantedBadge: string;
  perchAxGrantBtn: string;
  perchHelperHint: string;

  inputPlaceholder: string;
  pasteBtn: string;
  clearBtn: string;
  generateBtn: string;
  generatingBtn: string;
  missingDeepseekKeyHint: string;
  missingCustomFieldsHint: string;
  emptyInputHint: string;

  outputLabel: string;
  copyBtn: string;
  copiedBtn: string;
  copyHoldAltTip: string;
  copyFailedHint: string;

  bubbleThinking: string;
  bubbleDone: string;
  bubbleCopiedPrompt: string;
  bubbleSystemCopied: string;
  bubblePat: string;
  bubbleDanceCheer: string;
  bubblePeekPrefix: string;
  bubblePeekSuffix: string;

  wbTitle: string;
  wbRatePrefix: string;
  wbFlipSide: string;
  wbHitbox: string;
  wbCollapsedHint: string;
  motionLabels: Record<PetMotionState, string>;
}

export const I18N_DICT: Record<AppLocale, UiDictionary> = {
  'zh-CN': {
    appName: '星奈 · 提示词优化助手',
    panelTitle: '提示词专业优化',
    langToggleLabel: 'EN',
    pinTip: '固定窗口（复制后不自动收起）',
    unpinTip: '取消固定',
    settingsTip: '设置',
    closeTip: '收起窗口',

    roleBarLabel: '专业角色',
    autoRoleLabel: '✦ 智能匹配',
    autoMatchedPrefix: '自动匹配：',
    autoMatchingBadge: '正在匹配角色…',
    addCustomRoleBtn: '+ 自定义',
    customRoleModalTitleNew: '新增自定义角色',
    customRoleModalTitleEdit: '编辑自定义角色',
    customRoleNameLabel: '角色名称',
    customRoleNamePlaceholder: '例如：硬件结构工程师 / 技术文档主笔',
    customRoleSpecLabel: '角色设定与优化准则',
    customRoleSpecPlaceholder: '简述该角色的专业视角、执行要求与输出标准…',
    customRoleKeywordsLabel: '匹配关键词（可选，逗号分隔）',
    customRoleKeywordsPlaceholder: '例如：结构, 公差, 模具, CAD',
    saveRoleBtn: '保存',
    deleteRoleBtn: '删除',
    cancelBtn: '取消',

    apiKeyBannerDeepseek: '配置 DeepSeek API Key',
    apiKeyBannerCustom: '配置自定义模型密钥',
    apiKeyPlaceholder: '粘贴 sk-...（本地保存）',
    apiSettingsTitle: '模型接口',
    modeDeepseekLabel: '默认 DeepSeek',
    modeCustomLabel: '自定义',
    modelNameLabel: '模型标识 (Model ID)',
    customModelPlaceholder: '例如：gpt-4o-mini / qwen-plus',
    apiBaseUrlLabel: '接口地址 (Base URL)',
    customBaseUrlPlaceholder: 'https://api.example.com/v1',
    testConnBtn: '测试连接',
    testingConnBtn: '测试中…',
    shortcutLabel: '全局唤出快捷键',
    shortcutApplyBtn: '更新',
    shortcutApplied: '已生效',

    perchToggleLabel: '跟随外部输入框',
    perchAxGrantedBadge: '辅助功能已授权',
    perchAxGrantBtn: '前往开启权限',
    perchHelperHint: '需授权「辅助功能」以读取外部输入框位置（不读取输入内容）。',

    inputPlaceholder: '输入或粘贴原始需求（⌘ + Enter 生成）…',
    pasteBtn: '粘贴',
    clearBtn: '清空',
    generateBtn: '生成优化提示词',
    generatingBtn: '生成中…',
    missingDeepseekKeyHint: '请先填写 DeepSeek API Key',
    missingCustomFieldsHint: '请完整填写自定义接口的 Base URL、Model ID 与 API Key',
    emptyInputHint: '请先输入或粘贴需要优化的内容',

    outputLabel: '优化结果',
    copyBtn: '复制提示词',
    copiedBtn: '已复制 ✓',
    copyHoldAltTip: '点击复制并回到原窗口（按住 Option 点击可保留窗口）',
    copyFailedHint: '写入系统剪贴板失败，请手动选中复制',

    bubbleThinking: '✦ 正在优化提示词…',
    bubbleDone: '✦ 优化完成！',
    bubbleCopiedPrompt: '✦ 已复制提示词～',
    bubbleSystemCopied: '已复制文本 ✦ 点我优化提示词',
    bubblePat: '嘿嘿～随时点我优化提示词 ✦',
    bubbleDanceCheer: '✦ 心流全开！敲击节奏超棒～',
    bubblePeekPrefix: '✦ 陪你在 ',
    bubblePeekSuffix: ' 输入～',

    wbTitle: '星奈 · 动作状态预览台',
    wbRatePrefix: '状态：',
    wbFlipSide: '切换停靠方向',
    wbHitbox: '显示碰撞区',
    wbCollapsedHint: '窗口已收起 — 点击「星奈」唤出提示词优化窗口',
    motionLabels: {
      idle: '待机正坐',
      typing: '桌面敲键',
      peeking: '扒边伴写',
      dancing: '心流热舞',
      cooldown: 'Wink 收尾',
      browsing: '鼠标托腮',
      fidget: '灵动抖耳',
      sleepy: '抱尾打盹',
      pat: '摸头互动',
      thinking: '生成中',
      happy: '完成欢呼',
    },
  },

  en: {
    appName: 'Sena · Prompt Optimizer',
    panelTitle: 'Prompt Optimizer',
    langToggleLabel: '简',
    pinTip: 'Pin window (keep open after copy)',
    unpinTip: 'Unpin window',
    settingsTip: 'Settings',
    closeTip: 'Hide window',

    roleBarLabel: 'Expert Role',
    autoRoleLabel: '✦ Auto Match',
    autoMatchedPrefix: 'Matched: ',
    autoMatchingBadge: 'Matching role…',
    addCustomRoleBtn: '+ Custom',
    customRoleModalTitleNew: 'New Custom Role',
    customRoleModalTitleEdit: 'Edit Custom Role',
    customRoleNameLabel: 'Role Name',
    customRoleNamePlaceholder: 'e.g. Systems Engineer / Legal Reviewer',
    customRoleSpecLabel: 'Role Guidelines',
    customRoleSpecPlaceholder: 'Describe domain standards and execution constraints…',
    customRoleKeywordsLabel: 'Match keywords (optional, comma-separated)',
    customRoleKeywordsPlaceholder: 'e.g. schema, pipeline, latency',
    saveRoleBtn: 'Save',
    deleteRoleBtn: 'Delete',
    cancelBtn: 'Cancel',

    apiKeyBannerDeepseek: 'DeepSeek API Key',
    apiKeyBannerCustom: 'Custom Model API Key',
    apiKeyPlaceholder: 'Paste sk-... (saved locally)',
    apiSettingsTitle: 'Model API',
    modeDeepseekLabel: 'Default DeepSeek',
    modeCustomLabel: 'Custom',
    modelNameLabel: 'Model ID',
    customModelPlaceholder: 'e.g. gpt-4o-mini / claude-3-5-haiku',
    apiBaseUrlLabel: 'Base URL',
    customBaseUrlPlaceholder: 'https://api.example.com/v1',
    testConnBtn: 'Test Connection',
    testingConnBtn: 'Testing…',
    shortcutLabel: 'Global Shortcut',
    shortcutApplyBtn: 'Apply',
    shortcutApplied: 'Saved',

    perchToggleLabel: 'Follow External Input Box',
    perchAxGrantedBadge: 'Accessibility Granted',
    perchAxGrantBtn: 'Grant Permission',
    perchHelperHint:
      'Requires Accessibility permission to locate external input boxes (never reads text).',

    inputPlaceholder: 'Type or paste your request (⌘ + Enter to generate)…',
    pasteBtn: 'Paste',
    clearBtn: 'Clear',
    generateBtn: 'Generate Prompt',
    generatingBtn: 'Generating…',
    missingDeepseekKeyHint: 'Please enter your DeepSeek API Key',
    missingCustomFieldsHint: 'Please fill in Base URL, Model ID, and API Key',
    emptyInputHint: 'Please enter or paste text first',

    outputLabel: 'Optimized Prompt',
    copyBtn: 'Copy',
    copiedBtn: 'Copied ✓',
    copyHoldAltTip: 'Copy & return focus (hold Option to keep window open)',
    copyFailedHint: 'Clipboard write failed — please select and copy manually',

    bubbleThinking: '✦ Optimizing prompt…',
    bubbleDone: '✦ Prompt ready!',
    bubbleCopiedPrompt: '✦ Copied to clipboard~',
    bubbleSystemCopied: 'Text copied ✦ Click me to optimize',
    bubblePat: 'Hehe~ Click me anytime to optimize prompts ✦',
    bubbleDanceCheer: '✦ Full flow! Great typing rhythm~',
    bubblePeekPrefix: '✦ Typing in ',
    bubblePeekSuffix: ' with you~',

    wbTitle: 'Sena · Motion State Preview',
    wbRatePrefix: 'State: ',
    wbFlipSide: 'Flip Side',
    wbHitbox: 'Hitbox',
    wbCollapsedHint: 'Window hidden — click Sena to open the Prompt Optimizer',
    motionLabels: {
      idle: 'Idle Hub',
      typing: 'Desk Typing',
      peeking: 'Input Perch',
      dancing: 'Flow Dance',
      cooldown: 'Wink Cooldown',
      browsing: 'Mouse Browse',
      fidget: 'Ear Fidget',
      sleepy: 'Sleepy Nap',
      pat: 'Head Pat',
      thinking: 'Generating',
      happy: 'Happy Done',
    },
  },
};
