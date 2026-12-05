//! 原生无侵入「趴墙落点星芒微锚」（Starlight Perch Whisper Arc — Direction A）与双态自适应管线：
//! - **克制伴随与零侵入合成载体**：
//!   - 彻底告别四边全包围双彗星跑马灯，仅在星奈趴墙扶手正下方（输入框顶边外侧 `+2.5pt`、局部宽 `<= 140pt`、两端高斯羽化消隐）
//!     铺设一条 `1.0pt` 极细单色柔光垫弦，透明覆盖窗收敛至 `164pt × 20pt` 顶沿窄带，输入框内部区域像素 Alpha 污染恒为 **`0`**；
//!   - Windows：独立 `WS_POPUP` 分层透传窗口 (`WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST`)
//!     + `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` + `CreateDIBSection` 32bpp 预乘 Alpha + `UpdateLayeredWindow`；
//!   - macOS：独立无焦点穿透 `NSPanel` (`NSWindowStyleMaskNonactivatingPanel`, `ignoresMouseEvents = true`, `level = 24` 严格垫于 `pet` `level = 25` 之下)
//!     + `CGBitmapContext` / `CALayer.contents`，**零 `ScreenCaptureKit` / `CGWindowListCreateImage` 调用**，严守零「屏幕录制」权限红线。
//! - **四态生命周期与「打字绝对退让 + 稳态 0 fps 零重绘」铁律**：
//!   1. **入场确认态 (`LockOnConfirm`, `0–600ms`)**：新吸附输入框时垫弦自星奈扶手中心柔和舒展点亮（深色峰值 `0.36` / 浅色峰值 `0.26`），随后回落至常态；
//!   2. **静止待命态 (`IdleAnchor`)**：回落至深色 `0.22` / 浅色 `0.16`，提交定格帧后**锁死 `0 fps`（返回 `NoOp`）**，常驻 CPU/GPU 占用为 `0`；
//!   3. **专注输入态 (`TypingAttenuated`)**：用户敲下任意键后 **`180ms` 内快速衰减至 `0.06`（浅色约 `0.045`）极淡脚垫影**，衰减到位后在持续打字期间**锁死 `0 fps` 零重绘**，绝不与光标争抢余光；停手满 **`2.5s`** 后经 **`450ms`** 缓回待命态；
//!   4. **原位施法态 (`MagicCasting`)**：仅在用户按下 `Alt+E / ⌥E` 原位优化等待返回期间，临时唤醒 `24fps` 单色柔光扫掠作为功能性加载反馈。
//! - **背景自适应单色相双态 + 三档手动控制**：
//!   - 深色背景态：暖星金 `#F3E3B2`（微亮珠光中心 `#FFFDF7`），柔和贴边泛光 $\sigma=2.2\text{pt}$；
//!   - 浅色背景态：雾靛蓝 `#5B63B7`（微润鸢尾中心 `#7880CE`），紧致墨感压边 $\sigma=1.4\text{pt}$；
//!   - 支持「灵动微光 (`whisper`) / 极简静态 (`static`) / 关闭 (`enabled = false`)」手动档位，并自动检测系统「减弱动态效果」无感降级为静态档。

use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

const WHISPER_ARC_MAX_SPAN_PT: f32 = 140.0;
const WHISPER_ARC_MIN_SPAN_PT: f32 = 36.0;
const WHISPER_WIN_PAD_X_PT: f64 = 12.0;
const WHISPER_WIN_HEIGHT_PT: f64 = 20.0;
const WHISPER_CHORD_ABOVE_RIM_PT: f32 = 2.5;

const LOCK_ON_CONFIRM_SECS: f32 = 0.60;
const LOCK_ON_PEAK_BOOST: f32 = 0.36 / 0.22;
const TYPING_DECAY_SECS: f32 = 0.18;
const TYPING_QUIET_HOLD: Duration = Duration::from_millis(2500);
const TYPING_RECOVER_SECS: f32 = 0.45;
const EXIT_DURATION_SECS: f32 = 0.20;
const THEME_CROSSFADE_SECS: f32 = 0.42;
const THEME_SWITCH_COOLDOWN: Duration = Duration::from_millis(1500);
const HIDDEN_BUFFER_RELEASE_DELAY: Duration = Duration::from_secs(5);
const FAST_DRAG_ATTENUATION_JUMP_PT: f64 = 18.0;
const FAST_DRAG_RECOVERY_SECS: f32 = 0.095;
const MAX_HALO_SURFACE_DIM_PX: i32 = 2048;
const MAX_HALO_SURFACE_AREA_PX: usize = 2048 * 256;

fn default_true() -> bool {
    true
}

fn default_fps_cap() -> u8 {
    24
}

fn default_flow_speed() -> f32 {
    0.24
}

fn default_tube_width_pt() -> f32 {
    1.0
}

fn default_corner_radius_pt() -> f32 {
    11.0
}

fn default_dark_peak_opacity() -> f32 {
    0.22
}

fn default_light_peak_opacity() -> f32 {
    0.16
}

fn default_typing_opacity() -> f32 {
    0.06
}

fn default_luma_enter_dark() -> f32 {
    0.42
}

fn default_luma_enter_light() -> f32 {
    0.58
}

/// 输入框外框几何置信分级：保留给趴墙探测层区分精确外框与 Win32 Caret 估算框
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ContourGeometryTier {
    #[default]
    ExactCard,
    CaretEstimated,
}

/// 星光微锚动效档位（配合 `enabled: false` 组成「灵动微光 / 极简静态 / 关闭」三档）
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum HaloMotionMode {
    /// 灵动微光：含 600ms 入场舒展确认 + 稳态 0fps 微锚 + 打字 180ms 退让至 0.06 + Alt+E 施法流光
    #[default]
    Whisper,
    /// 极简静态：全程 0fps 静态单色脚垫锚，无入场舒展与流光，打字期直降至 0.06 脚垫影
    Static,
}

/// 背景明暗双态枚举
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum HaloBackdropTheme {
    #[default]
    Dark,
    Light,
}

/// 用户可选的背景双态覆盖策略
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum HaloThemeOverride {
    #[default]
    Auto,
    Dark,
    Light,
}

/// 可持久化的趴墙星光微锚配置项
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StarlightHaloConfig {
    #[serde(default)]
    pub halo_version: u8,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub motion_mode: HaloMotionMode,
    #[serde(default = "default_fps_cap")]
    pub fps_cap: u8,
    #[serde(default = "default_flow_speed")]
    pub flow_speed_cycles_per_sec: f32,
    #[serde(default = "default_tube_width_pt")]
    pub tube_width_pt: f32,
    #[serde(default = "default_corner_radius_pt")]
    pub corner_radius_pt: f32,
    #[serde(default = "default_dark_peak_opacity")]
    pub dark_peak_opacity: f32,
    #[serde(default = "default_light_peak_opacity")]
    pub light_peak_opacity: f32,
    #[serde(default = "default_typing_opacity")]
    pub typing_opacity: f32,
    #[serde(default)]
    pub theme_override: HaloThemeOverride,
    #[serde(default = "default_luma_enter_dark")]
    pub luma_enter_dark: f32,
    #[serde(default = "default_luma_enter_light")]
    pub luma_enter_light: f32,
}

impl Default for StarlightHaloConfig {
    fn default() -> Self {
        Self {
            halo_version: 2,
            enabled: true,
            motion_mode: HaloMotionMode::Whisper,
            fps_cap: default_fps_cap(),
            flow_speed_cycles_per_sec: default_flow_speed(),
            tube_width_pt: default_tube_width_pt(),
            corner_radius_pt: default_corner_radius_pt(),
            dark_peak_opacity: default_dark_peak_opacity(),
            light_peak_opacity: default_light_peak_opacity(),
            typing_opacity: default_typing_opacity(),
            theme_override: HaloThemeOverride::Auto,
            luma_enter_dark: default_luma_enter_dark(),
            luma_enter_light: default_luma_enter_light(),
        }
    }
}

impl StarlightHaloConfig {
    pub fn sanitized(mut self) -> Self {
        let is_legacy_v1 = self.halo_version < 2
            && (self.dark_peak_opacity - 0.90).abs() < 0.015
            && (self.light_peak_opacity - 0.80).abs() < 0.015;
        self.halo_version = 2;

        if is_legacy_v1 {
            self.fps_cap = default_fps_cap();
            self.tube_width_pt = default_tube_width_pt();
            self.dark_peak_opacity = default_dark_peak_opacity();
            self.light_peak_opacity = default_light_peak_opacity();
            self.typing_opacity = default_typing_opacity();
        }

        self.fps_cap = self.fps_cap.clamp(15, 60);
        self.flow_speed_cycles_per_sec = if self.flow_speed_cycles_per_sec.is_finite() {
            self.flow_speed_cycles_per_sec.clamp(0.05, 1.20)
        } else {
            default_flow_speed()
        };
        self.tube_width_pt = if self.tube_width_pt.is_finite() {
            self.tube_width_pt.clamp(0.75, 2.5)
        } else {
            default_tube_width_pt()
        };
        self.corner_radius_pt = if self.corner_radius_pt.is_finite() {
            self.corner_radius_pt.clamp(4.0, 24.0)
        } else {
            default_corner_radius_pt()
        };
        self.dark_peak_opacity = if self.dark_peak_opacity.is_finite() {
            self.dark_peak_opacity.clamp(0.08, 0.48)
        } else {
            default_dark_peak_opacity()
        };
        self.light_peak_opacity = if self.light_peak_opacity.is_finite() {
            self.light_peak_opacity.clamp(0.06, 0.38)
        } else {
            default_light_peak_opacity()
        };
        self.typing_opacity = if self.typing_opacity.is_finite() {
            self.typing_opacity.clamp(0.0, 0.16)
        } else {
            default_typing_opacity()
        };
        self.luma_enter_dark = if self.luma_enter_dark.is_finite() {
            self.luma_enter_dark.clamp(0.20, 0.48)
        } else {
            default_luma_enter_dark()
        };
        self.luma_enter_light = if self.luma_enter_light.is_finite() {
            self.luma_enter_light
                .clamp(0.52, 0.85)
                .max(self.luma_enter_dark + 0.10)
        } else {
            default_luma_enter_light().max(self.luma_enter_dark + 0.10)
        };
        self
    }
}

/// 来自 `PerchController` 的活跃输入框轮廓与星奈趴墙扶手中心快照（逻辑坐标）
#[derive(Debug, Clone, PartialEq)]
pub struct ComposerContourSnapshot {
    pub window_id: u32,
    pub pid: i32,
    pub app_name: String,
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    pub perch_grip_x: f64,
    pub host_win_logical: Option<(f64, f64, f64, f64)>,
    pub geometry_tier: ContourGeometryTier,
}

impl ComposerContourSnapshot {
    /// 与宿主窗口可见区域求交裁剪，防止输入框半滚出窗口或溢出面板边缘时微锚悬空
    pub fn clipped_logical_rect(&self) -> Option<(f64, f64, f64, f64)> {
        if !self.left.is_finite()
            || !self.top.is_finite()
            || !self.right.is_finite()
            || !self.bottom.is_finite()
        {
            return None;
        }
        let (mut l, mut t, mut r, mut b) = (self.left, self.top, self.right, self.bottom);
        if let Some((wl, wt, wr, wb)) = self.host_win_logical {
            if wl.is_finite() && wt.is_finite() && wr.is_finite() && wb.is_finite() && wr > wl && wb > wt {
                l = l.max(wl - 2.0);
                t = t.max(wt - 2.0);
                r = r.min(wr + 2.0);
                b = b.min(wb + 2.0);
            }
        }
        let w = r - l;
        let h = b - t;
        if w >= 48.0 && h >= 16.0 && w <= 4096.0 && h <= 2400.0 {
            Some((l, t, r, b))
        } else {
            None
        }
    }

