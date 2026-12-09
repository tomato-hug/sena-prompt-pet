//! 无歧义的多显示器逻辑坐标布局（Windows / Linux 使用；macOS 由系统提供无缝的全局点坐标，不经过这里）。
//!
//! ## 背景
//! 过去 Windows 侧使用“分屏逻辑坐标”：每块屏的逻辑原点 = 物理原点 / 本屏缩放。屏幕缩放不同（混合 DPI）时，
//! 各屏的逻辑矩形会重叠或出现空隙。例如主屏 2560px@100% 的逻辑范围是 x∈[0,2560)，右侧副屏从物理 2560 起、
//! @150%，逻辑原点是 1706.7，两者在 x∈[1706.7,2560) 重叠；“取第一个包含该点的屏”会把副屏上的贴靠点还原到主屏。
//!
//! ## 方案：无缝 DIP 布局
//! - 每块屏内部，逻辑坐标仍是“物理像素 / 本屏缩放”的仿射变换，所以桌宠尺寸、锚点偏移等以 DIP 表示的常量含义不变；
//! - 只重新安排每块屏的逻辑原点：以包含物理 (0,0) 的主屏为根，按物理拓扑逐块把相邻屏“贴”在已摆放屏的对应边上，
//!   沿共享边方向以共享段起点为连续点，最后把任何残余重叠沿摆放方向推开。
//! - 结果：各屏逻辑矩形两两不重叠（逻辑→物理是单射，往返换算永远落在同一块屏上）；相邻屏在逻辑空间里首尾相接，
//!   飞行插值跨屏时是连续穿过共享边，而不是跳回主屏。
//! - 所有屏缩放相同时，布局与旧的“物理/缩放”结果完全一致（向后兼容单屏和同缩放多屏）。
//!
//! 枚举顺序不影响结果：`lib.rs`（Tauri `available_monitors`）和 `windows_native.rs`（`EnumDisplayMonitors`）
//! 对同一拓扑会得到同一份布局。
// macOS 不使用本模块；Windows/Linux 各自只用到其中一部分，其余由单测覆盖。
#![allow(dead_code)]

pub const MIN_MONITOR_SCALE: f64 = 1.0;
pub const MAX_MONITOR_SCALE: f64 = 4.0;

/// 把系统上报的缩放规范化到 [1, 4]，两条枚举路径必须用同一规则，布局才会一致。
pub fn normalize_scale(scale: f64) -> f64 {
    if scale.is_finite() {
        scale.clamp(MIN_MONITOR_SCALE, MAX_MONITOR_SCALE)
    } else {
        MIN_MONITOR_SCALE
    }
}

/// 一块显示器的物理像素矩形（虚拟桌面全局坐标）与缩放。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PhysMonitor {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub scale: f64,
}

impl PhysMonitor {
    pub fn new(x: i32, y: i32, w: i32, h: i32, scale: f64) -> Self {
        Self {
            x,
            y,
            w: w.max(1),
            h: h.max(1),
            scale: normalize_scale(scale),
        }
    }

    fn right(&self) -> i32 {
        self.x + self.w
    }

    fn bottom(&self) -> i32 {
        self.y + self.h
    }

    /// 半开区间 `[x, x+w) × [y, y+h)`，与 Win32 `MonitorFromPoint` 的边界归属一致。
    pub fn contains_phys(&self, px: f64, py: f64) -> bool {
        px >= self.x as f64
            && px < self.right() as f64
            && py >= self.y as f64
            && py < self.bottom() as f64
    }

    fn phys_distance_sq(&self, px: f64, py: f64) -> f64 {
        let dx = (self.x as f64 - px).max(px - self.right() as f64).max(0.0);
        let dy = (self.y as f64 - py).max(py - self.bottom() as f64).max(0.0);
        dx * dx + dy * dy
    }
}

/// 布局后的显示器：物理矩形 + 在无缝逻辑空间中的逻辑原点。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LaidOutMonitor {
    pub phys: PhysMonitor,
    pub lx: f64,
    pub ly: f64,
}

impl LaidOutMonitor {
    pub fn lw(&self) -> f64 {
        self.phys.w as f64 / self.phys.scale
    }

    pub fn lh(&self) -> f64 {
        self.phys.h as f64 / self.phys.scale
    }

    pub fn contains_logical(&self, lx: f64, ly: f64) -> bool {
        lx >= self.lx && lx < self.lx + self.lw() && ly >= self.ly && ly < self.ly + self.lh()
    }

