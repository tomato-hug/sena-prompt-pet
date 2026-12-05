//! 原生无侵入「星光霓虹描边特效」（Starlight Neon Halo）与背景自适应双态配色管线：
//! - **零侵入合成载体**：
//!   - Windows：独立 `WS_POPUP` 分层透传窗口 (`WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST`)
//!     + `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)`（天然免疫自身辉光采样反馈与录屏干扰）+ `CreateDIBSection` 32bpp 预乘 Alpha + `UpdateLayeredWindow`；
//!   - macOS：独立无焦点穿透 `NSPanel` (`NSWindowStyleMaskNonactivatingPanel`, `ignoresMouseEvents = true`, `level = 24` 严格垫于 `pet` `level = 25` 之下)
//!     + `CGBitmapContext` / `CALayer.contents`，**零 `ScreenCaptureKit` / `CGWindowListCreateImage` 调用**，严守零「屏幕录制」权限红线。
//! - **运动学解耦与形态分级**：
//!   - 描边与目标输入框外框 `1:1` 零延迟同步，支持宿主窗口裁剪与快速拖拽动态衰减防残影；
//!   - `ExactCard` 高置信外框渲染四边闭合圆角流动星光，`CaretEstimated` 插入符估算框自动降级为顶沿短流光防穿字；
//!   - 星奈进入休眠态 (`pet_dormant`)、密码框/终端硬否决、独占全屏或遮挡时立即隐去，闲置 5s 自动释放像素缓冲。
//! - **背景自适应双态配色**：
//!   - 深色背景态（青冰霓虹 `#5EEAD4` + 流星金 `#FDE68A` + 樱粉尾迹 `#F472B6`，宽距外发光 $\sigma=5.8\text{pt}$ 增亮混合包络）；
//!   - 浅色背景态（皇室钴蓝 `#4F46E5` + 星芒紫晶 `#9333EA` + 琥珀暖金 `#D97706`，紧致琉璃墨感 $\sigma=2.4\text{pt}$ 高对比混合包络）；
//!   - Rec.709 相对亮度中位数 + 施密特双阈值迟滞 (`0.42 / 0.58`) + `1.5s` 切换冷却 + `420ms` 连续插值，根治临界震荡与跳变。

use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

const HALO_OUTER_MARGIN_PT: f32 = 14.0;
const ENTER_DURATION_SECS: f32 = 0.18;
const EXIT_DURATION_SECS: f32 = 0.22;
const THEME_CROSSFADE_SECS: f32 = 0.42;
const THEME_SWITCH_COOLDOWN: Duration = Duration::from_millis(1500);
const CALM_TYPING_IDLE_THRESHOLD: Duration = Duration::from_secs(3);
const HIDDEN_BUFFER_RELEASE_DELAY: Duration = Duration::from_secs(5);
const FAST_DRAG_ATTENUATION_JUMP_PT: f64 = 18.0;
const FAST_DRAG_RECOVERY_SECS: f32 = 0.095;
const MAX_HALO_SURFACE_DIM_PX: i32 = 3840;
const MAX_HALO_SURFACE_AREA_PX: usize = 3840 * 2160;

fn default_true() -> bool {
    true
}

fn default_fps_cap() -> u8 {
    30
}

fn default_flow_speed() -> f32 {
    0.24
}

fn default_tube_width_pt() -> f32 {
    2.0
}

fn default_corner_radius_pt() -> f32 {
    11.0
}

fn default_dark_peak_opacity() -> f32 {
    0.90
}

fn default_light_peak_opacity() -> f32 {
    0.80
}

fn default_luma_enter_dark() -> f32 {
    0.42
}

fn default_luma_enter_light() -> f32 {
    0.58
}

/// 输入框外框几何置信分级：区分精确控件矩形与 Win32 插入符推算框
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ContourGeometryTier {
    /// UIA / AX 精确外框：绘制完整四边闭合圆角星光霓虹管
    #[default]
    ExactCard,
    /// Win32 Caret 估算框（微信 Duilib / 自绘 UI 兜底）：仅绘制顶沿短流光，绝不向下画竖线穿透聊天文字
    CaretEstimated,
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

/// 可持久化的星光霓虹描边配置项
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StarlightHaloConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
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
            enabled: true,
            fps_cap: default_fps_cap(),
            flow_speed_cycles_per_sec: default_flow_speed(),
            tube_width_pt: default_tube_width_pt(),
            corner_radius_pt: default_corner_radius_pt(),
            dark_peak_opacity: default_dark_peak_opacity(),
            light_peak_opacity: default_light_peak_opacity(),
            theme_override: HaloThemeOverride::Auto,
            luma_enter_dark: default_luma_enter_dark(),
            luma_enter_light: default_luma_enter_light(),
        }
    }
}

