package com.sena.promptpet.core

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.HapticFeedbackConstants
import android.view.View
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.tanh

data class MusicBoxPiece(
    val id: String,
    val titleZh: String,
    val titleEn: String,
    val notes: IntArray,
)

/**
 * Feather-Light Tactile HapticFeedback & Offline Acoustic Synthesizer (`🪨 石子音` / `🎐 八音盒`).
 *
 * - Faithfully ports Desktop `streamAudio.ts` 5-band modal resonator Pebble synthesis and
 *   `repertoireCatalog.ts` Music Box crystal comb-tine overtone synthesis (`6.22x` harmonic)
 *   into zero-asset 24 kHz 16-bit mono PCM buffers.
 * - Uses a single non-intrusive `USAGE_ASSISTANCE_SONIFICATION` low-latency polyphonic mixer
 *   that NEVER requests audio focus (never pauses background music/videos), honors system
 *   Silent/Vibrate ringer state, and sleeps at 0% CPU when idle.
 */
object SenaTactileAudioEngine {

    const val SAMPLE_RATE: Int = 24000
    private const val MIX_CHUNK_SAMPLES: Int = 240 // 10 ms per mix frame
    private const val MAX_POLYPHONY: Int = 6

    enum class HapticKind {
        KEY_TICK,
        ACTION_CLICK,
        SUCCESS_PULSE,
    }

    val PEBBLE_PITCH_FACTORS: DoubleArray = doubleArrayOf(
        0.962, 0.984, 1.000, 1.018, 1.034, 1.050
    )

    private val FUR_ELISE_NOTES = intArrayOf(76, 75, 76, 75, 76, 71, 74, 72, 69, 60, 64, 69, 71, 64, 68, 71, 72)
    private val CANON_IN_D_NOTES = intArrayOf(78, 76, 74, 73, 71, 69, 71, 73, 74, 73, 71, 69, 67, 66, 67, 71)
    private val CLAIR_DE_LUNE_NOTES = intArrayOf(80, 77, 75, 77, 75, 73, 72, 73, 75, 70)
    private val TURKISH_MARCH_NOTES = intArrayOf(71, 69, 68, 69, 72, 74, 76, 74, 72, 71, 69, 71, 74, 76)
    private val TWINKLE_NOTES = intArrayOf(72, 72, 79, 79, 81, 81, 79, 77, 77, 76, 76, 74, 74, 72)
    private val ODE_TO_JOY_NOTES = intArrayOf(64, 64, 65, 67, 67, 65, 64, 62, 60, 60, 62, 64, 64, 62, 62)

    val REPERTOIRE_PIECES: List<MusicBoxPiece> = listOf(
        MusicBoxPiece(
            id = "auto_cycle",
            titleZh = "🎵 全曲轮换",
            titleEn = "🎵 Auto Cycle",
            notes = FUR_ELISE_NOTES + CANON_IN_D_NOTES + CLAIR_DE_LUNE_NOTES +
                TURKISH_MARCH_NOTES + TWINKLE_NOTES + ODE_TO_JOY_NOTES,
        ),
        MusicBoxPiece("fur_elise", "致爱丽丝", "Für Elise", FUR_ELISE_NOTES),
        MusicBoxPiece("canon_in_d", "D大调卡农", "Canon in D", CANON_IN_D_NOTES),
        MusicBoxPiece("clair_de_lune", "月光", "Clair de Lune", CLAIR_DE_LUNE_NOTES),
        MusicBoxPiece("turkish_march", "土耳其进行曲", "Turkish March", TURKISH_MARCH_NOTES),
        MusicBoxPiece("twinkle_variations", "小星星", "Twinkle", TWINKLE_NOTES),
        MusicBoxPiece("ode_to_joy", "欢乐颂", "Ode to Joy", ODE_TO_JOY_NOTES),
    )

    private data class ActiveVoice(
        val pcm: ShortArray,
        var cursor: Int = 0,
        val gain: Float = 0.65f,
        var delaySamples: Int = 0,
    )

