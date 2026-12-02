use crate::audio_engine::PianoPieceId;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// 左右手敲击动画提示：驱动桌宠趴墙敲键盘时的左爪、右爪或双爪合击
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HandHint {
    Left,
    Right,
    Both,
    Alternate,
}

/// 单个乐曲步进事件（一次有效物理按键 = 按下钢琴/八音盒上的一个键，严格推进并奏响一个 NoteEvent）
#[derive(Debug, Clone)]
pub struct NoteEvent {
    pub step_index: u16,
    /// 同拍发声的精确 12 平均律 MIDI 音高集合：索引 0 为右手主旋律，后续元素为左手低音/内声部和声
    pub pitches_midi: Vec<u8>,
    /// 与 `pitches_midi` 一一对应的相对力度权重
    pub velocity_weights: Vec<f32>,
    /// 乐谱标称到下一音符的起始间隔（毫秒）
    pub nominal_ioi_ms: u16,
    /// 建议延音保持时长（毫秒）
    pub gate_duration_ms: u16,
    /// 是否为快速装饰音
    pub can_skip_ornament: bool,
    /// 是否为乐段/强拍起点锚点（高速 8~12 键/秒打字时用于保留强拍低音根音）
    pub phrase_anchor: bool,
    /// 推荐桌宠动画手部动作
    pub suggested_hand: HandHint,
}

/// 演奏状态机五态枚举：Idle -> Arming -> Playing -> Miss -> Reset -> Idle
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SequencerState {
    Idle,
    Arming,
    Playing,
    Miss,
    Reset,
}

/// 可调手感与静默重置契约参数
#[derive(Debug, Clone, Copy)]
pub struct SequencerConfig {
    /// 硬件级同帧机械触点抖动合并窗口（默认 6ms）
    pub rollover_debounce_ms: u64,
    /// 停手超时归零阈值（默认严格 2000ms = 2.0 秒）
    pub idle_reset_timeout_ms: u64,
    /// 自适应速度平滑系数（默认 0.25）
    pub tempo_ema_alpha: f32,
}

impl Default for SequencerConfig {
    fn default() -> Self {
        Self {
            rollover_debounce_ms: 6,
            idle_reset_timeout_ms: 2000,
            tempo_ema_alpha: 0.25,
        }
    }
}

/// 序列器单次推进输出的发声与视觉同步指令
#[derive(Debug, Clone)]
pub struct TriggeredPianoStep {
    pub piece: PianoPieceId,
    pub step_index: usize,
    pub total_steps: usize,
    pub pitches_midi: Vec<u8>,
    pub velocity_weights: Vec<f32>,
    pub tempo_scale: f32,
    pub phrase_anchor: bool,
    pub restarted_from_miss: bool,
    pub completed_full_piece: bool,
    pub hand_hint: HandHint,
}

/// 17 首公有领域世界名曲轮换顺序表
pub const AUTO_CYCLE_ORDER: [PianoPieceId; 17] = [
    PianoPieceId::FurElise,
    PianoPieceId::CanonInD,
    PianoPieceId::TurkishMarch,
    PianoPieceId::ClairDeLune,
    PianoPieceId::ChopinNocturne,
    PianoPieceId::MinuetInG,
    PianoPieceId::OdeToJoy,
    PianoPieceId::SwanLake,
    PianoPieceId::Moonlight,
    PianoPieceId::SpringVivaldi,
    PianoPieceId::GymnopedieNo1,
    PianoPieceId::LaCampanella,
    PianoPieceId::Traumerei,
    PianoPieceId::Liebestraum,
    PianoPieceId::Greensleeves,
    PianoPieceId::HungarianDance5,
    PianoPieceId::TwinkleVariations,
];

pub struct ScoreSequencer {
    state: SequencerState,
    config: SequencerConfig,
    configured_piece: PianoPieceId,
    auto_cycle_idx: usize,
    cursor: usize,
    tempo_scale: f32,
    last_trigger_at: Option<Instant>,
    idle_deadline_at: Option<Instant>,
    latched_idle_restart: bool,
    alt_hand_left: bool,
}

impl Default for ScoreSequencer {
    fn default() -> Self {
        Self::new(SequencerConfig::default())
    }
}

impl ScoreSequencer {
    pub fn new(config: SequencerConfig) -> Self {
        Self {
            state: SequencerState::Idle,
            config,
            configured_piece: PianoPieceId::FurElise,
            auto_cycle_idx: 0,
            cursor: 0,
            tempo_scale: 1.0,
            last_trigger_at: None,
            idle_deadline_at: None,
            latched_idle_restart: false,
            alt_hand_left: true,
        }
    }

    pub fn state(&self) -> SequencerState {
        self.state
    }

    pub fn cursor(&self) -> usize {
        self.cursor
    }

    pub fn set_piece(&mut self, piece: PianoPieceId) {
        if self.configured_piece != piece {
            self.configured_piece = piece;
            self.force_reset();
        }
    }

    pub fn force_reset(&mut self) {
        self.state = SequencerState::Idle;
        self.cursor = 0;
        self.tempo_scale = 1.0;
        self.last_trigger_at = None;
        self.idle_deadline_at = None;
        self.latched_idle_restart = false;
    }

    /// 后台 100ms 周期看门狗：连续 >= 2.0 秒无按键则归零游标
    pub fn tick_watchdog(&mut self, now: Instant) -> bool {
        if self.state == SequencerState::Playing {
            if let Some(dl) = self.idle_deadline_at {
                if now >= dl {
                    let had_progress = self.cursor > 0;
                    self.state = SequencerState::Miss;
                    self.cursor = 0;
                    self.tempo_scale = 1.0;
                    self.idle_deadline_at = None;
                    self.last_trigger_at = None;
                    self.state = SequencerState::Reset;
                    self.latched_idle_restart = had_progress;
                    self.state = SequencerState::Idle;
                    return true;
                }
            }
        } else if self.state == SequencerState::Reset {
            self.state = SequencerState::Idle;
        }
        false
    }

    fn resolve_active_piece_and_score(&self) -> (PianoPieceId, &'static [NoteEvent]) {
        let actual_piece = if self.configured_piece == PianoPieceId::AutoCycle {
            AUTO_CYCLE_ORDER[self.auto_cycle_idx % AUTO_CYCLE_ORDER.len()]
        } else {
            self.configured_piece
        };
        (actual_piece, score_for_piece(actual_piece))
    }

    pub fn on_key_press(&mut self, piece: PianoPieceId, now: Instant) -> Option<TriggeredPianoStep> {
        if self.configured_piece != piece {
            self.configured_piece = piece;
            self.force_reset();
        }

        if let Some(prev) = self.last_trigger_at {
            if now.saturating_duration_since(prev)
                < Duration::from_millis(self.config.rollover_debounce_ms)
            {
                return None;
            }
        }

        let mut restarted_from_miss = std::mem::replace(&mut self.latched_idle_restart, false);
        if self.state == SequencerState::Playing {
            if let Some(dl) = self.idle_deadline_at {
                if now >= dl {
                    self.state = SequencerState::Miss;
                    self.cursor = 0;
                    self.tempo_scale = 1.0;
                    self.idle_deadline_at = None;
                    self.last_trigger_at = None;
                    self.state = SequencerState::Reset;
                    restarted_from_miss = true;
                }
            }
        }

        let (actual_piece, score) = self.resolve_active_piece_and_score();
        if score.is_empty() {
            return None;
        }

        match self.state {
            SequencerState::Idle | SequencerState::Reset | SequencerState::Miss => {
                self.state = SequencerState::Arming;
                self.cursor = 0;
                self.tempo_scale = 1.0;
                self.state = SequencerState::Playing;
            }
            SequencerState::Arming | SequencerState::Playing => {
                if let Some(prev_at) = self.last_trigger_at {
                    let actual_ioi_ms =
                        now.saturating_duration_since(prev_at).as_secs_f32() * 1000.0;
                    let prev_idx = self.cursor.saturating_sub(1).min(score.len() - 1);
                    let nominal = score[prev_idx].nominal_ioi_ms.max(80) as f32;
                    let ratio = (actual_ioi_ms / nominal).clamp(0.18, 3.00);
                    let a = self.config.tempo_ema_alpha;
                    self.tempo_scale = a * ratio + (1.0 - a) * self.tempo_scale;
                }
            }
        }

        let idx = self.cursor % score.len();
        let ev = &score[idx];
        let hand_hint = match ev.suggested_hand {
            HandHint::Both => HandHint::Both,
            HandHint::Left => {
                self.alt_hand_left = false;
                HandHint::Left
            }
            HandHint::Right => {
                self.alt_hand_left = true;
                HandHint::Right
            }
            HandHint::Alternate => {
                let h = if ev.pitches_midi.len() >= 2 {
                    HandHint::Both
                } else if self.alt_hand_left {
                    HandHint::Left
                } else {
                    HandHint::Right
                };
                self.alt_hand_left = !self.alt_hand_left;
                h
            }
        };

        self.last_trigger_at = Some(now);
        self.idle_deadline_at =
            Some(now + Duration::from_millis(self.config.idle_reset_timeout_ms));

        self.cursor += 1;
        let mut completed_full_piece = false;
        if self.cursor >= score.len() {
            completed_full_piece = true;
            self.cursor = 0;
            self.state = SequencerState::Idle;
            self.idle_deadline_at = None;
            if self.configured_piece == PianoPieceId::AutoCycle {
                self.auto_cycle_idx = self.auto_cycle_idx.wrapping_add(1);
            }
        }

        Some(TriggeredPianoStep {
            piece: actual_piece,
            step_index: idx,
            total_steps: score.len(),
            pitches_midi: ev.pitches_midi.clone(),
            velocity_weights: ev.velocity_weights.clone(),
            tempo_scale: self.tempo_scale,
            phrase_anchor: ev.phrase_anchor,
            restarted_from_miss,
            completed_full_piece,
            hand_hint,
        })
    }
}

struct FullRepertoire {
    fur_elise: Vec<NoteEvent>,
    turkish_march: Vec<NoteEvent>,
    minuet_in_g: Vec<NoteEvent>,
    spring_vivaldi: Vec<NoteEvent>,
    la_campanella: Vec<NoteEvent>,
    moonlight: Vec<NoteEvent>,
    clair_de_lune: Vec<NoteEvent>,
    chopin_nocturne: Vec<NoteEvent>,
    gymnopedie_no1: Vec<NoteEvent>,
    traumerei: Vec<NoteEvent>,
    canon_in_d: Vec<NoteEvent>,
    swan_lake: Vec<NoteEvent>,
    liebestraum: Vec<NoteEvent>,
    greensleeves: Vec<NoteEvent>,
    ode_to_joy: Vec<NoteEvent>,
    hungarian_dance_5: Vec<NoteEvent>,
    twinkle_variations: Vec<NoteEvent>,
}

static REPERTOIRE: OnceLock<FullRepertoire> = OnceLock::new();

fn full_repertoire() -> &'static FullRepertoire {
    REPERTOIRE.get_or_init(|| FullRepertoire {
        fur_elise: build_complete_fur_elise(),
        turkish_march: build_turkish_march(),
        minuet_in_g: build_minuet_in_g(),
        spring_vivaldi: build_spring_vivaldi(),
        la_campanella: build_la_campanella(),
        moonlight: build_complete_moonlight_sonata(),
        clair_de_lune: build_clair_de_lune(),
        chopin_nocturne: build_chopin_nocturne(),
        gymnopedie_no1: build_gymnopedie_no1(),
        traumerei: build_traumerei(),
        canon_in_d: build_canon_in_d(),
        swan_lake: build_swan_lake(),
        liebestraum: build_liebestraum(),
        greensleeves: build_greensleeves(),
        ode_to_joy: build_complete_ode_to_joy(),
        hungarian_dance_5: build_hungarian_dance_5(),
        twinkle_variations: build_twinkle_variations(),
    })
}

