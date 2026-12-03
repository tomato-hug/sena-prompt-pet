#!/usr/bin/env node
/**
 * Deterministic acoustic micro-SFX baker for SenaPromptPet (100% original procedural synthesis, CC0/zero-attribution).
 *
 * Active default profile: 'clacky' (清脆利落石子音 / Long-Pole Pebble)
 * Also supports:
 *   --profile=thocky | balanced | clacky
 *   --export-presets    Export side-by-side preview folders under presets/
 *   --audition=compare  Play Thocky vs Clacky A/B comparison via macOS afplay
 *   --audition=stream   Play a simulated streaming token output + pentatonic clause cadence
 *
 * Generated 44.1 kHz, 16-bit mono PCM WAVs in src-tauri/assets/sfx/ (< 120 KB total):
 *   - key_tap_1..6.wav: 6 row-sculpted pebble/switch profiles
 *   - key_space_1..2.wav: 2 deeper stabilized pebble/spacebar profiles
 *   - stream_chime_1..5.wav: 5 C-major pentatonic (C5-D5-E5-G5-A5) jade-pebble clause accents
 *   - pen_scribble_1..3.wav: Soft nib-on-paper strokes for wall-peeking notebook
 *   - pet_pat.wav, panel_open.wav, ui_done.wav, ui_copy.wav: UI & pet interaction cues
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../src-tauri/assets/sfx');
const SR = 44100;

export const SWITCH_PROFILES = {
  // 清脆利落「石子音」（当前默认激活）：加长轴心提前触底 + FR4/铝定高密度脆响
  clacky: {
    label: '清脆利落石子音 (Clacky / Long-Pole Pebble)',
    alphaDur: 0.036,
    spaceDur: 0.044,
    malletMs: { alpha: 0.52, space: 0.72 },
    velvetDecayMs: { alpha: 1.85, space: 2.5 },
    upDelayMs: { alpha: 17.5, space: 20.5 },
    upGain: 0.28,
    modes: {
      caseFreq: { alpha: 268, space: 208 },
      caseQ: 2.4,
      caseGain: { alpha: 0.76, space: 1.18 },
      caseDecayMs: { alpha: 6.6, space: 9.2 },

      capFreq: { alpha: 1080, space: 710 },
      capQ: 4.1,
      capGain: { alpha: 1.65, space: 1.90 },
      capDecayMs: { alpha: 6.4, space: 8.6 },

      plateFreq: { alpha: 1980, space: 1560 },
      plateQ: 3.8,
      plateGain: 1.62,
      plateDecayMs: 4.8,

      stemFreq: { alpha: 3880, space: 3260 },
      stemQ: 3.1,
      stemGain: 1.88,
      stemDecayMs: 3.0,

      edgeFreq: { alpha: 5680, space: 4950 },
      edgeQ: 2.3,
      edgeGain: 1.04,
      edgeDecayMs: 1.5,
    },
    drive: 1.32,
    highpassHz: 155,
    lowpassHz: 9200,
    onsetRms: { alpha: 0.182, space: 0.202 },
    peak: { alpha: 0.68, space: 0.72 },
  },

  // 均衡原厂厚润轴
  balanced: {
    label: '均衡厚润机械轴 (Balanced Creamy PBT)',
    alphaDur: 0.041,
    spaceDur: 0.050,
    malletMs: { alpha: 0.85, space: 1.10 },
    velvetDecayMs: { alpha: 2.5, space: 3.4 },
    upDelayMs: { alpha: 20.5, space: 24.0 },
    upGain: 0.24,
    modes: {
      caseFreq: { alpha: 222, space: 176 },
      caseQ: 2.7,
      caseGain: { alpha: 1.12, space: 1.55 },
      caseDecayMs: { alpha: 9.5, space: 12.5 },

      capFreq: { alpha: 865, space: 545 },
      capQ: 4.3,
      capGain: { alpha: 1.92, space: 2.15 },
      capDecayMs: { alpha: 8.5, space: 11.0 },

      plateFreq: { alpha: 1540, space: 1240 },
      plateQ: 3.6,
      plateGain: 1.28,
      plateDecayMs: 6.2,

      stemFreq: { alpha: 3320, space: 2780 },
      stemQ: 2.8,
      stemGain: 1.48,
      stemDecayMs: 3.6,

      edgeFreq: { alpha: 4780, space: 4250 },
      edgeQ: 2.1,
      edgeGain: 0.72,
      edgeDecayMs: 1.8,
    },
    drive: 1.55,
    highpassHz: 120,
    lowpassHz: 7400,
    onsetRms: { alpha: 0.195, space: 0.215 },
    peak: { alpha: 0.67, space: 0.71 },
  },

  // 闷润厚重「麻将音」
  thocky: {
    label: '闷润厚重麻将音 (Thocky / PE-Foam Mahjong)',
    alphaDur: 0.045,
    spaceDur: 0.054,
    malletMs: { alpha: 1.22, space: 1.48 },
    velvetDecayMs: { alpha: 3.1, space: 4.0 },
    upDelayMs: { alpha: 22.5, space: 26.0 },
    upGain: 0.18,
    modes: {
      caseFreq: { alpha: 178, space: 146 },
      caseQ: 2.9,
      caseGain: { alpha: 1.62, space: 1.95 },
      caseDecayMs: { alpha: 12.2, space: 15.0 },

      capFreq: { alpha: 625, space: 455 },
      capQ: 4.8,
      capGain: { alpha: 2.45, space: 2.65 },
      capDecayMs: { alpha: 10.2, space: 12.8 },

      plateFreq: { alpha: 1120, space: 920 },
      plateQ: 3.9,
      plateGain: 1.42,
      plateDecayMs: 7.0,

      stemFreq: { alpha: 2380, space: 2050 },
      stemQ: 2.7,
      stemGain: 0.92,
      stemDecayMs: 3.0,

      edgeFreq: { alpha: 3680, space: 3320 },
      edgeQ: 2.0,
      edgeGain: 0.34,
      edgeDecayMs: 1.4,
    },
    drive: 1.82,
    highpassHz: 96,
    lowpassHz: 4950,
    onsetRms: { alpha: 0.205, space: 0.225 },
    peak: { alpha: 0.67, space: 0.71 },
  },
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function biquadFilter(samples, type, freq, q) {
  const clampedFreq = Math.max(20, Math.min(freq, SR * 0.46));
  const w0 = (2 * Math.PI * clampedFreq) / SR;
  const cosw0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  if (type === 'bandpass') {
    b0 = alpha;
    b1 = 0;
    b2 = -alpha;
  } else if (type === 'highpass') {
    b0 = (1 + cosw0) / 2;
    b1 = -(1 + cosw0);
    b2 = (1 + cosw0) / 2;
  } else if (type === 'lowpass') {
    b0 = (1 - cosw0) / 2;
    b1 = 1 - cosw0;
    b2 = (1 - cosw0) / 2;
  } else {
    throw new Error(`Unsupported filter type: ${type}`);
  }

  const a0 = 1 + alpha;
  const a1 = -2 * cosw0;
  const a2 = 1 - alpha;

  const out = new Float32Array(samples.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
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

function finalizeEnvelopeAndNormalize(
  samples,
  { targetOnsetRms = null, targetPeak = 0.68 } = {}
) {
  const n = samples.length;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += samples[i];
  const mean = sum / n;

  const out = new Float32Array(n);
  const fadeInSamples = Math.min(20, Math.floor(SR * 0.00042)); // 0.42 ms click-free onset
  const fadeOutSamples = Math.floor(SR * 0.0055); // 5.5 ms smooth zero-crossing tail

  for (let i = 0; i < n; i++) {
    let gain = 1.0;
    if (i < fadeInSamples) {
      gain *= 0.5 * (1 - Math.cos((Math.PI * i) / fadeInSamples));
    }
    if (i >= n - fadeOutSamples) {
      const rem = n - 1 - i;
      gain *= 0.5 * (1 - Math.cos((Math.PI * rem) / fadeOutSamples));
    }
    out[i] = (samples[i] - mean) * gain;
  }

  if (targetOnsetRms !== null) {
    const n12 = Math.min(n, Math.floor(SR * 0.012));
    let sq = 0;
    for (let i = 0; i < n12; i++) sq += out[i] * out[i];
    const rms12 = Math.sqrt(sq / Math.max(1, n12));
    if (rms12 > 1e-6) {
      const rmsGain = targetOnsetRms / rms12;
      for (let i = 0; i < n; i++) {
        const driven = out[i] * rmsGain;
        out[i] = targetPeak * Math.tanh(driven / targetPeak);
      }
    }
  }

  let postSum = 0;
  for (let i = 0; i < n; i++) postSum += out[i];
  const postMean = postSum / n;

  let peak = 1e-7;
  for (let i = 0; i < n; i++) {
    out[i] -= postMean;
    const abs = Math.abs(out[i]);
    if (abs > peak) peak = abs;
  }

  const scale = targetPeak / peak;
  for (let i = 0; i < n; i++) {
    out[i] *= scale;
  }
  for (let i = 0; i < 6; i++) {
    const w = i / 6;
    out[i] *= w;
    out[n - 1 - i] *= w;
  }
  out[0] = 0;
  out[n - 1] = 0;
  return out;
}

function writeWavTo(targetDir, filename, samples) {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-0.98, Math.min(0.98, samples[i]));
    const pcm = Math.round(clamped * 32767);
    buf.writeInt16LE(pcm, 44 + i * 2);
  }

  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, filename), buf);
}

function synthModalSwitch({
  profile,
  seed,
  rowPitch = 1.0,
  capBrightness = 1.0,
  isStabilized = false,
}) {
  const rng = mulberry32(seed);
  const keyKind = isStabilized ? 'space' : 'alpha';
  const dur = isStabilized ? profile.spaceDur : profile.alphaDur;
  const n = Math.floor(SR * dur);

  const strikeExc = new Float32Array(n);
  const reboundExc = new Float32Array(n);

  const malletLen = Math.max(
    6,
    Math.floor(SR * (profile.malletMs[keyKind] / 1000))
  );
  const velvetTau = profile.velvetDecayMs[keyKind] / 1000;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const mallet =
      i < malletLen ? Math.sin((Math.PI * i) / malletLen) * 0.85 : 0;
    const impactEnv = Math.min(1, t / 0.0005) * Math.exp(-t / velvetTau);
    const noise = (rng() * 2 - 1) * impactEnv;
    strikeExc[i] = mallet + noise;
  }

  const upStartSec = profile.upDelayMs[keyKind] / 1000 + rng() * 0.003;
  const upStart = Math.floor(SR * upStartSec);
  const upMalletLen = Math.max(5, Math.floor(SR * 0.00062));
  for (let i = upStart; i < n; i++) {
    const dt = (i - upStart) / SR;
    const di = i - upStart;
    const upMallet =
      di < upMalletLen ? Math.sin((Math.PI * di) / upMalletLen) * 0.45 : 0;
    const upEnv = Math.min(1, dt / 0.00045) * Math.exp(-dt / 0.0019);
    reboundExc[i] = (upMallet + (rng() * 2 - 1) * upEnv) * profile.upGain;
  }

  const m = profile.modes;
  const fCase = m.caseFreq[keyKind] * rowPitch;
  const fCap = m.capFreq[keyKind] * rowPitch;
  const fPlate = m.plateFreq[keyKind] * rowPitch;
  const fStem = m.stemFreq[keyKind] * rowPitch * capBrightness;
  const fEdge = m.edgeFreq[keyKind] * capBrightness;

  const mCase = biquadFilter(strikeExc, 'bandpass', fCase, m.caseQ);
  const mCap = biquadFilter(strikeExc, 'bandpass', fCap, m.capQ);
  const mPlate = biquadFilter(strikeExc, 'bandpass', fPlate, m.plateQ);
  const mStem = biquadFilter(strikeExc, 'bandpass', fStem, m.stemQ);
  const mEdge = biquadFilter(strikeExc, 'bandpass', fEdge, m.edgeQ);

  const mUpCap = biquadFilter(reboundExc, 'bandpass', fCap * 0.92, 3.2);
  const mUpTop = biquadFilter(reboundExc, 'bandpass', fStem * 0.82, 2.4);

  const tauCase = m.caseDecayMs[keyKind] / 1000;
  const tauCap = m.capDecayMs[keyKind] / 1000;
  const tauPlate = m.plateDecayMs / 1000;
  const tauStem = m.stemDecayMs / 1000;
  const tauEdge = m.edgeDecayMs / 1000;

  const gCase = m.caseGain[keyKind];
  const gCap = m.capGain[keyKind];

  const mixed = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const down =
      mCase[i] * gCase * Math.exp(-t / tauCase) +
      mCap[i] * gCap * Math.exp(-t / tauCap) +
      mPlate[i] * m.plateGain * Math.exp(-t / tauPlate) +
      mStem[i] * m.stemGain * Math.exp(-t / tauStem) +
      mEdge[i] * m.edgeGain * Math.exp(-t / tauEdge);

    const up = mUpCap[i] * 1.15 + mUpTop[i] * 0.92;
    mixed[i] = Math.tanh((down + up) * profile.drive);
  }

  let clean = biquadFilter(mixed, 'highpass', profile.highpassHz, 0.707);
  clean = biquadFilter(clean, 'lowpass', profile.lowpassHz, 0.82);

  return finalizeEnvelopeAndNormalize(clean, {
    targetOnsetRms: profile.onsetRms[keyKind],
    targetPeak: profile.peak[keyKind],
  });
}

/**
 * Scheme A Homologous Pentatonic Pebble-Jade Clause Accent (42 ms):
 * Preserves the exact 'clacky' pebble transient skeleton (1.08 kHz + 1.98 kHz + 3.88 kHz)
 * while coupling a subtle passive marimba/jade bar modal resonator tuned to C-major pentatonic
 * (C5, D5, E5, G5, A5) at 20% body blend so streaming line/clause breaks shimmer organically
 * without sounding electronic or disconnected from the pebble timbre.
 */
