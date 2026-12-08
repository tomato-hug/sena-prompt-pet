package com.sena.promptpet.core

import android.content.Context
import android.os.Build
import android.os.SystemClock
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.HapticFeedbackConstants
import android.view.View

/**
 * Zero-I/O, low-latency linear-actuator HapticFeedback controller for Sena Input Method & Workbench.
 *
 * Uses `SenaNativePrefs.fastCachedConfig(context)` and a cached `Vibrator` handle so `ACTION_DOWN`
 * keystroke feedback completes in microseconds with zero disk reads and zero KeyStore IPC.
 */
object SenaHapticEngine {

    enum class HapticKind {
        KEY_TICK,
        ACTION_CLICK,
        SUCCESS_PULSE,
    }

    @Volatile
    private var lastHapticElapsedMs: Long = 0L

    @Volatile
    private var cachedVibrator: Vibrator? = null

    @Volatile
    private var vibratorResolved: Boolean = false

    fun hapticBadgeLabel(enabled: Boolean, isEn: Boolean): String = if (enabled) {
        if (isEn) "📳 Haptic" else "📳 轻震"
    } else {
        if (isEn) "📴 No Vib" else "📴 关震"
    }

    fun onKeystroke(context: Context, view: View? = null) {
        if (SenaNativePrefs.fastCachedConfig(context).hapticEnabled) {
            performHaptic(context, view, HapticKind.KEY_TICK, force = true)
        }
    }

    fun onLightTap(context: Context, view: View? = null) {
        if (SenaNativePrefs.fastCachedConfig(context).hapticEnabled) {
            performHaptic(context, view, HapticKind.KEY_TICK, force = true)
        }
    }

    fun onActionClick(context: Context, view: View? = null) {
        if (SenaNativePrefs.fastCachedConfig(context).hapticEnabled) {
            performHaptic(context, view, HapticKind.ACTION_CLICK, force = true)
        }
    }

    fun onOptimizationSuccess(context: Context, view: View? = null) {
        if (SenaNativePrefs.fastCachedConfig(context).hapticEnabled) {
            performHaptic(context, view, HapticKind.SUCCESS_PULSE, force = true)
        }
    }

    private fun resolveVibrator(context: Context): Vibrator? {
        if (vibratorResolved) return cachedVibrator
        val appCtx = context.applicationContext ?: context
        val vib: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val vm = appCtx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
            vm?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            appCtx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
        cachedVibrator = vib
        vibratorResolved = true
        return vib
    }

    fun performHaptic(
        context: Context,
        view: View?,
        kind: HapticKind,
        force: Boolean = false,
    ) {
        if (!force && !SenaNativePrefs.fastCachedConfig(context).hapticEnabled) return
        val now = SystemClock.elapsedRealtime()
        val minGap = if (kind == HapticKind.KEY_TICK) 12L else 28L
        if (now - lastHapticElapsedMs < minGap && kind != HapticKind.SUCCESS_PULSE) return
        lastHapticElapsedMs = now

        try {
            val vib = resolveVibrator(context)
            if (vib != null && vib.hasVibrator()) {
                val effect: VibrationEffect = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    when (kind) {
                        HapticKind.KEY_TICK -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK)
                        HapticKind.ACTION_CLICK -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK)
                        HapticKind.SUCCESS_PULSE -> if (vib.hasAmplitudeControl()) {
                            VibrationEffect.createWaveform(
                                longArrayOf(0L, 8L, 48L, 11L),
                                intArrayOf(0, 52, 0, 96),
                                -1
                            )
                        } else {
                            VibrationEffect.createPredefined(VibrationEffect.EFFECT_DOUBLE_CLICK)
                        }
                    }
                } else {
                    when (kind) {
                        HapticKind.KEY_TICK -> VibrationEffect.createOneShot(7L, 38)
                        HapticKind.ACTION_CLICK -> VibrationEffect.createOneShot(12L, 80)
                        HapticKind.SUCCESS_PULSE -> VibrationEffect.createWaveform(longArrayOf(0L, 8L, 48L, 11L), -1)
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
}