pub fn score_for_piece(piece: PianoPieceId) -> &'static [NoteEvent] {
    let cat = full_repertoire();
    match piece {
        PianoPieceId::FurElise | PianoPieceId::AutoCycle => &cat.fur_elise,
        PianoPieceId::TurkishMarch => &cat.turkish_march,
        PianoPieceId::MinuetInG => &cat.minuet_in_g,
        PianoPieceId::SpringVivaldi => &cat.spring_vivaldi,
        PianoPieceId::LaCampanella => &cat.la_campanella,
        PianoPieceId::Moonlight => &cat.moonlight,
        PianoPieceId::ClairDeLune => &cat.clair_de_lune,
        PianoPieceId::ChopinNocturne => &cat.chopin_nocturne,
        PianoPieceId::GymnopedieNo1 => &cat.gymnopedie_no1,
        PianoPieceId::Traumerei => &cat.traumerei,
        PianoPieceId::CanonInD => &cat.canon_in_d,
        PianoPieceId::SwanLake => &cat.swan_lake,
        PianoPieceId::Liebestraum => &cat.liebestraum,
        PianoPieceId::Greensleeves => &cat.greensleeves,
        PianoPieceId::OdeToJoy => &cat.ode_to_joy,
        PianoPieceId::HungarianDance5 => &cat.hungarian_dance_5,
        PianoPieceId::TwinkleVariations => &cat.twinkle_variations,
    }
}

pub fn score_len_for_piece(piece: PianoPieceId) -> usize {
    score_for_piece(piece).len()
}

pub fn preview_notes_for_piece(piece: PianoPieceId) -> &'static [NoteEvent] {
    let s = score_for_piece(piece);
    if piece == PianoPieceId::Moonlight && s.len() >= 12 {
        &s[6..12]
    } else {
        &s[..6.min(s.len())]
    }
}

fn push_step(
    out: &mut Vec<NoteEvent>,
    pitches: &[u8],
    accent: f32,
    ioi_ms: u16,
    phrase_anchor: bool,
) {
    let step_index = out.len() as u16;
    let mut weights = Vec::with_capacity(pitches.len());
    for (i, _) in pitches.iter().enumerate() {
        weights.push(if i == 0 {
            accent
        } else if i == 1 {
            (accent * 0.54).clamp(0.26, 0.70)
        } else {
            (accent * 0.42).clamp(0.20, 0.56)
        });
    }
    let suggested_hand = if pitches.len() >= 2 {
        HandHint::Both
    } else {
        HandHint::Alternate
    };
    out.push(NoteEvent {
        step_index,
        pitches_midi: pitches.to_vec(),
        velocity_weights: weights,
        nominal_ioi_ms: ioi_ms,
        gate_duration_ms: (ioi_ms.saturating_mul(2)).clamp(180, 680),
        can_skip_ornament: false,
        phrase_anchor,
        suggested_hand,
    });
}

/// 从简洁乐句切片表构建 NoteEvent 序列：`(主音, 可选低音, 力度, 时值ms, 是否强拍)`
fn append_compact_phrases(out: &mut Vec<NoteEvent>, notes: &[(u8, Option<u8>, f32, u16, bool)]) {
    for &(mel, bass, acc, ioi, anchor) in notes {
        if let Some(b) = bass {
            push_step(out, &[mel, b], acc, ioi, anchor);
        } else {
            push_step(out, &[mel], acc, ioi, anchor);
        }
    }
}

// ============================================================================
// 1. 贝多芬《致爱丽丝》 (Für Elise, WoO 59, 1810 — 251 步全曲)
// ============================================================================
fn build_complete_fur_elise() -> Vec<NoteEvent> {
    let mut s = Vec::with_capacity(260);

    let append_section_a_half = |out: &mut Vec<NoteEvent>, final_cadence: bool| {
        push_step(out, &[76], 0.94, 165, true);
        push_step(out, &[75], 0.88, 165, false);
        push_step(out, &[76], 0.94, 165, false);
        push_step(out, &[75], 0.88, 165, false);
        push_step(out, &[76], 0.96, 165, false);
        push_step(out, &[71], 0.90, 165, false);
        push_step(out, &[74], 0.94, 165, false);
        push_step(out, &[72], 0.90, 165, false);
        push_step(out, &[69, 45], 1.04, 210, true);
        push_step(out, &[52], 0.74, 165, false);
        push_step(out, &[57], 0.78, 165, false);
        push_step(out, &[60], 0.86, 165, false);
        push_step(out, &[64], 0.90, 165, false);
        push_step(out, &[69], 0.95, 165, false);
        push_step(out, &[71, 40], 1.02, 210, true);
        push_step(out, &[52], 0.74, 165, false);
        push_step(out, &[56], 0.78, 165, false);
        if !final_cadence {
            push_step(out, &[64], 0.86, 165, false);
            push_step(out, &[68], 0.90, 165, false);
            push_step(out, &[71], 0.94, 165, false);
            push_step(out, &[72, 45], 1.04, 220, true);
            push_step(out, &[52], 0.74, 165, false);
            push_step(out, &[57], 0.78, 165, false);
            push_step(out, &[64], 0.84, 165, false);
        } else {
            push_step(out, &[64], 0.86, 165, false);
            push_step(out, &[72], 0.96, 165, false);
            push_step(out, &[71], 0.92, 165, false);
            push_step(out, &[69, 45, 57], 1.08, 320, true);
        }
    };

    let append_section_a_full = |out: &mut Vec<NoteEvent>| {
        append_section_a_half(out, false);
        append_section_a_half(out, true);
        push_step(out, &[71], 0.88, 165, true);
        push_step(out, &[72], 0.92, 165, false);
        push_step(out, &[74], 0.96, 165, false);
        push_step(out, &[76, 48, 55], 1.06, 260, true);
        push_step(out, &[67], 0.84, 165, false);
        push_step(out, &[77], 0.98, 165, false);
        push_step(out, &[76], 0.94, 165, false);
        push_step(out, &[74, 43, 55], 1.05, 260, true);
        push_step(out, &[65], 0.84, 165, false);
        push_step(out, &[76], 0.96, 165, false);
        push_step(out, &[74], 0.92, 165, false);
        push_step(out, &[72, 45, 52], 1.04, 260, true);
        push_step(out, &[64], 0.84, 165, false);
        push_step(out, &[74], 0.94, 165, false);
        push_step(out, &[72], 0.90, 165, false);
        push_step(out, &[71, 40, 52], 1.02, 240, true);
        push_step(out, &[64], 0.82, 165, false);
        push_step(out, &[76], 0.90, 165, false);
        push_step(out, &[64], 0.82, 165, false);
        push_step(out, &[76], 0.92, 165, false);
        append_section_a_half(out, true);
    };

    append_section_a_full(&mut s);

    push_step(&mut s, &[60], 0.84, 170, true);
    push_step(&mut s, &[64], 0.88, 170, false);
    push_step(&mut s, &[67], 0.92, 170, false);
    push_step(&mut s, &[65, 53, 57], 1.06, 300, true);
    push_step(&mut s, &[72], 0.96, 190, false);
    push_step(&mut s, &[70], 0.92, 150, false);
    push_step(&mut s, &[69], 0.90, 150, false);
    push_step(&mut s, &[67, 48, 55], 1.02, 240, true);
    push_step(&mut s, &[70], 0.94, 180, false);
    push_step(&mut s, &[69], 0.90, 160, false);
    push_step(&mut s, &[67], 0.88, 160, false);
    push_step(&mut s, &[65, 53, 57], 1.02, 240, true);
    push_step(&mut s, &[69], 0.94, 180, false);
    push_step(&mut s, &[67], 0.90, 160, false);
    push_step(&mut s, &[65], 0.88, 160, false);
    push_step(&mut s, &[64, 48, 55], 1.00, 220, true);
    push_step(&mut s, &[65], 0.88, 150, false);
    push_step(&mut s, &[67], 0.92, 150, false);
    push_step(&mut s, &[69, 53], 0.98, 200, false);
    push_step(&mut s, &[71], 0.94, 160, false);
    push_step(&mut s, &[72, 48, 55], 1.05, 240, true);
    push_step(&mut s, &[74], 0.96, 160, false);
    push_step(&mut s, &[76, 48], 1.04, 220, false);
    for &(m, acc) in &[
        (79u8, 1.04f32), (77, 0.94), (76, 0.92), (74, 0.90),
        (72, 0.98), (71, 0.90), (69, 0.88), (67, 0.86),
        (76, 1.02), (74, 0.92), (72, 0.90), (71, 0.88),
        (69, 0.94), (67, 0.88), (65, 0.86), (64, 0.90),
    ] {
        push_step(&mut s, &[m], acc, 140, false);
    }

    append_section_a_half(&mut s, false);
    append_section_a_half(&mut s, true);

    push_step(&mut s, &[69, 45], 1.02, 220, true);
    push_step(&mut s, &[67, 45], 0.98, 220, false);
    push_step(&mut s, &[65, 45], 1.00, 220, false);
    push_step(&mut s, &[64, 45], 0.98, 220, false);
    push_step(&mut s, &[69, 45, 57], 1.08, 250, true);
    push_step(&mut s, &[74, 46, 53], 1.08, 260, true);
    push_step(&mut s, &[72], 0.96, 180, false);
    push_step(&mut s, &[70], 0.94, 180, false);
    push_step(&mut s, &[69, 45, 53], 1.04, 240, true);
    push_step(&mut s, &[68, 40, 52], 1.06, 260, true);
    for &m in &[57u8, 60, 64, 69, 72, 76, 74, 72, 71] {
        push_step(&mut s, &[m], 0.96, 145, false);
    }
    for &m in &[81u8, 80, 79, 78, 77, 76, 75, 74, 73, 72, 71, 70, 69, 68, 67, 66, 65] {
        push_step(&mut s, &[m], 0.90, 130, false);
    }

    append_section_a_half(&mut s, false);
    append_section_a_half(&mut s, true);
    push_step(&mut s, &[69, 45, 52, 60], 1.12, 420, true);

    s
}

// ============================================================================
// 2. 莫扎特《土耳其进行曲》 (Rondo Alla Turca, K. 331, 1783 — A 小调 → C 大调 → A 大调辉煌终段)
// ============================================================================
fn build_turkish_march() -> Vec<NoteEvent> {
    let mut s = Vec::with_capacity(116);
    let append_theme_a = |out: &mut Vec<NoteEvent>, end_on_tonic: bool| {
        append_compact_phrases(
            out,
            &[
                (71, None, 0.90, 115, true),      // B4
                (69, None, 0.88, 115, false),     // A4
                (68, None, 0.88, 115, false),     // G#4
                (69, None, 0.92, 115, false),     // A4
                (72, Some(45), 1.04, 220, true),  // C5 + A2
                (74, None, 0.90, 115, false),     // D5
                (72, None, 0.88, 115, false),     // C5
                (71, None, 0.88, 115, false),     // B4
                (72, None, 0.92, 115, false),     // C5
                (76, Some(45), 1.06, 220, true),  // E5 + A2
                (77, None, 0.92, 115, false),     // F5
                (76, None, 0.90, 115, false),     // E5
                (75, None, 0.90, 115, false),     // D#5
                (76, None, 0.94, 115, false),     // E5
                (83, Some(52), 1.02, 115, true),  // B5 + E3
                (81, None, 0.92, 115, false),     // A5
                (80, None, 0.90, 115, false),     // G#5
                (81, None, 0.94, 115, false),     // A5
                (83, None, 0.98, 115, false),     // B5
                (81, None, 0.92, 115, false),     // A5
                (80, None, 0.90, 115, false),     // G#5
                (81, None, 0.95, 115, false),     // A5
                (84, Some(45), 1.08, 240, true),  // C6 + A2
                (81, Some(45), 0.98, 180, false), // A5
                (84, Some(48), 1.04, 180, false), // C6
            ],
        );
        if !end_on_tonic {
            append_compact_phrases(
                out,
                &[
                    (83, Some(50), 1.02, 160, true),  // B5
                    (81, None, 0.94, 160, false),     // A5
                    (79, Some(52), 0.98, 160, false), // G5
                    (81, Some(54), 1.00, 160, false), // A5
                    (83, Some(55), 1.04, 160, true),  // B5
                    (81, None, 0.94, 160, false),     // A5
                    (79, None, 0.92, 160, false),     // G5
                    (78, Some(47), 0.98, 160, false), // F#5
                    (76, Some(52), 1.06, 260, true),  // E5 cadence
                ],
            );
        } else {
            append_compact_phrases(
                out,
                &[
                    (79, Some(43), 0.98, 160, true),  // G5
                    (81, Some(45), 1.00, 160, false), // A5
                    (83, Some(47), 1.02, 160, false), // B5
                    (81, Some(48), 0.98, 160, false), // A5
                    (79, Some(50), 0.94, 160, false), // G5
                    (80, Some(52), 0.98, 160, false), // G#5
                    (81, Some(45), 1.08, 280, true),  // A5 tonic!
                ],
            );
        }
    };

    append_theme_a(&mut s, false);
    append_theme_a(&mut s, true);

    // C 大调明朗中段 + A 大调土耳其军乐团凯旋段落
    append_compact_phrases(
        &mut s,
        &[
            (76, Some(48), 1.00, 165, true),  // E5
            (77, None, 0.94, 165, false),     // F5
            (79, Some(48), 1.04, 210, true),  // G5
            (79, None, 0.96, 165, false),     // G5
            (81, None, 1.00, 125, false),     // A5
            (79, None, 0.94, 125, false),     // G5
            (77, None, 0.92, 125, false),     // F5
            (76, None, 0.92, 125, false),     // E5
            (74, Some(43), 1.04, 240, true),  // D5
            (76, Some(48), 0.98, 165, false), // E5
            (77, None, 0.94, 165, false),     // F5
            (79, Some(48), 1.04, 210, true),  // G5
            (79, None, 0.96, 165, false),
            (81, None, 1.00, 125, false),
            (79, None, 0.94, 125, false),
            (77, None, 0.92, 125, false),
            (76, None, 0.94, 125, false),
            (72, Some(48), 1.06, 260, true),  // C5
            // A Major Alla Turca Janissary Finale!
            (73, Some(45), 1.06, 180, true),  // C#5 + A2
            (76, Some(52), 1.02, 180, false), // E5
            (81, Some(45), 1.10, 240, true),  // A5!
            (73, None, 0.94, 150, false),     // C#5
            (74, Some(50), 1.00, 165, false), // D5
            (76, Some(52), 1.02, 165, false), // E5
            (78, Some(50), 1.04, 180, true),  // F#5
            (76, Some(52), 0.98, 160, false), // E5
            (74, None, 0.94, 160, false),     // D5
            (73, Some(45), 1.02, 180, true),  // C#5
            (71, Some(52), 0.98, 180, false), // B4
            (81, Some(45), 1.08, 220, true),  // A5
            (80, Some(52), 1.00, 160, false), // G#5
            (81, Some(45), 1.12, 360, true),  // Final A5 + A2!
        ],
    );
    s
}

