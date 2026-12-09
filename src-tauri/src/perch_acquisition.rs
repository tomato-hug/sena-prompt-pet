//! 伴读趴墙「按键获取」重探阶梯与故障路径诊断。
//!
//! 背景（见 `companion_activity::run_loop`）：主循环 8ms 一拍，批量探测 224ms 一拍且只持续 1 拍。
//! 旧实现里「按键触发的输入框获取」只在 *空闲 ≥1.2s 后的第一个按键* 上探测一次，失败即放弃；
//! 而 Electron/Chromium 在置位 `AXManualAccessibility` 后是异步建树的，首探常拿到空树或
//! `AXWebArea` 容器焦点。本模块提供：
//!
//! 1. [`KeyAcquisitionLadder`]：首个按键立即探测，随后按固定偏移重探，耗尽后指数退避，
//!    把「重试」严格限定在有界次数内，避免对无输入框的应用（游戏/终端/图片查看器）持续轮询。
//! 2. [`PerchProbeVerdict`] + 全局诊断环形缓冲：把每次有意义的探测结论归入
//!    *权限 / 识别 / 定位 / 时序 / 让位* 五类故障路径，供 `get_perch_diagnostics` 命令读取。
//!
//! 本模块不依赖任何平台 API，可在所有目标上编译与单测。

use serde::Serialize;
use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// 相对首个按键的重探偏移（ms）。0ms 与旧行为一致；70/190/420/880ms 覆盖 Chromium/Electron
/// 异步建树与 React/ProseMirror 输入框重挂载窗口（量级为经验值，需实机核对）。
pub(crate) const KEY_ACQUIRE_OFFSETS_MS: [u64; 5] = [0, 70, 190, 420, 880];
/// 一轮阶梯耗尽仍未贴上后的基础冷却；连续耗尽按 ×1 / ×2 / ×4 退避。
const KEY_ACQUIRE_BASE_COOLDOWN: Duration = Duration::from_millis(2400);
const KEY_ACQUIRE_MAX_COOLDOWN: Duration = Duration::from_millis(9600);

/// 按键获取重探阶梯（纯状态机，无 IO）。
///
/// 不变量：`origin_at.is_some()` ⇔ 阶梯运行中，且 `next_rung < KEY_ACQUIRE_OFFSETS_MS.len()`。
#[derive(Debug, Clone, Default)]
pub(crate) struct KeyAcquisitionLadder {
    origin_at: Option<Instant>,
    next_rung: usize,
    cooldown_until: Option<Instant>,
    consecutive_exhausted: u32,
}

impl KeyAcquisitionLadder {
    /// 每个输入拍调用一次。返回 `Some(rung)` 表示本拍应发起第 `rung` 次获取探测。
    ///
    /// - `key_count`：本拍物理按键增量（已剔除快捷键与合成注入）；
    /// - `perched`：本拍开始时是否已贴墙（贴上即视为成功，清空阶梯与退避）。
    pub fn poll(&mut self, now: Instant, key_count: u32, perched: bool) -> Option<usize> {
        if perched {
            *self = Self::default();
            return None;
        }
        let origin = match self.origin_at {
            Some(origin) => origin,
            None => {
                if key_count == 0 || self.cooldown_until.is_some_and(|until| now < until) {
                    return None;
                }
                self.origin_at = Some(now);
                self.next_rung = 0;
                now
            }
        };
        let offset = Duration::from_millis(*KEY_ACQUIRE_OFFSETS_MS.get(self.next_rung)?);
        if now.saturating_duration_since(origin) < offset {
            return None;
        }
        let rung = self.next_rung;
        self.next_rung += 1;
        if self.next_rung >= KEY_ACQUIRE_OFFSETS_MS.len() {
            self.origin_at = None;
            self.next_rung = 0;
            self.consecutive_exhausted = self.consecutive_exhausted.saturating_add(1);
            let factor = 1u32 << self.consecutive_exhausted.saturating_sub(1).min(2);
            self.cooldown_until =
                Some(now + (KEY_ACQUIRE_BASE_COOLDOWN * factor).min(KEY_ACQUIRE_MAX_COOLDOWN));
        }
        Some(rung)
    }

    /// 前台窗口身份变化或发生真实外部点击：清空退避，下一个按键可立即开启新一轮阶梯。
    pub fn reset_backoff(&mut self) {
        self.cooldown_until = None;
        self.consecutive_exhausted = 0;
    }

    /// `poll` 返回的档位是否为本轮最后一档（之后进入冷却）。
    pub fn is_last_rung(rung: usize) -> bool {
        rung + 1 >= KEY_ACQUIRE_OFFSETS_MS.len()
    }

    #[allow(dead_code)]
    pub fn is_running(&self) -> bool {
        self.origin_at.is_some()
    }
}

