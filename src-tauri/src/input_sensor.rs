use serde::Serialize;
use std::ffi::c_void;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// 环境动作最短驻留时长（4.5秒），彻底消除高频闪烁与让人不适的快速切动作！
const MIN_AMBIENT_DWELL_SECS: f32 = 4.5;
/// 剪贴板复制提示姿态保持时长（3.6秒）
const COPIED_HOLD_SECS: f32 = 3.6;
/// 久置进入抱尾打盹的静默阈值（45秒无键鼠操作）
const SLEEPY_IDLE_THRESHOLD_SECS: f32 = 45.0;

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    // kCGEventSourceStateCombinedSessionState = 0
    // 1 = LeftMouseDown, 3 = RightMouseDown, 5 = MouseMoved, 10 = KeyDown, 22 = ScrollWheel
    fn CGEventSourceCounterForEventType(state_id: i32, event_type: u32) -> u32;
}

#[cfg(target_os = "macos")]
#[link(name = "AppKit", kind = "framework")]
extern "C" {}

#[cfg(target_os = "macos")]
#[link(name = "objc", kind = "dylib")]
extern "C" {
    fn objc_getClass(name: *const i8) -> *const c_void;
    fn sel_registerName(name: *const i8) -> *const c_void;
    fn objc_msgSend();
}

