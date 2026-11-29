pub mod input_sensor;
pub mod prompt_engine;
pub mod window_manager;
pub mod window_perch;

use input_sensor::{ActivitySnapshot, BaseActivityState, KeystrokeSensor};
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
}

fn apply_pet_logical_position(app: &AppHandle, logical_x: f64, logical_y: f64) {
    if let Some(pet_win) = app.get_webview_window("pet") {
        let scale = pet_win.scale_factor().unwrap_or(2.0);
        let phys_x = (logical_x * scale).round() as i32;
        let phys_y = (logical_y * scale).round() as i32;
        let _ = pet_win.set_position(tauri::Position::Physical(tauri::PhysicalPosition {
            x: phys_x,
            y: phys_y,
        }));
    }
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
fn notify_user_dragged_pet(app: AppHandle, state: State<'_, SharedAppState>) {
    if let Some(pet_win) = app.get_webview_window("pet") {
        if let Ok(pos) = pet_win.outer_position() {
            let scale = pet_win.scale_factor().unwrap_or(2.0);
            let lx = (pos.x as f64) / scale;
            let ly = (pos.y as f64) / scale;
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
    let _ = window_perch::request_macos_accessibility_prompt();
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

            let target_x = (m_pos.x + (m_size.width as i32) - pet_phys_w - margin_x).max(m_pos.x + 20);
            let target_y = (m_pos.y + (m_size.height as i32) - pet_phys_h - margin_bottom).max(m_pos.y + 40);

            let _ = pet_win.set_position(tauri::Position::Physical(tauri::PhysicalPosition {
                x: target_x,
                y: target_y,
            }));

            let state = app.state::<SharedAppState>();
            if let Ok(mut perch_g) = state.perch.lock() {
                perch_g.set_home_logical_pos((target_x as f64) / scale, (target_y as f64) / scale);
            }
            state.sensor.set_perching_active(false);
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

            // 三频协同主循环（基础步长 22.5ms ~44Hz）：
            // - 每步 (22.5ms)：仅在窗口飞跃吸附/归位期间推进抛物线插值（静止时零开销）
            // - 每 2 步 (45ms)：毫秒级检测键盘敲击，识别外部输入框/窗口上沿并触发扒边伴写或桌面敲键
            // - 每 20 步 (450ms)：维护窗口跟随/12s停手归位、状态机转移与剪贴板 Overlay 同步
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
            stream_optimize_prompt,
        ])
        .run(tauri::generate_context!())
        .expect("启动 SenaPromptPet 时发生错误");
}
