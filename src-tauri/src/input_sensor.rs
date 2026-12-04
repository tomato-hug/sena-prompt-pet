use serde::Serialize;
#[cfg(target_os = "macos")]
use std::ffi::c_void;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// 停手防抖阈值（750ms 无按键后从桌面 Typing 平滑转入 Cooldown Wink）
const TYPING_RELEASE_DEBOUNCE_SECS: f32 = 0.75;
/// Typing 最短保持时间（800ms，避免敲单键只闪 1 帧）
const MIN_TYPING_DWELL_SECS: f32 = 0.80;
/// 进入心流热舞的持续打字时间（连续稳定输入满 12 秒）或高频输入持续时间（KPM>=80 持续 3.2 秒）
const DANCE_SUSTAINED_TYPING_SECS: f32 = 12.0;
const DANCE_HIGH_KPM_THRESHOLD: f32 = 80.0;
const DANCE_HIGH_KPM_HOLD_SECS: f32 = 3.2;
/// 热舞最短播放时长（5.0秒）与退出后的冷却时间（25.0秒）
const MIN_DANCE_DWELL_SECS: f32 = 5.0;
const DANCE_COOLDOWN_SECS: f32 = 25.0;
/// Cooldown Wink 缓冲收尾时长（1.45秒后回归 Idle 中枢）
const COOLDOWN_DURATION_SECS: f32 = 1.45;
/// 鼠标浏览伴读最短停留（5.0秒）与冷却时间（10.0秒）；一旦按键盘可 0ms 立即抢占
const MIN_BROWSING_DWELL_SECS: f32 = 5.0;
const BROWSING_COOLDOWN_SECS: f32 = 10.0;
/// 久置进入抱杯小憩呼吸循环阈值（90秒无任何键鼠活动平滑转入捧热可可小憩，释放 18~82s 给抖耳/小动作/漫步）
const SLEEPY_IDLE_THRESHOLD_SECS: f32 = 90.0;

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGEventSourceCounterForEventType(state_id: i32, event_type: u32) -> u32;
    fn CGEventSourceFlagsState(state_id: i32) -> u64;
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
fn read_macos_keydown_counter() -> (u32, bool) {
    // kCGEventKeyDown excludes modifier-only events and key autorepeat per
    // CGEventSource.h. Query kCGEventSourceStateHIDSystemState (1) so synthetic
    // CGEventPost injections from Computer Use / UI automation agents are ignored.
    const SHORTCUT_FLAGS: u64 = (1 << 18) | (1 << 19) | (1 << 20); // Control, Option, Command
    unsafe {
        (CGEventSourceCounterForEventType(1, 10), CGEventSourceFlagsState(1) & SHORTCUT_FLAGS != 0)
    }
}

#[cfg(target_os = "macos")]
fn read_macos_pointer_counters() -> (u32, u32) {
    unsafe {
        // Button downs and scrolls from physical HID hardware (state_id = 1).
        let browse = [1, 3, 25, 22].into_iter().fold(0u32, |sum, kind|
            sum.wrapping_add(CGEventSourceCounterForEventType(1, kind)));
        // Include ordinary movement, button ups and all three drag types from physical HID.
        let motion = [5, 2, 4, 26, 6, 7, 27].into_iter().fold(0u32, |sum, kind|
            sum.wrapping_add(CGEventSourceCounterForEventType(1, kind)));
        (browse, motion)
    }
}

