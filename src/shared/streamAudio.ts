/**
 * Scheme A Streaming Pebble + Pentatonic Clause Audio Scheduler.
 * - Pure `StreamCadenceController` implements S1–S4 speed-adaptive character decimation,
 *   clause/newline pentatonic ascending ladder (C5-D5-E5-G5-A5), timing jitter, and S4 bulk guard.
 * - `webStreamAudio` provides 100% attribution-free Web Audio API modal pebble + pentatonic
 *   synthesis for Web Workbench preview (while macOS Tauri uses native Rust AVAudioPlayer).
 */
import { findRepertoirePiece, REPERTOIRE_PIECES } from './repertoireCatalog.ts';
import type { AudioSettings, PianoPieceId } from './types.ts';

function isTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as unknown as Record<string, unknown>).__TAURI_INTERNALS__)
  );
}

export type StreamVelocityLayer = 'soft' | 'medium' | 'accent';

export interface StreamAudioEvent {
  kind: 'pebble' | 'pentatonic_chime';
  variantIndex: number; // 0..5 for pebble, 0..4 for pentatonic C5-D5-E5-G5-A5
  velocity: StreamVelocityLayer;
  rate: number;         // playback rate with ±cents micro-jitter
  gainScale: number;    // relative amplitude multiplier
  delaySec: number;     // lookahead offset (e.g. 0.052s for S4 2-note flourish)
  estimatedCps: number;
}

const CLAUSE_BREAK_RE = /[\n。！？；：.!?;:]/;
const PENTATONIC_HZ = [523.25, 587.33, 659.25, 783.99, 880.0]; // C5, D5, E5, G5, A5

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class StreamCadenceController {
  private charBucket = 0;
  private windowChars = 0;
  private windowStartMs = -1;
  private ewmaCps = 14.0;
  private lastEmitMs = -1000;
  private lastChimeMs = -1000;
  private lastPebbleIdx = -1;
  private secondLastPebbleIdx = -1;
  private phraseStep = 0;
  private strokeToggle = false;
  private rng: () => number;

  constructor(seed = 0x5e4a2026) {
    this.rng = mulberry32(seed);
  }

  reset(): void {
    this.charBucket = 0;
    this.windowChars = 0;
    this.windowStartMs = -1;
    this.ewmaCps = 14.0;
    this.lastEmitMs = -1000;
    this.lastChimeMs = -1000;
    this.phraseStep = 0;
  }

  evaluateChunk(delta: string, nowMs: number): StreamAudioEvent[] {
    if (!delta) return [];
    const charCount = Array.from(delta).length;
    if (charCount === 0) return [];

    // S4 Bulk Burst Guard (>= 42 chars in one frame, e.g. paste or Deep Protocol tail):
    // Never queue dozens of delayed clicks; emit at most a crisp 2-note pebble-chime roll.
    if (charCount >= 42) {
      if (nowMs - this.lastEmitMs < 45) return [];
      this.lastEmitMs = nowMs;
      this.lastChimeMs = nowMs;
      this.charBucket = 0;
      const pIdx = this.pickPebbleIndex();
      const cIdx = this.phraseStep % 5;
      this.phraseStep = (this.phraseStep + 1) % 5;
      return [
        {
          kind: 'pebble',
          variantIndex: pIdx,
          velocity: 'medium',
          rate: this.jitterRate(32),
          gainScale: 0.84,
          delaySec: 0,
          estimatedCps: Math.round(this.ewmaCps),
        },
        {
          kind: 'pentatonic_chime',
          variantIndex: cIdx,
          velocity: 'accent',
          rate: this.jitterRate(16),
          gainScale: 0.94,
          delaySec: 0.052,
          estimatedCps: Math.round(this.ewmaCps),
        },
      ];
    }

    // Update 250ms sliding throughput window (chars/sec)
    if (this.windowStartMs < 0) {
      this.windowStartMs = nowMs;
      this.windowChars = charCount;
    } else {
      this.windowChars += charCount;
      const elapsedMs = nowMs - this.windowStartMs;
      if (elapsedMs >= 250) {
        const instCps = Math.min(180, (this.windowChars * 1000) / Math.max(80, elapsedMs));
        this.ewmaCps = 0.42 * instCps + 0.58 * this.ewmaCps;
        this.windowChars = 0;
        this.windowStartMs = nowMs;
      }
    }

    this.charBucket += charCount;
    const hasClauseBreak = CLAUSE_BREAK_RE.test(delta);

    // Speed-to-behavior mapping (S1 Slow / S2 Medium / S3 Fast)
    const stride = this.ewmaCps <= 8.5 ? 1 : this.ewmaCps <= 28.0 ? 3 : 6;
    const baseGateMs = this.ewmaCps <= 8.5 ? 82 : this.ewmaCps <= 28.0 ? 58 : 44;
    const gateJitterMs = (this.rng() * 2 - 1) * 5.5;

    if (this.charBucket < stride && !hasClauseBreak) {
      return [];
    }
    if (nowMs - this.lastEmitMs < baseGateMs + gateJitterMs) {
      return [];
    }

    this.charBucket = 0;
    this.lastEmitMs = nowMs;

    const canChime = hasClauseBreak && nowMs - this.lastChimeMs >= 165;
    if (canChime) {
      this.lastChimeMs = nowMs;
      const cIdx = this.phraseStep % 5;
      this.phraseStep = (this.phraseStep + 1) % 5;
      return [
        {
          kind: 'pentatonic_chime',
          variantIndex: cIdx,
          velocity: 'accent',
          rate: this.jitterRate(18),
          gainScale: this.ewmaCps > 28 ? 0.88 : 0.98,
          delaySec: 0.006,
          estimatedCps: Math.round(this.ewmaCps),
        },
      ];
    }

    this.strokeToggle = !this.strokeToggle;
    const velocity: StreamVelocityLayer =
      this.ewmaCps > 28.0
        ? 'soft'
        : this.ewmaCps <= 8.5
          ? 'medium'
          : this.strokeToggle
            ? 'medium'
            : 'soft';

    const velGain = velocity === 'soft' ? 0.66 : 0.88;
    const speedDuck = this.ewmaCps > 28.0 ? 0.81 : 1.0; // -1.8 dB high-speed ducking
    const microVel = 0.91 + this.rng() * 0.18;

    return [
      {
        kind: 'pebble',
        variantIndex: this.pickPebbleIndex(),
        velocity,
        rate: this.jitterRate(38),
        gainScale: Math.min(1.1, velGain * speedDuck * microVel),
        delaySec: 0.006,
        estimatedCps: Math.round(this.ewmaCps),
      },
    ];
  }

  private pickPebbleIndex(): number {
    const count = 6;
    let idx = Math.floor(this.rng() * count);
    while (idx === this.lastPebbleIdx || idx === this.secondLastPebbleIdx) {
      idx = (idx + 1) % count;
    }
    this.secondLastPebbleIdx = this.lastPebbleIdx;
    this.lastPebbleIdx = idx;
    return idx;
  }

  private jitterRate(maxCents: number): number {
    const cents = (this.rng() * 2 - 1) * maxCents;
    return Math.pow(2, cents / 1200);
  }
}