// ============================================================================
// 3. 巴赫/佩措尔德《G 大调小步舞曲》 (Minuet in G, BWV Anh. 114, 1725)
// ============================================================================
fn build_minuet_in_g() -> Vec<NoteEvent> {
    let mut s = Vec::with_capacity(96);
    let phrase_1 = &[
        (74, Some(55), 1.02, 240, true),  // D5 + G3
        (67, None, 0.88, 150, false),     // G4
        (69, None, 0.90, 150, false),     // A4
        (71, None, 0.92, 150, false),     // B4
        (72, None, 0.94, 150, false),     // C5
        (74, Some(55), 1.02, 240, true),  // D5
        (67, Some(43), 0.90, 220, false), // G4
        (67, None, 0.88, 220, false),     // G4
        (76, Some(48), 1.04, 240, true),  // E5 + C3
        (72, None, 0.90, 150, false),     // C5
        (74, None, 0.92, 150, false),     // D5
        (76, None, 0.96, 150, false),     // E5
        (78, None, 0.98, 150, false),     // F#5
        (79, Some(43), 1.06, 240, true),  // G5 + G2
        (67, None, 0.90, 220, false),     // G4
        (67, None, 0.88, 220, false),     // G4
        (72, Some(45), 1.02, 230, true),  // C5 + A2
        (74, None, 0.94, 150, false),     // D5
        (72, None, 0.92, 150, false),     // C5
        (71, None, 0.90, 150, false),     // B4
        (69, None, 0.88, 150, false),     // A4
        (71, Some(43), 1.00, 230, true),  // B4 + G2
        (72, None, 0.94, 150, false),     // C5
        (71, None, 0.92, 150, false),     // B4
        (69, None, 0.90, 150, false),     // A4
        (67, None, 0.88, 150, false),     // G4
    ];
    append_compact_phrases(&mut s, phrase_1);
    append_compact_phrases(
        &mut s,
        &[
            (66, Some(50), 0.98, 220, true),  // F#4 + D3
            (67, None, 0.90, 150, false),     // G4
            (69, None, 0.92, 150, false),     // A4
            (71, None, 0.94, 150, false),     // B4
            (67, None, 0.90, 150, false),     // G4
            (69, Some(50), 1.04, 320, true),  // A4 half cadence
        ],
    );
    append_compact_phrases(&mut s, phrase_1);
    append_compact_phrases(
        &mut s,
        &[
            (69, Some(50), 0.98, 220, true),  // A4
            (71, None, 0.92, 150, false),     // B4
            (69, None, 0.90, 150, false),     // A4
            (67, None, 0.88, 150, false),     // G4
            (66, Some(50), 0.92, 150, false), // F#4
            (67, Some(43), 1.08, 340, true),  // G4 tonic cadence!
            // B Section (G Major -> E minor -> G Major)
            (83, Some(55), 1.06, 240, true),  // B5!
            (79, None, 0.92, 150, false),     // G5
            (81, None, 0.96, 150, false),     // A5
            (78, None, 0.92, 150, false),     // F#5
            (79, None, 0.96, 150, false),     // G5
            (81, Some(50), 1.04, 240, true),  // A5
            (74, None, 0.90, 150, false),     // D5
            (76, None, 0.92, 150, false),     // E5
            (78, None, 0.94, 150, false),     // F#5
            (74, None, 0.90, 150, false),     // D5
            (79, Some(52), 1.04, 230, true),  // G5 + E3
            (76, None, 0.92, 150, false),     // E5
            (78, None, 0.94, 150, false),     // F#5
            (79, None, 0.98, 150, false),     // G5
            (74, None, 0.90, 150, false),     // D5
            (73, Some(45), 1.00, 220, true),  // C#5 + A2
            (71, None, 0.92, 160, false),     // B4
            (73, None, 0.94, 160, false),     // C#5
            (69, Some(45), 0.96, 180, false), // A4
            (69, None, 0.92, 150, false),
            (71, None, 0.94, 150, false),
            (73, None, 0.96, 150, false),
            (74, Some(50), 1.04, 240, true),  // D5
            (76, Some(48), 1.00, 200, false), // E5
            (74, Some(47), 0.98, 200, false), // D5
            (72, Some(45), 0.96, 200, false), // C5
            (71, Some(43), 0.98, 200, true),  // B4
            (69, Some(50), 0.96, 200, false), // A4
            (67, Some(43), 1.10, 380, true),  // Final G4 + G2!
        ],
    );
    s
}

// ============================================================================
// 4. 维瓦尔第《四季 · 春》第一乐章 (Spring, Op. 8 No. 1, 1725 — E 大调)
// ============================================================================
fn build_spring_vivaldi() -> Vec<NoteEvent> {
    let mut s = Vec::with_capacity(92);
    let ritornello = &[
        (76, None, 0.94, 170, true),      // E5 pickup
        (80, Some(52), 1.04, 200, true),  // G#5 + E3
        (80, None, 0.98, 200, false),     // G#5
        (80, None, 0.98, 200, false),     // G#5
        (78, None, 0.92, 130, false),     // F#5
        (76, None, 0.92, 130, false),     // E5
        (83, Some(52), 1.08, 300, true),  // B5!
        (83, None, 0.94, 125, false),     // B5
        (81, None, 0.92, 125, false),     // A5
        (80, Some(52), 1.02, 200, true),  // G#5
        (80, None, 0.96, 200, false),     // G#5
        (80, None, 0.96, 200, false),     // G#5
        (78, None, 0.92, 130, false),     // F#5
        (76, None, 0.92, 130, false),     // E5
        (83, Some(52), 1.08, 300, true),  // B5!
        (83, None, 0.94, 125, false),     // B5
        (81, None, 0.92, 125, false),     // A5
        (80, Some(56), 1.02, 190, true),  // G#5
        (81, None, 0.96, 130, false),     // A5
        (83, None, 1.02, 130, false),     // B5
        (81, Some(57), 1.00, 190, false), // A5
        (80, Some(52), 0.96, 190, false), // G#5
        (78, Some(47), 1.04, 230, true),  // F#5 + B2
        (75, None, 0.92, 180, false),     // D#5
        (71, Some(47), 0.96, 220, false), // B4
    ];
    append_compact_phrases(&mut s, ritornello);
    // Phrase B (cascade & birdsong episode)
    let phrase_b = &[
        (76, None, 0.94, 160, true),      // E5 pickup
        (83, Some(52), 1.04, 190, true),  // B5
        (81, None, 0.96, 140, false),     // A5
        (80, Some(52), 1.00, 190, false), // G#5
        (81, None, 0.96, 160, false),     // A5
        (83, None, 1.02, 160, false),     // B5
        (80, Some(52), 1.04, 220, true),  // G#5
        (76, None, 0.92, 170, false),     // E5
        (83, Some(52), 1.04, 190, true),  // B5
        (81, None, 0.96, 140, false),     // A5
        (80, Some(52), 1.00, 190, false), // G#5
        (81, None, 0.96, 160, false),     // A5
        (83, None, 1.02, 160, false),     // B5
        (80, Some(52), 1.02, 220, true),  // G#5
        // Joyful Spring Birdsong Trills!
        (83, None, 1.00, 120, false),
        (80, None, 0.94, 120, false),
        (83, None, 1.02, 120, false),
        (80, None, 0.94, 120, false),
        (83, Some(52), 1.06, 180, true),
        (81, Some(57), 0.98, 160, false),
        (80, Some(52), 0.98, 160, false),
        (78, Some(47), 1.00, 180, false),
        (76, Some(52), 1.08, 320, true),  // E5 tonic
    ];
    append_compact_phrases(&mut s, phrase_b);
    append_compact_phrases(&mut s, ritornello);
    append_compact_phrases(
        &mut s,
        &[
            (76, None, 0.94, 150, true),
            (80, Some(52), 1.02, 170, true),
            (81, None, 0.96, 140, false),
            (83, None, 1.02, 150, false),
            (81, Some(57), 0.98, 160, false),
            (80, Some(52), 1.00, 170, true),
            (78, Some(47), 0.98, 170, false),
            (76, Some(52), 1.02, 200, true),
            (71, None, 0.90, 150, false),
            (76, None, 0.96, 160, false),
            (80, None, 1.02, 170, false),
            (76, Some(40), 1.12, 380, true),
        ],
    );
    s
}

// ============================================================================
// 5. 李斯特/帕格尼尼《钟》 (La Campanella, S. 141 No. 3 — E 小调晶莹高音钟声编配，零超界裁剪)
// ============================================================================
fn build_la_campanella() -> Vec<NoteEvent> {
    let mut s = Vec::with_capacity(96);
    let bell_theme = &[
        (71, None, 0.90, 130, true),      // B4 bell strike
        (83, None, 1.02, 130, false),     // B5 high bell!
        (71, Some(52), 0.96, 130, true),  // B4 + E3
        (83, None, 1.02, 130, false),     // B5
        (81, None, 0.98, 130, false),     // A5
        (83, None, 1.02, 130, false),     // B5
        (79, Some(52), 1.00, 130, true),  // G5
        (83, None, 1.02, 130, false),     // B5
        (78, Some(47), 1.02, 130, true),  // F#5 + B2
        (83, None, 1.02, 130, false),     // B5
        (78, None, 0.96, 130, false),     // F#5
        (76, None, 0.94, 130, false),     // E5
        (75, Some(47), 0.98, 130, false), // D#5
        (83, None, 1.04, 130, false),     // B5
        (76, Some(52), 1.06, 200, true),  // E5 + E3
        (83, None, 1.00, 150, false),     // B5 echo
    ];
    append_compact_phrases(&mut s, bell_theme);
    append_compact_phrases(
        &mut s,
        &[
            // Descending chromatic/diatonic bell variation
            (76, Some(52), 1.00, 130, true),  // E5
            (84, None, 1.06, 130, false),     // C6 peak bell!
            (74, Some(50), 0.98, 130, true),  // D5
            (83, None, 1.04, 130, false),     // B5
            (72, Some(48), 0.98, 130, true),  // C5
            (81, None, 1.02, 130, false),     // A5
            (71, Some(47), 1.00, 130, true),  // B4
            (79, None, 1.00, 130, false),     // G5
            (69, Some(45), 0.96, 130, false), // A4
            (78, None, 1.00, 130, false),     // F#5
            (67, Some(52), 0.98, 150, true),  // G4
            (76, None, 1.02, 150, false),     // E5
            (66, Some(47), 0.96, 150, false), // F#4
            (75, None, 1.00, 150, false),     // D#5
            (64, Some(52), 1.06, 240, true),  // E4 + E3
            // G Major Lyrical Contrast Episode
            (74, Some(43), 1.02, 170, true),  // D5 + G2
            (79, None, 1.00, 150, false),     // G5
            (78, None, 0.94, 150, false),     // F#5
            (79, None, 0.98, 150, false),     // G5
            (81, Some(50), 1.04, 180, true),  // A5
            (79, None, 0.96, 150, false),     // G5
            (78, None, 0.94, 150, false),     // F#5
            (76, Some(48), 0.98, 160, false), // E5
            (74, Some(43), 1.02, 200, true),  // D5
            (72, None, 0.92, 150, false),     // C5
            (71, Some(47), 0.98, 180, false), // B4
            (75, Some(47), 1.02, 200, true),  // D#5 dominant lead-back!
        ],
    );
    append_compact_phrases(&mut s, bell_theme);
    append_compact_phrases(
        &mut s,
        &[
            // Virtuoso bell coda & E-minor cadence
            (71, None, 0.92, 120, true),
            (83, None, 1.04, 120, false),
            (72, Some(48), 0.96, 120, true),
            (84, None, 1.06, 120, false),
            (71, Some(47), 0.96, 120, true),
            (83, None, 1.04, 120, false),
            (69, Some(45), 0.94, 120, false),
            (81, None, 1.02, 120, false),
            (67, Some(52), 0.98, 130, true),
            (79, None, 1.02, 130, false),
            (66, Some(47), 0.96, 130, false),
            (78, None, 1.00, 130, false),
            (75, Some(47), 1.02, 140, true),
            (83, None, 1.06, 140, false),
            (76, Some(52), 1.04, 160, true),
            (79, None, 1.02, 150, false),
            (83, None, 1.08, 160, false),
            (76, Some(40), 1.12, 380, true),
        ],
    );
    s
}