function synthPentatonicPebbleChime({ seed, noteHz }) {
  const profile = SWITCH_PROFILES.clacky;
  const rng = mulberry32(seed);
  const dur = 0.042;
  const n = Math.floor(SR * dur);

  const strikeExc = new Float32Array(n);
  const malletLen = Math.max(6, Math.floor(SR * 0.00056));
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const mallet =
      i < malletLen ? Math.sin((Math.PI * i) / malletLen) * 0.86 : 0;
    const impactEnv = Math.min(1, t / 0.00048) * Math.exp(-t / 0.0019);
    strikeExc[i] = mallet + (rng() * 2 - 1) * impactEnv;
  }

  // Pebble transient skeleton
  const mCap = biquadFilter(strikeExc, 'bandpass', 1080, 4.1);
  const mPlate = biquadFilter(strikeExc, 'bandpass', 1980, 3.8);
  const mStem = biquadFilter(strikeExc, 'bandpass', 3880, 3.1);
  const mEdge = biquadFilter(strikeExc, 'bandpass', 5620, 2.3);

  // Coupled rosewood/jade pentatonic resonator (f0 + subtle 3.98x marimba bar overtone)
  const mNote = biquadFilter(strikeExc, 'bandpass', noteHz, 13.5);
  const mBarOvertone = biquadFilter(
    strikeExc,
    'bandpass',
    Math.min(noteHz * 3.98, 4200),
    9.0
  );

  const mixed = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const pebbleSkeleton =
      mCap[i] * 1.45 * Math.exp(-t / 0.0062) +
      mPlate[i] * 1.48 * Math.exp(-t / 0.0046) +
      mStem[i] * 1.75 * Math.exp(-t / 0.0029) +
      mEdge[i] * 0.92 * Math.exp(-t / 0.0015);

    const jadeHarmonic =
      mNote[i] * 1.25 * Math.exp(-t / 0.0155) +
      mBarOvertone[i] * 0.36 * Math.exp(-t / 0.0052);

    mixed[i] = Math.tanh((pebbleSkeleton + jadeHarmonic) * profile.drive);
  }

  let clean = biquadFilter(mixed, 'highpass', 155, 0.707);
  clean = biquadFilter(clean, 'lowpass', 9200, 0.82);

  return finalizeEnvelopeAndNormalize(clean, {
    targetOnsetRms: 0.192,
    targetPeak: 0.69,
  });
}

