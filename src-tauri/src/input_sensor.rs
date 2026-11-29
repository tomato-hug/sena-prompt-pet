use serde::Serialize;
use std::ffi::c_void;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// 停手防抖阈值（750ms 无按键后从桌面 Typing 平滑转入 Cooldown Wink）
const TYPING_RELEASE_DEBOUNCE_SECS: f32 = 0.75;
/// Typing 最短保持时间（800ms，避免敲单键只闪 1 帧）
const MIN_TYPING_DWELL_SECS: f32 = 0.80;
/// 进入心流热舞的持续打字时间（连续稳定输入满 18 秒）或高频输入持续时间（KPM>=95 持续 4 秒）
const DANCE_SUSTAINED_TYPING_SECS: f32 = 18.0;
const DANCE_HIGH_KPM_THRESHOLD: f32 = 95.0;
const DANCE_HIGH_KPM_HOLD_SECS: f32 = 4.0;
/// 热舞最短播放时长（5.0秒）与退出后的冷却时间（25.0秒）
const MIN_DANCE_DWELL_SECS: f32 = 5.0;
const DANCE_COOLDOWN_SECS: f32 = 25.0;
/// Cooldown Wink 缓冲收尾时长（1.45秒后回归 Idle 中枢）
const COOLDOWN_DURATION_SECS: f32 = 1.45;
/// 鼠标浏览伴读最短停留（5.0秒）与冷却时间（10.0秒）；一旦按键盘可 0ms 立即抢占
const MIN_BROWSING_DWELL_SECS: f32 = 5.0;
const BROWSING_COOLDOWN_SECS: f32 = 10.0;
/// 久置进入抱尾打盹阈值（60秒无任何键鼠活动）
const SLEEPY_IDLE_THRESHOLD_SECS: f32 = 60.0;

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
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
#[inline]
fn read_macos_keydown_counter() -> u32 {
    unsafe { CGEventSourceCounterForEventType(0, 10) }
}