// ============================================================================
// 6. 贝多芬《月光奏鸣曲》第一乐章 (Moonlight Sonata, Op. 27 No. 2, 1801)
// ============================================================================
fn build_complete_moonlight_sonata() -> Vec<NoteEvent> {
    let mut s = Vec::with_capacity(100);
    for &(pitches, acc, anchor) in &[
        (&[56u8, 49][..], 0.92f32, true),
        (&[61], 0.84, false),
        (&[64], 0.88, false),
        (&[56, 47], 0.92, true),
        (&[61], 0.84, false),
        (&[64], 0.88, false),
    ] {
        push_step(&mut s, pitches, acc, 210, anchor);
    }

    let body: &[(&[u8], f32, u16, bool)] = &[
        (&[68, 49, 56], 1.04, 240, true),
        (&[61], 0.82, 190, false),
        (&[64], 0.84, 190, false),
        (&[68], 0.96, 210, false),
        (&[68], 0.90, 160, false),
        (&[69, 45, 57], 1.06, 250, true),
        (&[61], 0.82, 190, false),
        (&[64], 0.86, 190, false),
        (&[68, 45], 0.98, 220, false),
        (&[66, 50, 57], 1.04, 240, true),
        (&[62], 0.84, 190, false),
        (&[71], 1.02, 220, false),
        (&[64, 44, 56], 1.00, 230, true),
        (&[63], 0.92, 200, false),
        (&[61, 49, 56], 1.06, 280, true),
        (&[56], 0.80, 190, false),
        (&[61], 0.84, 190, false),
        (&[64], 0.88, 190, false),
        (&[68, 48, 56], 0.98, 210, true),
        (&[71, 52, 59], 1.06, 250, true),
        (&[64], 0.82, 190, false),
        (&[68], 0.86, 190, false),
        (&[71], 0.96, 200, false),
        (&[71], 0.90, 160, false),
        (&[72, 52, 60], 1.06, 250, true),
        (&[64], 0.84, 190, false),
        (&[71, 52, 59], 1.02, 230, false),
        (&[67, 52, 59], 1.04, 240, true),
        (&[64], 0.84, 190, false),
        (&[71], 1.00, 220, false),
        (&[69, 42, 57], 1.04, 240, true),
        (&[66], 0.92, 200, false),
        (&[67, 47, 55], 1.00, 220, true),
        (&[66, 47, 54], 1.02, 250, false),
        (&[64, 52, 59], 1.05, 280, true),
        (&[69, 42, 57], 1.04, 220, true),
        (&[61], 0.82, 180, false),
        (&[73, 42, 57], 1.08, 240, true),
        (&[66], 0.86, 180, false),
        (&[74, 47, 59], 1.08, 240, true),
        (&[73], 0.98, 190, false),
        (&[71, 50, 59], 1.02, 210, false),
        (&[69, 42, 54], 1.00, 210, true),
        (&[68, 44, 56], 1.04, 230, true),
        (&[56, 44], 0.92, 175, false),
        (&[60], 0.88, 175, false),
        (&[63], 0.90, 175, false),
        (&[66], 0.94, 175, false),
        (&[68], 0.98, 175, false),
        (&[72], 1.02, 175, false),
        (&[75, 44], 1.06, 200, true),
        (&[73, 49], 1.06, 210, true),
        (&[68], 0.94, 180, false),
        (&[64], 0.90, 180, false),
        (&[61], 0.88, 180, false),
        (&[60, 44], 0.92, 190, false),
        (&[63], 0.90, 190, false),
        (&[66], 0.94, 190, false),
        (&[68], 0.98, 200, false),
        (&[68, 49, 56], 1.04, 240, true),
        (&[68], 0.94, 190, false),
        (&[68], 0.90, 160, false),
        (&[69, 45, 57], 1.06, 240, true),
        (&[68], 0.96, 210, false),
        (&[66, 50, 57], 1.02, 230, true),
        (&[64, 44, 56], 0.98, 220, false),
        (&[63, 44, 54], 0.96, 220, false),
        (&[61, 49, 56], 1.06, 280, true),
        (&[56, 49], 0.90, 240, false),
        (&[64, 49, 56], 0.96, 260, false),
        (&[61, 37, 49, 56], 1.10, 460, true),
    ];
    for &(p, acc, ioi, anc) in body {
        push_step(&mut s, p, acc, ioi, anc);
    }
    s
}

// ============================================================================
// 7. 德彪西《月光》 (Clair de Lune, Suite bergamasque, 1890/1905 — 降 D 大调)
// ============================================================================
fn build_clair_de_lune() -> Vec<NoteEvent> {
    let mut s = Vec::with_capacity(92);
    append_compact_phrases(
        &mut s,
        &[
            // Andante très expressif (Db major: Ab5-F5 | Eb5-F5-Eb5-Db5...)
            (80, Some(49), 1.02, 260, true),  // Ab5 + Db3
            (77, Some(56), 0.98, 260, false), // F5 + Ab3
            (75, Some(54), 0.96, 180, true),  // Eb5 + Gb3
            (77, None, 0.94, 180, false),     // F5
            (75, None, 0.94, 240, false),     // Eb5
            (73, Some(49), 1.00, 260, true),  // Db5 + Db3
            (75, None, 0.92, 180, false),     // Eb5
            (73, None, 0.90, 180, false),     // Db5
            (72, Some(51), 0.94, 180, false), // C5 + Eb3
            (75, None, 0.96, 220, false),     // Eb5
            (73, Some(46), 1.02, 280, true),  // Db5 + Bb2
            (72, None, 0.90, 180, false),     // C5
            (70, None, 0.90, 180, false),     // Bb4
            (72, None, 0.92, 180, false),     // C5
            (70, Some(44), 0.96, 220, true),  // Bb4 + Ab2
            (68, None, 0.94, 260, false),     // Ab4
            (70, Some(42), 0.94, 180, true),  // Bb4 + Gb2
            (68, None, 0.90, 180, false),     // Ab4
            (66, None, 0.88, 180, false),     // Gb4
            (70, None, 0.94, 210, false),     // Bb4
            (68, Some(44), 0.98, 230, true),  // Ab4 + Ab2
            (66, None, 0.88, 180, false),     // Gb4
            (65, Some(49), 1.04, 300, true),  // F4 + Db3
            // Second luminous arch rising to Db6/C6 -> Un poco mosso flowing arpeggio section!
            (77, Some(49), 1.02, 240, true),  // F5
            (73, Some(53), 0.96, 240, false), // Db5
            (75, Some(54), 0.98, 180, true),  // Eb5
            (77, None, 0.96, 180, false),     // F5
            (80, Some(46), 1.06, 260, true),  // Ab5!
            (78, None, 0.96, 190, false),     // Gb5
            (77, None, 0.94, 190, false),     // F5
            (75, Some(44), 0.98, 220, false), // Eb5
            (73, Some(49), 1.04, 280, true),  // Db5
            // Un poco mosso — Flowing Moonlight Arpeggio Cantabile
            (68, Some(49), 0.94, 170, true),  // Ab4
            (70, None, 0.90, 160, false),     // Bb4
            (73, None, 0.94, 160, false),     // Db5
            (77, Some(54), 1.04, 220, true),  // F5
            (75, None, 0.96, 170, false),     // Eb5
            (73, None, 0.92, 170, false),     // Db5
            (70, Some(51), 0.96, 190, false), // Bb4
            (72, Some(44), 0.98, 180, true),  // C5
            (75, None, 0.96, 170, false),     // Eb5
            (80, Some(44), 1.06, 230, true),  // Ab5!
            (78, None, 0.98, 180, false),     // Gb5
            (77, None, 0.96, 180, false),     // F5
            (75, Some(44), 0.94, 180, false), // Eb5
            (73, Some(49), 1.04, 240, true),  // Db5
            // E major / C#menharmonic shimmer & return to Db major peace
            (76, Some(52), 1.00, 190, true),  // E5 luminous modulation
            (75, None, 0.94, 170, false),     // D#5
            (73, Some(49), 0.96, 190, false), // C#5
            (71, None, 0.90, 170, false),     // B4
            (68, Some(44), 0.96, 200, true),  // G#4 / Ab4 pivot
            (70, None, 0.92, 180, false),     // Bb4
            (73, Some(49), 0.98, 200, true),  // Db5
            (77, None, 1.02, 200, false),     // F5
            (80, Some(49), 1.06, 260, true),  // Ab5
            (77, Some(56), 0.98, 230, false), // F5
            (75, Some(44), 0.94, 220, false), // Eb5
            (73, Some(49), 1.04, 260, true),  // Db5
            (68, Some(53), 0.92, 220, false), // Ab4
            (65, Some(49), 0.94, 240, false), // F4
            (73, Some(37), 1.08, 420, true),  // Final Db5 + Db2!
        ],
    );
    // Add gentle closing Db major arpeggio shimmer so total >= 76 steps
    append_compact_phrases(
        &mut s,
        &[
            (61, Some(49), 0.84, 180, false),
            (65, None, 0.86, 180, false),
            (68, None, 0.88, 180, false),
            (73, None, 0.92, 180, false),
            (77, None, 0.96, 190, false),
            (80, None, 1.00, 210, true),
            (77, None, 0.92, 190, false),
            (73, None, 0.90, 190, false),
            (68, None, 0.88, 200, false),
            (65, Some(49), 0.92, 240, false),
            (61, Some(37), 1.06, 420, true),
        ],
    );
    s
}