    fn logical_distance_sq(&self, lx: f64, ly: f64) -> f64 {
        let dx = (self.lx - lx).max(lx - (self.lx + self.lw())).max(0.0);
        let dy = (self.ly - ly).max(ly - (self.ly + self.lh())).max(0.0);
        dx * dx + dy * dy
    }

    /// 本屏仿射：物理 → 逻辑（屏外的点按本屏缩放外推）。
    pub fn phys_to_logical(&self, px: f64, py: f64) -> (f64, f64) {
        (
            self.lx + (px - self.phys.x as f64) / self.phys.scale,
            self.ly + (py - self.phys.y as f64) / self.phys.scale,
        )
    }

    /// 本屏仿射：逻辑 → 物理（未取整）。
    pub fn logical_to_phys(&self, lx: f64, ly: f64) -> (f64, f64) {
        (
            self.phys.x as f64 + (lx - self.lx) * self.phys.scale,
            self.phys.y as f64 + (ly - self.ly) * self.phys.scale,
        )
    }

    fn overlaps_logical(&self, other: &LaidOutMonitor) -> bool {
        const EPS: f64 = 1e-6;
        let ix = (self.lx + self.lw()).min(other.lx + other.lw()) - self.lx.max(other.lx);
        let iy = (self.ly + self.lh()).min(other.ly + other.lh()) - self.ly.max(other.ly);
        ix > EPS && iy > EPS
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Side {
    Right,
    Left,
    Below,
    Above,
}

/// `m` 与 `parent` 在物理空间共享一条边（长度 > 0）时返回 `m` 位于 `parent` 的哪一侧。
fn touching_side(parent: &PhysMonitor, m: &PhysMonitor) -> Option<Side> {
    let v_overlap = m.y < parent.bottom() && parent.y < m.bottom();
    let h_overlap = m.x < parent.right() && parent.x < m.right();
    if v_overlap && m.x == parent.right() {
        Some(Side::Right)
    } else if v_overlap && m.right() == parent.x {
        Some(Side::Left)
    } else if h_overlap && m.y == parent.bottom() {
        Some(Side::Below)
    } else if h_overlap && m.bottom() == parent.y {
        Some(Side::Above)
    } else {
        None
    }
}

/// 不共享边（有空隙或只有角接触）时，按分隔更明显的轴决定摆放方向。
fn separation_side(parent: &PhysMonitor, m: &PhysMonitor) -> Side {
    let gap_x = (m.x - parent.right()).max(parent.x - m.right());
    let gap_y = (m.y - parent.bottom()).max(parent.y - m.bottom());
    let dx = (i64::from(m.x) * 2 + i64::from(m.w)) - (i64::from(parent.x) * 2 + i64::from(parent.w));
    let dy = (i64::from(m.y) * 2 + i64::from(m.h)) - (i64::from(parent.y) * 2 + i64::from(parent.h));
    if gap_x >= gap_y {
        if dx >= 0 {
            Side::Right
        } else {
            Side::Left
        }
    } else if dy >= 0 {
        Side::Below
    } else {
        Side::Above
    }
}

/// 把 `m` 贴在已摆放的 `parent` 的 `side` 一侧。
/// 垂直于共享边的方向：首尾相接（物理空隙按父屏缩放保留）。
/// 沿共享边的方向：让共享段起点在两块屏上换算出同一个逻辑坐标，保证跨边连续。
fn place_against(parent: &LaidOutMonitor, m: &PhysMonitor, side: Side) -> (f64, f64) {
    let p = &parent.phys;
    let m_lw = m.w as f64 / m.scale;
    let m_lh = m.h as f64 / m.scale;
    match side {
        Side::Right | Side::Left => {
            let y0 = m.y.max(p.y) as f64;
            let ly = parent.ly + (y0 - p.y as f64) / p.scale - (y0 - m.y as f64) / m.scale;
            let lx = if side == Side::Right {
                let gap = (m.x - p.right()).max(0) as f64 / p.scale;
                parent.lx + parent.lw() + gap
            } else {
                let gap = (p.x - m.right()).max(0) as f64 / p.scale;
                parent.lx - gap - m_lw
            };
            (lx, ly)
        }
        Side::Below | Side::Above => {
            let x0 = m.x.max(p.x) as f64;
            let lx = parent.lx + (x0 - p.x as f64) / p.scale - (x0 - m.x as f64) / m.scale;
            let ly = if side == Side::Below {
                let gap = (m.y - p.bottom()).max(0) as f64 / p.scale;
                parent.ly + parent.lh() + gap
            } else {
                let gap = (p.y - m.bottom()).max(0) as f64 / p.scale;
                parent.ly - gap - m_lh
            };
            (lx, ly)
        }
    }
}

/// 沿摆放方向把候选屏推离所有已摆放屏，直到逻辑矩形不再重叠。
/// 每次推开后候选屏严格越过被撞的那块屏，所以每块已摆放屏至多被撞一次，循环必然终止。
fn push_clear(candidate: &mut LaidOutMonitor, placed: &[LaidOutMonitor], side: Side) {
    for _ in 0..=placed.len() {
        let Some(hit) = placed.iter().find(|o| candidate.overlaps_logical(o)) else {
            return;
        };
        match side {
            Side::Right => candidate.lx = hit.lx + hit.lw(),
            Side::Left => candidate.lx = hit.lx - candidate.lw(),
            Side::Below => candidate.ly = hit.ly + hit.lh(),
            Side::Above => candidate.ly = hit.ly - candidate.lh(),
        }
    }
}

/// 计算无缝逻辑布局。返回值与输入一一对应、顺序相同。
pub fn layout_monitors(monitors: &[PhysMonitor]) -> Vec<LaidOutMonitor> {
    let n = monitors.len();
    if n == 0 {
        return Vec::new();
    }
    // 与枚举顺序无关的确定性处理顺序。
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by_key(|&i| (monitors[i].x, monitors[i].y, monitors[i].w, monitors[i].h));
    let root = order
        .iter()
        .copied()
        .find(|&i| monitors[i].contains_phys(0.0, 0.0))
        .unwrap_or(order[0]);

    let mut placed: Vec<Option<LaidOutMonitor>> = vec![None; n];
    let mut placed_order: Vec<usize> = Vec::with_capacity(n);
    let r = monitors[root];
    placed[root] = Some(LaidOutMonitor {
        phys: r,
        lx: r.x as f64 / r.scale,
        ly: r.y as f64 / r.scale,
    });
    placed_order.push(root);

    while placed_order.len() < n {
        let mut choice: Option<(usize, usize, Side)> = None;
        'touching: for &pi in &placed_order {
            for &mi in &order {
                if placed[mi].is_some() {
                    continue;
                }
                if let Some(side) = touching_side(&monitors[pi], &monitors[mi]) {
                    choice = Some((pi, mi, side));
                    break 'touching;
                }
            }
        }
        let (pi, mi, side) = choice.unwrap_or_else(|| {
            let mut best: Option<(usize, usize)> = None;
            let mut best_d = f64::INFINITY;
            for &pi in &placed_order {
                let p = &monitors[pi];
                for &mi in &order {
                    if placed[mi].is_some() {
                        continue;
                    }
                    let m = &monitors[mi];
                    let gap_x = (m.x - p.right()).max(p.x - m.right()).max(0) as f64;
                    let gap_y = (m.y - p.bottom()).max(p.y - m.bottom()).max(0) as f64;
                    let d = gap_x * gap_x + gap_y * gap_y;
                    if d < best_d {
                        best_d = d;
                        best = Some((pi, mi));
                    }
                }
            }
            let (pi, mi) = best.expect("an unplaced monitor must exist while placed < n");
            (pi, mi, separation_side(&monitors[pi], &monitors[mi]))
        });

        let parent = placed[pi].expect("parent was placed");
        let (lx, ly) = place_against(&parent, &monitors[mi], side);
        let mut candidate = LaidOutMonitor {
            phys: monitors[mi],
            lx,
            ly,
        };
        let others: Vec<LaidOutMonitor> = placed.iter().flatten().copied().collect();
        push_clear(&mut candidate, &others, side);
        placed[mi] = Some(candidate);
        placed_order.push(mi);
    }

    placed
        .into_iter()
        .map(|m| m.expect("every monitor is placed"))
        .collect()
}

/// 包含物理点的屏；都不包含时取物理距离最近的屏（等价于 `MONITOR_DEFAULTTONEAREST`）。
pub fn index_at_phys(layout: &[LaidOutMonitor], px: f64, py: f64) -> Option<usize> {
    layout
        .iter()
        .position(|m| m.phys.contains_phys(px, py))
        .or_else(|| nearest_index(layout, |m| m.phys.phys_distance_sq(px, py)))
}

/// 包含逻辑点的屏（布局保证至多一个）；都不包含时取逻辑距离最近的屏。
pub fn index_at_logical(layout: &[LaidOutMonitor], lx: f64, ly: f64) -> Option<usize> {
    layout
        .iter()
        .position(|m| m.contains_logical(lx, ly))
        .or_else(|| nearest_index(layout, |m| m.logical_distance_sq(lx, ly)))
}

fn nearest_index(layout: &[LaidOutMonitor], dist: impl Fn(&LaidOutMonitor) -> f64) -> Option<usize> {
    let mut best: Option<(usize, f64)> = None;
    for (i, m) in layout.iter().enumerate() {
        let d = dist(m);
        if best.map_or(true, |(_, best_d)| d < best_d) {
            best = Some((i, d));
        }
    }
    best.map(|(i, _)| i)
}

pub fn phys_to_logical(layout: &[LaidOutMonitor], px: f64, py: f64) -> Option<(f64, f64)> {
    index_at_phys(layout, px, py).map(|i| layout[i].phys_to_logical(px, py))
}

pub fn logical_to_phys(layout: &[LaidOutMonitor], lx: f64, ly: f64) -> Option<(f64, f64)> {
    index_at_logical(layout, lx, ly).map(|i| layout[i].logical_to_phys(lx, ly))
}

/// 物理矩形 → 逻辑矩形：整块矩形统一按其中心所在屏换算，保持矩形形状（跨屏的输入框也不会被扭曲）。
pub fn phys_rect_to_logical(
    layout: &[LaidOutMonitor],
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
) -> Option<(f64, f64, f64, f64)> {
    let cx = left + (right - left) / 2;
    let cy = top + (bottom - top) / 2;
    let m = &layout[index_at_phys(layout, cx as f64, cy as f64)?];
    let (l, t) = m.phys_to_logical(left as f64, top as f64);
    let (r, b) = m.phys_to_logical(right as f64, bottom as f64);
    Some((l, t, r, b))
}

#[cfg(test)]
mod tests {
    use super::*;

