import type { AppLocale, OnboardingStatus } from './types.ts';

export type CompactWizardStep = 'welcome' | 'practice' | 'ready';

export type HelpManualTabId = 'core' | 'gestures' | 'roles' | 'whats_new';

export interface HelpManualItem {
  id: string;
  kbd?: string;
  title: string;
  desc: string;
}

export interface HelpManualTab {
  id: HelpManualTabId;
  label: string;
  items: HelpManualItem[];
}

export function detectIsMac(): boolean {
  return typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent);
}

/** 把 "Alt+E" 这类存储格式转成当前系统习惯的显示方式。 */
export function formatShortcutForDisplay(raw: string, isMac: boolean): string {
  const parts = (raw || 'Alt+E')
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (!isMac) return parts.join('+');
  const map: Record<string, string> = {
    alt: '⌥',
    option: '⌥',
    cmd: '⌘',
    command: '⌘',
    super: '⌘',
    meta: '⌘',
    commandorcontrol: '⌘',
    ctrl: '⌃',
    control: '⌃',
    shift: '⇧',
    space: 'Space',
  };
  return parts
    .map((p) => map[p.toLowerCase()] ?? (p.length === 1 ? p.toUpperCase() : p))
    .join('');
}

/**
 * L1 极简首启引导固定 3 步（<= 60 秒）：
 * 1. welcome：确认开箱官方免费通道就绪（可按需展开自有 Key 抽屉）
 * 2. practice：一键实感改写试炼 + 直出/思辨切换感知
 * 3. ready：跨应用贴框授权/就绪 + 一键静音与右键双击化星休眠定心丸
 */
export function visibleWizardSteps(_isMac?: boolean): CompactWizardStep[] {
  return ['welcome', 'practice', 'ready'];
}

/**
 * 零打扰跳过守卫：
 * - 当任意模型通道（如默认官方免费通道）已就绪时，无论用户点「完成」还是「跳过 / Esc」，
 *   均标记为 'completed'，彻底消除 7 天后二次弹窗打扰；
 * - 仅当当前尚无任何可用模型通道时，记为 'skipped'，保留 7 天温和提醒。
 */
export function resolveOnboardingExitStatus(params: {
  requested: 'completed' | 'skipped';
  hasReadyChannel: boolean;
}): Exclude<OnboardingStatus, 'pending'> {
  if (params.hasReadyChannel) {
    return 'completed';
  }
  return 'skipped';
}