#[cfg(target_os = "macos")]
fn read_macos_clipboard_change_count() -> isize {
    unsafe {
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
        pb_count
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
    pub seq: u64,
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

impl ActivitySnapshot {
    pub fn inactive() -> Self {
        Self { ewma_kpm: 0.0, state: BaseActivityState::Idle, sustained_typing_secs: 0.0, idle_secs: 0.0, clipboard_just_copied: false }
    }
}

// WindowServer counters can reset, jump after a stall or wrap at u32::MAX.
// Establish a new baseline before accepting a delta. Shortcut filtering is
// deliberately approximate: a whole chord between polls has no key metadata.
fn qualifying_key_delta(previous: Option<(u32, bool)>, current: (u32, bool)) -> u32 {
    let Some((before, shortcut_was_down)) = previous else { return 0 };
    let delta = current.0.wrapping_sub(before);
    if current.1 || shortcut_was_down || delta >= 64 { 0 } else { delta }
}

struct SensorInner {
    ewma_kpm: f32,
    window_key_accum: u32,
    next_left_hand: bool,

    state: BaseActivityState,
    state_entered_at: Instant,
    perching_active: bool,

    sustained_typing_secs: f32,
    high_kpm_secs: f32,
    recent_browse_ops: f32,

    last_any_activity_at: Instant,
    last_input_at: Instant,
    last_typing_at: Option<Instant>,

    dance_cooldown_until: Option<Instant>,
    browsing_cooldown_until: Option<Instant>,
    next_fidget_at: Instant,
    ignore_self_copy_until: Option<Instant>,
    ignore_synthetic_keys_until: Option<Instant>,
    rng_state: u64,

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    last_hw_keys: Option<(u32, bool)>,
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    last_hw_browse: Option<u32>,
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    last_hw_moves: Option<u32>,
    #[cfg(any(target_os = "macos", target_os = "windows"))]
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

    fn accept_hw_keys(&self, previous: Option<(u32, bool)>, hw_keys: (u32, bool), now: Instant) -> u32 {
        if self.ignore_synthetic_keys_until.is_some_and(|until| now < until) {
            return 0;
        }
        qualifying_key_delta(previous, hw_keys)
    }
}

pub struct KeystrokeSensor {
    inner: Mutex<SensorInner>,
}

#[derive(Default)]
pub(crate) struct CounterReadings {
    keys: Option<(u32, bool)>,
    pointer: Option<(u32, u32)>,
    clipboard: Option<isize>,
}

impl CounterReadings {
    pub fn capture(input: bool, batch: bool, legacy: bool, permitted: impl Fn() -> bool) -> Self {
        #[cfg(target_os = "macos")]
        {
            Self {
                keys: (input && permitted()).then(read_macos_keydown_counter),
                pointer: (batch && permitted()).then(read_macos_pointer_counters),
                clipboard: (legacy && permitted()).then(|| crate::macos_native::with_autorelease_pool(read_macos_clipboard_change_count)),
            }
        }
        #[cfg(target_os = "windows")]
        {
            Self {
                keys: (input && permitted()).then(crate::windows_native::read_keydown_counter),
                pointer: (batch && permitted()).then(crate::windows_native::read_pointer_counters),
                clipboard: (legacy && permitted()).then(crate::windows_native::read_clipboard_sequence),
            }
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        { Self::default() }
    }
}

impl KeystrokeSensor {
    pub fn new() -> Self {
        Self::at(Instant::now())
    }

    pub fn at(now: Instant) -> Self {
        let seed = (now.elapsed().as_nanos() as u64) ^ 0x9E37_79B9_7F4A_7C15;
        Self {
            inner: Mutex::new(SensorInner {
                ewma_kpm: 0.0,
                window_key_accum: 0,
                next_left_hand: true,
                state: BaseActivityState::Idle,
                state_entered_at: now,
                perching_active: false,
                sustained_typing_secs: 0.0,
                high_kpm_secs: 0.0,
                recent_browse_ops: 0.0,
                last_any_activity_at: now,
                last_input_at: now,
                last_typing_at: None,
                dance_cooldown_until: None,
                browsing_cooldown_until: None,
                next_fidget_at: now + Duration::from_secs(26),
                ignore_self_copy_until: None,
                ignore_synthetic_keys_until: None,
                rng_state: if seed == 0 { 0xCAFE_BABE_1234_5678 } else { seed },
                #[cfg(any(target_os = "macos", target_os = "windows"))]
                last_hw_keys: None,
                #[cfg(any(target_os = "macos", target_os = "windows"))]
                last_hw_browse: None,
                #[cfg(any(target_os = "macos", target_os = "windows"))]
                last_hw_moves: None,
                #[cfg(any(target_os = "macos", target_os = "windows"))]
                last_pb_count: None,
            }),
        }
    }

    pub fn mark_self_copy(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.ignore_self_copy_until = Some(Instant::now() + Duration::from_millis(1800));
        }
    }

    /// 屏蔽本进程自身发送的合成快捷键（如 `Cmd+A` / `Cmd+C` / `Cmd+V`），
    /// 同时推进硬件按键基线计数，防止合成按键误触发打字唤醒、误弹琴音或误消退气泡。
    pub fn mark_self_synthetic_keys(&self, duration: Duration) {
        let now = Instant::now();
        if let Ok(mut guard) = self.inner.lock() {
            let until = now + duration;
            guard.ignore_synthetic_keys_until = Some(match guard.ignore_synthetic_keys_until {
                Some(prev) if prev > until => prev,
                _ => until,
            });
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

    /// Read only the cumulative count. The fast result stays in native memory.
    #[allow(dead_code)]
    pub(crate) fn has_new_key_activity(&self, raw: &CounterReadings) -> bool {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        {
            let now = Instant::now();
            raw.keys.is_some_and(|keys| {
                let g = self.inner.lock().unwrap();
                g.accept_hw_keys(g.last_hw_keys, keys, now) > 0
            })
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        { false }
    }

    pub(crate) fn tick_fast_45ms(&self, raw: &CounterReadings, now: Instant) -> u32 {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        let delta = {
            let mut guard = self.inner.lock().unwrap();
            let Some(hw_keys) = raw.keys else { return 0; };
            let prev = guard.last_hw_keys.replace(hw_keys);
            guard.accept_hw_keys(prev, hw_keys, now)
        };
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        let delta = 0;
        self.record_pulses(delta, now);
        delta
    }

    pub fn record_pulses(&self, delta_keys: u32, now: Instant) {
        if delta_keys == 0 { return; }
        let mut guard = self.inner.lock().unwrap();
        guard.last_any_activity_at = now;
        guard.last_input_at = now;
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
    }

    pub fn desktop_strike(&self, batch_seq: u64) -> KeyStrikeEvent {
        let mut guard = self.inner.lock().unwrap();
        let hand = if guard.next_left_hand {
            "left"
        } else {
            "right"
        };
        guard.next_left_hand = !guard.next_left_hand;

        KeyStrikeEvent {
            hand,
            seq: batch_seq,
            kpm: (guard.ewma_kpm.max(30.0) * 10.0).round() / 10.0,
            state: guard.state,
        }
    }

    pub(crate) fn apply_pointer(&self, raw: &CounterReadings, now: Instant) {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        {
            let mut guard = self.inner.lock().unwrap();
            let Some((hw_browse, hw_moves)) = raw.pointer else { return; };

            if let Some(prev_b) = guard.last_hw_browse {
                let db = hw_browse.wrapping_sub(prev_b);
                if db > 0 && db < 300 {
                    guard.recent_browse_ops = (guard.recent_browse_ops + (db.min(6) as f32)).min(15.0);
                    guard.last_any_activity_at = now;
                    guard.last_input_at = now;
                }
            }
            guard.last_hw_browse = Some(hw_browse);

            if let Some(prev_m) = guard.last_hw_moves {
                let dm = hw_moves.wrapping_sub(prev_m);
                if dm > 0 && dm < 5000 {
                    guard.last_any_activity_at = now;
                    guard.last_input_at = now;
                }
            }
            guard.last_hw_moves = Some(hw_moves);
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            let _ = (raw, now);
        }
    }

    pub fn idle_ms(&self, now: Instant) -> u64 {
        let last = self.inner.lock().unwrap().last_input_at;
        now.saturating_duration_since(last).as_millis().min(86_400_000) as u64
    }

    /// 450ms 状态机矩阵与冷却/防抖更新
    pub(crate) fn tick_state_450ms(&self, raw: &CounterReadings, now: Instant, dt_secs: f32) -> ActivitySnapshot {
        let mut clipboard_just_copied = false;
        let mut guard = self.inner.lock().unwrap();
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        {
            let pb_count = raw.clipboard.unwrap_or(-1);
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
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            let _ = raw;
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
        } else if typing_idle_secs >= 2.5 {
            guard.sustained_typing_secs = (guard.sustained_typing_secs - dt_secs * 1.8).max(0.0);
            guard.high_kpm_secs = (guard.high_kpm_secs - dt_secs * 1.6).max(0.0);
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
                    } else if typing_idle_secs >= 2.2
                        && dwell_secs >= 1.5
                        && browse_off_cooldown
                        && guard.recent_browse_ops >= 2.2
                    {
                        guard.set_state(BaseActivityState::Browsing, now);
                    } else if now >= guard.next_fidget_at && dwell_secs >= 4.0 && any_idle_secs >= 6.0 {
                        let jitter = guard.next_jitter_secs(26.0, 42.0);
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
                    if dwell_secs >= 1.50 {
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

#[cfg(test)]
mod activity_tests {
    use super::*;

    #[test]
    fn closed_capture_gate_returns_no_native_counters() {
        let raw = CounterReadings::capture(true, true, true, || false);
        assert!(raw.keys.is_none() && raw.pointer.is_none() && raw.clipboard.is_none());
    }

    #[test]
    fn a_new_or_discontinuous_counter_and_observed_shortcuts_contribute_zero() {
        assert_eq!(qualifying_key_delta(None, (21, false)), 0);
        assert_eq!(qualifying_key_delta(Some((21, false)), (24, false)), 3);
        assert_eq!(qualifying_key_delta(Some((21, false)), (24, true)), 0);
        assert_eq!(qualifying_key_delta(Some((21, true)), (24, false)), 0);
        assert_eq!(qualifying_key_delta(Some((21, false)), (250, false)), 0);
        assert_eq!(qualifying_key_delta(Some((250, false)), (4, false)), 0);
        assert_eq!(qualifying_key_delta(Some((u32::MAX, false)), (1, false)), 2);
    }

    #[test]
    fn keyboard_idle_uses_monotonic_time_and_never_backdates_a_session() {
        let start = Instant::now();
        let sensor = KeystrokeSensor::at(start);
        assert_eq!(sensor.idle_ms(start + Duration::from_secs(19)), 19_000);
        sensor.record_pulses(1, start + Duration::from_secs(20));
        assert_eq!(sensor.idle_ms(start + Duration::from_secs(23)), 3_000);
        assert_eq!(sensor.idle_ms(start + Duration::from_secs(200_000)), 86_400_000);
    }

    #[test]
    fn synthetic_key_suppression_advances_baseline_without_emitting_false_pulses() {
        let t0 = Instant::now();
        let sensor = KeystrokeSensor::at(t0);
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        {
            let init = CounterReadings {
                keys: Some((100, false)),
                pointer: None,
                clipboard: None,
            };
            assert_eq!(sensor.tick_fast_45ms(&init, t0), 0);

            sensor.mark_self_synthetic_keys(Duration::from_millis(450));
            {
                let mut g = sensor.inner.lock().unwrap();
                g.ignore_synthetic_keys_until = Some(t0 + Duration::from_millis(450));
            }
            let synth = CounterReadings {
                keys: Some((102, false)),
                pointer: None,
                clipboard: None,
            };
            assert_eq!(
                sensor.tick_fast_45ms(&synth, t0 + Duration::from_millis(40)),
                0
            );
            assert_eq!(sensor.idle_ms(t0 + Duration::from_millis(40)), 40);

            let after_quiet = CounterReadings {
                keys: Some((102, false)),
                pointer: None,
                clipboard: None,
            };
            assert_eq!(
                sensor.tick_fast_45ms(&after_quiet, t0 + Duration::from_millis(500)),
                0
            );
            let real_key = CounterReadings {
                keys: Some((103, false)),
                pointer: None,
                clipboard: None,
            };
            assert_eq!(
                sensor.tick_fast_45ms(&real_key, t0 + Duration::from_millis(520)),
                1
            );
        }
    }

    #[test]
    fn ambient_fidget_browsing_sustained_dance_and_90s_sleepy_all_reach_live_states() {
        let t0 = Instant::now();
        let sensor = KeystrokeSensor::at(t0);
        let empty = CounterReadings::default();

        // 1) Fidget fires cleanly at ~26s (well before 90s Sleepy) and dwells >= 1.50s so full 16f clip finishes
        let mut now = t0;
        for _ in 0..57 {
            now += Duration::from_millis(450);
            let snap = sensor.tick_state_450ms(&empty, now, 0.45);
            assert_ne!(snap.state, BaseActivityState::Sleepy);
        }
        now += Duration::from_millis(900);
        let fidget_snap = sensor.tick_state_450ms(&empty, now, 0.45);
        assert_eq!(fidget_snap.state, BaseActivityState::Fidget);

        now += Duration::from_millis(1200);
        assert_eq!(
            sensor.tick_state_450ms(&empty, now, 0.45).state,
            BaseActivityState::Fidget,
            "fidget must hold past 1.143s 16f@14fps clip duration"
        );
        now += Duration::from_millis(450);
        assert_eq!(
            sensor.tick_state_450ms(&empty, now, 0.45).state,
            BaseActivityState::Idle
        );

        // 2) Continued inactivity reaches Sleepy only after >=90s
        now = t0 + Duration::from_secs(91);
        assert_eq!(
            sensor.tick_state_450ms(&empty, now, 0.45).state,
            BaseActivityState::Sleepy
        );

        // 3) High-KPM (>=80 KPM) & sustained typing across a brief 2.0s pause reaches Dancing -> Cooldown
        sensor.record_pulses(2, now + Duration::from_millis(100));
        now += Duration::from_millis(550);
        assert_eq!(
            sensor.tick_state_450ms(&empty, now, 0.45).state,
            BaseActivityState::Typing
        );
        for step in 0..32 {
            now += Duration::from_millis(450);
            if step != 8 && step != 9 && step != 10 && step != 11 {
                sensor.record_pulses(1, now - Duration::from_millis(50));
            }
            let _ = sensor.tick_state_450ms(&empty, now, 0.45);
        }
        assert_eq!(sensor.snapshot().state, BaseActivityState::Dancing);

        now += Duration::from_secs(3);
        assert_eq!(
            sensor.tick_state_450ms(&empty, now, 0.45).state,
            BaseActivityState::Cooldown
        );
        now += Duration::from_millis(1600);
        assert_eq!(
            sensor.tick_state_450ms(&empty, now, 0.45).state,
            BaseActivityState::Idle
        );

        // 4) Pointer scroll/click reading enters Browsing cleanly
        #[cfg(target_os = "macos")]
        {
            now += Duration::from_secs(3);
            sensor.apply_pointer(
                &CounterReadings {
                    keys: None,
                    pointer: Some((10, 100)),
                    clipboard: None,
                },
                now,
            );
            now += Duration::from_millis(200);
            sensor.apply_pointer(
                &CounterReadings {
                    keys: None,
                    pointer: Some((14, 120)),
                    clipboard: None,
                },
                now,
            );
            let browse_snap = sensor.tick_state_450ms(&empty, now, 0.45);
            assert_eq!(browse_snap.state, BaseActivityState::Browsing);
        }
    }
}