    const PRIMARY_2560: PhysMonitor = PhysMonitor {
        x: 0,
        y: 0,
        w: 2560,
        h: 1440,
        scale: 1.0,
    };

    fn right_4k_150() -> PhysMonitor {
        PhysMonitor::new(2560, 0, 3840, 2160, 1.5)
    }

    fn left_4k_150() -> PhysMonitor {
        PhysMonitor::new(-3840, -720, 3840, 2160, 1.5)
    }

    fn assert_no_logical_overlap(layout: &[LaidOutMonitor]) {
        for (i, a) in layout.iter().enumerate() {
            for b in layout.iter().skip(i + 1) {
                assert!(!a.overlaps_logical(b), "logical rects overlap: {a:?} vs {b:?}");
            }
        }
    }

    /// 物理点 → 逻辑 → 物理：误差 < 1px 且仍是同一块屏。
    fn assert_roundtrip_same_monitor(layout: &[LaidOutMonitor], px: i32, py: i32) {
        let src = index_at_phys(layout, px as f64, py as f64).unwrap();
        let (lx, ly) = phys_to_logical(layout, px as f64, py as f64).unwrap();
        let dst = index_at_logical(layout, lx, ly).unwrap();
        assert_eq!(src, dst, "({px},{py}) hopped monitors via logical ({lx},{ly})");
        let (bx, by) = logical_to_phys(layout, lx, ly).unwrap();
        assert!((bx - px as f64).abs() < 1.0 && (by - py as f64).abs() < 1.0);
        assert_eq!(index_at_phys(layout, bx, by), Some(src));
    }

