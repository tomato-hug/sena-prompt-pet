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
  panelSubtitle: string;
  langToggleLabel: string;
  pinTip: string;
  unpinTip: string;
  settingsTip: string;
  closeTip: string;

  roleBarLabel: string;
  autoRoleLabel: string;
  autoMatchedPrefix: string;
  addCustomRoleBtn: string;
  customRoleModalTitleNew: string;
  customRoleModalTitleEdit: string;
  customRoleNameLabel: string;
  customRoleNamePlaceholder: string;
  customRoleSpecLabel: string;
  customRoleSpecPlaceholder: string;
  customRoleKeywordsLabel: string;
  customRoleKeywordsPlaceholder: string;
  customRoleColorLabel: string;
  saveRoleBtn: string;
  deleteRoleBtn: string;
  cancelBtn: string;

  apiKeyBannerTitle: string;
  apiKeyPlaceholder: string;
  apiKeySavedBadge: string;
  apiSettingsTitle: string;
  modelNameLabel: string;
  modelNamePlaceholder: string;
  apiBaseUrlLabel: string;
  apiBaseUrlPlaceholder: string;
  resetDefaultModelBtn: string;
  customModelHint: string;
  shortcutLabel: string;
  shortcutApplyBtn: string;
  shortcutApplied: string;

  inputPlaceholder: string;
  pasteBtn: string;
  clearBtn: string;
  generateBtn: string;
  generatingBtn: string;
  missingApiKeyHint: string;
  emptyInputHint: string;

  outputLabel: string;
  outputTargetBadge: string;
  copyBtn: string;
  copiedBtn: string;

  bubbleThinking: string;
  bubbleDone: string;
  bubbleCopiedPrompt: string;
  bubbleSystemCopied: string;
  bubblePat: string;
  bubbleDanceCheer: string;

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
    panelSubtitle: '注入专家角色设定 · 生成直接发给 AI 执行的指令',
    langToggleLabel: 'EN',
    pinTip: '固定面板',
    unpinTip: '取消固定',
    settingsTip: '模型与快捷键设置',
    closeTip: '收起面板',

    roleBarLabel: '专业角色',
    autoRoleLabel: '✦ 智能匹配',
    autoMatchedPrefix: '自动匹配：',
    addCustomRoleBtn: '+ 自定义',
    customRoleModalTitleNew: '新增自定义专业角色',
    customRoleModalTitleEdit: '编辑自定义专业角色',
    customRoleNameLabel: '角色名称',
    customRoleNamePlaceholder: '例如：小红书爆款策划 / 硬件结构工程师',
    customRoleSpecLabel: '角色设定与提示词优化准则',
    customRoleSpecPlaceholder:
      '描述该角色的专业视角、方法论以及需要为 AI 明确哪些执行标准与输出结构…',
    customRoleKeywordsLabel: '智能匹配触发词（可选，逗号分隔）',
    customRoleKeywordsPlaceholder: '例如：结构, 公差, 模具, CAD',
    customRoleColorLabel: '专属主题色',
    saveRoleBtn: '保存角色',
    deleteRoleBtn: '删除',
    cancelBtn: '取消',

    apiKeyBannerTitle: '粘贴 DeepSeek API Key 即可使用（默认 deepseek-flash）',
    apiKeyPlaceholder: '直接粘贴 sk-... 密钥（自动保存在本地）',
    apiKeySavedBadge: '已就绪',
    apiSettingsTitle: '大模型接口设置（支持 DeepSeek 与任意自定义 OpenAI 兼容模型）',
    modelNameLabel: '模型名称 (Model ID)',
    modelNamePlaceholder: 'deepseek-flash',
    apiBaseUrlLabel: '接口地址 (API Base URL)',
    apiBaseUrlPlaceholder: 'https://api.deepseek.com',
    resetDefaultModelBtn: '恢复默认 deepseek-flash',
    customModelHint:
      '默认接入 deepseek-flash，直接粘贴 API Key 即可；也可填写任意兼容 OpenAI ChatCompletions 的接口地址与自定义模型名。',
    shortcutLabel: '全局唤出快捷键',
    shortcutApplyBtn: '更新',
    shortcutApplied: '已生效',

    inputPlaceholder:
      '复制或输入你的原始想法（如：写一个贪吃蛇网页游戏 / 分析竞品定价策略），点击下方按钮生成直接发送给 AI 的专业提示词…',
    pasteBtn: '粘贴',
    clearBtn: '清空',
    generateBtn: '✦ 生成优化后的提示词',
    generatingBtn: '正在以专业角色重构提示词…',
    missingApiKeyHint: '请先粘贴 API 密钥后再点击生成',
    emptyInputHint: '请先输入或粘贴需要优化的文字内容',

    outputLabel: '优化后提示词',
    outputTargetBadge: '可直接发送给 AI 执行',
    copyBtn: '复制提示词',
    copiedBtn: '已复制，可粘贴发送给 AI ✓',

    bubbleThinking: '✦ 正在注入专业角色设定…',
    bubbleDone: '✦ 优化好啦，复制发给 AI 吧！',
    bubbleCopiedPrompt: '✦ 已复制！快发给 AI 执行吧～',
    bubbleSystemCopied: '捕捉到复制内容 ✦ 点我优化提示词',
    bubblePat: '嘿嘿～需要帮写给 AI 的提示词随时叫我 ✦',
    bubbleDanceCheer: '✦ 心流全开！敲击节奏超棒～',

    wbTitle: '星奈 · 三段式无缝状态机与提示词优化预览台',
    wbRatePrefix: '当前状态：',
    wbFlipSide: '切换左右停靠',
    wbHitbox: '显示点击遮罩',
    wbCollapsedHint: '面板已收起 — 点击身旁的「星奈」即可唤出提示词优化面板 ✦',
    motionLabels: {
      idle: '待机正坐',
      typing: '实时敲键',
      dancing: '心流热舞',
      cooldown: 'Wink 收尾',
      browsing: '鼠标托腮',
      fidget: '灵动抖耳',
      sleepy: '抱尾打盹',
      pat: '摸头互动',
      thinking: '角色重构',
      happy: '完成欢呼',
    },
  },

  en: {
    appName: 'Sena · AI Prompt Optimizer',
    panelTitle: 'Prompt Optimizer',
    panelSubtitle: 'Role-driven optimization · Ready to send straight to AI',
    langToggleLabel: '简',
    pinTip: 'Pin panel',
    unpinTip: 'Unpin panel',
    settingsTip: 'Model & Shortcut Settings',
    closeTip: 'Hide panel',

    roleBarLabel: 'Expert Role',
    autoRoleLabel: '✦ Auto Role',
    autoMatchedPrefix: 'Matched: ',
    addCustomRoleBtn: '+ Custom',
    customRoleModalTitleNew: 'New Custom Expert Role',
    customRoleModalTitleEdit: 'Edit Custom Expert Role',
    customRoleNameLabel: 'Role Name',
    customRoleNamePlaceholder: 'e.g. Data Engineer / Legal Reviewer',
    customRoleSpecLabel: 'Role Persona & Optimization Guidelines',
    customRoleSpecPlaceholder:
      'Describe the expert role identity, domain standards, and execution rules to inject into the AI prompt…',
    customRoleKeywordsLabel: 'Auto-match keywords (optional, comma-separated)',
    customRoleKeywordsPlaceholder: 'e.g. pipeline, schema, spark, etl',
    customRoleColorLabel: 'Accent Color',
    saveRoleBtn: 'Save Role',
    deleteRoleBtn: 'Delete',
    cancelBtn: 'Cancel',

    apiKeyBannerTitle: 'Paste API Key to start (Default: deepseek-flash)',
    apiKeyPlaceholder: 'Paste your sk-... API key here (saved locally)',
    apiKeySavedBadge: 'Ready',
    apiSettingsTitle: 'LLM Settings (deepseek-flash default & Custom OpenAI-compatible API)',
    modelNameLabel: 'Model ID',
    modelNamePlaceholder: 'deepseek-flash',
    apiBaseUrlLabel: 'API Base URL',
    apiBaseUrlPlaceholder: 'https://api.deepseek.com',
    resetDefaultModelBtn: 'Reset to deepseek-flash',
    customModelHint:
      'Defaults to deepseek-flash — just paste your API key. You can also customize Base URL and Model ID for any OpenAI-compatible endpoint.',
    shortcutLabel: 'Global Shortcut',
    shortcutApplyBtn: 'Apply',
    shortcutApplied: 'Saved',

    inputPlaceholder:
      'Paste or type your raw idea here, then click Optimize to generate a structured, role-driven prompt ready to send to any AI…',
    pasteBtn: 'Paste',
    clearBtn: 'Clear',
    generateBtn: '✦ Optimize Prompt for AI',
    generatingBtn: 'Optimizing with expert role…',
    missingApiKeyHint: 'Please paste your API key first',
    emptyInputHint: 'Please enter or paste text to optimize',

    outputLabel: 'Optimized Prompt',
    outputTargetBadge: 'Ready to send to AI',
    copyBtn: 'Copy Prompt',
    copiedBtn: 'Copied! Ready to paste into AI ✓',

    bubbleThinking: '✦ Crafting expert AI prompt…',
    bubbleDone: '✦ Prompt ready to send to AI!',
    bubbleCopiedPrompt: '✦ Copied! Paste it into your AI~',
    bubbleSystemCopied: 'Copied text detected ✦ Click me to optimize',
    bubblePat: 'Hehe~ Click me anytime to craft AI prompts ✦',
    bubbleDanceCheer: '✦ Full flow! Awesome typing rhythm~',

    wbTitle: 'Sena · 3-Stage FSM & Prompt Optimizer Preview',
    wbRatePrefix: 'State: ',
    wbFlipSide: 'Flip Dock Side',
    wbHitbox: 'Hitbox Grid',
    wbCollapsedHint: 'Panel hidden — click Sena to open the Prompt Optimizer ✦',
    motionLabels: {
      idle: 'Idle Hub',
      typing: 'Live Typing',
      dancing: 'Flow Dance',
      cooldown: 'Wink Cooldown',
      browsing: 'Mouse Browse',
      fidget: 'Ear Fidget',
      sleepy: 'Sleepy Nap',
      pat: 'Head Pat',
      thinking: 'AI Thinking',
      happy: 'Happy Done',
    },
  },
};
