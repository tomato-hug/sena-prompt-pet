use serde::Serialize;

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