    /// 计算方向 A 顶沿星芒微锚覆盖窗逻辑边界 `(win_left, win_top, win_right, win_bottom, arc_span_pt)`：
    /// 窗口底边严格止步于 `input_top` (`win_bottom == clipped_top`)，对输入框内壁像素形成 0% 零污染硬隔离。
    pub fn whisper_arc_window_logical(&self) -> Option<(f64, f64, f64, f64, f32)> {
        let (l, t, r, _b) = self.clipped_logical_rect()?;
        let box_w = r - l;
        let arc_span_pt = (box_w - 12.0).clamp(
            WHISPER_ARC_MIN_SPAN_PT as f64,
            WHISPER_ARC_MAX_SPAN_PT as f64,
        ) as f32;
        let half_span = (arc_span_pt as f64) * 0.5;
        let raw_cx = if self.perch_grip_x.is_finite() {
            self.perch_grip_x
        } else {
            (l + r) * 0.5
        };
        let min_cx = l + half_span + 4.0;
        let max_cx = r - half_span - 4.0;
        let cx = if min_cx <= max_cx {
            raw_cx.clamp(min_cx, max_cx)
        } else {
            (l + r) * 0.5
        };

        let win_l = cx - half_span - WHISPER_WIN_PAD_X_PT;
        let win_r = cx + half_span + WHISPER_WIN_PAD_X_PT;
        let win_t = t - WHISPER_WIN_HEIGHT_PT;
        let win_b = t;
        Some((win_l, win_t, win_r, win_b, arc_span_pt))
    }
}

/// sRGB 字节转线性光通道 (`0.0..=1.0`)
#[inline]
pub fn srgb_u8_to_linear(c: u8) -> f32 {
    let u = (c as f32) / 255.0;
    if u <= 0.04045 {
        u / 12.92
    } else {
        ((u + 0.055) / 1.055).powf(2.4)
    }
}

/// 计算单像素 Rec.709 相对亮度 $Y \in [0, 1]$
#[inline]
pub fn rec709_relative_luma_rgb(r: u8, g: u8, b: u8) -> f32 {
    0.2126 * srgb_u8_to_linear(r) + 0.7152 * srgb_u8_to_linear(g) + 0.0722 * srgb_u8_to_linear(b)
}

/// 对多点采样亮度取中位数，天然免疫局部代码高亮块、头像或彩色图标偏色
pub fn compute_median_rec709_luma(samples: &mut [f32]) -> Option<f32> {
    let valid_len = samples.len();
    if valid_len == 0 {
        return None;
    }
    samples.sort_by(|a, b| a.total_cmp(b));
    let mid = valid_len / 2;
    if valid_len % 2 == 1 {
        Some(samples[mid].clamp(0.0, 1.0))
    } else {
        Some(((samples[mid - 1] + samples[mid]) * 0.5).clamp(0.0, 1.0))
    }
}

/// 施密特触发器双阈值迟滞 + 1.5s 冷却 + 420ms 连续混合因子状态机
#[derive(Debug, Clone)]
pub struct BackdropAdaptationState {
    current_theme: HaloBackdropTheme,
    /// `0.0` = 纯深色背景态，`1.0` = 纯浅色背景态
    theme_mix: f32,
    last_switch_at: Option<Instant>,
    initialized: bool,
}

impl Default for BackdropAdaptationState {
    fn default() -> Self {
        Self {
            current_theme: HaloBackdropTheme::Dark,
            theme_mix: 0.0,
            last_switch_at: None,
            initialized: false,
        }
    }
}

impl BackdropAdaptationState {
    pub fn theme(&self) -> HaloBackdropTheme {
        self.current_theme
    }

    pub fn theme_mix(&self) -> f32 {
        self.theme_mix
    }

    pub fn is_interpolating(&self) -> bool {
        let target = match self.current_theme {
            HaloBackdropTheme::Dark => 0.0f32,
            HaloBackdropTheme::Light => 1.0f32,
        };
        (target - self.theme_mix).abs() > 1e-4
    }

    pub fn observe_luma(
        &mut self,
        median_luma: Option<f32>,
        cfg: &StarlightHaloConfig,
        now: Instant,
    ) -> HaloBackdropTheme {
        match cfg.theme_override {
            HaloThemeOverride::Dark => {
                self.current_theme = HaloBackdropTheme::Dark;
                if !self.initialized {
                    self.theme_mix = 0.0;
                    self.initialized = true;
                }
                return self.current_theme;
            }
            HaloThemeOverride::Light => {
                self.current_theme = HaloBackdropTheme::Light;
                if !self.initialized {
                    self.theme_mix = 1.0;
                    self.initialized = true;
                }
                return self.current_theme;
            }
            HaloThemeOverride::Auto => {}
        }

        let Some(y) = median_luma.filter(|v| v.is_finite()) else {
            return self.current_theme;
        };

        if !self.initialized {
            let mid_threshold = (cfg.luma_enter_dark + cfg.luma_enter_light) * 0.5;
            self.current_theme = if y >= mid_threshold {
                HaloBackdropTheme::Light
            } else {
                HaloBackdropTheme::Dark
            };
            self.theme_mix = match self.current_theme {
                HaloBackdropTheme::Dark => 0.0,
                HaloBackdropTheme::Light => 1.0,
            };
            self.last_switch_at = Some(now);
            self.initialized = true;
            return self.current_theme;
        }

        let cooldown_ready = self
            .last_switch_at
            .is_none_or(|prev| now.saturating_duration_since(prev) >= THEME_SWITCH_COOLDOWN);
        if !cooldown_ready {
            return self.current_theme;
        }

        let desired = match self.current_theme {
            HaloBackdropTheme::Dark if y >= cfg.luma_enter_light => Some(HaloBackdropTheme::Light),
            HaloBackdropTheme::Light if y <= cfg.luma_enter_dark => Some(HaloBackdropTheme::Dark),
            _ => None,
        };
        if let Some(next_theme) = desired {
            self.current_theme = next_theme;
            self.last_switch_at = Some(now);
        }
        self.current_theme
    }

    pub fn advance_interpolation(&mut self, dt_secs: f32) -> f32 {
        let target = match self.current_theme {
            HaloBackdropTheme::Dark => 0.0f32,
            HaloBackdropTheme::Light => 1.0f32,
        };
        let step = (dt_secs.clamp(0.0, 0.25) / THEME_CROSSFADE_SECS).clamp(0.0, 1.0);
        if (target - self.theme_mix).abs() <= step {
            self.theme_mix = target;
        } else {
            self.theme_mix += (target - self.theme_mix).signum() * step;
        }
        self.theme_mix
    }
}

/// 单色相低彩度品牌双态参数快照（暖星金 `#F3E3B2` ↔ 雾靛蓝 `#5B63B7`）
#[derive(Debug, Clone, Copy)]
pub struct EvaluatedHaloStyle {
    pub chord_rgb: [f32; 3],
    pub center_gleam_rgb: [f32; 3],
    pub glow_sigma_pt: f32,
    pub peak_opacity: f32,
    pub typing_opacity: f32,
    pub additive_bloom_boost: f32,
}

