//! 原生无侵入「轻盈四边全包围星光细框」（Gentle 4-Sided Starlight Silk Frame — v3）与背景自适应双态管线：
//! - **零侵入透明合成载体**：
//!   - Windows：独立 `WS_POPUP` 分层透传窗口 (`WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST`)
//!     + `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` + `CreateDIBSection` 32bpp 预乘 Alpha + `UpdateLayeredWindow`；
//!   - macOS：独立无焦点穿透 `NSPanel` (`NSWindowStyleMaskNonactivatingPanel`, `ignoresMouseEvents = true`, `level = 24` 严格垫于 `pet` `level = 25` 之下)
//!     + `CGBitmapContext` / `CALayer.contents`，**零 `ScreenCaptureKit` / `CGWindowListCreateImage` 调用**，严守零「屏幕录制」权限红线。
//! - **轻盈四边闭合与「待命单星慢流 · 打字 180ms 停转退让」生命周期**：
//!   1. **入场呼吸点亮 (`Entering`, `0–450ms`)**：四边单色柔光细框（`1.35pt`）自 `0` 轻柔舒展至确认峰值后平稳落入待命态，第一时间明确圈出星奈锁定的完整输入框轮廓；
//!   2. **静止待命态 (`IdleFlowing` / `IdleStatic`)**：四边闭合柔光细框常驻 **`0.38`（深色暖星金 `#F3E3B2`）/ `0.30`（浅色雾靛蓝 `#5B63B7`）** 清晰可辨；
//!      在「灵动微光 (`whisper`)」档位下配 **单颗 `8 秒/圈`（`0.125 cycles/s`）慢速微星** 沿四边圆角等速缓行；在「极简静态 (`static`)」或系统减弱动态效果下直接锁死 `0 fps` 静态细框；
//!   3. **专注打字态 (`TypingStatic`)**：用户敲下任意键后 **`180ms` 内立即冻结并消融流光微星，四边细框平滑退让至 `0.15`（深色）/ `0.12`（浅色）静态细框**，
//!      落定后在持续打字期间**严格锁定 `0 fps`（返回 `NoOp`）**——余光仍能感知四边闭合边界，但零动态闪烁干扰；停手满 **`2.5s`** 后经 **`450ms`** 缓回待命流转；
//!   4. **原位施法态 (`MagicCasting`)**：用户按下 `Alt+E / ⌥E` 原位优化等待期间，单颗微星提速流转（`~1.8 秒/圈`）充当功能性加载反馈。
//! - **环带稀疏扫描光栅化**：中央输入框内部区域 `O(1)` 整段跳过（内部像素 Alpha 恒为 `0`），常规输入框单帧光栅化耗时 `< 0.12ms`。

use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

const HALO_OUTER_MARGIN_PT: f32 = 11.0;
const ENTER_DURATION_SECS: f32 = 0.45;
const ENTER_PEAK_BOOST: f32 = 1.24;
const TYPING_DECAY_SECS: f32 = 0.18;
const TYPING_QUIET_HOLD: Duration = Duration::from_millis(2500);
const TYPING_RECOVER_SECS: f32 = 0.45;
const EXIT_DURATION_SECS: f32 = 0.20;
const THEME_CROSSFADE_SECS: f32 = 0.42;
const THEME_SWITCH_COOLDOWN: Duration = Duration::from_millis(1500);
const HIDDEN_BUFFER_RELEASE_DELAY: Duration = Duration::from_secs(5);
const FAST_DRAG_ATTENUATION_JUMP_PT: f64 = 18.0;
const FAST_DRAG_RECOVERY_SECS: f32 = 0.095;
const MAX_HALO_SURFACE_DIM_PX: i32 = 3840;
const MAX_HALO_SURFACE_AREA_PX: usize = 3840 * 2160;

fn default_true() -> bool {
    true
}

fn default_fps_cap() -> u8 {
    24
}

fn default_flow_speed() -> f32 {
    0.125
}

fn default_tube_width_pt() -> f32 {
    1.35
}

fn default_corner_radius_pt() -> f32 {
    11.0
}

fn default_dark_peak_opacity() -> f32 {
    0.38
}

fn default_light_peak_opacity() -> f32 {
    0.30
}

fn default_typing_opacity() -> f32 {
    0.15
}

fn default_light_typing_opacity() -> f32 {
    0.12
}

fn default_luma_enter_dark() -> f32 {
    0.42
}

fn default_luma_enter_light() -> f32 {
    0.58
}

/// 输入框外框几何置信分级：区分 UIA/AX 精确卡片外框与 Win32 Caret 估算框
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ContourGeometryTier {
    /// UIA / AX 精确外框：绘制完整四边闭合圆角柔光细框 + 单颗慢速微星
    #[default]
    ExactCard,
    /// Win32 Caret 估算框（自绘 UI 兜底）：仅绘制顶沿全宽柔光丝带，绝不向下画竖线穿透聊天文字
    CaretEstimated,
}

