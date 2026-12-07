use crate::score_sequencer::{preview_notes_for_piece, HandHint, ScoreSequencer};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, SyncSender};
use std::time::{Duration, Instant};

/// 最小打字触发间隔降至 8ms，完整兼容 8~12+ 键/秒高速盲打与双手 ~18ms 交替连击
const MIN_TYPING_GAP: Duration = Duration::from_millis(8);
const MIN_PIANO_CHORD_GAP: Duration = Duration::from_millis(64);
const MIN_MELODY_NOTE_GAP: Duration = Duration::from_millis(16);
const REPEAT_HOLD_GAP: Duration = Duration::from_millis(78);
/// 同一轮询窗口捕获到多键同时按下时，以 24ms 微琶音错峰展开，既不丢音也不糊成一团
const MULTI_KEY_MICRO_ROLL_GAP: Duration = Duration::from_millis(24);
/// 持续 >= 2.0 秒没有敲击键盘时重置八音盒/钢琴演奏游标回曲首
const IDLE_RESET_MS: f32 = 2_000.0;

const ALPHA_VARIANT_COUNT: usize = 6;
const SPACE_VARIANT_COUNT: usize = 2;
const STREAM_CHIME_COUNT: usize = 5;

pub const MUSIC_BOX_MIN_MIDI: u8 = 55; // G3
pub const MUSIC_BOX_MAX_MIDI: u8 = 84; // C6 (30 exact chromatic semitones)
pub const PIANO_MIN_MIDI: u8 = 36; // C2
pub const PIANO_MAX_MIDI: u8 = 84; // C6 (49 exact chromatic semitones)

const MUSIC_ANCHOR_MIDI: [i32; 4] = [60, 67, 72, 79]; // C4, G4, C5, G5
const PIANO_ANCHOR_MIDI: [i32; 6] = [48, 55, 62, 69, 76, 83]; // C3, G3, D4, A4, E5, B5

static LOCAL_PANEL_KEY_SEQ: AtomicU64 = AtomicU64::new(1);

fn default_true() -> bool {
    true
}

fn default_typing_volume() -> f32 {
    0.42
}

fn default_interaction_volume() -> f32 {
    0.58
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum TypingToneMode {
    #[default]
    #[serde(rename = "pebble")]
    Pebble,
    #[serde(rename = "piano")]
    Piano,
    #[serde(rename = "music_box")]
    MusicBox,
    #[serde(rename = "chord_flow")]
    ChordFlow,
}

impl TypingToneMode {
    pub fn from_name(name: &str) -> Option<Self> {
        match name.trim() {
            "pebble" => Some(Self::Pebble),
            "piano" => Some(Self::Piano),
            "music_box" => Some(Self::MusicBox),
            "chord_flow" => Some(Self::ChordFlow),
            _ => None,
        }
    }
}

/// 100% 公有领域世界古典/浪漫派名曲曲库（17 首完整乐谱 + 智能轮换，三角钢琴与八音盒双模式通用）
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum PianoPieceId {
    #[default]
    #[serde(rename = "fur_elise")]
    FurElise,
    #[serde(rename = "turkish_march")]
    TurkishMarch,
    #[serde(rename = "minuet_in_g")]
    MinuetInG,
    #[serde(rename = "spring_vivaldi")]
    SpringVivaldi,
    #[serde(rename = "la_campanella")]
    LaCampanella,
    #[serde(rename = "moonlight")]
    Moonlight,
    #[serde(rename = "clair_de_lune")]
    ClairDeLune,
    #[serde(rename = "chopin_nocturne")]
    ChopinNocturne,
    #[serde(rename = "gymnopedie_no1")]
    GymnopedieNo1,
    #[serde(rename = "traumerei")]
    Traumerei,
    #[serde(rename = "canon_in_d")]
    CanonInD,
    #[serde(rename = "swan_lake")]
    SwanLake,
    #[serde(rename = "liebestraum")]
    Liebestraum,
    #[serde(rename = "greensleeves")]
    Greensleeves,
    #[serde(rename = "ode_to_joy")]
    OdeToJoy,
    #[serde(rename = "hungarian_dance_5")]
    HungarianDance5,
    #[serde(rename = "twinkle_variations")]
    TwinkleVariations,
    #[serde(rename = "auto_cycle")]
    AutoCycle,
}

impl PianoPieceId {
    pub fn from_name(name: &str) -> Option<Self> {
        match name.trim() {
            "fur_elise" => Some(Self::FurElise),
            "turkish_march" => Some(Self::TurkishMarch),
            "minuet_in_g" => Some(Self::MinuetInG),
            "spring_vivaldi" => Some(Self::SpringVivaldi),
            "la_campanella" => Some(Self::LaCampanella),
            "moonlight" => Some(Self::Moonlight),
            "clair_de_lune" => Some(Self::ClairDeLune),
            "chopin_nocturne" => Some(Self::ChopinNocturne),
            "gymnopedie_no1" => Some(Self::GymnopedieNo1),
            "traumerei" => Some(Self::Traumerei),
            "canon_in_d" => Some(Self::CanonInD),
            "swan_lake" => Some(Self::SwanLake),
            "liebestraum" => Some(Self::Liebestraum),
            "greensleeves" => Some(Self::Greensleeves),
            "ode_to_joy" => Some(Self::OdeToJoy),
            "hungarian_dance_5" => Some(Self::HungarianDance5),
            "twinkle_variations" => Some(Self::TwinkleVariations),
            "auto_cycle" => Some(Self::AutoCycle),
            _ => None,
        }
    }
}

/// Maps any target MIDI pitch to the nearest of the 4 Kalimba/Celesta WAV anchors + exact 12-TET pitch ratio.
#[inline]
pub fn midi_to_anchor_and_rate(target_midi: i32) -> (usize, f32) {
    let mut best_idx = 0usize;
    let mut best_dist = i32::MAX;
    for (idx, &anchor) in MUSIC_ANCHOR_MIDI.iter().enumerate() {
        let dist = (target_midi - anchor).abs();
        if dist < best_dist {
            best_dist = dist;
            best_idx = idx;
        }
    }
    let semitone_offset = (target_midi - MUSIC_ANCHOR_MIDI[best_idx]) as f32;
    let rate = 2.0f32.powf(semitone_offset / 12.0);
    (best_idx, rate.clamp(0.70, 1.42))
}

/// Maps any target MIDI pitch to the nearest of the 6 Concert Grand Piano WAV anchors + exact 12-TET pitch ratio.
#[inline]
pub fn midi_to_piano_anchor_and_rate(target_midi: i32) -> (usize, f32) {
    let mut best_idx = 0usize;
    let mut best_dist = i32::MAX;
    for (idx, &anchor) in PIANO_ANCHOR_MIDI.iter().enumerate() {
        let dist = (target_midi - anchor).abs();
        if dist < best_dist {
            best_dist = dist;
            best_idx = idx;
        }
    }
    let semitone_offset = (target_midi - PIANO_ANCHOR_MIDI[best_idx]) as f32;
    let rate = 2.0f32.powf(semitone_offset / 12.0);
    (best_idx, rate.clamp(0.48, 1.45))
}

#[inline]
pub fn clamp_piano_slot(midi: i32) -> usize {
    let clamped = midi.clamp(i32::from(PIANO_MIN_MIDI), i32::from(PIANO_MAX_MIDI)) as u8;
    (clamped - PIANO_MIN_MIDI) as usize
}

#[inline]
pub fn clamp_music_box_slot(midi: i32) -> usize {
    let clamped = midi.clamp(i32::from(MUSIC_BOX_MIN_MIDI), i32::from(MUSIC_BOX_MAX_MIDI)) as u8;
    (clamped - MUSIC_BOX_MIN_MIDI) as usize
}

/// 纯 Rust 4 点 Hermite 三次插值波形重采样器：
/// 彻底根除 macOS `AVAudioPlayer.setRate:` 调用 Apple TimePitch 保调变速器导致“音高不变、只在 3~4 个锚点原音间原地打转”的核心 Bug！
/// 启动时在后台音频线程将 6 个钢琴锚点与 4 个八音盒锚点精确重采样为全 12 平均律真半音阶 PCM16 WAV，
/// 使每个半音都以 `enableRate = false` 原生播放，音准误差 < 0.3%，且零 TimePitch CPU 开销。
pub fn resample_pcm16_wav_by_pitch_ratio(wav_bytes: &[u8], pitch_ratio: f64) -> Vec<u8> {
    if wav_bytes.len() <= 44 || (pitch_ratio - 1.0).abs() < 1e-6 {
        return wav_bytes.to_vec();
    }
    let sample_rate = u32::from_le_bytes([
        wav_bytes[24],
        wav_bytes[25],
        wav_bytes[26],
        wav_bytes[27],
    ]);
    let src_pcm = &wav_bytes[44..];
    let src_len = src_pcm.len() / 2;
    if src_len < 16 {
        return wav_bytes.to_vec();
    }

    let mut src: Vec<f32> = src_pcm
        .chunks_exact(2)
        .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
        .collect();

    // 上移半音（pitch_ratio > 1.02）前施加零相位三抽头抗混叠平滑滤波，消除高频泛音折叠
    let aa_passes = if pitch_ratio > 1.18 {
        2
    } else if pitch_ratio > 1.02 {
        1
    } else {
        0
    };
    for _ in 0..aa_passes {
        let mut filtered = src.clone();
        for i in 1..(src_len - 1) {
            filtered[i] = 0.25 * src[i - 1] + 0.50 * src[i] + 0.25 * src[i + 1];
        }
        src = filtered;
    }

    let max_out_len = (sample_rate as usize * 38) / 100; // <= 0.38s crisp upper cap for deep bass
    let out_len = (((src_len - 1) as f64 / pitch_ratio).floor() as usize)
        .clamp(64, max_out_len);

    let fade_in = ((sample_rate as usize) * 4 / 10_000).max(8); // ~0.4ms click-free onset
    let fade_out = ((sample_rate as usize) * 14 / 1_000).min(out_len / 3).max(16); // ~14ms smooth tail

    let mut out = vec![0.0f32; out_len];
    let max_idx = (src_len - 1) as isize;
    let sample_at = |idx: isize| -> f32 { src[idx.clamp(0, max_idx) as usize] };

    for (i, slot) in out.iter_mut().enumerate() {
        let pos = (i as f64) * pitch_ratio;
        let idx = pos.floor() as isize;
        let frac = (pos - (idx as f64)) as f32;

        // 4-point Catmull-Rom / Hermite cubic spline interpolation
        let p0 = sample_at(idx - 1);
        let p1 = sample_at(idx);
        let p2 = sample_at(idx + 1);
        let p3 = sample_at(idx + 2);

        let c0 = p1;
        let c1 = 0.5 * (p2 - p0);
        let c2 = p0 - 2.5 * p1 + 2.0 * p2 - 0.5 * p3;
        let c3 = 0.5 * (p3 - p0) + 1.5 * (p1 - p2);
        let mut val = ((c3 * frac + c2) * frac + c1) * frac + c0;

        if i < fade_in {
            let w = 0.5 * (1.0 - (std::f32::consts::PI * (i as f32) / (fade_in as f32)).cos());
            val *= w;
        }
        if i >= out_len - fade_out {
            let rem = out_len - 1 - i;
            let w = 0.5 * (1.0 - (std::f32::consts::PI * (rem as f32) / (fade_out as f32)).cos());
            val *= w;
        }
        *slot = val;
    }

    // Remove residual DC offset & guarantee zero-crossing endpoints
    let mean = out.iter().copied().sum::<f32>() / (out_len as f32);
    for v in &mut out {
        *v = (*v - mean).clamp(-0.97, 0.97);
    }
    for k in 0..6.min(out_len / 2) {
        let w = (k as f32) / 6.0;
        out[k] *= w;
        out[out_len - 1 - k] *= w;
    }
    out[0] = 0.0;
    out[out_len - 1] = 0.0;

    encode_pcm16_wav(sample_rate, &out)
}

fn encode_pcm16_wav(sample_rate: u32, samples: &[f32]) -> Vec<u8> {
    let data_bytes = (samples.len() * 2) as u32;
    let mut buf = Vec::with_capacity(44 + samples.len() * 2);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&(36u32 + data_bytes).to_le_bytes());
    buf.extend_from_slice(b"WAVEfmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes()); // PCM
    buf.extend_from_slice(&1u16.to_le_bytes()); // Mono
    buf.extend_from_slice(&sample_rate.to_le_bytes());
    buf.extend_from_slice(&(sample_rate * 2).to_le_bytes());
    buf.extend_from_slice(&2u16.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&data_bytes.to_le_bytes());
    for &s in samples {
        let pcm = (s.clamp(-0.98, 0.98) * 32767.0).round() as i16;
        buf.extend_from_slice(&pcm.to_le_bytes());
    }
    buf
}

pub fn build_piano_chromatic_wav(target_midi: u8) -> Vec<u8> {
    let anchors: [&[u8]; 6] = [
        PIANO_ANCHOR_C3,
        PIANO_ANCHOR_G3,
        PIANO_ANCHOR_D4,
        PIANO_ANCHOR_A4,
        PIANO_ANCHOR_E5,
        PIANO_ANCHOR_B5,
    ];
    let (idx, _) = midi_to_piano_anchor_and_rate(i32::from(target_midi));
    let semitones = f64::from(i32::from(target_midi) - PIANO_ANCHOR_MIDI[idx]);
    let ratio = 2.0f64.powf(semitones / 12.0);
    resample_pcm16_wav_by_pitch_ratio(anchors[idx], ratio)
}

pub fn build_music_box_chromatic_wav(target_midi: u8) -> Vec<u8> {
    let anchors: [&[u8]; 4] = [
        MUSIC_ANCHOR_C4,
        MUSIC_ANCHOR_G4,
        MUSIC_ANCHOR_C5,
        MUSIC_ANCHOR_G5,
    ];
    let (idx, _) = midi_to_anchor_and_rate(i32::from(target_midi));
    let semitones = f64::from(i32::from(target_midi) - MUSIC_ANCHOR_MIDI[idx]);
    let ratio = 2.0f64.powf(semitones / 12.0);
    resample_pcm16_wav_by_pitch_ratio(anchors[idx], ratio)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SfxCue {
    TypingKey {
        perched: bool,
        seq: u64,
        count: u8,
        local_panel: bool,
    },
    PreviewToneStep {
        mode: TypingToneMode,
        piano_piece: PianoPieceId,
        step: u8,
    },
    StreamReset,
    StreamChunk {
        char_count: u16,
        has_clause_break: bool,
        seq: u64,
    },
    MagicSuggest,
    MagicCastStep {
        step: u8,
    },
    StarShrink,
    StarBloom,
    FoxPeek,
    FoxRetreat,
    FoxAntic,
    PetPat,
    PetLift,
    PetLand,
    PetPokeCheek,
    PetTailFlick,
    PetDizzy,
    PetCombo,
    BubblePop,
    PanelOpen,
    OptimizeDone,
    PromptCopied,
}

impl SfxCue {
    pub fn from_name(name: &str) -> Option<Self> {
        match name.trim() {
            "magic_suggest" => Some(Self::MagicSuggest),
            "star_shrink" => Some(Self::StarShrink),
            "star_bloom" => Some(Self::StarBloom),
            "fox_peek" => Some(Self::FoxPeek),
            "fox_retreat" => Some(Self::FoxRetreat),
            "fox_antic" => Some(Self::FoxAntic),
            "pet_pat" => Some(Self::PetPat),
            "pet_lift" => Some(Self::PetLift),
            "pet_land" => Some(Self::PetLand),
            "pet_poke" => Some(Self::PetPokeCheek),
            "pet_tail" => Some(Self::PetTailFlick),
            "pet_dizzy" => Some(Self::PetDizzy),
            "pet_combo" => Some(Self::PetCombo),
            "bubble_pop" => Some(Self::BubblePop),
            "panel_open" => Some(Self::PanelOpen),
            "optimize_done" => Some(Self::OptimizeDone),
            "prompt_copied" => Some(Self::PromptCopied),
            "stream_reset" => Some(Self::StreamReset),
            "typing_key_local" => Some(Self::TypingKey {
                perched: false,
                seq: LOCAL_PANEL_KEY_SEQ.fetch_add(1, Ordering::Relaxed),
                count: 1,
                local_panel: true,
            }),
            _ => None,
        }
    }
}

#[inline]
pub fn has_stream_clause_break(delta: &str) -> bool {
    delta.chars().any(|c| {
        matches!(
            c,
            '\n' | '。' | '！' | '？' | '；' | '：' | '.' | '!' | '?' | ';' | ':'
        )
    })
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioSettings {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub typing_sound_enabled: bool,
    /// 提示词流式优化过程音效开关：默认严格为 false（静音），保留面板唤起/完成/复制/摸头等离散反馈音效
    #[serde(default)]
    pub stream_sound_enabled: bool,
    #[serde(default)]
    pub typing_tone_mode: TypingToneMode,
    #[serde(default)]
    pub piano_piece: PianoPieceId,
    #[serde(default = "default_typing_volume")]
    pub typing_volume: f32,
    #[serde(default = "default_interaction_volume")]
    pub interaction_volume: f32,
}

impl Default for AudioSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            typing_sound_enabled: true,
            stream_sound_enabled: false,
            typing_tone_mode: TypingToneMode::Pebble,
            piano_piece: PianoPieceId::FurElise,
            typing_volume: default_typing_volume(),
            interaction_volume: default_interaction_volume(),
        }
    }
}

