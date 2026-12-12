use serde::{Deserialize, Serialize};

/// 桌宠空间姿态模式（与点击分发、弹窗展示及音频子系统完全解耦）
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PetSpatialMode {
    FreeDesktop,
    WallPerched,
}

/// 右键 / Option+左键 分部位差异化触摸区域（严禁抢占普通左键打开提示词优化面板通道）
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PetTouchZone {
    Head,
    Cheek,
    Tail,
}

impl PetTouchZone {
    pub fn from_name(raw: &str) -> Self {
        match raw.trim() {
            "cheek" => Self::Cheek,
            "tail" => Self::Tail,
            _ => Self::Head,
        }
    }
}

pub const PET_LOGICAL_WIDTH: f64 = 180.0;
pub const PET_LOGICAL_HEIGHT: f64 = 220.0;
pub const PERCHED_VISIBLE_TOP_Y: f64 = 42.0;
pub const PERCHED_RIM_CLIP_Y: f64 = 179.0;

/// 纯确定性桌宠不透明热区判定（逻辑像素坐标系，原点为 pet 窗口左上角）：
/// - `WallPerched`（贴墙扒边态）：完整覆盖星奈直立看屏幕敲键盘精灵的狐耳顶端至键盘底沿 `y ∈ [42.0, 179.0]`，
///   同时保证 `y > 179.0` 外部输入框重叠带与 `y < 42.0` 顶部留白 100% 穿透；
/// - `FreeDesktop`（自由桌面态）：角色主体与尾巴区域捕获鼠标，四周透明边缘穿透。
#[inline]
pub fn pet_window_opaque_hit_logical(rel_x: f64, rel_y: f64, mode: PetSpatialMode) -> bool {
    if !rel_x.is_finite()
        || !rel_y.is_finite()
        || !(0.0..=PET_LOGICAL_WIDTH).contains(&rel_x)
        || !(0.0..=PET_LOGICAL_HEIGHT).contains(&rel_y)
    {
        return false;
    }

    match mode {
        PetSpatialMode::WallPerched => {
            if !(PERCHED_VISIBLE_TOP_Y..=PERCHED_RIM_CLIP_Y).contains(&rel_y) {
                return false;
            }
            let in_body = (34.0..=152.0).contains(&rel_x);
            let in_tail = (18.0..=74.0).contains(&rel_x) && rel_y >= 92.0;
            in_body || in_tail
        }
        PetSpatialMode::FreeDesktop => {
            let in_body = (28.0..=154.0).contains(&rel_x) && (22.0..=202.0).contains(&rel_y);
            let in_tail = (18.0..=78.0).contains(&rel_x) && (90.0..=188.0).contains(&rel_y);
            in_body || in_tail
        }
    }
}

/// 根据 pet 窗口内逻辑相对坐标划分「摸头 / 戳脸颊 / 点狐尾」三分区：
/// - `FreeDesktop`：左侧绒尾 `x ∈ [18, 66), y ∈ [96, 188]` -> `Tail`；头顶与狐耳 `y <= 98` -> `Head`；脸颊与躯干 `y > 98` -> `Cheek`。
/// - `WallPerched`：扒墙左侧露出绒尾 `x ∈ [18, 64), y ∈ [112, 179]` -> `Tail`；头顶与狐耳 `y <= 136` -> `Head`；脸颊与下颌 `y > 136` -> `Cheek`。
#[inline]
pub fn classify_pet_touch_zone_logical(
    rel_x: f64,
    rel_y: f64,
    mode: PetSpatialMode,
) -> PetTouchZone {
    match mode {
        PetSpatialMode::WallPerched => {
            if (18.0..64.0).contains(&rel_x) && (112.0..=PERCHED_RIM_CLIP_Y).contains(&rel_y) {
                PetTouchZone::Tail
            } else if rel_y <= 136.0 {
                PetTouchZone::Head
            } else {
                PetTouchZone::Cheek
            }
        }
        PetSpatialMode::FreeDesktop => {
            if (18.0..66.0).contains(&rel_x) && (96.0..=188.0).contains(&rel_y) {
                PetTouchZone::Tail
            } else if rel_y <= 98.0 {
                PetTouchZone::Head
            } else {
                PetTouchZone::Cheek
            }
        }
    }
}