/// 星光细框动效档位（配合 `enabled: false` 组成「灵动微光 / 极简静态 / 关闭」三档）
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum HaloMotionMode {
    /// 灵动微光：四边柔光细框 (0.38/0.30) + 单颗 8s/圈慢速微星；敲字 180ms 停转退让至 0.15/0.12 静态细框 (0fps)
    #[default]
    Whisper,
    /// 极简静态：全程 0fps 静态四边柔光细框 (0.38/0.30)，敲字直降至 0.15/0.12 静态细框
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

/// 可持久化的趴墙星光细框配置项（v3）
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
    #[serde(default = "default_light_typing_opacity")]
    pub light_typing_opacity: f32,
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
            halo_version: 3,
            enabled: true,
            motion_mode: HaloMotionMode::Whisper,
            fps_cap: default_fps_cap(),
            flow_speed_cycles_per_sec: default_flow_speed(),
            tube_width_pt: default_tube_width_pt(),
            corner_radius_pt: default_corner_radius_pt(),
            dark_peak_opacity: default_dark_peak_opacity(),
            light_peak_opacity: default_light_peak_opacity(),
            typing_opacity: default_typing_opacity(),
            light_typing_opacity: default_light_typing_opacity(),
            theme_override: HaloThemeOverride::Auto,
            luma_enter_dark: default_luma_enter_dark(),
            luma_enter_light: default_luma_enter_light(),
        }
    }
}

