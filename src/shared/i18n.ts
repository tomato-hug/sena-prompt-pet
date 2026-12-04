import { AppLocale, PetMotionState } from './types';
import type { DialogueLine, Emotion, Gesture, Scene, WallClip } from '../companion/contracts';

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

  settingsHubTitle: string;
  settingsBackBtn: string;
  settingsTabAll: string;
  settingsTabSound: string;
  settingsTabModel: string;
  settingsTabPet: string;
  settingsTabSystem: string;
  settingsSystemSectionTitle: string;
  settingsPetSectionTitle: string;
  settingsSoundSectionTitle: string;
  autoClearToggleLabel: string;
  autoClearSubHint: string;
  sfxMasterToggleLabel: string;
  sfxTypingToggleLabel: string;
  sfxToneModeLabel: string;
  sfxTonePebbleShort: string;
  sfxTonePianoShort: string;
  sfxToneMusicBoxShort: string;
  sfxToneChordFlowShort: string;
  sfxTonePebbleSub: string;
  sfxTonePianoSub: string;
  sfxToneMusicBoxSub: string;
  sfxToneChordFlowSub: string;
  sfxTonePebbleHint: string;
  sfxTonePianoHint: string;
  sfxToneMusicBoxHint: string;
  sfxToneChordFlowHint: string;
  sfxPianoPieceLabel: string;
  sfxSearchPlaceholder: string;
  sfxCatAll: string;
  sfxCatLively: string;
  sfxCatSerene: string;
  sfxCatLyrical: string;
  sfxCatJoyful: string;
  sfxAuditionBtn: string;
  sfxAutoCycleShort: string;
  sfxAutoCycleActiveDesc: string;
  sfxEmptySearchHint: string;
  sfxResetFilterBtn: string;
  pianoPieceFurElise: string;
  pianoPieceOdeToJoy: string;
  pianoPieceMoonlight: string;
  pianoPieceAutoCycle: string;
  sfxVolumeLabel: string;
  agentBridgeToggleLabel: string;
  agentBridgeCopyHookBtn: string;
  agentBridgeHookCopiedBtn: string;
  agentBridgeTestBtn: string;
  agentBridgeHelperHint: string;

  magicSectionTitle: string;
  magicEnableLabel: string;
  magicEnableSubHint: string;
  magicConsentLabel: string;
  magicConsentSubHint: string;
  magicIdleSecsLabel: string;
  magicShortcutLabel: string;
  magicRoleLabel: string;
  magicDepthLabel: string;
  magicDepthAuto: string;
  magicTriageLabel: string;
  magicTriageAuto: string;
  magicTriageOn: string;
  magicTriageOff: string;
  magicStatsSummary: (s: { exposures: number; triggered: number; succeeded: number; undone: number }) => string;

  companionToggle: string;
  companionPrivacy: string;
  companionPermission: string;
  companionProfile: string;
  companionConfigError: string;
  companionBundledFallback: string;
  companionSettingError: string;
  petSkinTitle: string;
  petSkinHint: string;
  companionPreview: {
    title: string;
    loading: string;
    hint: string;
    scene: string;
    line: string;
    next: string;
    replay: string;
    nextAction: string;
    expression: string;
    action: string;
    scenes: Record<Scene, string>;
    lengths: Record<DialogueLine['length'], string>;
    emotions: Record<Emotion, string>;
    gestures: Record<Gesture, string>;
    poses: Record<WallClip | 'idle' | 'sleepy', string>;
  };
  perchToggleLabel: string;
  perchAxGrantedBadge: string;
  perchAxGrantBtn: string;
  perchHelperHint: string;

  onboardingTitle: string;
  onboardingSkipBtn: string;
  onboardingPrevBtn: string;
  onboardingNextBtn: string;
  onboardingFinishBtn: string;
  onboardingReopenLabel: string;
  onboardingReopenHint: string;
  onboardingReopenBtn: string;
  onboardingStep1Title: string;
  onboardingStep1Desc: string;
  onboardingKeychainNote: string;
  onboardingStep2Title: string;
  onboardingStep2Desc: string;
  onboardingStep3Title: string;
  onboardingStep3Desc: string;
  onboardingRailTip: string;

  updaterSectionTitle: string;
  updaterCurrentVersionBadge: (ver: string) => string;
  settingsFooterBrand: (ver: string, channelLabel: string) => string;
  updaterChannelLabel: string;
  updaterChannelStable: string;
  updaterChannelBeta: string;
  updaterCheckBtn: string;
  updaterCheckingBtn: string;
  updaterUpToDateText: string;
  updaterNewVersionTitle: (ver: string) => string;
  updaterMandatoryBadge: string;
  updaterInstallBtn: string;
  updaterInstallingBtn: string;
  updaterManualDownloadBtn: string;
  updaterLaterBtn: string;
  updaterMirrorLabel: string;
  updaterMirrorPlaceholder: string;
  updaterMirrorSavedTip: string;

  inputPlaceholder: string;
  pasteBtn: string;
  clearBtn: string;
  restoreDraftBtn: string;
  triageChipAuto: string;
  triageChipOn: string;
  triageChipOff: string;
  triageChipTip: string;
  modeDirectShort: string;
  modeDeepShort: string;
  modeDirectTip: string;
  modeDeepTip: string;
  generateBtn: string;
  generatingBtn: string;
  missingDeepseekKeyHint: string;
  missingCustomFieldsHint: string;
  emptyInputHint: string;

  outputLabel: string;
  triageSummaryPrefix: string;
  triageAmbiguityPrefix: string;
  fidelityMissingPrefix: string;
  fidelityAppendBtn: string;
  copyBtn: string;
  copiedBtn: string;
  copyHoldAltTip: string;
  copyFailedHint: string;

  bubbleThinking: string;
  bubbleDone: string;
  bubbleCopiedPrompt: string;
  bubblePat: string;
  bubblePokeCheek: string;
  bubbleTouchTail: string;
  bubbleDizzy: string;
  bubbleClipboardInspire: string;
  bubbleEdgePeek: string;
  bubbleMorning: string;
  bubbleAfternoon: string;
  bubbleLateNight: string;
  bubbleComboCheer: string;
  bubbleSleepPopWake: string;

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

    settingsHubTitle: '偏好设置',
    settingsBackBtn: '返回',
    settingsTabAll: '全部',
    settingsTabSound: '音效曲库',
    settingsTabModel: '模型接口',
    settingsTabPet: '桌宠外观',
    settingsTabSystem: '联动快捷',
    settingsSystemSectionTitle: '面板习惯、吸附与外部联动',
    settingsPetSectionTitle: '桌宠外观与伴随互动',
    settingsSoundSectionTitle: '敲击音效与世界名曲曲库',
    autoClearToggleLabel: '打开面板自动清空上次输入',
    autoClearSubHint: '未复制的草稿可一键恢复，生成过程中绝不误清。',
    sfxMasterToggleLabel: '互动与反馈音效总开关',
    sfxTypingToggleLabel: '开启键盘敲击伴奏音效',
    sfxToneModeLabel: '敲击音色模式',
    sfxTonePebbleShort: '清脆石子音',
    sfxTonePianoShort: '古典三角钢琴',
    sfxToneMusicBoxShort: '晶莹八音盒',
    sfxToneChordFlowShort: '浮游和弦琴',
    sfxTonePebbleSub: '纯粹专注轴体',
    sfxTonePianoSub: '17首名曲连奏',
    sfxToneMusicBoxSub: '17首钢片琴音',
    sfxToneChordFlowSub: '和弦+石子底音',
    sfxTonePebbleHint: '高密度加长轴心石子触感，干脆利落零拖尾（默认专注档）。',
    sfxTonePianoHint: '17 首世界名曲真半音阶逐键演奏，兼容 8~12 键/秒快打与慢打，停手满 2 秒自动重回曲首。',
    sfxToneMusicBoxHint: '晶莹钢片琴/卡林巴音色演绎全部 17 首经典旋律，停手满 2 秒自动归零重开。',
    sfxToneChordFlowHint: 'Fmaj9–G6–Em7–Am9 无穷五声漫步 + 30% 石子触感底音。',
    sfxPianoPieceLabel: '选择演奏曲目',
    sfxSearchPlaceholder: '搜曲名 / 作曲家 / 拼音首字母 (如 kn、yg、肖邦、teq)…',
    sfxCatAll: '全部',
    sfxCatLively: '轻快',
    sfxCatSerene: '静谧',
    sfxCatLyrical: '抒情',
    sfxCatJoyful: '欢快',
    sfxAuditionBtn: '试听',
    sfxAutoCycleShort: '全曲轮换',
    sfxAutoCycleActiveDesc: '全曲库 17 首名曲智能顺序轮换',
    sfxEmptySearchHint: '未找到匹配曲目，试试搜作曲家或首字母缩写～',
    sfxResetFilterBtn: '清空筛选',
    pianoPieceFurElise: '致爱丽丝',
    pianoPieceOdeToJoy: '欢乐颂',
    pianoPieceMoonlight: '月光奏鸣曲',
    pianoPieceAutoCycle: '名曲轮换',
    sfxVolumeLabel: '音量',
    agentBridgeToggleLabel: 'Claude Code / Codex 完工提醒',
    agentBridgeCopyHookBtn: '复制 Hook',
    agentBridgeHookCopiedBtn: '已复制 ✓',
    agentBridgeTestBtn: '试演',
    agentBridgeHelperHint: '支持本机 127.0.0.1:27431 与 CLI --notify，任务完成或待确认时星奈即时欢呼提醒。',

    magicSectionTitle: '10 秒主动魔法优化',
    magicEnableLabel: '停手主动提示施法优化',
    magicEnableSubHint: '在外部输入框输入满 10 字并停手后，星奈轻声提示按快捷键原地优化替换（自动跳过终端与密码框）。',
    magicConsentLabel: '隐私授权：允许读取输入框发往模型',
    magicConsentSubHint: '仅在你主动按下魔法快捷键时读取当前输入框，剪贴板 350ms 无损还原，日志零明文留存。',
    magicIdleSecsLabel: '空闲提醒等待时长',
    magicShortcutLabel: '一键施法 / 取消快捷键',
    magicRoleLabel: '默认施法角色',
    magicDepthLabel: '施法思考深度',
    magicDepthAuto: '智能',
    magicTriageLabel: '门控式草稿口语消噪（零额外 RTT）',
    magicTriageAuto: '智能门控',
    magicTriageOn: '常开',
    magicTriageOff: '关闭',
    magicStatsSummary: (s) => `本机匿名统计：提醒 ${s.exposures} 次 · 施法 ${s.triggered} 次 · 原地写回 ${s.succeeded} 次 · 撤回 ${s.undone} 次`,

    companionToggle: '回应键盘与桌面活动',
    companionPrivacy: '仅在本机统计活动次数和停顿。活动数据不保存、不上传。关闭后停止采集。',
    companionPermission: 'macOS 需要辅助功能权限来读取窗口位置。你可以随时在系统设置中撤销授权。',
    companionProfile: '本地人格与台词配置',
    companionConfigError: '配置读取或校验失败。此处沿用上一次有效的配置。',
    companionBundledFallback: '配置读取或校验失败。此窗口使用内置配置试演。',
    companionSettingError: '无法读取或保存此设置，请重新打开设置再试。',
    petSkinTitle: '桌宠皮肤',
    petSkinHint: '选择后立即同步到桌面星奈，并在下次启动时保留。',
    companionPreview: {
      title: '情境试演',
      loading: '正在载入试演…',
      hint: '手动预览台词和动作。关闭活动回应也可试演。',
      scene: '情境',
      line: '台词',
      next: '下一句',
      replay: '重播',
      nextAction: '切换动作',
      expression: '表情',
      action: '动作',
      scenes: {
        arrive: '抵达窗沿', tap: '单次敲键', run: '连续敲键', burst: '快速敲键', sustain: '持续输入',
        pause: '短暂停顿', rest: '停笔休息', idle: '桌面空闲', longIdle: '长时间空闲', break: '休息提醒',
        night: '深夜相伴', leave: '离开窗沿',
      },
      lengths: { short: '短句', medium: '中句', long: '长句' },
      emotions: { calm: '平静', curious: '好奇', playful: '俏皮', focused: '专注', caring: '关切', sleepy: '困倦' },
      gestures: { still: '保持姿势', nod: '点头', ear: '侧耳', spark: '闪星' },
      poses: {
        peeking_loop: '趴在窗沿', peeking_listen_loop: '趴窗倾听', peeking_rest_loop: '枕袖歇息',
        idle: '趴桌托腮看屏', sleepy: '抱杯小憩呼吸',
      },
    },
    perchToggleLabel: '跟随外部输入框',
    perchAxGrantedBadge: '辅助功能已授权',
    perchAxGrantBtn: '前往开启权限',
    perchHelperHint: '需授权「辅助功能」以读取外部输入框位置（不读取输入内容）。',

    onboardingTitle: '欢迎遇见星奈 · 首次快速设置',
    onboardingSkipBtn: '先跳过，直接体验',
    onboardingPrevBtn: '上一步',
    onboardingNextBtn: '下一步',
    onboardingFinishBtn: '完成设置并开启 ✦',
    onboardingReopenLabel: '新手快速设置引导',
    onboardingReopenHint: '随时重新运行 3 步引导（模型密钥、敲击音效试听与辅助功能授权）。',
    onboardingReopenBtn: '重新打开引导',
    onboardingStep1Title: '1/3 · 配置 AI 模型密钥（可跳过）',
    onboardingStep1Desc: '配置密钥后即可使用专业提示词编译与 10 秒原地魔法优化；未配置也可先作为桌面伴写桌宠使用。',
    onboardingKeychainNote: '🔒 密钥只保存在本机配置目录（混淆存储，并非加密），只发送给你填写的模型接口。',
    onboardingStep2Title: '2/3 · 精选敲击伴奏与互动音效',
    onboardingStep2Desc: '已为你默认开启清脆石子音（专注档 42%），点击下方卡片即可实时试听切换：',
    onboardingStep3Title: '3/3 · 输入框跟随与对话线拖动',
    onboardingStep3Desc: '授权辅助功能后，星奈会自动趴在外部输入框沿上伴写，并支持沿对话线水平拖动调整位置。',
    onboardingRailTip: '✦ 交互小贴士：趴墙时左右拖动可沿对话线顺滑移动并自动记忆位置；Option + Space 随时唤出面板。',

    updaterSectionTitle: '版本更新与发布通道',
    updaterCurrentVersionBadge: (ver) => `当前 v${ver}`,
    settingsFooterBrand: (ver, channelLabel) =>
      `星奈 Sena Prompt Pet · v${ver} (${channelLabel})`,
    updaterChannelLabel: '更新通道',
    updaterChannelStable: '稳定版 (Stable)',
    updaterChannelBeta: '抢先版 (Beta)',
    updaterCheckBtn: '检查更新',
    updaterCheckingBtn: '检查中…',
    updaterUpToDateText: '当前已是最新版本',
    updaterNewVersionTitle: (ver) => `发现新版本 v${ver}`,
    updaterMandatoryBadge: '安全必更',
    updaterInstallBtn: '立即更新并安装',
    updaterInstallingBtn: '正在校验并安装…',
    updaterManualDownloadBtn: '前往浏览器下载安装包',
    updaterLaterBtn: '稍后提醒',
    updaterMirrorLabel: '国内/自定义 HTTPS 镜像源（可选，双源自动回退）',
    updaterMirrorPlaceholder: '留空使用内置双源，或填入自有 OSS/COS/CDN HTTPS 前缀…',
    updaterMirrorSavedTip: '镜像源已保存 ✓',

    inputPlaceholder: '输入或粘贴原始需求（⌘ + Enter 生成）…',
    pasteBtn: '粘贴',
    clearBtn: '清空',
    restoreDraftBtn: '恢复上次草稿',
    triageChipAuto: '梳理:智能',
    triageChipOn: '梳理:常开',
    triageChipOff: '梳理:关',
    triageChipTip: '门控式零漂移草稿消噪（点击切换 智能 / 常开 / 关闭）：仅在口语反悔、无标点长语音或粘连报错时单流梳理，校对/翻译/纯代码自动豁免',
    modeDirectShort: '直出',
    modeDeepShort: '思辨',
    modeDirectTip: '直出执行：直接编译结构化指令（⌘ + D 切换深度思辨）',
    modeDeepTip: '深度思辨：注入第一性原理、按需追问 3 方案分流与反方证伪（⌘ + D 切换）',
    generateBtn: '生成优化提示词',
    generatingBtn: '生成中…',
    missingDeepseekKeyHint: '请先填写 DeepSeek API Key',
    missingCustomFieldsHint: '请完整填写自定义接口的 Base URL、Model ID 与 API Key',
    emptyInputHint: '请先输入或粘贴需要优化的内容',

    outputLabel: '优化结果',
    triageSummaryPrefix: '✦ 已消噪梳理：',
    triageAmbiguityPrefix: '待对齐：',
    fidelityMissingPrefix: '原始硬约束词未显式出现：',
    fidelityAppendBtn: '补回硬约束',
    copyBtn: '复制提示词',
    copiedBtn: '已复制 ✓',
    copyHoldAltTip: '点击复制并回到原窗口（按住 Option 点击可保留窗口）',
    copyFailedHint: '写入系统剪贴板失败，请手动选中复制',

    bubbleThinking: '✦ 正在优化提示词…',
    bubbleDone: '✦ 优化完成！',
    bubbleCopiedPrompt: '✦ 已复制提示词～',
    bubblePat: '嘿嘿～随时点我优化提示词 ✦',
    bubblePokeCheek: '呜…别戳脸颊啦，鼓起来了 ✦',
    bubbleTouchTail: '呀！尾巴毛刚理顺呢～ ✦',
    bubbleDizzy: '晕乎乎…光标晃太快啦 @_@',
    bubbleClipboardInspire: '✦ 已收入剪贴板，点我可随时优化～',
    bubbleEdgePeek: '咦～屏幕外面藏着什么好玩的？✦',
    bubbleMorning: '早安～今天也一起精神满满地开工吧 ✦',
    bubbleAfternoon: '午后喝口热饮，放松一下肩膀吧 ☕',
    bubbleLateNight: '夜深啦，记得让眼睛稍微歇一歇哦 🌙',
    bubbleComboCheer: '哇～三连摸头杀！星彩礼花全开 ✦',
    bubbleSleepPopWake: '啵！呼呼泡泡破掉啦…揉揉眼睛醒醒神 ✦',

    wbTitle: '星奈 · 动作状态预览台',
    wbRatePrefix: '状态：',
    wbFlipSide: '切换停靠方向',
    wbHitbox: '显示碰撞区',
    wbCollapsedHint: '窗口已收起 — 点击「星奈」唤出提示词优化窗口',
    motionLabels: {
      idle: '趴桌托腮',
      typing: '手账伴写',
      peeking: '扒边伴写',
      dancing: '心流热舞',
      cooldown: 'Wink 收尾',
      browsing: '双手托腮',
      fidget: '灵动抖耳',
      sleepy: '抱杯小憩',
      pat: '摸头互动',
      poke_cheek: '戳脸鼓腮',
      tail_flick: '护尾轻甩',
      dizzy: '晃鼠眩晕',
      lifted: '拎起悬空',
      walking: '桌面轻漫步',
      edge_peek: '屏边探头',
      inspire_nod: '灵光点头',
      combo_cheer: '连击星彩欢呼',
      wake_blink: '戳泡揉眼醒神',
      thinking: '生成中',
      magic_cast: '释放魔法',
      happy: '完成欢呼',
      wave_hello: '挥爪招呼',
      stretch_break: '桌边伸展',
      sip_cocoa: '可可小啜',
      groom_ear: '理理耳毛',
      waiting_perk: '等你确认',
      console_concern: '担心你一下',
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

    settingsHubTitle: 'Preferences',
    settingsBackBtn: 'Back',
    settingsTabAll: 'All',
    settingsTabSound: 'Sound',
    settingsTabModel: 'Model',
    settingsTabPet: 'Pet',
    settingsTabSystem: 'System',
    settingsSystemSectionTitle: 'Panel Behavior, Perch & Integrations',
    settingsPetSectionTitle: 'Pet Appearance & Companion',
    settingsSoundSectionTitle: 'Typing Sound & Classical Library',
    autoClearToggleLabel: 'Auto-clear previous input on open',
    autoClearSubHint: 'Uncopied drafts remain 1-click restorable; active streams stay safe.',
    sfxMasterToggleLabel: 'Master interaction & typing audio',
    sfxTypingToggleLabel: 'Enable keyboard typing accompaniment',
    sfxToneModeLabel: 'Sound Engine',
    sfxTonePebbleShort: 'Crisp Pebble',
    sfxTonePianoShort: 'Concert Piano',
    sfxToneMusicBoxShort: 'Celesta Box',
    sfxToneChordFlowShort: 'Chord Flow',
    sfxTonePebbleSub: 'Pure tactile click',
    sfxTonePianoSub: '17 full classics',
    sfxToneMusicBoxSub: '17 celesta pieces',
    sfxToneChordFlowSub: 'Ambient + 30% click',
    sfxTonePebbleHint: 'Snappy long-pole pebble switch click with zero tail clutter.',
    sfxTonePianoHint: '17 public-domain classics in true 12-TET; supports fast bursts & resets after 2s idle.',
    sfxToneMusicBoxHint: 'Plays all 17 classics on crystalline celesta tines; resets cleanly after 2s idle.',
    sfxToneChordFlowHint: 'Endless Fmaj9–G6–Em7–Am9 pentatonic walk + 30% pebble click.',
    sfxPianoPieceLabel: 'Repertoire',
    sfxSearchPlaceholder: 'Search title, composer, or initials (e.g. mozart, chopin, kn)…',
    sfxCatAll: 'All',
    sfxCatLively: 'Lively',
    sfxCatSerene: 'Serene',
    sfxCatLyrical: 'Lyrical',
    sfxCatJoyful: 'Joyful',
    sfxAuditionBtn: 'Preview',
    sfxAutoCycleShort: 'Shuffle All',
    sfxAutoCycleActiveDesc: 'Auto-cycles through all 17 masterpieces',
    sfxEmptySearchHint: 'No matching pieces found.',
    sfxResetFilterBtn: 'Clear filter',
    pianoPieceFurElise: 'Für Elise',
    pianoPieceOdeToJoy: 'Ode to Joy',
    pianoPieceMoonlight: 'Moonlight',
    pianoPieceAutoCycle: 'Auto Cycle',
    sfxVolumeLabel: 'Volume',
    agentBridgeToggleLabel: 'Claude Code / Codex notifications',
    agentBridgeCopyHookBtn: 'Copy Hook',
    agentBridgeHookCopiedBtn: 'Copied ✓',
    agentBridgeTestBtn: 'Test',
    agentBridgeHelperHint: 'Supports local 127.0.0.1:27431 & CLI --notify to alert you on task completion or confirmation.',

    magicSectionTitle: '10s Proactive Magic Optimize',
    magicEnableLabel: 'Suggest magic optimization on idle',
    magicEnableSubHint: 'After typing ≥10 chars and pausing, Sena offers 1-shortcut in-place prompt optimization (skips terminals & passwords).',
    magicConsentLabel: 'Privacy Consent: Allow sending input to LLM',
    magicConsentSubHint: 'Reads focused input only when you press the magic shortcut; restores clipboard in 350ms with zero prompt logs.',
    magicIdleSecsLabel: 'Idle wait threshold',
    magicShortcutLabel: 'Cast / Cancel Shortcut',
    magicRoleLabel: 'Default Magic Role',
    magicDepthLabel: 'Thinking Mode',
    magicDepthAuto: 'Auto',
    magicTriageLabel: 'Gated Draft Triage (Zero Extra RTT)',
    magicTriageAuto: 'Auto Gate',
    magicTriageOn: 'Always On',
    magicTriageOff: 'Off',
    magicStatsSummary: (s) => `Local stats: Suggested ${s.exposures} · Cast ${s.triggered} · Applied ${s.succeeded} · Undone ${s.undone}`,

    companionToggle: 'React to keyboard and desktop activity',
    companionPrivacy: 'Counts activity and pauses on this device. Activity is never saved or uploaded. Turn off to stop collection.',
    companionPermission: 'macOS requires Accessibility access for window geometry. You can revoke access in System Settings at any time.',
    companionProfile: 'Local personality and dialogue configuration',
    companionConfigError: 'The configuration could not be read or validated. This window is using the last valid profile.',
    companionBundledFallback: 'The configuration could not be read or validated. This window is using the bundled profile for rehearsal.',
    companionSettingError: 'Could not load or save this setting. Reopen Settings to retry.',
    petSkinTitle: 'Desk Pet Skin',
    petSkinHint: 'Changes apply to the desktop pet immediately and persist for the next launch.',
    companionPreview: {
      title: 'Scene rehearsal',
      loading: 'Loading rehearsal…',
      hint: 'Try lines and actions here, even with activity reactions off.',
      scene: 'Scene',
      line: 'Line',
      next: 'Next line',
      replay: 'Replay',
      nextAction: 'Switch action',
      expression: 'Expression',
      action: 'Action',
      scenes: {
        arrive: 'Arrival', tap: 'Single key', run: 'Typing run', burst: 'Typing burst', sustain: 'Sustained typing',
        pause: 'Short pause', rest: 'Rest on the ledge', idle: 'Quiet desktop', longIdle: 'Long idle',
        break: 'Break reminder', night: 'Late night', leave: 'Departure',
      },
      lengths: { short: 'Short', medium: 'Medium', long: 'Long' },
      emotions: { calm: 'Calm', curious: 'Curious', playful: 'Playful', focused: 'Focused', caring: 'Caring', sleepy: 'Sleepy' },
      gestures: { still: 'Hold still', nod: 'Nod', ear: 'Tilt ears', spark: 'Twinkle' },
      poses: {
        peeking_loop: 'Perch on the ledge', peeking_listen_loop: 'Listen at the ledge', peeking_rest_loop: 'Rest on sleeves',
        idle: 'Chin-rest watching screen', sleepy: 'Warm mug cozy nap',
      },
    },
    perchToggleLabel: 'Follow External Input Box',
    perchAxGrantedBadge: 'Accessibility Granted',
    perchAxGrantBtn: 'Grant Permission',
    perchHelperHint:
      'Requires Accessibility permission to locate external input boxes (never reads text).',

    onboardingTitle: 'Welcome to Sena · Quick Setup',
    onboardingSkipBtn: 'Skip for now',
    onboardingPrevBtn: 'Back',
    onboardingNextBtn: 'Next',
    onboardingFinishBtn: 'Finish & Start ✦',
    onboardingReopenLabel: 'First-Launch Setup Guide',
    onboardingReopenHint: 'Re-run the 3-step setup wizard (API key, typing sound preview & Accessibility).',
    onboardingReopenBtn: 'Re-open Guide',
    onboardingStep1Title: '1/3 · Connect AI Model Key (Optional)',
    onboardingStep1Desc: 'Set an API key for structured prompt optimization & 10s Magic Cast, or skip to enjoy Sena as a desktop companion first.',
    onboardingKeychainNote: '🔒 Your key stays in the local config folder (obfuscated, not encrypted) and is sent only to the model API you configure.',
    onboardingStep2Title: '2/3 · Curated Typing & Companion Audio',
    onboardingStep2Desc: 'Crisp Pebble sound (42% focus volume) is enabled by default. Click any card to audition live:',
    onboardingStep3Title: '3/3 · Input Rim Perch & Rail Drag',
    onboardingStep3Desc: 'Grant Accessibility so Sena perches on external input rims and slides horizontally along the dialog line.',
    onboardingRailTip: '✦ Pro tip: Slide Sena horizontally along any input rim to adjust position; press Option + Space anytime.',

    updaterSectionTitle: 'Software Updates & Channel',
    updaterCurrentVersionBadge: (ver) => `Current v${ver}`,
    settingsFooterBrand: (ver, channelLabel) =>
      `Sena Prompt Pet · v${ver} (${channelLabel})`,
    updaterChannelLabel: 'Release Channel',
    updaterChannelStable: 'Stable',
    updaterChannelBeta: 'Beta',
    updaterCheckBtn: 'Check for Updates',
    updaterCheckingBtn: 'Checking…',
    updaterUpToDateText: 'You are on the latest version',
    updaterNewVersionTitle: (ver) => `Update v${ver} Available`,
    updaterMandatoryBadge: 'Required',
    updaterInstallBtn: 'Download & Install',
    updaterInstallingBtn: 'Verifying & Installing…',
    updaterManualDownloadBtn: 'Download Installer in Browser',
    updaterLaterBtn: 'Remind Later',
    updaterMirrorLabel: 'Custom HTTPS Update Mirror (Optional, Dual-Source Fallback)',
    updaterMirrorPlaceholder: 'Leave empty for built-in dual endpoints, or enter HTTPS CDN prefix…',
    updaterMirrorSavedTip: 'Mirror saved ✓',

    inputPlaceholder: 'Type or paste your request (⌘ + Enter to generate)…',
    pasteBtn: 'Paste',
    clearBtn: 'Clear',
    restoreDraftBtn: 'Restore draft',
    triageChipAuto: 'Triage:Auto',
    triageChipOn: 'Triage:On',
    triageChipOff: 'Triage:Off',
    triageChipTip: 'Gated Zero-Drift Draft Triage (click to cycle Auto / On / Off): denoises oral backtracks & unpunctuated streams in a single pass; auto-exempts proofreading & code',
    modeDirectShort: 'Direct',
    modeDeepShort: 'Deep',
    modeDirectTip: 'Direct Execution: compile structured instructions (⌘ + D to toggle)',
    modeDeepTip: 'Deep Rigor: first principles, conditional 3-option gate & red-team check (⌘ + D)',
    generateBtn: 'Generate Prompt',
    generatingBtn: 'Generating…',
    missingDeepseekKeyHint: 'Please enter your DeepSeek API Key',
    missingCustomFieldsHint: 'Please fill in Base URL, Model ID, and API Key',
    emptyInputHint: 'Please enter or paste text first',

    outputLabel: 'Optimized Prompt',
    triageSummaryPrefix: '✦ Cleaned intent: ',
    triageAmbiguityPrefix: 'Open ambiguity: ',
    fidelityMissingPrefix: 'Omitted hard token(s): ',
    fidelityAppendBtn: 'Append',
    copyBtn: 'Copy',
    copiedBtn: 'Copied ✓',
    copyHoldAltTip: 'Copy & return focus (hold Option to keep window open)',
    copyFailedHint: 'Clipboard write failed — please select and copy manually',

    bubbleThinking: '✦ Optimizing prompt…',
    bubbleDone: '✦ Prompt ready!',
    bubbleCopiedPrompt: '✦ Copied to clipboard~',
    bubblePat: 'Hehe~ Click me anytime to optimize prompts ✦',
    bubblePokeCheek: 'Mmph~ Don’t poke my cheeks! ✦',
    bubbleTouchTail: 'Eep! Careful with my fluffy tail~ ✦',
    bubbleDizzy: 'Whoa… spinning cursor made me dizzy @_@',
    bubbleClipboardInspire: '✦ Saved to clipboard — click me to polish it~',
    bubbleEdgePeek: 'Ooh~ What’s hiding past the screen edge? ✦',
    bubbleMorning: 'Good morning~ Ready for a great day together! ✦',
    bubbleAfternoon: 'Afternoon tea break~ Sip something warm ☕',
    bubbleLateNight: 'Getting late~ Remember to rest your eyes 🌙',
    bubbleComboCheer: 'Yay~ Triple-pat combo! Starlight confetti burst ✦',
    bubbleSleepPopWake: 'Pop! My snooze bubble burst… rubbing my eyes awake ✦',

    wbTitle: 'Sena · Motion State Preview',
    wbRatePrefix: 'State: ',
    wbFlipSide: 'Flip Side',
    wbHitbox: 'Hitbox',
    wbCollapsedHint: 'Window hidden — click Sena to open the Prompt Optimizer',
    motionLabels: {
      idle: 'Chin-Rest Watch',
      typing: 'Note Rhythm',
      peeking: 'Input Perch',
      dancing: 'Flow Dance',
      cooldown: 'Wink Cooldown',
      browsing: 'Double Chin-Cup',
      fidget: 'Ear Fidget',
      sleepy: 'Warm Mug Nap',
      pat: 'Head Pat',
      poke_cheek: 'Cheek Poke',
      tail_flick: 'Tail Hug',
      dizzy: 'Dizzy Swirl',
      lifted: 'Lifted Dangle',
      walking: 'Desktop Stroll',
      edge_peek: 'Edge Peek',
      inspire_nod: 'Eureka Nod',
      combo_cheer: 'Combo Star Cheer',
      wake_blink: 'Bubble-Pop Wake',
      thinking: 'Generating',
      magic_cast: 'Magic Cast',
      happy: 'Happy Done',
      wave_hello: 'Paw Wave',
      stretch_break: 'Desk Stretch',
      sip_cocoa: 'Cocoa Sip',
      groom_ear: 'Ear Grooming',
      waiting_perk: 'Waiting for You',
      console_concern: 'A Little Worried',
    },
  },
};