// ============================================================================
// 8. 肖邦《降 E 大调夜曲》 (Nocturne in Eb Major, Op. 9 No. 2, 1832)
// ============================================================================
fn build_chopin_nocturne() -> Vec<NoteEvent> {
    let mut s = Vec::with_capacity(92);
    let main_cantabile = &[
        (70, None, 0.92, 200, true),      // Bb4 pickup
        (79, Some(51), 1.06, 300, true),  // G5 + Eb3 (iconic soaring 6th!)
        (77, None, 0.94, 180, false),     // F5
        (79, None, 0.96, 180, false),     // G5
        (77, Some(50), 0.96, 200, false), // F5 + D3
        (75, Some(51), 1.00, 230, true),  // Eb5 + Eb3
        (70, None, 0.88, 200, false),     // Bb4
        (79, Some(48), 1.04, 260, true),  // G5 + C3
        (72, None, 0.90, 200, false),     // C5
        (80, Some(53), 1.06, 260, true),  // Ab5 + F3
        (79, None, 0.96, 180, false),     // G5
        (77, None, 0.94, 180, false),     // F5
        (79, None, 0.96, 180, false),     // G5
        (75, Some(46), 1.00, 240, true),  // Eb5 + Bb2
        (74, Some(46), 1.02, 280, true),  // D5
        (75, None, 0.92, 190, false),     // Eb5
        (77, Some(46), 0.98, 240, false), // F5
    ];
    append_compact_phrases(&mut s, main_cantabile);
    append_compact_phrases(
        &mut s,
        &[
            // Chopin's ornamental chromatic turn into Phrase 2
            (70, None, 0.90, 150, true),      // Bb4
            (72, None, 0.90, 150, false),     // C5
            (74, None, 0.92, 150, false),     // D5
            (75, None, 0.94, 150, false),     // Eb5
            (77, None, 0.96, 150, false),     // F5
            (78, None, 0.98, 150, false),     // F#5
            (79, Some(51), 1.06, 260, true),  // G5 + Eb3
            (80, None, 0.98, 170, false),     // Ab5
            (79, None, 0.96, 170, false),     // G5
            (77, None, 0.94, 170, false),     // F5
            (75, Some(51), 1.00, 220, true),  // Eb5
            (79, Some(52), 1.04, 240, true),  // G5 + E3 dim7
            (77, Some(53), 1.02, 220, false), // F5 + F3
            (75, None, 0.94, 180, false),     // Eb5
            (74, Some(46), 0.98, 200, false), // D5 + Bb2
            (77, None, 1.00, 200, false),     // F5
            (75, Some(51), 1.08, 320, true),  // Eb5 tonic resolution!
            // B Section (Bb major / C minor lyrical dialogue)
            (75, Some(46), 0.98, 220, true),  // Eb5
            (74, None, 0.94, 200, false),     // D5
            (72, Some(48), 0.98, 220, true),  // C5
            (74, None, 0.94, 180, false),     // D5
            (75, None, 0.98, 200, false),     // Eb5
            (79, Some(48), 1.04, 240, true),  // G5
            (77, Some(44), 1.00, 220, false), // F5 + Ab2
            (75, None, 0.94, 190, false),     // Eb5
            (74, Some(43), 0.98, 220, true),  // D5 + G2
            (72, Some(48), 1.02, 250, true),  // C5 + C3
            (74, None, 0.94, 180, false),     // D5
            (75, Some(44), 0.98, 200, false), // Eb5
            (77, Some(46), 1.02, 220, true),  // F5 + Bb2
        ],
    );
    append_compact_phrases(&mut s, main_cantabile);
    append_compact_phrases(
        &mut s,
        &[
            // Sparkling Pianissimo Cadenza & Serene Eb Major Close
            (82, Some(46), 1.06, 180, true),  // Bb5 cadenza crest!
            (80, None, 0.98, 135, false),     // Ab5
            (79, None, 0.96, 135, false),     // G5
            (77, None, 0.94, 135, false),     // F5
            (75, None, 0.94, 135, false),     // Eb5
            (74, None, 0.92, 135, false),     // D5
            (72, None, 0.90, 135, false),     // C5
            (70, None, 0.90, 145, false),     // Bb4
            (75, Some(51), 1.02, 220, true),  // Eb5
            (79, None, 0.98, 180, false),     // G5
            (77, Some(46), 0.96, 190, false), // F5
            (74, None, 0.92, 180, false),     // D5
            (75, Some(51), 1.00, 230, true),  // Eb5
            (70, Some(46), 0.90, 220, false), // Bb4
            (75, Some(39), 1.10, 420, true),  // Eb5 + Eb2!
        ],
    );
    s
}

// ============================================================================
// 9. 萨蒂《裸体歌舞 第一号》 (Gymnopédie No. 1, 1888 — 极简治愈)
// ============================================================================
fn build_gymnopedie_no1() -> Vec<NoteEvent> {
    let mut s = Vec::with_capacity(84);
    append_compact_phrases(
        &mut s,
        &[
            // Iconic 2-bar Gmaj7 -> Dmaj7 sway
            (66, Some(43), 0.90, 260, true),  // F#4 + G2
            (71, Some(59), 0.88, 240, false), // B4 + B3
            (66, Some(38), 0.90, 260, true),  // F#4 + D2
            (69, Some(57), 0.88, 240, false), // A4 + A3
            // Floating Melody 1: F#5 - A5 - G5 - F#5 - C#5 - B4 - C#5 - D5 | A4 -> F#4
            (78, Some(43), 1.00, 240, true),  // F#5 + G2
            (81, None, 1.04, 240, false),     // A5
            (79, None, 0.98, 240, false),     // G5
            (78, Some(38), 1.00, 240, true),  // F#5 + D2
            (73, None, 0.92, 240, false),     // C#5
            (71, None, 0.90, 240, false),     // B4
            (73, Some(43), 0.94, 240, true),  // C#5 + G2
            (74, None, 0.98, 240, false),     // D5
            (69, Some(38), 1.02, 320, true),  // A4 + D2
            (66, Some(43), 0.94, 300, true),  // F#4 + G2
            // Repeat opening phrase dropping into mysterious F# minor / B minor
            (78, Some(38), 1.00, 240, true),  // F#5 + D2
            (81, None, 1.04, 240, false),     // A5
            (79, None, 0.98, 240, false),     // G5
            (78, Some(43), 1.00, 240, true),  // F#5 + G2
            (73, None, 0.92, 240, false),     // C#5
            (71, None, 0.90, 240, false),     // B4
            (73, Some(38), 0.94, 240, true),  // C#5 + D2
            (74, None, 0.98, 240, false),     // D5
            (69, Some(42), 1.00, 300, true),  // A4 + F#2
            (73, Some(47), 0.98, 280, true),  // C#5 + B2
            (78, Some(52), 1.04, 300, true),  // F#5 + E3
            (64, Some(40), 0.94, 300, true),  // E4 + E2
            // Middle modal ascent (A-B-C-E-D-B-D-C-B...)
            (69, Some(45), 0.94, 220, true),  // A4
            (71, None, 0.94, 220, false),     // B4
            (72, None, 0.96, 220, false),     // C5
            (76, Some(40), 1.04, 240, true),  // E5
            (74, None, 0.96, 220, false),     // D5
            (71, None, 0.92, 220, false),     // B4
            (74, Some(50), 1.00, 240, true),  // D5
            (72, None, 0.94, 220, false),     // C5
            (71, None, 0.92, 220, false),     // B4
            (76, Some(48), 1.04, 280, true),  // E5 + C3
            (74, Some(50), 1.00, 260, true),  // D5 + D3
            // Second soaring arch (D5-E5-F5-G5-A5-C5-D5-E5-D5-B4...)
            (74, None, 0.94, 210, false),     // D5
            (76, None, 0.96, 210, false),     // E5
            (77, Some(41), 1.00, 220, true),  // F5 + F2
            (79, None, 1.02, 220, false),     // G5
            (81, Some(45), 1.06, 260, true),  // A5!
            (72, None, 0.92, 210, false),     // C5
            (74, None, 0.94, 210, false),     // D5
            (76, Some(40), 1.00, 230, true),  // E5
            (74, None, 0.94, 210, false),     // D5
            (71, None, 0.90, 210, false),     // B4
            (74, Some(50), 0.98, 240, true),  // D5
            (73, None, 0.94, 220, false),     // C#5
            (71, None, 0.92, 220, false),     // B4
            (78, Some(38), 1.04, 300, true),  // F#5 + D2
            // Closing D-major / A-minor modal resolution
            (78, Some(43), 0.98, 240, true),
            (81, None, 1.02, 240, false),
            (79, None, 0.96, 240, false),
            (78, Some(38), 0.98, 240, true),
            (73, None, 0.92, 240, false),
            (71, None, 0.90, 240, false),
            (73, Some(43), 0.94, 240, true),
            (74, None, 0.96, 240, false),
            (69, Some(38), 1.00, 280, true),
            (74, Some(38), 1.08, 440, true),  // Serene D5 + D2 close!
        ],
    );
    // Gentle closing chords to reach >= 75 steps
    for &(m, b, acc) in &[
        (69u8, Some(43u8), 0.88f32),
        (71, None, 0.88),
        (74, None, 0.92),
        (78, Some(38), 0.96),
        (76, None, 0.92),
        (73, None, 0.90),
        (69, Some(45), 0.92),
        (71, Some(43), 0.90),
        (66, Some(38), 0.94),
        (69, None, 0.90),
        (74, None, 0.96),
        (78, Some(38), 1.06),
    ] {
        if let Some(bass) = b {
            push_step(&mut s, &[m, bass], acc, 230, true);
        } else {
            push_step(&mut s, &[m], acc, 220, false);
        }
    }
    s
}

// ============================================================================
// 10. 舒曼《梦幻曲》 (Träumerei, Kinderszenen Op. 15 No. 7, 1838 — F 大调)
// ============================================================================
fn build_traumerei() -> Vec<NoteEvent> {
    let mut s = Vec::with_capacity(88);
    let arch_1 = &[
        (60, None, 0.88, 220, true),      // C4 pickup
        (65, Some(41), 1.02, 300, true),  // F4 + F2
        (64, None, 0.88, 170, false),     // E4
        (65, None, 0.92, 170, false),     // F4
        (69, None, 0.96, 180, false),     // A4
        (72, None, 1.00, 190, false),     // C5
        (77, Some(46), 1.08, 320, true),  // F5 + Bb2 (poignant peak!)
        (77, None, 0.98, 190, false),     // F5
        (76, None, 0.96, 180, false),     // E5
        (74, None, 0.94, 180, false),     // D5
        (72, Some(45), 0.98, 200, true),  // C5 + A2
        (77, None, 1.00, 200, false),     // F5
        (67, None, 0.88, 180, false),     // G4
        (69, None, 0.90, 180, false),     // A4
        (70, Some(43), 0.96, 200, true),  // Bb4 + G2
        (74, None, 0.98, 200, false),     // D5
        (65, None, 0.88, 180, false),     // F4
        (67, None, 0.90, 180, false),     // G4
        (69, Some(48), 0.98, 230, true),  // A4 + C3
        (72, None, 0.96, 220, false),     // C5
        (67, Some(48), 0.94, 280, true),  // G4 half cadence
    ];
    append_compact_phrases(&mut s, arch_1);

    // Second higher arch soaring to A5 over Gm7/C9!
    append_compact_phrases(
        &mut s,
        &[
            (60, None, 0.88, 210, true),      // C4 pickup
            (65, Some(41), 1.02, 290, true),  // F4
            (64, None, 0.88, 170, false),     // E4
            (65, None, 0.92, 170, false),     // F4
            (69, None, 0.96, 180, false),     // A4
            (72, None, 1.00, 190, false),     // C5
            (81, Some(51), 1.10, 340, true),  // A5 climax!
            (79, None, 1.00, 190, false),     // G5
            (77, None, 0.96, 180, false),     // F5
            (76, None, 0.94, 180, false),     // E5
            (74, Some(50), 1.00, 210, true),  // D5 + D3
            (79, None, 1.02, 200, false),     // G5
            (71, None, 0.90, 180, false),     // B4
            (72, Some(48), 0.98, 210, true),  // C5 + C3
            (76, None, 0.98, 200, false),     // E5
            (69, Some(41), 0.94, 200, false), // A4
            (71, Some(43), 0.96, 210, false), // B4
            (72, Some(48), 1.04, 300, true),  // C5 modulation to C major
            // B Section (Bb major / D minor tender sequence)
            (67, None, 0.88, 200, true),      // G4
            (70, Some(46), 1.00, 260, true),  // Bb4 + Bb2
            (69, None, 0.90, 170, false),     // A4
            (70, None, 0.94, 170, false),     // Bb4
            (74, None, 0.98, 180, false),     // D5
            (79, Some(43), 1.06, 280, true),  // G5 + G2
            (77, None, 0.98, 190, false),     // F5
            (76, None, 0.94, 180, false),     // E5
            (74, Some(50), 0.98, 200, true),  // D5 + D3
            (73, Some(45), 0.96, 200, false), // C#5 + A2
            (74, Some(50), 1.02, 260, true),  // D5
            (72, Some(48), 0.96, 220, false), // C5 dominant preparation
        ],
    );
    // Final F-major home arch & gentle resolution
    append_compact_phrases(&mut s, &arch_1[..18]);
    append_compact_phrases(
        &mut s,
        &[
            (69, Some(48), 0.98, 230, true),  // A4 + C3
            (67, Some(48), 0.94, 220, false), // G4
            (65, Some(41), 1.10, 440, true),  // F4 + F2 peaceful dream close!
        ],
    );
    s
}

