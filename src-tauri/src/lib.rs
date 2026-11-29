pub mod input_sensor;
pub mod prompt_engine;
pub mod window_manager;
pub mod window_perch;

use input_sensor::{ActivitySnapshot, BaseActivityState, KeystrokeSensor};
use prompt_engine::{
    ConnectionTestRequest, ConnectionTestResult, OptimizeRequest, OptimizeStreamChunk,
};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::str::FromStr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, State, WindowEvent, Wry,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use window_manager::{compute_popup_anchor, AlphaMask32, PopupPlacement};
use window_perch::{PerchController, PerchSettingsStatus};

pub const DEFAULT_GLOBAL_SHORTCUT: &str = "Alt+Space";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutStatus {
    pub shortcut: String,
    pub registered: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerchGreetPayload {
    pub app_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizerWindowBounds {
    pub logical_x: f64,
    pub logical_y: f64,
    pub logical_w: f64,
    pub logical_h: f64,
    pub customized: bool,
}

impl Default for OptimizerWindowBounds {
    fn default() -> Self {
        Self {
            logical_x: 0.0,
            logical_y: 0.0,
            logical_w: 412.0,
            logical_h: 480.0,
            customized: false,
        }
    }
}

pub struct TrayMenuItems {
    pub toggle: MenuItem<Wry>,
    pub reset: MenuItem<Wry>,
    pub quit: MenuItem<Wry>,
}

pub struct SharedAppState {
    pub sensor: Arc<KeystrokeSensor>,
    pub perch: Arc<Mutex<PerchController>>,
    pub alpha_mask: Mutex<AlphaMask32>,
    pub pinned: Mutex<bool>,
    pub active_shortcut: Mutex<String>,
    pub shortcut_error: Mutex<Option<String>>,
    pub tray_items: Mutex<Option<TrayMenuItems>>,
    pub previous_frontmost_pid: Mutex<Option<i32>>,
    pub optimizer_bounds: Mutex<OptimizerWindowBounds>,
    pub bounds_file_path: Mutex<Option<PathBuf>>,
    pub suppress_opt_event_record: AtomicBool,
}

#[cfg(target_os = "macos")]
mod macos_native {
    use std::ffi::{c_char, c_void, CString};

    #[link(name = "AppKit", kind = "framework")]
    extern "C" {}

    #[link(name = "objc", kind = "dylib")]
    extern "C" {
        fn objc_getClass(name: *const c_char) -> *const c_void;
        fn sel_registerName(name: *const c_char) -> *const c_void;
        fn objc_msgSend();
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

    pub fn get_frontmost_external_pid(our_pid: i32) -> Option<i32> {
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
            if pid > 0 && pid != our_pid {
                Some(pid)
            } else {
                None
            }
        }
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
                // NSApplicationActivateIgnoringOtherApps = 1 << 1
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

            // CanJoinAllSpaces (1<<0) | Stationary (1<<4) | FullScreenAuxiliary (1<<8)
            let behavior: usize = (1 << 0) | (1 << 4) | (1 << 8);
            msg_set_usize(
                ns_win,
                sel_registerName(b"setCollectionBehavior:\0".as_ptr() as *const c_char),
                behavior,
            );
            // NSStatusWindowLevel = 25 (可浮于全屏 Space 之上)，面板使用 26 保证在桌宠旁不被挡
            let level: isize = if is_pet { 25 } else { 26 };
            msg_set_isize(
                ns_win,
                sel_registerName(b"setLevel:\0".as_ptr() as *const c_char),
                level,
            );
        }
    }
}

#[derive(Clone, Copy)]
struct MonitorLogicalBox {
    phys_x: i32,
    phys_y: i32,
    scale: f64,
    lx: f64,
    ly: f64,
    lw: f64,
    lh: f64,
}

fn collect_monitors(win: &tauri::WebviewWindow) -> Vec<MonitorLogicalBox> {
    let mut out = Vec::new();
    if let Ok(list) = win.available_monitors() {
        for m in list {
            let scale = m.scale_factor().max(1.0);
            let p = m.position();
            let s = m.size();
            out.push(MonitorLogicalBox {
                phys_x: p.x,
                phys_y: p.y,
                scale,
                lx: (p.x as f64) / scale,
                ly: (p.y as f64) / scale,
                lw: (s.width as f64) / scale,
                lh: (s.height as f64) / scale,
            });
        }
    }
    if out.is_empty() {
        let scale = win.scale_factor().unwrap_or(2.0).max(1.0);
        out.push(MonitorLogicalBox {
            phys_x: 0,
            phys_y: 0,
            scale,
            lx: 0.0,
            ly: 0.0,
            lw: 1440.0,
            lh: 900.0,
        });
    }
    out
}

/// 多显示器与混合 DPI (Retina 2x + 外接屏 1x) 精确物理坐标转换
fn logical_to_physical_on_monitors(win: &tauri::WebviewWindow, lx: f64, ly: f64) -> (i32, i32) {
    let monitors = collect_monitors(win);
    let target_m = monitors
        .iter()
        .find(|m| lx >= m.lx && lx < m.lx + m.lw && ly >= m.ly && ly < m.ly + m.lh)
        .unwrap_or(&monitors[0]);

    let px = target_m.phys_x + ((lx - target_m.lx) * target_m.scale).round() as i32;
    let py = target_m.phys_y + ((ly - target_m.ly) * target_m.scale).round() as i32;
    (px, py)
}

fn physical_to_logical_on_monitors(win: &tauri::WebviewWindow, px: i32, py: i32) -> (f64, f64) {
    let monitors = collect_monitors(win);
    let target_m = monitors
        .iter()
        .find(|m| {
            let mw = (m.lw * m.scale).round() as i32;
            let mh = (m.lh * m.scale).round() as i32;
            px >= m.phys_x && px < m.phys_x + mw && py >= m.phys_y && py < m.phys_y + mh
        })
        .unwrap_or(&monitors[0]);

    let lx = target_m.lx + ((px - target_m.phys_x) as f64) / target_m.scale;
    let ly = target_m.ly + ((py - target_m.phys_y) as f64) / target_m.scale;
    (lx, ly)
}

fn apply_pet_logical_position(app: &AppHandle, logical_x: f64, logical_y: f64) {
    if let Some(pet_win) = app.get_webview_window("pet") {
        let (phys_x, phys_y) = logical_to_physical_on_monitors(&pet_win, logical_x, logical_y);
        let _ = pet_win.set_position(tauri::Position::Physical(tauri::PhysicalPosition {
            x: phys_x,
            y: phys_y,
        }));
    }
}

fn save_optimizer_bounds_to_disk(state: &SharedAppState) {
    let path_opt = state.bounds_file_path.lock().ok().and_then(|g| g.clone());
    let bounds_opt = state.optimizer_bounds.lock().ok().map(|g| g.clone());
    if let (Some(path), Some(bounds)) = (path_opt, bounds_opt) {
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string_pretty(&bounds) {
            let _ = fs::write(path, json);
        }
    }
}

/// 恢复或夹紧已保存的提示词窗口尺寸与位置（兼容外接显示器拔插防越界）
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

    // 匹配窗口中心或顶部拖拽栏所在的显示器；若外接显示器已拔除，自动回退主显示器并做边界夹紧！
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
    let max_h = ((mon.lh - 36.0) * 0.90).max(360.0);
    let clamped_w = saved.logical_w.clamp(340.0, max_w);
    let clamped_h = saved.logical_h.clamp(360.0, max_h);

    let min_x = mon.lx + 8.0;
    let max_x = (mon.lx + mon.lw - clamped_w - 8.0).max(min_x);
    let min_y = mon.ly + 28.0; // 避开 macOS 顶部菜单栏
    let max_y = (mon.ly + mon.lh - clamped_h - 12.0).max(min_y);

    let clamped_x = saved.logical_x.clamp(min_x, max_x);
    let clamped_y = saved.logical_y.clamp(min_y, max_y);

    let phys_x = mon.phys_x + ((clamped_x - mon.lx) * mon.scale).round() as i32;
    let phys_y = mon.phys_y + ((clamped_y - mon.ly) * mon.scale).round() as i32;
    let phys_w = (clamped_w * mon.scale).round() as u32;
    let phys_h = (clamped_h * mon.scale).round() as u32;

    state
        .suppress_opt_event_record
        .store(true, Ordering::Relaxed);
    let _ = opt_win.set_size(tauri::Size::Physical(tauri::PhysicalSize {
        width: phys_w,
        height: phys_h,
    }));
    let _ = opt_win.set_position(tauri::Position::Physical(tauri::PhysicalPosition {
        x: phys_x,
        y: phys_y,
    }));
    state
        .suppress_opt_event_record
        .store(false, Ordering::Relaxed);

    let placement = PopupPlacement {
        visible: true,
        pointer_side: "none".to_string(),
        x: phys_x,
        y: phys_y,
    };
    let _ = app.emit("sena://popup-placement", &placement);
    Ok(placement)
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
    let opt_size = opt_win.outer_size().map_err(|e| e.to_string())?;

    let (work_x, work_y, work_w, work_h) = if let Ok(Some(monitor)) = pet_win.current_monitor() {
        let pos = monitor.position();
        let size = monitor.size();
        (pos.x, pos.y, size.width as i32, size.height as i32)
    } else {
        (0, 0, 1920, 1080)
    };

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

    let state = app.state::<SharedAppState>();
    state
        .suppress_opt_event_record
        .store(true, Ordering::Relaxed);
    opt_win
        .set_position(tauri::Position::Physical(tauri::PhysicalPosition {
            x: placement.x,
            y: placement.y,
        }))
        .map_err(|e| {
            state
                .suppress_opt_event_record
                .store(false, Ordering::Relaxed);
            e.to_string()
        })?;
    state
        .suppress_opt_event_record
        .store(false, Ordering::Relaxed);

    let _ = app.emit("sena://popup-placement", &placement);
    Ok(placement)
}