    private val stateLock = ReentrantLock()
    private var lastPebbleIdx: Int = -1
    private var secondLastPebbleIdx: Int = -1
    private var pebbleRngState: Int = 0x5E4A2026
    private var musicNoteCursor: Int = 0
    private var activePieceCursorId: String = "auto_cycle"

    @Volatile
    private var lastHapticAtMs: Long = 0L

    @Volatile
    private var lastSoundAtMs: Long = 0L

    private val pebbleBank: Array<ShortArray> by lazy {
        Array(PEBBLE_PITCH_FACTORS.size) { idx ->
            synthesizePebblePcm16(PEBBLE_PITCH_FACTORS[idx], seed = 1009 + idx * 7919)
        }
    }

    private val cacheLock = ReentrantLock()
    private val musicNoteCache = HashMap<Int, ShortArray>()
    private val chimeCache = HashMap<String, ShortArray>()

    private val voiceLock = ReentrantLock()
    private val voiceReady = voiceLock.newCondition()
    private val activeVoices = ArrayList<ActiveVoice>(MAX_POLYPHONY)
    private var mixerThreadStarted = false

    // =========================================================================
    // Public High-Level UI Interaction Entry Points
    // =========================================================================

    fun soundBadgeLabel(mode: String, isEn: Boolean): String = when (SenaNativePrefs.normalizeTypingSoundMode(mode)) {
        "pebble" -> if (isEn) "🪨 Pebble" else "🪨 石子音"
        "music_box" -> if (isEn) "🎐 Music Box" else "🎐 八音盒"
        else -> if (isEn) "🔇 Mute" else "🔇 静音"
    }

    fun hapticBadgeLabel(enabled: Boolean, isEn: Boolean): String = if (enabled) {
        if (isEn) "📳 Haptic" else "📳 轻震"
    } else {
        if (isEn) "📴 No Vib" else "📴 关震"
    }

    /**
     * Triggered on genuine user character typing, backspace, or snippet insertion.
     */
    fun onKeystroke(context: Context, view: View? = null) {
        val cfg = SenaNativePrefs.loadConfig(context)
        if (cfg.hapticEnabled) {
            performHaptic(context, view, HapticKind.KEY_TICK, force = true)
        }
        playSingleTapTone(context, cfg, minIntervalMs = 26L, gainScale = 1.0f)
    }

    /**
     * Triggered on lightweight UI pills, role chips, skin switches, and auxiliary toolbar buttons.
     */
    fun onLightTap(context: Context, view: View? = null) {
        val cfg = SenaNativePrefs.loadConfig(context)
        if (cfg.hapticEnabled) {
            performHaptic(context, view, HapticKind.KEY_TICK, force = true)
        }
        playSingleTapTone(context, cfg, minIntervalMs = 34L, gainScale = 0.82f)
    }

    /**
     * Triggered on primary actions ("✦ 一键优化", "↶ 撤回", "📋 复制", "↵ 发送").
     */
    fun onActionClick(context: Context, view: View? = null) {
        val cfg = SenaNativePrefs.loadConfig(context)
        if (cfg.hapticEnabled) {
            performHaptic(context, view, HapticKind.ACTION_CLICK, force = true)
        }
        playSingleTapTone(context, cfg, minIntervalMs = 30L, gainScale = 0.95f)
    }

    /**
     * Triggered when streaming optimization completes cleanly.
     */
    fun onOptimizationSuccess(context: Context, view: View? = null) {
        val cfg = SenaNativePrefs.loadConfig(context)
        if (cfg.hapticEnabled) {
            performHaptic(context, view, HapticKind.SUCCESS_PULSE, force = true)
        }
        val mode = SenaNativePrefs.normalizeTypingSoundMode(cfg.typingSoundMode)
        if (mode == "off" || !isSystemRingerAudible(context)) return
        val chime = cacheLock.withLock {
            chimeCache.getOrPut(mode) { synthesizeSuccessChimePcm16(mode) }
        }
        enqueueVoice(chime, gain = (cfg.soundVolume * 0.78f).coerceIn(0.05f, 0.95f), delaySamples = 0)
    }

