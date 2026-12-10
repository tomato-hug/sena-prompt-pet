import type { AppLocale, PetMotionState } from './types.ts';
import type { DialogueLine, Emotion, Gesture, Scene, WallClip } from '../companion/contracts.ts';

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
  roleMoreBtn: (count: number) => string;
  rolePopoverTitle: string;
  rolePinTip: string;
  roleUnpinTip: string;
  roleResetOrderBtn: string;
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
  modeOfficialRelayLabel: string;
  modeDeepseekLabel: string;
  modeCustomLabel: string;
  officialRelayCardTitle: string;
  officialRelayCardSub: string;
  officialRelayQuotaBadge: string;
  officialRelayPrivacyStatement: string;
  officialRelayEndpointLabel: string;
  officialRelayEndpointPlaceholder: string;
  officialRelaySwitchByokBtn: string;
  skinPackImportBtn: string;
  skinPackImportingBtn: string;
  skinPackDeleteBtn: string;
  skinPackHint: string;
  officialRelayGovernanceTitle: string;
  modelQuickPopoverTitle: string;
  modelQuickScopeHint: (shortcut: string) => string;
  modelQuickManageBtn: string;
  modelQuickSwitchAction: string;
  modelQuickSetupAction: string;
  modelCardInspectHint: string;
  modelCardSetActiveBtn: string;
  modelCardTestOnlyBtn: string;
  modelCardVerifyAndActivateBtn: string;
  modelCardActivateNowBtn: string;
  modelCardSaveAndReverifyBtn: string;
  modelCardRevertDraftBtn: string;
  modelCardForceActivateBtn: string;
  modelCardDraftUnsavedTag: string;
  onboardingWelcomeFreeStart: string;
  modelNameLabel: string;
  customModelPlaceholder: string;
  apiBaseUrlLabel: string;
  customBaseUrlPlaceholder: string;
  testConnBtn: string;
  testingConnBtn: string;
  shortcutLabel: string;
  shortcutApplyBtn: string;
  shortcutApplied: string;

  helpManualTip: string;
  helpManualTitle: string;
  helpManualSub: string;
  helpManualReplayWizardBtn: string;
  l2DeepModeTipText: (shortcut: string) => string;
  l2DeepModeRevertBtn: string;
  l2GotItBtn: string;
  l2LowQuotaText: (remaining: number, limit: number) => string;
  l2LowQuotaSwitchReadyBtn: string;
  l2LowQuotaSetupKeyBtn: string;
  l2LowQuotaMuteMonthTip: string;
  l3WhatsNewPetCopy: (ver: string) => string;
  l3WhatsNewPanelCopy: (ver: string) => string;
  l3WhatsNewOpenBtn: string;
  l3WhatsNewDismissTip: string;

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
  perchSelfCheckBtn: string;
  perchSelfCheckingBtn: string;
  hintScopeAndPrivacy: string;
  hintRulesAndQuota: string;
  hintToneDetail: string;
  hintMagicRulesAndStats: string;
  hintOnboardingProgress: string;
  hintMoreInfo: string;
  hintCollapseInfo: string;

  onboardingTitle: string;
  onboardingSkipBtn: string;
  onboardingPrevBtn: string;
  onboardingNextBtn: string;
  onboardingFinishBtn: string;
  onboardingReopenLabel: string;
  onboardingReopenHint: string;
  onboardingReopenBtn: string;
  onboardingWelcomeHeadline: string;
  onboardingWelcomeSub: string;
  onboardingPrivacyLocal: string;
  onboardingPrivacyEndpoint: string;
  onboardingPrivacyNoTracking: string;
  onboardingWelcomeHaveKey: string;
  onboardingWelcomeNoKey: string;
  onboardingWelcomeSelfSetup: string;
  onboardingOwnKeyToggleOpen: string;
  onboardingOwnKeyToggleClose: string;
  onboardingKeyTitle: string;
  onboardingKeyOnlyTitle: string;
  onboardingKeyDesc: string;
  onboardingKeyAutoTestHint: string;
  onboardingNoKeyLink: string;
  onboardingGetKeyTitle: string;
  onboardingGetKeyStep1: string;
  onboardingGetKeyStep2: string;
  onboardingGetKeyStep3: string;
  onboardingGetKeyOpenBtn: string;
  onboardingGetKeyBack: string;
  onboardingLaterBtn: string;
  onboardingCloseBtn: string;
  onboardingPracticeTitle: string;
  onboardingPracticeDesc: string;
  onboardingPracticeSample: string;
  onboardingPracticeRunBtn: string;
  onboardingPracticeRunning: string;
  onboardingPracticeNeedKey: string;
  onboardingPracticeBusy: string;
  onboardingPracticeModeTip: string;
  onboardingPermissionTitle: string;
  onboardingPermissionDesc: string;
  onboardingPermissionTryHint: string;
  onboardingReadyStepTitle: string;
  onboardingReadyWinBadge: string;
  onboardingReadyWinDesc: string;
  onboardingDormantStarTip: string;
  onboardingSoundTitle: string;
  onboardingSoundDesc: string;
  onboardingSoundPrivacy: string;
  onboardingMuteBtn: string;
  onboardingUnmuteBtn: string;
  onboardingChecklistModel: string;
  onboardingChecklistPermission: string;
  onboardingChecklistFirstMagic: string;

  updaterSectionTitle: string;
  updaterCurrentVersionBadge: (ver: string) => string;
  settingsFooterBrand: (ver: string, channelLabel: string) => string;
  settingsAboutStarLink: string;
  starPromptCopy: (n: number) => string;
  starPromptGoBtn: string;
  starPromptNeverBtn: string;
  starPromptLaterTip: string;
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
  bubbleRestMorningWake: string;
  bubbleRestBreakfast: string;
  bubbleRestNoonMeal: string;
  bubbleRestAfternoonTea: string;
  bubbleRestEveningDinner: string;
  bubbleRestNightStudy: string;
  bubbleRestNightWishStar: string;
  bubbleRestBedtimeSleep: string;
  bubblePostFocusStar: string;
  bubbleComboCheer: string;
  bubbleSleepPopWake: string;

  wbTitle: string;
  wbRatePrefix: string;
  wbFlipSide: string;
  wbHitbox: string;
  wbCircadianRestOn: string;
  wbCircadianRestOff: string;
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
    roleMoreBtn: (count: number) => `更多 +${count}`,
    rolePopoverTitle: '全部专业角色 · 图钉置顶常用',
    rolePinTip: '置顶到常用排（最多 3 个）',
    roleUnpinTip: '取消常用置顶',
    roleResetOrderBtn: '恢复默认排序',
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
    modeOfficialRelayLabel: '官方免费 (100次/月)',
    modeDeepseekLabel: '自带 DeepSeek',
    modeCustomLabel: '自定义接口',
    officialRelayCardTitle: '官方中转免费版 · 免注册即开即用',
    officialRelayCardSub: '每月免费 100 次（自然月自动重置），随时可切「自带 Key」免费不限次。',
    officialRelayQuotaBadge: '本月剩余 {remaining} / {limit} 次',
    officialRelayPrivacyStatement: '官方中转不存储文本；自带 Key 直连数据不经我方服务器',
    officialRelayEndpointLabel: '中转网关地址（可选，自建网关覆盖）',
    officialRelayEndpointPlaceholder: '留空使用默认官方免费通道',
    officialRelaySwitchByokBtn: '切换自带 Key（免费不限次）',
    skinPackImportBtn: '导入皮肤包 (.sena-skin)',
    skinPackImportingBtn: '校验并导入中…',
    skinPackDeleteBtn: '删除此皮肤包',
    skinPackHint: '支持导入社区 .sena-skin 角色皮肤包（纯透明 PNG 序列帧 + manifest.json，零代码执行）。',
    officialRelayGovernanceTitle: '额度规则与脱敏设备标识说明',
    modelQuickPopoverTitle: '当前模型通道',
    modelQuickScopeHint: (shortcut) => `同步作用于面板与 ${shortcut} 跨应用施法`,
    modelQuickManageBtn: '接口设置',
    modelQuickSwitchAction: '切换使用',
    modelQuickSetupAction: '去配置 →',
    modelCardInspectHint: '展开查看不改变在用接口',
    modelCardSetActiveBtn: '设为在用',
    modelCardTestOnlyBtn: '仅测试连接',
    modelCardVerifyAndActivateBtn: '测试并设为当前使用',
    modelCardActivateNowBtn: '立即设为当前使用',
    modelCardSaveAndReverifyBtn: '保存并重新验证',
    modelCardRevertDraftBtn: '撤销修改',
    modelCardForceActivateBtn: '强制设为在用（跳过测试）',
    modelCardDraftUnsavedTag: '草稿未保存',
    onboardingWelcomeFreeStart: '零配置直接体验第一次优化 ✦',
    modelNameLabel: '模型标识 (Model ID)',
    customModelPlaceholder: '例如：gpt-4o-mini / qwen-plus',
    apiBaseUrlLabel: '接口地址 (Base URL)',
    customBaseUrlPlaceholder: 'https://api.example.com/v1',
    testConnBtn: '测试连接',
    testingConnBtn: '测试中…',
    shortcutLabel: '全局唤出快捷键',
    shortcutApplyBtn: '更新',
    shortcutApplied: '已生效',

    helpManualTip: '快捷键与玩法手册',
    helpManualTitle: '快捷键与玩法速查',
    helpManualSub: '随时按 Esc 返回面板，零打断常驻相伴',
    helpManualReplayWizardBtn: '重走 3 步引导',
    l2DeepModeTipText: (shortcut) => `✦ 已开启「思辨」深度：自动注入第一性原理校准、按需 3 方案分流与反方自证伪（按角色独立记忆，按 ${shortcut} 可切回直出）。`,
    l2DeepModeRevertBtn: '切回直出',
    l2GotItBtn: '知道了',
    l2LowQuotaText: (remaining, limit) => `本月官方免费额度仅剩 ${remaining}/${limit} 次，提前接入自带 Key 可无缝不限次使用。`,
    l2LowQuotaSwitchReadyBtn: '一键切至自带 Key',
    l2LowQuotaSetupKeyBtn: '提前配置自带 Key →',
    l2LowQuotaMuteMonthTip: '本月不再提醒',
    l3WhatsNewPetCopy: (ver) => `✦ 已升级 v${ver}：底栏三色灯速切接口 · 顶栏 ? 快捷键手册`,
    l3WhatsNewPanelCopy: (ver) => `✦ v${ver} 新特性：底栏三色灯速切接口 · 顶栏 ? 玩法速查手册`,
    l3WhatsNewOpenBtn: '查看新特性',
    l3WhatsNewDismissTip: '不再提示本版本',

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
    perchSelfCheckBtn: '伴读自检',
    perchSelfCheckingBtn: '自检中…',
    hintScopeAndPrivacy: '作用域与隐私',
    hintRulesAndQuota: '额度与匿名标识规则',
    hintToneDetail: '音色说明',
    hintMagicRulesAndStats: '规则与统计',
    hintOnboardingProgress: '进度清单',
    hintMoreInfo: '查看说明',
    hintCollapseInfo: '收起说明',

    onboardingTitle: '欢迎遇见星奈 · 首次快速设置',
    onboardingSkipBtn: '先跳过，直接体验',
    onboardingPrevBtn: '上一步',
    onboardingNextBtn: '下一步',
    onboardingFinishBtn: '完成设置并开启 ✦',
    onboardingReopenLabel: '新手引导',
    onboardingReopenHint: '还没完成的项目会显示在下面，也可以随时重新走一遍引导。',
    onboardingReopenBtn: '重新打开引导',
    onboardingWelcomeHeadline: '选中写得乱的一段，按 {shortcut}，星奈原地帮你改好',
    onboardingWelcomeSub: '已默认开启官方免费通道（每月 100 次，免注册零配置），也可随时接入你自己的 API Key 免费不限次使用。',
    onboardingPrivacyLocal: '🔒 自带密钥仅保存在本机配置目录（混淆存储，并非加密）',
    onboardingPrivacyEndpoint: '🛡️ 官方中转不存储文本；自带 Key 直连数据不经我方服务器',
    onboardingPrivacyNoTracking: '🙈 免注册、无广告、不追踪',
    onboardingWelcomeHaveKey: '我有 API Key',
    onboardingWelcomeNoKey: '我还没有 Key',
    onboardingWelcomeSelfSetup: '我自己去设置里配',
    onboardingOwnKeyToggleOpen: '配置我自己的 API Key（免费不限次）',
    onboardingOwnKeyToggleClose: '收起自带 Key 配置',
    onboardingKeyTitle: '连接你的模型',
    onboardingKeyOnlyTitle: '还差一步：填好模型密钥就能用',
    onboardingKeyDesc: '默认用 DeepSeek；也可以选「自定义」接入任意 OpenAI 兼容接口。',
    onboardingKeyAutoTestHint: '粘贴后会自动测一次连接（只发一个字，几乎不耗额度）。',
    onboardingNoKeyLink: '还没有 Key？',
    onboardingGetKeyTitle: '三步拿到 DeepSeek API Key',
    onboardingGetKeyStep1: '打开 DeepSeek 开放平台，注册或登录',
    onboardingGetKeyStep2: '在「API keys」页面点「创建 API key」，复制 sk- 开头的那串',
    onboardingGetKeyStep3: '回到这里粘贴。按量计费，余额不足时需要先在平台充值',
    onboardingGetKeyOpenBtn: '打开 DeepSeek 开放平台',
    onboardingGetKeyBack: '我拿到了，去填写',
    onboardingLaterBtn: '稍后再填',
    onboardingCloseBtn: '关闭',
    onboardingPracticeTitle: '先试一次',
    onboardingPracticeDesc: '下面是一段随手写的需求，可以改成你自己的。点按钮看星奈怎么改写：',
    onboardingPracticeSample: '帮我写个周报 就是这周主要做了登录页改版 然后修了几个bug 下周打算做支付 语气别太正式',
    onboardingPracticeRunBtn: '让星奈改写',
    onboardingPracticeRunning: '改写中…',
    onboardingPracticeNeedKey: '需要先连上模型才能试。也可以跳过，之后随时在设置里补上。',
    onboardingPracticeBusy: '上一次生成还没结束，请稍候再试。',
    onboardingPracticeModeTip: '默认使用「{direct}」直出可用指令；遇到复杂方案决策时，按 {toggle} 可秒切「{deep}」深度思辨（每类任务独立记忆）。',
    onboardingPermissionTitle: '让 {shortcut} 在其他应用里也能用',
    onboardingPermissionDesc: '{shortcut} 需要读取并写回你当前输入框里的文字，请在「系统设置 → 隐私与安全性 → 辅助功能」里允许星奈（授权后自动打勾）。',
    onboardingPermissionTryHint: '已授权！去任意应用选中一段文字，按 {shortcut} 试试。',
    onboardingReadyStepTitle: '跨应用施法与低打扰守护',
    onboardingReadyWinBadge: '跨应用施法已就绪',
    onboardingReadyWinDesc: '在任意应用输入满 10 字停手（或选中文字）按 {shortcut} 即可原地改写，再按一次撤回。',
    onboardingDormantStarTip: '💡 开会或游戏免打扰：对星奈「双击右键」即可化为半透明微星休眠（下方鼠标完全穿透），再次双击右键唤醒；点击顶栏「?」可随时回看全部手势与快捷键。',
    onboardingSoundTitle: '敲击音效（可选）',
    onboardingSoundDesc: '默认开启清脆石子音，点卡片可以试听切换；开会或录屏时可以一键静音。',
    onboardingSoundPrivacy: '🔒 只感知「按了键」这件事来配音，不记录按了哪个键，也不上传。',
    onboardingMuteBtn: '全部静音',
    onboardingUnmuteBtn: '打开音效',
    onboardingChecklistModel: '连上模型（测试连接通过）',
    onboardingChecklistPermission: '允许辅助功能',
    onboardingChecklistFirstMagic: '在任意应用里用一次 {shortcut}',

    updaterSectionTitle: '版本更新与发布通道',
    updaterCurrentVersionBadge: (ver) => `当前 v${ver}`,
    settingsFooterBrand: (ver, channelLabel) =>
      `星奈 Sena Prompt Pet · v${ver} (${channelLabel})`,
    settingsAboutStarLink: '⭐ 在 GitHub 上支持星奈',
    starPromptCopy: (n) =>
      `星奈已经帮你优化了 ${n} 次啦 ⭐ 去 GitHub 点个 Star，能帮我被更多人看到（在冲 50 Star 上 Product Hunt）`,
    starPromptGoBtn: '去 Star ⭐',
    starPromptNeverBtn: '不再提醒',
    starPromptLaterTip: '下次再说',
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

    inputPlaceholder: '输入原始需求（⌘+Enter 生成）…',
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
    bubbleRestMorningWake: '哈啊…早安呀！伸个大大的懒腰，今天也元气满满陪你开工 ✦',
    bubbleRestBreakfast: '早饭时间到～脆烤吐司配温牛奶，你也记得吃口热乎早饭哟 🍞',
    bubbleRestNoonMeal: '午饭时间到啦～星奈先吃口热乎乎的星月便当补充能量！',
    bubbleRestAfternoonTea: '午后休息一下，吹吹热气抿口暖茶，脑子会更清醒哟 ☕',
    bubbleRestEveningDinner: '晚饭开动啦～先吹凉一勺暖心热汤，忙了一天好好犒劳自己吧 🍜',
    bubbleRestNightStudy: '夜晚静悄悄的，翻翻伴读手账记下今天的灵光吧 ✦',
    bubbleRestNightWishStar: '夜色好温柔呀…接住一颗小愿星深呼吸，准备收工休息吧 ✨',
    bubbleRestBedtimeSleep: '夜深啦…星奈先钻进小星月被窝睡个好觉，你也早点休息呀 🌙',
    bubblePostFocusStar: '刚刚那段专注好棒呀～捧颗小星光陪你深呼吸放松一下 ✦',
    bubbleSleepPopWake: '啵！呼呼泡泡破掉啦…揉揉眼睛醒醒神 ✦',

    wbTitle: '星奈 · 动作状态预览台',
    wbRatePrefix: '状态：',
    wbFlipSide: '切换停靠方向',
    wbHitbox: '显示碰撞区',
    wbCircadianRestOn: '时段姿态：开启',
    wbCircadianRestOff: '时段姿态：关闭',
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
      read_book: '翻书研读',
      catch_star: '摘星深呼吸',
      rest_morning_wake: '早起伸懒腰',
      rest_breakfast: '早上吃早饭',
      rest_noon_meal: '中午吃便当',
      rest_afternoon_tea: '下午喝暖茶',
      rest_evening_dinner: '晚上喝热汤',
      rest_bedtime_sleep: '盖铺盖睡觉',
      rest_bedtime_toss: '被窝小翻身',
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
    roleMoreBtn: (count: number) => `More +${count}`,
    rolePopoverTitle: 'All Expert Roles · Pin Favorites',
    rolePinTip: 'Pin to shelf (up to 3)',
    roleUnpinTip: 'Unpin from shelf',
    roleResetOrderBtn: 'Reset default order',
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
    modeOfficialRelayLabel: 'Free Relay (100/mo)',
    modeDeepseekLabel: 'BYOK DeepSeek',
    modeCustomLabel: 'Custom API',
    officialRelayCardTitle: 'Official Free Relay · Zero-Config Ready',
    officialRelayCardSub: '100 free optimizations per calendar month (no sign-up). Switch to Bring-Your-Own-Key anytime for unlimited free usage.',
    officialRelayQuotaBadge: '{remaining} / {limit} left this month',
    officialRelayPrivacyStatement: 'Official relay never stores your text; Bring-Your-Own-Key connects directly without touching our servers.',
    officialRelayEndpointLabel: 'Relay Gateway URL (optional override)',
    officialRelayEndpointPlaceholder: 'Leave empty for default official channel',
    officialRelaySwitchByokBtn: 'Switch to Own Key (Free & Unlimited)',
    skinPackImportBtn: 'Import Skin Pack (.sena-skin)',
    skinPackImportingBtn: 'Validating & importing…',
    skinPackDeleteBtn: 'Remove skin pack',
    skinPackHint: 'Supports .sena-skin community packs (transparent PNG sprite frames + manifest.json, zero code execution).',
    officialRelayGovernanceTitle: 'Quota Rules & Anonymized Device ID',
    modelQuickPopoverTitle: 'Active Model Channel',
    modelQuickScopeHint: (shortcut) => `Synced across panel & ${shortcut} cross-app magic`,
    modelQuickManageBtn: 'API Settings',
    modelQuickSwitchAction: 'Switch',
    modelQuickSetupAction: 'Configure →',
    modelCardInspectHint: 'Expanding a card never changes active API',
    modelCardSetActiveBtn: 'Set Active',
    modelCardTestOnlyBtn: 'Test Only',
    modelCardVerifyAndActivateBtn: 'Verify & Set Active',
    modelCardActivateNowBtn: 'Set Active Now',
    modelCardSaveAndReverifyBtn: 'Save & Re-verify',
    modelCardRevertDraftBtn: 'Revert',
    modelCardForceActivateBtn: 'Force Set Active (Skip Test)',
    modelCardDraftUnsavedTag: 'Unsaved draft',
    onboardingWelcomeFreeStart: 'Try First Optimization Now (Zero Setup) ✦',
    modelNameLabel: 'Model ID',
    customModelPlaceholder: 'e.g. gpt-4o-mini / claude-3-5-haiku',
    apiBaseUrlLabel: 'Base URL',
    customBaseUrlPlaceholder: 'https://api.example.com/v1',
    testConnBtn: 'Test Connection',
    testingConnBtn: 'Testing…',
    shortcutLabel: 'Global Shortcut',
    shortcutApplyBtn: 'Apply',
    shortcutApplied: 'Saved',

    helpManualTip: 'Shortcuts & Quick Guide',
    helpManualTitle: 'Shortcuts & Quick Guide',
    helpManualSub: 'Press Esc anytime to return to the optimizer',
    helpManualReplayWizardBtn: 'Replay 3-Step Guide',
    l2DeepModeTipText: (shortcut) => `✦ Deep Rigor enabled: adds first-principles calibration, 3-option branching & red-team self-check (remembered per role; press ${shortcut} for Direct).`,
    l2DeepModeRevertBtn: 'Back to Direct',
    l2GotItBtn: 'Got it',
    l2LowQuotaText: (remaining, limit) => `Only ${remaining}/${limit} free monthly uses left — add your own API key anytime for unlimited access.`,
    l2LowQuotaSwitchReadyBtn: 'Switch to Saved Key',
    l2LowQuotaSetupKeyBtn: 'Set Up Own Key →',
    l2LowQuotaMuteMonthTip: 'Mute for this month',
    l3WhatsNewPetCopy: (ver) => `✦ Updated to v${ver}: 1-click API health switcher & top-bar ? quick guide`,
    l3WhatsNewPanelCopy: (ver) => `✦ New in v${ver}: Bottom API health switcher · Top-bar ? shortcut guide`,
    l3WhatsNewOpenBtn: "See What's New",
    l3WhatsNewDismissTip: 'Dismiss for this version',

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
    perchSelfCheckBtn: 'Self-Check',
    perchSelfCheckingBtn: 'Checking…',
    hintScopeAndPrivacy: 'Scope & Privacy',
    hintRulesAndQuota: 'Quota & Device ID Rules',
    hintToneDetail: 'Sound Details',
    hintMagicRulesAndStats: 'Rules & Stats',
    hintOnboardingProgress: 'Progress',
    hintMoreInfo: 'Show details',
    hintCollapseInfo: 'Hide details',

    onboardingTitle: 'Welcome to Sena · Quick Setup',
    onboardingSkipBtn: 'Skip for now',
    onboardingPrevBtn: 'Back',
    onboardingNextBtn: 'Next',
    onboardingFinishBtn: 'Finish & Start ✦',
    onboardingReopenLabel: 'First-Launch Setup Guide',
    onboardingReopenHint: 'Unfinished items are listed below; you can re-run the guide anytime.',
    onboardingReopenBtn: 'Re-open Guide',
    onboardingWelcomeHeadline: 'Select some messy text, press {shortcut}, and Sena rewrites it in place',
    onboardingWelcomeSub: 'Official Free Relay (100/month, no sign-up) is enabled out of the box—or connect your own API key anytime for unlimited free usage.',
    onboardingPrivacyLocal: '🔒 Your own API key stays in the local config folder (obfuscated, not encrypted)',
    onboardingPrivacyEndpoint: '🛡️ Official relay never stores your text; Bring-Your-Own-Key connects directly without touching our servers.',
    onboardingPrivacyNoTracking: '🙈 No sign-up, no ads, no tracking',
    onboardingWelcomeHaveKey: 'I have an API key',
    onboardingWelcomeNoKey: 'I don\'t have a key yet',
    onboardingWelcomeSelfSetup: 'I\'ll set it up in Settings myself',
    onboardingOwnKeyToggleOpen: 'Use my own API Key (free & unlimited)',
    onboardingOwnKeyToggleClose: 'Hide own API Key setup',
    onboardingKeyTitle: 'Connect your model',
    onboardingKeyOnlyTitle: 'One more step: add your model key to use this',
    onboardingKeyDesc: 'DeepSeek by default; choose Custom for any OpenAI-compatible API.',
    onboardingKeyAutoTestHint: 'We test the connection right after you paste (one tiny request, almost free).',
    onboardingNoKeyLink: 'Don\'t have a key?',
    onboardingGetKeyTitle: 'Get a DeepSeek API key in three steps',
    onboardingGetKeyStep1: 'Open the DeepSeek platform and sign up or sign in',
    onboardingGetKeyStep2: 'On the "API keys" page, create a key and copy the string starting with sk-',
    onboardingGetKeyStep3: 'Paste it here. Usage is pay-as-you-go; top up on the platform if your balance runs out',
    onboardingGetKeyOpenBtn: 'Open DeepSeek platform',
    onboardingGetKeyBack: 'Got it, enter key',
    onboardingLaterBtn: 'Later',
    onboardingCloseBtn: 'Close',
    onboardingPracticeTitle: 'Try it once',
    onboardingPracticeDesc: 'Here is a quickly typed request—edit it if you like, then see how Sena rewrites it:',
    onboardingPracticeSample: 'write my weekly update mostly did the login page redesign fixed a few bugs next week payments keep it casual',
    onboardingPracticeRunBtn: 'Rewrite with Sena',
    onboardingPracticeRunning: 'Rewriting…',
    onboardingPracticeNeedKey: 'Connect a model first to try this. You can also skip and add it in Settings anytime.',
    onboardingPracticeBusy: 'A previous request is still running—please try again in a moment.',
    onboardingPracticeModeTip: 'Default "{direct}" gives ready-to-run prompts; press {toggle} anytime for "{deep}" first-principles rigor (remembered per role).',
    onboardingPermissionTitle: 'Make {shortcut} work in other apps',
    onboardingPermissionDesc: '{shortcut} reads and writes back text in your current input box—allow Sena under System Settings → Privacy & Security → Accessibility.',
    onboardingPermissionTryHint: 'Granted! Select text in any app and press {shortcut}.',
    onboardingReadyStepTitle: 'Cross-App Magic & Low-Noise Guard',
    onboardingReadyWinBadge: 'Cross-App Ready',
    onboardingReadyWinDesc: 'Pause after ≥10 chars (or select text) in any app and press {shortcut} to rewrite in place; press again to undo.',
    onboardingDormantStarTip: '💡 Zero distraction in meetings or games: double right-click Sena to collapse into a click-through Dormant Star (double right-click again to wake). Click "?" in the top bar anytime for all shortcuts.',
    onboardingSoundTitle: 'Typing sounds (optional)',
    onboardingSoundDesc: 'Crisp Pebble is on by default. Click a card to audition; mute in one click for meetings or recordings.',
    onboardingSoundPrivacy: '🔒 Sounds react only to the fact that a key was pressed—which key is never recorded or uploaded.',
    onboardingMuteBtn: 'Mute all',
    onboardingUnmuteBtn: 'Turn sounds on',
    onboardingChecklistModel: 'Model connected (test passed)',
    onboardingChecklistPermission: 'Accessibility allowed',
    onboardingChecklistFirstMagic: 'Use {shortcut} once in any app',

    updaterSectionTitle: 'Software Updates & Channel',
    updaterCurrentVersionBadge: (ver) => `Current v${ver}`,
    settingsFooterBrand: (ver, channelLabel) =>
      `Sena Prompt Pet · v${ver} (${channelLabel})`,
    settingsAboutStarLink: '⭐ Support Sena on GitHub',
    starPromptCopy: (n) =>
      `Sena has optimized ${n} prompts for you ⭐ Star us on GitHub to help more people find me (aiming for 50 Stars for Product Hunt)`,
    starPromptGoBtn: 'Star ⭐',
    starPromptNeverBtn: "Don't ask again",
    starPromptLaterTip: 'Maybe later',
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

    inputPlaceholder: 'Enter raw request (⌘+Enter)…',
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
    bubbleRestMorningWake: 'Yaaawn… Good morning! Big stretch—ready to tackle today together ✦',
    bubbleRestBreakfast: 'Breakfast time~ Crispy butter toast and warm milk to start the morning right 🍞',
    bubbleRestNoonMeal: 'Lunch break! Enjoying a warm starlight bento to recharge~',
    bubbleRestAfternoonTea: 'Afternoon tea time—gently blowing the steam for a cozy sip ☕',
    bubbleRestEveningDinner: 'Dinner is served~ Blowing on a warm spoonful of soup after a busy day 🍜',
    bubbleRestNightStudy: 'Quiet evening hours—flipping through my study notes for a spark of inspiration ✦',
    bubbleRestNightWishStar: 'Such a gentle night sky… catching a little wish-star to unwind before bed ✨',
    bubbleRestBedtimeSleep: 'Getting late… tucking into my starlight quilt now. Rest early too 🌙',
    bubblePostFocusStar: 'Nice focus streak~ Cupping a little starlight for a calm deep breath together ✦',
    bubbleSleepPopWake: 'Pop! My snooze bubble burst… rubbing my eyes awake ✦',

    wbTitle: 'Sena · Motion State Preview',
    wbRatePrefix: 'State: ',
    wbFlipSide: 'Flip Side',
    wbHitbox: 'Hitbox',
    wbCircadianRestOn: 'Circadian Poses: ON',
    wbCircadianRestOff: 'Circadian Poses: OFF',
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
      read_book: 'Study Book',
      catch_star: 'Catch Star',
      rest_morning_wake: 'Morning Wake',
      rest_breakfast: 'Breakfast',
      rest_noon_meal: 'Noon Bento',
      rest_afternoon_tea: 'Afternoon Tea',
      rest_evening_dinner: 'Evening Dinner',
      rest_bedtime_sleep: 'Quilt Sleep',
      rest_bedtime_toss: 'Sleep Toss',
    },
  },
};