function synthPenScribble(seed, contourMode) {
  const dur = 0.062;
  const n = Math.floor(SR * dur);
  const rng = mulberry32(seed);
  const noise = new Float32Array(n);
  for (let i = 0; i < n; i++) noise[i] = rng() * 2 - 1;

  const paperGrain = biquadFilter(
    noise,
    'bandpass',
    1520 + contourMode * 140,
    1.75
  );
  const nibVelvet = biquadFilter(
    noise,
    'bandpass',
    3250 + contourMode * 210,
    2.9
  );

  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const u = t / dur;
    let strokeEnv = Math.pow(Math.sin(Math.PI * u), 1.25);
    if (contourMode === 1) {
      strokeEnv *= 0.62 + 0.38 * Math.sin(u * Math.PI * 3);
    } else if (contourMode === 2) {
      strokeEnv *= Math.exp(-u * 1.15) * 1.35;
    }
    const nibTouch = Math.exp(-t / 0.0035) * 0.18;
    out[i] =
      (paperGrain[i] * 0.68 + nibVelvet[i] * 0.52) *
      (strokeEnv * 0.56 + nibTouch);
  }
  return finalizeEnvelopeAndNormalize(out, { targetPeak: 0.52 });
}

function synthPetPat() {
  const dur = 0.24;
  const n = Math.floor(SR * dur);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const attack = Math.min(1, t / 0.008);
    const purrMod = 0.86 + 0.14 * Math.sin(2 * Math.PI * 24.5 * t);
    const n1 = Math.sin(2 * Math.PI * 698.46 * t) * Math.exp(-t / 0.095) * 0.36;
    const n2 =
      t >= 0.038
        ? Math.sin(2 * Math.PI * 1046.5 * (t - 0.038)) *
          Math.exp(-(t - 0.038) / 0.105) *
          0.34
        : 0;
    const shimmer =
      t >= 0.065
        ? Math.sin(2 * Math.PI * 1567.98 * (t - 0.065)) *
          Math.exp(-(t - 0.065) / 0.075) *
          0.18
        : 0;
    const fade = t > dur - 0.015 ? (dur - t) / 0.015 : 1;
    out[i] = (n1 + n2 + shimmer) * attack * purrMod * fade;
  }
  return out;
}