// ============================================================================
// 11. 帕赫贝尔《D 大调卡农》 (Canon in D, ~1680 — 原调 D 大调抒情呈示 + 八分/十六分华彩变奏)
// ============================================================================
fn build_canon_in_d() -> Vec<NoteEvent> {
    let mut s = Vec::with_capacity(112);
    append_compact_phrases(
        &mut s,
        &[
            // 1) Serene Chorale Opening (F#5 - E5 - D5 - C#5 - B4 - A4 - B4 - C#5)
            (78, Some(50), 1.04, 280, true),  // F#5 + D3
            (76, Some(45), 0.98, 280, true),  // E5 + A2
            (74, Some(47), 1.00, 280, true),  // D5 + B2
            (73, Some(42), 0.96, 280, true),  // C#5 + F#2
            (71, Some(43), 0.98, 280, true),  // B4 + G2
            (69, Some(38), 0.94, 280, true),  // A4 + D2
            (71, Some(43), 0.98, 280, true),  // B4 + G2
            (73, Some(45), 1.02, 280, true),  // C#5 + A2
            // 2) Second Variation (D5 - C#5 - B4 - A4 - G4 - F#4 - G4 - E4 -> soaring!)
            (74, Some(50), 1.02, 210, true),  // D5
            (66, None, 0.86, 210, false),     // F#4
            (69, Some(45), 0.94, 210, true),  // A4
            (67, None, 0.88, 210, false),     // G4
            (66, Some(47), 0.94, 210, true),  // F#4
            (62, None, 0.84, 210, false),     // D4
            (66, Some(42), 0.92, 210, true),  // F#4
            (64, None, 0.88, 210, false),     // E4
            (62, Some(43), 0.94, 210, true),  // D4
            (59, None, 0.84, 210, false),     // B3
            (62, Some(38), 0.92, 210, true),  // D4
            (69, None, 0.96, 210, false),     // A4
            (67, Some(43), 0.96, 210, true),  // G4
            (71, None, 0.98, 210, false),     // B4
            (69, Some(45), 1.00, 210, true),  // A4
            (67, None, 0.92, 210, false),     // G4
            // 3) Iconic Sparkling 16th-Note Climax Variation! (F#5-G5-F#5-D5... A5-F#5-G5-A5...)
            (78, Some(50), 1.06, 150, true),  // F#5 + D3
            (74, None, 0.90, 150, false),     // D5
            (76, None, 0.94, 150, false),     // E5
            (78, None, 0.98, 150, false),     // F#5
            (76, Some(45), 1.02, 150, true),  // E5 + A2
            (73, None, 0.90, 150, false),     // C#5
            (74, None, 0.94, 150, false),     // D5
            (76, None, 0.98, 150, false),     // E5
            (74, Some(47), 1.02, 150, true),  // D5 + B2
            (71, None, 0.90, 150, false),     // B4
            (73, None, 0.92, 150, false),     // C#5
            (74, None, 0.96, 150, false),     // D5
            (73, Some(42), 0.98, 150, true),  // C#5 + F#2
            (69, None, 0.88, 150, false),     // A4
            (71, None, 0.92, 150, false),     // B4
            (73, None, 0.96, 150, false),     // C#5
            (71, Some(43), 1.02, 150, true),  // B4 + G2
            (74, None, 0.96, 150, false),     // D5
            (79, None, 1.02, 150, false),     // G5
            (78, None, 0.98, 150, false),     // F#5
            (76, Some(38), 1.00, 150, true),  // E5 + D2
            (74, None, 0.96, 150, false),     // D5
            (78, None, 1.00, 150, false),     // F#5
            (74, None, 0.92, 150, false),     // D5
            (71, Some(43), 0.98, 150, true),  // B4 + G2
            (74, None, 0.94, 150, false),     // D5
            (73, Some(45), 1.00, 150, true),  // C#5 + A2
            (69, None, 0.90, 150, false),     // A4
            // High Register Joyful Cascade (A5 - F#5 - G5 - A5 - F#5 - G5 - A5...)
            (81, Some(50), 1.08, 145, true),  // A5!
            (78, None, 0.94, 130, false),     // F#5
            (79, None, 0.96, 130, false),     // G5
            (81, None, 1.02, 145, false),     // A5
            (78, Some(45), 0.98, 130, true),  // F#5 + A2
            (79, None, 0.96, 130, false),     // G5
            (81, None, 1.02, 130, false),     // A5
            (69, None, 0.86, 130, false),     // A4
            (71, None, 0.90, 130, false),     // B4
            (73, None, 0.92, 130, false),     // C#5
            (74, None, 0.94, 130, false),     // D5
            (76, None, 0.96, 130, false),     // E5
            (78, None, 0.98, 130, false),     // F#5
            (79, None, 1.00, 130, false),     // G5
            (78, Some(47), 1.04, 160, true),  // F#5 + B2
            (74, None, 0.92, 140, false),     // D5
            (76, None, 0.94, 140, false),     // E5
            (78, None, 0.98, 150, false),     // F#5
            (66, Some(42), 0.90, 140, true),  // F#4 + F#2
            (67, None, 0.90, 130, false),     // G4
            (69, None, 0.92, 130, false),     // A4
            (71, None, 0.94, 130, false),     // B4
            (69, None, 0.90, 130, false),     // A4
            (67, None, 0.88, 130, false),     // G4
            (69, Some(43), 0.98, 160, true),  // A4 + G2
            (74, None, 0.98, 150, false),     // D5
            (73, None, 0.94, 150, false),     // C#5
            (74, None, 0.98, 160, false),     // D5
            (71, Some(38), 0.96, 170, true),  // B4 + D2
            (74, None, 1.00, 170, false),     // D5
            (73, Some(45), 1.02, 200, true),  // C#5 + A2
            (74, None, 0.98, 180, false),     // D5
            (76, None, 1.02, 200, false),     // E5
            // Triumphant Return & Resolution
            (78, Some(50), 1.06, 250, true),  // F#5 + D3
            (76, Some(45), 1.00, 240, true),  // E5 + A2
            (74, Some(47), 1.02, 240, true),  // D5 + B2
            (73, Some(42), 0.96, 240, false), // C#5
            (71, Some(43), 1.00, 240, true),  // B4 + G2
            (69, Some(38), 0.96, 240, false), // A4
            (71, Some(43), 0.98, 220, true),  // B4
            (73, Some(45), 1.02, 240, false), // C#5
            (74, Some(38), 1.12, 420, true),  // D5 + D2 tonic!
        ],
    );
    s
}

// ============================================================================
// 12. 柴可夫斯基《天鹅湖》主题 (Swan Lake Theme, Op. 20, 1876 — B 小调)
// ============================================================================
fn build_swan_lake() -> Vec<NoteEvent> {
    let mut s = Vec::with_capacity(88);
    let swan_theme = &[
        (78, Some(47), 1.06, 340, true),  // F#5 + B2 (iconic oboe cry!)
        (71, None, 0.90, 170, false),     // B4
        (73, None, 0.92, 170, false),     // C#5
        (74, None, 0.94, 170, false),     // D5
        (76, None, 0.98, 170, false),     // E5
        (78, Some(47), 1.04, 280, true),  // F#5
        (74, None, 0.94, 200, false),     // D5
        (78, Some(50), 1.04, 280, true),  // F#5 + D3
        (74, None, 0.94, 200, false),     // D5
        (78, Some(47), 1.04, 280, true),  // F#5
        (71, None, 0.90, 170, false),     // B4
        (74, None, 0.94, 170, false),     // D5
        (71, None, 0.90, 170, false),     // B4
        (67, Some(52), 0.96, 190, false), // G4 + E3
        (74, None, 0.98, 210, false),     // D5
        (71, Some(47), 1.02, 320, true),  // B4 resolution
    ];
    append_compact_phrases(&mut s, swan_theme);
    append_compact_phrases(&mut s, swan_theme);

    // Dramatic Climax Episode (E minor / G major -> B minor passionate surge!)
    append_compact_phrases(
        &mut s,
        &[
            (73, Some(42), 0.96, 190, true),  // C#5
            (74, None, 0.96, 190, false),     // D5
            (76, Some(52), 1.02, 220, true),  // E5 + E3
            (74, None, 0.94, 180, false),     // D5
            (73, None, 0.92, 180, false),     // C#5
            (74, Some(47), 0.98, 200, true),  // D5
            (76, None, 1.00, 190, false),     // E5
            (78, Some(50), 1.04, 230, true),  // F#5
            (76, None, 0.96, 180, false),     // E5
            (74, None, 0.94, 180, false),     // D5
            (76, Some(52), 1.00, 200, true),  // E5
            (78, None, 1.02, 190, false),     // F#5
            (79, Some(43), 1.08, 250, true),  // G5 + G2!
            (78, None, 0.98, 180, false),     // F#5
            (76, None, 0.96, 180, false),     // E5
            (74, None, 0.94, 180, false),     // D5
            (78, Some(42), 1.04, 260, true),  // F#5 + F#2 dominant!
            (76, None, 0.96, 180, false),     // E5
            (74, None, 0.94, 180, false),     // D5
            (73, Some(42), 1.02, 280, true),  // C#5 half cadence
            // Soaring Octave Finale
            (83, Some(47), 1.10, 320, true),  // B5 climax!
            (78, None, 0.98, 200, false),     // F#5
            (79, Some(52), 1.04, 230, true),  // G5
            (78, None, 0.98, 190, false),     // F#5
            (76, None, 0.96, 190, false),     // E5
            (74, Some(47), 0.98, 200, false), // D5
            (73, Some(42), 0.98, 220, false), // C#5
        ],
    );
    append_compact_phrases(&mut s, swan_theme);
    push_step(&mut s, &[71, 47, 54, 62], 1.12, 420, true);
    s
}

// ============================================================================
// 13. 李斯特《爱之梦 第三号》 (Liebestraum No. 3, S. 541, 1850 — 降 A 大调)
// ============================================================================
fn build_liebestraum() -> Vec<NoteEvent> {
    let mut s = Vec::with_capacity(84);
    append_compact_phrases(
        &mut s,
        &[
            // Dolce cantando (Ab major: C5 - C5-B4-C5-Eb5 -> Db5...)
            (72, Some(44), 1.02, 280, true),  // C5 + Ab2
            (63, None, 0.80, 170, false),     // Eb4 arpeggio
            (68, None, 0.84, 170, false),     // Ab4
            (72, None, 0.96, 200, false),     // C5
            (71, None, 0.90, 170, false),     // B4
            (72, None, 0.96, 180, false),     // C5
            (75, Some(44), 1.04, 260, true),  // Eb5 + Ab2
            (73, Some(41), 1.04, 280, true),  // Db5 + F2 (Fm7 warmth)
            (65, None, 0.82, 170, false),     // F4
            (68, None, 0.86, 170, false),     // Ab4
            (70, None, 0.94, 200, true),      // Bb4
            (69, None, 0.90, 170, false),     // A4
            (70, None, 0.94, 180, false),     // Bb4
            (73, Some(46), 1.02, 250, true),  // Db5 + Bb2
            (72, Some(51), 1.02, 280, true),  // C5 + Eb3
            (70, None, 0.92, 200, false),     // Bb4
            (68, Some(44), 1.04, 300, true),  // Ab4 + Ab2
            // Rising Romantic Passion (C major / E major chromatic elevation!)
            (72, Some(44), 1.00, 240, true),  // C5
            (72, None, 0.94, 180, false),
            (71, None, 0.90, 170, false),
            (72, None, 0.96, 180, false),
            (76, Some(48), 1.06, 260, true),  // E5 + C3 luminous shift!
            (76, None, 0.98, 190, false),
            (75, None, 0.94, 170, false),     // D#5
            (76, None, 0.98, 180, false),     // E5
            (79, Some(48), 1.08, 260, true),  // G5!
            (77, Some(41), 1.04, 240, true),  // F5 + F2
            (75, None, 0.96, 180, false),     // Eb5
            (73, Some(46), 0.98, 200, false), // Db5
            (72, None, 0.94, 190, false),     // C5
            (75, Some(51), 1.02, 230, true),  // Eb5 + Eb3
            // Climax in High Register (Ab5 - G5 - F5 - Eb5 - Db5 - C5...)
            (80, Some(44), 1.10, 280, true),  // Ab5 climax!
            (68, None, 0.84, 160, false),
            (72, None, 0.88, 160, false),
            (79, Some(51), 1.04, 220, true),  // G5
            (77, Some(49), 1.02, 220, false), // F5 + Db3
            (75, Some(44), 1.00, 220, true),  // Eb5
            (73, Some(46), 0.98, 210, false), // Db5
            (72, Some(51), 0.98, 210, false), // C5
            (70, Some(51), 0.96, 210, false), // Bb4
            // Sparkling Cadenza Cascade & Tender Ab Major Return
            (80, None, 1.04, 145, true),
            (79, None, 0.96, 140, false),
            (77, None, 0.94, 140, false),
            (75, None, 0.94, 140, false),
            (73, None, 0.92, 140, false),
            (72, None, 0.92, 140, false),
            (70, None, 0.90, 140, false),
            (68, None, 0.90, 150, false),
            (72, Some(44), 1.02, 260, true),  // C5 reprise
            (71, None, 0.90, 180, false),
            (72, None, 0.96, 180, false),
            (75, Some(49), 1.04, 250, true),  // Eb5 + Db3
            (73, None, 0.96, 200, false),     // Db5
            (72, Some(44), 1.00, 220, true),  // C5
            (70, Some(51), 0.96, 220, false), // Bb4
            (68, Some(44), 1.04, 280, true),  // Ab4
            // Serene postlude arpeggio
            (63, Some(44), 0.86, 180, false),
            (68, None, 0.88, 180, false),
            (72, None, 0.92, 180, false),
            (75, None, 0.96, 190, false),
            (80, Some(44), 1.04, 260, true),
            (75, None, 0.92, 190, false),
            (72, None, 0.90, 190, false),
            (68, None, 0.88, 200, false),
            (72, None, 0.92, 200, false),
            (75, None, 0.96, 210, false),
            (73, Some(49), 0.96, 220, true),
            (72, Some(44), 0.98, 220, false),
            (70, Some(51), 0.94, 220, false),
            (68, Some(44), 1.00, 240, true),
            (63, None, 0.86, 200, false),
            (68, None, 0.90, 200, false),
            (72, None, 0.94, 220, false),
            (68, Some(44), 1.10, 440, true),  // Final Ab4 + Ab2!
        ],
    );
    s
}

