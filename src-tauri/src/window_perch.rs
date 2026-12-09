use crate::perch_acquisition::{record_probe_verdict, PerchProbeVerdict};
use serde::Serialize;
use std::collections::HashMap;
#[cfg(target_os = "macos")]
use std::collections::HashSet;
#[cfg(target_os = "macos")]
use std::ffi::{c_char, c_void, CString};
#[cfg(target_os = "macos")]
use std::ptr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub const PET_RIM_ANCHOR_X: f64 = 94.0;
pub const PET_RIM_ANCHOR_Y: f64 = 178.0;
pub const RAIL_DETACH_VERTICAL_PT: f64 = 56.0;
pub const RAIL_DETACH_HORIZONTAL_OVERSHOOT_PT: f64 = 220.0;
pub const RAIL_MAGNETIC_SNAP_BAND_PT: f64 = 36.0;
pub const OMEGA_RAIL_SNAP: f64 = 54.0;

/// 计算趴墙态沿对话“线”水平滑轨的有效前爪锚点区间 `[min_grip_x, max_grip_x]`（支持多屏负坐标）：
/// - 极窄框 (`<= 120pt`) 退化为中心单点；
/// - 紧凑侧栏框 (`< 280pt`) 左右安全内缩 `44pt / 48pt`；
/// - 常规/宽屏对话框 (`>= 280pt`) 左右安全内缩 `48pt / 56pt`，避开两侧圆角与右侧发送按钮。
pub fn compute_composer_rail_interval(left: f64, right: f64) -> (f64, f64) {
    let width = (right - left).max(1.0);
    if width <= 120.0 {
        let mid = left + width * 0.5;
        return (mid, mid);
    }
    let (pad_l, pad_r) = if width < 280.0 {
        (44.0, 48.0)
    } else {
        (48.0, 56.0)
    };
    let min_gx = left + pad_l;
    let max_gx = (right - pad_r).max(min_gx);
    (min_gx, max_gx)
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PerchedDragMoveResult {
    pub win_x: f64,
    pub win_y: f64,
    pub rail_sliding: bool,
    pub just_started_rail: bool,
    pub just_detached: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PerchedDragReleaseResult {
    pub win_x: f64,
    pub win_y: f64,
    pub snapped_to_rim: bool,
}

const PERCH_IDLE_TIMEOUT: Duration = Duration::from_secs(12);
const FOCUS_HANDOFF_GRACE: Duration = Duration::from_millis(320);
const OVERLAY_POPUP_HOLD_GRACE: Duration = Duration::from_millis(4500);
const PENDING_CLICK_TTL: Duration = Duration::from_millis(1480);
const CLICK_BOUNDS_PAD_X: f64 = 22.0;
const CLICK_BOUNDS_PAD_Y: f64 = 20.0;
const MANUAL_DRAG_PAUSE_SECS: f32 = 1.2;
const POST_DRAG_CLICK_RESUME_GRACE: Duration = Duration::from_millis(260);
// The first visible pixels of the perched sprite are 133 pt above its grip.
const VISIBLE_PERCH_HEADROOM: f64 = 136.0;
// Keep the entire 178pt-above-grip pet window (including top magic bubble) clear of the macOS menu bar / notch.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const MIN_DISPLAY_TOP_RIM_CLEARANCE: f64 = PET_RIM_ANCHOR_Y + 28.0;

/// 纯函数：识别模型选择器下拉框、浮动菜单、Popover、Dialog、Tooltip 等临时浮层节点语义。
/// 同时避免误伤主输入框外层的定位锚点容器（如 `composer-popover-anchor` / `mention-dropdown-container` / `cmdk-root`）。
pub(crate) fn is_transient_overlay_semantics(
    role: &str,
    subrole: Option<&str>,
    dom_classes: &[&str],
    dom_id: Option<&str>,
) -> bool {
    if matches!(
        role,
        "AXMenu"
            | "AXMenuBar"
            | "AXMenuBarItem"
            | "AXMenuItem"
            | "AXPopUpButton"
            | "AXMenuButton"
            | "AXPopover"
            | "AXListBox"
            | "AXSheet"
            | "AXDialog"
            | "AXHelpTag"
    ) {
        return true;
    }

    if matches!(
        subrole,
        Some("AXFloatingWindow" | "AXDialog" | "AXSystemDialog" | "AXTooltip")
    ) {
        return true;
    }

    let has_overlay_token = |raw: &str| -> bool {
        let lower = raw.to_ascii_lowercase();
        if lower == "cmdk-root"
            || lower.ends_with("-anchor")
            || lower.ends_with("-boundary")
            || lower.ends_with("-host")
            || lower.contains("popover-anchor")
            || lower.contains("dropdown-anchor")
            || lower.contains("dropdown-container")
            || lower.contains("popover-boundary")
        {
            return false;
        }
        const OVERLAY_TOKENS: &[&str] = &[
            "radix-popper",
            "data-radix-popper",
            "floating-ui",
            "cmdk-list",
            "cmdk-dialog",
            "cmdk-popover",
            "cmdk-overlay",
            "popover-content",
            "popover-panel",
            "popover-body",
            "radix-popover",
            "ant-popover",
            "el-popover",
            "mui-popover",
            "dropdown-menu",
            "dropdown-content",
            "dropdown-list",
            "ant-dropdown",
            "arco-dropdown",
            "listbox-options",
            "listbox-content",
            "select-content",
            "select-viewport",
            "menu-content",
            "context-menu",
            "autocomplete-list",
            "mention-menu",
            "slash-menu",
            "model-picker",
            "model-selector",
            "model-menu",
            "tooltip",
            "dialog-content",
            "modal-overlay",
        ];
        OVERLAY_TOKENS.iter().any(|tok| lower.contains(tok))
            || matches!(
                lower.as_str(),
                "menu" | "portal" | "dialog" | "popover" | "dropdown" | "listbox"
            )
            || lower.starts_with("listbox-")
            || lower.ends_with("-listbox")
    };

    if dom_classes.iter().any(|c| has_overlay_token(c)) {
        return true;
    }
    if dom_id.is_some_and(has_overlay_token) {
        return true;
    }
    false
}

/// 纯函数：区分支持 `@file` / `/slash` 补全的可编辑 `AXComboBox` 对话输入框（如 Antigravity 2.0、Slack、
/// Discord、飞书、Notion AI、Linear、GitHub Copilot Chat、Raycast AI）与只读 `<button role="combobox">` 模型选择器。
pub(crate) fn is_editable_combobox_semantics(
    ax_editable: Option<bool>,
    value_settable: bool,
    has_text_caret_or_placeholder: bool,
    has_editable_child: bool,
    dom_classes: &[&str],
    dom_id: Option<&str>,
) -> bool {
    let is_picker_trigger = |raw: &str| -> bool {
        let lower = raw.to_ascii_lowercase();
        const PICKER_TOKENS: &[&str] = &[
            "select-trigger",
            "model-picker",
            "model-selector",
            "model-menu",
            "combobox-button",
            "dropdown-trigger",
            "picker-trigger",
            "listbox-button",
        ];
        PICKER_TOKENS.iter().any(|tok| lower.contains(tok))
    };
    if dom_classes.iter().any(|c| is_picker_trigger(c)) || dom_id.is_some_and(is_picker_trigger) {
        return false;
    }
    if ax_editable == Some(true)
        || value_settable
        || has_text_caret_or_placeholder
        || has_editable_child
    {
        return true;
    }
    const COMPOSER_HINTS: &[&str] = &[
        "prosemirror",
        "ql-editor",
        "cm-content",
        "lexical",
        "tiptap",
        "slate",
        "monaco",
        "textarea",
        "composer",
        "prompt",
        "chat-input",
        "antigravity",
        "aislash",
        "cmdk-input",
    ];
    dom_classes.iter().any(|c| {
        let lower = c.to_ascii_lowercase();
        COMPOSER_HINTS.iter().any(|h| lower.contains(h))
    })
}

/// 纯函数：区分 VS Code / Antigravity IDE / Cursor / Windsurf / Trae / Kiro 中的 Agent 侧栏/内联对话
/// Monaco 输入框与主工作区源码文件编辑器（`.editor-instance` / `workbench.parts.editor`）或只读代码块。
pub(crate) fn classify_monaco_ancestor_chain(
    self_classes: &[&str],
    ancestor_hops: &[(&[&str], Option<&str>)],
) -> bool {
    let is_readonly = self_classes.iter().any(|c| {
        let l = c.to_ascii_lowercase();
        l == "readonly" || l == "read-only" || l == "view-only" || l.contains("monaco-diff-editor")
    });
    if is_readonly {
        return false;
    }

    const PROMPT_HOST_TOKENS: &[&str] = &[
        "inline-chat",
        "zone-widget",
        "interactive-input",
        "chat-input",
        "aislash",
        "composer",
        "antigravity",
        "cascade",
        "agent-input",
        "agent-composer",
        "copilot-chat",
        "cline",
        "roo",
        "continue",
        "auxiliarybar",
        "workbench.parts.auxiliarybar",
        "workbench.parts.sidebar",
        "workbench.parts.chat",
        "workbench.panel.chat",
        "comment-thread-widget",
    ];
    const CODE_TAB_TOKENS: &[&str] = &[
        "editor-instance",
        "editor-group-container",
        "workbench.parts.editor",
        "workbench.editors.files",
        "monaco-diff-editor",
    ];

    for (classes, dom_id) in ancestor_hops {
        let matches_any = |tokens: &[&str]| -> bool {
            classes.iter().any(|c| {
                let l = c.to_ascii_lowercase();
                tokens.iter().any(|t| l.contains(t))
            }) || dom_id.is_some_and(|id| {
                let l = id.to_ascii_lowercase();
                tokens.iter().any(|t| l.contains(t))
            })
        };
        if matches_any(PROMPT_HOST_TOKENS) {
            return true;
        }
        if matches_any(CODE_TAB_TOKENS) {
            return false;
        }
    }
    true
}

/// 纯函数：识别 Antigravity / VS Code / Cursor / Windsurf / JetBrains / Webview 中的右侧栏、分栏面板、
/// 对话滚动视口或应用根布局壳，防止 `snap_to_outer_composer_card` 把整列侧边栏合并为输入框外框导致桌宠爬到右上角。
pub(crate) fn is_layout_panel_or_viewport_shell(
    dom_classes: &[&str],
    dom_id: Option<&str>,
    rect_height: f64,
    win_height: f64,
) -> bool {
    const PANEL_SHELL_SUBSTRINGS: &[&str] = &[
        "thread-scroll-container",
        "conversation-container",
        "messages-container",
        "chat-scroll",
        "workbench.parts.auxiliarybar",
        "workbench.parts.sidebar",
        "workbench.parts.chat",
        "workbench.parts.panel",
        "workbench.panel.chat",
        "split-view-view",
        "pane-body",
        "interactive-session",
        "chat-widget",
        "agent-panel",
        "cascade-panel",
        "auxiliarybar",
    ];
    let has_shell_token = |raw: &str| -> bool {
        let l = raw.to_ascii_lowercase();
        if l.contains("composer") || l.contains("input") || l == "@container/request-card" {
            return false;
        }
        PANEL_SHELL_SUBSTRINGS.iter().any(|tok| l.contains(tok))
            || (rect_height >= 240.0
                && matches!(
                    l.as_str(),
                    "part" | "sidebar" | "panel" | "webview" | "monaco-workbench"
                ))
    };
    if dom_classes.iter().any(|c| has_shell_token(c)) {
        return true;
    }
    if let Some(id) = dom_id {
        if has_shell_token(id) {
            return true;
        }
        let lower_id = id.to_ascii_lowercase();
        if matches!(lower_id.as_str(), "root" | "app" | "__next" | "workbench")
            && rect_height >= (win_height * 0.50).max(260.0)
        {
            return true;
        }
    }
    false
}

#[derive(Clone)]
pub(crate) struct ObservationPermit {
    pub revision: u64,
    generation: Arc<AtomicU64>,
}

thread_local! {
    // Scoped to a single synchronous AX traversal. Helpers can stop between
    // individual attributes even deep in Chromium's accessibility tree.
    static AX_PROBE: std::cell::RefCell<Option<(ObservationPermit, Instant)>> = const { std::cell::RefCell::new(None) };
}

impl ObservationPermit {
    pub fn new(generation: &Arc<AtomicU64>) -> Self {
        Self {
            revision: generation.load(Ordering::Acquire),
            generation: generation.clone(),
        }
    }

    pub fn current(&self) -> bool {
        self.generation.load(Ordering::Acquire) == self.revision
    }

    pub fn probe<T>(&self, until: Instant, inspect: impl FnOnce() -> T) -> Option<T> {
        if !self.current() || Instant::now() >= until {
            return None;
        }
        let previous = AX_PROBE.replace(Some((self.clone(), until)));
        let result = inspect();
        AX_PROBE.replace(previous);
        (self.current() && Instant::now() < until).then_some(result)
    }
}

fn may_probe() -> bool {
    AX_PROBE.with_borrow(|scope| {
        scope
            .as_ref()
            .is_none_or(|(permit, until)| permit.current() && Instant::now() < *until)
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerchSettingsStatus {
    pub auto_perch_enabled: bool,
    pub accessibility_trusted: bool,
    pub currently_perched: bool,
    pub target_app: Option<String>,
    pub target_source: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PerchAnomalyCode {
    HealthyPerched,
    CompanionOrPerchDisabled,
    AxPermissionUntrusted,
    SecureInputLocked,
    StaleStateGateCleared,
    AxTreeColdOrStale,
    TargetVetoedBySafetyRule,
    TopClearanceClamped,
    NoExternalWindow,
    NoWritableComposerFound,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PerchRecoveryOutcome {
    AlreadyHealthy,
    Recovered,
    BlockedByEnvironment,
    VetoedIntentionally,
    UnresolvedNeedsClick,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerchSelfCheckReport {
    pub trigger: String,
    pub anomaly_code: PerchAnomalyCode,
    pub outcome: PerchRecoveryOutcome,
    pub perched_after: bool,
    pub target_app: Option<String>,
    pub target_pid: Option<i32>,
    pub target_source: Option<String>,
    pub actions_taken: Vec<String>,
    pub user_hint_zh: String,
    pub user_hint_en: String,
}

/// 被动点击未贴框看门狗（防性能抖动指数退避）：
/// - 仅在外部同一进程 12s 窗口内连续 2 次点击重试阶梯（`+1280ms`）耗尽仍未趴墙，且目标属于伴读宿主或发生敲键时触发一次静默自愈；
/// - 每个 PID 触发后执行 `30s -> 60s -> 120s` 指数退避，成功趴墙后重置退避计数。
#[derive(Debug, Clone, Default)]
pub(crate) struct ClickMissWatchdog {
    active_pid: Option<i32>,
    consecutive_misses: u8,
    first_miss_at: Option<Instant>,
    cooldown_by_pid: HashMap<i32, (Instant, u8)>,
}

impl ClickMissWatchdog {
    pub const MISS_THRESHOLD: u8 = 2;
    pub const MISS_WINDOW: Duration = Duration::from_secs(12);
    pub const BASE_COOLDOWN: Duration = Duration::from_secs(30);
    pub const MAX_COOLDOWN: Duration = Duration::from_secs(120);

    pub fn on_perched_success(&mut self, perched_pid: Option<i32>) {
        self.active_pid = None;
        self.consecutive_misses = 0;
        self.first_miss_at = None;
        if let Some(pid) = perched_pid {
            self.cooldown_by_pid.remove(&pid);
        }
    }

    pub fn record_probe_exhausted_unperched(
        &mut self,
        pid: i32,
        eligible_host_or_typed: bool,
        now: Instant,
    ) -> bool {
        if pid <= 0 || !eligible_host_or_typed {
            return false;
        }
        if let Some(&(until, _)) = self.cooldown_by_pid.get(&pid) {
            if now < until {
                return false;
            }
        }

        let expired = self
            .first_miss_at
            .is_none_or(|first| now.saturating_duration_since(first) > Self::MISS_WINDOW);
        if self.active_pid != Some(pid) || expired {
            self.active_pid = Some(pid);
            self.consecutive_misses = 1;
            self.first_miss_at = Some(now);
            return false;
        }

        self.consecutive_misses = self.consecutive_misses.saturating_add(1);
        if self.consecutive_misses < Self::MISS_THRESHOLD {
            return false;
        }

        self.consecutive_misses = 0;
        self.first_miss_at = None;
        let prev_streak = self
            .cooldown_by_pid
            .get(&pid)
            .map(|&(_, s)| s)
            .unwrap_or(0);
        let next_streak = prev_streak.saturating_add(1).min(4);
        let mult = 1u32 << (next_streak.saturating_sub(1) as u32);
        let cooldown = (Self::BASE_COOLDOWN * mult).min(Self::MAX_COOLDOWN);
        self.cooldown_by_pid.insert(pid, (now + cooldown, next_streak));
        true
    }
}

#[derive(Debug, Clone)]
pub struct DetectedRimTarget {
    pub win_logical_x: f64,
    pub win_logical_y: f64,
    pub app_name: String,
    pub source: &'static str,
    composer: Option<ComposerBounds>,
}

#[derive(Debug, Clone, Copy)]
struct PendingClick {
    point: (f64, f64),
    window_id: Option<u32>,
    at: Instant,
}

#[derive(Debug, Clone, Copy)]
struct ComposerBounds {
    window_id: u32,
    left: f64,
    right: f64,
    top: f64,
    bottom: f64,
}

impl ComposerBounds {
    #[allow(dead_code)]
    fn contains(self, (x, y): (f64, f64)) -> bool {
        (self.left..=self.right).contains(&x) && (self.top..=self.bottom).contains(&y)
    }

    fn contains_padded(self, (x, y): (f64, f64), pad_x: f64, pad_y: f64) -> bool {
        ((self.left - pad_x)..=(self.right + pad_x)).contains(&x)
            && ((self.top - pad_y)..=(self.bottom + pad_y)).contains(&y)
    }

    fn grew_above(self, previous: Self) -> bool {
        self.window_id == previous.window_id
            && (self.left - previous.left).abs() <= 8.0
            && (self.right - previous.right).abs() <= 8.0
            && (self.bottom - previous.bottom).abs() <= 8.0
            && previous.top - self.top >= 12.0
    }
}

#[derive(Debug, Clone, Default)]
pub(crate) struct PerchProbeOutcome {
    pub target: Option<DetectedRimTarget>,
    /// 当前焦点是否位于同一宿主窗口的模型选择菜单/下拉框/Popover 浮层中
    pub focused_in_overlay: bool,
    pub window_id: Option<u32>,
    /// 定位层失败：输入框已被识别（有合格候选），但无法在可见区域内求解贴靠点。
    /// 与「未识别到输入框」严格区分，避免定位失败伪装成识别失败。
    pub placement_rejected: bool,
}

const SOFT_TARGET_MEMORY_TTL: Duration = Duration::from_millis(4500);
const SOFT_MEMORY_RECENT_KEY_WINDOW: Duration = Duration::from_millis(900);
const AGENT_BURST_WINDOW: Duration = Duration::from_millis(1200);
const AGENT_BURST_THRESHOLD: u32 = 4;
const AGENT_YIELD_HOLD: Duration = Duration::from_millis(2200);

/// 跨平台 Z 序窗口图层特征采样：用于鉴别并穿透「虚拟光标 / Computer Use 覆盖层 / 录屏批注 / 透明防窥层 / IME 浮窗」。
#[derive(Debug, Clone, Copy)]
pub(crate) struct WindowLayerSample<'a> {
    pub pid: u32,
    pub own_pid: u32,
    pub target_pid: Option<u32>,
    pub owner_name: &'a str,
    pub class_name: &'a str,
    pub win32_ex_style: u32,
    pub alpha_u8: Option<u8>,
    pub macos_layer: i32,
    pub width: f64,
    pub height: f64,
    pub screen_width: f64,
    pub screen_height: f64,
}

/// 识别已知的虚拟光标、Computer Use 视觉浮层、按键回显 HUD、屏幕画笔、系统阴影与输入法透明层。
pub(crate) fn is_known_virtual_cursor_or_hud_owner(owner_name: &str, class_name: &str) -> bool {
    let owner = owner_name.trim().to_ascii_lowercase();
    let cls = class_name.trim().to_ascii_lowercase();

    const OWNER_KEYWORDS: &[&str] = &[
        "computer use",
        "computer-use",
        "computer_use",
        "ui-tars",
        "uitars",
        "omniparser",
        "virtualcursor",
        "virtual_cursor",
        "virtual-cursor",
        "agentcursor",
        "cursoroverlay",
        "cursor_overlay",
        "cursor-overlay",
        "mousepose",
        "keycastr",
        "carnac",
        "keyviz",
        "zoomit",
        "epicpen",
        "gink",
        "presentify",
        "screenbrush",
        "clickshow",
        "showclicks",
        "windowserver",
        "universalcontrol",
    ];
    if !owner.is_empty() && OWNER_KEYWORDS.iter().any(|kw| owner.contains(kw)) {
        return true;
    }
    if matches!(owner.as_str(), "dock" | "dwm" | "chsime" | "ctfmon" | "textinputhost") {
        return true;
    }

    const CLASS_KEYWORDS: &[&str] = &[
        "virtualcursor",
        "virtual_cursor",
        "cursoroverlay",
        "agentoverlay",
        "computeruseoverlay",
        "sysshadow",
        "msctfime ui",
        "imepad",
        "tooltips_class32",
        "cursorhighlight",
        "screenborder",
    ];
    !cls.is_empty() && CLASS_KEYWORDS.iter().any(|kw| cls.contains(kw))
}

#[inline]
fn is_genuine_system_popup_owner_or_class(owner_name: &str, class_name: &str) -> bool {
    let owner = owner_name.trim().to_ascii_lowercase();
    let cls = class_name.trim();
    if matches!(
        owner.as_str(),
        "spotlight" | "controlcenter" | "控制中心" | "systemuiserver" | "notificationcenter"
    ) {
        return true;
    }
    matches!(
        cls,
        "#32768"
            | "Shell_TrayWnd"
            | "Shell_SecondaryTrayWnd"
            | "Xaml_WindowedPopupClass"
            | "DropDown"
    )
}

/// 纯函数判定 Z 序上方的某个窗口是否为「虚拟光标 / Computer Use 透明覆盖层 / 穿透型 HUD」：
/// 返回 `true` 表示命中测试与遮挡判定应当跳过该层继续向下穿透；
/// 返回 `false` 表示该层是真实的宿主窗口或真实的系统级遮挡弹窗（如 Spotlight、右键菜单、星奈优化面板）。
pub(crate) fn is_virtual_cursor_or_overlay_window(sample: &WindowLayerSample<'_>) -> bool {
    const WS_EX_TOPMOST_BIT: u32 = 0x0000_0008;
    const WS_EX_TRANSPARENT_BIT: u32 = 0x0000_0020;
    const WS_EX_TOOLWINDOW_BIT: u32 = 0x0000_0080;
    const WS_EX_LAYERED_BIT: u32 = 0x0008_0000;
    const WS_EX_NOACTIVATE_BIT: u32 = 0x0800_0000;

    if sample.own_pid != 0 && sample.pid == sample.own_pid {
        return false;
    }

    let ex = sample.win32_ex_style;
    let click_through_layered =
        (ex & (WS_EX_LAYERED_BIT | WS_EX_TRANSPARENT_BIT)) == (WS_EX_LAYERED_BIT | WS_EX_TRANSPARENT_BIT);
    let near_invisible = sample.alpha_u8.is_some_and(|a| a <= 28);

    // 若命中了当前期望探测的目标宿主进程自身：仅在其是纯透明穿透玻璃层时跳过，绝不跳过目标真实业务窗口！
    if sample.target_pid.is_some_and(|tp| tp != 0 && tp == sample.pid) {
        return click_through_layered || near_invisible;
    }

    if click_through_layered || near_invisible {
        return true;
    }

    if is_known_virtual_cursor_or_hud_owner(sample.owner_name, sample.class_name) {
        return true;
    }

    if is_genuine_system_popup_owner_or_class(sample.owner_name, sample.class_name) {
        return false;
    }

    let is_elevated_layer = sample.macos_layer >= 20 || (ex & WS_EX_TOPMOST_BIT) != 0;
    let is_tiny_cursor_sprite =
        sample.width > 0.0 && sample.height > 0.0 && sample.width <= 160.0 && sample.height <= 160.0;
    let is_fullscreen_shield = sample.screen_width > 0.0
        && sample.screen_height > 0.0
        && sample.width >= sample.screen_width * 0.85
        && sample.height >= sample.screen_height * 0.85;

    // Win32 非激活置顶分层浮窗（未挂 WS_EX_TRANSPARENT 的虚拟光标精灵、屏幕边框高亮或半透明 HUD）
    if (ex & WS_EX_TOPMOST_BIT) != 0
        && (ex & WS_EX_LAYERED_BIT) != 0
        && (ex & (WS_EX_NOACTIVATE_BIT | WS_EX_TOOLWINDOW_BIT)) != 0
        && (is_tiny_cursor_sprite
            || is_fullscreen_shield
            || sample.alpha_u8.is_some_and(|a| a < 245))
    {
        return true;
    }

    // macOS 高层级悬浮微尺寸虚拟光标精灵（<= 128×128pt）或全屏透明合成器玻璃层
    if sample.macos_layer >= 20
        && ((sample.width > 0.0
            && sample.height > 0.0
            && sample.width <= 128.0
            && sample.height <= 128.0)
            || is_fullscreen_shield
            || (is_elevated_layer && sample.alpha_u8.is_some_and(|a| a <= 180)))
    {
        return true;
    }

    false
}

#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) enum CaretSignal {
    #[default]
    None,
    TextPatternPassive,
    Win32GuiCaret,
    ActiveTextCaret,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) enum CandidateSourceKind {
    #[default]
    FocusedElement,
    GuiThreadFocusHwnd,
    PhysicalClickPoint,
    LiveCursorPoint,
    SubtreeFallback,
    Win32CaretFallback,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ConfidenceTier {
    High,
    GrayZone,
    Rejected,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum VetoReason {
    PasswordOrSecure,
    ReadOnly,
    OverlayOrVirtualCursor,
    TerminalOrCodeTab,
    OffscreenOrCollapsed,
}

#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct InputCandidateSignals {
    pub source_kind: CandidateSourceKind,
    pub has_keyboard_focus: bool,
    pub is_writable_composer: bool,
    pub is_explicitly_readonly: bool,
    pub has_text_edit_pattern: bool,
    pub is_password: bool,
    pub is_overlay_or_virtual_cursor: bool,
    pub is_terminal_or_code_tab: bool,
    pub is_offscreen: bool,
    pub promoted_from_collapsed_proxy: bool,
    pub caret: CaretSignal,
    pub has_active_physical_click: bool,
    pub matches_physical_click_anchor: bool,
    pub bounds_logical: Option<(f64, f64, f64, f64)>,
    pub window_size_logical: (f64, f64),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ScoredInputDecision {
    pub score: u8,
    pub tier: ConfidenceTier,
    pub veto: Option<VetoReason>,
}

/// 多信号置信度打分引擎（0..=100）+ 5 类硬性一票否决护栏
pub(crate) fn score_input_candidate(sig: &InputCandidateSignals) -> ScoredInputDecision {
    let reject = |reason: VetoReason| ScoredInputDecision {
        score: 0,
        tier: ConfidenceTier::Rejected,
        veto: Some(reason),
    };

    if sig.is_password {
        return reject(VetoReason::PasswordOrSecure);
    }
    if sig.is_terminal_or_code_tab {
        return reject(VetoReason::TerminalOrCodeTab);
    }
    if sig.is_overlay_or_virtual_cursor {
        return reject(VetoReason::OverlayOrVirtualCursor);
    }
    if sig.is_explicitly_readonly || !sig.is_writable_composer {
        return reject(VetoReason::ReadOnly);
    }
    let Some((l, t, r, b)) = sig.bounds_logical else {
        return reject(VetoReason::OffscreenOrCollapsed);
    };
    let (w, h) = (r - l, b - t);
    if sig.is_offscreen || !w.is_finite() || !h.is_finite() || w < 36.0 || h < 14.0 {
        return reject(VetoReason::OffscreenOrCollapsed);
    }

    let mut pts: i32 = 32;
    if sig.has_text_edit_pattern {
        pts += 4;
    }
    if sig.has_keyboard_focus {
        pts += if sig.source_kind == CandidateSourceKind::Win32CaretFallback {
            20
        } else {
            32
        };
    } else if matches!(
        sig.source_kind,
        CandidateSourceKind::FocusedElement | CandidateSourceKind::GuiThreadFocusHwnd
    ) {
        pts += 18;
    } else if sig.source_kind == CandidateSourceKind::SubtreeFallback {
        pts += 6;
    }

    pts += match sig.caret {
        CaretSignal::ActiveTextCaret => 25,
        CaretSignal::Win32GuiCaret => 18,
        CaretSignal::TextPatternPassive => 10,
        CaretSignal::None => 0,
    };

    if sig.has_active_physical_click {
        if sig.matches_physical_click_anchor {
            pts += 24;
            if sig.source_kind == CandidateSourceKind::PhysicalClickPoint {
                pts += 8;
            }
        } else {
            // 用户刚刚在窗口其他区域完成了真实物理点击，未命中该点击锚点的旧分栏焦点予以陈旧焦点扣分
            pts -= 18;
        }
    }

    if sig.promoted_from_collapsed_proxy {
        pts += 8;
    }

    if w >= 96.0 && (18.0..=440.0).contains(&h) {
        pts += 8;
    }

    let (win_w, win_h) = sig.window_size_logical;
    if win_w > 200.0
        && win_h > 200.0
        && w >= win_w * 0.92
        && h >= win_h * 0.82
        && sig.caret == CaretSignal::None
    {
        pts -= 35;
    }

    let score = pts.clamp(0, 100) as u8;
    let tier = if score >= 70 {
        ConfidenceTier::High
    } else if score >= 45 {
        ConfidenceTier::GrayZone
    } else {
        ConfidenceTier::Rejected
    };
    ScoredInputDecision {
        score,
        tier,
        veto: None,
    }
}

#[inline]
fn source_tiebreak_rank(kind: CandidateSourceKind) -> u8 {
    match kind {
        CandidateSourceKind::PhysicalClickPoint => 6,
        CandidateSourceKind::FocusedElement => 5,
        CandidateSourceKind::GuiThreadFocusHwnd => 4,
        CandidateSourceKind::Win32CaretFallback => 3,
        CandidateSourceKind::LiveCursorPoint => 2,
        CandidateSourceKind::SubtreeFallback => 1,
    }
}

/// 多候选竞争与冲突消解器：
/// 1. 任何候选触发 `PasswordOrSecure` 立即全局一票否决（防止密码框被拒后误退回同窗口子树搜索框）；
/// 2. 当存在与最新真实物理点击锚点吻合且得分 `>= 54` 的候选时，优先仲裁给该点击目标，压制陈旧分栏焦点；
/// 3. 其余情况按置信度得分降序、路径优先级择优。
pub(crate) fn select_best_input_candidate<T>(
    candidates: Vec<(T, InputCandidateSignals)>,
) -> (Option<(T, ScoredInputDecision)>, Option<VetoReason>) {
    let mut scored: Vec<(T, InputCandidateSignals, ScoredInputDecision)> =
        Vec::with_capacity(candidates.len());
    let mut first_veto: Option<VetoReason> = None;

    for (item, sig) in candidates {
        let dec = score_input_candidate(&sig);
        if dec.veto == Some(VetoReason::PasswordOrSecure) {
            return (None, Some(VetoReason::PasswordOrSecure));
        }
        if dec.tier == ConfidenceTier::Rejected {
            if first_veto.is_none() {
                first_veto = dec.veto;
            }
            continue;
        }
        scored.push((item, sig, dec));
    }

    if scored.is_empty() {
        return (None, first_veto);
    }

    let has_click_override = scored.iter().any(|(_, sig, dec)| {
        sig.has_active_physical_click && sig.matches_physical_click_anchor && dec.score >= 54
    });

    let mut best_idx = 0usize;
    for idx in 1..scored.len() {
        let (_, cur_sig, cur_dec) = &scored[idx];
        let (_, best_sig, best_dec) = &scored[best_idx];
        let cur_click_ok =
            !has_click_override || (cur_sig.matches_physical_click_anchor && cur_dec.score >= 54);
        let best_click_ok =
            !has_click_override || (best_sig.matches_physical_click_anchor && best_dec.score >= 54);

        let better = match (cur_click_ok, best_click_ok) {
            (true, false) => true,
            (false, true) => false,
            _ => (
                cur_dec.score,
                source_tiebreak_rank(cur_sig.source_kind),
            )
                > (
                    best_dec.score,
                    source_tiebreak_rank(best_sig.source_kind),
                ),
        };
        if better {
            best_idx = idx;
        }
    }

    let (winner_item, _, winner_dec) = scored.swap_remove(best_idx);
    (Some((winner_item, winner_dec)), None)
}

/// Computer Use / UI 自动化智能体礼让守卫：
/// - 1.2s 窗口内观测到 >= 4 次合成注入脉冲（`LLKHF_INJECTED` / `LLMHF_INJECTED` 或 `CGEventPost`）自动进入 `AgentYielding`（2.2s 保持）；
/// - 一旦捕获到任何真实物理 HID 键鼠事件，0ms 立即解除礼让恢复正常跟随。
#[derive(Debug, Clone, Default)]
pub(crate) struct AgentCoexistenceGuard {
    window_started_at: Option<Instant>,
    synthetic_pulses_in_window: u32,
    yielding_until: Option<Instant>,
    last_physical_at: Option<Instant>,
}

impl AgentCoexistenceGuard {
    pub fn note_physical_activity(&mut self, now: Instant) {
        self.window_started_at = None;
        self.synthetic_pulses_in_window = 0;
        self.yielding_until = None;
        self.last_physical_at = Some(now);
        #[cfg(target_os = "windows")]
        {
            crate::windows_native::set_agent_coexistence_yielding(false);
        }
    }

    pub fn note_synthetic_pulses(&mut self, pulses: u32, now: Instant) -> bool {
        if pulses == 0 {
            return self.is_yielding(now);
        }
        let reset_win = self
            .window_started_at
            .is_none_or(|start| now.saturating_duration_since(start) > AGENT_BURST_WINDOW);
        if reset_win {
            self.window_started_at = Some(now);
            self.synthetic_pulses_in_window = 0;
        }
        self.synthetic_pulses_in_window = self.synthetic_pulses_in_window.saturating_add(pulses);
        if self.synthetic_pulses_in_window >= AGENT_BURST_THRESHOLD {
            self.yielding_until = Some(now + AGENT_YIELD_HOLD);
        }
        let yielding = self.is_yielding(now);
        #[cfg(target_os = "windows")]
        {
            crate::windows_native::set_agent_coexistence_yielding(yielding);
        }
        yielding
    }

    #[inline]
    pub fn is_yielding(&self, now: Instant) -> bool {
        self.yielding_until.is_some_and(|until| now < until)
    }

    pub fn clear_yielding_for_self_heal(&mut self, now: Instant) -> bool {
        let was_yielding = self.is_yielding(now);
        self.window_started_at = None;
        self.synthetic_pulses_in_window = 0;
        self.yielding_until = None;
        #[cfg(target_os = "windows")]
        {
            crate::windows_native::set_agent_coexistence_yielding(false);
        }
        was_yielding
    }
}

#[cfg(target_os = "macos")]
mod macos_ax {
    use super::*;

    type CFTypeRef = *const c_void;
    type CFStringRef = *const c_void;
    type CFArrayRef = *const c_void;
    type CFDictionaryRef = *const c_void;
    type CFNumberRef = *const c_void;
    type CFBooleanRef = *const c_void;
    type AXUIElementRef = *const c_void;
    type AXValueRef = *const c_void;

    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    const K_CF_NUMBER_SINT32_TYPE: i32 = 3;
    const K_CF_NUMBER_FLOAT64_TYPE: i32 = 6;
    const K_AX_ERROR_SUCCESS: i32 = 0;
    const K_AX_VALUE_CGPOINT_TYPE: u32 = 1;
    const K_AX_VALUE_CGSIZE_TYPE: u32 = 2;
    const CG_WINDOW_LIST_OPTS: u32 = (1 << 0) | (1 << 4);

    #[repr(C)]
    #[derive(Debug, Clone, Copy, Default)]
    pub struct CGPoint {
        pub x: f64,
        pub y: f64,
    }

    #[repr(C)]
    #[derive(Debug, Clone, Copy, Default)]
    pub struct CGSize {
        pub width: f64,
        pub height: f64,
    }

    #[repr(C)]
    #[derive(Debug, Clone, Copy, Default)]
    pub struct CGRect {
        pub origin: CGPoint,
        pub size: CGSize,
    }

    impl CGRect {
        #[inline]
        pub fn right(&self) -> f64 {
            self.origin.x + self.size.width
        }
        #[inline]
        pub fn bottom(&self) -> f64 {
            self.origin.y + self.size.height
        }
        fn intersects(&self, other: CGRect) -> bool {
            self.origin.x < other.right()
                && self.right() > other.origin.x
                && self.origin.y < other.bottom()
                && self.bottom() > other.origin.y
        }
        fn union(self, other: Self) -> Self {
            let x = self.origin.x.min(other.origin.x);
            let y = self.origin.y.min(other.origin.y);
            Self {
                origin: CGPoint { x, y },
                size: CGSize {
                    width: self.right().max(other.right()) - x,
                    height: self.bottom().max(other.bottom()) - y,
                },
            }
        }
    }

    struct ComposerSurface {
        bounds: CGRect,
        badge: Option<CGRect>,
    }

    impl ComposerSurface {
        fn grip(&self) -> (f64, f64) {
            let frame = self.bounds;
            let (left_pad, right_pad, ratio) = if frame.size.width < 280.0 {
                (56.0, 64.0, 0.58)
            } else {
                (80.0, 140.0, 0.68)
            };
            let min = frame.origin.x + left_pad;
            // Leave space for the question's navigation and dismiss buttons.
            let max = (frame.right() - right_pad).max(min);
            let x = (frame.origin.x + frame.size.width * ratio).clamp(min, max);
            let y = frame.origin.y;
            let Some(badge) = self.badge.filter(|b| {
                b.origin.y < y && b.bottom() > y - VISIBLE_PERCH_HEADROOM && b.bottom() <= y + 12.0
            }) else {
                return (x, y);
            };
            // The tail extends further left than the paws. Keep the entire sprite clear.
            let right = badge.right() + 78.0;
            let left = badge.origin.x - 50.0;
            if x >= right || x <= left {
                return (x, y);
            }
            if right <= max {
                return (right, y);
            }
            if left >= min {
                return (left, y);
            }
            (badge.origin.x + badge.size.width / 2.0, badge.origin.y)
        }
    }

    type AXObserverRef = *mut c_void;
    type CFRunLoopRef = *mut c_void;
    type CFRunLoopSourceRef = *mut c_void;
    type AXObserverCallback = unsafe extern "C" fn(
        observer: AXObserverRef,
        element: AXUIElementRef,
        notification: CFStringRef,
        refcon: *mut c_void,
    );

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        static kCFBooleanTrue: CFBooleanRef;
        static kCFRunLoopDefaultMode: CFStringRef;
        static kCFTypeDictionaryKeyCallBacks: c_void;
        static kCFTypeDictionaryValueCallBacks: c_void;

        fn CFRelease(cf: CFTypeRef);
        fn CFRetain(cf: CFTypeRef) -> CFTypeRef;
        fn CFRunLoopGetCurrent() -> CFRunLoopRef;
        fn CFRunLoopAddSource(rl: CFRunLoopRef, source: CFRunLoopSourceRef, mode: CFStringRef);
        fn CFRunLoopRemoveSource(rl: CFRunLoopRef, source: CFRunLoopSourceRef, mode: CFStringRef);
        fn CFRunLoopRunInMode(
            mode: CFStringRef,
            seconds: f64,
            return_after_source_handled: u8,
        ) -> i32;
        fn CFStringCreateWithCString(
            alloc: *const c_void,
            c_str: *const c_char,
            encoding: u32,
        ) -> CFStringRef;
        fn CFStringGetLength(the_string: CFStringRef) -> isize;
        fn CFStringGetMaximumSizeForEncoding(length: isize, encoding: u32) -> isize;
        fn CFStringGetCString(
            the_string: CFStringRef,
            buffer: *mut c_char,
            buffer_size: isize,
            encoding: u32,
        ) -> bool;

        fn CFArrayGetCount(the_array: CFArrayRef) -> isize;
        fn CFArrayGetValueAtIndex(the_array: CFArrayRef, idx: isize) -> *const c_void;

        fn CFDictionaryGetValue(the_dict: CFDictionaryRef, key: *const c_void) -> *const c_void;
        fn CFDictionaryCreate(
            allocator: *const c_void,
            keys: *const *const c_void,
            values: *const *const c_void,
            num_values: isize,
            key_callbacks: *const c_void,
            value_callbacks: *const c_void,
        ) -> CFDictionaryRef;

        fn CFNumberGetValue(number: CFNumberRef, the_type: i32, value_ptr: *mut c_void) -> bool;
        fn CFBooleanGetValue(boolean: CFBooleanRef) -> bool;
        fn CFGetTypeID(cf: CFTypeRef) -> usize;
        fn CFBooleanGetTypeID() -> usize;
        fn CFStringGetTypeID() -> usize;
        fn CFArrayGetTypeID() -> usize;
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGGetDisplaysWithPoint(
            point: CGPoint,
            max: u32,
            displays: *mut u32,
            count: *mut u32,
        ) -> i32;
        fn CGDisplayBounds(display: u32) -> CGRect;
        fn CGWindowListCopyWindowInfo(option: u32, relative_to_window: u32) -> CFArrayRef;
        fn CGEventSourceCounterForEventType(state_id: i32, event_type: u32) -> u32;
        fn CGEventSourceButtonState(state_id: i32, button: u32) -> bool;
        fn CGEventSourceFlagsState(state_id: i32) -> u64;
        fn CGEventCreate(source: CFTypeRef) -> CFTypeRef;
        fn CGEventGetLocation(event: CFTypeRef) -> CGPoint;
        fn CGRectMakeWithDictionaryRepresentation(dict: CFDictionaryRef, rect: *mut CGRect)
            -> bool;
    }

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> bool;
        fn AXIsProcessTrustedWithOptions(the_dict: CFDictionaryRef) -> bool;
        fn AXUIElementCreateSystemWide() -> AXUIElementRef;
        fn AXUIElementCreateApplication(pid: i32) -> AXUIElementRef;
        fn AXUIElementSetMessagingTimeout(element: AXUIElementRef, seconds: f32) -> i32;
        fn AXUIElementGetPid(element: AXUIElementRef, pid: *mut i32) -> i32;
        fn AXUIElementSetAttributeValue(
            element: AXUIElementRef,
            attribute: CFStringRef,
            value: CFTypeRef,
        ) -> i32;
        fn AXUIElementCopyAttributeValue(
            element: AXUIElementRef,
            attribute: CFStringRef,
            value: *mut CFTypeRef,
        ) -> i32;
        fn AXUIElementIsAttributeSettable(
            element: AXUIElementRef,
            attribute: CFStringRef,
            settable: *mut u8,
        ) -> i32;
        fn AXUIElementCopyElementAtPosition(
            application: AXUIElementRef,
            x: f32,
            y: f32,
            element: *mut AXUIElementRef,
        ) -> i32;
        fn AXValueGetValue(value: AXValueRef, the_type: u32, value_ptr: *mut c_void) -> bool;
        fn AXObserverCreate(
            application: i32,
            callback: AXObserverCallback,
            out_observer: *mut AXObserverRef,
        ) -> i32;
        fn AXObserverGetRunLoopSource(observer: AXObserverRef) -> CFRunLoopSourceRef;
        fn AXObserverAddNotification(
            observer: AXObserverRef,
            element: AXUIElementRef,
            notification: CFStringRef,
            refcon: *mut c_void,
        ) -> i32;
    }

    struct CfGuard(CFTypeRef);
    impl Drop for CfGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CFRelease(self.0) };
            }
        }
    }

    struct SendCfGuard(CfGuard);
    // SAFETY: AXUIElementRef is reference-counted thread-safely by CoreFoundation
    // and queried across threads via Mach IPC under Mutex synchronization.
    unsafe impl Send for SendCfGuard {}

    struct CachedAxComposer {
        pid: i32,
        window_id: u32,
        editor: SendCfGuard,
    }

    static CACHED_AX_COMPOSER: std::sync::Mutex<Option<CachedAxComposer>> =
        std::sync::Mutex::new(None);
    static AX_GEOMETRY_DIRTY_SEQ: AtomicU64 = AtomicU64::new(0);
    static AX_WATCH_TARGET_PID: std::sync::atomic::AtomicI32 =
        std::sync::atomic::AtomicI32::new(0);
    static AX_OBSERVER_WAKE: std::sync::OnceLock<(
        std::sync::Mutex<i32>,
        std::sync::Condvar,
    )> = std::sync::OnceLock::new();

    unsafe extern "C" fn ax_geometry_observer_callback(
        _observer: AXObserverRef,
        _element: AXUIElementRef,
        _notification: CFStringRef,
        _refcon: *mut c_void,
    ) {
        AX_GEOMETRY_DIRTY_SEQ.fetch_add(1, Ordering::Release);
    }

    pub(super) fn set_watched_perch_pid(pid: Option<i32>) {
        let desired = pid.unwrap_or(0).max(0);
        let prev = AX_WATCH_TARGET_PID.swap(desired, Ordering::AcqRel);
        if prev == desired {
            return;
        }
        if desired == 0 {
            if let Ok(mut guard) = CACHED_AX_COMPOSER.lock() {
                *guard = None;
            }
        }
        let sync_pair = AX_OBSERVER_WAKE.get_or_init(|| {
            let pair = (std::sync::Mutex::new(0i32), std::sync::Condvar::new());
            std::thread::Builder::new()
                .name("sena-ax-observer".into())
                .spawn(run_ax_observer_daemon)
                .ok();
            pair
        });
        if let Ok(mut g) = sync_pair.0.lock() {
            *g = desired;
            sync_pair.1.notify_one();
        }
    }

    pub(super) fn take_ax_observer_dirty(last_seen: &mut u64) -> bool {
        let cur = AX_GEOMETRY_DIRTY_SEQ.load(Ordering::Acquire);
        if cur != *last_seen {
            *last_seen = cur;
            true
        } else {
            false
        }
    }

    fn run_ax_observer_daemon() {
        const NOTIFS: &[&str] = &[
            "AXResized",
            "AXMoved",
            "AXValueChanged",
            "AXFocusedUIElementChanged",
            "AXFocusedWindowChanged",
            "AXUIElementDestroyed",
        ];
        let Some(sync_pair) = AX_OBSERVER_WAKE.get() else {
            return;
        };
        let mut registered_pid: i32 = 0;
        let mut active_obs: Option<(CfGuard, CFRunLoopSourceRef)> = None;

        loop {
            let desired = AX_WATCH_TARGET_PID.load(Ordering::Acquire);
            if desired <= 0 {
                if let Some((obs_guard, src)) = active_obs.take() {
                    unsafe {
                        let rl = CFRunLoopGetCurrent();
                        if !rl.is_null() && !src.is_null() {
                            CFRunLoopRemoveSource(rl, src, kCFRunLoopDefaultMode);
                        }
                    }
                    drop(obs_guard);
                }
                registered_pid = 0;
                if let Ok(mut g) = sync_pair.0.lock() {
                    while AX_WATCH_TARGET_PID.load(Ordering::Acquire) <= 0 {
                        g = match sync_pair.1.wait(g) {
                            Ok(guard) => guard,
                            Err(p) => p.into_inner(),
                        };
                    }
                }
                continue;
            }

            if desired != registered_pid {
                if let Some((obs_guard, src)) = active_obs.take() {
                    unsafe {
                        let rl = CFRunLoopGetCurrent();
                        if !rl.is_null() && !src.is_null() {
                            CFRunLoopRemoveSource(rl, src, kCFRunLoopDefaultMode);
                        }
                    }
                    drop(obs_guard);
                }
                registered_pid = desired;
                unsafe {
                    let mut obs_raw: AXObserverRef = ptr::null_mut();
                    if is_accessibility_trusted()
                        && AXObserverCreate(desired, ax_geometry_observer_callback, &mut obs_raw)
                            == K_AX_ERROR_SUCCESS
                        && !obs_raw.is_null()
                    {
                        let obs_guard = CfGuard(obs_raw as CFTypeRef);
                        let app_el = AXUIElementCreateApplication(desired);
                        if !app_el.is_null() {
                            let _app_g = CfGuard(app_el);
                            AXUIElementSetMessagingTimeout(app_el, 0.04);
                            for &name in NOTIFS {
                                if let Some(cf_name) = make_cfstring(name) {
                                    let _ = AXObserverAddNotification(
                                        obs_raw,
                                        app_el,
                                        cf_name.0,
                                        ptr::null_mut(),
                                    );
                                }
                            }
                        }
                        let src = AXObserverGetRunLoopSource(obs_raw);
                        let rl = CFRunLoopGetCurrent();
                        if !rl.is_null() && !src.is_null() {
                            CFRunLoopAddSource(rl, src, kCFRunLoopDefaultMode);
                            active_obs = Some((obs_guard, src));
                        }
                    }
                }
            }

            if active_obs.is_some() {
                unsafe {
                    let _ = CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.045, 1);
                }
            } else {
                std::thread::sleep(Duration::from_millis(60));
            }
        }
    }

    unsafe fn store_cached_composer(pid: i32, window_id: u32, elem: AXUIElementRef) {
        if let Some(retained) = retain_guard(elem) {
            if let Ok(mut g) = CACHED_AX_COMPOSER.lock() {
                *g = Some(CachedAxComposer {
                    pid,
                    window_id,
                    editor: SendCfGuard(retained),
                });
            }
        }
    }

    unsafe fn retain_guard(ptr: CFTypeRef) -> Option<CfGuard> {
        if ptr.is_null() {
            None
        } else {
            Some(CfGuard(CFRetain(ptr)))
        }
    }

    unsafe fn make_cfstring(s: &str) -> Option<CfGuard> {
        let c = CString::new(s).ok()?;
        let ptr = CFStringCreateWithCString(ptr::null(), c.as_ptr(), K_CF_STRING_ENCODING_UTF8);
        if ptr.is_null() {
            None
        } else {
            Some(CfGuard(ptr))
        }
    }

    unsafe fn cfstring_to_rust(cf: CFStringRef) -> Option<String> {
        if cf.is_null() || CFGetTypeID(cf) != CFStringGetTypeID() {
            return None;
        }
        let len = CFStringGetLength(cf);
        let max_sz = CFStringGetMaximumSizeForEncoding(len, K_CF_STRING_ENCODING_UTF8) + 2;
        if max_sz <= 0 || max_sz > 4096 {
            return None;
        }
        let mut buf = vec![0u8; max_sz as usize];
        if CFStringGetCString(
            cf,
            buf.as_mut_ptr() as *mut c_char,
            max_sz,
            K_CF_STRING_ENCODING_UTF8,
        ) {
            let nul = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
            String::from_utf8(buf[..nul].to_vec()).ok()
        } else {
            None
        }
    }

    unsafe fn copy_ax_attr(elem: AXUIElementRef, attr: &str) -> Option<CfGuard> {
        if !may_probe() {
            return None;
        }
        let key = make_cfstring(attr)?;
        let mut out: CFTypeRef = ptr::null();
        let code = AXUIElementCopyAttributeValue(elem, key.0, &mut out);
        if code == K_AX_ERROR_SUCCESS && !out.is_null() {
            Some(CfGuard(out))
        } else {
            None
        }
    }

    unsafe fn read_ax_string(elem: AXUIElementRef, attr: &str) -> Option<String> {
        let val = copy_ax_attr(elem, attr)?;
        cfstring_to_rust(val.0)
    }

    unsafe fn collect_dom_classes(value: CFTypeRef) -> Vec<String> {
        if !value.is_null() && CFGetTypeID(value) == CFArrayGetTypeID() {
            let count = CFArrayGetCount(value).min(24);
            let mut out = Vec::with_capacity(count as usize);
            for i in 0..count {
                if let Some(s) = cfstring_to_rust(CFArrayGetValueAtIndex(value, i)) {
                    out.push(s);
                }
            }
            return out;
        }
        if let Some(raw) = cfstring_to_rust(value) {
            return raw.split_whitespace().map(str::to_string).collect();
        }
        Vec::new()
    }

    unsafe fn class_list_matches(value: CFTypeRef, matches: impl Fn(&str) -> bool) -> bool {
        if !value.is_null() && CFGetTypeID(value) == CFArrayGetTypeID() {
            return (0..CFArrayGetCount(value)).any(|i| {
                cfstring_to_rust(CFArrayGetValueAtIndex(value, i))
                    .as_deref()
                    .is_some_and(&matches)
            });
        }
        cfstring_to_rust(value).is_some_and(|classes| classes.split_whitespace().any(matches))
    }

    unsafe fn class_list_contains(value: CFTypeRef, class: &str) -> bool {
        class_list_matches(value, |candidate| candidate == class)
    }

    unsafe fn read_ax_bool(elem: AXUIElementRef, attr: &str) -> Option<bool> {
        let val = copy_ax_attr(elem, attr)?;
        if CFGetTypeID(val.0) == CFBooleanGetTypeID() {
            Some(CFBooleanGetValue(val.0))
        } else {
            None
        }
    }

    unsafe fn read_ax_rect(elem: AXUIElementRef) -> Option<CGRect> {
        let pos_val = copy_ax_attr(elem, "AXPosition")?;
        let size_val = copy_ax_attr(elem, "AXSize")?;
        let mut pt = CGPoint::default();
        let mut sz = CGSize::default();
        let ok_p = AXValueGetValue(
            pos_val.0,
            K_AX_VALUE_CGPOINT_TYPE,
            &mut pt as *mut _ as *mut c_void,
        );
        let ok_s = AXValueGetValue(
            size_val.0,
            K_AX_VALUE_CGSIZE_TYPE,
            &mut sz as *mut _ as *mut c_void,
        );
        if ok_p && ok_s && sz.width > 1.0 && sz.height > 1.0 {
            Some(CGRect {
                origin: pt,
                size: sz,
            })
        } else {
            None
        }
    }

    /// 判断 `AXComboBox` 节点是否是支持文本输入的复合输入框（如 Antigravity `@file`/`/slash` 输入框）
    unsafe fn is_editable_combobox_node(elem: AXUIElementRef) -> bool {
        let ax_editable = read_ax_bool(elem, "AXEditable");
        let classes_vec = copy_ax_attr(elem, "AXDOMClassList")
            .map(|v| collect_dom_classes(v.0))
            .unwrap_or_default();
        let class_refs: Vec<&str> = classes_vec.iter().map(String::as_str).collect();
        let dom_id = read_ax_string(elem, "AXDOMIdentifier");
        let value_settable = is_ax_attr_settable(elem, "AXValue");
        let has_caret_or_placeholder = copy_ax_attr(elem, "AXSelectedTextRange").is_some()
            || copy_ax_attr(elem, "AXInsertionPointLineNumber").is_some()
            || copy_ax_attr(elem, "AXPlaceholderValue").is_some();
        let has_editable_child = copy_ax_attr(elem, "AXChildren").is_some_and(|children| {
            let n = CFArrayGetCount(children.0).min(4);
            (0..n).any(|i| {
                let c = CFArrayGetValueAtIndex(children.0, i);
                !c.is_null() && {
                    let cr = read_ax_string(c, "AXRole").unwrap_or_default();
                    matches!(cr.as_str(), "AXTextField" | "AXTextArea")
                        || read_ax_bool(c, "AXEditable") == Some(true)
                }
            })
        });
        super::is_editable_combobox_semantics(
            ax_editable,
            value_settable,
            has_caret_or_placeholder,
            has_editable_child,
            &class_refs,
            dom_id.as_deref(),
        )
    }

    /// 判断单个 AX 节点本身是否属于下拉菜单、模型选择器弹层或 Popover/Dialog
    unsafe fn is_transient_overlay_node(elem: AXUIElementRef) -> bool {
        let role = read_ax_string(elem, "AXRole").unwrap_or_default();
        // 只读 AXComboBox（如 Codex 中 `<button role="combobox">` 模型切换按钮）属于弹出选择器，
        // 而可输入 AXComboBox（如 Antigravity `@file`/`/slash` 对话框）属于合法主输入框！
        if role == "AXComboBox" && !is_editable_combobox_node(elem) {
            return true;
        }
        let subrole = read_ax_string(elem, "AXSubrole");
        let classes_vec = copy_ax_attr(elem, "AXDOMClassList")
            .map(|v| collect_dom_classes(v.0))
            .unwrap_or_default();
        // 保留 Codex 内联问题请求卡片（`@container/request-card`）作为合法输入框上沿组件
        if classes_vec.iter().any(|c| c == "@container/request-card") {
            return false;
        }
        let class_refs: Vec<&str> = classes_vec.iter().map(String::as_str).collect();
        let dom_id = read_ax_string(elem, "AXDOMIdentifier");
        super::is_transient_overlay_semantics(
            &role,
            subrole.as_deref(),
            &class_refs,
            dom_id.as_deref(),
        )
    }

    /// 检查节点或其祖先链（最多向上 10 层至 AXWebArea/AXWindow）是否位于浮动菜单/模型选择弹层内部
    unsafe fn is_inside_transient_overlay(elem: AXUIElementRef) -> bool {
        if is_transient_overlay_node(elem) {
            return true;
        }
        let mut next = copy_ax_attr(elem, "AXParent");
        for _ in 0..10 {
            let Some(parent) = next else {
                break;
            };
            let role = read_ax_string(parent.0, "AXRole").unwrap_or_default();
            if matches!(role.as_str(), "AXWebArea" | "AXWindow" | "AXApplication") {
                break;
            }
            if is_transient_overlay_node(parent.0) {
                return true;
            }
            next = copy_ax_attr(parent.0, "AXParent");
        }
        false
    }

    pub fn is_accessibility_trusted() -> bool {
        unsafe { AXIsProcessTrusted() }
    }

    #[repr(C)]
    #[derive(Debug, Clone, Copy, Default)]
    struct CFRange {
        location: isize,
        length: isize,
    }

    const K_AX_VALUE_CFRANGE_TYPE: u32 = 4;

    unsafe fn cfstring_to_rust_with_limit(cf: CFStringRef, max_bytes: isize) -> Option<String> {
        if cf.is_null() || CFGetTypeID(cf) != CFStringGetTypeID() {
            return None;
        }
        let len = CFStringGetLength(cf);
        let max_sz = CFStringGetMaximumSizeForEncoding(len, K_CF_STRING_ENCODING_UTF8) + 2;
        if max_sz <= 0 || max_sz > max_bytes {
            return None;
        }
        let mut buf = vec![0u8; max_sz as usize];
        if CFStringGetCString(
            cf,
            buf.as_mut_ptr() as *mut c_char,
            max_sz,
            K_CF_STRING_ENCODING_UTF8,
        ) {
            let nul = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
            String::from_utf8(buf[..nul].to_vec()).ok()
        } else {
            None
        }
    }

    unsafe fn read_ax_marked_ime_composing(elem: AXUIElementRef) -> bool {
        let Some(val) = copy_ax_attr(elem, "AXMarkedTextRange") else {
            return false;
        };
        let mut range = CFRange::default();
        AXValueGetValue(
            val.0,
            K_AX_VALUE_CFRANGE_TYPE,
            &mut range as *mut _ as *mut c_void,
        ) && range.length > 0
    }

    unsafe fn read_editable_text_value(elem: AXUIElementRef) -> Option<String> {
        if let Some(val) = copy_ax_attr(elem, "AXValue") {
            if let Some(s) = cfstring_to_rust_with_limit(val.0, 32_768) {
                if !s.is_empty() {
                    return Some(s);
                }
            }
        }
        let children = copy_ax_attr(elem, "AXChildren")?;
        let mut parts: Vec<String> = Vec::new();
        let mut stack: Vec<(CfGuard, usize)> = Vec::new();
        let n = CFArrayGetCount(children.0).min(32);
        for idx in (0..n).rev() {
            if let Some(cg) = retain_guard(CFArrayGetValueAtIndex(children.0, idx)) {
                stack.push((cg, 1));
            }
        }
        let mut visited = 0usize;
        while let Some((node, depth)) = stack.pop() {
            visited += 1;
            if visited > 48 {
                break;
            }
            let role = read_ax_string(node.0, "AXRole").unwrap_or_default();
            if role == "AXStaticText" {
                if let Some(val) = copy_ax_attr(node.0, "AXValue") {
                    if let Some(s) = cfstring_to_rust_with_limit(val.0, 16_384) {
                        if !s.is_empty() {
                            parts.push(s);
                        }
                    }
                }
                continue;
            }
            if depth < 4 && matches!(role.as_str(), "AXGroup" | "AXTextArea" | "AXParagraph") {
                if let Some(sub) = copy_ax_attr(node.0, "AXChildren") {
                    let sn = CFArrayGetCount(sub.0).min(24);
                    for idx in (0..sn).rev() {
                        if let Some(cg) = retain_guard(CFArrayGetValueAtIndex(sub.0, idx)) {
                            stack.push((cg, depth + 1));
                        }
                    }
                }
            }
        }
        if parts.is_empty() {
            None
        } else {
            Some(parts.join("\n"))
        }
    }

    unsafe fn has_terminal_dom_or_ancestor(elem: AXUIElementRef) -> bool {
        let check_one = |node: AXUIElementRef| -> bool {
            if let Some(classes) = copy_ax_attr(node, "AXDOMClassList") {
                if collect_dom_classes(classes.0).iter().any(|c| {
                    let l = c.to_ascii_lowercase();
                    l.contains("xterm") || l == "terminal" || l.contains("terminal-wrapper")
                }) {
                    return true;
                }
            }
            if let Some(dom_id) = read_ax_string(node, "AXDOMIdentifier") {
                let l = dom_id.to_ascii_lowercase();
                if l.contains("xterm") || l.contains("terminal") {
                    return true;
                }
            }
            if let Some(desc) = read_ax_string(node, "AXRoleDescription") {
                let l = desc.to_lowercase();
                if l.contains("terminal") || l.contains("终端") {
                    return true;
                }
            }
            false
        };
        if check_one(elem) {
            return true;
        }
        let mut next = copy_ax_attr(elem, "AXParent");
        for _ in 0..6 {
            let Some(parent) = next else {
                break;
            };
            let role = read_ax_string(parent.0, "AXRole").unwrap_or_default();
            if matches!(role.as_str(), "AXWindow" | "AXApplication") {
                break;
            }
            if check_one(parent.0) {
                return true;
            }
            next = copy_ax_attr(parent.0, "AXParent");
        }
        false
    }

    pub(super) fn probe_focused_editable(foreground: &super::ForegroundTarget) -> super::FocusedEditableProbe {
        let Some(pid) = foreground.pid else {
            return super::FocusedEditableProbe {
                is_secure: foreground.secure_field || !super::secure_input_clear(),
                ..Default::default()
            };
        };
        let (window_id, app_name, win_rect) = match foreground.window.as_ref() {
            Some((wid, owner, rect)) => (Some(*wid), owner.clone(), Some(*rect)),
            None => (None, String::new(), None),
        };
        let app_is_terminal = super::is_terminal_host_app_name(&app_name);
        if !super::secure_input_clear() || foreground.secure_field {
            return super::FocusedEditableProbe {
                pid: Some(pid),
                window_id,
                app_name,
                is_editable: false,
                is_terminal: app_is_terminal,
                is_secure: true,
                is_ime_composing: false,
                text_value: None,
            };
        }
        if app_is_terminal || !is_accessibility_trusted() || !may_probe() {
            return super::FocusedEditableProbe {
                pid: Some(pid),
                window_id,
                app_name,
                is_editable: false,
                is_terminal: app_is_terminal,
                is_secure: false,
                is_ime_composing: false,
                text_value: None,
            };
        }

        unsafe {
            let app_el = AXUIElementCreateApplication(pid);
            if app_el.is_null() {
                return super::FocusedEditableProbe {
                    pid: Some(pid),
                    window_id,
                    app_name,
                    ..Default::default()
                };
            }
            let _app_guard = CfGuard(app_el);
            AXUIElementSetMessagingTimeout(app_el, 0.085);

            set_electron_ax_manual_flags(pid);
            let focused_opt = resolve_focused_ui_element(app_el, pid, win_rect);

            let Some(focused) = focused_opt else {
                return super::FocusedEditableProbe {
                    pid: Some(pid),
                    window_id,
                    app_name,
                    ..Default::default()
                };
            };
            AXUIElementSetMessagingTimeout(focused.0, 0.085);

            if read_ax_string(focused.0, "AXSubrole").as_deref() == Some("AXSecureTextField") {
                return super::FocusedEditableProbe {
                    pid: Some(pid),
                    window_id,
                    app_name,
                    is_editable: false,
                    is_terminal: false,
                    is_secure: true,
                    is_ime_composing: false,
                    text_value: None,
                };
            }

            if has_terminal_dom_or_ancestor(focused.0) {
                return super::FocusedEditableProbe {
                    pid: Some(pid),
                    window_id,
                    app_name,
                    is_editable: false,
                    is_terminal: true,
                    is_secure: false,
                    is_ime_composing: false,
                    text_value: None,
                };
            }

            if is_inside_transient_overlay(focused.0) {
                return super::FocusedEditableProbe {
                    pid: Some(pid),
                    window_id,
                    app_name,
                    ..Default::default()
                };
            }

            let fallback_win = win_rect.unwrap_or(CGRect {
                origin: CGPoint { x: -10_000.0, y: -10_000.0 },
                size: CGSize { width: 30_000.0, height: 30_000.0 },
            });

            let mut editor_guard: Option<CfGuard> = None;
            if let Some(r) = read_ax_rect(focused.0) {
                if is_editable_composer_node(focused.0, r, fallback_win) {
                    editor_guard = retain_guard(focused.0);
                }
            }

            if editor_guard.is_none() {
                if let Some((host, _)) = climb_to_visible_composer_host(focused.0, fallback_win) {
                    editor_guard = Some(host);
                }
            }

            if editor_guard.is_none() && read_ax_rect(focused.0).is_none() {
                let role = read_ax_string(focused.0, "AXRole").unwrap_or_default();
                if (matches!(role.as_str(), "AXTextArea" | "AXTextField")
                    || (role == "AXComboBox" && is_editable_combobox_node(focused.0))
                    || read_ax_bool(focused.0, "AXEditable") == Some(true))
                    && !is_monaco_code_tab_editor(focused.0)
                {
                    editor_guard = retain_guard(focused.0);
                }
            }

            let Some(editor) = editor_guard else {
                return super::FocusedEditableProbe {
                    pid: Some(pid),
                    window_id,
                    app_name,
                    ..Default::default()
                };
            };

            let is_ime_composing =
                read_ax_marked_ime_composing(focused.0) || read_ax_marked_ime_composing(editor.0);
            let text_value =
                read_editable_text_value(focused.0).or_else(|| read_editable_text_value(editor.0));

            super::FocusedEditableProbe {
                pid: Some(pid),
                window_id,
                app_name,
                is_editable: true,
                is_terminal: false,
                is_secure: false,
                is_ime_composing,
                text_value,
            }
        }
    }

    pub(super) fn focused_secure_field(pid: i32) -> bool {
        if !may_probe() {
            return false;
        }
        unsafe {
            let app = AXUIElementCreateApplication(pid);
            if app.is_null() {
                return false;
            }
            let _app = CfGuard(app);
            AXUIElementSetMessagingTimeout(app, 0.10);
            let Some(focus) = copy_ax_attr(app, "AXFocusedUIElement") else {
                return false;
            };
            AXUIElementSetMessagingTimeout(focus.0, 0.10);
            read_ax_string(focus.0, "AXSubrole").as_deref() == Some("AXSecureTextField")
        }
    }

    pub fn prompt_accessibility_permission() -> bool {
        unsafe {
            let Some(k_prompt) = make_cfstring("AXTrustedCheckOptionPrompt") else {
                return AXIsProcessTrusted();
            };
            let keys = [k_prompt.0];
            let vals = [kCFBooleanTrue];
            let dict = CFDictionaryCreate(
                ptr::null(),
                keys.as_ptr(),
                vals.as_ptr(),
                1,
                &kCFTypeDictionaryKeyCallBacks as *const _,
                &kCFTypeDictionaryValueCallBacks as *const _,
            );
            if dict.is_null() {
                return AXIsProcessTrusted();
            }
            let _guard = CfGuard(dict);
            AXIsProcessTrustedWithOptions(dict)
        }
    }

    fn is_ignored_system_owner(name: &str) -> bool {
        let lower = name.to_lowercase();
        matches!(
            lower.as_str(),
            "dock"
                | "windowserver"
                | "control center"
                | "控制中心"
                | "notification center"
                | "通知中心"
                | "systemuiserver"
                | "spotlight"
                | "loginwindow"
                | "screencaptureui"
                | "finder"
                | "访达"
        )
    }

    #[cfg(test)]
    fn is_web_browser_host(name: &str) -> bool {
        let lower = name.to_lowercase();
        const BROWSERS: &[&str] = &[
            "chrome",
            "safari",
            "arc",
            "edge",
            "firefox",
            "brave",
            "dia",
            "zen",
            "vivaldi",
            "opera",
        ];
        BROWSERS.iter().any(|b| lower.contains(b))
    }

    pub(super) fn is_ai_or_chat_companion_app(name: &str) -> bool {
        if super::is_terminal_host_app_name(name) {
            return false;
        }
        let lower = name.to_lowercase();
        const KEYWORDS: &[&str] = &[
            "workbuddy",
            "codex",
            "claude",
            "chatgpt",
            "openai",
            "cursor",
            "windsurf",
            "trae",
            "zed",
            "code",
            "visual studio",
            "intellij",
            "pycharm",
            "webstorm",
            "goland",
            "clion",
            "rider",
            "rustrover",
            "android studio",
            "antigravity",
            "kiro",
            "cline",
            "roo",
            "continue",
            "gemini",
            "deepseek",
            "qwen",
            "通义",
            "doubao",
            "豆包",
            "yuanbao",
            "元宝",
            "kimi",
            "poe",
            "perplexity",
            "grok",
            "cherry",
            "chatbox",
            "lobechat",
            "nextchat",
            "anythingllm",
            "msty",
            "lm studio",
            "jan",
            "raycast",
            "linear",
            "craft",
            "typora",
            "chrome",
            "safari",
            "arc",
            "edge",
            "firefox",
            "brave",
            "wechat",
            "微信",
            "feishu",
            "飞书",
            "lark",
            "dingtalk",
            "钉钉",
            "slack",
            "discord",
            "telegram",
            "notion",
            "obsidian",
            "notes",
            "备忘录",
            "textedit",
            "文本编辑",
        ];
        KEYWORDS.iter().any(|kw| lower.contains(kw))
    }

    /// 零权限开销读取全局逻辑光标坐标（用于原生修复 NSWindow.ignoresMouseEvents 单向穿透锁死）
    pub fn current_cursor_position() -> Option<(f64, f64)> {
        unsafe {
            let event = CGEventCreate(ptr::null());
            if event.is_null() {
                return None;
            }
            let _event = CfGuard(event);
            let location = CGEventGetLocation(event);
            if location.x.is_finite() && location.y.is_finite() {
                Some((location.x, location.y))
            } else {
                None
            }
        }
    }

    pub fn current_pointer_snapshot_with_provenance() -> Option<(f64, f64, bool, bool, bool, bool)> {
        const ALT_MASK: u64 = 1 << 19;
        let (x, y) = current_cursor_position()?;
        unsafe {
            // state_id = 0: CombinedSessionState (physical + synthetic)
            // state_id = 1: HIDSystemState (strictly physical hardware HID driver state)
            let left_down = CGEventSourceButtonState(0, 0);
            let physical_left_down = CGEventSourceButtonState(1, 0);
            let right_down = CGEventSourceButtonState(0, 1);
            let alt_down = (CGEventSourceFlagsState(0) & ALT_MASK) != 0;
            Some((x, y, left_down, physical_left_down, right_down, alt_down))
        }
    }

    pub fn current_pointer_snapshot() -> Option<(f64, f64, bool, bool, bool)> {
        let (x, y, left_down, _, right_down, alt_down) = current_pointer_snapshot_with_provenance()?;
        Some((x, y, left_down, right_down, alt_down))
    }

    /// 对比 macOS `HIDSystemState (1)` 与 `CombinedSessionState (0)` 脉冲增量，
    /// 零权限精准剥离真实物理键鼠输入与 `CGEventPost` 合成注入脉冲。
    pub fn poll_input_provenance_deltas() -> (u32, u32) {
        static LAST_COUNTERS: std::sync::Mutex<Option<(u32, u32)>> = std::sync::Mutex::new(None);
        unsafe {
            let hid = [1u32, 3, 10]
                .into_iter()
                .fold(0u32, |acc, ev| acc.wrapping_add(CGEventSourceCounterForEventType(1, ev)));
            let comb = [1u32, 3, 10]
                .into_iter()
                .fold(0u32, |acc, ev| acc.wrapping_add(CGEventSourceCounterForEventType(0, ev)));
            let Ok(mut guard) = LAST_COUNTERS.lock() else {
                return (0, 0);
            };
            let Some((prev_hid, prev_comb)) = guard.replace((hid, comb)) else {
                return (0, 0);
            };
            let raw_hid_delta = hid.wrapping_sub(prev_hid);
            let raw_comb_delta = comb.wrapping_sub(prev_comb);
            let phys = if raw_hid_delta < 128 { raw_hid_delta } else { 0 };
            let comb_bounded = if raw_comb_delta < 128 { raw_comb_delta } else { 0 };
            let synth = comb_bounded.saturating_sub(phys);
            (phys, synth)
        }
    }

    unsafe fn display_size_at_point(x: f64, y: f64) -> (f64, f64) {
        let mut disp_id: u32 = 0;
        let mut disp_count: u32 = 0;
        if CGGetDisplaysWithPoint(CGPoint { x, y }, 1, &mut disp_id, &mut disp_count) == 0
            && disp_count > 0
        {
            let b = CGDisplayBounds(disp_id);
            if b.size.width > 0.0 && b.size.height > 0.0 {
                return (b.size.width, b.size.height);
            }
        }
        (1440.0, 900.0)
    }

    unsafe fn read_window_alpha_u8(dict: CFDictionaryRef, k_alpha: CFStringRef) -> Option<u8> {
        let alpha_num = CFDictionaryGetValue(dict, k_alpha);
        if alpha_num.is_null() {
            return None;
        }
        let mut alpha_f64: f64 = 1.0;
        if CFNumberGetValue(
            alpha_num,
            K_CF_NUMBER_FLOAT64_TYPE,
            &mut alpha_f64 as *mut _ as *mut c_void,
        ) && alpha_f64.is_finite()
        {
            Some((alpha_f64.clamp(0.0, 1.0) * 255.0).round() as u8)
        } else {
            None
        }
    }

    pub fn is_pet_unoccluded_at_point(x: f64, y: f64, our_pid: i32) -> bool {
        unsafe {
            let arr = CGWindowListCopyWindowInfo(CG_WINDOW_LIST_OPTS, 0);
            if arr.is_null() {
                return true;
            }
            let _arr_guard = CfGuard(arr);

            let Some(k_layer) = make_cfstring("kCGWindowLayer") else {
                return true;
            };
            let Some(k_pid) = make_cfstring("kCGWindowOwnerPID") else {
                return true;
            };
            let Some(k_owner) = make_cfstring("kCGWindowOwnerName") else {
                return true;
            };
            let Some(k_bounds) = make_cfstring("kCGWindowBounds") else {
                return true;
            };
            let k_alpha = make_cfstring("kCGWindowAlpha");
            let (screen_w, screen_h) = display_size_at_point(x, y);

            let count = CFArrayGetCount(arr);
            for i in 0..count {
                let dict = CFArrayGetValueAtIndex(arr, i);
                if dict.is_null() {
                    continue;
                }
                let bounds_dict = CFDictionaryGetValue(dict, k_bounds.0);
                if bounds_dict.is_null() {
                    continue;
                }
                let mut rect = CGRect::default();
                if !CGRectMakeWithDictionaryRepresentation(bounds_dict, &mut rect) {
                    continue;
                }
                if x < rect.origin.x
                    || x > rect.right()
                    || y < rect.origin.y
                    || y > rect.bottom()
                {
                    continue;
                }

                let mut layer: i32 = 0;
                let layer_num = CFDictionaryGetValue(dict, k_layer.0);
                if !layer_num.is_null() {
                    let _ = CFNumberGetValue(
                        layer_num,
                        K_CF_NUMBER_SINT32_TYPE,
                        &mut layer as *mut _ as *mut c_void,
                    );
                }

                let mut pid: i32 = 0;
                let pid_num = CFDictionaryGetValue(dict, k_pid.0);
                if !pid_num.is_null() {
                    let _ = CFNumberGetValue(
                        pid_num,
                        K_CF_NUMBER_SINT32_TYPE,
                        &mut pid as *mut _ as *mut c_void,
                    );
                }

                if pid == our_pid {
                    let is_pet_size = (rect.size.width - 180.0).abs() <= 8.0
                        && (rect.size.height - 220.0).abs() <= 8.0;
                    if is_pet_size {
                        return true;
                    }
                    // 命中了本进程更高层级的窗口（如 level=26 的提示词优化框或托盘菜单）
                    return false;
                }

                if layer < 25 {
                    // 已遍历到常规应用窗口层（layer < 25），说明上方没有任何浮层遮挡 pet (level = 25)
                    return true;
                }

                if (25..2000).contains(&layer) {
                    let owner_name = cfstring_to_rust(CFDictionaryGetValue(dict, k_owner.0))
                        .unwrap_or_default();
                    let alpha_u8 =
                        k_alpha.as_ref().and_then(|ka| read_window_alpha_u8(dict, ka.0));
                    let sample = super::WindowLayerSample {
                        pid: pid.max(0) as u32,
                        own_pid: our_pid.max(0) as u32,
                        target_pid: None,
                        owner_name: &owner_name,
                        class_name: "",
                        win32_ex_style: 0,
                        alpha_u8,
                        macos_layer: layer,
                        width: rect.size.width,
                        height: rect.size.height,
                        screen_width: screen_w,
                        screen_height: screen_h,
                    };
                    if super::is_virtual_cursor_or_overlay_window(&sample) {
                        continue;
                    }
                    // 存在真实的系统高优弹出菜单（如 Spotlight、状态栏菜单）遮挡该点
                    return false;
                }
            }
            true
        }
    }

    /// Z 序窗口穿透：当鼠标坐标上方覆盖了虚拟光标精灵或 `Computer Use` 透明 HUD 层时，
    /// 沿 `CGWindowListCopyWindowInfo` 向下穿透并定位真实底层业务窗口的 `owner_pid`。
    unsafe fn penetrate_window_owner_at_point(
        x: f64,
        y: f64,
        our_pid: i32,
        expected_pid: Option<i32>,
    ) -> (Option<i32>, bool) {
        let arr = CGWindowListCopyWindowInfo(CG_WINDOW_LIST_OPTS, 0);
        if arr.is_null() {
            return (expected_pid, false);
        }
        let _arr_guard = CfGuard(arr);
        let (Some(k_layer), Some(k_pid), Some(k_owner), Some(k_bounds)) = (
            make_cfstring("kCGWindowLayer"),
            make_cfstring("kCGWindowOwnerPID"),
            make_cfstring("kCGWindowOwnerName"),
            make_cfstring("kCGWindowBounds"),
        ) else {
            return (expected_pid, false);
        };
        let k_alpha = make_cfstring("kCGWindowAlpha");
        let (screen_w, screen_h) = display_size_at_point(x, y);
        let mut penetrated = false;
        let count = CFArrayGetCount(arr);
        for i in 0..count {
            let dict = CFArrayGetValueAtIndex(arr, i);
            if dict.is_null() {
                continue;
            }
            let bounds_dict = CFDictionaryGetValue(dict, k_bounds.0);
            if bounds_dict.is_null() {
                continue;
            }
            let mut rect = CGRect::default();
            if !CGRectMakeWithDictionaryRepresentation(bounds_dict, &mut rect) {
                continue;
            }
            if x < rect.origin.x || x > rect.right() || y < rect.origin.y || y > rect.bottom() {
                continue;
            }
            let mut pid: i32 = 0;
            let pid_num = CFDictionaryGetValue(dict, k_pid.0);
            if !pid_num.is_null() {
                let _ = CFNumberGetValue(
                    pid_num,
                    K_CF_NUMBER_SINT32_TYPE,
                    &mut pid as *mut _ as *mut c_void,
                );
            }
            if pid <= 0 || pid == our_pid {
                continue;
            }
            let mut layer: i32 = 0;
            let layer_num = CFDictionaryGetValue(dict, k_layer.0);
            if !layer_num.is_null() {
                let _ = CFNumberGetValue(
                    layer_num,
                    K_CF_NUMBER_SINT32_TYPE,
                    &mut layer as *mut _ as *mut c_void,
                );
            }
            let owner_name =
                cfstring_to_rust(CFDictionaryGetValue(dict, k_owner.0)).unwrap_or_default();
            if is_ignored_system_owner(&owner_name) {
                penetrated = true;
                continue;
            }
            let alpha_u8 = k_alpha.as_ref().and_then(|ka| read_window_alpha_u8(dict, ka.0));
            let sample = super::WindowLayerSample {
                pid: pid as u32,
                own_pid: our_pid.max(0) as u32,
                target_pid: expected_pid.filter(|&p| p > 0).map(|p| p as u32),
                owner_name: &owner_name,
                class_name: "",
                win32_ex_style: 0,
                alpha_u8,
                macos_layer: layer,
                width: rect.size.width,
                height: rect.size.height,
                screen_width: screen_w,
                screen_height: screen_h,
            };
            if super::is_virtual_cursor_or_overlay_window(&sample) {
                penetrated = true;
                continue;
            }
            return (Some(pid), penetrated);
        }
        (expected_pid, penetrated)
    }

    pub fn new_click_position(previous: &mut Option<u32>) -> Option<(f64, f64)> {
        if !may_probe() {
            return None;
        }
        unsafe {
            // Poll physical HID click count (state_id = 1) only; synthetic Computer Use clicks are ignored.
            let count = CGEventSourceCounterForEventType(1, 1);
            let delta = count.wrapping_sub(previous.replace(count)?);
            if !(1..64).contains(&delta) || !may_probe() {
                return None;
            }
            current_cursor_position()
        }
    }

    pub(super) fn find_foreground_window(front_pid: i32) -> Option<(u32, String, CGRect)> {
        if !may_probe() {
            return None;
        }
        unsafe {
            let arr = CGWindowListCopyWindowInfo(CG_WINDOW_LIST_OPTS, 0);
            if arr.is_null() {
                return None;
            }
            let _arr_guard = CfGuard(arr);

            let k_layer = make_cfstring("kCGWindowLayer")?;
            let k_pid = make_cfstring("kCGWindowOwnerPID")?;
            let k_owner = make_cfstring("kCGWindowOwnerName")?;
            let k_bounds = make_cfstring("kCGWindowBounds")?;
            let k_number = make_cfstring("kCGWindowNumber")?;

            let count = CFArrayGetCount(arr);
            let mut floating_fallback: Option<(u32, String, CGRect)> = None;
            for i in 0..count {
                let dict = CFArrayGetValueAtIndex(arr, i);
                if dict.is_null() {
                    continue;
                }

                let layer_num = CFDictionaryGetValue(dict, k_layer.0);
                if layer_num.is_null() {
                    continue;
                }
                let mut layer: i32 = -1;
                if !CFNumberGetValue(
                    layer_num,
                    K_CF_NUMBER_SINT32_TYPE,
                    &mut layer as *mut _ as *mut c_void,
                ) || !(0..=10).contains(&layer)
                {
                    continue;
                }

                let pid_num = CFDictionaryGetValue(dict, k_pid.0);
                if pid_num.is_null() {
                    continue;
                }
                let mut pid: i32 = 0;
                if !CFNumberGetValue(
                    pid_num,
                    K_CF_NUMBER_SINT32_TYPE,
                    &mut pid as *mut _ as *mut c_void,
                ) || pid != front_pid
                {
                    continue;
                }

                let owner_cf = CFDictionaryGetValue(dict, k_owner.0);
                let owner_name = cfstring_to_rust(owner_cf).unwrap_or_default();
                if owner_name.is_empty() || is_ignored_system_owner(&owner_name) {
                    continue;
                }

                let bounds_dict = CFDictionaryGetValue(dict, k_bounds.0);
                if bounds_dict.is_null() {
                    continue;
                }
                let mut rect = CGRect::default();
                if !CGRectMakeWithDictionaryRepresentation(bounds_dict, &mut rect) {
                    continue;
                }

                let min_h = if layer == 0 { 110.0 } else { 76.0 };
                if rect.size.width < 220.0 || rect.size.height < min_h {
                    continue;
                }

                let number = CFDictionaryGetValue(dict, k_number.0);
                let mut window_id = 0_u32;
                if !number.is_null()
                    && CFNumberGetValue(
                        number,
                        K_CF_NUMBER_SINT32_TYPE,
                        &mut window_id as *mut _ as *mut c_void,
                    )
                {
                    if layer == 0 {
                        return Some((window_id, owner_name, rect));
                    }
                    if floating_fallback.is_none() {
                        floating_fallback = Some((window_id, owner_name, rect));
                    }
                }
            }
            floating_fallback
        }
    }

    fn set_electron_ax_manual_flags(pid: i32) {
        if !may_probe() || !is_accessibility_trusted() || pid <= 0 {
            return;
        }
        unsafe {
            let app_el = AXUIElementCreateApplication(pid);
            if !app_el.is_null() {
                let _g = CfGuard(app_el);
                AXUIElementSetMessagingTimeout(app_el, 0.045);
                if let Some(k_manual) = make_cfstring("AXManualAccessibility") {
                    if !may_probe() {
                        return;
                    }
                    let _ = AXUIElementSetAttributeValue(app_el, k_manual.0, kCFBooleanTrue);
                }
                if let Some(k_enhanced) = make_cfstring("AXEnhancedUserInterface") {
                    if !may_probe() {
                        return;
                    }
                    let _ = AXUIElementSetAttributeValue(app_el, k_enhanced.0, kCFBooleanTrue);
                }
            }
        }
    }

    pub(super) fn prewarm_foreground_pid(pid: i32) {
        set_electron_ax_manual_flags(pid);
    }

    /// 自检恢复专用：清空缓存编辑器句柄、重启 AXObserver 监听订阅，并对目标主进程及焦点子渲染进程重申
    /// `AXManualAccessibility = true` 与 `AXEnhancedUserInterface = true`。
    pub(super) fn flush_ax_caches_and_rewarm(pid: Option<i32>) {
        if let Ok(mut guard) = CACHED_AX_COMPOSER.lock() {
            *guard = None;
        }
        let prev_watch = AX_WATCH_TARGET_PID.load(Ordering::Acquire);
        if prev_watch > 0 {
            set_watched_perch_pid(None);
        }
        if let Some(target_pid) = pid.filter(|&p| p > 0) {
            set_electron_ax_manual_flags(target_pid);
            if may_probe() && is_accessibility_trusted() {
                unsafe {
                    let app_el = AXUIElementCreateApplication(target_pid);
                    if !app_el.is_null() {
                        let _app_g = CfGuard(app_el);
                        AXUIElementSetMessagingTimeout(app_el, 0.055);
                        if let Some(k_focused) = make_cfstring("AXFocusedUIElement") {
                            let mut focused_el: AXUIElementRef = ptr::null();
                            if AXUIElementCopyAttributeValue(
                                app_el,
                                k_focused.0,
                                &mut focused_el,
                            ) == K_AX_ERROR_SUCCESS
                                && !focused_el.is_null()
                            {
                                let _fg = CfGuard(focused_el);
                                let mut owner_pid: i32 = 0;
                                if AXUIElementGetPid(focused_el, &mut owner_pid)
                                    == K_AX_ERROR_SUCCESS
                                    && owner_pid > 0
                                    && owner_pid != target_pid
                                {
                                    set_electron_ax_manual_flags(owner_pid);
                                }
                            }
                        }
                    }
                }
            }
            if prev_watch == target_pid {
                set_watched_perch_pid(Some(target_pid));
            }
        }
    }

    pub fn prewarm_electron_ax_tree(
        pid: i32,
        activated_ax_pids: &HashSet<i32>,
        force_reassert: bool,
    ) {
        if !force_reassert && activated_ax_pids.contains(&pid) {
            return;
        }
        set_electron_ax_manual_flags(pid);
    }

    unsafe fn is_ax_attr_settable(elem: AXUIElementRef, attr: &str) -> bool {
        if !may_probe() {
            return false;
        }
        let Some(key) = make_cfstring(attr) else {
            return false;
        };
        let mut settable: u8 = 0;
        AXUIElementIsAttributeSettable(elem, key.0, &mut settable) == K_AX_ERROR_SUCCESS
            && settable != 0
    }

    /// 兼容 Antigravity、Claude Desktop (Code)、VS Code / Cursor / Windsurf / JetBrains JCEF 中
    /// 独立进程 `<webview>` / OOPIF 子 PID 以及外层 `AXWindow -> AXWebArea` 深层嵌套焦点链（最多向下穿透 6 跳）。
    unsafe fn resolve_focused_ui_element(
        app_el: AXUIElementRef,
        host_pid: i32,
        win_rect: Option<CGRect>,
    ) -> Option<CfGuard> {
        let mut candidate = copy_ax_attr(app_el, "AXFocusedUIElement");
        if candidate.is_none() {
            let sys = AXUIElementCreateSystemWide();
            if !sys.is_null() {
                let _sys_g = CfGuard(sys);
                AXUIElementSetMessagingTimeout(sys, 0.085);
                candidate = copy_ax_attr(sys, "AXFocusedUIElement").filter(|focused| {
                    let mut owner = 0;
                    if AXUIElementGetPid(focused.0, &mut owner) != K_AX_ERROR_SUCCESS || owner <= 0
                    {
                        return false;
                    }
                    if owner == host_pid {
                        return true;
                    }
                    // 独立渲染器子进程（如 Electron Webview / OOPIF）：唤醒子进程 AX 树并校验窗口归属
                    win_rect.is_some_and(|wr| {
                        set_electron_ax_manual_flags(owner);
                        read_ax_rect(focused.0)
                            .map_or(true, |r| r.intersects(wr))
                    })
                });
            }
        }

        let mut cur = candidate?;
        for _ in 0..6 {
            let role = read_ax_string(cur.0, "AXRole").unwrap_or_default();
            if !matches!(
                role.as_str(),
                "AXWindow"
                    | "AXSheet"
                    | "AXWebArea"
                    | "AXGroup"
                    | "AXScrollArea"
                    | "AXSplitGroup"
                    | "AXLayoutArea"
                    | "AXUnknown"
            ) {
                break;
            }
            if role == "AXGroup"
                && (read_ax_bool(cur.0, "AXEditable") == Some(true)
                    || is_ax_attr_settable(cur.0, "AXValue"))
            {
                break;
            }
            let Some(inner) = copy_ax_attr(cur.0, "AXFocusedUIElement") else {
                break;
            };
            if inner.0 == cur.0 {
                break;
            }
            let mut inner_pid = 0;
            if AXUIElementGetPid(inner.0, &mut inner_pid) == K_AX_ERROR_SUCCESS
                && inner_pid > 0
                && inner_pid != host_pid
            {
                set_electron_ax_manual_flags(inner_pid);
            }
            AXUIElementSetMessagingTimeout(inner.0, 0.085);
            cur = inner;
        }
        Some(cur)
    }

    /// 剔除浏览器顶部地址栏 / Omnibox / 页内查找条，避免未聚焦底部对话输入框时误吸附到浏览器顶部
    fn is_browser_top_chrome_bar(rect: CGRect, win: CGRect) -> bool {
        win.size.height >= 340.0
            && rect.origin.y < win.origin.y + 88.0
            && rect.bottom() < win.origin.y + 148.0
    }

    fn has_rich_editor_dom_class(classes: &[String]) -> bool {
        const EDITOR_CLASSES: &[&str] = &[
            "ProseMirror",
            "ql-editor",
            "cm-content",
            "lexical-editor",
            "tiptap",
            "slate-editor",
            "DraftEditor-content",
            "monaco-editor",
            "monaco-mouse-cursor-text",
            "native-edit-context",
            "interactive-input-editor",
            "aislash-editor-input",
            "antigravity-composer",
            "rich-textarea",
            "prompt-textarea",
            "claude-composer",
            "composer-input",
            "chat-input",
            "cmdk-input",
            "textarea",
        ];
        classes.iter().any(|c| {
            EDITOR_CLASSES
                .iter()
                .any(|ec| c == ec || c.eq_ignore_ascii_case(ec))
        })
    }

    /// 检查 Monaco 编辑器节点是否属于主工作区源码文件标签页（`.editor-instance` / `workbench.parts.editor`），
    /// 避免在用户编辑普通代码文件时误把源码标签页识别为提示词对话框，同时完整放行侧栏 Agent / Cmd+K 内联输入框。
    unsafe fn is_monaco_code_tab_editor(elem: AXUIElementRef) -> bool {
        let self_classes = copy_ax_attr(elem, "AXDOMClassList")
            .map(|v| collect_dom_classes(v.0))
            .unwrap_or_default();
        let is_monaco_like = self_classes.iter().any(|c| {
            let l = c.to_ascii_lowercase();
            l.contains("monaco")
                || l == "inputarea"
                || l == "native-edit-context"
                || l.contains("view-lines")
        });
        let mut hop_storage: Vec<(Vec<String>, Option<String>)> = Vec::new();
        let mut next = copy_ax_attr(elem, "AXParent");
        let mut saw_monaco_ancestor = is_monaco_like;
        for hop in 0..12 {
            let Some(parent) = next else {
                break;
            };
            let role = read_ax_string(parent.0, "AXRole").unwrap_or_default();
            if matches!(role.as_str(), "AXWindow" | "AXApplication") {
                break;
            }
            let classes = copy_ax_attr(parent.0, "AXDOMClassList")
                .map(|v| collect_dom_classes(v.0))
                .unwrap_or_default();
            if classes.iter().any(|c| {
                let l = c.to_ascii_lowercase();
                l.contains("monaco") || l == "inputarea" || l == "native-edit-context"
            }) {
                saw_monaco_ancestor = true;
            }
            let dom_id = read_ax_string(parent.0, "AXDOMIdentifier");
            hop_storage.push((classes, dom_id));
            if !saw_monaco_ancestor && hop >= 2 {
                return false;
            }
            next = copy_ax_attr(parent.0, "AXParent");
        }
        if !saw_monaco_ancestor {
            return false;
        }
        let self_refs: Vec<&str> = self_classes.iter().map(String::as_str).collect();
        let hop_refs_storage: Vec<Vec<&str>> = hop_storage
            .iter()
            .map(|(cls, _)| cls.iter().map(String::as_str).collect())
            .collect();
        let hop_pairs: Vec<(&[&str], Option<&str>)> = hop_refs_storage
            .iter()
            .zip(hop_storage.iter())
            .map(|(cls_slice, (_, id))| (cls_slice.as_slice(), id.as_deref()))
            .collect();
        !super::classify_monaco_ancestor_chain(&self_refs, &hop_pairs)
    }

    unsafe fn is_editable_composer_node(
        elem: AXUIElementRef,
        rect: CGRect,
        win: CGRect,
    ) -> bool {
        if rect.size.width < 96.0
            || rect.size.height < 18.0
            || is_browser_top_chrome_bar(rect, win)
        {
            return false;
        }
        let role = read_ax_string(elem, "AXRole").unwrap_or_default();
        let subrole = read_ax_string(elem, "AXSubrole");
        if subrole.as_deref() == Some("AXSecureTextField") {
            return false;
        }
        // 先执行低开销自身可编辑性过滤（仅 2~4 次 IPC），避免在 720 节点全树搜索时对普通 AXGroup 展开 28 层祖先遍历超时！
        let editable_flag = read_ax_bool(elem, "AXEditable") == Some(true);
        let is_text_role = matches!(role.as_str(), "AXTextArea" | "AXTextField")
            || (role == "AXComboBox" && (editable_flag || is_editable_combobox_node(elem)));
        let is_candidate = if is_text_role
            || editable_flag
            || subrole.as_deref().is_some_and(|s| s.contains("Editable"))
        {
            true
        } else if role == "AXGroup" && is_ax_attr_settable(elem, "AXValue") {
            true
        } else {
            copy_ax_attr(elem, "AXDOMClassList")
                .map(|v| collect_dom_classes(v.0))
                .is_some_and(|classes| has_rich_editor_dom_class(&classes))
        };
        if !is_candidate {
            return false;
        }
        // 严格排除 IDE 内嵌终端 (xterm.js / terminal-wrapper)、弹出浮层与主工作区源码标签页
        if has_terminal_dom_or_ancestor(elem)
            || is_inside_transient_overlay(elem)
            || is_monaco_code_tab_editor(elem)
        {
            return false;
        }
        true
    }

    /// 当焦点或点击命中 Monaco `1×1pt` 隐藏代理 `<textarea class="inputarea">` / `.native-edit-context`
    /// 或富文本编辑器（ProseMirror / Lexical / Slate / 飞书 / Notion / 微信）内部窄行 `AXStaticText` 时，
    /// 沿 `AXParent` 向上回溯最多 8 跳以定位真实可见的输入框宿主容器。
    unsafe fn climb_to_visible_composer_host(
        start_elem: AXUIElementRef,
        win: CGRect,
    ) -> Option<(CfGuard, CGRect)> {
        let start_role = read_ax_string(start_elem, "AXRole").unwrap_or_default();
        if matches!(
            start_role.as_str(),
            "AXButton" | "AXPopUpButton" | "AXMenuItem" | "AXTab" | "AXLink"
        ) {
            return None;
        }
        let mut cur = copy_ax_attr(start_elem, "AXParent");
        for _ in 0..8 {
            let Some(parent) = cur else {
                break;
            };
            let role = read_ax_string(parent.0, "AXRole").unwrap_or_default();
            if matches!(
                role.as_str(),
                "AXWebArea"
                    | "AXWindow"
                    | "AXApplication"
                    | "AXButton"
                    | "AXPopUpButton"
                    | "AXMenuItem"
                    | "AXLink"
            ) {
                break;
            }
            if is_transient_overlay_node(parent.0) {
                return None;
            }
            if let Some(rect) = read_ax_rect(parent.0) {
                if rect.intersects(win) && is_editable_composer_node(parent.0, rect, win) {
                    return Some((parent, rect));
                }
            }
            cur = copy_ax_attr(parent.0, "AXParent");
        }
        None
    }

    /// 当鼠标点击刚发生但宿主应用 `AXFocusedUIElement` 仍停留在外层 `AXWebArea` / `AXWindow` 或异步未就绪时，
    /// 直接对点击逻辑坐标执行 `AXUIElementCopyElementAtPosition` 命中测试并解析输入框容器。
    unsafe fn query_composer_at_click_point(
        app_el: AXUIElementRef,
        host_pid: i32,
        click_pt: (f64, f64),
        win: CGRect,
    ) -> Option<(CfGuard, CGRect, bool)> {
        let hit_in_win = (win.origin.x..=win.right()).contains(&click_pt.0)
            && (win.origin.y..=win.bottom()).contains(&click_pt.1);
        if !hit_in_win || !may_probe() {
            return None;
        }
        let (penetrated_pid_opt, penetrated_overlay) = penetrate_window_owner_at_point(
            click_pt.0,
            click_pt.1,
            std::process::id() as i32,
            Some(host_pid),
        );
        let mut raw_hit: AXUIElementRef = ptr::null();
        let code = AXUIElementCopyElementAtPosition(
            app_el,
            click_pt.0 as f32,
            click_pt.1 as f32,
            &mut raw_hit,
        );
        let mut hit_guard = if code == K_AX_ERROR_SUCCESS && !raw_hit.is_null() {
            Some(CfGuard(raw_hit))
        } else {
            None
        };
        // 若 Z 序穿透发现顶层存在虚拟光标覆盖层且底层归属另一 helper/宿主 PID，直接向底层 PID 发起定点命中
        if hit_guard.is_none() {
            if let Some(real_pid) = penetrated_pid_opt.filter(|&p| p > 0 && p != host_pid) {
                set_electron_ax_manual_flags(real_pid);
                let target_app = AXUIElementCreateApplication(real_pid);
                if !target_app.is_null() {
                    let _tg = CfGuard(target_app);
                    AXUIElementSetMessagingTimeout(target_app, 0.065);
                    let mut p_hit: AXUIElementRef = ptr::null();
                    if AXUIElementCopyElementAtPosition(
                        target_app,
                        click_pt.0 as f32,
                        click_pt.1 as f32,
                        &mut p_hit,
                    ) == K_AX_ERROR_SUCCESS
                        && !p_hit.is_null()
                    {
                        hit_guard = Some(CfGuard(p_hit));
                    }
                }
            }
        }
        if hit_guard.is_none() && !penetrated_overlay {
            let sys = AXUIElementCreateSystemWide();
            if !sys.is_null() {
                let _sys_g = CfGuard(sys);
                AXUIElementSetMessagingTimeout(sys, 0.065);
                let mut sys_hit: AXUIElementRef = ptr::null();
                if AXUIElementCopyElementAtPosition(
                    sys,
                    click_pt.0 as f32,
                    click_pt.1 as f32,
                    &mut sys_hit,
                ) == K_AX_ERROR_SUCCESS
                    && !sys_hit.is_null()
                {
                    let cand = CfGuard(sys_hit);
                    let mut owner = 0;
                    if AXUIElementGetPid(cand.0, &mut owner) == K_AX_ERROR_SUCCESS && owner > 0 {
                        if owner == host_pid {
                            hit_guard = Some(cand);
                        } else if !super::is_known_virtual_cursor_or_hud_owner(
                            &read_ax_string(cand.0, "AXTitle").unwrap_or_default(),
                            "",
                        ) {
                            set_electron_ax_manual_flags(owner);
                            if read_ax_rect(cand.0).is_some_and(|r| r.intersects(win)) {
                                hit_guard = Some(cand);
                            }
                        }
                    }
                }
            }
        }

        let hit = hit_guard?;
        AXUIElementSetMessagingTimeout(hit.0, 0.065);
        if has_terminal_dom_or_ancestor(hit.0) {
            return None;
        }
        let hit_role = read_ax_string(hit.0, "AXRole").unwrap_or_default();
        if matches!(hit_role.as_str(), "AXButton" | "AXPopUpButton")
            || (hit_role == "AXComboBox" && !is_editable_combobox_node(hit.0))
            || is_inside_transient_overlay(hit.0)
        {
            return None;
        }

        if let Some(r) = read_ax_rect(hit.0) {
            if r.intersects(win) && is_editable_composer_node(hit.0, r, win) {
                let ime = read_ax_marked_ime_composing(hit.0);
                return retain_guard(hit.0).map(|g| (g, r, ime));
            }
        }
        if let Some((host, rect)) = climb_to_visible_composer_host(hit.0, win) {
            let ime = read_ax_marked_ime_composing(hit.0) || read_ax_marked_ime_composing(host.0);
            return Some((host, rect, ime));
        }
        // 若点击落在复合输入框外层紧凑胶囊留白区（高度 <= 220pt，且非消息流滚动区），允许浅层向下探测 4 层
        if let Some(hr) = read_ax_rect(hit.0) {
            if hr.size.height <= 220.0 && !is_chat_history_scroll_node(hit.0, hr, win, false) {
                let mut stack = vec![(retain_guard(hit.0)?, 0usize)];
                let mut visited = 0usize;
                while let Some((node, depth)) = stack.pop() {
                    visited += 1;
                    if visited > 32 {
                        break;
                    }
                    if depth > 0 && !is_transient_overlay_node(node.0) {
                        if let Some(r) = read_ax_rect(node.0) {
                            if r.intersects(win) && is_editable_composer_node(node.0, r, win) {
                                let ime = read_ax_marked_ime_composing(node.0);
                                return Some((node, r, ime));
                            }
                        }
                    }
                    if depth < 4 {
                        if let Some(children) = copy_ax_attr(node.0, "AXChildren") {
                            let n = CFArrayGetCount(children.0).min(12);
                            for idx in 0..n {
                                if let Some(cg) = retain_guard(CFArrayGetValueAtIndex(children.0, idx)) {
                                    stack.push((cg, depth + 1));
                                }
                            }
                        }
                    }
                }
            }
        }
        None
    }

    /// 兼容无边框 Electron / NSPanel 应用（如 Antigravity.app、Raycast、ChatGPT 桌面端、Linear）：
    /// 当 `AXFocusedWindow` 为空时依次回退 `AXMainWindow` 与 `AXWindows`。
    unsafe fn resolve_ax_target_windows(app_el: AXUIElementRef, win: CGRect) -> Vec<CfGuard> {
        let mut out: Vec<CfGuard> = Vec::with_capacity(2);
        if let Some(foc) = copy_ax_attr(app_el, "AXFocusedWindow") {
            out.push(foc);
            return out;
        }
        if let Some(main_w) = copy_ax_attr(app_el, "AXMainWindow") {
            out.push(main_w);
            return out;
        }
        if let Some(wins) = copy_ax_attr(app_el, "AXWindows") {
            let n = CFArrayGetCount(wins.0).min(6);
            for i in 0..n {
                let w = CFArrayGetValueAtIndex(wins.0, i);
                if !w.is_null() && read_ax_rect(w).map_or(true, |r| r.intersects(win)) {
                    if let Some(g) = retain_guard(w) {
                        out.push(g);
                        if out.len() >= 2 {
                            break;
                        }
                    }
                }
            }
        }
        out
    }

    unsafe fn search_composer_in_subtree(
        root: AXUIElementRef,
        win: CGRect,
    ) -> Option<(CfGuard, CGRect)> {
        // Chromium puts the composer after the transcript, sometimes over 30 AX levels deep.
        // Visit the last children first so a long transcript cannot exhaust the node budget,
        // while never pruning focused sidebar composers (e.g. Claude Code IDE panel) located above bottom bars!
        let mut stack = vec![(retain_guard(root)?, 0)];
        let mut visited = 0usize;
        let mut best_fallback: Option<(CfGuard, CGRect)> = None;

        while let Some((node, depth)) = stack.pop() {
            visited += 1;
            if visited > 720 {
                break;
            }

            if depth > 0 {
                if is_transient_overlay_node(node.0) {
                    continue;
                }
                if let Some(rect) = read_ax_rect(node.0) {
                    if !rect.intersects(win) {
                        continue;
                    }
                    if is_editable_composer_node(node.0, rect, win) {
                        if read_ax_bool(node.0, "AXFocused") == Some(true) {
                            return Some((node, rect));
                        }
                        if best_fallback
                            .as_ref()
                            .map_or(true, |(_, r)| rect.origin.y > r.origin.y)
                        {
                            best_fallback = Some((node, rect));
                        }
                        continue;
                    }
                }
            }

            if depth >= 64 {
                continue;
            }

            if let Some(children_arr) = copy_ax_attr(node.0, "AXChildren") {
                let n = CFArrayGetCount(children_arr.0);
                for idx in (n - 48).max(0)..n {
                    let child_ptr = CFArrayGetValueAtIndex(children_arr.0, idx);
                    if let Some(cg) = retain_guard(child_ptr) {
                        stack.push((cg, depth + 1));
                    }
                }
            }
        }

        best_fallback
    }

    /// 判断某个节点是否是聊天历史滚动流（防止向上合并时把主对话消息流并入输入框容器）
    unsafe fn is_chat_history_scroll_node(
        elem: AXUIElementRef,
        rect: CGRect,
        win_rect: CGRect,
        at_viewport: bool,
    ) -> bool {
        if !has_transcript_extent(rect, win_rect, at_viewport) {
            return false;
        }
        let role = read_ax_string(elem, "AXRole").unwrap_or_default();
        if matches!(role.as_str(), "AXRadioGroup" | "AXListBox")
            || copy_ax_attr(elem, "AXDOMClassList")
                .is_some_and(|v| class_list_contains(v.0, "@container/request-card"))
        {
            return false;
        }
        if matches!(
            role.as_str(),
            "AXScrollArea" | "AXList" | "AXTable" | "AXOutline"
        ) && (rect.size.height >= 160.0 || rect.origin.y <= win_rect.origin.y + 116.0)
        {
            return true;
        }
        // 兼容 Antigravity / Cursor / Claude / Gemini 中新建空会话欢迎页或未溢出消息流 (<div class="flex-1"> 暴露为 AXGroup)
        if rect.size.height >= (win_rect.size.height * 0.36).max(240.0) {
            return true;
        }
        if at_viewport
            && rect.origin.y <= win_rect.origin.y + 116.0
            && rect.size.height >= (win_rect.size.height * 0.30).max(200.0)
        {
            return true;
        }
        if let Some(children) = copy_ax_attr(elem, "AXChildren") {
            let n = CFArrayGetCount(children.0).min(8);
            for i in 0..n {
                let c = CFArrayGetValueAtIndex(children.0, i);
                if c.is_null() {
                    continue;
                }
                let c_role = read_ax_string(c, "AXRole").unwrap_or_default();
                if c_role == "AXScrollArea" {
                    if let Some(cr) = read_ax_rect(c) {
                        if cr.size.height >= 160.0 {
                            return true;
                        }
                    }
                }
            }
        }
        false
    }

    fn has_transcript_extent(rect: CGRect, win: CGRect, at_viewport: bool) -> bool {
        let header = if at_viewport { 116.0 } else { 96.0 };
        rect.origin.y <= win.origin.y + header
            || rect.size.height >= (win.size.height * 0.42).max(260.0)
            || (at_viewport && rect.size.height >= win.size.height * 0.52)
    }

    unsafe fn parent_contains_chat_history_above(
        parent: AXUIElementRef,
        cur_rect: CGRect,
        win_rect: CGRect,
        at_viewport: bool,
    ) -> bool {
        let Some(children) = copy_ax_attr(parent, "AXChildren") else {
            return false;
        };
        let n = CFArrayGetCount(children.0).min(24);
        for i in 0..n {
            let child = CFArrayGetValueAtIndex(children.0, i);
            if child.is_null() {
                continue;
            }
            let Some(cr) = read_ax_rect(child) else {
                continue;
            };
            if cr.bottom() <= cur_rect.origin.y + 20.0
                && is_chat_history_scroll_node(child, cr, win_rect, at_viewport)
            {
                return true;
            }
        }
        false
    }

    unsafe fn contains_thumbnail(elem: AXUIElementRef, depth: usize) -> bool {
        let role = read_ax_string(elem, "AXRole").unwrap_or_default();
        if role == "AXImage" {
            return read_ax_rect(elem)
                .is_some_and(|r| r.size.width >= 32.0 && r.size.height >= 32.0);
        }
        if depth == 0 || !matches!(role.as_str(), "AXGroup" | "AXList" | "AXButton" | "AXLink") {
            return false;
        }
        copy_ax_attr(elem, "AXChildren").is_some_and(|children| {
            (0..CFArrayGetCount(children.0).min(6)).any(|i| {
                let child = CFArrayGetValueAtIndex(children.0, i);
                !child.is_null() && contains_thumbnail(child, depth - 1)
            })
        })
    }

    fn merge_upper_trays(mut card: CGRect, mut trays: Vec<(CGRect, bool)>) -> CGRect {
        trays.sort_by(|(a, _), (b, _)| b.bottom().total_cmp(&a.bottom()));
        let bottom = card.bottom();
        for (tray, thumbnail) in trays {
            let aligned = (tray.origin.x - card.origin.x).abs() <= 68.0
                && (tray.size.width - card.size.width).abs() <= 170.0;
            let inside_column =
                tray.origin.x >= card.origin.x - 16.0 && tray.right() <= card.right() + 16.0;
            // 支持吸收 Gemini / Claude 输入框顶部的文件胶囊条、上下文引用条（宽度 >= 42% 且 >= 180pt），
            // 同时严格排除悬浮“回到底部”圆按钮等小尺寸无关控件（如 33x32pt）
            let wide_chip_tray =
                inside_column && tray.size.width >= (card.size.width * 0.42).max(180.0);
            let gap = card.origin.y - tray.bottom();
            if (aligned || wide_chip_tray || (thumbnail && inside_column))
                && (-8.0..=28.0).contains(&gap)
                && tray.origin.y < card.origin.y
            {
                card.origin.y = tray.origin.y;
                card.size.height = bottom - tray.origin.y;
            }
        }
        card
    }

    unsafe fn absorb_stacked_upper_sibling_trays(
        parent: AXUIElementRef,
        card: CGRect,
        win: CGRect,
        at_viewport: bool,
    ) -> CGRect {
        let Some(children) = copy_ax_attr(parent, "AXChildren") else {
            return card;
        };
        let mut trays = Vec::new();
        for i in 0..CFArrayGetCount(children.0).min(32) {
            let sib = CFArrayGetValueAtIndex(children.0, i);
            if sib.is_null() || is_transient_overlay_node(sib) {
                continue;
            }
            let Some(r) = read_ax_rect(sib) else {
                continue;
            };
            let is_request_card = copy_ax_attr(sib, "AXDOMClassList")
                .is_some_and(|v| class_list_contains(v.0, "@container/request-card"));
            if r.size.height < 22.0
                || (!is_request_card && r.size.height > 220.0)
                || r.origin.y < win.origin.y
                || r.origin.y >= card.origin.y
                || r.bottom() > card.origin.y + 8.0
                || r.right() <= card.origin.x
                || r.origin.x >= card.right()
                || is_chat_history_scroll_node(sib, r, win, at_viewport)
            {
                continue;
            }
            let role = read_ax_string(sib, "AXRole").unwrap_or_default();
            if !matches!(
                role.as_str(),
                "AXGroup"
                    | "AXImage"
                    | "AXList"
                    | "AXScrollArea"
                    | "AXToolbar"
                    | "AXButton"
                    | "AXLink"
            ) {
                continue;
            }
            let thumbnail = r.size.width < card.size.width - 170.0 && contains_thumbnail(sib, 2);
            if matches!(role.as_str(), "AXButton" | "AXLink") && !thumbnail {
                continue;
            }
            trays.push((r, thumbnail));
        }
        merge_upper_trays(card, trays)
    }

    /// 纯几何裁剪：当粘贴长段优化提示词（如 30~80 行）使内层可滚动编辑器 (`ql-editor` / `ProseMirror` / `AXTextArea`)
    /// 内容高度远超外层滚动容器 (`AXScrollArea` 或限高复合输入胶囊) 时，Chromium/Electron/WebKit 会将内层节点的
    /// `AXPosition.y` 汇报为未裁剪的虚拟滚动坐标 `bottom - contentHeight`（冲向屏幕顶部甚至变为负值）或将 `bottom`
    /// 汇报至屏幕下方。在向上遍历祖先链时，先将溢出的虚拟边界裁剪回外层真实可见滚动视口，彻底杜绝粘贴后桌宠飞向屏幕顶部！
    fn clip_scrolled_composer_bounds(
        editor: CGRect,
        card: CGRect,
        parent: CGRect,
        parent_role: &str,
        win: CGRect,
    ) -> Option<(CGRect, CGRect)> {
        let within_win = parent.origin.y >= win.origin.y - 2.0
            && parent.bottom() <= win.bottom() + 6.0
            && parent.origin.x >= win.origin.x - 2.0
            && parent.right() <= win.right() + 2.0;
        if !within_win {
            return None;
        }
        let wraps_x = parent.origin.x <= editor.origin.x + 28.0
            && parent.right() >= editor.right() - 28.0;
        let bounded_scrollport = parent.size.height >= 24.0
            && parent.size.height <= (win.size.height * 0.54).clamp(200.0, 480.0)
            && (parent_role == "AXScrollArea" || parent.size.width <= win.size.width - 20.0);
        if !wraps_x || !bounded_scrollport {
            return None;
        }
        let overflows_top = card.origin.y < parent.origin.y - 2.0;
        let overflows_bottom = card.bottom() > parent.bottom() + 4.0;
        if (!overflows_top && !overflows_bottom) || card.size.height <= parent.size.height + 6.0 {
            return None;
        }
        let vis_top = card.origin.y.max(parent.origin.y);
        let vis_bottom = card.bottom().min(parent.bottom());
        if vis_bottom - vis_top < 20.0 {
            return None;
        }
        let ed_top = editor.origin.y.max(parent.origin.y);
        let ed_bottom = editor.bottom().min(parent.bottom()).max(ed_top + 18.0);
        let clipped_editor = CGRect {
            origin: CGPoint {
                x: editor.origin.x,
                y: ed_top,
            },
            size: CGSize {
                width: editor.size.width,
                height: ed_bottom - ed_top,
            },
        };
        let card_x = card.origin.x.min(parent.origin.x);
        let card_right = card.right().max(parent.right());
        let card_top = if overflows_top {
            parent.origin.y
        } else {
            card.origin.y.min(parent.origin.y)
        };
        let card_bottom = if overflows_bottom {
            parent.bottom()
        } else {
            card.bottom().max(parent.bottom())
        };
        let clipped_card = CGRect {
            origin: CGPoint {
                x: card_x,
                y: card_top,
            },
            size: CGSize {
                width: card_right - card_x,
                height: (card_bottom - card_top).max(20.0),
            },
        };
        Some((clipped_editor, clipped_card))
    }

    fn encloses_composer(parent: CGRect, editor: CGRect, card: CGRect, win: CGRect) -> bool {
        let extra_width = parent.size.width - card.size.width;
        // 兼容 Gemini、ChatGPT、Claude Desktop (Code) 与 VS Code / Cursor 窄侧栏复合输入胶囊：
        // 内层 contenteditable 节点往往仅占中间窄列且距胶囊上边线有 24~84pt 内边距/上下文芯片区，外框可贴近侧栏宽度！
        let bounded_pill = parent.size.width <= win.size.width - 8.0
            && parent.size.height <= (win.size.height * 0.48).clamp(180.0, 440.0)
            && parent.origin.y >= editor.origin.y - 92.0
            && parent.bottom() <= editor.bottom() + 116.0;
        let input_row = card.size.width <= editor.size.width + 16.0
            && parent.origin.y >= editor.origin.y - 68.0
            && parent.bottom() <= editor.bottom() + 96.0;
        parent.origin.y >= win.origin.y - 2.0
            && parent.bottom() <= win.bottom() + 4.0
            && parent.origin.y <= editor.origin.y + 2.0
            && (-4.0..=145.0).contains(&(parent.bottom() - card.bottom()))
            && parent.origin.x <= editor.origin.x + 24.0
            && parent.right() >= editor.right() - 24.0
            && parent.origin.x >= win.origin.x - 2.0
            && parent.right() <= win.right() + 2.0
            && (extra_width >= -8.0
                && (extra_width <= 300.0 || input_row || (extra_width <= 640.0 && bounded_pill)))
    }

    fn is_composer_viewport(
        rect: CGRect,
        card: CGRect,
        win: CGRect,
        role: &str,
        thread_scroller: bool,
    ) -> bool {
        thread_scroller
            || (rect.origin.y <= win.origin.y + 116.0
                && rect.size.height >= win.size.height * 0.58
                && win.size.height > 380.0
                && (role == "AXScrollArea"
                    || rect.size.width >= win.size.width - 32.0
                    || rect.size.width > card.size.width + 300.0
                    || rect.size.height >= card.size.height + 240.0))
    }

    // The Codex layout shell also contains a change-count badge and transparent
    // padding. Only the actual question and input surfaces share a painted rim.
    unsafe fn codex_composer_surface(shell: AXUIElementRef) -> Option<ComposerSurface> {
        let mut bounds: Option<CGRect> = None;
        let mut badge_candidates: Vec<CGRect> = Vec::new();
        let mut stack = vec![(retain_guard(shell)?, 0)];
        for _ in 0..72 {
            let Some((node, depth)) = stack.pop() else {
                break;
            };
            if is_transient_overlay_node(node.0) {
                continue;
            }
            if read_ax_string(node.0, "AXRole").as_deref() != Some("AXGroup") {
                continue;
            }
            if let Some(classes) = copy_ax_attr(node.0, "AXDOMClassList") {
                if class_list_matches(classes.0, |c| {
                    c.starts_with("ComposerLayoutBody-") || c == "@container/request-card"
                }) {
                    if let Some(r) = read_ax_rect(node.0) {
                        bounds = Some(bounds.map_or(r, |old| old.union(r)));
                    }
                    continue;
                }
                if class_list_contains(classes.0, "w-fit")
                    && class_list_contains(classes.0, "rounded-3xl")
                {
                    if let Some(r) = read_ax_rect(node.0) {
                        badge_candidates.push(r);
                    }
                    continue;
                }
            }
            if depth < 8 {
                if let Some(children) = copy_ax_attr(node.0, "AXChildren") {
                    for i in 0..CFArrayGetCount(children.0).min(20) {
                        if let Some(child) = retain_guard(CFArrayGetValueAtIndex(children.0, i)) {
                            stack.push((child, depth + 1));
                        }
                    }
                }
            }
        }
        bounds.map(|b| {
            // 仅接受严格位于 ComposerLayoutBody 上方（而非底部模型选择胶囊栏）且高度 <= 48pt 的变更徽标
            let badge = badge_candidates
                .into_iter()
                .filter(|r| {
                    r.size.height <= 48.0
                        && r.origin.y < b.origin.y
                        && r.bottom() <= b.origin.y + 10.0
                })
                .min_by(|a, c| a.origin.y.total_cmp(&c.origin.y));
            ComposerSurface { bounds: b, badge }
        })
    }

    unsafe fn snap_to_outer_composer_card(
        elem: AXUIElementRef,
        inner_rect: CGRect,
        win_rect: CGRect,
    ) -> Option<ComposerSurface> {
        let mut effective_editor = inner_rect;
        let mut card = inner_rect;
        let mut next = copy_ax_attr(elem, "AXParent");
        for hop in 0..24 {
            let Some(parent) = next else {
                break;
            };
            let role = read_ax_string(parent.0, "AXRole").unwrap_or_default();
            if role == "AXToolbar" {
                let parent_h = read_ax_rect(parent.0).map_or(0.0, |r| r.size.height);
                if hop < 2 && parent_h <= 56.0 && inner_rect.size.height <= 42.0 {
                    return None;
                }
                break;
            }
            if is_transient_overlay_node(parent.0) {
                if hop == 0 {
                    return None;
                }
                break;
            }
            if matches!(role.as_str(), "AXWindow" | "AXWebArea") {
                card = absorb_stacked_upper_sibling_trays(parent.0, card, win_rect, true);
                break;
            }
            if role == "AXApplication" {
                break;
            }

            let classes = copy_ax_attr(parent.0, "AXDOMClassList");
            if classes.as_ref().is_some_and(|c| {
                class_list_contains(c.0, "after:h-(--thread-composer-bottom-inset)")
            }) {
                if let Some(surface) = codex_composer_surface(parent.0) {
                    return Some(surface);
                }
            }
            let dom_classes_vec = classes
                .as_ref()
                .map(|v| collect_dom_classes(v.0))
                .unwrap_or_default();
            let dom_class_refs: Vec<&str> = dom_classes_vec.iter().map(String::as_str).collect();
            let dom_id = read_ax_string(parent.0, "AXDOMIdentifier");
            let bounds = read_ax_rect(parent.0);
            let pane = bounds.is_some_and(|r| {
                let layout_shell = super::is_layout_panel_or_viewport_shell(
                    &dom_class_refs,
                    dom_id.as_deref(),
                    r.size.height,
                    win_rect.size.height,
                );
                let single_hop_panel_jump = card.origin.y - r.origin.y > 185.0
                    && r.size.height >= card.size.height + 200.0;
                layout_shell
                    || single_hop_panel_jump
                    || is_composer_viewport(r, card, win_rect, &role, false)
            });
            let has_history = parent_contains_chat_history_above(parent.0, card, win_rect, pane);
            if !pane && !has_history {
                if let Some(rect) = bounds {
                    if let Some((clipped_ed, clipped_card)) =
                        clip_scrolled_composer_bounds(effective_editor, card, rect, &role, win_rect)
                    {
                        effective_editor = clipped_ed;
                        card = clipped_card;
                    }
                }
                if let Some(rect) =
                    bounds.filter(|&r| encloses_composer(r, effective_editor, card, win_rect))
                {
                    let top = card.origin.y.min(rect.origin.y);
                    let bottom = card.bottom().max(rect.bottom());
                    card = CGRect {
                        origin: CGPoint {
                            x: rect.origin.x,
                            y: top,
                        },
                        size: CGSize {
                            width: rect.size.width,
                            height: bottom - top,
                        },
                    };
                }
            }
            card =
                absorb_stacked_upper_sibling_trays(parent.0, card, win_rect, pane || has_history);
            if pane || has_history {
                break;
            }
            next = copy_ax_attr(parent.0, "AXParent");
        }
        if card.origin.y < win_rect.origin.y && card.bottom() > win_rect.origin.y + 32.0 {
            let bottom = card.bottom().min(win_rect.bottom());
            card.origin.y = win_rect.origin.y;
            card.size.height = (bottom - win_rect.origin.y).max(20.0);
            effective_editor.origin.y = effective_editor.origin.y.max(win_rect.origin.y);
            effective_editor.size.height = (bottom - effective_editor.origin.y).max(18.0);
        }
        (!is_full_document_editor(effective_editor, card, win_rect)).then_some(ComposerSurface {
            bounds: card,
            badge: None,
        })
    }

    fn is_full_document_editor(editor: CGRect, card: CGRect, win: CGRect) -> bool {
        editor.size.height > 460.0
            && editor.size.height >= win.size.height * 0.80
            && editor.origin.y <= win.origin.y + 100.0
            && editor.bottom() >= win.bottom() - 48.0
            && (card.origin.y - editor.origin.y).abs() <= 4.0
    }

    fn surface_matches_click_anchor(
        surface: &ComposerSurface,
        click_hint: Option<(f64, f64)>,
    ) -> bool {
        let Some((cx, cy)) = click_hint else {
            return false;
        };
        let b = surface.bounds;
        ((b.origin.x - 36.0)..=(b.right() + 36.0)).contains(&cx)
            && ((b.origin.y - 36.0)..=(b.bottom() + 36.0)).contains(&cy)
    }

    unsafe fn probe_macos_ax_caret_signal(
        elem: AXUIElementRef,
        is_focused: bool,
    ) -> super::CaretSignal {
        let has_sel_range = copy_ax_attr(elem, "AXSelectedTextRange").is_some()
            || copy_ax_attr(elem, "AXInsertionPointLineNumber").is_some();
        let has_marked = read_ax_marked_ime_composing(elem);
        if is_focused && (has_sel_range || has_marked) {
            return super::CaretSignal::ActiveTextCaret;
        }
        if has_sel_range
            || copy_ax_attr(elem, "AXValue").is_some()
            || copy_ax_attr(elem, "AXPlaceholderValue").is_some()
        {
            return super::CaretSignal::TextPatternPassive;
        }
        super::CaretSignal::None
    }

    fn query_focused_input_box(
        pid: i32,
        window_id: u32,
        win_rect: CGRect,
        click_hint: Option<(f64, f64)>,
        force_ax_wake: bool,
        activated_ax_pids: &mut HashSet<i32>,
    ) -> (Option<(ComposerSurface, u8)>, bool, bool, bool) {
        if !is_accessibility_trusted() {
            return (None, false, false, false);
        }
        prewarm_electron_ax_tree(pid, activated_ax_pids, force_ax_wake);

        unsafe {
            let app_el = AXUIElementCreateApplication(pid);
            if app_el.is_null() {
                return (None, false, false, false);
            }
            let _app_guard = CfGuard(app_el);
            AXUIElementSetMessagingTimeout(app_el, 0.085);

            let window_size_logical = (win_rect.size.width, win_rect.size.height);
            let has_click = click_hint.is_some();
            let mut candidates: Vec<((CfGuard, ComposerSurface, bool), super::InputCandidateSignals)> =
                Vec::with_capacity(4);

            let focused_opt = resolve_focused_ui_element(app_el, pid, Some(win_rect));

            let mut focused_in_overlay = false;
            let mut focused_resolved_composer = false;
            if let Some(ref focused) = focused_opt {
                let f_role = read_ax_string(focused.0, "AXRole").unwrap_or_default();
                let f_subrole = read_ax_string(focused.0, "AXSubrole").unwrap_or_default();
                if f_role == "AXSecureTextField" || f_subrole == "AXSecureTextField" {
                    return (None, false, false, true);
                }
                let readonly_combobox =
                    f_role == "AXComboBox" && !is_editable_combobox_node(focused.0);
                if matches!(f_role.as_str(), "AXButton" | "AXPopUpButton")
                    || readonly_combobox
                    || is_inside_transient_overlay(focused.0)
                {
                    focused_in_overlay = true;
                }

                if !focused_in_overlay {
                    if let Some(rect) = read_ax_rect(focused.0).filter(|&r| {
                        r.intersects(win_rect) && is_editable_composer_node(focused.0, r, win_rect)
                    }) {
                        let ime = read_ax_marked_ime_composing(focused.0);
                        let caret = probe_macos_ax_caret_signal(focused.0, true);
                        if let (Some(surface), Some(retained)) = (
                            snap_to_outer_composer_card(focused.0, rect, win_rect),
                            retain_guard(focused.0),
                        ) {
                            let b = surface.bounds;
                            let matches_click = surface_matches_click_anchor(&surface, click_hint);
                            focused_resolved_composer = true;
                            candidates.push((
                                (retained, surface, ime),
                                super::InputCandidateSignals {
                                    source_kind: super::CandidateSourceKind::FocusedElement,
                                    has_keyboard_focus: true,
                                    is_writable_composer: true,
                                    caret,
                                    has_active_physical_click: has_click,
                                    matches_physical_click_anchor: matches_click,
                                    bounds_logical: Some((b.origin.x, b.origin.y, b.right(), b.bottom())),
                                    window_size_logical,
                                    ..Default::default()
                                },
                            ));
                        }
                    } else if let Some((host, rect)) =
                        climb_to_visible_composer_host(focused.0, win_rect)
                    {
                        // 兼容 Antigravity IDE / Cursor / Windsurf / VS Code 中 `1×1pt` Monaco 隐藏 `<textarea class="inputarea">`
                        // 以及富文本编辑器（ProseMirror / 飞书 / Notion / 微信）内部窄行文本节点：沿 AXParent 向上回溯至可见宿主
                        let ime = read_ax_marked_ime_composing(focused.0)
                            || read_ax_marked_ime_composing(host.0);
                        let f_caret = probe_macos_ax_caret_signal(focused.0, true);
                        let caret = if f_caret != super::CaretSignal::None {
                            f_caret
                        } else {
                            probe_macos_ax_caret_signal(host.0, true)
                        };
                        if let Some(surface) = snap_to_outer_composer_card(host.0, rect, win_rect) {
                            let b = surface.bounds;
                            let matches_click = surface_matches_click_anchor(&surface, click_hint);
                            focused_resolved_composer = true;
                            candidates.push((
                                (host, surface, ime),
                                super::InputCandidateSignals {
                                    source_kind: super::CandidateSourceKind::FocusedElement,
                                    has_keyboard_focus: true,
                                    is_writable_composer: true,
                                    promoted_from_collapsed_proxy: true,
                                    caret,
                                    has_active_physical_click: has_click,
                                    matches_physical_click_anchor: matches_click,
                                    bounds_logical: Some((b.origin.x, b.origin.y, b.right(), b.bottom())),
                                    window_size_logical,
                                    ..Default::default()
                                },
                            ));
                        }
                    }
                }
            }

            // 坐标命中直通路径：当真实物理点击刚发生（或焦点卡在 AXWebArea/AXWindow 容器未下发到子控件）时，
            // 通过 Z 序穿透 + `AXUIElementCopyElementAtPosition` 采样候选并交由置信度引擎与陈旧焦点仲裁。
            if !focused_in_overlay {
                let probe_pt = if let Some(pt) = click_hint {
                    Some((pt, super::CandidateSourceKind::PhysicalClickPoint))
                } else if !focused_resolved_composer {
                    current_cursor_position()
                        .filter(|&(cx, cy)| {
                            (win_rect.origin.x..=win_rect.right()).contains(&cx)
                                && (win_rect.origin.y..=win_rect.bottom()).contains(&cy)
                        })
                        .map(|pt| (pt, super::CandidateSourceKind::LiveCursorPoint))
                } else {
                    None
                };
                if let Some((pt, src_kind)) = probe_pt {
                    if let Some((node, rect, ime)) =
                        query_composer_at_click_point(app_el, pid, pt, win_rect)
                    {
                        let n_role = read_ax_string(node.0, "AXRole").unwrap_or_default();
                        if n_role == "AXSecureTextField" {
                            return (None, false, false, true);
                        }
                        let n_focused = read_ax_bool(node.0, "AXFocused") == Some(true);
                        let caret = probe_macos_ax_caret_signal(node.0, n_focused);
                        if let Some(surface) = snap_to_outer_composer_card(node.0, rect, win_rect) {
                            let b = surface.bounds;
                            let matches_click =
                                src_kind == super::CandidateSourceKind::PhysicalClickPoint
                                    || surface_matches_click_anchor(&surface, click_hint);
                            candidates.push((
                                (node, surface, ime),
                                super::InputCandidateSignals {
                                    source_kind: src_kind,
                                    has_keyboard_focus: n_focused,
                                    is_writable_composer: true,
                                    caret,
                                    has_active_physical_click: has_click,
                                    matches_physical_click_anchor: matches_click,
                                    bounds_logical: Some((b.origin.x, b.origin.y, b.right(), b.bottom())),
                                    window_size_logical,
                                    ..Default::default()
                                },
                            ));
                        }
                    }
                }
            }

            if candidates.is_empty() && !focused_in_overlay {
                if let Some(ref focused) = focused_opt {
                    if let Some((node, rect)) = search_composer_in_subtree(focused.0, win_rect) {
                        let ime = read_ax_marked_ime_composing(node.0)
                            || read_ax_marked_ime_composing(focused.0);
                        let n_focused = read_ax_bool(node.0, "AXFocused") == Some(true);
                        let caret = probe_macos_ax_caret_signal(node.0, n_focused);
                        if let Some(surface) = snap_to_outer_composer_card(node.0, rect, win_rect) {
                            let b = surface.bounds;
                            let matches_click = surface_matches_click_anchor(&surface, click_hint);
                            candidates.push((
                                (node, surface, ime),
                                super::InputCandidateSignals {
                                    source_kind: super::CandidateSourceKind::SubtreeFallback,
                                    has_keyboard_focus: n_focused,
                                    is_writable_composer: true,
                                    caret,
                                    has_active_physical_click: has_click,
                                    matches_physical_click_anchor: matches_click,
                                    bounds_logical: Some((b.origin.x, b.origin.y, b.right(), b.bottom())),
                                    window_size_logical,
                                    ..Default::default()
                                },
                            ));
                        }
                    }
                }
            }

            if candidates.is_empty() {
                for win_el in resolve_ax_target_windows(app_el, win_rect) {
                    if let Some((node, rect)) = search_composer_in_subtree(win_el.0, win_rect) {
                        let ime = read_ax_marked_ime_composing(node.0);
                        let n_focused = read_ax_bool(node.0, "AXFocused") == Some(true);
                        let caret = probe_macos_ax_caret_signal(node.0, n_focused);
                        if let Some(surface) = snap_to_outer_composer_card(node.0, rect, win_rect) {
                            let b = surface.bounds;
                            let matches_click = surface_matches_click_anchor(&surface, click_hint);
                            candidates.push((
                                (node, surface, ime),
                                super::InputCandidateSignals {
                                    source_kind: super::CandidateSourceKind::SubtreeFallback,
                                    has_keyboard_focus: n_focused,
                                    is_writable_composer: true,
                                    caret,
                                    has_active_physical_click: has_click,
                                    matches_physical_click_anchor: matches_click,
                                    bounds_logical: Some((b.origin.x, b.origin.y, b.right(), b.bottom())),
                                    window_size_logical,
                                    ..Default::default()
                                },
                            ));
                            break;
                        }
                    }
                }
            }

            let (winner, veto) = super::select_best_input_candidate(candidates);
            if veto == Some(super::VetoReason::PasswordOrSecure) {
                return (None, false, false, true);
            }
            if let Some(((guard, surface, ime), dec)) = winner {
                activated_ax_pids.insert(pid);
                store_cached_composer(pid, window_id, guard.0);
                return (Some((surface, dec.score)), focused_in_overlay, ime, false);
            }

            (None, focused_in_overlay, false, false)
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn claude_code_cmdk_root_and_narrow_sidebar_composer_are_accepted_while_terminals_are_blocked() {
            // 1) Claude Desktop (Code) / Claude Code IDE Webview 外层 <div class="cmdk-root"> 绝不可被误判为弹出菜单，
            //    而真正的命令面板列表 `cmdk-list` / `cmdk-dialog` / `cmdk-popover` 仍被严格拦截。
            assert!(!is_transient_overlay_semantics(
                "AXGroup",
                None,
                &["cmdk-root", "claude-composer-shell"],
                None
            ));
            assert!(!is_transient_overlay_semantics(
                "AXTextArea",
                None,
                &["cmdk-input", "ProseMirror"],
                None
            ));
            assert!(is_transient_overlay_semantics(
                "AXGroup",
                None,
                &["cmdk-list", "z-50"],
                None
            ));
            assert!(is_transient_overlay_semantics(
                "AXGroup",
                None,
                &["cmdk-dialog"],
                None
            ));

            // 2) VS Code / Cursor / JetBrains 窄侧边栏 Claude Code 输入框（宽 256pt，贴近 268pt 面板宽度）
            //    既能正确被外层胶囊吸收，又能算出安全的握持 X 坐标。
            let narrow_win = rect(1120.0, 40.0, 268.0, 860.0);
            let inner_pm = rect(1138.0, 782.0, 104.0, 28.0);
            let outer_card = rect(1126.0, 748.0, 256.0, 96.0);
            assert!(has_rich_editor_dom_class(&[String::from("claude-composer")]));
            assert!(has_rich_editor_dom_class(&[String::from("cmdk-input")]));
            assert!(encloses_composer(outer_card, inner_pm, inner_pm, narrow_win));
            let surface = ComposerSurface {
                bounds: outer_card,
                badge: None,
            };
            let (gx, gy) = surface.grip();
            assert_eq!(gy, 748.0);
            assert!(gx >= 1126.0 + 56.0 && gx <= 1126.0 + 256.0 - 64.0);

            // 3) 安全与风控红线：Claude Desktop / Cursor / VS Code / JetBrains 允许识别，
            //    而所有终端模拟器（Claude Code CLI TUI 宿主）严格排除在自动贴框与自动读写之外。
            assert!(is_ai_or_chat_companion_app("Claude"));
            assert!(is_ai_or_chat_companion_app("Cursor"));
            assert!(is_ai_or_chat_companion_app("Visual Studio Code"));
            assert!(is_ai_or_chat_companion_app("IntelliJ IDEA"));
            assert!(!is_ai_or_chat_companion_app("Terminal"));
            assert!(!is_ai_or_chat_companion_app("iTerm2"));
            assert!(!is_ai_or_chat_companion_app("Warp"));
            assert!(!is_ai_or_chat_companion_app("Ghostty"));
            assert!(!is_ai_or_chat_companion_app("终端"));
        }

        #[test]
        fn codex_grips_the_painted_question_rim_clear_of_the_changes_badge() {
            let surface = ComposerSurface {
                bounds: rect(537.0, 656.0, 720.0, 314.0),
                badge: Some(rect(799.0, 613.0, 195.0, 36.0)),
            };
            let (x, y) = surface.grip();
            assert_eq!(y, 656.0);
            assert!(x >= 1072.0 && x <= 1117.0);
        }

        #[test]
        fn a_narrow_composer_uses_the_badges_own_rim_when_neither_side_is_free() {
            let surface = ComposerSurface {
                bounds: rect(100.0, 700.0, 320.0, 180.0),
                badge: Some(rect(165.0, 655.0, 190.0, 36.0)),
            };
            assert_eq!(surface.grip(), (260.0, 655.0));
        }

        #[link(name = "CoreFoundation", kind = "framework")]
        extern "C" {
            fn CFArrayCreate(
                allocator: CFTypeRef,
                values: *const CFTypeRef,
                count: isize,
                callbacks: CFTypeRef,
            ) -> CFArrayRef;
        }

        #[test]
        fn chromium_class_list_is_not_a_cf_string() {
            unsafe {
                let class = make_cfstring("ProseMirror").unwrap();
                let array = CfGuard(CFArrayCreate(ptr::null(), &class.0, 1, ptr::null()));
                assert_eq!(cfstring_to_rust(array.0), None);
                assert!(class_list_contains(array.0, "ProseMirror"));
                assert!(class_list_contains(class.0, "ProseMirror"));
                assert!(!class_list_contains(array.0, "Prose"));
            }
        }

        fn rect(x: f64, y: f64, width: f64, height: f64) -> CGRect {
            CGRect {
                origin: CGPoint { x, y },
                size: CGSize { width, height },
            }
        }

        #[test]
        fn question_and_thumbnail_raise_the_rim_without_moving_it_sideways() {
            let row = rect(200.0, 762.0, 660.0, 80.0);
            let question = rect(200.0, 594.0, 660.0, 160.0);
            let photo = rect(212.0, 522.0, 80.0, 64.0);
            let merged = merge_upper_trays(row, vec![(photo, true), (question, false)]);
            assert_eq!(
                (
                    merged.origin.x,
                    merged.origin.y,
                    merged.right(),
                    merged.bottom()
                ),
                (200.0, 522.0, 860.0, 842.0)
            );
            assert_eq!(merge_upper_trays(row, vec![(photo, true)]).origin.y, 762.0);
            assert_eq!(merge_upper_trays(row, vec![]).origin.y, 762.0);
        }

        #[test]
        fn unrelated_controls_and_images_outside_the_column_leave_the_rim_in_place() {
            let row = rect(200.0, 762.0, 660.0, 80.0);
            let button = rect(512.0, 706.0, 33.0, 32.0);
            let sidebar_image = rect(60.0, 690.0, 80.0, 64.0);
            let merged = merge_upper_trays(row, vec![(button, false), (sidebar_image, true)]);
            assert_eq!(merged.origin.y, 762.0);
        }

        #[test]
        fn tall_composer_on_an_upper_display_is_selected_by_its_column_and_bottom() {
            let win = rect(80.0, -720.0, 900.0, 720.0);
            let row = rect(200.0, -98.0, 660.0, 80.0);
            let editor = rect(215.0, -83.0, 580.0, 35.0);
            let composer = rect(200.0, -646.0, 660.0, 628.0);
            assert!(encloses_composer(composer, editor, row, win));
            assert!(!encloses_composer(
                rect(40.0, -646.0, 1100.0, 628.0),
                editor,
                row,
                win
            ));
        }

        #[test]
        fn narrow_answer_field_acquires_the_width_of_its_composer_row() {
            let win = rect(80.0, 140.0, 900.0, 720.0);
            let editor = rect(215.0, 777.0, 220.0, 35.0);
            let row = rect(200.0, 762.0, 660.0, 80.0);
            let panel = rect(200.0, 594.0, 660.0, 248.0);
            assert!(encloses_composer(row, editor, editor, win));
            assert!(encloses_composer(panel, editor, row, win));
        }

        #[test]
        fn split_conversation_scroll_area_is_not_an_outer_composer_card() {
            let win = rect(0.0, 30.0, 1920.0, 956.0);
            let scroller = rect(521.0, 76.0, 752.0, 910.0);
            for card in [
                rect(521.0, 872.0, 752.0, 114.0),
                rect(521.0, 742.0, 752.0, 244.0),
            ] {
                assert!(is_composer_viewport(scroller, card, win, "AXGroup", true));
                assert!(is_composer_viewport(
                    rect(521.0, 140.0, 752.0, 846.0),
                    card,
                    win,
                    "AXGroup",
                    true
                ));
                assert!(!is_composer_viewport(card, card, win, "AXGroup", false));
            }
        }

        #[test]
        fn a_full_document_and_a_short_answer_in_a_tall_panel_are_distinct() {
            let win = rect(80.0, 140.0, 900.0, 720.0);
            let document = rect(80.0, 172.0, 900.0, 688.0);
            assert!(is_full_document_editor(document, document, win));
            let answer = rect(215.0, 777.0, 220.0, 35.0);
            assert!(!is_full_document_editor(
                answer,
                rect(200.0, 214.0, 660.0, 628.0),
                win
            ));
        }

        #[test]
        fn an_options_list_at_the_web_area_boundary_is_not_transcript_sized() {
            let win = rect(80.0, 140.0, 900.0, 720.0);
            assert!(!has_transcript_extent(
                rect(200.0, 578.0, 660.0, 176.0),
                win,
                true
            ));
            assert!(has_transcript_extent(
                rect(200.0, 172.0, 660.0, 398.0),
                win,
                true
            ));
        }

        #[test]
        fn transient_overlay_semantics_rejects_codex_model_menus_and_combobox_popovers() {
            assert!(is_transient_overlay_semantics("AXMenu", None, &[], None));
            assert!(is_transient_overlay_semantics("AXListBox", None, &[], None));
            assert!(is_transient_overlay_semantics("AXPopUpButton", None, &[], None));
            assert!(is_transient_overlay_semantics(
                "AXGroup",
                None,
                &["radix-popper-content-wrapper", "z-50"],
                None
            ));
            assert!(is_transient_overlay_semantics(
                "AXGroup",
                None,
                &["flex", "select-content"],
                Some("codex-model-selector")
            ));
            assert!(!is_transient_overlay_semantics(
                "AXGroup",
                None,
                &["ComposerLayoutBody-abc123", "rounded-2xl"],
                None
            ));
            assert!(!is_transient_overlay_semantics(
                "AXGroup",
                None,
                &["@container/request-card"],
                None
            ));
        }

        #[test]
        fn gemini_wide_rounded_pill_and_chip_bar_snap_to_outer_top_line_while_rejecting_url_bar() {
            let win = rect(0.0, 25.0, 1440.0, 900.0);
            // 浏览器顶部 Omnibox 地址栏必须被排除
            let url_bar = rect(140.0, 62.0, 920.0, 34.0);
            assert!(is_browser_top_chrome_bar(url_bar, win));

            // Gemini 底部圆角输入胶囊：内层 ql-editor (y=816, w=480) -> 中层行 (y=804, w=520) -> 外层胶囊壳 (y=768, w=860, +340pt 宽)
            let ql_editor = rect(360.0, 816.0, 480.0, 28.0);
            assert!(!is_browser_top_chrome_bar(ql_editor, win));
            let inner_row = rect(336.0, 804.0, 520.0, 52.0);
            let gemini_pill = rect(290.0, 768.0, 860.0, 122.0);
            assert!(encloses_composer(inner_row, ql_editor, ql_editor, win));
            assert!(encloses_composer(gemini_pill, ql_editor, inner_row, win));

            // 胶囊内顶部上下文文件引用条（非缩略图，宽 420pt）也能将上沿抬升至真实外框上边线
            let context_chips = rect(304.0, 738.0, 420.0, 28.0);
            let merged = merge_upper_trays(gemini_pill, vec![(context_chips, false)]);
            assert_eq!(merged.origin.y, 738.0);
            assert!(is_web_browser_host("Google Chrome"));
            assert!(!is_web_browser_host("Codex"));
        }

        #[test]
        fn pasted_multiline_prompt_clips_virtual_scroll_y_instead_of_jumping_to_screen_top() {
            let win = rect(0.0, 25.0, 1440.0, 900.0);
            let scroll_area = rect(336.0, 624.0, 520.0, 232.0); // bottom = 856
            let gemini_pill = rect(290.0, 596.0, 860.0, 294.0); // bottom = 890

            // 场景 A：按 Option+E 自动粘贴 55 行优化结果后，光标停在末尾，内层 ql-editor 的虚拟 origin.y 冲到 y=96（甚至负值 -40）
            for scrolled_editor in [
                rect(360.0, 96.0, 480.0, 748.0),
                rect(360.0, -40.0, 480.0, 884.0),
            ] {
                let (clipped_ed, clipped_card) = clip_scrolled_composer_bounds(
                    scrolled_editor,
                    scrolled_editor,
                    scroll_area,
                    "AXScrollArea",
                    win,
                )
                .expect("scrollport must clip scrolled-out virtual origin.y");
                assert_eq!(clipped_ed.origin.y, 624.0);
                assert_eq!(clipped_card.origin.y, 624.0);
                assert!(encloses_composer(
                    gemini_pill,
                    clipped_ed,
                    clipped_card,
                    win
                ));
            }

            // 场景 B：粘贴长文本后滚动条停在顶部（origin.y = 636, bottom = 1384 冲出屏幕底部）
            let top_scrolled_editor = rect(360.0, 636.0, 480.0, 748.0);
            let (clipped_ed_b, clipped_card_b) = clip_scrolled_composer_bounds(
                top_scrolled_editor,
                top_scrolled_editor,
                scroll_area,
                "AXGroup",
                win,
            )
            .expect("bounded container must clip overflowed bottom");
            assert_eq!(clipped_card_b.bottom(), 856.0);
            assert!(encloses_composer(
                gemini_pill,
                clipped_ed_b,
                clipped_card_b,
                win
            ));

            // 场景 C：顶部安全净空必须完整留出 178pt 桌宠高度 + 28pt macOS 菜单栏/刘海高度（杜绝跳进屏幕顶部）
            assert!(!has_display_top_clearance(180.0, 0.0));
            assert!(has_display_top_clearance(208.0, 0.0));
        }

        #[test]
        fn antigravity_combobox_composer_and_monaco_chat_are_accepted_while_code_tabs_and_model_pickers_are_rejected() {
            // 1) Antigravity 2.0 / Slack / Discord / 飞书 / Notion AI 支持 `@file` / `/slash` 的 role="combobox" 输入框
            //    即使 AXEditable 为 None，只要 AXValue 可写、带选区/占位符或具备编辑器类名，必须判定为可编辑主输入框！
            assert!(super::super::is_editable_combobox_semantics(
                None,
                true,
                false,
                false,
                &["antigravity-composer", "w-full"],
                None,
            ));
            assert!(super::super::is_editable_combobox_semantics(
                None,
                false,
                true,
                false,
                &["chat-combobox-input"],
                None,
            ));
            // Codex `<button role="combobox">` 模型切换按钮必须继续判定为只读选择器浮层，绝不误判为输入框！
            assert!(!super::super::is_editable_combobox_semantics(
                Some(false),
                false,
                false,
                false,
                &["flex", "items-center"],
                None,
            ));
            assert!(!super::super::is_editable_combobox_semantics(
                Some(true),
                true,
                true,
                false,
                &["select-trigger"],
                Some("codex-model-selector"),
            ));

            // 2) 外层输入区锚点类名 `composer-popover-anchor` / `mention-dropdown-container` 不可被误伤为弹出菜单，
            //    而真实浮层 `popover-content` / `dropdown-menu` 仍被严格拦截。
            assert!(!is_transient_overlay_semantics(
                "AXGroup",
                None,
                &["composer-popover-anchor", "mention-dropdown-container"],
                None,
            ));
            assert!(is_transient_overlay_semantics(
                "AXGroup",
                None,
                &["popover-content", "z-50"],
                None,
            ));
            assert!(is_transient_overlay_semantics(
                "AXGroup",
                None,
                &["dropdown-menu"],
                None,
            ));

            // 3) Antigravity IDE / Cursor / Windsurf / VS Code 的 Monaco 聊天框与 Cmd+K 内联输入框必须放行，
            //    而主工作区源码文件标签页（`.editor-instance` / `workbench.parts.editor`）与只读代码块必须拒绝！
            assert!(is_ai_or_chat_companion_app("Antigravity"));
            assert!(is_ai_or_chat_companion_app("Antigravity IDE"));
            assert!(is_ai_or_chat_companion_app("Kiro"));
            assert!(super::super::classify_monaco_ancestor_chain(
                &["monaco-editor"],
                &[
                    (&["interactive-input-editor"], None),
                    (&["part", "auxiliarybar"], Some("workbench.parts.auxiliarybar")),
                ],
            ));
            assert!(super::super::classify_monaco_ancestor_chain(
                &["monaco-editor"],
                &[
                    (&["inline-chat", "zone-widget"], None),
                    (&["editor-instance"], Some("workbench.editors.files.textFileEditor")),
                    (&["part", "editor"], Some("workbench.parts.editor")),
                ],
            ));
            assert!(!super::super::classify_monaco_ancestor_chain(
                &["monaco-editor"],
                &[
                    (&["editor-container"], None),
                    (&["editor-instance"], Some("workbench.editors.files.textFileEditor")),
                    (&["part", "editor"], Some("workbench.parts.editor")),
                ],
            ));
            assert!(!super::super::classify_monaco_ancestor_chain(
                &["monaco-editor", "readonly"],
                &[(&["chat-code-block"], None)],
            ));

            // 4) Antigravity 右侧栏 / Agent Manager 分栏防爬升至右上角回归验证：
            //    侧栏整列 (1020, 60, 420, 840) 与空会话欢迎区 (1020, 68, 420, 724) 必须被识别为面板视口边界，
            //    绝不允许把底部输入框 (1028, 792, 404, 108) 的上沿吞并拉高至 y=60 触发右上角 side_rim 偏移！
            let ag_win = rect(0.0, 25.0, 1440.0, 900.0);
            let ag_composer_card = rect(1028.0, 792.0, 404.0, 108.0);
            let ag_right_sidebar = rect(1020.0, 60.0, 420.0, 865.0);
            assert!(is_composer_viewport(
                ag_right_sidebar,
                ag_composer_card,
                ag_win,
                "AXGroup",
                false,
            ));
            assert!(super::super::is_layout_panel_or_viewport_shell(
                &["part", "auxiliarybar"],
                Some("workbench.parts.auxiliarybar"),
                865.0,
                900.0,
            ));
            assert!(super::super::is_layout_panel_or_viewport_shell(
                &["flex", "flex-col", "h-full"],
                Some("root"),
                865.0,
                900.0,
            ));
            assert!(!super::super::is_layout_panel_or_viewport_shell(
                &["antigravity-composer-box", "rounded-xl"],
                None,
                108.0,
                900.0,
            ));
            assert!(has_transcript_extent(
                rect(1020.0, 68.0, 420.0, 724.0),
                ag_win,
                false,
            ));
        }
    }

    #[cfg(test)]
    #[inline]
    fn has_display_top_clearance(rim_y: f64, display_top_y: f64) -> bool {
        rim_y - display_top_y >= MIN_DISPLAY_TOP_RIM_CLEARANCE
    }

    fn display_top_at_point(x: f64, y: f64) -> Option<f64> {
        let mut display = 0;
        let mut count = 0;
        unsafe {
            if CGGetDisplaysWithPoint(CGPoint { x, y }, 1, &mut display, &mut count) == 0
                && count == 1
            {
                Some(CGDisplayBounds(display).origin.y)
            } else {
                None
            }
        }
    }

    fn build_surface_target(
        surface: ComposerSurface,
        window_id: u32,
        owner_name: &str,
        win_rect: CGRect,
        already_perched_same_win: bool,
        is_ime_composing: bool,
        prev_composer: Option<ComposerBounds>,
    ) -> Option<DetectedRimTarget> {
        let raw_bounds = ComposerBounds {
            window_id,
            left: surface.bounds.origin.x,
            right: surface.bounds.right(),
            top: surface.bounds.origin.y,
            bottom: surface.bounds.bottom(),
        };
        let filtered = super::filter_ime_candidate_top_jitter(
            prev_composer,
            raw_bounds,
            is_ime_composing,
        );
        let adjusted_surface = ComposerSurface {
            bounds: CGRect {
                origin: CGPoint {
                    x: filtered.left,
                    y: filtered.top,
                },
                size: CGSize {
                    width: filtered.right - filtered.left,
                    height: filtered.bottom - filtered.top,
                },
            },
            badge: surface.badge,
        };
        let (target_cx, raw_rim_y) = adjusted_surface.grip();
        let display_top_y = display_top_at_point(target_cx, raw_rim_y.max(win_rect.origin.y))?;
        let (win_x, win_y, source) = super::resolve_perch_rim_or_side_fallback(
            filtered.left,
            filtered.right,
            filtered.bottom,
            target_cx,
            raw_rim_y,
            win_rect.origin.x,
            win_rect.right(),
            display_top_y,
            already_perched_same_win,
        )?;
        Some(DetectedRimTarget {
            win_logical_x: win_x,
            win_logical_y: win_y,
            app_name: owner_name.to_string(),
            source,
            composer: Some(filtered),
        })
    }

    /// 32ms 窄探针快路径：仅对已缓存焦点编辑器 `AXUIElementRef` 读取矩形与外框祖先链（25ms 短超时，零 720 节点全树遍历）
    pub(super) fn probe_cached_composer_fast_path(
        foreground: &ForegroundTarget,
        already_perched_same_win: bool,
        prev_composer: Option<ComposerBounds>,
    ) -> Option<PerchProbeOutcome> {
        if !may_probe() || !is_accessibility_trusted() {
            return None;
        }
        let pid = foreground.pid?;
        let (window_id, owner_name, win_rect) = foreground.window.as_ref()?;
        let (window_id, win_rect) = (*window_id, *win_rect);
        if super::is_terminal_host_app_name(owner_name) {
            return None;
        }

        let cached_elem = {
            let guard = CACHED_AX_COMPOSER.lock().ok()?;
            let entry = guard.as_ref()?;
            if entry.pid != pid || entry.window_id != window_id {
                return None;
            }
            unsafe { retain_guard(entry.editor.0 .0)? }
        };

        unsafe {
            AXUIElementSetMessagingTimeout(cached_elem.0, 0.025);
            if is_inside_transient_overlay(cached_elem.0) {
                return Some(PerchProbeOutcome {
                    placement_rejected: false,
                    target: None,
                    focused_in_overlay: true,
                    window_id: Some(window_id),
                });
            }
            let Some(rect) = read_ax_rect(cached_elem.0).filter(|&r| r.intersects(win_rect)) else {
                if let Ok(mut g) = CACHED_AX_COMPOSER.lock() {
                    *g = None;
                }
                return None;
            };
            let ime = read_ax_marked_ime_composing(cached_elem.0);
            let Some(surface) = snap_to_outer_composer_card(cached_elem.0, rect, win_rect) else {
                if let Ok(mut g) = CACHED_AX_COMPOSER.lock() {
                    *g = None;
                }
                return None;
            };
            let target = build_surface_target(
                surface,
                window_id,
                owner_name,
                win_rect,
                already_perched_same_win,
                ime,
                prev_composer,
            );
            Some(PerchProbeOutcome {
                placement_rejected: target.is_none(),
                target,
                focused_in_overlay: false,
                window_id: Some(window_id),
            })
        }
    }

    pub(super) fn detect_best_perch_target(
        foreground: &ForegroundTarget,
        activated_ax_pids: &mut HashSet<i32>,
        idle_watch: bool,
        already_perched_same_win: bool,
        prev_composer: Option<ComposerBounds>,
        click_hint: Option<(f64, f64)>,
        force_ax_wake: bool,
    ) -> (PerchProbeOutcome, Option<u8>) {
        if !may_probe() {
            return (PerchProbeOutcome::default(), None);
        }
        static TIMEOUT: std::sync::Once = std::sync::Once::new();
        TIMEOUT.call_once(|| unsafe {
            let system = AXUIElementCreateSystemWide();
            if !system.is_null() {
                let _owner = CfGuard(system);
                AXUIElementSetMessagingTimeout(system, 0.075);
            }
        });
        let Some(pid) = foreground.pid else {
            return (PerchProbeOutcome::default(), None);
        };
        let Some((window_id, owner_name, win_rect)) = foreground.window.as_ref() else {
            return (PerchProbeOutcome::default(), None);
        };
        let (window_id, win_rect) = (*window_id, *win_rect);
        // 安全红线：终端宿主（Claude Code CLI / Antigravity CLI TUI 等）不开启自动贴框与合成快捷键回写，杜绝 PTY 误执命令与风控风险
        if super::is_terminal_host_app_name(owner_name) {
            return (
                PerchProbeOutcome {
                    placement_rejected: false,
                    target: None,
                    focused_in_overlay: false,
                    window_id: Some(window_id),
                },
                Some(0),
            );
        }
        if idle_watch && (!is_ai_or_chat_companion_app(owner_name) || !is_accessibility_trusted()) {
            return (
                PerchProbeOutcome {
                    placement_rejected: false,
                    target: None,
                    focused_in_overlay: false,
                    window_id: Some(window_id),
                },
                None,
            );
        }

        let (surface_opt, focused_in_overlay, is_ime_composing, vetoed_secure) =
            query_focused_input_box(
                pid,
                window_id,
                win_rect,
                click_hint,
                force_ax_wake,
                activated_ax_pids,
            );
        if vetoed_secure {
            return (
                PerchProbeOutcome {
                    placement_rejected: false,
                    target: None,
                    focused_in_overlay: false,
                    window_id: Some(window_id),
                },
                Some(0),
            );
        }
        if let Some((surface, score)) = surface_opt {
            let target = build_surface_target(
                surface,
                window_id,
                owner_name,
                win_rect,
                already_perched_same_win,
                is_ime_composing,
                prev_composer,
            );
            return (
                PerchProbeOutcome {
                    placement_rejected: target.is_none(),
                    target,
                    focused_in_overlay,
                    window_id: Some(window_id),
                },
                Some(score),
            );
        }

        (
            PerchProbeOutcome {
                placement_rejected: false,
                target: None,
                focused_in_overlay,
                window_id: Some(window_id),
            },
            None,
        )
    }
}

/// 跨模块暴露：读取全局逻辑鼠标坐标，供 `companion_activity` 轮询修复贴墙窗口点击穿透状态。
#[allow(dead_code)]
pub(crate) fn current_cursor_logical_position() -> Option<(f64, f64)> {
    #[cfg(target_os = "macos")]
    {
        macos_ax::current_cursor_position()
    }
    #[cfg(target_os = "windows")]
    {
        crate::windows_native::current_cursor_logical_position()
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        None
    }
}

/// 跨模块暴露：零权限开销读取全局逻辑光标与左右键/Option 状态 `(x, y, left_down, right_down, alt_down)`。
#[allow(dead_code)]
pub(crate) fn current_pointer_snapshot() -> Option<(f64, f64, bool, bool, bool)> {
    #[cfg(target_os = "macos")]
    {
        macos_ax::current_pointer_snapshot()
    }
    #[cfg(target_os = "windows")]
    {
        crate::windows_native::current_pointer_snapshot()
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        None
    }
}

/// 跨模块暴露：读取全局逻辑光标与区分物理/合成来源的鼠标状态 `(x, y, left_down, physical_left_down, right_down, alt_down)`。
pub(crate) fn current_pointer_snapshot_with_provenance(
) -> Option<(f64, f64, bool, bool, bool, bool)> {
    #[cfg(target_os = "macos")]
    {
        macos_ax::current_pointer_snapshot_with_provenance()
    }
    #[cfg(target_os = "windows")]
    {
        crate::windows_native::current_pointer_snapshot_with_provenance()
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        None
    }
}

/// 跨模块暴露：读取本轮观测周期内 `(真实物理输入脉冲增量, 合成注入脉冲增量)`。
pub(crate) fn poll_input_provenance_deltas() -> (u32, u32) {
    #[cfg(target_os = "macos")]
    {
        macos_ax::poll_input_provenance_deltas()
    }
    #[cfg(target_os = "windows")]
    {
        crate::windows_native::poll_input_provenance_deltas()
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        (0, 0)
    }
}

/// 检查屏幕逻辑坐标 `(x, y)` 处的桌宠窗口是否未被更高层级窗口（如提示词优化框、托盘弹出菜单、Spotlight）遮挡。
pub(crate) fn is_pet_unoccluded_at_point(x: f64, y: f64) -> bool {
    #[cfg(target_os = "macos")]
    {
        macos_ax::is_pet_unoccluded_at_point(x, y, std::process::id() as i32)
    }
    #[cfg(target_os = "windows")]
    {
        crate::windows_native::is_pet_unoccluded_at_point(x, y, std::process::id())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (x, y);
        true
    }
}

/// Only this local opaque identity is compared. Neither PID nor window ID is
/// serialized. An app with no usable window still participates in focus changes.
pub(crate) struct ForegroundTarget {
    pid: Option<i32>,
    pub our_app_frontmost: bool,
    pub secure_field: bool,
    #[cfg(target_os = "macos")]
    window: Option<(u32, String, macos_ax::CGRect)>,
    #[cfg(target_os = "windows")]
    window: Option<crate::windows_native::WinForegroundWindow>,
}

impl ForegroundTarget {
    pub fn read() -> Self {
        #[cfg(target_os = "macos")]
        {
            let our_pid = std::process::id() as i32;
            let (pid, our_app_frontmost) = crate::macos_native::with_autorelease_pool(|| {
                match crate::macos_native::get_frontmost_pid() {
                    Some(p) if p == our_pid => (None, true),
                    Some(p) if p > 0 => (Some(p), false),
                    _ => (None, false),
                }
            });
            let ax_trusted = macos_ax::is_accessibility_trusted();
            let secure_field = ax_trusted && pid.is_some_and(macos_ax::focused_secure_field);
            let window = if secure_field {
                None
            } else {
                pid.and_then(macos_ax::find_foreground_window)
            };
            Self {
                window,
                pid,
                our_app_frontmost,
                secure_field,
            }
        }
        #[cfg(target_os = "windows")]
        {
            let our_pid = std::process::id() as i32;
            let (win_opt, our_app_frontmost, secure_field) =
                crate::windows_native::inspect_foreground_window(our_pid);
            let pid = win_opt.as_ref().map(|w| w.pid);
            Self {
                pid,
                our_app_frontmost,
                secure_field,
                window: win_opt,
            }
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            Self {
                pid: None,
                our_app_frontmost: false,
                secure_field: false,
            }
        }
    }

    /// 自检恢复专用：当用户从星奈自身的设置面板或右键菜单发起自检（此时 `our_app_frontmost == true`）时，
    /// 自动回退读取最近活跃的外部宿主 PID 窗口，确保在设置页点击「伴读自检」也能直接诊断并修复外部目标窗口。
    pub fn read_for_self_check(preferred_external_pid: Option<i32>) -> Self {
        let live = Self::read();
        if !live.our_app_frontmost {
            return live;
        }
        #[cfg(target_os = "macos")]
        {
            let our_pid = std::process::id() as i32;
            if let Some(ext_pid) = preferred_external_pid.filter(|&p| p > 0 && p != our_pid) {
                let ax_trusted = macos_ax::is_accessibility_trusted();
                let secure_field = ax_trusted && macos_ax::focused_secure_field(ext_pid);
                let window = if secure_field {
                    None
                } else {
                    macos_ax::find_foreground_window(ext_pid)
                };
                if window.is_some() || secure_field {
                    return Self {
                        window,
                        pid: Some(ext_pid),
                        our_app_frontmost: false,
                        secure_field,
                    };
                }
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = preferred_external_pid;
        }
        live
    }

    pub fn pid(&self) -> Option<i32> {
        self.pid
    }

    pub fn app_name(&self) -> Option<&str> {
        #[cfg(target_os = "macos")]
        {
            self.window.as_ref().map(|w| w.1.as_str())
        }
        #[cfg(target_os = "windows")]
        {
            self.window.as_ref().map(|w| w.app_name.as_str())
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            None
        }
    }

    pub fn identity(&self) -> (Option<i32>, Option<u32>) {
        #[cfg(target_os = "macos")]
        let window = self.window.as_ref().map(|w| w.0);
        #[cfg(target_os = "windows")]
        let window = self.window.as_ref().map(|w| w.window_id);
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        let window = None;
        (self.pid, window)
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FocusedEditableProbe {
    pub pid: Option<i32>,
    pub window_id: Option<u32>,
    pub app_name: String,
    pub is_editable: bool,
    pub is_terminal: bool,
    pub is_secure: bool,
    pub is_ime_composing: bool,
    pub text_value: Option<String>,
}

pub fn is_terminal_host_app_name(name: &str) -> bool {
    let lower = name.trim().to_lowercase();
    if lower.is_empty() {
        return false;
    }
    const TERMINAL_HOSTS: &[&str] = &[
        "terminal",
        "windowsterminal",
        "powershell",
        "pwsh",
        "cmd",
        "conhost",
        "mintty",
        "wsl",
        "cmder",
        "xshell",
        "mobaxterm",
        "putty",
        "iterm",
        "warp",
        "alacritty",
        "kitty",
        "wezterm",
        "hyper",
        "ghostty",
        "tabby",
        "termius",
        "royal tsx",
        "终端",
    ];
    TERMINAL_HOSTS.iter().any(|kw| lower.contains(kw))
}

pub(crate) fn probe_focused_editable_input(target: &ForegroundTarget) -> FocusedEditableProbe {
    #[cfg(target_os = "macos")]
    {
        macos_ax::probe_focused_editable(target)
    }
    #[cfg(target_os = "windows")]
    {
        let Some(win) = target.window.as_ref() else {
            return FocusedEditableProbe::default();
        };
        if is_terminal_host_app_name(&win.app_name) {
            return FocusedEditableProbe {
                pid: Some(win.pid),
                window_id: Some(win.window_id),
                app_name: win.app_name.clone(),
                is_editable: false,
                is_terminal: true,
                is_secure: false,
                is_ime_composing: false,
                text_value: None,
            };
        }
        let uia = crate::windows_native::query_uia_hybrid_input(
            win.pid,
            win.raw_hwnd,
            None,
            true,
            120,
        );
        FocusedEditableProbe {
            pid: Some(win.pid),
            window_id: Some(win.window_id),
            app_name: win.app_name.clone(),
            is_editable: uia.is_editable,
            is_terminal: false,
            is_secure: uia.is_password,
            is_ime_composing: false,
            text_value: uia.text_value,
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = target;
        FocusedEditableProbe::default()
    }
}

pub(crate) fn secure_input_clear() -> bool {
    #[cfg(target_os = "macos")]
    {
        #[link(name = "Carbon", kind = "framework")]
        extern "C" {
            fn IsSecureEventInputEnabled() -> u8;
        }
        unsafe { IsSecureEventInputEnabled() == 0 }
    }
    #[cfg(not(target_os = "macos"))]
    {
        true
    }
}

pub(crate) fn accessibility_trusted() -> bool {
    #[cfg(target_os = "macos")]
    {
        macos_ax::is_accessibility_trusted()
    }
    #[cfg(target_os = "windows")]
    {
        true
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        false
    }
}

/// Only used while completing a drag the user initiated on the pet itself.
pub(crate) fn drag_button_released() -> bool {
    #[cfg(target_os = "macos")]
    {
        #[link(name = "CoreGraphics", kind = "framework")]
        extern "C" {
            fn CGEventSourceButtonState(state: i32, button: u32) -> bool;
        }
        unsafe { !CGEventSourceButtonState(0, 0) }
    }
    #[cfg(target_os = "windows")]
    {
        crate::windows_native::drag_button_released()
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        true
    }
}

const OMEGA_RIM_UP: f64 = 68.0;
const OMEGA_RIM_DOWN: f64 = 38.0;
const OMEGA_RIM_X: f64 = 48.0;
const MAX_CONTINUOUS_GROWTH_JUMP_PT: f64 = 180.0;

/// 二三阶边界纯函数 1：隔离中文/日文输入法 (IME) 候选条弹出引发的输入框上沿假性抽动
fn filter_ime_candidate_top_jitter(
    prev: Option<ComposerBounds>,
    next: ComposerBounds,
    is_ime_composing: bool,
) -> ComposerBounds {
    let Some(old) = prev else {
        return next;
    };
    if is_ime_composing
        && old.window_id == next.window_id
        && (old.bottom - next.bottom).abs() <= 2.5
        && (old.left - next.left).abs() <= 6.0
    {
        let top_rise = old.top - next.top;
        if (0.5..=34.0).contains(&top_rise) {
            return ComposerBounds {
                top: old.top,
                ..next
            };
        }
    }
    next
}

/// 二三阶边界纯函数 2：当长高输入框顶到菜单栏/刘海净空阈值 (206pt) 时，
/// 优先切换至外侧留白「侧缘悬停 (`side_rim`)」或已贴框窗口顶部软夹紧，避免断崖式放弃贴框退回右下角！
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[allow(clippy::too_many_arguments)]
pub(crate) fn resolve_perch_rim_or_side_fallback(
    input_left: f64,
    input_right: f64,
    input_bottom: f64,
    grip_cx: f64,
    raw_rim_y: f64,
    win_left: f64,
    win_right: f64,
    display_top_y: f64,
    already_perched_same_win: bool,
) -> Option<(f64, f64, &'static str)> {
    let target_rim_y = raw_rim_y - 2.0;
    if target_rim_y - display_top_y >= MIN_DISPLAY_TOP_RIM_CLEARANCE {
        return Some((
            grip_cx - PET_RIM_ANCHOR_X,
            target_rim_y - PET_RIM_ANCHOR_Y,
            "input_box",
        ));
    }

    let side_win_y = (raw_rim_y - 42.0).max(display_top_y + 32.0);
    if win_right - input_right >= 140.0 {
        return Some((input_right - 22.0, side_win_y, "side_rim"));
    }
    if input_left - win_left >= 140.0 {
        return Some((input_left - 158.0, side_win_y, "side_rim"));
    }

    let _ = already_perched_same_win;
    let soft_win_y = display_top_y + 28.0;
    let clamped_grip_y = soft_win_y + PET_RIM_ANCHOR_Y;
    if input_bottom - clamped_grip_y >= 56.0 {
        return Some((grip_cx - PET_RIM_ANCHOR_X, soft_win_y, "input_box"));
    }

    // 窄窗口靠顶紧凑单行输入框（上沿距屏幕顶 `>= 158pt`，保证桌宠 136pt 可见头顶完全低于 24pt 菜单栏且不遮挡文字）：
    if target_rim_y - display_top_y >= VISIBLE_PERCH_HEADROOM + 22.0 {
        return Some((
            grip_cx - PET_RIM_ANCHOR_X,
            target_rim_y - PET_RIM_ANCHOR_Y,
            "input_box",
        ));
    }
    None
}

/// 帧率无关精确解析解二阶临界阻尼弹簧（严格单调收敛零过冲，连续更新目标时保持一阶速度 C1 连续）
pub fn step_asymmetric_rim_spring(
    pos: &mut f64,
    vel: &mut f64,
    target: f64,
    omega: f64,
    dt: f64,
) -> bool {
    let dt = dt.clamp(0.0005, 0.25);
    let err = *pos - target;
    if err.abs() < 0.35 && vel.abs() < 12.0 {
        *pos = target;
        *vel = 0.0;
        return true;
    }
    let exp = (-omega * dt).exp();
    let coef = *vel + omega * err;
    let temp = coef * dt;
    *pos = target + (err + temp) * exp;
    *vel = (*vel - omega * temp) * exp;
    if (*pos - target).abs() < 0.35 && vel.abs() < 12.0 {
        *pos = target;
        *vel = 0.0;
        return true;
    }
    false
}

/// 跨模块暴露：更新 AXObserver / WinEventHook 监听的活跃贴框宿主 PID（`None` 时后台线程休眠或忽略位置事件）
pub(crate) fn watch_perched_target_pid(pid: Option<i32>) {
    #[cfg(target_os = "macos")]
    {
        macos_ax::set_watched_perch_pid(pid);
    }
    #[cfg(target_os = "windows")]
    {
        crate::windows_native::set_watched_perch_pid(pid);
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = pid;
    }
}

/// 跨模块暴露：判断应用名是否属于典型 AI / 聊天 / 编辑器 / 浏览器伴读宿主（非终端）
pub(crate) fn is_companion_candidate_host_app(name: &str) -> bool {
    #[cfg(target_os = "macos")]
    {
        macos_ax::is_ai_or_chat_companion_app(name)
    }
    #[cfg(not(target_os = "macos"))]
    {
        !name.trim().is_empty() && !is_terminal_host_app_name(name)
    }
}

/// 跨模块暴露：当前台切换至新的外部应用 PID 时，提前异步唤醒 Electron/Chromium 无障碍树
pub(crate) fn prewarm_foreground_ax(pid: i32) {
    #[cfg(target_os = "macos")]
    {
        macos_ax::prewarm_foreground_pid(pid);
    }
    #[cfg(target_os = "windows")]
    {
        crate::windows_native::prewarm_foreground_pid(pid);
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = pid;
    }
}

/// 跨模块暴露：清空失效 AX/UIA 缓存并强制唤醒目标宿主无障碍树
pub(crate) fn flush_ax_caches_and_rewarm_host(pid: Option<i32>) {
    #[cfg(target_os = "macos")]
    {
        macos_ax::flush_ax_caches_and_rewarm(pid);
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(p) = pid.filter(|&p| p > 0) {
            crate::windows_native::prewarm_foreground_pid(p);
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = pid;
    }
}

/// 跨模块暴露：无锁读取 AXObserver / WinEventHook 是否捕获到宿主输入框移动/缩放/焦点变更信号
pub(crate) fn take_ax_observer_dirty(last_seen: &mut u64) -> bool {
    #[cfg(target_os = "macos")]
    {
        macos_ax::take_ax_observer_dirty(last_seen)
    }
    #[cfg(target_os = "windows")]
    {
        crate::windows_native::take_uia_observer_dirty(last_seen)
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = last_seen;
        false
    }
}

#[derive(Clone)]
pub struct PerchController {
    pub auto_perch_enabled: bool,
    home_logical_pos: Option<(f64, f64)>,
    current_logical_pos: Option<(f64, f64)>,
    flight_start_pos: Option<(f64, f64)>,
    flight_target_pos: Option<(f64, f64)>,
    flight_progress: f64,
    flight_duration_secs: f64,
    flight_arc_height: f64,
    spring_mode: bool,
    spring_vx: f64,
    spring_vy: f64,
    spring_omega_y: f64,

    active_target: Option<DetectedRimTarget>,
    recent_released_target: Option<(DetectedRimTarget, Instant)>,
    drag_detached_target: Option<DetectedRimTarget>,
    preferred_rim_ratios: HashMap<String, f64>,
    target_lost_since: Option<Instant>,
    overlay_hold_until: Option<Instant>,
    interaction_lock_until: Option<Instant>,
    suppress_growth_wake_until: Option<Instant>,
    optimizer_open: bool,
    magic_cast_active: bool,
    last_engaged_at: Option<Instant>,
    observed_composer: Option<ComposerBounds>,
    pending_click: Option<PendingClick>,
    #[cfg(target_os = "macos")]
    last_click_count: Option<u32>,
    last_probe_at: Option<Instant>,
    last_fast_probe_at: Option<Instant>,
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    last_ax_wake_at: Option<(i32, Instant)>,
    manual_drag_ended_at: Option<Instant>,
    manual_drag_pause_until: Option<Instant>,
    agent_coexistence: AgentCoexistenceGuard,
    soft_memory_target: Option<(DetectedRimTarget, u32, Instant)>,
    last_key_pressed_at: Option<Instant>,
    pub(crate) dragging: bool,
    pub(crate) rail_sliding: bool,
    #[cfg(target_os = "macos")]
    activated_ax_pids: HashSet<i32>,
}

impl PerchController {
    pub fn new() -> Self {
        Self {
            auto_perch_enabled: true,
            home_logical_pos: None,
            current_logical_pos: None,
            flight_start_pos: None,
            flight_target_pos: None,
            flight_progress: 1.0,
            flight_duration_secs: 0.22,
            flight_arc_height: -12.0,
            spring_mode: false,
            spring_vx: 0.0,
            spring_vy: 0.0,
            spring_omega_y: OMEGA_RIM_DOWN,
            active_target: None,
            recent_released_target: None,
            drag_detached_target: None,
            preferred_rim_ratios: HashMap::new(),
            target_lost_since: None,
            overlay_hold_until: None,
            interaction_lock_until: None,
            suppress_growth_wake_until: None,
            optimizer_open: false,
            magic_cast_active: false,
            last_engaged_at: None,
            observed_composer: None,
            pending_click: None,
            #[cfg(target_os = "macos")]
            last_click_count: None,
            last_probe_at: None,
            last_fast_probe_at: None,
            last_ax_wake_at: None,
            manual_drag_ended_at: None,
            manual_drag_pause_until: None,
            agent_coexistence: AgentCoexistenceGuard::default(),
            soft_memory_target: None,
            last_key_pressed_at: None,
            dragging: false,
            rail_sliding: false,
            #[cfg(target_os = "macos")]
            activated_ax_pids: HashSet::new(),
        }
    }

    pub fn preferred_rim_ratio_for(&self, app_name: &str) -> Option<f64> {
        self.preferred_rim_ratios.get(app_name).copied()
    }

    pub fn export_preferred_rim_ratios(&self) -> HashMap<String, f64> {
        self.preferred_rim_ratios.clone()
    }

    pub fn import_preferred_rim_ratios(&mut self, map: HashMap<String, f64>) {
        for (k, v) in map {
            if !k.trim().is_empty() && v.is_finite() {
                self.preferred_rim_ratios.insert(k, v.clamp(0.0, 1.0));
            }
        }
    }

    fn apply_preferred_rim_ratio(&self, mut target: DetectedRimTarget) -> DetectedRimTarget {
        if target.source == "input_box" {
            if let (Some(bounds), Some(&ratio)) = (
                target.composer,
                self.preferred_rim_ratios.get(&target.app_name),
            ) {
                let (min_gx, max_gx) = compute_composer_rail_interval(bounds.left, bounds.right);
                let gx = (min_gx + (max_gx - min_gx) * ratio.clamp(0.0, 1.0)).clamp(min_gx, max_gx);
                target.win_logical_x = gx - PET_RIM_ANCHOR_X;
            }
        }
        target
    }

    pub fn current_or_home_logical_pos(&self) -> Option<(f64, f64)> {
        self.current_logical_pos.or(self.home_logical_pos)
    }

    pub fn set_home_logical_pos(&mut self, x: f64, y: f64) {
        self.observed_composer = None;
        self.recent_released_target = None;
        self.soft_memory_target = None;
        self.drag_detached_target = None;
        self.rail_sliding = false;
        self.target_lost_since = None;
        self.overlay_hold_until = None;
        self.interaction_lock_until = None;
        self.home_logical_pos = Some((x, y));
        self.current_logical_pos = Some((x, y));
        self.flight_target_pos = None;
        self.flight_progress = 1.0;
        self.spring_mode = false;
        self.spring_vx = 0.0;
        self.spring_vy = 0.0;
        self.active_target = None;
    }

    pub fn on_user_manual_drag(&mut self, new_logical_x: f64, new_logical_y: f64) {
        let now = Instant::now();
        self.dragging = false;
        self.rail_sliding = false;
        self.drag_detached_target = None;
        self.observed_composer = None;
        self.recent_released_target = None;
        self.soft_memory_target = None;
        self.target_lost_since = None;
        self.overlay_hold_until = None;
        self.interaction_lock_until = None;
        self.home_logical_pos = Some((new_logical_x, new_logical_y));
        self.current_logical_pos = Some((new_logical_x, new_logical_y));
        self.active_target = None;
        self.flight_target_pos = None;
        self.flight_progress = 1.0;
        self.spring_mode = false;
        self.spring_vx = 0.0;
        self.spring_vy = 0.0;
        self.manual_drag_ended_at = Some(now);
        self.manual_drag_pause_until =
            Some(now + Duration::from_secs_f32(MANUAL_DRAG_PAUSE_SECS));
    }

    pub(crate) fn begin_drag(&mut self) {
        self.dragging = true;
        self.rail_sliding = false;
        self.observed_composer = None;
        self.recent_released_target = None;
        self.soft_memory_target = None;
        self.target_lost_since = None;
        self.overlay_hold_until = None;
        self.interaction_lock_until = None;
        self.active_target = None;
        self.flight_target_pos = None;
        self.spring_mode = false;
        self.spring_vx = 0.0;
        self.spring_vy = 0.0;
    }

    /// 趴墙态拖拽移动仲裁：在对话线上沿 `±56pt` 内执行水平滑轨钳位与 `0.18` 纵向橡皮筋阻尼；
    /// 当法向拉离超过 `56pt` 或水平超出边界 `72pt` 时平滑剥离至自由桌面拖拽。
    pub fn on_drag_move_constrained(
        &mut self,
        raw_win_x: f64,
        raw_win_y: f64,
        now: Instant,
    ) -> PerchedDragMoveResult {
        let can_rail = if !self.dragging {
            self.active_target
                .as_ref()
                .filter(|t| t.source == "input_box" && t.composer.is_some())
                .cloned()
        } else if self.rail_sliding {
            self.active_target
                .as_ref()
                .filter(|t| t.source == "input_box" && t.composer.is_some())
                .cloned()
        } else {
            None
        };

        if let Some(mut target) = can_rail {
            let bounds = target.composer.unwrap();
            let (min_gx, max_gx) = compute_composer_rail_interval(bounds.left, bounds.right);
            let rim_win_y = target.win_logical_y;
            let raw_gx = raw_win_x + PET_RIM_ANCHOR_X;
            let dy_from_rim = raw_win_y - rim_win_y;
            let pull_off_vertical = dy_from_rim.abs() > RAIL_DETACH_VERTICAL_PT;
            let pull_off_horizontal = raw_gx < bounds.left - RAIL_DETACH_HORIZONTAL_OVERSHOOT_PT
                || raw_gx > bounds.right + RAIL_DETACH_HORIZONTAL_OVERSHOOT_PT;

            if !pull_off_vertical && !pull_off_horizontal {
                let just_started_rail = !self.dragging || !self.rail_sliding;
                self.dragging = true;
                self.rail_sliding = true;
                self.flight_target_pos = None;
                self.spring_mode = false;
                self.spring_vx = 0.0;
                self.spring_vy = 0.0;
                self.target_lost_since = None;
                self.last_engaged_at = Some(now);

                let clamped_gx = raw_gx.clamp(min_gx, max_gx);
                let span = (max_gx - min_gx).max(1.0);
                let ratio = ((clamped_gx - min_gx) / span).clamp(0.0, 1.0);
                self.preferred_rim_ratios
                    .insert(target.app_name.clone(), ratio);

                let win_x = clamped_gx - PET_RIM_ANCHOR_X;
                let elastic_dy = (dy_from_rim * 0.18).clamp(-10.0, 10.0);
                let win_y = rim_win_y + elastic_dy;
                target.win_logical_x = win_x;
                self.active_target = Some(target);
                self.current_logical_pos = Some((win_x, win_y));
                return PerchedDragMoveResult {
                    win_x,
                    win_y,
                    rail_sliding: true,
                    just_started_rail,
                    just_detached: false,
                };
            }

            // 突破剥离阈值：保存原目标供松手磁吸回贴判定，并切换为自由拖拽
            self.drag_detached_target = Some(target);
            self.begin_drag();
            self.current_logical_pos = Some((raw_win_x, raw_win_y));
            return PerchedDragMoveResult {
                win_x: raw_win_x,
                win_y: raw_win_y,
                rail_sliding: false,
                just_started_rail: false,
                just_detached: true,
            };
        }

        let just_detached = !self.dragging;
        if !self.dragging {
            if let Some(prev) = self.active_target.take() {
                self.drag_detached_target = Some(prev);
            }
            self.begin_drag();
        } else if self.rail_sliding {
            self.rail_sliding = false;
        }
        self.current_logical_pos = Some((raw_win_x, raw_win_y));
        PerchedDragMoveResult {
            win_x: raw_win_x,
            win_y: raw_win_y,
            rail_sliding: false,
            just_started_rail: false,
            just_detached,
        }
    }

    /// 当沿线拖动中途宿主窗口最小化、关闭或切走时，平滑降级为自由桌面拖拽防悬空
    pub fn degrade_rail_slide_if_target_lost(&mut self) -> bool {
        if self.dragging && self.rail_sliding {
            self.drag_detached_target = None;
            self.begin_drag();
            return true;
        }
        false
    }

    /// 松手结算：滑轨态或磁吸捕获带 (`±36pt`) 内启动 `omega = 54.0` 二阶临界阻尼弹簧无超调回吸至对话线；
    /// 否则作为自由桌面手动落点记录。
    pub fn on_drag_release_constrained(
        &mut self,
        raw_win_x: f64,
        raw_win_y: f64,
        now: Instant,
    ) -> PerchedDragReleaseResult {
        let was_rail_sliding = self.rail_sliding;
        let candidate = if was_rail_sliding {
            self.active_target.take()
        } else {
            self.drag_detached_target.take().or_else(|| {
                self.recent_released_target
                    .take()
                    .and_then(|(t, at)| (now.saturating_duration_since(at) <= Duration::from_secs(3)).then_some(t))
            })
        };

        if let Some(mut target) = candidate {
            if let Some(bounds) = target.composer {
                let rim_win_y = target.win_logical_y;
                let raw_gx = raw_win_x + PET_RIM_ANCHOR_X;
                let near_magnetic_band = was_rail_sliding
                    || ((raw_win_y - rim_win_y).abs() <= RAIL_MAGNETIC_SNAP_BAND_PT
                        && raw_gx >= bounds.left - 24.0
                        && raw_gx <= bounds.right + 24.0);

                if near_magnetic_band {
                    let (min_gx, max_gx) = compute_composer_rail_interval(bounds.left, bounds.right);
                    let clamped_gx = raw_gx.clamp(min_gx, max_gx);
                    let span = (max_gx - min_gx).max(1.0);
                    let ratio = ((clamped_gx - min_gx) / span).clamp(0.0, 1.0);
                    self.preferred_rim_ratios
                        .insert(target.app_name.clone(), ratio);

                    let target_win_x = clamped_gx - PET_RIM_ANCHOR_X;
                    target.win_logical_x = target_win_x;

                    let start_pos = if was_rail_sliding {
                        self.current_logical_pos.unwrap_or((target_win_x, raw_win_y))
                    } else {
                        (raw_win_x, raw_win_y)
                    };

                    self.dragging = false;
                    self.rail_sliding = false;
                    self.drag_detached_target = None;
                    self.observed_composer = Some(bounds);
                    self.active_target = Some(target);
                    self.target_lost_since = None;
                    self.last_engaged_at = Some(now);
                    self.extend_interaction_lock(now + Duration::from_secs(4));
                    self.manual_drag_ended_at = Some(now);
                    self.manual_drag_pause_until = None;

                    if (start_pos.0 - target_win_x).hypot(start_pos.1 - rim_win_y) <= 0.35 {
                        self.current_logical_pos = Some((target_win_x, rim_win_y));
                        self.flight_target_pos = None;
                        self.spring_mode = false;
                        self.spring_vx = 0.0;
                        self.spring_vy = 0.0;
                        return PerchedDragReleaseResult {
                            win_x: target_win_x,
                            win_y: rim_win_y,
                            snapped_to_rim: true,
                        };
                    }

                    self.current_logical_pos = Some(start_pos);
                    self.flight_start_pos = Some(start_pos);
                    self.flight_target_pos = Some((target_win_x, rim_win_y));
                    self.flight_progress = 0.0;
                    self.flight_arc_height = 0.0;
                    self.spring_mode = true;
                    self.spring_vx = 0.0;
                    self.spring_vy = 0.0;
                    self.spring_omega_y = OMEGA_RAIL_SNAP;
                    return PerchedDragReleaseResult {
                        win_x: start_pos.0,
                        win_y: start_pos.1,
                        snapped_to_rim: true,
                    };
                }
            }
        }

        self.on_user_manual_drag(raw_win_x, raw_win_y);
        PerchedDragReleaseResult {
            win_x: raw_win_x,
            win_y: raw_win_y,
            snapped_to_rim: false,
        }
    }

    /// 记录在外部窗口发生的真实鼠标点击坐标（由 8ms 硬件快照捕获），
    /// 并在 1.15s 锁存期内持续驱动冷启动 Electron/Chromium 无障碍树唤醒后的自动贴框。
    /// 若用户在放下桌宠 >= 260ms 后主动点击外部输入框，立即解除拖拽冷却并响应贴框！
    pub(crate) fn note_external_click(&mut self, point: (f64, f64), now: Instant) {
        if !self.auto_perch_enabled || self.dragging {
            return;
        }
        if self
            .manual_drag_ended_at
            .is_none_or(|ended| now.saturating_duration_since(ended) >= POST_DRAG_CLICK_RESUME_GRACE)
        {
            self.manual_drag_pause_until = None;
        }
        if self.is_perched() && self.click_hits_current_perched_pet(point) {
            self.arm_pet_click_guard(now);
            return;
        }
        self.pending_click = Some(PendingClick {
            point,
            window_id: None,
            at: now,
        });
    }

    pub(crate) fn has_active_pending_click(&self, now: Instant) -> bool {
        self.pending_click
            .is_some_and(|pc| now.saturating_duration_since(pc.at) <= PENDING_CLICK_TTL)
    }

    fn active_pending_click_point(&mut self, now: Instant, cur_wid: Option<u32>) -> Option<(f64, f64)> {
        let pc = self.pending_click?;
        if now.saturating_duration_since(pc.at) > PENDING_CLICK_TTL {
            self.pending_click = None;
            return None;
        }
        if let (Some(bound_wid), Some(wid)) = (pc.window_id, cur_wid) {
            if bound_wid != wid {
                self.pending_click = None;
                return None;
            }
        } else if pc.window_id.is_none() && cur_wid.is_some() {
            self.pending_click = Some(PendingClick {
                window_id: cur_wid,
                ..pc
            });
        }
        Some(pc.point)
    }

    pub(crate) fn reset_observation(&mut self) {
        let now = Instant::now();
        self.observed_composer = None;
        self.recent_released_target = None;
        self.soft_memory_target = None;
        self.last_key_pressed_at = None;
        self.target_lost_since = None;
        self.overlay_hold_until = None;
        self.interaction_lock_until = None;
        self.last_probe_at = None;
        self.last_engaged_at = None;
        if !self.has_active_pending_click(now) {
            self.pending_click = None;
        }
        #[cfg(target_os = "macos")]
        {
            self.last_click_count = None;
            self.activated_ax_pids.clear();
        }
        if self.is_perched() && !self.optimizer_open && !self.magic_cast_active {
            self.release_to_home();
        }
    }

    #[inline]
    pub(crate) fn is_interaction_locked(&self, now: Instant) -> bool {
        self.optimizer_open
            || self.magic_cast_active
            || self
                .interaction_lock_until
                .is_some_and(|until| now < until)
    }

    fn extend_interaction_lock(&mut self, until: Instant) {
        self.interaction_lock_until = Some(match self.interaction_lock_until {
            Some(prev) if prev > until => prev,
            _ => until,
        });
    }

    /// 当鼠标移入贴墙态星奈身体热区时预先锁定贴墙状态（1.8s），
    /// 防止用户正准备点击星奈或刚移开输入框光标的瞬间触发超时退回待机位。
    pub(crate) fn arm_pet_hover_guard(&mut self, now: Instant) {
        if self.is_perched() && !self.dragging {
            self.target_lost_since = None;
            self.last_engaged_at = Some(now);
            self.extend_interaction_lock(now + Duration::from_millis(1800));
        }
    }

    /// 当用户按下/点击贴墙星奈或唤出提示词优化面板时，独立锁定贴墙坐标（绝不被 `focused_in_overlay == false` 清空！）。
    pub(crate) fn arm_pet_click_guard(&mut self, now: Instant) {
        self.target_lost_since = None;
        self.last_probe_at = None;
        if self.is_perched() {
            self.last_engaged_at = Some(now);
            self.extend_interaction_lock(now + Duration::from_secs(5));
        } else if !self.dragging {
            if let Some((recent, released_at)) = self.recent_released_target.take() {
                if now.saturating_duration_since(released_at) <= Duration::from_millis(1200) {
                    let (tx, ty) = (recent.win_logical_x, recent.win_logical_y);
                    self.active_target = Some(recent);
                    self.last_engaged_at = Some(now);
                    self.extend_interaction_lock(now + Duration::from_secs(5));
                    self.start_flight_to(tx, ty, true);
                }
            }
        }
    }

    /// 同步提示词优化窗口显隐状态：面板打开期间永久钉住当前贴墙位（不受 12s 空闲超时影响），
    /// 关闭面板交还宿主焦点时续期 3.0s 缓冲锁，杜绝开关面板过程退回右下角。
    pub(crate) fn set_optimizer_open(&mut self, open: bool, now: Instant) {
        if open {
            self.optimizer_open = true;
            self.arm_pet_click_guard(now);
        } else {
            let was_open = std::mem::replace(&mut self.optimizer_open, false);
            if was_open && self.is_perched() {
                self.target_lost_since = None;
                self.last_engaged_at = Some(now);
                self.extend_interaction_lock(now + Duration::from_millis(3000));
            }
        }
    }

    pub(crate) fn set_magic_cast_active(&mut self, active: bool, now: Instant) {
        if active {
            self.magic_cast_active = true;
            self.suppress_growth_wake_until = Some(now + Duration::from_secs(6));
            if self.is_perched() {
                self.target_lost_since = None;
                self.last_engaged_at = Some(now);
                self.extend_interaction_lock(now + Duration::from_secs(6));
            }
        } else {
            let was_active = std::mem::replace(&mut self.magic_cast_active, false);
            if was_active {
                self.suppress_growth_wake_until = Some(now + Duration::from_millis(3500));
                if self.is_perched() {
                    self.target_lost_since = None;
                    self.last_engaged_at = Some(now);
                    self.extend_interaction_lock(now + Duration::from_millis(3000));
                }
            }
        }
    }

    pub(crate) fn hold_for_optimizer_focus(&mut self, now: Instant) {
        self.arm_pet_click_guard(now);
    }

    pub fn set_auto_perch_enabled(&mut self, enabled: bool) {
        self.auto_perch_enabled = enabled;
        if !enabled {
            self.optimizer_open = false;
            self.magic_cast_active = false;
            self.interaction_lock_until = None;
            self.reset_observation();
        }
    }

    pub fn is_perched(&self) -> bool {
        self.active_target.is_some()
    }

    pub fn status(&self, trusted: bool) -> PerchSettingsStatus {
        PerchSettingsStatus {
            auto_perch_enabled: self.auto_perch_enabled,
            accessibility_trusted: trusted,
            currently_perched: self.active_target.is_some(),
            target_app: self.active_target.as_ref().map(|t| t.app_name.clone()),
            target_source: self.active_target.as_ref().map(|t| t.source.to_string()),
        }
    }

    /// 拓扑连续性门控与非对称临界阻尼弹簧路由：
    /// - 同窗口同列框体连续涨缩 (`|dx| <= 64pt`)：
    ///   1) 常规打字换行/拉伸长高 (`0 < rise <= 180pt`)：启用高刚度临界阻尼弹簧 (`omega = 68.0`) 丝滑托举，保持实时速度 C1 连续不瞬移；
    ///   2) 超大幅突发弹层卡片 (`rise > 180pt`)：首帧立即让位防压字；
    ///   3) 删字/发送后框体回落 (`ty >= old_y`)：启用柔和临界阻尼弹簧 (`omega = 38.0`) 自然落定；
    /// - 跨窗口切换或返回待机位：禁用连续弹簧，走有界抛物线飞行，根除跨屏慢速拖影穿越。
    fn start_flight_to(&mut self, tx: f64, ty: f64, same_app_adjust: bool) {
        let min_delta = if same_app_adjust { 2.2 } else { 3.5 };
        if let Some((prev_tx, prev_ty)) = self.flight_target_pos {
            if (prev_tx - tx).hypot(prev_ty - ty) < min_delta {
                return;
            }
        } else if let Some((cx, cy)) = self.current_logical_pos {
            if (cx - tx).hypot(cy - ty) < min_delta {
                return;
            }
        }
        let mut start = self
            .current_logical_pos
            .or(self.home_logical_pos)
            .unwrap_or((tx, ty));
        let dist = (start.0 - tx).hypot(start.1 - ty);

        let same_column = same_app_adjust
            && self
                .active_target
                .as_ref()
                .is_some_and(|old| (old.win_logical_x - tx).abs() <= 64.0);

        if same_column {
            let old_y = self
                .active_target
                .as_ref()
                .map(|old| old.win_logical_y)
                .unwrap_or(start.1);
            let rise = old_y - ty;
            if rise > MAX_CONTINUOUS_GROWTH_JUMP_PT {
                self.spring_mode = false;
                self.spring_vx = 0.0;
                self.spring_vy = 0.0;
                start.1 = start.1.min(ty);
                self.current_logical_pos = Some(start);
                self.flight_duration_secs = 0.08;
                self.flight_arc_height = 0.0;
                self.flight_start_pos = Some(start);
                self.flight_target_pos = Some((tx, ty));
                self.flight_progress = if start == (tx, ty) { 1.0 } else { 0.0 };
                return;
            }
            self.current_logical_pos = Some(start);
            self.spring_mode = true;
            self.spring_omega_y = if ty < start.1 { OMEGA_RIM_UP } else { OMEGA_RIM_DOWN };
            self.flight_arc_height = 0.0;
            self.flight_start_pos = Some(start);
            self.flight_target_pos = Some((tx, ty));
            self.flight_progress = 0.0;
            return;
        }

        self.spring_mode = false;
        self.spring_vx = 0.0;
        self.spring_vy = 0.0;
        if same_app_adjust && dist < 240.0 {
            self.flight_duration_secs = 0.12;
            self.flight_arc_height = 0.0;
        } else if same_app_adjust {
            self.flight_duration_secs = 0.16;
            self.flight_arc_height = 0.0;
        } else if self.active_target.is_some() {
            self.flight_duration_secs = 0.18;
            self.flight_arc_height = -4.0;
        } else {
            self.flight_duration_secs = 0.22;
            self.flight_arc_height = -12.0;
        }

        self.flight_start_pos = Some(start);
        self.flight_target_pos = Some((tx, ty));
        self.flight_progress = if start == (tx, ty) { 1.0 } else { 0.0 };
    }

    pub fn release_to_home(&mut self) {
        if let Some(prev) = self.active_target.take() {
            self.recent_released_target = Some((prev, Instant::now()));
        }
        self.target_lost_since = None;
        self.overlay_hold_until = None;
        self.interaction_lock_until = None;
        if let Some((hx, hy)) = self.home_logical_pos {
            self.start_flight_to(hx, hy, false);
        }
    }

    pub(crate) fn note_missing_target(&mut self, now: Instant) {
        if !self.is_perched() {
            self.target_lost_since = None;
            return;
        }
        if self.is_interaction_locked(now)
            || self.overlay_hold_until.is_some_and(|until| now < until)
        {
            self.target_lost_since = None;
            return;
        }
        if self.hold_expired(now) {
            self.release_to_home();
            return;
        }
        let lost_since = *self.target_lost_since.get_or_insert(now);
        if now.saturating_duration_since(lost_since) >= FOCUS_HANDOFF_GRACE {
            self.release_to_home();
        }
    }

    fn can_follow(&self, optimizer_focused: bool, now: Instant) -> bool {
        self.auto_perch_enabled
            && !optimizer_focused
            && !self.optimizer_open
            && !self.dragging
            && !self
                .manual_drag_pause_until
                .is_some_and(|until| now < until)
    }

    fn hold_expired(&self, now: Instant) -> bool {
        if self.is_interaction_locked(now) {
            return false;
        }
        self.last_engaged_at
            .is_none_or(|last| now.duration_since(last) >= PERCH_IDLE_TIMEOUT)
    }

    fn click_hits_current_perched_pet(&self, click: (f64, f64)) -> bool {
        let Some(cur) = self.active_target.as_ref() else {
            return false;
        };
        let rel_x = click.0 - cur.win_logical_x;
        let rel_y = click.1 - cur.win_logical_y;
        crate::window_manager::pet_window_opaque_hit_logical(
            rel_x,
            rel_y,
            crate::window_manager::PetSpatialMode::WallPerched,
        )
    }

    pub(crate) fn note_physical_user_activity(&mut self, now: Instant) {
        self.agent_coexistence.note_physical_activity(now);
    }

    pub(crate) fn note_synthetic_agent_pulses(&mut self, pulses: u32, now: Instant) -> bool {
        self.agent_coexistence.note_synthetic_pulses(pulses, now)
    }

    #[inline]
    pub(crate) fn is_agent_yielding(&self, now: Instant) -> bool {
        self.agent_coexistence.is_yielding(now)
    }

    #[allow(dead_code)]
    pub(crate) fn has_soft_target_memory(&self, now: Instant) -> bool {
        self.soft_memory_target
            .as_ref()
            .is_some_and(|(_, _, saved_at)| {
                now.saturating_duration_since(*saved_at) <= SOFT_TARGET_MEMORY_TTL
            })
    }

    /// 带多信号置信度分值、Computer Use 智能体礼让门控与 4.5s 软目标记忆桥接的观测入口。
    pub(crate) fn observe_probe_outcome_scored(
        &mut self,
        mut outcome: PerchProbeOutcome,
        confidence_score: Option<u8>,
        now: Instant,
        key_pressed: bool,
        click: Option<(f64, f64)>,
    ) {
        if key_pressed {
            self.last_key_pressed_at = Some(now);
        }
        // 只记录有意义的探测：未贴墙时的按键/点击获取全量记录；贴墙跟随期只记录失败/丢失，
        // 避免每 224ms 一条的跟随成功挤掉环形缓冲里的获取失败；冷观察轮询不记录。
        let perched_at_entry = self.is_perched();
        let acquisition = !perched_at_entry && (key_pressed || click.is_some());
        let diag_relevant = acquisition || perched_at_entry;
        let record = |verdict: PerchProbeVerdict, target: Option<&DetectedRimTarget>| {
            if acquisition || (perched_at_entry && verdict != PerchProbeVerdict::Acquired) {
                record_probe_verdict(
                    verdict,
                    target.map(|t| t.app_name.as_str()),
                    confidence_score,
                    acquisition,
                );
            }
        };

        // 1) 硬性一票否决（密码框 / 终端 / 只读框 score == 0）：立即清空软目标记忆并在同窗口立即撤离
        let vetoed = confidence_score == Some(0) && !outcome.focused_in_overlay;
        if vetoed {
            self.soft_memory_target = None;
            outcome.target = None;
            if self.is_perched() && !self.is_interaction_locked(now) {
                let same_win = self
                    .active_target
                    .as_ref()
                    .and_then(|t| t.composer)
                    .zip(outcome.window_id)
                    .is_none_or(|(c, wid)| c.window_id == wid);
                if same_win {
                    record(PerchProbeVerdict::Vetoed, None);
                    self.release_to_home();
                    return;
                }
            }
        }

        // 2) Computer Use / 合成事件流活跃期礼让门控：冻结现有贴墙不跨窗乱跳，未贴墙时拒绝被动唤醒
        if self.is_agent_yielding(now) {
            record(PerchProbeVerdict::AgentYielding, None);
            if self.is_perched() {
                self.target_lost_since = None;
            }
            return;
        }
        let had_target_before_gating = outcome.target.is_some();

        // 3) 置信度分层门控：High (>=70) 全通；GrayZone (45..=69) 仅在真实交互或已贴墙同窗时放行，冷观察静默丢弃
        if let Some(score) = confidence_score {
            if score < 45 {
                outcome.target = None;
            } else if score < 70 {
                let allow_gray = self.is_perched()
                    || key_pressed
                    || click.is_some()
                    || outcome
                        .target
                        .as_ref()
                        .and_then(|t| t.composer)
                        .zip(self.observed_composer)
                        .is_some_and(|(cur, old)| cur.grew_above(old));
                if !allow_gray {
                    outcome.target = None;
                }
            }
        }

        // 4) 软目标记忆写入与 React / ProseMirror / Lexical 输入框重挂载瞬态掉帧桥接
        if let Some(ref target) = outcome.target {
            if target.source == "input_box" && confidence_score.unwrap_or(80) >= 65 {
                let wid = target
                    .composer
                    .map(|c| c.window_id)
                    .or(outcome.window_id)
                    .unwrap_or(0);
                self.soft_memory_target = Some((target.clone(), wid, now));
            }
        } else if !outcome.focused_in_overlay && confidence_score != Some(0) {
            let typing_recently = key_pressed
                || self.last_key_pressed_at.is_some_and(|kt| {
                    now.saturating_duration_since(kt) <= SOFT_MEMORY_RECENT_KEY_WINDOW
                });
            if typing_recently {
                if let Some((mem_target, mem_wid, saved_at)) = self.soft_memory_target.as_ref() {
                    let fresh = now.saturating_duration_since(*saved_at) <= SOFT_TARGET_MEMORY_TTL;
                    let wid_ok = outcome
                        .window_id
                        .is_none_or(|w| mem_wid == &0 || w == *mem_wid);
                    if fresh && wid_ok {
                        outcome.target = Some(mem_target.clone());
                    }
                }
            }
        }

        // 5) 故障路径归类：识别层（无窗口/无候选/低置信/否决/浮层）与定位层（PlacementRejected）严格分开。
        let verdict = if outcome.target.is_some() {
            PerchProbeVerdict::Acquired
        } else if vetoed {
            PerchProbeVerdict::Vetoed
        } else if outcome.focused_in_overlay {
            PerchProbeVerdict::InOverlay
        } else if outcome.placement_rejected {
            PerchProbeVerdict::PlacementRejected
        } else if had_target_before_gating {
            PerchProbeVerdict::LowConfidence
        } else if outcome.window_id.is_none() {
            PerchProbeVerdict::NoForegroundWindow
        } else if diag_relevant && !accessibility_trusted() {
            PerchProbeVerdict::NotTrusted
        } else {
            PerchProbeVerdict::NoInputRecognized
        };
        record(verdict, outcome.target.as_ref());

        self.observe_probe_outcome(outcome, now, key_pressed, click);
    }

    pub(crate) fn observe_probe_outcome(
        &mut self,
        outcome: PerchProbeOutcome,
        now: Instant,
        key_pressed: bool,
        click: Option<(f64, f64)>,
    ) {
        // 防御：若轮询观测到的硬件鼠标点击本身就落在当前贴墙星奈身上，直接激活点击保护锁，绝不当作输入框失焦！
        if self.is_perched() && click.is_some_and(|pt| self.click_hits_current_perched_pet(pt)) {
            self.arm_pet_click_guard(now);
            return;
        }

        if outcome.focused_in_overlay && self.is_perched() {
            let same_window = match (
                self.active_target.as_ref().and_then(|t| t.composer),
                outcome.window_id,
            ) {
                (Some(prev_comp), Some(wid)) => prev_comp.window_id == wid,
                _ => true,
            };
            if same_window {
                self.last_engaged_at = Some(now);
                self.overlay_hold_until = Some(now + OVERLAY_POPUP_HOLD_GRACE);
                self.target_lost_since = None;
                // 若在模型菜单展开期间检测到可疑的向上跳变或降级为 window_rim，冻结当前坐标不跳动
                if let Some(ref next_target) = outcome.target {
                    if let Some(ref cur_target) = self.active_target {
                        if (cur_target.source == "input_box" && next_target.source == "window_rim")
                            || next_target.win_logical_y < cur_target.win_logical_y - 4.0
                        {
                            return;
                        }
                    }
                } else {
                    return;
                }
            }
        } else if !outcome.focused_in_overlay {
            // 仅清除模型下拉菜单临时锁；严禁触碰桌宠点击/悬停锁 (`interaction_lock_until`) 与优化框打开锁 (`optimizer_open`)！
            self.overlay_hold_until = None;
        }

        // 若正处于点击/悬停星奈或打开优化框保护期内，当外部文本光标因点击暂离输入框（target 为 None 或降级为 window_rim）时，
        // 严格冻结既有贴墙坐标，彻底切断「点击星奈 -> 宿主光标改变 -> 退回待机位」的错误耦合！
        if self.is_perched() && self.is_interaction_locked(now) {
            if outcome.target.is_none()
                || (self
                    .active_target
                    .as_ref()
                    .is_some_and(|cur| cur.source == "input_box")
                    && outcome
                        .target
                        .as_ref()
                        .is_some_and(|next| next.source == "window_rim"))
            {
                self.target_lost_since = None;
                return;
            }
        }

        // 防止已锁定在某窗口 input_box 时被同窗口的 window_rim 降级覆盖引发上下跳动
        if let (Some(cur), Some(next)) = (self.active_target.as_ref(), outcome.target.as_ref()) {
            if cur.source == "input_box"
                && next.source == "window_rim"
                && cur.app_name == next.app_name
                && cur
                    .composer
                    .zip(outcome.window_id)
                    .is_none_or(|(c, wid)| c.window_id == wid)
            {
                self.note_missing_target(now);
                return;
            }
        }

        self.observe_target(outcome.target, now, key_pressed, click);
    }

    fn observe_target(
        &mut self,
        target: Option<DetectedRimTarget>,
        now: Instant,
        key_pressed: bool,
        click: Option<(f64, f64)>,
    ) {
        let composer = target.as_ref().and_then(|target| target.composer);
        let effective_click = click.or_else(|| {
            self.active_pending_click_point(now, composer.map(|c| c.window_id))
        });
        let allow_growth_wake = !self.magic_cast_active
            && !self
                .suppress_growth_wake_until
                .is_some_and(|until| now < until);
        let click_hit = composer.is_some_and(|bounds| {
            effective_click.is_some_and(|point| {
                bounds.contains_padded(point, CLICK_BOUNDS_PAD_X, CLICK_BOUNDS_PAD_Y)
            })
        });
        let engaged = key_pressed
            || click_hit
            || composer.is_some_and(|bounds| {
                allow_growth_wake
                    && self
                        .observed_composer
                        .is_some_and(|old| bounds.grew_above(old))
            });
        // Keep the last bounds after an idle return so a later question can wake her.
        if composer.is_some() || !self.is_perched() {
            self.observed_composer = composer;
        }
        if engaged {
            self.last_engaged_at = Some(now);
            self.pending_click = None;
        }
        if !engaged && !self.is_perched() {
            return;
        }
        if self.hold_expired(now) {
            self.target_lost_since = None;
            if self.is_perched() {
                self.release_to_home();
            }
            return;
        }
        let Some(raw_target) = target else {
            self.note_missing_target(now);
            return;
        };
        let target = self.apply_preferred_rim_ratio(raw_target);
        self.target_lost_since = None;
        self.pending_click = None;
        let same_app = self
            .active_target
            .as_ref()
            .is_some_and(|old| old.app_name == target.app_name);
        self.start_flight_to(target.win_logical_x, target.win_logical_y, same_app);
        self.active_target = Some(target);
    }

    pub(crate) fn keyboard_engaged(&mut self, now: Instant) {
        if self
            .manual_drag_ended_at
            .is_none_or(|ended| now.saturating_duration_since(ended) >= POST_DRAG_CLICK_RESUME_GRACE)
        {
            self.manual_drag_pause_until = None;
        }
        if self.can_follow(false, now) {
            self.last_engaged_at = Some(now);
        }
    }

    pub(crate) fn expire_hold(&mut self, now: Instant) {
        if self.is_perched() && self.hold_expired(now) {
            self.release_to_home();
        }
    }

    /// AXObserver 事件唤醒或打字活跃窗 (32ms) 窄探针通道：优先走缓存句柄直读，失效时按需回退全树探测
    pub(crate) fn observe_fast_rim(
        &mut self,
        foreground: &ForegroundTarget,
        now: Instant,
        key_pressed: bool,
        ax_dirty: bool,
    ) {
        if !self.is_perched() || !self.can_follow(false, now) {
            return;
        }
        if !ax_dirty
            && self.last_fast_probe_at.is_some_and(|last| {
                now.saturating_duration_since(last) < Duration::from_millis(28)
            })
        {
            return;
        }
        self.last_fast_probe_at = Some(now);
        #[cfg(target_os = "macos")]
        {
            let cur_wid = foreground.identity().1;
            let same_win = self
                .active_target
                .as_ref()
                .and_then(|t| t.composer)
                .zip(cur_wid)
                .is_some_and(|(c, wid)| c.window_id == wid);
            if let Some(outcome) = macos_ax::probe_cached_composer_fast_path(
                foreground,
                same_win,
                self.observed_composer,
            ) {
                let score = outcome.target.as_ref().map(|_| 85u8);
                self.observe_probe_outcome_scored(outcome, score, now, key_pressed, None);
                return;
            }
            if ax_dirty {
                let (outcome, score) = macos_ax::detect_best_perch_target(
                    foreground,
                    &mut self.activated_ax_pids,
                    false,
                    same_win,
                    self.observed_composer,
                    None,
                    false,
                );
                self.observe_probe_outcome_scored(outcome, score, now, key_pressed, None);
            }
        }
        #[cfg(target_os = "windows")]
        {
            let _ = ax_dirty;
            if let Some(win) = foreground.window.as_ref() {
                let same_win = self
                    .active_target
                    .as_ref()
                    .and_then(|t| t.composer)
                    .is_some_and(|c| c.window_id == win.window_id);
                let (outcome, score) = detect_windows_uia_perch_target(
                    win,
                    same_win,
                    self.observed_composer,
                    None,
                    42,
                );
                self.observe_probe_outcome_scored(outcome, score, now, key_pressed, None);
            }
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            let _ = (foreground, key_pressed, ax_dirty);
        }
    }

    /// Called on a temporary model outside the UI lock. Keyboard acquisition,
    /// click/cold-card watching and rim tracking share one geometry traversal.
    pub(crate) fn observe_frame(
        &mut self,
        foreground: &ForegroundTarget,
        now: Instant,
        key_pressed: bool,
        batch_due: bool,
        legacy_due: bool,
        target_changed: bool,
    ) {
        if !self.can_follow(false, now) {
            self.observed_composer = None;
            self.pending_click = None;
            #[cfg(target_os = "macos")]
            {
                self.last_click_count = None;
            }
            return;
        }
        if self.is_agent_yielding(now) {
            if self.is_perched() {
                self.target_lost_since = None;
            } else if key_pressed {
                record_probe_verdict(PerchProbeVerdict::AgentYielding, None, None, true);
            }
            return;
        }
        #[cfg(target_os = "windows")]
        {
            let cur_wid = foreground.identity().1;
            let click = self.active_pending_click_point(now, cur_wid);
            let key_acquisition = key_pressed && !self.is_perched();
            let click_acquisition = click.is_some() && !self.is_perched();
            let regular_probe =
                legacy_due || (batch_due && (self.is_perched() || click.is_some() || target_changed));
            if !key_acquisition && !click_acquisition && !regular_probe {
                return;
            }
            let min_probe_gap = if click_acquisition {
                Duration::from_millis(40)
            } else {
                Duration::from_millis(200)
            };
            if !target_changed
                && !key_acquisition
                && self
                    .last_probe_at
                    .is_some_and(|last| now.saturating_duration_since(last) < min_probe_gap)
            {
                return;
            }
            self.last_probe_at = Some(now);
            if let Some(win) = foreground.window.as_ref() {
                let same_win = self
                    .active_target
                    .as_ref()
                    .and_then(|t| t.composer)
                    .is_some_and(|c| c.window_id == win.window_id);
                let (outcome, score) = detect_windows_uia_perch_target(
                    win,
                    same_win,
                    self.observed_composer,
                    click,
                    120,
                );
                self.observe_probe_outcome_scored(outcome, score, now, key_pressed, click);
            }
        }
        #[cfg(target_os = "macos")]
        {
            let cur_pid = foreground.pid();
            let cur_wid = foreground.identity().1;
            if let Some(pt) = batch_due
                .then(|| macos_ax::new_click_position(&mut self.last_click_count))
                .flatten()
            {
                if !self.has_active_pending_click(now) {
                    self.pending_click = Some(PendingClick {
                        point: pt,
                        window_id: cur_wid,
                        at: now,
                    });
                }
            }
            let click = self.active_pending_click_point(now, cur_wid);
            let key_acquisition = key_pressed && !self.is_perched();
            let click_acquisition = click.is_some() && !self.is_perched();
            let regular_probe =
                legacy_due || (batch_due && (self.is_perched() || click.is_some() || target_changed));
            if !key_acquisition && !click_acquisition && !regular_probe {
                return;
            }
            let min_probe_gap = if click_acquisition {
                Duration::from_millis(38)
            } else {
                Duration::from_millis(200)
            };
            if !target_changed
                && !key_acquisition
                && self
                    .last_probe_at
                    .is_some_and(|last| now.saturating_duration_since(last) < min_probe_gap)
            {
                return;
            }
            self.last_probe_at = Some(now);
            // 按键获取同样需要重新置位 AXManualAccessibility：Chromium 在长时间无辅助技术查询后
            // 可能自动关闭无障碍树（需按目标 Chromium 版本核对），仅点击路径置位会让纯键盘用户永远拿到空树。
            // 1.4s/PID 限频保持不变，重探阶梯的后续档位不会重复置位。
            let force_ax_wake = cur_pid.is_some_and(|pid| {
                (target_changed || click_acquisition || key_acquisition)
                    && self.last_ax_wake_at.is_none_or(|(prev_pid, at)| {
                        prev_pid != pid || now.saturating_duration_since(at) >= Duration::from_millis(1400)
                    })
            });
            if force_ax_wake {
                if let Some(pid) = cur_pid {
                    self.last_ax_wake_at = Some((pid, now));
                }
            }
            let cold_watch = !key_pressed && !self.is_perched() && click.is_none();
            let same_win = self
                .active_target
                .as_ref()
                .and_then(|t| t.composer)
                .zip(cur_wid)
                .is_some_and(|(c, wid)| c.window_id == wid);
            let (outcome, score) = macos_ax::detect_best_perch_target(
                foreground,
                &mut self.activated_ax_pids,
                cold_watch,
                same_win,
                self.observed_composer,
                click,
                force_ax_wake,
            );
            if outcome.target.is_some()
                || score == Some(0)
                || outcome.focused_in_overlay
                || batch_due
                || legacy_due
                || target_changed
                || key_acquisition
                || click_acquisition
            {
                self.observe_probe_outcome_scored(outcome, score, now, key_pressed, click);
            }
        }
    }

    pub fn step_flight(&mut self, dt_secs: f64) -> Option<(f64, f64)> {
        let (tx, ty) = self.flight_target_pos?;

        if self.spring_mode {
            let (mut cx, mut cy) = self
                .current_logical_pos
                .or(self.flight_start_pos)
                .unwrap_or((tx, ty));
            let done_x =
                step_asymmetric_rim_spring(&mut cx, &mut self.spring_vx, tx, OMEGA_RIM_X, dt_secs);
            let done_y = step_asymmetric_rim_spring(
                &mut cy,
                &mut self.spring_vy,
                ty,
                self.spring_omega_y,
                dt_secs,
            );
            if done_x && done_y {
                self.current_logical_pos = Some((tx, ty));
                self.flight_target_pos = None;
                self.spring_mode = false;
                self.spring_vx = 0.0;
                self.spring_vy = 0.0;
                return Some((tx, ty));
            }
            self.current_logical_pos = Some((cx, cy));
            return Some((cx, cy));
        }

        let (sx, sy) = self.flight_start_pos?;
        let duration = self.flight_duration_secs.max(0.08);
        self.flight_progress = (self.flight_progress + dt_secs / duration).min(1.0);
        let p = self.flight_progress;
        let ease = 1.0 - (1.0 - p).powi(3);
        let hop_arc = self.flight_arc_height * 4.0 * p * (1.0 - p);

        let nx = sx + (tx - sx) * ease;
        let ny = sy + (ty - sy) * ease + hop_arc;

        if p >= 1.0 {
            self.current_logical_pos = Some((tx, ty));
            self.flight_target_pos = None;
            Some((tx, ty))
        } else {
            self.current_logical_pos = Some((nx, ny));
            Some((nx, ny))
        }
    }

    pub(crate) fn is_flying(&self) -> bool {
        self.flight_target_pos.is_some()
    }

    /// 自由桌面空闲轻漫步水平位移步进：仅在未贴墙、未拖拽且无飞行动画时平滑更新待机 home 坐标。
    pub(crate) fn advance_home_stroll_x(&mut self, next_x: f64) -> Option<(f64, f64)> {
        if self.is_perched() || self.dragging || self.flight_target_pos.is_some() {
            return None;
        }
        let (_, cur_y) = self.current_logical_pos.or(self.home_logical_pos)?;
        self.home_logical_pos = Some((next_x, cur_y));
        self.current_logical_pos = Some((next_x, cur_y));
        Some((next_x, cur_y))
    }

    /// 自检恢复阶段 1（纯状态机门控对账与清理）：
    /// 修复 `optimizer_open` 残留、`magic_cast_active` 孤儿锁、`dragging` 悬空锁、手动拖拽冷却残留与 `AgentYielding` 假阳性礼让锁。
    pub(crate) fn heal_stuck_gates(
        &mut self,
        real_optimizer_open: bool,
        real_magic_lock_needed: bool,
        mouse_button_released: bool,
        now: Instant,
    ) -> Vec<String> {
        let mut actions = Vec::new();
        if self.optimizer_open && !real_optimizer_open {
            self.optimizer_open = false;
            actions.push("cleared_stale_optimizer_open".to_string());
        }
        if self.magic_cast_active && !real_magic_lock_needed {
            self.magic_cast_active = false;
            self.suppress_growth_wake_until = None;
            actions.push("cleared_stale_magic_lock".to_string());
        }
        if self.dragging && mouse_button_released {
            self.dragging = false;
            self.rail_sliding = false;
            actions.push("cleared_orphan_drag_flag".to_string());
        }
        if self.manual_drag_pause_until.is_some_and(|until| now < until) {
            self.manual_drag_pause_until = None;
            actions.push("cleared_manual_drag_cooldown".to_string());
        }
        if self.agent_coexistence.clear_yielding_for_self_heal(now) {
            actions.push("cleared_agent_yield_lock".to_string());
        }
        self.overlay_hold_until = None;
        self.target_lost_since = None;
        self.last_probe_at = None;
        self.last_fast_probe_at = None;
        self.last_ax_wake_at = None;
        actions
    }

    /// 桌宠伴读自检与四阶无损自愈主流程（需在 `ObservationPermit::probe` 预算内调用以保护 AX IPC 超时）：
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn diagnose_and_heal(
        &mut self,
        trigger: &str,
        auto_enable_if_paused: bool,
        companion_enabled: bool,
        pet_dormant: bool,
        real_optimizer_open: bool,
        real_magic_lock_needed: bool,
        preferred_external_pid: Option<i32>,
        now: Instant,
    ) -> PerchSelfCheckReport {
        let mut actions = Vec::new();
        let trigger_str = trigger.to_string();

        // 阶段 1：环境权限与系统安全输入锁校验
        if !accessibility_trusted() {
            return PerchSelfCheckReport {
                trigger: trigger_str,
                anomaly_code: PerchAnomalyCode::AxPermissionUntrusted,
                outcome: PerchRecoveryOutcome::BlockedByEnvironment,
                perched_after: self.is_perched(),
                target_app: None,
                target_pid: preferred_external_pid,
                target_source: None,
                actions_taken: actions,
                user_hint_zh: "未获 macOS 辅助功能权限，无法识别外部输入框；请点击「去授权」开启权限。".to_string(),
                user_hint_en: "macOS Accessibility permission is not granted; click 'Grant' to enable input detection.".to_string(),
            };
        }

        if !secure_input_clear() {
            return PerchSelfCheckReport {
                trigger: trigger_str,
                anomaly_code: PerchAnomalyCode::SecureInputLocked,
                outcome: PerchRecoveryOutcome::BlockedByEnvironment,
                perched_after: self.is_perched(),
                target_app: None,
                target_pid: preferred_external_pid,
                target_source: None,
                actions_taken: actions,
                user_hint_zh: "系统正处于「安全输入 (Secure Input)」锁定态（常见于密码框或终端聚焦），星奈已按隐私规范主动暂停探测。".to_string(),
                user_hint_en: "macOS Secure Input is active (e.g. password field or terminal focused); perching is paused for privacy.".to_string(),
            };
        }

        // 阶段 2：开关与休眠态核查
        if !self.auto_perch_enabled && auto_enable_if_paused {
            self.auto_perch_enabled = true;
            actions.push("auto_reenabled_perch".to_string());
        }
        if !companion_enabled || pet_dormant || !self.auto_perch_enabled {
            return PerchSelfCheckReport {
                trigger: trigger_str,
                anomaly_code: PerchAnomalyCode::CompanionOrPerchDisabled,
                outcome: PerchRecoveryOutcome::BlockedByEnvironment,
                perched_after: false,
                target_app: None,
                target_pid: preferred_external_pid,
                target_source: None,
                actions_taken: actions,
                user_hint_zh: "桌宠处于休眠或已关闭「跟随外部输入框」开关，开启后即可恢复伴读。".to_string(),
                user_hint_en: "Companion is dormant or 'Follow external input boxes' is turned off.".to_string(),
            };
        }

        // 阶段 3：状态机残留门控对账与清理（临时卸载设置面板锁以便完成探针重采样，采样结束后按实恢复）
        let saved_optimizer_open = self.optimizer_open;
        let gate_actions = self.heal_stuck_gates(
            false,
            real_magic_lock_needed,
            drag_button_released(),
            now,
        );
        let had_real_stuck_gate = gate_actions.iter().any(|a| {
            a != "cleared_stale_optimizer_open" || (saved_optimizer_open && !real_optimizer_open)
        });
        for act in gate_actions {
            if act == "cleared_stale_optimizer_open" && real_optimizer_open {
                continue;
            }
            actions.push(act);
        }

        // 阶段 4：目标宿主窗口定位、AX 缓存冲刷、Electron/Chromium 无障碍树重唤醒与强制重探
        let fg = ForegroundTarget::read_for_self_check(preferred_external_pid);
        let target_pid = fg.pid();
        let fg_app_name = fg.app_name().map(|s| s.to_string());

        if target_pid.is_none() {
            if real_optimizer_open {
                self.set_optimizer_open(true, now);
            }
            if let Some(cur) = self.active_target.as_ref() {
                let app = cur.app_name.clone();
                let src = cur.source.to_string();
                return PerchSelfCheckReport {
                    trigger: trigger_str,
                    anomaly_code: PerchAnomalyCode::HealthyPerched,
                    outcome: PerchRecoveryOutcome::AlreadyHealthy,
                    perched_after: true,
                    target_app: Some(app.clone()),
                    target_pid,
                    target_source: Some(src),
                    actions_taken: actions,
                    user_hint_zh: format!("伴读状态正常，当前已吸附于「{app}」输入框。"),
                    user_hint_en: format!("Perching is healthy on '{app}'."),
                };
            }
            return PerchSelfCheckReport {
                trigger: trigger_str,
                anomaly_code: PerchAnomalyCode::NoExternalWindow,
                outcome: PerchRecoveryOutcome::UnresolvedNeedsClick,
                perched_after: false,
                target_app: None,
                target_pid: None,
                target_source: None,
                actions_taken: actions,
                user_hint_zh: "当前未检测到活跃的外部应用窗口；请先点击外部聊天或编辑器输入框，星奈将自动飞往趴墙。".to_string(),
                user_hint_en: "No active external window detected; click an input box in another app to perch.".to_string(),
            };
        }

        if fg.secure_field
            || fg_app_name
                .as_deref()
                .is_some_and(is_terminal_host_app_name)
        {
            if real_optimizer_open {
                self.set_optimizer_open(true, now);
            }
            let label = fg_app_name.clone().unwrap_or_else(|| "Terminal/SecureField".to_string());
            return PerchSelfCheckReport {
                trigger: trigger_str,
                anomaly_code: PerchAnomalyCode::TargetVetoedBySafetyRule,
                outcome: PerchRecoveryOutcome::VetoedIntentionally,
                perched_after: false,
                target_app: Some(label.clone()),
                target_pid,
                target_source: None,
                actions_taken: actions,
                user_hint_zh: format!("目标「{label}」属于终端或密码安全输入区，为防误触命令与保护隐私，已按安全策略主动豁免伴读。"),
                user_hint_en: format!("Target '{label}' is a terminal or password field and is intentionally excluded for safety."),
            };
        }

        let was_perched_before = self.is_perched();
        #[cfg(target_os = "macos")]
        if let Some(pid) = target_pid {
            self.activated_ax_pids.remove(&pid);
        }
        flush_ax_caches_and_rewarm_host(target_pid);
        actions.push("flushed_ax_cache_and_rewarmed_tree".to_string());

        let click_hint = self
            .active_pending_click_point(now, fg.identity().1)
            .or_else(current_cursor_logical_position);

        let (probed_outcome, probed_score): (PerchProbeOutcome, Option<u8>) = {
            #[cfg(target_os = "macos")]
            {
                macos_ax::detect_best_perch_target(
                    &fg,
                    &mut self.activated_ax_pids,
                    false,
                    was_perched_before,
                    self.observed_composer,
                    click_hint,
                    true,
                )
            }
            #[cfg(target_os = "windows")]
            {
                if let Some(win) = fg.window.as_ref() {
                    detect_windows_uia_perch_target(
                        win,
                        was_perched_before,
                        self.observed_composer,
                        click_hint,
                        150,
                    )
                } else {
                    (PerchProbeOutcome::default(), None)
                }
            }
            #[cfg(not(any(target_os = "macos", target_os = "windows")))]
            {
                let _ = (was_perched_before, click_hint);
                (PerchProbeOutcome::default(), None)
            }
        };

        if probed_score == Some(0) {
            if real_optimizer_open {
                self.set_optimizer_open(true, now);
            }
            let label = fg_app_name.clone().unwrap_or_else(|| "ExternalApp".to_string());
            return PerchSelfCheckReport {
                trigger: trigger_str,
                anomaly_code: PerchAnomalyCode::TargetVetoedBySafetyRule,
                outcome: PerchRecoveryOutcome::VetoedIntentionally,
                perched_after: false,
                target_app: Some(label.clone()),
                target_pid,
                target_source: None,
                actions_taken: actions,
                user_hint_zh: format!("「{label}」当前焦点控件为只读区、密码框或浮层菜单，已按安全护栏跳过趴墙。"),
                user_hint_en: format!("Focused element in '{label}' is read-only, secure, or a popup menu."),
            };
        }

        if let Some(raw_target) = probed_outcome.target {
            if probed_score.unwrap_or(80) >= 45 {
                let composer = raw_target.composer;
                let target = self.apply_preferred_rim_ratio(raw_target);
                let app_label = target.app_name.clone();
                let src_label = target.source.to_string();
                let same_app = self
                    .active_target
                    .as_ref()
                    .is_some_and(|old| old.app_name == target.app_name);
                self.observed_composer = composer;
                self.last_engaged_at = Some(now);
                self.target_lost_since = None;
                self.pending_click = None;
                if let Some(comp) = composer {
                    self.soft_memory_target = Some((target.clone(), comp.window_id, now));
                }
                self.start_flight_to(target.win_logical_x, target.win_logical_y, same_app);
                self.active_target = Some(target);
                if real_optimizer_open {
                    self.set_optimizer_open(true, now);
                }
                actions.push("reacquired_composer_and_started_flight".to_string());

                let (anomaly_code, outcome, zh, en) = if had_real_stuck_gate && !was_perched_before {
                    (
                        PerchAnomalyCode::StaleStateGateCleared,
                        PerchRecoveryOutcome::Recovered,
                        format!("已清理残留状态锁并恢复伴读：已吸附至「{app_label}」输入框。"),
                        format!("Cleared stale state lock and restored perching on '{app_label}'."),
                    )
                } else if was_perched_before && !had_real_stuck_gate {
                    (
                        PerchAnomalyCode::HealthyPerched,
                        PerchRecoveryOutcome::AlreadyHealthy,
                        format!("伴读状态正常：已校准「{app_label}」输入框位置。"),
                        format!("Perching is healthy and calibrated on '{app_label}'."),
                    )
                } else {
                    (
                        PerchAnomalyCode::AxTreeColdOrStale,
                        PerchRecoveryOutcome::Recovered,
                        format!("已唤醒无障碍树并恢复伴读：星奈已飞往「{app_label}」输入框！"),
                        format!("Rewarmed accessibility tree and restored perching on '{app_label}'!"),
                    )
                };

                return PerchSelfCheckReport {
                    trigger: trigger_str,
                    anomaly_code,
                    outcome,
                    perched_after: true,
                    target_app: Some(app_label),
                    target_pid,
                    target_source: Some(src_label),
                    actions_taken: actions,
                    user_hint_zh: zh,
                    user_hint_en: en,
                };
            }
        }

        if real_optimizer_open {
            self.set_optimizer_open(true, now);
        }
        let label = fg_app_name.unwrap_or_else(|| "当前外部应用".to_string());
        PerchSelfCheckReport {
            trigger: trigger_str,
            anomaly_code: PerchAnomalyCode::NoWritableComposerFound,
            outcome: PerchRecoveryOutcome::UnresolvedNeedsClick,
            perched_after: self.is_perched(),
            target_app: Some(label.clone()),
            target_pid,
            target_source: None,
            actions_taken: actions,
            user_hint_zh: format!("已刷新「{label}」无障碍节点缓存，但当前未定位到聚焦输入框；请点击一次目标输入框即可自动趴墙。"),
            user_hint_en: format!("Refreshed accessibility cache for '{label}', but no focused editable input box was found; click the target input box once to perch."),
        }
    }
}

/// Windows 贴框锚点求解器（兼容无顶部菜单栏/无刘海屏幕与 1080p@150% = 720pt 紧凑逻辑高度）：
/// 1. 当输入框上沿距屏幕工作区顶部 `>= 142pt`（角色精灵完整可见净空 `136pt`）时，直接沿输入框上沿停靠 (`input_box`)；
/// 2. 当输入框位于屏幕极顶部（如浏览器地址栏/搜索框、微信顶部搜索栏、最大化记事本编辑区）时，
///    优先尝试左右侧缘悬停 (`side_rim`)，若全宽无侧向留白则平滑软夹紧至工作区顶部安全线，绝不断崖式放弃识别！
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
#[allow(clippy::too_many_arguments)]
pub(crate) fn resolve_windows_perch_placement(
    input_left: f64,
    input_right: f64,
    input_bottom: f64,
    grip_cx: f64,
    raw_rim_y: f64,
    win_left: f64,
    win_right: f64,
    display_top_y: f64,
) -> Option<(f64, f64, &'static str)> {
    let target_rim_y = raw_rim_y - 2.0;
    // Windows has no macOS top menu bar/notch; 142pt above grip keeps 100% of Sena's sprite on-screen.
    if target_rim_y - display_top_y >= VISIBLE_PERCH_HEADROOM + 6.0 {
        return Some((
            grip_cx - PET_RIM_ANCHOR_X,
            target_rim_y - PET_RIM_ANCHOR_Y,
            "input_box",
        ));
    }

    let side_win_y = (raw_rim_y - 36.0).max(display_top_y + 8.0);
    if win_right - input_right >= 108.0 {
        return Some((input_right - 22.0, side_win_y, "side_rim"));
    }
    if input_left - win_left >= 108.0 {
        return Some((input_left - 158.0, side_win_y, "side_rim"));
    }

    // Full-width top-docked editor (e.g. maximized Notepad) or top browser/IM search bar:
    // soft-clamp window top near work-area top so Sena perches cleanly without clipping her head.
    if input_bottom > display_top_y + 18.0 {
        let soft_win_y = (target_rim_y - PET_RIM_ANCHOR_Y).max(display_top_y - 30.0);
        return Some((grip_cx - PET_RIM_ANCHOR_X, soft_win_y, "input_box"));
    }

    None
}

#[cfg(target_os = "windows")]
fn detect_windows_uia_perch_target(
    win: &crate::windows_native::WinForegroundWindow,
    _already_perched_same_win: bool,
    prev_composer: Option<ComposerBounds>,
    recent_click_logical: Option<(f64, f64)>,
    timeout_ms: u64,
) -> (PerchProbeOutcome, Option<u8>) {
    if !may_probe() {
        return (
            PerchProbeOutcome {
                placement_rejected: false,
                target: None,
                focused_in_overlay: false,
                window_id: Some(win.window_id),
            },
            None,
        );
    }
    if is_terminal_host_app_name(&win.app_name) {
        return (
            PerchProbeOutcome {
                placement_rejected: false,
                target: None,
                focused_in_overlay: false,
                window_id: Some(win.window_id),
            },
            Some(0),
        );
    }
    let uia = crate::windows_native::query_uia_hybrid_input(
        win.pid,
        win.raw_hwnd,
        recent_click_logical,
        false,
        timeout_ms,
    );
    if uia.focused_in_overlay {
        return (
            PerchProbeOutcome {
                placement_rejected: false,
                target: None,
                focused_in_overlay: true,
                window_id: Some(win.window_id),
            },
            Some(0),
        );
    }
    if uia.is_password {
        return (
            PerchProbeOutcome {
                placement_rejected: false,
                target: None,
                focused_in_overlay: false,
                window_id: Some(win.window_id),
            },
            Some(0),
        );
    }
    if !uia.is_editable {
        return (
            PerchProbeOutcome {
                placement_rejected: false,
                target: None,
                focused_in_overlay: false,
                window_id: Some(win.window_id),
            },
            uia.confidence_score,
        );
    }
    let Some((left, top, right, bottom)) = uia.bounds_logical else {
        return (
            PerchProbeOutcome {
                placement_rejected: false,
                target: None,
                focused_in_overlay: false,
                window_id: Some(win.window_id),
            },
            None,
        );
    };
    let raw_bounds = ComposerBounds {
        window_id: win.window_id,
        left,
        right,
        top,
        bottom,
    };
    let bounds = filter_ime_candidate_top_jitter(prev_composer, raw_bounds, false);
    let (min_gx, max_gx) = compute_composer_rail_interval(bounds.left, bounds.right);
    let default_gx = (min_gx + (max_gx - min_gx) * 0.78).clamp(min_gx, max_gx);
    let Some((win_x, win_y, source)) = resolve_windows_perch_placement(
        bounds.left,
        bounds.right,
        bounds.bottom,
        default_gx,
        bounds.top,
        win.win_left,
        win.win_right,
        win.display_top_y,
    ) else {
        return (
            PerchProbeOutcome {
                placement_rejected: true,
                target: None,
                focused_in_overlay: false,
                window_id: Some(win.window_id),
            },
            None,
        );
    };

    (
        PerchProbeOutcome {
            placement_rejected: false,
            target: Some(DetectedRimTarget {
                win_logical_x: win_x,
                win_logical_y: win_y,
                app_name: win.app_name.clone(),
                source,
                composer: Some(bounds),
            }),
            focused_in_overlay: false,
            window_id: Some(win.window_id),
        },
        uia.confidence_score.or(Some(80)),
    )
}

pub fn request_macos_accessibility_prompt() -> bool {
    #[cfg(target_os = "macos")]
    {
        macos_ax::prompt_accessibility_permission()
    }
    #[cfg(target_os = "windows")]
    {
        true
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        false
    }
}

#[cfg(test)]
mod follow_tests {
    use super::*;

    fn composer(window_id: u32, top: f64, bottom: f64) -> DetectedRimTarget {
        DetectedRimTarget {
            win_logical_x: 440.0,
            win_logical_y: top - PET_RIM_ANCHOR_Y,
            app_name: "Codex".into(),
            source: "input_box",
            composer: Some(ComposerBounds {
                window_id,
                left: 200.0,
                right: 860.0,
                top,
                bottom,
            }),
        }
    }

    #[test]
    fn a_late_question_wakes_the_pet_once_after_an_idle_return() {
        let mut perch = PerchController::new();
        perch.set_home_logical_pos(1100.0, 720.0);
        let start = Instant::now();
        let input = composer(71, 840.0, 986.0);
        perch.observe_target(Some(input.clone()), start, true, None);
        let idle = start + Duration::from_secs(13);
        perch.observe_target(Some(input.clone()), idle, false, None);
        assert!(!perch.is_perched());
        perch.observe_target(Some(input), idle, false, None);
        assert!(!perch.is_perched());
        let question = composer(71, 660.0, 986.0);
        perch.observe_target(Some(question.clone()), idle, false, None);
        assert!(perch.is_perched());
        assert_eq!(perch.step_flight(0.30), Some((440.0, 482.0)));
        perch.observe_target(Some(question), idle + Duration::from_secs(13), false, None);
        assert!(!perch.is_perched());
    }

    #[test]
    fn retry_rungs_acquire_after_cold_misses_and_placement_rejection_is_reported_apart() {
        let mut perch = PerchController::new();
        perch.set_home_logical_pos(1100.0, 720.0);
        let t0 = Instant::now();
        let outcome = |target: Option<DetectedRimTarget>, placement_rejected: bool| PerchProbeOutcome {
            placement_rejected,
            target,
            focused_in_overlay: false,
            window_id: Some(71),
        };

        // Rung 0 (first key): cold Chromium tree, the window exists but no candidate yet.
        perch.observe_probe_outcome_scored(outcome(None, false), None, t0, true, None);
        assert!(!perch.is_perched());
        // Rung 1: composer recognized, but no visible rim can be solved (placement layer).
        perch.observe_probe_outcome_scored(
            outcome(None, true),
            Some(80),
            t0 + Duration::from_millis(70),
            true,
            None,
        );
        assert!(!perch.is_perched());
        // Rung 2 carries the ladder's keyboard intent without a fresh key in that tick.
        perch.observe_probe_outcome_scored(
            outcome(Some(composer(71, 840.0, 986.0)), false),
            Some(72),
            t0 + Duration::from_millis(190),
            true,
            None,
        );
        assert!(perch.is_perched());

        let snap = crate::perch_acquisition::diagnostics_snapshot();
        let count = |v: PerchProbeVerdict| {
            snap.counts
                .iter()
                .find(|c| c.verdict == v)
                .map_or(0, |c| c.count)
        };
        assert!(count(PerchProbeVerdict::PlacementRejected) >= 1);
        assert!(count(PerchProbeVerdict::Acquired) >= 1);
    }

    #[test]
    fn a_click_inside_the_composer_wakes_her_without_typing() {
        let mut perch = PerchController::new();
        let now = Instant::now();
        let input = composer(71, 840.0, 986.0);
        perch.observe_target(Some(input.clone()), now, false, Some((380.0, 500.0)));
        assert!(!perch.is_perched());
        perch.observe_target(Some(input), now, false, Some((380.0, 905.0)));
        assert!(perch.is_perched());
    }

    #[test]
    fn moving_or_switching_windows_is_not_composer_growth() {
        let mut perch = PerchController::new();
        let now = Instant::now();
        for (window, top, bottom) in [(71, 840.0, 986.0), (71, 740.0, 886.0), (97, 620.0, 886.0)] {
            perch.observe_target(Some(composer(window, top, bottom)), now, false, None);
            assert!(!perch.is_perched());
        }
    }

    #[test]
    fn raised_rim_clears_the_card_on_the_next_frame_and_follows_it_back_down() {
        let mut perch = PerchController::new();
        perch.set_home_logical_pos(300.0, 540.0);
        perch.active_target = Some(DetectedRimTarget {
            win_logical_x: 300.0,
            win_logical_y: 540.0,
            app_name: String::from("Fixture"),
            source: "input_box",
            composer: None,
        });
        perch.start_flight_to(300.0, 122.0, true);
        assert_eq!(perch.step_flight(0.0225), Some((300.0, 122.0)));
        perch.active_target.as_mut().unwrap().win_logical_y = 122.0;
        perch.start_flight_to(300.0, 540.0, true);
        let (_, y) = perch.step_flight(0.0225).unwrap();
        assert!(y > 122.0 && y < 540.0);
        assert_eq!(perch.step_flight(0.25), Some((300.0, 540.0)));
    }

    #[test]
    fn transient_focus_gap_between_inputs_glides_without_returning_home() {
        let mut perch = PerchController::new();
        perch.set_home_logical_pos(1100.0, 720.0);
        let start = Instant::now();
        let box_a = DetectedRimTarget {
            win_logical_x: 280.0,
            win_logical_y: 640.0,
            app_name: "Claude".into(),
            source: "input_box",
            composer: Some(ComposerBounds {
                window_id: 42,
                left: 140.0,
                right: 520.0,
                top: 818.0,
                bottom: 920.0,
            }),
        };
        let box_b = DetectedRimTarget {
            win_logical_x: 720.0,
            win_logical_y: 480.0,
            app_name: "Claude".into(),
            source: "input_box",
            composer: Some(ComposerBounds {
                window_id: 42,
                left: 580.0,
                right: 960.0,
                top: 658.0,
                bottom: 760.0,
            }),
        };

        perch.observe_target(Some(box_a), start, true, None);
        assert!(perch.is_perched());
        assert_eq!(perch.step_flight(0.30), Some((280.0, 640.0)));

        perch.observe_target(None, start + Duration::from_millis(90), false, None);
        assert!(perch.is_perched());
        assert_eq!(perch.flight_target_pos, None);
        perch.observe_target(None, start + Duration::from_millis(240), false, None);
        assert!(perch.is_perched());

        perch.observe_target(
            Some(box_b),
            start + Duration::from_millis(270),
            false,
            Some((700.0, 700.0)),
        );
        assert!(perch.is_perched());
        assert_eq!(perch.flight_arc_height, 0.0);
        assert_eq!(perch.flight_target_pos, Some((720.0, 480.0)));
        assert_eq!(perch.step_flight(0.25), Some((720.0, 480.0)));

        let blur_at = start + Duration::from_millis(600);
        perch.observe_target(None, blur_at, false, None);
        assert!(perch.is_perched());
        perch.observe_target(None, blur_at + Duration::from_millis(340), false, None);
        assert!(!perch.is_perched());
        assert_eq!(perch.flight_target_pos, Some((1100.0, 720.0)));
    }

    #[test]
    fn codex_model_selector_overlay_hold_prevents_vertical_bounce_and_window_rim_jump() {
        let mut perch = PerchController::new();
        perch.set_home_logical_pos(1120.0, 760.0);
        let t0 = Instant::now();
        let codex_input = composer(77, 840.0, 960.0); // expected win_logical_y = 840 - 178 = 662

        // 1. 用户在 Codex 输入框打字贴墙
        perch.observe_probe_outcome(
            PerchProbeOutcome {
                placement_rejected: false,
                target: Some(codex_input.clone()),
                focused_in_overlay: false,
                window_id: Some(77),
            },
            t0,
            true,
            None,
        );
        assert!(perch.is_perched());
        assert_eq!(perch.step_flight(0.30), Some((440.0, 662.0)));

        // 2. 用户打开 Codex 模型下拉框，耗时 1.6 秒浏览并选择模型（远超 320ms 普通焦点宽限）
        //    即便期间浮层遮挡导致 target 为 None 或出现向上偏移伪目标，Y 坐标必须严格锁死在 662.0 不跳动！
        for step_ms in [120_u64, 480, 950, 1600] {
            perch.observe_probe_outcome(
                PerchProbeOutcome {
                    placement_rejected: false,
                    target: None,
                    focused_in_overlay: true,
                    window_id: Some(77),
                },
                t0 + Duration::from_millis(step_ms),
                false,
                None,
            );
            assert!(perch.is_perched());
            assert_eq!(perch.flight_target_pos, None);
            assert_eq!(perch.current_or_home_logical_pos(), Some((440.0, 662.0)));
        }

        // 3. 即使在同一窗口内意外返回了顶部 window_rim 兜底目标，也绝不允许上跳至窗口标题栏
        let fake_window_rim = DetectedRimTarget {
            win_logical_x: 440.0,
            win_logical_y: 40.0,
            app_name: "Codex".into(),
            source: "window_rim",
            composer: None,
        };
        perch.observe_probe_outcome(
            PerchProbeOutcome {
                placement_rejected: false,
                target: Some(fake_window_rim),
                focused_in_overlay: true,
                window_id: Some(77),
            },
            t0 + Duration::from_millis(1800),
            false,
            None,
        );
        assert_eq!(perch.current_or_home_logical_pos(), Some((440.0, 662.0)));
        assert_eq!(perch.flight_target_pos, None);

        // 4. 模型选择完毕，焦点回到输入框且发生 1.4pt 的按钮文案宽度微重排 -> 死区吸收零跳动
        let mut slight_reflow = codex_input;
        slight_reflow.win_logical_y = 660.8;
        perch.observe_probe_outcome(
            PerchProbeOutcome {
                placement_rejected: false,
                target: Some(slight_reflow),
                focused_in_overlay: false,
                window_id: Some(77),
            },
            t0 + Duration::from_millis(2050),
            false,
            Some((450.0, 900.0)),
        );
        assert_eq!(perch.flight_target_pos, None);
        assert_eq!(perch.current_or_home_logical_pos(), Some((440.0, 662.0)));
    }

    #[test]
    fn clicking_perched_pet_survives_blurred_ax_probes_and_long_optimizer_sessions() {
        let mut perch = PerchController::new();
        perch.set_home_logical_pos(1120.0, 760.0);
        let t0 = Instant::now();
        let gemini_input = composer(88, 840.0, 956.0); // win_logical_x = 440.0, win_logical_y = 662.0

        perch.observe_probe_outcome(
            PerchProbeOutcome {
                placement_rejected: false,
                target: Some(gemini_input),
                focused_in_overlay: false,
                window_id: Some(88),
            },
            t0,
            true,
            None,
        );
        assert!(perch.is_perched());
        assert_eq!(perch.step_flight(0.30), Some((440.0, 662.0)));

        // 1) 模拟停手 8 秒后用户移动鼠标悬停并点击贴墙星奈，且宿主应用因点击失去输入框光标焦点
        //    （连续收到 focused_in_overlay = false 且 target = None 的探针结果，曾会清空 overlay_hold_until 并退回待机位！）
        let click_at = t0 + Duration::from_secs(8);
        perch.arm_pet_hover_guard(click_at - Duration::from_millis(40));
        perch.hold_for_optimizer_focus(click_at);

        for elapsed_ms in [224_u64, 450, 900, 1800] {
            let probe_time = click_at + Duration::from_millis(elapsed_ms);
            perch.observe_probe_outcome(
                PerchProbeOutcome {
                    placement_rejected: false,
                    target: None,
                    focused_in_overlay: false,
                    window_id: Some(88),
                },
                probe_time,
                false,
                Some((440.0 + 92.0, 662.0 + 110.0)),
            );
            perch.note_missing_target(probe_time);
            perch.expire_hold(probe_time);
            assert!(perch.is_perched());
            assert_eq!(perch.flight_target_pos, None);
            assert_eq!(perch.current_or_home_logical_pos(), Some((440.0, 662.0)));
        }

        // 2) 提示词优化窗口打开长达 45 秒（远超 12 秒空闲阈值）：星奈全程稳钉在贴墙位绝不退回右下角
        let open_at = click_at + Duration::from_millis(260);
        perch.set_optimizer_open(true, open_at);
        let long_edit_at = open_at + Duration::from_secs(45);
        perch.expire_hold(long_edit_at);
        perch.note_missing_target(long_edit_at);
        assert!(perch.is_perched());
        assert_eq!(perch.current_or_home_logical_pos(), Some((440.0, 662.0)));

        // 3) 关闭提示词优化窗口交还焦点后的 2 秒缓冲期内仍保持稳定贴墙，不发生闪烁跳回
        let close_at = long_edit_at + Duration::from_millis(100);
        perch.set_optimizer_open(false, close_at);
        perch.observe_probe_outcome(
            PerchProbeOutcome {
                placement_rejected: false,
                target: None,
                focused_in_overlay: false,
                window_id: Some(88),
            },
            close_at + Duration::from_millis(600),
            false,
            None,
        );
        assert!(perch.is_perched());
        assert_eq!(perch.current_or_home_logical_pos(), Some((440.0, 662.0)));
    }

    #[test]
    fn magic_shortcut_paste_expansion_never_wakes_home_pet_or_jumps_to_top() {
        let mut perch = PerchController::new();
        perch.set_home_logical_pos(1120.0, 760.0);
        let t0 = Instant::now();

        // 1) 用户此前在输入框输入文字后停手超过 12s，星奈已回到右下角待机位 (1120, 760)
        let short_input = composer(91, 840.0, 956.0);
        perch.observe_target(Some(short_input.clone()), t0, true, None);
        assert!(perch.is_perched());
        let idle_at = t0 + Duration::from_secs(13);
        perch.observe_target(Some(short_input), idle_at, false, None);
        assert!(!perch.is_perched());
        assert_eq!(perch.step_flight(0.30), Some((1120.0, 760.0)));

        // 2) 用户按下 Option+E 施法优化并自动粘贴长文本（框体从 top=840 增高至裁剪后 top=624）
        //    施法期间及完成后缓冲期内，星奈必须稳留原待机位 (1120, 760)，绝不因粘贴涨高而乱飞！
        let cast_at = idle_at + Duration::from_secs(1);
        perch.set_magic_cast_active(true, cast_at);
        let expanded_after_paste = composer(91, 624.0, 956.0);
        perch.observe_target(
            Some(expanded_after_paste.clone()),
            cast_at + Duration::from_secs(2),
            false,
            None,
        );
        assert!(!perch.is_perched());
        assert_eq!(perch.flight_target_pos, None);
        assert_eq!(perch.current_or_home_logical_pos(), Some((1120.0, 760.0)));

        // 3) 魔法气泡消退后的 3.5 秒抑制期内同样不被残余布局重排唤醒
        let done_at = cast_at + Duration::from_secs(10);
        perch.set_magic_cast_active(false, done_at);
        perch.observe_target(
            Some(composer(91, 600.0, 956.0)),
            done_at + Duration::from_millis(800),
            false,
            None,
        );
        assert!(!perch.is_perched());
        assert_eq!(perch.current_or_home_logical_pos(), Some((1120.0, 760.0)));
    }

    #[test]
    fn asymmetric_critically_damped_spring_glides_multiline_growth_monotonically_without_overshoot_or_snap_jump() {
        let mut perch = PerchController::new();
        perch.set_home_logical_pos(1100.0, 720.0);
        let t0 = Instant::now();

        perch.observe_target(Some(composer(55, 840.0, 960.0)), t0, true, None);
        assert_eq!(perch.step_flight(0.30), Some((440.0, 662.0)));

        perch.observe_target(
            Some(composer(55, 812.0, 960.0)),
            t0 + Duration::from_millis(32),
            true,
            None,
        );
        assert!(perch.spring_mode);
        let (_, y1) = perch.step_flight(1.0 / 120.0).expect("frame 1");
        assert!(y1 < 662.0 && y1 > 634.0, "must glide smoothly instead of 0ms jump, got {y1}");

        let vy_mid = perch.spring_vy;
        assert!(vy_mid < -100.0);
        perch.observe_target(
            Some(composer(55, 784.0, 960.0)),
            t0 + Duration::from_millis(48),
            true,
            None,
        );
        assert_eq!(perch.spring_vy, vy_mid, "live velocity must remain C1 continuous");

        let mut prev_y = y1;
        for _ in 0..24 {
            if let Some((_, ny)) = perch.step_flight(1.0 / 120.0) {
                assert!(ny <= prev_y + 1e-6, "monotonic convergence required");
                assert!(ny >= 606.0 - 1e-6, "critically damped spring must never overshoot");
                prev_y = ny;
            }
        }
        assert_eq!(perch.current_or_home_logical_pos(), Some((440.0, 606.0)));
    }

    #[test]
    fn ime_candidate_jitter_is_filtered_and_top_menubar_uses_side_rim_or_soft_clamp() {
        let base = ComposerBounds {
            window_id: 77,
            left: 300.0,
            right: 860.0,
            top: 780.0,
            bottom: 880.0,
        };
        let ime_bounce = ComposerBounds {
            top: 756.0,
            ..base
        };
        assert_eq!(
            filter_ime_candidate_top_jitter(Some(base), ime_bounce, true).top,
            780.0
        );
        assert_eq!(
            filter_ime_candidate_top_jitter(
                Some(base),
                ComposerBounds { top: 710.0, ..base },
                true
            )
            .top,
            710.0
        );

        let side = resolve_perch_rim_or_side_fallback(
            280.0, 920.0, 880.0, 720.0, 160.0, 40.0, 1280.0, 0.0, true,
        )
        .expect("side_rim fallback");
        assert_eq!(side.2, "side_rim");

        let clamped = resolve_perch_rim_or_side_fallback(
            1000.0, 1260.0, 520.0, 1140.0, 150.0, 990.0, 1270.0, 0.0, true,
        )
        .expect("top soft clamp");
        assert_eq!((clamped.1, clamped.2), (28.0, "input_box"));
    }

    #[test]
    fn pending_click_latch_survives_cold_electron_ax_wakeup_and_focus_handoff_without_keystroke() {
        let mut perch = PerchController::new();
        perch.set_home_logical_pos(1120.0, 760.0);
        let t0 = Instant::now();
        let antigravity_input = DetectedRimTarget {
            win_logical_x: 440.0,
            win_logical_y: 840.0 - PET_RIM_ANCHOR_Y,
            app_name: "Antigravity".into(),
            source: "input_box",
            composer: Some(ComposerBounds {
                window_id: 302,
                left: 220.0,
                right: 880.0,
                top: 840.0,
                bottom: 940.0,
            }),
        };

        // 1) 用户从星奈面板直接点击 Antigravity 输入框外沿胶囊内边距区 (x=206, y=852，距内框左边 14pt)，
        //    随后触发 sensing 恢复 (`reset_observation`) + Electron AXManualAccessibility 异步唤醒耗时 380ms。
        perch.note_external_click((206.0, 852.0), t0);
        perch.reset_observation();
        assert!(perch.has_active_pending_click(t0 + Duration::from_millis(50)));

        // 第 1、2 次快速重探（+45ms / +175ms）：Blink 无障碍树尚未构建完毕，返回 target = None
        for probe_ms in [45_u64, 175] {
            perch.observe_probe_outcome(
                PerchProbeOutcome {
                    placement_rejected: false,
                    target: None,
                    focused_in_overlay: false,
                    window_id: Some(302),
                },
                t0 + Duration::from_millis(probe_ms),
                false,
                None,
            );
            assert!(!perch.is_perched());
            assert!(perch.has_active_pending_click(t0 + Duration::from_millis(probe_ms)));
        }

        // 第 3 次重探（+390ms）：Electron AX 树就绪并返回输入框，无需敲击任何键盘立即唤醒贴框并清空锁存！
        perch.observe_probe_outcome(
            PerchProbeOutcome {
                placement_rejected: false,
                target: Some(antigravity_input.clone()),
                focused_in_overlay: false,
                window_id: Some(302),
            },
            t0 + Duration::from_millis(390),
            false,
            None,
        );
        assert!(perch.is_perched());
        assert!(!perch.has_active_pending_click(t0 + Duration::from_millis(390)));

        // 2) 反向验证：若用户仅点击窗口上方的聊天历史阅读区 (y=320)，即使底部输入框仍具焦点，也绝不误贴框！
        let mut perch_non_input = PerchController::new();
        perch_non_input.set_home_logical_pos(1120.0, 760.0);
        perch_non_input.note_external_click((480.0, 320.0), t0);
        perch_non_input.observe_probe_outcome(
            PerchProbeOutcome {
                placement_rejected: false,
                target: Some(antigravity_input.clone()),
                focused_in_overlay: false,
                window_id: Some(302),
            },
            t0 + Duration::from_millis(60),
            false,
            None,
        );
        assert!(!perch_non_input.is_perched());

        // 3) 拖拽放下桌宠后 >= 260ms 用户主动点击 Antigravity 输入框：立即解除拖拽冷却并精准爬到输入框横线上方！
        let mut perch_after_drag = PerchController::new();
        perch_after_drag.on_user_manual_drag(920.0, 680.0);
        let after_drop = Instant::now() + Duration::from_millis(320);
        perch_after_drag.note_external_click((480.0, 880.0), after_drop);
        assert!(perch_after_drag.can_follow(false, after_drop));
        perch_after_drag.observe_probe_outcome(
            PerchProbeOutcome {
                placement_rejected: false,
                target: Some(antigravity_input),
                focused_in_overlay: false,
                window_id: Some(302),
            },
            after_drop + Duration::from_millis(45),
            false,
            None,
        );
        assert!(perch_after_drag.is_perched());
        assert_eq!(
            perch_after_drag.step_flight(0.30),
            Some((440.0, 840.0 - PET_RIM_ANCHOR_Y))
        );
    }

    #[test]
    fn perched_rail_slide_clamps_horizontally_remembers_ratio_across_growth_and_snaps_back_without_overshoot() {
        let mut perch = PerchController::new();
        perch.set_home_logical_pos(1120.0, 760.0);
        let t0 = Instant::now();
        // 对话框区间 [200, 860] -> 有效握持滑轨 [248, 804]，对应 win_x ∈ [154, 710]，rim_win_y = 662
        perch.observe_target(Some(composer(501, 840.0, 960.0)), t0, true, None);
        assert!(perch.is_perched());
        assert_eq!(perch.step_flight(0.30), Some((440.0, 662.0)));

        // 1) 沿对话线大幅向左拖动越过左边界 (raw_win_x = 80 -> raw_gx = 174 < 248)，且带 +25pt 垂直偏移（<= 56pt 不剥离）
        let m1 = perch.on_drag_move_constrained(80.0, 662.0 + 25.0, t0 + Duration::from_millis(24));
        assert!(m1.rail_sliding);
        assert!(m1.just_started_rail);
        assert!(!m1.just_detached);
        assert!(perch.is_perched());
        assert_eq!(m1.win_x, 248.0 - PET_RIM_ANCHOR_X); // 精确钳位在左端 154.0
        assert!((m1.win_y - (662.0 + 25.0 * 0.18)).abs() < 1e-6); // 纵向 0.18 阻尼橡皮筋

        // 2) 向右滑至 25% 比例处 (gx = 248 + (804 - 248) * 0.25 = 387 -> win_x = 293) 并松手
        let m2 = perch.on_drag_move_constrained(293.0, 662.0 - 30.0, t0 + Duration::from_millis(48));
        assert!(m2.rail_sliding);
        assert_eq!(m2.win_x, 293.0);
        let rel = perch.on_drag_release_constrained(293.0, 662.0 - 30.0, t0 + Duration::from_millis(64));
        assert!(rel.snapped_to_rim);
        assert!(!perch.dragging);
        assert!(perch.is_perched());
        assert!((perch.preferred_rim_ratio_for("Codex").unwrap() - 0.25).abs() < 1e-6);

        // 松手后由 omega = 54.0 临界阻尼弹簧平滑吸回精确对话线 662.0（零超调）
        let mut prev_err = (662.0 - rel.win_y).abs();
        for _ in 0..20 {
            if let Some((sx, sy)) = perch.step_flight(1.0 / 120.0) {
                assert!((sx - 293.0).abs() < 1e-6);
                let err = (662.0 - sy).abs();
                assert!(err <= prev_err + 1e-6);
                assert!(sy <= 662.0 + 1e-6);
                prev_err = err;
            }
        }
        assert_eq!(perch.current_or_home_logical_pos(), Some((293.0, 662.0)));

        // 3) 后续用户在输入框换行使高度增长 (top: 840 -> 780) 且窗口加宽 ([200, 1060] -> 滑轨 [248, 1004])
        //    桌宠必须保持用户偏好的 25% 相对比例 (gx = 248 + 756 * 0.25 = 437 -> win_x = 343) 而非跳回默认右偏位！
        let wider_grown = DetectedRimTarget {
            win_logical_x: 680.0,
            win_logical_y: 780.0 - PET_RIM_ANCHOR_Y,
            app_name: "Codex".into(),
            source: "input_box",
            composer: Some(ComposerBounds {
                window_id: 501,
                left: 200.0,
                right: 1060.0,
                top: 780.0,
                bottom: 960.0,
            }),
        };
        perch.observe_target(Some(wider_grown), t0 + Duration::from_millis(400), true, None);
        for _ in 0..30 {
            let _ = perch.step_flight(1.0 / 60.0);
        }
        assert_eq!(perch.current_or_home_logical_pos(), Some((343.0, 780.0 - PET_RIM_ANCHOR_Y)));
    }

    #[test]
    fn perched_drag_peels_off_beyond_vertical_threshold_and_supports_magnetic_reattach_and_negative_monitors() {
        let mut perch = PerchController::new();
        perch.set_home_logical_pos(-320.0, -180.0);
        let t0 = Instant::now();
        // 左上方副屏全负坐标空间对话框：left = -920, right = -320, top = -420 (rim_win_y = -598)
        let neg_composer = DetectedRimTarget {
            win_logical_x: -560.0,
            win_logical_y: -420.0 - PET_RIM_ANCHOR_Y,
            app_name: "Claude".into(),
            source: "input_box",
            composer: Some(ComposerBounds {
                window_id: 612,
                left: -920.0,
                right: -320.0,
                top: -420.0,
                bottom: -310.0,
            }),
        };
        perch.observe_target(Some(neg_composer), t0, true, None);
        assert_eq!(perch.step_flight(0.30), Some((-560.0, -598.0)));

        // 1) 在负坐标副屏沿线滑轨移动，验证绝不被 (0, 0) 错误截断
        let slide = perch.on_drag_move_constrained(-780.0, -590.0, t0 + Duration::from_millis(16));
        assert!(slide.rail_sliding);
        assert!(slide.win_x < -600.0);

        // 2) 向上拎起超过 56pt 法向阈值 (-598 - 80 = -678) -> 触发剥离进入自由桌面态
        let peeled = perch.on_drag_move_constrained(-700.0, -678.0, t0 + Duration::from_millis(32));
        assert!(!peeled.rail_sliding);
        assert!(peeled.just_detached);
        assert!(!perch.is_perched());

        // 3) 松手前重新移回对话线 ±36pt 磁吸带内 (-598 + 22 = -576) -> 自动磁吸回贴上墙！
        let _ = perch.on_drag_move_constrained(-640.0, -576.0, t0 + Duration::from_millis(56));
        let snapped = perch.on_drag_release_constrained(-640.0, -576.0, t0 + Duration::from_millis(72));
        assert!(snapped.snapped_to_rim);
        assert!(perch.is_perched());
        for _ in 0..24 {
            let _ = perch.step_flight(1.0 / 120.0);
        }
        assert_eq!(perch.current_or_home_logical_pos().unwrap().1, -598.0);

        // 4) 再次剥离并拖到远离对话线的自由桌面位置 (-450, -220) 松手 -> 落定在桌面且不回贴
        let _ = perch.on_drag_move_constrained(-450.0, -220.0, t0 + Duration::from_millis(200));
        let free_drop = perch.on_drag_release_constrained(-450.0, -220.0, t0 + Duration::from_millis(240));
        assert!(!free_drop.snapped_to_rim);
        assert!(!perch.is_perched());
        assert_eq!(perch.current_or_home_logical_pos(), Some((-450.0, -220.0)));
    }

    #[test]
    fn windows_perch_placement_handles_150pct_dpi_search_bars_and_maximized_notepad() {
        // 1) 1080p @ 150% DPI (1280x720pt): Google/Bing search box at top = 165pt (< 206pt macOS notch limit)
        let mid_top = resolve_windows_perch_placement(
            320.0, 960.0, 212.0, 820.0, 165.0, 0.0, 1280.0, 0.0,
        )
        .expect("165pt search box should perch on input_box");
        assert_eq!(mid_top.2, "input_box");
        assert!((mid_top.1 - (163.0 - PET_RIM_ANCHOR_Y)).abs() < 1e-6);

        // 2) Maximized Notepad full-width editor (left=0, right=1280, top=72, bottom=680): soft-clamps without returning None
        let notepad = resolve_windows_perch_placement(
            0.0, 1280.0, 680.0, 960.0, 72.0, 0.0, 1280.0, 0.0,
        )
        .expect("maximized Notepad should soft-clamp instead of failing");
        assert_eq!(notepad.2, "input_box");
        assert_eq!(notepad.1, -30.0);

        // 3) Browser address bar / WeChat top search bar with side margin (right=980 in 1280pt window): uses side_rim
        let top_bar_side = resolve_windows_perch_placement(
            120.0, 980.0, 88.0, 760.0, 52.0, 0.0, 1280.0, 0.0,
        )
        .expect("top bar with right margin uses side_rim");
        assert_eq!(top_bar_side.2, "side_rim");
    }

    #[test]
    fn z_order_penetration_bypasses_virtual_cursors_and_glass_huds_while_preserving_real_popups() {
        const WS_EX_TOPMOST: u32 = 0x0000_0008;
        const WS_EX_TRANSPARENT: u32 = 0x0000_0020;
        const WS_EX_TOOLWINDOW: u32 = 0x0000_0080;
        const WS_EX_LAYERED: u32 = 0x0008_0000;
        const WS_EX_NOACTIVATE: u32 = 0x0800_0000;

        // 1) Click-through WS_EX_LAYERED | WS_EX_TRANSPARENT screen overlay -> penetrated
        assert!(is_virtual_cursor_or_overlay_window(&WindowLayerSample {
            pid: 4100,
            own_pid: 999,
            target_pid: Some(2200),
            owner_name: "ScreenOverlay",
            class_name: "Chrome_WidgetWin_1",
            win32_ex_style: WS_EX_TOPMOST | WS_EX_LAYERED | WS_EX_TRANSPARENT,
            alpha_u8: Some(255),
            macos_layer: 0,
            width: 1920.0,
            height: 1080.0,
            screen_width: 1920.0,
            screen_height: 1080.0,
        }));

        // 2) Non-click-through Computer Use / UI-TARS virtual cursor sprite (48x48 topmost noactivate) -> penetrated
        assert!(is_virtual_cursor_or_overlay_window(&WindowLayerSample {
            pid: 4200,
            own_pid: 999,
            target_pid: Some(2200),
            owner_name: "UI-TARS Helper",
            class_name: "Qt650QWindowToolSaveBits",
            win32_ex_style: WS_EX_TOPMOST | WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            alpha_u8: Some(255),
            macos_layer: 28,
            width: 48.0,
            height: 48.0,
            screen_width: 1728.0,
            screen_height: 1117.0,
        }));

        // 3) Target host app's own real window -> MUST NOT be skipped!
        assert!(!is_virtual_cursor_or_overlay_window(&WindowLayerSample {
            pid: 2200,
            own_pid: 999,
            target_pid: Some(2200),
            owner_name: "Cursor",
            class_name: "Chrome_WidgetWin_1",
            win32_ex_style: 0,
            alpha_u8: Some(255),
            macos_layer: 0,
            width: 1440.0,
            height: 900.0,
            screen_width: 1728.0,
            screen_height: 1117.0,
        }));

        // 4) Genuine opaque Spotlight / Win32 context menu (#32768) -> MUST NOT be penetrated!
        assert!(!is_virtual_cursor_or_overlay_window(&WindowLayerSample {
            pid: 510,
            own_pid: 999,
            target_pid: None,
            owner_name: "Spotlight",
            class_name: "",
            win32_ex_style: 0,
            alpha_u8: Some(255),
            macos_layer: 27,
            width: 680.0,
            height: 430.0,
            screen_width: 1728.0,
            screen_height: 1117.0,
        }));
        assert!(!is_virtual_cursor_or_overlay_window(&WindowLayerSample {
            pid: 2200,
            own_pid: 999,
            target_pid: None,
            owner_name: "explorer",
            class_name: "#32768",
            win32_ex_style: WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
            alpha_u8: Some(255),
            macos_layer: 0,
            width: 240.0,
            height: 310.0,
            screen_width: 1920.0,
            screen_height: 1080.0,
        }));
    }

    #[test]
    fn confidence_engine_enforces_hard_vetoes_and_resolves_click_vs_stale_focus_conflict() {
        // 1) Password candidate short-circuits all other candidates globally
        let pwd_sig = InputCandidateSignals {
            source_kind: CandidateSourceKind::FocusedElement,
            has_keyboard_focus: true,
            is_writable_composer: true,
            is_password: true,
            bounds_logical: Some((400.0, 500.0, 800.0, 548.0)),
            window_size_logical: (1280.0, 800.0),
            ..Default::default()
        };
        let fallback_search = InputCandidateSignals {
            source_kind: CandidateSourceKind::SubtreeFallback,
            is_writable_composer: true,
            caret: CaretSignal::TextPatternPassive,
            bounds_logical: Some((100.0, 80.0, 360.0, 120.0)),
            window_size_logical: (1280.0, 800.0),
            ..Default::default()
        };
        let (winner, veto) =
            select_best_input_candidate(vec![("pwd", pwd_sig), ("search", fallback_search)]);
        assert!(winner.is_none());
        assert_eq!(veto, Some(VetoReason::PasswordOrSecure));

        // 2) Split-pane conflict: stale focused top search bar (even with ActiveTextCaret) vs fresh physical click on bottom AI composer
        let stale_top_focus = InputCandidateSignals {
            source_kind: CandidateSourceKind::FocusedElement,
            has_keyboard_focus: true,
            is_writable_composer: true,
            caret: CaretSignal::ActiveTextCaret,
            has_active_physical_click: true,
            matches_physical_click_anchor: false,
            bounds_logical: Some((80.0, 72.0, 340.0, 110.0)),
            window_size_logical: (1440.0, 900.0),
            ..Default::default()
        };
        let clicked_chat_composer = InputCandidateSignals {
            source_kind: CandidateSourceKind::PhysicalClickPoint,
            has_keyboard_focus: false,
            is_writable_composer: true,
            caret: CaretSignal::TextPatternPassive,
            has_active_physical_click: true,
            matches_physical_click_anchor: true,
            bounds_logical: Some((420.0, 760.0, 1180.0, 848.0)),
            window_size_logical: (1440.0, 900.0),
            ..Default::default()
        };
        let (chosen, veto2) = select_best_input_candidate(vec![
            ("stale_search", stale_top_focus),
            ("chat_composer", clicked_chat_composer),
        ]);
        assert!(veto2.is_none());
        let (label, dec) = chosen.expect("click-matched composer must win");
        assert_eq!(label, "chat_composer");
        assert_eq!(dec.tier, ConfidenceTier::High);
        assert!(dec.score >= 70);

        // 3) Whole-window RootWebArea shell without caret is heavily penalized out of High tier
        let root_shell = score_input_candidate(&InputCandidateSignals {
            source_kind: CandidateSourceKind::SubtreeFallback,
            is_writable_composer: true,
            caret: CaretSignal::None,
            bounds_logical: Some((0.0, 40.0, 1420.0, 890.0)),
            window_size_logical: (1440.0, 900.0),
            ..Default::default()
        });
        assert_eq!(root_shell.tier, ConfidenceTier::Rejected);
    }

    #[test]
    fn agent_coexistence_yields_on_synthetic_burst_and_recovers_in_0ms_on_physical_input() {
        let t0 = Instant::now();
        let mut perch = PerchController::new();
        perch.set_home_logical_pos(960.0, 620.0);

        // 4 synthetic Computer Use pulses within 1.2s -> enters AgentYielding
        assert!(!perch.note_synthetic_agent_pulses(2, t0));
        assert!(perch.note_synthetic_agent_pulses(2, t0 + Duration::from_millis(180)));
        assert!(perch.is_agent_yielding(t0 + Duration::from_millis(200)));

        // While yielding, unperched probe outcomes from synthetic focus changes are ignored
        perch.observe_probe_outcome_scored(
            PerchProbeOutcome {
                placement_rejected: false,
                target: Some(composer(77, 520.0, 590.0)),
                focused_in_overlay: false,
                window_id: Some(77),
            },
            Some(92),
            t0 + Duration::from_millis(240),
            true,
            Some((520.0, 550.0)),
        );
        assert!(!perch.is_perched());

        // Real physical user input clears AgentYielding in 0ms!
        let t_phys = t0 + Duration::from_millis(300);
        perch.note_physical_user_activity(t_phys);
        assert!(!perch.is_agent_yielding(t_phys));

        perch.observe_probe_outcome_scored(
            PerchProbeOutcome {
                placement_rejected: false,
                target: Some(composer(77, 520.0, 590.0)),
                focused_in_overlay: false,
                window_id: Some(77),
            },
            Some(88),
            t_phys,
            true,
            None,
        );
        assert!(perch.is_perched());
    }

    #[test]
    fn soft_target_memory_bridges_dom_remount_dropout_and_purges_instantly_on_password_veto() {
        let t0 = Instant::now();
        let mut perch = PerchController::new();
        perch.set_home_logical_pos(960.0, 620.0);

        // 1) High-confidence input_box locks perch and populates soft_memory_target
        perch.observe_probe_outcome_scored(
            PerchProbeOutcome {
                placement_rejected: false,
                target: Some(composer(88, 600.0, 668.0)),
                focused_in_overlay: false,
                window_id: Some(88),
            },
            Some(86),
            t0,
            true,
            None,
        );
        assert!(perch.is_perched());
        assert!(perch.has_soft_target_memory(t0));

        // 2) Simulated React/ProseMirror DOM remount returns None for 500ms (> 320ms FOCUS_HANDOFF_GRACE)
        //    while user is actively typing -> soft_memory_target bridges smoothly without dropping!
        let t_drop1 = t0 + Duration::from_millis(220);
        perch.observe_probe_outcome_scored(
            PerchProbeOutcome {
                placement_rejected: false,
                target: None,
                focused_in_overlay: false,
                window_id: Some(88),
            },
            None,
            t_drop1,
            true,
            None,
        );
        let t_drop2 = t0 + Duration::from_millis(620);
        perch.observe_probe_outcome_scored(
            PerchProbeOutcome {
                placement_rejected: false,
                target: None,
                focused_in_overlay: false,
                window_id: Some(88),
            },
            None,
            t_drop2,
            false,
            None,
        );
        assert!(
            perch.is_perched(),
            "soft target memory must bridge transient DOM remount while typing"
        );

        // 3) User tabs into a password field (score == Some(0)) -> purges soft memory and retreats immediately!
        let t_pwd = t0 + Duration::from_millis(700);
        perch.observe_probe_outcome_scored(
            PerchProbeOutcome {
                placement_rejected: false,
                target: None,
                focused_in_overlay: false,
                window_id: Some(88),
            },
            Some(0),
            t_pwd,
            true,
            None,
        );
        assert!(!perch.has_soft_target_memory(t_pwd));
        assert!(!perch.is_perched(), "password veto must release perch immediately");
    }

    #[test]
    fn click_miss_watchdog_enforces_two_misses_in_window_and_exponential_backoff() {
        let mut wd = ClickMissWatchdog::default();
        let t0 = Instant::now();

        // 非伴读宿主且无敲键：不记入连续未命中，防止桌面/访达普通点击误触发
        assert!(!wd.record_probe_exhausted_unperched(4100, false, t0));

        // 同一外部 PID 12s 内第 1 次未命中：不触发
        assert!(!wd.record_probe_exhausted_unperched(4100, true, t0));
        // 第 2 次未命中（+3s < 12s）：触发第 1 次静默自愈，并进入 30s 退避期
        let t1 = t0 + Duration::from_secs(3);
        assert!(wd.record_probe_exhausted_unperched(4100, true, t1));

        // 30s 冷却期内再次连点两次：严格抑制，绝不抖动
        assert!(!wd.record_probe_exhausted_unperched(4100, true, t1 + Duration::from_secs(5)));
        assert!(!wd.record_probe_exhausted_unperched(4100, true, t1 + Duration::from_secs(8)));

        // 跨过 30s 冷却后再次 2 连未命中：触发第 2 次自愈，退避翻倍至 60s
        let t2 = t1 + Duration::from_secs(31);
        assert!(!wd.record_probe_exhausted_unperched(4100, true, t2));
        assert!(wd.record_probe_exhausted_unperched(4100, true, t2 + Duration::from_secs(2)));

        // +45s (< 60s) 仍处于二级退避冷却期
        let t_mid = t2 + Duration::from_secs(45);
        assert!(!wd.record_probe_exhausted_unperched(4100, true, t_mid));
        assert!(!wd.record_probe_exhausted_unperched(4100, true, t_mid + Duration::from_secs(1)));

        // 一旦趴墙成功，立即清空该 PID 退避惩罚
        wd.on_perched_success(Some(4100));
        let t_reset = t_mid + Duration::from_secs(2);
        assert!(!wd.record_probe_exhausted_unperched(4100, true, t_reset));
        assert!(wd.record_probe_exhausted_unperched(4100, true, t_reset + Duration::from_secs(1)));
    }

    #[test]
    fn heal_stuck_gates_clears_desynced_optimizer_drag_and_agent_yield_locks() {
        let mut perch = PerchController::new();
        perch.set_home_logical_pos(1100.0, 720.0);
        let t0 = Instant::now();

        // 模拟三类典型卡死：1) 面板已隐藏但 optimizer_open 残留为 true；2) 拖拽冷却未到期；3) AgentYielding 合成脉冲礼让锁卡死
        perch.set_optimizer_open(true, t0);
        perch.on_user_manual_drag(980.0, 660.0);
        perch.note_synthetic_agent_pulses(6, t0);
        assert!(!perch.can_follow(false, t0));
        assert!(perch.is_agent_yielding(t0));

        let actions = perch.heal_stuck_gates(false, false, true, t0);
        assert!(actions.contains(&"cleared_stale_optimizer_open".to_string()));
        assert!(actions.contains(&"cleared_manual_drag_cooldown".to_string()));
        assert!(actions.contains(&"cleared_agent_yield_lock".to_string()));
        assert!(perch.can_follow(false, t0));
        assert!(!perch.is_agent_yielding(t0));

        // 清理后立即投放外部输入框目标，应当无需重启直接恢复趴墙！
        let target = DetectedRimTarget {
            win_logical_x: 420.0,
            win_logical_y: 500.0,
            app_name: "Cursor".into(),
            source: "input_box",
            composer: Some(ComposerBounds {
                window_id: 512,
                left: 300.0,
                right: 860.0,
                top: 678.0,
                bottom: 760.0,
            }),
        };
        perch.note_external_click((460.0, 705.0), t0 + Duration::from_millis(300));
        perch.observe_probe_outcome_scored(
            PerchProbeOutcome {
                target: Some(target),
                focused_in_overlay: false,
                window_id: Some(512),
                placement_rejected: false,
            },
            Some(88),
            t0 + Duration::from_millis(320),
            false,
            Some((460.0, 705.0)),
        );
        assert!(perch.is_perched());
    }

    #[test]
    fn initial_top_of_screen_input_box_soft_clamps_instead_of_dropping_perch() {
        // 初次点击（already_perched_same_win = false）窄窗口顶部高编辑框或靠顶紧凑搜索框时，应软夹紧吸附而非返回 None
        let tall_initial = resolve_perch_rim_or_side_fallback(
            1000.0, 1260.0, 520.0, 1140.0, 150.0, 990.0, 1270.0, 0.0, false,
        )
        .expect("initial tall top editor should soft-clamp");
        assert_eq!((tall_initial.1, tall_initial.2), (28.0, "input_box"));

        let compact_top = resolve_perch_rim_or_side_fallback(
            980.0, 1250.0, 212.0, 1100.0, 172.0, 960.0, 1270.0, 0.0, false,
        )
        .expect("compact narrow-window input box at y=172pt clears 24pt menu bar");
        assert_eq!(compact_top.2, "input_box");
    }
}