function synthPetLift() {
  const rng = mulberry32(0x71f701);
  const dur = 0.13;
  const n = Math.floor(SR * dur);
  const noise = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    noise[i] = (rng() * 2 - 1) * Math.sin((Math.PI * t) / dur) * 0.25;
  }
  const cloth = biquadFilter(noise, 'bandpass', 1850, 1.8);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const u = Math.min(1, t / 0.095);
    const f = 493.88 + 290.11 * Math.pow(u, 0.72);
    phase += (2 * Math.PI * f) / SR;
    const env = Math.min(1, t / 0.006) * Math.exp(-t / 0.055);
    const fade = t > dur - 0.014 ? (dur - t) / 0.014 : 1;
    out[i] = (Math.sin(phase) * 0.42 * env + cloth[i] * 0.32) * fade;
  }
  return finalizeEnvelopeAndNormalize(out, { targetPeak: 0.56 });
}

function synthPetLand() {
  const rng = mulberry32(0x71a402);
  const dur = 0.15;
  const n = Math.floor(SR * dur);
  const exc = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    exc[i] = (rng() * 2 - 1) * Math.min(1, t / 0.003) * Math.exp(-t / 0.018);
  }
  const plush = biquadFilter(exc, 'bandpass', 240, 1.6);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const f = 185 - 76 * Math.min(1, t / 0.065);
    phase += (2 * Math.PI * f) / SR;
    const thump = Math.sin(phase) * Math.min(1, t / 0.004) * Math.exp(-t / 0.042) * 0.52;
    const chime =
      t >= 0.028
        ? Math.sin(2 * Math.PI * 659.25 * (t - 0.028)) *
          Math.min(1, (t - 0.028) / 0.004) *
          Math.exp(-(t - 0.028) / 0.048) *
          0.22
        : 0;
    const fade = t > dur - 0.015 ? (dur - t) / 0.015 : 1;
    out[i] = (thump + plush[i] * 0.35 + chime) * fade;
  }
  return finalizeEnvelopeAndNormalize(out, { targetPeak: 0.58 });
}

function synthPetPoke() {
  const dur = 0.115;
  const n = Math.floor(SR * dur);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const f =
      t < 0.042
        ? 392 + 340 * Math.sin(((t / 0.042) * Math.PI) / 2)
        : 732 - 145 * Math.min(1, (t - 0.042) / 0.06);
    phase += (2 * Math.PI * f) / SR;
    const env = Math.min(1, t / 0.0035) * Math.exp(-t / 0.044);
    const harm = Math.sin(phase * 2) * 0.16 * Math.exp(-t / 0.024);
    const fade = t > dur - 0.012 ? (dur - t) / 0.012 : 1;
    out[i] = (Math.sin(phase) * 0.48 * env + harm) * fade;
  }
  return finalizeEnvelopeAndNormalize(out, { targetPeak: 0.58 });
}

function synthPetTail() {
  const rng = mulberry32(0x7a1103);
  const dur = 0.19;
  const n = Math.floor(SR * dur);
  const brush = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    brush[i] = (rng() * 2 - 1) * Math.pow(Math.sin((Math.PI * Math.min(t, 0.11)) / 0.11), 1.4) * 0.3;
  }
  const fur = biquadFilter(brush, 'bandpass', 2450, 2.1);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const b1 =
      t >= 0.018
        ? Math.sin(2 * Math.PI * 1174.66 * (t - 0.018)) *
          Math.min(1, (t - 0.018) / 0.004) *
          Math.exp(-(t - 0.018) / 0.068) *
          0.32
        : 0;
    const b2 =
      t >= 0.058
        ? Math.sin(2 * Math.PI * 1760.0 * (t - 0.058)) *
          Math.min(1, (t - 0.058) / 0.004) *
          Math.exp(-(t - 0.058) / 0.065) *
          0.26
        : 0;
    const fade = t > dur - 0.015 ? (dur - t) / 0.015 : 1;
    out[i] = (fur[i] * 0.48 + b1 + b2) * fade;
  }
  return finalizeEnvelopeAndNormalize(out, { targetPeak: 0.56 });
}