#[cfg(target_os = "macos")]
fn read_macos_ambient_counters() -> (u32, u32, isize) {
    unsafe {
        let clicks = CGEventSourceCounterForEventType(0, 1)
            .wrapping_add(CGEventSourceCounterForEventType(0, 3));
        let scrolls = CGEventSourceCounterForEventType(0, 22);
        let moves = CGEventSourceCounterForEventType(0, 5);
        let browse_ops = clicks.wrapping_add(scrolls);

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
        (browse_ops, moves, pb_count)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BaseActivityState {
    Idle,
    Typing,
    Peeking,
    Dancing,
    Cooldown,
    Browsing,
    Fidget,
    Sleepy,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyStrikeEvent {
    pub hand: &'static str,
    pub seq: u32,
    pub kpm: f32,
    pub state: BaseActivityState,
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
    window_key_accum: u32,
    strike_seq: u32,
    next_left_hand: bool,

    state: BaseActivityState,
    state_entered_at: Instant,
    perching_active: bool,

    sustained_typing_secs: f32,
    high_kpm_secs: f32,
    recent_browse_ops: f32,

    last_any_activity_at: Instant,
    last_typing_at: Option<Instant>,

    dance_cooldown_until: Option<Instant>,
    browsing_cooldown_until: Option<Instant>,
    next_fidget_at: Instant,
    ignore_self_copy_until: Option<Instant>,
    rng_state: u64,

    #[cfg(target_os = "macos")]
    last_hw_keys: Option<u32>,
    #[cfg(target_os = "macos")]
    last_hw_browse: Option<u32>,
    #[cfg(target_os = "macos")]
    last_hw_moves: Option<u32>,
    #[cfg(target_os = "macos")]
    last_pb_count: Option<isize>,
}

impl SensorInner {
    fn next_jitter_secs(&mut self, min_s: f32, max_s: f32) -> f32 {
        let mut x = self.rng_state;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.rng_state = x;
        let unit = ((x & 0xFFFF) as f32) / 65535.0;
        min_s + (max_s - min_s) * unit
    }

    fn set_state(&mut self, next: BaseActivityState, now: Instant) {
        if self.state != next {
            self.state = next;
            self.state_entered_at = now;
        }
    }
}

pub struct KeystrokeSensor {
    pending_pulses: AtomicU32,
    inner: Mutex<SensorInner>,
}

impl KeystrokeSensor {
    pub fn new() -> Self {
        let now = Instant::now();
        let seed = (now.elapsed().as_nanos() as u64) ^ 0x9E37_79B9_7F4A_7C15;
        Self {
            pending_pulses: AtomicU32::new(0),
            inner: Mutex::new(SensorInner {
                ewma_kpm: 0.0,
                window_key_accum: 0,
                strike_seq: 0,
                next_left_hand: true,
                state: BaseActivityState::Idle,
                state_entered_at: now,
                perching_active: false,
                sustained_typing_secs: 0.0,
                high_kpm_secs: 0.0,
                recent_browse_ops: 0.0,
                last_any_activity_at: now,
                last_typing_at: None,
                dance_cooldown_until: None,
                browsing_cooldown_until: None,
                next_fidget_at: now + Duration::from_secs(42),
                ignore_self_copy_until: None,
                rng_state: if seed == 0 { 0xCAFE_BABE_1234_5678 } else { seed },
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
    }

    pub fn mark_self_copy(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.ignore_self_copy_until = Some(Instant::now() + Duration::from_millis(1800));
        }
    }

    /// 同步是否正趴在外部输入框/对话框上沿（翻墙扒边模式）
    pub fn set_perching_active(&self, active: bool) -> BaseActivityState {
        let now = Instant::now();
        let mut guard = self.inner.lock().unwrap();
        guard.perching_active = active;
        if active {
            if guard.state != BaseActivityState::Peeking {
                guard.set_state(BaseActivityState::Peeking, now);
            }
        } else if guard.state == BaseActivityState::Peeking {
            guard.set_state(BaseActivityState::Idle, now);
        }
        guard.state
    }

    /// 45ms 高频按键边缘检测（即时响应敲键，支持桌面全息键盘 Typing 与扒边伴写 Peeking 双模式交替挥爪）
    pub fn tick_fast_45ms(&self) -> Option<KeyStrikeEvent> {
        let mut delta_keys = self.pending_pulses.swap(0, Ordering::Relaxed);
        let mut guard = self.inner.lock().ok()?;

        #[cfg(target_os = "macos")]
        {
            let hw_keys = read_macos_keydown_counter();
            if let Some(prev_k) = guard.last_hw_keys {
                let dk = hw_keys.wrapping_sub(prev_k);
                if dk > 0 && dk < 64 {
                    delta_keys = delta_keys.saturating_add(dk);
                }
            }
            guard.last_hw_keys = Some(hw_keys);
        }

        if delta_keys == 0 {
            return None;
        }

        let now = Instant::now();
        guard.last_any_activity_at = now;
        guard.last_typing_at = Some(now);
        guard.window_key_accum = guard.window_key_accum.saturating_add(delta_keys);

        if guard.perching_active {
            guard.set_state(BaseActivityState::Peeking, now);
        } else if guard.state != BaseActivityState::Typing
            && guard.state != BaseActivityState::Dancing
        {
            if guard.state == BaseActivityState::Browsing {
                guard.browsing_cooldown_until =
                    Some(now + Duration::from_secs_f32(BROWSING_COOLDOWN_SECS));
            }
            guard.set_state(BaseActivityState::Typing, now);
        }

        guard.strike_seq = guard.strike_seq.wrapping_add(1);
        let hand = if guard.next_left_hand {
            "left"
        } else {
            "right"
        };
        guard.next_left_hand = !guard.next_left_hand;

        Some(KeyStrikeEvent {
            hand,
            seq: guard.strike_seq,
            kpm: (guard.ewma_kpm.max(30.0) * 10.0).round() / 10.0,
            state: guard.state,
        })
    }

    /// 450ms 状态机矩阵与冷却/防抖更新
    pub fn tick_state_450ms(&self) -> ActivitySnapshot {
        let now = Instant::now();
        let dt_secs = 0.45_f32;
        let mut clipboard_just_copied = false;

        let mut guard = self.inner.lock().unwrap();

        #[cfg(target_os = "macos")]
        {
            let (hw_browse, hw_moves, pb_count) = read_macos_ambient_counters();

            if let Some(prev_b) = guard.last_hw_browse {
                let db = hw_browse.wrapping_sub(prev_b);
                if db > 0 && db < 300 {
                    guard.recent_browse_ops = (guard.recent_browse_ops + (db.min(6) as f32)).min(15.0);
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
                        let is_self = guard
                            .ignore_self_copy_until
                            .map(|t| now < t)
                            .unwrap_or(false);
                        if !is_self {
                            clipboard_just_copied = true;
                        }
                    }
                }
                guard.last_pb_count = Some(pb_count);
            }
        }

        guard.recent_browse_ops = (guard.recent_browse_ops - dt_secs * 1.4).max(0.0);

        let key_pulses = guard.window_key_accum;
        guard.window_key_accum = 0;

        let instant_kpm = (key_pulses as f32) * (60.0 / dt_secs);
        let alpha = 0.30_f32;
        guard.ewma_kpm = guard.ewma_kpm * (1.0 - alpha) + instant_kpm * alpha;
        if guard.ewma_kpm < 1.5 && key_pulses == 0 {
            guard.ewma_kpm = 0.0;
        }

        let typing_idle_secs = guard
            .last_typing_at
            .map(|t| now.duration_since(t).as_secs_f32())
            .unwrap_or(999.0);
        let any_idle_secs = now.duration_since(guard.last_any_activity_at).as_secs_f32();
        let dwell_secs = now.duration_since(guard.state_entered_at).as_secs_f32();

        if typing_idle_secs < 1.2 {
            guard.sustained_typing_secs += dt_secs;
            if guard.ewma_kpm >= DANCE_HIGH_KPM_THRESHOLD {
                guard.high_kpm_secs += dt_secs;
            } else {
                guard.high_kpm_secs = (guard.high_kpm_secs - dt_secs * 0.5).max(0.0);
            }
        } else if typing_idle_secs >= 2.2 {
            guard.sustained_typing_secs = 0.0;
            guard.high_kpm_secs = 0.0;
        }

        let dance_off_cooldown = guard
            .dance_cooldown_until
            .map(|t| now >= t)
            .unwrap_or(true);
        let browse_off_cooldown = guard
            .browsing_cooldown_until
            .map(|t| now >= t)
            .unwrap_or(true);

        if guard.perching_active {
            guard.set_state(BaseActivityState::Peeking, now);
        } else {
            match guard.state {
                BaseActivityState::Peeking => {
                    guard.set_state(BaseActivityState::Idle, now);
                }

                BaseActivityState::Idle => {
                    if any_idle_secs >= SLEEPY_IDLE_THRESHOLD_SECS && dwell_secs >= 3.0 {
                        guard.set_state(BaseActivityState::Sleepy, now);
                    } else if typing_idle_secs >= 3.5
                        && dwell_secs >= 3.0
                        && browse_off_cooldown
                        && guard.recent_browse_ops >= 3.0
                    {
                        guard.set_state(BaseActivityState::Browsing, now);
                    } else if now >= guard.next_fidget_at && dwell_secs >= 4.0 && any_idle_secs >= 6.0 {
                        let jitter = guard.next_jitter_secs(35.0, 55.0);
                        guard.next_fidget_at = now + Duration::from_secs_f32(jitter);
                        guard.set_state(BaseActivityState::Fidget, now);
                    }
                }

                BaseActivityState::Typing => {
                    if dance_off_cooldown
                        && (guard.sustained_typing_secs >= DANCE_SUSTAINED_TYPING_SECS
                            || guard.high_kpm_secs >= DANCE_HIGH_KPM_HOLD_SECS)
                    {
                        guard.set_state(BaseActivityState::Dancing, now);
                    } else if typing_idle_secs >= TYPING_RELEASE_DEBOUNCE_SECS
                        && dwell_secs >= MIN_TYPING_DWELL_SECS
                    {
                        guard.set_state(BaseActivityState::Cooldown, now);
                    }
                }

                BaseActivityState::Dancing => {
                    if typing_idle_secs >= 1.0
                        && (dwell_secs >= MIN_DANCE_DWELL_SECS || typing_idle_secs >= 2.5)
                    {
                        guard.dance_cooldown_until =
                            Some(now + Duration::from_secs_f32(DANCE_COOLDOWN_SECS));
                        guard.sustained_typing_secs = 0.0;
                        guard.high_kpm_secs = 0.0;
                        guard.set_state(BaseActivityState::Cooldown, now);
                    } else if dwell_secs >= MIN_DANCE_DWELL_SECS && guard.ewma_kpm < 38.0 {
                        guard.dance_cooldown_until =
                            Some(now + Duration::from_secs_f32(DANCE_COOLDOWN_SECS));
                        guard.sustained_typing_secs = 4.0;
                        guard.high_kpm_secs = 0.0;
                        guard.set_state(BaseActivityState::Typing, now);
                    }
                }

                BaseActivityState::Cooldown => {
                    if dwell_secs >= COOLDOWN_DURATION_SECS {
                        guard.set_state(BaseActivityState::Idle, now);
                    }
                }

                BaseActivityState::Browsing => {
                    if dwell_secs >= MIN_BROWSING_DWELL_SECS && guard.recent_browse_ops < 1.0 {
                        guard.browsing_cooldown_until =
                            Some(now + Duration::from_secs_f32(BROWSING_COOLDOWN_SECS));
                        guard.set_state(BaseActivityState::Idle, now);
                    }
                }

                BaseActivityState::Fidget => {
                    if dwell_secs >= 1.1 {
                        guard.set_state(BaseActivityState::Idle, now);
                    }
                }

                BaseActivityState::Sleepy => {
                    if any_idle_secs < 1.5 {
                        guard.set_state(BaseActivityState::Idle, now);
                    }
                }
            }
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