fn hide_optimizer_and_restore_previous_app(app: &AppHandle) -> Result<(), String> {
    if let Some(opt_win) = app.get_webview_window("optimizer") {
        opt_win.hide().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        let state = app.state::<SharedAppState>();
        let prev_pid = state.previous_frontmost_pid.lock().ok().and_then(|g| *g);
        if let Some(pid) = prev_pid {
            macos_native::restore_focus_to_pid(pid);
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

    // 在抢占焦点前记录当前前台外部应用 PID，以便收起时无缝归还输入焦点！
    #[cfg(target_os = "macos")]
    {
        let our_pid = std::process::id() as i32;
        if let Some(ext_pid) = macos_native::get_frontmost_external_pid(our_pid) {
            if let Ok(mut guard) = app.state::<SharedAppState>().previous_frontmost_pid.lock() {
                *guard = Some(ext_pid);
            }
        }
    }

    let placement = restore_or_sync_optimizer_bounds(app)?;
    opt_win.show().map_err(|e| e.to_string())?;
    opt_win.set_focus().map_err(|e| e.to_string())?;

    let _ = app.emit("sena://optimizer-opened", &placement);
    Ok(placement)
}

fn apply_global_shortcut(app: &AppHandle, shortcut_str: &str) -> Result<ShortcutStatus, String> {
    let trimmed = shortcut_str.trim();
    let parsed = Shortcut::from_str(trimmed)
        .map_err(|e| format!("无效的快捷键格式「{}」: {}", trimmed, e))?;

    let manager = app.global_shortcut();
    let _ = manager.unregister_all();

    let state = app.state::<SharedAppState>();
    match manager.register(parsed) {
        Ok(()) => {
            if let Ok(mut g) = state.active_shortcut.lock() {
                *g = trimmed.to_string();
            }
            if let Ok(mut err_g) = state.shortcut_error.lock() {
                *err_g = None;
            }
            Ok(ShortcutStatus {
                shortcut: trimmed.to_string(),
                registered: true,
                error: None,
            })
        }
        Err(e) => {
            let msg = format!(
                "无法注册快捷键「{}」（可能已被其他应用占用）: {}",
                trimmed, e
            );
            if let Ok(mut err_g) = state.shortcut_error.lock() {
                *err_g = Some(msg.clone());
            }
            Err(msg)
        }
    }
}

#[tauri::command]
fn record_activity_pulse(state: State<'_, SharedAppState>, count: Option<u32>) -> ActivitySnapshot {
    state.sensor.record_pulses(count.unwrap_or(1));
    state.sensor.snapshot()
}

#[tauri::command]
fn get_activity_snapshot(state: State<'_, SharedAppState>) -> ActivitySnapshot {
    state.sensor.snapshot()
}

#[tauri::command]
fn mark_self_clipboard_copy(state: State<'_, SharedAppState>) {
    state.sensor.mark_self_copy();
}

/// 原生原子剪贴板写入（绕开 WKWebView 异步手势激活丢失导致的复制无反应问题！）
#[tauri::command]
fn copy_prompt_to_clipboard(
    state: State<'_, SharedAppState>,
    text: String,
) -> Result<(), String> {
    if text.trim().is_empty() {
        return Err("复制内容为空".to_string());
    }
    state.sensor.mark_self_copy();
    #[cfg(target_os = "macos")]
    {
        macos_native::write_clipboard_utf8(&text)
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("当前平台请使用浏览器复制兜底".to_string())
    }
}

/// 收起提示词窗口并将焦点无缝归还给唤出前的外部应用（避免外部输入框光标丢失）
#[tauri::command]
fn dismiss_optimizer_and_restore_focus(app: AppHandle) -> Result<(), String> {
    hide_optimizer_and_restore_previous_app(&app)
}

#[tauri::command]
fn record_optimizer_user_geometry(app: AppHandle, state: State<'_, SharedAppState>) {
    if let Some(opt_win) = app.get_webview_window("optimizer") {
        if let (Ok(pos), Ok(size)) = (opt_win.outer_position(), opt_win.outer_size()) {
            let scale = opt_win.scale_factor().unwrap_or(2.0).max(1.0);
            let (lx, ly) = physical_to_logical_on_monitors(&opt_win, pos.x, pos.y);
            let lw = (size.width as f64) / scale;
            let lh = (size.height as f64) / scale;
            if let Ok(mut g) = state.optimizer_bounds.lock() {
                g.logical_x = lx;
                g.logical_y = ly;
                g.logical_w = lw.max(340.0);
                g.logical_h = lh.max(360.0);
                g.customized = true;
            }
            save_optimizer_bounds_to_disk(&state);
        }
    }
}

#[tauri::command]
fn notify_user_dragged_pet(app: AppHandle, state: State<'_, SharedAppState>) {
    if let Some(pet_win) = app.get_webview_window("pet") {
        if let Ok(pos) = pet_win.outer_position() {
            let (lx, ly) = physical_to_logical_on_monitors(&pet_win, pos.x, pos.y);
            if let Ok(mut perch_guard) = state.perch.lock() {
                perch_guard.on_user_manual_drag(lx, ly);
            }
            state.sensor.set_perching_active(false);
            let _ = app.emit("sena://activity-tick", &state.sensor.snapshot());
        }
    }
}

#[tauri::command]
fn get_perch_settings(state: State<'_, SharedAppState>) -> PerchSettingsStatus {
    state
        .perch
        .lock()
        .map(|g| g.status())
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
    let status = if let Ok(mut g) = state.perch.lock() {
        g.set_auto_perch_enabled(enabled);
        let perched = g.is_perched();
        state.sensor.set_perching_active(perched);
        g.status()
    } else {
        PerchSettingsStatus {
            auto_perch_enabled: enabled,
            accessibility_trusted: false,
            currently_perched: false,
            target_app: None,
            target_source: None,
        }
    };
    let _ = app.emit("sena://activity-tick", &state.sensor.snapshot());
    status
}

#[tauri::command]
fn request_accessibility_permission(state: State<'_, SharedAppState>) -> PerchSettingsStatus {
    let trusted = window_perch::request_macos_accessibility_prompt();
    #[cfg(target_os = "macos")]
    if !trusted {
        // 同步唤起系统辅助功能设置页，方便用户在重签名后一键重新勾选
        let _ = std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
            .spawn();
    }
    get_perch_settings(state)
}

#[tauri::command]
fn set_app_locale(state: State<'_, SharedAppState>, locale: String) -> Result<(), String> {
    let is_en = locale == "en";
    if let Ok(guard) = state.tray_items.lock() {
        if let Some(items) = guard.as_ref() {
            let _ = items.toggle.set_text(if is_en {
                "✦ Toggle Prompt Optimizer (Option+Space)"
            } else {
                "✦ 打开 / 收起提示词面板 (Option+Space)"
            });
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
    Ok(())
}

#[tauri::command]
fn update_alpha_mask(state: State<'_, SharedAppState>, rows: Vec<u32>) -> Result<(), String> {
    let mut guard = state.alpha_mask.lock().map_err(|e| e.to_string())?;
    guard.update_from_slice(&rows);
    Ok(())
}

#[tauri::command]
fn set_pet_click_through(app: AppHandle, ignore: bool) -> Result<(), String> {
    if let Some(pet_win) = app.get_webview_window("pet") {
        pet_win
            .set_ignore_cursor_events(ignore)
            .map_err(|e| e.to_string())?;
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
    apply_global_shortcut(&app, &shortcut)
}

#[tauri::command]
fn toggle_optimizer_window(
    app: AppHandle,
    force_open: Option<bool>,
) -> Result<PopupPlacement, String> {
    toggle_optimizer_window_internal(&app, force_open)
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
    prompt_engine::execute_streaming_optimization(request, move |chunk: OptimizeStreamChunk| {
        let _ = app.emit("sena://optimize-stream", &chunk);
    })
    .await
}

fn dock_pet_bottom_right(app: &AppHandle, reset_opt_custom: bool) {
    let state = app.state::<SharedAppState>();
    if reset_opt_custom {
        if let Ok(mut g) = state.optimizer_bounds.lock() {
            *g = OptimizerWindowBounds::default();
        }
        save_optimizer_bounds_to_disk(&state);
    }

    if let Some(pet_win) = app.get_webview_window("pet") {
        let _ = pet_win.set_visible_on_all_workspaces(true);
        #[cfg(target_os = "macos")]
        if let Ok(ns_win) = pet_win.ns_window() {
            macos_native::configure_fullscreen_auxiliary_window(ns_win, true);
        }

        if let Ok(Some(monitor)) = pet_win.primary_monitor() {
            let m_pos = monitor.position();
            let m_size = monitor.size();
            let scale = monitor.scale_factor().max(1.0);
            let pet_phys_w = (180.0 * scale) as i32;
            let pet_phys_h = (220.0 * scale) as i32;
            let margin_x = (36.0 * scale) as i32;
            let margin_bottom = (92.0 * scale) as i32;

            let target_x =
                (m_pos.x + (m_size.width as i32) - pet_phys_w - margin_x).max(m_pos.x + 20);
            let target_y =
                (m_pos.y + (m_size.height as i32) - pet_phys_h - margin_bottom).max(m_pos.y + 40);

            let _ = pet_win.set_position(tauri::Position::Physical(tauri::PhysicalPosition {
                x: target_x,
                y: target_y,
            }));

            let (lx, ly) = physical_to_logical_on_monitors(&pet_win, target_x, target_y);
            if let Ok(mut perch_g) = state.perch.lock() {
                perch_g.set_home_logical_pos(lx, ly);
            }
            state.sensor.set_perching_active(false);
        }
        let _ = pet_win.show();
    }
    if let Some(opt_win) = app.get_webview_window("optimizer") {
        let _ = opt_win.set_visible_on_all_workspaces(true);
        #[cfg(target_os = "macos")]
        if let Ok(ns_win) = opt_win.ns_window() {
            macos_native::configure_fullscreen_auxiliary_window(ns_win, false);
        }
        if reset_opt_custom && opt_win.is_visible().unwrap_or(false) {
            let _ = sync_optimizer_position_to_pet(app);
        }
    }
}

pub fn run() {
    let sensor = Arc::new(KeystrokeSensor::new());
    let sensor_for_loop = Arc::clone(&sensor);
    let perch = Arc::new(Mutex::new(PerchController::new()));
    let perch_for_loop = Arc::clone(&perch);

    tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        let _ = toggle_optimizer_window_internal(app, None);
                    }
                })
                .build(),
        )
        .manage(SharedAppState {
            sensor,
            perch,
            alpha_mask: Mutex::new(AlphaMask32::default_center_box()),
            pinned: Mutex::new(false),
            active_shortcut: Mutex::new(DEFAULT_GLOBAL_SHORTCUT.to_string()),
            shortcut_error: Mutex::new(None),
            tray_items: Mutex::new(None),
            previous_frontmost_pid: Mutex::new(None),
            optimizer_bounds: Mutex::new(OptimizerWindowBounds::default()),
            bounds_file_path: Mutex::new(None),
            suppress_opt_event_record: AtomicBool::new(false),
        })
        .on_window_event(|window, event| {
            let app = window.app_handle();
            let state = app.state::<SharedAppState>();

            if window.label() == "pet" {
                if let WindowEvent::Moved(_) = event {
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
            } else if window.label() == "optimizer" {
                match event {
                    WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                        if !state.suppress_opt_event_record.load(Ordering::Relaxed) {
                            if let Some(opt_win) = app.get_webview_window("optimizer") {
                                if opt_win.is_visible().unwrap_or(false) {
                                    if let (Ok(pos), Ok(size)) =
                                        (opt_win.outer_position(), opt_win.outer_size())
                                    {
                                        let scale = opt_win.scale_factor().unwrap_or(2.0).max(1.0);
                                        let (lx, ly) =
                                            physical_to_logical_on_monitors(&opt_win, pos.x, pos.y);
                                        let lw = (size.width as f64) / scale;
                                        let lh = (size.height as f64) / scale;
                                        if let Ok(mut g) = state.optimizer_bounds.lock() {
                                            g.logical_x = lx;
                                            g.logical_y = ly;
                                            g.logical_w = lw.max(340.0);
                                            g.logical_h = lh.max(360.0);
                                            g.customized = true;
                                        }
                                        save_optimizer_bounds_to_disk(&state);
                                    }
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
        })
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            {
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            }

            // 加载持久化的提示词窗口位置与尺寸
            if let Ok(cfg_dir) = app.path().app_config_dir() {
                let bounds_path = cfg_dir.join("optimizer_bounds.json");
                let state = app.state::<SharedAppState>();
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

            if apply_global_shortcut(&handle, DEFAULT_GLOBAL_SHORTCUT).is_err() {
                let _ = apply_global_shortcut(&handle, "Alt+S");
            }

            let item_toggle = MenuItem::with_id(
                app,
                "toggle_opt",
                "✦ 打开 / 收起提示词面板 (Option+Space)",
                true,
                None::<&str>,
            )?;
            let item_reset =
                MenuItem::with_id(app, "reset_pos", "重置星奈与面板位置", true, None::<&str>)?;
            let item_quit = MenuItem::with_id(app, "quit", "退出星奈", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&item_toggle, &item_reset, &item_quit])?;

            if let Ok(mut tray_guard) = app.state::<SharedAppState>().tray_items.lock() {
                *tray_guard = Some(TrayMenuItems {
                    toggle: item_toggle,
                    reset: item_reset,
                    quit: item_quit,
                });
            }

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&tray_menu)
                .tooltip("星奈 · 提示词优化助手 (Option + Space)")
                .on_menu_event(|app, ev| match ev.id.as_ref() {
                    "toggle_opt" => {
                        let _ = toggle_optimizer_window_internal(app, None);
                    }
                    "reset_pos" => {
                        dock_pet_bottom_right(app, true);
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _ = tray_builder.build(app)?;

            tauri::async_runtime::spawn(async move {
                let mut interval = tokio::time::interval(std::time::Duration::from_micros(22_500));
                let mut step_idx: u32 = 0;

                loop {
                    interval.tick().await;
                    step_idx = (step_idx + 1) % 20;

                    let next_flight_pos = perch_for_loop
                        .lock()
                        .ok()
                        .and_then(|mut g| g.step_flight(0.0225));
                    if let Some((lx, ly)) = next_flight_pos {
                        apply_pet_logical_position(&handle, lx, ly);
                    }

                    if step_idx % 2 == 0 {
                        if let Some(mut strike) = sensor_for_loop.tick_fast_45ms() {
                            let opt_visible = handle
                                .get_webview_window("optimizer")
                                .and_then(|w| w.is_visible().ok())
                                .unwrap_or(false);

                            let mut greeted_app: Option<String> = None;
                            let mut is_perched = false;
                            if let Ok(mut perch_g) = perch_for_loop.lock() {
                                greeted_app = perch_g.on_keystroke_activity(opt_visible);
                                is_perched = perch_g.is_perched();
                            }
                            let eff_state = sensor_for_loop.set_perching_active(is_perched);
                            if is_perched {
                                strike.state = BaseActivityState::Peeking;
                            } else {
                                strike.state = eff_state;
                            }

                            let _ = handle.emit("sena://key-strike", &strike);
                            if let Some(app_name) = greeted_app {
                                let _ = handle.emit(
                                    "sena://perch-greet",
                                    &PerchGreetPayload { app_name },
                                );
                            }
                        }
                    }

                    if step_idx == 10 {
                        let opt_visible = handle
                            .get_webview_window("optimizer")
                            .and_then(|w| w.is_visible().ok())
                            .unwrap_or(false);
                        if let Ok(mut perch_g) = perch_for_loop.lock() {
                            perch_g.sync_perched_rim_fast(opt_visible);
                        }
                    }

                    if step_idx == 0 {
                        let opt_visible = handle
                            .get_webview_window("optimizer")
                            .and_then(|w| w.is_visible().ok())
                            .unwrap_or(false);

                        let mut is_perched = false;
                        if let Ok(mut perch_g) = perch_for_loop.lock() {
                            perch_g.maintain_450ms(opt_visible);
                            is_perched = perch_g.is_perched();
                        }
                        sensor_for_loop.set_perching_active(is_perched);

                        let snapshot = sensor_for_loop.tick_state_450ms();
                        let _ = handle.emit("sena://activity-tick", &snapshot);
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            record_activity_pulse,
            get_activity_snapshot,
            mark_self_clipboard_copy,
            copy_prompt_to_clipboard,
            dismiss_optimizer_and_restore_focus,
            record_optimizer_user_geometry,
            notify_user_dragged_pet,
            get_perch_settings,
            set_auto_perch_enabled,
            request_accessibility_permission,
            set_app_locale,
            update_alpha_mask,
            set_pet_click_through,
            set_pinned_state,
            get_global_shortcut_status,
            update_global_shortcut,
            toggle_optimizer_window,
            test_llm_connection,
            stream_optimize_prompt,
        ])
        .run(tauri::generate_context!())
        .expect("启动 SenaPromptPet 时发生错误");
}