impl AudioSettings {
    pub fn sanitized(mut self) -> Self {
        self.typing_volume = if self.typing_volume.is_finite() {
            self.typing_volume.clamp(0.0, 1.0)
        } else {
            default_typing_volume()
        };
        self.interaction_volume = if self.interaction_volume.is_finite() {
            self.interaction_volume.clamp(0.0, 1.0)
        } else {
            default_interaction_volume()
        };
        self
    }
}

pub fn should_emit_cue(
    cue: SfxCue,
    cfg: &AudioSettings,
    companion_enabled: bool,
    last_typing_at: Option<Instant>,
    now: Instant,
) -> bool {
    if !cfg.enabled {
        return false;
    }
    match cue {
        SfxCue::TypingKey { local_panel, .. } => {
            if (!local_panel && !companion_enabled)
                || !cfg.typing_sound_enabled
                || cfg.typing_volume <= 0.001
            {
                return false;
            }
            last_typing_at
                .map(|prev| now.saturating_duration_since(prev) >= MIN_TYPING_GAP)
                .unwrap_or(true)
        }
        SfxCue::PreviewToneStep { .. } => {
            cfg.typing_volume > 0.001 || cfg.interaction_volume > 0.001
        }
        SfxCue::StreamChunk { .. } => {
            cfg.stream_sound_enabled && cfg.interaction_volume > 0.001
        }
        SfxCue::StreamReset => true,
        _ => cfg.interaction_volume > 0.001,
    }
}