    /**
     * Plays a delightful 3–4 note audition phrase immediately when user selects Pebble or Music Box.
     */
    fun previewSoundMode(context: Context, modeRaw: String, pieceIdRaw: String? = null) {
        val mode = SenaNativePrefs.normalizeTypingSoundMode(modeRaw)
        if (mode == "off" || !isSystemRingerAudible(context)) return
        val cfg = SenaNativePrefs.loadConfig(context)
        val vol = cfg.soundVolume.coerceIn(0.15f, 0.95f)

        if (mode == "pebble") {
            val cadenceMs = intArrayOf(0, 68, 132, 205)
            for (step in cadenceMs.indices) {
                val buf = pebbleBank[step % pebbleBank.size]
                val delay = (cadenceMs[step] * SAMPLE_RATE) / 1000
                enqueueVoice(buf, gain = vol * 0.92f, delaySamples = delay)
            }
        } else {
            val pieceId = SenaNativePrefs.normalizeMusicBoxPiece(pieceIdRaw ?: cfg.musicBoxPiece)
            val piece = REPERTOIRE_PIECES.find { it.id == pieceId } ?: REPERTOIRE_PIECES.first()
            val count = min(4, piece.notes.size)
            for (i in 0 until count) {
                val pcm = getCachedMusicBoxNote(piece.notes[i])
                val delay = (i * 105 * SAMPLE_RATE) / 1000
                enqueueVoice(pcm, gain = vol * 0.88f, delaySamples = delay)
            }
        }
    }