function synthPetDizzy() {
  const dur = 0.28;
  const n = Math.floor(SR * dur);
  const out = new Float32Array(n);
  let phase = 0;
  const notes = [
    { onset: 0.0, hz: 1046.5 },
    { onset: 0.075, hz: 1318.51 },
    { onset: 0.15, hz: 1567.98 },
  ];
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const vib = 659.25 + 52 * Math.sin(2 * Math.PI * 9.5 * t);
    phase += (2 * Math.PI * vib) / SR;
    let s = Math.sin(phase) * Math.min(1, t / 0.01) * Math.exp(-t / 0.16) * 0.28;
    for (const nt of notes) {
      if (t >= nt.onset) {
        const dt = t - nt.onset;
        s +=
          Math.sin(2 * Math.PI * nt.hz * dt) *
          Math.min(1, dt / 0.004) *
          Math.exp(-dt / 0.062) *
          0.24;
      }
    }
    const fade = t > dur - 0.018 ? (dur - t) / 0.018 : 1;
    out[i] = s * fade;
  }
  return finalizeEnvelopeAndNormalize(out, { targetPeak: 0.56 });
}

function synthPetCombo() {
  const dur = 0.24;
  const n = Math.floor(SR * dur);
  const out = new Float32Array(n);
  const arpeggio = [
    { onset: 0.0, hz: 523.25, gain: 0.30 },
    { onset: 0.032, hz: 659.25, gain: 0.31 },
    { onset: 0.064, hz: 783.99, gain: 0.32 },
    { onset: 0.098, hz: 880.0, gain: 0.33 },
    { onset: 0.134, hz: 1046.5, gain: 0.38 },
  ];
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let s = 0;
    for (const nt of arpeggio) {
      if (t >= nt.onset) {
        const dt = t - nt.onset;
        const env = Math.min(1, dt / 0.0032) * Math.exp(-dt / 0.062);
        s +=
          (Math.sin(2 * Math.PI * nt.hz * dt) +
            0.26 * Math.sin(2 * Math.PI * nt.hz * 2.0 * dt) +
            0.10 * Math.sin(2 * Math.PI * Math.min(nt.hz * 4.02, 6800) * dt)) *
          env *
          nt.gain;
      }
    }
    const fade = t > dur - 0.016 ? (dur - t) / 0.016 : 1;
    out[i] = Math.tanh(s * 1.15) * fade;
  }
  return finalizeEnvelopeAndNormalize(out, { targetPeak: 0.60 });
}

function synthBubblePop() {
  const rng = mulberry32(0xb0bb1e03);
  const dur = 0.095;
  const n = Math.floor(SR * dur);
  const noise = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    noise[i] = (rng() * 2 - 1) * Math.min(1, t / 0.0012) * Math.exp(-t / 0.0065);
  }
  const rimAir = biquadFilter(noise, 'bandpass', 2350, 2.6);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const f =
      t < 0.018
        ? 540 + 520 * Math.sin(((t / 0.018) * Math.PI) / 2)
        : 1060 - 660 * Math.min(1, (t - 0.018) / 0.048);
    phase += (2 * Math.PI * f) / SR;
    const popEnv = Math.min(1, t / 0.0018) * Math.exp(-t / 0.024);
    const droplet =
      t >= 0.022
        ? Math.sin(2 * Math.PI * 1318.51 * (t - 0.022)) *
          Math.min(1, (t - 0.022) / 0.0025) *
          Math.exp(-(t - 0.022) / 0.026) *
          0.22
        : 0;
    const fade = t > dur - 0.012 ? (dur - t) / 0.012 : 1;
    out[i] = (Math.sin(phase) * 0.52 * popEnv + rimAir[i] * 0.34 + droplet) * fade;
  }
  return finalizeEnvelopeAndNormalize(out, { targetPeak: 0.56 });
}

function synthPanelOpen() {
  const dur = 0.064;
  const n = Math.floor(SR * dur);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const f = 440 + 340 * Math.pow(Math.min(1, t / 0.042), 0.75);
    phase += (2 * Math.PI * f) / SR;
    const env = Math.min(1, t / 0.004) * Math.exp(-t / 0.019);
    out[i] = Math.sin(phase) * env * 0.46;
  }
  return out;
}

function synthUiDone() {
  const dur = 0.22;
  const n = Math.floor(SR * dur);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const c1 =
      Math.sin(2 * Math.PI * 987.77 * t) *
      Math.min(1, t / 0.004) *
      Math.exp(-t / 0.065) *
      0.34;
    let c2 = 0;
    if (t >= 0.054) {
      const dt = t - 0.054;
      c2 =
        (Math.sin(2 * Math.PI * 1318.51 * dt) * 0.36 +
          Math.sin(2 * Math.PI * 2637.02 * dt) * 0.09) *
        Math.min(1, dt / 0.004) *
        Math.exp(-dt / 0.088);
    }
    const fade = t > dur - 0.012 ? (dur - t) / 0.012 : 1;
    out[i] = (c1 + c2) * fade;
  }
  return out;
}

function synthUiCopy() {
  const dur = 0.054;
  const n = Math.floor(SR * dur);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const tick1 =
      Math.sin(2 * Math.PI * 880 * t) *
      Math.min(1, t / 0.0025) *
      Math.exp(-t / 0.009) *
      0.38;
    let tick2 = 0;
    if (t >= 0.017) {
      const dt = t - 0.017;
      tick2 =
        Math.sin(2 * Math.PI * 1318.5 * dt) *
        Math.min(1, dt / 0.0025) *
        Math.exp(-dt / 0.012) *
        0.42;
    }
    out[i] = tick1 + tick2;
  }
  return out;
}

const KEY_TAP_ROWS = [
  { file: 'key_tap_1.wav', seed: 0x51a101, rowPitch: 0.962, capBrightness: 0.96 },
  { file: 'key_tap_2.wav', seed: 0x51a202, rowPitch: 0.984, capBrightness: 0.99 },
  { file: 'key_tap_3.wav', seed: 0x51a303, rowPitch: 1.000, capBrightness: 1.00 },
  { file: 'key_tap_4.wav', seed: 0x51a404, rowPitch: 1.018, capBrightness: 1.02 },
  { file: 'key_tap_5.wav', seed: 0x51a505, rowPitch: 1.034, capBrightness: 1.04 },
  { file: 'key_tap_6.wav', seed: 0x51a606, rowPitch: 1.050, capBrightness: 1.01 },
];