#[inline]
fn lerp_f32(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

#[inline]
fn lerp_rgb(a: [f32; 3], b: [f32; 3], t: f32) -> [f32; 3] {
    [
        lerp_f32(a[0], b[0], t),
        lerp_f32(a[1], b[1], t),
        lerp_f32(a[2], b[2], t),
    ]
}

pub fn evaluate_dual_state_style(theme_mix: f32, cfg: &StarlightHaloConfig) -> EvaluatedHaloStyle {
    let t = theme_mix.clamp(0.0, 1.0);
    // 深色背景态：暖星金 #F3E3B2 + 微润珠光中心 #FFFDF7（与星奈金瞳呼应，零霓虹高彩污染）
    let dark_chord = [243.0 / 255.0, 227.0 / 255.0, 178.0 / 255.0];
    let dark_gleam = [255.0 / 255.0, 253.0 / 255.0, 247.0 / 255.0];

    // 浅色背景态：雾靛蓝 #5B63B7 + 微润鸢尾中心 #7880CE（在纯白底上如淡墨托底，干净不脏）
    let light_chord = [91.0 / 255.0, 99.0 / 255.0, 183.0 / 255.0];
    let light_gleam = [120.0 / 255.0, 128.0 / 255.0, 206.0 / 255.0];

    let dark_peak = cfg.dark_peak_opacity.max(0.08);
    let light_ratio = (cfg.light_peak_opacity / dark_peak).clamp(0.5, 1.0);
    let dark_typing = cfg.typing_opacity.min(cfg.dark_peak_opacity);
    let light_typing = (dark_typing * light_ratio).min(cfg.light_peak_opacity);

    EvaluatedHaloStyle {
        chord_rgb: lerp_rgb(dark_chord, light_chord, t),
        center_gleam_rgb: lerp_rgb(dark_gleam, light_gleam, t),
        glow_sigma_pt: lerp_f32(2.2, 1.4, t),
        peak_opacity: lerp_f32(cfg.dark_peak_opacity, cfg.light_peak_opacity, t),
        typing_opacity: lerp_f32(dark_typing, light_typing, t),
        additive_bloom_boost: lerp_f32(1.12, 1.0, t),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HaloLifecyclePhase {
    Hidden,
    LockOnConfirm,
    IdleAnchor,
    TypingAttenuated,
    RecoveringIdle,
    MagicCasting,
    FadingOut,
}

/// 渲染帧描述（逻辑与物理无关的顶沿微锚几何+光学参数，供主线程原生合成器光栅化提交）
#[derive(Debug, Clone)]
pub struct HaloFrameDescriptor {
    pub pid: i32,
    pub app_name: String,
    pub win_logical_left: f64,
    pub win_logical_top: f64,
    pub win_logical_right: f64,
    pub win_logical_bottom: f64,
    pub arc_span_pt: f32,
    pub arc_reveal: f32,
    pub tube_width_pt: f32,
    pub phase_u: f32,
    pub cast_wave_strength: f32,
    pub master_alpha: f32,
    pub theme_mix: f32,
    pub geometry_tier: ContourGeometryTier,
    pub style: EvaluatedHaloStyle,
}

#[derive(Debug, Clone)]
pub enum HaloStepDirective {
    NoOp,
    Render(HaloFrameDescriptor),
    HideWindow,
    ReleaseSurfaceMemory,
}

pub struct HaloStepInput<'a> {
    pub now: Instant,
    pub dt_secs: f32,
    pub cfg: &'a StarlightHaloConfig,
    pub contour: Option<ComposerContourSnapshot>,
    pub companion_enabled: bool,
    pub auto_perch_enabled: bool,
    pub pet_visible: bool,
    pub pet_dormant: bool,
    pub optimizer_open: bool,
    pub fullscreen_busy: bool,
    pub vetoed_immediate: bool,
    pub occluded_by_other_window: bool,
    pub magic_cast_active: bool,
    pub os_reduced_motion: bool,
    pub recent_typing_at: Option<Instant>,
    pub sampled_backdrop_luma: Option<f32>,
}

/// 趴墙落点星芒微锚主状态机（纯确定性状态迁移，稳态与打字期严格锁定 0 fps）
pub struct StarlightHaloEngine {
    phase: HaloLifecyclePhase,
    /// 当前透明度相对 `peak_opacity` 的归一化倍率（`1.0` = 常态微锚，`<1.0` = 打字退让或淡出，`>1.0` = 入场微亮）
    alpha_ratio: f32,
    /// 入场确认期进度 `0.0..=1.0`
    lock_on_progress: f32,
    /// 垫弦横向展开比例 `0.42..=1.0`
    arc_reveal: f32,
    /// 仅在 `MagicCasting` 期间推进的流光相位 `0.0..1.0`
    flow_phase: f32,
    motion_attenuation: f32,
    backdrop: BackdropAdaptationState,
    last_arc_geom: Option<(f64, f64, f64, f64, f32, ContourGeometryTier, i32, String)>,
    last_target_key: Option<(u32, i32)>,
    steady_frame_committed: bool,
    hidden_since: Option<Instant>,
    surface_released: bool,
    last_render_at: Option<Instant>,
}

impl Default for StarlightHaloEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl StarlightHaloEngine {
    pub fn new() -> Self {
        Self {
            phase: HaloLifecyclePhase::Hidden,
            alpha_ratio: 0.0,
            lock_on_progress: 0.0,
            arc_reveal: 1.0,
            flow_phase: 0.0,
            motion_attenuation: 1.0,
            backdrop: BackdropAdaptationState::default(),
            last_arc_geom: None,
            last_target_key: None,
            steady_frame_committed: false,
            hidden_since: None,
            surface_released: true,
            last_render_at: None,
        }
    }

    pub fn phase(&self) -> HaloLifecyclePhase {
        self.phase
    }

    pub fn backdrop_theme(&self) -> HaloBackdropTheme {
        self.backdrop.theme()
    }

    pub fn theme_mix(&self) -> f32 {
        self.backdrop.theme_mix()
    }

    pub fn is_idle_hidden(&self) -> bool {
        self.phase == HaloLifecyclePhase::Hidden && self.surface_released
    }

    pub fn step(&mut self, input: HaloStepInput<'_>) -> HaloStepDirective {
        let hard_suppress = !input.cfg.enabled
            || !input.companion_enabled
            || !input.auto_perch_enabled
            || !input.pet_visible
            || input.pet_dormant
            || input.fullscreen_busy
            || input.vetoed_immediate
            || input.occluded_by_other_window;

        if hard_suppress {
            if self.phase != HaloLifecyclePhase::Hidden {
                self.phase = HaloLifecyclePhase::Hidden;
                self.alpha_ratio = 0.0;
                self.lock_on_progress = 0.0;
                self.last_arc_geom = None;
                self.last_target_key = None;
                self.steady_frame_committed = false;
                self.last_render_at = None;
                self.hidden_since = Some(input.now);
                return HaloStepDirective::HideWindow;
            }
            if !self.surface_released {
                let since = *self.hidden_since.get_or_insert(input.now);
                if input.now.saturating_duration_since(since) >= HIDDEN_BUFFER_RELEASE_DELAY {
                    self.surface_released = true;
                    return HaloStepDirective::ReleaseSurfaceMemory;
                }
            }
            return HaloStepDirective::NoOp;
        }

        let soft_suppress = input.optimizer_open;
        let resolved_arc = if soft_suppress {
            None
        } else {
            input.contour.as_ref().and_then(|c| {
                c.whisper_arc_window_logical().map(|(wl, wt, wr, wb, span)| {
                    (
                        wl,
                        wt,
                        wr,
                        wb,
                        span,
                        c.geometry_tier,
                        c.pid,
                        c.app_name.clone(),
                        (c.window_id, c.pid),
                    )
                })
            })
        };

        let dt = input.dt_secs.clamp(0.001, 0.25);
        let static_only =
            input.cfg.motion_mode == HaloMotionMode::Static || input.os_reduced_motion;
        let typing_active = input.recent_typing_at.is_some_and(|ts| {
            input.now.saturating_duration_since(ts) < TYPING_QUIET_HOLD
        });

        let mut geometry_moved = false;
        let mut target_changed = false;

        if let Some((wl, wt, wr, wb, span, tier, pid, app_name, tkey)) = resolved_arc {
            let _ = self
                .backdrop
                .observe_luma(input.sampled_backdrop_luma, input.cfg, input.now);

            if self.last_target_key != Some(tkey) {
                target_changed = true;
                self.last_target_key = Some(tkey);
            }

            if let Some((pl, pt, pr, pb, pspan, ptier, ppid, _)) = self.last_arc_geom.as_ref() {
                let jump = (wl - pl)
                    .abs()
                    .max((wt - pt).abs())
                    .max((wr - pr).abs())
                    .max((wb - pb).abs());
                if jump >= 0.45
                    || (span - *pspan).abs() >= 0.45
                    || *ptier != tier
                    || *ppid != pid
                {
                    geometry_moved = true;
                    if jump >= FAST_DRAG_ATTENUATION_JUMP_PT && !static_only {
                        self.motion_attenuation = 0.42;
                    }
                }
            } else {
                geometry_moved = true;
            }

            self.last_arc_geom = Some((wl, wt, wr, wb, span, tier, pid, app_name));
            self.hidden_since = None;
            self.surface_released = false;

            let prelim_style = evaluate_dual_state_style(self.backdrop.theme_mix(), input.cfg);
            let typing_floor_ratio = if prelim_style.peak_opacity > 1e-4 {
                (prelim_style.typing_opacity / prelim_style.peak_opacity).clamp(0.0, 1.0)
            } else {
                0.0
            };

            if input.magic_cast_active && !static_only {
                if self.phase != HaloLifecyclePhase::MagicCasting {
                    self.phase = HaloLifecyclePhase::MagicCasting;
                    self.arc_reveal = 1.0;
                    self.steady_frame_committed = false;
                }
            } else if typing_active {
                if self.phase != HaloLifecyclePhase::TypingAttenuated {
                    if self.phase == HaloLifecyclePhase::Hidden {
                        self.alpha_ratio = typing_floor_ratio;
                    }
                    self.phase = HaloLifecyclePhase::TypingAttenuated;
                    self.arc_reveal = 1.0;
                    self.steady_frame_committed = false;
                }
            } else {
                match self.phase {
                    HaloLifecyclePhase::Hidden | HaloLifecyclePhase::FadingOut => {
                        if static_only {
                            self.phase = HaloLifecyclePhase::IdleAnchor;
                            self.alpha_ratio = 1.0;
                            self.arc_reveal = 1.0;
                            self.steady_frame_committed = false;
                        } else {
                            self.phase = HaloLifecyclePhase::LockOnConfirm;
                            self.lock_on_progress = 0.0;
                            self.alpha_ratio = 0.25;
                            self.arc_reveal = 0.42;
                            self.steady_frame_committed = false;
                        }
                    }
                    HaloLifecyclePhase::IdleAnchor if target_changed && !static_only => {
                        self.phase = HaloLifecyclePhase::LockOnConfirm;
                        self.lock_on_progress = 0.0;
                        self.arc_reveal = 0.56;
                        self.steady_frame_committed = false;
                    }
                    HaloLifecyclePhase::TypingAttenuated => {
                        if static_only {
                            self.phase = HaloLifecyclePhase::IdleAnchor;
                            self.alpha_ratio = 1.0;
                            self.steady_frame_committed = false;
                        } else {
                            self.phase = HaloLifecyclePhase::RecoveringIdle;
                            self.steady_frame_committed = false;
                        }
                    }
                    HaloLifecyclePhase::MagicCasting => {
                        self.phase = HaloLifecyclePhase::IdleAnchor;
                        self.alpha_ratio = 1.0;
                        self.steady_frame_committed = false;
                    }
                    _ => {}
                }
            }
        } else {
            match self.phase {
                HaloLifecyclePhase::Hidden => {
                    if !self.surface_released {
                        let since = *self.hidden_since.get_or_insert(input.now);
                        if input.now.saturating_duration_since(since) >= HIDDEN_BUFFER_RELEASE_DELAY
                        {
                            self.surface_released = true;
                            return HaloStepDirective::ReleaseSurfaceMemory;
                        }
                    }
                    return HaloStepDirective::NoOp;
                }
                HaloLifecyclePhase::FadingOut => {}
                _ => {
                    if static_only {
                        self.phase = HaloLifecyclePhase::Hidden;
                        self.alpha_ratio = 0.0;
                        self.last_arc_geom = None;
                        self.last_target_key = None;
                        self.steady_frame_committed = false;
                        self.last_render_at = None;
                        self.hidden_since = Some(input.now);
                        return HaloStepDirective::HideWindow;
                    }
                    self.phase = HaloLifecyclePhase::FadingOut;
                    self.steady_frame_committed = false;
                }
            }
        }

        let was_theme_interpolating = self.backdrop.is_interpolating();
        let theme_mix = self.backdrop.advance_interpolation(dt);
        let style = evaluate_dual_state_style(theme_mix, input.cfg);
        let typing_floor_ratio = if style.peak_opacity > 1e-4 {
            (style.typing_opacity / style.peak_opacity).clamp(0.0, 1.0)
        } else {
            0.0
        };

        let mut motion_recovering = false;
        if self.motion_attenuation < 1.0 {
            self.motion_attenuation =
                (self.motion_attenuation + dt / FAST_DRAG_RECOVERY_SECS).min(1.0);
            motion_recovering = true;
        }

        let mut phase_animating = false;
        let mut cast_wave_strength = 0.0f32;

        match self.phase {
            HaloLifecyclePhase::LockOnConfirm => {
                phase_animating = true;
                self.lock_on_progress = (self.lock_on_progress + dt / LOCK_ON_CONFIRM_SECS).min(1.0);
                let p = self.lock_on_progress;
                // 横向垫弦在 0..380ms 内由扶手中心舒展至 100%
                let rev_t = (p / 0.64).clamp(0.0, 1.0);
                let ease_rev = 1.0 - (1.0 - rev_t).powi(3);
                self.arc_reveal = 0.42 + 0.58 * ease_rev;

                // 亮度在 0..200ms 轻升至微锚确认峰值 (1.63x -> 0.36/0.26)，随后柔和回落至 1.0 (0.22/0.16)
                if p < 0.32 {
                    let up = (p / 0.32).clamp(0.0, 1.0);
                    let ease_up = 1.0 - (1.0 - up).powi(2);
                    self.alpha_ratio = 0.25 + (LOCK_ON_PEAK_BOOST - 0.25) * ease_up;
                } else {
                    let down = ((p - 0.32) / 0.68).clamp(0.0, 1.0);
                    let smooth_down = down * down * (3.0 - 2.0 * down);
                    self.alpha_ratio = LOCK_ON_PEAK_BOOST + (1.0 - LOCK_ON_PEAK_BOOST) * smooth_down;
                }

                if self.lock_on_progress >= 0.999 {
                    self.phase = HaloLifecyclePhase::IdleAnchor;
                    self.alpha_ratio = 1.0;
                    self.arc_reveal = 1.0;
                    self.steady_frame_committed = false;
                    phase_animating = false;
                }
            }
            HaloLifecyclePhase::IdleAnchor => {
                self.alpha_ratio = 1.0;
                self.arc_reveal = 1.0;
            }
            HaloLifecyclePhase::TypingAttenuated => {
                self.arc_reveal = 1.0;
                if static_only {
                    self.alpha_ratio = typing_floor_ratio;
                } else if (self.alpha_ratio - typing_floor_ratio).abs() > 0.004 {
                    phase_animating = true;
                    let step = dt / TYPING_DECAY_SECS;
                    if self.alpha_ratio > typing_floor_ratio {
                        self.alpha_ratio = (self.alpha_ratio - step).max(typing_floor_ratio);
                    } else {
                        self.alpha_ratio = (self.alpha_ratio + step).min(typing_floor_ratio);
                    }
                    if (self.alpha_ratio - typing_floor_ratio).abs() <= 0.004 {
                        self.alpha_ratio = typing_floor_ratio;
                        phase_animating = false;
                        self.steady_frame_committed = false;
                    }
                } else {
                    self.alpha_ratio = typing_floor_ratio;
                }
            }
            HaloLifecyclePhase::RecoveringIdle => {
                self.arc_reveal = 1.0;
                phase_animating = true;
                let step = (1.0 - typing_floor_ratio).max(0.1) * (dt / TYPING_RECOVER_SECS);
                self.alpha_ratio = (self.alpha_ratio + step).min(1.0);
                if self.alpha_ratio >= 0.996 {
                    self.alpha_ratio = 1.0;
                    self.phase = HaloLifecyclePhase::IdleAnchor;
                    phase_animating = false;
                    self.steady_frame_committed = false;
                }
            }
            HaloLifecyclePhase::MagicCasting => {
                phase_animating = true;
                self.arc_reveal = 1.0;
                self.alpha_ratio = 1.28;
                cast_wave_strength = 1.0;
                self.flow_phase =
                    (self.flow_phase + dt * input.cfg.flow_speed_cycles_per_sec * 2.6).rem_euclid(1.0);
            }
            HaloLifecyclePhase::FadingOut => {
                phase_animating = true;
                self.alpha_ratio = (self.alpha_ratio - dt / EXIT_DURATION_SECS).max(0.0);
                if self.alpha_ratio <= 0.006 {
                    self.alpha_ratio = 0.0;
                    self.phase = HaloLifecyclePhase::Hidden;
                    self.last_arc_geom = None;
                    self.last_target_key = None;
                    self.steady_frame_committed = false;
                    self.last_render_at = None;
                    self.hidden_since = Some(input.now);
                    return HaloStepDirective::HideWindow;
                }
            }
            HaloLifecyclePhase::Hidden => return HaloStepDirective::NoOp,
        }

        let is_steady_phase = !phase_animating
            && !was_theme_interpolating
            && !self.backdrop.is_interpolating()
            && !motion_recovering;

        // 稳态与持续打字期 0 fps 铁律：一旦静态帧已提交且无几何位移/主题过渡，立即返回 NoOp！
        if is_steady_phase && !geometry_moved && self.steady_frame_committed {
            return HaloStepDirective::NoOp;
        }

        // 过渡动画期按 fpsCap（默认 24fps）节流；几何位移或静态收敛终帧不受节流阻塞，确保 0 滞后跟窗与精确落锁
        if !is_steady_phase && !geometry_moved {
            let target_fps = input.cfg.fps_cap.clamp(15, 60);
            let min_frame_gap = Duration::from_secs_f32(1.0 / (target_fps as f32));
            let frame_due = self
                .last_render_at
                .is_none_or(|prev| input.now.saturating_duration_since(prev) >= min_frame_gap);
            if !frame_due {
                return HaloStepDirective::NoOp;
            }
        }

        let Some((wl, wt, wr, wb, span, tier, pid, ref app_name)) = self.last_arc_geom else {
            return HaloStepDirective::HideWindow;
        };

        self.last_render_at = Some(input.now);
        if is_steady_phase {
            self.steady_frame_committed = true;
        }

        let master_alpha =
            (self.alpha_ratio * style.peak_opacity * self.motion_attenuation).clamp(0.0, 0.65);

        HaloStepDirective::Render(HaloFrameDescriptor {
            pid,
            app_name: app_name.clone(),
            win_logical_left: wl,
            win_logical_top: wt,
            win_logical_right: wr,
            win_logical_bottom: wb,
            arc_span_pt: span,
            arc_reveal: self.arc_reveal,
            tube_width_pt: input.cfg.tube_width_pt,
            phase_u: self.flow_phase,
            cast_wave_strength,
            master_alpha,
            theme_mix,
            geometry_tier: tier,
            style,
        })
    }
}

/// 将方向 A「趴墙落点星芒微锚」光栅化为预乘 `BGRA8` 顶沿窄带像素缓冲：
/// - 覆盖窗底边即输入框外顶沿 (`y = height_px` 对应 `input_top`)，弦心位于 `input_top - 2.5pt`；
/// - 两端采用高斯平滑羽化消隐，输入框内部像素 Alpha 恒为 `0`，单帧仅 `~164x20pt`，光栅化耗时 `< 0.03ms`。
pub fn rasterize_halo_frame_bgra(
    desc: &HaloFrameDescriptor,
    scale: f32,
    width_px: usize,
    height_px: usize,
    buf: &mut [u8],
) {
    let needed = width_px.saturating_mul(height_px).saturating_mul(4);
    if width_px < 8 || height_px < 6 || buf.len() < needed {
        return;
    }
    buf[..needed].fill(0);
    if desc.master_alpha <= 0.002 {
        return;
    }

    let s = scale.clamp(1.0, 4.0);
    let cx = (width_px as f32) * 0.5;
    let active_span_px = (desc.arc_span_pt * desc.arc_reveal.clamp(0.2, 1.0) * s).max(12.0);
    let half_span_px = (active_span_px * 0.5).min((width_px as f32) * 0.5 - 2.0).max(6.0);

    // 弦心严格位于窗口底边（即 input_top）上方 2.5pt 处
    let chord_y = ((height_px as f32) - WHISPER_CHORD_ABOVE_RIM_PT * s).clamp(2.0, (height_px as f32) - 1.5);
    let half_tube = (desc.tube_width_pt * 0.5 * s).max(0.5);
    let sigma = (desc.style.glow_sigma_pt * s).max(0.9);
    let inv_two_sigma2 = 1.0 / (2.0 * sigma * sigma);
    let reach_y = (sigma * 2.8 + half_tube + 1.5).min(height_px as f32);

    let y_start = ((chord_y - reach_y).floor().max(0.0)) as usize;
    // 最底 1px 紧邻 input_top 边界留出柔和收边保护带，杜绝压住宿主原生 1px 描边
    let y_end = ((chord_y + reach_y).ceil() as usize).min(height_px.saturating_sub(1));
    let x_start = ((cx - half_span_px - 2.0).floor().max(0.0)) as usize;
    let x_end = ((cx + half_span_px + 2.0).ceil() as usize).min(width_px);

    let wave_center = (desc.phase_u * 1.4 - 0.2).clamp(-0.2, 1.2);

    for py in y_start..y_end {
        let fy = py as f32 + 0.5;
        let dy = (fy - chord_y).abs();
        if dy > reach_y {
            continue;
        }
        // 越靠近窗口底边 (input_top) 额外施加平滑收口，绝不向下渗入输入框
        let dist_to_input_rim = ((height_px as f32) - fy).max(0.0);
        let rim_guard = (dist_to_input_rim / (1.35 * s)).clamp(0.0, 1.0);
        if rim_guard <= 0.005 {
            continue;
        }

        let core_band = (1.0 - ((dy - half_tube) / (0.95 * s)).clamp(0.0, 1.0)).powi(2);
        let excess_y = (dy - half_tube * 0.4).max(0.0);
        let soft_glow = (-excess_y * excess_y * inv_two_sigma2).exp();
        let vertical_profile = (core_band * 0.74 + soft_glow * 0.36).min(1.0) * rim_guard;
        if vertical_profile <= 0.003 {
            continue;
        }

        for px in x_start..x_end {
            let fx = (px as f32 + 0.5) - cx;
            let norm_abs = (fx.abs() / half_span_px).clamp(0.0, 1.2);
            if norm_abs >= 1.0 {
                continue;
            }
            // 两端高斯-余弦平滑羽化消隐：中央星奈扶手落点最温润，向两侧自然融化为零
            let cos_bell = ((1.0 - norm_abs) * std::f32::consts::FRAC_PI_2).sin();
            let gauss_taper = (-2.35 * norm_abs * norm_abs).exp();
            let horiz_envelope = (0.55 * cos_bell + 0.45 * gauss_taper) * cos_bell.sqrt();

            // 原位施法态 (Alt+E) 单色柔光脉冲，常态与打字态 cast_wave_strength == 0.0
            let u01 = ((fx / half_span_px) * 0.5 + 0.5).clamp(0.0, 1.0);
            let wave_dx = (u01 - wave_center) / 0.22;
            let cast_pulse = if desc.cast_wave_strength > 0.001 {
                desc.cast_wave_strength * (-wave_dx * wave_dx).exp()
            } else {
                0.0
            };

            let raw_alpha = vertical_profile
                * horiz_envelope
                * (1.0 + 0.42 * cast_pulse)
                * desc.master_alpha;
            let alpha = raw_alpha.clamp(0.0, 1.0);
            if alpha <= 0.002 {
                continue;
            }

            let center_focus = ((1.0 - norm_abs).powi(2) * core_band + 0.65 * cast_pulse).clamp(0.0, 1.0);
            let rgb = lerp_rgb(
                desc.style.chord_rgb,
                desc.style.center_gleam_rgb,
                center_focus * 0.55,
            );

            let boost = 1.0 + (desc.style.additive_bloom_boost - 1.0) * core_band;
            let premul_r = (rgb[0] * alpha * boost).min(alpha);
            let premul_g = (rgb[1] * alpha * boost).min(alpha);
            let premul_b = (rgb[2] * alpha * boost).min(alpha);

            let idx = (py * width_px + px) * 4;
            buf[idx] = (premul_b * 255.0 + 0.5) as u8;
            buf[idx + 1] = (premul_g * 255.0 + 0.5) as u8;
            buf[idx + 2] = (premul_r * 255.0 + 0.5) as u8;
            buf[idx + 3] = (alpha * 255.0 + 0.5) as u8;
        }
    }
}

// ===========================================================================
// 平台原生零侵入透明合成层实现（Windows Layered Window / macOS NSPanel + CALayer）
// ===========================================================================

#[cfg(target_os = "windows")]
mod platform_compositor {
    use super::*;
    use std::cell::RefCell;
    use std::sync::Once;
    use windows::core::w;
    use windows::Win32::Foundation::{
        COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, POINT, SIZE, WPARAM,
    };
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_TRANSITIONS_FORCEDISABLED,
    };
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, CreateDIBSection, DeleteDC,
        DeleteObject, GetDC, GetDIBits, ReleaseDC, SelectObject, AC_SRC_ALPHA, AC_SRC_OVER,
        BITMAPINFO, BITMAPINFOHEADER, BI_RGB, BLENDFUNCTION, DIB_RGB_COLORS, HBITMAP, HDC,
        SRCCOPY,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, RegisterClassW, SetWindowDisplayAffinity,
        SetWindowPos, ShowWindow, SystemParametersInfoW, UpdateLayeredWindow, HWND_TOPMOST,
        SPI_GETCLIENTAREAANIMATION, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SW_HIDE,
        SW_SHOWNOACTIVATE, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, ULW_ALPHA, WDA_EXCLUDEFROMCAPTURE,
        WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
        WS_EX_TRANSPARENT, WS_POPUP,
    };

    const DWM_COLOR_NONE: u32 = 0xFFFF_FFFE;

    struct WinHaloSurface {
        hwnd: HWND,
        mem_dc: HDC,
        dib_bmp: HBITMAP,
        old_bmp: windows::Win32::Graphics::Gdi::HGDIOBJ,
        dib_bits: *mut u8,
        dib_w: i32,
        dib_h: i32,
        visible: bool,
    }

    impl Drop for WinHaloSurface {
        fn drop(&mut self) {
            unsafe {
                self.release_dib();
                if !self.mem_dc.is_invalid() {
                    let _ = DeleteDC(self.mem_dc);
                }
                if !self.hwnd.0.is_null() {
                    let _ = DestroyWindow(self.hwnd);
                }
            }
        }
    }

    impl WinHaloSurface {
        unsafe fn release_dib(&mut self) {
            if !self.dib_bmp.is_invalid() {
                if !self.mem_dc.is_invalid() && !self.old_bmp.is_invalid() {
                    let _ = SelectObject(self.mem_dc, self.old_bmp);
                }
                let _ = DeleteObject(self.dib_bmp.into());
                self.dib_bmp = HBITMAP::default();
                self.old_bmp = Default::default();
                self.dib_bits = std::ptr::null_mut();
                self.dib_w = 0;
                self.dib_h = 0;
            }
        }

        unsafe fn ensure_dib(&mut self, w: i32, h: i32) -> bool {
            if !self.dib_bits.is_null() && self.dib_w == w && self.dib_h == h {
                return true;
            }
            self.release_dib();
            if self.mem_dc.is_invalid() {
                let screen_dc = GetDC(None);
                self.mem_dc = CreateCompatibleDC(Some(screen_dc));
                let _ = ReleaseDC(None, screen_dc);
                if self.mem_dc.is_invalid() {
                    return false;
                }
            }
            let bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -h,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits_ptr: *mut core::ffi::c_void = std::ptr::null_mut();
            let Ok(hbmp) = CreateDIBSection(
                Some(self.mem_dc),
                &bmi,
                DIB_RGB_COLORS,
                &mut bits_ptr,
                None,
                0,
            ) else {
                return false;
            };
            if hbmp.is_invalid() || bits_ptr.is_null() {
                if !hbmp.is_invalid() {
                    let _ = DeleteObject(hbmp.into());
                }
                return false;
            }
            self.old_bmp = SelectObject(self.mem_dc, hbmp.into());
            self.dib_bmp = hbmp;
            self.dib_bits = bits_ptr as *mut u8;
            self.dib_w = w;
            self.dib_h = h;
            true
        }
    }

    thread_local! {
        static WIN_HALO_SURFACE: RefCell<Option<WinHaloSurface>> = const { RefCell::new(None) };
    }

    unsafe extern "system" fn halo_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    unsafe fn ensure_halo_window_created() -> Option<WinHaloSurface> {
        static REGISTER_ONCE: Once = Once::new();
        let hinst: HINSTANCE = GetModuleHandleW(None)
            .map(|m| HINSTANCE(m.0))
            .unwrap_or_default();
        let cls_name = w!("SenaStarlightHaloClass");
        REGISTER_ONCE.call_once(|| {
            let wc = WNDCLASSW {
                lpfnWndProc: Some(halo_wnd_proc),
                hInstance: hinst,
                lpszClassName: cls_name,
                ..Default::default()
            };
            let _ = RegisterClassW(&wc);
        });

        let ex_style = WS_EX_LAYERED
            | WS_EX_TRANSPARENT
            | WS_EX_NOACTIVATE
            | WS_EX_TOOLWINDOW
            | WS_EX_TOPMOST;
        let hwnd = CreateWindowExW(
            ex_style,
            cls_name,
            w!("SenaStarlightHalo"),
            WS_POPUP,
            0,
            0,
            16,
            16,
            None,
            None,
            Some(hinst),
            None,
        )
        .ok()?;
        if hwnd.0.is_null() {
            return None;
        }

        let _ = SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE);
        let disable_transitions: u32 = 1;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_TRANSITIONS_FORCEDISABLED,
            (&disable_transitions as *const _) as *const core::ffi::c_void,
            std::mem::size_of_val(&disable_transitions) as u32,
        );
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            (&DWM_COLOR_NONE as *const _) as *const core::ffi::c_void,
            std::mem::size_of_val(&DWM_COLOR_NONE) as u32,
        );

        let screen_dc = GetDC(None);
        let mem_dc = CreateCompatibleDC(Some(screen_dc));
        let _ = ReleaseDC(None, screen_dc);

        Some(WinHaloSurface {
            hwnd,
            mem_dc,
            dib_bmp: HBITMAP::default(),
            old_bmp: Default::default(),
            dib_bits: std::ptr::null_mut(),
            dib_w: 0,
            dib_h: 0,
            visible: false,
        })
    }

    pub fn present_halo_frame_on_main_thread(app: &tauri::AppHandle, desc: &HaloFrameDescriptor) {
        use tauri::Manager;
        let (px_l, px_t) = crate::windows_native::logical_to_phys_global(
            desc.win_logical_left,
            desc.win_logical_top,
        );
        let (px_r, px_b) = crate::windows_native::logical_to_phys_global(
            desc.win_logical_right,
            desc.win_logical_bottom,
        );
        let metrics =
            crate::windows_native::monitor_metrics_at_phys((px_l + px_r) / 2, (px_t + px_b) / 2);
        let scale = metrics.scale.clamp(1.0, 4.0) as f32;

        let win_x = px_l;
        let win_y = px_t;
        let win_w = px_r - px_l;
        let win_h = px_b - px_t;
        if win_w < 24
            || win_h < 8
            || win_w > MAX_HALO_SURFACE_DIM_PX
            || win_h > MAX_HALO_SURFACE_DIM_PX
            || (win_w as usize).saturating_mul(win_h as usize) > MAX_HALO_SURFACE_AREA_PX
        {
            hide_halo_on_main_thread();
            return;
        }

        let pet_hwnd_opt: Option<HWND> = app
            .get_webview_window("pet")
            .and_then(|w| w.hwnd().ok())
            .map(|h| HWND(h.0));

        WIN_HALO_SURFACE.with(|cell| unsafe {
            let mut opt = cell.borrow_mut();
            if opt.is_none() {
                *opt = ensure_halo_window_created();
            }
            let Some(surf) = opt.as_mut() else {
                return;
            };
            if !surf.ensure_dib(win_w, win_h) {
                return;
            }
            let byte_len = (win_w as usize) * (win_h as usize) * 4;
            let pixel_slice = std::slice::from_raw_parts_mut(surf.dib_bits, byte_len);
            rasterize_halo_frame_bgra(desc, scale, win_w as usize, win_h as usize, pixel_slice);

            let dst_pt = POINT { x: win_x, y: win_y };
            let wnd_sz = SIZE {
                cx: win_w,
                cy: win_h,
            };
            let src_pt = POINT { x: 0, y: 0 };
            let blend = BLENDFUNCTION {
                BlendOp: AC_SRC_OVER as u8,
                BlendFlags: 0,
                SourceConstantAlpha: 255,
                AlphaFormat: AC_SRC_ALPHA as u8,
            };
            let screen_dc = GetDC(None);
            let _ = UpdateLayeredWindow(
                surf.hwnd,
                Some(screen_dc),
                Some(&dst_pt),
                Some(&wnd_sz),
                Some(surf.mem_dc),
                Some(&src_pt),
                COLORREF(0),
                Some(&blend),
                ULW_ALPHA,
            );
            let _ = ReleaseDC(None, screen_dc);

            if !surf.visible {
                let _ = ShowWindow(surf.hwnd, SW_SHOWNOACTIVATE);
                surf.visible = true;
            }

            let insert_after = pet_hwnd_opt
                .filter(|h| !h.0.is_null())
                .unwrap_or(HWND_TOPMOST);
            let _ = SetWindowPos(
                surf.hwnd,
                Some(insert_after),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        });
    }

    pub fn hide_halo_on_main_thread() {
        WIN_HALO_SURFACE.with(|cell| unsafe {
            if let Some(surf) = cell.borrow_mut().as_mut() {
                if surf.visible {
                    let _ = ShowWindow(surf.hwnd, SW_HIDE);
                    surf.visible = false;
                }
            }
        });
    }

    pub fn release_halo_memory_on_main_thread() {
        WIN_HALO_SURFACE.with(|cell| unsafe {
            if let Some(surf) = cell.borrow_mut().as_mut() {
                if surf.visible {
                    let _ = ShowWindow(surf.hwnd, SW_HIDE);
                    surf.visible = false;
                }
                surf.release_dib();
            }
        });
    }

    pub fn query_os_reduced_motion() -> bool {
        unsafe {
            let mut anim_enabled: i32 = 1;
            let ok = SystemParametersInfoW(
                SPI_GETCLIENTAREAANIMATION,
                0,
                Some((&mut anim_enabled as *mut i32).cast()),
                SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
            )
            .is_ok();
            ok && anim_enabled == 0
        }
    }

    /// 排除自身窗口的 12 点 2x2 微区像素采样（<= 2Hz 调用，单次耗时 < 0.15ms）
    pub fn sample_backdrop_luma(contour: &ComposerContourSnapshot) -> Option<f32> {
        let (l, t, r, b) = contour.clipped_logical_rect()?;
        let (px_l, px_t) = crate::windows_native::logical_to_phys_global(l, t);
        let (px_r, px_b) = crate::windows_native::logical_to_phys_global(r, b);
        let w = (px_r - px_l).max(16);
        let h = (px_b - px_t).max(16);

        let pts: [(i32, i32); 12] = [
            (px_l + w / 5, px_t + 6),
            (px_l + w / 2, px_t + 6),
            (px_l + (w * 4) / 5, px_t + 6),
            (px_l + w / 4, px_b - 7),
            (px_l + (w * 3) / 4, px_b - 7),
            (px_l + 8, px_t + h / 2),
            (px_r - 9, px_t + h / 2),
            (px_l + w / 2, px_t + h / 2),
            (px_l + w / 3, px_t - 6),
            (px_l + (w * 2) / 3, px_t - 6),
            (px_l + w / 3, px_b + 5),
            (px_l + (w * 2) / 3, px_b + 5),
        ];

        unsafe {
            let screen_dc = GetDC(None);
            if screen_dc.is_invalid() {
                return None;
            }
            let mem_dc = CreateCompatibleDC(Some(screen_dc));
            if mem_dc.is_invalid() {
                let _ = ReleaseDC(None, screen_dc);
                return None;
            }
            let bmp = CreateCompatibleBitmap(screen_dc, 2, 2);
            if bmp.is_invalid() {
                let _ = DeleteDC(mem_dc);
                let _ = ReleaseDC(None, screen_dc);
                return None;
            }
            let old = SelectObject(mem_dc, bmp.into());
            let mut bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: 2,
                    biHeight: -2,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut lumas = [0.0f32; 12];
            let mut count = 0usize;
            let mut patch = [0u8; 16];

            for (sx, sy) in pts {
                if BitBlt(mem_dc, 0, 0, 2, 2, Some(screen_dc), sx, sy, SRCCOPY).is_ok()
                    && GetDIBits(
                        mem_dc,
                        bmp,
                        0,
                        2,
                        Some(patch.as_mut_ptr() as *mut core::ffi::c_void),
                        &mut bmi,
                        DIB_RGB_COLORS,
                    ) > 0
                {
                    let mut sum = 0.0f32;
                    for p in 0..4 {
                        let b_ch = patch[p * 4];
                        let g_ch = patch[p * 4 + 1];
                        let r_ch = patch[p * 4 + 2];
                        sum += rec709_relative_luma_rgb(r_ch, g_ch, b_ch);
                    }
                    lumas[count] = sum * 0.25;
                    count += 1;
                }
            }

            let _ = SelectObject(mem_dc, old);
            let _ = DeleteObject(bmp.into());
            let _ = DeleteDC(mem_dc);
            let _ = ReleaseDC(None, screen_dc);

            compute_median_rec709_luma(&mut lumas[..count])
        }
    }
}