impl StarlightHaloConfig {
    pub fn sanitized(mut self) -> Self {
        let is_legacy_v1_or_v2 = self.halo_version < 3
            && (((self.dark_peak_opacity - 0.90).abs() < 0.015
                && (self.light_peak_opacity - 0.80).abs() < 0.015)
                || ((self.dark_peak_opacity - 0.22).abs() < 0.015
                    && (self.light_peak_opacity - 0.16).abs() < 0.015));
        self.halo_version = 3;

        if is_legacy_v1_or_v2 {
            self.fps_cap = default_fps_cap();
            self.flow_speed_cycles_per_sec = default_flow_speed();
            self.tube_width_pt = default_tube_width_pt();
            self.dark_peak_opacity = default_dark_peak_opacity();
            self.light_peak_opacity = default_light_peak_opacity();
            self.typing_opacity = default_typing_opacity();
            self.light_typing_opacity = default_light_typing_opacity();
        }

        self.fps_cap = self.fps_cap.clamp(15, 60);
        self.flow_speed_cycles_per_sec = if self.flow_speed_cycles_per_sec.is_finite() {
            self.flow_speed_cycles_per_sec.clamp(0.04, 1.0)
        } else {
            default_flow_speed()
        };
        self.tube_width_pt = if self.tube_width_pt.is_finite() {
            self.tube_width_pt.clamp(0.8, 3.0)
        } else {
            default_tube_width_pt()
        };
        self.corner_radius_pt = if self.corner_radius_pt.is_finite() {
            self.corner_radius_pt.clamp(4.0, 24.0)
        } else {
            default_corner_radius_pt()
        };
        self.dark_peak_opacity = if self.dark_peak_opacity.is_finite() {
            self.dark_peak_opacity.clamp(0.10, 0.75)
        } else {
            default_dark_peak_opacity()
        };
        self.light_peak_opacity = if self.light_peak_opacity.is_finite() {
            self.light_peak_opacity.clamp(0.10, 0.65)
        } else {
            default_light_peak_opacity()
        };
        self.typing_opacity = if self.typing_opacity.is_finite() {
            self.typing_opacity.clamp(0.0, 0.35)
        } else {
            default_typing_opacity()
        };
        self.light_typing_opacity = if self.light_typing_opacity.is_finite() {
            self.light_typing_opacity.clamp(0.0, 0.30)
        } else {
            default_light_typing_opacity()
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

/// 来自 `PerchController` 的活跃输入框轮廓快照（逻辑坐标）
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
    /// 与宿主窗口可见区域求交裁剪，防止输入框半滚出窗口或溢出面板边缘时描边悬空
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
            if wl.is_finite()
                && wt.is_finite()
                && wr.is_finite()
                && wb.is_finite()
                && wr > wl
                && wb > wt
            {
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

/// 单色相低彩度品牌双态参数快照（深色暖星金 `#F3E3B2` ↔ 浅色雾靛蓝 `#5B63B7`）
#[derive(Debug, Clone, Copy)]
pub struct EvaluatedHaloStyle {
    pub frame_rgb: [f32; 3],
    pub star_core_rgb: [f32; 3],
    pub glow_sigma_pt: f32,
    pub idle_frame_opacity: f32,
    pub typing_frame_opacity: f32,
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
    // 深色背景态：暖星金 #F3E3B2 四边细丝 + 珠光暖白 #FFFDF7 单颗微星核
    let dark_frame = [243.0 / 255.0, 227.0 / 255.0, 178.0 / 255.0];
    let dark_star = [255.0 / 255.0, 253.0 / 255.0, 247.0 / 255.0];

    // 浅色背景态：雾靛蓝 #5B63B7 四边细丝 + 凝墨靛紫 #3F469C 单颗微星核（纯白底上温润清晰）
    let light_frame = [91.0 / 255.0, 99.0 / 255.0, 183.0 / 255.0];
    let light_star = [63.0 / 255.0, 70.0 / 255.0, 156.0 / 255.0];

    let dark_typing = cfg.typing_opacity.min(cfg.dark_peak_opacity);
    let light_typing = cfg.light_typing_opacity.min(cfg.light_peak_opacity);

    EvaluatedHaloStyle {
        frame_rgb: lerp_rgb(dark_frame, light_frame, t),
        star_core_rgb: lerp_rgb(dark_star, light_star, t),
        glow_sigma_pt: lerp_f32(2.6, 1.8, t),
        idle_frame_opacity: lerp_f32(cfg.dark_peak_opacity, cfg.light_peak_opacity, t),
        typing_frame_opacity: lerp_f32(dark_typing, light_typing, t),
        additive_bloom_boost: lerp_f32(1.16, 1.0, t),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HaloLifecyclePhase {
    Hidden,
    Entering,
    IdleFlowing,
    IdleStatic,
    TypingStatic,
    RecoveringIdle,
    MagicCasting,
    FadingOut,
}

/// 渲染帧描述（逻辑与物理无关的四边细框+单星参数，供主线程原生合成器光栅化提交）
#[derive(Debug, Clone)]
pub struct HaloFrameDescriptor {
    pub pid: i32,
    pub app_name: String,
    pub logical_left: f64,
    pub logical_top: f64,
    pub logical_right: f64,
    pub logical_bottom: f64,
    pub margin_pt: f32,
    pub tube_width_pt: f32,
    pub corner_radius_pt: f32,
    pub phase_u: f32,
    /// 四边闭合柔光细丝框的不透明度（待命 0.38/0.30，打字静态 0.15/0.12）
    pub frame_alpha: f32,
    /// 单颗慢速微星叠加权重（待命灵动档 `1.0`，打字静态与极简静态档 `0.0`，施法期 `1.3`）
    pub star_strength: f32,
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

/// 轻盈四边全包围主状态机：待命时单星 8s/圈慢流，打字 180ms 停转并落锁 0.15/0.12 静态细框（0 fps）
pub struct StarlightHaloEngine {
    phase: HaloLifecyclePhase,
    enter_progress: f32,
    /// 四边底框相对 `idle_frame_opacity` 的归一化倍率（待命 `1.0`，打字 `typing / idle ≈ 0.395`）
    frame_ratio: f32,
    /// 单颗流光微星可见度 `0.0..=1.35`（打字静态与极简静态下为 `0.0`）
    star_strength: f32,
    /// 单颗微星顺时针周长相位 `0.0..1.0`
    flow_phase: f32,
    motion_attenuation: f32,
    backdrop: BackdropAdaptationState,
    last_contour: Option<(f64, f64, f64, f64, ContourGeometryTier, i32, String)>,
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
            enter_progress: 0.0,
            frame_ratio: 0.0,
            star_strength: 0.0,
            flow_phase: 0.08,
            motion_attenuation: 1.0,
            backdrop: BackdropAdaptationState::default(),
            last_contour: None,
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
                self.frame_ratio = 0.0;
                self.star_strength = 0.0;
                self.enter_progress = 0.0;
                self.last_contour = None;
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
        let resolved = if soft_suppress {
            None
        } else {
            input.contour.as_ref().and_then(|c| {
                c.clipped_logical_rect().map(|(l, t, r, b)| {
                    (
                        l,
                        t,
                        r,
                        b,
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

        if let Some((l, t, r, b, tier, pid, app_name, tkey)) = resolved {
            let _ = self
                .backdrop
                .observe_luma(input.sampled_backdrop_luma, input.cfg, input.now);

            if self.last_target_key != Some(tkey) {
                target_changed = true;
                self.last_target_key = Some(tkey);
            }

            if let Some((pl, pt, pr, pb, ptier, ppid, _)) = self.last_contour.as_ref() {
                let jump = (l - pl)
                    .abs()
                    .max((t - pt).abs())
                    .max((r - pr).abs())
                    .max((b - pb).abs());
                if jump >= 0.45 || *ptier != tier || *ppid != pid {
                    geometry_moved = true;
                    if jump >= FAST_DRAG_ATTENUATION_JUMP_PT && !static_only {
                        self.motion_attenuation = 0.45;
                    }
                }
            } else {
                geometry_moved = true;
            }

            self.last_contour = Some((l, t, r, b, tier, pid, app_name));
            self.hidden_since = None;
            self.surface_released = false;

            let prelim_style = evaluate_dual_state_style(self.backdrop.theme_mix(), input.cfg);
            let prelim_typing_ratio = if prelim_style.idle_frame_opacity > 1e-4 {
                (prelim_style.typing_frame_opacity / prelim_style.idle_frame_opacity).clamp(0.0, 1.0)
            } else {
                0.0
            };

            if input.magic_cast_active && !static_only {
                if self.phase != HaloLifecyclePhase::MagicCasting {
                    self.phase = HaloLifecyclePhase::MagicCasting;
                    self.steady_frame_committed = false;
                }
            } else if typing_active {
                if self.phase != HaloLifecyclePhase::TypingStatic {
                    if self.phase == HaloLifecyclePhase::Hidden {
                        self.frame_ratio = prelim_typing_ratio;
                        self.star_strength = 0.0;
                    }
                    self.phase = HaloLifecyclePhase::TypingStatic;
                    self.steady_frame_committed = false;
                }
            } else {
                match self.phase {
                    HaloLifecyclePhase::Hidden | HaloLifecyclePhase::FadingOut => {
                        if static_only {
                            self.phase = HaloLifecyclePhase::IdleStatic;
                            self.frame_ratio = 1.0;
                            self.star_strength = 0.0;
                            self.steady_frame_committed = false;
                        } else {
                            self.phase = HaloLifecyclePhase::Entering;
                            self.enter_progress = 0.0;
                            self.frame_ratio = 0.25;
                            self.star_strength = 0.25;
                            self.steady_frame_committed = false;
                        }
                    }
                    HaloLifecyclePhase::IdleFlowing if static_only => {
                        self.phase = HaloLifecyclePhase::IdleStatic;
                        self.frame_ratio = 1.0;
                        self.star_strength = 0.0;
                        self.steady_frame_committed = false;
                    }
                    HaloLifecyclePhase::IdleStatic if !static_only => {
                        self.phase = HaloLifecyclePhase::IdleFlowing;
                        self.frame_ratio = 1.0;
                        self.star_strength = 1.0;
                        self.steady_frame_committed = false;
                    }
                    HaloLifecyclePhase::IdleFlowing if target_changed && !static_only => {
                        self.phase = HaloLifecyclePhase::Entering;
                        self.enter_progress = 0.15;
                        self.steady_frame_committed = false;
                    }
                    HaloLifecyclePhase::TypingStatic => {
                        if static_only {
                            self.phase = HaloLifecyclePhase::IdleStatic;
                            self.frame_ratio = 1.0;
                            self.star_strength = 0.0;
                            self.steady_frame_committed = false;
                        } else {
                            self.phase = HaloLifecyclePhase::RecoveringIdle;
                            self.steady_frame_committed = false;
                        }
                    }
                    HaloLifecyclePhase::MagicCasting => {
                        if static_only {
                            self.phase = HaloLifecyclePhase::IdleStatic;
                            self.frame_ratio = 1.0;
                            self.star_strength = 0.0;
                        } else {
                            self.phase = HaloLifecyclePhase::IdleFlowing;
                            self.frame_ratio = 1.0;
                            self.star_strength = 1.0;
                        }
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
                        self.frame_ratio = 0.0;
                        self.star_strength = 0.0;
                        self.last_contour = None;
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
        let typing_floor_ratio = if style.idle_frame_opacity > 1e-4 {
            (style.typing_frame_opacity / style.idle_frame_opacity).clamp(0.0, 1.0)
        } else {
            0.0
        };

        let mut motion_recovering = false;
        if self.motion_attenuation < 1.0 {
            self.motion_attenuation =
                (self.motion_attenuation + dt / FAST_DRAG_RECOVERY_SECS).min(1.0);
            motion_recovering = true;
        }

        let mut dynamic_redraw = false;

        match self.phase {
            HaloLifecyclePhase::Entering => {
                dynamic_redraw = true;
                self.enter_progress = (self.enter_progress + dt / ENTER_DURATION_SECS).min(1.0);
                let p = self.enter_progress;
                if p < 0.38 {
                    let up = (p / 0.38).clamp(0.0, 1.0);
                    let ease = 1.0 - (1.0 - up).powi(2);
                    self.frame_ratio = 0.25 + (ENTER_PEAK_BOOST - 0.25) * ease;
                    self.star_strength = 0.25 + 0.75 * ease;
                } else {
                    let down = ((p - 0.38) / 0.62).clamp(0.0, 1.0);
                    let smooth = down * down * (3.0 - 2.0 * down);
                    self.frame_ratio = ENTER_PEAK_BOOST + (1.0 - ENTER_PEAK_BOOST) * smooth;
                    self.star_strength = 1.0;
                }
                self.flow_phase =
                    (self.flow_phase + dt * input.cfg.flow_speed_cycles_per_sec).rem_euclid(1.0);

                if self.enter_progress >= 0.999 {
                    self.frame_ratio = 1.0;
                    self.star_strength = 1.0;
                    self.phase = HaloLifecyclePhase::IdleFlowing;
                }
            }
            HaloLifecyclePhase::IdleFlowing => {
                dynamic_redraw = true;
                self.frame_ratio = 1.0;
                self.star_strength = 1.0;
                self.flow_phase =
                    (self.flow_phase + dt * input.cfg.flow_speed_cycles_per_sec).rem_euclid(1.0);
            }
            HaloLifecyclePhase::IdleStatic => {
                self.frame_ratio = 1.0;
                self.star_strength = 0.0;
            }
            HaloLifecyclePhase::TypingStatic => {
                // 打字退让铁律：流光相位立即冻结停转，180ms 内微星消融为 0、四边细框降至 0.15/0.12，随后锁死 0 fps！
                if static_only {
                    self.frame_ratio = typing_floor_ratio;
                    self.star_strength = 0.0;
                } else {
                    let ratio_diff = (self.frame_ratio - typing_floor_ratio).abs();
                    if ratio_diff > 0.004 || self.star_strength > 0.004 {
                        dynamic_redraw = true;
                        let ratio_step =
                            (1.0 - typing_floor_ratio).max(0.25) * (dt / TYPING_DECAY_SECS);
                        if self.frame_ratio > typing_floor_ratio {
                            self.frame_ratio =
                                (self.frame_ratio - ratio_step).max(typing_floor_ratio);
                        } else {
                            self.frame_ratio =
                                (self.frame_ratio + ratio_step).min(typing_floor_ratio);
                        }
                        self.star_strength = (self.star_strength - dt / TYPING_DECAY_SECS).max(0.0);
                        if (self.frame_ratio - typing_floor_ratio).abs() <= 0.004
                            && self.star_strength <= 0.004
                        {
                            self.frame_ratio = typing_floor_ratio;
                            self.star_strength = 0.0;
                            dynamic_redraw = false;
                            self.steady_frame_committed = false;
                        }
                    } else {
                        self.frame_ratio = typing_floor_ratio;
                        self.star_strength = 0.0;
                    }
                }
            }
            HaloLifecyclePhase::RecoveringIdle => {
                dynamic_redraw = true;
                let ratio_step = (1.0 - typing_floor_ratio).max(0.15) * (dt / TYPING_RECOVER_SECS);
                self.frame_ratio = (self.frame_ratio + ratio_step).min(1.0);
                self.star_strength = (self.star_strength + dt / TYPING_RECOVER_SECS).min(1.0);
                self.flow_phase =
                    (self.flow_phase + dt * input.cfg.flow_speed_cycles_per_sec).rem_euclid(1.0);
                if self.frame_ratio >= 0.996 && self.star_strength >= 0.996 {
                    self.frame_ratio = 1.0;
                    self.star_strength = 1.0;
                    self.phase = HaloLifecyclePhase::IdleFlowing;
                }
            }
            HaloLifecyclePhase::MagicCasting => {
                dynamic_redraw = true;
                self.frame_ratio = 1.20;
                self.star_strength = 1.32;
                let cast_speed = (input.cfg.flow_speed_cycles_per_sec * 4.4).clamp(0.45, 0.85);
                self.flow_phase = (self.flow_phase + dt * cast_speed).rem_euclid(1.0);
            }
            HaloLifecyclePhase::FadingOut => {
                dynamic_redraw = true;
                let step = dt / EXIT_DURATION_SECS;
                self.frame_ratio = (self.frame_ratio - step).max(0.0);
                self.star_strength = (self.star_strength - step).max(0.0);
                if self.frame_ratio <= 0.006 {
                    self.frame_ratio = 0.0;
                    self.star_strength = 0.0;
                    self.phase = HaloLifecyclePhase::Hidden;
                    self.last_contour = None;
                    self.last_target_key = None;
                    self.steady_frame_committed = false;
                    self.last_render_at = None;
                    self.hidden_since = Some(input.now);
                    return HaloStepDirective::HideWindow;
                }
            }
            HaloLifecyclePhase::Hidden => return HaloStepDirective::NoOp,
        }

        let is_steady_static = !dynamic_redraw
            && !was_theme_interpolating
            && !self.backdrop.is_interpolating()
            && !motion_recovering;

        // 专注打字稳态 (0.15/0.12) 与极简静态档稳态：一旦定格帧已提交且无窗口位移，严格锁定 0 fps (NoOp)！
        if is_steady_static && !geometry_moved && self.steady_frame_committed {
            return HaloStepDirective::NoOp;
        }

        if !is_steady_static && !geometry_moved {
            let target_fps = input.cfg.fps_cap.clamp(15, 60);
            let min_frame_gap = Duration::from_secs_f32(1.0 / (target_fps as f32));
            let frame_due = self
                .last_render_at
                .is_none_or(|prev| input.now.saturating_duration_since(prev) >= min_frame_gap);
            if !frame_due {
                return HaloStepDirective::NoOp;
            }
        }

        let Some((l, t, r, b, tier, pid, ref app_name)) = self.last_contour else {
            return HaloStepDirective::HideWindow;
        };

        self.last_render_at = Some(input.now);
        if is_steady_static {
            self.steady_frame_committed = true;
        }

        let frame_alpha =
            (self.frame_ratio * style.idle_frame_opacity * self.motion_attenuation).clamp(0.0, 0.85);

        HaloStepDirective::Render(HaloFrameDescriptor {
            pid,
            app_name: app_name.clone(),
            logical_left: l,
            logical_top: t,
            logical_right: r,
            logical_bottom: b,
            margin_pt: HALO_OUTER_MARGIN_PT,
            tube_width_pt: input.cfg.tube_width_pt,
            corner_radius_pt: input.cfg.corner_radius_pt,
            phase_u: self.flow_phase,
            frame_alpha,
            star_strength: self.star_strength * self.motion_attenuation,
            theme_mix,
            geometry_tier: tier,
            style,
        })
    }
}

/// 圆角矩形有向距离场 (Signed Distance Field)
#[inline]
pub fn sd_rounded_box(px: f32, py: f32, half_w: f32, half_h: f32, r: f32) -> f32 {
    let qx = px.abs() - (half_w - r);
    let qy = py.abs() - (half_h - r);
    let out_x = qx.max(0.0);
    let out_y = qy.max(0.0);
    (out_x * out_x + out_y * out_y).sqrt() + qx.max(qy).min(0.0) - r
}

/// 计算圆角矩形边界点沿顺时针周长的精确归一化弧长坐标 $u \in [0, 1)$（零拐角速度突变）
#[inline]
pub fn rounded_rect_perimeter_u(px: f32, py: f32, half_w: f32, half_h: f32, r: f32) -> f32 {
    let r = r.min(half_w.max(1.0)).min(half_h.max(1.0)).max(0.5);
    let sx = (half_w - r).max(0.0);
    let sy = (half_h - r).max(0.0);
    let top_len = 2.0 * sx;
    let right_len = 2.0 * sy;
    let arc_len = std::f32::consts::FRAC_PI_2 * r;
    let total = 2.0 * (top_len + right_len) + 4.0 * arc_len;
    if total <= 1e-4 {
        return 0.0;
    }

    let s = if px >= sx && py <= -sy {
        let ang = (py + sy).atan2(px - sx);
        let t = ((ang + std::f32::consts::FRAC_PI_2) / std::f32::consts::FRAC_PI_2).clamp(0.0, 1.0);
        top_len + t * arc_len
    } else if px >= sx && py >= sy {
        let ang = (py - sy).atan2(px - sx);
        let t = (ang / std::f32::consts::FRAC_PI_2).clamp(0.0, 1.0);
        top_len + arc_len + right_len + t * arc_len
    } else if px <= -sx && py >= sy {
        let ang = (py - sy).atan2(px + sx);
        let t = ((ang - std::f32::consts::FRAC_PI_2) / std::f32::consts::FRAC_PI_2).clamp(0.0, 1.0);
        top_len + 2.0 * arc_len + right_len + top_len + t * arc_len
    } else if px <= -sx && py <= -sy {
        let ang = (py + sy).atan2(px + sx);
        let t = ((ang + std::f32::consts::PI) / std::f32::consts::FRAC_PI_2).clamp(0.0, 1.0);
        2.0 * top_len + 2.0 * right_len + 3.0 * arc_len + t * arc_len
    } else {
        let dx_edge = half_w - px.abs();
        let dy_edge = half_h - py.abs();
        if dy_edge <= dx_edge {
            if py < 0.0 {
                (px + sx).clamp(0.0, top_len)
            } else {
                top_len + 2.0 * arc_len + right_len + (sx - px).clamp(0.0, top_len)
            }
        } else if px >= 0.0 {
            top_len + arc_len + (py + sy).clamp(0.0, right_len)
        } else {
            2.0 * top_len + 3.0 * arc_len + right_len + (sy - py).clamp(0.0, right_len)
        }
    };

    (s / total).rem_euclid(1.0)
}

/// 单颗慢速微星包络（区别于旧版双彗星长跑马灯：仅 1 颗凝练星珠 + 15% 柔和短丝尾）
#[inline]
fn evaluate_single_micro_star(u: f32, head_u: f32) -> (f32, f32) {
    let behind = (head_u - u).rem_euclid(1.0);
    let ahead = (u - head_u).rem_euclid(1.0);
    let wake = if behind <= 0.15 {
        let norm = 1.0 - behind / 0.15;
        norm * norm
    } else {
        0.0
    };
    let bead = if ahead <= 0.016 {
        let t = 1.0 - ahead / 0.016;
        t * t
    } else if behind <= 0.020 {
        let t = 1.0 - behind / 0.020;
        t * t
    } else {
        0.0
    };
    (wake.max(bead * 0.94), bead)
}

/// 将「轻盈四边全包围柔光细框 + 单颗慢速微星」光栅化为预乘 `BGRA8` 像素缓冲：
/// - 四边基础细丝在 `dist == 0` 处精确呈现 `desc.frame_alpha`（待命 `0.38/0.30`，打字静态 `0.15/0.12`），全周长均匀闭合清晰可见；
/// - 中央镂空区域 `O(1)` 整段跳过，输入框心部像素 Alpha 恒为 `0`。
pub fn rasterize_halo_frame_bgra(
    desc: &HaloFrameDescriptor,
    scale: f32,
    width_px: usize,
    height_px: usize,
    buf: &mut [u8],
) {
    let needed = width_px.saturating_mul(height_px).saturating_mul(4);
    if width_px < 8 || height_px < 8 || buf.len() < needed {
        return;
    }
    buf[..needed].fill(0);
    if desc.frame_alpha <= 0.003 {
        return;
    }

    let s = scale.clamp(1.0, 4.0);
    let margin_px = desc.margin_pt * s;
    let cx = (width_px as f32) * 0.5;
    let cy = (height_px as f32) * 0.5;
    let half_w = ((width_px as f32) * 0.5 - margin_px).max(4.0);
    let half_h = ((height_px as f32) * 0.5 - margin_px).max(4.0);
    let corner_r = (desc.corner_radius_pt * s).min(half_w).min(half_h).max(2.0);

    let half_tube = (desc.tube_width_pt * 0.5 * s).max(0.70);
    let sigma = (desc.style.glow_sigma_pt * s).max(1.0);
    let inv_two_sigma2 = 1.0 / (2.0 * sigma * sigma);
    let glow_reach = (sigma * 2.65 + half_tube + 1.2).min(margin_px + 3.0);

    // 内部完全透明镂空安全矩形 [ix0..ix1, iy0..iy1]，中间大片像素 O(1) 整段跳过
    let inner_clear_x = (half_w - corner_r * 0.35 - glow_reach).max(0.0);
    let inner_clear_y = (half_h - corner_r * 0.35 - glow_reach).max(0.0);
    let ix0 = ((cx - inner_clear_x).ceil() as isize).max(0) as usize;
    let ix1 = ((cx + inner_clear_x).floor() as isize).clamp(0, width_px as isize) as usize;
    let iy0 = ((cy - inner_clear_y).ceil() as isize).max(0) as usize;
    let iy1 = ((cy + inner_clear_y).floor() as isize).clamp(0, height_px as isize) as usize;

    let max_y = match desc.geometry_tier {
        ContourGeometryTier::ExactCard => height_px,
        ContourGeometryTier::CaretEstimated => {
            ((margin_px + glow_reach + half_tube * 2.0).ceil() as usize).min(height_px)
        }
    };

    for py in 0..max_y {
        let fy = (py as f32 + 0.5) - cy;
        let skip_middle = desc.geometry_tier == ContourGeometryTier::ExactCard
            && py >= iy0
            && py < iy1
            && ix1 > ix0;

        let spans: [(usize, usize); 2] = if skip_middle {
            [(0, ix0.min(width_px)), (ix1.min(width_px), width_px)]
        } else {
            [(0, width_px), (0, 0)]
        };

        for (x_start, x_end) in spans {
            if x_start >= x_end {
                continue;
            }
            for px in x_start..x_end {
                let fx = (px as f32 + 0.5) - cx;

                let (dist_abs, u, edge_taper) = match desc.geometry_tier {
                    ContourGeometryTier::ExactCard => {
                        let d = sd_rounded_box(fx, fy, half_w, half_h, corner_r).abs();
                        if d > glow_reach {
                            continue;
                        }
                        (
                            d,
                            rounded_rect_perimeter_u(fx, fy, half_w, half_h, corner_r),
                            1.0f32,
                        )
                    }
                    ContourGeometryTier::CaretEstimated => {
                        let rim_y = -half_h;
                        let dy = (fy - rim_y).abs();
                        if dy > glow_reach || fx.abs() > half_w + glow_reach {
                            continue;
                        }
                        let dx_out = (fx.abs() - half_w).max(0.0);
                        let d = (dx_out * dx_out + dy * dy).sqrt();
                        if d > glow_reach {
                            continue;
                        }
                        let norm_x = ((fx / half_w.max(1.0)) * 0.5 + 0.5).clamp(0.0, 1.0);
                        let taper = (norm_x * std::f32::consts::PI).sin().powf(0.55);
                        (d, norm_x, taper)
                    }
                };

                // 1) 抗锯齿细丝核心 + 紧致柔光微晕（在 dist_abs <= half_tube 处 base_profile == 1.0）
                let core_band =
                    (1.0 - ((dist_abs - half_tube) / (1.05 * s)).clamp(0.0, 1.0)).powi(2);
                let excess = (dist_abs - half_tube * 0.45).max(0.0);
                let outer_glow = (-excess * excess * inv_two_sigma2).exp();
                let base_profile = (0.78 * core_band + 0.22 * outer_glow).min(1.0);

                // 2) 单颗 8s/圈慢速微星增量（打字静态与极简静态时 star_strength == 0，四边完全均匀）
                let (star_wake, star_bead) = if desc.star_strength > 0.004 {
                    evaluate_single_micro_star(u, desc.phase_u)
                } else {
                    (0.0, 0.0)
                };
                let star_lift = desc.star_strength
                    * (0.18 * star_wake * (0.65 * core_band + 0.35 * outer_glow)
                        + 0.07 * star_bead * core_band);

                let raw_alpha = (desc.frame_alpha * base_profile + star_lift) * edge_taper;
                let alpha = raw_alpha.clamp(0.0, 1.0);
                if alpha <= 0.003 {
                    continue;
                }

                // 3) 单色相柔光融合：四边细框保持纯净暖星金/雾靛蓝，仅在微星核处微融珠光/凝墨提亮
                let star_tint =
                    (desc.star_strength * (0.35 * star_wake + 0.65 * star_bead)).clamp(0.0, 1.0);
                let rgb = lerp_rgb(desc.style.frame_rgb, desc.style.star_core_rgb, star_tint);

                let boost = 1.0
                    + (desc.style.additive_bloom_boost - 1.0)
                        * (0.45 * core_band + 0.55 * star_bead * desc.star_strength.min(1.0));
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
        let (px_l, px_t) =
            crate::windows_native::logical_to_phys_global(desc.logical_left, desc.logical_top);
        let (px_r, px_b) =
            crate::windows_native::logical_to_phys_global(desc.logical_right, desc.logical_bottom);
        let metrics =
            crate::windows_native::monitor_metrics_at_phys((px_l + px_r) / 2, (px_t + px_b) / 2);
        let scale = metrics.scale.clamp(1.0, 4.0) as f32;
        let margin_px = (desc.margin_pt * scale).ceil() as i32;

        let win_x = px_l - margin_px;
        let win_y = px_t - margin_px;
        let win_w = (px_r - px_l) + margin_px * 2;
        let win_h = (px_b - px_t) + margin_px * 2;
        if win_w < 24
            || win_h < 20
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

            // Z-Order 夹心锁定：垫于星奈 pet_hwnd 紧后方（Z = pet - 1），前爪自然搭在细丝框上方而其余四边完整露出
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
                width: 32.0,
                height: 32.0,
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
            let margin = desc.margin_pt as f64;
            let qx = desc.logical_left - margin;
            let qy = desc.logical_top - margin;
            let qw = (desc.logical_right - desc.logical_left) + margin * 2.0;
            let qh = (desc.logical_bottom - desc.logical_top) + margin * 2.0;
            if qw < 24.0 || qh < 20.0 || qw > 3840.0 || qh > 2400.0 {
                hide_halo_on_main_thread();
                return;
            }

            let scale = display_backing_scale_at_point(qx + qw * 0.5, qy + qh * 0.5);
            let width_px = ((qw * scale as f64).round() as usize).max(16);
            let height_px = ((qh * scale as f64).round() as usize).max(16);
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

/// 异步运行循环驱动器（单槽合并主线程投递，打字稳态与静态档 0 fps 零主线程投递）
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

        assert_eq!(
            adapt.observe_luma(Some(0.15), &cfg, t0),
            HaloBackdropTheme::Dark
        );
        assert_eq!(adapt.theme_mix(), 0.0);

        for (idx, noisy_y) in [0.48f32, 0.55, 0.44, 0.57].into_iter().enumerate() {
            let now = t0 + Duration::from_secs((idx as u64 + 1) * 2);
            assert_eq!(
                adapt.observe_luma(Some(noisy_y), &cfg, now),
                HaloBackdropTheme::Dark
            );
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
    fn gentle_4sided_halo_flows_at_8s_in_idle_and_freezes_to_015_static_0fps_within_180ms_typing() {
        let cfg = StarlightHaloConfig::default();
        assert!((cfg.flow_speed_cycles_per_sec - 0.125).abs() < 1e-6);
        assert!((cfg.dark_peak_opacity - 0.38).abs() < 1e-6);
        assert!((cfg.light_peak_opacity - 0.30).abs() < 1e-6);
        assert!((cfg.typing_opacity - 0.15).abs() < 1e-6);
        assert!((cfg.light_typing_opacity - 0.12).abs() < 1e-6);

        let mut engine = StarlightHaloEngine::new();
        let t0 = Instant::now();

        // 1) 初次吸附输入框：进入 Entering，并在 450ms 后落入 IdleFlowing（四边底框 0.38 + 单颗 8s/圈微星）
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
        assert!(matches!(d1, HaloStepDirective::Render(_)));
        assert_eq!(engine.phase(), HaloLifecyclePhase::Entering);

        let mut now = t0;
        let mut idle_desc = None;
        for _ in 0..12 {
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
                recent_typing_at: None,
                sampled_backdrop_luma: Some(0.16),
            }) {
                idle_desc = Some(desc);
            }
        }
        assert_eq!(engine.phase(), HaloLifecyclePhase::IdleFlowing);
        let idle_snap = idle_desc.expect("expected IdleFlowing Render");
        assert!((idle_snap.frame_alpha - 0.38).abs() < 0.005);
        assert!((idle_snap.star_strength - 1.0).abs() < 0.005);

        // 2) 用户开始敲字：180ms 内停转微星 (star_strength -> 0.0) 并退让至 0.15 静态细框，随后持续打字锁死 0 fps！
        let mut typing_desc = None;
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
                typing_desc = Some(desc);
            }
        }
        assert_eq!(engine.phase(), HaloLifecyclePhase::TypingStatic);
        let typing_snap = typing_desc.expect("expected settled TypingStatic Render");
        assert!(
            (typing_snap.frame_alpha - 0.15).abs() <= 0.005,
            "expected 0.15 static typing frame on dark UI, got {}",
            typing_snap.frame_alpha
        );
        assert!(
            typing_snap.star_strength <= 0.005,
            "micro-star must dissolve to 0 during typing, got {}",
            typing_snap.star_strength
        );

        // 持续打字 1 秒内 100% 返回 NoOp (0 fps)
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

        // 3) 星奈进入休眠态 (pet_dormant = true) -> 0ms 立即 HideWindow，满 5s 释放缓冲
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
    }

    #[test]
    fn rasterizer_lights_all_four_sides_clearly_keeps_center_hollow_and_protects_caret_tier() {
        let cfg = StarlightHaloConfig::default();
        let w = 240usize;
        let h = 100usize;
        let mut buf = vec![0u8; w * h * 4];

        // 1) ExactCard 待命态 (frame_alpha = 0.38, star_strength = 1.0)：中心透明，上下左右四边均清晰点亮
        let exact_desc = HaloFrameDescriptor {
            pid: 100,
            app_name: "Cursor".into(),
            logical_left: 0.0,
            logical_top: 0.0,
            logical_right: 218.0,
            logical_bottom: 78.0,
            margin_pt: 11.0,
            tube_width_pt: 1.35,
            corner_radius_pt: 11.0,
            phase_u: 0.12,
            frame_alpha: 0.38,
            star_strength: 1.0,
            theme_mix: 0.0,
            geometry_tier: ContourGeometryTier::ExactCard,
            style: evaluate_dual_state_style(0.0, &cfg),
        };
        rasterize_halo_frame_bgra(&exact_desc, 1.0, w, h, &mut buf);
        let center_idx = ((h / 2) * w + (w / 2)) * 4;
        assert_eq!(buf[center_idx + 3], 0, "hollow center must stay 0 alpha");

        let top_rim_a = buf[(11 * w + w / 2) * 4 + 3];
        let bot_rim_a = buf[((h - 12) * w + w / 2) * 4 + 3];
        let left_rim_a = buf[((h / 2) * w + 11) * 4 + 3];
        let right_rim_a = buf[((h / 2) * w + (w - 12)) * 4 + 3];
        assert!(top_rim_a >= 80, "top silk edge must be clearly visible, got {top_rim_a}");
        assert!(bot_rim_a >= 80, "bottom silk edge must be clearly visible, got {bot_rim_a}");
        assert!(left_rim_a >= 80, "left silk edge must be clearly visible, got {left_rim_a}");
        assert!(right_rim_a >= 80, "right silk edge must be clearly visible, got {right_rim_a}");

        for chunk in buf.chunks_exact(4) {
            let a = chunk[3];
            assert!(chunk[0] <= a && chunk[1] <= a && chunk[2] <= a);
        }

        // 2) CaretEstimated 兜底态：仅顶沿发光，下半部分 100% 零像素防穿字
        let caret_desc = HaloFrameDescriptor {
            geometry_tier: ContourGeometryTier::CaretEstimated,
            ..exact_desc
        };
        rasterize_halo_frame_bgra(&caret_desc, 1.0, w, h, &mut buf);
        assert!(buf[(11 * w + w / 2) * 4 + 3] >= 80);
        let lower_half_non_zero = buf[(h / 2) * w * 4..].iter().any(|&b| b != 0);
        assert!(!lower_half_non_zero);
    }
}