const KEY_SPACE_ROWS = [
  { file: 'key_space_1.wav', seed: 0x77b101, rowPitch: 0.915, capBrightness: 0.92 },
  { file: 'key_space_2.wav', seed: 0x77b202, rowPitch: 0.942, capBrightness: 0.95 },
];

// C-Major Pentatonic (C5, D5, E5, G5, A5) homologous jade-pebble accents for Scheme A streaming
const STREAM_PENTATONIC_CHIMES = [
  { file: 'stream_chime_1.wav', seed: 0x91c501, noteHz: 523.25 }, // C5
  { file: 'stream_chime_2.wav', seed: 0x91d502, noteHz: 587.33 }, // D5
  { file: 'stream_chime_3.wav', seed: 0x91e503, noteHz: 659.25 }, // E5
  { file: 'stream_chime_4.wav', seed: 0x917504, noteHz: 783.99 }, // G5
  { file: 'stream_chime_5.wav', seed: 0x91a505, noteHz: 880.00 }, // A5
];

// 4 Multi-Octave Kalimba / Celesta Music-Box Anchors (C4=60, G4=67, C5=72, G5=79)
// Enables pitch-accurate 2.5-octave chromatic/diatonic playback via <= +-4 semitone rate shifts
const MUSIC_BOX_ANCHORS = [
  { file: 'music_anchor_c4.wav', seed: 0xa4c460, noteHz: 261.63 }, // C4 (MIDI 60)
  { file: 'music_anchor_g4.wav', seed: 0xa47467, noteHz: 392.00 }, // G4 (MIDI 67)
  { file: 'music_anchor_c5.wav', seed: 0xa5c572, noteHz: 523.25 }, // C5 (MIDI 72)
  { file: 'music_anchor_g5.wav', seed: 0xa57579, noteHz: 783.99 }, // G5 (MIDI 79)
];

// 6 Multi-Octave Concert Grand Piano Anchors (C3=48, G3=55, D4=62, A4=69, E5=76, B5=83)
// Resampled in Rust into 49 exact 12-TET chromatic voices (C2..C6) with enableRate=false (zero TimePitch collapse)
const CONCERT_PIANO_ANCHORS = [
  { file: 'piano_anchor_c3.wav', seed: 0xb34830, noteHz: 130.8128, inharmonicityB: 0.00012, dur: 0.275 }, // C3 (MIDI 48)
  { file: 'piano_anchor_g3.wav', seed: 0xb35537, noteHz: 195.9977, inharmonicityB: 0.00016, dur: 0.255 }, // G3 (MIDI 55)
  { file: 'piano_anchor_d4.wav', seed: 0xb4623e, noteHz: 293.6648, inharmonicityB: 0.00021, dur: 0.240 }, // D4 (MIDI 62)
  { file: 'piano_anchor_a4.wav', seed: 0xb46945, noteHz: 440.0000, inharmonicityB: 0.00027, dur: 0.225 }, // A4 (MIDI 69)
  { file: 'piano_anchor_e5.wav', seed: 0xb5764c, noteHz: 659.2551, inharmonicityB: 0.00035, dur: 0.210 }, // E5 (MIDI 76)
  { file: 'piano_anchor_b5.wav', seed: 0xb58353, noteHz: 987.7666, inharmonicityB: 0.00045, dur: 0.195 }, // B5 (MIDI 83)
];

function synthConcertGrandPianoAnchor({ seed, noteHz, inharmonicityB, dur }) {
  const rng = mulberry32(seed);
  const n = Math.floor(SR * dur);

  // Subtle felt-hammer touch (kept understated so pure pitched string harmonics dominate clearly)
  const hammerExc = new Float32Array(n);
  const hammerLen = Math.max(10, Math.floor(SR * 0.00095));
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const pulse = i < hammerLen ? Math.pow(Math.sin((Math.PI * i) / hammerLen), 1.55) * 0.62 : 0;
    const velvetEnv = Math.min(1, t / 0.00055) * Math.exp(-t / 0.0022);
    hammerExc[i] = pulse + (rng() * 2 - 1) * velvetEnv * 0.30;
  }
  const keybedThump = biquadFilter(hammerExc, 'bandpass', 185, 2.0);
  const soundboardWarmth = biquadFilter(hammerExc, 'bandpass', 420, 2.6);
  const feltAttack = biquadFilter(hammerExc, 'bandpass', Math.min(noteHz * 2.4, 2300), 2.4);

  const raw = new Float32Array(n);
  const fadeOutSamples = Math.floor(SR * 0.032);
  const partialWeights = [0.74, 0.36, 0.19, 0.11, 0.068, 0.040, 0.024, 0.014, 0.008];
  const basePromptTau = noteHz < 260 ? 0.145 : noteHz < 440 ? 0.125 : 0.105;
  const baseSustainTau = noteHz < 260 ? 0.340 : noteHz < 440 ? 0.290 : 0.240;

  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const attack = Math.min(1.0, t / 0.0014);
    let stringSum = 0;

    for (let k = 1; k <= partialWeights.length; k++) {
      const fn = k * noteHz * Math.sqrt(1 + inharmonicityB * k * k);
      if (fn > 9800) break;
      const w = partialWeights[k - 1];
      const promptEnv = Math.exp(-t / (basePromptTau / Math.pow(k, 0.68)));
      const sustainEnv = Math.exp(-t / (baseSustainTau / Math.pow(k, 0.84)));
      const twoStageEnv = 0.50 * promptEnv + 0.50 * sustainEnv;
      stringSum += Math.sin(2 * Math.PI * fn * t) * w * twoStageEnv;

      // Trichord unison string sympathetic detuning on fundamental & octave partial
      if (k <= 2) {
        const unisonPlus = fn * 1.00075; // +1.30 cents
        const unisonMinus = fn * 0.99930; // -1.21 cents
        stringSum +=
          (Math.sin(2 * Math.PI * unisonPlus * t + 0.24) +
            Math.sin(2 * Math.PI * unisonMinus * t + 0.68)) *
          (w * 0.24) *
          twoStageEnv;
      }
    }

    const body =
      keybedThump[i] * 0.09 * Math.exp(-t / 0.0075) +
      soundboardWarmth[i] * 0.14 * Math.exp(-t / 0.012) +
      feltAttack[i] * 0.14 * Math.exp(-t / 0.0042);

    const tail =
      i >= n - fadeOutSamples
        ? 0.5 * (1 - Math.cos((Math.PI * (n - 1 - i)) / fadeOutSamples))
        : 1.0;

    raw[i] = Math.tanh((stringSum * attack + body) * 1.12) * tail;
  }

  let clean = biquadFilter(raw, 'highpass', 65, 0.707);
  clean = biquadFilter(clean, 'lowpass', 8800, 0.82);
  return finalizeEnvelopeAndNormalize(clean, { targetPeak: 0.72 });
}