    #[test]
    fn uniform_scale_layout_matches_legacy_phys_over_scale() {
        for scale in [1.0, 1.25, 1.5, 2.0] {
            let mons = [
                PhysMonitor::new(0, 0, 1920, 1080, scale),
                PhysMonitor::new(1920, -200, 1920, 1080, scale),
                PhysMonitor::new(-1920, 300, 1920, 1080, scale),
                PhysMonitor::new(0, 1080, 1920, 1080, scale),
            ];
            for m in layout_monitors(&mons) {
                assert!((m.lx - m.phys.x as f64 / scale).abs() < 1e-9);
                assert!((m.ly - m.phys.y as f64 / scale).abs() < 1e-9);
            }
        }
    }

    #[test]
    fn mixed_dpi_right_secondary_no_longer_overlaps_primary() {
        let layout = layout_monitors(&[PRIMARY_2560, right_4k_150()]);
        assert_no_logical_overlap(&layout);
        // 副屏逻辑原点紧贴主屏右缘（旧方案是 1706.7，与主屏 [1706.7, 2560) 重叠）。
        assert!((layout[1].lx - 2560.0).abs() < 1e-9);
        assert!((layout[1].ly - 0.0).abs() < 1e-9);
        // 旧方案下会被还原到主屏的副屏点：物理 (2600, 300)。
        assert_roundtrip_same_monitor(&layout, 2600, 300);
        assert_roundtrip_same_monitor(&layout, 2560, 0);
        assert_roundtrip_same_monitor(&layout, 6399, 2159);
        assert_roundtrip_same_monitor(&layout, 2559, 1439);
        assert_roundtrip_same_monitor(&layout, 1800, 700);
    }

