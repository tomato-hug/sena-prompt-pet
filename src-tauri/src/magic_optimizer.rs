use crate::audio_engine::SfxCue;
use crate::prompt_engine::{self, CandidateRoleItem, OptimizeRequest, OptimizeStreamChunk};
use crate::user_settings::{self, MagicOptimizeSettings, StoredUserPreferences};
use crate::window_perch::{self, FocusedEditableProbe, ForegroundTarget};
use crate::SharedAppState;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

pub const MIN_AUTO_SUGGEST_CHARS: usize = 10;
pub const MIN_MANUAL_CAST_CHARS: usize = 2;
pub const SUGGEST_AUTO_EXPIRE: Duration = Duration::from_secs(18);
pub const CONSENT_AUTO_EXPIRE: Duration = Duration::from_secs(20);
pub const UNDO_WINDOW: Duration = Duration::from_secs(8);
pub const FEEDBACK_BUBBLE_WINDOW: Duration = Duration::from_secs(6);
pub const AUTO_MUTE_COOLDOWN: Duration = Duration::from_secs(30 * 60);
pub const MAX_IGNORED_BEFORE_MUTE: u8 = 3;

static CAST_GENERATION: AtomicU64 = AtomicU64::new(1);

/// Windows 采集时刻锁定的聚焦输入控件身份锚点（纯值类型，整数逻辑像素保证 `Eq` 派生，零裸 COM 指针残留）。
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct WindowsInputAnchor {
    pub pid: i32,
    pub window_id: Option<u32>,
    /// 外层可编辑容器（`role="textbox"` / `Edit` / `Document`）的 UIA `RuntimeId`。
    pub uia_runtime_id: Option<Vec<i32>>,
    /// 采集时刻 `GetGUIThreadInfo` 的 `hwndFocus`（或控件 `NativeWindowHandle`）。
    pub focus_hwnd: Option<isize>,
    /// 外层输入框取整逻辑坐标 `(left, top, right, bottom)`，用于 8 秒撤销阶段富文本节点重挂载辅助校验。
    pub composer_bounds_pt: Option<(i32, i32, i32, i32)>,
    /// 采集阶段是否通过 UIA `ValuePattern` / `TextPattern` 成功读到文本。
    pub captured_via_uia: bool,
    /// 采集完成时刻的脱敏硬件按键计数快照，用于无 UIA 文本的自绘控件防篡改校验。
    pub keydown_seq_at_capture: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WritebackStrategy {
    /// 先走 `IUIAutomationValuePattern::SetValue`，并实时回读校验控件值是否生效。
    UiaSetValueWithVerify,
    /// 跳过 `SetValue`，直接走事务型剪贴板写入 + `Ctrl+A` / `Ctrl+V` + 延迟无损还原。
    SimulatedPaste,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WritebackMethod {
    UiaValuePattern,
    SimulatedPaste,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WritebackFallbackReason {
    FocusDrifted,
    DraftModified,
    UnsafeTargetVetoed,
    ModifierStillHeld,
    SimulatedInputBlocked,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VerifiedWritebackOutcome {
    WrittenInPlace(WritebackMethod),
    FallbackClipboardOnly(WritebackFallbackReason),
    ClipboardWriteFailed,
}

/// 写回分流判定器：决定目标控件应走 `SimulatedPaste`（剪贴板 + `Ctrl+V`）还是 `UiaSetValueWithVerify`。
///
/// ### 判定依据（Decision Basis）
/// 1. **自维护草稿状态宿主白名单（`PASTE_REQUIRED_PROCESS_PREFIXES`）**：
///    `WorkBuddy`（5.12.3 及同系 Chromium/CEF 富文本宿主）在 UIA 层暴露了可写的 `ValuePattern`，
///    但 `ValuePattern::SetValue` 仅由 Blink 直接改写 DOM 文本节点，不派发编辑器依赖的
///    `ClipboardEvent('paste')` / `InputEvent('insertFromPaste')` 事务，导致内部会话 Draft Store
///    与发送按钮可用性停留在旧草稿。对此类宿主必须直接跳过 `SetValue` 走模拟粘贴，且**不能**依赖
///    `SetValue` 后 UIA 回读判等（因 DOM 已被改写，UIA 回读会假阳性返回新文本）。
/// 2. **无 `ValuePattern` 的可编辑富文本/原生文档控件**：
///    如 Windows 11 记事本 `RichEditD2DPT` 或仅暴露 `TextPattern` 的 `contenteditable` 容器，
///    本身不支持 `ValuePattern::SetValue`，直接路由至模拟粘贴实现原位写回。
///
/// ### 失效边界（Failure Boundaries）
/// - **新增未知双源草稿应用**：若未来某新桌面应用未列入 `PASTE_REQUIRED_PROCESS_PREFIXES`，且同样暴露了
///   不联动内部 Store 的可写 `ValuePattern`，`SetValue` 实时回读无法识破其内部 Store 滞后，需将其进程名
///   前缀补充至白名单（或识别其特定编辑器 DOM `ClassName` 特征）。
/// - **自定义覆盖 `Ctrl+A` / `Ctrl+V` 快捷键的宿主**：模拟粘贴依赖宿主输入框遵循 Windows 标准全选与粘贴热键；
///   终端模拟器已由上游 `is_terminal_host_app_name` 严格豁免，绝不进入本函数。
/// - **高完整性（管理员）目标窗口（UIPI 边界）**：当目标进程以管理员运行而本应用为普通权限时，`SendInput`
///   会被内核 UIPI 拦截，此时执行器会自动检测 `SendInput` 返回值并降级至 `clipboard_fallback`（仅复制不丢字）。
pub fn resolve_writeback_strategy(
    process_stem: &str,
    element_class: &str,
    has_writable_value_pattern: bool,
) -> WritebackStrategy {
    if requires_paste_writeback(process_stem, element_class) || !has_writable_value_pattern {
        WritebackStrategy::SimulatedPaste
    } else {
        WritebackStrategy::UiaSetValueWithVerify
    }
}

pub fn requires_paste_writeback(process_stem: &str, element_class: &str) -> bool {
    let stem = process_stem
        .trim()
        .trim_end_matches(".exe")
        .trim_end_matches(".EXE")
        .to_ascii_lowercase();
    const PASTE_REQUIRED_PROCESS_PREFIXES: &[&str] = &["workbuddy"];
    if !stem.is_empty()
        && PASTE_REQUIRED_PROCESS_PREFIXES
            .iter()
            .any(|prefix| stem == *prefix || stem.starts_with(prefix))
    {
        return true;
    }

    // Quill / Slate / Draft.js 等即使在宿主容器中暴露了合成 ValuePattern，直写 DOM 也会破坏其内部 Delta/Model 树
    let cls = element_class.to_ascii_lowercase();
    const PASTE_REQUIRED_EDITOR_CLASSES: &[&str] = &["ql-editor", "slate-editor", "drafteditor"];
    PASTE_REQUIRED_EDITOR_CLASSES
        .iter()
        .any(|token| cls.contains(token))
}

/// 语义化草稿一致性比对：
/// 折叠 Windows 剪贴板 / UIA TextPattern / HTML contenteditable 常见的 `\r\n` vs `\n` 换行差异、
/// `&nbsp;` (`\u{00A0}`) 空格序列化差异，以及 ProseMirror 段落末尾自动追加的尾部换行符，
/// 但严格保留正文中任何真实字符、标点或空格增删的敏感度。
pub fn drafts_semantically_equal(live: &str, expected: &str) -> bool {
    fn normalize(raw: &str) -> String {
        let mut out = String::with_capacity(raw.len());
        let mut chars = raw.chars().peekable();
        while let Some(ch) = chars.next() {
            match ch {
                '\r' => {
                    if chars.peek() == Some(&'\n') {
                        let _ = chars.next();
                    }
                    out.push('\n');
                }
                '\u{00A0}' => out.push(' '),
                other => out.push(other),
            }
        }
        out.trim_end_matches('\n').to_string()
    }
    normalize(live) == normalize(expected)
}

/// 焦点控件身份一致性校验：
/// 1. 优先精确比对可编辑容器的 UIA `RuntimeId`；
/// 2. 在 8 秒撤销场景（`allow_remount_bounds_fallback = true`）下，若富文本编辑器因前次粘贴重挂载了节点导致
///    `RuntimeId` 刷新，则要求 `focus_hwnd` 严格一致且新旧输入框位于同一水平列（重叠率 >= 75%，垂直偏移 <= 160pt），
///    既兼容粘贴后 DOM 重挂载，又严密阻断同窗口切换至顶部搜索栏或侧边会话框。
pub fn anchor_matches_live_target(
    anchor: &WindowsInputAnchor,
    live_pid: i32,
    live_window_id: Option<u32>,
    live_runtime_id: Option<&[i32]>,
    live_focus_hwnd: Option<isize>,
    live_bounds_pt: Option<(i32, i32, i32, i32)>,
    allow_remount_bounds_fallback: bool,
) -> bool {
    if anchor.pid <= 0 || live_pid != anchor.pid {
        return false;
    }
    if let (Some(exp_wid), Some(cur_wid)) = (anchor.window_id, live_window_id) {
        if exp_wid != cur_wid {
            return false;
        }
    }

    if let (Some(exp_rid), Some(cur_rid)) = (anchor.uia_runtime_id.as_deref(), live_runtime_id) {
        if exp_rid == cur_rid {
            return true;
        }
        if !allow_remount_bounds_fallback {
            return false;
        }
    } else if let (Some(exp_hwnd), Some(cur_hwnd)) = (anchor.focus_hwnd, live_focus_hwnd) {
        if exp_hwnd != 0 && exp_hwnd == cur_hwnd {
            return true;
        }
        if !allow_remount_bounds_fallback {
            return false;
        }
    } else if anchor.uia_runtime_id.is_none() && anchor.focus_hwnd.is_none() {
        // 兼容未携带控件细粒度锚点的降级快照（仍受顶层 pid + window_id + 实时草稿文本双重约束）
        return true;
    }

    if allow_remount_bounds_fallback {
        let hwnd_ok = match (anchor.focus_hwnd, live_focus_hwnd) {
            (Some(eh), Some(ch)) if eh != 0 && ch != 0 => eh == ch,
            _ => true,
        };
        if hwnd_ok {
            if let (Some((al, at, ar, ab)), Some((bl, bt, br, bb))) =
                (anchor.composer_bounds_pt, live_bounds_pt)
            {
                let aw = f64::from((ar - al).max(1));
                let bw = f64::from((br - bl).max(1));
                let overlap_w = f64::from((ar.min(br) - al.max(bl)).max(0));
                let overlap_ratio = overlap_w / aw.min(bw);
                let vert_delta = (at - bt).abs().min((ab - bb).abs());
                return overlap_ratio >= 0.75 && vert_delta <= 160;
            }
        }
    }
    false
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourceAnchor {
    pub pid: i32,
    pub window_id: Option<u32>,
    pub app_name: String,
    pub win_input_anchor: Option<WindowsInputAnchor>,
}

#[derive(Debug, Clone)]
pub struct OriginalTextVault {
    pub anchor: SourceAnchor,
    pub original_text: String,
    pub optimized_text: Option<String>,
    pub created_at: Instant,
}

// A review never enters the undo vault or a broadcast event. Only the optimizer
// window receives the draft pair, on an explicit click before the bubble expires.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct PromptReview {
    original: String,
    result: String,
    changes: Vec<String>,
    missing: Vec<String>,
}

fn review_changes(raw: &str, result: &str, role: &str) -> Vec<String> {
    use crate::prompt_preprocess::{audit_constraint_changes, detect_exemption_reason, ExemptReason};
    if prompt_engine::is_generative_media_role(role)
        || !matches!(detect_exemption_reason(raw), None | Some(ExemptReason::ShortClear))
    {
        return Vec::new();
    }
    audit_constraint_changes(raw, result)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MagicPhase {
    Idle,
    SuggestReady {
        anchor: SourceAnchor,
        text_hash: u64,
        shown_at: Instant,
    },
    AwaitingConsent {
        anchor: Option<SourceAnchor>,
        shown_at: Instant,
    },
    CastingMagic {
        anchor: SourceAnchor,
        role_title: String,
        generation: u64,
        started_at: Instant,
    },
    PastingBack {
        anchor: SourceAnchor,
        role_title: String,
    },
    ReviewReady {
        review: Box<PromptReview>,
        expires_at: Instant,
    },
    SuccessUndoable {
        anchor: SourceAnchor,
        role_title: String,
        expires_at: Instant,
    },
    ClipboardFallback {
        app_name: String,
        expires_at: Instant,
    },
    FailedRecover {
        reason: String,
        expires_at: Instant,
    },
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MagicStatePayload {
    pub phase: String,
    pub shortcut_label: String,
    pub target_app: Option<String>,
    pub matched_role_title: Option<String>,
    pub bubble_text: Option<String>,
    pub can_confirm_consent: bool,
    pub can_trigger_cast: bool,
    pub can_cancel: bool,
    pub can_undo: bool,
    pub can_mute_app: bool,
}

impl MagicStatePayload {
    pub fn idle(shortcut_raw: &str) -> Self {
        Self {
            phase: "idle".to_string(),
            shortcut_label: format_shortcut_display(shortcut_raw),
            target_app: None,
            matched_role_title: None,
            bubble_text: None,
            can_confirm_consent: false,
            can_trigger_cast: false,
            can_cancel: false,
            can_undo: false,
            can_mute_app: false,
        }
    }
}

pub fn format_shortcut_display(raw: &str) -> String {
    let parts: Vec<&str> = raw
        .split('+')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    if cfg!(target_os = "macos") {
        if parts.is_empty() {
            return "⌥E".to_string();
        }
        let mut out = String::new();
        for p in parts {
            match p.to_ascii_lowercase().as_str() {
                "alt" | "option" => out.push('⌥'),
                "cmd" | "command" | "super" | "meta" | "cmdorctrl" | "commandorcontrol" => {
                    out.push('⌘')
                }
                "ctrl" | "control" => out.push('⌃'),
                "shift" => out.push('⇧'),
                "space" => out.push_str("Space"),
                other => out.push_str(&other.to_ascii_uppercase()),
            }
        }
        out
    } else {
        if parts.is_empty() {
            return "Alt+E".to_string();
        }
        let formatted: Vec<String> = parts
            .into_iter()
            .map(|p| match p.to_ascii_lowercase().as_str() {
                "alt" | "option" => "Alt".to_string(),
                "cmd" | "command" | "super" | "meta" => "Win".to_string(),
                "cmdorctrl" | "commandorcontrol" | "ctrl" | "control" => "Ctrl".to_string(),
                "shift" => "Shift".to_string(),
                "space" => "Space".to_string(),
                other => other.to_ascii_uppercase(),
            })
            .collect();
        formatted.join("+")
    }
}

/// FNV-1a 64-bit 轻量内存摘要（绝不落盘任何用户原始提示词明文）
pub fn hash_window_text(pid: i32, window_id: Option<u32>, text: &str) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in pid.to_le_bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    for b in window_id.unwrap_or(0).to_le_bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    for b in text.trim().as_bytes() {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

/// D-06 高敏凭证/私钥/Token 拦截器：防止将输入框中粘贴的 API Key 或 PEM 私钥发往模型
pub fn contains_sensitive_secret(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.contains("-----BEGIN ") && trimmed.contains("PRIVATE KEY-----") {
        return true;
    }
    const SECRET_PREFIXES: &[(&str, usize)] = &[
        ("sk-", 20),
        ("ghp_", 24),
        ("github_pat_", 28),
        ("AKIA", 16),
        ("AIzaSy", 24),
        ("xoxb-", 20),
        ("xoxp-", 20),
    ];
    for token in trimmed.split(|c: char| {
        c.is_whitespace() || matches!(c, '"' | '\'' | ',' | ';' | '=' | ':' | '(' | ')' | '`')
    }) {
        for &(prefix, min_len) in SECRET_PREFIXES {
            if token.starts_with(prefix)
                && token.len() >= min_len
                && token[prefix.len()..]
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
            {
                return true;
            }
        }
    }
    false
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IdleTickOutcome {
    NoChange,
    EmitState(MagicStatePayload),
    SuggestTriggered {
        payload: MagicStatePayload,
        record_exposure: bool,
    },
    AutoMuted {
        app_name: String,
        payload: MagicStatePayload,
    },
}

pub const QUOTA_PANEL_NUDGE_COOLDOWN: Duration = Duration::from_secs(30 * 60);

pub struct MagicOptimizerController {
    pub phase: MagicPhase,
    pub vault: Option<OriginalTextVault>,
    observed_window: Option<(i32, Option<u32>)>,
    observed_text_hash: Option<u64>,
    last_edit_at: Option<Instant>,
    session_edited: bool,
    prompted_hashes: HashSet<u64>,
    ignored_streaks: HashMap<String, u8>,
    muted_apps_until: HashMap<String, Instant>,
    pub last_quota_panel_nudge_at: Option<Instant>,
}

impl Default for MagicOptimizerController {
    fn default() -> Self {
        Self::new()
    }
}

impl MagicOptimizerController {
    pub fn new() -> Self {
        Self {
            phase: MagicPhase::Idle,
            vault: None,
            observed_window: None,
            observed_text_hash: None,
            last_edit_at: None,
            session_edited: false,
            prompted_hashes: HashSet::new(),
            ignored_streaks: HashMap::new(),
            muted_apps_until: HashMap::new(),
            last_quota_panel_nudge_at: None,
        }
    }

    pub fn is_perch_lock_needed(&self) -> bool {
        !matches!(self.phase, MagicPhase::Idle)
    }

    pub fn is_bubble_interactive(&self) -> bool {
        matches!(
            self.phase,
            MagicPhase::SuggestReady { .. }
                | MagicPhase::AwaitingConsent { .. }
                | MagicPhase::ReviewReady { .. }
                | MagicPhase::SuccessUndoable { .. }
        )
    }

    // Only an active generation may advance to paste. A review is mutually
    // exclusive with pasting, clipboard fallback and undo.
    fn prepare_writeback(
        &mut self,
        generation: u64,
        role: &str,
        badge: &str,
        result: &str,
        missing: Vec<String>,
    ) -> Option<String> {
        if !matches!(self.phase, MagicPhase::CastingMagic { generation: g, .. } if g == generation) {
            return None;
        }
        let vault = self.vault.as_mut()?;
        let original = vault.original_text.clone();
        let changes = review_changes(&original, result, role);
        if !changes.is_empty() || (!missing.is_empty() && !prompt_engine::is_generative_media_role(role)) {
            self.vault = None;
            self.phase = MagicPhase::ReviewReady {
                review: Box::new(PromptReview { original, result: result.to_owned(), changes, missing }),
                expires_at: Instant::now() + Duration::from_secs(30),
            };
            return None;
        }
        vault.optimized_text = Some(result.to_owned());
        self.phase = MagicPhase::PastingBack {
            anchor: vault.anchor.clone(),
            role_title: badge.to_owned(),
        };
        Some(original)
    }

    pub fn build_payload(&self, shortcut_raw: &str, is_en: bool) -> MagicStatePayload {
        let sc = format_shortcut_display(shortcut_raw);
        match &self.phase {
            MagicPhase::Idle => MagicStatePayload::idle(shortcut_raw),
            MagicPhase::SuggestReady { anchor, .. } => MagicStatePayload {
                phase: "suggest_ready".to_string(),
                shortcut_label: sc.clone(),
                target_app: Some(anchor.app_name.clone()),
                matched_role_title: None,
                bubble_text: Some(if is_en {
                    format!("✦ Optimize prompt? Press {sc}")
                } else {
                    format!("✦ 需要帮你施法优化提示词吗？按 {sc}")
                }),
                can_confirm_consent: false,
                can_trigger_cast: true,
                can_cancel: false,
                can_undo: false,
                can_mute_app: true,
            },
            MagicPhase::AwaitingConsent { anchor, .. } => MagicStatePayload {
                phase: "awaiting_consent".to_string(),
                shortcut_label: sc.clone(),
                target_app: anchor.as_ref().map(|a| a.app_name.clone()),
                matched_role_title: None,
                bubble_text: Some(if is_en {
                    format!(
                        "✦ Privacy Confirm: Send input text to your configured LLM (zero logs)? Press {sc} again"
                    )
                } else {
                    format!(
                        "✦ 首次授权：将读取当前输入框文本发往你配置的模型优化（零日志留存），再按 {sc} 确认施法"
                    )
                }),
                can_confirm_consent: true,
                can_trigger_cast: false,
                can_cancel: true,
                can_undo: false,
                can_mute_app: false,
            },
            MagicPhase::CastingMagic {
                anchor, role_title, ..
            } => MagicStatePayload {
                phase: "casting".to_string(),
                shortcut_label: sc.clone(),
                target_app: Some(anchor.app_name.clone()),
                matched_role_title: Some(role_title.clone()),
                bubble_text: Some(if is_en {
                    format!("✦ Casting [{role_title}] magic… ({sc} to cancel)")
                } else {
                    format!("✦ 正在以「{role_title}」施法优化…（按 {sc} 取消）")
                }),
                can_confirm_consent: false,
                can_trigger_cast: false,
                can_cancel: true,
                can_undo: false,
                can_mute_app: false,
            },
            MagicPhase::PastingBack { anchor, role_title } => MagicStatePayload {
                phase: "pasting_back".to_string(),
                shortcut_label: sc,
                target_app: Some(anchor.app_name.clone()),
                matched_role_title: Some(role_title.clone()),
                bubble_text: Some(if is_en {
                    "✨ Writing optimized prompt back…".to_string()
                } else {
                    "✨ 魔法凝聚完成，正在注入原输入框…".to_string()
                }),
                can_confirm_consent: false,
                can_trigger_cast: false,
                can_cancel: false,
                can_undo: false,
                can_mute_app: false,
            },
            MagicPhase::ReviewReady { .. } => MagicStatePayload {
                phase: "review_ready".to_string(),
                shortcut_label: sc,
                target_app: None,
                matched_role_title: None,
                bubble_text: Some(if is_en {
                    "Draft kept. Tap to review changes.".to_string()
                } else {
                    "原稿已保留，点此核对改动".to_string()
                }),
                can_confirm_consent: false,
                can_trigger_cast: false,
                can_cancel: false,
                can_undo: false,
                can_mute_app: false,
            },
            MagicPhase::SuccessUndoable {
                anchor, role_title, ..
            } => MagicStatePayload {
                phase: "success_undoable".to_string(),
                shortcut_label: sc,
                target_app: Some(anchor.app_name.clone()),
                matched_role_title: Some(role_title.clone()),
                bubble_text: Some(if is_en {
                    if cfg!(target_os = "macos") {
                        "✨ Magic applied! Press ⌘Z or tap here to undo".to_string()
                    } else {
                        "✨ Magic applied! Press Ctrl+Z or tap here to undo".to_string()
                    }
                } else if cfg!(target_os = "macos") {
                    "✨ 施法完成！按 ⌘Z 或点此撤回原文".to_string()
                } else {
                    "✨ 施法完成！按 Ctrl+Z 或点此撤回原文".to_string()
                }),
                can_confirm_consent: false,
                can_trigger_cast: false,
                can_cancel: false,
                can_undo: self.vault.is_some(),
                can_mute_app: false,
            },
            MagicPhase::ClipboardFallback { app_name, .. } => MagicStatePayload {
                phase: "clipboard_fallback".to_string(),
                shortcut_label: sc,
                target_app: Some(app_name.clone()),
                matched_role_title: None,
                bubble_text: Some(if is_en {
                    if cfg!(target_os = "macos") {
                        "✨ Optimized & copied! Press ⌘V in your input box to paste".to_string()
                    } else {
                        "✨ Optimized & copied! Press Ctrl+V in your input box to paste".to_string()
                    }
                } else if cfg!(target_os = "macos") {
                    "✨ 已优化并复制！回输入框按 ⌘V 粘贴即可".to_string()
                } else {
                    "✨ 已优化并复制！回输入框按 Ctrl+V 粘贴即可".to_string()
                }),
                can_confirm_consent: false,
                can_trigger_cast: false,
                can_cancel: false,
                can_undo: self.vault.is_some(),
                can_mute_app: false,
            },
            MagicPhase::FailedRecover { reason, .. } => MagicStatePayload {
                phase: "failed_recover".to_string(),
                shortcut_label: sc,
                target_app: None,
                matched_role_title: None,
                bubble_text: Some(reason.clone()),
                can_confirm_consent: false,
                can_trigger_cast: false,
                can_cancel: false,
                can_undo: false,
                can_mute_app: false,
            },
        }
    }

    fn note_ignored_suggestion(&mut self, app_name: &str, now: Instant) -> bool {
        if app_name.is_empty() {
            return false;
        }
        let streak = self
            .ignored_streaks
            .entry(app_name.to_string())
            .and_modify(|c| *c = c.saturating_add(1))
            .or_insert(1);
        if *streak >= MAX_IGNORED_BEFORE_MUTE {
            *streak = 0;
            self.muted_apps_until
                .insert(app_name.to_string(), now + AUTO_MUTE_COOLDOWN);
            return true;
        }
        false
    }

    pub fn mute_app_for_cooldown(&mut self, app_name: &str, now: Instant) {
        if !app_name.trim().is_empty() {
            self.ignored_streaks.remove(app_name);
            self.muted_apps_until
                .insert(app_name.to_string(), now + AUTO_MUTE_COOLDOWN);
        }
        self.phase = MagicPhase::Idle;
    }

    /// 0ms 打字瞬时消退：只要检测到用户在继续敲键盘，立即收起提醒或首次确认气泡（绝不遮挡视线）
    pub fn on_fast_keystroke(
        &mut self,
        now: Instant,
        shortcut_raw: &str,
        is_en: bool,
    ) -> IdleTickOutcome {
        self.session_edited = true;
        self.last_edit_at = Some(now);
        match &self.phase {
            MagicPhase::SuggestReady { anchor, .. } => {
                let app_name = anchor.app_name.clone();
                let auto_muted = self.note_ignored_suggestion(&app_name, now);
                self.phase = MagicPhase::Idle;
                let payload = self.build_payload(shortcut_raw, is_en);
                if auto_muted {
                    IdleTickOutcome::AutoMuted { app_name, payload }
                } else {
                    IdleTickOutcome::EmitState(payload)
                }
            }
            MagicPhase::AwaitingConsent { .. } => {
                self.phase = MagicPhase::Idle;
                IdleTickOutcome::EmitState(self.build_payload(shortcut_raw, is_en))
            }
            _ => IdleTickOutcome::NoChange,
        }
    }

    /// 224ms 批处理五重门控空闲判定（100% 内存级、零剪贴板触碰、零网络请求）
    pub fn on_probe_tick(
        &mut self,
        probe: &FocusedEditableProbe,
        keystroke_idle_ms: u64,
        settings: &MagicOptimizeSettings,
        companion_enabled: bool,
        optimizer_open: bool,
        is_en: bool,
        now: Instant,
    ) -> IdleTickOutcome {
        let sc = &settings.shortcut;

        // 1) 处理限时气泡的自然过期
        match &self.phase {
            MagicPhase::CastingMagic { .. } | MagicPhase::PastingBack { .. } => {
                return IdleTickOutcome::NoChange;
            }
            MagicPhase::SuccessUndoable { expires_at, .. } => {
                if now >= *expires_at {
                    self.phase = MagicPhase::Idle;
                    return IdleTickOutcome::EmitState(self.build_payload(sc, is_en));
                }
                return IdleTickOutcome::NoChange;
            }
            MagicPhase::ReviewReady { expires_at, .. }
            | MagicPhase::ClipboardFallback { expires_at, .. }
            | MagicPhase::FailedRecover { expires_at, .. } => {
                if now >= *expires_at {
                    self.phase = MagicPhase::Idle;
                    return IdleTickOutcome::EmitState(self.build_payload(sc, is_en));
                }
                return IdleTickOutcome::NoChange;
            }
            MagicPhase::AwaitingConsent { shown_at, .. } => {
                if now.saturating_duration_since(*shown_at) >= CONSENT_AUTO_EXPIRE || optimizer_open
                {
                    self.phase = MagicPhase::Idle;
                    return IdleTickOutcome::EmitState(self.build_payload(sc, is_en));
                }
                return IdleTickOutcome::NoChange;
            }
            MagicPhase::SuggestReady {
                anchor,
                text_hash,
                shown_at,
            } => {
                let window_switched = probe.pid != Some(anchor.pid)
                    || (anchor.window_id.is_some() && probe.window_id != anchor.window_id);
                let expired = now.saturating_duration_since(*shown_at) >= SUGGEST_AUTO_EXPIRE;
                let current_hash = probe
                    .text_value
                    .as_deref()
                    .map(|t| hash_window_text(anchor.pid, anchor.window_id, t));
                let text_changed = current_hash.is_some_and(|h| h != *text_hash);

                if !settings.enabled
                    || !companion_enabled
                    || optimizer_open
                    || probe.is_secure
                    || probe.is_terminal
                    || window_switched
                    || expired
                    || text_changed
                {
                    let app_name = anchor.app_name.clone();
                    let count_ignore = expired || text_changed;
                    let auto_muted =
                        count_ignore && self.note_ignored_suggestion(&app_name, now);
                    if text_changed {
                        self.observed_text_hash = current_hash;
                        self.last_edit_at = Some(now);
                        self.session_edited = true;
                    }
                    self.phase = MagicPhase::Idle;
                    let payload = self.build_payload(sc, is_en);
                    return if auto_muted {
                        IdleTickOutcome::AutoMuted { app_name, payload }
                    } else {
                        IdleTickOutcome::EmitState(payload)
                    };
                }
                return IdleTickOutcome::NoChange;
            }
            MagicPhase::Idle => {}
        }

        if !settings.enabled || !companion_enabled || optimizer_open {
            return IdleTickOutcome::NoChange;
        }

        // 2) 五重安全与上下文门控：可编辑焦点、非密码框、非终端机
        let Some(pid) = probe.pid else {
            return IdleTickOutcome::NoChange;
        };
        if probe.is_secure || probe.is_terminal || !probe.is_editable {
            return IdleTickOutcome::NoChange;
        }

        // 检查单应用 30 分钟免打扰冷却期
        if let Some(&mute_until) = self.muted_apps_until.get(&probe.app_name) {
            if now < mute_until {
                return IdleTickOutcome::NoChange;
            }
            self.muted_apps_until.remove(&probe.app_name);
        }

        let win_key = (pid, probe.window_id);
        if self.observed_window != Some(win_key) {
            self.observed_window = Some(win_key);
            self.observed_text_hash = probe
                .text_value
                .as_deref()
                .map(|t| hash_window_text(pid, probe.window_id, t));
            self.last_edit_at = None;
            self.session_edited = false;
            return IdleTickOutcome::NoChange;
        }

        // 输入法拼音/日文候选组合未上屏期间严禁抢跑弹泡
        if probe.is_ime_composing {
            self.last_edit_at = Some(now);
            self.session_edited = true;
            return IdleTickOutcome::NoChange;
        }

        let Some(raw_text) = probe.text_value.as_deref() else {
            return IdleTickOutcome::NoChange;
        };
        let trimmed = raw_text.trim();
        let char_count = trimmed.chars().count();
        if char_count == 0 {
            self.observed_text_hash = None;
            return IdleTickOutcome::NoChange;
        }

        let cur_hash = hash_window_text(pid, probe.window_id, trimmed);
        if self.observed_text_hash != Some(cur_hash) {
            self.observed_text_hash = Some(cur_hash);
            self.last_edit_at = Some(now);
            self.session_edited = true;
            return IdleTickOutcome::NoChange;
        }

        if !self.session_edited
            || char_count < MIN_AUTO_SUGGEST_CHARS
            || self.prompted_hashes.contains(&cur_hash)
            || contains_sensitive_secret(trimmed)
        {
            return IdleTickOutcome::NoChange;
        }

        let threshold_ms = u64::from(settings.idle_threshold_secs.clamp(5, 30)) * 1_000;
        let text_stable_ms = self
            .last_edit_at
            .map(|t| now.saturating_duration_since(t).as_millis() as u64)
            .unwrap_or(0);
        let effective_idle_ms = keystroke_idle_ms.min(text_stable_ms);

        if effective_idle_ms < threshold_ms {
            return IdleTickOutcome::NoChange;
        }

        // 达成全部 5 重门控与空闲阈值：弹出星奈魔法优化气泡！
        if self.prompted_hashes.len() > 256 {
            self.prompted_hashes.clear();
        }
        self.prompted_hashes.insert(cur_hash);
        self.session_edited = false;
        let anchor = SourceAnchor {
            pid,
            window_id: probe.window_id,
            app_name: if probe.app_name.is_empty() {
                "App".to_string()
            } else {
                probe.app_name.clone()
            },
            win_input_anchor: None,
        };
        self.phase = MagicPhase::SuggestReady {
            anchor,
            text_hash: cur_hash,
            shown_at: now,
        };
        let payload = self.build_payload(sc, is_en);
        IdleTickOutcome::SuggestTriggered {
            payload,
            record_exposure: true,
        }
    }
}

struct BuiltinRoleDef {
    id: &'static str,
    zh_name: &'static str,
    en_name: &'static str,
    zh_title: &'static str,
    en_title: &'static str,
}

const BUILTIN_ROLES: &[BuiltinRoleDef] = &[
    BuiltinRoleDef {
        id: "software_architect",
        zh_name: "架构编程",
        en_name: "Software Architect",
        zh_title: "首席软件架构师与全栈工程专家",
        en_title: "Principal Software Architect & Full-Stack Engineer",
    },
    BuiltinRoleDef {
        id: "product_manager",
        zh_name: "产品需求",
        en_name: "Product Strategist",
        zh_title: "资深产品总监与交互体验专家",
        en_title: "VP of Product & UX Strategy Lead",
    },
    BuiltinRoleDef {
        id: "research_analyst",
        zh_name: "深度研究",
        en_name: "Research Analyst",
        zh_title: "首席行业研究与战略分析顾问",
        en_title: "Chief Research & Strategy Consultant",
    },
    BuiltinRoleDef {
        id: "official_document",
        zh_name: "公文撰写",
        en_name: "Official Doc",
        zh_title: "资深政务与企事业公文主笔及规范审校专家",
        en_title: "Senior Official & Executive Document Drafting Specialist",
    },
    BuiltinRoleDef {
        id: "copywriting_strategist",
        zh_name: "爆款文案",
        en_name: "Copywriting Director",
        zh_title: "资深品牌创意总监与金牌内容主编",
        en_title: "Creative Brand Director & Lead Copywriter",
    },
    BuiltinRoleDef {
        id: "image_generator",
        zh_name: "AI 生图",
        en_name: "AI Image",
        zh_title: "资深 AI 绘图提示词架构师与商业摄影指导",
        en_title: "Principal AI Image Prompt Architect & Photography Director",
    },
    BuiltinRoleDef {
        id: "video_generator",
        zh_name: "AI 生视频",
        en_name: "AI Video",
        zh_title: "首席 AI 视频生成导演与动态运镜提示词专家",
        en_title: "Chief AI Video Generation Director & Cinematography Prompt Specialist",
    },
    BuiltinRoleDef {
        id: "visual_director",
        zh_name: "视觉设计",
        en_name: "Visual Art Director",
        zh_title: "资深艺术指导与品牌视觉设计专家",
        en_title: "Senior Art Director & Brand Visual Design Specialist",
    },
    BuiltinRoleDef {
        id: "general_structurer",
        zh_name: "通用结构化",
        en_name: "Prompt Architect",
        zh_title: "资深领域顾问与结构化提示词专家",
        en_title: "Senior Domain Consultant & Prompt Architect",
    },
];

pub fn infer_smart_role_preview(raw_input: &str, is_en: bool) -> (&'static str, String) {
    let lower = raw_input.to_lowercase();
    let exclude_gen_media =
        crate::prompt_preprocess::should_exclude_generative_media_in_auto_role(raw_input);
    let id = if [
        "rust", "react", "typescript", "python", "golang", "three.js", "webgl", "shader",
        "unity", "unreal", "ue5", "godot", "bug", "代码", "代碼", "报错", "報錯", "排查",
        "编译", "編譯", "函数", "函數", "接口", "数据库", "數據庫", "架构", "架構", "重构", "重構",
        "算法", "性能", "内存", "线程", "渲染器", "卡顿", "api", "sql", "css",
    ]
    .iter()
    .any(|kw| lower.contains(kw))
    {
        "software_architect"
    } else if [
        "公文", "红头文件", "紅頭文件", "请示", "請示", "批复", "批覆", "函复", "公函",
        "通知", "通报", "通報", "会议纪要", "會議紀要", "述职", "述職", "工作报告", "工作報告",
        "工作总结", "工作總結", "整改方案", "实施方案", "實施方案", "领导讲话", "領導講話",
        "发言稿", "發言稿", "情况说明", "情況說明", "memorandum", "official document",
    ]
    .iter()
    .any(|kw| lower.contains(kw))
    {
        "official_document"
    } else if !exclude_gen_media && [
        "sora", "runway", "kling", "veo", "pika", "luma", "seedance", "hailuo", "vidu",
        "wan2", "t2v", "i2v", "text-to-video", "image-to-video", "cinematography",
        "dolly zoom", "tracking shot", "camera pan", "push-in", "pull-out", "time-lapse", "slow motion",
        "生视频", "生視頻", "文生视频", "文生視頻", "图生视频", "圖生視頻", "视频生成", "視頻生成",
        "ai视频", "ai視頻", "可灵", "可靈", "即梦视频", "即夢視頻", "海螺", "万相", "萬相",
        "运镜", "運鏡", "分镜", "分鏡", "推拉摇移", "一镜到底", "一鏡到底", "首尾帧", "首尾幀",
        "镜头推进", "鏡頭推進", "缓慢推进", "緩慢推進", "镜头拉远", "鏡頭拉遠", "跟拍",
        "环绕镜头", "環繞鏡頭", "航拍", "延时摄影", "延時攝影", "手持镜头", "手持鏡頭",
        "希区柯克变焦", "希區柯克變焦", "焦点转移", "焦點轉移", "慢镜头", "慢鏡頭", "慢动作", "慢動作",
    ]
    .iter()
    .any(|kw| lower.contains(kw))
    {
        "video_generator"
    } else if !exclude_gen_media && [
        "midjourney", "flux", "sdxl", "stable diffusion", "comfyui", "lora", "controlnet",
        "text-to-image", "txt2img", "img2img", "--ar ", "--niji", "--stylize", "--sref", "--cref",
        "negative prompt", "bokeh", "volumetric lighting", "photorealistic", "octane render",
        "85mm", "50mm", "35mm", "f/1.4", "f/1.8", "f/2.8",
        "生图", "生圖", "文生图", "文生圖", "图生图", "圖生圖", "ai绘画", "ai繪畫", "ai画图", "ai畫圖",
        "即梦", "即夢", "绘图", "繪圖", "画一张", "畫一張", "出图", "出圖", "立绘", "立繪",
        "插画", "插畫", "概念图", "概念圖", "写真", "寫真", "原画", "原畫", "壁纸", "壁紙",
        "半身像", "全身像", "肖像", "特写", "特寫", "微距", "景深", "逆光", "丁达尔", "丁達爾",
        "伦勃朗光", "倫勃朗光", "体积光", "體積光", "赛博朋克", "賽博朋克", "水墨", "厚涂", "厚塗", "胶片感", "膠片感",
    ]
    .iter()
    .any(|kw| lower.contains(kw))
    {
        "image_generator"
    } else if [
        "prd", "需求", "交互", "产品", "產品", "用户路径", "原型", "功能设计", "痛点", "埋点",
    ]
    .iter()
    .any(|kw| lower.contains(kw))
    {
        "product_manager"
    } else if [
        "小红书", "小紅書", "公众号", "公眾號", "标题", "標題", "文案", "口播", "推文", "营销", "營銷", "卖点", "賣點",
    ]
    .iter()
    .any(|kw| lower.contains(kw))
    {
        "copywriting_strategist"
    } else if [
        "figma", "logo", "海报", "海報", "视觉设计", "視覺設計", "平面设计", "平面設計", "排版", "配色", "图标", "圖標",
    ]
    .iter()
    .any(|kw| lower.contains(kw))
    {
        "visual_director"
    } else if ["调研", "調研", "对比", "對比", "分析", "报告", "可行性", "竞品", "競品", "趋势", "趨勢", "评估", "評估"]
        .iter()
        .any(|kw| lower.contains(kw))
    {
        "research_analyst"
    } else {
        "general_structurer"
    };

    let def = BUILTIN_ROLES
        .iter()
        .find(|r| r.id == id)
        .or_else(|| BUILTIN_ROLES.iter().find(|r| r.id == "general_structurer"))
        .unwrap_or(&BUILTIN_ROLES[0]);
    let name = if is_en { def.en_name } else { def.zh_name };
    (def.id, name.to_string())
}

fn missing_api_key_message(is_en: bool) -> String {
    if is_en {
        "✦ No model API key yet—click Sena and follow the prompt to add one".to_string()
    } else {
        "✦ 还没配置模型密钥：点一下星奈，按提示填好就能用".to_string()
    }
}

// The panel persists localized ExpertPersona fields. Keep reading the older
// name / roleTitle / systemPrompt shape for existing installations.
fn custom_candidate(item: &serde_json::Value, is_en: bool) -> Option<(String, CandidateRoleItem)> {
    let field = |key: &str| item[key].as_str().map(str::trim).filter(|s| !s.is_empty());
    let localized = |zh: &str, en: &str| {
        if is_en {
            field(en).or_else(|| field(zh))
        } else {
            field(zh).or_else(|| field(en))
        }
    };
    let id = field("id")?;
    if id == "auto" || BUILTIN_ROLES.iter().any(|r| r.id == id) {
        return None;
    }
    let name = localized("labelZh", "labelEn").or_else(|| field("name"));
    let title = localized("roleTitleZh", "roleTitleEn")
        .or_else(|| field("roleTitle"))
        .or(name)?;
    let spec = if let Some(rules) = field("customRules") {
        if is_en {
            format!("Assign the target AI the role of \"{title}\" and apply these domain optimization guidelines: {rules}")
        } else {
            format!("赋予目标 AI「{title}」的专业角色设定，并严格遵循以下专属优化准则重构提示词：{rules}")
        }
    } else {
        localized("roleSystemSpecZh", "roleSystemSpecEn")
            .or_else(|| field("systemPrompt"))?
            .to_owned()
    };
    Some((
        name.unwrap_or(title).to_owned(),
        CandidateRoleItem {
            id: id.to_owned(),
            title: title.to_owned(),
            spec,
        },
    ))
}

fn build_optimize_request_from_prefs(
    raw_input: String,
    prefs: &StoredUserPreferences,
    is_en: bool,
) -> Result<(OptimizeRequest, String), String> {
    let profile = &prefs.client_profile;
    let ms = &profile["modelSettings"];
    let provider = ms["providerMode"]
        .as_str()
        .or_else(|| ms["provider"].as_str())
        .unwrap_or("official_relay");

    let (api_base_url, mut api_key, model_name) = if provider == "official_relay" {
        let url = ms["relayBaseUrl"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .or(option_env!("SENA_BUILD_OFFICIAL_RELAY_URL"))
            .map(str::trim)
            .filter(|url| !url.is_empty())
            .ok_or_else(|| if is_en {
                "Set the relay gateway URL or select your own model in Settings.".to_string()
            } else {
                "请在设置中填写中转网关地址或选择自带 Key。".to_string()
            })?
            .to_string();
        let cid = prefs.install_client_id.trim().to_string();
        (url, cid, "sena-free-flash".to_string())
    } else if provider == "custom" {
        let url = ms["customBaseUrl"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("https://api.openai.com/v1")
            .to_string();
        let key = ms["customApiKey"]
            .as_str()
            .unwrap_or("")
            .trim()
            .to_string();
        let model = ms["customModelName"]
            .as_str()
            .or_else(|| ms["customModel"].as_str())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("gpt-4o-mini")
            .to_string();
        (url, key, model)
    } else {
        let key = ms["deepseekApiKey"]
            .as_str()
            .unwrap_or("")
            .trim()
            .to_string();
        let model = ms["deepseekModel"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("deepseek-flash")
            .to_string();
        ("https://api.deepseek.com".to_string(), key, model)
    };

    let lower_url = api_base_url.to_ascii_lowercase();
    if api_key.is_empty()
        && (lower_url.contains("localhost") || lower_url.contains("127.0.0.1"))
    {
        api_key = "ollama".to_string();
    }

    if api_key.is_empty() {
        return Err(missing_api_key_message(is_en));
    }

    let mut candidates: Vec<CandidateRoleItem> = BUILTIN_ROLES
        .iter()
        .map(|r| CandidateRoleItem {
            id: r.id.to_string(),
            title: (if is_en { r.en_title } else { r.zh_title }).to_string(),
            spec: prompt_engine::builtin_role_spec(r.id, is_en).to_string(),
        })
        .collect();

    let mut custom_lookup: HashMap<String, (String, String, String)> = HashMap::new();
    if let Some(arr) = profile["customPersonas"].as_array() {
        for (name, candidate) in arr.iter().filter_map(|item| custom_candidate(item, is_en)) {
            custom_lookup.insert(
                candidate.id.clone(),
                (name, candidate.title.clone(), candidate.spec.clone()),
            );
            candidates.push(candidate);
        }
    }

    let selected_role_id = prefs.magic_optimize.default_role.trim();
    let (is_auto_role, role_id_for_depth, display_role_badge, role_title, role_system_spec) =
        if selected_role_id == "auto" || selected_role_id.is_empty() {
            let (inferred_id, badge) = infer_smart_role_preview(&raw_input, is_en);
            (
                true,
                inferred_id.to_string(),
                badge,
                String::new(),
                String::new(),
            )
        } else if let Some(b) = BUILTIN_ROLES.iter().find(|r| r.id == selected_role_id) {
            (
                false,
                b.id.to_string(),
                (if is_en { b.en_name } else { b.zh_name }).to_string(),
                (if is_en { b.en_title } else { b.zh_title }).to_string(),
                prompt_engine::builtin_role_spec(b.id, is_en).to_string(),
            )
        } else if let Some((cname, ctitle, cspec)) = custom_lookup.get(selected_role_id) {
            (
                false,
                selected_role_id.to_string(),
                cname.clone(),
                ctitle.clone(),
                cspec.clone(),
            )
        } else {
            let (inferred_id, badge) = infer_smart_role_preview(&raw_input, is_en);
            (
                true,
                inferred_id.to_string(),
                badge,
                String::new(),
                String::new(),
            )
        };

    let thinking_mode = match prefs.magic_optimize.thinking_mode.as_str() {
        "direct" => "direct".to_string(),
        "deep" => "deep".to_string(),
        _ => {
            let prefers_deep = matches!(
                role_id_for_depth.as_str(),
                "software_architect" | "product_manager" | "research_analyst"
            ) && raw_input.trim().chars().count() >= 28;
            if prefers_deep {
                "deep".to_string()
            } else {
                "direct".to_string()
            }
        }
    };

    let ui_locale = if is_en {
        "en".to_string()
    } else {
        profile["locale"]
            .as_str()
            .unwrap_or("zh-CN")
            .to_string()
    };

    Ok((
        OptimizeRequest {
            raw_input,
            is_auto_role,
            role_id: role_id_for_depth,
            thinking_mode,
            triage_mode: prefs.magic_optimize.triage_mode.clone(),
            role_title,
            role_system_spec,
            candidate_roles: candidates,
            ui_locale,
            api_base_url,
            api_key,
            model_name,
            idempotency_key: Some(crate::device_anchor::generate_idempotency_key()),
            scene: Some("magic_cast".to_string()),
        },
        display_role_badge,
    ))
}

#[cfg(target_os = "macos")]
pub mod macos_tx {
    use std::ffi::{c_char, c_void, CString};
    use std::ptr;

    #[derive(Clone, Default)]
    pub struct PasteboardItemSnapshot {
        pub representations: Vec<(String, Vec<u8>)>,
    }

    #[derive(Clone, Default)]
    pub struct PasteboardSnapshot {
        pub items: Vec<PasteboardItemSnapshot>,
    }

    pub const VK_ANSI_A: u16 = 0x00;
    pub const VK_ANSI_C: u16 = 0x08;
    pub const VK_ANSI_V: u16 = 0x09;

    const MAX_SNAPSHOT_ITEMS: isize = 16;
    const MAX_SNAPSHOT_TOTAL_BYTES: usize = 12 * 1024 * 1024;
    const K_CG_EVENT_SOURCE_STATE_PRIVATE: i32 = -1;
    const K_CG_HID_EVENT_TAP: u32 = 0;
    const K_CG_EVENT_FLAG_MASK_COMMAND: u64 = 1 << 20;

    #[link(name = "AppKit", kind = "framework")]
    extern "C" {}

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceCreate(state_id: i32) -> *const c_void;
        fn CGEventCreateKeyboardEvent(
            source: *const c_void,
            virtual_key: u16,
            key_down: bool,
        ) -> *const c_void;
        fn CGEventSetFlags(event: *const c_void, flags: u64);
        fn CGEventPost(tap: u32, event: *const c_void);
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRelease(cf: *const c_void);
    }

    #[link(name = "objc", kind = "dylib")]
    extern "C" {
        fn objc_getClass(name: *const c_char) -> *const c_void;
        fn sel_registerName(name: *const c_char) -> *const c_void;
        fn objc_msgSend();
    }

    pub fn pasteboard_change_count() -> isize {
        crate::macos_native::with_autorelease_pool(|| unsafe {
            let pb_cls = objc_getClass(b"NSPasteboard\0".as_ptr().cast());
            if pb_cls.is_null() {
                return 0;
            }
            let msg_obj_0: unsafe extern "C" fn(*const c_void, *const c_void) -> *const c_void =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_int_0: unsafe extern "C" fn(*const c_void, *const c_void) -> isize =
                std::mem::transmute(objc_msgSend as *const ());
            let pb = msg_obj_0(
                pb_cls,
                sel_registerName(b"generalPasteboard\0".as_ptr().cast()),
            );
            if pb.is_null() {
                0
            } else {
                msg_int_0(pb, sel_registerName(b"changeCount\0".as_ptr().cast()))
            }
        })
    }

    pub fn read_clipboard_utf8() -> Option<String> {
        crate::macos_native::with_autorelease_pool(|| unsafe {
            let pb_cls = objc_getClass(b"NSPasteboard\0".as_ptr().cast());
            let str_cls = objc_getClass(b"NSString\0".as_ptr().cast());
            if pb_cls.is_null() || str_cls.is_null() {
                return None;
            }
            let msg_obj_0: unsafe extern "C" fn(*const c_void, *const c_void) -> *const c_void =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_str_c: unsafe extern "C" fn(
                *const c_void,
                *const c_void,
                *const c_char,
            ) -> *const c_void = std::mem::transmute(objc_msgSend as *const ());
            let msg_obj_1: unsafe extern "C" fn(
                *const c_void,
                *const c_void,
                *const c_void,
            ) -> *const c_void = std::mem::transmute(objc_msgSend as *const ());
            let msg_utf8: unsafe extern "C" fn(*const c_void, *const c_void) -> *const c_char =
                std::mem::transmute(objc_msgSend as *const ());

            let pb = msg_obj_0(
                pb_cls,
                sel_registerName(b"generalPasteboard\0".as_ptr().cast()),
            );
            if pb.is_null() {
                return None;
            }
            let ns_type = msg_str_c(
                str_cls,
                sel_registerName(b"stringWithUTF8String:\0".as_ptr().cast()),
                b"public.utf8-plain-text\0".as_ptr().cast(),
            );
            if ns_type.is_null() {
                return None;
            }
            let ns_str = msg_obj_1(
                pb,
                sel_registerName(b"stringForType:\0".as_ptr().cast()),
                ns_type,
            );
            if ns_str.is_null() {
                return None;
            }
            let c_ptr = msg_utf8(ns_str, sel_registerName(b"UTF8String\0".as_ptr().cast()));
            if c_ptr.is_null() {
                None
            } else {
                Some(std::ffi::CStr::from_ptr(c_ptr).to_string_lossy().into_owned())
            }
        })
    }

    pub fn write_clipboard_utf8_and_count(text: &str) -> Result<isize, String> {
        crate::macos_native::with_autorelease_pool(|| {
            crate::macos_native::write_clipboard_utf8(text)?;
            Ok(pasteboard_change_count())
        })
    }

    /// 备份当前系统 NSPasteboard 全量多条目/多格式快照（文本、RTF、HTML、图片等）
    pub fn snapshot_pasteboard() -> PasteboardSnapshot {
        crate::macos_native::with_autorelease_pool(|| unsafe {
            let pb_cls = objc_getClass(b"NSPasteboard\0".as_ptr().cast());
            if pb_cls.is_null() {
                return PasteboardSnapshot::default();
            }
            let msg_obj_0: unsafe extern "C" fn(*const c_void, *const c_void) -> *const c_void =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_count: unsafe extern "C" fn(*const c_void, *const c_void) -> isize =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_at: unsafe extern "C" fn(
                *const c_void,
                *const c_void,
                isize,
            ) -> *const c_void = std::mem::transmute(objc_msgSend as *const ());
            let msg_obj_1: unsafe extern "C" fn(
                *const c_void,
                *const c_void,
                *const c_void,
            ) -> *const c_void = std::mem::transmute(objc_msgSend as *const ());
            let msg_utf8: unsafe extern "C" fn(*const c_void, *const c_void) -> *const c_char =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_bytes: unsafe extern "C" fn(*const c_void, *const c_void) -> *const u8 =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_len: unsafe extern "C" fn(*const c_void, *const c_void) -> usize =
                std::mem::transmute(objc_msgSend as *const ());

            let pb = msg_obj_0(
                pb_cls,
                sel_registerName(b"generalPasteboard\0".as_ptr().cast()),
            );
            if pb.is_null() {
                return PasteboardSnapshot::default();
            }
            let items_arr = msg_obj_0(
                pb,
                sel_registerName(b"pasteboardItems\0".as_ptr().cast()),
            );
            if items_arr.is_null() {
                return PasteboardSnapshot::default();
            }

            let sel_count = sel_registerName(b"count\0".as_ptr().cast());
            let sel_at = sel_registerName(b"objectAtIndex:\0".as_ptr().cast());
            let sel_types = sel_registerName(b"types\0".as_ptr().cast());
            let sel_data = sel_registerName(b"dataForType:\0".as_ptr().cast());
            let sel_utf8 = sel_registerName(b"UTF8String\0".as_ptr().cast());
            let sel_bytes = sel_registerName(b"bytes\0".as_ptr().cast());
            let sel_length = sel_registerName(b"length\0".as_ptr().cast());

            let item_count = msg_count(items_arr, sel_count).min(MAX_SNAPSHOT_ITEMS);
            let mut total_bytes = 0usize;
            let mut out_items = Vec::new();

            for i in 0..item_count {
                let pb_item = msg_at(items_arr, sel_at, i);
                if pb_item.is_null() {
                    continue;
                }
                let types_arr = msg_obj_0(pb_item, sel_types);
                if types_arr.is_null() {
                    continue;
                }
                let t_count = msg_count(types_arr, sel_count).min(24);
                let mut reps = Vec::new();
                for ti in 0..t_count {
                    let ns_uti = msg_at(types_arr, sel_at, ti);
                    if ns_uti.is_null() {
                        continue;
                    }
                    let c_uti = msg_utf8(ns_uti, sel_utf8);
                    if c_uti.is_null() {
                        continue;
                    }
                    let uti = std::ffi::CStr::from_ptr(c_uti)
                        .to_string_lossy()
                        .into_owned();
                    let ns_data = msg_obj_1(pb_item, sel_data, ns_uti);
                    if ns_data.is_null() {
                        continue;
                    }
                    let len = msg_len(ns_data, sel_length);
                    if len == 0 || total_bytes.saturating_add(len) > MAX_SNAPSHOT_TOTAL_BYTES {
                        continue;
                    }
                    let ptr_b = msg_bytes(ns_data, sel_bytes);
                    if ptr_b.is_null() {
                        continue;
                    }
                    let slice = std::slice::from_raw_parts(ptr_b, len);
                    total_bytes += len;
                    reps.push((uti, slice.to_vec()));
                }
                if !reps.is_empty() {
                    out_items.push(PasteboardItemSnapshot {
                        representations: reps,
                    });
                }
            }

            PasteboardSnapshot { items: out_items }
        })
    }

    /// 仅当 `changeCount == expected_change_count` 时无损还原剪贴板快照（避免覆盖用户在 350ms 窗口内的新复制）
    pub fn restore_pasteboard_if_unchanged(
        snapshot: &PasteboardSnapshot,
        expected_change_count: Option<isize>,
    ) -> bool {
        crate::macos_native::with_autorelease_pool(|| unsafe {
            let pb_cls = objc_getClass(b"NSPasteboard\0".as_ptr().cast());
            let item_cls = objc_getClass(b"NSPasteboardItem\0".as_ptr().cast());
            let arr_cls = objc_getClass(b"NSMutableArray\0".as_ptr().cast());
            let str_cls = objc_getClass(b"NSString\0".as_ptr().cast());
            let data_cls = objc_getClass(b"NSData\0".as_ptr().cast());
            if pb_cls.is_null()
                || item_cls.is_null()
                || arr_cls.is_null()
                || str_cls.is_null()
                || data_cls.is_null()
            {
                return false;
            }

            let msg_obj_0: unsafe extern "C" fn(*const c_void, *const c_void) -> *const c_void =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_int_0: unsafe extern "C" fn(*const c_void, *const c_void) -> isize =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_str_c: unsafe extern "C" fn(
                *const c_void,
                *const c_void,
                *const c_char,
            ) -> *const c_void = std::mem::transmute(objc_msgSend as *const ());
            let msg_data: unsafe extern "C" fn(
                *const c_void,
                *const c_void,
                *const u8,
                usize,
            ) -> *const c_void = std::mem::transmute(objc_msgSend as *const ());
            let msg_set_data: unsafe extern "C" fn(
                *const c_void,
                *const c_void,
                *const c_void,
                *const c_void,
            ) -> bool = std::mem::transmute(objc_msgSend as *const ());
            let msg_add_obj: unsafe extern "C" fn(*const c_void, *const c_void, *const c_void) =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_write_objs: unsafe extern "C" fn(
                *const c_void,
                *const c_void,
                *const c_void,
            ) -> bool = std::mem::transmute(objc_msgSend as *const ());

            let pb = msg_obj_0(
                pb_cls,
                sel_registerName(b"generalPasteboard\0".as_ptr().cast()),
            );
            if pb.is_null() {
                return false;
            }
            if let Some(expected) = expected_change_count {
                let current = msg_int_0(pb, sel_registerName(b"changeCount\0".as_ptr().cast()));
                if current != expected {
                    return false;
                }
            }

            let _ = msg_int_0(pb, sel_registerName(b"clearContents\0".as_ptr().cast()));
            if snapshot.items.is_empty() {
                return true;
            }

            let mut_arr = msg_obj_0(arr_cls, sel_registerName(b"array\0".as_ptr().cast()));
            if mut_arr.is_null() {
                return false;
            }

            let sel_new = sel_registerName(b"new\0".as_ptr().cast());
            let sel_autorelease = sel_registerName(b"autorelease\0".as_ptr().cast());
            let sel_utf8 = sel_registerName(b"stringWithUTF8String:\0".as_ptr().cast());
            let sel_bytes = sel_registerName(b"dataWithBytes:length:\0".as_ptr().cast());
            let sel_set_data = sel_registerName(b"setData:forType:\0".as_ptr().cast());
            let sel_add = sel_registerName(b"addObject:\0".as_ptr().cast());

            for item_snap in &snapshot.items {
                let raw_item = msg_obj_0(item_cls, sel_new);
                if raw_item.is_null() {
                    continue;
                }
                let pb_item = msg_obj_0(raw_item, sel_autorelease);
                let mut has_any = false;
                for (uti, bytes) in &item_snap.representations {
                    let Ok(c_uti) = CString::new(uti.as_str()) else {
                        continue;
                    };
                    let ns_uti = msg_str_c(str_cls, sel_utf8, c_uti.as_ptr());
                    let ns_data = msg_data(data_cls, sel_bytes, bytes.as_ptr(), bytes.len());
                    if !ns_uti.is_null() && !ns_data.is_null() {
                        if msg_set_data(pb_item, sel_set_data, ns_data, ns_uti) {
                            has_any = true;
                        }
                    }
                }
                if has_any {
                    msg_add_obj(mut_arr, sel_add, pb_item);
                }
            }

            msg_write_objs(
                pb,
                sel_registerName(b"writeObjects:\0".as_ptr().cast()),
                mut_arr,
            )
        })
    }

    /// 使用独立 `kCGEventSourceStatePrivate` 发送纯净 `Cmd + Key`，彻底免疫用户手指尚未松开 `Option` 修饰键导致的串键
    pub fn post_clean_cmd_shortcut(keycode: u16) {
        unsafe {
            let src = CGEventSourceCreate(K_CG_EVENT_SOURCE_STATE_PRIVATE);
            let down = CGEventCreateKeyboardEvent(src, keycode, true);
            let up = CGEventCreateKeyboardEvent(src, keycode, false);
            if !down.is_null() {
                CGEventSetFlags(down, K_CG_EVENT_FLAG_MASK_COMMAND);
                CGEventPost(K_CG_HID_EVENT_TAP, down);
                CFRelease(down);
            }
            std::thread::sleep(std::time::Duration::from_millis(8));
            if !up.is_null() {
                CGEventSetFlags(up, K_CG_EVENT_FLAG_MASK_COMMAND);
                CGEventPost(K_CG_HID_EVENT_TAP, up);
                CFRelease(up);
            }
            if !src.is_null() {
                CFRelease(src);
            }
        }
    }

    /// 通道 B 兜底采集：当目标应用未暴露 AXValue 明文时，以事务备份方式执行 `Cmd+A -> Cmd+C` 提取并立即还原原剪贴板
    pub fn capture_input_via_clipboard_fallback() -> Option<String> {
        let backup = snapshot_pasteboard();
        let before_count = pasteboard_change_count();
        post_clean_cmd_shortcut(VK_ANSI_A);
        std::thread::sleep(std::time::Duration::from_millis(32));
        post_clean_cmd_shortcut(VK_ANSI_C);

        let mut captured: Option<String> = None;
        for _ in 0..10 {
            std::thread::sleep(std::time::Duration::from_millis(16));
            if pasteboard_change_count() != before_count {
                captured = read_clipboard_utf8();
                break;
            }
        }
        let after_copy = pasteboard_change_count();
        if after_copy != before_count {
            let _ = restore_pasteboard_if_unchanged(&backup, Some(after_copy));
        }
        let _ = ptr::null::<c_void>();
        captured.filter(|s| !s.trim().is_empty())
    }
}

pub fn emit_magic_state(app: &AppHandle) {
    let state = app.state::<SharedAppState>();
    let is_en = state.ui_locale_en.load(Ordering::Relaxed);
    let sc = state
        .user_prefs
        .lock()
        .map(|p| p.magic_optimize.shortcut.clone())
        .unwrap_or_else(|_| user_settings::DEFAULT_MAGIC_SHORTCUT.to_string());
    let (payload, need_perch_lock) = {
        let ctrl = state.magic.lock().unwrap();
        (ctrl.build_payload(&sc, is_en), ctrl.is_perch_lock_needed())
    };
    if let Ok(mut act) = state.activity.lock() {
        act.perch.set_magic_cast_active(need_perch_lock, Instant::now());
    }
    let _ = app.emit("sena://magic-state", &payload);
}

pub fn update_stats_and_persist(
    app: &AppHandle,
    mutate: impl FnOnce(&mut crate::user_settings::MagicOptimizeStats),
) {
    let state = app.state::<SharedAppState>();
    let updated = {
        let Ok(mut prefs) = state.user_prefs.lock() else {
            return;
        };
        mutate(&mut prefs.magic_optimize.stats);
        prefs.clone()
    };
    if let Ok(dir) = app.path().app_config_dir() {
        if let Ok(saved) = user_settings::save_preferences(&dir, updated) {
            state.prefs_exists_on_disk.store(true, Ordering::Release);
            let _ = app.emit("sena://user-preferences-updated", &saved);
        }
    }
}

fn show_transient_failure(app: &AppHandle, message: String) {
    let state = app.state::<SharedAppState>();
    {
        let mut ctrl = state.magic.lock().unwrap();
        ctrl.phase = MagicPhase::FailedRecover {
            reason: message,
            expires_at: Instant::now() + Duration::from_secs(5),
        };
    }
    emit_magic_state(app);
}

fn open_onboarding_window_on_main_thread(app: &AppHandle, payload: serde_json::Value) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let _ = crate::toggle_optimizer_window_internal(&handle, Some(true));
        let _ = handle.emit("sena://open-onboarding", payload);
    });
}

#[tauri::command]
pub fn open_magic_review(app: AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let state = handle.state::<SharedAppState>();
        let review = {
            let mut ctrl = state.magic.lock().unwrap();
            let MagicPhase::ReviewReady { expires_at, .. } = &ctrl.phase else { return };
            if *expires_at <= Instant::now() {
                return;
            }
            let MagicPhase::ReviewReady { review, .. } =
                std::mem::replace(&mut ctrl.phase, MagicPhase::Idle) else { return };
            review
        };
        emit_magic_state(&handle);
        if crate::toggle_optimizer_window_internal(&handle, Some(true)).is_ok() {
            let _ = handle.emit_to("optimizer", "sena://prompt-review", review.as_ref());
        }
    });
}

/// 统一处理头顶魔法气泡点击动作（首次隐私确认 / 立即施法 / 核对 / 撤回原文）
pub fn handle_magic_bubble_click(app: &AppHandle) {
    let phase_snapshot = {
        let state = app.state::<SharedAppState>();
        let phase = state.magic.lock().unwrap().phase.clone();
        phase
    };
    match phase_snapshot {
        MagicPhase::ReviewReady { .. } => open_magic_review(app.clone()),
        MagicPhase::SuggestReady { .. } | MagicPhase::AwaitingConsent { .. } => {
            trigger_magic_shortcut(app);
        }
        MagicPhase::SuccessUndoable { .. } => {
            let _ = undo_last_magic_optimization_internal(app);
        }
        _ => {}
    }
}

/// 全局快捷键 `Option+E`（或气泡点击）核心入口
pub fn trigger_magic_shortcut(app: &AppHandle) {
    let state = app.state::<SharedAppState>();

    // 1) 若正在施法中再次按下 Option+E -> 立即安全取消并保留原文不动！
    {
        let mut ctrl = state.magic.lock().unwrap();
        if matches!(ctrl.phase, MagicPhase::CastingMagic { .. }) {
            CAST_GENERATION.fetch_add(1, Ordering::AcqRel);
            ctrl.vault = None;
            ctrl.phase = MagicPhase::Idle;
            drop(ctrl);
            emit_magic_state(app);
            return;
        }
    }

    // 2) 检查首次隐私知情授权（D-06）
    let (enabled, consent_granted, was_awaiting_consent) = {
        let prefs = state.user_prefs.lock().unwrap();
        let ctrl = state.magic.lock().unwrap();
        (
            prefs.magic_optimize.enabled,
            prefs.magic_optimize.consent_granted,
            matches!(ctrl.phase, MagicPhase::AwaitingConsent { .. }),
        )
    };

    if !enabled {
        return;
    }

    if !consent_granted {
        if !was_awaiting_consent {
            let fg = ForegroundTarget::read();
            let probe = window_perch::probe_focused_editable_input(&fg);
            let anchor = probe.pid.map(|pid| SourceAnchor {
                pid,
                window_id: probe.window_id,
                app_name: probe.app_name,
                win_input_anchor: None,
            });
            {
                let mut ctrl = state.magic.lock().unwrap();
                ctrl.phase = MagicPhase::AwaitingConsent {
                    anchor,
                    shown_at: Instant::now(),
                };
            }
            state.audio.trigger(SfxCue::MagicSuggest);
            emit_magic_state(app);
            return;
        } else {
            // 用户第二次按下 Option+E（或点击确认气泡）：永久保存知情同意并继续施法！
            let _ = confirm_magic_privacy_consent_internal(app, true);
        }
    }

    // 3) 在后台异步运行时执行跨进程采集、LLM 流式重构与焦点锚定原子回写
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        run_magic_cast_pipeline(handle).await;
    });
}

pub fn confirm_magic_privacy_consent_internal(
    app: &AppHandle,
    granted: bool,
) -> Result<StoredUserPreferences, String> {
    let state = app.state::<SharedAppState>();
    let next_prefs = {
        let mut g = state.user_prefs.lock().map_err(|e| e.to_string())?;
        g.magic_optimize.consent_granted = granted;
        g.clone()
    };
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let saved = user_settings::save_preferences(&dir, next_prefs).map_err(|e| e.to_string())?;
    state.prefs_exists_on_disk.store(true, Ordering::Release);
    if let Ok(mut g) = state.user_prefs.lock() {
        *g = saved.clone();
    }
    if !granted {
        if let Ok(mut ctrl) = state.magic.lock() {
            ctrl.phase = MagicPhase::Idle;
        }
        emit_magic_state(app);
    }
    let _ = app.emit("sena://user-preferences-updated", &saved);
    Ok(saved)
}

pub fn undo_last_magic_optimization_internal(app: &AppHandle) -> Result<bool, String> {
    let state = app.state::<SharedAppState>();
    let is_en = state.ui_locale_en.load(Ordering::Relaxed);
    let (vault_opt, prev_phase) = {
        let mut ctrl = state.magic.lock().unwrap();
        let v = ctrl.vault.take();
        let p = std::mem::replace(&mut ctrl.phase, MagicPhase::Idle);
        (v, p)
    };
    let Some(vault) = vault_opt else {
        emit_magic_state(app);
        return Ok(false);
    };

    #[cfg(target_os = "macos")]
    {
        let fg = ForegroundTarget::read();
        let (cur_pid, cur_win) = fg.identity();
        let same_focus = cur_pid == Some(vault.anchor.pid)
            && (vault.anchor.window_id.is_none() || cur_win == vault.anchor.window_id);

        {
            let act = state.activity.lock().unwrap();
            act.mark_self_copy();
            act.mark_self_synthetic_keys(Duration::from_millis(500));
        }
        if same_focus && window_perch::secure_input_clear() && !fg.secure_field {
            let pre_backup = macos_tx::snapshot_pasteboard();
            let written_count = match macos_tx::write_clipboard_utf8_and_count(&vault.original_text) {
                Ok(count) => count,
                Err(err) => {
                    return restore_undo_after_clipboard_failure(app, vault, prev_phase, err, is_en)
                }
            };
            {
                macos_tx::post_clean_cmd_shortcut(macos_tx::VK_ANSI_A);
                std::thread::sleep(Duration::from_millis(28));
                macos_tx::post_clean_cmd_shortcut(macos_tx::VK_ANSI_V);
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(350));
                    let _ = macos_tx::restore_pasteboard_if_unchanged(
                        &pre_backup,
                        Some(written_count),
                    );
                });
            }
            emit_magic_state(app);
        } else {
            if let Err(err) = macos_tx::write_clipboard_utf8_and_count(&vault.original_text) {
                return restore_undo_after_clipboard_failure(app, vault, prev_phase, err, is_en);
            }
            show_transient_failure(
                app,
                if is_en {
                    "✦ Original text copied back to clipboard—paste to restore".to_string()
                } else {
                    "✦ 原文已复制回剪贴板，切回原输入框 ⌘V 即可无损恢复".to_string()
                },
            );
        }
    }

    #[cfg(target_os = "windows")]
    {
        match execute_windows_verified_writeback(
            app,
            &vault.anchor,
            vault.optimized_text.as_deref(),
            &vault.original_text,
            true,
        ) {
            Ok(true) => {
                emit_magic_state(app);
            }
            Ok(false) => {
                show_transient_failure(
                    app,
                    if is_en {
                        "✦ Original text copied back to clipboard—press Ctrl+V to restore"
                            .to_string()
                    } else {
                        "✦ 原文已复制回剪贴板，切回原输入框按 Ctrl+V 即可恢复".to_string()
                    },
                );
            }
            Err(err) => {
                return restore_undo_after_clipboard_failure(
                    app,
                    vault,
                    prev_phase,
                    err,
                    is_en,
                );
            }
        }
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let _ = prev_phase;

    state.audio.trigger(SfxCue::PromptCopied);
    update_stats_and_persist(app, |s| s.undone = s.undone.saturating_add(1));
    Ok(true)
}

/// Windows 正向 `Alt+E` 优化写回与 8 秒撤销恢复的唯一共享事务入口：
/// - `Ok(true)`：已通过分流器完成原位写回（`WorkBuddy` 等走 `Ctrl+A`/`Ctrl+V` 模拟粘贴同步草稿状态，标准控件走 `SetValue`）；
/// - `Ok(false)`：焦点漂移、草稿已被修改、修饰键未释放或 UIPI 拦截，已安全降级为仅写入剪贴板（`clipboard_fallback`）；
/// - `Err(err)`：极端剪贴板占用导致复制兜底也失败。
#[cfg(target_os = "windows")]
fn execute_windows_verified_writeback(
    app: &AppHandle,
    anchor: &SourceAnchor,
    expected_current_text: Option<&str>,
    replacement_text: &str,
    allow_remount_bounds_fallback: bool,
) -> Result<bool, String> {
    use tauri_plugin_clipboard_manager::ClipboardExt;

    {
        let st = app.state::<SharedAppState>();
        let act = st.activity.lock().unwrap();
        act.mark_self_copy();
        act.mark_self_synthetic_keys(Duration::from_millis(650));
    }

    let fallback_anchor = WindowsInputAnchor {
        pid: anchor.pid,
        window_id: anchor.window_id,
        captured_via_uia: true,
        ..Default::default()
    };
    let win_anchor = anchor.win_input_anchor.as_ref().unwrap_or(&fallback_anchor);

    match crate::windows_native::write_back_focused_input_verified(
        &crate::windows_native::VerifiedWritebackRequest {
            anchor: win_anchor,
            expected_current_text,
            replacement_text,
            allow_remount_bounds_fallback,
            uia_timeout_ms: 160,
        },
    ) {
        VerifiedWritebackOutcome::WrittenInPlace(_) => Ok(true),
        VerifiedWritebackOutcome::FallbackClipboardOnly(_) => Ok(false),
        VerifiedWritebackOutcome::ClipboardWriteFailed => app
            .clipboard()
            .write_text(replacement_text.to_string())
            .map(|_| false)
            .map_err(|e| e.to_string()),
    }
}

/// 撤回时写剪贴板失败：原文既没回写也没进剪贴板，必须放回保险箱并恢复撤回前的状态，
/// 让用户可以再次撤回，而不是丢掉原文还提示成功。
#[cfg(any(target_os = "macos", target_os = "windows"))]
fn restore_undo_after_clipboard_failure(
    app: &AppHandle,
    vault: OriginalTextVault,
    prev_phase: MagicPhase,
    err: String,
    is_en: bool,
) -> Result<bool, String> {
    let state = app.state::<SharedAppState>();
    {
        let mut ctrl = state.magic.lock().unwrap();
        ctrl.vault = Some(vault);
        ctrl.phase = prev_phase;
    }
    emit_magic_state(app);
    Err(if is_en {
        format!("Undo failed: could not write to the clipboard ({err}). The original text is kept; try undo again.")
    } else {
        format!("撤回失败：写入剪贴板出错（{err}），原文仍保留，可再次撤回。")
    })
}

async fn run_magic_cast_pipeline(app: AppHandle) {
    let state = app.state::<SharedAppState>();
    let is_en = state.ui_locale_en.load(Ordering::Relaxed);

    // 若用户刚点击了桌面上的头顶气泡导致本进程短暂前置，先将焦点交还上一个外部应用窗口
    #[cfg(target_os = "macos")]
    if crate::is_sena_frontmost_app() {
        let prev_pid = state
            .previous_frontmost_pid
            .lock()
            .ok()
            .and_then(|g| *g)
            .or_else(|| state.activity.lock().ok().and_then(|a| a.last_external_pid));
        if let Some(pid) = prev_pid {
            crate::macos_native::restore_focus_to_pid(pid);
            tokio::time::sleep(Duration::from_millis(65)).await;
        }
    }
    #[cfg(target_os = "windows")]
    if crate::is_sena_frontmost_app() {
        let prev_pid = state
            .previous_frontmost_pid
            .lock()
            .ok()
            .and_then(|g| *g)
            .or_else(|| state.activity.lock().ok().and_then(|a| a.last_external_pid));
        if let Some(pid) = prev_pid {
            crate::windows_native::restore_focus_to_pid(pid);
            tokio::time::sleep(Duration::from_millis(65)).await;
        }
    }

    // 1) 在阻塞线程池执行跨进程 AX 焦点探测与通道 A/B 文本提取
    let app_for_capture = app.clone();
    let capture_res = tokio::task::spawn_blocking(move || {
        let fg = ForegroundTarget::read();
        let probe = window_perch::probe_focused_editable_input(&fg);
        if probe.is_secure || probe.is_terminal {
            return Err("blocked_terminal_or_secure");
        }
        let Some(pid) = probe.pid else {
            return Err("no_external_window");
        };

        let mut text = probe
            .text_value
            .clone()
            .filter(|s| s.trim().chars().count() >= MIN_MANUAL_CAST_CHARS);
        #[cfg(target_os = "windows")]
        let mut win_captured_anchor = crate::windows_native::capture_uia_input_anchor(
            pid,
            probe.window_id,
            120,
        );
        #[cfg(target_os = "windows")]
        let had_uia_text = text.is_some();

        #[cfg(target_os = "macos")]
        if text.is_none() {
            // 通道 B 事务性兜底采集（逻辑剪切：保留原框文字不动，备份并立即恢复剪贴板）
            if window_perch::accessibility_trusted() {
                let st = app_for_capture.state::<SharedAppState>();
                if let Ok(act) = st.activity.lock() {
                    act.mark_self_copy();
                    act.mark_self_synthetic_keys(Duration::from_millis(500));
                }
                text = macos_tx::capture_input_via_clipboard_fallback();
            } else {
                return Err("accessibility_untrusted");
            }
        }
        #[cfg(target_os = "windows")]
        if text.is_none() {
            // 通道 B（与 macOS 对齐）：在输入框内 Ctrl+A / Ctrl+C 取当前文字，随后无损还原剪贴板。
            // 绝不直接读取剪贴板里的旧内容——那可能是刚复制的密码，与当前输入框无关。
            let st = app_for_capture.state::<SharedAppState>();
            if let Ok(act) = st.activity.lock() {
                act.mark_self_copy();
                act.mark_self_synthetic_keys(Duration::from_millis(700));
            }
            match crate::windows_native::capture_focused_text_via_copy() {
                Ok(captured) => text = captured,
                Err(crate::windows_native::CopyCaptureError::ModifierHeld) => {
                    return Err("modifier_held")
                }
                Err(crate::windows_native::CopyCaptureError::ClipboardBusy) => {
                    return Err("clipboard_busy")
                }
            }
        }

        let Some(valid_text) = text.filter(|s| s.trim().chars().count() >= MIN_MANUAL_CAST_CHARS)
        else {
            return Err("empty_input");
        };

        #[cfg(target_os = "windows")]
        let win_input_anchor = {
            win_captured_anchor.captured_via_uia = had_uia_text;
            win_captured_anchor.keydown_seq_at_capture =
                crate::windows_native::read_keydown_counter().0;
            Some(win_captured_anchor)
        };
        #[cfg(not(target_os = "windows"))]
        let win_input_anchor: Option<WindowsInputAnchor> = None;

        Ok((
            SourceAnchor {
                pid,
                window_id: probe.window_id,
                app_name: if probe.app_name.is_empty() {
                    "App".to_string()
                } else {
                    probe.app_name
                },
                win_input_anchor,
            },
            valid_text,
        ))
    })
    .await;

    let (anchor, raw_input) = match capture_res {
        Ok(Ok(pair)) => pair,
        Ok(Err("blocked_terminal_or_secure")) => {
            show_transient_failure(
                &app,
                if is_en {
                    "✦ Magic is disabled in terminals & password fields for safety".to_string()
                } else {
                    "✦ 为保护安全，终端与密码框内不执行魔法替换哦".to_string()
                },
            );
            return;
        }
        Ok(Err("modifier_held")) => {
            show_transient_failure(
                &app,
                if is_en {
                    "✦ Release the shortcut keys, then try again".to_string()
                } else {
                    "✦ 请先松开快捷键，再按一次施法".to_string()
                },
            );
            return;
        }
        Ok(Err("clipboard_busy")) => {
            show_transient_failure(
                &app,
                if is_en {
                    "✦ Clipboard is busy—input not read, please retry".to_string()
                } else {
                    "✦ 剪贴板正被其他程序占用，未读取输入框，请稍后重试".to_string()
                },
            );
            return;
        }
        Ok(Err("accessibility_untrusted")) => {
            show_transient_failure(
                &app,
                if is_en {
                    "✦ Please grant macOS Accessibility permission first".to_string()
                } else {
                    "✦ 请先在设置中授予 macOS「辅助功能」权限后再施法".to_string()
                },
            );
            return;
        }
        _ => {
            show_transient_failure(
                &app,
                if is_en {
                    "✦ Focus an editable input box with text first".to_string()
                } else {
                    "✦ 请先将光标放在包含文字的输入框内再按快捷键施法".to_string()
                },
            );
            return;
        }
    };

    if contains_sensitive_secret(&raw_input) {
        show_transient_failure(
            &app,
            if is_en {
                "✦ Detected secret key/token—upload blocked automatically".to_string()
            } else {
                "✦ 检测到疑似密钥或私钥凭证，已自动拦截上传".to_string()
            },
        );
        return;
    }

    let prefs_snapshot = state.user_prefs.lock().unwrap().clone();
    let (opt_req, initial_role_badge) =
        match build_optimize_request_from_prefs(raw_input.clone(), &prefs_snapshot, is_en) {
            Ok(v) => v,
            Err(err_msg) => {
                if err_msg == missing_api_key_message(is_en) {
                    // 跨应用触发时主动把配置窗口弹到前台并停在“填密钥”这一步。
                    open_onboarding_window_on_main_thread(
                        &app,
                        serde_json::json!({ "step": "key" }),
                    );
                }
                show_transient_failure(&app, err_msg);
                return;
            }
        };

    // 2) 锁定原文保险箱（D-02 逻辑剪切）并进入 CastingMagic 释放魔法状态！
    let my_gen = CAST_GENERATION.fetch_add(1, Ordering::AcqRel) + 1;
    {
        let mut ctrl = state.magic.lock().unwrap();
        ctrl.ignored_streaks.remove(&anchor.app_name);
        ctrl.vault = Some(OriginalTextVault {
            anchor: anchor.clone(),
            original_text: raw_input,
            optimized_text: None,
            created_at: Instant::now(),
        });
        ctrl.phase = MagicPhase::CastingMagic {
            anchor: anchor.clone(),
            role_title: initial_role_badge.clone(),
            generation: my_gen,
            started_at: Instant::now(),
        };
    }
    state.audio.trigger_magic_cast_chime();
    emit_magic_state(&app);
    update_stats_and_persist(&app, |s| s.triggered = s.triggered.saturating_add(1));

    // 3) 执行流式 LLM 优化（实时更新 @role 角色徽章与官方中转配额，支持按 Option+E 中途取消）
    let is_official_relay = opt_req.model_name.trim() == prompt_engine::OFFICIAL_RELAY_MODEL_ID;
    let mut saw_server_relay_quota = false;
    let mut accumulated = String::new();
    let mut effective_role_id = opt_req.role_id.clone();
    let mut missing_hard_tokens: Vec<String> = Vec::new();
    let mut final_role_badge = initial_role_badge;
    let app_for_stream = app.clone();

    let stream_res = prompt_engine::execute_streaming_optimization(opt_req, |chunk: OptimizeStreamChunk| {
        if CAST_GENERATION.load(Ordering::Acquire) != my_gen {
            return;
        }
        if let Some(ref quota) = chunk.relay_quota {
            saw_server_relay_quota = true;
            let _ = app_for_stream.emit("sena://relay-quota-updated", quota);
        }
        if let Some(rid) = chunk.matched_role_id.as_ref() {
            if !rid.trim().is_empty() {
                effective_role_id = rid.trim().to_string();
            }
        }
        if let Some(rtitle) = chunk.matched_role_title.as_ref() {
            let short_badge: String = rtitle.chars().take(12).collect();
            if !short_badge.is_empty() && short_badge != final_role_badge {
                final_role_badge = short_badge.clone();
                let st = app_for_stream.state::<SharedAppState>();
                let mut ctrl = st.magic.lock().unwrap();
                if let MagicPhase::CastingMagic {
                    generation,
                    role_title,
                    ..
                } = &mut ctrl.phase
                {
                    if *generation == my_gen {
                        *role_title = short_badge;
                    }
                }
                drop(ctrl);
                emit_magic_state(&app_for_stream);
            }
        }
        if !chunk.delta.is_empty() {
            accumulated.push_str(&chunk.delta);
        }
        if chunk.done {
            if let Some(missing) = chunk.missing_hard_tokens {
                missing_hard_tokens = missing;
            }
        }
    })
    .await;

    // 若用户在流式等待途中按 Option+E 取消了施法，直接静默退出（原文毫发无损）
    if CAST_GENERATION.load(Ordering::Acquire) != my_gen {
        return;
    }

    if let Err(err) = stream_res {
        let lower_err = err.to_ascii_lowercase();
        if lower_err.contains("relay_quota_exhausted")
            || lower_err.contains("relay_daily_limit_reached")
            || lower_err.contains("relay_budget_circuit_open")
        {
            let exhaustion_kind = if lower_err.contains("relay_budget_circuit_open") {
                "budget_circuit_open"
            } else if lower_err.contains("relay_daily_limit_reached") {
                "daily_limit"
            } else {
                "monthly_exhausted"
            };
            let should_open_key_panel = {
                let now_inst = Instant::now();
                let mut ctrl = state.magic.lock().unwrap();
                let allow = ctrl
                    .last_quota_panel_nudge_at
                    .map(|prev| now_inst.saturating_duration_since(prev) >= QUOTA_PANEL_NUDGE_COOLDOWN)
                    .unwrap_or(true);
                if allow {
                    ctrl.last_quota_panel_nudge_at = Some(now_inst);
                }
                allow
            };
            if should_open_key_panel {
                open_onboarding_window_on_main_thread(
                    &app,
                    serde_json::json!({
                        "step": "key",
                        "exhaustion": exhaustion_kind,
                    }),
                );
            }
            let gentle = if exhaustion_kind == "budget_circuit_open" {
                if is_en {
                    "✦ Free relay pool is full this month~ Click Sena to switch to your own Key ✨".to_string()
                } else {
                    "✦ 官方免费体验池本月已满啦～点我切到「自带 Key」继续免费无限用 ✨".to_string()
                }
            } else if exhaustion_kind == "daily_limit" {
                if is_en {
                    "✦ Today’s free uses are spent~ Resets tomorrow, or click Sena to use your own Key ✨".to_string()
                } else {
                    "✦ 今日免费体验次数用完啦～明天自动恢复，或点我切到「自带 Key」无限用 ✨".to_string()
                }
            } else if is_en {
                "✦ All 100 free monthly uses are spent~ Click Sena to switch to your own Key ✨".to_string()
            } else {
                "✦ 本月 100 次免费魔法已用完啦～点我切到「自带 Key」继续免费无限用吧 ✨".to_string()
            };
            show_transient_failure(&app, gentle);
            return;
        }
        show_transient_failure(&app, format!("✦ {err}"));
        return;
    }

    if is_official_relay && !saw_server_relay_quota {
        let _ = app.emit("sena://relay-local-decrement", ());
    }

    let mut optimized = accumulated.trim().to_string();
    if optimized.is_empty() {
        show_transient_failure(
            &app,
            if is_en {
                "✦ Model returned empty content—original input preserved".to_string()
            } else {
                "✦ 模型返回为空，已为你完整保留原输入框文案".to_string()
            },
        );
        return;
    }
    if prompt_engine::is_generative_media_role(&effective_role_id) && !missing_hard_tokens.is_empty() {
        let gen_flags_and_optics: Vec<String> = missing_hard_tokens
            .iter()
            .filter(|t| {
                t.starts_with("--")
                    || t.contains("mm")
                    || t.to_ascii_lowercase().starts_with("f/")
                    || t.contains(':')
            })
            .cloned()
            .collect();
        if !gen_flags_and_optics.is_empty() {
            optimized = crate::prompt_preprocess::append_missing_hard_constraints(
                &optimized,
                &gen_flags_and_optics,
                is_en,
            );
        }
    }

    // 4) D-08 焦点锚定二次校验 + 原子覆盖回写 / 切窗安全复制降级 + 350ms 剪贴板无损还原
    let expected = state.magic.lock().unwrap().prepare_writeback(
        my_gen, &effective_role_id, &final_role_badge, &optimized, missing_hard_tokens,
    );
    emit_magic_state(&app);
    let Some(expected_raw_for_verify) = expected else { return };

    let anchor_for_paste = anchor.clone();
    let optimized_for_paste = optimized.clone();
    let app_for_paste = app.clone();

    // Some(true)=原位回写；Some(false)=已复制到剪贴板；None=连剪贴板也写入失败
    let write_outcome = tokio::task::spawn_blocking(move || -> Option<bool> {
        #[cfg(target_os = "macos")]
        {
            let fg = ForegroundTarget::read();
            let probe = window_perch::probe_focused_editable_input(&fg);
            let same_anchor = probe.pid == Some(anchor_for_paste.pid)
                && (anchor_for_paste.window_id.is_none()
                    || probe.window_id == anchor_for_paste.window_id)
                && !probe.is_secure
                && !probe.is_terminal
                && !probe.is_ime_composing
                && probe.text_value.as_deref().is_none_or(|text| {
                    drafts_semantically_equal(text, &expected_raw_for_verify)
                });

            {
                let st = app_for_paste.state::<SharedAppState>();
                let act = st.activity.lock().unwrap();
                act.mark_self_copy();
                act.mark_self_synthetic_keys(Duration::from_millis(550));
            }

            if same_anchor && window_perch::accessibility_trusted() {
                let pre_paste_backup = macos_tx::snapshot_pasteboard();
                if let Ok(written_count) =
                    macos_tx::write_clipboard_utf8_and_count(&optimized_for_paste)
                {
                    macos_tx::post_clean_cmd_shortcut(macos_tx::VK_ANSI_A);
                    std::thread::sleep(Duration::from_millis(28));
                    macos_tx::post_clean_cmd_shortcut(macos_tx::VK_ANSI_V);
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_millis(350));
                        let _ = macos_tx::restore_pasteboard_if_unchanged(
                            &pre_paste_backup,
                            Some(written_count),
                        );
                    });
                    return Some(true);
                }
            }

            // 切窗或权限不足安全降级：绝不盲发合成按键，仅写入剪贴板供用户手动粘贴
            macos_tx::write_clipboard_utf8_and_count(&optimized_for_paste)
                .ok()
                .map(|_| false)
        }
        #[cfg(target_os = "windows")]
        {
            execute_windows_verified_writeback(
                &app_for_paste,
                &anchor_for_paste,
                Some(expected_raw_for_verify.as_str()),
                &optimized_for_paste,
                false,
            )
            .ok()
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            let _ = (anchor_for_paste, optimized_for_paste, app_for_paste);
            Some(false)
        }
    })
    .await
    .unwrap_or(None);

    // 回写失败后的剪贴板兜底也失败时，不能再提示「已复制」：如实报错，原输入框未被改动。
    let Some(pasted_in_place) = write_outcome else {
        show_transient_failure(
            &app,
            if is_en {
                "✦ Could not copy the result to the clipboard—your input is unchanged, please retry".to_string()
            } else {
                "✦ 结果写入剪贴板失败，原输入框未改动，请重试".to_string()
            },
        );
        return;
    };

    state.audio.trigger(SfxCue::OptimizeDone);
    let now = Instant::now();
    {
        let mut ctrl = state.magic.lock().unwrap();
        if pasted_in_place {
            // 将优化后文本的哈希也记入已提示集合，防止刚替换回输入框又在 10s 后把优化结果再提示一次！
            let opt_hash = hash_window_text(anchor.pid, anchor.window_id, &optimized);
            ctrl.prompted_hashes.insert(opt_hash);
            ctrl.observed_text_hash = Some(opt_hash);
            ctrl.session_edited = false;
            ctrl.phase = MagicPhase::SuccessUndoable {
                anchor,
                role_title: final_role_badge,
                expires_at: now + UNDO_WINDOW,
            };
        } else {
            ctrl.phase = MagicPhase::ClipboardFallback {
                app_name: anchor.app_name,
                expires_at: now + FEEDBACK_BUBBLE_WINDOW,
            };
        }
    }
    emit_magic_state(&app);

    if pasted_in_place {
        crate::record_magic_in_place_success_and_star_count(&app);
    } else {
        update_stats_and_persist(&app, |s| {
            s.fallback_copied = s.fallback_copied.saturating_add(1)
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn casting(raw: &str) -> MagicOptimizerController {
        let mut ctrl = MagicOptimizerController::new();
        let anchor = SourceAnchor {
            pid: 42,
            app_name: "Editor".into(),
            window_id: Some(7),
            win_input_anchor: None,
        };
        ctrl.vault = Some(OriginalTextVault {
            anchor: anchor.clone(),
            original_text: raw.into(),
            optimized_text: None,
            created_at: Instant::now(),
        });
        ctrl.phase = MagicPhase::CastingMagic {
            anchor,
            role_title: "Research".into(),
            generation: 7,
            started_at: Instant::now(),
        };
        ctrl
    }

    #[test]
    fn shortcut_protects_the_draft_without_putting_review_text_in_the_bubble_or_undo() {
        let original = "帮我分析下这几个竞品，老板明早要看，别太长，重点说价格";
        let result = "给老板的简报，价格篇幅占比不低于 60%。";
        let mut ctrl = casting(original);
        assert_eq!(ctrl.prepare_writeback(7, "research_analyst", "Research", result, vec![]), None);
        let payload = ctrl.build_payload("Alt+E", false);
        assert_eq!(payload.phase, "review_ready");
        assert!(ctrl.is_bubble_interactive());
        assert!(ctrl.vault.is_none() && !payload.can_undo);
        assert!(!serde_json::to_string(&payload).unwrap().contains("老板"));
        let MagicPhase::ReviewReady { review, expires_at } = &ctrl.phase else { panic!() };
        assert_eq!(review.original, original);
        assert_eq!(review.result, result);
        assert_eq!(review.changes, ["+ ≥60%"]);
        let expired = *expires_at + Duration::from_millis(1);
        ctrl.on_probe_tick(&sample_probe(original), 0, &MagicOptimizeSettings::default(), true, false, false, expired);
        assert_eq!(ctrl.phase, MagicPhase::Idle);
    }

    #[test]
    fn shortcut_accepts_explicit_limits_but_blocks_reversals_and_late_results() {
        let raw = "价格篇幅至少60%";
        let mut ctrl = casting(raw);
        assert!(ctrl.prepare_writeback(6, "research_analyst", "", "原样", vec![]).is_none());
        assert!(matches!(ctrl.phase, MagicPhase::CastingMagic { generation: 7, .. }));
        let matching = "请按相同周期比价，价格篇幅不低于60%。";
        assert_eq!(ctrl.prepare_writeback(7, "research_analyst", "", matching, vec![]).as_deref(), Some(raw));
        assert!(matches!(ctrl.phase, MagicPhase::PastingBack { .. }));
        assert_eq!(ctrl.vault.unwrap().optimized_text.as_deref(), Some(matching));
        let mut reversed = casting(raw);
        assert!(reversed.prepare_writeback(7, "research_analyst", "", "价格不高于60%", vec![]).is_none());
        assert!(matches!(reversed.phase, MagicPhase::ReviewReady { .. }));
        let mut missing = casting("保留这个地址 https://example.org/abc");
        assert!(missing.prepare_writeback(7, "general_structurer", "", "新稿", vec!["https://example.org/abc".into()]).is_none());
        assert!(matches!(missing.phase, MagicPhase::ReviewReady { .. }));
        assert!(review_changes("生视频", "时长不超过 10 秒", "video_generator").is_empty());
        assert!(review_changes("只翻译以下内容", "Keep it under 300 words.", "general_structurer").is_empty());
        assert!(!review_changes("别改接口", "请修改接口", "software_architect").is_empty());
    }

    fn sample_probe(text: &str) -> FocusedEditableProbe {
        FocusedEditableProbe {
            pid: Some(4242),
            window_id: Some(101),
            app_name: "Google Chrome".to_string(),
            is_editable: true,
            is_terminal: false,
            is_secure: false,
            is_ime_composing: false,
            text_value: Some(text.to_string()),
        }
    }

    #[test]
    fn secret_scanner_blocks_api_keys_and_pem_without_false_positives() {
        assert!(contains_sensitive_secret(
            "帮我检查这段配置 sk-proj1234567890abcdefghijklm 为什么报错"
        ));
        assert!(contains_sensitive_secret(
            "token = ghp_1234567890abcdefghijklmnopqrstuv"
        ));
        assert!(contains_sensitive_secret(
            "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----"
        ));
        assert!(!contains_sensitive_secret(
            "帮我设计一个桌面宠物的 10 秒空闲提示词优化状态机与剪贴板恢复方案"
        ));
    }

    #[test]
    fn terminal_secure_ime_and_short_inputs_never_trigger_idle_suggestion() {
        let mut ctrl = MagicOptimizerController::new();
        let cfg = MagicOptimizeSettings::default();
        let t0 = Instant::now();

        // 初次观测窗口建立基线
        assert_eq!(
            ctrl.on_probe_tick(&sample_probe("初始"), 0, &cfg, true, false, false, t0),
            IdleTickOutcome::NoChange
        );

        // 1) 终端应用严格静默
        let mut term_probe = sample_probe("git rebase -i HEAD~3 && cargo test --release");
        term_probe.app_name = "iTerm2".to_string();
        term_probe.is_terminal = true;
        ctrl.on_fast_keystroke(t0 + Duration::from_millis(100), "Alt+E", false);
        assert_eq!(
            ctrl.on_probe_tick(
                &term_probe,
                12_000,
                &cfg,
                true,
                false,
                false,
                t0 + Duration::from_secs(12)
            ),
            IdleTickOutcome::NoChange
        );

        // 2) 密码框严格静默
        let mut sec_probe = sample_probe("my_super_long_password_123456");
        sec_probe.is_secure = true;
        assert_eq!(
            ctrl.on_probe_tick(
                &sec_probe,
                12_000,
                &cfg,
                true,
                false,
                false,
                t0 + Duration::from_secs(12)
            ),
            IdleTickOutcome::NoChange
        );

        // 3) 拼音输入法未上屏组合态 (`is_ime_composing = true`) 绝不抢跑弹泡
        let mut ime_probe = sample_probe("帮我写一份架构评审方案 zhegeshi");
        ime_probe.is_ime_composing = true;
        assert_eq!(
            ctrl.on_probe_tick(
                &ime_probe,
                12_000,
                &cfg,
                true,
                false,
                false,
                t0 + Duration::from_secs(12)
            ),
            IdleTickOutcome::NoChange
        );

        // 4) 短于 10 字不弹泡
        let short_probe = sample_probe("你好星奈");
        ctrl.on_probe_tick(
            &short_probe,
            200,
            &cfg,
            true,
            false,
            false,
            t0 + Duration::from_secs(13),
        );
        assert_eq!(
            ctrl.on_probe_tick(
                &short_probe,
                15_000,
                &cfg,
                true,
                false,
                false,
                t0 + Duration::from_secs(28)
            ),
            IdleTickOutcome::NoChange
        );
    }

    #[test]
    fn ten_second_idle_triggers_once_dismisses_in_0ms_and_auto_mutes_after_three_ignores() {
        let mut ctrl = MagicOptimizerController::new();
        let cfg = MagicOptimizeSettings::default();
        let mut now = Instant::now();

        // 建立窗口观测
        ctrl.on_probe_tick(&sample_probe("a"), 0, &cfg, true, false, false, now);

        for round in 1..=3 {
            let text = format!("帮我设计第 {round} 版高并发消息队列消费者幂等重试架构方案");
            let probe = sample_probe(&text);

            now += Duration::from_millis(200);
            // 文本变更记录编辑时间
            assert_eq!(
                ctrl.on_probe_tick(&probe, 50, &cfg, true, false, false, now),
                IdleTickOutcome::NoChange
            );

            // 9.5 秒尚未满 10 秒 -> 不触发
            assert_eq!(
                ctrl.on_probe_tick(
                    &probe,
                    9_500,
                    &cfg,
                    true,
                    false,
                    false,
                    now + Duration::from_millis(9_500)
                ),
                IdleTickOutcome::NoChange
            );

            // 满 10.2 秒 -> 触发 SuggestReady！
            now += Duration::from_millis(10_200);
            let trig = ctrl.on_probe_tick(&probe, 10_200, &cfg, true, false, false, now);
            assert!(matches!(
                trig,
                IdleTickOutcome::SuggestTriggered {
                    record_exposure: true,
                    ..
                }
            ));

            // 用户未理会提示直接继续敲键盘 -> 0ms 瞬时收起气泡，第 3 次连续忽略自动触发 30 分钟免打扰！
            now += Duration::from_millis(500);
            let dismiss = ctrl.on_fast_keystroke(now, "Alt+E", false);
            if round < 3 {
                assert!(matches!(dismiss, IdleTickOutcome::EmitState(p) if p.phase == "idle"));
            } else {
                assert!(matches!(
                    dismiss,
                    IdleTickOutcome::AutoMuted { ref app_name, .. } if app_name == "Google Chrome"
                ));
            }
        }

        // 处于 30 分钟免打扰期内：即便输入新长句并停手 15 秒也不再打扰
        let muted_probe = sample_probe("帮我写一份全新的微服务灰度发布回滚演练清单");
        now += Duration::from_secs(1);
        ctrl.on_probe_tick(&muted_probe, 50, &cfg, true, false, false, now);
        now += Duration::from_secs(15);
        assert_eq!(
            ctrl.on_probe_tick(&muted_probe, 15_000, &cfg, true, false, false, now),
            IdleTickOutcome::NoChange
        );
    }

    #[test]
    fn shortcut_formatter_and_smart_role_router_produce_accurate_labels() {
        #[cfg(target_os = "macos")]
        {
            assert_eq!(format_shortcut_display("Alt+E"), "⌥E");
            assert_eq!(format_shortcut_display("CommandOrControl+Shift+O"), "⌘⇧O");
        }
        #[cfg(not(target_os = "macos"))]
        {
            assert_eq!(format_shortcut_display("Alt+E"), "Alt+E");
            assert_eq!(
                format_shortcut_display("CommandOrControl+Shift+O"),
                "Ctrl+Shift+O"
            );
        }
        assert_eq!(
            infer_smart_role_preview("帮我排查 Rust tokio 死锁 bug", false).0,
            "software_architect"
        );
        assert_eq!(
            infer_smart_role_preview("写一篇小红书春季露营爆款文案", false).0,
            "copywriting_strategist"
        );
        assert_eq!(
            infer_smart_role_preview("起草一份关于季度安全生产检查情况通报的红头公文", false).0,
            "official_document"
        );
        assert_eq!(
            infer_smart_role_preview("請幫我寫一份部門年度述職報告與會議紀要", false).0,
            "official_document"
        );
        assert_eq!(
            infer_smart_role_preview("用 Midjourney 和 Flux 文生圖畫一張國風少女插畫", false).0,
            "image_generator"
        );
        assert_eq!(
            infer_smart_role_preview(
                "赛博朋克雨夜霓虹少女半身像，85mm f/1.8 逆光丁达尔景深 --ar 3:4",
                false
            )
            .0,
            "image_generator"
        );
        assert_eq!(
            infer_smart_role_preview("写一段 Sora / 可灵 AI 文生视频的一镜到底运镜分镜", false).0,
            "video_generator"
        );
        assert_eq!(
            infer_smart_role_preview(
                "雨夜霓虹小巷撑红伞少女，镜头缓慢推进特写，雨水滴落慢动作",
                false
            )
            .0,
            "video_generator"
        );
        assert_eq!(
            infer_smart_role_preview(
                "Three.js WebGL 渲染器景深 shader 60fps 卡顿排查",
                false
            )
            .0,
            "software_architect"
        );
    }

    #[test]
    fn hotkey_uses_localized_panel_personas_and_legacy_rules_without_falling_back_to_auto() {
        let mut prefs = StoredUserPreferences::default();
        prefs.client_profile = serde_json::json!({
            "modelSettings": { "providerMode": "custom", "customBaseUrl": "http://localhost" },
            "customPersonas": [
                { "id": "custom_a", "labelZh": "核价", "labelEn": "Pricing",
                  "roleTitleZh": "价格审核员", "roleTitleEn": "Pricing analyst",
                  "customRules": "核查原始报价", "roleSystemSpecZh": "obsolete" },
                { "id": "custom_b", "roleTitleZh": "校对员", "roleSystemSpecZh": "仅校对" },
                { "id": "custom_v1", "name": "Legacy", "systemPrompt": "Keep sources." },
                { "id": "custom_blank", "labelZh": "空", "customRules": "   " },
                { "id": "product_manager", "name": "Duplicate", "systemPrompt": "Ignored" }
            ]
        });
        for (id, is_en, name, title, required) in [
            ("custom_a", false, "核价", "价格审核员", "核查原始报价"),
            ("custom_a", true, "Pricing", "Pricing analyst", "核查原始报价"),
            ("custom_b", true, "校对员", "校对员", "仅校对"),
            ("custom_v1", false, "Legacy", "Legacy", "Keep sources."),
            ("product_manager", false, "产品需求", "资深产品总监与交互体验专家", "最小对照"),
        ] {
            prefs.magic_optimize.default_role = id.to_owned();
            let (req, badge) = build_optimize_request_from_prefs("核对".into(), &prefs, is_en).unwrap();
            assert!(!req.is_auto_role);
            assert_eq!(req.role_id, id);
            assert_eq!(badge, name);
            assert_eq!(req.role_title, title);
            assert!(req.role_system_spec.contains(required));
            assert_eq!(req.candidate_roles.len(), BUILTIN_ROLES.len() + 3);
            let candidate = req.candidate_roles.iter().find(|r| r.id == id).unwrap();
            assert_eq!(candidate.spec, req.role_system_spec);
        }
    }

    #[test]
    fn build_optimize_request_uses_deepseek_flash_for_byok_and_install_id_for_official_relay() {
        let mut byok_prefs = StoredUserPreferences::default();
        byok_prefs.client_profile = serde_json::json!({
            "locale": "zh-CN",
            "modelSettings": {
                "providerMode": "deepseek",
                "deepseekApiKey": "sk-test-deepseek-v4-key"
            }
        });
        let (byok_req, _) = build_optimize_request_from_prefs(
            "帮我排查 Rust 异步死锁".to_string(),
            &byok_prefs,
            false,
        )
        .expect("BYOK DeepSeek request should build");
        assert_eq!(byok_req.model_name, "deepseek-flash");
        assert_eq!(byok_req.api_key, "sk-test-deepseek-v4-key");

        let mut relay_prefs = StoredUserPreferences::default();
        relay_prefs.install_client_id = "device_relay_uuid_2026_0001_valid".to_string();
        relay_prefs.client_profile = serde_json::json!({
            "locale": "zh-CN",
            "modelSettings": {
                "providerMode": "official_relay",
                "relayBaseUrl": "https://relay.example.org/v1",
                "deepseekApiKey": "sk-must-not-leak"
            }
        });
        let (relay_req, _) = build_optimize_request_from_prefs(
            "帮我优化产品周报提示词".to_string(),
            &relay_prefs,
            false,
        )
        .expect("Official relay request should build");
        assert_eq!(relay_req.model_name, "sena-free-flash");
        assert_eq!(relay_req.api_key, "device_relay_uuid_2026_0001_valid");
        assert_eq!(relay_req.api_base_url, "https://relay.example.org/v1");
    }

    #[test]
    fn issue20_writeback_strategy_routes_workbuddy_and_non_valuepattern_to_paste_while_keeping_standard_controls_fast() {
        // WorkBuddy 5.12.3 及企业/便携衍生可执行文件名必须跳过 ValuePattern::SetValue 直走模拟粘贴
        assert_eq!(
            resolve_writeback_strategy("WorkBuddy", "Chrome_WidgetWin_1", true),
            WritebackStrategy::SimulatedPaste
        );
        assert_eq!(
            resolve_writeback_strategy("workbuddy.exe", "ProseMirror", true),
            WritebackStrategy::SimulatedPaste
        );
        assert_eq!(
            resolve_writeback_strategy("WorkBuddy-5.12.3", "", true),
            WritebackStrategy::SimulatedPaste
        );

        // 无可写 ValuePattern 的富文本或 Win11 RichEditD2DPT 同样走模拟粘贴
        assert_eq!(
            resolve_writeback_strategy("notepad", "RichEditD2DPT", false),
            WritebackStrategy::SimulatedPaste
        );

        // 暴露可写 ValuePattern 的经典记事本、浏览器输入框、Cursor 保持 SetValue + 实时回读快路径零退化
        assert_eq!(
            resolve_writeback_strategy("notepad", "Edit", true),
            WritebackStrategy::UiaSetValueWithVerify
        );
        assert_eq!(
            resolve_writeback_strategy("chrome", "textarea", true),
            WritebackStrategy::UiaSetValueWithVerify
        );
        assert_eq!(
            resolve_writeback_strategy("msedge", "prompt-textarea", true),
            WritebackStrategy::UiaSetValueWithVerify
        );
        assert_eq!(
            resolve_writeback_strategy("Cursor", "inputarea monaco-mouse-cursor-text", true),
            WritebackStrategy::UiaSetValueWithVerify
        );
    }

    #[test]
    fn issue20_draft_semantic_equality_tolerates_crlf_nbsp_and_trailing_newline_but_catches_real_edits_and_sent_empty() {
        // CRLF / LF、contenteditable &nbsp; (\u{00A0}) 与 ProseMirror 尾部换行应判为同一草稿
        assert!(drafts_semantically_equal(
            "第一行\r\n第二行\u{00A0}内容\n",
            "第一行\n第二行 内容"
        ));

        // 流式等待期间用户多敲一个字符、多敲一个尾部空格，或按回车已发送（变为空串）必须严格拦截回退至 clipboard_fallback
        assert!(!drafts_semantically_equal("帮我优化这段话 ", "帮我优化这段话"));
        assert!(!drafts_semantically_equal("帮我优化这段话2", "帮我优化这段话"));
        assert!(!drafts_semantically_equal("", "帮我优化这段话"));
    }

    #[test]
    fn issue20_anchor_verification_blocks_same_window_search_bar_steal_and_allows_undo_remount_in_same_column() {
        let anchor = WindowsInputAnchor {
            pid: 7788,
            window_id: Some(1024),
            uia_runtime_id: Some(vec![42, 65590, 901]),
            focus_hwnd: Some(0x20480),
            composer_bounds_pt: Some((280, 620, 960, 720)),
            captured_via_uia: true,
            keydown_seq_at_capture: 15,
        };

        // 1) 原输入框 RuntimeId 完全一致 -> 放行
        assert!(anchor_matches_live_target(
            &anchor,
            7788,
            Some(1024),
            Some(&[42, 65590, 901]),
            Some(0x20480),
            Some((280, 620, 960, 720)),
            false,
        ));

        // 2) 同进程同顶层窗口内，用户点进了顶部搜索框（RuntimeId 变为 305，y=48..84）-> 正向写回与撤销均必须严格拦截！
        assert!(!anchor_matches_live_target(
            &anchor,
            7788,
            Some(1024),
            Some(&[42, 65590, 305]),
            Some(0x20480),
            Some((280, 48, 720, 84)),
            false,
        ));
        assert!(!anchor_matches_live_target(
            &anchor,
            7788,
            Some(1024),
            Some(&[42, 65590, 305]),
            Some(0x20480),
            Some((280, 48, 720, 84)),
            true,
        ));

        // 3) 8 秒撤销场景：前次 Ctrl+V 粘贴导致富文本节点重挂载刷新了 RuntimeId (901 -> 944)，
        //    但 focus_hwnd 不变且仍处于同一底部对话输入列（水平重叠率 100%，高度仅因优化后多行长高上移 48pt）-> 允许进入草稿文本比对！
        assert!(anchor_matches_live_target(
            &anchor,
            7788,
            Some(1024),
            Some(&[42, 65590, 944]),
            Some(0x20480),
            Some((280, 572, 960, 720)),
            true,
        ));

        // 4) 切往其他进程或窗口 -> 严格拦截
        assert!(!anchor_matches_live_target(
            &anchor,
            9900,
            Some(1024),
            Some(&[42, 65590, 901]),
            Some(0x20480),
            Some((280, 620, 960, 720)),
            true,
        ));
    }
}