function synthKalimbaCelestaAnchor({ seed, noteHz }) {
  const rng = mulberry32(seed);
  const dur = 0.185;
  const n = Math.floor(SR * dur);

  // Subtle rosewood thumb-pluck transient so rapid typing retains tactile definition
  const pluckExc = new Float32Array(n);
  const malletLen = Math.max(8, Math.floor(SR * 0.00095));
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const mallet = i < malletLen ? Math.sin((Math.PI * i) / malletLen) * 0.65 : 0;
    const env = Math.min(1, t / 0.0006) * Math.exp(-t / 0.0022);
    pluckExc[i] = mallet + (rng() * 2 - 1) * env * 0.55;
  }
  const woodBody = biquadFilter(pluckExc, 'bandpass', 1050, 3.4);
  const tineSnap = biquadFilter(pluckExc, 'bandpass', 2680, 2.8);

  const tineOvertoneHz = Math.min(noteHz * 6.22, 7400);
  const raw = new Float32Array(n);
  const fadeOutSamples = Math.floor(SR * 0.024);

  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const attack = Math.min(1.0, t / 0.0018);

    // Warm fundamental + +2.1 cents celesta shimmer + woody 2nd/3rd + Reuge steel-tine 6.22x overtone
    const h1 = Math.sin(2 * Math.PI * noteHz * t) * Math.exp(-t / 0.068) * 0.60;
    const h1Chorus =
      Math.sin(2 * Math.PI * (noteHz * 1.0012) * t + 0.35) *
      Math.exp(-t / 0.062) *
      0.18;
    const h2 =
      Math.sin(2 * Math.PI * (noteHz * 2.0) * t) * Math.exp(-t / 0.039) * 0.22;
    const h3 =
      Math.sin(2 * Math.PI * (noteHz * 3.001) * t) *
      Math.exp(-t / 0.022) *
      0.095;
    const hTine =
      Math.sin(2 * Math.PI * tineOvertoneHz * t) *
      Math.exp(-t / 0.0072) *
      0.072;

    const pluck =
      woodBody[i] * 0.38 * Math.exp(-t / 0.0065) +
      tineSnap[i] * 0.24 * Math.exp(-t / 0.0032);

    const tail =
      i >= n - fadeOutSamples
        ? 0.5 * (1 - Math.cos((Math.PI * (n - 1 - i)) / fadeOutSamples))
        : 1.0;

    raw[i] = Math.tanh(( (h1 + h1Chorus + h2 + h3 + hTine) * attack + pluck ) * 1.18) * tail;
  }

  let clean = biquadFilter(raw, 'highpass', 110, 0.707);
  clean = biquadFilter(clean, 'lowpass', 8200, 0.80);
  return finalizeEnvelopeAndNormalize(clean, { targetPeak: 0.68 });
}

function bakeSwitchSet(profileName, targetDir) {
  const profile = SWITCH_PROFILES[profileName];
  if (!profile) {
    throw new Error(
      `Unknown --profile=${profileName}. Expected one of: ${Object.keys(SWITCH_PROFILES).join(', ')}`
    );
  }
  for (const spec of KEY_TAP_ROWS) {
    writeWavTo(
      targetDir,
      spec.file,
      synthModalSwitch({
        profile,
        seed: spec.seed,
        rowPitch: spec.rowPitch,
        capBrightness: spec.capBrightness,
        isStabilized: false,
      })
    );
  }
  for (const spec of KEY_SPACE_ROWS) {
    writeWavTo(
      targetDir,
      spec.file,
      synthModalSwitch({
        profile,
        seed: spec.seed,
        rowPitch: spec.rowPitch,
        capBrightness: spec.capBrightness,
        isStabilized: true,
      })
    );
  }
}

function playCadencePreview(dir, label, strokes = 14) {
  console.log(`▶ 正在试听 [${label}] (${dir}) ...`);
  let last = -1;
  for (let i = 1; i <= strokes; i++) {
    let idx = Math.floor(Math.random() * 6);
    if (idx === last) idx = (idx + 1) % 6;
    last = idx;
    const isSpace = i % 6 === 0;
    const wav = path.join(
      dir,
      isSpace ? `key_space_${((i / 6) | 0) % 2 + 1}.wav` : `key_tap_${idx + 1}.wav`
    );
    const rate = (0.975 + Math.random() * 0.05).toFixed(3);
    const vol = (0.42 * (0.92 + Math.random() * 0.16)).toFixed(3);
    execFileSync('afplay', ['-v', vol, '-r', rate, wav]);
    const gapMs = isSpace ? 130 : 52 + ((i * 29) % 58);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, gapMs);
  }
}