    #[test]
    fn mixed_dpi_left_secondary_with_negative_origin_roundtrips() {
        let layout = layout_monitors(&[left_4k_150(), PRIMARY_2560]);
        assert_no_logical_overlap(&layout);
        // 副屏右缘与主屏左缘在逻辑空间首尾相接。
        assert!((layout[0].lx + layout[0].lw() - 0.0).abs() < 1e-9);
        for (px, py) in [(-1, 0), (-3840, -720), (-1, 1439), (-2000, 1000), (-100, -700), (0, 0), (2559, 1439)] {
            assert_roundtrip_same_monitor(&layout, px, py);
        }
    }

    #[test]
    fn shared_edge_start_is_continuous_across_monitors() {
        // 副屏物理上比主屏高出 720px（底对齐）：共享段从物理 y=0 开始。
        let layout = layout_monitors(&[PRIMARY_2560, PhysMonitor::new(2560, -720, 3840, 2160, 1.5)]);
        assert_no_logical_overlap(&layout);
        let on_primary = layout[0].phys_to_logical(2560.0, 0.0);
        let on_secondary = layout[1].phys_to_logical(2560.0, 0.0);
        assert!((on_primary.0 - on_secondary.0).abs() < 1e-9);
        assert!((on_primary.1 - on_secondary.1).abs() < 1e-9);
    }

    #[test]
    fn layout_is_independent_of_enumeration_order() {
        let a = [PRIMARY_2560, right_4k_150(), left_4k_150(), PhysMonitor::new(0, 1440, 1920, 1080, 1.25)];
        let b = [a[3], a[1], a[0], a[2]];
        let la = layout_monitors(&a);
        let lb = layout_monitors(&b);
        for (ia, ib) in [(0, 2), (1, 1), (2, 3), (3, 0)] {
            assert_eq!(la[ia], lb[ib]);
        }
        assert_no_logical_overlap(&la);
    }

    #[test]
    fn exotic_l_shape_and_gapped_topologies_stay_disjoint_and_roundtrip() {
        let topologies: Vec<Vec<PhysMonitor>> = vec![
            // L 形：主屏 + 右 150% + 右屏下方向左伸出的 125% 宽屏
            vec![PRIMARY_2560, right_4k_150(), PhysMonitor::new(0, 2160, 5120, 1440, 1.25)],
            // 只有角接触 + 物理空隙
            vec![PRIMARY_2560, PhysMonitor::new(2560, 1440, 1920, 1080, 2.0), PhysMonitor::new(-2000, 0, 1600, 900, 1.0)],
            // 三屏：左 175%，主 100%，右 150%
            vec![PhysMonitor::new(-3360, 0, 3360, 2100, 1.75), PRIMARY_2560, right_4k_150()],
        ];
        for mons in topologies {
            let layout = layout_monitors(&mons);
            assert_no_logical_overlap(&layout);
            for m in &mons {
                for (fx, fy) in [(0.0, 0.0), (0.5, 0.5), (0.999, 0.999), (0.1, 0.9)] {
                    let px = m.x + ((m.w - 1) as f64 * fx) as i32;
                    let py = m.y + ((m.h - 1) as f64 * fy) as i32;
                    assert_roundtrip_same_monitor(&layout, px, py);
                }
            }
        }
    }

    #[test]
    fn rect_conversion_keeps_shape_on_mixed_dpi_secondary() {
        let layout = layout_monitors(&[PRIMARY_2560, right_4k_150()]);
        let (l, t, r, b) = phys_rect_to_logical(&layout, 3000, 1800, 3900, 1920).unwrap();
        assert!((r - l - 600.0).abs() < 1e-9);
        assert!((b - t - 80.0).abs() < 1e-9);
        assert_eq!(index_at_logical(&layout, (l + r) / 2.0, t), Some(1));
    }
}
