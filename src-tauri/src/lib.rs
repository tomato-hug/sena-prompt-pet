pub mod agent_bridge;
pub mod app_updater;
pub mod audio_engine;
mod companion_activity;
mod companion_config;
pub mod credential_store;
pub mod device_anchor;
pub mod input_sensor;
pub mod install_hygiene;
pub mod magic_optimizer;
pub mod minisign_verify;
pub(crate) mod monitor_layout;
pub mod prompt_engine;
pub mod prompt_preprocess;
pub mod score_sequencer;
pub mod perch_acquisition;
pub mod user_settings;
pub mod window_manager;
pub mod window_perch;
#[cfg(target_os = "windows")]
pub(crate) mod windows_native;

use audio_engine::{AudioEngineHandle, AudioSettings, SfxCue};
use companion_activity::CompanionActivity;
use companion_config::ConfigReader;
use input_sensor::ActivitySnapshot;
use prompt_engine::{
    ConnectionTestRequest, ConnectionTestResult, OptimizeRequest, OptimizeStreamChunk,
};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::str::FromStr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WindowEvent, Wry,
};
use tauri_plugin_autostart::ManagerExt as AutostartManagerExt;
#[cfg(not(target_os = "macos"))]
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
#[cfg(not(target_os = "macos"))]
use tauri_plugin_opener::OpenerExt;
use user_settings::{LoadedUserPreferences, StoredUserPreferences};
use window_manager::{compute_popup_anchor, AlphaMask32, PopupPlacement};
use window_perch::PerchSettingsStatus;

#[cfg(target_os = "macos")]
pub const DEFAULT_GLOBAL_SHORTCUT: &str = "Alt+Space";
#[cfg(not(target_os = "macos"))]
pub const DEFAULT_GLOBAL_SHORTCUT: &str = "Alt+S";

fn default_panel_shortcut_hint() -> &'static str {
    if cfg!(target_os = "macos") {
        "Option+Space"
    } else {
        "Alt+S"
    }
}
const OPTIMIZER_MIN_HEIGHT: f64 = 280.0;
const OPTIMIZER_AUTO_MAX_HEIGHT: f64 = 480.0;
const PET_INTERACTION_DEDUP_WINDOW: Duration = Duration::from_millis(260);
const POST_PET_DRAG_CLICK_SUPPRESS_WINDOW: Duration = Duration::from_millis(550);

fn initial_optimizer_height() -> f64 {
    OPTIMIZER_MIN_HEIGHT
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutStatus {
    pub shortcut: String,
    pub registered: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizerWindowBounds {
    pub logical_x: f64,
    pub logical_y: f64,
    pub logical_w: f64,
    #[serde(skip, default = "initial_optimizer_height")]
    pub logical_h: f64,
    pub customized: bool,
    #[serde(skip)]
    manual_height: bool,
    #[serde(skip)]
    expected_size: Option<tauri::LogicalSize<u32>>,
    #[serde(skip)]
    expected_position: Option<tauri::PhysicalPosition<i32>>,
}

impl Default for OptimizerWindowBounds {
    fn default() -> Self {
        Self {
            logical_x: 0.0,
            logical_y: 0.0,
            logical_w: 412.0,
            logical_h: initial_optimizer_height(),
            customized: false,
            manual_height: false,
            expected_size: None,
            expected_position: None,
        }
    }
}

impl OptimizerWindowBounds {
    fn fit_content_height(&mut self, measured: u32) -> bool {
        let height = f64::from(measured).clamp(OPTIMIZER_MIN_HEIGHT, OPTIMIZER_AUTO_MAX_HEIGHT);
        let changed = self.logical_h != height;
        self.logical_h = height;
        changed && !self.manual_height
    }

    fn record_external_resize(&mut self, size: tauri::LogicalSize<u32>) -> bool {
        let Some(previous) = self.expected_size.replace(size) else {
            return false;
        };
        self.manual_height |= previous.height != size.height;
        previous != size
    }
}

pub struct TrayMenuItems {
    pub toggle: MenuItem<Wry>,
    pub pause_companion: MenuItem<Wry>,
    pub persona_submenu: Submenu<Wry>,
    pub persona_checks: Vec<(String, CheckMenuItem<Wry>)>,
    pub tempo_submenu: Submenu<Wry>,
    pub tempo_checks: Vec<(String, CheckMenuItem<Wry>)>,
    pub mute_1h_check: CheckMenuItem<Wry>,
    pub open_persona_settings: MenuItem<Wry>,
    pub autostart: MenuItem<Wry>,
    pub reset: MenuItem<Wry>,
    pub quit: MenuItem<Wry>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CompanionQuickSwitchNotice {
    preset_id: Option<String>,
    tempo_mode: Option<String>,
    muted_1h: Option<bool>,
    bubble_text: String,
}

fn format_tray_autostart_label(enabled: bool, is_en: bool) -> &'static str {
    match (enabled, is_en) {
        (true, true) => "✓ Launch at Login: On",
        (false, true) => "○ Launch at Login: Off",
        (true, false) => "✓ 开机自动启动：已开启",
        (false, false) => "○ 开机自动启动：未开启",
    }
}

fn format_tray_companion_label(enabled: bool, is_en: bool) -> &'static str {
    match (enabled, is_en) {
        (true, true) => "✓ Companion & Typing SFX: On (Click to Pause)",
        (false, true) => "▶ Companion & Typing SFX: Paused (Click to Resume)",
        (true, false) => "✓ 伴写与打字音效：已开启（点击暂停）",
        (false, false) => "▶ 伴写与打字音效：已暂停（点击恢复）",
    }
}

fn format_mute_1h_label(active: bool, is_en: bool) -> &'static str {
    match (active, is_en) {
        (true, true) => "🔕 Speech Muted for 1h (Click to Resume)",
        (false, true) => "🔕 Mute Speech Bubbles for 1h",
        (true, false) => "🔕 已暂停气泡说话 1 小时（点击恢复）",
        (false, false) => "🔕 暂停气泡说话 1 小时",
    }
}

fn sync_tray_companion_label(state: &SharedAppState, enabled: bool) {
    let is_en = state.ui_locale_en.load(Ordering::Relaxed);
    if let Ok(guard) = state.tray_items.lock() {
        if let Some(items) = guard.as_ref() {
            let _ = items
                .pause_companion
                .set_text(format_tray_companion_label(enabled, is_en));
        }
    }
}

pub(crate) fn sync_tray_persona_and_tempo(app: &AppHandle) {
    let Ok(dir) = app.path().app_config_dir() else {
        return;
    };
    let summary = companion_config::read_overlay_summary(&dir);
    let now_ms = user_settings::now_unix_ms() as i64;
    let muted_now = summary.mute_until_ms.is_some_and(|until| until > now_ms);
    let state = app.state::<SharedAppState>();
    let is_en = state.ui_locale_en.load(Ordering::Relaxed);

    if let Ok(guard) = state.tray_items.lock() {
        if let Some(items) = guard.as_ref() {
            let _ = items.persona_submenu.set_text(if is_en {
                "Companion Persona"
            } else {
                "陪伴性格预设"
            });
            for (pid, item) in &items.persona_checks {
                let _ = item.set_checked(pid == &summary.active_preset_id);
                if let Some(spec) = companion_config::BUILTIN_PRESET_SPECS
                    .iter()
                    .find(|s| s.0 == pid)
                {
                    let _ = item.set_text(if is_en { spec.2 } else { spec.1 });
                }
            }
            let _ = items.tempo_submenu.set_text(if is_en {
                "Presence Tempo"
            } else {
                "陪伴打扰度"
            });
            for (tm, item) in &items.tempo_checks {
                let _ = item.set_checked(tm == &summary.tempo_mode);
                if let Some(spec) = companion_config::TEMPO_SPECS.iter().find(|s| s.0 == tm) {
                    let _ = item.set_text(if is_en { spec.2 } else { spec.1 });
                }
            }
            let _ = items.mute_1h_check.set_checked(muted_now);
            let _ = items
                .mute_1h_check
                .set_text(format_mute_1h_label(muted_now, is_en));
            let _ = items.open_persona_settings.set_text(if is_en {
                "Customize Persona & Tone Packs…"
            } else {
                "自定义性格微调与词包…"
            });
        }
    };
}

pub(crate) fn handle_companion_quick_menu_action(app: &AppHandle, menu_id: &str) -> bool {
    let state = app.state::<SharedAppState>();
    let is_en = state.ui_locale_en.load(Ordering::Relaxed);

    if menu_id == "open_companion_settings" {
        let _ = toggle_optimizer_window_internal(app, Some(true));
        let _ = app.emit("sena://open-companion-settings", ());
        return true;
    }

    if menu_id == "perch_self_check" {
        if let Ok(report) = diagnose_and_heal_perch_internal(app, true, "quick_menu") {
            state.audio.trigger(SfxCue::BubblePop);
            let hint = if is_en {
                report.user_hint_en
            } else {
                report.user_hint_zh
            };
            let _ = app.emit(
                "sena://companion-persona-switched",
                CompanionQuickSwitchNotice {
                    preset_id: None,
                    tempo_mode: None,
                    muted_1h: None,
                    bubble_text: format!("✦ {hint}"),
                },
            );
        }
        return true;
    }

    let Ok(dir) = app.path().app_config_dir() else {
        return false;
    };

    if let Some(pid) = menu_id.strip_prefix("persona:") {
        if companion_config::mutate_overlay_quick(&dir, Some(pid), None, None).is_ok() {
            sync_tray_persona_and_tempo(app);
            state.audio.trigger(SfxCue::BubblePop);
            let catchphrase = companion_config::preset_catchphrase_for_locale(pid, is_en)
                .unwrap_or(if is_en { "Ready!" } else { "就绪！" });
            let _ = app.emit("sena://companion-overlay-updated", ());
            let _ = app.emit(
                "sena://companion-persona-switched",
                CompanionQuickSwitchNotice {
                    preset_id: Some(pid.to_string()),
                    tempo_mode: None,
                    muted_1h: None,
                    bubble_text: format!("✦ {catchphrase}"),
                },
            );
        }
        return true;
    }

    if menu_id == "tempo:mute1h" {
        let now_ms = user_settings::now_unix_ms() as i64;
        if let Ok(summary) = companion_config::mutate_overlay_quick(&dir, None, None, Some(now_ms))
        {
            sync_tray_persona_and_tempo(app);
            state.audio.trigger(SfxCue::BubblePop);
            let muted = summary.mute_until_ms.is_some_and(|u| u > now_ms);
            let bubble_text = match (muted, is_en) {
                (true, true) => "✦ Speech muted for 1 hour (animations stay active)".to_string(),
                (false, true) => "✦ Speech bubbles resumed!".to_string(),
                (true, false) => "✦ 已开启 1 小时专注静音（仅做微动作不弹气泡）".to_string(),
                (false, false) => "✦ 已恢复陪伴气泡说话～".to_string(),
            };
            let _ = app.emit("sena://companion-overlay-updated", ());
            let _ = app.emit(
                "sena://companion-persona-switched",
                CompanionQuickSwitchNotice {
                    preset_id: None,
                    tempo_mode: None,
                    muted_1h: Some(muted),
                    bubble_text,
                },
            );
        }
        return true;
    }

    if let Some(tm) = menu_id.strip_prefix("tempo:") {
        if companion_config::mutate_overlay_quick(&dir, None, Some(tm), None).is_ok() {
            sync_tray_persona_and_tempo(app);
            state.audio.trigger(SfxCue::BubblePop);
            let label = companion_config::TEMPO_SPECS
                .iter()
                .find(|s| s.0 == tm)
                .map(|s| if is_en { s.2 } else { s.1 })
                .unwrap_or(tm);
            let _ = app.emit("sena://companion-overlay-updated", ());
            let _ = app.emit(
                "sena://companion-persona-switched",
                CompanionQuickSwitchNotice {
                    preset_id: None,
                    tempo_mode: Some(tm.to_string()),
                    muted_1h: None,
                    bubble_text: format!("✦ {label}"),
                },
            );
        }
        return true;
    }

    false
}