/// 单次探测的结论，按故障路径归类。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PerchProbeVerdict {
    /// 识别与定位均成功（新贴墙或跟随更新）。
    Acquired,
    /// 权限层：macOS 辅助功能未授权（或签名变化导致授权失效）。
    NotTrusted,
    /// 识别层：前台没有可用的外部窗口（全屏/最小化/系统 UI/本进程在前台）。
    NoForegroundWindow,
    /// 识别层：AX/UIA 未返回任何可编辑候选（含冷启动空树、自绘编辑器）。
    NoInputRecognized,
    /// 识别层：有候选但置信度低于门槛被丢弃。
    LowConfidence,
    /// 安全否决：密码框 / 终端宿主 / 只读控件。
    Vetoed,
    /// 焦点位于菜单、下拉框或 Popover 浮层。
    InOverlay,
    /// 定位层：输入框已识别，但无法在可见区域内求解贴靠点（贴屏幕顶部且无侧向留白 / 显示器间隙）。
    PlacementRejected,
    /// 时序层：探测耗时超出预算，结果被整体丢弃。
    DeadlineOverrun,
    /// 让位：检测到 Computer Use 等自动化合成输入，暂停获取。
    AgentYielding,
}

impl PerchProbeVerdict {
    const ALL: [Self; 10] = [
        Self::Acquired,
        Self::NotTrusted,
        Self::NoForegroundWindow,
        Self::NoInputRecognized,
        Self::LowConfidence,
        Self::Vetoed,
        Self::InOverlay,
        Self::PlacementRejected,
        Self::DeadlineOverrun,
        Self::AgentYielding,
    ];

    const fn index(self) -> usize {
        self as usize
    }

    /// 所属故障层，便于前端/日志聚合。
    pub const fn layer(self) -> &'static str {
        match self {
            Self::Acquired => "ok",
            Self::NotTrusted => "permission",
            Self::NoForegroundWindow
            | Self::NoInputRecognized
            | Self::LowConfidence
            | Self::Vetoed
            | Self::InOverlay => "recognition",
            Self::PlacementRejected => "placement",
            Self::DeadlineOverrun => "timing",
            Self::AgentYielding => "yield",
        }
    }
}

const VERDICT_COUNT: usize = PerchProbeVerdict::ALL.len();
const RECENT_CAPACITY: usize = 32;

#[derive(Debug, Clone)]
struct ProbeRecord {
    verdict: PerchProbeVerdict,
    at: Instant,
    app_name: Option<String>,
    score: Option<u8>,
    acquisition: bool,
}

struct DiagnosticsStore {
    counters: [u64; VERDICT_COUNT],
    recent: VecDeque<ProbeRecord>,
}

static DIAGNOSTICS: Mutex<DiagnosticsStore> = Mutex::new(DiagnosticsStore {
    counters: [0; VERDICT_COUNT],
    recent: VecDeque::new(),
});