/// 魔法提示气泡胶囊热区（逻辑像素坐标系）：
/// 仅在存在可交互的魔法提醒/首次授权确认/撤回原文气泡时启用，位于角色头顶区域，绝不遮挡星奈躯干点击热区。
#[inline]
pub fn pet_magic_bubble_pill_hit_logical(rel_x: f64, rel_y: f64, mode: PetSpatialMode) -> bool {
    if !rel_x.is_finite() || !rel_y.is_finite() || !(8.0..=172.0).contains(&rel_x) {
        return false;
    }
    match mode {
        PetSpatialMode::WallPerched => (4.0..=44.0).contains(&rel_y),
        PetSpatialMode::FreeDesktop => (2.0..=42.0).contains(&rel_y),
    }
}

/// 应用内 Star 引导气泡热区（逻辑像素坐标系，仅在 `star_bubble_height > 0` 可见时启用）：
/// 位于 pet 窗口顶部 `y <= 160`，始终处于贴墙输入框沿 `y = 179` 之上，绝不遮挡输入框。
#[inline]
pub fn pet_star_bubble_hit_logical(rel_x: f64, rel_y: f64, star_bubble_height: u32) -> bool {
    if star_bubble_height == 0
        || !rel_x.is_finite()
        || !rel_y.is_finite()
        || !(0.0..=PET_LOGICAL_WIDTH).contains(&rel_x)
    {
        return false;
    }
    let max_y = f64::from(star_bubble_height.min(160));
    (0.0..=max_y).contains(&rel_y)
}

/// 星奈休眠模式下的头顶星星热区（逻辑像素坐标系）：
/// 休眠态下星奈缩进头顶星星，仅保留顶部星星光环区域响应点击与右键双击唤醒，下方原躯干空白区 100% 穿透。
#[inline]
pub fn pet_dormant_star_hit_logical(rel_x: f64, rel_y: f64, mode: PetSpatialMode) -> bool {
    if !rel_x.is_finite() || !rel_y.is_finite() || !(56.0..=132.0).contains(&rel_x) {
        return false;
    }
    match mode {
        PetSpatialMode::WallPerched => (34.0..=84.0).contains(&rel_y),
        PetSpatialMode::FreeDesktop => (2.0..=48.0).contains(&rel_y),
    }
}

/// 根据全局逻辑光标坐标与 pet 窗口当前逻辑左上角坐标，判断是否应当捕获鼠标事件（`ignore_cursor_events = false`）。
/// 解决 macOS `NSWindow.ignoresMouseEvents = YES` 后 WebView 无法再收到 `mousemove` 恢复可点击状态的单向锁死缺陷。
#[inline]
pub fn should_capture_pet_cursor(
    cursor_lx: f64,
    cursor_ly: f64,
    pet_lx: f64,
    pet_ly: f64,
    mode: PetSpatialMode,
    is_dragging: bool,
) -> bool {
    should_capture_pet_cursor_with_state(
        cursor_lx,
        cursor_ly,
        pet_lx,
        pet_ly,
        mode,
        is_dragging,
        false,
        0,
        false,
    )
}

#[inline]
pub fn should_capture_pet_cursor_with_bubble(
    cursor_lx: f64,
    cursor_ly: f64,
    pet_lx: f64,
    pet_ly: f64,
    mode: PetSpatialMode,
    is_dragging: bool,
    magic_bubble_interactive: bool,
) -> bool {
    should_capture_pet_cursor_with_state(
        cursor_lx,
        cursor_ly,
        pet_lx,
        pet_ly,
        mode,
        is_dragging,
        magic_bubble_interactive,
        0,
        false,
    )
}

#[allow(clippy::too_many_arguments)]
#[inline]
pub fn should_capture_pet_cursor_with_bubbles(
    cursor_lx: f64,
    cursor_ly: f64,
    pet_lx: f64,
    pet_ly: f64,
    mode: PetSpatialMode,
    is_dragging: bool,
    magic_bubble_interactive: bool,
    star_bubble_height: u32,
) -> bool {
    should_capture_pet_cursor_with_state(
        cursor_lx,
        cursor_ly,
        pet_lx,
        pet_ly,
        mode,
        is_dragging,
        magic_bubble_interactive,
        star_bubble_height,
        false,
    )
}