impl StarlightHaloConfig {
    pub fn sanitized(mut self) -> Self {
        self.fps_cap = self.fps_cap.clamp(15, 60);
        self.flow_speed_cycles_per_sec = if self.flow_speed_cycles_per_sec.is_finite() {
            self.flow_speed_cycles_per_sec.clamp(0.05, 1.20)
        } else {
            default_flow_speed()
        };
        self.tube_width_pt = if self.tube_width_pt.is_finite() {
            self.tube_width_pt.clamp(1.2, 4.0)
        } else {
            default_tube_width_pt()
        };
        self.corner_radius_pt = if self.corner_radius_pt.is_finite() {
            self.corner_radius_pt.clamp(4.0, 24.0)
        } else {
            default_corner_radius_pt()
        };
        self.dark_peak_opacity = if self.dark_peak_opacity.is_finite() {
            self.dark_peak_opacity.clamp(0.15, 1.0)
        } else {
            default_dark_peak_opacity()
        };
        self.light_peak_opacity = if self.light_peak_opacity.is_finite() {
            self.light_peak_opacity.clamp(0.15, 1.0)
        } else {
            default_light_peak_opacity()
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

/// 施密特双阈值迟滞 + 冷却防抖背景状态机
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

/// 双态配色视觉参数快照（用于在深浅背景间无跳变插值色相、亮度、发光半径与光学混合增益）
#[derive(Debug, Clone, Copy)]
pub struct EvaluatedHaloStyle {
    pub base_rgb: [f32; 3],
    pub comet_head_rgb: [f32; 3],
    pub comet_core_rgb: [f32; 3],
    pub comet_tail_rgb: [f32; 3],
    pub glow_sigma_pt: f32,
    pub peak_opacity: f32,
    /// 模拟 Additive Screen (`>1.0`) vs Crisp Normal Ink (`1.0`) 的预乘色彩发光推进系数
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
    // 深色态：青冰霓虹 #5EEAD4 + 星芒流金 #FDE68A + 炽白核心 #FFFDF7 + 樱粉星尾 #F472B6（高辉度宽泛光）
    let dark_base = [94.0 / 255.0, 234.0 / 255.0, 212.0 / 255.0];
    let dark_head = [253.0 / 255.0, 230.0 / 255.0, 138.0 / 255.0];
    let dark_core = [255.0 / 255.0, 253.0 / 255.0, 247.0 / 255.0];
    let dark_tail = [244.0 / 255.0, 114.0 / 255.0, 182.0 / 255.0];

    // 浅色态：皇室钴蓝 #4F46E5 + 星芒紫晶 #9333EA + 琥珀暖金 #D97706 + 莓红尾迹 #DB2777（低明度高饱和琉璃墨感）
    let light_base = [79.0 / 255.0, 70.0 / 255.0, 229.0 / 255.0];
    let light_head = [147.0 / 255.0, 51.0 / 255.0, 234.0 / 255.0];
    let light_core = [217.0 / 255.0, 119.0 / 255.0, 6.0 / 255.0];
    let light_tail = [219.0 / 255.0, 39.0 / 255.0, 119.0 / 255.0];

    EvaluatedHaloStyle {
        base_rgb: lerp_rgb(dark_base, light_base, t),
        comet_head_rgb: lerp_rgb(dark_head, light_head, t),
        comet_core_rgb: lerp_rgb(dark_core, light_core, t),
        comet_tail_rgb: lerp_rgb(dark_tail, light_tail, t),
        glow_sigma_pt: lerp_f32(5.8, 2.4, t),
        peak_opacity: lerp_f32(cfg.dark_peak_opacity, cfg.light_peak_opacity, t),
        additive_bloom_boost: lerp_f32(1.36, 1.0, t),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HaloLifecyclePhase {
    Hidden,
    Entering,
    FlowingActive,
    FlowingCalm,
    FadingOut,
}

/// 渲染帧描述（逻辑与物理无关的几何+动画参数，供主线程原生合成器光栅化提交）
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
    pub recent_typing_at: Option<Instant>,
    pub sampled_backdrop_luma: Option<f32>,
}

/// 星光霓虹描边主状态机（纯确定性状态迁移，零平台 UI 线程耦合）
pub struct StarlightHaloEngine {
    phase: HaloLifecyclePhase,
    envelope: f32,
    flow_phase: f32,
    motion_attenuation: f32,
    backdrop: BackdropAdaptationState,
    last_contour: Option<(f64, f64, f64, f64, ContourGeometryTier, i32, String)>,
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
            envelope: 0.0,
            flow_phase: 0.0,
            motion_attenuation: 1.0,
            backdrop: BackdropAdaptationState::default(),
            last_contour: None,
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
            || input.vetoed_immediate;

        if hard_suppress {
            let was_visible = self.phase != HaloLifecyclePhase::Hidden || !self.surface_released;
            self.phase = HaloLifecyclePhase::Hidden;
            self.envelope = 0.0;
            self.motion_attenuation = 1.0;
            self.last_contour = None;
            self.last_render_at = None;
            if self.hidden_since.is_none() {
                self.hidden_since = Some(input.now);
            }
            if was_visible && !self.surface_released {
                if let Some(since) = self.hidden_since {
                    if input.now.saturating_duration_since(since) >= HIDDEN_BUFFER_RELEASE_DELAY {
                        self.surface_released = true;
                        return HaloStepDirective::ReleaseSurfaceMemory;
                    }
                }
                return HaloStepDirective::HideWindow;
            }
            return HaloStepDirective::NoOp;
        }

        let valid_contour = if input.optimizer_open || input.occluded_by_other_window {
            None
        } else {
            input
                .contour
                .as_ref()
                .and_then(|c| c.clipped_logical_rect().map(|r| (r, c)))
        };

        let dt = input.dt_secs.clamp(0.001, 0.20);
        self.backdrop
            .observe_luma(input.sampled_backdrop_luma, input.cfg, input.now);

        let mut geometry_moved = false;
        if let Some(((l, t, r, b), meta)) = valid_contour {
            if let Some((pl, pt, pr, pb, prev_tier, prev_pid, _)) = self.last_contour.as_ref() {
                let jump = (l - *pl)
                    .abs()
                    .max((t - *pt).abs())
                    .max((r - *pr).abs())
                    .max((b - *pb).abs());
                if jump >= 0.5 || *prev_tier != meta.geometry_tier || *prev_pid != meta.pid {
                    geometry_moved = true;
                }
                if *prev_pid == meta.pid && jump > FAST_DRAG_ATTENUATION_JUMP_PT {
                    self.motion_attenuation = 0.32;
                }
            } else {
                geometry_moved = true;
            }
            self.last_contour = Some((
                l,
                t,
                r,
                b,
                meta.geometry_tier,
                meta.pid,
                meta.app_name.clone(),
            ));
            self.hidden_since = None;
            self.surface_released = false;

            let typing_recently = input.recent_typing_at.is_some_and(|ts| {
                input.now.saturating_duration_since(ts) <= CALM_TYPING_IDLE_THRESHOLD
            });

            match self.phase {
                HaloLifecyclePhase::Hidden | HaloLifecyclePhase::FadingOut => {
                    self.phase = HaloLifecyclePhase::Entering;
                }
                HaloLifecyclePhase::Entering => {
                    if self.envelope >= 0.995 {
                        self.envelope = 1.0;
                        self.phase = if typing_recently {
                            HaloLifecyclePhase::FlowingActive
                        } else {
                            HaloLifecyclePhase::FlowingCalm
                        };
                    }
                }
                HaloLifecyclePhase::FlowingActive | HaloLifecyclePhase::FlowingCalm => {
                    self.phase = if typing_recently {
                        HaloLifecyclePhase::FlowingActive
                    } else {
                        HaloLifecyclePhase::FlowingCalm
                    };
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
                HaloLifecyclePhase::Entering
                | HaloLifecyclePhase::FlowingActive
                | HaloLifecyclePhase::FlowingCalm => {
                    self.phase = HaloLifecyclePhase::FadingOut;
                }
                HaloLifecyclePhase::FadingOut => {}
            }
        }

        // 推进包络、运动恢复与流动相位
        match self.phase {
            HaloLifecyclePhase::Entering => {
                self.envelope = (self.envelope + dt / ENTER_DURATION_SECS).min(1.0);
                if self.envelope >= 0.995 {
                    self.envelope = 1.0;
                    let typing_recently = input.recent_typing_at.is_some_and(|ts| {
                        input.now.saturating_duration_since(ts) <= CALM_TYPING_IDLE_THRESHOLD
                    });
                    self.phase = if typing_recently {
                        HaloLifecyclePhase::FlowingActive
                    } else {
                        HaloLifecyclePhase::FlowingCalm
                    };
                }
            }
            HaloLifecyclePhase::FlowingActive | HaloLifecyclePhase::FlowingCalm => {
                self.envelope = 1.0;
            }
            HaloLifecyclePhase::FadingOut => {
                self.envelope = (self.envelope - dt / EXIT_DURATION_SECS).max(0.0);
                if self.envelope <= 0.005 {
                    self.envelope = 0.0;
                    self.phase = HaloLifecyclePhase::Hidden;
                    self.last_contour = None;
                    self.last_render_at = None;
                    self.hidden_since = Some(input.now);
                    return HaloStepDirective::HideWindow;
                }
            }
            HaloLifecyclePhase::Hidden => return HaloStepDirective::NoOp,
        }

        if self.motion_attenuation < 1.0 {
            self.motion_attenuation =
                (self.motion_attenuation + dt / FAST_DRAG_RECOVERY_SECS).min(1.0);
        }

        let speed_scale = if self.phase == HaloLifecyclePhase::FlowingCalm {
            0.68
        } else {
            1.0
        };
        self.flow_phase =
            (self.flow_phase + dt * input.cfg.flow_speed_cycles_per_sec * speed_scale).rem_euclid(1.0);
        let theme_mix = self.backdrop.advance_interpolation(dt);

        // 动态帧率门控：几何跳变时立即重绘（零延迟跟窗），稳态按 Active (fps_cap) / Calm (min 20fps) 节流
        let target_fps = match self.phase {
            HaloLifecyclePhase::FlowingCalm => input.cfg.fps_cap.min(20).max(12),
            _ => input.cfg.fps_cap.clamp(15, 60),
        };
        let min_frame_gap = Duration::from_secs_f32(1.0 / (target_fps as f32));
        let render_due = geometry_moved
            || self
                .last_render_at
                .is_none_or(|prev| input.now.saturating_duration_since(prev) >= min_frame_gap);
        if !render_due {
            return HaloStepDirective::NoOp;
        }
        self.last_render_at = Some(input.now);

        let Some((l, t, r, b, tier, pid, ref app_name)) = self.last_contour else {
            return HaloStepDirective::HideWindow;
        };

        let ease_env = 1.0 - (1.0 - self.envelope).powi(2);
        let style = evaluate_dual_state_style(theme_mix, input.cfg);
        let calm_alpha_factor = if self.phase == HaloLifecyclePhase::FlowingCalm {
            0.84
        } else {
            1.0
        };
        let master_alpha =
            (ease_env * style.peak_opacity * calm_alpha_factor * self.motion_attenuation)
                .clamp(0.0, 1.0);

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
            master_alpha,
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
        // 右上圆角: (-pi/2 -> 0)
        let ang = (py + sy).atan2(px - sx);
        let t = ((ang + std::f32::consts::FRAC_PI_2) / std::f32::consts::FRAC_PI_2).clamp(0.0, 1.0);
        top_len + t * arc_len
    } else if px >= sx && py >= sy {
        // 右下圆角: (0 -> pi/2)
        let ang = (py - sy).atan2(px - sx);
        let t = (ang / std::f32::consts::FRAC_PI_2).clamp(0.0, 1.0);
        top_len + arc_len + right_len + t * arc_len
    } else if px <= -sx && py >= sy {
        // 左下圆角: (pi/2 -> pi)
        let ang = (py - sy).atan2(px + sx);
        let t = ((ang - std::f32::consts::FRAC_PI_2) / std::f32::consts::FRAC_PI_2).clamp(0.0, 1.0);
        top_len + 2.0 * arc_len + right_len + top_len + t * arc_len
    } else if px <= -sx && py <= -sy {
        // 左上圆角: (-pi -> -pi/2)
        let ang = (py + sy).atan2(px + sx);
        let t = ((ang + std::f32::consts::PI) / std::f32::consts::FRAC_PI_2).clamp(0.0, 1.0);
        2.0 * top_len + 2.0 * right_len + 3.0 * arc_len + t * arc_len
    } else {
        // 四条直边区域：按外法向投影归属
        let dx_edge = half_w - px.abs();
        let dy_edge = half_h - py.abs();
        if dy_edge <= dx_edge {
            if py < 0.0 {
                // 顶边（左 -> 右）
                (px + sx).clamp(0.0, top_len)
            } else {
                // 底边（右 -> 左）
                top_len + 2.0 * arc_len + right_len + (sx - px).clamp(0.0, top_len)
            }
        } else if px >= 0.0 {
            // 右边（上 -> 下）
            top_len + arc_len + (py + sy).clamp(0.0, right_len)
        } else {
            // 左边（下 -> 上）
            2.0 * top_len + 3.0 * arc_len + right_len + (sy - py).clamp(0.0, right_len)
        }
    };

    (s / total).rem_euclid(1.0)
}

/// 单颗流动星光彗星包络：不对称流线长尾 + 高亮星核脉冲
#[inline]
fn evaluate_starlight_comet(u: f32, head_u: f32) -> (f32, f32) {
    // delta = (head_u - u) mod 1.0: 0 表示彗星最前端，(0, tail_len) 表示沿逆流动方向的星尘拖尾
    let behind = (head_u - u).rem_euclid(1.0);
    let ahead = (u - head_u).rem_euclid(1.0);
    let tail = if behind <= 0.30 {
        let norm = 1.0 - behind / 0.30;
        norm * norm * (0.85 + 0.15 * norm)
    } else {
        0.0
    };
    let head_flare = if ahead <= 0.022 {
        let t = 1.0 - ahead / 0.022;
        t * t
    } else if behind <= 0.026 {
        let t = 1.0 - behind / 0.026;
        t * t
    } else {
        0.0
    };
    (tail.max(head_flare * 0.92), head_flare)
}

/// 将星光霓虹环光栅化为预乘 `BGRA8` 像素缓冲（Windows `DIBSection` 与 macOS `kCGBitmapByteOrder32Little` 零拷贝同构）：
/// 采用「外框环带稀疏扫描」，完全跳过中央镂空区域，常规输入框单帧光栅化耗时 `< 0.15ms`。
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
    if desc.master_alpha <= 0.004 {
        return;
    }

    let s = scale.clamp(1.0, 4.0);
    let margin_px = desc.margin_pt * s;
    let cx = (width_px as f32) * 0.5;
    let cy = (height_px as f32) * 0.5;
    let half_w = ((width_px as f32) * 0.5 - margin_px).max(4.0);
    let half_h = ((height_px as f32) * 0.5 - margin_px).max(4.0);
    let corner_r = (desc.corner_radius_pt * s).min(half_w).min(half_h).max(2.0);

    let half_tube = (desc.tube_width_pt * 0.5 * s).max(0.85);
    let sigma = (desc.style.glow_sigma_pt * s).max(1.2);
    let inv_two_sigma2 = 1.0 / (2.0 * sigma * sigma);
    let glow_reach = (sigma * 2.75 + half_tube + 1.5).min(margin_px + 4.0);

    // 计算内部完全透明镂空安全矩形 [ix0..ix1, iy0..iy1]，中间大片像素 O(1) 整段跳过！
    let inner_clear_x = (half_w - corner_r * 0.35 - glow_reach).max(0.0);
    let inner_clear_y = (half_h - corner_r * 0.35 - glow_reach).max(0.0);
    let ix0 = ((cx - inner_clear_x).ceil() as isize).max(0) as usize;
    let ix1 = ((cx + inner_clear_x).floor() as isize).clamp(0, width_px as isize) as usize;
    let iy0 = ((cy - inner_clear_y).ceil() as isize).max(0) as usize;
    let iy1 = ((cy + inner_clear_y).floor() as isize).clamp(0, height_px as isize) as usize;

    let max_y = match desc.geometry_tier {
        ContourGeometryTier::ExactCard => height_px,
        ContourGeometryTier::CaretEstimated => {
            // 仅渲染顶沿流光带，绝不向下画左右竖边与底边穿过自绘聊天文字
            ((margin_px + glow_reach + half_tube * 2.0).ceil() as usize).min(height_px)
        }
    };

    let head1 = desc.phase_u;
    let head2 = (desc.phase_u + 0.5).rem_euclid(1.0);

    for py in 0..max_y {
        let fy = (py as f32 + 0.5) - cy;
        let skip_middle =
            desc.geometry_tier == ContourGeometryTier::ExactCard && py >= iy0 && py < iy1 && ix1 > ix0;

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
                        (d, rounded_rect_perimeter_u(fx, fy, half_w, half_h, corner_r), 1.0f32)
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
                        // 两端余弦平滑渐隐，形成悬浮顶沿霓虹流光条
                        let taper = (norm_x * std::f32::consts::PI).sin().powf(0.65);
                        (d, norm_x, taper)
                    }
                };

                // 1) 霓虹灯管抗锯齿核心 + 高斯软辉光包络
                let core_band = (1.0 - ((dist_abs - half_tube) / 1.15).clamp(0.0, 1.0)).powi(2);
                let excess = (dist_abs - half_tube * 0.45).max(0.0);
                let outer_glow = (-excess * excess * inv_two_sigma2).exp();

                // 2) 双星光彗星沿边框流动调制
                let (c1_body, c1_spark) = evaluate_starlight_comet(u, head1);
                let (c2_body, c2_spark) = evaluate_starlight_comet(u, head2);
                let comet_body = c1_body.max(c2_body * 0.82);
                let spark = c1_spark.max(c2_spark * 0.78);

                // 基础呼吸底环 (0.24) + 流光星带推进 (0.76)
                let flow_energy = 0.24 + 0.76 * comet_body;
                let raw_alpha = (core_band * (0.48 + 0.52 * comet_body)
                    + outer_glow * (0.16 + 0.46 * comet_body)
                    + spark * core_band * 0.32)
                    * flow_energy.sqrt()
                    * edge_taper
                    * desc.master_alpha;

                let alpha = raw_alpha.clamp(0.0, 1.0);
                if alpha <= 0.004 {
                    continue;
                }

                // 3) 色彩分层合成：底环 -> 樱粉/莓红尾迹 -> 流金/紫晶彗头 -> 炽白/暖金星核
                let tail_weight = (comet_body * (1.0 - spark)).clamp(0.0, 1.0);
                let mut rgb = lerp_rgb(desc.style.base_rgb, desc.style.comet_tail_rgb, tail_weight * 0.55);
                rgb = lerp_rgb(rgb, desc.style.comet_head_rgb, comet_body.powf(1.35));
                rgb = lerp_rgb(rgb, desc.style.comet_core_rgb, (spark * core_band).clamp(0.0, 1.0));

                // 深色背景态通过预乘色彩发光推进模拟 Additive Screen 霓虹泛光，浅色背景态保持 1.0 紧致琉璃墨色
                let boost = 1.0 + (desc.style.additive_bloom_boost - 1.0) * (0.45 * core_band + 0.55 * spark);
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
        SetWindowPos, ShowWindow, UpdateLayeredWindow, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOSIZE, SW_HIDE, SW_SHOWNOACTIVATE, ULW_ALPHA, WDA_EXCLUDEFROMCAPTURE, WNDCLASSW,
        WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
        WS_POPUP,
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
                    biHeight: -h, // top-down DIBSection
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

        // 关键防自激与防录屏打扰：使 BitBlt / OBS / 屏幕共享完全穿透此光环窗口！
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

            // Z-Order 夹心锁定：严格垫在星奈 pet_hwnd 紧后方（Z = pet - 1），确保星奈前爪自然搭在霓虹灯管前方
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

    /// 排除自身窗口的 12 点 2x2 微区像素采样（<= 2Hz 调用，单次耗时 < 0.15ms）
    pub fn sample_backdrop_luma(contour: &ComposerContourSnapshot) -> Option<f32> {
        let (l, t, r, b) = contour.clipped_logical_rect()?;
        let (px_l, px_t) = crate::windows_native::logical_to_phys_global(l, t);
        let (px_r, px_b) = crate::windows_native::logical_to_phys_global(r, b);
        let w = (px_r - px_l).max(16);
        let h = (px_b - px_t).max(16);

        // 8 个框内边缘点（感知输入框底色）+ 4 个框外紧邻点（感知宿主面板背景）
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

    // kCGImageAlphaPremultipliedFirst (2) | kCGBitmapByteOrder32Little (2 << 12 = 0x2000) -> BGRA8 premultiplied
    const K_CG_BITMAP_BGRA8_PREMUL: u32 = 2 | (2 << 12);
    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    // Level 24 sits strictly below Sena pet window (level 25) and optimizer (level 26), above normal apps (0..20)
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
        // NSWindowStyleMaskBorderless (0) | NSWindowStyleMaskNonactivatingPanel (1 << 7), NSBackingStoreBuffered (2)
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

        // CanJoinAllSpaces (1<<0) | Stationary (1<<4) | IgnoresCycle (1<<6) | FullScreenAuxiliary (1<<8)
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

                // 禁用 CALayer 隐式淡入与位移动画，确保窗口跟随 0 滞后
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

    /// macOS 零「屏幕录制」权限明暗感知：读取系统 `AppleInterfaceStyle` + 已知恒定深浅色宿主启发式判定
    pub fn sample_backdrop_luma(contour: &ComposerContourSnapshot) -> Option<f32> {
        let lower_app = contour.app_name.trim().to_ascii_lowercase();
        // 默认以深色编辑器为主的 AI IDE 宿主偏向深色外观；若系统切浅色仍结合系统全局外观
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
    pub fn sample_backdrop_luma(_contour: &ComposerContourSnapshot) -> Option<f32> {
        Some(0.20)
    }
}

/// 异步运行循环驱动器（单槽合并主线程投递，绝不反压或阻塞 8ms 按键音效轮询）
pub(crate) struct HaloRuntimeDriver {
    engine: StarlightHaloEngine,
    last_step_at: Instant,
    last_backdrop_sample_at: Option<Instant>,
    cached_luma: Option<f32>,
    cached_occluded: bool,
    last_occlusion_check_at: Option<Instant>,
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
            host_win_logical: Some((100.0, 60.0, 1200.0, 920.0)),
            geometry_tier: tier,
        }
    }

    #[test]
    fn schmitt_hysteresis_and_cooldown_eliminate_borderline_luma_oscillation() {
        let cfg = StarlightHaloConfig::default();
        let t0 = Instant::now();
        let mut adapt = BackdropAdaptationState::default();

        // 初始深色背景 (Y = 0.15) -> Dark, mix = 0.0
        assert_eq!(adapt.observe_luma(Some(0.15), &cfg, t0), HaloBackdropTheme::Dark);
        assert_eq!(adapt.theme_mix(), 0.0);

        // 在死区 [0.42, 0.58] 内来回波动 (0.48 -> 0.55 -> 0.44 -> 0.57) 绝不触发翻转！
        for (idx, noisy_y) in [0.48f32, 0.55, 0.44, 0.57].into_iter().enumerate() {
            let now = t0 + Duration::from_secs((idx as u64 + 1) * 2);
            assert_eq!(adapt.observe_luma(Some(noisy_y), &cfg, now), HaloBackdropTheme::Dark);
        }

        // 跨越 0.58 上阈值 (Y = 0.82) -> 切换至 Light，且 420ms 连续线性过渡无跳变
        let switch_at = t0 + Duration::from_secs(12);
        assert_eq!(
            adapt.observe_luma(Some(0.82), &cfg, switch_at),
            HaloBackdropTheme::Light
        );
        let m1 = adapt.advance_interpolation(0.21);
        assert!((m1 - 0.5).abs() < 0.03, "expected ~0.5 halfway mix, got {m1}");

        // 1.5s 冷却期内即便切回极黑 (Y = 0.05) 也不发生闪烁回跳
        assert_eq!(
            adapt.observe_luma(Some(0.05), &cfg, switch_at + Duration::from_millis(600)),
            HaloBackdropTheme::Light
        );

        let m2 = adapt.advance_interpolation(0.25);
        assert_eq!(m2, 1.0);

        // 冷却结束后跨过 0.42 下阈值 -> 平滑切回 Dark
        assert_eq!(
            adapt.observe_luma(Some(0.12), &cfg, switch_at + Duration::from_millis(1600)),
            HaloBackdropTheme::Dark
        );
    }

    #[test]
    fn halo_engine_respects_dormant_veto_calm_throttle_and_5s_buffer_release() {
        let cfg = StarlightHaloConfig::default();
        let mut engine = StarlightHaloEngine::new();
        let t0 = Instant::now();

        // 1) 识别到输入框 -> Entering 并立即输出首帧 Render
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
            recent_typing_at: Some(t0),
            sampled_backdrop_luma: Some(0.16),
        });
        assert!(matches!(d1, HaloStepDirective::Render(_)));
        assert_eq!(engine.phase(), HaloLifecyclePhase::Entering);

        // 推进 200ms 完成渐显 -> FlowingActive
        let mut now = t0 + Duration::from_millis(200);
        let _ = engine.step(HaloStepInput {
            now,
            dt_secs: 0.20,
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
            recent_typing_at: Some(t0),
            sampled_backdrop_luma: Some(0.16),
        });
        assert_eq!(engine.phase(), HaloLifecyclePhase::FlowingActive);

        // 2) 停手超过 3s 但仍趴墙 -> 自动降频至 FlowingCalm (<=20fps)
        now = t0 + Duration::from_millis(3400);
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
            recent_typing_at: Some(t0),
            sampled_backdrop_luma: Some(0.16),
        });
        assert_eq!(engine.phase(), HaloLifecyclePhase::FlowingCalm);

        // 3) 星奈双击右键进入休眠态 (pet_dormant = true) -> 0ms 立即触发 HideWindow，绝不残留在输入框上！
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
            recent_typing_at: Some(t0),
            sampled_backdrop_luma: Some(0.16),
        });
        assert!(matches!(dormant_hide, HaloStepDirective::HideWindow));
        assert_eq!(engine.phase(), HaloLifecyclePhase::Hidden);

        // 4) 隐藏满 5s 后自动触发 ReleaseSurfaceMemory 回收显存/内存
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
            recent_typing_at: None,
            sampled_backdrop_luma: None,
        });
        assert!(matches!(rel, HaloStepDirective::ReleaseSurfaceMemory));
        assert!(engine.is_idle_hidden());
    }

    #[test]
    fn rasterizer_keeps_center_hollow_and_caret_estimated_tier_never_draws_bottom_or_sides() {
        let cfg = StarlightHaloConfig::default();
        let w = 240usize;
        let h = 100usize;
        let mut buf = vec![0u8; w * h * 4];

        // 1) ExactCard: 中心区域透明 (alpha == 0)，四边均有非零发光像素，且满足预乘不变量 B,G,R <= A
        let exact_desc = HaloFrameDescriptor {
            pid: 100,
            app_name: "Cursor".into(),
            logical_left: 0.0,
            logical_top: 0.0,
            logical_right: 212.0,
            logical_bottom: 72.0,
            margin_pt: 14.0,
            tube_width_pt: 2.0,
            corner_radius_pt: 10.0,
            phase_u: 0.15,
            master_alpha: 0.90,
            theme_mix: 0.0,
            geometry_tier: ContourGeometryTier::ExactCard,
            style: evaluate_dual_state_style(0.0, &cfg),
        };
        rasterize_halo_frame_bgra(&exact_desc, 1.0, w, h, &mut buf);
        let center_idx = ((h / 2) * w + (w / 2)) * 4;
        assert_eq!(buf[center_idx + 3], 0, "hollow center must stay 100% transparent");

        let top_rim_idx = (14 * w + w / 2) * 4;
        let bot_rim_idx = ((h - 15) * w + w / 2) * 4;
        assert!(buf[top_rim_idx + 3] > 20, "ExactCard top rim must be lit");
        assert!(buf[bot_rim_idx + 3] > 20, "ExactCard bottom rim must be lit");
        for chunk in buf.chunks_exact(4) {
            let a = chunk[3];
            assert!(chunk[0] <= a && chunk[1] <= a && chunk[2] <= a);
        }

        // 2) CaretEstimated: 仅顶沿发光，下半部分 (y >= h/2) 100% 为零透明像素防穿字！
        let caret_desc = HaloFrameDescriptor {
            geometry_tier: ContourGeometryTier::CaretEstimated,
            ..exact_desc
        };
        rasterize_halo_frame_bgra(&caret_desc, 1.0, w, h, &mut buf);
        assert!(buf[top_rim_idx + 3] > 20, "CaretEstimated top streamer must be lit");
        let lower_half_non_zero = buf[(h / 2) * w * 4..].iter().any(|&b| b != 0);
        assert!(
            !lower_half_non_zero,
            "CaretEstimated tier must never draw side/bottom strokes across chat text"
        );
    }
}
