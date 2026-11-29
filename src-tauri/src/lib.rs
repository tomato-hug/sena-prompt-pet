pub mod input_sensor;
pub mod prompt_engine;
pub mod window_manager;

use input_sensor::{ActivitySnapshot, KeystrokeSensor};
use prompt_engine::{OptimizeRequest, OptimizeStreamChunk};
use serde::Serialize;
use std::str::FromStr;
use std::sync::{Arc, Mutex};
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, State, WindowEvent, Wry,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use window_manager::{compute_popup_anchor, AlphaMask32, PopupPlacement};

pub const DEFAULT_GLOBAL_SHORTCUT: &str = "Alt+Space";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutStatus {
    pub shortcut: String,
    pub registered: bool,
    pub error: Option<String>,
}

pub struct TrayMenuItems {
    pub toggle: MenuItem<Wry>,
    pub reset: MenuItem<Wry>,
    pub quit: MenuItem<Wry>,
}

pub struct SharedAppState {
    pub sensor: Arc<KeystrokeSensor>,
    pub alpha_mask: Mutex<AlphaMask32>,
    pub pinned: Mutex<bool>,
    pub active_shortcut: Mutex<String>,
    pub shortcut_error: Mutex<Option<String>>,
    pub tray_items: Mutex<Option<TrayMenuItems>>,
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

    opt_win
        .set_position(tauri::Position::Physical(tauri::PhysicalPosition {
            x: placement.x,
            y: placement.y,
        }))
        .map_err(|e| e.to_string())?;
    let _ = app.emit("sena://popup-placement", &placement);
    Ok(placement)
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
        opt_win.hide().map_err(|e| e.to_string())?;
        return Ok(PopupPlacement {
            visible: false,
            pointer_side: "right".to_string(),
            x: 0,
            y: 0,
        });
    }

    let placement = sync_optimizer_position_to_pet(app)?;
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
                "无法注册快捷键「{}」（可能已被系统或其他软件占用）: {}",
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
                "Reset Sena to Bottom-Right"
            } else {
                "将星奈移回屏幕右下角"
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
async fn stream_optimize_prompt(
    app: AppHandle,
    request: OptimizeRequest,
) -> Result<(), String> {
    prompt_engine::execute_streaming_optimization(request, move |chunk: OptimizeStreamChunk| {
        let _ = app.emit("sena://optimize-stream", &chunk);
    })
    .await
}

fn dock_pet_bottom_right(app: &AppHandle) {
    if let Some(pet_win) = app.get_webview_window("pet") {
        let _ = pet_win.set_visible_on_all_workspaces(true);
        if let Ok(Some(monitor)) = pet_win.primary_monitor() {
            let m_pos = monitor.position();
            let m_size = monitor.size();
            let scale = monitor.scale_factor();
            let pet_phys_w = (180.0 * scale) as i32;
            let pet_phys_h = (220.0 * scale) as i32;
            let margin_x = (36.0 * scale) as i32;
            let margin_bottom = (92.0 * scale) as i32;

            let target_x = m_pos.x + (m_size.width as i32) - pet_phys_w - margin_x;
            let target_y = m_pos.y + (m_size.height as i32) - pet_phys_h - margin_bottom;

            let _ = pet_win.set_position(tauri::Position::Physical(tauri::PhysicalPosition {
                x: target_x.max(m_pos.x + 20),
                y: target_y.max(m_pos.y + 40),
            }));
        }
        let _ = pet_win.show();
    }
    if let Some(opt_win) = app.get_webview_window("optimizer") {
        let _ = opt_win.set_visible_on_all_workspaces(true);
    }
}

pub fn run() {
    let sensor = Arc::new(KeystrokeSensor::new());
    let sensor_for_loop = Arc::clone(&sensor);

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
            alpha_mask: Mutex::new(AlphaMask32::default_center_box()),
            pinned: Mutex::new(false),
            active_shortcut: Mutex::new(DEFAULT_GLOBAL_SHORTCUT.to_string()),
            shortcut_error: Mutex::new(None),
            tray_items: Mutex::new(None),
        })
        .on_window_event(|window, event| {
            if window.label() == "pet" {
                if let WindowEvent::Moved(_) = event {
                    let app = window.app_handle();
                    if let Some(opt_win) = app.get_webview_window("optimizer") {
                        if opt_win.is_visible().unwrap_or(false) {
                            let _ = sync_optimizer_position_to_pet(app);
                        }
                    }
                }
            }
        })
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            {
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            }

            let handle = app.handle().clone();
            dock_pet_bottom_right(&handle);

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
                MenuItem::with_id(app, "reset_pos", "将星奈移回屏幕右下角", true, None::<&str>)?;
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
                        dock_pet_bottom_right(app);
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

            // 双速感知循环：每 45ms 零开销检测实时敲击脉冲，每 10 个子周期 (450ms) 更新状态机与剪贴板 Overlay
            tauri::async_runtime::spawn(async move {
                let mut interval = tokio::time::interval(std::time::Duration::from_millis(45));
                let mut sub_step: u32 = 0;
                loop {
                    interval.tick().await;
                    if let Some(strike) = sensor_for_loop.tick_fast_45ms() {
                        let _ = handle.emit("sena://key-strike", &strike);
                    }
                    sub_step = (sub_step + 1) % 10;
                    if sub_step == 0 {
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
            set_app_locale,
            update_alpha_mask,
            set_pet_click_through,
            set_pinned_state,
            get_global_shortcut_status,
            update_global_shortcut,
            toggle_optimizer_window,
            stream_optimize_prompt,
        ])
        .run(tauri::generate_context!())
        .expect("启动 SenaPromptPet 时发生错误");
}