#[allow(clippy::too_many_arguments)]
#[inline]
pub fn should_capture_pet_cursor_with_state(
    cursor_lx: f64,
    cursor_ly: f64,
    pet_lx: f64,
    pet_ly: f64,
    mode: PetSpatialMode,
    is_dragging: bool,
    magic_bubble_interactive: bool,
    star_bubble_height: u32,
    pet_dormant: bool,
) -> bool {
    if is_dragging {
        return true;
    }
    let rel_x = cursor_lx - pet_lx;
    let rel_y = cursor_ly - pet_ly;
    if !(0.0..=PET_LOGICAL_WIDTH).contains(&rel_x) || !(0.0..=PET_LOGICAL_HEIGHT).contains(&rel_y) {
        return true;
    }
    if pet_dormant {
        return pet_dormant_star_hit_logical(rel_x, rel_y, mode);
    }
    if star_bubble_height > 0 && pet_star_bubble_hit_logical(rel_x, rel_y, star_bubble_height) {
        return true;
    }
    if magic_bubble_interactive && pet_magic_bubble_pill_hit_logical(rel_x, rel_y, mode) {
        return true;
    }
    pet_window_opaque_hit_logical(rel_x, rel_y, mode)
}

/// 32x32 降采样角色不透明遮罩（仅占 128 bytes），用于动态切换鼠标穿透
pub struct AlphaMask32 {
    rows: [u32; 32],
}

impl AlphaMask32 {
    pub fn default_center_box() -> Self {
        let mut rows = [0u32; 32];
        for row in rows.iter_mut().take(29).skip(4) {
            *row = 0x07FF_FFE0;
        }
        Self { rows }
    }

    pub fn update_from_slice(&mut self, input: &[u32]) {
        for (i, val) in input.iter().take(32).enumerate() {
            self.rows[i] = *val;
        }
    }