pub(crate) fn popup_pet_quick_menu_internal(app: &AppHandle) -> Result<(), String> {
    let pet_win = app
        .get_webview_window("pet")
        .ok_or_else(|| "未找到桌宠窗口".to_string())?;
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let summary = companion_config::read_overlay_summary(&dir);
    let now_ms = user_settings::now_unix_ms() as i64;
    let muted_now = summary.mute_until_ms.is_some_and(|u| u > now_ms);
    let is_en = app
        .state::<SharedAppState>()
        .ui_locale_en
        .load(Ordering::Relaxed);

    let persona_sub = Submenu::new(
        app,
        if is_en {
            "Companion Persona"
        } else {
            "陪伴性格预设"
        },
        true,
    )
    .map_err(|e| e.to_string())?;
    for (pid, zh, en, _, _) in companion_config::BUILTIN_PRESET_SPECS {
        let item = CheckMenuItem::with_id(
            app,
            format!("persona:{pid}"),
            if is_en { en } else { zh },
            true,
            pid == summary.active_preset_id,
            None::<&str>,
        )
        .map_err(|e| e.to_string())?;
        persona_sub.append(&item).map_err(|e| e.to_string())?;
    }

    let tempo_sub = Submenu::new(
        app,
        if is_en {
            "Presence Tempo"
        } else {
            "陪伴打扰度"
        },
        true,
    )
    .map_err(|e| e.to_string())?;
    for (tm, zh, en) in companion_config::TEMPO_SPECS {
        let item = CheckMenuItem::with_id(
            app,
            format!("tempo:{tm}"),
            if is_en { en } else { zh },
            true,
            tm == summary.tempo_mode,
            None::<&str>,
        )
        .map_err(|e| e.to_string())?;
        tempo_sub.append(&item).map_err(|e| e.to_string())?;
    }
    let sep = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;
    tempo_sub.append(&sep).map_err(|e| e.to_string())?;
    let mute_item = CheckMenuItem::with_id(
        app,
        "tempo:mute1h",
        format_mute_1h_label(muted_now, is_en),
        true,
        muted_now,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    tempo_sub.append(&mute_item).map_err(|e| e.to_string())?;

    let open_settings = MenuItem::with_id(
        app,
        "open_companion_settings",
        if is_en {
            "✦ Customize Persona & Tone Packs…"
        } else {
            "✦ 自定义性格微调与词包…"
        },
        true,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;

    let perch_self_check = MenuItem::with_id(
        app,
        "perch_self_check",
        if is_en {
            "🩺 Perch Self-Check & Heal"
        } else {
            "🩺 伴读自检与修复"
        },
        true,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;

    let open_panel = MenuItem::with_id(
        app,
        "toggle_opt",
        if is_en {
            "Open Prompt Optimizer"
        } else {
            "打开提示词优化面板"
        },
        true,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;

    let menu = Menu::with_items(
        app,
        &[
            &persona_sub,
            &tempo_sub,
            &perch_self_check,
            &open_settings,
            &open_panel,
        ],
    )
    .map_err(|e| e.to_string())?;
    pet_win.popup_menu(&menu).map_err(|e| e.to_string())
}

#[cfg(test)]
mod optimizer_bounds_tests {
    use super::*;

    #[test]
    fn first_open_starts_compact_before_the_webview_has_measured_its_content() {
        assert_eq!(OptimizerWindowBounds::default().logical_h, 280.0);
    }

    #[test]
    fn legacy_geometry_restores_the_users_width_and_position_but_starts_compact() {
        let saved: OptimizerWindowBounds = serde_json::from_str(
            r#"{"logicalX":200,"logicalY":80,"logicalW":460,"logicalH":620,"customized":true}"#,
        )
        .unwrap();
        assert_eq!((saved.logical_x, saved.logical_y, saved.logical_w), (200.0, 80.0, 460.0));
        assert!(saved.customized);
        assert_eq!(saved.logical_h, 280.0);
    }

    #[test]
    fn fitting_stops_at_the_original_height_and_shrinks_on_deletion() {
        let mut bounds = OptimizerWindowBounds::default();
        assert!(bounds.fit_content_height(357));
        assert_eq!(bounds.logical_h, 357.0);
        assert!(bounds.fit_content_height(750));
        assert_eq!(bounds.logical_h, 480.0);
        assert!(!bounds.fit_content_height(900));
        assert!(bounds.fit_content_height(200));
        assert_eq!(bounds.logical_h, 280.0);
    }

    #[test]
    fn automatic_resize_notifications_and_manual_width_changes_do_not_lock_height() {
        let mut bounds = OptimizerWindowBounds::default();
        bounds.expected_size = Some(tauri::LogicalSize::new(412, 357));
        assert!(!bounds.record_external_resize(tauri::LogicalSize::new(412, 357)));
        assert!(!bounds.manual_height);
        assert!(bounds.record_external_resize(tauri::LogicalSize::new(512, 357)));
        assert!(!bounds.manual_height);
        assert!(bounds.record_external_resize(tauri::LogicalSize::new(512, 640)));
        assert!(bounds.manual_height);
        assert!(!bounds.fit_content_height(400));
    }
}

pub struct SharedAppState {
    activity: Mutex<CompanionActivity>,
    pub magic: Mutex<magic_optimizer::MagicOptimizerController>,
    preference_store: Mutex<()>,
    companion_config: Mutex<ConfigReader>,
    pub audio: AudioEngineHandle,
    pub user_prefs: Mutex<StoredUserPreferences>,
    pub prefs_exists_on_disk: AtomicBool,
    pub ui_locale_en: AtomicBool,
    pub optimizer_visible_atomic: AtomicBool,
    pub optimizer_focused_atomic: AtomicBool,
    pub pet_focused_atomic: AtomicBool,
    pub pet_visible_atomic: AtomicBool,
    pub pet_actual_logical_pos: Mutex<Option<(f64, f64)>>,
    pub pet_monitor_x_bounds: Mutex<(f64, f64)>,
    pub optimizer_logical_rect: Mutex<(f64, f64, f64, f64)>,
    pub last_pet_click_open_at: Mutex<Option<Instant>>,
    pub last_pet_pat_at: Mutex<Option<Instant>>,
    pub last_pet_drag_at: Mutex<Option<Instant>>,
    pub touch_combo: Mutex<TouchComboTracker>,
    pub alpha_mask: Mutex<AlphaMask32>,
    pub pinned: Mutex<bool>,
    pub active_shortcut: Mutex<String>,
    pub shortcut_error: Mutex<Option<String>>,
    pub active_magic_shortcut: Mutex<String>,
    pub magic_shortcut_error: Mutex<Option<String>>,
    pub tray_items: Mutex<Option<TrayMenuItems>>,
    pub previous_frontmost_pid: Mutex<Option<i32>>,
    pub optimizer_bounds: Mutex<OptimizerWindowBounds>,
    pub bounds_file_path: Mutex<Option<PathBuf>>,
    pub suppress_opt_event_record: AtomicBool,
    pub suppress_pet_move_sync: AtomicBool,
    pub fullscreen_auto_hidden: AtomicBool,
    pub star_bubble_height_px: std::sync::atomic::AtomicU32,
    pub star_session_counted: AtomicBool,
    pub pet_dormant_atomic: AtomicBool,
    pub cached_monitor_work_area: Mutex<(i32, i32, i32, i32, f64)>,
    pub bounds_save_seq: std::sync::Arc<std::sync::atomic::AtomicU64>,
}

fn try_claim_dedup_slot(slot: &Mutex<Option<Instant>>, window: Duration) -> bool {
    let now = Instant::now();
    if let Ok(mut guard) = slot.lock() {
        if let Some(prev) = *guard {
            if now.saturating_duration_since(prev) < window {
                return false;
            }
        }
        *guard = Some(now);
        return true;
    }
    false
}

pub(crate) fn record_external_pid_before_pet_interaction(state: &SharedAppState) {
    #[cfg(target_os = "macos")]
    {
        let our_pid = std::process::id() as i32;
        let ext_pid = macos_native::with_autorelease_pool(|| {
            macos_native::get_frontmost_external_pid(our_pid)
        })
        .or_else(|| {
            state
                .activity
                .lock()
                .ok()
                .and_then(|act| act.last_external_pid)
        });
        if let Some(pid) = ext_pid {
            if let Ok(mut guard) = state.previous_frontmost_pid.lock() {
                *guard = Some(pid);
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        let our_pid = std::process::id() as i32;
        let ext_pid = windows_native::get_frontmost_external_pid(our_pid).or_else(|| {
            state
                .activity
                .lock()
                .ok()
                .and_then(|act| act.last_external_pid)
        });
        if let Some(pid) = ext_pid {
            if let Ok(mut guard) = state.previous_frontmost_pid.lock() {
                *guard = Some(pid);
            }
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = state;
    }
}

pub(crate) fn is_optimizer_covering_logical_point(app: &AppHandle, lx: f64, ly: f64) -> bool {
    let state = app.state::<SharedAppState>();
    if !state.optimizer_visible_atomic.load(Ordering::Acquire) {
        return false;
    }
    if let Ok(guard) = state.optimizer_logical_rect.lock() {
        let (ox, oy, ow, oh) = *guard;
        if ow > 1.0 && oh > 1.0 {
            return lx >= ox - 2.0
                && lx <= ox + ow + 2.0
                && ly >= oy - 2.0
                && ly <= oy + oh + 2.0;
        }
    }
    false
}

pub(crate) fn mark_pet_drag_activity(state: &SharedAppState, now: Instant) {
    if let Ok(mut guard) = state.last_pet_drag_at.lock() {
        *guard = Some(now);
    }
}

pub(crate) fn is_pet_click_suppressed_by_recent_drag(state: &SharedAppState, now: Instant) -> bool {
    if state.activity.lock().is_ok_and(|act| act.perch.dragging) {
        return true;
    }
    state
        .last_pet_drag_at
        .lock()
        .ok()
        .and_then(|g| *g)
        .is_some_and(|t| now.saturating_duration_since(t) < POST_PET_DRAG_CLICK_SUPPRESS_WINDOW)
}

pub(crate) fn dispatch_deduped_pet_click_open_optimizer(app: &AppHandle) -> Option<PopupPlacement> {
    let state = app.state::<SharedAppState>();
    if is_pet_click_suppressed_by_recent_drag(&state, Instant::now()) {
        return None;
    }
    if !try_claim_dedup_slot(&state.last_pet_click_open_at, PET_INTERACTION_DEDUP_WINDOW) {
        return None;
    }
    toggle_optimizer_window_internal(app, Some(true)).ok()
}

const TOUCH_COMBO_WINDOW: Duration = Duration::from_millis(4500);
const TOUCH_COMBO_COOLDOWN: Duration = Duration::from_millis(8000);
const TOUCH_COMBO_THRESHOLD: u8 = 3;

#[derive(Debug, Default)]
pub struct TouchComboTracker {
    hits: [Option<Instant>; 3],
    len: usize,
    cooldown_until: Option<Instant>,
}

impl TouchComboTracker {
    pub fn record_hit(&mut self, now: Instant) -> (u8, bool) {
        let mut kept = [None; 3];
        let mut k = 0usize;
        for i in 0..self.len {
            if let Some(t) = self.hits[i] {
                if now.saturating_duration_since(t) <= TOUCH_COMBO_WINDOW {
                    if k < 2 {
                        kept[k] = Some(t);
                        k += 1;
                    } else {
                        kept[0] = kept[1];
                        kept[1] = Some(t);
                    }
                }
            }
        }
        kept[k] = Some(now);
        k += 1;
        self.hits = kept;
        self.len = k;

        let in_cooldown = self.cooldown_until.is_some_and(|until| now < until);
        if !in_cooldown && (k as u8) >= TOUCH_COMBO_THRESHOLD {
            self.hits = [None; 3];
            self.len = 0;
            self.cooldown_until = Some(now + TOUCH_COMBO_COOLDOWN);
            return (TOUCH_COMBO_THRESHOLD, true);
        }
        (k as u8, false)
    }
}

#[cfg(test)]
mod touch_combo_tests {
    use super::*;

    #[test]
    fn touch_combo_escalates_on_third_hit_and_respects_window_and_cooldown() {
        let mut tracker = TouchComboTracker::default();
        let t0 = Instant::now();
        assert_eq!(tracker.record_hit(t0), (1, false));
        assert_eq!(tracker.record_hit(t0 + Duration::from_millis(900)), (2, false));
        assert_eq!(tracker.record_hit(t0 + Duration::from_millis(1800)), (3, true));

        // Cooldown suppresses re-escalation for 8s
        let cd = t0 + Duration::from_millis(2400);
        assert_eq!(tracker.record_hit(cd), (1, false));
        assert_eq!(tracker.record_hit(cd + Duration::from_millis(600)), (2, false));
        assert_eq!(tracker.record_hit(cd + Duration::from_millis(1200)), (3, false));

        // After window + cooldown expire, 3 fresh hits escalate cleanly again
        let fresh = t0 + Duration::from_secs(12);
        assert_eq!(tracker.record_hit(fresh), (1, false));
        assert_eq!(tracker.record_hit(fresh + Duration::from_secs(2)), (2, false));
        assert_eq!(tracker.record_hit(fresh + Duration::from_secs(4)), (3, true));
    }
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
struct PetTouchFeedbackPayload {
    zone: window_manager::PetTouchZone,
    combo_count: u8,
    combo_triggered: bool,
}

pub(crate) fn dispatch_deduped_pet_touch(
    app: &AppHandle,
    zone: window_manager::PetTouchZone,
) -> bool {
    let state = app.state::<SharedAppState>();
    if is_pet_click_suppressed_by_recent_drag(&state, Instant::now()) {
        return false;
    }
    if !try_claim_dedup_slot(&state.last_pet_pat_at, PET_INTERACTION_DEDUP_WINDOW) {
        return false;
    }
    let (combo_count, combo_triggered) = state
        .touch_combo
        .lock()
        .map(|mut g| g.record_hit(Instant::now()))
        .unwrap_or((1, false));
    let cue = if combo_triggered {
        SfxCue::PetCombo
    } else {
        match zone {
            window_manager::PetTouchZone::Head => SfxCue::PetPat,
            window_manager::PetTouchZone::Cheek => SfxCue::PetPokeCheek,
            window_manager::PetTouchZone::Tail => SfxCue::PetTailFlick,
        }
    };
    state.audio.trigger(cue);
    let _ = app.emit(
        "sena://pet-touch-feedback",
        PetTouchFeedbackPayload {
            zone,
            combo_count,
            combo_triggered,
        },
    );
    if zone == window_manager::PetTouchZone::Head && !combo_triggered {
        let _ = app.emit("sena://pet-pat-feedback", ());
    }
    let opt_visible = state.optimizer_visible_atomic.load(Ordering::Acquire);
    if !opt_visible {
        state.pet_focused_atomic.store(false, Ordering::Release);
        #[cfg(target_os = "macos")]
        {
            let prev_pid = state
                .previous_frontmost_pid
                .lock()
                .ok()
                .and_then(|g| *g)
                .or_else(|| {
                    state
                        .activity
                        .lock()
                        .ok()
                        .and_then(|act| act.last_external_pid)
                });
            if let Some(pid) = prev_pid {
                macos_native::restore_focus_to_pid(pid);
            }
        }
        #[cfg(target_os = "windows")]
        {
            let prev_pid = state
                .previous_frontmost_pid
                .lock()
                .ok()
                .and_then(|g| *g)
                .or_else(|| {
                    state
                        .activity
                        .lock()
                        .ok()
                        .and_then(|act| act.last_external_pid)
                });
            if let Some(pid) = prev_pid {
                windows_native::restore_focus_to_pid(pid);
            }
        }
    }
    true
}

#[allow(dead_code)]
pub(crate) fn dispatch_deduped_pet_pat(app: &AppHandle) -> bool {
    dispatch_deduped_pet_touch(app, window_manager::PetTouchZone::Head)
}

#[cfg(target_os = "macos")]
pub(crate) mod macos_native {
    use std::ffi::{c_char, c_void, CString};

    #[link(name = "AppKit", kind = "framework")]
    extern "C" {}

    #[link(name = "objc", kind = "dylib")]
    extern "C" {
        fn objc_getClass(name: *const c_char) -> *const c_void;
        fn sel_registerName(name: *const c_char) -> *const c_void;
        fn objc_msgSend();
    }

    /// Tokio worker threads do not run an AppKit event loop to drain temporary
    /// Objective-C objects returned by NSWorkspace and NSPasteboard.
    pub fn with_autorelease_pool<T>(read: impl FnOnce() -> T) -> T {
        struct Pool(*const c_void);
        impl Drop for Pool {
            fn drop(&mut self) {
                unsafe {
                    let drain: unsafe extern "C" fn(*const c_void, *const c_void) =
                        std::mem::transmute(objc_msgSend as *const ());
                    drain(self.0, sel_registerName(b"drain\0".as_ptr().cast()));
                }
            }
        }
        let _pool = unsafe {
            let create: unsafe extern "C" fn(*const c_void, *const c_void) -> *const c_void =
                std::mem::transmute(objc_msgSend as *const ());
            Pool(create(
                objc_getClass(b"NSAutoreleasePool\0".as_ptr().cast()),
                sel_registerName(b"new\0".as_ptr().cast()),
            ))
        };
        read()
    }

    pub fn write_clipboard_utf8(text: &str) -> Result<(), String> {
        let c_text = CString::new(text).map_err(|_| "剪贴板文本包含非法空字符".to_string())?;
        unsafe {
            let pb_cls = objc_getClass(b"NSPasteboard\0".as_ptr() as *const c_char);
            let str_cls = objc_getClass(b"NSString\0".as_ptr() as *const c_char);
            if pb_cls.is_null() || str_cls.is_null() {
                return Err("无法访问系统 NSPasteboard".to_string());
            }

            let msg_obj_0: unsafe extern "C" fn(*const c_void, *const c_void) -> *const c_void =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_int_0: unsafe extern "C" fn(*const c_void, *const c_void) -> isize =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_str: unsafe extern "C" fn(
                *const c_void,
                *const c_void,
                *const c_char,
            ) -> *const c_void = std::mem::transmute(objc_msgSend as *const ());
            let msg_set: unsafe extern "C" fn(
                *const c_void,
                *const c_void,
                *const c_void,
                *const c_void,
            ) -> bool = std::mem::transmute(objc_msgSend as *const ());

            let pb = msg_obj_0(
                pb_cls,
                sel_registerName(b"generalPasteboard\0".as_ptr() as *const c_char),
            );
            if pb.is_null() {
                return Err("获取 generalPasteboard 失败".to_string());
            }

            let prev_count = msg_int_0(
                pb,
                sel_registerName(b"changeCount\0".as_ptr() as *const c_char),
            );
            let _ = msg_int_0(
                pb,
                sel_registerName(b"clearContents\0".as_ptr() as *const c_char),
            );

            let sel_utf8 = sel_registerName(b"stringWithUTF8String:\0".as_ptr() as *const c_char);
            let ns_val = msg_str(str_cls, sel_utf8, c_text.as_ptr());
            let ns_type = msg_str(
                str_cls,
                sel_utf8,
                b"public.utf8-plain-text\0".as_ptr() as *const c_char,
            );
            if ns_val.is_null() || ns_type.is_null() {
                return Err("构造 NSString 失败".to_string());
            }

            let ok = msg_set(
                pb,
                sel_registerName(b"setString:forType:\0".as_ptr() as *const c_char),
                ns_val,
                ns_type,
            );
            let after_count = msg_int_0(
                pb,
                sel_registerName(b"changeCount\0".as_ptr() as *const c_char),
            );
            if ok && after_count != prev_count {
                Ok(())
            } else {
                Err("写入系统剪贴板失败".to_string())
            }
        }
    }

    pub fn get_frontmost_pid() -> Option<i32> {
        unsafe {
            let ws_cls = objc_getClass(b"NSWorkspace\0".as_ptr() as *const c_char);
            if ws_cls.is_null() {
                return None;
            }
            let msg_obj_0: unsafe extern "C" fn(*const c_void, *const c_void) -> *const c_void =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_pid: unsafe extern "C" fn(*const c_void, *const c_void) -> i32 =
                std::mem::transmute(objc_msgSend as *const ());

            let ws = msg_obj_0(
                ws_cls,
                sel_registerName(b"sharedWorkspace\0".as_ptr() as *const c_char),
            );
            if ws.is_null() {
                return None;
            }
            let front_app = msg_obj_0(
                ws,
                sel_registerName(b"frontmostApplication\0".as_ptr() as *const c_char),
            );
            if front_app.is_null() {
                return None;
            }
            let pid = msg_pid(
                front_app,
                sel_registerName(b"processIdentifier\0".as_ptr() as *const c_char),
            );
            (pid > 0).then_some(pid)
        }
    }

    pub fn get_frontmost_external_pid(our_pid: i32) -> Option<i32> {
        get_frontmost_pid().filter(|&pid| pid != our_pid)
    }

    pub fn restore_focus_to_pid(pid: i32) {
        if pid <= 0 {
            return;
        }
        unsafe {
            let run_cls = objc_getClass(b"NSRunningApplication\0".as_ptr() as *const c_char);
            if run_cls.is_null() {
                return;
            }
            let msg_with_pid: unsafe extern "C" fn(
                *const c_void,
                *const c_void,
                i32,
            ) -> *const c_void = std::mem::transmute(objc_msgSend as *const ());
            let msg_activate: unsafe extern "C" fn(*const c_void, *const c_void, usize) -> bool =
                std::mem::transmute(objc_msgSend as *const ());

            let app_ref = msg_with_pid(
                run_cls,
                sel_registerName(
                    b"runningApplicationWithProcessIdentifier:\0".as_ptr() as *const c_char,
                ),
                pid,
            );
            if !app_ref.is_null() {
                let _ = msg_activate(
                    app_ref,
                    sel_registerName(b"activateWithOptions:\0".as_ptr() as *const c_char),
                    1usize << 1,
                );
            }
        }
    }

    pub fn configure_fullscreen_auxiliary_window(ns_win: *mut c_void, is_pet: bool) {
        if ns_win.is_null() {
            return;
        }
        unsafe {
            let msg_set_usize: unsafe extern "C" fn(*mut c_void, *const c_void, usize) =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_set_isize: unsafe extern "C" fn(*mut c_void, *const c_void, isize) =
                std::mem::transmute(objc_msgSend as *const ());

            let behavior: usize = (1 << 0) | (1 << 4) | (1 << 8);
            msg_set_usize(
                ns_win,
                sel_registerName(b"setCollectionBehavior:\0".as_ptr() as *const c_char),
                behavior,
            );
            let level: isize = if is_pet { 25 } else { 26 };
            msg_set_isize(
                ns_win,
                sel_registerName(b"setLevel:\0".as_ptr() as *const c_char),
                level,
            );
        }
    }
}

/// 一块显示器在“桌宠逻辑坐标”中的位置。
/// - macOS：逻辑坐标即 CG 全局点坐标，`lx = phys_x / scale` 本身无缝，保持原样；
/// - Windows/Linux：逻辑原点来自 `monitor_layout` 的无缝布局，混合 DPI 下各屏逻辑矩形互不重叠，
///   与 `windows_native` 的光标/UIA 换算使用同一份布局，往返不会换屏。
#[derive(Clone, Copy)]
#[cfg_attr(target_os = "macos", allow(dead_code))]
struct MonitorLogicalBox {
    phys_x: i32,
    phys_y: i32,
    phys_w: i32,
    phys_h: i32,
    scale: f64,
    lx: f64,
    ly: f64,
    lw: f64,
    lh: f64,
}

#[cfg(not(target_os = "macos"))]
impl MonitorLogicalBox {
    fn from_laid_out(m: &monitor_layout::LaidOutMonitor) -> Self {
        Self {
            phys_x: m.phys.x,
            phys_y: m.phys.y,
            phys_w: m.phys.w,
            phys_h: m.phys.h,
            scale: m.phys.scale,
            lx: m.lx,
            ly: m.ly,
            lw: m.lw(),
            lh: m.lh(),
        }
    }

    fn as_laid_out(&self) -> monitor_layout::LaidOutMonitor {
        monitor_layout::LaidOutMonitor {
            phys: monitor_layout::PhysMonitor::new(
                self.phys_x,
                self.phys_y,
                self.phys_w,
                self.phys_h,
                self.scale,
            ),
            lx: self.lx,
            ly: self.ly,
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn monitor_boxes_from_physical(monitors: &[monitor_layout::PhysMonitor]) -> Vec<MonitorLogicalBox> {
    monitor_layout::layout_monitors(monitors)
        .iter()
        .map(MonitorLogicalBox::from_laid_out)
        .collect()
}

#[cfg(not(target_os = "macos"))]
fn laid_out_monitors(monitors: &[MonitorLogicalBox]) -> Vec<monitor_layout::LaidOutMonitor> {
    monitors.iter().map(MonitorLogicalBox::as_laid_out).collect()
}

fn collect_monitors(win: &tauri::WebviewWindow) -> Vec<MonitorLogicalBox> {
    let mut out = Vec::new();
    if let Ok(list) = win.available_monitors() {
        #[cfg(target_os = "macos")]
        {
            for m in list {
                let scale = m.scale_factor().max(1.0);
                let p = m.position();
                let s = m.size();
                out.push(MonitorLogicalBox {
                    phys_x: p.x,
                    phys_y: p.y,
                    phys_w: s.width as i32,
                    phys_h: s.height as i32,
                    scale,
                    lx: (p.x as f64) / scale,
                    ly: (p.y as f64) / scale,
                    lw: (s.width as f64) / scale,
                    lh: (s.height as f64) / scale,
                });
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            let phys: Vec<monitor_layout::PhysMonitor> = list
                .iter()
                .map(|m| {
                    let p = m.position();
                    let s = m.size();
                    monitor_layout::PhysMonitor::new(
                        p.x,
                        p.y,
                        s.width as i32,
                        s.height as i32,
                        m.scale_factor(),
                    )
                })
                .collect();
            out = monitor_boxes_from_physical(&phys);
        }
    }
    if out.is_empty() {
        let scale = win.scale_factor().unwrap_or(2.0).max(1.0);
        out.push(MonitorLogicalBox {
            phys_x: 0,
            phys_y: 0,
            phys_w: (1440.0 * scale).round() as i32,
            phys_h: (900.0 * scale).round() as i32,
            scale,
            lx: 0.0,
            ly: 0.0,
            lw: 1440.0,
            lh: 900.0,
        });
    }
    out
}

pub(crate) fn update_pet_monitor_horizontal_bounds(app: &AppHandle) {
    let Some(pet_win) = app.get_webview_window("pet") else {
        return;
    };
    let monitors = collect_monitors(&pet_win);
    let state = app.state::<SharedAppState>();
    let probe = state
        .pet_actual_logical_pos
        .lock()
        .ok()
        .and_then(|g| *g)
        .unwrap_or((900.0, 620.0));
    let cx = probe.0 + 90.0;
    let cy = probe.1 + 110.0;
    let mon = monitors
        .iter()
        .find(|m| cx >= m.lx && cx <= m.lx + m.lw && cy >= m.ly && cy <= m.ly + m.lh)
        .unwrap_or(&monitors[0]);
    let min_x = mon.lx + 16.0;
    let max_x = (mon.lx + mon.lw - 196.0).max(min_x);
    if let Ok(mut guard) = state.pet_monitor_x_bounds.lock() {
        *guard = (min_x, max_x);
    }
    if let Ok(Some(cur_mon)) = pet_win.current_monitor() {
        let work = cur_mon.work_area();
        if let Ok(mut wg) = state.cached_monitor_work_area.lock() {
            *wg = (
                work.position.x,
                work.position.y,
                work.size.width as i32,
                work.size.height as i32,
                cur_mon.scale_factor().max(1.0),
            );
        }
    }
}

/// 桌宠逻辑左上角 → 物理 `set_position` 坐标。
/// 用贴靠点（桌宠趴在输入框上沿的抓握点）所在屏的仿射还原整窗位置：贴靠点来自 UIA 输入框矩形，
/// 它在哪块屏，桌宠就应该按哪块屏的缩放落位。布局保证包含该点的屏唯一，所以不会被还原到别的屏。
#[cfg(not(target_os = "macos"))]
fn pet_physical_position(monitors: &[MonitorLogicalBox], lx: f64, ly: f64) -> (i32, i32) {
    let layout = laid_out_monitors(monitors);
    let grip_x = lx + window_perch::PET_RIM_ANCHOR_X;
    let grip_y = ly + window_perch::PET_RIM_ANCHOR_Y;
    let target = layout
        .iter()
        .position(|m| m.contains_logical(grip_x, grip_y))
        .or_else(|| layout.iter().position(|m| m.contains_logical(lx, ly)))
        .or_else(|| monitor_layout::index_at_logical(&layout, grip_x, grip_y));
    let Some(i) = target else {
        return (lx.round() as i32, ly.round() as i32);
    };
    let (px, py) = layout[i].logical_to_phys(lx, ly);
    (px.round() as i32, py.round() as i32)
}

#[cfg(all(test, not(target_os = "macos")))]
mod pet_position_mixed_dpi_tests {
    use super::*;
    use crate::monitor_layout::{self, PhysMonitor};
    use crate::window_perch::{PET_RIM_ANCHOR_X, PET_RIM_ANCHOR_Y};

    fn primary() -> PhysMonitor {
        PhysMonitor::new(0, 0, 2560, 1440, 1.0)
    }

    fn right_secondary_150() -> PhysMonitor {
        PhysMonitor::new(2560, 0, 3840, 2160, 1.5)
    }

    fn left_secondary_150_negative() -> PhysMonitor {
        PhysMonitor::new(-3840, -720, 3840, 2160, 1.5)
    }

    /// UIA 输入框物理矩形 → 逻辑贴靠点 → 桌宠逻辑左上角 → `set_position` 物理坐标，
    /// 再按贴靠屏的缩放把抓握点换回物理坐标：误差 < 1px，且仍在输入框所在的屏。
    fn assert_perch_roundtrip(boxes: &[MonitorLogicalBox], rect: (i32, i32, i32, i32)) {
        let layout = laid_out_monitors(boxes);
        let rect_mon = monitor_layout::index_at_phys(
            &layout,
            f64::from(rect.0 + (rect.2 - rect.0) / 2),
            f64::from(rect.1 + (rect.3 - rect.1) / 2),
        )
        .unwrap();
        let (l, t, r, _) =
            monitor_layout::phys_rect_to_logical(&layout, rect.0, rect.1, rect.2, rect.3).unwrap();
        let grip = ((l + r) / 2.0, t);
        let pet = (grip.0 - PET_RIM_ANCHOR_X, grip.1 - PET_RIM_ANCHOR_Y);

        let (px, py) = pet_physical_position(boxes, pet.0, pet.1);

        let scale = layout[rect_mon].phys.scale;
        let grip_back = (
            f64::from(px) + PET_RIM_ANCHOR_X * scale,
            f64::from(py) + PET_RIM_ANCHOR_Y * scale,
        );
        let want = (f64::from(rect.0 + rect.2) / 2.0, f64::from(rect.1));
        assert!(
            (grip_back.0 - want.0).abs() < 1.0 && (grip_back.1 - want.1).abs() < 1.0,
            "rect {rect:?}: grip came back at {grip_back:?}, expected {want:?}"
        );
        assert_eq!(
            monitor_layout::index_at_phys(&layout, grip_back.0, grip_back.1),
            Some(rect_mon),
            "rect {rect:?}: pet landed on another monitor"
        );
        // 反向：窗口物理原点经 `physical_to_logical_in_boxes` 也回到同一逻辑点（拖拽结束、Moved 事件路径）。
        let (lx, ly) = physical_to_logical_in_boxes(boxes, px, py);
        let origin_mon = monitor_layout::index_at_phys(&layout, f64::from(px), f64::from(py)).unwrap();
        if origin_mon == rect_mon {
            assert!((lx - pet.0).abs() * scale < 1.0 && (ly - pet.1).abs() * scale < 1.0);
        }
    }

    #[test]
    fn perch_roundtrip_on_right_secondary_at_150pct() {
        let boxes = monitor_boxes_from_physical(&[primary(), right_secondary_150()]);
        for rect in [
            (2600, 1800, 3500, 1900), // 副屏靠左：旧方案下会被还原到主屏
            (2570, 600, 3000, 660),
            (5000, 400, 6300, 520),
            (2000, 700, 2500, 760), // 主屏靠右：桌宠窗口逻辑上伸进副屏，但抓握点仍在主屏
            (300, 1200, 1500, 1300),
        ] {
            assert_perch_roundtrip(&boxes, rect);
        }
    }

    #[test]
    fn perch_roundtrip_on_left_secondary_with_negative_origin() {
        let boxes = monitor_boxes_from_physical(&[left_secondary_150_negative(), primary()]);
        for rect in [
            (-3700, 1200, -2800, 1300),
            (-900, -600, -100, -500),
            (-600, 300, -20, 360),
            (40, 900, 900, 960),
        ] {
            assert_perch_roundtrip(&boxes, rect);
        }
    }

    /// 飞行插值（`step_flight` 的 ease-out 直线段）跨屏：抓握点物理 x 单调前进，只换一次屏，不会弹回主屏。
    #[test]
    fn flight_across_mixed_dpi_boundary_is_monotonic_and_switches_monitor_once() {
        let boxes = monitor_boxes_from_physical(&[primary(), right_secondary_150()]);
        let layout = laid_out_monitors(&boxes);
        let start = (1800.0, 1000.0);
        let target = (2792.7, 1022.0);
        let mut last_grip_x = f64::NEG_INFINITY;
        let mut last_mon = None;
        let mut switches = 0;
        for step in 0..=60_i32 {
            let p = f64::from(step) / 60.0;
            let ease = 1.0 - (1.0 - p).powi(3);
            let pet = (start.0 + (target.0 - start.0) * ease, start.1 + (target.1 - start.1) * ease);
            let grip = (pet.0 + PET_RIM_ANCHOR_X, pet.1 + PET_RIM_ANCHOR_Y);
            let mon = monitor_layout::index_at_logical(&layout, grip.0, grip.1).unwrap();
            let (px, _) = pet_physical_position(&boxes, pet.0, pet.1);
            let grip_x = f64::from(px) + PET_RIM_ANCHOR_X * layout[mon].phys.scale;
            assert!(grip_x + 1.0 >= last_grip_x, "flight jumped backwards at step {step}");
            last_grip_x = grip_x;
            if last_mon.is_some_and(|m| m != mon) {
                switches += 1;
            }
            last_mon = Some(mon);
        }
        assert_eq!(switches, 1);
        assert_eq!(last_mon, Some(1));
    }
}

#[cfg(target_os = "macos")]
fn mac_pet_position(x: f64, y: f64) -> tauri::Position {
    tauri::LogicalPosition::new(x, y).into()
}

#[cfg(all(test, target_os = "macos"))]
mod pet_position_tests {
    use super::*;

    #[test]
    fn ax_point_survives_a_crossing_in_both_dpi_directions() {
        for scale in [1.0, 2.0] {
            for (x, y) in [(1600.0, 240.0), (600.0, -28.0)] {
                let target = mac_pet_position(x, y).to_logical::<f64>(scale);
                assert_eq!((target.x, target.y), (x, y));
            }
        }
    }
}

#[cfg(target_os = "macos")]
fn physical_to_logical_on_monitors(win: &tauri::WebviewWindow, px: i32, py: i32) -> (f64, f64) {
    let position =
        tauri::PhysicalPosition::new(px, py).to_logical::<f64>(win.scale_factor().unwrap_or(1.0));
    (position.x, position.y)
}

#[cfg(not(target_os = "macos"))]
fn physical_to_logical_on_monitors(win: &tauri::WebviewWindow, px: i32, py: i32) -> (f64, f64) {
    physical_to_logical_in_boxes(&collect_monitors(win), px, py)
}

#[cfg(not(target_os = "macos"))]
fn physical_to_logical_in_boxes(monitors: &[MonitorLogicalBox], px: i32, py: i32) -> (f64, f64) {
    monitor_layout::phys_to_logical(&laid_out_monitors(monitors), px as f64, py as f64)
        .unwrap_or((px as f64, py as f64))
}

/// 单事务双窗同步提交：在同一主线程拍点内直接依据内存权威坐标与缓存屏幕工作区同步移动 `pet` 与未解绑的 `optimizer`，
/// 根除 `WindowEvent::Moved` 二次回调中 6 次跨 WindowServer 查询导致的双窗橡皮筋脱节与主线程卡顿。
fn apply_pet_logical_position(app: &AppHandle, logical_x: f64, logical_y: f64) {
    let state = app.state::<SharedAppState>();
    if let Ok(mut guard) = state.pet_actual_logical_pos.lock() {
        *guard = Some((logical_x, logical_y));
    }
    state.suppress_pet_move_sync.store(true, Ordering::Release);
    if let Some(pet_win) = app.get_webview_window("pet") {
        #[cfg(target_os = "macos")]
        let (position, pet_phys_origin) = (mac_pet_position(logical_x, logical_y), None::<(i32, i32)>);
        #[cfg(not(target_os = "macos"))]
        let (position, pet_phys_origin) = {
            let (x, y) = pet_physical_position(&collect_monitors(&pet_win), logical_x, logical_y);
            (
                tauri::Position::Physical(tauri::PhysicalPosition::new(x, y)),
                Some((x, y)),
            )
        };
        let _ = pet_win.set_position(position);

        if state.optimizer_visible_atomic.load(Ordering::Acquire) {
            let opt_meta = state
                .optimizer_bounds
                .lock()
                .ok()
                .filter(|b| !b.customized)
                .map(|b| tauri::LogicalSize::new(b.logical_w, b.logical_h));
            if let (Some(logical_size), Some(opt_win)) =
                (opt_meta, app.get_webview_window("optimizer"))
            {
                let (work_x, work_y, work_w, work_h, scale) = state
                    .cached_monitor_work_area
                    .lock()
                    .map(|g| *g)
                    .unwrap_or((0, 25, 1920, 1055, 2.0));
                // Windows/Linux 的逻辑原点来自无缝布局，副屏上 `logical * scale` 不再等于物理坐标，
                // 直接用刚刚算出的物理落点。
                let (pet_px, pet_py) = pet_phys_origin.unwrap_or((
                    (logical_x * scale).round() as i32,
                    (logical_y * scale).round() as i32,
                ));
                let pet_pw = (180.0 * scale).round() as i32;
                let pet_ph = (220.0 * scale).round() as i32;
                let opt_phys = logical_size.to_physical::<u32>(scale);
                let placement = compute_popup_anchor(
                    pet_px,
                    pet_py,
                    pet_pw,
                    pet_ph,
                    opt_phys.width as i32,
                    opt_phys.height as i32,
                    work_x,
                    work_y,
                    work_w,
                    work_h,
                );
                let _ = apply_optimizer_frame(&opt_win, logical_size, placement, scale);
            }
        }
    }
    state.suppress_pet_move_sync.store(false, Ordering::Release);
}

/// 300ms 防抖后台异步持久化：彻底移除拖拽/缩放面板期间的主线程同步磁盘 `fs::write` 阻塞
fn save_optimizer_bounds_to_disk(state: &SharedAppState) {
    let path_opt = state.bounds_file_path.lock().ok().and_then(|g| g.clone());
    let bounds_opt = state.optimizer_bounds.lock().ok().map(|g| g.clone());
    let (Some(path), Some(bounds)) = (path_opt, bounds_opt) else {
        return;
    };
    let seq_arc = state.bounds_save_seq.clone();
    let ticket = seq_arc.fetch_add(1, Ordering::AcqRel) + 1;
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(300));
        if seq_arc.load(Ordering::Acquire) != ticket {
            return;
        }
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string_pretty(&bounds) {
            let _ = fs::write(path, json);
        }
    });
}

fn apply_optimizer_frame(
    opt_win: &tauri::WebviewWindow,
    size: tauri::LogicalSize<f64>,
    placement: PopupPlacement,
    target_scale: f64,
) -> Result<PopupPlacement, String> {
    let state = opt_win.state::<SharedAppState>();
    let position = tauri::PhysicalPosition::new(placement.x, placement.y);
    let intended_size = size.cast::<u32>();
    if let Ok(mut bounds) = state.optimizer_bounds.lock() {
        bounds.expected_position = Some(position);
        bounds.expected_size = Some(intended_size);
    }
    #[cfg(target_os = "macos")]
    let logical_pos = {
        let p = position.to_logical::<f64>(target_scale.max(1.0));
        (p.x, p.y)
    };
    // 与光标逻辑坐标同一空间（无缝布局），否则副屏上的面板遮挡判断会错位。
    #[cfg(not(target_os = "macos"))]
    let logical_pos = physical_to_logical_on_monitors(opt_win, placement.x, placement.y);
    if let Ok(mut rect_guard) = state.optimizer_logical_rect.lock() {
        *rect_guard = (logical_pos.0, logical_pos.1, size.width, size.height);
    }
    state.suppress_opt_event_record.store(true, Ordering::Relaxed);
    let apply = || -> tauri::Result<()> {
        if opt_win.outer_size()?.to_logical::<u32>(opt_win.scale_factor()?) != intended_size {
            opt_win.set_size(size)?;
        }
        #[cfg(target_os = "macos")]
        {
            let target = position.to_logical::<f64>(target_scale);
            let current = opt_win.outer_position()?.to_logical::<f64>(opt_win.scale_factor()?);
            if (target.x - current.x).abs() >= 0.5 || (target.y - current.y).abs() >= 0.5 {
                opt_win.set_position(target)?;
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = target_scale;
            if opt_win.outer_position()? != position {
                opt_win.set_position(position)?;
            }
        }
        Ok(())
    };
    let result = apply();
    state.suppress_opt_event_record.store(false, Ordering::Relaxed);
    result.map_err(|e| e.to_string())?;
    let _ = opt_win.emit("sena://popup-placement", &placement);
    Ok(placement)
}

fn restore_or_sync_optimizer_bounds(app: &AppHandle) -> Result<PopupPlacement, String> {
    let state = app.state::<SharedAppState>();
    let saved = state
        .optimizer_bounds
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();

    if !saved.customized {
        return sync_optimizer_position_to_pet(app);
    }

    let opt_win = app
        .get_webview_window("optimizer")
        .ok_or_else(|| "未找到提示词面板窗口".to_string())?;
    let monitors = collect_monitors(&opt_win);

    let header_probe_x = saved.logical_x + 80.0;
    let header_probe_y = saved.logical_y + 20.0;
    let mon = monitors
        .iter()
        .find(|m| {
            header_probe_x >= m.lx
                && header_probe_x <= m.lx + m.lw
                && header_probe_y >= m.ly
                && header_probe_y <= m.ly + m.lh
        })
        .unwrap_or(&monitors[0]);

    let max_w = (mon.lw * 0.90).max(340.0);
    let max_h = (mon.lh - 40.0).max(OPTIMIZER_MIN_HEIGHT);
    let clamped_w = saved.logical_w.clamp(340.0, max_w);
    let clamped_h = saved.logical_h.clamp(OPTIMIZER_MIN_HEIGHT, max_h);

    let min_x = mon.lx + 8.0;
    let max_x = (mon.lx + mon.lw - clamped_w - 8.0).max(min_x);
    let min_y = mon.ly + 28.0;
    let max_y = (mon.ly + mon.lh - clamped_h - 12.0).max(min_y);

    let clamped_x = saved.logical_x.clamp(min_x, max_x);
    let clamped_y = saved.logical_y.clamp(min_y, max_y);

    let phys_x = mon.phys_x + ((clamped_x - mon.lx) * mon.scale).round() as i32;
    let phys_y = mon.phys_y + ((clamped_y - mon.ly) * mon.scale).round() as i32;
    let placement = PopupPlacement {
        visible: true,
        pointer_side: "none".to_string(),
        x: phys_x,
        y: phys_y,
    };
    apply_optimizer_frame(
        &opt_win,
        tauri::LogicalSize::new(clamped_w, clamped_h),
        placement,
        mon.scale,
    )
}

fn sync_optimizer_position_to_pet(app: &AppHandle) -> Result<PopupPlacement, String> {
    let pet_win = app
        .get_webview_window("pet")
        .ok_or_else(|| "未找到桌面伴侣窗口".to_string())?;
    let opt_win = app
        .get_webview_window("optimizer")
        .ok_or_else(|| "未找到提示词面板窗口".to_string())?;

    let pet_pos = pet_win.outer_position().map_err(|e| e.to_string())?;
    let pet_size = pet_win.outer_size().map_err(|e| e.to_string())?;
    let state = app.state::<SharedAppState>();
    let logical_size = state
        .optimizer_bounds
        .lock()
        .map(|g| tauri::LogicalSize::new(g.logical_w, g.logical_h))
        .map_err(|e| e.to_string())?;
    let monitor = pet_win.current_monitor().map_err(|e| e.to_string())?;
    let (work_x, work_y, work_w, work_h, scale) = monitor.map_or(
        (0, 0, 1920, 1080, 1.0),
        |m| {
            let work = m.work_area();
            (
                work.position.x,
                work.position.y,
                work.size.width as i32,
                work.size.height as i32,
                m.scale_factor(),
            )
        },
    );
    let opt_size = logical_size.to_physical::<u32>(scale);

    let placement = compute_popup_anchor(
        pet_pos.x,
        pet_pos.y,
        pet_size.width as i32,
        pet_size.height as i32,
        opt_size.width as i32,
        opt_size.height as i32,
        work_x,
        work_y,
        work_w,
        work_h,
    );

    apply_optimizer_frame(&opt_win, logical_size, placement, scale)
}

fn optimizer_is_visible(app: &AppHandle) -> bool {
    app.get_webview_window("optimizer")
        .and_then(|window| window.is_visible().ok())
        .unwrap_or(false)
}

fn optimizer_has_keyboard_focus(app: &AppHandle) -> bool {
    app.get_webview_window("optimizer")
        .and_then(|window| window.is_focused().ok())
        .unwrap_or(false)
}

fn is_sena_frontmost_app() -> bool {
    #[cfg(target_os = "macos")]
    {
        let our_pid = std::process::id() as i32;
        macos_native::with_autorelease_pool(|| macos_native::get_frontmost_pid() == Some(our_pid))
    }
    #[cfg(target_os = "windows")]
    {
        let our_pid = std::process::id() as i32;
        windows_native::get_frontmost_pid() == Some(our_pid)
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        false
    }
}

fn pet_is_on_screen(app: &AppHandle) -> bool {
    let Some(window) = app.get_webview_window("pet") else {
        return false;
    };
    window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false)
}

fn hide_optimizer_and_restore_previous_app(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<SharedAppState>();
    state
        .optimizer_visible_atomic
        .store(false, Ordering::Release);
    state
        .optimizer_focused_atomic
        .store(false, Ordering::Release);
    state.pet_focused_atomic.store(false, Ordering::Release);
    if let Ok(mut act) = state.activity.lock() {
        act.set_optimizer_open(false);
    }
    if let Some(opt_win) = app.get_webview_window("optimizer") {
        opt_win.hide().map_err(|e| e.to_string())?;
        let _ = opt_win.emit("sena://optimizer-manual-height", false);
    }
    #[cfg(target_os = "macos")]
    {
        let prev_pid = state.previous_frontmost_pid.lock().ok().and_then(|g| *g);
        if let Some(pid) = prev_pid {
            macos_native::restore_focus_to_pid(pid);
        }
    }
    #[cfg(target_os = "windows")]
    {
        let prev_pid = state.previous_frontmost_pid.lock().ok().and_then(|g| *g);
        if let Some(pid) = prev_pid {
            windows_native::restore_focus_to_pid(pid);
        }
    }
    Ok(())
}

pub fn toggle_optimizer_window_internal(
    app: &AppHandle,
    force_open: Option<bool>,
) -> Result<PopupPlacement, String> {
    let opt_win = app
        .get_webview_window("optimizer")
        .ok_or_else(|| "未找到提示词面板窗口".to_string())?;

    let is_visible = opt_win.is_visible().unwrap_or(false);
    let should_open = force_open.unwrap_or(!is_visible);

    if !should_open {
        hide_optimizer_and_restore_previous_app(app)?;
        return Ok(PopupPlacement {
            visible: false,
            pointer_side: "right".to_string(),
            x: 0,
            y: 0,
        });
    }

    let state = app.state::<SharedAppState>();
    record_external_pid_before_pet_interaction(&state);
    state
        .optimizer_visible_atomic
        .store(true, Ordering::Release);
    if let Ok(mut act) = state.activity.lock() {
        act.set_optimizer_open(true);
    }

    // 单例复用：若面板当前已处于打开可见状态且用户再次点击桌宠（force_open == Some(true)），
    // 直接恢复最小化、同步锚点并置顶聚焦，绝不误收起或清空正在编辑的提示词！
    if is_visible && force_open == Some(true) {
        let _ = opt_win.unminimize();
        let placement = restore_or_sync_optimizer_bounds(app)?;
        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = opt_win.hwnd() {
            windows_native::configure_frameless_transparent_window(hwnd.0 as isize, false);
        }
        opt_win.show().map_err(|e| e.to_string())?;
        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = opt_win.hwnd() {
            windows_native::configure_frameless_transparent_window(hwnd.0 as isize, false);
        }
        opt_win.set_focus().map_err(|e| e.to_string())?;
        state
            .optimizer_focused_atomic
            .store(true, Ordering::Release);
        return Ok(placement);
    }

    let auto_clear = state
        .user_prefs
        .lock()
        .map(|g| g.auto_clear_on_open)
        .unwrap_or(true);
    if let Ok(mut bounds) = state.optimizer_bounds.lock() {
        bounds.manual_height = false;
        if auto_clear {
            bounds.logical_h = OPTIMIZER_MIN_HEIGHT;
        }
    }
    let placement = restore_or_sync_optimizer_bounds(app)?;
    let _ = opt_win.unminimize();
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = opt_win.hwnd() {
        windows_native::configure_frameless_transparent_window(hwnd.0 as isize, false);
    }
    opt_win.show().map_err(|e| e.to_string())?;
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = opt_win.hwnd() {
        windows_native::configure_frameless_transparent_window(hwnd.0 as isize, false);
    }
    opt_win.set_focus().map_err(|e| e.to_string())?;
    state
        .optimizer_focused_atomic
        .store(true, Ordering::Release);

    state.audio.trigger(SfxCue::PanelOpen);
    let _ = app.emit("sena://optimizer-opened", &placement);
    Ok(placement)
}

fn sync_global_shortcuts(
    app: &AppHandle,
    panel_raw: &str,
    magic_raw: &str,
    magic_enabled: bool,
) -> (Result<ShortcutStatus, String>, Result<ShortcutStatus, String>) {
    let p_trim = panel_raw.trim();
    let m_trim = magic_raw.trim();
    let p_parsed = Shortcut::from_str(p_trim)
        .map_err(|e| format!("无效的面板快捷键格式「{p_trim}」: {e}"));
    let m_parsed = Shortcut::from_str(m_trim)
        .map_err(|e| format!("无效的魔法快捷键格式「{m_trim}」: {e}"));

    let manager = app.global_shortcut();
    let _ = manager.unregister_all();
    let state = app.state::<SharedAppState>();

    let panel_res = match p_parsed {
        Ok(sc) => match manager.register(sc) {
            Ok(()) => {
                if let Ok(mut g) = state.active_shortcut.lock() {
                    *g = p_trim.to_string();
                }
                if let Ok(mut err_g) = state.shortcut_error.lock() {
                    *err_g = None;
                }
                Ok(ShortcutStatus {
                    shortcut: p_trim.to_string(),
                    registered: true,
                    error: None,
                })
            }
            Err(e) => {
                let msg = format!("无法注册面板快捷键「{p_trim}」（可能已被占用）: {e}");
                if let Ok(mut err_g) = state.shortcut_error.lock() {
                    *err_g = Some(msg.clone());
                }
                Err(msg)
            }
        },
        Err(msg) => {
            if let Ok(mut err_g) = state.shortcut_error.lock() {
                *err_g = Some(msg.clone());
            }
            Err(msg)
        }
    };

    let magic_res = match m_parsed {
        Ok(msc) => {
            if let Ok(psc) = Shortcut::from_str(p_trim) {
                if msc == psc {
                    let msg = format!("魔法快捷键「{m_trim}」不能与打开面板快捷键相同");
                    if let Ok(mut err_g) = state.magic_shortcut_error.lock() {
                        *err_g = Some(msg.clone());
                    }
                    return (panel_res, Err(msg));
                }
            }
            if !magic_enabled {
                if let Ok(mut g) = state.active_magic_shortcut.lock() {
                    *g = m_trim.to_string();
                }
                if let Ok(mut err_g) = state.magic_shortcut_error.lock() {
                    *err_g = None;
                }
                Ok(ShortcutStatus {
                    shortcut: m_trim.to_string(),
                    registered: false,
                    error: None,
                })
            } else {
                match manager.register(msc) {
                    Ok(()) => {
                        if let Ok(mut g) = state.active_magic_shortcut.lock() {
                            *g = m_trim.to_string();
                        }
                        if let Ok(mut err_g) = state.magic_shortcut_error.lock() {
                            *err_g = None;
                        }
                        Ok(ShortcutStatus {
                            shortcut: m_trim.to_string(),
                            registered: true,
                            error: None,
                        })
                    }
                    Err(e) => {
                        let msg =
                            format!("无法注册魔法快捷键「{m_trim}」（可能已被占用）: {e}");
                        if let Ok(mut err_g) = state.magic_shortcut_error.lock() {
                            *err_g = Some(msg.clone());
                        }
                        Err(msg)
                    }
                }
            }
        }
        Err(msg) => {
            if let Ok(mut err_g) = state.magic_shortcut_error.lock() {
                *err_g = Some(msg.clone());
            }
            Err(msg)
        }
    };

    (panel_res, magic_res)
}

fn apply_global_shortcut(app: &AppHandle, shortcut_str: &str) -> Result<ShortcutStatus, String> {
    let state = app.state::<SharedAppState>();
    let (magic_sc, magic_on) = state
        .user_prefs
        .lock()
        .map(|p| (p.magic_optimize.shortcut.clone(), p.magic_optimize.enabled))
        .unwrap_or_else(|_| (user_settings::DEFAULT_MAGIC_SHORTCUT.to_string(), true));
    sync_global_shortcuts(app, shortcut_str, &magic_sc, magic_on).0
}

fn apply_companion_enabled_internal(app: &AppHandle, enabled: bool) -> Result<bool, String> {
    let state = app.state::<SharedAppState>();
    let _writes = state.preference_store.lock().map_err(|err| err.to_string())?;
    if !enabled {
        state
            .activity
            .lock()
            .map_err(|err| err.to_string())?
            .set_preference(false);
        state.audio.set_companion_enabled(false);
    }
    let dir = app.path().app_config_dir().map_err(|err| err.to_string())?;
    companion_config::save_enabled(&dir, enabled).map_err(|err| err.to_string())?;
    let final_pref = {
        let mut activity = state.activity.lock().map_err(|err| err.to_string())?;
        activity.set_preference(enabled);
        activity.preference
    };
    state.audio.set_companion_enabled(final_pref);
    sync_tray_companion_label(&state, final_pref);
    let _ = app.emit("sena://companion-enabled-changed", final_pref);
    Ok(final_pref)
}

#[tauri::command]
fn record_activity_pulse(state: State<'_, SharedAppState>, count: Option<u32>) -> ActivitySnapshot {
    let mut activity = state.activity.lock().unwrap();
    activity.local_pulse(count.unwrap_or(1));
    activity.snapshot()
}

#[tauri::command]
fn get_activity_snapshot(state: State<'_, SharedAppState>) -> ActivitySnapshot {
    state.activity.lock().unwrap().snapshot()
}

#[tauri::command]
fn mark_self_clipboard_copy(state: State<'_, SharedAppState>) {
    state.activity.lock().unwrap().mark_self_copy();
}

#[tauri::command]
fn get_companion_enabled(state: State<'_, SharedAppState>) -> bool {
    state.activity.lock().unwrap().preference
}

#[tauri::command]
async fn set_companion_enabled(app: AppHandle, enabled: bool) -> Result<bool, String> {
    apply_companion_enabled_internal(&app, enabled)
}

#[tauri::command]
fn get_user_preferences(
    app: AppHandle,
    state: State<'_, SharedAppState>,
) -> Result<LoadedUserPreferences, String> {
    if state.prefs_exists_on_disk.load(Ordering::Acquire) {
        let prefs = state
            .user_prefs
            .lock()
            .map_err(|e| e.to_string())?
            .clone();
        return Ok(LoadedUserPreferences {
            exists_on_disk: true,
            preferences: prefs,
        });
    }
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let loaded = user_settings::load_preferences_with_device_anchor(&dir);
    if loaded.exists_on_disk {
        state.prefs_exists_on_disk.store(true, Ordering::Release);
        state.audio.update_settings(loaded.preferences.audio.clone());
        if let Ok(mut g) = state.user_prefs.lock() {
            *g = loaded.preferences.clone();
        }
    }
    Ok(loaded)
}

pub(crate) fn persist_preferred_rim_ratios_async(
    app: &AppHandle,
    ratios: std::collections::HashMap<String, f64>,
) {
    let state = app.state::<SharedAppState>();
    let next_prefs = if let Ok(mut g) = state.user_prefs.lock() {
        g.preferred_rim_ratios = ratios.into_iter().collect();
        Some(g.clone())
    } else {
        None
    };
    let Some(prefs) = next_prefs else {
        return;
    };
    let Ok(dir) = app.path().app_config_dir() else {
        return;
    };
    std::thread::spawn(move || {
        let _ = user_settings::save_preferences(&dir, prefs);
    });
}

#[tauri::command]
fn get_onboarding_state(state: State<'_, SharedAppState>) -> user_settings::OnboardingState {
    state
        .user_prefs
        .lock()
        .map(|g| g.onboarding.clone())
        .unwrap_or_default()
}

#[tauri::command]
fn set_onboarding_status(
    app: AppHandle,
    state: State<'_, SharedAppState>,
    status: String,
) -> Result<user_settings::OnboardingState, String> {
    let parsed = user_settings::OnboardingStatus::from_name(&status)
        .ok_or_else(|| format!("无效的引导状态: {status}"))?;
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let mut prefs = state.user_prefs.lock().map_err(|e| e.to_string())?.clone();
    // 只改状态本身，保留已记录的里程碑时间。
    prefs.onboarding = user_settings::OnboardingState {
        status: parsed,
        completed_version: match parsed {
            user_settings::OnboardingStatus::Completed
            | user_settings::OnboardingStatus::Skipped => {
                Some(env!("CARGO_PKG_VERSION").to_string())
            }
            user_settings::OnboardingStatus::Pending => None,
        },
        updated_at_ms: user_settings::now_unix_ms(),
        ..prefs.onboarding.clone()
    };
    let saved = user_settings::save_preferences(&dir, prefs).map_err(|e| e.to_string())?;
    state.prefs_exists_on_disk.store(true, Ordering::Release);
    if let Ok(mut g) = state.user_prefs.lock() {
        *g = saved.clone();
    }
    let _ = app.emit("sena://user-preferences-updated", &saved);
    Ok(saved.onboarding)
}

#[tauri::command]
fn mark_onboarding_milestone(
    app: AppHandle,
    state: State<'_, SharedAppState>,
    milestone: String,
) -> Result<user_settings::OnboardingState, String> {
    let parsed = user_settings::OnboardingMilestone::from_name(&milestone)
        .ok_or_else(|| format!("无效的引导里程碑: {milestone}"))?;
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let mut prefs = state.user_prefs.lock().map_err(|e| e.to_string())?.clone();
    prefs
        .onboarding
        .record_milestone(parsed, user_settings::now_unix_ms());
    let saved = user_settings::save_preferences(&dir, prefs).map_err(|e| e.to_string())?;
    state.prefs_exists_on_disk.store(true, Ordering::Release);
    if let Ok(mut g) = state.user_prefs.lock() {
        *g = saved.clone();
    }
    let _ = app.emit("sena://user-preferences-updated", &saved);
    Ok(saved.onboarding)
}

#[tauri::command]
fn get_app_update_config(state: State<'_, SharedAppState>) -> app_updater::AppUpdateConfigStatus {
    let (channel, custom_update_endpoint, client_id) = state
        .user_prefs
        .lock()
        .map(|p| (
            p.release_channel,
            p.custom_update_endpoint.clone(),
            p.install_client_id.clone(),
        ))
        .unwrap_or_else(|_| (
            user_settings::ReleaseChannel::Stable,
            String::new(),
            user_settings::generate_install_client_id(),
        ));
    let (primary_endpoint, fallback_endpoint) =
        app_updater::configured_updater_endpoints_for_channel(channel, &custom_update_endpoint);
    let bundle = app_updater::resolve_current_macos_app_bundle();
    app_updater::AppUpdateConfigStatus {
        current_version: env!("CARGO_PKG_VERSION").to_string(),
        channel,
        custom_update_endpoint,
        rollout_bucket: app_updater::compute_rollout_bucket(&client_id),
        install_client_id: client_id,
        primary_endpoint,
        fallback_endpoint,
        can_write_app_bundle: app_updater::can_write_app_bundle_path(bundle.as_deref()),
    }
}

#[tauri::command]
fn set_release_channel(
    app: AppHandle,
    state: State<'_, SharedAppState>,
    channel: String,
) -> Result<app_updater::AppUpdateConfigStatus, String> {
    let parsed = user_settings::ReleaseChannel::from_name(&channel)
        .ok_or_else(|| format!("无效的更新通道: {channel}"))?;
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let mut prefs = state.user_prefs.lock().map_err(|e| e.to_string())?.clone();
    prefs.release_channel = parsed;
    let saved = user_settings::save_preferences(&dir, prefs).map_err(|e| e.to_string())?;
    state.prefs_exists_on_disk.store(true, Ordering::Release);
    if let Ok(mut g) = state.user_prefs.lock() {
        *g = saved.clone();
    }
    let _ = app.emit("sena://user-preferences-updated", &saved);
    Ok(get_app_update_config(state))
}

#[tauri::command]
async fn check_app_update(
    app: AppHandle,
    silent: Option<bool>,
) -> Result<app_updater::AppUpdateCheckResult, String> {
    let (channel, custom_mirror, client_id) = {
        let state = app.state::<SharedAppState>();
        state
            .user_prefs
            .lock()
            .map(|p| (
                p.release_channel,
                p.custom_update_endpoint.clone(),
                p.install_client_id.clone(),
            ))
            .unwrap_or_else(|_| (
                user_settings::ReleaseChannel::Stable,
                String::new(),
                user_settings::generate_install_client_id(),
            ))
    };
    let endpoints = app_updater::resolve_effective_updater_endpoints(channel, &custom_mirror);
    let res = app_updater::check_for_updates_from_endpoints(
        &endpoints,
        env!("CARGO_PKG_VERSION"),
        &client_id,
        channel,
        true,
    )
    .await;
    if res.available || !silent.unwrap_or(true) {
        let _ = app.emit("sena://update-available", &res);
    }
    Ok(res)
}

#[tauri::command]
async fn download_and_install_update(
    app: AppHandle,
    update: app_updater::AppUpdateInfo,
) -> Result<app_updater::AppUpdateInstallResult, String> {
    let pubkey = app_updater::configured_updater_pubkey();
    Ok(app_updater::execute_update_install(&app, &update, &pubkey).await)
}

#[tauri::command]
fn open_external_update_url(app: AppHandle, url: String) -> Result<(), String> {
    if !url.trim().to_ascii_lowercase().starts_with("https://") {
        return Err("仅支持打开 HTTPS 发布页链接".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        let _ = &app;
        macos_native::with_autorelease_pool(|| unsafe {
            use std::ffi::{c_char, c_void, CString};
            extern "C" {
                fn objc_getClass(name: *const c_char) -> *const c_void;
                fn sel_registerName(name: *const c_char) -> *const c_void;
                fn objc_msgSend();
            }
            let c_url = CString::new(url.trim()).map_err(|_| "无效的 URL 字符串".to_string())?;
            let str_cls = objc_getClass(b"NSString\0".as_ptr().cast());
            let url_cls = objc_getClass(b"NSURL\0".as_ptr().cast());
            let ws_cls = objc_getClass(b"NSWorkspace\0".as_ptr().cast());
            if str_cls.is_null() || url_cls.is_null() || ws_cls.is_null() {
                return Err("无法访问系统浏览器接口".to_string());
            }
            let msg_str: unsafe extern "C" fn(*const c_void, *const c_void, *const c_char) -> *const c_void =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_obj1: unsafe extern "C" fn(*const c_void, *const c_void, *const c_void) -> *const c_void =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_obj0: unsafe extern "C" fn(*const c_void, *const c_void) -> *const c_void =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_open: unsafe extern "C" fn(*const c_void, *const c_void, *const c_void) -> bool =
                std::mem::transmute(objc_msgSend as *const ());
            let ns_str = msg_str(str_cls, sel_registerName(b"stringWithUTF8String:\0".as_ptr().cast()), c_url.as_ptr());
            let ns_url = msg_obj1(url_cls, sel_registerName(b"URLWithString:\0".as_ptr().cast()), ns_str);
            let ws = msg_obj0(ws_cls, sel_registerName(b"sharedWorkspace\0".as_ptr().cast()));
            if ns_url.is_null() || ws.is_null() {
                return Err("构造系统 URL 失败".to_string());
            }
            if msg_open(ws, sel_registerName(b"openURL:\0".as_ptr().cast()), ns_url) {
                Ok(())
            } else {
                Err("唤起默认浏览器失败".to_string())
            }
        })
    }
    #[cfg(not(target_os = "macos"))]
    {
        app.opener()
            .open_url(url.trim(), None::<&str>)
            .map_err(|e| format!("唤起默认浏览器失败: {e}"))
    }
}

#[tauri::command]
fn save_user_preferences(
    app: AppHandle,
    state: State<'_, SharedAppState>,
    mut preferences: StoredUserPreferences,
) -> Result<StoredUserPreferences, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    if let Ok(cur) = state.user_prefs.lock() {
        if preferences.preferred_rim_ratios.is_empty() && !cur.preferred_rim_ratios.is_empty() {
            preferences.preferred_rim_ratios = cur.preferred_rim_ratios.clone();
        }
        if preferences.install_client_id.trim().is_empty() {
            preferences.install_client_id = cur.install_client_id.clone();
        }
        if preferences.onboarding.updated_at_ms == 0 && cur.onboarding.updated_at_ms > 0 {
            preferences.onboarding = cur.onboarding.clone();
        }
        preferences.star_prompt =
            user_settings::StarPromptState::merge_monotonic(&cur.star_prompt, &preferences.star_prompt);
    }
    let saved = user_settings::save_preferences(&dir, preferences).map_err(|e| e.to_string())?;
    if let Ok(mut g) = state.user_prefs.lock() {
        *g = saved.clone();
    }
    state.prefs_exists_on_disk.store(true, Ordering::Release);
    state.audio.update_settings(saved.audio.clone());
    if let Ok(mut act) = state.activity.lock() {
        act.perch.set_auto_perch_enabled(saved.auto_perch_enabled);
        if !saved.preferred_rim_ratios.is_empty() {
            let map: std::collections::HashMap<String, f64> = saved
                .preferred_rim_ratios
                .iter()
                .map(|(k, v)| (k.clone(), *v))
                .collect();
            act.perch.import_preferred_rim_ratios(map);
        }
    }
    if let Ok(mut g) = state.user_prefs.lock() {
        *g = saved.clone();
    }
    let panel_sc = state
        .active_shortcut
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| DEFAULT_GLOBAL_SHORTCUT.to_string());
    let _ = sync_global_shortcuts(
        &app,
        &panel_sc,
        &saved.magic_optimize.shortcut,
        saved.magic_optimize.enabled,
    );
    if !saved.magic_optimize.enabled {
        if let Ok(mut m) = state.magic.lock() {
            m.phase = magic_optimizer::MagicPhase::Idle;
        }
    }
    magic_optimizer::emit_magic_state(&app);
    let _ = app.emit("sena://user-preferences-updated", &saved);
    Ok(saved)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StarPromptRuntimeStatus {
    pub star_prompt: user_settings::StarPromptState,
    pub pet_bubble_available: bool,
    pub session_counted: bool,
}

pub(crate) fn compute_pet_bubble_available(app: &AppHandle, state: &SharedAppState) -> bool {
    let pet_on_screen = pet_is_on_screen(app);
    let pet_dormant = state.pet_dormant_atomic.load(Ordering::Acquire);
    let comp_enabled = state.activity.lock().map(|a| a.preference).unwrap_or(true);
    let speech_muted = app
        .path()
        .app_config_dir()
        .ok()
        .and_then(|dir| companion_config::read_overlay_summary(&dir).mute_until_ms)
        .is_some_and(|until| until > (user_settings::now_unix_ms() as i64));
    pet_on_screen && !pet_dormant && comp_enabled && !speech_muted
}

pub(crate) fn record_magic_in_place_success_and_star_count(app: &AppHandle) {
    let state = app.state::<SharedAppState>();
    let now_secs = user_settings::now_unix_secs();
    let updated = {
        let Ok(mut prefs) = state.user_prefs.lock() else {
            return;
        };
        prefs.magic_optimize.stats.succeeded =
            prefs.magic_optimize.stats.succeeded.saturating_add(1);
        prefs.star_prompt.record_optimize_success(now_secs);
        prefs.clone()
    };
    if let Ok(dir) = app.path().app_config_dir() {
        if let Ok(saved) = user_settings::save_preferences(&dir, updated) {
            state.prefs_exists_on_disk.store(true, Ordering::Release);
            if let Ok(mut g) = state.user_prefs.lock() {
                *g = saved.clone();
            }
            let _ = app.emit("sena://user-preferences-updated", &saved);
        }
    }
}

#[tauri::command]
fn get_star_prompt_status(
    app: AppHandle,
    state: State<'_, SharedAppState>,
) -> StarPromptRuntimeStatus {
    let star_prompt = state
        .user_prefs
        .lock()
        .map(|g| g.star_prompt.clone())
        .unwrap_or_default();
    StarPromptRuntimeStatus {
        star_prompt,
        pet_bubble_available: compute_pet_bubble_available(&app, &state),
        session_counted: state.star_session_counted.load(Ordering::Acquire),
    }
}

#[tauri::command]
fn record_star_optimize_success(
    app: AppHandle,
    state: State<'_, SharedAppState>,
) -> Result<user_settings::StarPromptState, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let now_secs = user_settings::now_unix_secs();
    let next_prefs = {
        let mut g = state.user_prefs.lock().map_err(|e| e.to_string())?;
        g.star_prompt.record_optimize_success(now_secs);
        g.clone()
    };
    let saved = user_settings::save_preferences(&dir, next_prefs).map_err(|e| e.to_string())?;
    state.prefs_exists_on_disk.store(true, Ordering::Release);
    if let Ok(mut g) = state.user_prefs.lock() {
        *g = saved.clone();
    }
    let _ = app.emit("sena://user-preferences-updated", &saved);
    Ok(saved.star_prompt)
}

#[tauri::command]
fn mark_star_prompt_shown(
    app: AppHandle,
    state: State<'_, SharedAppState>,
) -> Result<user_settings::StarPromptState, String> {
    if state.star_session_counted.swap(true, Ordering::AcqRel) {
        return state
            .user_prefs
            .lock()
            .map(|g| g.star_prompt.clone())
            .map_err(|e| e.to_string());
    }
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let now_secs = user_settings::now_unix_secs();
    let next_prefs = {
        let mut g = state.user_prefs.lock().map_err(|e| e.to_string())?;
        g.star_prompt.record_shown(now_secs);
        g.clone()
    };
    let saved = user_settings::save_preferences(&dir, next_prefs).map_err(|e| e.to_string())?;
    state.prefs_exists_on_disk.store(true, Ordering::Release);
    if let Ok(mut g) = state.user_prefs.lock() {
        *g = saved.clone();
    }
    let _ = app.emit("sena://user-preferences-updated", &saved);
    Ok(saved.star_prompt)
}

#[tauri::command]
fn act_star_prompt(
    app: AppHandle,
    state: State<'_, SharedAppState>,
    action: String,
) -> Result<user_settings::StarPromptState, String> {
    let trimmed = action.trim();
    let was_counted = state.star_session_counted.swap(false, Ordering::AcqRel);
    state.star_bubble_height_px.store(0, Ordering::Release);
    let now_secs = user_settings::now_unix_secs();
    let open_repo = matches!(trimmed, "open_star" | "support_about");

    let next_prefs = {
        let mut g = state.user_prefs.lock().map_err(|e| e.to_string())?;
        match trimmed {
            "open_star" | "support_about" => {
                g.star_prompt.apply_open_star(now_secs);
            }
            "dismiss_forever" => {
                g.star_prompt.apply_dismiss_forever(now_secs);
            }
            "dismiss_later" => {
                g.star_prompt.apply_dismiss_later(now_secs, was_counted);
            }
            other => return Err(format!("未知的 Star 引导动作: {other}")),
        }
        g.clone()
    };
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let saved = user_settings::save_preferences(&dir, next_prefs).map_err(|e| e.to_string())?;
    state.prefs_exists_on_disk.store(true, Ordering::Release);
    if let Ok(mut g) = state.user_prefs.lock() {
        *g = saved.clone();
    }
    let _ = app.emit("sena://user-preferences-updated", &saved);
    if open_repo {
        let _ = open_external_update_url(app, user_settings::SENA_GITHUB_REPO_URL.to_string());
    }
    Ok(saved.star_prompt)
}

#[tauri::command]
fn set_star_bubble_active(
    state: State<'_, SharedAppState>,
    height: Option<u32>,
    height_px: Option<u32>,
) {
    let clamped = height.or(height_px).unwrap_or(0).min(160);
    state.star_bubble_height_px.store(clamped, Ordering::Release);
    if clamped > 0 {
        if let Ok(mut act) = state.activity.lock() {
            act.perch.arm_pet_hover_guard(Instant::now());
        }
    }
}

#[tauri::command]
fn set_pet_dormant_mode(state: State<'_, SharedAppState>, dormant: bool) {
    state.pet_dormant_atomic.store(dormant, Ordering::Release);
    if dormant {
        state.star_bubble_height_px.store(0, Ordering::Release);
    }
}

pub(crate) fn dispatch_toggle_pet_dormant(app: &AppHandle) {
    let state = app.state::<SharedAppState>();
    if is_pet_click_suppressed_by_recent_drag(&state, Instant::now()) {
        return;
    }
    let entering_dormant = !state.pet_dormant_atomic.load(Ordering::Acquire);
    state.audio.trigger(if entering_dormant {
        SfxCue::StarShrink
    } else {
        SfxCue::StarBloom
    });
    let _ = app.emit("sena://pet-toggle-dormant", ());
    let opt_visible = state.optimizer_visible_atomic.load(Ordering::Acquire);
    if !opt_visible {
        state.pet_focused_atomic.store(false, Ordering::Release);
        #[cfg(target_os = "macos")]
        {
            let prev_pid = state
                .previous_frontmost_pid
                .lock()
                .ok()
                .and_then(|g| *g)
                .or_else(|| {
                    state
                        .activity
                        .lock()
                        .ok()
                        .and_then(|act| act.last_external_pid)
                });
            if let Some(pid) = prev_pid {
                macos_native::restore_focus_to_pid(pid);
            }
        }
        #[cfg(target_os = "windows")]
        {
            let prev_pid = state
                .previous_frontmost_pid
                .lock()
                .ok()
                .and_then(|g| *g)
                .or_else(|| {
                    state
                        .activity
                        .lock()
                        .ok()
                        .and_then(|act| act.last_external_pid)
                });
            if let Some(pid) = prev_pid {
                windows_native::restore_focus_to_pid(pid);
            }
        }
    }
}

#[tauri::command]
fn play_interaction_sfx(state: State<'_, SharedAppState>, cue: String) {
    if let Some(parsed) = SfxCue::from_name(&cue) {
        state.audio.trigger(parsed);
    }
}

#[tauri::command]
fn preview_typing_tone_mode(
    state: State<'_, SharedAppState>,
    mode: String,
    piano_piece: Option<String>,
) {
    if let Some(parsed) = audio_engine::TypingToneMode::from_name(&mode) {
        let piece = piano_piece
            .as_deref()
            .and_then(audio_engine::PianoPieceId::from_name);
        state.audio.preview_tone_mode(parsed, piece);
    }
}

#[tauri::command]
fn trigger_agent_status_demo(app: AppHandle, status: Option<String>, agent: Option<String>) -> bool {
    let parsed = agent_bridge::IncomingAgentEvent {
        status: status.unwrap_or_else(|| "done".to_string()),
        agent: Some(agent.unwrap_or_else(|| "Claude Code".to_string())),
        message: None,
    };
    match parsed.validate() {
        Ok(ev) => agent_bridge::dispatch_agent_event(&app, &ev),
        Err(_) => false,
    }
}

#[tauri::command]
fn read_companion_config(app: AppHandle, state: State<'_, SharedAppState>) -> Result<String, String> {
    let dir = app.path().app_config_dir().map_err(|err| err.to_string())?;
    state
        .companion_config
        .lock()
        .map_err(|err| err.to_string())?
        .read(&dir)
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn companion_config_path(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_config_dir().map_err(|err| err.to_string())?;
    Ok(companion_config::config_path(&dir)
        .to_string_lossy()
        .into_owned())
}

#[tauri::command]
fn companion_config_stamp(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_config_dir().map_err(|err| err.to_string())?;
    companion_config::composite_stamp(&dir).map_err(|err| err.to_string())
}

#[tauri::command]
fn read_companion_snapshot(
    app: AppHandle,
    state: State<'_, SharedAppState>,
) -> Result<companion_config::CompanionDiskSnapshot, String> {
    let dir = app.path().app_config_dir().map_err(|err| err.to_string())?;
    state
        .companion_config
        .lock()
        .map_err(|err| err.to_string())?
        .read_snapshot(&dir)
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn save_companion_overlay(app: AppHandle, json: String) -> Result<String, String> {
    let dir = app.path().app_config_dir().map_err(|err| err.to_string())?;
    let stamp = companion_config::save_custom_overlay(&dir, &json).map_err(|err| err.to_string())?;
    sync_tray_persona_and_tempo(&app);
    let _ = app.emit("sena://companion-overlay-updated", ());
    Ok(stamp)
}

#[tauri::command]
fn reset_companion_overlay(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_config_dir().map_err(|err| err.to_string())?;
    let stamp =
        companion_config::reset_custom_overlay_with_backup(&dir).map_err(|err| err.to_string())?;
    sync_tray_persona_and_tempo(&app);
    let _ = app.emit("sena://companion-overlay-updated", ());
    Ok(stamp)
}

#[tauri::command]
fn import_companion_pack(
    app: AppHandle,
    filename: String,
    content: String,
) -> Result<String, String> {
    let dir = app.path().app_config_dir().map_err(|err| err.to_string())?;
    let stamp = companion_config::import_pack_file(&dir, &filename, &content)
        .map_err(|err| err.to_string())?;
    let _ = app.emit("sena://companion-overlay-updated", ());
    Ok(stamp)
}

#[tauri::command]
fn delete_companion_pack(app: AppHandle, filename: String) -> Result<String, String> {
    let dir = app.path().app_config_dir().map_err(|err| err.to_string())?;
    let stamp = companion_config::delete_pack_file(&dir, &filename).map_err(|err| err.to_string())?;
    let _ = app.emit("sena://companion-overlay-updated", ());
    Ok(stamp)
}

#[tauri::command]
fn popup_pet_quick_menu(app: AppHandle) -> Result<(), String> {
    popup_pet_quick_menu_internal(&app)
}

#[tauri::command]
fn copy_prompt_to_clipboard(
    app: AppHandle,
    state: State<'_, SharedAppState>,
    text: String,
) -> Result<(), String> {
    if text.trim().is_empty() {
        return Err("复制内容为空".to_string());
    }
    state.activity.lock().unwrap().mark_self_copy();
    #[cfg(target_os = "macos")]
    {
        let _ = &app;
        let res = macos_native::write_clipboard_utf8(&text);
        if res.is_ok() {
            state.audio.trigger(SfxCue::PromptCopied);
        }
        res
    }
    #[cfg(not(target_os = "macos"))]
    {
        app.clipboard()
            .write_text(text)
            .map_err(|e| format!("写入剪贴板失败: {e}"))?;
        state.audio.trigger(SfxCue::PromptCopied);
        Ok(())
    }
}

#[tauri::command]
fn dismiss_optimizer_and_restore_focus(app: AppHandle) -> Result<(), String> {
    hide_optimizer_and_restore_previous_app(&app)
}

#[tauri::command]
fn fit_optimizer_height(app: AppHandle, height: u32) -> Result<(), String> {
    let state = app.state::<SharedAppState>();
    let should_fit = state
        .optimizer_bounds
        .lock()
        .map_err(|e| e.to_string())?
        .fit_content_height(height);
    if should_fit
        && app
            .get_webview_window("optimizer")
            .is_some_and(|w| w.is_visible().unwrap_or(false))
    {
        restore_or_sync_optimizer_bounds(&app)?;
    }
    Ok(())
}

#[tauri::command]
fn resize_optimizer_from_grip(
    app: AppHandle,
    x: i32,
    y: i32,
    width: u32,
    height: Option<u32>,
    finished: bool,
) -> Result<(), String> {
    let win = app
        .get_webview_window("optimizer")
        .ok_or_else(|| "未找到提示词面板窗口".to_string())?;
    if !win.is_visible().unwrap_or(false) {
        return Ok(());
    }
    let scale = win.scale_factor().map_err(|e| e.to_string())?;
    let current = win
        .outer_size()
        .map_err(|e| e.to_string())?
        .to_logical::<u32>(scale);
    let size = tauri::LogicalSize::new(
        f64::from(width).max(340.0),
        f64::from(height.unwrap_or(current.height)).max(OPTIMIZER_MIN_HEIGHT),
    );
    let (logical_x, logical_y) = physical_to_logical_on_monitors(&win, x, y);
    let state = app.state::<SharedAppState>();
    let lock_height = {
        let mut bounds = state.optimizer_bounds.lock().map_err(|e| e.to_string())?;
        let lock_height = !bounds.manual_height && height.is_some_and(|h| h != current.height);
        bounds.manual_height |= lock_height;
        bounds.customized = true;
        bounds.logical_x = logical_x;
        bounds.logical_y = logical_y;
        bounds.logical_w = size.width;
        lock_height
    };
    if lock_height {
        let _ = win.emit("sena://optimizer-manual-height", true);
    }
    apply_optimizer_frame(
        &win,
        size,
        PopupPlacement {
            visible: true,
            pointer_side: "none".into(),
            x,
            y,
        },
        scale,
    )?;
    if finished {
        save_optimizer_bounds_to_disk(&state);
    }
    Ok(())
}

fn record_optimizer_user_geometry(app: &AppHandle, event: &WindowEvent) {
    if !matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_)) {
        return;
    }
    let state = app.state::<SharedAppState>();
    if state.suppress_opt_event_record.load(Ordering::Relaxed) {
        return;
    }
    let Some(opt_win) = app.get_webview_window("optimizer") else {
        return;
    };
    if !opt_win.is_visible().unwrap_or(false) {
        return;
    }
    let (Ok(pos), Ok(size), Ok(scale)) = (
        opt_win.outer_position(),
        opt_win.outer_size(),
        opt_win.scale_factor(),
    ) else {
        return;
    };
    let size = size.to_logical::<u32>(scale);
    let (x, y) = physical_to_logical_on_monitors(&opt_win, pos.x, pos.y);
    if let Ok(mut rect_guard) = state.optimizer_logical_rect.lock() {
        *rect_guard = (x, y, f64::from(size.width), f64::from(size.height));
    }
    let manual_height = {
        let Ok(mut bounds) = state.optimizer_bounds.lock() else {
            return;
        };
        let changed = match event {
            WindowEvent::Moved(_) => bounds
                .expected_position
                .replace(pos)
                .is_some_and(|old| old != pos),
            WindowEvent::Resized(_) => bounds.record_external_resize(size),
            _ => false,
        };
        if !changed {
            return;
        }
        bounds.logical_x = x;
        bounds.logical_y = y;
        bounds.logical_w = f64::from(size.width).max(340.0);
        bounds.customized = true;
        bounds.manual_height
    };
    save_optimizer_bounds_to_disk(&state);
    let _ = opt_win.emit("sena://optimizer-manual-height", manual_height);
    let placement = PopupPlacement {
        visible: true,
        pointer_side: "none".into(),
        x: pos.x,
        y: pos.y,
    };
    let _ = opt_win.emit("sena://popup-placement", &placement);
}

#[tauri::command]
fn prepare_pet_click_interaction(state: State<'_, SharedAppState>) {
    record_external_pid_before_pet_interaction(&state);
    if let Ok(mut act) = state.activity.lock() {
        act.pet_focused();
    }
}

#[tauri::command]
fn restore_focus_after_pet_pat(app: AppHandle, state: State<'_, SharedAppState>) {
    let opt_visible = app
        .get_webview_window("optimizer")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    if opt_visible {
        return;
    }
    state.pet_focused_atomic.store(false, Ordering::Release);
    #[cfg(target_os = "macos")]
    {
        let prev_pid = state
            .previous_frontmost_pid
            .lock()
            .ok()
            .and_then(|g| *g)
            .or_else(|| {
                state
                    .activity
                    .lock()
                    .ok()
                    .and_then(|act| act.last_external_pid)
            });
        if let Some(pid) = prev_pid {
            macos_native::restore_focus_to_pid(pid);
        }
    }
    #[cfg(target_os = "windows")]
    {
        let prev_pid = state
            .previous_frontmost_pid
            .lock()
            .ok()
            .and_then(|g| *g)
            .or_else(|| {
                state
                    .activity
                    .lock()
                    .ok()
                    .and_then(|act| act.last_external_pid)
            });
        if let Some(pid) = prev_pid {
            windows_native::restore_focus_to_pid(pid);
        }
    }
}

#[tauri::command]
fn toggle_optimizer_window_from_pet(app: AppHandle) -> Result<Option<PopupPlacement>, String> {
    Ok(dispatch_deduped_pet_click_open_optimizer(&app))
}

#[tauri::command]
fn trigger_pet_pat_interaction(app: AppHandle, zone: Option<String>) -> bool {
    let parsed = zone
        .as_deref()
        .map(window_manager::PetTouchZone::from_name)
        .unwrap_or(window_manager::PetTouchZone::Head);
    dispatch_deduped_pet_touch(&app, parsed)
}

#[tauri::command]
fn begin_pet_drag(app: AppHandle, state: State<'_, SharedAppState>) {
    mark_pet_drag_activity(&state, Instant::now());
    let already_dragging = {
        let mut activity = state.activity.lock().unwrap();
        let was = activity.perch.dragging;
        activity.begin_native_drag();
        was
    };
    if !already_dragging {
        state.audio.trigger(SfxCue::PetLift);
        let _ = app.emit(
            "sena://pet-drag-motion",
            companion_activity::PetDragMotionPayload {
                phase: "started",
                vx: 0.0,
                vy: 0.0,
                rail_sliding: false,
            },
        );
    }
}

fn pet_logical_position(app: &AppHandle) -> Option<(f64, f64)> {
    app.get_webview_window("pet").and_then(|window| {
        let pos = window.outer_position().ok()?;
        Some(physical_to_logical_on_monitors(&window, pos.x, pos.y))
    })
}

#[tauri::command]
fn notify_user_dragged_pet(app: AppHandle, state: State<'_, SharedAppState>) {
    mark_pet_drag_activity(&state, Instant::now());
    let position = pet_logical_position(&app);
    if let Some(pos) = position {
        if let Ok(mut guard) = state.pet_actual_logical_pos.lock() {
            *guard = Some(pos);
        }
    }
    let was_dragging = {
        let mut activity = state.activity.lock().unwrap();
        let was = activity.perch.dragging;
        activity.finish_drag(position);
        was
    };
    if was_dragging {
        state.audio.trigger(SfxCue::PetLand);
        let _ = app.emit(
            "sena://pet-drag-motion",
            companion_activity::PetDragMotionPayload {
                phase: "landed",
                vx: 0.0,
                vy: 0.0,
                rail_sliding: false,
            },
        );
    }
}

/// 伴读趴墙故障路径诊断：按 权限 / 识别 / 定位 / 时序 / 让位 分层统计最近的探测结论（仅本地，不含 PID 与输入内容）。
#[tauri::command]
fn get_perch_diagnostics() -> perch_acquisition::PerchDiagnosticsSnapshot {
    perch_acquisition::diagnostics_snapshot()
}

/// 安装卫生报告：本次启动清理了哪些同 bundle id 的旧副本、是否修复了指向旧路径的开机自启（macOS）。
#[tauri::command]
fn get_install_hygiene_report() -> Option<install_hygiene::InstallHygieneReport> {
    install_hygiene::last_report()
}

#[tauri::command]
fn get_perch_settings(state: State<'_, SharedAppState>) -> PerchSettingsStatus {
    let trusted = window_perch::accessibility_trusted();
    state
        .activity
        .lock()
        .map(|g| g.perch.status(trusted))
        .unwrap_or(PerchSettingsStatus {
            auto_perch_enabled: true,
            accessibility_trusted: false,
            currently_perched: false,
            target_app: None,
            target_source: None,
        })
}

#[tauri::command]
fn set_auto_perch_enabled(
    app: AppHandle,
    state: State<'_, SharedAppState>,
    enabled: bool,
) -> PerchSettingsStatus {
    let trusted = window_perch::accessibility_trusted();
    let status = if let Ok(mut g) = state.activity.lock() {
        g.invalidate_observations();
        g.perch.set_auto_perch_enabled(enabled);
        g.sync_perched();
        g.send_snapshot();
        g.perch.status(trusted)
    } else {
        PerchSettingsStatus {
            auto_perch_enabled: enabled,
            accessibility_trusted: false,
            currently_perched: false,
            target_app: None,
            target_source: None,
        }
    };
    if let Ok(mut prefs_guard) = state.user_prefs.lock() {
        prefs_guard.auto_perch_enabled = enabled;
        let snapshot = prefs_guard.clone();
        if let Ok(dir) = app.path().app_config_dir() {
            std::thread::spawn(move || {
                let _ = user_settings::save_preferences(&dir, snapshot);
            });
        }
    }
    status
}

#[cfg(target_os = "macos")]
pub(crate) fn reset_and_prompt_macos_accessibility() -> bool {
    if window_perch::accessibility_trusted() {
        return true;
    }
    let _ = std::process::Command::new("tccutil")
        .args(["reset", "Accessibility", "com.sena.promptpet"])
        .status();
    let trusted = window_perch::request_macos_accessibility_prompt();
    if !trusted {
        let _ = std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
            .spawn();
    }
    trusted
}

#[tauri::command]
fn request_accessibility_permission(state: State<'_, SharedAppState>) -> PerchSettingsStatus {
    #[cfg(target_os = "macos")]
    {
        let _ = reset_and_prompt_macos_accessibility();
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window_perch::request_macos_accessibility_prompt();
    }
    get_perch_settings(state)
}

pub(crate) fn diagnose_and_heal_perch_internal(
    app: &AppHandle,
    auto_enable_if_paused: bool,
    trigger: &str,
) -> Result<window_perch::PerchSelfCheckReport, String> {
    let state = app.state::<SharedAppState>();
    if auto_enable_if_paused && state.pet_dormant_atomic.load(Ordering::Acquire) {
        state.pet_dormant_atomic.store(false, Ordering::Release);
        let _ = app.emit("sena://pet-toggle-dormant", ());
    }
    let pet_dormant = state.pet_dormant_atomic.load(Ordering::Acquire);
    let real_opt_open = state.optimizer_visible_atomic.load(Ordering::Acquire);
    let real_magic_lock = state
        .magic
        .lock()
        .map(|m| m.is_perch_lock_needed())
        .unwrap_or(false);
    let prev_front_pid = state
        .previous_frontmost_pid
        .lock()
        .ok()
        .and_then(|g| *g);

    let (permit, companion_enabled, preferred_pid, mut perch_model) = {
        let g = state
            .activity
            .lock()
            .map_err(|_| "无法锁定伴随状态机".to_string())?;
        (
            g.observation_permit(),
            g.preference,
            prev_front_pid.or(g.last_external_pid),
            g.perch.clone(),
        )
    };

    let now = Instant::now();
    let deadline = now + Duration::from_millis(380);
    let report = permit
        .probe(deadline, || {
            perch_model.diagnose_and_heal(
                trigger,
                auto_enable_if_paused,
                companion_enabled,
                pet_dormant,
                real_opt_open,
                real_magic_lock,
                preferred_pid,
                now,
            )
        })
        .unwrap_or_else(|| window_perch::PerchSelfCheckReport {
            trigger: trigger.to_string(),
            anomaly_code: window_perch::PerchAnomalyCode::AxTreeColdOrStale,
            outcome: window_perch::PerchRecoveryOutcome::UnresolvedNeedsClick,
            perched_after: perch_model.is_perched(),
            target_app: None,
            target_pid: preferred_pid,
            target_source: None,
            actions_taken: vec!["probe_budget_exceeded".to_string()],
            user_hint_zh: "外部窗口无障碍响应超时；请点击一次目标输入框以触发重新挂载。".to_string(),
            user_hint_en: "External window accessibility probe timed out; click the target input box once to retry.".to_string(),
        });

    let reenabled_perch = report
        .actions_taken
        .iter()
        .any(|a| a == "auto_reenabled_perch");

    if let Ok(mut g) = state.activity.lock() {
        if permit.current() {
            g.perch = perch_model;
            if let Some(pid) = report.target_pid {
                g.last_external_pid = Some(pid);
            }
            g.sync_perched();
            g.send_snapshot();
        }
    }

    if reenabled_perch {
        if let Ok(mut prefs_guard) = state.user_prefs.lock() {
            prefs_guard.auto_perch_enabled = true;
            let snapshot = prefs_guard.clone();
            if let Ok(dir) = app.path().app_config_dir() {
                std::thread::spawn(move || {
                    let _ = user_settings::save_preferences(&dir, snapshot);
                });
            }
        }
    }

    Ok(report)
}

#[tauri::command]
fn diagnose_and_heal_perch(
    app: AppHandle,
    auto_enable_if_paused: Option<bool>,
) -> Result<window_perch::PerchSelfCheckReport, String> {
    diagnose_and_heal_perch_internal(&app, auto_enable_if_paused.unwrap_or(true), "manual_ui")
}

#[tauri::command]
fn set_app_locale(
    app: AppHandle,
    state: State<'_, SharedAppState>,
    locale: String,
) -> Result<(), String> {
    let is_en = locale == "en";
    state.ui_locale_en.store(is_en, Ordering::Relaxed);
    let comp_enabled = state
        .activity
        .lock()
        .map(|g| g.preference)
        .unwrap_or(true);
    let auto_enabled = app.autolaunch().is_enabled().unwrap_or(false);
    let hint = default_panel_shortcut_hint();
    if let Ok(guard) = state.tray_items.lock() {
        if let Some(items) = guard.as_ref() {
            let _ = items.toggle.set_text(if is_en {
                format!("✦ Toggle Prompt Optimizer ({hint})")
            } else {
                format!("✦ 打开 / 收起提示词面板 ({hint})")
            });
            let _ = items
                .pause_companion
                .set_text(format_tray_companion_label(comp_enabled, is_en));
            let _ = items
                .autostart
                .set_text(format_tray_autostart_label(auto_enabled, is_en));
            let _ = items.reset.set_text(if is_en {
                "Reset Window Positions"
            } else {
                "重置星奈与面板位置"
            });
            let _ = items.quit.set_text(if is_en {
                "Quit Sena"
            } else {
                "退出星奈"
            });
        }
    }
    sync_tray_persona_and_tempo(&app);
    Ok(())
}

#[tauri::command]
fn update_alpha_mask(state: State<'_, SharedAppState>, rows: Vec<u32>) -> Result<(), String> {
    let mut guard = state.alpha_mask.lock().map_err(|e| e.to_string())?;
    guard.update_from_slice(&rows);
    Ok(())
}

pub(crate) fn apply_pet_cursor_ignore(pet_win: &tauri::WebviewWindow, ignore: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        if let Ok(hwnd) = pet_win.hwnd() {
            windows_native::set_window_click_through(hwnd.0 as isize, ignore);
            return Ok(());
        }
    }
    pet_win
        .set_ignore_cursor_events(ignore)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn set_pet_click_through(app: AppHandle, ignore: bool) -> Result<(), String> {
    if let Some(pet_win) = app.get_webview_window("pet") {
        apply_pet_cursor_ignore(&pet_win, ignore)?;
    }
    Ok(())
}

#[tauri::command]
fn set_pinned_state(state: State<'_, SharedAppState>, pinned: bool) -> Result<bool, String> {
    let mut guard = state.pinned.lock().map_err(|e| e.to_string())?;
    *guard = pinned;
    Ok(*guard)
}

#[tauri::command]
fn get_global_shortcut_status(state: State<'_, SharedAppState>) -> ShortcutStatus {
    let sc = state
        .active_shortcut
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| DEFAULT_GLOBAL_SHORTCUT.to_string());
    let err = state.shortcut_error.lock().ok().and_then(|g| g.clone());
    ShortcutStatus {
        shortcut: sc,
        registered: err.is_none(),
        error: err,
    }
}

#[tauri::command]
fn update_global_shortcut(app: AppHandle, shortcut: String) -> Result<ShortcutStatus, String> {
    let previous = app
        .state::<SharedAppState>()
        .active_shortcut
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| DEFAULT_GLOBAL_SHORTCUT.to_string());
    apply_global_shortcut(&app, &shortcut).map_err(|err| {
        // sync_global_shortcuts 已 unregister_all：新组合注册失败时回滚到上一个可用组合，
        // 否则旧面板快捷键会一直失效到重启。回滚结果写入 shortcut_error，可由状态查询看到。
        if previous.trim() != shortcut.trim() {
            let _ = apply_global_shortcut(&app, &previous);
        }
        err
    })
}

#[tauri::command]
fn get_magic_shortcut_status(state: State<'_, SharedAppState>) -> ShortcutStatus {
    let sc = state
        .active_magic_shortcut
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| user_settings::DEFAULT_MAGIC_SHORTCUT.to_string());
    let enabled = state
        .user_prefs
        .lock()
        .map(|p| p.magic_optimize.enabled)
        .unwrap_or(true);
    let err = state
        .magic_shortcut_error
        .lock()
        .ok()
        .and_then(|g| g.clone());
    ShortcutStatus {
        shortcut: sc,
        registered: enabled && err.is_none(),
        error: err,
    }
}

#[tauri::command]
fn update_magic_shortcut(app: AppHandle, shortcut: String) -> Result<ShortcutStatus, String> {
    let state = app.state::<SharedAppState>();
    let panel_sc = state
        .active_shortcut
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| DEFAULT_GLOBAL_SHORTCUT.to_string());
    let magic_on = state
        .user_prefs
        .lock()
        .map(|p| p.magic_optimize.enabled)
        .unwrap_or(true);
    let previous_magic = state
        .user_prefs
        .lock()
        .map(|p| p.magic_optimize.shortcut.clone())
        .unwrap_or_else(|_| user_settings::DEFAULT_MAGIC_SHORTCUT.to_string());
    let status = match sync_global_shortcuts(&app, &panel_sc, &shortcut, magic_on).1 {
        Ok(status) => status,
        Err(err) => {
            // 新魔法快捷键注册失败（被占用 / 与面板键相同）时 unregister_all 已清掉旧 ⌥E，
            // 回滚注册原组合，避免原位优化快捷键静默失效到重启。
            let _ = sync_global_shortcuts(&app, &panel_sc, &previous_magic, magic_on);
            return Err(err);
        }
    };
    let mut prefs = state.user_prefs.lock().map_err(|e| e.to_string())?.clone();
    prefs.magic_optimize.shortcut = status.shortcut.clone();
    if let Ok(dir) = app.path().app_config_dir() {
        if let Ok(saved) = user_settings::save_preferences(&dir, prefs) {
            state.prefs_exists_on_disk.store(true, Ordering::Release);
            if let Ok(mut g) = state.user_prefs.lock() {
                *g = saved.clone();
            }
            let _ = app.emit("sena://user-preferences-updated", &saved);
        }
    }
    magic_optimizer::emit_magic_state(&app);
    Ok(status)
}

#[tauri::command]
fn get_magic_state(app: AppHandle) -> magic_optimizer::MagicStatePayload {
    let state = app.state::<SharedAppState>();
    let is_en = state.ui_locale_en.load(Ordering::Relaxed);
    let sc = state
        .user_prefs
        .lock()
        .map(|p| p.magic_optimize.shortcut.clone())
        .unwrap_or_else(|_| user_settings::DEFAULT_MAGIC_SHORTCUT.to_string());
    let payload = state.magic.lock().unwrap().build_payload(&sc, is_en);
    payload
}

#[tauri::command]
fn confirm_magic_privacy_consent(
    app: AppHandle,
    granted: bool,
) -> Result<StoredUserPreferences, String> {
    magic_optimizer::confirm_magic_privacy_consent_internal(&app, granted)
}

#[tauri::command]
fn trigger_magic_optimize_now(app: AppHandle) {
    magic_optimizer::trigger_magic_shortcut(&app);
}

#[tauri::command]
fn undo_last_magic_optimization(app: AppHandle) -> Result<bool, String> {
    magic_optimizer::undo_last_magic_optimization_internal(&app)
}

#[tauri::command]
fn mute_magic_for_current_app(app: AppHandle, app_name: Option<String>) {
    let state = app.state::<SharedAppState>();
    {
        let mut m = state.magic.lock().unwrap();
        let target = app_name.unwrap_or_else(|| match &m.phase {
            magic_optimizer::MagicPhase::SuggestReady { anchor, .. } => anchor.app_name.clone(),
            _ => String::new(),
        });
        m.mute_app_for_cooldown(&target, Instant::now());
    }
    magic_optimizer::emit_magic_state(&app);
}

#[tauri::command]
fn toggle_optimizer_window(
    app: AppHandle,
    force_open: Option<bool>,
) -> Result<PopupPlacement, String> {
    toggle_optimizer_window_internal(&app, force_open)
}

#[tauri::command]
fn get_device_anchor_status(
    app: AppHandle,
    state: State<'_, SharedAppState>,
) -> device_anchor::DeviceAnchorStatus {
    let dir = app.path().app_config_dir().ok();
    let existing_cid = state
        .user_prefs
        .lock()
        .ok()
        .map(|p| p.install_client_id.clone());
    let status = device_anchor::get_device_anchor_status(dir.as_deref(), existing_cid.as_deref());
    if let Ok(mut guard) = state.user_prefs.lock() {
        if user_settings::is_valid_install_client_id(&status.anchor_id)
            && guard.install_client_id != status.anchor_id
        {
            guard.install_client_id = status.anchor_id.clone();
        }
    }
    status
}

#[tauri::command]
async fn test_llm_connection(req: ConnectionTestRequest) -> Result<ConnectionTestResult, String> {
    prompt_engine::test_model_connection(req).await
}

#[tauri::command]
async fn stream_optimize_prompt(
    app: AppHandle,
    request: OptimizeRequest,
) -> Result<(), String> {
    // 验收第 3 项：取消提示词优化过程中的持续流式打字音效输出，
    // 仅保留面板打开 (PanelOpen)、优化完成 (OptimizeDone)、复制成功 (PromptCopied) 等离散反馈音效。
    prompt_engine::execute_streaming_optimization(request, |chunk: OptimizeStreamChunk| {
        let _ = app.emit("sena://optimize-stream", &chunk);
    })
    .await
}

fn dock_pet_bottom_right(app: &AppHandle, reset_opt_custom: bool) {
    let state = app.state::<SharedAppState>();
    if reset_opt_custom {
        if let Ok(mut g) = state.optimizer_bounds.lock() {
            *g = OptimizerWindowBounds {
                logical_h: g.logical_h,
                ..Default::default()
            };
        }
        let _ = app.emit("sena://optimizer-manual-height", false);
        save_optimizer_bounds_to_disk(&state);
    }

    if let Some(pet_win) = app.get_webview_window("pet") {
        let _ = pet_win.set_focusable(false);
        let _ = pet_win.set_visible_on_all_workspaces(true);
        #[cfg(target_os = "macos")]
        if let Ok(ns_win) = pet_win.ns_window() {
            macos_native::configure_fullscreen_auxiliary_window(ns_win, true);
        }
        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = pet_win.hwnd() {
            windows_native::configure_frameless_transparent_window(hwnd.0 as isize, true);
        }

        if let Ok(Some(monitor)) = pet_win.primary_monitor() {
            let work = monitor.work_area();
            let scale = monitor.scale_factor().max(1.0);
            let pet_phys_w = (180.0 * scale) as i32;
            let pet_phys_h = (220.0 * scale) as i32;
            let margin_x = (36.0 * scale) as i32;
            let margin_bottom = if cfg!(target_os = "macos") {
                (52.0 * scale) as i32
            } else {
                (24.0 * scale) as i32
            };

            let target_x = (work.position.x + (work.size.width as i32) - pet_phys_w - margin_x)
                .max(work.position.x + 20);
            let target_y = (work.position.y + (work.size.height as i32) - pet_phys_h - margin_bottom)
                .max(work.position.y + 24);

            let (lx, ly) = physical_to_logical_on_monitors(&pet_win, target_x, target_y);
            apply_pet_logical_position(app, lx, ly);
            if let Ok(mut activity) = state.activity.lock() {
                activity.invalidate_observations();
                activity.perch.set_home_logical_pos(lx, ly);
                activity.sync_perched();
            }
        }
        let _ = pet_win.show();
        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = pet_win.hwnd() {
            windows_native::configure_frameless_transparent_window(hwnd.0 as isize, true);
        }
    }
    if let Some(opt_win) = app.get_webview_window("optimizer") {
        let _ = opt_win.set_focusable(true);
        let _ = opt_win.set_visible_on_all_workspaces(true);
        #[cfg(target_os = "windows")]
        {
            // Clear tao's RESIZABLE flag so WM_NCHITTEST never hijacks edges and WS_THICKFRAME stays off;
            // optimizer edge resizing uses pointer-captured resize_optimizer_from_grip.
            let _ = opt_win.set_resizable(false);
        }
        #[cfg(target_os = "macos")]
        if let Ok(ns_win) = opt_win.ns_window() {
            macos_native::configure_fullscreen_auxiliary_window(ns_win, false);
        }
        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = opt_win.hwnd() {
            windows_native::configure_frameless_transparent_window(hwnd.0 as isize, false);
        }
        if reset_opt_custom && opt_win.is_visible().unwrap_or(false) {
            let _ = sync_optimizer_position_to_pet(app);
        }
    }
}

pub fn run() {
    let launched_via_autostart = std::env::args().any(|a| a == "--autostart");
    let (activity, events) = CompanionActivity::new();
    let audio = AudioEngineHandle::spawn(AudioSettings::default(), true);
    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    let state = app.state::<SharedAppState>();
                    let (magic_sc_str, magic_enabled) = state
                        .user_prefs
                        .lock()
                        .map(|p| (p.magic_optimize.shortcut.clone(), p.magic_optimize.enabled))
                        .unwrap_or_else(|_| {
                            (user_settings::DEFAULT_MAGIC_SHORTCUT.to_string(), true)
                        });
                    if magic_enabled {
                        if let Ok(parsed_magic) = Shortcut::from_str(magic_sc_str.trim()) {
                            if shortcut == &parsed_magic {
                                magic_optimizer::trigger_magic_shortcut(app);
                                return;
                            }
                        }
                    }
                    let panel_sc_str = state
                        .active_shortcut
                        .lock()
                        .map(|g| g.clone())
                        .unwrap_or_else(|_| DEFAULT_GLOBAL_SHORTCUT.to_string());
                    if let Ok(parsed_panel) = Shortcut::from_str(panel_sc_str.trim()) {
                        if shortcut == &parsed_panel {
                            let _ = toggle_optimizer_window_internal(app, None);
                            return;
                        }
                    }
                    let _ = toggle_optimizer_window_internal(app, None);
                })
                .build(),
        )
        .manage(SharedAppState {
            activity: Mutex::new(activity),
            magic: Mutex::new(magic_optimizer::MagicOptimizerController::new()),
            preference_store: Mutex::new(()),
            companion_config: Mutex::new(ConfigReader::default()),
            audio,
            user_prefs: Mutex::new(StoredUserPreferences::default()),
            prefs_exists_on_disk: AtomicBool::new(false),
            ui_locale_en: AtomicBool::new(false),
            optimizer_visible_atomic: AtomicBool::new(false),
            optimizer_focused_atomic: AtomicBool::new(false),
            pet_focused_atomic: AtomicBool::new(false),
            pet_visible_atomic: AtomicBool::new(true),
            pet_actual_logical_pos: Mutex::new(None),
            pet_monitor_x_bounds: Mutex::new((16.0, 1244.0)),
            optimizer_logical_rect: Mutex::new((0.0, 0.0, 0.0, 0.0)),
            last_pet_click_open_at: Mutex::new(None),
            last_pet_pat_at: Mutex::new(None),
            last_pet_drag_at: Mutex::new(None),
            touch_combo: Mutex::new(TouchComboTracker::default()),
            alpha_mask: Mutex::new(AlphaMask32::default_center_box()),
            pinned: Mutex::new(false),
            active_shortcut: Mutex::new(DEFAULT_GLOBAL_SHORTCUT.to_string()),
            shortcut_error: Mutex::new(None),
            active_magic_shortcut: Mutex::new(user_settings::DEFAULT_MAGIC_SHORTCUT.to_string()),
            magic_shortcut_error: Mutex::new(None),
            tray_items: Mutex::new(None),
            previous_frontmost_pid: Mutex::new(None),
            optimizer_bounds: Mutex::new(OptimizerWindowBounds::default()),
            bounds_file_path: Mutex::new(None),
            suppress_opt_event_record: AtomicBool::new(false),
            suppress_pet_move_sync: AtomicBool::new(false),
            fullscreen_auto_hidden: AtomicBool::new(false),
            star_bubble_height_px: std::sync::atomic::AtomicU32::new(0),
            star_session_counted: AtomicBool::new(false),
            pet_dormant_atomic: AtomicBool::new(false),
            cached_monitor_work_area: Mutex::new((0, 25, 1920, 1055, 2.0)),
            bounds_save_seq: std::sync::Arc::new(std::sync::atomic::AtomicU64::new(0)),
        })
        .on_window_event(|window, event| {
            let app = window.app_handle();
            let state = app.state::<SharedAppState>();

            if window.label() == "pet" {
                match event {
                    WindowEvent::Focused(focused) => {
                        state.pet_focused_atomic.store(*focused, Ordering::Release);
                        if *focused {
                            record_external_pid_before_pet_interaction(&state);
                            if let Ok(mut act) = state.activity.lock() {
                                act.pet_focused();
                            }
                            #[cfg(target_os = "windows")]
                            {
                                // WebView2 child HWND clicks can momentarily claim Win32 focus;
                                // immediately return foreground focus to the previous external app
                                // unless the optimizer panel is open, and re-assert frameless popup bits.
                                if let Ok(hwnd) = window.hwnd() {
                                    windows_native::configure_frameless_transparent_window(
                                        hwnd.0 as isize,
                                        true,
                                    );
                                }
                                if !state.optimizer_visible_atomic.load(Ordering::Acquire) {
                                    let prev_pid = state
                                        .previous_frontmost_pid
                                        .lock()
                                        .ok()
                                        .and_then(|g| *g)
                                        .or_else(|| {
                                            state
                                                .activity
                                                .lock()
                                                .ok()
                                                .and_then(|act| act.last_external_pid)
                                        });
                                    if let Some(pid) = prev_pid {
                                        windows_native::restore_focus_to_pid(pid);
                                    }
                                    state.pet_focused_atomic.store(false, Ordering::Release);
                                }
                            }
                        }
                    }
                    WindowEvent::Moved(_) => {
                        if state.suppress_pet_move_sync.load(Ordering::Acquire) {
                            return;
                        }
                        if let Some(pos) = pet_logical_position(app) {
                            if let Ok(mut guard) = state.pet_actual_logical_pos.lock() {
                                *guard = Some(pos);
                            }
                        }
                        let is_custom = state
                            .optimizer_bounds
                            .lock()
                            .map(|g| g.customized)
                            .unwrap_or(false);
                        if !is_custom {
                            if let Some(opt_win) = app.get_webview_window("optimizer") {
                                if opt_win.is_visible().unwrap_or(false) {
                                    let _ = sync_optimizer_position_to_pet(app);
                                }
                            }
                        }
                    }
                    _ => {}
                }
            } else if window.label() == "optimizer" {
                if let WindowEvent::Focused(focused) = event {
                    state
                        .optimizer_focused_atomic
                        .store(*focused, Ordering::Release);
                    if *focused {
                        state
                            .optimizer_visible_atomic
                            .store(true, Ordering::Release);
                        state.activity.lock().unwrap().optimizer_focused();
                    }
                }
                record_optimizer_user_geometry(app, event);
            }
        })
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            {
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            }
            #[cfg(target_os = "windows")]
            {
                // Arm Raw Input AFTER tao::EventLoop::new() has run so tao's default
                // RIDEV_DEVNOTIFY registration cannot overwrite our RIDEV_INPUTSINK listener.
                windows_native::arm_raw_input_after_event_loop();
            }

            let mut initial_comp_enabled = true;
            if let Ok(cfg_dir) = app.path().app_config_dir() {
                let bounds_path = cfg_dir.join("optimizer_bounds.json");
                let state = app.state::<SharedAppState>();
                initial_comp_enabled = companion_config::load_enabled(&cfg_dir);
                state.activity.lock().unwrap().preference = initial_comp_enabled;
                state.audio.set_companion_enabled(initial_comp_enabled);

                device_anchor::set_runtime_config_dir(cfg_dir.clone());
                let loaded_prefs = user_settings::load_preferences_with_device_anchor(&cfg_dir);
                state
                    .audio
                    .update_settings(loaded_prefs.preferences.audio.clone());
                if let Ok(mut act) = state.activity.lock() {
                    act.perch
                        .set_auto_perch_enabled(loaded_prefs.preferences.auto_perch_enabled);
                    if !loaded_prefs.preferences.preferred_rim_ratios.is_empty() {
                        let map: std::collections::HashMap<String, f64> = loaded_prefs
                            .preferences
                            .preferred_rim_ratios
                            .iter()
                            .map(|(k, v)| (k.clone(), *v))
                            .collect();
                        act.perch.import_preferred_rim_ratios(map);
                    }
                }
                if loaded_prefs.exists_on_disk {
                    state.prefs_exists_on_disk.store(true, Ordering::Release);
                }
                if let Ok(mut up) = state.user_prefs.lock() {
                    *up = loaded_prefs.preferences;
                }

                if let Ok(raw) = fs::read_to_string(&bounds_path) {
                    if let Ok(parsed) = serde_json::from_str::<OptimizerWindowBounds>(&raw) {
                        if let Ok(mut g) = state.optimizer_bounds.lock() {
                            *g = parsed;
                        }
                    }
                }
                if let Ok(mut pg) = state.bounds_file_path.lock() {
                    *pg = Some(bounds_path);
                };
            }

            let handle = app.handle().clone();
            dock_pet_bottom_right(&handle, false);

            let (init_magic_sc, init_magic_on) = handle
                .state::<SharedAppState>()
                .user_prefs
                .lock()
                .map(|p| (p.magic_optimize.shortcut.clone(), p.magic_optimize.enabled))
                .unwrap_or_else(|_| (user_settings::DEFAULT_MAGIC_SHORTCUT.to_string(), true));
            if sync_global_shortcuts(
                &handle,
                DEFAULT_GLOBAL_SHORTCUT,
                &init_magic_sc,
                init_magic_on,
            )
            .0
            .is_err()
            {
                let _ = sync_global_shortcuts(&handle, "Alt+S", &init_magic_sc, init_magic_on);
            }

            let sc_hint = default_panel_shortcut_hint();
            let initial_autostart = app.autolaunch().is_enabled().unwrap_or(false);
            let initial_summary = app
                .path()
                .app_config_dir()
                .ok()
                .map(|dir| companion_config::read_overlay_summary(&dir))
                .unwrap_or_default();
            let boot_now_ms = user_settings::now_unix_ms() as i64;
            let initial_muted_1h = initial_summary
                .mute_until_ms
                .is_some_and(|u| u > boot_now_ms);

            let item_toggle = MenuItem::with_id(
                app,
                "toggle_opt",
                format!("✦ 打开 / 收起提示词面板 ({sc_hint})"),
                true,
                None::<&str>,
            )?;
            let item_pause = MenuItem::with_id(
                app,
                "toggle_companion",
                format_tray_companion_label(initial_comp_enabled, false),
                true,
                None::<&str>,
            )?;

            let persona_submenu = Submenu::new(app, "陪伴性格预设", true)?;
            let mut persona_checks = Vec::new();
            for (pid, zh, _, _, _) in companion_config::BUILTIN_PRESET_SPECS {
                let chk = CheckMenuItem::with_id(
                    app,
                    format!("persona:{pid}"),
                    zh,
                    true,
                    pid == initial_summary.active_preset_id,
                    None::<&str>,
                )?;
                persona_submenu.append(&chk)?;
                persona_checks.push((pid.to_string(), chk));
            }

            let tempo_submenu = Submenu::new(app, "陪伴打扰度", true)?;
            let mut tempo_checks = Vec::new();
            for (tm, zh, _) in companion_config::TEMPO_SPECS {
                let chk = CheckMenuItem::with_id(
                    app,
                    format!("tempo:{tm}"),
                    zh,
                    true,
                    tm == initial_summary.tempo_mode,
                    None::<&str>,
                )?;
                tempo_submenu.append(&chk)?;
                tempo_checks.push((tm.to_string(), chk));
            }
            let tempo_sep = PredefinedMenuItem::separator(app)?;
            tempo_submenu.append(&tempo_sep)?;
            let mute_1h_check = CheckMenuItem::with_id(
                app,
                "tempo:mute1h",
                format_mute_1h_label(initial_muted_1h, false),
                true,
                initial_muted_1h,
                None::<&str>,
            )?;
            tempo_submenu.append(&mute_1h_check)?;

            let open_persona_settings = MenuItem::with_id(
                app,
                "open_companion_settings",
                "自定义性格微调与词包…",
                true,
                None::<&str>,
            )?;

            let item_autostart = MenuItem::with_id(
                app,
                "toggle_autostart",
                format_tray_autostart_label(initial_autostart, false),
                true,
                None::<&str>,
            )?;
            let item_reset =
                MenuItem::with_id(app, "reset_pos", "重置星奈与面板位置", true, None::<&str>)?;
            let item_quit = MenuItem::with_id(app, "quit", "退出星奈", true, None::<&str>)?;
            let tray_menu = Menu::with_items(
                app,
                &[
                    &item_toggle,
                    &item_pause,
                    &persona_submenu,
                    &tempo_submenu,
                    &open_persona_settings,
                    &item_autostart,
                    &item_reset,
                    &item_quit,
                ],
            )?;

            if let Ok(mut tray_guard) = app.state::<SharedAppState>().tray_items.lock() {
                *tray_guard = Some(TrayMenuItems {
                    toggle: item_toggle,
                    pause_companion: item_pause,
                    persona_submenu,
                    persona_checks,
                    tempo_submenu,
                    tempo_checks,
                    mute_1h_check,
                    open_persona_settings,
                    autostart: item_autostart,
                    reset: item_reset,
                    quit: item_quit,
                });
            }

            let dispatch_menu = |app: &AppHandle, id: &str| {
                if handle_companion_quick_menu_action(app, id) {
                    return;
                }
                match id {
                    "toggle_opt" => {
                        let _ = toggle_optimizer_window_internal(app, None);
                    }
                    "toggle_companion" => {
                        let cur = app
                            .state::<SharedAppState>()
                            .activity
                            .lock()
                            .map(|g| g.preference)
                            .unwrap_or(true);
                        let _ = apply_companion_enabled_internal(app, !cur);
                    }
                    "toggle_autostart" => {
                        let mgr = app.autolaunch();
                        let cur = mgr.is_enabled().unwrap_or(false);
                        let next_res = if cur { mgr.disable() } else { mgr.enable() };
                        if next_res.is_ok() {
                            let now_on = !cur;
                            let state = app.state::<SharedAppState>();
                            let is_en = state.ui_locale_en.load(Ordering::Relaxed);
                            if let Ok(guard) = state.tray_items.lock() {
                                if let Some(items) = guard.as_ref() {
                                    let _ = items
                                        .autostart
                                        .set_text(format_tray_autostart_label(now_on, is_en));
                                }
                            };
                        }
                    }
                    "reset_pos" => {
                        dock_pet_bottom_right(app, true);
                    }
                    "quit" => {
                        static QUITTING: AtomicBool = AtomicBool::new(false);
                        if !QUITTING.swap(true, Ordering::SeqCst) {
                            let _ = app.emit("sena://pet-farewell", ());
                            let exit_handle = app.clone();
                            std::thread::spawn(move || {
                                std::thread::sleep(Duration::from_millis(340));
                                exit_handle.exit(0);
                            });
                        }
                    }
                    _ => {}
                }
            };

            app.on_menu_event(move |app, ev| {
                dispatch_menu(app, ev.id.as_ref());
            });

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&tray_menu)
                .show_menu_on_left_click(cfg!(target_os = "macos"))
                .tooltip(format!("星奈 · 提示词优化助手 ({sc_hint})"))
                .on_tray_icon_event(|tray, ev| {
                    if !cfg!(target_os = "macos") {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = ev
                        {
                            let _ = toggle_optimizer_window_internal(tray.app_handle(), None);
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _ = tray_builder.build(app)?;

            let onboarding_pending = !launched_via_autostart
                && app
                    .state::<SharedAppState>()
                    .user_prefs
                    .lock()
                    .map(|p| p.onboarding.status == user_settings::OnboardingStatus::Pending)
                    .unwrap_or(false);

            if onboarding_pending {
                let onboard_handle = handle.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(450)).await;
                    let onb_h = onboard_handle.clone();
                    let _ = onboard_handle.run_on_main_thread(move || {
                        let _ = toggle_optimizer_window_internal(&onb_h, Some(true));
                        let _ = onb_h.emit("sena://open-onboarding", ());
                    });
                });
            }

            #[cfg(target_os = "macos")]
            {
                let should_prompt_ax = {
                    let st = app.state::<SharedAppState>();
                    let act = st.activity.lock().unwrap();
                    !onboarding_pending
                        && act.preference
                        && act.perch.auto_perch_enabled
                        && !window_perch::accessibility_trusted()
                };
                if should_prompt_ax {
                    std::thread::spawn(|| {
                        std::thread::sleep(std::time::Duration::from_millis(1200));
                        if !window_perch::accessibility_trusted() {
                            let _ = reset_and_prompt_macos_accessibility();
                        }
                    });
                }
            }

            install_hygiene::spawn(handle.clone());
            agent_bridge::spawn_loopback_listener(handle.clone());
            let upd_handle = handle.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(15)).await;
                let _ = check_app_update(upd_handle, Some(true)).await;
            });
            tauri::async_runtime::spawn(companion_activity::run_loop(handle, events));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_companion_enabled,
            set_companion_enabled,
            get_user_preferences,
            save_user_preferences,
            play_interaction_sfx,
            preview_typing_tone_mode,
            trigger_agent_status_demo,
            read_companion_config,
            read_companion_snapshot,
            save_companion_overlay,
            reset_companion_overlay,
            import_companion_pack,
            delete_companion_pack,
            popup_pet_quick_menu,
            companion_config_path,
            companion_config_stamp,
            record_activity_pulse,
            get_activity_snapshot,
            mark_self_clipboard_copy,
            copy_prompt_to_clipboard,
            dismiss_optimizer_and_restore_focus,
            fit_optimizer_height,
            resize_optimizer_from_grip,
            prepare_pet_click_interaction,
            restore_focus_after_pet_pat,
            toggle_optimizer_window_from_pet,
            trigger_pet_pat_interaction,
            begin_pet_drag,
            notify_user_dragged_pet,
            get_perch_settings,
            get_perch_diagnostics,
            get_install_hygiene_report,
            set_auto_perch_enabled,
            request_accessibility_permission,
            diagnose_and_heal_perch,
            set_app_locale,
            update_alpha_mask,
            set_pet_click_through,
            set_pinned_state,
            get_global_shortcut_status,
            update_global_shortcut,
            get_magic_shortcut_status,
            update_magic_shortcut,
            get_magic_state,
            magic_optimizer::open_magic_review,
            confirm_magic_privacy_consent,
            trigger_magic_optimize_now,
            undo_last_magic_optimization,
            mute_magic_for_current_app,
            toggle_optimizer_window,
            get_device_anchor_status,
            test_llm_connection,
            stream_optimize_prompt,
            get_onboarding_state,
            set_onboarding_status,
            mark_onboarding_milestone,
            get_app_update_config,
            set_release_channel,
            check_app_update,
            download_and_install_update,
            open_external_update_url,
            get_star_prompt_status,
            record_star_optimize_success,
            mark_star_prompt_shown,
            act_star_prompt,
            set_star_bubble_active,
            set_pet_dormant_mode,
        ])
        .run(tauri::generate_context!())
        .expect("启动 SenaPromptPet 时发生错误");
}