function biquadOffline(
  samples: Float32Array,
  sr: number,
  type: 'bandpass' | 'highpass' | 'lowpass',
  freq: number,
  q: number
): Float32Array {
  const f = Math.max(20, Math.min(freq, sr * 0.45));
  const w0 = (2 * Math.PI * f) / sr;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let b0 = 0,
    b1 = 0,
    b2 = 0;
  if (type === 'bandpass') {
    b0 = alpha;
    b2 = -alpha;
  } else if (type === 'highpass') {
    b0 = (1 + cos) / 2;
    b1 = -(1 + cos);
    b2 = (1 + cos) / 2;
  } else {
    b0 = (1 - cos) / 2;
    b1 = 1 - cos;
    b2 = (1 - cos) / 2;
  }
  const a0 = 1 + alpha,
    a1 = -2 * cos,
    a2 = 1 - alpha;
  const out = new Float32Array(samples.length);
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = (b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

function bakeHomologousBuffer(
  ctx: AudioContext,
  seed: number,
  rowPitch: number,
  pentatonicHz?: number
): AudioBuffer {
  const sr = ctx.sampleRate;
  const dur = pentatonicHz ? 0.042 : 0.036;
  const n = Math.floor(sr * dur);
  const rng = mulberry32(seed);
  const exc = new Float32Array(n);
  const malletLen = Math.max(5, Math.floor(sr * 0.00054));

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const mallet = i < malletLen ? Math.sin((Math.PI * i) / malletLen) * 0.85 : 0;
    const env = Math.min(1, t / 0.00048) * Math.exp(-t / 0.0019);
    exc[i] = mallet + (rng() * 2 - 1) * env;
  }

  const mCase = biquadOffline(exc, sr, 'bandpass', 268 * rowPitch, 2.4);
  const mCap = biquadOffline(exc, sr, 'bandpass', 1080 * rowPitch, 4.1);
  const mPlate = biquadOffline(exc, sr, 'bandpass', 1980 * rowPitch, 3.8);
  const mStem = biquadOffline(exc, sr, 'bandpass', 3880 * rowPitch, 3.1);
  const mEdge = biquadOffline(exc, sr, 'bandpass', 5650, 2.3);
  const mNote = pentatonicHz
    ? biquadOffline(exc, sr, 'bandpass', pentatonicHz, 13.5)
    : null;

  const mixed = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let v =
      mCase[i] * 0.76 * Math.exp(-t / 0.0066) +
      mCap[i] * 1.62 * Math.exp(-t / 0.0064) +
      mPlate[i] * 1.58 * Math.exp(-t / 0.0048) +
      mStem[i] * 1.85 * Math.exp(-t / 0.0030) +
      mEdge[i] * 1.00 * Math.exp(-t / 0.0015);
    if (mNote) {
      v += mNote[i] * 1.25 * Math.exp(-t / 0.0155);
    }
    mixed[i] = Math.tanh(v * 1.32);
  }

  let clean = biquadOffline(mixed, sr, 'highpass', 155, 0.707);
  clean = biquadOffline(clean, sr, 'lowpass', 9200, 0.82);

  let peak = 1e-6;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(clean[i]));
  const fadeOut = Math.floor(sr * 0.005);
  const buf = ctx.createBuffer(1, n, sr);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < n; i++) {
    const tail = i >= n - fadeOut ? (n - 1 - i) / fadeOut : 1;
    ch[i] = (clean[i] / peak) * 0.68 * tail;
  }
  ch[0] = 0;
  ch[n - 1] = 0;
  return buf;
}