    pub fn hit_test(&self, norm_x: f32, norm_y: f32) -> bool {
        if !(0.0..=1.0).contains(&norm_x) || !(0.0..=1.0).contains(&norm_y) {
            return false;
        }
        let gx = ((norm_x * 32.0).floor() as usize).min(31);
        let gy = ((norm_y * 32.0).floor() as usize).min(31);
        ((self.rows[gy] >> gx) & 1) == 1
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PopupPlacement {
    pub visible: bool,
    /// "right" 代表对话框在星奈左侧、气泡尖角朝右指向星奈；"left" 则反之
    pub pointer_side: String,
    pub x: i32,
    pub y: i32,
}

#[allow(clippy::too_many_arguments)]
pub fn compute_popup_anchor(
    pet_x: i32,
    pet_y: i32,
    pet_w: i32,
    pet_h: i32,
    opt_w: i32,
    opt_h: i32,
    work_x: i32,
    work_y: i32,
    work_w: i32,
    work_h: i32,
) -> PopupPlacement {
    let gap = 12;
    let margin = 16;
    let left_candidate_x = pet_x - opt_w - gap;

    let (raw_x, pointer_side) = if left_candidate_x >= work_x + margin {
        (left_candidate_x, "right".to_string())
    } else {
        (pet_x + pet_w + gap, "left".to_string())
    };

    // 垂直方向让对话框底部与星奈底部微幅对齐并做屏幕上下边界夹紧 (Clamping)
    let ideal_y = pet_y + pet_h - opt_h + 12;
    let min_x = work_x + margin;
    let max_x = (work_x + work_w - opt_w - margin).max(min_x);
    let min_y = work_y + margin;
    let max_y = (work_y + work_h - opt_h - margin).max(min_y);

    PopupPlacement {
        visible: true,
        pointer_side,
        x: raw_x.clamp(min_x, max_x),
        y: ideal_y.clamp(min_y, max_y),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn perched_hit_test_passes_through_composer_strip_and_recovers_on_sena_body() {
        let pet_lx = 540.0;
        let pet_ly = 620.0;

        // 1. 光标位于底部 y > 177 的外部输入框重叠区 -> 必须穿透 (capture = false)
        assert!(!should_capture_pet_cursor(
            pet_lx + 90.0,
            pet_ly + 192.0,
            pet_lx,
            pet_ly,
            PetSpatialMode::WallPerched,
            false
        ));

        // 2. 光标从底部输入框上移至星奈贴墙脸部/躯干 (rel_y = 96.0 / 150.0) -> 立即恢复可点击 (capture = true)
        assert!(should_capture_pet_cursor(
            pet_lx + 92.0,
            pet_ly + 96.0,
            pet_lx,
            pet_ly,
            PetSpatialMode::WallPerched,
            false
        ));
        assert!(should_capture_pet_cursor(
            pet_lx + 92.0,
            pet_ly + 150.0,
            pet_lx,
            pet_ly,
            PetSpatialMode::WallPerched,
            false
        ));

        // 3. 光标位于顶部透明留白 (rel_y = 32.0) -> 穿透 (capture = false)
        assert!(!should_capture_pet_cursor(
            pet_lx + 92.0,
            pet_ly + 32.0,
            pet_lx,
            pet_ly,
            PetSpatialMode::WallPerched,
            false
        ));

        // 4. 多显示器负坐标空间（上方副屏 y = -460.0）下几何判定保持一致
        assert!(should_capture_pet_cursor(
            -320.0 + 88.0,
            -460.0 + 120.0,
            -320.0,
            -460.0,
            PetSpatialMode::WallPerched,
            false
        ));
    }

    #[test]
    fn popup_anchor_clamps_cleanly_across_screen_edges_and_secondary_monitors() {
        // 右侧空间充裕时默认在星奈左侧弹出，尖角朝右
        let left_pop = compute_popup_anchor(1200, 620, 180, 220, 412, 280, 0, 25, 1512, 957);
        assert_eq!(left_pop.pointer_side, "right");
        assert_eq!(left_pop.x, 1200 - 412 - 12);

        // 贴靠屏幕左边缘的外部输入框时自动翻转到星奈右侧弹出，尖角朝左
        let right_pop = compute_popup_anchor(120, 80, 180, 220, 412, 280, 0, 25, 1512, 957);
        assert_eq!(right_pop.pointer_side, "left");
        assert_eq!(right_pop.x, 120 + 180 + 12);
        assert!(right_pop.y >= 25 + 16);
    }

    #[test]
    fn dormant_star_hit_captures_top_star_and_passes_through_empty_body_below() {
        let (px, py) = (400.0, 300.0);
        // 桌面休眠态：头顶星星 (94, 20) 捕获光标，下方原躯干 (94, 130) 完全穿透
        assert!(should_capture_pet_cursor_with_state(
            px + 94.0,
            py + 20.0,
            px,
            py,
            PetSpatialMode::FreeDesktop,
            false,
            false,
            0,
            true,
        ));
        assert!(!should_capture_pet_cursor_with_state(
            px + 94.0,
            py + 130.0,
            px,
            py,
            PetSpatialMode::FreeDesktop,
            false,
            false,
            0,
            true,
        ));
        // 贴墙休眠态：头顶星星 (94, 58) 捕获光标，下方原躯干 (94, 145) 完全穿透
        assert!(should_capture_pet_cursor_with_state(
            px + 94.0,
            py + 58.0,
            px,
            py,
            PetSpatialMode::WallPerched,
            false,
            false,
            0,
            true,
        ));
        assert!(!should_capture_pet_cursor_with_state(
            px + 94.0,
            py + 145.0,
            px,
            py,
            PetSpatialMode::WallPerched,
            false,
            false,
            0,
            true,
        ));
    }

    #[test]
    fn classify_pet_touch_zone_separates_head_cheek_and_tail_in_both_modes() {
        assert_eq!(
            classify_pet_touch_zone_logical(92.0, 56.0, PetSpatialMode::FreeDesktop),
            PetTouchZone::Head
        );
        assert_eq!(
            classify_pet_touch_zone_logical(104.0, 118.0, PetSpatialMode::FreeDesktop),
            PetTouchZone::Cheek
        );
        assert_eq!(
            classify_pet_touch_zone_logical(38.0, 148.0, PetSpatialMode::FreeDesktop),
            PetTouchZone::Tail
        );

        assert_eq!(
            classify_pet_touch_zone_logical(92.0, 88.0, PetSpatialMode::WallPerched),
            PetTouchZone::Head
        );
        assert_eq!(
            classify_pet_touch_zone_logical(98.0, 152.0, PetSpatialMode::WallPerched),
            PetTouchZone::Cheek
        );
        assert_eq!(
            classify_pet_touch_zone_logical(36.0, 142.0, PetSpatialMode::WallPerched),
            PetTouchZone::Tail
        );
    }
}