// ============================================================================
// 14. 英格兰古曲《绿袖子》 (Greensleeves, 1580 — A 小调 / 多利亚调式)
// ============================================================================
fn build_greensleeves() -> Vec<NoteEvent> {
    let mut s = Vec::with_capacity(88);
    let verse = &[
        (69, None, 0.90, 180, true),      // A4 pickup
        (72, Some(45), 1.02, 280, true),  // C5 + A2
        (74, None, 0.94, 180, false),     // D5
        (76, Some(48), 1.02, 240, true),  // E5 + C3
        (77, None, 0.96, 140, false),     // F5
        (76, None, 0.94, 180, false),     // E5
        (74, Some(43), 1.00, 270, true),  // D5 + G2
        (71, None, 0.90, 180, false),     // B4
        (67, Some(43), 0.94, 230, true),  // G4
        (69, None, 0.90, 140, false),     // A4
        (71, None, 0.92, 180, false),     // B4
        (72, Some(45), 1.00, 270, true),  // C5 + A2
        (69, None, 0.90, 180, false),     // A4
        (69, Some(41), 0.94, 230, true),  // A4 + F2
        (68, None, 0.90, 140, false),     // G#4
        (69, None, 0.92, 180, false),     // A4
        (71, Some(40), 1.00, 270, true),  // B4 + E2
        (68, None, 0.90, 180, false),     // G#4
        (64, Some(40), 0.94, 240, false), // E4
        // Second half of verse resolving to A4
        (69, None, 0.92, 180, false),     // A4 pickup
        (72, Some(45), 1.02, 280, true),  // C5
        (74, None, 0.94, 180, false),     // D5
        (76, Some(48), 1.02, 240, true),  // E5
        (77, None, 0.96, 140, false),     // F5
        (76, None, 0.94, 180, false),     // E5
        (74, Some(43), 1.00, 270, true),  // D5
        (71, None, 0.90, 180, false),     // B4
        (67, Some(43), 0.94, 230, true),  // G4
        (69, None, 0.90, 140, false),     // A4
        (71, None, 0.94, 180, false),     // B4
        (72, Some(45), 1.00, 230, true),  // C5
        (71, None, 0.92, 140, false),     // B4
        (69, None, 0.92, 180, false),     // A4
        (68, Some(40), 0.96, 230, true),  // G#4 + E2
        (66, None, 0.90, 140, false),     // F#4
        (68, None, 0.92, 180, false),     // G#4
        (69, Some(45), 1.06, 320, true),  // A4 + A2!
    ];
    append_compact_phrases(&mut s, verse);

    // Refrain: "Greensleeves was all my joy" (G5 -> F#5-E5 -> D5...)
    let refrain = &[
        (79, Some(48), 1.08, 300, true),  // G5 + C3!
        (79, None, 0.98, 220, true),      // G5
        (78, None, 0.96, 140, false),     // F#5
        (76, None, 0.94, 180, false),     // E5
        (74, Some(43), 1.02, 270, true),  // D5 + G2
        (71, None, 0.92, 180, false),     // B4
        (67, Some(43), 0.94, 230, true),  // G4
        (69, None, 0.90, 140, false),     // A4
        (71, None, 0.92, 180, false),     // B4
        (72, Some(45), 1.00, 270, true),  // C5 + A2
        (69, None, 0.90, 180, false),     // A4
        (69, Some(41), 0.94, 230, true),  // A4
        (68, None, 0.90, 140, false),     // G#4
        (69, None, 0.92, 180, false),     // A4
        (71, Some(40), 1.00, 270, true),  // B4 + E2
        (68, None, 0.90, 180, false),     // G#4
        (64, Some(40), 0.94, 260, false), // E4
        // Second half of Refrain ("And who but my Lady Greensleeves")
        (79, Some(48), 1.08, 300, true),  // G5 + C3!
        (79, None, 0.98, 220, true),      // G5
        (78, None, 0.96, 140, false),     // F#5
        (76, None, 0.94, 180, false),     // E5
        (74, Some(43), 1.02, 270, true),  // D5 + G2
        (71, None, 0.92, 180, false),     // B4
        (67, Some(43), 0.94, 230, true),  // G4
        (69, None, 0.90, 140, false),     // A4
        (71, None, 0.94, 180, false),     // B4
        (72, Some(45), 1.00, 230, true),  // C5
        (71, None, 0.92, 140, false),     // B4
        (69, None, 0.92, 180, false),     // A4
        (68, Some(40), 0.96, 230, true),  // G#4 + E2
        (66, None, 0.90, 140, false),     // F#4
        (68, None, 0.92, 180, false),     // G#4
        (69, Some(45), 1.10, 400, true),  // Final A4 + A2!
    ];
    append_compact_phrases(&mut s, refrain);
    // Renaissance lute-like closing cadence
    append_compact_phrases(
        &mut s,
        &[
            (64, Some(45), 0.88, 170, false),
            (69, None, 0.90, 170, false),
            (72, None, 0.94, 170, false),
            (76, Some(45), 0.98, 200, true),
            (74, Some(43), 0.94, 180, false),
            (72, Some(45), 0.96, 180, false),
            (71, Some(40), 0.94, 190, false),
            (68, None, 0.92, 180, false),
        ],
    );
    push_step(&mut s, &[69, 45, 52, 60], 1.10, 420, true);
    s
}

// ============================================================================
// 15. 贝多芬《欢乐颂》 (Ode to Joy, Symphony No. 9, Op. 125, 1824 — 128 步全曲)
// ============================================================================
fn build_complete_ode_to_joy() -> Vec<NoteEvent> {
    let mut s = Vec::with_capacity(140);

    let append_phrase_a = |out: &mut Vec<NoteEvent>, open_ending: bool, rich_bass: bool| {
        let c_bass: &[u8] = if rich_bass { &[64, 48, 55] } else { &[64, 60] };
        let g_bass: &[u8] = if rich_bass { &[67, 43, 55] } else { &[67, 59] };
        push_step(out, c_bass, 1.02, 220, true);
        push_step(out, &[64], 0.92, 220, false);
        push_step(out, &[65], 0.95, 220, false);
        push_step(out, &[67], 1.00, 220, false);
        push_step(out, g_bass, 1.02, 220, true);
        push_step(out, &[65], 0.94, 220, false);
        push_step(out, &[64], 0.92, 220, false);
        push_step(out, &[62], 0.90, 220, false);
        push_step(out, &[60, 48], 1.02, 220, true);
        push_step(out, &[60], 0.90, 220, false);
        push_step(out, &[62], 0.94, 220, false);
        push_step(out, &[64], 0.98, 220, false);
        if open_ending {
            push_step(out, &[64, 48], 1.04, 300, true);
            push_step(out, &[62], 0.88, 150, false);
            push_step(out, &[62, 43, 55], 0.98, 320, false);
        } else {
            push_step(out, &[62, 43], 1.02, 300, true);
            push_step(out, &[60], 0.88, 150, false);
            push_step(out, &[60, 48, 55], 1.06, 320, false);
        }
    };

    let append_phrase_b = |out: &mut Vec<NoteEvent>, octave_up: bool| {
        let lift = if octave_up { 12u8 } else { 0u8 };
        push_step(out, &[62 + lift, 55], 0.98, 220, true);
        push_step(out, &[62 + lift], 0.92, 220, false);
        push_step(out, &[64 + lift], 0.96, 220, false);
        push_step(out, &[60 + lift, 48], 0.94, 220, false);
        push_step(out, &[62 + lift, 55], 0.98, 220, true);
        push_step(out, &[64 + lift], 0.92, 140, false);
        push_step(out, &[65 + lift], 0.96, 140, false);
        push_step(out, &[64 + lift], 0.94, 220, false);
        push_step(out, &[60 + lift, 48], 0.92, 220, false);
        push_step(out, &[62 + lift, 50], 0.98, 220, true);
        push_step(out, &[64 + lift], 0.94, 140, false);
        push_step(out, &[65 + lift], 0.98, 140, false);
        push_step(out, &[64 + lift], 0.96, 220, false);
        push_step(out, &[62 + lift, 54], 0.96, 220, false);
        push_step(out, &[60 + lift, 55], 0.98, 220, true);
        push_step(out, &[62 + lift, 43], 1.00, 220, false);
        push_step(out, &[55, 43], 1.04, 300, false);
    };

    append_phrase_a(&mut s, true, false);
    append_phrase_a(&mut s, false, false);
    append_phrase_b(&mut s, false);
    append_phrase_a(&mut s, false, true);

    append_phrase_b(&mut s, true);
    for (idx, &(mel, bass, acc, ioi)) in [
        (76u8, 48u8, 1.08f32, 210u16),
        (76, 60, 0.96, 210),
        (77, 60, 1.00, 210),
        (79, 55, 1.06, 210),
        (79, 43, 1.08, 210),
        (77, 55, 0.98, 210),
        (76, 48, 0.96, 210),
        (74, 55, 0.94, 210),
        (72, 45, 1.04, 210),
        (72, 57, 0.94, 210),
        (74, 53, 0.98, 210),
        (76, 48, 1.04, 210),
        (74, 43, 1.06, 280),
        (72, 55, 0.94, 150),
        (72, 48, 1.12, 360),
    ]
    .iter()
    .enumerate()
    {
        push_step(&mut s, &[mel, bass], acc, ioi, idx % 4 == 0);
    }
    for &(pitches, acc, ioi, anchor) in &[
        (&[67u8, 48][..], 0.96f32, 180u16, true),
        (&[72], 1.00, 180, false),
        (&[76], 1.04, 180, false),
        (&[79, 48, 60], 1.10, 260, true),
        (&[76], 0.98, 180, false),
        (&[74, 43, 59], 1.04, 240, false),
        (&[72, 48, 55, 64], 1.14, 420, true),
    ] {
        push_step(&mut s, pitches, acc, ioi, anchor);
    }
    s
}