class WebPreviewStreamPlayer {
  private ctx: AudioContext | null = null;
  private pebbles: AudioBuffer[] = [];
  private chimes: AudioBuffer[] = [];
  private activeVoices: Array<{
    src: AudioBufferSourceNode;
    gain: GainNode;
    startedAt: number;
  }> = [];
  private cadence = new StreamCadenceController();

  async unlockAndWarmup(): Promise<void> {
    if (isTauriRuntime() || typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }
    if (this.pebbles.length === 0 && this.ctx) {
      const pitches = [0.962, 0.984, 1.0, 1.018, 1.034, 1.05];
      this.pebbles = pitches.map((p, i) =>
        bakeHomologousBuffer(this.ctx!, 0x51a101 + i * 257, p)
      );
      this.chimes = PENTATONIC_HZ.map((hz, i) =>
        bakeHomologousBuffer(this.ctx!, 0x91c501 + i * 513, 1.0, hz)
      );
    }
    this.cadence.reset();
  }

  onStreamDelta(delta: string, audio: AudioSettings): void {
    // Optimization streaming continuous SFX is strictly disabled unless explicitly enabled
    if (
      isTauriRuntime() ||
      !audio.enabled ||
      !audio.streamSoundEnabled ||
      audio.interactionVolume <= 0.001
    ) {
      return;
    }
    if (!this.ctx || this.ctx.state !== 'running' || this.pebbles.length === 0) {
      return;
    }
    const events = this.cadence.evaluateChunk(delta, performance.now());
    for (const ev of events) {
      this.playEvent(ev, audio.interactionVolume);
    }
  }

  onStreamEnd(): void {
    this.cadence.reset();
  }