#[cfg(target_os = "macos")]
mod platform_compositor {
    use super::*;
    use std::cell::RefCell;
    use std::ffi::{c_char, c_void};
    use std::ptr;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct NSPoint {
        x: f64,
        y: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct NSSize {
        width: f64,
        height: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct NSRect {
        origin: NSPoint,
        size: NSSize,
    }

    #[link(name = "AppKit", kind = "framework")]
    extern "C" {}

    #[link(name = "QuartzCore", kind = "framework")]
    extern "C" {}

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        static kCFPreferencesAnyApplication: *const c_void;
        fn CFPreferencesCopyAppValue(
            key: *const c_void,
            application_id: *const c_void,
        ) -> *const c_void;
        fn CFStringCreateWithCString(
            alloc: *const c_void,
            c_str: *const c_char,
            encoding: u32,
        ) -> *const c_void;
        fn CFRelease(cf: *const c_void);
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGMainDisplayID() -> u32;
        fn CGDisplayBounds(display: u32) -> NSRect;
        fn CGGetDisplaysWithPoint(
            point: NSPoint,
            max_displays: u32,
            displays: *mut u32,
            matching_count: *mut u32,
        ) -> i32;
        fn CGDisplayPixelsWide(display: u32) -> usize;
        fn CGColorSpaceCreateDeviceRGB() -> *mut c_void;
        fn CGColorSpaceRelease(space: *mut c_void);
        fn CGBitmapContextCreate(
            data: *mut c_void,
            width: usize,
            height: usize,
            bits_per_component: usize,
            bytes_per_row: usize,
            space: *mut c_void,
            bitmap_info: u32,
        ) -> *mut c_void;
        fn CGBitmapContextCreateImage(context: *mut c_void) -> *mut c_void;
        fn CGContextRelease(c: *mut c_void);
        fn CGImageRelease(image: *mut c_void);
    }

    #[link(name = "objc", kind = "dylib")]
    extern "C" {
        fn objc_getClass(name: *const c_char) -> *const c_void;
        fn sel_registerName(name: *const c_char) -> *const c_void;
        fn objc_msgSend();
    }

    const K_CG_BITMAP_BGRA8_PREMUL: u32 = 2 | (2 << 12);
    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    const MACOS_HALO_WINDOW_LEVEL: isize = 24;

    struct MacHaloPanel {
        panel: *mut c_void,
        layer: *mut c_void,
        pixel_buf: Vec<u8>,
        visible: bool,
    }

    impl Drop for MacHaloPanel {
        fn drop(&mut self) {
            if !self.panel.is_null() {
                unsafe {
                    let msg_close: unsafe extern "C" fn(*mut c_void, *const c_void) =
                        std::mem::transmute(objc_msgSend as *const ());
                    msg_close(self.panel, sel_registerName(b"close\0".as_ptr().cast()));
                }
            }
        }
    }

    thread_local! {
        static MAC_HALO_PANEL: RefCell<Option<MacHaloPanel>> = const { RefCell::new(None) };
    }

    unsafe fn create_mac_halo_panel() -> Option<MacHaloPanel> {
        let panel_cls = objc_getClass(b"NSPanel\0".as_ptr().cast());
        let color_cls = objc_getClass(b"NSColor\0".as_ptr().cast());
        if panel_cls.is_null() || color_cls.is_null() {
            return None;
        }

        let alloc_fn: unsafe extern "C" fn(*const c_void, *const c_void) -> *mut c_void =
            std::mem::transmute(objc_msgSend as *const ());
        let init_panel_fn: unsafe extern "C" fn(
            *mut c_void,
            *const c_void,
            NSRect,
            usize,
            usize,
            bool,
        ) -> *mut c_void = std::mem::transmute(objc_msgSend as *const ());
        let set_bool_fn: unsafe extern "C" fn(*mut c_void, *const c_void, bool) =
            std::mem::transmute(objc_msgSend as *const ());
        let set_obj_fn: unsafe extern "C" fn(*mut c_void, *const c_void, *const c_void) =
            std::mem::transmute(objc_msgSend as *const ());
        let set_usize_fn: unsafe extern "C" fn(*mut c_void, *const c_void, usize) =
            std::mem::transmute(objc_msgSend as *const ());
        let set_isize_fn: unsafe extern "C" fn(*mut c_void, *const c_void, isize) =
            std::mem::transmute(objc_msgSend as *const ());
        let get_obj_fn: unsafe extern "C" fn(*const c_void, *const c_void) -> *mut c_void =
            std::mem::transmute(objc_msgSend as *const ());

        let raw_panel = alloc_fn(panel_cls, sel_registerName(b"alloc\0".as_ptr().cast()));
        if raw_panel.is_null() {
            return None;
        }
        let init_rect = NSRect {
            origin: NSPoint { x: 0.0, y: 0.0 },
            size: NSSize {
                width: 164.0,
                height: 20.0,
            },
        };
        let panel = init_panel_fn(
            raw_panel,
            sel_registerName(
                b"initWithContentRect:styleMask:backing:defer:\0"
                    .as_ptr()
                    .cast(),
            ),
            init_rect,
            1usize << 7,
            2usize,
            false,
        );
        if panel.is_null() {
            return None;
        }

        set_bool_fn(
            panel,
            sel_registerName(b"setReleasedWhenClosed:\0".as_ptr().cast()),
            false,
        );
        set_bool_fn(
            panel,
            sel_registerName(b"setOpaque:\0".as_ptr().cast()),
            false,
        );
        set_bool_fn(
            panel,
            sel_registerName(b"setHasShadow:\0".as_ptr().cast()),
            false,
        );
        set_bool_fn(
            panel,
            sel_registerName(b"setIgnoresMouseEvents:\0".as_ptr().cast()),
            true,
        );
        set_bool_fn(
            panel,
            sel_registerName(b"setHidesOnDeactivate:\0".as_ptr().cast()),
            false,
        );
        let clear_col = get_obj_fn(color_cls, sel_registerName(b"clearColor\0".as_ptr().cast()));
        if !clear_col.is_null() {
            set_obj_fn(
                panel,
                sel_registerName(b"setBackgroundColor:\0".as_ptr().cast()),
                clear_col,
            );
        }

        let behavior: usize = (1 << 0) | (1 << 4) | (1 << 6) | (1 << 8);
        set_usize_fn(
            panel,
            sel_registerName(b"setCollectionBehavior:\0".as_ptr().cast()),
            behavior,
        );
        set_isize_fn(
            panel,
            sel_registerName(b"setLevel:\0".as_ptr().cast()),
            MACOS_HALO_WINDOW_LEVEL,
        );

        let content_view = get_obj_fn(panel, sel_registerName(b"contentView\0".as_ptr().cast()));
        if content_view.is_null() {
            return None;
        }
        set_bool_fn(
            content_view,
            sel_registerName(b"setWantsLayer:\0".as_ptr().cast()),
            true,
        );
        let layer = get_obj_fn(content_view, sel_registerName(b"layer\0".as_ptr().cast()));
        if layer.is_null() {
            return None;
        }

        Some(MacHaloPanel {
            panel,
            layer,
            pixel_buf: Vec::new(),
            visible: false,
        })
    }

    unsafe fn display_backing_scale_at_point(qx: f64, qy: f64) -> f32 {
        let mut disp_id: u32 = 0;
        let mut count: u32 = 0;
        if CGGetDisplaysWithPoint(NSPoint { x: qx, y: qy }, 1, &mut disp_id, &mut count) == 0
            && count > 0
        {
            let logical_w = CGDisplayBounds(disp_id).size.width;
            let phys_w = CGDisplayPixelsWide(disp_id) as f64;
            if logical_w > 1.0 && phys_w >= logical_w {
                return (phys_w / logical_w).clamp(1.0, 3.0) as f32;
            }
        }
        2.0
    }

    pub fn present_halo_frame_on_main_thread(_app: &tauri::AppHandle, desc: &HaloFrameDescriptor) {
        crate::macos_native::with_autorelease_pool(|| unsafe {
            let qx = desc.win_logical_left;
            let qy = desc.win_logical_top;
            let qw = desc.win_logical_right - desc.win_logical_left;
            let qh = desc.win_logical_bottom - desc.win_logical_top;
            if qw < 24.0 || qh < 8.0 || qw > 2048.0 || qh > 256.0 {
                hide_halo_on_main_thread();
                return;
            }

            let scale = display_backing_scale_at_point(qx + qw * 0.5, qy + qh * 0.5);
            let width_px = ((qw * scale as f64).round() as usize).max(16);
            let height_px = ((qh * scale as f64).round() as usize).max(8);
            if width_px > MAX_HALO_SURFACE_DIM_PX as usize
                || height_px > MAX_HALO_SURFACE_DIM_PX as usize
                || width_px.saturating_mul(height_px) > MAX_HALO_SURFACE_AREA_PX
            {
                hide_halo_on_main_thread();
                return;
            }

            let primary_h = CGDisplayBounds(CGMainDisplayID()).size.height.max(600.0);
            let cocoa_frame = NSRect {
                origin: NSPoint {
                    x: qx,
                    y: primary_h - (qy + qh),
                },
                size: NSSize {
                    width: qw,
                    height: qh,
                },
            };

            MAC_HALO_PANEL.with(|cell| {
                let mut opt = cell.borrow_mut();
                if opt.is_none() {
                    *opt = create_mac_halo_panel();
                }
                let Some(surf) = opt.as_mut() else {
                    return;
                };

                let needed = width_px * height_px * 4;
                if surf.pixel_buf.len() < needed {
                    surf.pixel_buf.resize(needed, 0);
                }
                rasterize_halo_frame_bgra(
                    desc,
                    scale,
                    width_px,
                    height_px,
                    &mut surf.pixel_buf[..needed],
                );

                let cs = CGColorSpaceCreateDeviceRGB();
                if cs.is_null() {
                    return;
                }
                let ctx = CGBitmapContextCreate(
                    surf.pixel_buf.as_mut_ptr().cast(),
                    width_px,
                    height_px,
                    8,
                    width_px * 4,
                    cs,
                    K_CG_BITMAP_BGRA8_PREMUL,
                );
                CGColorSpaceRelease(cs);
                if ctx.is_null() {
                    return;
                }
                let cg_img = CGBitmapContextCreateImage(ctx);
                CGContextRelease(ctx);
                if cg_img.is_null() {
                    return;
                }

                let set_scale_fn: unsafe extern "C" fn(*mut c_void, *const c_void, f64) =
                    std::mem::transmute(objc_msgSend as *const ());
                let set_obj_fn: unsafe extern "C" fn(*mut c_void, *const c_void, *const c_void) =
                    std::mem::transmute(objc_msgSend as *const ());
                let set_frame_fn: unsafe extern "C" fn(*mut c_void, *const c_void, NSRect, bool) =
                    std::mem::transmute(objc_msgSend as *const ());
                let order_front_fn: unsafe extern "C" fn(
                    *mut c_void,
                    *const c_void,
                    *const c_void,
                ) = std::mem::transmute(objc_msgSend as *const ());
                let set_isize_fn: unsafe extern "C" fn(*mut c_void, *const c_void, isize) =
                    std::mem::transmute(objc_msgSend as *const ());

                let catrans_cls = objc_getClass(b"CATransaction\0".as_ptr().cast());
                if !catrans_cls.is_null() {
                    let msg_void: unsafe extern "C" fn(*const c_void, *const c_void) =
                        std::mem::transmute(objc_msgSend as *const ());
                    let msg_bool: unsafe extern "C" fn(*const c_void, *const c_void, bool) =
                        std::mem::transmute(objc_msgSend as *const ());
                    msg_void(catrans_cls, sel_registerName(b"begin\0".as_ptr().cast()));
                    msg_bool(
                        catrans_cls,
                        sel_registerName(b"setDisableActions:\0".as_ptr().cast()),
                        true,
                    );
                }

                set_scale_fn(
                    surf.layer,
                    sel_registerName(b"setContentsScale:\0".as_ptr().cast()),
                    scale as f64,
                );
                set_obj_fn(
                    surf.layer,
                    sel_registerName(b"setContents:\0".as_ptr().cast()),
                    cg_img,
                );

                if !catrans_cls.is_null() {
                    let msg_void: unsafe extern "C" fn(*const c_void, *const c_void) =
                        std::mem::transmute(objc_msgSend as *const ());
                    msg_void(catrans_cls, sel_registerName(b"commit\0".as_ptr().cast()));
                }
                CGImageRelease(cg_img);

                set_frame_fn(
                    surf.panel,
                    sel_registerName(b"setFrame:display:\0".as_ptr().cast()),
                    cocoa_frame,
                    true,
                );
                if !surf.visible {
                    set_isize_fn(
                        surf.panel,
                        sel_registerName(b"setLevel:\0".as_ptr().cast()),
                        MACOS_HALO_WINDOW_LEVEL,
                    );
                    order_front_fn(
                        surf.panel,
                        sel_registerName(b"orderFrontRegardless\0".as_ptr().cast()),
                        ptr::null(),
                    );
                    surf.visible = true;
                }
            });
        });
    }

    pub fn hide_halo_on_main_thread() {
        crate::macos_native::with_autorelease_pool(|| unsafe {
            MAC_HALO_PANEL.with(|cell| {
                if let Some(surf) = cell.borrow_mut().as_mut() {
                    if surf.visible {
                        let order_out: unsafe extern "C" fn(
                            *mut c_void,
                            *const c_void,
                            *const c_void,
                        ) = std::mem::transmute(objc_msgSend as *const ());
                        order_out(
                            surf.panel,
                            sel_registerName(b"orderOut:\0".as_ptr().cast()),
                            ptr::null(),
                        );
                        surf.visible = false;
                    }
                }
            });
        });
    }

    pub fn release_halo_memory_on_main_thread() {
        crate::macos_native::with_autorelease_pool(|| unsafe {
            MAC_HALO_PANEL.with(|cell| {
                if let Some(surf) = cell.borrow_mut().as_mut() {
                    if surf.visible {
                        let order_out: unsafe extern "C" fn(
                            *mut c_void,
                            *const c_void,
                            *const c_void,
                        ) = std::mem::transmute(objc_msgSend as *const ());
                        order_out(
                            surf.panel,
                            sel_registerName(b"orderOut:\0".as_ptr().cast()),
                            ptr::null(),
                        );
                        surf.visible = false;
                    }
                    let set_obj_fn: unsafe extern "C" fn(
                        *mut c_void,
                        *const c_void,
                        *const c_void,
                    ) = std::mem::transmute(objc_msgSend as *const ());
                    set_obj_fn(
                        surf.layer,
                        sel_registerName(b"setContents:\0".as_ptr().cast()),
                        ptr::null(),
                    );
                    surf.pixel_buf = Vec::new();
                }
            });
        });
    }

    pub fn query_os_reduced_motion() -> bool {
        unsafe {
            let ws_cls = objc_getClass(b"NSWorkspace\0".as_ptr().cast());
            if ws_cls.is_null() {
                return false;
            }
            let get_obj: unsafe extern "C" fn(*const c_void, *const c_void) -> *mut c_void =
                std::mem::transmute(objc_msgSend as *const ());
            let shared = get_obj(ws_cls, sel_registerName(b"sharedWorkspace\0".as_ptr().cast()));
            if shared.is_null() {
                return false;
            }
            let get_bool: unsafe extern "C" fn(*mut c_void, *const c_void) -> bool =
                std::mem::transmute(objc_msgSend as *const ());
            get_bool(
                shared,
                sel_registerName(b"accessibilityDisplayShouldReduceMotion\0".as_ptr().cast()),
            )
        }
    }

    /// macOS 零「屏幕录制」权限明暗感知：读取系统 `AppleInterfaceStyle` + 已知恒定深色宿主启发式判定
    pub fn sample_backdrop_luma(contour: &ComposerContourSnapshot) -> Option<f32> {
        let lower_app = contour.app_name.trim().to_ascii_lowercase();
        let system_is_dark = unsafe {
            let key = CFStringCreateWithCString(
                ptr::null(),
                b"AppleInterfaceStyle\0".as_ptr().cast(),
                K_CF_STRING_ENCODING_UTF8,
            );
            if key.is_null() {
                false
            } else {
                let val = CFPreferencesCopyAppValue(key, kCFPreferencesAnyApplication);
                CFRelease(key);
                if val.is_null() {
                    false
                } else {
                    CFRelease(val);
                    true
                }
            }
        };

        const DARK_FIRST_APPS: &[&str] = &[
            "antigravity",
            "cursor",
            "windsurf",
            "trae",
            "kiro",
            "discord",
        ];
        if DARK_FIRST_APPS.iter().any(|kw| lower_app.contains(kw)) && system_is_dark {
            return Some(0.14);
        }
        Some(if system_is_dark { 0.18 } else { 0.86 })
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
mod platform_compositor {
    use super::*;

    pub fn present_halo_frame_on_main_thread(_app: &tauri::AppHandle, _desc: &HaloFrameDescriptor) {
    }
    pub fn hide_halo_on_main_thread() {}
    pub fn release_halo_memory_on_main_thread() {}
    pub fn query_os_reduced_motion() -> bool {
        false
    }
    pub fn sample_backdrop_luma(_contour: &ComposerContourSnapshot) -> Option<f32> {
        Some(0.20)
    }
}

/// 异步运行循环驱动器（单槽合并主线程投递，稳态与打字期 0 fps 零主线程投递）
pub(crate) struct HaloRuntimeDriver {
    engine: StarlightHaloEngine,
    last_step_at: Instant,
    last_backdrop_sample_at: Option<Instant>,
    cached_luma: Option<f32>,
    cached_occluded: bool,
    last_occlusion_check_at: Option<Instant>,
    cached_reduced_motion: bool,
    last_reduced_motion_check_at: Option<Instant>,
    latest_cmd: std::sync::Arc<std::sync::Mutex<Option<HaloStepDirective>>>,
    main_scheduled: std::sync::Arc<std::sync::atomic::AtomicBool>,
}

impl HaloRuntimeDriver {
    pub fn new(now: Instant) -> Self {
        Self {
            engine: StarlightHaloEngine::new(),
            last_step_at: now,
            last_backdrop_sample_at: None,
            cached_luma: None,
            cached_occluded: false,
            last_occlusion_check_at: None,
            cached_reduced_motion: false,
            last_reduced_motion_check_at: None,
            latest_cmd: std::sync::Arc::new(std::sync::Mutex::new(None)),
            main_scheduled: std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)),
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn tick(
        &mut self,
        app: &tauri::AppHandle,
        now: Instant,
        cfg: &StarlightHaloConfig,
        contour: Option<ComposerContourSnapshot>,
        companion_enabled: bool,
        auto_perch_enabled: bool,
        pet_visible: bool,
        pet_dormant: bool,
        optimizer_open: bool,
        fullscreen_busy: bool,
        vetoed_immediate: bool,
        magic_cast_active: bool,
        recent_typing_at: Option<Instant>,
    ) {
        let dt_secs = now.saturating_duration_since(self.last_step_at).as_secs_f32();
        self.last_step_at = now;

        if self.engine.is_idle_hidden() && contour.is_none() {
            self.cached_luma = None;
            self.cached_occluded = false;
            return;
        }

        if let Some(ref c) = contour {
            let need_occlusion_check = self.last_occlusion_check_at.is_none_or(|prev| {
                now.saturating_duration_since(prev) >= Duration::from_millis(220)
            });
            if need_occlusion_check {
                self.last_occlusion_check_at = Some(now);
                self.cached_occluded =
                    !crate::window_perch::is_composer_unoccluded_by_other_apps(c);
            }

            let need_rm_check = self.last_reduced_motion_check_at.is_none_or(|prev| {
                now.saturating_duration_since(prev) >= Duration::from_secs(3)
            });
            if need_rm_check {
                self.last_reduced_motion_check_at = Some(now);
                self.cached_reduced_motion = platform_compositor::query_os_reduced_motion();
            }

            if !self.cached_occluded && cfg.theme_override == HaloThemeOverride::Auto {
                let need_luma = self.last_backdrop_sample_at.is_none_or(|prev| {
                    now.saturating_duration_since(prev) >= Duration::from_millis(500)
                });
                if need_luma {
                    self.last_backdrop_sample_at = Some(now);
                    if let Some(y) = platform_compositor::sample_backdrop_luma(c) {
                        self.cached_luma = Some(y);
                    }
                }
            }
        } else {
            self.cached_occluded = false;
        }

        let directive = self.engine.step(HaloStepInput {
            now,
            dt_secs,
            cfg,
            contour,
            companion_enabled,
            auto_perch_enabled,
            pet_visible,
            pet_dormant,
            optimizer_open,
            fullscreen_busy,
            vetoed_immediate,
            occluded_by_other_window: self.cached_occluded,
            magic_cast_active,
            os_reduced_motion: self.cached_reduced_motion,
            recent_typing_at,
            sampled_backdrop_luma: self.cached_luma,
        });

        if matches!(directive, HaloStepDirective::NoOp) {
            return;
        }

        if let Ok(mut slot) = self.latest_cmd.lock() {
            *slot = Some(directive);
        }

        if self
            .main_scheduled
            .compare_exchange(
                false,
                true,
                std::sync::atomic::Ordering::AcqRel,
                std::sync::atomic::Ordering::Acquire,
            )
            .is_ok()
        {
            let cmd_arc = self.latest_cmd.clone();
            let flag_arc = self.main_scheduled.clone();
            let app_clone = app.clone();
            if app
                .run_on_main_thread(move || {
                    let cmd_opt = cmd_arc.lock().ok().and_then(|mut g| g.take());
                    flag_arc.store(false, std::sync::atomic::Ordering::Release);
                    match cmd_opt {
                        Some(HaloStepDirective::Render(desc)) => {
                            platform_compositor::present_halo_frame_on_main_thread(
                                &app_clone, &desc,
                            );
                        }
                        Some(HaloStepDirective::HideWindow) => {
                            platform_compositor::hide_halo_on_main_thread();
                        }
                        Some(HaloStepDirective::ReleaseSurfaceMemory) => {
                            platform_compositor::release_halo_memory_on_main_thread();
                        }
                        _ => {}
                    }
                })
                .is_err()
            {
                self.main_scheduled
                    .store(false, std::sync::atomic::Ordering::Release);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_contour(tier: ContourGeometryTier) -> ComposerContourSnapshot {
        ComposerContourSnapshot {
            window_id: 42,
            pid: 1234,
            app_name: "Cursor".to_string(),
            left: 200.0,
            top: 760.0,
            right: 840.0,
            bottom: 860.0,
            perch_grip_x: 520.0,
            host_win_logical: Some((100.0, 60.0, 1200.0, 920.0)),
            geometry_tier: tier,
        }
    }

    #[test]
    fn schmitt_hysteresis_and_cooldown_eliminate_borderline_luma_oscillation() {
        let cfg = StarlightHaloConfig::default();
        let t0 = Instant::now();
        let mut adapt = BackdropAdaptationState::default();

        assert_eq!(adapt.observe_luma(Some(0.15), &cfg, t0), HaloBackdropTheme::Dark);
        assert_eq!(adapt.theme_mix(), 0.0);

        for (idx, noisy_y) in [0.48f32, 0.55, 0.44, 0.57].into_iter().enumerate() {
            let now = t0 + Duration::from_secs((idx as u64 + 1) * 2);
            assert_eq!(adapt.observe_luma(Some(noisy_y), &cfg, now), HaloBackdropTheme::Dark);
        }

        let switch_at = t0 + Duration::from_secs(12);
        assert_eq!(
            adapt.observe_luma(Some(0.82), &cfg, switch_at),
            HaloBackdropTheme::Light
        );
        let m1 = adapt.advance_interpolation(0.21);
        assert!((m1 - 0.5).abs() < 0.03, "expected ~0.5 halfway mix, got {m1}");

        assert_eq!(
            adapt.observe_luma(Some(0.05), &cfg, switch_at + Duration::from_millis(600)),
            HaloBackdropTheme::Light
        );

        let m2 = adapt.advance_interpolation(0.25);
        assert_eq!(m2, 1.0);

        assert_eq!(
            adapt.observe_luma(Some(0.12), &cfg, switch_at + Duration::from_millis(1600)),
            HaloBackdropTheme::Dark
        );
    }

    #[test]
    fn direction_a_enforces_zero_fps_idle_180ms_typing_decay_to_006_and_dormant_hide() {
        let cfg = StarlightHaloConfig::default();
        let mut engine = StarlightHaloEngine::new();
        let t0 = Instant::now();

        // 1) 初次吸附输入框：进入 LockOnConfirm (0..600ms)，顶沿窄带窗口底边严格 <= input.top (760.0)
        let d1 = engine.step(HaloStepInput {
            now: t0,
            dt_secs: 0.016,
            cfg: &cfg,
            contour: Some(sample_contour(ContourGeometryTier::ExactCard)),
            companion_enabled: true,
            auto_perch_enabled: true,
            pet_visible: true,
            pet_dormant: false,
            optimizer_open: false,
            fullscreen_busy: false,
            vetoed_immediate: false,
            occluded_by_other_window: false,
            magic_cast_active: false,
            os_reduced_motion: false,
            recent_typing_at: None,
            sampled_backdrop_luma: Some(0.16),
        });
        let HaloStepDirective::Render(first_desc) = d1 else {
            panic!("expected initial LockOnConfirm Render");
        };
        assert_eq!(engine.phase(), HaloLifecyclePhase::LockOnConfirm);
        assert!(
            first_desc.win_logical_bottom <= 760.0 + 1e-6,
            "whisper arc window must sit strictly outside/above input top"
        );
        assert!((first_desc.arc_span_pt - 140.0).abs() < 1e-3);

        // 2) 推进满 600ms 完成入场确认 -> 落锁 IdleAnchor (alpha == 0.22)，此后连续 tick 严格为 0 fps (NoOp)！
        let mut now = t0;
        for _ in 0..16 {
            now += Duration::from_millis(50);
            let _ = engine.step(HaloStepInput {
                now,
                dt_secs: 0.05,
                cfg: &cfg,
                contour: Some(sample_contour(ContourGeometryTier::ExactCard)),
                companion_enabled: true,
                auto_perch_enabled: true,
                pet_visible: true,
                pet_dormant: false,
                optimizer_open: false,
                fullscreen_busy: false,
                vetoed_immediate: false,
                occluded_by_other_window: false,
                magic_cast_active: false,
                os_reduced_motion: false,
                recent_typing_at: None,
                sampled_backdrop_luma: Some(0.16),
            });
        }
        assert_eq!(engine.phase(), HaloLifecyclePhase::IdleAnchor);

        for _ in 0..10 {
            now += Duration::from_millis(50);
            let steady = engine.step(HaloStepInput {
                now,
                dt_secs: 0.05,
                cfg: &cfg,
                contour: Some(sample_contour(ContourGeometryTier::ExactCard)),
                companion_enabled: true,
                auto_perch_enabled: true,
                pet_visible: true,
                pet_dormant: false,
                optimizer_open: false,
                fullscreen_busy: false,
                vetoed_immediate: false,
                occluded_by_other_window: false,
                magic_cast_active: false,
                os_reduced_motion: false,
                recent_typing_at: None,
                sampled_backdrop_luma: Some(0.16),
            });
            assert!(
                matches!(steady, HaloStepDirective::NoOp),
                "steady IdleAnchor must emit NoOp (0 fps)"
            );
        }

        // 3) 用户开始打字：180ms 内快速衰减至 0.06 极淡脚垫影，随后持续打字期间锁死 0 fps (NoOp)！
        let type_start = now + Duration::from_millis(20);
        now = type_start;
        let mut last_typing_alpha = 1.0f32;
        for _ in 0..5 {
            now += Duration::from_millis(50);
            if let HaloStepDirective::Render(desc) = engine.step(HaloStepInput {
                now,
                dt_secs: 0.05,
                cfg: &cfg,
                contour: Some(sample_contour(ContourGeometryTier::ExactCard)),
                companion_enabled: true,
                auto_perch_enabled: true,
                pet_visible: true,
                pet_dormant: false,
                optimizer_open: false,
                fullscreen_busy: false,
                vetoed_immediate: false,
                occluded_by_other_window: false,
                magic_cast_active: false,
                os_reduced_motion: false,
                recent_typing_at: Some(now),
                sampled_backdrop_luma: Some(0.16),
            }) {
                last_typing_alpha = desc.master_alpha;
            }
        }
        assert_eq!(engine.phase(), HaloLifecyclePhase::TypingAttenuated);
        assert!(
            (last_typing_alpha - 0.06).abs() <= 0.005,
            "typing attenuation must settle at 0.06 paw-pad shadow, got {last_typing_alpha}"
        );

        // 持续打字 1 秒内 100% 为 NoOp (0 fps)
        for _ in 0..20 {
            now += Duration::from_millis(50);
            let during_typing = engine.step(HaloStepInput {
                now,
                dt_secs: 0.05,
                cfg: &cfg,
                contour: Some(sample_contour(ContourGeometryTier::ExactCard)),
                companion_enabled: true,
                auto_perch_enabled: true,
                pet_visible: true,
                pet_dormant: false,
                optimizer_open: false,
                fullscreen_busy: false,
                vetoed_immediate: false,
                occluded_by_other_window: false,
                magic_cast_active: false,
                os_reduced_motion: false,
                recent_typing_at: Some(now),
                sampled_backdrop_luma: Some(0.16),
            });
            assert!(
                matches!(during_typing, HaloStepDirective::NoOp),
                "continuous typing after 180ms decay must lock at 0 fps (NoOp)"
            );
        }

        // 4) 星奈进入休眠态 (pet_dormant = true) -> 0ms 立即 HideWindow，满 5s 后 ReleaseSurfaceMemory
        now += Duration::from_millis(16);
        let dormant_hide = engine.step(HaloStepInput {
            now,
            dt_secs: 0.016,
            cfg: &cfg,
            contour: Some(sample_contour(ContourGeometryTier::ExactCard)),
            companion_enabled: true,
            auto_perch_enabled: true,
            pet_visible: true,
            pet_dormant: true,
            optimizer_open: false,
            fullscreen_busy: false,
            vetoed_immediate: false,
            occluded_by_other_window: false,
            magic_cast_active: false,
            os_reduced_motion: false,
            recent_typing_at: Some(now),
            sampled_backdrop_luma: Some(0.16),
        });
        assert!(matches!(dormant_hide, HaloStepDirective::HideWindow));
        assert_eq!(engine.phase(), HaloLifecyclePhase::Hidden);

        now += Duration::from_millis(5100);
        let rel = engine.step(HaloStepInput {
            now,
            dt_secs: 0.016,
            cfg: &cfg,
            contour: None,
            companion_enabled: true,
            auto_perch_enabled: true,
            pet_visible: true,
            pet_dormant: true,
            optimizer_open: false,
            fullscreen_busy: false,
            vetoed_immediate: false,
            occluded_by_other_window: false,
            magic_cast_active: false,
            os_reduced_motion: false,
            recent_typing_at: None,
            sampled_backdrop_luma: None,
        });
        assert!(matches!(rel, HaloStepDirective::ReleaseSurfaceMemory));
        assert!(engine.is_idle_hidden());
    }

    #[test]
    fn whisper_arc_rasterizer_enforces_zero_input_interior_alpha_and_gaussian_end_taper() {
        let cfg = StarlightHaloConfig::default();
        let w = 164usize;
        let h = 20usize;
        let mut buf = vec![0u8; w * h * 4];

        let desc = HaloFrameDescriptor {
            pid: 100,
            app_name: "Cursor".into(),
            win_logical_left: 438.0,
            win_logical_top: 740.0,
            win_logical_right: 602.0,
            win_logical_bottom: 760.0,
            arc_span_pt: 140.0,
            arc_reveal: 1.0,
            tube_width_pt: 1.0,
            phase_u: 0.5,
            cast_wave_strength: 0.0,
            master_alpha: 0.22,
            theme_mix: 0.0,
            geometry_tier: ContourGeometryTier::ExactCard,
            style: evaluate_dual_state_style(0.0, &cfg),
        };
        rasterize_halo_frame_bgra(&desc, 1.0, w, h, &mut buf);

        // 1) 紧贴 input_top 边界的最底行 (y = h - 1) alpha 必须严格为 0，输入框内部更是几何零交集！
        for px in 0..w {
            let bot_idx = ((h - 1) * w + px) * 4;
            assert_eq!(
                buf[bot_idx + 3],
                0,
                "bottom boundary row touching input_top must stay 0 alpha"
            );
        }

        // 2) 弦心行 (y = 17, 即 input_top 上方 2.5pt) 中央发光且不超 0.22 软上限，左右两端完全羽化消隐为 0
        let chord_row = 17usize;
        let center_a = buf[(chord_row * w + w / 2) * 4 + 3];
        let left_edge_a = buf[(chord_row * w + 2) * 4 + 3];
        let right_edge_a = buf[(chord_row * w + (w - 3)) * 4 + 3];
        assert!(center_a > 18 && center_a <= 64, "unexpected center alpha {center_a}");
        assert_eq!(left_edge_a, 0, "left wing must feather cleanly to 0");
        assert_eq!(right_edge_a, 0, "right wing must feather cleanly to 0");

        // 3) 所有像素严格满足预乘 Alpha 不变量 B, G, R <= A
        for chunk in buf.chunks_exact(4) {
            let a = chunk[3];
            assert!(chunk[0] <= a && chunk[1] <= a && chunk[2] <= a);
        }
    }
}