#[inline]
fn splitmix64(state: &mut u64) -> u64 {
    *state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
    let mut z = *state;
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

pub fn typing_rate_jitter(seq: u64) -> f32 {
    let mut s = seq ^ 0x51A7_CAFE_BAAD_F00D;
    let r = splitmix64(&mut s);
    let unit = ((r >> 16) & 0xFFFF) as f32 / 65535.0;
    0.965 + unit * 0.070
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TypingBankKind {
    AlphaSwitch,
    StabilizedSpace,
    #[allow(dead_code)]
    PenScribble,
    StreamPentatonicChime,
    /// 30-note exact 12-TET resampled Kalimba/Celesta bank (`MIDI 55..=84`, `variant_idx = midi - 55`)
    MusicBoxChromatic,
    /// 49-note exact 12-TET resampled Concert Grand Piano bank (`MIDI 36..=84`, `variant_idx = midi - 36`)
    ConcertPianoChromatic,
}

#[derive(Debug, Clone, Copy)]
pub struct SoundLayer {
    pub bank: TypingBankKind,
    pub variant_idx: usize,
    pub midi_note: u8,
    pub rate: f32,
    pub gain_scale: f32,
}

#[derive(Debug, Clone, Copy)]
pub struct TypingArticulation {
    pub bank: TypingBankKind,
    pub variant_idx: usize,
    pub midi_note: u8,
    pub rate: f32,
    pub gain_scale: f32,
    /// Left-hand bass or tactile pebble layer.
    pub secondary: Option<SoundLayer>,
    /// Optional inner chord voice for 3-note Beethoven cadences.
    pub tertiary: Option<SoundLayer>,
    pub hand_hint: Option<HandHint>,
    pub restarted_from_miss: bool,
    pub is_repeat_burst: bool,
    pub estimated_kpm: u16,
}

const CHORD_FLOW_VOICINGS: [[i32; 8]; 4] = [
    [60, 64, 65, 67, 69, 72, 76, 79],
    [62, 64, 67, 69, 71, 74, 76, 79],
    [59, 62, 64, 67, 71, 74, 76, 79],
    [57, 60, 64, 67, 69, 71, 72, 76],
];

#[inline]
fn fold_midi_for_music_box(raw_midi: u8) -> i32 {
    let mut m = i32::from(raw_midi);
    while m < 60 {
        m += 12;
    }
    while m > 84 {
        m -= 12;
    }
    m
}

pub struct TypingCadenceTracker {
    last_emit_at: Option<Instant>,
    last_melody_at: Option<Instant>,
    last_piano_harmony_at: Option<Instant>,
    last_strike_seen_at: Option<Instant>,
    last_dt_ms: Option<f32>,
    ewma_kpm: f32,
    repeat_streak: u8,
    word_strokes: u8,
    next_space_after: u8,
    rng_state: u64,
    last_alpha_idx: Option<usize>,
    last_space_idx: Option<usize>,
    last_tone_mode: Option<TypingToneMode>,
    // Shared 17-piece Masterpiece ScoreSequencer (Piano & MusicBox both enjoy full-score playback + >= 2.0s reset)
    piano_sequencer: ScoreSequencer,
    // ChordFlow state
    chord_idx: usize,
    chord_strokes: u8,
    melody_degree: usize,
    last_midi_pitch: i32,
}

impl Default for TypingCadenceTracker {
    fn default() -> Self {
        Self::new(0x5E4A_2026_A0D1_0BEE)
    }
}

impl TypingCadenceTracker {
    pub fn new(seed: u64) -> Self {
        let mut rng_state = seed;
        let next_space_after = 5 + (splitmix64(&mut rng_state) % 4) as u8;
        Self {
            last_emit_at: None,
            last_melody_at: None,
            last_piano_harmony_at: None,
            last_strike_seen_at: None,
            last_dt_ms: None,
            ewma_kpm: 80.0,
            repeat_streak: 0,
            word_strokes: 0,
            next_space_after,
            rng_state,
            last_alpha_idx: None,
            last_space_idx: None,
            last_tone_mode: None,
            piano_sequencer: ScoreSequencer::default(),
            chord_idx: 0,
            chord_strokes: 0,
            melody_degree: 4,
            last_midi_pitch: 0,
        }
    }

    pub fn sync_piano_piece(&mut self, piece: PianoPieceId) {
        self.piano_sequencer.set_piece(piece);
    }

    pub fn tick_watchdog(&mut self, now: Instant) -> bool {
        self.piano_sequencer.tick_watchdog(now)
    }

    fn pick_non_repeating(
        rng_state: &mut u64,
        last_slot: &mut Option<usize>,
        count: usize,
    ) -> usize {
        if count <= 1 {
            *last_slot = Some(0);
            return 0;
        }
        let r = splitmix64(rng_state);
        let mut idx = (r as usize) % count;
        if Some(idx) == *last_slot {
            let step = 1 + (((r >> 12) as usize) % (count - 1));
            idx = (idx + step) % count;
        }
        *last_slot = Some(idx);
        idx
    }

    fn next_chord_flow_midi(&mut self, pause_ms: Option<f32>, is_phrase_boundary: bool) -> i32 {
        if pause_ms.is_some_and(|dt| dt >= IDLE_RESET_MS) {
            self.chord_idx = 0;
            self.chord_strokes = 0;
            self.melody_degree = 3;
        } else {
            self.chord_strokes = self.chord_strokes.saturating_add(1);
            if self.chord_strokes >= 12 {
                self.chord_strokes = 0;
                self.chord_idx = (self.chord_idx + 1) % CHORD_FLOW_VOICINGS.len();
            }
        }

        let voicing = &CHORD_FLOW_VOICINGS[self.chord_idx];
        let r = splitmix64(&mut self.rng_state);

        if is_phrase_boundary {
            let root_slot = (r as usize) % 3;
            self.melody_degree = 3 + ((r >> 8) as usize % 3);
            let chosen = voicing[root_slot];
            self.last_midi_pitch = chosen;
            return chosen;
        }

        const STEPS: [isize; 6] = [-2, -1, 1, 1, 2, -1];
        let delta = STEPS[(r as usize) % STEPS.len()];
        let next_deg = (self.melody_degree as isize + delta).clamp(1, 7) as usize;
        self.melody_degree = next_deg;
        let mut midi = voicing[self.melody_degree];
        if midi == self.last_midi_pitch {
            self.melody_degree = if self.melody_degree < 7 {
                self.melody_degree + 1
            } else {
                5
            };
            midi = voicing[self.melody_degree];
        }
        self.last_midi_pitch = midi;
        midi
    }

    pub fn evaluate_strike(
        &mut self,
        perched: bool,
        seq: u64,
        cfg: &AudioSettings,
        companion_enabled: bool,
        now: Instant,
    ) -> Option<TypingArticulation> {
        self.evaluate_strike_ext(perched, seq, false, cfg, companion_enabled, now)
    }

    pub fn evaluate_strike_ext(
        &mut self,
        perched: bool,
        seq: u64,
        local_panel: bool,
        cfg: &AudioSettings,
        companion_enabled: bool,
        now: Instant,
    ) -> Option<TypingArticulation> {
        if !should_emit_cue(
            SfxCue::TypingKey {
                perched,
                seq,
                count: 1,
                local_panel,
            },
            cfg,
            companion_enabled,
            self.last_emit_at,
            now,
        ) {
            return None;
        }

        if self.last_tone_mode != Some(cfg.typing_tone_mode) {
            self.last_tone_mode = Some(cfg.typing_tone_mode);
            self.piano_sequencer.force_reset();
        }

        let raw_dt_ms = self
            .last_strike_seen_at
            .map(|prev| now.saturating_duration_since(prev).as_secs_f32() * 1000.0);

        if raw_dt_ms.is_none_or(|dt| dt >= 24.0) {
            if let Some(dt) = raw_dt_ms {
                if (28.0..=110.0).contains(&dt) {
                    if self
                        .last_dt_ms
                        .is_some_and(|prev_dt| (dt - prev_dt).abs() <= 14.0)
                    {
                        self.repeat_streak = self.repeat_streak.saturating_add(1).min(16);
                    } else {
                        self.repeat_streak = 1;
                    }
                } else {
                    self.repeat_streak = 0;
                }

                if dt <= 1500.0 {
                    let inst_kpm = (60_000.0 / dt.max(35.0)).clamp(35.0, 480.0);
                    self.ewma_kpm = 0.30 * inst_kpm + 0.70 * self.ewma_kpm;
                } else {
                    self.ewma_kpm = 0.55 * 75.0 + 0.45 * self.ewma_kpm;
                    self.word_strokes = 0;
                }
                self.last_dt_ms = Some(dt);
            } else {
                self.repeat_streak = 0;
            }
            self.last_strike_seen_at = Some(now);
        }

        // 仅在纯机械石子音模式下对极窄等间隔连发做防轰鸣收敛，钢琴/八音盒/和弦模式 100% 逐键放行！
        let is_repeat_burst =
            cfg.typing_tone_mode == TypingToneMode::Pebble && self.repeat_streak >= 3;
        if is_repeat_burst {
            if let Some(prev_emit) = self.last_emit_at {
                if now.saturating_duration_since(prev_emit) < REPEAT_HOLD_GAP {
                    return None;
                }
            }
        }

        let emit_dt_ms = self
            .last_emit_at
            .map(|prev| now.saturating_duration_since(prev).as_secs_f32() * 1000.0);

        self.rng_state ^= seq.wrapping_mul(0x9E37_79B9_7F4A_7C15);
        let r = splitmix64(&mut self.rng_state);
        let u_pitch = (((r >> 8) & 0xFFFF) as f32 / 65535.0) * 2.0 - 1.0;
        let u_gain = ((r >> 24) & 0xFFFF) as f32 / 65535.0;

        let speed_norm = ((self.ewma_kpm - 65.0) / 360.0).clamp(0.0, 1.0);
        let kpm_duck = 1.0 - speed_norm * 0.16;
        let repeat_duck = if is_repeat_burst { 0.47 } else { 1.0 };
        let perched_balance = if perched { 0.95 } else { 1.0 };
        let micro_vel = 0.91 + u_gain * 0.18;

        self.word_strokes = self.word_strokes.saturating_add(1);
        let clause_boundary = emit_dt_ms.is_some_and(|dt| (270.0..=920.0).contains(&dt))
            && self.word_strokes >= 3;
        let is_word_end = !is_repeat_burst
            && (clause_boundary || self.word_strokes >= self.next_space_after);
        if is_word_end {
            self.word_strokes = 0;
            self.next_space_after = 5 + (splitmix64(&mut self.rng_state) % 4) as u8;
        }

        match cfg.typing_tone_mode {
            TypingToneMode::Pebble => {
                self.last_emit_at = Some(now);
                let bank = if is_word_end {
                    TypingBankKind::StabilizedSpace
                } else {
                    TypingBankKind::AlphaSwitch
                };
                let variant_idx = match bank {
                    TypingBankKind::AlphaSwitch => Self::pick_non_repeating(
                        &mut self.rng_state,
                        &mut self.last_alpha_idx,
                        ALPHA_VARIANT_COUNT,
                    ),
                    TypingBankKind::StabilizedSpace => Self::pick_non_repeating(
                        &mut self.rng_state,
                        &mut self.last_space_idx,
                        SPACE_VARIANT_COUNT,
                    ),
                    _ => 0,
                };
                let rate_center = if is_repeat_burst {
                    0.962
                } else {
                    1.0 + speed_norm * 0.022
                };
                let rate = (rate_center + u_pitch * 0.034).clamp(0.93, 1.07);
                let stabilized_accent = if is_word_end { 1.06 } else { 1.0 };
                Some(TypingArticulation {
                    bank,
                    variant_idx,
                    midi_note: 0,
                    rate,
                    gain_scale: (kpm_duck
                        * repeat_duck
                        * perched_balance
                        * stabilized_accent
                        * micro_vel)
                        .clamp(0.25, 1.25),
                    secondary: None,
                    tertiary: None,
                    hand_hint: None,
                    restarted_from_miss: false,
                    is_repeat_burst,
                    estimated_kpm: self.ewma_kpm.round() as u16,
                })
            }

            TypingToneMode::Piano => {
                // 核心全曲谱真半音阶演奏：
                // 1 次有效按键 = 弹出 49 键真半音阶声部池中对应的精确 MIDI 音高（enableRate = false，杜绝 TimePitch 保调卡音！）
                // 停手 >= 2.0 秒自动重置回第 0 音；< 2.0 秒内无论 8~12 键/秒快打还是慢打，完整弹完 128~262 步全曲！
                let step = self.piano_sequencer.on_key_press(cfg.piano_piece, now)?;
                self.last_emit_at = Some(now);
                self.last_melody_at = Some(now);

                let melody_midi_i32 = i32::from(step.pitches_midi[0]);
                let melody_slot = clamp_piano_slot(melody_midi_i32);
                let melody_midi_u8 = (PIANO_MIN_MIDI as usize + melody_slot) as u8;
                let melody_weight = step.velocity_weights.first().copied().unwrap_or(0.95);

                // 自适应低音声部清晰度控制（专门针对 8~12 键/秒高速打字优化）：
                // - 常规/慢速打字 (dt >= 135ms, <= 7.4 键/秒)：完整奏响右手主旋律 + 左手低音 + 内声部和弦；
                // - 高速盲打 (75ms <= dt < 135ms, 8~12 键/秒)：主旋律 100% 清晰颗粒，仅在乐句强拍 (phrase_anchor) 轻垫单颗低音根音；
                // - 极速双指滚键 (dt < 75ms)：仅奏右手主旋律，杜绝低频轰鸣掩蔽旋律线条！
                let dt_val = emit_dt_ms.unwrap_or(250.0);
                let chord_gap_ok = self.last_piano_harmony_at.is_none_or(|prev| {
                    now.saturating_duration_since(prev) >= MIN_PIANO_CHORD_GAP
                });
                let allow_full_harmony = chord_gap_ok && dt_val >= 135.0;
                let allow_downbeat_bass = dt_val >= 72.0
                    && step.phrase_anchor
                    && self.last_piano_harmony_at.is_none_or(|prev| {
                        now.saturating_duration_since(prev) >= Duration::from_millis(145)
                    });

                let mut secondary = None;
                let mut tertiary = None;
                if (allow_full_harmony || allow_downbeat_bass) && step.pitches_midi.len() >= 2 {
                    self.last_piano_harmony_at = Some(now);
                    let h1_midi = i32::from(step.pitches_midi[1]);
                    let h1_slot = clamp_piano_slot(h1_midi);
                    let h1_w = step.velocity_weights.get(1).copied().unwrap_or(0.52);
                    let fast_bass_trim = if allow_full_harmony { 1.0 } else { 0.78 };
                    secondary = Some(SoundLayer {
                        bank: TypingBankKind::ConcertPianoChromatic,
                        variant_idx: h1_slot,
                        midi_note: (PIANO_MIN_MIDI as usize + h1_slot) as u8,
                        rate: 1.0,
                        gain_scale: (kpm_duck * perched_balance * h1_w * fast_bass_trim)
                            .clamp(0.18, 0.74),
                    });

                    if allow_full_harmony && step.pitches_midi.len() >= 3 {
                        let h2_midi = i32::from(step.pitches_midi[2]);
                        let h2_slot = clamp_piano_slot(h2_midi);
                        let h2_w = step.velocity_weights.get(2).copied().unwrap_or(0.42);
                        tertiary = Some(SoundLayer {
                            bank: TypingBankKind::ConcertPianoChromatic,
                            variant_idx: h2_slot,
                            midi_note: (PIANO_MIN_MIDI as usize + h2_slot) as u8,
                            rate: 1.0,
                            gain_scale: (kpm_duck * perched_balance * h2_w).clamp(0.16, 0.60),
                        });
                    }
                }

                Some(TypingArticulation {
                    bank: TypingBankKind::ConcertPianoChromatic,
                    variant_idx: melody_slot,
                    midi_note: melody_midi_u8,
                    rate: 1.0,
                    gain_scale: (kpm_duck
                        * perched_balance
                        * melody_weight
                        * (0.94 + u_gain * 0.12)
                        * 1.08)
                        .clamp(0.30, 1.38),
                    secondary,
                    tertiary,
                    hand_hint: Some(step.hand_hint),
                    restarted_from_miss: step.restarted_from_miss,
                    is_repeat_burst: false,
                    estimated_kpm: self.ewma_kpm.round() as u16,
                })
            }

            TypingToneMode::MusicBox => {
                // 八音盒模式同步接入 17 首世界名曲全曲谱序列器（支持搜歌选曲、8~12 键/秒连奏与 2.0s 停手归零）
                let step = self.piano_sequencer.on_key_press(cfg.piano_piece, now)?;
                self.last_emit_at = Some(now);
                self.last_melody_at = Some(now);
                let folded_midi = fold_midi_for_music_box(step.pitches_midi[0]);
                let slot = clamp_music_box_slot(folded_midi);
                let melody_weight = step.velocity_weights.first().copied().unwrap_or(0.95);
                Some(TypingArticulation {
                    bank: TypingBankKind::MusicBoxChromatic,
                    variant_idx: slot,
                    midi_note: (MUSIC_BOX_MIN_MIDI as usize + slot) as u8,
                    rate: 1.0,
                    gain_scale: (kpm_duck
                        * perched_balance
                        * melody_weight
                        * micro_vel
                        * 1.06)
                        .clamp(0.28, 1.34),
                    secondary: None,
                    tertiary: None,
                    hand_hint: Some(step.hand_hint),
                    restarted_from_miss: step.restarted_from_miss,
                    is_repeat_burst: false,
                    estimated_kpm: self.ewma_kpm.round() as u16,
                })
            }

            TypingToneMode::ChordFlow => {
                self.last_emit_at = Some(now);
                let pebble_idx = Self::pick_non_repeating(
                    &mut self.rng_state,
                    &mut self.last_alpha_idx,
                    ALPHA_VARIANT_COUNT,
                );
                let pebble_rate = (1.0 + u_pitch * 0.030).clamp(0.95, 1.05);
                let base_env = kpm_duck * perched_balance * micro_vel;

                let melody_ready = self.last_melody_at.is_none_or(|prev| {
                    now.saturating_duration_since(prev) >= MIN_MELODY_NOTE_GAP
                });

                if !melody_ready {
                    return Some(TypingArticulation {
                        bank: TypingBankKind::AlphaSwitch,
                        variant_idx: pebble_idx,
                        midi_note: 0,
                        rate: pebble_rate,
                        gain_scale: (base_env * 0.34).clamp(0.15, 0.65),
                        secondary: None,
                        tertiary: None,
                        hand_hint: None,
                        restarted_from_miss: false,
                        is_repeat_burst: false,
                        estimated_kpm: self.ewma_kpm.round() as u16,
                    });
                }

                self.last_melody_at = Some(now);
                let midi = self.next_chord_flow_midi(emit_dt_ms, is_word_end);
                let slot = clamp_music_box_slot(midi);
                let chord_gain =
                    (base_env * if is_word_end { 1.04 } else { 0.92 }).clamp(0.25, 1.25);
                let pebble_underlay = SoundLayer {
                    bank: TypingBankKind::AlphaSwitch,
                    variant_idx: pebble_idx,
                    midi_note: 0,
                    rate: pebble_rate,
                    gain_scale: (base_env * 0.32).clamp(0.12, 0.55),
                };

                Some(TypingArticulation {
                    bank: TypingBankKind::MusicBoxChromatic,
                    variant_idx: slot,
                    midi_note: (MUSIC_BOX_MIN_MIDI as usize + slot) as u8,
                    rate: 1.0,
                    gain_scale: chord_gain,
                    secondary: Some(pebble_underlay),
                    tertiary: None,
                    hand_hint: None,
                    restarted_from_miss: false,
                    is_repeat_burst: false,
                    estimated_kpm: self.ewma_kpm.round() as u16,
                })
            }
        }
    }
}

pub struct StreamOutputTracker {
    char_bucket: u32,
    window_chars: u32,
    window_start: Option<Instant>,
    ewma_cps: f32,
    last_emit_at: Option<Instant>,
    last_chime_at: Option<Instant>,
    last_pebble_idx: Option<usize>,
    second_last_pebble_idx: Option<usize>,
    phrase_step: usize,
    vel_toggle: bool,
    rng_state: u64,
}

impl Default for StreamOutputTracker {
    fn default() -> Self {
        Self::new(0x51A7_2026_C1AC_BEEF)
    }
}

impl StreamOutputTracker {
    pub fn new(seed: u64) -> Self {
        Self {
            char_bucket: 0,
            window_chars: 0,
            window_start: None,
            ewma_cps: 14.0,
            last_emit_at: None,
            last_chime_at: None,
            last_pebble_idx: None,
            second_last_pebble_idx: None,
            phrase_step: 0,
            vel_toggle: false,
            rng_state: seed,
        }
    }

    pub fn reset_session(&mut self) {
        self.char_bucket = 0;
        self.window_chars = 0;
        self.window_start = None;
        self.ewma_cps = 14.0;
        self.phrase_step = 0;
    }

    fn pick_pebble_no_2step_repeat(&mut self) -> usize {
        let r = splitmix64(&mut self.rng_state);
        let mut idx = (r as usize) % ALPHA_VARIANT_COUNT;
        while Some(idx) == self.last_pebble_idx || Some(idx) == self.second_last_pebble_idx {
            idx = (idx + 1) % ALPHA_VARIANT_COUNT;
        }
        self.second_last_pebble_idx = self.last_pebble_idx;
        self.last_pebble_idx = Some(idx);
        idx
    }

    fn cents_to_rate(&mut self, max_cents: f32) -> f32 {
        let r = splitmix64(&mut self.rng_state);
        let signed = (((r >> 12) & 0xFFFF) as f32 / 65535.0) * 2.0 - 1.0;
        let cents = signed * max_cents;
        2.0f32.powf(cents / 1200.0)
    }

    pub fn evaluate_chunk(
        &mut self,
        char_count: u16,
        has_clause_break: bool,
        seq: u64,
        cfg: &AudioSettings,
        now: Instant,
    ) -> Option<TypingArticulation> {
        if char_count == 0
            || !cfg.enabled
            || !cfg.stream_sound_enabled
            || cfg.interaction_volume <= 0.001
        {
            return None;
        }

        self.rng_state ^= seq.wrapping_mul(0x9E37_79B9_7F4A_7C15);

        if char_count >= 42 {
            if self
                .last_emit_at
                .is_some_and(|prev| now.saturating_duration_since(prev) < Duration::from_millis(45))
            {
                return None;
            }
            self.last_emit_at = Some(now);
            self.last_chime_at = Some(now);
            self.char_bucket = 0;
            let chime_idx = self.phrase_step % STREAM_CHIME_COUNT;
            self.phrase_step = (self.phrase_step + 1) % STREAM_CHIME_COUNT;
            return Some(TypingArticulation {
                bank: TypingBankKind::StreamPentatonicChime,
                variant_idx: chime_idx,
                midi_note: 0,
                rate: self.cents_to_rate(16.0),
                gain_scale: 0.92,
                secondary: None,
                tertiary: None,
                hand_hint: None,
                restarted_from_miss: false,
                is_repeat_burst: false,
                estimated_kpm: (self.ewma_cps * 12.0).round() as u16,
            });
        }

        match self.window_start {
            None => {
                self.window_start = Some(now);
                self.window_chars = u32::from(char_count);
            }
            Some(ws) => {
                self.window_chars = self.window_chars.saturating_add(u32::from(char_count));
                let elapsed_ms = now.saturating_duration_since(ws).as_secs_f32() * 1000.0;
                if elapsed_ms >= 250.0 {
                    let inst_cps = ((self.window_chars as f32) * 1000.0 / elapsed_ms.max(80.0))
                        .clamp(1.0, 180.0);
                    self.ewma_cps = 0.42 * inst_cps + 0.58 * self.ewma_cps;
                    self.window_chars = 0;
                    self.window_start = Some(now);
                }
            }
        }

        self.char_bucket = self.char_bucket.saturating_add(u32::from(char_count));

        let (stride, base_gate_ms) = if self.ewma_cps <= 8.5 {
            (1u32, 82.0f32)
        } else if self.ewma_cps <= 28.0 {
            (3u32, 58.0f32)
        } else {
            (6u32, 44.0f32)
        };

        let r_jit = splitmix64(&mut self.rng_state);
        let gate_jitter_ms = ((((r_jit >> 8) & 0xFFFF) as f32 / 65535.0) * 2.0 - 1.0) * 5.5;
        let min_gate_ms = (base_gate_ms + gate_jitter_ms).max(36.0);

        if self.char_bucket < stride && !has_clause_break {
            return None;
        }
        if let Some(prev) = self.last_emit_at {
            let dt_ms = now.saturating_duration_since(prev).as_secs_f32() * 1000.0;
            if dt_ms < min_gate_ms {
                return None;
            }
        }

        self.char_bucket = 0;
        self.last_emit_at = Some(now);

        let can_chime = has_clause_break
            && self.last_chime_at.is_none_or(|prev| {
                now.saturating_duration_since(prev) >= Duration::from_millis(165)
            });

        if can_chime {
            self.last_chime_at = Some(now);
            let chime_idx = self.phrase_step % STREAM_CHIME_COUNT;
            self.phrase_step = (self.phrase_step + 1) % STREAM_CHIME_COUNT;
            let gain_scale = if self.ewma_cps > 28.0 { 0.88 } else { 0.98 };
            return Some(TypingArticulation {
                bank: TypingBankKind::StreamPentatonicChime,
                variant_idx: chime_idx,
                midi_note: 0,
                rate: self.cents_to_rate(18.0),
                gain_scale,
                secondary: None,
                tertiary: None,
                hand_hint: None,
                restarted_from_miss: false,
                is_repeat_burst: false,
                estimated_kpm: (self.ewma_cps * 12.0).round() as u16,
            });
        }

        self.vel_toggle = !self.vel_toggle;
        let base_vel = if self.ewma_cps > 28.0 {
            0.66
        } else if self.ewma_cps <= 8.5 || self.vel_toggle {
            0.88
        } else {
            0.68
        };

        let speed_duck = if self.ewma_cps > 28.0 { 0.81 } else { 1.0 };
        let u_vel = ((r_jit >> 28) & 0xFFFF) as f32 / 65535.0;
        let micro_vel = 0.91 + u_vel * 0.18;

        Some(TypingArticulation {
            bank: TypingBankKind::AlphaSwitch,
            variant_idx: self.pick_pebble_no_2step_repeat(),
            midi_note: 0,
            rate: self.cents_to_rate(38.0),
            gain_scale: (base_vel * speed_duck * micro_vel).clamp(0.30, 1.12),
            secondary: None,
            tertiary: None,
            hand_hint: None,
            restarted_from_miss: false,
            is_repeat_burst: false,
            estimated_kpm: (self.ewma_cps * 12.0).round() as u16,
        })
    }
}

pub fn build_mode_preview_articulation(
    mode: TypingToneMode,
    piano_piece: PianoPieceId,
    step: u8,
) -> TypingArticulation {
    match mode {
        TypingToneMode::Pebble => {
            let s = (step % 4) as usize;
            TypingArticulation {
                bank: if s == 3 {
                    TypingBankKind::StabilizedSpace
                } else {
                    TypingBankKind::AlphaSwitch
                },
                variant_idx: if s == 3 { 0 } else { s * 2 },
                midi_note: 0,
                rate: 0.985 + (s as f32) * 0.012,
                gain_scale: 0.96,
                secondary: None,
                tertiary: None,
                hand_hint: None,
                restarted_from_miss: false,
                is_repeat_burst: false,
                estimated_kpm: 120,
            }
        }
        TypingToneMode::Piano => {
            let notes = preview_notes_for_piece(piano_piece);
            let ev = &notes[(step as usize) % notes.len()];
            let slot = clamp_piano_slot(i32::from(ev.pitches_midi[0]));
            let secondary = ev.pitches_midi.get(1).map(|&h| {
                let h_slot = clamp_piano_slot(i32::from(h));
                SoundLayer {
                    bank: TypingBankKind::ConcertPianoChromatic,
                    variant_idx: h_slot,
                    midi_note: (PIANO_MIN_MIDI as usize + h_slot) as u8,
                    rate: 1.0,
                    gain_scale: 0.52,
                }
            });
            TypingArticulation {
                bank: TypingBankKind::ConcertPianoChromatic,
                variant_idx: slot,
                midi_note: (PIANO_MIN_MIDI as usize + slot) as u8,
                rate: 1.0,
                gain_scale: ev.velocity_weights.first().copied().unwrap_or(0.95) * 1.04,
                secondary,
                tertiary: None,
                hand_hint: Some(ev.suggested_hand),
                restarted_from_miss: false,
                is_repeat_burst: false,
                estimated_kpm: 120,
            }
        }
        TypingToneMode::MusicBox => {
            let notes = preview_notes_for_piece(piano_piece);
            let ev = &notes[(step as usize) % notes.len()];
            let folded = fold_midi_for_music_box(ev.pitches_midi[0]);
            let slot = clamp_music_box_slot(folded);
            TypingArticulation {
                bank: TypingBankKind::MusicBoxChromatic,
                variant_idx: slot,
                midi_note: (MUSIC_BOX_MIN_MIDI as usize + slot) as u8,
                rate: 1.0,
                gain_scale: ev.velocity_weights.first().copied().unwrap_or(0.95) * 1.02,
                secondary: None,
                tertiary: None,
                hand_hint: Some(ev.suggested_hand),
                restarted_from_miss: false,
                is_repeat_burst: false,
                estimated_kpm: 120,
            }
        }
        TypingToneMode::ChordFlow => {
            let s = (step % 4) as usize;
            const NOTES: [i32; 4] = [65, 69, 72, 76];
            let slot = clamp_music_box_slot(NOTES[s]);
            TypingArticulation {
                bank: TypingBankKind::MusicBoxChromatic,
                variant_idx: slot,
                midi_note: (MUSIC_BOX_MIN_MIDI as usize + slot) as u8,
                rate: 1.0,
                gain_scale: 0.95,
                secondary: Some(SoundLayer {
                    bank: TypingBankKind::AlphaSwitch,
                    variant_idx: (s * 2) % ALPHA_VARIANT_COUNT,
                    midi_note: 0,
                    rate: 1.0,
                    gain_scale: 0.32,
                }),
                tertiary: None,
                hand_hint: None,
                restarted_from_miss: false,
                is_repeat_burst: false,
                estimated_kpm: 120,
            }
        }
    }
}

enum AudioCommand {
    Play(SfxCue),
    UpdateSettings(AudioSettings),
    SetCompanionEnabled(bool),
}

#[derive(Clone)]
pub struct AudioEngineHandle {
    tx: SyncSender<AudioCommand>,
}

impl AudioEngineHandle {
    pub fn spawn(initial: AudioSettings, companion_enabled: bool) -> Self {
        let (tx, rx) = mpsc::sync_channel::<AudioCommand>(128);
        let clean = initial.sanitized();
        let _ = std::thread::Builder::new()
            .name("sena-audio".to_string())
            .spawn(move || run_audio_worker(rx, clean, companion_enabled));
        Self { tx }
    }

    #[inline]
    pub fn trigger(&self, cue: SfxCue) {
        let _ = self.tx.try_send(AudioCommand::Play(cue));
    }

    pub fn update_settings(&self, settings: AudioSettings) {
        let _ = self
            .tx
            .try_send(AudioCommand::UpdateSettings(settings.sanitized()));
    }

    pub fn set_companion_enabled(&self, enabled: bool) {
        let _ = self.tx.try_send(AudioCommand::SetCompanionEnabled(enabled));
    }

    pub fn trigger_magic_cast_chime(&self) {
        let tx = self.tx.clone();
        let _ = std::thread::Builder::new()
            .name("sena-magic-chime".to_string())
            .spawn(move || {
                for step in 0..4u8 {
                    let _ = tx.try_send(AudioCommand::Play(SfxCue::MagicCastStep { step }));
                    if step + 1 < 4 {
                        std::thread::sleep(Duration::from_millis(56));
                    }
                }
            });
    }

    pub fn preview_tone_mode(&self, mode: TypingToneMode, piano_piece: Option<PianoPieceId>) {
        let tx = self.tx.clone();
        let piece = piano_piece.unwrap_or(PianoPieceId::FurElise);
        let is_melodic = matches!(mode, TypingToneMode::Piano | TypingToneMode::MusicBox);
        let steps: u8 = if is_melodic { 6 } else { 4 };
        let step_gap_ms: u64 = if is_melodic { 108 } else { 88 };
        let _ = std::thread::Builder::new()
            .name("sena-sfx-preview".to_string())
            .spawn(move || {
                for step in 0..steps {
                    let _ = tx.try_send(AudioCommand::Play(SfxCue::PreviewToneStep {
                        mode,
                        piano_piece: piece,
                        step,
                    }));
                    if step + 1 < steps {
                        std::thread::sleep(Duration::from_millis(step_gap_ms));
                    }
                }
            });
    }
}

const KEY_TAP_1: &[u8] = include_bytes!("../assets/sfx/key_tap_1.wav");
const KEY_TAP_2: &[u8] = include_bytes!("../assets/sfx/key_tap_2.wav");
const KEY_TAP_3: &[u8] = include_bytes!("../assets/sfx/key_tap_3.wav");
const KEY_TAP_4: &[u8] = include_bytes!("../assets/sfx/key_tap_4.wav");
const KEY_TAP_5: &[u8] = include_bytes!("../assets/sfx/key_tap_5.wav");
const KEY_TAP_6: &[u8] = include_bytes!("../assets/sfx/key_tap_6.wav");

const KEY_SPACE_1: &[u8] = include_bytes!("../assets/sfx/key_space_1.wav");
const KEY_SPACE_2: &[u8] = include_bytes!("../assets/sfx/key_space_2.wav");

const STREAM_CHIME_1: &[u8] = include_bytes!("../assets/sfx/stream_chime_1.wav");
const STREAM_CHIME_2: &[u8] = include_bytes!("../assets/sfx/stream_chime_2.wav");
const STREAM_CHIME_3: &[u8] = include_bytes!("../assets/sfx/stream_chime_3.wav");
const STREAM_CHIME_4: &[u8] = include_bytes!("../assets/sfx/stream_chime_4.wav");
const STREAM_CHIME_5: &[u8] = include_bytes!("../assets/sfx/stream_chime_5.wav");

const MUSIC_ANCHOR_C4: &[u8] = include_bytes!("../assets/sfx/music_anchor_c4.wav");
const MUSIC_ANCHOR_G4: &[u8] = include_bytes!("../assets/sfx/music_anchor_g4.wav");
const MUSIC_ANCHOR_C5: &[u8] = include_bytes!("../assets/sfx/music_anchor_c5.wav");
const MUSIC_ANCHOR_G5: &[u8] = include_bytes!("../assets/sfx/music_anchor_g5.wav");

const PIANO_ANCHOR_C3: &[u8] = include_bytes!("../assets/sfx/piano_anchor_c3.wav");
const PIANO_ANCHOR_G3: &[u8] = include_bytes!("../assets/sfx/piano_anchor_g3.wav");
const PIANO_ANCHOR_D4: &[u8] = include_bytes!("../assets/sfx/piano_anchor_d4.wav");
const PIANO_ANCHOR_A4: &[u8] = include_bytes!("../assets/sfx/piano_anchor_a4.wav");
const PIANO_ANCHOR_E5: &[u8] = include_bytes!("../assets/sfx/piano_anchor_e5.wav");
const PIANO_ANCHOR_B5: &[u8] = include_bytes!("../assets/sfx/piano_anchor_b5.wav");

const PEN_SCRIBBLE_1: &[u8] = include_bytes!("../assets/sfx/pen_scribble_1.wav");
const PEN_SCRIBBLE_2: &[u8] = include_bytes!("../assets/sfx/pen_scribble_2.wav");
const PEN_SCRIBBLE_3: &[u8] = include_bytes!("../assets/sfx/pen_scribble_3.wav");

const PET_PAT_WAV: &[u8] = include_bytes!("../assets/sfx/pet_pat.wav");
const PET_LIFT_WAV: &[u8] = include_bytes!("../assets/sfx/pet_lift.wav");
const PET_LAND_WAV: &[u8] = include_bytes!("../assets/sfx/pet_land.wav");
const PET_POKE_WAV: &[u8] = include_bytes!("../assets/sfx/pet_poke.wav");
const PET_TAIL_WAV: &[u8] = include_bytes!("../assets/sfx/pet_tail.wav");
const PET_DIZZY_WAV: &[u8] = include_bytes!("../assets/sfx/pet_dizzy.wav");
const PET_COMBO_WAV: &[u8] = include_bytes!("../assets/sfx/pet_combo.wav");
const BUBBLE_POP_WAV: &[u8] = include_bytes!("../assets/sfx/bubble_pop.wav");
const PANEL_OPEN_WAV: &[u8] = include_bytes!("../assets/sfx/panel_open.wav");
const UI_DONE_WAV: &[u8] = include_bytes!("../assets/sfx/ui_done.wav");
const UI_COPY_WAV: &[u8] = include_bytes!("../assets/sfx/ui_copy.wav");

#[cfg(target_os = "macos")]
mod macos_av {
    use std::ffi::{c_char, c_void};

    #[link(name = "AVFoundation", kind = "framework")]
    extern "C" {}

    #[link(name = "Foundation", kind = "framework")]
    extern "C" {}

    #[link(name = "objc", kind = "dylib")]
    extern "C" {
        fn objc_getClass(name: *const c_char) -> *const c_void;
        fn sel_registerName(name: *const c_char) -> *const c_void;
        fn objc_msgSend();
    }

    struct VariantSlot {
        voices: Vec<*mut c_void>,
        cursor: usize,
    }

    struct VariantVoiceBank {
        variants: Vec<VariantSlot>,
        enable_rate: bool,
    }

    impl VariantVoiceBank {
        fn new(wav_variants: &[&[u8]], voices_per_variant: usize, enable_rate: bool) -> Self {
            let mut variants = Vec::with_capacity(wav_variants.len());
            for bytes in wav_variants {
                let mut voices = Vec::with_capacity(voices_per_variant);
                for _ in 0..voices_per_variant {
                    if let Some(player) = create_av_player(bytes, enable_rate) {
                        voices.push(player);
                    }
                }
                if !voices.is_empty() {
                    variants.push(VariantSlot { voices, cursor: 0 });
                }
            }
            Self {
                variants,
                enable_rate,
            }
        }

        fn from_owned_wavs(
            wav_buffers: &[Vec<u8>],
            voices_per_variant: usize,
            enable_rate: bool,
        ) -> Self {
            let mut variants = Vec::with_capacity(wav_buffers.len());
            for bytes in wav_buffers {
                let mut voices = Vec::with_capacity(voices_per_variant);
                for _ in 0..voices_per_variant {
                    if let Some(player) = create_av_player(bytes, enable_rate) {
                        voices.push(player);
                    }
                }
                if !voices.is_empty() {
                    variants.push(VariantSlot { voices, cursor: 0 });
                }
            }
            Self {
                variants,
                enable_rate,
            }
        }

        fn is_ready(&self) -> bool {
            !self.variants.is_empty()
        }

        fn play_variant(&mut self, variant_idx: usize, volume: f32, rate: f32) {
            if self.variants.is_empty() {
                return;
            }
            let v_len = self.variants.len();
            let slot = &mut self.variants[variant_idx % v_len];
            if slot.voices.is_empty() {
                return;
            }
            let player = slot.voices[slot.cursor % slot.voices.len()];
            slot.cursor = slot.cursor.wrapping_add(1);
            play_av_player(player, volume, rate, self.enable_rate);
        }

        #[cfg(test)]
        fn total_voices(&self) -> usize {
            self.variants.iter().map(|s| s.voices.len()).sum()
        }
    }

    fn create_av_player(bytes: &[u8], enable_rate: bool) -> Option<*mut c_void> {
        unsafe {
            let data_cls = objc_getClass(b"NSData\0".as_ptr().cast());
            let player_cls = objc_getClass(b"AVAudioPlayer\0".as_ptr().cast());
            if data_cls.is_null() || player_cls.is_null() {
                return None;
            }

            let msg_data: unsafe extern "C" fn(
                *const c_void,
                *const c_void,
                *const u8,
                usize,
            ) -> *mut c_void = std::mem::transmute(objc_msgSend as *const ());
            let ns_data = msg_data(
                data_cls,
                sel_registerName(b"dataWithBytes:length:\0".as_ptr().cast()),
                bytes.as_ptr(),
                bytes.len(),
            );
            if ns_data.is_null() {
                return None;
            }

            let msg_alloc: unsafe extern "C" fn(*const c_void, *const c_void) -> *mut c_void =
                std::mem::transmute(objc_msgSend as *const ());
            let raw_player = msg_alloc(player_cls, sel_registerName(b"alloc\0".as_ptr().cast()));
            if raw_player.is_null() {
                return None;
            }

            let msg_init: unsafe extern "C" fn(
                *mut c_void,
                *const c_void,
                *mut c_void,
                *mut *mut c_void,
            ) -> *mut c_void = std::mem::transmute(objc_msgSend as *const ());
            let mut err: *mut c_void = std::ptr::null_mut();
            let player = msg_init(
                raw_player,
                sel_registerName(b"initWithData:error:\0".as_ptr().cast()),
                ns_data,
                &mut err,
            );
            if player.is_null() || !err.is_null() {
                return None;
            }

            // 关键架构约束：对旋律乐器（钢琴 / 八音盒）严格传 enable_rate = false！
            // 因为 AVAudioPlayer 开启 enableRate 后走的是 Apple TimePitch 保调变速器（只变语速不变音高）！
            if enable_rate {
                let msg_set_bool: unsafe extern "C" fn(*mut c_void, *const c_void, bool) =
                    std::mem::transmute(objc_msgSend as *const ());
                msg_set_bool(
                    player,
                    sel_registerName(b"setEnableRate:\0".as_ptr().cast()),
                    true,
                );
            }

            let msg_prepare: unsafe extern "C" fn(*mut c_void, *const c_void) -> bool =
                std::mem::transmute(objc_msgSend as *const ());
            let _ = msg_prepare(player, sel_registerName(b"prepareToPlay\0".as_ptr().cast()));

            Some(player)
        }
    }

    fn play_av_player(player: *mut c_void, volume: f32, rate: f32, enable_rate: bool) {
        if player.is_null() {
            return;
        }
        unsafe {
            let msg_set_f32: unsafe extern "C" fn(*mut c_void, *const c_void, f32) =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_set_f64: unsafe extern "C" fn(*mut c_void, *const c_void, f64) =
                std::mem::transmute(objc_msgSend as *const ());
            let msg_play: unsafe extern "C" fn(*mut c_void, *const c_void) -> bool =
                std::mem::transmute(objc_msgSend as *const ());

            msg_set_f32(
                player,
                sel_registerName(b"setVolume:\0".as_ptr().cast()),
                volume.clamp(0.0, 0.90),
            );
            if enable_rate {
                msg_set_f32(
                    player,
                    sel_registerName(b"setRate:\0".as_ptr().cast()),
                    rate.clamp(0.50, 1.50),
                );
            }
            msg_set_f64(
                player,
                sel_registerName(b"setCurrentTime:\0".as_ptr().cast()),
                0.0,
            );
            let _ = msg_play(player, sel_registerName(b"play\0".as_ptr().cast()));
        }
    }

    pub struct NativeBank {
        key_tap: VariantVoiceBank,
        key_space: VariantVoiceBank,
        stream_chime: VariantVoiceBank,
        music_chromatic: VariantVoiceBank,
        piano_chromatic: VariantVoiceBank,
        pen_scribble: VariantVoiceBank,
        pet_pat: VariantVoiceBank,
        pet_lift: VariantVoiceBank,
        pet_land: VariantVoiceBank,
        pet_poke: VariantVoiceBank,
        pet_tail: VariantVoiceBank,
        pet_dizzy: VariantVoiceBank,
        pet_combo: VariantVoiceBank,
        bubble_pop: VariantVoiceBank,
        panel_open: VariantVoiceBank,
        ui_done: VariantVoiceBank,
        ui_copy: VariantVoiceBank,
    }

    impl NativeBank {
        pub fn new() -> Self {
            let piano_wavs: Vec<Vec<u8>> = (super::PIANO_MIN_MIDI..=super::PIANO_MAX_MIDI)
                .map(super::build_piano_chromatic_wav)
                .collect();
            let music_wavs: Vec<Vec<u8>> = (super::MUSIC_BOX_MIN_MIDI..=super::MUSIC_BOX_MAX_MIDI)
                .map(super::build_music_box_chromatic_wav)
                .collect();

            crate::macos_native::with_autorelease_pool(|| Self {
                key_tap: VariantVoiceBank::new(
                    &[
                        super::KEY_TAP_1,
                        super::KEY_TAP_2,
                        super::KEY_TAP_3,
                        super::KEY_TAP_4,
                        super::KEY_TAP_5,
                        super::KEY_TAP_6,
                    ],
                    3,
                    true,
                ),
                key_space: VariantVoiceBank::new(&[super::KEY_SPACE_1, super::KEY_SPACE_2], 2, true),
                stream_chime: VariantVoiceBank::new(
                    &[
                        super::STREAM_CHIME_1,
                        super::STREAM_CHIME_2,
                        super::STREAM_CHIME_3,
                        super::STREAM_CHIME_4,
                        super::STREAM_CHIME_5,
                    ],
                    2,
                    true,
                ),
                // 30 真半音阶八音盒声部 × 2 复音 = 60 声部（enableRate = false 原生纯音高播放）
                music_chromatic: VariantVoiceBank::from_owned_wavs(&music_wavs, 2, false),
                // 49 真半音阶三角钢琴声部（C2..C6）× 3 复音 = 147 声部（enableRate = false 原生纯音高与跨音自然延音）
                piano_chromatic: VariantVoiceBank::from_owned_wavs(&piano_wavs, 3, false),
                pen_scribble: VariantVoiceBank::new(
                    &[
                        super::PEN_SCRIBBLE_1,
                        super::PEN_SCRIBBLE_2,
                        super::PEN_SCRIBBLE_3,
                    ],
                    2,
                    true,
                ),
                pet_pat: VariantVoiceBank::new(&[super::PET_PAT_WAV], 2, false),
                pet_lift: VariantVoiceBank::new(&[super::PET_LIFT_WAV], 2, false),
                pet_land: VariantVoiceBank::new(&[super::PET_LAND_WAV], 2, false),
                pet_poke: VariantVoiceBank::new(&[super::PET_POKE_WAV], 2, false),
                pet_tail: VariantVoiceBank::new(&[super::PET_TAIL_WAV], 2, false),
                pet_dizzy: VariantVoiceBank::new(&[super::PET_DIZZY_WAV], 2, false),
                pet_combo: VariantVoiceBank::new(&[super::PET_COMBO_WAV], 2, false),
                bubble_pop: VariantVoiceBank::new(&[super::BUBBLE_POP_WAV], 2, false),
                panel_open: VariantVoiceBank::new(&[super::PANEL_OPEN_WAV], 2, false),
                ui_done: VariantVoiceBank::new(&[super::UI_DONE_WAV], 2, false),
                ui_copy: VariantVoiceBank::new(&[super::UI_COPY_WAV], 2, false),
            })
        }

        fn dispatch_layer(
            &mut self,
            bank: super::TypingBankKind,
            variant_idx: usize,
            vol: f32,
            rate: f32,
        ) {
            let clamped = vol.clamp(0.0, 0.90);
            match bank {
                super::TypingBankKind::AlphaSwitch => {
                    self.key_tap.play_variant(variant_idx, clamped, rate);
                }
                super::TypingBankKind::StabilizedSpace => {
                    self.key_space.play_variant(variant_idx, clamped, rate);
                }
                super::TypingBankKind::StreamPentatonicChime => {
                    self.stream_chime.play_variant(variant_idx, clamped, rate);
                }
                super::TypingBankKind::MusicBoxChromatic => {
                    self.music_chromatic.play_variant(variant_idx, clamped, 1.0);
                }
                super::TypingBankKind::ConcertPianoChromatic => {
                    if self.piano_chromatic.is_ready() {
                        self.piano_chromatic.play_variant(variant_idx, clamped, 1.0);
                    } else if self.music_chromatic.is_ready() {
                        self.music_chromatic.play_variant(variant_idx, clamped, 1.0);
                    } else {
                        self.key_tap.play_variant(variant_idx, clamped, 1.0);
                    }
                }
                super::TypingBankKind::PenScribble => {
                    self.pen_scribble
                        .play_variant(variant_idx, clamped * 0.90, rate);
                }
            }
        }

        pub fn play_articulation(&mut self, art: super::TypingArticulation, base_volume: f32) {
            crate::macos_native::with_autorelease_pool(|| {
                if let Some(ter) = art.tertiary {
                    self.dispatch_layer(
                        ter.bank,
                        ter.variant_idx,
                        base_volume * ter.gain_scale,
                        ter.rate,
                    );
                }
                if let Some(sec) = art.secondary {
                    self.dispatch_layer(
                        sec.bank,
                        sec.variant_idx,
                        base_volume * sec.gain_scale,
                        sec.rate,
                    );
                }
                self.dispatch_layer(
                    art.bank,
                    art.variant_idx,
                    base_volume * art.gain_scale,
                    art.rate,
                );
            });
        }

        pub fn play_ui(&mut self, cue: super::SfxCue, cfg: &super::AudioSettings) {
            crate::macos_native::with_autorelease_pool(|| match cue {
                super::SfxCue::TypingKey { .. }
                | super::SfxCue::PreviewToneStep { .. }
                | super::SfxCue::MagicSuggest
                | super::SfxCue::MagicCastStep { .. }
                | super::SfxCue::StarShrink
                | super::SfxCue::StarBloom
                | super::SfxCue::FoxPeek
                | super::SfxCue::FoxRetreat
                | super::SfxCue::FoxAntic
                | super::SfxCue::StreamReset
                | super::SfxCue::StreamChunk { .. } => {}
                super::SfxCue::PetPat => self.pet_pat.play_variant(0, cfg.interaction_volume, 1.0),
                super::SfxCue::PetLift => {
                    self.pet_lift.play_variant(0, cfg.interaction_volume * 0.76, 1.0)
                }
                super::SfxCue::PetLand => {
                    self.pet_land.play_variant(0, cfg.interaction_volume * 0.82, 1.0)
                }
                super::SfxCue::PetPokeCheek => {
                    self.pet_poke.play_variant(0, cfg.interaction_volume * 0.88, 1.0)
                }
                super::SfxCue::PetTailFlick => {
                    self.pet_tail.play_variant(0, cfg.interaction_volume * 0.88, 1.0)
                }
                super::SfxCue::PetDizzy => {
                    self.pet_dizzy.play_variant(0, cfg.interaction_volume * 0.84, 1.0)
                }
                super::SfxCue::PetCombo => {
                    self.pet_combo.play_variant(0, cfg.interaction_volume * 0.92, 1.0)
                }
                super::SfxCue::BubblePop => {
                    self.bubble_pop.play_variant(0, cfg.interaction_volume * 0.86, 1.0)
                }
                super::SfxCue::PanelOpen => {
                    self.panel_open.play_variant(0, cfg.interaction_volume, 1.0)
                }
                super::SfxCue::OptimizeDone => {
                    self.ui_done.play_variant(0, cfg.interaction_volume, 1.0)
                }
                super::SfxCue::PromptCopied => {
                    self.ui_copy.play_variant(0, cfg.interaction_volume, 1.0)
                }
            });
        }

        #[cfg(test)]
        pub fn total_voices(&self) -> usize {
            self.key_tap.total_voices()
                + self.key_space.total_voices()
                + self.stream_chime.total_voices()
                + self.music_chromatic.total_voices()
                + self.piano_chromatic.total_voices()
                + self.pen_scribble.total_voices()
                + self.pet_pat.total_voices()
                + self.pet_lift.total_voices()
                + self.pet_land.total_voices()
                + self.pet_poke.total_voices()
                + self.pet_tail.total_voices()
                + self.pet_dizzy.total_voices()
                + self.pet_combo.total_voices()
                + self.bubble_pop.total_voices()
                + self.panel_open.total_voices()
                + self.ui_done.total_voices()
                + self.ui_copy.total_voices()
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod portable_audio {
    use rodio::{buffer::SamplesBuffer, Decoder, OutputStream, OutputStreamHandle, Source};
    use std::collections::VecDeque;
    use std::io::Cursor;
    use std::sync::Arc;

    #[derive(Clone)]
    struct DecodedClip {
        channels: u16,
        sample_rate: u32,
        samples: Arc<Vec<f32>>,
        #[cfg(target_os = "windows")]
        raw_wav: Arc<Vec<u8>>,
    }

    impl DecodedClip {
        fn from_wav_bytes(wav: &[u8]) -> Option<Self> {
            let owned = wav.to_vec();
            let decoder = Decoder::new_wav(Cursor::new(owned.clone())).ok()?;
            let channels = decoder.channels();
            let sample_rate = decoder.sample_rate();
            let samples: Vec<f32> = decoder.convert_samples::<f32>().collect();
            if samples.is_empty() || channels == 0 || sample_rate == 0 {
                return None;
            }
            Some(Self {
                channels,
                sample_rate,
                samples: Arc::new(samples),
                #[cfg(target_os = "windows")]
                raw_wav: Arc::new(owned),
            })
        }
    }

    struct VariantSampleBank {
        variants: Vec<DecodedClip>,
        allow_rate: bool,
    }

    impl VariantSampleBank {
        fn new(wavs: &[&[u8]], allow_rate: bool) -> Self {
            let variants = wavs
                .iter()
                .filter_map(|w| DecodedClip::from_wav_bytes(w))
                .collect();
            Self {
                variants,
                allow_rate,
            }
        }

        fn from_owned_wavs(wavs: &[Vec<u8>], allow_rate: bool) -> Self {
            let variants = wavs
                .iter()
                .filter_map(|w| DecodedClip::from_wav_bytes(w))
                .collect();
            Self {
                variants,
                allow_rate,
            }
        }

        fn is_ready(&self) -> bool {
            !self.variants.is_empty()
        }

        #[cfg(target_os = "windows")]
        fn raw_wav_arc(&self, variant_idx: usize) -> Option<Arc<Vec<u8>>> {
            if self.variants.is_empty() {
                return None;
            }
            Some(self.variants[variant_idx % self.variants.len()].raw_wav.clone())
        }

        fn play_variant(
            &self,
            handle: &OutputStreamHandle,
            variant_idx: usize,
            vol: f32,
            rate: f32,
        ) -> bool {
            if self.variants.is_empty() || vol <= 0.001 {
                return true;
            }
            let clip = &self.variants[variant_idx % self.variants.len()];
            let buf = SamplesBuffer::new(
                clip.channels,
                clip.sample_rate,
                clip.samples.as_slice().to_vec(),
            );
            let effective_rate = if self.allow_rate {
                rate.clamp(0.50, 2.0)
            } else {
                1.0
            };
            let source = buf.speed(effective_rate).amplify(vol.clamp(0.0, 1.0));
            handle.play_raw(source).is_ok()
        }
    }

    pub struct NativeBank {
        stream_pair: Option<(OutputStream, OutputStreamHandle)>,
        last_open_attempt_at: Option<std::time::Instant>,
        #[cfg(target_os = "windows")]
        win_enumerator: Option<windows::Win32::Media::Audio::IMMDeviceEnumerator>,
        #[cfg(target_os = "windows")]
        last_endpoint_id: Option<String>,
        #[cfg(target_os = "windows")]
        last_endpoint_probe_at: Option<std::time::Instant>,
        #[cfg(target_os = "windows")]
        winmm_inflight_wavs: VecDeque<Arc<Vec<u8>>>,
        key_tap: VariantSampleBank,
        key_space: VariantSampleBank,
        stream_chime: VariantSampleBank,
        music_chromatic: VariantSampleBank,
        piano_chromatic: VariantSampleBank,
        pen_scribble: VariantSampleBank,
        pet_pat: VariantSampleBank,
        pet_lift: VariantSampleBank,
        pet_land: VariantSampleBank,
        pet_poke: VariantSampleBank,
        pet_tail: VariantSampleBank,
        pet_dizzy: VariantSampleBank,
        pet_combo: VariantSampleBank,
        bubble_pop: VariantSampleBank,
        panel_open: VariantSampleBank,
        ui_done: VariantSampleBank,
        ui_copy: VariantSampleBank,
    }

    impl NativeBank {
        fn open_default_stream() -> Option<(OutputStream, OutputStreamHandle)> {
            match OutputStream::try_default() {
                Ok(pair) => Some(pair),
                Err(err) => {
                    eprintln!("[Audio] OutputStream::try_default failed: {err}");
                    None
                }
            }
        }

        #[cfg(target_os = "windows")]
        fn init_win_enumerator() -> Option<windows::Win32::Media::Audio::IMMDeviceEnumerator> {
            use windows::Win32::Media::Audio::MMDeviceEnumerator;
            use windows::Win32::System::Com::{
                CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
            };
            unsafe {
                // Match cpal's WASAPI STA thread model (COINIT_APARTMENTTHREADED)
                let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_INPROC_SERVER).ok()
            }
        }

        #[cfg(target_os = "windows")]
        fn play_winmm_fallback(&mut self, wav_opt: Option<Arc<Vec<u8>>>) {
            use windows::core::PCWSTR;
            use windows::Win32::Media::Audio::{
                PlaySoundW, SND_ASYNC, SND_MEMORY, SND_NODEFAULT,
            };
            let Some(wav) = wav_opt else {
                return;
            };
            if wav.len() < 44 {
                return;
            }
            // Retain the Arc buffer across async WinMM playback so SND_MEMORY never dangles
            if self.winmm_inflight_wavs.len() >= 8 {
                self.winmm_inflight_wavs.pop_front();
            }
            let ptr = wav.as_ptr() as *const u16;
            self.winmm_inflight_wavs.push_back(wav);
            unsafe {
                let _ = PlaySoundW(
                    PCWSTR(ptr),
                    None,
                    SND_MEMORY | SND_ASYNC | SND_NODEFAULT,
                );
            }
        }

        #[cfg(target_os = "windows")]
        fn query_endpoint_id(
            enumerator: &windows::Win32::Media::Audio::IMMDeviceEnumerator,
        ) -> Option<String> {
            use windows::Win32::Media::Audio::{eConsole, eRender};
            use windows::Win32::System::Com::CoTaskMemFree;
            unsafe {
                let device = enumerator.GetDefaultAudioEndpoint(eRender, eConsole).ok()?;
                let raw_id = device.GetId().ok()?;
                let id_str = raw_id.to_string().ok();
                CoTaskMemFree(Some(raw_id.0 as *const _));
                id_str
            }
        }

        pub fn new() -> Self {
            let piano_wavs: Vec<Vec<u8>> = (super::PIANO_MIN_MIDI..=super::PIANO_MAX_MIDI)
                .map(super::build_piano_chromatic_wav)
                .collect();
            let music_wavs: Vec<Vec<u8>> = (super::MUSIC_BOX_MIN_MIDI..=super::MUSIC_BOX_MIN_MIDI.max(super::MUSIC_BOX_MAX_MIDI))
                .map(super::build_music_box_chromatic_wav)
                .collect();
            let now = std::time::Instant::now();
            // Open cpal/rodio WASAPI stream FIRST so cpal initializes STA COM cleanly before IMMDeviceEnumerator
            let initial_stream = Self::open_default_stream();
            #[cfg(target_os = "windows")]
            let win_enumerator = Self::init_win_enumerator();
            #[cfg(target_os = "windows")]
            let initial_endpoint_id = win_enumerator.as_ref().and_then(Self::query_endpoint_id);

            Self {
                stream_pair: initial_stream,
                last_open_attempt_at: Some(now),
                #[cfg(target_os = "windows")]
                win_enumerator,
                #[cfg(target_os = "windows")]
                last_endpoint_id: initial_endpoint_id,
                #[cfg(target_os = "windows")]
                last_endpoint_probe_at: Some(now),
                #[cfg(target_os = "windows")]
                winmm_inflight_wavs: VecDeque::with_capacity(8),
                key_tap: VariantSampleBank::new(
                    &[
                        super::KEY_TAP_1,
                        super::KEY_TAP_2,
                        super::KEY_TAP_3,
                        super::KEY_TAP_4,
                        super::KEY_TAP_5,
                        super::KEY_TAP_6,
                    ],
                    true,
                ),
                key_space: VariantSampleBank::new(
                    &[super::KEY_SPACE_1, super::KEY_SPACE_2],
                    true,
                ),
                stream_chime: VariantSampleBank::new(
                    &[
                        super::STREAM_CHIME_1,
                        super::STREAM_CHIME_2,
                        super::STREAM_CHIME_3,
                        super::STREAM_CHIME_4,
                        super::STREAM_CHIME_5,
                    ],
                    true,
                ),
                music_chromatic: VariantSampleBank::from_owned_wavs(&music_wavs, false),
                piano_chromatic: VariantSampleBank::from_owned_wavs(&piano_wavs, false),
                pen_scribble: VariantSampleBank::new(
                    &[
                        super::PEN_SCRIBBLE_1,
                        super::PEN_SCRIBBLE_2,
                        super::PEN_SCRIBBLE_3,
                    ],
                    true,
                ),
                pet_pat: VariantSampleBank::new(&[super::PET_PAT_WAV], false),
                pet_lift: VariantSampleBank::new(&[super::PET_LIFT_WAV], false),
                pet_land: VariantSampleBank::new(&[super::PET_LAND_WAV], false),
                pet_poke: VariantSampleBank::new(&[super::PET_POKE_WAV], false),
                pet_tail: VariantSampleBank::new(&[super::PET_TAIL_WAV], false),
                pet_dizzy: VariantSampleBank::new(&[super::PET_DIZZY_WAV], false),
                pet_combo: VariantSampleBank::new(&[super::PET_COMBO_WAV], false),
                bubble_pop: VariantSampleBank::new(&[super::BUBBLE_POP_WAV], false),
                panel_open: VariantSampleBank::new(&[super::PANEL_OPEN_WAV], false),
                ui_done: VariantSampleBank::new(&[super::UI_DONE_WAV], false),
                ui_copy: VariantSampleBank::new(&[super::UI_COPY_WAV], false),
            }
        }

        fn ensure_handle(&mut self) -> Option<OutputStreamHandle> {
            let now = std::time::Instant::now();

            // On Windows WASAPI, rodio::OutputStreamHandle::play_raw continues returning Ok(())
            // even after the default render endpoint changes (e.g. Bluetooth/USB headset hot-swap).
            // Probe IMMDeviceEnumerator at most once per 600ms on active playback to hot-reconnect.
            #[cfg(target_os = "windows")]
            {
                let probe_due = self.last_endpoint_probe_at.is_none_or(|prev| {
                    now.saturating_duration_since(prev) >= std::time::Duration::from_millis(600)
                });
                if probe_due {
                    self.last_endpoint_probe_at = Some(now);
                    if self.win_enumerator.is_none() {
                        self.win_enumerator = Self::init_win_enumerator();
                    }
                    let cur_id = self
                        .win_enumerator
                        .as_ref()
                        .and_then(Self::query_endpoint_id);
                    if cur_id != self.last_endpoint_id {
                        self.last_endpoint_id = cur_id.clone();
                        self.stream_pair = None;
                        if cur_id.is_some() {
                            self.stream_pair = Self::open_default_stream();
                            self.last_open_attempt_at = Some(now);
                        }
                    }
                }
            }

            if self.stream_pair.is_none() {
                let retry_ready = self.last_open_attempt_at.is_none_or(|prev| {
                    now.saturating_duration_since(prev) >= std::time::Duration::from_millis(1500)
                });
                if retry_ready {
                    self.last_open_attempt_at = Some(now);
                    self.stream_pair = Self::open_default_stream();
                }
            }
            self.stream_pair.as_ref().map(|(_, h)| h.clone())
        }

        #[cfg(target_os = "windows")]
        fn bank_raw_wav(&self, bank: super::TypingBankKind, variant_idx: usize) -> Option<Arc<Vec<u8>>> {
            match bank {
                super::TypingBankKind::AlphaSwitch => self.key_tap.raw_wav_arc(variant_idx),
                super::TypingBankKind::StabilizedSpace => self.key_space.raw_wav_arc(variant_idx),
                super::TypingBankKind::StreamPentatonicChime => {
                    self.stream_chime.raw_wav_arc(variant_idx)
                }
                super::TypingBankKind::MusicBoxChromatic => {
                    self.music_chromatic.raw_wav_arc(variant_idx)
                }
                super::TypingBankKind::ConcertPianoChromatic => {
                    if self.piano_chromatic.is_ready() {
                        self.piano_chromatic.raw_wav_arc(variant_idx)
                    } else if self.music_chromatic.is_ready() {
                        self.music_chromatic.raw_wav_arc(variant_idx)
                    } else {
                        self.key_tap.raw_wav_arc(variant_idx)
                    }
                }
                super::TypingBankKind::PenScribble => self.pen_scribble.raw_wav_arc(variant_idx),
            }
        }

        fn dispatch_layer(
            &mut self,
            bank: super::TypingBankKind,
            variant_idx: usize,
            vol: f32,
            rate: f32,
        ) {
            let clamped = vol.clamp(0.0, 0.90);
            if clamped <= 0.001 {
                return;
            }
            let Some(handle) = self.ensure_handle() else {
                #[cfg(target_os = "windows")]
                {
                    let wav = self.bank_raw_wav(bank, variant_idx);
                    self.play_winmm_fallback(wav);
                }
                return;
            };
            let ok = match bank {
                super::TypingBankKind::AlphaSwitch => {
                    self.key_tap.play_variant(&handle, variant_idx, clamped, rate)
                }
                super::TypingBankKind::StabilizedSpace => {
                    self.key_space.play_variant(&handle, variant_idx, clamped, rate)
                }
                super::TypingBankKind::StreamPentatonicChime => {
                    self.stream_chime
                        .play_variant(&handle, variant_idx, clamped, rate)
                }
                super::TypingBankKind::MusicBoxChromatic => {
                    self.music_chromatic
                        .play_variant(&handle, variant_idx, clamped, 1.0)
                }
                super::TypingBankKind::ConcertPianoChromatic => {
                    if self.piano_chromatic.is_ready() {
                        self.piano_chromatic
                            .play_variant(&handle, variant_idx, clamped, 1.0)
                    } else if self.music_chromatic.is_ready() {
                        self.music_chromatic
                            .play_variant(&handle, variant_idx, clamped, 1.0)
                    } else {
                        self.key_tap.play_variant(&handle, variant_idx, clamped, 1.0)
                    }
                }
                super::TypingBankKind::PenScribble => {
                    self.pen_scribble
                        .play_variant(&handle, variant_idx, clamped * 0.90, rate)
                }
            };
            if !ok {
                // Default audio endpoint switched (e.g. headphones plugged/unplugged); reconnect
                self.stream_pair = OutputStream::try_default().ok();
                #[cfg(target_os = "windows")]
                if self.stream_pair.is_none() {
                    let wav = self.bank_raw_wav(bank, variant_idx);
                    self.play_winmm_fallback(wav);
                }
            }
        }

        pub fn play_articulation(&mut self, art: super::TypingArticulation, base_volume: f32) {
            if let Some(ter) = art.tertiary {
                self.dispatch_layer(
                    ter.bank,
                    ter.variant_idx,
                    base_volume * ter.gain_scale,
                    ter.rate,
                );
            }
            if let Some(sec) = art.secondary {
                self.dispatch_layer(
                    sec.bank,
                    sec.variant_idx,
                    base_volume * sec.gain_scale,
                    sec.rate,
                );
            }
            self.dispatch_layer(
                art.bank,
                art.variant_idx,
                base_volume * art.gain_scale,
                art.rate,
            );
        }

        pub fn play_ui(&mut self, cue: super::SfxCue, cfg: &super::AudioSettings) {
            #[cfg(target_os = "windows")]
            let ui_fallback_wav = match cue {
                super::SfxCue::PetPat => self.pet_pat.raw_wav_arc(0),
                super::SfxCue::PetLift => self.pet_lift.raw_wav_arc(0),
                super::SfxCue::PetLand => self.pet_land.raw_wav_arc(0),
                super::SfxCue::PetPokeCheek => self.pet_poke.raw_wav_arc(0),
                super::SfxCue::PetTailFlick => self.pet_tail.raw_wav_arc(0),
                super::SfxCue::PetDizzy => self.pet_dizzy.raw_wav_arc(0),
                super::SfxCue::PetCombo => self.pet_combo.raw_wav_arc(0),
                super::SfxCue::BubblePop => self.bubble_pop.raw_wav_arc(0),
                super::SfxCue::PanelOpen => self.panel_open.raw_wav_arc(0),
                super::SfxCue::OptimizeDone => self.ui_done.raw_wav_arc(0),
                super::SfxCue::PromptCopied => self.ui_copy.raw_wav_arc(0),
                _ => None,
            };
            let Some(handle) = self.ensure_handle() else {
                #[cfg(target_os = "windows")]
                if cfg.interaction_volume > 0.001 {
                    self.play_winmm_fallback(ui_fallback_wav);
                }
                return;
            };
            let ok = match cue {
                super::SfxCue::TypingKey { .. }
                | super::SfxCue::PreviewToneStep { .. }
                | super::SfxCue::MagicSuggest
                | super::SfxCue::MagicCastStep { .. }
                | super::SfxCue::StarShrink
                | super::SfxCue::StarBloom
                | super::SfxCue::FoxPeek
                | super::SfxCue::FoxRetreat
                | super::SfxCue::FoxAntic
                | super::SfxCue::StreamReset
                | super::SfxCue::StreamChunk { .. } => true,
                super::SfxCue::PetPat => {
                    self.pet_pat.play_variant(&handle, 0, cfg.interaction_volume, 1.0)
                }
                super::SfxCue::PetLift => {
                    self.pet_lift
                        .play_variant(&handle, 0, cfg.interaction_volume * 0.76, 1.0)
                }
                super::SfxCue::PetLand => {
                    self.pet_land
                        .play_variant(&handle, 0, cfg.interaction_volume * 0.82, 1.0)
                }
                super::SfxCue::PetPokeCheek => {
                    self.pet_poke
                        .play_variant(&handle, 0, cfg.interaction_volume * 0.88, 1.0)
                }
                super::SfxCue::PetTailFlick => {
                    self.pet_tail
                        .play_variant(&handle, 0, cfg.interaction_volume * 0.88, 1.0)
                }
                super::SfxCue::PetDizzy => {
                    self.pet_dizzy
                        .play_variant(&handle, 0, cfg.interaction_volume * 0.84, 1.0)
                }
                super::SfxCue::PetCombo => {
                    self.pet_combo
                        .play_variant(&handle, 0, cfg.interaction_volume * 0.92, 1.0)
                }
                super::SfxCue::BubblePop => {
                    self.bubble_pop
                        .play_variant(&handle, 0, cfg.interaction_volume * 0.86, 1.0)
                }
                super::SfxCue::PanelOpen => {
                    self.panel_open
                        .play_variant(&handle, 0, cfg.interaction_volume, 1.0)
                }
                super::SfxCue::OptimizeDone => {
                    self.ui_done
                        .play_variant(&handle, 0, cfg.interaction_volume, 1.0)
                }
                super::SfxCue::PromptCopied => {
                    self.ui_copy
                        .play_variant(&handle, 0, cfg.interaction_volume, 1.0)
                }
            };
            if !ok {
                self.stream_pair = OutputStream::try_default().ok();
            }
        }
    }
}

struct DeferredStrike {
    due_at: Instant,
    perched: bool,
    seq: u64,
    local_panel: bool,
}

fn run_audio_worker(
    rx: mpsc::Receiver<AudioCommand>,
    mut cfg: AudioSettings,
    mut companion_enabled: bool,
) {
    #[cfg(target_os = "macos")]
    let mut bank = macos_av::NativeBank::new();
    #[cfg(not(target_os = "macos"))]
    let mut bank = portable_audio::NativeBank::new();

    let mut cadence = TypingCadenceTracker::default();
    cadence.sync_piano_piece(cfg.piano_piece);
    let mut stream_tracker = StreamOutputTracker::default();
    let mut deferred_strikes: VecDeque<DeferredStrike> = VecDeque::with_capacity(8);
    // (due_at, midi_note, gain_scale, harmonic_midi_opt, jade_chime_idx_opt)
    let mut deferred_celesta: VecDeque<(Instant, i32, f32, Option<i32>, Option<usize>)> =
        VecDeque::with_capacity(12);

    loop {
        // 先排空已到期的多键微琶音与缩星/幼狐星铃序列
        let now_drain = Instant::now();
        while let Some(front) = deferred_strikes.front() {
            if now_drain < front.due_at {
                break;
            }
            let item = deferred_strikes.pop_front().unwrap();
            if let Some(art) = cadence.evaluate_strike_ext(
                item.perched,
                item.seq,
                item.local_panel,
                &cfg,
                companion_enabled,
                now_drain,
            ) {
                bank.play_articulation(art, cfg.typing_volume);
            }
        }
        while let Some(front) = deferred_celesta.front() {
            if now_drain < front.0 {
                break;
            }
            let (_, midi, gain, harm_midi, jade_idx) = deferred_celesta.pop_front().unwrap();
            if cfg.enabled && cfg.interaction_volume > 0.001 {
                let primary_slot = clamp_music_box_slot(midi);
                let secondary = harm_midi.map(|hm| SoundLayer {
                    bank: TypingBankKind::MusicBoxChromatic,
                    variant_idx: clamp_music_box_slot(hm),
                    midi_note: hm as u8,
                    rate: 1.0,
                    gain_scale: gain * 0.56,
                });
                let tertiary = jade_idx.map(|ji| SoundLayer {
                    bank: TypingBankKind::StreamPentatonicChime,
                    variant_idx: ji.min(4),
                    midi_note: midi as u8,
                    rate: 1.0,
                    gain_scale: gain * 0.62,
                });
                let art = TypingArticulation {
                    bank: TypingBankKind::MusicBoxChromatic,
                    variant_idx: primary_slot,
                    midi_note: midi as u8,
                    rate: 1.0,
                    gain_scale: gain,
                    secondary,
                    tertiary,
                    hand_hint: None,
                    restarted_from_miss: false,
                    is_repeat_burst: false,
                    estimated_kpm: 120,
                };
                bank.play_articulation(art, cfg.interaction_volume);
            }
        }

        let next_strike_due = deferred_strikes.front().map(|f| f.due_at);
        let next_celesta_due = deferred_celesta.front().map(|f| f.0);
        let earliest_due = match (next_strike_due, next_celesta_due) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (Some(a), None) => Some(a),
            (None, Some(b)) => Some(b),
            (None, None) => None,
        };
        let wait_timeout = earliest_due
            .map(|due| {
                due.saturating_duration_since(Instant::now())
                    .min(Duration::from_millis(100))
            })
            .unwrap_or(Duration::from_millis(100));

        match rx.recv_timeout(wait_timeout) {
            Ok(AudioCommand::UpdateSettings(next)) => {
                if next.typing_tone_mode != cfg.typing_tone_mode
                    || next.piano_piece != cfg.piano_piece
                    || !next.enabled
                    || !next.typing_sound_enabled
                {
                    deferred_strikes.clear();
                }
                if !next.enabled {
                    deferred_celesta.clear();
                }
                cadence.sync_piano_piece(next.piano_piece);
                cfg = next;
            }
            Ok(AudioCommand::SetCompanionEnabled(enabled)) => {
                if !enabled {
                    deferred_strikes.retain(|s| s.local_panel);
                    deferred_celesta.clear();
                }
                companion_enabled = enabled;
            }
            Ok(AudioCommand::Play(cue)) => {
                let now = Instant::now();
                match cue {
                    SfxCue::TypingKey {
                        perched,
                        seq,
                        count,
                        local_panel,
                    } => {
                        let total = count.clamp(1, 4);
                        if let Some(art) = cadence.evaluate_strike_ext(
                            perched,
                            seq,
                            local_panel,
                            &cfg,
                            companion_enabled,
                            now,
                        ) {
                            bank.play_articulation(art, cfg.typing_volume);
                        }
                        if total > 1 && deferred_strikes.len() < 6 {
                            let base_due = deferred_strikes
                                .back()
                                .map(|b| b.due_at.max(now))
                                .unwrap_or(now);
                            for extra in 1..total {
                                deferred_strikes.push_back(DeferredStrike {
                                    due_at: base_due + MULTI_KEY_MICRO_ROLL_GAP * u32::from(extra),
                                    perched,
                                    seq: seq.wrapping_add(u64::from(extra)),
                                    local_panel,
                                });
                            }
                        }
                    }
                    SfxCue::PreviewToneStep {
                        mode,
                        piano_piece,
                        step,
                    } => {
                        if should_emit_cue(cue, &cfg, companion_enabled, None, now) {
                            let art = build_mode_preview_articulation(mode, piano_piece, step);
                            let vol = cfg.typing_volume.max(cfg.interaction_volume * 0.72);
                            bank.play_articulation(art, vol);
                        }
                    }
                    SfxCue::MagicSuggest => {
                        if should_emit_cue(cue, &cfg, companion_enabled, None, now) {
                            let g5_slot = clamp_music_box_slot(79);
                            let c5_slot = clamp_music_box_slot(72);
                            let art = TypingArticulation {
                                bank: TypingBankKind::MusicBoxChromatic,
                                variant_idx: g5_slot,
                                midi_note: 79,
                                rate: 1.0,
                                gain_scale: 0.56,
                                secondary: Some(SoundLayer {
                                    bank: TypingBankKind::MusicBoxChromatic,
                                    variant_idx: c5_slot,
                                    midi_note: 72,
                                    rate: 1.0,
                                    gain_scale: 0.34,
                                }),
                                tertiary: None,
                                hand_hint: None,
                                restarted_from_miss: false,
                                is_repeat_burst: false,
                                estimated_kpm: 120,
                            };
                            bank.play_articulation(art, cfg.interaction_volume);
                        }
                    }
                    SfxCue::MagicCastStep { step } => {
                        if should_emit_cue(cue, &cfg, companion_enabled, None, now) {
                            const CAST_ARPEGGIO: [i32; 4] = [72, 76, 79, 84]; // C5 - E5 - G5 - C6
                            let idx = (step as usize) % CAST_ARPEGGIO.len();
                            let midi = CAST_ARPEGGIO[idx];
                            let slot = clamp_music_box_slot(midi);
                            let secondary = if idx == 3 {
                                Some(SoundLayer {
                                    bank: TypingBankKind::StreamPentatonicChime,
                                    variant_idx: 4,
                                    midi_note: 84,
                                    rate: 1.02,
                                    gain_scale: 0.48,
                                })
                            } else {
                                None
                            };
                            let art = TypingArticulation {
                                bank: TypingBankKind::MusicBoxChromatic,
                                variant_idx: slot,
                                midi_note: midi as u8,
                                rate: 1.0,
                                gain_scale: 0.58 + (idx as f32) * 0.06,
                                secondary,
                                tertiary: None,
                                hand_hint: None,
                                restarted_from_miss: false,
                                is_repeat_burst: false,
                                estimated_kpm: 120,
                            };
                            bank.play_articulation(art, cfg.interaction_volume);
                        }
                    }
                    SfxCue::StarShrink => {
                        if should_emit_cue(cue, &cfg, companion_enabled, None, now) {
                            deferred_celesta.clear();
                            // 晶莹八音盒下行收拢四音琶音 (C6 -> A5 -> G5 -> E5) + 465ms 星核温润玉磬锁扣音 (C5)
                            let seq: &[(u64, i32, f32, Option<i32>, Option<usize>)] = &[
                                (0, 84, 0.56, None, None),
                                (48, 81, 0.52, None, None),
                                (100, 79, 0.48, None, None),
                                (156, 76, 0.44, Some(72), None),
                                (455, 72, 0.40, None, Some(0)),
                            ];
                            for &(offset_ms, midi, gain, harm, jade) in seq {
                                deferred_celesta.push_back((
                                    now + Duration::from_millis(offset_ms),
                                    midi,
                                    gain,
                                    harm,
                                    jade,
                                ));
                            }
                            deferred_celesta
                                .make_contiguous()
                                .sort_by_key(|entry| entry.0);
                        }
                    }
                    SfxCue::StarBloom => {
                        if should_emit_cue(cue, &cfg, companion_enabled, None, now) {
                            deferred_celesta.clear();
                            // 清澈上行五声破茧绽放琶音 (C5 -> E5 -> G5 -> A5 -> C6+G5 和弦闪耀)
                            let seq: &[(u64, i32, f32, Option<i32>, Option<usize>)] = &[
                                (0, 72, 0.46, None, None),
                                (42, 76, 0.50, None, None),
                                (86, 79, 0.55, None, None),
                                (132, 81, 0.58, None, None),
                                (182, 84, 0.64, Some(79), Some(4)),
                            ];
                            for &(offset_ms, midi, gain, harm, jade) in seq {
                                deferred_celesta.push_back((
                                    now + Duration::from_millis(offset_ms),
                                    midi,
                                    gain,
                                    harm,
                                    jade,
                                ));
                            }
                            deferred_celesta
                                .make_contiguous()
                                .sort_by_key(|entry| entry.0);
                        }
                    }
                    SfxCue::FoxPeek => {
                        if should_emit_cue(cue, &cfg, companion_enabled, None, now) {
                            // 幼狐探头轻巧双音小星铃 (A5 -> C6，低音量克制陪伴不抢打字主音)
                            deferred_celesta.push_back((now, 81, 0.28, None, None));
                            deferred_celesta.push_back((
                                now + Duration::from_millis(38),
                                84,
                                0.32,
                                None,
                                None,
                            ));
                            deferred_celesta
                                .make_contiguous()
                                .sort_by_key(|entry| entry.0);
                        }
                    }
                    SfxCue::FoxRetreat => {
                        if should_emit_cue(cue, &cfg, companion_enabled, None, now) {
                            // 幼狐告别轻柔下行双铃 (A5 -> E5)
                            deferred_celesta.push_back((now, 81, 0.24, None, None));
                            deferred_celesta.push_back((
                                now + Duration::from_millis(44),
                                76,
                                0.20,
                                None,
                                None,
                            ));
                            deferred_celesta
                                .make_contiguous()
                                .sort_by_key(|entry| entry.0);
                        }
                    }
                    SfxCue::FoxAntic => {
                        if should_emit_cue(cue, &cfg, companion_enabled, None, now) {
                            // 调皮小动作微铃轻响 (G5)
                            deferred_celesta.push_back((now, 79, 0.22, None, None));
                            deferred_celesta
                                .make_contiguous()
                                .sort_by_key(|entry| entry.0);
                        }
                    }
                    SfxCue::StreamReset => {
                        stream_tracker.reset_session();
                    }
                    SfxCue::StreamChunk {
                        char_count,
                        has_clause_break,
                        seq,
                    } => {
                        if let Some(art) = stream_tracker.evaluate_chunk(
                            char_count,
                            has_clause_break,
                            seq,
                            &cfg,
                            now,
                        ) {
                            bank.play_articulation(art, cfg.interaction_volume * 0.56);
                        }
                    }
                    other => {
                        if should_emit_cue(other, &cfg, companion_enabled, None, now) {
                            bank.play_ui(other, &cfg);
                        }
                    }
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                // 实时看门狗：若用户在演奏途中连续 >= 2.0 秒无按键，自动重置回曲首第 0 音
                cadence.tick_watchdog(Instant::now());
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn decode_pcm16_wav(bytes: &[u8]) -> (u32, Vec<f32>) {
        assert!(bytes.len() > 44);
        assert_eq!(&bytes[0..4], b"RIFF");
        assert_eq!(&bytes[8..12], b"WAVE");
        let channels = u16::from_le_bytes([bytes[22], bytes[23]]);
        let sample_rate = u32::from_le_bytes([bytes[24], bytes[25], bytes[26], bytes[27]]);
        let bits = u16::from_le_bytes([bytes[34], bytes[35]]);
        assert_eq!(channels, 1);
        assert_eq!(bits, 16);
        let pcm_bytes = &bytes[44..];
        let samples = pcm_bytes
            .chunks_exact(2)
            .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
            .collect();
        (sample_rate, samples)
    }

    fn estimate_fundamental_hz_dft(samples: &[f32], sample_rate: u32, expected_hz: f32) -> f32 {
        // Search +/- 35% around expected_hz with 0.25 Hz resolution to verify exact resampled pitch
        let min_hz = (expected_hz * 0.65).max(55.0);
        let max_hz = (expected_hz * 1.35).min(2200.0);
        let n = samples.len().min(8192);
        let mut best_hz = min_hz;
        let mut best_mag = -1.0f64;

        let mut f = min_hz;
        while f <= max_hz {
            let omega = 2.0 * std::f64::consts::PI * (f as f64) / (sample_rate as f64);
            let mut re = 0.0f64;
            let mut im = 0.0f64;
            for (i, &x) in samples[..n].iter().enumerate() {
                let w = 0.5 * (1.0 - (2.0 * std::f64::consts::PI * (i as f64) / (n as f64)).cos());
                let xw = (x as f64) * w;
                let ang = omega * (i as f64);
                re += xw * ang.cos();
                im -= xw * ang.sin();
            }
            let mag = re * re + im * im;
            if mag > best_mag {
                best_mag = mag;
                best_hz = f;
            }
            f += 0.25;
        }
        best_hz
    }

    #[test]
    fn resampled_chromatic_piano_and_music_box_notes_produce_exact_12tet_pitches() {
        // 核心防回归门禁：直接对重采样后的 WAV 测频，证明《致爱丽丝》与《欢乐颂》每一个半音都具备唯一精确频率，
        // 绝不可能再坍缩到 D4/A4/E5 三个锚点音原地打转！
        let fur_elise_opening: &[(u8, &str)] = &[
            (76, "E5"),
            (75, "D#5"),
            (74, "D5"),
            (72, "C5"),
            (71, "B4"),
            (69, "A4"),
            (68, "G#4"),
            (67, "G4"),
            (65, "F4"),
            (64, "E4"),
            (62, "D4"),
            (60, "C4"),
        ];

        let mut prev_hz = f32::MAX;
        for &(midi, name) in fur_elise_opening {
            let expected_hz = 440.0 * 2.0f32.powf((f32::from(midi) - 69.0) / 12.0);
            let wav = build_piano_chromatic_wav(midi);
            let (sr, pcm) = decode_pcm16_wav(&wav);
            assert_eq!(sr, 44_100);
            let measured_hz = estimate_fundamental_hz_dft(&pcm, sr, expected_hz);
            let rel_err = ((measured_hz - expected_hz) / expected_hz).abs();
            assert!(
                rel_err < 0.012,
                "Piano {name} (MIDI {midi}) expected {expected_hz:.2} Hz, got {measured_hz:.2} Hz (err {:.2}%)",
                rel_err * 100.0
            );
            assert!(
                measured_hz < prev_hz - 8.0,
                "Chromatic descent violated at {name}: {measured_hz:.2} Hz vs prev {prev_hz:.2} Hz"
            );
            prev_hz = measured_hz;
        }

        for &midi in &[60u8, 64, 67, 71, 72, 74, 76, 79, 81] {
            let expected_hz = 440.0 * 2.0f32.powf((f32::from(midi) - 69.0) / 12.0);
            let wav = build_music_box_chromatic_wav(midi);
            let (sr, pcm) = decode_pcm16_wav(&wav);
            let measured_hz = estimate_fundamental_hz_dft(&pcm, sr, expected_hz);
            let rel_err = ((measured_hz - expected_hz) / expected_hz).abs();
            assert!(
                rel_err < 0.012,
                "MusicBox MIDI {midi} expected {expected_hz:.2} Hz, got {measured_hz:.2} Hz"
            );
        }
    }

    #[test]
    fn rate_limiter_allows_8_to_12_keys_per_sec_and_disables_stream_sfx_by_default() {
        let start = Instant::now();
        let mut cfg = AudioSettings::default();
        assert_eq!(cfg.typing_tone_mode, TypingToneMode::Pebble);
        assert!(!cfg.stream_sound_enabled);

        let tap = SfxCue::TypingKey {
            perched: false,
            seq: 1,
            count: 1,
            local_panel: false,
        };
        assert!(should_emit_cue(tap, &cfg, true, None, start));
        assert!(!should_emit_cue(
            tap,
            &cfg,
            true,
            Some(start),
            start + Duration::from_millis(5)
        ));
        assert!(should_emit_cue(
            tap,
            &cfg,
            true,
            Some(start),
            start + Duration::from_millis(12)
        ));

        // Local optimizer <textarea> typing emits even when external companion is paused
        let local_tap = SfxCue::from_name("typing_key_local").expect("typing_key_local cue");
        assert!(should_emit_cue(local_tap, &cfg, false, None, start));

        let chunk = SfxCue::StreamChunk {
            char_count: 8,
            has_clause_break: true,
            seq: 1,
        };
        assert!(!should_emit_cue(chunk, &cfg, true, None, start));
        let mut st = StreamOutputTracker::new(101);
        assert!(st.evaluate_chunk(8, true, 1, &cfg, start).is_none());

        assert!(should_emit_cue(SfxCue::PanelOpen, &cfg, false, None, start));
        assert!(should_emit_cue(SfxCue::OptimizeDone, &cfg, false, None, start));
        assert!(should_emit_cue(SfxCue::PromptCopied, &cfg, false, None, start));
        assert!(should_emit_cue(SfxCue::PetPat, &cfg, true, None, start));

        cfg.enabled = false;
        assert!(!should_emit_cue(SfxCue::PetPat, &cfg, true, None, start));
    }

    #[test]
    fn beethoven_piano_mode_plays_full_score_at_12_keys_per_sec_and_resets_after_2s() {
        let mut cfg = AudioSettings {
            typing_tone_mode: TypingToneMode::Piano,
            piano_piece: PianoPieceId::FurElise,
            ..AudioSettings::default()
        };
        let mut tracker = TypingCadenceTracker::new(0xBEE7_40FE);
        let mut t = Instant::now();
        let fur_total = crate::score_sequencer::score_len_for_piece(PianoPieceId::FurElise);
        assert!(fur_total >= 240);

        // 模拟用户每秒 ~11.8 下（85ms/键）连续敲完《致爱丽丝》全曲每一个音：
        // 验证前 9 键精确输出 E5(76)-D#5(75)-E5(76)-D#5(75)-E5(76)-B4(71)-D5(74)-C5(72)-A4(69)
        let mut first_nine_midi = Vec::new();
        for seq in 1..=(fur_total as u64) {
            t += Duration::from_millis(85);
            let art = tracker
                .evaluate_strike(false, seq, &cfg, true, t)
                .expect("85ms (~11.8 keys/sec) fast typing must never drop a single note");
            assert_eq!(art.bank, TypingBankKind::ConcertPianoChromatic);
            assert!(!art.restarted_from_miss);
            if seq <= 9 {
                first_nine_midi.push(art.midi_note);
            }
        }
        assert_eq!(
            first_nine_midi,
            vec![76, 75, 76, 75, 76, 71, 74, 72, 69]
        );

        // 完整弹完最后一音后无缝回到曲首第 0 音，且慢速打字停顿 1.75 秒（< 2.0 秒）绝不归零！
        t += Duration::from_millis(120);
        let s0 = tracker.evaluate_strike(false, 300, &cfg, true, t).unwrap();
        assert_eq!(s0.midi_note, 76); // Note #0 (E5)
        t += Duration::from_millis(1750);
        let s1 = tracker.evaluate_strike(false, 301, &cfg, true, t).unwrap();
        assert_eq!(s1.midi_note, 75); // Note #1 (D#5) — NOT reset!
        assert!(!s1.restarted_from_miss);

        // 持续 2.1 秒（>= 2.0 秒）未敲击键盘 -> 自动重置回第 0 音 (E5=76)！
        t += Duration::from_millis(2100);
        let restarted = tracker
            .evaluate_strike(false, 302, &cfg, true, t)
            .expect("keystroke after >= 2.0s idle must restart immediately at note 0");
        assert!(restarted.restarted_from_miss);
        assert_eq!(restarted.midi_note, 76);

        // 切换至旋律强化版《月光奏鸣曲》：第 7 键（引子 6 音之后）立即唱响 G#4 (MIDI 68) 主旋律！
        cfg.piano_piece = PianoPieceId::Moonlight;
        let mut moon_notes = Vec::new();
        for k in 0..7 {
            t += Duration::from_millis(110);
            let m = tracker.evaluate_strike(false, 400 + k, &cfg, true, t).unwrap();
            moon_notes.push(m.midi_note);
        }
        assert_eq!(moon_notes, vec![56, 61, 64, 56, 61, 64, 68]);
    }

    #[test]
    fn perched_typing_uses_clacky_pebble_switches_instead_of_legacy_scribble() {
        let mut tracker = TypingCadenceTracker::new(0x7777);
        let cfg = AudioSettings::default();
        let mut t = Instant::now();
        for seq in 1..=20 {
            t += Duration::from_millis(120);
            let art = tracker
                .evaluate_strike(true, seq, &cfg, true, t)
                .expect("perched typing should emit");
            assert!(matches!(
                art.bank,
                TypingBankKind::AlphaSwitch | TypingBankKind::StabilizedSpace
            ));
        }
    }

    #[test]
    fn music_box_and_chord_flow_modes_use_true_chromatic_slots_and_2s_idle_reset() {
        let mut mb_cfg = AudioSettings {
            typing_tone_mode: TypingToneMode::MusicBox,
            piano_piece: PianoPieceId::CanonInD,
            ..AudioSettings::default()
        };
        let mut tracker = TypingCadenceTracker::new(0x9999);
        let mut t = Instant::now();
        let first = tracker.evaluate_strike(false, 1, &mb_cfg, true, t).unwrap();
        assert_eq!(first.bank, TypingBankKind::MusicBoxChromatic);
        assert_eq!(first.midi_note, 78); // Canon in D opening F#5

        t += Duration::from_millis(90);
        let second = tracker.evaluate_strike(false, 2, &mb_cfg, true, t).unwrap();
        assert_eq!(second.midi_note, 76); // E5

        // Pause 2.2s (>= 2.0s) -> MusicBox also resets cleanly to opening F#5 (78)
        t += Duration::from_millis(2200);
        let reset_hit = tracker.evaluate_strike(false, 3, &mb_cfg, true, t).unwrap();
        assert_eq!(reset_hit.midi_note, 78);
        assert!(reset_hit.restarted_from_miss);

        mb_cfg.typing_tone_mode = TypingToneMode::ChordFlow;
        t += Duration::from_millis(180);
        let cf = tracker.evaluate_strike(false, 4, &mb_cfg, true, t).unwrap();
        assert_eq!(cf.bank, TypingBankKind::MusicBoxChromatic);
        let sec = cf
            .secondary
            .expect("ChordFlow must include 30% pebble tactile layer");
        assert_eq!(sec.bank, TypingBankKind::AlphaSwitch);
        assert!((0.15..=0.45).contains(&sec.gain_scale));
    }

    #[test]
    fn zero_adjacent_variant_repeats_and_no_staircase_over_1000_strokes() {
        let mut tracker = TypingCadenceTracker::new(0x1234_5678_9ABC_DEF0);
        let cfg = AudioSettings::default();
        let mut t = Instant::now();

        let mut prev_alpha: Option<usize> = None;
        let mut prev_space: Option<usize> = None;
        let mut rates = Vec::with_capacity(1000);
        let mut space_hits = 0usize;

        for seq in 1..=1000 {
            let step_ms = 115 + ((seq * 37) % 120);
            t += Duration::from_millis(step_ms);
            let art = tracker
                .evaluate_strike(false, seq, &cfg, true, t)
                .expect("irregular human typing should emit");
            assert!(!art.is_repeat_burst);
            rates.push(art.rate);

            match art.bank {
                TypingBankKind::AlphaSwitch => {
                    assert!(art.variant_idx < ALPHA_VARIANT_COUNT);
                    if let Some(prev) = prev_alpha {
                        assert_ne!(art.variant_idx, prev);
                    }
                    prev_alpha = Some(art.variant_idx);
                }
                TypingBankKind::StabilizedSpace => {
                    space_hits += 1;
                    assert!(art.variant_idx < SPACE_VARIANT_COUNT);
                    if let Some(prev) = prev_space {
                        assert_ne!(art.variant_idx, prev);
                    }
                    prev_space = Some(art.variant_idx);
                }
                _ => unreachable!(),
            }
        }

        assert!((110..=210).contains(&space_hits), "space_hits={space_hits}");

        let mean = rates.iter().copied().sum::<f32>() / rates.len() as f32;
        let var: f32 = rates.iter().map(|r| (r - mean).powi(2)).sum();
        let cov9: f32 = rates
            .iter()
            .zip(rates.iter().skip(9))
            .map(|(a, b)| (a - mean) * (b - mean))
            .sum();
        let corr9 = (cov9 / var.max(1e-9)).abs();
        assert!(corr9 < 0.12, "lag-9 pitch correlation too high: {corr9}");
    }

    #[test]
    fn kpm_rhythm_mapping_ducks_fast_typing_and_suppresses_held_key_repeat() {
        let cfg = AudioSettings::default();
        let mut slow = TypingCadenceTracker::new(42);
        let mut fast = TypingCadenceTracker::new(42);
        let mut t_slow = Instant::now();
        let mut t_fast = t_slow;

        let mut slow_gains = Vec::new();
        let mut fast_gains = Vec::new();
        for seq in 1..=30 {
            t_slow += Duration::from_millis(820);
            t_fast += Duration::from_millis(160 + (seq % 4) * 18);
            if let Some(a) = slow.evaluate_strike(false, seq, &cfg, true, t_slow) {
                slow_gains.push(a.gain_scale);
            }
            if let Some(a) = fast.evaluate_strike(false, seq, &cfg, true, t_fast) {
                fast_gains.push(a.gain_scale);
            }
        }
        let avg_slow = slow_gains.iter().skip(8).sum::<f32>() / (slow_gains.len() - 8) as f32;
        let avg_fast = fast_gains.iter().skip(8).sum::<f32>() / (fast_gains.len() - 8) as f32;
        assert!(avg_fast < avg_slow * 0.96);

        let mut hold = TypingCadenceTracker::new(99);
        let mut th = Instant::now();
        let mut emitted = Vec::new();
        for seq in 1..=12 {
            th += Duration::from_millis(44);
            if let Some(art) = hold.evaluate_strike(false, seq, &cfg, true, th) {
                emitted.push(art);
            }
        }
        assert!(emitted.len() < 10);
        let last = emitted.last().copied().unwrap();
        assert!(last.is_repeat_burst);
        assert!(last.gain_scale < 0.56);
    }

    #[test]
    fn stream_output_tracker_adapts_stride_when_explicitly_enabled() {
        let cfg = AudioSettings {
            stream_sound_enabled: true,
            ..AudioSettings::default()
        };
        let mut st = StreamOutputTracker::new(0xABCD_1234);
        let mut now = Instant::now();

        let mut pebble_indices = Vec::new();
        let mut chimes = Vec::new();
        for seq in 1..=40 {
            now += Duration::from_millis(28);
            let is_clause = seq % 10 == 0;
            if let Some(art) = st.evaluate_chunk(2, is_clause, seq, &cfg, now) {
                match art.bank {
                    TypingBankKind::AlphaSwitch => pebble_indices.push(art.variant_idx),
                    TypingBankKind::StreamPentatonicChime => chimes.push(art.variant_idx),
                    _ => unreachable!(),
                }
            }
        }

        assert!((6..=22).contains(&(pebble_indices.len() + chimes.len())));
        assert!(chimes.len() >= 2);
    }

    #[test]
    fn embedded_wav_headers_and_switch_pcm_envelopes_pass_acoustic_gates() {
        let all_samples: &[(&str, &[u8], bool)] = &[
            ("key_tap_1", KEY_TAP_1, true),
            ("key_tap_2", KEY_TAP_2, true),
            ("key_tap_3", KEY_TAP_3, true),
            ("key_tap_4", KEY_TAP_4, true),
            ("key_tap_5", KEY_TAP_5, true),
            ("key_tap_6", KEY_TAP_6, true),
            ("key_space_1", KEY_SPACE_1, true),
            ("key_space_2", KEY_SPACE_2, true),
            ("stream_chime_1", STREAM_CHIME_1, true),
            ("stream_chime_2", STREAM_CHIME_2, true),
            ("stream_chime_3", STREAM_CHIME_3, true),
            ("stream_chime_4", STREAM_CHIME_4, true),
            ("stream_chime_5", STREAM_CHIME_5, true),
            ("music_anchor_c4", MUSIC_ANCHOR_C4, false),
            ("music_anchor_g4", MUSIC_ANCHOR_G4, false),
            ("music_anchor_c5", MUSIC_ANCHOR_C5, false),
            ("music_anchor_g5", MUSIC_ANCHOR_G5, false),
            ("piano_anchor_c3", PIANO_ANCHOR_C3, true),
            ("piano_anchor_g3", PIANO_ANCHOR_G3, true),
            ("piano_anchor_d4", PIANO_ANCHOR_D4, true),
            ("piano_anchor_a4", PIANO_ANCHOR_A4, true),
            ("piano_anchor_e5", PIANO_ANCHOR_E5, true),
            ("piano_anchor_b5", PIANO_ANCHOR_B5, true),
            ("pen_scribble_1", PEN_SCRIBBLE_1, false),
            ("pen_scribble_2", PEN_SCRIBBLE_2, false),
            ("pen_scribble_3", PEN_SCRIBBLE_3, false),
            ("pet_pat", PET_PAT_WAV, false),
            ("pet_lift", PET_LIFT_WAV, true),
            ("pet_land", PET_LAND_WAV, true),
            ("pet_poke", PET_POKE_WAV, true),
            ("pet_tail", PET_TAIL_WAV, true),
            ("pet_dizzy", PET_DIZZY_WAV, true),
            ("pet_combo", PET_COMBO_WAV, true),
            ("bubble_pop", BUBBLE_POP_WAV, true),
            ("panel_open", PANEL_OPEN_WAV, false),
            ("ui_done", UI_DONE_WAV, false),
            ("ui_copy", UI_COPY_WAV, false),
        ];

        let total_bytes: usize = all_samples.iter().map(|(_, b, _)| b.len()).sum();
        assert!(
            total_bytes < 420 * 1024,
            "embedded SFX total size {} bytes exceeds 420 KB cap",
            total_bytes
        );

        for &(name, sample, check_zero_click) in all_samples {
            let (sr, pcm) = decode_pcm16_wav(sample);
            assert_eq!(sr, 44_100, "{name} sample rate");
            assert!(!pcm.is_empty());

            if check_zero_click {
                let dc = (pcm.iter().copied().sum::<f32>() / pcm.len() as f32).abs();
                assert!(dc < 0.0008, "{name} DC offset too high: {dc}");
                assert!(pcm[0].abs() <= 0.001, "{name} onset click risk");
                for &tail in pcm.iter().rev().take(6) {
                    assert!(tail.abs() <= 0.002, "{name} tail truncation click risk: {tail}");
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_avfoundation_voice_pool_preloads_all_chromatic_and_switch_wavs() {
        let bank = macos_av::NativeBank::new();
        // 6*3(18) + 2*2(4) + 5*2(10) + 30*2(60) + 49*3(147) + 3*2(6) + 11*2(22) = 267 voices
        assert_eq!(bank.total_voices(), 267);
    }
}