export function buildHelpManualTabs(params: {
  locale: AppLocale;
  isMac: boolean;
  panelShortcut: string;
  magicShortcut: string;
  appVersion?: string;
}): HelpManualTab[] {
  const { locale, isMac, panelShortcut, magicShortcut, appVersion } = params;
  const isEn = locale === 'en';
  const panelKey = formatShortcutForDisplay(panelShortcut || 'Alt+Space', isMac);
  const magicKey = formatShortcutForDisplay(magicShortcut || 'Alt+E', isMac);
  const runKey = isMac ? '⌘↵' : 'Ctrl+Enter';
  const depthKey = isMac ? '⌘D' : 'Ctrl+D';
  const keepOpenKey = isMac ? '⌥ + 点击复制' : 'Alt + 点击复制';
  const keepOpenKeyEn = isMac ? '⌥ + Click Copy' : 'Alt + Click Copy';
  const verBadge = appVersion ? `v${appVersion.replace(/^v/i, '')}` : 'v2.2+';

  if (isEn) {
    return [
      {
        id: 'core',
        label: '⚡ Core',
        items: [
          {
            id: 'magic_rewrite',
            kbd: magicKey,
            title: 'In-Place Cross-App Magic Rewrite',
            desc: 'Pause after typing ≥10 chars (or select text) in any app and press the shortcut to rewrite in place. Press again to undo; skips terminals and passwords.',
          },
          {
            id: 'panel_toggle',
            kbd: panelKey,
            title: 'Summon / Hide Optimizer Panel',
            desc: 'Open or collapse the floating prompt workbench from anywhere on your desktop.',
          },
          {
            id: 'panel_generate',
            kbd: runKey,
            title: 'Compile Prompt Immediately',
            desc: 'Run role-driven prompt compilation right from the input box.',
          },
          {
            id: 'copy_keep_open',
            kbd: keepOpenKeyEn,
            title: 'Copy Without Collapsing Window',
            desc: 'Hold Option/Alt while clicking Copy (or pin the window at top-right) to keep comparing edits.',
          },
        ],
      },
      {
        id: 'gestures',
        label: '🦊 Gestures',
        items: [
          {
            id: 'double_right_dormant',
            kbd: '2× Right-Click',
            title: 'Dormant Star Mode (Zero Distraction)',
            desc: 'Double right-click Sena during meetings or games to collapse into a tiny translucent breathing star with click-through; double right-click again to wake.',
          },
          {
            id: 'long_right_menu',
            kbd: 'Hold Right-Click',
            title: 'Quick Persona & Mute Menu',
            desc: 'Hold right-click (≥340ms) or Shift+Right-Click to switch 6 personas, 3 disturbance tempos, or mute bubbles for 1 hour.',
          },
          {
            id: 'short_right_zones',
            kbd: 'Right-Click',
            title: '3-Zone Petting & Triple-Pat Cheer',
            desc: 'Tap head, cheek, or fluffy tail for distinct reactions; 3 quick head pats trigger a starlight celebration.',
          },
          {
            id: 'left_drag_perch',
            kbd: 'Left-Drag',
            title: 'Input-Box Perch Memory',
            desc: 'Drag Sena along the top rim of an external app input box—she remembers your preferred spot per app.',
          },
        ],
      },
      {
        id: 'roles',
        label: '🎭 Roles',
        items: [
          {
            id: 'depth_toggle',
            kbd: depthKey,
            title: 'Direct vs. Deep Rigor Mode',
            desc: 'Direct outputs ready-to-run prompts; Deep injects first-principles calibration, 3-option branching, and red-team checks (remembered per role).',
          },
          {
            id: 'auto_role_shelf',
            kbd: '✦ Auto',
            title: 'Smart Role Match & Pinned Shelf',
            desc: 'Separates conversational instructions from pure image/video diffusion prompts. Pin up to 3 favorite roles inside "More".',
          },
          {
            id: 'triage_fidelity',
            kbd: 'Triage:Auto',
            title: 'Zero-Drift Oral Triage & Token Audit',
            desc: ' Cleans spoken backtracks in one pass while auditing file paths, CLI flags, and numbers so hard constraints never drop.',
          },
        ],
      },
      {
        id: 'whats_new',
        label: `✦ ${verBadge}`,
        items: [
          {
            id: 'model_status_pill',
            kbd: 'Bottom Pill',
            title: 'Live API Health Dot & 1-Click Switcher',
            desc: 'Check active channel health (green / amber / red) and remaining free quota at a glance, or switch ready APIs in 2 clicks.',
          },
          {
            id: 'decoupled_cards',
            kbd: 'Model Tab',
            title: 'Safe Decoupled API Cards & Rollback Lock',
            desc: 'Inspecting or editing another API card never hijacks active traffic; failed connection tests automatically keep your working channel.',
          },
          {
            id: 'classical_agent_hook',
            kbd: '17 Classics',
            title: 'Classical Typing Piano & Claude/Codex Hook',
            desc: 'Audition 17 classical pieces while typing, and enable local 127.0.0.1:27431 notifications when CLI coding agents finish tasks.',
          },
        ],
      },
    ];
  }

  return [
    {
      id: 'core',
      label: '⚡ 核心施法',
      items: [
        {
          id: 'magic_rewrite',
          kbd: magicKey,
          title: '跨应用原地施法与一键撤回',
          desc: '在微信、飞书、浏览器或 IDE 输入满 10 字停手（或选中文本）按快捷键原地改写；再按一次或系统撤销即可还原，自动避开终端与密码框。',
        },
        {
          id: 'panel_toggle',
          kbd: panelKey,
          title: '全局唤出 / 收起优化面板',
          desc: '在桌面任意位置一键呼出或隐藏星奈悬浮提示词工作台。',
        },
        {
          id: 'panel_generate',
          kbd: runKey,
          title: '面板内立即编译提示词',
          desc: '输入原始想法后直接按组合键触发流式重构。',
        },
        {
          id: 'copy_keep_open',
          kbd: keepOpenKey,
          title: '复制后保留面板不自动收起',
          desc: '按住 Option/Alt 点击「复制提示词」（或点亮右上角图钉），方便连续对比微调。',
        },
      ],
    },
    {
      id: 'gestures',
      label: '🦊 桌宠手势',
      items: [
        {
          id: 'double_right_dormant',
          kbd: '右键双击',
          title: '化星休眠（开会 / 游戏零遮挡）',
          desc: '对星奈快速双击右键即刻缩小为半透明呼吸微星，下方区域鼠标完全穿透；再次双击右键唤醒。',
        },
        {
          id: 'long_right_menu',
          kbd: '长按右键',
          title: '快捷人格、打扰度与 1 小时静音菜单',
          desc: '按住右键满 0.34 秒（或 Shift+右键 / 托盘图标）可速切 6 款本地人格、3 档打扰节奏与「暂停气泡说话 1 小时」。',
        },
        {
          id: 'short_right_zones',
          kbd: '短按右键',
          title: '头 / 脸 / 尾三区抚摸与三连摸头彩蛋',
          desc: '轻点星奈头顶、脸颊或尾巴触发不同微表情互动；连续三次摸头解锁星彩礼花欢呼。',
        },
        {
          id: 'left_drag_perch',
          kbd: '左键拖拽',
          title: '外部输入框沿贴附与按应用记忆',
          desc: '贴附外部输入框上沿时可左右拖动微调停靠比例，星奈会按不同应用分别记住你的偏好位置。',
        },
      ],
    },
    {
      id: 'roles',
      label: '🎭 角色与保真',
      items: [
        {
          id: 'depth_toggle',
          kbd: depthKey,
          title: '「直出」与「思辨」双模按任务记忆',
          desc: '「直出」直接编译结构化可执行指令；「思辨」额外注入第一性原理校准、3 方案分流与最强反方自证伪，并按角色独立记忆。',
        },
        {
          id: 'auto_role_shelf',
          kbd: '✦ 智能匹配',
          title: '智能防误判匹配与常用角色图钉置顶',
          desc: '自动区分「对话协作指令」与「纯生图/生视频引擎画面词」；点开「更多」可将最多 3 个高频角色图钉置顶。',
        },
        {
          id: 'triage_fidelity',
          kbd: '梳理:智能',
          title: '零漂移口语消噪与硬约束后验对账',
          desc: '单流剔除“不对改成X”等口语反悔废话，同时自动对账路径、参数标志与关键数值，漏词可一键补回。',
        },
      ],
    },
    {
      id: 'whats_new',
      label: `✦ ${verBadge} 新特性`,
      items: [
        {
          id: 'model_status_pill',
          kbd: '底栏接口胶囊',
          title: '三色健康灯与 2 步极速切换浮层',
          desc: '底栏实时展示当前生效通道、健康圆点（绿/琥珀/红）与剩余免费额度，点击即可就地切换面板与 ⌥E 共用接口。',
        },
        {
          id: 'decoupled_cards',
          kbd: '模型接口页',
          title: '浏览与生效彻底解耦 + 验证失败回滚锁',
          desc: '展开查看或填写其他接口草稿绝不篡改当前在用通道；新密钥测试失败时自动保留原可用接口不断流。',
        },
        {
          id: 'classical_agent_hook',
          kbd: '17首名曲 / CLI',
          title: '古典钢琴伴奏曲库与 Claude / Codex 完工提醒',
          desc: '底栏音符胶囊可秒切 17 首世界名曲敲击伴奏；设置页一键复制 Hook，后台 Agent 任务完成时星奈即时欢呼提醒。',
        },
      ],
    },
  ];
}
