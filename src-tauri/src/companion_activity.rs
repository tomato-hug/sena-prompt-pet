use crate::input_sensor::{
    ActivitySnapshot, BaseActivityState, CounterReadings, KeyStrikeEvent, KeystrokeSensor,
};
use crate::magic_optimizer::{IdleTickOutcome, MagicStatePayload};
use crate::perch_acquisition::{record_probe_verdict, KeyAcquisitionLadder, PerchProbeVerdict};
use crate::window_manager::{
    classify_pet_touch_zone_logical, pet_dormant_star_hit_logical,
    pet_magic_bubble_pill_hit_logical, pet_star_bubble_hit_logical,
    pet_window_opaque_hit_logical, should_capture_pet_cursor_with_state, PetSpatialMode,
    PetTouchZone,
};
use crate::window_perch::{ForegroundTarget, ObservationPermit, PerchController};
use crate::SharedAppState;
use serde::Serialize;
use std::collections::VecDeque;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc, Mutex,
};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Notify;

const INPUT_POLL: Duration = Duration::from_millis(8);
const SAMPLE_PERIOD: Duration = Duration::from_millis(224);
const STALL: Duration = Duration::from_secs(3);
const MAX_BATCH_COUNT: u32 = 12;

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum NativePointerAction {
    None,
    HoverGuard,
    PressStarted,
    DragMove(f64, f64),
    DragFinished(f64, f64),
    OpenOptimizer,
    MagicBubbleClick,
    StarBubbleClick(f64, f64),
    TouchZone(PetTouchZone),
    ToggleDormantMode,
    OpenQuickMenu,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PetDragMotionPayload {
    pub phase: &'static str,
    pub vx: f64,
    pub vy: f64,
    pub rail_sliding: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PetGazePayload {
    pub gx: f64,
    pub gy: f64,
}

/// 拖拽实时速度与生命周期跟踪器（EWMA 平滑水平/垂直速度，驱动前端二阶弹簧阻尼拎起惯性摆角与趴墙沿线微倾）
#[derive(Default)]
pub(crate) struct DragVelocityTracker {
    active: bool,
    rail_mode: bool,
    last_pos: Option<(f64, f64, Instant)>,
    last_emit: Option<Instant>,
    ewma_vx: f64,
    ewma_vy: f64,
}

impl DragVelocityTracker {
    #[cfg(test)]
    pub fn on_drag_move(&mut self, now: Instant, nx: f64, ny: f64) -> Option<PetDragMotionPayload> {
        self.on_drag_move_with_mode(now, nx, ny, false)
    }

    pub fn on_drag_move_with_mode(
        &mut self,
        now: Instant,
        nx: f64,
        ny: f64,
        rail_sliding: bool,
    ) -> Option<PetDragMotionPayload> {
        if !self.active {
            self.active = true;
            self.rail_mode = rail_sliding;
            self.ewma_vx = 0.0;
            self.ewma_vy = 0.0;
            self.last_pos = Some((nx, ny, now));
            self.last_emit = Some(now);
            return Some(PetDragMotionPayload {
                phase: "started",
                vx: 0.0,
                vy: 0.0,
                rail_sliding,
            });
        }
        let mode_changed = self.rail_mode != rail_sliding;
        self.rail_mode = rail_sliding;
        if let Some((px, py, pt)) = self.last_pos {
            let dt = now.saturating_duration_since(pt).as_secs_f64();
            if dt >= 0.004 {
                let inst_vx = ((nx - px) / dt).clamp(-2600.0, 2600.0);
                let inst_vy = ((ny - py) / dt).clamp(-2600.0, 2600.0);
                self.ewma_vx = 0.42 * inst_vx + 0.58 * self.ewma_vx;
                self.ewma_vy = 0.42 * inst_vy + 0.58 * self.ewma_vy;
                self.last_pos = Some((nx, ny, now));
            }
        }
        let due = mode_changed
            || self
                .last_emit
                .is_none_or(|prev| now.saturating_duration_since(prev) >= Duration::from_millis(20));
        if due {
            self.last_emit = Some(now);
            return Some(PetDragMotionPayload {
                phase: if mode_changed && !rail_sliding {
                    "started"
                } else {
                    "moving"
                },
                vx: self.ewma_vx,
                vy: self.ewma_vy,
                rail_sliding,
            });
        }
        None
    }

    #[cfg(test)]
    pub fn on_drag_finished(&mut self) -> Option<PetDragMotionPayload> {
        self.on_drag_finished_with_mode(false)
    }

    pub fn on_drag_finished_with_mode(&mut self, snapped_to_rim: bool) -> Option<PetDragMotionPayload> {
        if !self.active {
            return None;
        }
        self.active = false;
        self.rail_mode = false;
        self.last_pos = None;
        self.last_emit = None;
        let vx = self.ewma_vx;
        let vy = self.ewma_vy;
        self.ewma_vx = 0.0;
        self.ewma_vy = 0.0;
        Some(PetDragMotionPayload {
            phase: "landed",
            vx,
            vy,
            rail_sliding: snapped_to_rim,
        })
    }
}

/// 2.5D 光标视线微追随（280pt 视野圈、<=25Hz 节流 + 0.035 死区）与 650ms 快速往返晃鼠眩晕检测器（12s 冷却）
#[derive(Default)]
pub(crate) struct CursorGazeAndShakeTracker {
    last_emitted_gx: f64,
    last_emitted_gy: f64,
    last_gaze_emit: Option<Instant>,
    anchor_x: Option<f64>,
    last_dir: i8,
    last_shake_sample_at: Option<Instant>,
    reversal_times: VecDeque<Instant>,
    dizzy_cooldown_until: Option<Instant>,
}

impl CursorGazeAndShakeTracker {
    #[allow(clippy::too_many_arguments)]
    pub fn step(
        &mut self,
        now: Instant,
        cursor: (f64, f64),
        pet_pos: (f64, f64),
        perched: bool,
        pet_visible: bool,
        suppress_shake: bool,
        any_dragging: bool,
    ) -> (Option<PetGazePayload>, bool) {
        let hx = pet_pos.0 + 94.0;
        let hy = pet_pos.1 + if perched { 138.0 } else { 96.0 };
        let dx = cursor.0 - hx;
        let dy = cursor.1 - hy;
        let dist = dx.hypot(dy);

        let (target_gx, target_gy) = if pet_visible && !any_dragging && dist <= 280.0 {
            ((dx / 165.0).clamp(-1.0, 1.0), (dy / 140.0).clamp(-1.0, 1.0))
        } else {
            (0.0, 0.0)
        };

        let returning_to_zero = target_gx == 0.0
            && target_gy == 0.0
            && (self.last_emitted_gx.abs() > 0.01 || self.last_emitted_gy.abs() > 0.01);
        let throttle_ready = self
            .last_gaze_emit
            .is_none_or(|prev| now.saturating_duration_since(prev) >= Duration::from_millis(24));
        let delta_exceeded = (target_gx - self.last_emitted_gx).abs() >= 0.022
            || (target_gy - self.last_emitted_gy).abs() >= 0.022;

        let gaze_out = if returning_to_zero || (throttle_ready && delta_exceeded) {
            self.last_emitted_gx = target_gx;
            self.last_emitted_gy = target_gy;
            self.last_gaze_emit = Some(now);
            Some(PetGazePayload {
                gx: target_gx,
                gy: target_gy,
            })
        } else {
            None
        };

        let mut dizzy_triggered = false;
        if pet_visible && !any_dragging && !suppress_shake && dist <= 220.0 {
            let stale = self.last_shake_sample_at.is_some_and(|prev| {
                now.saturating_duration_since(prev) > Duration::from_millis(220)
            });
            if stale || self.anchor_x.is_none() {
                self.anchor_x = Some(cursor.0);
                self.last_dir = 0;
                self.reversal_times.clear();
            }
            self.last_shake_sample_at = Some(now);

            if let Some(ax) = self.anchor_x {
                if self.last_dir == 1 && cursor.0 > ax {
                    self.anchor_x = Some(cursor.0);
                } else if self.last_dir == -1 && cursor.0 < ax {
                    self.anchor_x = Some(cursor.0);
                } else {
                    let seg_dx = cursor.0 - ax;
                    if seg_dx.abs() >= 22.0 {
                        let dir = if seg_dx > 0.0 { 1 } else { -1 };
                        if self.last_dir != 0 && dir != self.last_dir {
                            self.reversal_times.push_back(now);
                            while let Some(&front) = self.reversal_times.front() {
                                if now.saturating_duration_since(front) > Duration::from_millis(650)
                                {
                                    self.reversal_times.pop_front();
                                } else {
                                    break;
                                }
                            }
                            if self.reversal_times.len() >= 5
                                && self.dizzy_cooldown_until.is_none_or(|cd| now >= cd)
                            {
                                self.dizzy_cooldown_until = Some(now + Duration::from_secs(12));
                                self.reversal_times.clear();
                                self.last_dir = 0;
                                self.anchor_x = Some(cursor.0);
                                dizzy_triggered = true;
                            }
                        }
                        if !dizzy_triggered {
                            self.last_dir = dir;
                            self.anchor_x = Some(cursor.0);
                        }
                    }
                }
            }
        } else if self.anchor_x.is_some() {
            self.anchor_x = None;
            self.last_dir = 0;
            self.reversal_times.clear();
        }

        (gaze_out, dizzy_triggered)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PetStrollPayload {
    pub phase: &'static str,
    pub dir: i8,
}

/// P1 自由桌面安全边界自主轻漫步与屏边探头控制器：
/// - 仅在未贴墙、未拖拽、优化面板关闭、光标未悬停角色且键盘安静 16s~95s 时触发短距水平漫步（42 pt/s）；
/// - 任何按键、鼠标移入星奈、点击或拖拽均在 0ms 内立即礼让中断，绝不造成“移动靶难点击”或抢夺焦点。
pub(crate) struct DesktopStrollController {
    start_x: Option<f64>,
    target_x: Option<f64>,
    dir: i8,
    next_stroll_after: Option<Instant>,
    rng_state: u64,
}

impl Default for DesktopStrollController {
    fn default() -> Self {
        Self {
            start_x: None,
            target_x: None,
            dir: -1,
            next_stroll_after: None,
            rng_state: 0x5E4A_2026_CAFE_1200,
        }
    }
}

impl DesktopStrollController {
    fn next_u64(&mut self) -> u64 {
        self.rng_state = self.rng_state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.rng_state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn step(
        &mut self,
        now: Instant,
        dt_secs: f64,
        cur_x: f64,
        bounds_x: (f64, f64),
        can_stroll: bool,
    ) -> (Option<f64>, Option<PetStrollPayload>) {
        let (min_x, max_x) = (bounds_x.0, bounds_x.1.max(bounds_x.0));
        if !can_stroll || max_x - min_x < 72.0 {
            self.start_x = None;
            if self.target_x.take().is_some() {
                self.next_stroll_after = Some(now + Duration::from_secs(38));
                return (
                    None,
                    Some(PetStrollPayload {
                        phase: "stopped",
                        dir: self.dir,
                    }),
                );
            }
            return (None, None);
        }

        if let Some(tx) = self.target_x {
            let rem = tx - cur_x;
            let traveled = self.start_x.map(|sx| (cur_x - sx).abs()).unwrap_or(18.0);
            // 起步前 16pt 与收步前 18pt 平滑加减速（0.38x..1.0x），与前端 walk_start / walk_end 迈步收步帧自然咬合
            let accel = (traveled / 16.0).clamp(0.38, 1.0);
            let decel = (rem.abs() / 18.0).clamp(0.38, 1.0);
            let pace = accel.min(decel);
            let step_dx = 42.0 * pace * dt_secs.clamp(0.001, 0.12);
            if rem.abs() <= step_dx.max(0.8) {
                self.start_x = None;
                self.target_x = None;
                let jitter_secs = 46 + (self.next_u64() % 22);
                self.next_stroll_after = Some(now + Duration::from_secs(jitter_secs));
                let at_left_edge = tx <= min_x + 28.0;
                let at_right_edge = tx >= max_x - 28.0;
                let evt = if at_left_edge || at_right_edge {
                    PetStrollPayload {
                        phase: "edge_peek",
                        dir: if at_left_edge { -1 } else { 1 },
                    }
                } else {
                    PetStrollPayload {
                        phase: "stopped",
                        dir: self.dir,
                    }
                };
                return (Some(tx), Some(evt));
            }
            let next_x = (cur_x + rem.signum() * step_dx).clamp(min_x, max_x);
            return (Some(next_x), None);
        }

        let due_at = *self
            .next_stroll_after
            .get_or_insert_with(|| now + Duration::from_secs(24));
        if now < due_at {
            return (None, None);
        }

        let r = self.next_u64();
        let mut chosen_dir = if cur_x <= min_x + 56.0 {
            1i8
        } else if cur_x >= max_x - 56.0 {
            -1i8
        } else if r & 1 == 0 {
            -self.dir
        } else {
            self.dir
        };
        let dist = 76.0 + ((r >> 8) % 68) as f64;
        let mut candidate = (cur_x + f64::from(chosen_dir) * dist).clamp(min_x, max_x);
        if (candidate - cur_x).abs() < 32.0 {
            chosen_dir = -chosen_dir;
            candidate = (cur_x + f64::from(chosen_dir) * dist).clamp(min_x, max_x);
        }
        if (candidate - cur_x).abs() < 28.0 {
            self.next_stroll_after = Some(now + Duration::from_secs(48));
            return (None, None);
        }
        self.dir = chosen_dir;
        self.start_x = Some(cur_x);
        self.target_x = Some(candidate);
        (
            None,
            Some(PetStrollPayload {
                phase: "walking",
                dir: chosen_dir,
            }),
        )
    }
}

#[derive(Debug, Clone, Copy)]
struct ActivePetPress {
    down_x: f64,
    down_y: f64,
    grab_dx: f64,
    grab_dy: f64,
    max_travel: f64,
    right_button: bool,
    alt_down: bool,
    was_perched: bool,
    started_on_magic_bubble: bool,
    started_on_star_bubble: bool,
    native_dragging: bool,
    yielded_to_os_drag: bool,
    started_at: Instant,
}

/// 原生硬件鼠标点击/拖拽仲裁状态机（8ms 分辨率）：
/// 完全独立于 macOS `WKWebView` / `WryWebView` 内部 `acceptsFirstMouse:` 与 `Accessory` 焦点状态，
/// 确保用户在贴墙或自由桌面任何状态下单击星奈 100% 首次响应且不误退回待机位。
#[derive(Default)]
pub(crate) struct NativePetPointerArbiter {
    prev_any_down: bool,
    active_press: Option<ActivePetPress>,
    last_right_tap: Option<(Instant, f64, f64)>,
}

impl NativePetPointerArbiter {
    #[cfg(test)]
    #[allow(clippy::too_many_arguments)]
    pub fn step(
        &mut self,
        now: Instant,
        cursor: (f64, f64),
        left_down: bool,
        right_down: bool,
        alt_down: bool,
        pet_pos: (f64, f64),
        perched: bool,
        external_dragging: bool,
        pet_visible: bool,
        unoccluded_fn: impl FnOnce(f64, f64) -> bool,
    ) -> NativePointerAction {
        self.step_with_state(
            now,
            cursor,
            left_down,
            right_down,
            alt_down,
            pet_pos,
            perched,
            external_dragging,
            pet_visible,
            false,
            0,
            false,
            unoccluded_fn,
        )
    }

    #[cfg(test)]
    #[allow(clippy::too_many_arguments)]
    pub fn step_with_bubbles(
        &mut self,
        now: Instant,
        cursor: (f64, f64),
        left_down: bool,
        right_down: bool,
        alt_down: bool,
        pet_pos: (f64, f64),
        perched: bool,
        external_dragging: bool,
        pet_visible: bool,
        magic_bubble_interactive: bool,
        star_bubble_height: u32,
        unoccluded_fn: impl FnOnce(f64, f64) -> bool,
    ) -> NativePointerAction {
        self.step_with_state(
            now,
            cursor,
            left_down,
            right_down,
            alt_down,
            pet_pos,
            perched,
            external_dragging,
            pet_visible,
            magic_bubble_interactive,
            star_bubble_height,
            false,
            unoccluded_fn,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn step_with_state(
        &mut self,
        now: Instant,
        cursor: (f64, f64),
        left_down: bool,
        right_down: bool,
        alt_down: bool,
        pet_pos: (f64, f64),
        perched: bool,
        external_dragging: bool,
        pet_visible: bool,
        magic_bubble_interactive: bool,
        star_bubble_height: u32,
        pet_dormant: bool,
        unoccluded_fn: impl FnOnce(f64, f64) -> bool,
    ) -> NativePointerAction {
        let any_down = left_down || right_down;
        if external_dragging {
            if let Some(mut press) = self.active_press.take() {
                press.yielded_to_os_drag = true;
                if any_down {
                    self.active_press = Some(press);
                }
            }
            self.prev_any_down = any_down;
            return NativePointerAction::None;
        }

        let mode = if perched {
            PetSpatialMode::WallPerched
        } else {
            PetSpatialMode::FreeDesktop
        };
        let rel_x = cursor.0 - pet_pos.0;
        let rel_y = cursor.1 - pet_pos.1;
        let star_hit = !pet_dormant
            && star_bubble_height > 0
            && pet_star_bubble_hit_logical(rel_x, rel_y, star_bubble_height);
        let bubble_hit = !pet_dormant
            && !star_hit
            && magic_bubble_interactive
            && pet_magic_bubble_pill_hit_logical(rel_x, rel_y, mode);
        let opaque_hit = if pet_dormant {
            pet_dormant_star_hit_logical(rel_x, rel_y, mode)
        } else {
            star_hit || bubble_hit || pet_window_opaque_hit_logical(rel_x, rel_y, mode)
        };

        if !self.prev_any_down && any_down {
            self.prev_any_down = true;
            if pet_visible && opaque_hit && unoccluded_fn(cursor.0, cursor.1) {
                self.active_press = Some(ActivePetPress {
                    down_x: cursor.0,
                    down_y: cursor.1,
                    grab_dx: rel_x,
                    grab_dy: rel_y,
                    max_travel: 0.0,
                    right_button: right_down && !left_down,
                    alt_down,
                    was_perched: perched,
                    started_on_magic_bubble: bubble_hit,
                    started_on_star_bubble: star_hit,
                    native_dragging: false,
                    yielded_to_os_drag: false,
                    started_at: now,
                });
                return NativePointerAction::PressStarted;
            }
            return NativePointerAction::None;
        }

        if self.prev_any_down && any_down {
            if let Some(press) = self.active_press.as_mut() {
                let travel = (cursor.0 - press.down_x).hypot(cursor.1 - press.down_y);
                if travel > press.max_travel {
                    press.max_travel = travel;
                }
                if alt_down {
                    press.alt_down = true;
                }
                let drag_threshold = if press.was_perched { 6.5 } else { 5.5 };
                if press.right_button
                    && !press.yielded_to_os_drag
                    && press.max_travel <= drag_threshold
                    && now.saturating_duration_since(press.started_at) >= Duration::from_millis(340)
                {
                    press.yielded_to_os_drag = true;
                    self.last_right_tap = None;
                    return NativePointerAction::OpenQuickMenu;
                }
                if !press.right_button
                    && !press.started_on_magic_bubble
                    && !press.started_on_star_bubble
                    && press.max_travel > drag_threshold
                {
                    press.native_dragging = true;
                    return NativePointerAction::DragMove(
                        cursor.0 - press.grab_dx,
                        cursor.1 - press.grab_dy,
                    );
                }
                return NativePointerAction::HoverGuard;
            }
            return NativePointerAction::None;
        }

        if self.prev_any_down && !any_down {
            self.prev_any_down = false;
            if let Some(press) = self.active_press.take() {
                if press.yielded_to_os_drag {
                    return NativePointerAction::None;
                }
                if press.native_dragging {
                    return NativePointerAction::DragFinished(
                        cursor.0 - press.grab_dx,
                        cursor.1 - press.grab_dy,
                    );
                }
                let press_dur = now.saturating_duration_since(press.started_at);
                let valid_duration = press_dur <= Duration::from_millis(1600);
                let near_window =
                    (-24.0..=204.0).contains(&rel_x) && (-24.0..=244.0).contains(&rel_y);
                if valid_duration && near_window {
                    if press.started_on_star_bubble && !press.right_button {
                        return NativePointerAction::StarBubbleClick(rel_x, rel_y);
                    }
                    if press.started_on_magic_bubble && !press.right_button {
                        return NativePointerAction::MagicBubbleClick;
                    }
                    if press.right_button || press.alt_down {
                        if press.right_button
                            && !press.alt_down
                            && press_dur <= Duration::from_millis(320)
                        {
                            if let Some((prev_at, prev_rx, prev_ry)) = self.last_right_tap {
                                let gap = now.saturating_duration_since(prev_at);
                                let dist = (rel_x - prev_rx).hypot(rel_y - prev_ry);
                                if gap >= Duration::from_millis(45)
                                    && gap <= Duration::from_millis(420)
                                    && dist <= 24.0
                                {
                                    self.last_right_tap = None;
                                    return NativePointerAction::ToggleDormantMode;
                                }
                            }
                            self.last_right_tap = Some((now, rel_x, rel_y));
                        } else {
                            self.last_right_tap = None;
                        }
                        if pet_dormant {
                            return NativePointerAction::HoverGuard;
                        }
                        let press_mode = if press.was_perched {
                            PetSpatialMode::WallPerched
                        } else {
                            PetSpatialMode::FreeDesktop
                        };
                        let zone =
                            classify_pet_touch_zone_logical(press.grab_dx, press.grab_dy, press_mode);
                        return NativePointerAction::TouchZone(zone);
                    }
                    self.last_right_tap = None;
                    return NativePointerAction::OpenOptimizer;
                }
            }
            return NativePointerAction::None;
        }

        if pet_visible && perched && opaque_hit {
            return NativePointerAction::HoverGuard;
        }
        NativePointerAction::None
    }

    pub fn is_native_dragging(&self) -> bool {
        self.active_press.is_some_and(|p| p.native_dragging)
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CompanionSample {
    seq: u64,
    count: u32,
    elapsed_ms: u64,
    idle_ms: u64,
    perched: bool,
    target_changed: bool,
    enabled: bool,
}

struct Batch {
    seq: u64,
    count: u32,
    last_sample: Instant,
    foreground: Option<(Option<i32>, Option<u32>)>,
}

impl Batch {
    fn new(now: Instant) -> Self {
        Self {
            seq: 0,
            count: 0,
            last_sample: now,
            foreground: None,
        }
    }

    fn record(&mut self, count: u32) {
        self.count = self.count.saturating_add(count).min(MAX_BATCH_COUNT);
    }

    fn observe_foreground(&mut self, target: (Option<i32>, Option<u32>)) -> bool {
        let changed = self
            .foreground
            .replace(target)
            .is_some_and(|old| old != target);
        if changed {
            self.count = 0;
        }
        changed
    }

    fn reset(&mut self, now: Instant) {
        self.count = 0;
        self.foreground = None;
        self.last_sample = now;
    }

    fn finish(
        &mut self,
        now: Instant,
        idle_ms: u64,
        perched: bool,
        changed: bool,
        enabled: bool,
    ) -> CompanionSample {
        self.seq += 1;
        let elapsed = now.saturating_duration_since(self.last_sample);
        self.last_sample = now;
        let count = std::mem::take(&mut self.count);
        CompanionSample {
            seq: self.seq,
            count: if enabled { count } else { 0 },
            elapsed_ms: elapsed.as_millis() as u64,
            idle_ms: if enabled { idle_ms.min(86_400_000) } else { 0 },
            perched: enabled && perched,
            target_changed: enabled && changed,
            enabled,
        }
    }
}

pub(crate) struct CompanionActivity {
    pub preference: bool,
    pub perch: PerchController,
    pub last_external_pid: Option<i32>,
    sensor: KeystrokeSensor,
    sensing: bool,
    explicit_pulses: u32,
    strike_seq: u64,
    strike_emitted_in_batch: bool,
    revision: Arc<AtomicU64>,
    batch: Batch,
    events: Arc<PetOutbox>,
}

#[derive(Default)]
struct PendingEvents {
    interrupt: Option<&'static str>,
    snapshot: Option<Timed<ActivitySnapshot>>,
    strike: Option<Timed<KeyStrikeEvent>>,
    sample: Option<SampleEnvelope>,
    drag_ended: bool,
    flight: Option<(ObservationPermit, f64, f64)>,
    native_drag_pos: Option<(f64, f64)>,
    drag_motion: Option<PetDragMotionPayload>,
    stroll_state: Option<PetStrollPayload>,
    pet_gaze: Option<PetGazePayload>,
    pet_dizzy: bool,
    cursor_ignore: Option<bool>,
    native_open_optimizer: bool,
    native_magic_bubble: bool,
    native_star_bubble_click: Option<(f64, f64)>,
    native_touch_zone: Option<PetTouchZone>,
    native_toggle_dormant: bool,
    native_open_quick_menu: bool,
    magic_state: Option<MagicStatePayload>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Timed<T> {
    #[serde(flatten)]
    value: T,
    observed_at_ms: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SampleEnvelope {
    sample: CompanionSample,
    observed_at_ms: u64,
}

fn epoch_ms(now: SystemTime) -> u64 {
    now.duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[derive(Default)]
pub(crate) struct PetOutbox {
    pending: Mutex<PendingEvents>,
    ready: Notify,
}

impl PetOutbox {
    fn update(&self, update: impl FnOnce(&mut PendingEvents)) {
        update(&mut self.pending.lock().unwrap());
        self.ready.notify_one();
    }

    fn fast_strike(&self, strike: KeyStrikeEvent, observed_at_ms: u64) {
        self.update(|pending| {
            pending.strike = Some(Timed {
                value: strike,
                observed_at_ms,
            });
        });
    }

    fn batch(
        &self,
        mut sample: CompanionSample,
        strike: Option<KeyStrikeEvent>,
        snapshot: Option<ActivitySnapshot>,
        observed_at_ms: u64,
    ) {
        self.update(|pending| {
            let enabled = sample.enabled;
            if enabled
                && pending
                    .sample
                    .as_ref()
                    .is_some_and(|prior| prior.sample.target_changed)
            {
                sample.target_changed = true;
            }
            pending.sample = Some(SampleEnvelope {
                sample,
                observed_at_ms,
            });
            if let Some(value) = strike {
                pending.strike = Some(Timed {
                    value,
                    observed_at_ms,
                });
            } else if !enabled {
                pending.strike = None;
            }
            if let Some(value) = snapshot {
                pending.snapshot = Some(Timed {
                    value,
                    observed_at_ms,
                });
            }
        });
    }

    fn interrupt(&self, reason: &'static str) {
        self.update(|pending| {
            let drag_ended = pending.drag_ended;
            let cursor_ignore = pending.cursor_ignore;
            let native_drag_pos = pending.native_drag_pos;
            let drag_motion = pending.drag_motion;
            let stroll_state = pending.stroll_state;
            let pet_gaze = pending.pet_gaze;
            let pet_dizzy = pending.pet_dizzy;
            let native_open_optimizer = pending.native_open_optimizer;
            let native_magic_bubble = pending.native_magic_bubble;
            let native_star_bubble_click = pending.native_star_bubble_click;
            let native_touch_zone = pending.native_touch_zone;
            let native_toggle_dormant = pending.native_toggle_dormant;
            let native_open_quick_menu = pending.native_open_quick_menu;
            let magic_state = pending.magic_state.clone();
            *pending = PendingEvents {
                interrupt: Some(reason),
                snapshot: Some(Timed {
                    value: ActivitySnapshot::inactive(),
                    observed_at_ms: epoch_ms(SystemTime::now()),
                }),
                drag_ended,
                cursor_ignore,
                native_drag_pos,
                drag_motion,
                stroll_state,
                pet_gaze,
                pet_dizzy,
                native_open_optimizer,
                native_magic_bubble,
                native_star_bubble_click,
                native_touch_zone,
                native_toggle_dormant,
                native_open_quick_menu,
                magic_state,
                ..Default::default()
            };
        });
    }

    fn take(&self) -> PendingEvents {
        std::mem::take(&mut self.pending.lock().unwrap())
    }
}

async fn forward_events(app: AppHandle, outbox: Arc<PetOutbox>) {
    loop {
        outbox.ready.notified().await;
        let handle = app.clone();
        let pending = outbox.clone();
        let (done, wait) = tokio::sync::oneshot::channel();
        if app
            .run_on_main_thread(move || {
                let events = pending.take();
                if let Some((nx, ny)) = events.native_drag_pos {
                    crate::apply_pet_logical_position(&handle, nx, ny);
                } else if let Some((permit, x, y)) = events.flight {
                    if permit.current() {
                        crate::apply_pet_logical_position(&handle, x, y);
                    }
                }
                if let Some(ignore) = events.cursor_ignore {
                    if let Some(pet_win) = handle.get_webview_window("pet") {
                        let _ = crate::apply_pet_cursor_ignore(&pet_win, ignore);
                    }
                }
                if let Some((sx, sy)) = events.native_star_bubble_click {
                    #[derive(Clone, Serialize)]
                    struct StarBubbleClickPayload {
                        x: f64,
                        y: f64,
                    }
                    let _ = handle.emit(
                        "sena://star-bubble-native-click",
                        StarBubbleClickPayload { x: sx, y: sy },
                    );
                }
                if events.native_magic_bubble {
                    crate::magic_optimizer::handle_magic_bubble_click(&handle);
                }
                if events.native_open_optimizer {
                    crate::dispatch_deduped_pet_click_open_optimizer(&handle);
                }
                if events.native_toggle_dormant {
                    crate::dispatch_toggle_pet_dormant(&handle);
                }
                if let Some(zone) = events.native_touch_zone {
                    crate::dispatch_deduped_pet_touch(&handle, zone);
                }
                if events.native_open_quick_menu {
                    let _ = crate::popup_pet_quick_menu_internal(&handle);
                }
                if let Some(dm) = events.drag_motion {
                    let _ = handle.emit("sena://pet-drag-motion", &dm);
                }
                if let Some(st) = events.stroll_state {
                    let _ = handle.emit("sena://pet-stroll", &st);
                }
                if let Some(gz) = events.pet_gaze {
                    let _ = handle.emit("sena://pet-gaze", &gz);
                }
                if events.pet_dizzy {
                    let _ = handle.emit("sena://pet-dizzy", ());
                }
                if let Some(magic_payload) = events.magic_state {
                    let _ = handle.emit("sena://magic-state", &magic_payload);
                }
                if let Some(reason) = events.interrupt {
                    let _ = handle.emit("sena://companion-interrupt", reason);
                }
                if events.drag_ended {
                    let _ = handle.emit("sena://pet-drag-ended", ());
                }
                if let Some(value) = events.snapshot {
                    let _ = handle.emit("sena://activity-tick", value);
                }
                if let Some(value) = events.strike {
                    let _ = handle.emit("sena://key-strike", value);
                }
                if let Some(value) = events.sample {
                    let _ = handle.emit("sena://companion-sample", value);
                }
                let _ = done.send(());
            })
            .is_err()
            || wait.await.is_err()
        {
            break;
        }
    }
}

impl CompanionActivity {
    pub fn new() -> (Self, Arc<PetOutbox>) {
        let now = Instant::now();
        let events = Arc::new(PetOutbox::default());
        (
            Self {
                preference: false,
                perch: PerchController::new(),
                last_external_pid: None,
                sensor: KeystrokeSensor::at(now),
                sensing: false,
                explicit_pulses: 0,
                strike_seq: 0,
                strike_emitted_in_batch: false,
                revision: Arc::new(AtomicU64::new(0)),
                batch: Batch::new(now),
                events: events.clone(),
            },
            events,
        )
    }

    fn next_strike(&mut self, perched: bool) -> KeyStrikeEvent {
        self.strike_seq = self.strike_seq.wrapping_add(1);
        let mut strike = self.sensor.desktop_strike(self.strike_seq);
        if perched {
            strike.state = BaseActivityState::Peeking;
        }
        strike
    }

    pub(crate) fn observation_permit(&self) -> ObservationPermit {
        ObservationPermit::new(&self.revision)
    }

    pub fn snapshot(&self) -> ActivitySnapshot {
        if self.sensing {
            self.sensor.snapshot()
        } else {
            let mut snap = ActivitySnapshot::inactive();
            if self.perch.is_perched() {
                snap.state = BaseActivityState::Peeking;
            }
            snap
        }
    }

    pub fn sync_perched(&self) {
        self.sensor
            .set_perching_active(self.sensing && self.perch.is_perched());
    }

    pub fn send_snapshot(&self) {
        self.events.update(|pending| {
            pending.snapshot = Some(Timed {
                value: self.snapshot(),
                observed_at_ms: epoch_ms(SystemTime::now()),
            })
        });
    }

    pub fn local_pulse(&mut self, count: u32) {
        if self.sensing {
            self.explicit_pulses = self
                .explicit_pulses
                .saturating_add(count)
                .min(MAX_BATCH_COUNT);
        }
    }

    pub fn mark_self_copy(&self) {
        if self.sensing {
            self.sensor.mark_self_copy();
        }
    }

    #[allow(dead_code)]
    pub fn mark_self_synthetic_keys(&self, duration: Duration) {
        self.sensor.mark_self_synthetic_keys(duration);
    }

    fn reset_sensing(&mut self, sensing: bool, now: Instant) {
        self.sensing = sensing;
        self.explicit_pulses = 0;
        self.strike_emitted_in_batch = false;
        self.sensor = KeystrokeSensor::at(now);
        self.perch.reset_observation();
        self.batch.reset(now);
    }

    /// 提示词优化窗口获得焦点或用户点击星奈时：停止外部采样，但严格钉住当前贴墙坐标绝不跳回右下角。
    fn pause_sensing_for_optimizer(&mut self, now: Instant) {
        self.invalidate_observations();
        self.sensing = false;
        self.explicit_pulses = 0;
        self.strike_emitted_in_batch = false;
        self.sensor = KeystrokeSensor::at(now);
        self.perch.hold_for_optimizer_focus(now);
        self.batch.reset(now);
        if !self.perch.is_perched() {
            self.events.interrupt("focus");
        }
    }

    pub fn interrupt(&mut self, reason: &'static str) {
        self.invalidate_observations();
        self.reset_sensing(false, Instant::now());
        self.events.interrupt(reason);
    }

    pub fn set_preference(&mut self, enabled: bool) {
        if self.preference == enabled {
            return;
        }
        self.preference = enabled;
        if enabled {
            self.invalidate_observations();
            self.reset_sensing(false, Instant::now());
        } else {
            self.interrupt("disabled");
            let sample = self.batch.finish(Instant::now(), 0, false, false, false);
            self.events
                .batch(sample, None, None, epoch_ms(SystemTime::now()));
        }
    }

    pub fn set_optimizer_open(&mut self, open: bool) {
        let now = Instant::now();
        self.perch.set_optimizer_open(open, now);
        if open {
            if self.preference && self.sensing {
                self.pause_sensing_for_optimizer(now);
            } else {
                self.invalidate_observations();
            }
        }
        self.sync_perched();
        self.send_snapshot();
    }

    pub fn optimizer_focused(&mut self) {
        let now = Instant::now();
        self.perch.set_optimizer_open(true, now);
        if self.preference && self.sensing {
            self.pause_sensing_for_optimizer(now);
        } else {
            self.invalidate_observations();
            self.perch.hold_for_optimizer_focus(now);
        }
    }

    /// 当用户按下/点击桌宠时：立即激活独立点击保护锁，严禁误判外部窗口失焦而飞回待机位。
    pub fn pet_focused(&mut self) {
        let now = Instant::now();
        self.perch.arm_pet_click_guard(now);
        self.sync_perched();
        self.send_snapshot();
    }

    pub fn begin_native_drag(&mut self) {
        if !self.perch.dragging {
            self.perch.begin_drag();
            if self.preference {
                self.interrupt("drag");
            } else {
                self.invalidate_observations();
            }
        }
    }

    /// 原生指针拖拽步进：趴墙沿对话线滑轨时保持 `WallPerched` 与陪伴感知不中断；
    /// 仅在法向拉离超过 `56pt` 剥离下墙或自由桌面起拖时才触发 `interrupt("drag")`。
    pub fn move_native_drag(
        &mut self,
        raw_x: f64,
        raw_y: f64,
        now: Instant,
    ) -> crate::window_perch::PerchedDragMoveResult {
        let out = self.perch.on_drag_move_constrained(raw_x, raw_y, now);
        if out.just_detached {
            if self.preference {
                self.interrupt("drag");
            } else {
                self.invalidate_observations();
            }
            self.sync_perched();
        } else {
            self.invalidate_observations();
        }
        out
    }

    /// 原生指针松手结算：若滑轨回吸或磁吸回贴至对话线，恢复陪伴贴墙感知并启动弹簧归位；否则落定自由桌面。
    pub fn release_native_drag(
        &mut self,
        raw_x: f64,
        raw_y: f64,
        now: Instant,
    ) -> crate::window_perch::PerchedDragReleaseResult {
        let started = self.perch.dragging;
        self.invalidate_observations();
        let out = self.perch.on_drag_release_constrained(raw_x, raw_y, now);
        if out.snapped_to_rim {
            self.sync_perched();
            self.send_snapshot();
        } else if !started && self.preference {
            self.interrupt("drag");
        }
        self.events.update(|pending| pending.drag_ended = true);
        out
    }

    pub fn invalidate_observations(&self) {
        self.revision.fetch_add(1, Ordering::AcqRel);
    }

    pub fn finish_drag(&mut self, position: Option<(f64, f64)>) {
        let started = self.perch.dragging;
        self.invalidate_observations();
        if let Some((x, y)) = position {
            self.perch.on_user_manual_drag(x, y);
        } else {
            self.perch.dragging = false;
            self.perch.rail_sliding = false;
        }
        if !started && self.preference {
            self.interrupt("drag");
        }
        self.events.update(|pending| pending.drag_ended = true);
    }
}

#[derive(Clone, Copy)]
enum Availability {
    Available,
    FocusedOrHidden,
    Unauthorized,
}

async fn availability(app: &AppHandle, check_window: bool) -> Availability {
    if !check_window {
        // 8ms 极速按键采样快路径：零主线程调度切换，纳秒级原子读取焦态与密码框状态，杜绝 8~12 键/秒高速输入漏键！
        let state = app.state::<SharedAppState>();
        if !crate::window_perch::secure_input_clear() {
            return Availability::Unauthorized;
        }
        if state.optimizer_visible_atomic.load(Ordering::Acquire)
            || state.optimizer_focused_atomic.load(Ordering::Acquire)
            || !state.pet_visible_atomic.load(Ordering::Acquire)
        {
            return Availability::FocusedOrHidden;
        }
        return Availability::Available;
    }

    let (send, receive) = tokio::sync::oneshot::channel();
    let handle = app.clone();
    if app
        .run_on_main_thread(move || {
            let st = handle.state::<SharedAppState>();
            #[cfg(target_os = "windows")]
            {
                let fs_busy = crate::windows_native::is_fullscreen_busy_active();
                if let Some(pet_win) = handle.get_webview_window("pet") {
                    if fs_busy {
                        if pet_win.is_visible().unwrap_or(false) {
                            let _ = pet_win.hide();
                            st.fullscreen_auto_hidden.store(true, Ordering::Release);
                        }
                    } else if st.fullscreen_auto_hidden.swap(false, Ordering::AcqRel) {
                        let _ = pet_win.show();
                        if let Ok(hwnd) = pet_win.hwnd() {
                            crate::windows_native::configure_frameless_transparent_window(
                                hwnd.0 as isize,
                                true,
                            );
                        }
                    }
                }
            }
            let opt_visible = crate::optimizer_is_visible(&handle);
            let opt_focused = crate::optimizer_has_keyboard_focus(&handle);
            let our_frontmost = crate::is_sena_frontmost_app();
            let pet_on_screen = crate::pet_is_on_screen(&handle);
            crate::update_pet_monitor_horizontal_bounds(&handle);
            st.optimizer_visible_atomic
                .store(opt_visible, Ordering::Release);
            st.optimizer_focused_atomic
                .store(opt_focused, Ordering::Release);
            st.pet_visible_atomic
                .store(pet_on_screen, Ordering::Release);

            let result = if !crate::window_perch::secure_input_clear() {
                Availability::Unauthorized
            } else if opt_visible || opt_focused || our_frontmost || !pet_on_screen {
                Availability::FocusedOrHidden
            } else {
                Availability::Available
            };
            let _ = send.send(result);
        })
        .is_err()
    {
        return Availability::Unauthorized;
    }
    receive.await.unwrap_or(Availability::Unauthorized)
}

fn long_gap(monotonic: Instant, wall: SystemTime) -> bool {
    monotonic.elapsed() > STALL || wall.elapsed().is_ok_and(|elapsed| elapsed > STALL)
}

fn read_foreground(
    permit: &ObservationPermit,
    deadline: Instant,
    access: &mut Option<Availability>,
) -> Option<ForegroundTarget> {
    match permit.probe(deadline, ForegroundTarget::read) {
        Some(target) if !target.secure_field => Some(target),
        Some(target) if target.secure_field => {
            *access = Some(Availability::Unauthorized);
            None
        }
        _ => None,
    }
}

pub(crate) async fn run_loop(app: AppHandle, events: Arc<PetOutbox>) {
    tauri::async_runtime::spawn(forward_events(app.clone(), events.clone()));
    let mut interval = tokio::time::interval(INPUT_POLL);
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut previous_step = Instant::now();
    let mut previous_wall = SystemTime::now();
    let mut last_input = previous_step;
    let mut last_batch = previous_step - SAMPLE_PERIOD;
    let mut last_state = previous_step;
    let mut state_next = false;
    let mut last_applied_cursor_ignore: Option<bool> = None;
    let mut pointer_arbiter = NativePetPointerArbiter::default();
    let mut drag_velocity = DragVelocityTracker::default();
    let mut gaze_and_shake = CursorGazeAndShakeTracker::default();
    let mut desktop_stroll = DesktopStrollController::default();
    let mut cursor_over_pet = false;
    let mut last_ax_observer_seq: u64 = 0;
    let mut last_fast_rim_probe_at = previous_step;
    let mut last_typing_activity_at: Option<Instant> = None;
    // 外部窗口左键点击即时捕获、Electron AX 树冷唤醒阶梯重探与连续未命中被动自愈看门狗
    let mut ext_left_press: Option<(f64, f64, Instant, f64)> = None;
    let mut ext_click_origin_at: Option<Instant> = None;
    let mut ext_click_retry_idx: usize = 0;
    let mut ext_click_typed_since = false;
    let mut click_miss_watchdog = crate::window_perch::ClickMissWatchdog::default();
    // 按键获取重探阶梯：替代「空闲 ≥1.2s 后首键单发探测」，首键立即探测并在 AX 树冷启动窗口内有界重探。
    let mut key_ladder = KeyAcquisitionLadder::default();

    loop {
        interval.tick().await;
        let now = Instant::now();
        let wall = SystemTime::now();
        let step = now.saturating_duration_since(previous_step);
        let stalled = long_gap(previous_step, previous_wall);
        previous_step = now;
        previous_wall = wall;
        let input_due = now.saturating_duration_since(last_input) >= INPUT_POLL;
        let batch_due = stalled || now.saturating_duration_since(last_batch) >= SAMPLE_PERIOD;
        let legacy_due = batch_due && state_next;
        let state = app.state::<SharedAppState>();
        let (permit, enabled, sensing, mut dragging, pet_pos_snapshot, perched_snapshot) = {
            let mut activity = state.activity.lock().unwrap();
            if stalled && activity.sensing {
                activity.interrupt("focus");
            }
            (
                ObservationPermit::new(&activity.revision),
                activity.preference,
                activity.sensing,
                activity.perch.dragging,
                activity.perch.current_or_home_logical_pos(),
                activity.perch.is_perched(),
            )
        };

        let effective_pet_pos = state
            .pet_actual_logical_pos
            .lock()
            .ok()
            .and_then(|g| *g)
            .or(pet_pos_snapshot);

        let (phys_pulses, synth_pulses) = crate::window_perch::poll_input_provenance_deltas();
        if phys_pulses > 0 || synth_pulses > 0 {
            let self_paste_active = state.optimizer_visible_atomic.load(Ordering::Acquire)
                || state
                    .magic
                    .lock()
                    .map(|m| m.is_perch_lock_needed())
                    .unwrap_or(false);
            if let Ok(mut activity) = state.activity.lock() {
                if phys_pulses > 0 {
                    activity.perch.note_physical_user_activity(now);
                } else if synth_pulses > 0 && !self_paste_active {
                    activity.perch.note_synthetic_agent_pulses(synth_pulses, now);
                }
            }
        }

        // 原生 8ms 光标穿透恢复 + 硬件级点击/拖拽仲裁器（零延迟响应贴墙点击，100% 免疫 WebView 吞点击）
        if let (Some((cx, cy, left_down, physical_left_down, right_down, alt_down)), Some((px, py))) = (
            crate::window_perch::current_pointer_snapshot_with_provenance(),
            effective_pet_pos,
        ) {
            let mode = if perched_snapshot {
                PetSpatialMode::WallPerched
            } else {
                PetSpatialMode::FreeDesktop
            };
            let magic_bubble_interactive = state
                .magic
                .lock()
                .map(|m| m.is_bubble_interactive())
                .unwrap_or(false);
            let star_bubble_height = state.star_bubble_height_px.load(Ordering::Acquire);
            let pet_dormant = state.pet_dormant_atomic.load(Ordering::Acquire);
            let any_dragging = dragging || pointer_arbiter.is_native_dragging();
            let should_ignore = !should_capture_pet_cursor_with_state(
                cx,
                cy,
                px,
                py,
                mode,
                any_dragging,
                magic_bubble_interactive,
                star_bubble_height,
                pet_dormant,
            );
            cursor_over_pet = !should_ignore;
            if last_applied_cursor_ignore != Some(should_ignore) {
                last_applied_cursor_ignore = Some(should_ignore);
                events.update(|pending| pending.cursor_ignore = Some(should_ignore));
            }

            let pet_visible = state.pet_visible_atomic.load(Ordering::Acquire);
            let ptr_action = pointer_arbiter.step_with_state(
                now,
                (cx, cy),
                left_down,
                right_down,
                alt_down,
                (px, py),
                perched_snapshot,
                dragging && !pointer_arbiter.is_native_dragging(),
                pet_visible,
                magic_bubble_interactive,
                star_bubble_height,
                pet_dormant,
                |hit_x, hit_y| {
                    !crate::is_optimizer_covering_logical_point(&app, hit_x, hit_y)
                        && crate::window_perch::is_pet_unoccluded_at_point(hit_x, hit_y)
                },
            );

            // 跟踪非桌宠区域的外部应用真实物理 HID 左键点击：仅物理点击才可锁存锚点，100% 过滤 Computer Use 合成虚拟点击！
            if cursor_over_pet || ptr_action != NativePointerAction::None || any_dragging {
                ext_left_press = None;
            } else if left_down {
                match ext_left_press.as_mut() {
                    None if physical_left_down => {
                        ext_left_press = Some((cx, cy, now, 0.0));
                    }
                    None => {}
                    Some((dx, dy, _, max_travel)) => {
                        let travel = (cx - *dx).hypot(cy - *dy);
                        if travel > *max_travel {
                            *max_travel = travel;
                        }
                    }
                }
            } else if let Some((dx, dy, down_at, max_travel)) = ext_left_press.take() {
                if max_travel <= 36.0
                    && now.saturating_duration_since(down_at) <= Duration::from_millis(1200)
                {
                    if let Ok(mut activity) = state.activity.lock() {
                        activity.perch.note_external_click((dx, dy), now);
                    }
                    ext_click_origin_at = Some(now);
                    ext_click_retry_idx = 0;
                    ext_click_typed_since = false;
                    // 真实点击代表新的输入意图：解除按键获取的退避冷却。
                    key_ladder.reset_backoff();
                }
            }

            match ptr_action {
                NativePointerAction::None => {}
                NativePointerAction::HoverGuard => {
                    if let Ok(mut activity) = state.activity.lock() {
                        activity.perch.arm_pet_hover_guard(now);
                    }
                }
                NativePointerAction::PressStarted => {
                    crate::record_external_pid_before_pet_interaction(&state);
                    if let Ok(mut activity) = state.activity.lock() {
                        activity.pet_focused();
                    }
                    if last_applied_cursor_ignore != Some(false) {
                        last_applied_cursor_ignore = Some(false);
                        events.update(|pending| pending.cursor_ignore = Some(false));
                    }
                }
                NativePointerAction::DragMove(nx, ny) => {
                    dragging = true;
                    crate::mark_pet_drag_activity(&state, now);
                    let move_out = state
                        .activity
                        .lock()
                        .map(|mut activity| activity.move_native_drag(nx, ny, now))
                        .unwrap_or(crate::window_perch::PerchedDragMoveResult {
                            win_x: nx,
                            win_y: ny,
                            rail_sliding: false,
                            just_started_rail: false,
                            just_detached: false,
                        });
                    let dm = drag_velocity.on_drag_move_with_mode(
                        now,
                        move_out.win_x,
                        move_out.win_y,
                        move_out.rail_sliding,
                    );
                    if move_out.just_detached {
                        state.audio.trigger(crate::audio_engine::SfxCue::PetLift);
                    } else if move_out.just_started_rail {
                        state.audio.trigger(crate::audio_engine::SfxCue::BubblePop);
                    }
                    events.update(|pending| {
                        pending.native_drag_pos = Some((move_out.win_x, move_out.win_y));
                        if dm.is_some() {
                            pending.drag_motion = dm;
                        }
                    });
                }
                NativePointerAction::DragFinished(nx, ny) => {
                    dragging = false;
                    crate::mark_pet_drag_activity(&state, now);
                    let (rel_out, exported_ratios) = state
                        .activity
                        .lock()
                        .map(|mut activity| {
                            let r = activity.release_native_drag(nx, ny, now);
                            let ratios = r
                                .snapped_to_rim
                                .then(|| activity.perch.export_preferred_rim_ratios());
                            (r, ratios)
                        })
                        .unwrap_or((
                            crate::window_perch::PerchedDragReleaseResult {
                                win_x: nx,
                                win_y: ny,
                                snapped_to_rim: false,
                            },
                            None,
                        ));
                    if let Some(ratios) = exported_ratios {
                        crate::persist_preferred_rim_ratios_async(&app, ratios);
                    }
                    let dm = drag_velocity.on_drag_finished_with_mode(rel_out.snapped_to_rim);
                    if dm.is_some() {
                        state.audio.trigger(crate::audio_engine::SfxCue::PetLand);
                    }
                    events.update(|pending| {
                        pending.native_drag_pos = Some((rel_out.win_x, rel_out.win_y));
                        if dm.is_some() {
                            pending.drag_motion = dm;
                        }
                    });
                }
                NativePointerAction::StarBubbleClick(sx, sy) => {
                    if let Ok(mut activity) = state.activity.lock() {
                        activity.perch.arm_pet_hover_guard(now);
                    }
                    events.update(|pending| pending.native_star_bubble_click = Some((sx, sy)));
                }
                NativePointerAction::MagicBubbleClick => {
                    if let Ok(mut activity) = state.activity.lock() {
                        activity.perch.arm_pet_hover_guard(now);
                    }
                    events.update(|pending| pending.native_magic_bubble = true);
                }
                NativePointerAction::OpenOptimizer => {
                    if let Ok(mut activity) = state.activity.lock() {
                        activity.pet_focused();
                    }
                    events.update(|pending| pending.native_open_optimizer = true);
                }
                NativePointerAction::ToggleDormantMode => {
                    if let Ok(mut activity) = state.activity.lock() {
                        activity.perch.arm_pet_hover_guard(now);
                    }
                    events.update(|pending| pending.native_toggle_dormant = true);
                }
                NativePointerAction::TouchZone(zone) => {
                    if let Ok(mut activity) = state.activity.lock() {
                        activity.perch.arm_pet_hover_guard(now);
                    }
                    events.update(|pending| pending.native_touch_zone = Some(zone));
                }
                NativePointerAction::OpenQuickMenu => {
                    if let Ok(mut activity) = state.activity.lock() {
                        activity.perch.arm_pet_hover_guard(now);
                    }
                    events.update(|pending| pending.native_open_quick_menu = true);
                }
            }

            let suppress_shake = state.optimizer_visible_atomic.load(Ordering::Acquire)
                || star_bubble_height > 0
                || pet_dormant
                || state
                    .magic
                    .lock()
                    .map(|m| m.is_perch_lock_needed())
                    .unwrap_or(false);
            let now_dragging = dragging || pointer_arbiter.is_native_dragging();
            let (gaze_evt, dizzy_evt) = gaze_and_shake.step(
                now,
                (cx, cy),
                (px, py),
                perched_snapshot,
                pet_visible,
                suppress_shake,
                now_dragging,
            );
            if dizzy_evt {
                state.audio.trigger(crate::audio_engine::SfxCue::PetDizzy);
            }
            if gaze_evt.is_some() || dizzy_evt {
                events.update(|pending| {
                    if gaze_evt.is_some() {
                        pending.pet_gaze = gaze_evt;
                    }
                    if dizzy_evt {
                        pending.pet_dizzy = true;
                    }
                });
            }
        }

        if dragging
            && !pointer_arbiter.is_native_dragging()
            && crate::window_perch::drag_button_released()
        {
            let position = crate::pet_logical_position(&app);
            let mut activity = state.activity.lock().unwrap();
            if permit.current() && activity.perch.dragging {
                activity.finish_drag(position);
            }
        }

        const EXT_CLICK_PROBE_OFFSETS_MS: [u64; 5] = [45, 165, 380, 760, 1280];
        let mut ext_click_probe_due = false;
        let mut ext_click_retry_exhausted = false;
        if perched_snapshot {
            ext_click_origin_at = None;
            ext_click_typed_since = false;
        } else if let Some(click_at) = ext_click_origin_at {
            if let Some(&offset_ms) = EXT_CLICK_PROBE_OFFSETS_MS.get(ext_click_retry_idx) {
                if now.saturating_duration_since(click_at) >= Duration::from_millis(offset_ms) {
                    ext_click_probe_due = true;
                    ext_click_retry_idx += 1;
                    if ext_click_retry_idx >= EXT_CLICK_PROBE_OFFSETS_MS.len() {
                        ext_click_origin_at = None;
                        ext_click_retry_exhausted = true;
                    }
                }
            } else {
                ext_click_origin_at = None;
            }
        }

        // 滑轨拖动中途若宿主窗口最小化、关闭或切走，自动平滑降级为自由拖拽防悬空
        if dragging && batch_due {
            let is_rail = state
                .activity
                .lock()
                .map(|a| a.perch.rail_sliding)
                .unwrap_or(false);
            if is_rail {
                let check_deadline = Instant::now() + Duration::from_millis(35);
                let fg_lost = permit
                    .probe(check_deadline, ForegroundTarget::read)
                    .is_some_and(|fg| fg.pid().is_none() || fg.our_app_frontmost);
                if fg_lost {
                    if let Ok(mut act) = state.activity.lock() {
                        if act.perch.degrade_rail_slide_if_target_lost() {
                            if act.preference {
                                act.interrupt("drag");
                            }
                            act.sync_perched();
                        }
                    }
                }
            }
        }

        let should_check = enabled
            && !dragging
            && !stalled
            && (batch_due || ext_click_probe_due || (sensing && input_due));
        let mut access = if should_check {
            Some(availability(&app, batch_due || ext_click_probe_due).await)
        } else {
            None
        };

        // 第一优先级：零阻塞捕获硬件按键计数并在第一时间触发钢琴/八音盒/石子音效，
        // 绝不允许耗时的跨进程 AXUIElement 树遍历阻塞或吞并 8~12 键/秒高速连击！
        let observed_at = Instant::now();
        let raw = if matches!(access, Some(Availability::Available)) {
            CounterReadings::capture(input_due, batch_due, legacy_due, || permit.current())
        } else {
            CounterReadings::default()
        };
        if input_due {
            last_input = observed_at;
        }

        let (count, woke_from_idle, auto_perch_on) = {
            let mut activity = state.activity.lock().unwrap();
            if long_gap(now, wall) && activity.sensing {
                activity.interrupt("focus");
            }
            if permit.current() {
                match (activity.sensing, access) {
                    (false, Some(Availability::Available)) => {
                        let keep_perched = activity.perch.is_perched();
                        activity.sensing = true;
                        activity.explicit_pulses = 0;
                        activity.strike_emitted_in_batch = false;
                        activity.sensor = KeystrokeSensor::at(observed_at);
                        if !keep_perched {
                            activity.perch.reset_observation();
                        }
                        activity.batch.reset(observed_at);
                    }
                    (true, Some(Availability::FocusedOrHidden)) => {
                        activity.pause_sensing_for_optimizer(observed_at)
                    }
                    (true, Some(Availability::Unauthorized)) => activity.interrupt("disabled"),
                    _ => {}
                }
            }

            if permit.current()
                && activity.sensing
                && matches!(access, Some(Availability::Available))
            {
                let idle_before_ms = activity.sensor.idle_ms(observed_at);
                let local = std::mem::take(&mut activity.explicit_pulses);
                activity.sensor.record_pulses(local, observed_at);
                let count = activity
                    .sensor
                    .tick_fast_45ms(&raw, observed_at)
                    .saturating_add(local);
                if count > 0 {
                    activity.perch.keyboard_engaged(observed_at);
                    let perched_now = activity.perch.is_perched();
                    let emit_wall_ms = epoch_ms(SystemTime::now());
                    let strike = activity.next_strike(perched_now);
                    let strike_seq = strike.seq;
                    activity.strike_emitted_in_batch = true;
                    if !batch_due {
                        activity.events.fast_strike(strike, emit_wall_ms);
                    }
                    state.audio.trigger(crate::audio_engine::SfxCue::TypingKey {
                        perched: perched_now,
                        seq: strike_seq,
                        count: count.clamp(1, 4) as u8,
                        local_panel: false,
                    });
                }
                if batch_due {
                    activity.sensor.apply_pointer(&raw, observed_at);
                }
                let woke = count > 0 && !activity.perch.is_perched() && idle_before_ms > 1_200;
                (count, woke, activity.perch.auto_perch_enabled)
            } else {
                (0, false, false)
            }
        };

        if count > 0 {
            let is_en = state.ui_locale_en.load(Ordering::Relaxed);
            let magic_sc = state
                .user_prefs
                .lock()
                .map(|p| p.magic_optimize.shortcut.clone())
                .unwrap_or_else(|_| "Alt+E".to_string());
            let (outcome, need_lock) = {
                let mut m = state.magic.lock().unwrap();
                let out = m.on_fast_keystroke(observed_at, &magic_sc, is_en);
                (out, m.is_perch_lock_needed())
            };
            match outcome {
                IdleTickOutcome::NoChange => {}
                IdleTickOutcome::EmitState(payload) => {
                    if let Ok(mut act) = state.activity.lock() {
                        act.perch.set_magic_cast_active(need_lock, observed_at);
                    }
                    events.update(|pending| pending.magic_state = Some(payload));
                }
                IdleTickOutcome::AutoMuted { payload, .. } => {
                    if let Ok(mut act) = state.activity.lock() {
                        act.perch.set_magic_cast_active(need_lock, observed_at);
                    }
                    events.update(|pending| pending.magic_state = Some(payload));
                    crate::magic_optimizer::update_stats_and_persist(&app, |s| {
                        s.auto_muted = s.auto_muted.saturating_add(1)
                    });
                }
                IdleTickOutcome::SuggestTriggered { .. } => {}
            }
        }

        if count > 0 {
            last_typing_activity_at = Some(observed_at);
            ext_click_typed_since = true;
        }

        // 旧逻辑只在「空闲 ≥1.2s 后的首键」(woke_from_idle) 探测一次：点击输入框后 1.2s 内开始打字
        // （鼠标移动也会刷新空闲计时）或首探撞上 AX 冷启动/超预算，就要等用户停手再打才有下一次机会。
        // 阶梯在首键立即探测，并在 70/190/420/880ms 有界重探，耗尽后指数退避。
        let key_rung = if auto_perch_on {
            key_ladder.poll(observed_at, count, perched_snapshot)
        } else {
            key_ladder = KeyAcquisitionLadder::default();
            None
        };
        let key_acquire_due = key_rung.is_some();
        // 本拍是阶梯最后一档：若探测后仍未贴上，与点击阶梯耗尽同样喂给被动自愈看门狗，
        // 让「只打字不点击」（Cmd-Tab 切回、焦点已在输入框）的场景也能触发 4 段自愈。
        let key_ladder_exhausted = key_rung.is_some_and(KeyAcquisitionLadder::is_last_rung);
        let acquire_due = woke_from_idle || key_acquire_due;

        let ax_observer_dirty = crate::window_perch::take_ax_observer_dirty(&mut last_ax_observer_seq);
        let in_active_typing_rim_window = last_typing_activity_at
            .is_some_and(|t| observed_at.saturating_duration_since(t) <= Duration::from_millis(380));
        let fast_rim_due = perched_snapshot
            && !batch_due
            && !acquire_due
            && (ax_observer_dirty
                || (in_active_typing_rim_window
                    && observed_at.saturating_duration_since(last_fast_rim_probe_at)
                        >= Duration::from_millis(32)));

        let perch_budget_ms = if batch_due || acquire_due || ext_click_probe_due {
            220
        } else {
            45
        };
        let perch_deadline = Instant::now() + Duration::from_millis(perch_budget_ms);
        let need_ax_probe = (batch_due || acquire_due || ext_click_probe_due || fast_rim_due)
            && matches!(access, Some(Availability::Available))
            && permit.current();
        if fast_rim_due && need_ax_probe {
            last_fast_rim_probe_at = observed_at;
        }
        let target = if need_ax_probe {
            read_foreground(&permit, perch_deadline, &mut access)
        } else {
            None
        };

        let (mut model, changed, prewarm_pid) = {
            let mut activity = state.activity.lock().unwrap();
            let mut prewarm_pid = None;
            if let Some(ext_pid) = target.as_ref().and_then(ForegroundTarget::pid) {
                if activity.last_external_pid != Some(ext_pid) {
                    prewarm_pid = Some(ext_pid);
                }
                activity.last_external_pid = Some(ext_pid);
            }
            if permit.current() && activity.sensing {
                if matches!(access, Some(Availability::Unauthorized)) {
                    activity.interrupt("disabled");
                    (None, false, None)
                } else if target.as_ref().is_some_and(|t| t.our_app_frontmost) {
                    activity.pause_sensing_for_optimizer(observed_at);
                    (None, false, None)
                } else {
                    let changed = (batch_due || ext_click_probe_due)
                        && target
                            .as_ref()
                            .is_some_and(|t| activity.batch.observe_foreground(t.identity()));
                    if count > 0 && !changed {
                        activity.batch.record(count);
                    }
                    let model = (target.is_some()
                        && (acquire_due
                            || batch_due
                            || ext_click_probe_due
                            || changed
                            || fast_rim_due))
                        .then(|| activity.perch.clone());
                    (model, changed, prewarm_pid)
                }
            } else {
                (None, false, prewarm_pid)
            }
        };

        if changed {
            // 切换到新窗口/应用：之前的退避针对的是旧目标，立即解除。
            key_ladder.reset_backoff();
        }

        if let Some(pid) = prewarm_pid {
            let _ = permit.probe(perch_deadline, || crate::window_perch::prewarm_foreground_ax(pid));
        }

        if let (Some(perch), Some(target)) = (model.as_mut(), target.as_ref()) {
            if fast_rim_due && !batch_due && !acquire_due && !ext_click_probe_due && !changed {
                if permit
                    .probe(perch_deadline, || {
                        perch.observe_fast_rim(target, observed_at, count > 0, ax_observer_dirty);
                    })
                    .is_none()
                {
                    model = None;
                }
            } else if permit
                .probe(perch_deadline, || {
                    // 阶梯重探档位本拍可能没有新按键，但其起点是一次真实按键（≤880ms 前），
                    // 按「键盘获取」语义处理，才能绕过 200ms 常规探测节流并满足 engaged 判定。
                    perch.observe_frame(
                        target,
                        observed_at,
                        count > 0 || key_acquire_due,
                        batch_due,
                        legacy_due,
                        changed,
                    );
                })
                .is_none()
            {
                model = None;
                if !perched_snapshot && (acquire_due || ext_click_probe_due) {
                    // 结果因超预算被整体丢弃：单独记为时序层故障，后续阶梯档位会在 AX 树变暖后重探。
                    record_probe_verdict(PerchProbeVerdict::DeadlineOverrun, None, None, true);
                }
            }
        }

        if let (Some(perch), Some(target)) = (model.as_mut(), target.as_ref()) {
            if perch.is_perched() {
                click_miss_watchdog.on_perched_success(target.pid());
                ext_click_typed_since = false;
            } else if ext_click_retry_exhausted || key_ladder_exhausted {
                let eligible = ext_click_typed_since
                    || key_ladder_exhausted
                    || target
                        .app_name()
                        .is_some_and(crate::window_perch::is_companion_candidate_host_app);
                ext_click_typed_since = false;
                if let Some(ext_pid) = target.pid() {
                    if click_miss_watchdog.record_probe_exhausted_unperched(
                        ext_pid,
                        eligible,
                        observed_at,
                    ) {
                        let real_opt_open = state.optimizer_visible_atomic.load(Ordering::Acquire);
                        let pet_dormant = state.pet_dormant_atomic.load(Ordering::Acquire);
                        let real_magic_lock = state
                            .magic
                            .lock()
                            .map(|m| m.is_perch_lock_needed())
                            .unwrap_or(false);
                        let heal_deadline = Instant::now() + Duration::from_millis(240);
                        let healed = permit.probe(heal_deadline, || {
                            perch.diagnose_and_heal(
                                "passive_watchdog",
                                false,
                                enabled,
                                pet_dormant,
                                real_opt_open,
                                real_magic_lock,
                                Some(ext_pid),
                                observed_at,
                            )
                        });
                        if healed.is_some_and(|r| r.perched_after) {
                            click_miss_watchdog.on_perched_success(Some(ext_pid));
                        }
                    }
                }
            }
        }

        // 隔离贴框跟随预算 (perch_deadline) 与 10s 主动魔法检测预算 (magic_deadline)，
        // 确保 `probe_focused_editable_input` 绝不抢占 `observe_frame` 的 AX IPC 时间片！
        let editable_probe = if batch_due && target.is_some() {
            let magic_on = state
                .user_prefs
                .lock()
                .map(|p| p.magic_optimize.enabled)
                .unwrap_or(true);
            if magic_on {
                let magic_deadline = Instant::now() + Duration::from_millis(120);
                target.as_ref().and_then(|fg| {
                    permit.probe(magic_deadline, || {
                        crate::window_perch::probe_focused_editable_input(fg)
                    })
                })
            } else {
                None
            }
        } else {
            None
        };

        {
            let watch_pid = {
                let act = state.activity.lock().unwrap();
                if act.preference && act.sensing && act.perch.is_perched() {
                    act.last_external_pid
                } else {
                    None
                }
            };
            crate::window_perch::watch_perched_target_pid(watch_pid);
        }

        let slow_access =
            if permit.current() && need_ax_probe && observed_at.elapsed() > Duration::from_millis(44) {
                Some(availability(&app, batch_due).await)
            } else {
                None
            };

        let flight = {
            let mut activity = state.activity.lock().unwrap();
            if activity.sensing && permit.current() {
                match slow_access {
                    Some(Availability::Unauthorized) => activity.interrupt("disabled"),
                    Some(Availability::FocusedOrHidden) => {
                        activity.pause_sensing_for_optimizer(observed_at)
                    }
                    _ if long_gap(now, wall) => activity.interrupt("focus"),
                    _ => {
                        if let Some(perch) = model {
                            activity.perch = perch;
                        } else if (batch_due || changed) && target.is_none() {
                            activity.perch.note_missing_target(observed_at);
                        }
                        activity.perch.expire_hold(Instant::now());
                        activity.sync_perched();
                    }
                }
            }

            let emit_wall_ms = epoch_ms(SystemTime::now());
            if batch_due {
                let active = activity.sensing && permit.current();
                let snapshot = if legacy_due {
                    let elapsed = observed_at
                        .saturating_duration_since(last_state)
                        .as_secs_f32()
                        .clamp(0.05, 1.0);
                    last_state = observed_at;
                    Some(if active {
                        activity.sensor.tick_state_450ms(&raw, observed_at, elapsed)
                    } else {
                        activity.snapshot()
                    })
                } else {
                    None
                };
                state_next = !state_next;
                last_batch = Instant::now();
                let perched = activity.perch.is_perched();
                let idle_ms = if active {
                    activity.sensor.idle_ms(observed_at)
                } else {
                    0
                };
                let sample = activity
                    .batch
                    .finish(observed_at, idle_ms, perched, changed, active);
                let already_sent = std::mem::replace(&mut activity.strike_emitted_in_batch, false);
                let strike = if active && (count > 0 || (sample.count > 0 && !already_sent)) {
                    let s = activity.next_strike(perched);
                    if !already_sent && sample.count > 0 {
                        state.audio.trigger(crate::audio_engine::SfxCue::TypingKey {
                            perched,
                            seq: s.seq,
                            count: 1,
                            local_panel: false,
                        });
                    }
                    Some(s)
                } else {
                    None
                };

                let magic_settings = state
                    .user_prefs
                    .lock()
                    .map(|p| p.magic_optimize.clone())
                    .unwrap_or_default();
                let is_en = state.ui_locale_en.load(Ordering::Relaxed);
                let opt_open = state.optimizer_visible_atomic.load(Ordering::Acquire);
                let fallback_probe = crate::window_perch::FocusedEditableProbe::default();
                let probe_ref = editable_probe.as_ref().unwrap_or(&fallback_probe);
                let (magic_out, need_magic_lock) = {
                    let mut m = state.magic.lock().unwrap();
                    let out = m.on_probe_tick(
                        probe_ref,
                        idle_ms,
                        &magic_settings,
                        active,
                        opt_open,
                        is_en,
                        observed_at,
                    );
                    (out, m.is_perch_lock_needed())
                };
                activity
                    .perch
                    .set_magic_cast_active(need_magic_lock, observed_at);
                match magic_out {
                    IdleTickOutcome::NoChange => {}
                    IdleTickOutcome::EmitState(payload) => {
                        activity
                            .events
                            .update(|pending| pending.magic_state = Some(payload));
                    }
                    IdleTickOutcome::SuggestTriggered {
                        payload,
                        record_exposure,
                    } => {
                        let is_dormant = state.pet_dormant_atomic.load(Ordering::Acquire);
                        if !is_dormant {
                            state.audio.trigger(crate::audio_engine::SfxCue::MagicSuggest);
                        }
                        activity
                            .events
                            .update(|pending| pending.magic_state = Some(payload));
                        if record_exposure && !is_dormant {
                            let app_clone = app.clone();
                            tauri::async_runtime::spawn(async move {
                                crate::magic_optimizer::update_stats_and_persist(
                                    &app_clone,
                                    |s| s.exposures = s.exposures.saturating_add(1),
                                );
                            });
                        }
                    }
                    IdleTickOutcome::AutoMuted { payload, .. } => {
                        activity
                            .events
                            .update(|pending| pending.magic_state = Some(payload));
                        let app_clone = app.clone();
                        tauri::async_runtime::spawn(async move {
                            crate::magic_optimizer::update_stats_and_persist(&app_clone, |s| {
                                s.auto_muted = s.auto_muted.saturating_add(1)
                            });
                        });
                    }
                }

                activity
                    .events
                    .batch(sample, strike, snapshot, emit_wall_ms);
            }
            let dt_clamped = step.as_secs_f64().min(0.25);
            let perch_flight = activity
                .perch
                .step_flight(dt_clamped)
                .map(|(x, y)| (ObservationPermit::new(&activity.revision), x, y));
            if perch_flight.is_some() {
                let (_, st_evt) = desktop_stroll.step(now, dt_clamped, 0.0, (16.0, 1244.0), false);
                if let Some(se) = st_evt {
                    activity.events.update(|pending| pending.stroll_state = Some(se));
                }
                perch_flight
            } else {
                let idle_now = if activity.sensing {
                    activity.sensor.idle_ms(observed_at)
                } else {
                    0
                };
                let opt_open_now = state.optimizer_visible_atomic.load(Ordering::Acquire);
                let magic_busy_now = state.star_bubble_height_px.load(Ordering::Acquire) > 0
                    || state.pet_dormant_atomic.load(Ordering::Acquire)
                    || state
                        .magic
                        .lock()
                        .map(|m| m.is_perch_lock_needed() || m.is_bubble_interactive())
                        .unwrap_or(false);
                let pet_vis_now = state.pet_visible_atomic.load(Ordering::Acquire);
                let can_stroll = activity.preference
                    && activity.sensing
                    && pet_vis_now
                    && !activity.perch.is_perched()
                    && !activity.perch.dragging
                    && !pointer_arbiter.is_native_dragging()
                    && !activity.perch.is_flying()
                    && !opt_open_now
                    && !magic_busy_now
                    && !cursor_over_pet
                    && count == 0
                    && activity.sensor.snapshot().state == BaseActivityState::Idle
                    && (18_000..=82_000).contains(&idle_now);
                let cur_x = activity
                    .perch
                    .current_or_home_logical_pos()
                    .map(|p| p.0)
                    .unwrap_or(900.0);
                let x_bounds = state
                    .pet_monitor_x_bounds
                    .lock()
                    .map(|g| *g)
                    .unwrap_or((16.0, 1244.0));
                let (next_stroll_x, stroll_evt) =
                    desktop_stroll.step(now, dt_clamped, cur_x, x_bounds, can_stroll);
                if let Some(se) = stroll_evt {
                    activity.events.update(|pending| pending.stroll_state = Some(se));
                }
                next_stroll_x.and_then(|nx| {
                    let (x, y) = activity.perch.advance_home_stroll_x(nx)?;
                    if let Ok(mut pos_guard) = state.pet_actual_logical_pos.lock() {
                        *pos_guard = Some((x, y));
                    }
                    Some((ObservationPermit::new(&activity.revision), x, y))
                })
            }
        };
        if let Some(flight) = flight {
            events.update(|pending| pending.flight = Some(flight));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_pointer_arbiter_opens_optimizer_on_perched_click_and_ignores_input_box_overlap() {
        let mut arbiter = NativePetPointerArbiter::default();
        let t0 = Instant::now();
        let pet_pos = (440.0, 662.0);

        // 1) 鼠标悬停在贴墙星奈头部/狐耳 (rel_y = 48.0) -> 激活 HoverGuard
        assert_eq!(
            arbiter.step(
                t0,
                (440.0 + 92.0, 662.0 + 48.0),
                false,
                false,
                false,
                pet_pos,
                true,
                false,
                true,
                |_, _| true
            ),
            NativePointerAction::HoverGuard
        );

        // 2) 左键在贴墙星奈身上按下并抬起（移动 2pt <= 10pt 阈值） -> 100% 触发 OpenOptimizer
        assert_eq!(
            arbiter.step(
                t0 + Duration::from_millis(8),
                (440.0 + 92.0, 662.0 + 96.0),
                true,
                false,
                false,
                pet_pos,
                true,
                false,
                true,
                |_, _| true
            ),
            NativePointerAction::PressStarted
        );
        assert_eq!(
            arbiter.step(
                t0 + Duration::from_millis(72),
                (440.0 + 93.0, 662.0 + 97.0),
                false,
                false,
                false,
                pet_pos,
                true,
                false,
                true,
                |_, _| true
            ),
            NativePointerAction::OpenOptimizer
        );

        // 3) 点击底部输入框重叠区 (rel_y = 190.0 > 179.0) -> 完全穿透，绝不误弹优化框
        assert_eq!(
            arbiter.step(
                t0 + Duration::from_millis(200),
                (440.0 + 92.0, 662.0 + 190.0),
                true,
                false,
                false,
                pet_pos,
                true,
                false,
                true,
                |_, _| true
            ),
            NativePointerAction::None
        );
        assert_eq!(
            arbiter.step(
                t0 + Duration::from_millis(248),
                (440.0 + 92.0, 662.0 + 190.0),
                false,
                false,
                false,
                pet_pos,
                true,
                false,
                true,
                |_, _| true
            ),
            NativePointerAction::None
        );

        // 4) 按住贴墙星奈拖动超过 10pt -> 平滑转入 DragMove / DragFinished，抬起绝不误弹优化框
        assert_eq!(
            arbiter.step(
                t0 + Duration::from_millis(400),
                (440.0 + 90.0, 662.0 + 120.0),
                true,
                false,
                false,
                pet_pos,
                true,
                false,
                true,
                |_, _| true
            ),
            NativePointerAction::PressStarted
        );
        assert_eq!(
            arbiter.step(
                t0 + Duration::from_millis(432),
                (440.0 + 115.0, 662.0 + 135.0),
                true,
                false,
                false,
                pet_pos,
                true,
                false,
                true,
                |_, _| true
            ),
            NativePointerAction::DragMove(465.0, 677.0)
        );
        assert_eq!(
            arbiter.step(
                t0 + Duration::from_millis(480),
                (440.0 + 120.0, 662.0 + 140.0),
                false,
                false,
                false,
                pet_pos,
                true,
                false,
                true,
                |_, _| true
            ),
            NativePointerAction::DragFinished(470.0, 682.0)
        );

        // 5) 右键与 Option+左键 按部位精确路由 Head / Cheek / Tail，绝不干扰左键单击 OpenOptimizer
        assert_eq!(
            arbiter.step(
                t0 + Duration::from_millis(600),
                (440.0 + 92.0, 662.0 + 78.0),
                false,
                true,
                false,
                pet_pos,
                true,
                false,
                true,
                |_, _| true
            ),
            NativePointerAction::PressStarted
        );
        assert_eq!(
            arbiter.step(
                t0 + Duration::from_millis(640),
                (440.0 + 92.0, 662.0 + 78.0),
                false,
                false,
                false,
                pet_pos,
                true,
                false,
                true,
                |_, _| true
            ),
            NativePointerAction::TouchZone(PetTouchZone::Head)
        );

        // FreeDesktop 下 Option+左键点击左下方狐尾 -> TouchZone(Tail)；右键点击脸颊 -> TouchZone(Cheek)
        assert_eq!(
            arbiter.step(
                t0 + Duration::from_millis(700),
                (440.0 + 38.0, 662.0 + 148.0),
                true,
                false,
                true,
                pet_pos,
                false,
                false,
                true,
                |_, _| true
            ),
            NativePointerAction::PressStarted
        );
        assert_eq!(
            arbiter.step(
                t0 + Duration::from_millis(740),
                (440.0 + 38.0, 662.0 + 148.0),
                false,
                false,
                true,
                pet_pos,
                false,
                false,
                true,
                |_, _| true
            ),
            NativePointerAction::TouchZone(PetTouchZone::Tail)
        );

        assert_eq!(
            arbiter.step(
                t0 + Duration::from_millis(800),
                (440.0 + 102.0, 662.0 + 116.0),
                false,
                true,
                false,
                pet_pos,
                false,
                false,
                true,
                |_, _| true
            ),
            NativePointerAction::PressStarted
        );
        assert_eq!(
            arbiter.step(
                t0 + Duration::from_millis(840),
                (440.0 + 102.0, 662.0 + 116.0),
                false,
                false,
                false,
                pet_pos,
                false,
                false,
                true,
                |_, _| true
            ),
            NativePointerAction::TouchZone(PetTouchZone::Cheek)
        );
    }

    #[test]
    fn drag_velocity_and_rapid_mouse_shake_dizzy_trackers_respect_thresholds_and_cooldown() {
        let mut drag = DragVelocityTracker::default();
        let t0 = Instant::now();
        let started = drag.on_drag_move(t0, 500.0, 400.0).expect("started");
        assert_eq!(started.phase, "started");
        assert_eq!(started.vx, 0.0);

        let moving = drag
            .on_drag_move(t0 + Duration::from_millis(24), 524.0, 400.0)
            .expect("moving after >=20ms");
        assert_eq!(moving.phase, "moving");
        assert!(moving.vx > 350.0, "expected positive rightward vx, got {}", moving.vx);

        let landed = drag.on_drag_finished().expect("landed");
        assert_eq!(landed.phase, "landed");
        assert!(drag.on_drag_finished().is_none());

        // Gaze & rapid mouse-shake dizzy easter egg
        let mut gs = CursorGazeAndShakeTracker::default();
        let pet_pos = (400.0, 400.0);
        let (g0, d0) = gs.step(t0, (494.0 + 82.5, 496.0), pet_pos, false, true, false, false);
        assert!(!d0);
        let g0 = g0.expect("initial gaze");
        assert!((g0.gx - 0.5).abs() < 0.02);

        // Simulate 6 rapid horizontal sweeps across Sena within 480ms at 8ms polling
        let mut now = t0 + Duration::from_millis(50);
        let mut triggered_count = 0usize;
        let waypoints = [450.0, 540.0, 445.0, 545.0, 445.0, 545.0, 445.0];
        let mut cur_x = 576.5;
        for &target_x in &waypoints {
            for step_idx in 1..=6 {
                now += Duration::from_millis(8);
                let x = cur_x + (target_x - cur_x) * (step_idx as f64 / 6.0);
                let (_, diz) = gs.step(now, (x, 496.0), pet_pos, false, true, false, false);
                if diz {
                    triggered_count += 1;
                }
            }
            cur_x = target_x;
        }
        assert_eq!(triggered_count, 1, "rapid shake must trigger dizzy exactly once");

        // Immediate shake within 12s cooldown must NOT re-trigger
        for &target_x in &waypoints {
            now += Duration::from_millis(24);
            let (_, diz) = gs.step(now, (target_x, 496.0), pet_pos, false, true, false, false);
            assert!(!diz, "12s cooldown must suppress immediate re-trigger");
        }
    }

    #[test]
    fn counts_are_bounded_elapsed_is_observed_and_reset_keeps_the_sequence() {
        let t = Instant::now();
        let mut batch = Batch::new(t);
        batch.record(8);
        batch.record(u32::MAX);
        let first = batch.finish(t + Duration::from_millis(242), 9, true, false, true);
        assert_eq!((first.seq, first.count, first.elapsed_ms), (1, 12, 242));
        batch.record(6);
        batch.reset(t + Duration::from_secs(12));
        let off = batch.finish(t + Duration::from_secs(12), 91, true, true, false);
        assert_eq!(
            (
                off.seq,
                off.count,
                off.idle_ms,
                off.perched,
                off.target_changed
            ),
            (2, 0, 0, false, false)
        );
        let next = batch.finish(t + Duration::from_secs(13), u64::MAX, false, false, true);
        assert_eq!((next.seq, next.count, next.idle_ms), (3, 0, 86_400_000));
    }

    #[test]
    fn external_window_changes_are_reported_once_including_within_one_process() {
        let mut batch = Batch::new(Instant::now());
        assert!(!batch.observe_foreground((Some(12), Some(4))));
        batch.record(7);
        assert!(batch.observe_foreground((Some(12), Some(5))));
        assert_eq!(batch.count, 0);
        assert!(!batch.observe_foreground((Some(12), Some(5))));
        assert!(batch.observe_foreground((Some(14), Some(5))));
        assert!(batch.observe_foreground((None, None)));
        assert!(!batch.observe_foreground((None, None)));
    }

    #[test]
    fn wire_format_exposes_only_anonymous_batch_values() {
        let t = Instant::now();
        let sample = Batch::new(t).finish(t + Duration::from_millis(225), 225, true, false, true);
        assert_eq!(
            serde_json::to_value(sample).unwrap(),
            serde_json::json!({
                "seq": 1, "count": 0, "elapsedMs": 225, "idleMs": 225,
                "perched": true, "targetChanged": false, "enabled": true
            })
        );
    }

    #[test]
    fn toggling_off_flushes_counters_and_pending_feedback_before_reactivation() {
        let (mut activity, events) = CompanionActivity::new();
        activity.set_preference(true);
        assert!(!activity.sensing);
        activity.reset_sensing(true, Instant::now());
        activity.local_pulse(9);
        assert_eq!(activity.explicit_pulses, 9);
        activity.set_preference(false);
        let frame = events.take();
        assert_eq!(frame.interrupt, Some("disabled"));
        assert!(matches!(
            frame.snapshot.map(|v| v.value),
            Some(ActivitySnapshot {
                state: crate::input_sensor::BaseActivityState::Idle,
                ..
            })
        ));
        assert!(matches!(
            frame.sample.map(|v| v.sample),
            Some(CompanionSample {
                enabled: false,
                count: 0,
                ..
            })
        ));
        activity.local_pulse(12);
        assert_eq!(activity.explicit_pulses, 0);
        assert_eq!(activity.batch.count, 0);
        activity.set_preference(true);
        activity.local_pulse(12);
        assert_eq!(activity.batch.count, 0);
        assert!(!activity.sensing);
    }

    #[test]
    fn a_stalled_renderer_only_receives_the_latest_batch_and_hard_interrupt() {
        let now = Instant::now();
        let (mut activity, events) = CompanionActivity::new();
        let mut batch = Batch::new(now);
        for _ in 0..2000 {
            batch.record(3);
            let keys = batch.finish(now, 0, false, false, true);
            let strike = Some(activity.sensor.desktop_strike(keys.seq));
            events.batch(keys, strike, None, 1000);
        }
        activity.interrupt("drag");
        let quiet = batch.finish(now, 0, false, false, false);
        events.batch(quiet, None, None, 2000);
        let latest = events.take();
        assert_eq!(latest.interrupt, Some("drag"));
        assert!(latest.strike.is_none());
        let latest = latest.sample.unwrap();
        assert_eq!(latest.sample.seq, 2001);
        assert_eq!(latest.observed_at_ms, 2000);
        assert!(events.take().sample.is_none());
        let fresh = batch.finish(now, 0, false, false, true);
        assert_eq!(activity.sensor.desktop_strike(fresh.seq).seq, 2002);
    }

    #[test]
    fn perched_and_unperched_strikes_preserve_distinct_states() {
        let (mut activity, _) = CompanionActivity::new();
        activity.reset_sensing(true, Instant::now());
        activity.sensor.record_pulses(2, Instant::now());
        let desk = activity.next_strike(false);
        assert_eq!(desk.state, BaseActivityState::Typing);
        let wall = activity.next_strike(true);
        assert_eq!(wall.state, BaseActivityState::Peeking);
        assert!(wall.seq > desk.seq);
    }

    #[test]
    fn turning_off_cancels_a_foreign_probe_before_it_can_apply() {
        use std::sync::Barrier;
        let (mut activity, _) = CompanionActivity::new();
        activity.set_preference(true);
        let gate = Mutex::new(activity);
        let started = Barrier::new(2);
        let resume = Barrier::new(2);
        std::thread::scope(|scope| {
            let task = scope.spawn(|| {
                let permit = ObservationPermit::new(&gate.lock().unwrap().revision);
                permit.probe(Instant::now() + Duration::from_secs(2), || {
                    started.wait();
                    resume.wait();
                })
            });
            started.wait();
            gate.try_lock().unwrap().set_preference(false);
            resume.wait();
            assert!(task.join().unwrap().is_none());
        });
    }

    #[test]
    fn desktop_stroll_controller_stays_in_bounds_triggers_edge_peek_and_aborts_instantly() {
        let mut stroll = DesktopStrollController::default();
        let t0 = Instant::now();
        let bounds = (16.0, 420.0);

        assert_eq!(stroll.step(t0, 0.016, 120.0, bounds, true), (None, None));

        let mut now = t0 + Duration::from_secs(25);
        let (nx0, evt0) = stroll.step(now, 0.016, 30.0, bounds, true);
        assert!(nx0.is_none());
        assert_eq!(
            evt0,
            Some(PetStrollPayload {
                phase: "walking",
                dir: 1
            })
        );

        now += Duration::from_millis(100);
        let (nx1, _) = stroll.step(now, 0.10, 30.0, bounds, true);
        let x1 = nx1.expect("stroll step x");
        assert!(x1 > 30.0 && x1 <= bounds.1);

        now += Duration::from_millis(16);
        let (nx_abort, evt_abort) = stroll.step(now, 0.016, x1, bounds, false);
        assert!(nx_abort.is_none());
        assert_eq!(
            evt_abort,
            Some(PetStrollPayload {
                phase: "stopped",
                dir: 1
            })
        );

        now += Duration::from_secs(40);
        let (_, start_left) = stroll.step(now, 0.016, 110.0, (16.0, 160.0), true);
        assert!(start_left.is_some());
        let mut cur = 110.0;
        let mut saw_edge_peek = false;
        for _ in 0..80 {
            now += Duration::from_millis(50);
            let (nx, ev) = stroll.step(now, 0.05, cur, (16.0, 160.0), true);
            if let Some(x) = nx {
                assert!((16.0..=160.0).contains(&x));
                cur = x;
            }
            if ev.is_some_and(|e| e.phase == "edge_peek") {
                saw_edge_peek = true;
                break;
            }
        }
        assert!(saw_edge_peek, "reaching screen edge must trigger edge_peek");
    }

    #[test]
    fn native_pointer_arbiter_routes_star_bubble_clicks_without_opening_optimizer_or_dragging() {
        let mut arb = NativePetPointerArbiter::default();
        let t0 = Instant::now();
        let pet_pos = (400.0, 300.0);

        // Star 气泡激活（高 96px）时，点击气泡区域 (rel_x=132, rel_y=64) 必须命中 StarBubbleClick 且绝不误弹优化面板或触发拖拽
        let a1 = arb.step_with_bubbles(
            t0,
            (532.0, 364.0),
            true,
            false,
            false,
            pet_pos,
            false,
            false,
            true,
            false,
            96,
            |_, _| true,
        );
        assert_eq!(a1, NativePointerAction::PressStarted);

        let a2 = arb.step_with_bubbles(
            t0 + Duration::from_millis(24),
            (542.0, 366.0),
            true,
            false,
            false,
            pet_pos,
            false,
            false,
            true,
            false,
            96,
            |_, _| true,
        );
        assert_eq!(a2, NativePointerAction::HoverGuard);

        let a3 = arb.step_with_bubbles(
            t0 + Duration::from_millis(48),
            (542.0, 366.0),
            false,
            false,
            false,
            pet_pos,
            false,
            false,
            true,
            false,
            96,
            |_, _| true,
        );
        assert_eq!(a3, NativePointerAction::StarBubbleClick(142.0, 66.0));
    }

    #[test]
    fn native_pointer_arbiter_detects_double_right_click_dormant_toggle_and_suppresses_dormant_single_pat() {
        let mut arb = NativePetPointerArbiter::default();
        let t0 = Instant::now();
        let pet_pos = (400.0, 300.0);

        // 第 1 次右键敲击星奈躯干 (rel_x=94, rel_y=80) -> 单击触摸反馈
        let _ = arb.step_with_state(t0, (494.0, 380.0), false, true, false, pet_pos, false, false, true, false, 0, false, |_, _| true);
        let r1 = arb.step_with_state(t0 + Duration::from_millis(60), (494.0, 380.0), false, false, false, pet_pos, false, false, true, false, 0, false, |_, _| true);
        assert_eq!(r1, NativePointerAction::TouchZone(PetTouchZone::Head));

        // 180ms 后第 2 次右键敲击同一区域 -> 触发 ToggleDormantMode 进入休眠
        let _ = arb.step_with_state(t0 + Duration::from_millis(210), (496.0, 382.0), false, true, false, pet_pos, false, false, true, false, 0, false, |_, _| true);
        let r2 = arb.step_with_state(t0 + Duration::from_millis(260), (496.0, 382.0), false, false, false, pet_pos, false, false, true, false, 0, false, |_, _| true);
        assert_eq!(r2, NativePointerAction::ToggleDormantMode);

        // 休眠态下点击原躯干空白区 (rel_x=94, rel_y=130) -> 完全穿透返回 None，松开后重置按压基线
        let empty_hit = arb.step_with_state(t0 + Duration::from_millis(600), (494.0, 430.0), false, true, false, pet_pos, false, false, true, false, 0, true, |_, _| true);
        assert_eq!(empty_hit, NativePointerAction::None);
        let _ = arb.step_with_state(t0 + Duration::from_millis(640), (494.0, 430.0), false, false, false, pet_pos, false, false, true, false, 0, true, |_, _| true);

        // 休眠态下在头顶星星 (rel_x=94, rel_y=20) 单次右键不触发摸头音效，连续两次右键触发唤醒 ToggleDormantMode
        let _ = arb.step_with_state(t0 + Duration::from_millis(800), (494.0, 320.0), false, true, false, pet_pos, false, false, true, false, 0, true, |_, _| true);
        let w1 = arb.step_with_state(t0 + Duration::from_millis(850), (494.0, 320.0), false, false, false, pet_pos, false, false, true, false, 0, true, |_, _| true);
        assert_eq!(w1, NativePointerAction::HoverGuard);

        let _ = arb.step_with_state(t0 + Duration::from_millis(1010), (495.0, 321.0), false, true, false, pet_pos, false, false, true, false, 0, true, |_, _| true);
        let w2 = arb.step_with_state(t0 + Duration::from_millis(1060), (495.0, 321.0), false, false, false, pet_pos, false, false, true, false, 0, true, |_, _| true);
        assert_eq!(w2, NativePointerAction::ToggleDormantMode);
    }

    #[test]
    fn desktop_stroll_controller_shapes_ease_in_cruise_and_ease_out_steps() {
        let mut stroll = DesktopStrollController::default();
        let t0 = Instant::now();
        let bounds = (100.0, 900.0);
        // Prime initial schedule
        let _ = stroll.step(t0, 0.016, 500.0, bounds, true);
        // Trigger stroll start at t0 + 25s
        let (_, evt) = stroll.step(t0 + Duration::from_secs(25), 0.016, 500.0, bounds, true);
        assert_eq!(evt.map(|e| e.phase), Some("walking"));
        let tx = stroll.target_x.expect("stroll target set");

        // First step at 0pt traveled: ease-in pace (0.38x of 42 * 0.05 = 0.798pt)
        let (x_start, _) = stroll.step(t0 + Duration::from_secs(25), 0.05, 500.0, bounds, true);
        let dx_start = (x_start.unwrap() - 500.0).abs();

        // Mid-stroll cruise (36pt traveled, >24pt remaining): full 1.0x pace (42 * 0.05 = 2.1pt)
        let mid_x = 500.0 + (tx - 500.0).signum() * 36.0;
        let (x_mid, _) = stroll.step(t0 + Duration::from_secs(26), 0.05, mid_x, bounds, true);
        let dx_mid = (x_mid.unwrap() - mid_x).abs();

        // Near target (6pt remaining): ease-out pace (< full cruise)
        let near_x = tx - (tx - 500.0).signum() * 6.0;
        let (x_near, _) = stroll.step(t0 + Duration::from_secs(27), 0.05, near_x, bounds, true);
        let dx_near = (x_near.unwrap() - near_x).abs();

        assert!(dx_start < dx_mid * 0.55, "ease-in step ({dx_start}) must be gentler than cruise ({dx_mid})");
        assert!(dx_near < dx_mid * 0.55, "ease-out step ({dx_near}) must decelerate smoothly before stop");
    }
}