// ============================================================================
// 16. 勃拉姆斯《匈牙利舞曲 第五号》 (Hungarian Dance No. 5, WoO 1, 1869 — G 小调 / G 大调)
// ============================================================================
fn build_hungarian_dance_5() -> Vec<NoteEvent> {
    let mut s = Vec::with_capacity(96);
    let fiery_a = &[
        (62, None, 0.92, 150, true),      // D4 pickup
        (67, Some(43), 1.04, 240, true),  // G4 + G2
        (70, None, 0.96, 150, false),     // Bb4
        (74, Some(43), 1.06, 240, true),  // D5 + G2
        (70, None, 0.96, 150, false),     // Bb4
        (79, Some(43), 1.10, 320, true),  // G5!
        (81, None, 1.02, 130, false),     // A5
        (79, None, 0.98, 130, false),     // G5
        (78, None, 0.96, 130, false),     // F#5
        (79, None, 1.00, 150, false),     // G5
        (75, Some(48), 1.06, 280, true),  // Eb5 + C3!
        (77, None, 0.98, 130, false),     // F5
        (75, None, 0.96, 130, false),     // Eb5
        (74, None, 0.94, 130, false),     // D5
        (75, None, 0.98, 150, false),     // Eb5
        (72, Some(50), 1.02, 220, true),  // C5 + D3
        (74, None, 0.98, 150, false),     // D5
        (70, Some(43), 1.00, 200, true),  // Bb4
        (69, Some(50), 0.96, 180, false), // A4
        (67, Some(43), 1.06, 280, true),  // G4 tonic!
    ];
    append_compact_phrases(&mut s, fiery_a);
    append_compact_phrases(&mut s, fiery_a);

    // Poco più animato & Vivace G-Major Gypsy Contrast!
    append_compact_phrases(
        &mut s,
        &[
            (81, Some(50), 1.06, 260, true),  // A5 dramatic hold!
            (82, None, 1.02, 150, false),     // Bb5
            (81, None, 0.98, 140, false),     // A5
            (79, None, 0.96, 140, false),     // G5
            (78, Some(50), 1.02, 220, true),  // F#5
            (79, Some(43), 1.04, 240, true),  // G5
            (81, None, 1.00, 140, false),     // A5
            (79, None, 0.96, 140, false),     // G5
            (77, None, 0.94, 140, false),     // F5
            (75, Some(48), 1.02, 220, true),  // Eb5
            (74, Some(50), 1.04, 260, true),  // D5 half cadence
            // Vivace G Major sparkling dance!
            (79, Some(55), 1.04, 145, true),  // G5 + G3
            (81, None, 0.98, 145, false),     // A5
            (78, None, 0.96, 145, false),     // F#5
            (79, None, 1.00, 145, false),     // G5
            (76, Some(48), 0.98, 145, true),  // E5 + C3
            (78, None, 0.96, 145, false),     // F#5
            (74, Some(50), 1.02, 220, true),  // D5 + D3
            (79, Some(55), 1.04, 145, true),  // G5
            (81, None, 0.98, 145, false),     // A5
            (78, None, 0.96, 145, false),     // F#5
            (79, None, 1.00, 145, false),     // G5
            (83, Some(55), 1.08, 220, true),  // B5!
            (81, Some(50), 1.02, 180, false), // A5
            (79, Some(43), 1.06, 260, true),  // G5!
        ],
    );
    append_compact_phrases(&mut s, fiery_a);
    // Crisp Hungarian syncopated 3-chord slam finish!
    push_step(&mut s, &[74, 50, 57], 1.06, 180, true);
    push_step(&mut s, &[79, 43, 55, 62], 1.14, 400, true);
    s
}

// ============================================================================
// 17. 莫扎特《小星星变奏曲》 (Ah! vous dirai-je, maman, K. 265, 1781 — 主题 + 华彩变奏)
// ============================================================================
fn build_twinkle_variations() -> Vec<NoteEvent> {
    let mut s = Vec::with_capacity(104);
    // Theme (C major)
    append_compact_phrases(
        &mut s,
        &[
            (72, Some(48), 1.00, 210, true),  // C5 + C3
            (72, None, 0.94, 210, false),     // C5
            (79, Some(52), 1.02, 210, true),  // G5 + E3
            (79, None, 0.96, 210, false),     // G5
            (81, Some(53), 1.04, 210, true),  // A5 + F3
            (81, None, 0.98, 210, false),     // A5
            (79, Some(52), 1.02, 300, true),  // G5
            (77, Some(50), 1.00, 210, true),  // F5 + D3
            (77, None, 0.94, 210, false),     // F5
            (76, Some(48), 0.98, 210, true),  // E5 + C3
            (76, None, 0.92, 210, false),     // E5
            (74, Some(43), 0.98, 210, true),  // D5 + G2
            (74, None, 0.92, 210, false),     // D5
            (72, Some(48), 1.04, 320, true),  // C5
            // Middle B section
            (79, Some(52), 1.02, 210, true),  // G5
            (79, None, 0.96, 210, false),     // G5
            (77, Some(53), 0.98, 210, true),  // F5
            (77, None, 0.94, 210, false),     // F5
            (76, Some(48), 0.98, 210, true),  // E5
            (76, None, 0.92, 210, false),     // E5
            (74, Some(43), 1.00, 300, true),  // D5
            (79, Some(52), 1.02, 210, true),  // G5
            (79, None, 0.96, 210, false),     // G5
            (77, Some(53), 0.98, 210, true),  // F5
            (77, None, 0.94, 210, false),     // F5
            (76, Some(48), 0.98, 210, true),  // E5
            (76, None, 0.92, 210, false),     // E5
            (74, Some(43), 1.02, 300, true),  // D5
        ],
    );

    // Mozart Variation I — Sparkling 16th-Note Classical Arabesque!
    append_compact_phrases(
        &mut s,
        &[
            // Around C5
            (74, Some(48), 1.00, 125, true),  // D5
            (72, None, 0.92, 125, false),     // C5
            (71, None, 0.90, 125, false),     // B4
            (72, None, 0.94, 125, false),     // C5
            (76, None, 0.96, 125, false),     // E5
            (72, None, 0.90, 125, false),     // C5
            (74, None, 0.94, 125, false),     // D5
            (72, None, 0.92, 125, false),     // C5
            // Around G5
            (81, Some(52), 1.04, 125, true),  // A5
            (79, None, 0.96, 125, false),     // G5
            (78, None, 0.94, 125, false),     // F#5
            (79, None, 0.98, 125, false),     // G5
            (83, None, 1.02, 125, false),     // B5
            (79, None, 0.94, 125, false),     // G5
            (81, None, 0.98, 125, false),     // A5
            (79, None, 0.96, 125, false),     // G5
            // Around A5 -> G5
            (83, Some(53), 1.06, 125, true),  // B5
            (81, None, 0.98, 125, false),     // A5
            (80, None, 0.96, 125, false),     // G#5
            (81, None, 1.00, 125, false),     // A5
            (84, None, 1.06, 125, false),     // C6!
            (81, None, 0.98, 125, false),     // A5
            (79, Some(52), 1.02, 180, true),  // G5
            (76, None, 0.92, 160, false),     // E5
            // Descending F5 -> E5 -> D5 -> C5 cascade
            (79, Some(50), 1.00, 125, true),  // G5
            (77, None, 0.94, 125, false),     // F5
            (76, None, 0.92, 125, false),     // E5
            (77, None, 0.96, 125, false),     // F5
            (77, Some(48), 1.00, 125, true),  // F5
            (76, None, 0.94, 125, false),     // E5
            (75, None, 0.92, 125, false),     // D#5
            (76, None, 0.96, 125, false),     // E5
            (76, Some(43), 0.98, 125, true),  // E5
            (74, None, 0.94, 125, false),     // D5
            (73, None, 0.92, 125, false),     // C#5
            (74, None, 0.96, 125, false),     // D5
            (77, None, 0.98, 135, false),     // F5
            (74, None, 0.94, 135, false),     // D5
            (71, None, 0.92, 135, false),     // B4
            (74, None, 0.96, 135, false),     // D5
            (72, Some(48), 1.04, 220, true),  // C5
            (76, None, 0.98, 160, false),     // E5
            (79, None, 1.02, 160, false),     // G5
            // Closing Theme Reprise & Coda
            (72, Some(48), 1.00, 190, true),  // C5
            (72, None, 0.94, 190, false),
            (79, Some(52), 1.02, 190, true),  // G5
            (79, None, 0.96, 190, false),
            (81, Some(53), 1.04, 190, true),  // A5
            (81, None, 0.98, 190, false),
            (79, Some(52), 1.02, 260, true),  // G5
            (77, Some(50), 1.00, 190, true),  // F5
            (77, None, 0.94, 190, false),
            (76, Some(48), 0.98, 190, true),  // E5
            (76, None, 0.92, 190, false),
            (74, Some(43), 0.98, 190, true),  // D5
            (74, None, 0.94, 190, false),
            (84, Some(48), 1.12, 400, true),  // Final C6 + C3!
        ],
    );
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_17_public_domain_pieces_have_full_scores_and_valid_chromatic_bounds() {
        for &piece in &AUTO_CYCLE_ORDER {
            let score = score_for_piece(piece);
            assert!(
                score.len() >= 72,
                "Piece {:?} must have >= 72 melodic steps, got {}",
                piece,
                score.len()
            );
            for (idx, ev) in score.iter().enumerate() {
                assert!(!ev.pitches_midi.is_empty(), "{:?} step {idx} empty", piece);
                for &m in &ev.pitches_midi {
                    assert!(
                        (36..=84).contains(&m),
                        "{:?} step {idx} MIDI {m} outside 49-key chromatic range [36, 84]",
                        piece
                    );
                }
            }
            let prev = preview_notes_for_piece(piece);
            assert_eq!(prev.len(), 6, "{:?} preview must have 6 notes", piece);
        }
    }

    #[test]
    fn auto_cycle_progresses_across_all_17_masterpieces_in_order() {
        let mut seq = ScoreSequencer::default();
        let mut now = Instant::now();
        let mut visited_pieces = Vec::new();

        for &expected_piece in &AUTO_CYCLE_ORDER {
            let len = score_len_for_piece(expected_piece);
            for step_i in 0..len {
                now += Duration::from_millis(90);
                let out = seq.on_key_press(PianoPieceId::AutoCycle, now).unwrap();
                if step_i == 0 {
                    visited_pieces.push(out.piece);
                }
                assert_eq!(out.piece, expected_piece);
                assert_eq!(out.step_index, step_i);
            }
        }
        assert_eq!(visited_pieces, AUTO_CYCLE_ORDER);
    }

    #[test]
    fn supports_fast_8_to_12_keys_per_sec_bursts_and_slow_typists_under_2s() {
        let mut seq = ScoreSequencer::default();
        let mut now = Instant::now();

        let s0 = seq.on_key_press(PianoPieceId::TurkishMarch, now).unwrap();
        assert_eq!(s0.step_index, 0);
        assert_eq!(s0.pitches_midi[0], 71); // B4 opening of Mozart Turkish March!

        // 4ms same-frame contact bounce -> merged cleanly
        now += Duration::from_millis(4);
        assert!(seq.on_key_press(PianoPieceId::TurkishMarch, now).is_none());

        // Fast 12 keys/sec (~83ms) interleaved with 22ms two-hand rollover bursts -> 100% emitted!
        for expected_idx in 1..=50 {
            let dt = if expected_idx % 5 == 0 { 22 } else { 83 };
            now += Duration::from_millis(dt);
            let step = seq
                .on_key_press(PianoPieceId::TurkishMarch, now)
                .expect("8~12 keys/sec and 22ms 2-hand bursts must never drop notes");
            assert_eq!(step.step_index, expected_idx);
            assert!(!step.restarted_from_miss);
        }

        // Slow typist taking 1.85s per key (< 2.0s threshold) -> MUST keep advancing!
        for expected_idx in 51..=60 {
            now += Duration::from_millis(1850);
            assert!(!seq.tick_watchdog(now));
            let step = seq
                .on_key_press(PianoPieceId::TurkishMarch, now)
                .expect("slow typing < 2.0s must continue the piece smoothly");
            assert_eq!(step.step_index, expected_idx);
            assert!(!step.restarted_from_miss);
        }
    }

    #[test]
    fn idle_for_2_seconds_or_more_resets_loop_cleanly_to_note_zero() {
        let mut seq = ScoreSequencer::default();
        let mut now = Instant::now();

        for expected_idx in 0..9 {
            now += Duration::from_millis(100);
            let step = seq.on_key_press(PianoPieceId::FurElise, now).unwrap();
            assert_eq!(step.step_index, expected_idx);
        }
        assert_eq!(seq.cursor(), 9);
        assert_eq!(seq.state(), SequencerState::Playing);

        now += Duration::from_millis(2050);
        assert!(seq.tick_watchdog(now));
        assert_eq!(seq.cursor(), 0);
        assert_eq!(seq.state(), SequencerState::Idle);

        now += Duration::from_millis(300);
        let restarted_a = seq
            .on_key_press(PianoPieceId::FurElise, now)
            .expect("first key after >= 2.0s idle must immediately play note 0");
        assert_eq!(restarted_a.step_index, 0);
        assert!(restarted_a.restarted_from_miss);
        assert_eq!(restarted_a.pitches_midi[0], 76);
    }
}