/// 记录一次探测结论。`acquisition = true` 表示该探测来自未贴墙时的按键/点击获取。
/// 锁中毒时静默跳过：诊断绝不能影响主循环。
pub(crate) fn record_probe_verdict(
    verdict: PerchProbeVerdict,
    app_name: Option<&str>,
    score: Option<u8>,
    acquisition: bool,
) {
    let Ok(mut store) = DIAGNOSTICS.lock() else {
        return;
    };
    let slot = &mut store.counters[verdict.index()];
    *slot = slot.saturating_add(1);
    if store.recent.len() >= RECENT_CAPACITY {
        store.recent.pop_front();
    }
    store.recent.push_back(ProbeRecord {
        verdict,
        at: Instant::now(),
        app_name: app_name.filter(|n| !n.is_empty()).map(str::to_owned),
        score,
        acquisition,
    });
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerchVerdictCount {
    pub verdict: PerchProbeVerdict,
    pub layer: &'static str,
    pub count: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerchProbeRecordView {
    pub verdict: PerchProbeVerdict,
    pub layer: &'static str,
    pub ms_ago: u64,
    pub app_name: Option<String>,
    pub score: Option<u8>,
    pub acquisition: bool,
}

/// `get_perch_diagnostics` 的返回体：只含本地计数与最近 32 条结论，不含 PID / 窗口号 / 输入内容。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerchDiagnosticsSnapshot {
    pub counts: Vec<PerchVerdictCount>,
    pub recent: Vec<PerchProbeRecordView>,
}

pub(crate) fn diagnostics_snapshot() -> PerchDiagnosticsSnapshot {
    let now = Instant::now();
    let Ok(store) = DIAGNOSTICS.lock() else {
        return PerchDiagnosticsSnapshot {
            counts: Vec::new(),
            recent: Vec::new(),
        };
    };
    PerchDiagnosticsSnapshot {
        counts: PerchProbeVerdict::ALL
            .iter()
            .map(|&verdict| PerchVerdictCount {
                verdict,
                layer: verdict.layer(),
                count: store.counters[verdict.index()],
            })
            .collect(),
        recent: store
            .recent
            .iter()
            .rev()
            .map(|r| PerchProbeRecordView {
                verdict: r.verdict,
                layer: r.verdict.layer(),
                ms_ago: now
                    .saturating_duration_since(r.at)
                    .as_millis()
                    .min(u128::from(u64::MAX)) as u64,
                app_name: r.app_name.clone(),
                score: r.score,
                acquisition: r.acquisition,
            })
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ms(n: u64) -> Duration {
        Duration::from_millis(n)
    }

    #[test]
    fn verdict_table_indices_match_declaration_order() {
        for (i, v) in PerchProbeVerdict::ALL.iter().enumerate() {
            assert_eq!(v.index(), i);
        }
    }

    #[test]
    fn first_key_probes_immediately_then_retries_on_each_offset_once() {
        let t0 = Instant::now();
        let mut ladder = KeyAcquisitionLadder::default();
        assert_eq!(ladder.poll(t0, 0, false), None, "no key, no ladder");
        assert_eq!(ladder.poll(t0, 1, false), Some(0));
        assert!(ladder.is_running());
        // Continued typing between rungs neither restarts nor double-fires.
        assert_eq!(ladder.poll(t0 + ms(8), 2, false), None);
        assert_eq!(ladder.poll(t0 + ms(69), 1, false), None);
        assert_eq!(ladder.poll(t0 + ms(70), 0, false), Some(1));
        assert_eq!(ladder.poll(t0 + ms(78), 0, false), None);
        assert_eq!(ladder.poll(t0 + ms(190), 0, false), Some(2));
        assert_eq!(ladder.poll(t0 + ms(420), 0, false), Some(3));
        assert_eq!(ladder.poll(t0 + ms(880), 0, false), Some(4));
        assert!(!ladder.is_running());
        // Only the final rung hands off to the passive self-heal watchdog.
        assert!((0..4).all(|r| !KeyAcquisitionLadder::is_last_rung(r)));
        assert!(KeyAcquisitionLadder::is_last_rung(4));
    }

    #[test]
    fn a_stalled_loop_drains_overdue_rungs_one_per_tick() {
        let t0 = Instant::now();
        let mut ladder = KeyAcquisitionLadder::default();
        assert_eq!(ladder.poll(t0, 1, false), Some(0));
        let late = t0 + ms(500);
        assert_eq!(ladder.poll(late, 0, false), Some(1));
        assert_eq!(ladder.poll(late + ms(8), 0, false), Some(2));
        assert_eq!(ladder.poll(late + ms(16), 0, false), Some(3));
        assert_eq!(ladder.poll(late + ms(24), 0, false), None, "880ms rung not yet due");
    }

    #[test]
    fn exhausted_ladder_backs_off_exponentially_and_caps() {
        fn run_ladder(ladder: &mut KeyAcquisitionLadder, start: Instant) -> Instant {
            assert_eq!(ladder.poll(start, 1, false), Some(0));
            let mut last = start;
            for &off in &KEY_ACQUIRE_OFFSETS_MS[1..] {
                last = start + ms(off);
                assert!(ladder.poll(last, 0, false).is_some());
            }
            last
        }
        let mut t = Instant::now();
        let mut ladder = KeyAcquisitionLadder::default();
        for expected_cooldown in [2400u64, 4800, 9600, 9600] {
            let end = run_ladder(&mut ladder, t);
            assert_eq!(ladder.poll(end + ms(expected_cooldown - 1), 1, false), None);
            t = end + ms(expected_cooldown);
        }
    }

    #[test]
    fn perching_or_focus_change_clears_backoff() {
        let t0 = Instant::now();
        let mut ladder = KeyAcquisitionLadder::default();
        assert_eq!(ladder.poll(t0, 1, false), Some(0));
        for &off in &KEY_ACQUIRE_OFFSETS_MS[1..] {
            ladder.poll(t0 + ms(off), 0, false);
        }
        let after = t0 + ms(1000);
        assert_eq!(ladder.poll(after, 1, false), None, "cooling down");
        ladder.reset_backoff();
        assert_eq!(ladder.poll(after, 1, false), Some(0), "foreground change re-arms");

        // Becoming perched mid-ladder ends it and forgets any backoff.
        assert_eq!(ladder.poll(after + ms(10), 0, true), None);
        assert!(!ladder.is_running());
        assert_eq!(ladder.poll(after + ms(20), 1, false), Some(0));
    }

    #[test]
    fn diagnostics_count_and_keep_a_bounded_newest_first_tail() {
        let before = diagnostics_snapshot()
            .counts
            .iter()
            .find(|c| c.verdict == PerchProbeVerdict::PlacementRejected)
            .map(|c| c.count)
            .unwrap_or(0);
        for _ in 0..(RECENT_CAPACITY + 5) {
            record_probe_verdict(PerchProbeVerdict::PlacementRejected, Some("Notes"), Some(80), true);
        }
        record_probe_verdict(PerchProbeVerdict::Acquired, Some(""), None, false);
        let snap = diagnostics_snapshot();
        let placement = snap
            .counts
            .iter()
            .find(|c| c.verdict == PerchProbeVerdict::PlacementRejected)
            .unwrap();
        assert!(placement.count >= before + RECENT_CAPACITY as u64 + 5);
        assert_eq!(placement.layer, "placement");
        assert!(snap.recent.len() <= RECENT_CAPACITY);
        // Other tests record concurrently into the same global store, so only check invariants.
        assert!(
            snap.recent.iter().all(|r| r.app_name.as_deref() != Some("")),
            "empty names are not stored"
        );
        assert_eq!(snap.counts.len(), VERDICT_COUNT);
    }
}