    fun performHaptic(
        context: Context,
        view: View?,
        kind: HapticKind,
        force: Boolean = false,
    ) {
        if (!force && !SenaNativePrefs.loadConfig(context).hapticEnabled) return
        val now = System.currentTimeMillis()
        val minGap = if (kind == HapticKind.KEY_TICK) 22L else 32L
        if (now - lastHapticAtMs < minGap && kind != HapticKind.SUCCESS_PULSE) return
        lastHapticAtMs = now

        try {
            val vib: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }

            if (vib != null && vib.hasVibrator()) {
                val effect: VibrationEffect = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    when (kind) {
                        HapticKind.KEY_TICK -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK)
                        HapticKind.ACTION_CLICK -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK)
                        HapticKind.SUCCESS_PULSE -> if (vib.hasAmplitudeControl()) {
                            VibrationEffect.createWaveform(
                                longArrayOf(0L, 8L, 52L, 11L),
                                intArrayOf(0, 54, 0, 98),
                                -1
                            )
                        } else {
                            VibrationEffect.createPredefined(VibrationEffect.EFFECT_DOUBLE_CLICK)
                        }
                    }
                } else {
                    when (kind) {
                        HapticKind.KEY_TICK -> VibrationEffect.createOneShot(7L, 38)
                        HapticKind.ACTION_CLICK -> VibrationEffect.createOneShot(12L, 82)
                        HapticKind.SUCCESS_PULSE -> VibrationEffect.createWaveform(longArrayOf(0L, 8L, 52L, 11L), -1)
                    }
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    val attrs = VibrationAttributes.createForUsage(VibrationAttributes.USAGE_TOUCH)
                    vib.vibrate(effect, attrs)
                } else {
                    vib.vibrate(effect)
                }
                return
            }
        } catch (_: Throwable) {
            // Fall through to View haptic fallback
        }

        try {
            val constant = when (kind) {
                HapticKind.KEY_TICK -> HapticFeedbackConstants.KEYBOARD_TAP
                HapticKind.ACTION_CLICK -> HapticFeedbackConstants.CONTEXT_CLICK
                HapticKind.SUCCESS_PULSE -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    HapticFeedbackConstants.CONFIRM
                } else {
                    HapticFeedbackConstants.LONG_PRESS
                }
            }
            @Suppress("DEPRECATION")
            view?.performHapticFeedback(constant, HapticFeedbackConstants.FLAG_IGNORE_VIEW_SETTING)
        } catch (_: Throwable) {
        }
    }

    // =========================================================================
    // Pure Deterministic Sequencer & 16-bit PCM Synthesis (JVM-Testable)
    // =========================================================================

    fun selectNextPebbleVariant(
        lastIdx: Int,
        secondLastIdx: Int,
        rawRandom: Int,
        variantCount: Int = PEBBLE_PITCH_FACTORS.size,
    ): Int {
        if (variantCount <= 1) return 0
        val candidates = ArrayList<Int>(variantCount)
        for (i in 0 until variantCount) {
            if (i != lastIdx && i != secondLastIdx) {
                candidates.add(i)
            }
        }
        val pool = if (candidates.isNotEmpty()) candidates else (0 until variantCount).toList()
        val positive = rawRandom and 0x7FFFFFFF
        return pool[positive % pool.size]
    }

    fun foldMusicBoxMidi(midi: Int): Int {
        var m = midi
        while (m < 60) m += 12
        while (m > 88) m -= 12
        return m.coerceIn(60, 88)
    }

    fun stepMusicBoxNote(pieceIdRaw: String, stepIndex: Int): Int {
        val cleanId = SenaNativePrefs.normalizeMusicBoxPiece(pieceIdRaw)
        val piece = REPERTOIRE_PIECES.find { it.id == cleanId } ?: REPERTOIRE_PIECES.first()
        val notes = piece.notes
        if (notes.isEmpty()) return 72
        val safeIdx = (stepIndex and 0x7FFFFFFF) % notes.size
        return foldMusicBoxMidi(notes[safeIdx])
    }

    /**
     * Synthesizes a 36 ms multi-band modal resonant Pebble tap (`🪨 石子音`) matching Desktop `streamAudio.ts`.
     */
    fun synthesizePebblePcm16(
        pitchFactor: Double = 1.0,
        seed: Int = 1337,
        sampleRate: Int = SAMPLE_RATE,
    ): ShortArray {
        val durationSec = 0.036
        val length = (sampleRate * durationSec).roundToInt().coerceAtLeast(64)
        val exc = DoubleArray(length)
        var rng = if (seed == 0) 0x6D2B79F5 else seed

        for (i in 0 until length) {
            val t = i.toDouble() / sampleRate
            val mallet = if (t < 0.00054) sin(PI * (t / 0.00054)) * 0.95 else 0.0
            rng = rng * 1664525 + 1013904223
            val white = ((rng ushr 8).toDouble() / 8388608.0) - 1.0
            val noiseEnv = exp(-t / 0.0019) * 0.55
            exc[i] = mallet + white * noiseEnv
        }

        val p = pitchFactor.coerceIn(0.85, 1.18)
        val mCase = applyBandpassModal(exc, sampleRate, 268.0 * p, 2.4, 0.0066, 0.76)
        val mCap = applyBandpassModal(exc, sampleRate, 1080.0 * p, 4.1, 0.0064, 1.62)
        val mPlate = applyBandpassModal(exc, sampleRate, 1980.0 * p, 3.8, 0.0048, 1.58)
        val mStem = applyBandpassModal(exc, sampleRate, 3880.0 * p, 3.1, 0.0030, 1.85)
        val mEdge = applyBandpassModal(exc, sampleRate, 5650.0, 2.3, 0.0015, 1.00)

        val mixed = DoubleArray(length)
        for (i in 0 until length) {
            val v = mCase[i] + mCap[i] + mPlate[i] + mStem[i] + mEdge[i]
            mixed[i] = tanh(v * 1.32)
        }

        val hpRc = 1.0 / (2.0 * PI * 155.0)
        val dt = 1.0 / sampleRate
        val hpAlpha = hpRc / (hpRc + dt)
        val hp = DoubleArray(length)
        hp[0] = mixed[0]
        for (i in 1 until length) {
            hp[i] = hpAlpha * (hp[i - 1] + mixed[i] - mixed[i - 1])
        }

        val lpRc = 1.0 / (2.0 * PI * 9200.0)
        val lpAlpha = dt / (lpRc + dt)
        val shaped = DoubleArray(length)
        shaped[0] = hp[0] * lpAlpha
        for (i in 1 until length) {
            shaped[i] = shaped[i - 1] + lpAlpha * (hp[i] - shaped[i - 1])
        }

        return normalizeAndWindowClickFree(
            raw = shaped,
            sampleRate = sampleRate,
            targetPeak = 0.86,
            attackMs = 0.9,
            releaseMs = 5.0,
        )
    }

    /**
     * Synthesizes a 192 ms crystal Music Box note (`🎐 八音盒`) with `6.22x` metallic comb tine overtone.
     */
    fun synthesizeMusicBoxNotePcm16(
        midiNote: Int,
        sampleRate: Int = SAMPLE_RATE,
    ): ShortArray {
        val folded = foldMusicBoxMidi(midiNote)
        val freq = 440.0 * 2.0.pow((folded - 69) / 12.0)
        val tineFreq = min(freq * 6.22, sampleRate * 0.44)
        val durationSec = 0.192
        val length = (sampleRate * durationSec).roundToInt().coerceAtLeast(128)
        val buf = DoubleArray(length)

        for (i in 0 until length) {
            val t = i.toDouble() / sampleRate
            val fundamental = sin(2.0 * PI * freq * t) * exp(-t / 0.056)
            val secondHarm = 0.065 * sin(2.0 * PI * freq * 2.0 * t) * exp(-t / 0.030)
            val metallicTine = 0.135 * sin(2.0 * PI * tineFreq * t) * exp(-t / 0.0062)
            buf[i] = fundamental + secondHarm + metallicTine
        }

        return normalizeAndWindowClickFree(
            raw = buf,
            sampleRate = sampleRate,
            targetPeak = 0.80,
            attackMs = 2.0,
            releaseMs = 9.0,
        )
    }

    /**
     * Synthesizes a gentle 2-note ascending completion sparkle (`C5 -> G5`).
     */
    fun synthesizeSuccessChimePcm16(
        mode: String = "pebble",
        sampleRate: Int = SAMPLE_RATE,
    ): ShortArray {
        val durationSec = 0.275
        val length = (sampleRate * durationSec).roundToInt().coerceAtLeast(256)
        val buf = DoubleArray(length)
        val f1 = 523.25
        val f2 = 783.99
        val offsetSamples = (0.072 * sampleRate).roundToInt()
        val isMusicBox = mode == "music_box"

        for (i in 0 until length) {
            val t1 = i.toDouble() / sampleRate
            var sample = sin(2.0 * PI * f1 * t1) * exp(-t1 / 0.062) * 0.62
            if (isMusicBox) {
                sample += 0.09 * sin(2.0 * PI * min(f1 * 6.22, sampleRate * 0.44) * t1) * exp(-t1 / 0.006)
            }
            if (i >= offsetSamples) {
                val t2 = (i - offsetSamples).toDouble() / sampleRate
                val attack2 = ((i - offsetSamples).toDouble() / (0.002 * sampleRate)).coerceIn(0.0, 1.0)
                var second = sin(2.0 * PI * f2 * t2) * exp(-t2 / 0.078) * 0.78
                if (isMusicBox) {
                    second += 0.10 * sin(2.0 * PI * min(f2 * 6.22, sampleRate * 0.44) * t2) * exp(-t2 / 0.006)
                }
                sample += second * attack2
            }
            buf[i] = sample
        }

        return normalizeAndWindowClickFree(
            raw = buf,
            sampleRate = sampleRate,
            targetPeak = 0.76,
            attackMs = 1.8,
            releaseMs = 10.0,
        )
    }

    private fun applyBandpassModal(
        input: DoubleArray,
        sampleRate: Int,
        freqHz: Double,
        q: Double,
        decayTauSec: Double,
        gain: Double,
    ): DoubleArray {
        val safeFreq = freqHz.coerceIn(60.0, sampleRate * 0.45)
        val w0 = 2.0 * PI * safeFreq / sampleRate
        val sinW0 = sin(w0)
        val cosW0 = cos(w0)
        val alpha = sinW0 / (2.0 * q)

        val b0 = alpha
        val b1 = 0.0
        val b2 = -alpha
        val a0 = 1.0 + alpha
        val a1 = -2.0 * cosW0
        val a2 = 1.0 - alpha

        val nb0 = b0 / a0
        val nb1 = b1 / a0
        val nb2 = b2 / a0
        val na1 = a1 / a0
        val na2 = a2 / a0

        val out = DoubleArray(input.size)
        var x1 = 0.0
        var x2 = 0.0
        var y1 = 0.0
        var y2 = 0.0

        for (i in input.indices) {
            val x0 = input[i]
            val y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2
            x2 = x1
            x1 = x0
            y2 = y1
            y1 = y0
            val t = i.toDouble() / sampleRate
            out[i] = y0 * exp(-t / decayTauSec) * gain
        }
        return out
    }

    private fun normalizeAndWindowClickFree(
        raw: DoubleArray,
        sampleRate: Int,
        targetPeak: Double,
        attackMs: Double,
        releaseMs: Double,
    ): ShortArray {
        val attackSamples = ((attackMs / 1000.0) * sampleRate).roundToInt().coerceAtLeast(2)
        val releaseSamples = ((releaseMs / 1000.0) * sampleRate).roundToInt().coerceAtLeast(2)
        val windowed = DoubleArray(raw.size)
        val lastIdx = raw.lastIndex.coerceAtLeast(1)

        var peak = 0.0
        for (i in raw.indices) {
            val attackEnv = when {
                i == 0 -> 0.0
                i < attackSamples -> i.toDouble() / attackSamples.toDouble()
                else -> 1.0
            }
            val distFromEnd = lastIdx - i
            val releaseEnv = when {
                distFromEnd == 0 -> 0.0
                distFromEnd < releaseSamples -> distFromEnd.toDouble() / releaseSamples.toDouble()
                else -> 1.0
            }
            val w = raw[i] * attackEnv * releaseEnv
            windowed[i] = w
            val av = abs(w)
            if (av > peak) peak = av
        }

        val normScale = if (peak > 1e-6) (targetPeak / peak) else 0.0
        val pcm = ShortArray(raw.size)
        for (i in windowed.indices) {
            val clamped = (windowed[i] * normScale * 32767.0).roundToInt().coerceIn(-32767, 32767)
            pcm[i] = clamped.toShort()
        }
        if (pcm.isNotEmpty()) {
            pcm[0] = 0
            pcm[pcm.lastIndex] = 0
        }
        return pcm
    }

    // =========================================================================
    // Low-Latency Zero-Audio-Focus Polyphonic Mixer Thread
    // =========================================================================

    private fun playSingleTapTone(
        context: Context,
        cfg: SyncedConfig,
        minIntervalMs: Long,
        gainScale: Float,
    ) {
        val mode = SenaNativePrefs.normalizeTypingSoundMode(cfg.typingSoundMode)
        if (mode == "off") return
        val now = System.currentTimeMillis()
        if (now - lastSoundAtMs < minIntervalMs) return
        lastSoundAtMs = now
        if (!isSystemRingerAudible(context)) return

        val pcm: ShortArray = if (mode == "pebble") {
            val nextIdx = stateLock.withLock {
                pebbleRngState = pebbleRngState * 1664525 + 1013904223
                val picked = selectNextPebbleVariant(lastPebbleIdx, secondLastPebbleIdx, pebbleRngState ushr 8)
                secondLastPebbleIdx = lastPebbleIdx
                lastPebbleIdx = picked
                picked
            }
            pebbleBank[nextIdx]
        } else {
            val pieceId = SenaNativePrefs.normalizeMusicBoxPiece(cfg.musicBoxPiece)
            val midi = stateLock.withLock {
                if (activePieceCursorId != pieceId) {
                    activePieceCursorId = pieceId
                    musicNoteCursor = 0
                }
                val note = stepMusicBoxNote(pieceId, musicNoteCursor)
                musicNoteCursor = (musicNoteCursor + 1) and 0x3FFFFFFF
                note
            }
            getCachedMusicBoxNote(midi)
        }

        val gain = (cfg.soundVolume * gainScale).coerceIn(0.05f, 0.98f)
        enqueueVoice(pcm, gain = gain, delaySamples = 0)
    }

    private fun getCachedMusicBoxNote(midiRaw: Int): ShortArray {
        val folded = foldMusicBoxMidi(midiRaw)
        return cacheLock.withLock {
            musicNoteCache.getOrPut(folded) { synthesizeMusicBoxNotePcm16(folded) }
        }
    }

    private fun isSystemRingerAudible(context: Context): Boolean {
        return try {
            val am = context.applicationContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
            am == null || am.ringerMode == AudioManager.RINGER_MODE_NORMAL
        } catch (_: Throwable) {
            true
        }
    }

    private fun enqueueVoice(pcm: ShortArray, gain: Float, delaySamples: Int) {
        if (pcm.isEmpty()) return
        voiceLock.withLock {
            if (!mixerThreadStarted) {
                mixerThreadStarted = true
                startMixerThread()
            }
            if (activeVoices.size >= MAX_POLYPHONY) {
                activeVoices.removeAt(0)
            }
            activeVoices.add(ActiveVoice(pcm = pcm, cursor = 0, gain = gain, delaySamples = delaySamples))
            voiceReady.signalAll()
        }
    }

    private fun startMixerThread() {
        val t = Thread({
            val mixChunk = ShortArray(MIX_CHUNK_SAMPLES)
            var silentTailChunks = 0

            val audioTrack: AudioTrack = try {
                val minBytes = AudioTrack.getMinBufferSize(
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_OUT_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
                ).coerceAtLeast(MIX_CHUNK_SAMPLES * 8)

                val attrs = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()

                val fmt = AudioFormat.Builder()
                    .setSampleRate(SAMPLE_RATE)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build()

                AudioTrack.Builder()
                    .setAudioAttributes(attrs)
                    .setAudioFormat(fmt)
                    .setBufferSizeInBytes(minBytes)
                    .setTransferMode(AudioTrack.MODE_STREAM)
                    .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
                    .build()
            } catch (_: Throwable) {
                return@Thread
            }

            try {
                while (!Thread.currentThread().isInterrupted) {
                    voiceLock.withLock {
                        while (activeVoices.isEmpty() && silentTailChunks <= 0) {
                            try {
                                if (audioTrack.playState == AudioTrack.PLAYSTATE_PLAYING) {
                                    audioTrack.pause()
                                    audioTrack.flush()
                                }
                            } catch (_: Throwable) {
                            }
                            voiceReady.await()
                        }
                        if (activeVoices.isNotEmpty()) {
                            silentTailChunks = 14 // ~140 ms clean zero tail before pausing DAC
                        } else {
                            silentTailChunks--
                        }

                        for (i in 0 until MIX_CHUNK_SAMPLES) {
                            var acc = 0f
                            var vIdx = activeVoices.size - 1
                            while (vIdx >= 0) {
                                val v = activeVoices[vIdx]
                                if (v.delaySamples > 0) {
                                    v.delaySamples--
                                } else if (v.cursor < v.pcm.size) {
                                    acc += v.pcm[v.cursor].toFloat() * v.gain
                                    v.cursor++
                                    if (v.cursor >= v.pcm.size) {
                                        activeVoices.removeAt(vIdx)
                                    }
                                } else {
                                    activeVoices.removeAt(vIdx)
                                }
                                vIdx--
                            }
                            val sampleInt = acc.roundToInt().coerceIn(-32767, 32767)
                            mixChunk[i] = sampleInt.toShort()
                        }
                    }

                    if (audioTrack.state == AudioTrack.STATE_INITIALIZED) {
                        if (audioTrack.playState != AudioTrack.PLAYSTATE_PLAYING) {
                            audioTrack.play()
                        }
                        audioTrack.write(mixChunk, 0, MIX_CHUNK_SAMPLES, AudioTrack.WRITE_BLOCKING)
                    }
                }
            } catch (_: InterruptedException) {
                // Graceful shutdown
            } catch (_: Throwable) {
                // Audio device unavailable; degrade silently
            } finally {
                try {
                    audioTrack.stop()
                    audioTrack.release()
                } catch (_: Throwable) {
                }
            }
        }, "sena-tactile-audio-mixer")
        t.isDaemon = true
        t.priority = Thread.MAX_PRIORITY - 1
        t.start()
    }
}