function playStreamSchemeAPreview(dir) {
  console.log('▶ 正在试听 [方案 A 流式吐字：石子音骨架 + 五声音阶句读微泛音] ...');
  let last = -1;
  let chimeStep = 0;
  for (let i = 1; i <= 24; i++) {
    const isClause = i % 5 === 0;
    let wav;
    let vol;
    let rate;
    if (isClause) {
      wav = path.join(dir, `stream_chime_${(chimeStep % 5) + 1}.wav`);
      chimeStep++;
      vol = '0.36';
      rate = '1.000';
    } else {
      let idx = Math.floor(Math.random() * 6);
      if (idx === last) idx = (idx + 1) % 6;
      last = idx;
      wav = path.join(dir, `key_tap_${idx + 1}.wav`);
      vol = (0.28 * (0.85 + Math.random() * 0.25)).toFixed(3);
      rate = (0.98 + Math.random() * 0.04).toFixed(3);
    }
    execFileSync('afplay', ['-v', vol, '-r', rate, wav]);
    const gapMs = isClause ? 110 : 48 + ((i * 19) % 28);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, gapMs);
  }
  execFileSync('afplay', ['-v', '0.52', path.join(dir, 'ui_done.wav')]);
}

// CLI execution — Default active profile locked to 'clacky'
const args = process.argv.slice(2);
const profileArg = args.find((a) => a.startsWith('--profile='));
const auditionArg = args.find((a) => a.startsWith('--audition='));
const exportPresets =
  args.includes('--export-presets') ||
  (auditionArg && auditionArg.split('=')[1] === 'compare');

const activeProfile = profileArg ? profileArg.split('=')[1] : 'clacky';

bakeSwitchSet(activeProfile, OUT_DIR);
for (const chime of STREAM_PENTATONIC_CHIMES) {
  writeWavTo(
    OUT_DIR,
    chime.file,
    synthPentatonicPebbleChime({ seed: chime.seed, noteHz: chime.noteHz })
  );
}
for (const anchor of MUSIC_BOX_ANCHORS) {
  writeWavTo(
    OUT_DIR,
    anchor.file,
    synthKalimbaCelestaAnchor({ seed: anchor.seed, noteHz: anchor.noteHz })
  );
}
for (const piano of CONCERT_PIANO_ANCHORS) {
  writeWavTo(
    OUT_DIR,
    piano.file,
    synthConcertGrandPianoAnchor({
      seed: piano.seed,
      noteHz: piano.noteHz,
      inharmonicityB: piano.inharmonicityB,
      dur: piano.dur,
    })
  );
}
writeWavTo(OUT_DIR, 'pen_scribble_1.wav', synthPenScribble(404, 0));
writeWavTo(OUT_DIR, 'pen_scribble_2.wav', synthPenScribble(505, 1));
writeWavTo(OUT_DIR, 'pen_scribble_3.wav', synthPenScribble(606, 2));
writeWavTo(OUT_DIR, 'pet_pat.wav', synthPetPat());
writeWavTo(OUT_DIR, 'pet_lift.wav', synthPetLift());
writeWavTo(OUT_DIR, 'pet_land.wav', synthPetLand());
writeWavTo(OUT_DIR, 'pet_poke.wav', synthPetPoke());
writeWavTo(OUT_DIR, 'pet_tail.wav', synthPetTail());
writeWavTo(OUT_DIR, 'pet_dizzy.wav', synthPetDizzy());
writeWavTo(OUT_DIR, 'pet_combo.wav', synthPetCombo());
writeWavTo(OUT_DIR, 'bubble_pop.wav', synthBubblePop());
writeWavTo(OUT_DIR, 'panel_open.wav', synthPanelOpen());
writeWavTo(OUT_DIR, 'ui_done.wav', synthUiDone());
writeWavTo(OUT_DIR, 'ui_copy.wav', synthUiCopy());

const presetsRoot = path.join(OUT_DIR, 'presets');
if (exportPresets) {
  for (const name of Object.keys(SWITCH_PROFILES)) {
    bakeSwitchSet(name, path.join(presetsRoot, name));
  }
} else if (fs.existsSync(presetsRoot)) {
  // Keep src-tauri/assets/sfx strictly lean (< 120 KB total) unless --export-presets is requested
  fs.rmSync(presetsRoot, { recursive: true, force: true });
}

const files = fs
  .readdirSync(OUT_DIR)
  .filter((f) => f.endsWith('.wav') && !f.startsWith('._'))
  .sort();
const totalBytes = files.reduce(
  (sum, f) => sum + fs.statSync(path.join(OUT_DIR, f)).size,
  0
);
console.log(
  `Baked ${files.length} active WAVs [profile=${activeProfile}: ${SWITCH_PROFILES[activeProfile].label}] (${(totalBytes / 1024).toFixed(1)} KB total) into ${OUT_DIR}`
);

if (auditionArg) {
  const mode = auditionArg.split('=')[1];
  if (mode === 'compare') {
    playCadencePreview(
      path.join(presetsRoot, 'thocky'),
      SWITCH_PROFILES.thocky.label,
      12
    );
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 750);
    playCadencePreview(
      path.join(presetsRoot, 'clacky'),
      SWITCH_PROFILES.clacky.label,
      12
    );
  } else if (mode === 'stream') {
    playStreamSchemeAPreview(OUT_DIR);
  } else if (mode === 'active') {
    playCadencePreview(OUT_DIR, SWITCH_PROFILES[activeProfile].label, 18);
  } else if (SWITCH_PROFILES[mode]) {
    bakeSwitchSet(mode, path.join(presetsRoot, mode));
    playCadencePreview(
      path.join(presetsRoot, mode),
      SWITCH_PROFILES[mode].label,
      18
    );
  }
}