  async previewToneMode(
    mode: 'pebble' | 'piano' | 'music_box' | 'chord_flow',
    volume = 0.58,
    pianoPiece: PianoPieceId = 'fur_elise'
  ): Promise<void> {
    if (isTauriRuntime() || typeof window === 'undefined') return;
    await this.unlockAndWarmup();
    if (!this.ctx || this.ctx.state !== 'running' || this.pebbles.length === 0) {
      return;
    }
    const ctx = this.ctx;
    const baseGain = Math.min(0.45, Math.max(0.08, volume * 0.48));
    if (mode === 'pebble') {
      for (let i = 0; i < 4; i++) {
        this.playEvent(
          {
            kind: 'pebble',
            variantIndex: i * 2,
            velocity: 'medium',
            rate: 0.985 + i * 0.012,
            gainScale: 0.95,
            delaySec: i * 0.088,
            estimatedCps: 12,
          },
          volume
        );
      }
      return;
    }

    const pieceMeta = findRepertoirePiece(pianoPiece) ?? REPERTOIRE_PIECES[0];
    if (mode === 'piano') {
      const notes = pieceMeta.previewMidi;
      for (let i = 0; i < notes.length; i++) {
        const hz = 440 * Math.pow(2, (notes[i] - 69) / 12);
        const t0 = ctx.currentTime + i * 0.115;
        const fund = ctx.createOscillator();
        const oct = ctx.createOscillator();
        const fifth = ctx.createOscillator();
        const env = ctx.createGain();
        const octGain = ctx.createGain();
        const fifthGain = ctx.createGain();

        fund.type = 'triangle';
        fund.frequency.setValueAtTime(hz, t0);
        oct.type = 'sine';
        oct.frequency.setValueAtTime(hz * 2.0006, t0);
        fifth.type = 'sine';
        fifth.frequency.setValueAtTime(hz * 3.0018, t0);

        octGain.gain.setValueAtTime(0.32, t0);
        octGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.16);
        fifthGain.gain.setValueAtTime(0.14, t0);
        fifthGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.11);

        env.gain.setValueAtTime(0.0001, t0);
        env.gain.linearRampToValueAtTime(baseGain * 1.05, t0 + 0.0022);
        env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.24);

        fund.connect(env);
        oct.connect(octGain).connect(env);
        fifth.connect(fifthGain).connect(env);
        env.connect(ctx.destination);

        fund.start(t0);
        oct.start(t0);
        fifth.start(t0);
        fund.stop(t0 + 0.25);
        oct.stop(t0 + 0.18);
        fifth.stop(t0 + 0.13);
      }
      return;
    }

    const freqs =
      mode === 'music_box'
        ? pieceMeta.previewMidi.map((m) => {
            const folded = m < 60 ? m + 12 : m;
            return 440 * Math.pow(2, (folded - 69) / 12);
          })
        : [349.23, 440.0, 523.25, 659.25];
    for (let i = 0; i < freqs.length; i++) {
      const t0 = ctx.currentTime + i * 0.092;
      const osc = ctx.createOscillator();
      const overtone = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqs[i], t0);
      overtone.type = 'sine';
      overtone.frequency.setValueAtTime(freqs[i] * 6.22, t0);
      const tineGain = ctx.createGain();
      tineGain.gain.setValueAtTime(0.11, t0);
      tineGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.025);

      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(baseGain, t0 + 0.002);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.19);

      osc.connect(env);
      overtone.connect(tineGain).connect(env);
      env.connect(ctx.destination);
      osc.start(t0);
      overtone.start(t0);
      osc.stop(t0 + 0.2);
      overtone.stop(t0 + 0.035);

      if (mode === 'chord_flow') {
        this.playEvent(
          {
            kind: 'pebble',
            variantIndex: i * 2,
            velocity: 'soft',
            rate: 1.0,
            gainScale: 0.32,
            delaySec: i * 0.092,
            estimatedCps: 12,
          },
          volume
        );
      }
    }
  }

  private playEvent(ev: StreamAudioEvent, interactionVol: number): void {
    const ctx = this.ctx!;
    const t0 = ctx.currentTime + ev.delaySec;

    // 4-voice polyphony limit with 6ms click-free soft release stealing
    this.activeVoices = this.activeVoices.filter(
      (v) => ctx.currentTime - v.startedAt < 0.06
    );
    if (this.activeVoices.length >= 4) {
      const oldest = this.activeVoices.shift()!;
      oldest.gain.gain.cancelScheduledValues(ctx.currentTime);
      oldest.gain.gain.setValueAtTime(oldest.gain.gain.value, ctx.currentTime);
      oldest.gain.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.006);
      oldest.src.stop(ctx.currentTime + 0.007);
    }

    const buf =
      ev.kind === 'pentatonic_chime'
        ? this.chimes[ev.variantIndex % this.chimes.length]
        : this.pebbles[ev.variantIndex % this.pebbles.length];
    if (!buf) return;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(ev.rate, t0);

    const gain = ctx.createGain();
    const targetVol = Math.min(0.82, interactionVol * 0.56 * ev.gainScale);
    gain.gain.setValueAtTime(targetVol, t0);

    src.connect(gain).connect(ctx.destination);
    src.start(t0);
    this.activeVoices.push({ src, gain, startedAt: t0 });
  }
}

export const webStreamAudio = new WebPreviewStreamPlayer();