#[cfg(target_os = "macos")]
fn read_macos_counters() -> (u32, u32, u32, isize) {
    // 100% 隐私安全：仅读取系统层事件计数整数与剪贴板变更序号，绝不读取任何按键内容或剪贴板文本！
    unsafe {
        let keys = CGEventSourceCounterForEventType(0, 10);
        let clicks = CGEventSourceCounterForEventType(0, 1)
            .wrapping_add(CGEventSourceCounterForEventType(0, 3));
        let scrolls = CGEventSourceCounterForEventType(0, 22);
        let moves = CGEventSourceCounterForEventType(0, 5);
        let browse_ops = clicks.wrapping_add(scrolls);

        // 读取 NSPasteboard.generalPasteboard.changeCount 整数序号
        let mut pb_count: isize = -1;
        let cls = objc_getClass(b"NSPasteboard\0".as_ptr() as *const i8);
        if !cls.is_null() {
            let sel_general = sel_registerName(b"generalPasteboard\0".as_ptr() as *const i8);
            let msg_send_obj: unsafe extern "C" fn(*const c_void, *const c_void) -> *const c_void =
                std::mem::transmute(objc_msgSend as *const ());
            let pb = msg_send_obj(cls, sel_general);
            if !pb.is_null() {
                let sel_count = sel_registerName(b"changeCount\0".as_ptr() as *const i8);
                let msg_send_int: unsafe extern "C" fn(*const c_void, *const c_void) -> isize =
                    std::mem::transmute(objc_msgSend as *const ());
                pb_count = msg_send_int(pb, sel_count);
            }
        }

        (keys, browse_ops, moves, pb_count)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BaseActivityState {
    Idle,
    Browsing,
    Typing,
    Copied,
    Sleepy,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivitySnapshot {
    pub ewma_kpm: f32,
    pub state: BaseActivityState,
    pub sustained_typing_secs: f32,
    pub idle_secs: f32,
    pub clipboard_just_copied: bool,
}

struct SensorInner {
    ewma_kpm: f32,
    ewma_browse_opm: f32,
    state: BaseActivityState,
    state_entered_at: Instant,
    copied_until: Option<Instant>,
    ignore_self_copy_until: Option<Instant>,
    sustained_typing_secs: f32,
    last_any_activity_at: Instant,
    last_typing_at: Option<Instant>,
    #[cfg(target_os = "macos")]
    last_hw_keys: Option<u32>,
    #[cfg(target_os = "macos")]
    last_hw_browse: Option<u32>,
    #[cfg(target_os = "macos")]
    last_hw_moves: Option<u32>,
    #[cfg(target_os = "macos")]
    last_pb_count: Option<isize>,
}

/// 隐私无痕电脑操作感知器：将打字、鼠标浏览阅读、Cmd+C 复制与久置静默平滑映射为星奈伴读动作
pub struct KeystrokeSensor {
    pending_pulses: AtomicU32,
    inner: Mutex<SensorInner>,
}

impl KeystrokeSensor {
    pub fn new() -> Self {
        let now = Instant::now();
        Self {
            pending_pulses: AtomicU32::new(0),
            inner: Mutex::new(SensorInner {
                ewma_kpm: 0.0,
                ewma_browse_opm: 0.0,
                state: BaseActivityState::Idle,
                state_entered_at: now,
                copied_until: None,
                ignore_self_copy_until: None,
                sustained_typing_secs: 0.0,
                last_any_activity_at: now,
                last_typing_at: None,
                #[cfg(target_os = "macos")]
                last_hw_keys: None,
                #[cfg(target_os = "macos")]
                last_hw_browse: None,
                #[cfg(target_os = "macos")]
                last_hw_moves: None,
                #[cfg(target_os = "macos")]
                last_pb_count: None,
            }),
        }
    }

    pub fn record_pulses(&self, count: u32) {
        self.pending_pulses.fetch_add(count, Ordering::Relaxed);
        if let Ok(mut guard) = self.inner.lock() {
            let now = Instant::now();
            guard.last_any_activity_at = now;
            guard.last_typing_at = Some(now);
        }
    }

    /// 当用户在星奈面板内点击「复制提示词」时调用，避免把自己的复制结果误判为外部新复制素材
    pub fn mark_self_copy(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.ignore_self_copy_until = Some(Instant::now() + Duration::from_millis(1800));
            guard.copied_until = None;
        }
    }

    pub fn tick_800ms(&self) -> ActivitySnapshot {
        let now = Instant::now();
        let dt_secs = 0.8_f32;
        let mut key_pulses = self.pending_pulses.swap(0, Ordering::Relaxed);
        let mut browse_pulses: u32 = 0;
        let mut clipboard_just_copied = false;

        let mut guard = self.inner.lock().unwrap();

        #[cfg(target_os = "macos")]
        {
            let (hw_keys, hw_browse, hw_moves, pb_count) = read_macos_counters();

            if let Some(prev_k) = guard.last_hw_keys {
                let dk = hw_keys.wrapping_sub(prev_k);
                if dk > 0 && dk < 200 {
                    key_pulses = key_pulses.saturating_add(dk);
                }
            }
            guard.last_hw_keys = Some(hw_keys);

            if let Some(prev_b) = guard.last_hw_browse {
                let db = hw_browse.wrapping_sub(prev_b);
                if db > 0 && db < 400 {
                    browse_pulses = db.min(18);
                    guard.last_any_activity_at = now;
                }
            }
            guard.last_hw_browse = Some(hw_browse);

            if let Some(prev_m) = guard.last_hw_moves {
                let dm = hw_moves.wrapping_sub(prev_m);
                if dm > 4 && dm < 5000 {
                    guard.last_any_activity_at = now;
                }
            }
            guard.last_hw_moves = Some(hw_moves);

            if pb_count >= 0 {
                if let Some(prev_pb) = guard.last_pb_count {
                    if pb_count != prev_pb {
                        guard.last_any_activity_at = now;
                        let is_self_copy = guard
                            .ignore_self_copy_until
                            .map(|t| now < t)
                            .unwrap_or(false);
                        if !is_self_copy {
                            clipboard_just_copied = true;
                            guard.copied_until =
                                Some(now + Duration::from_secs_f32(COPIED_HOLD_SECS));
                            guard.state = BaseActivityState::Copied;
                            guard.state_entered_at = now;
                        }
                    }
                }
                guard.last_pb_count = Some(pb_count);
            }
        }

        if key_pulses > 0 {
            guard.last_any_activity_at = now;
            guard.last_typing_at = Some(now);
        }

        // 800ms 窗口平滑换算每分钟频率 (pulses * 75)
        let instant_kpm = (key_pulses as f32) * 75.0;
        let instant_bopm = (browse_pulses as f32) * 75.0;
        let alpha = 0.24_f32;

        guard.ewma_kpm = guard.ewma_kpm * (1.0 - alpha) + instant_kpm * alpha;
        if guard.ewma_kpm < 1.2 && key_pulses == 0 {
            guard.ewma_kpm = 0.0;
        }

        guard.ewma_browse_opm = guard.ewma_browse_opm * (1.0 - alpha) + instant_bopm * alpha;
        if guard.ewma_browse_opm < 1.2 && browse_pulses == 0 {
            guard.ewma_browse_opm = 0.0;
        }

        let typing_idle_secs = guard
            .last_typing_at
            .map(|t| now.duration_since(t).as_secs_f32())
            .unwrap_or(999.0);
        let any_idle_secs = now.duration_since(guard.last_any_activity_at).as_secs_f32();

        if typing_idle_secs < 2.2 && guard.ewma_kpm >= 14.0 {
            guard.sustained_typing_secs += dt_secs;
        } else if typing_idle_secs >= 4.0 {
            guard.sustained_typing_secs = 0.0;
        }

        // 1. 若处于剪贴板复制捕获提示期内，优先保持 Copied 姿态
        if let Some(until) = guard.copied_until {
            if now < until {
                return ActivitySnapshot {
                    ewma_kpm: (guard.ewma_kpm * 10.0).round() / 10.0,
                    state: BaseActivityState::Copied,
                    sustained_typing_secs: guard.sustained_typing_secs,
                    idle_secs: any_idle_secs,
                    clipboard_just_copied,
                };
            } else {
                guard.copied_until = None;
            }
        }

        // 2. 若刚刚从 Sleepy 或 Copied 唤醒，允许平滑回到活跃状态；其余环境态严格遵守 4.5s 最短驻留锁！
        let dwell_secs = now.duration_since(guard.state_entered_at).as_secs_f32();
        let desired_ambient = if any_idle_secs >= SLEEPY_IDLE_THRESHOLD_SECS {
            BaseActivityState::Sleepy
        } else if guard.ewma_kpm >= 16.0 && guard.sustained_typing_secs >= 2.0 && typing_idle_secs < 3.2 {
            BaseActivityState::Typing
        } else if guard.ewma_browse_opm >= 18.0 && typing_idle_secs >= 2.5 {
            BaseActivityState::Browsing
        } else {
            BaseActivityState::Idle
        };

        let waking_from_sleep =
            guard.state == BaseActivityState::Sleepy && any_idle_secs < 1.5;
        let leaving_copied = guard.state == BaseActivityState::Copied;

        if desired_ambient != guard.state
            && (waking_from_sleep || leaving_copied || dwell_secs >= MIN_AMBIENT_DWELL_SECS)
        {
            guard.state = desired_ambient;
            guard.state_entered_at = now;
        }

        ActivitySnapshot {
            ewma_kpm: (guard.ewma_kpm * 10.0).round() / 10.0,
            state: guard.state,
            sustained_typing_secs: guard.sustained_typing_secs,
            idle_secs: any_idle_secs,
            clipboard_just_copied,
        }
    }

    pub fn snapshot(&self) -> ActivitySnapshot {
        let guard = self.inner.lock().unwrap();
        let idle_secs = guard.last_any_activity_at.elapsed().as_secs_f32();
        ActivitySnapshot {
            ewma_kpm: (guard.ewma_kpm * 10.0).round() / 10.0,
            state: guard.state,
            sustained_typing_secs: guard.sustained_typing_secs,
            idle_secs,
            clipboard_just_copied: false,
        }
    }
}
