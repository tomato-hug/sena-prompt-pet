package com.sena.promptpet.ime

import java.util.Locale
import kotlin.math.roundToInt

enum class TouchOutcomeCode(val isTrueDrop: Boolean) {
    COMMITTED_NORMAL(false),
    COMMITTED_PREEMPTED(false),
    COMMITTED_LONG_PRESS(false),
    COMMITTED_ACTION_MENU(false),
    COMMITTED_REPEAT_BACKSPACE(false),
    ACTION_MENU_PINNED(false),
    DROPPED_LAYOUT_RESET(true),
    DROPPED_SYSTEM_CANCEL(true),
    DROPPED_OUT_OF_BOUNDS(false),
    DROPPED_UNMAPPED_COORDS(true),
}

enum class TouchCancelReason {
    LAYOUT_RESET,
    SYSTEM_ACTION_CANCEL,
    MANUAL_CLEAR,
}

data class TouchSampleRecord(
    val seq: Long,
    val pointerId: Int,
    val keyId: String,
    val downX: Float,
    val downY: Float,
    val upX: Float,
    val upY: Float,
    val keyCenterX: Float,
    val keyCenterY: Float,
    val holdMicros: Long,
    val downToCommitMicros: Long,
    val outcome: TouchOutcomeCode,
)

data class TouchTelemetrySnapshot(
    val totalDownEvents: Long,
    val committedCount: Long,
    val trueDropCount: Long,
    val layoutResetDropCount: Long,
    val systemCancelDropCount: Long,
    val unmappedDropCount: Long,
    val outOfBoundsCancelCount: Long,
    val inPlaceGeometryPreserveCount: Long,
    val perceivedLagOver32MsCount: Long,
    val trueDropRatePct: Double,
    val p50CommitMs: Double,
    val p95CommitMs: Double,
    val p99CommitMs: Double,
    val meanHoldMs: Double,
    val meanCentroidDxPx: Double,
    val meanCentroidDyPx: Double,
    val verdict: String,
)

/**
 * Pure-JVM, zero-IO-blocking 256-slot ring-buffer probe for real-device IME touch diagnostics.
 *
 * Separates **True Touch Drops** (`DROPPED_LAYOUT_RESET`, `DROPPED_SYSTEM_CANCEL`, `DROPPED_UNMAPPED_COORDS`)
 * from **Perceived Render/Commit Latency** (`downToCommitMicros > 32_000`, `trueDropRatePct == 0%`),
 * and exposes formatted statistics via `adb shell dumpsys activity service ...SenaCompanionImeService`.
 */
class ImeTouchTelemetryProbe(
    val capacity: Int = 256,
) {
    private val ring = arrayOfNulls<TouchSampleRecord>(capacity.coerceAtLeast(16))
    private var writeCursor: Int = 0
    private var recordedSamples: Int = 0
    private var seqCounter: Long = 0L

    var totalDownEvents: Long = 0L
        private set
    var committedCount: Long = 0L
        private set
    var trueDropCount: Long = 0L
        private set
    var layoutResetDropCount: Long = 0L
        private set
    var systemCancelDropCount: Long = 0L
        private set
    var unmappedDropCount: Long = 0L
        private set
    var outOfBoundsCancelCount: Long = 0L
        private set
    var inPlaceGeometryPreserveCount: Long = 0L
        private set
    var perceivedLagOver32MsCount: Long = 0L
        private set

    @Synchronized
    fun reset() {
        ring.fill(null)
        writeCursor = 0
        recordedSamples = 0
        seqCounter = 0L
        totalDownEvents = 0L
        committedCount = 0L
        trueDropCount = 0L
        layoutResetDropCount = 0L
        systemCancelDropCount = 0L
        unmappedDropCount = 0L
        outOfBoundsCancelCount = 0L
        inPlaceGeometryPreserveCount = 0L
        perceivedLagOver32MsCount = 0L
    }

    @Synchronized
    fun recordInPlaceGeometryPreserved() {
        inPlaceGeometryPreserveCount++
    }

    @Synchronized
    fun recordDownAttempt(mapped: Boolean, pointerId: Int, x: Float, y: Float) {
        totalDownEvents++
        if (!mapped) {
            trueDropCount++
            unmappedDropCount++
            appendSample(
                TouchSampleRecord(
                    seq = ++seqCounter,
                    pointerId = pointerId,
                    keyId = "<unmapped>",
                    downX = x,
                    downY = y,
                    upX = x,
                    upY = y,
                    keyCenterX = x,
                    keyCenterY = y,
                    holdMicros = 0L,
                    downToCommitMicros = 0L,
                    outcome = TouchOutcomeCode.DROPPED_UNMAPPED_COORDS,
                )
            )
        }
    }

    @Synchronized
    fun recordOutcome(
        pointerId: Int,
        spec: TouchKeySpec,
        downX: Float,
        downY: Float,
        upX: Float,
        upY: Float,
        holdMicros: Long,
        downToCommitMicros: Long,
        outcome: TouchOutcomeCode,
    ) {
        when (outcome) {
            TouchOutcomeCode.COMMITTED_NORMAL,
            TouchOutcomeCode.COMMITTED_PREEMPTED,
            TouchOutcomeCode.COMMITTED_LONG_PRESS,
            TouchOutcomeCode.COMMITTED_ACTION_MENU,
            TouchOutcomeCode.COMMITTED_REPEAT_BACKSPACE -> {
                committedCount++
                if (downToCommitMicros > 32_000L && outcome != TouchOutcomeCode.COMMITTED_LONG_PRESS &&
                    outcome != TouchOutcomeCode.COMMITTED_ACTION_MENU
                ) {
                    // Only count post-gesture commit latency or non-hold overhead when hold is subtracted
                    val dispatchOverheadMicros = (downToCommitMicros - holdMicros).coerceAtLeast(0L)
                    if (dispatchOverheadMicros > 32_000L) {
                        perceivedLagOver32MsCount++
                    }
                }
            }
            TouchOutcomeCode.ACTION_MENU_PINNED -> {
                // Intentional long-press hover-to-tap pin, neither drop nor direct character commit yet
            }
            TouchOutcomeCode.DROPPED_LAYOUT_RESET -> {
                trueDropCount++
                layoutResetDropCount++
            }
            TouchOutcomeCode.DROPPED_SYSTEM_CANCEL -> {
                trueDropCount++
                systemCancelDropCount++
            }
            TouchOutcomeCode.DROPPED_OUT_OF_BOUNDS -> {
                outOfBoundsCancelCount++
            }
            TouchOutcomeCode.DROPPED_UNMAPPED_COORDS -> {
                trueDropCount++
                unmappedDropCount++
            }
        }
        appendSample(
            TouchSampleRecord(
                seq = ++seqCounter,
                pointerId = pointerId,
                keyId = spec.id,
                downX = downX,
                downY = downY,
                upX = upX,
                upY = upY,
                keyCenterX = spec.centerX,
                keyCenterY = spec.centerY,
                holdMicros = holdMicros.coerceAtLeast(0L),
                downToCommitMicros = downToCommitMicros.coerceAtLeast(0L),
                outcome = outcome,
            )
        )
    }

    private fun appendSample(record: TouchSampleRecord) {
        ring[writeCursor] = record
        writeCursor = (writeCursor + 1) % ring.size
        if (recordedSamples < ring.size) {
            recordedSamples++
        }
    }

    @Synchronized
    fun recentSamples(limit: Int = recordedSamples): List<TouchSampleRecord> {
        if (recordedSamples == 0 || limit <= 0) return emptyList()
        val count = minOf(limit, recordedSamples)
        val out = ArrayList<TouchSampleRecord>(count)
        val start = (writeCursor - count + ring.size * 2) % ring.size
        for (i in 0 until count) {
            val item = ring[(start + i) % ring.size]
            if (item != null) out.add(item)
        }
        return out
    }

    @Synchronized
    fun snapshot(): TouchTelemetrySnapshot {
        val samples = recentSamples()
        val committedSamples = samples.filter { !it.outcome.isTrueDrop && it.outcome != TouchOutcomeCode.DROPPED_OUT_OF_BOUNDS }
        val overheadMillis = committedSamples
            .map { ((it.downToCommitMicros - it.holdMicros).coerceAtLeast(0L)) / 1000.0 }
            .sorted()
        val holdMillis = committedSamples.map { it.holdMicros / 1000.0 }

        fun percentile(sorted: List<Double>, p: Double): Double {
            if (sorted.isEmpty()) return 0.0
            val idx = ((sorted.size - 1) * p).roundToInt().coerceIn(0, sorted.size - 1)
            return sorted[idx]
        }

        val p50 = percentile(overheadMillis, 0.50)
        val p95 = percentile(overheadMillis, 0.95)
        val p99 = percentile(overheadMillis, 0.99)
        val meanHold = if (holdMillis.isEmpty()) 0.0 else holdMillis.average()
        val meanDx = if (committedSamples.isEmpty()) 0.0 else committedSamples.map { (it.downX - it.keyCenterX).toDouble() }.average()
        val meanDy = if (committedSamples.isEmpty()) 0.0 else committedSamples.map { (it.downY - it.keyCenterY).toDouble() }.average()
        val dropRate = if (totalDownEvents <= 0L) 0.0 else (trueDropCount.toDouble() * 100.0 / totalDownEvents.toDouble())

        val verdict = when {
            trueDropRate(totalDownEvents, trueDropCount) > 0.2 -> "TRUE_TOUCH_DROP"
            p95 > 32.0 -> "PERCEIVED_RENDER_LAG"
            else -> "HEALTHY"
        }

        return TouchTelemetrySnapshot(
            totalDownEvents = totalDownEvents,
            committedCount = committedCount,
            trueDropCount = trueDropCount,
            layoutResetDropCount = layoutResetDropCount,
            systemCancelDropCount = systemCancelDropCount,
            unmappedDropCount = unmappedDropCount,
            outOfBoundsCancelCount = outOfBoundsCancelCount,
            inPlaceGeometryPreserveCount = inPlaceGeometryPreserveCount,
            perceivedLagOver32MsCount = perceivedLagOver32MsCount,
            trueDropRatePct = dropRate,
            p50CommitMs = p50,
            p95CommitMs = p95,
            p99CommitMs = p99,
            meanHoldMs = meanHold,
            meanCentroidDxPx = meanDx,
            meanCentroidDyPx = meanDy,
            verdict = verdict,
        )
    }

    private fun trueDropRate(downs: Long, drops: Long): Double =
        if (downs <= 0L) 0.0 else (drops.toDouble() * 100.0 / downs.toDouble())

    @Synchronized
    fun formatReport(tailCount: Int = 12): String {
        val snap = snapshot()
        val sb = StringBuilder(1024)
        sb.appendLine("=== Sena IME Touch Telemetry Probe (256-Slot Ring) ===")
        sb.appendLine(
            String.format(
                Locale.ROOT,
                "verdict=%s | downs=%d | committed=%d | trueDrops=%d (%.2f%%) | outOfBoundsCancel=%d | inPlaceRelayoutSaved=%d",
                snap.verdict,
                snap.totalDownEvents,
                snap.committedCount,
                snap.trueDropCount,
                snap.trueDropRatePct,
                snap.outOfBoundsCancelCount,
                snap.inPlaceGeometryPreserveCount,
            )
        )
        sb.appendLine(
            String.format(
                Locale.ROOT,
                "dropBreakdown: layoutReset=%d | systemCancel=%d | unmapped=%d | lagOver32ms=%d",
                snap.layoutResetDropCount,
                snap.systemCancelDropCount,
                snap.unmappedDropCount,
                snap.perceivedLagOver32MsCount,
            )
        )
        sb.appendLine(
            String.format(
                Locale.ROOT,
                "dispatchOverheadMs: P50=%.2f | P95=%.2f | P99=%.2f | meanHoldMs=%.2f | centroidBiasPx=(%.1f, %.1f)",
                snap.p50CommitMs,
                snap.p95CommitMs,
                snap.p99CommitMs,
                snap.meanHoldMs,
                snap.meanCentroidDxPx,
                snap.meanCentroidDyPx,
            )
        )
        val recent = recentSamples(tailCount)
        if (recent.isNotEmpty()) {
            sb.appendLine("recentSamples(${recent.size}):")
            for (r in recent) {
                sb.appendLine(
                    String.format(
                        Locale.ROOT,
                        "  #%d pid=%d key=%s down=(%.0f,%.0f) up=(%.0f,%.0f) hold=%.1fms total=%.1fms -> %s",
                        r.seq,
                        r.pointerId,
                        r.keyId,
                        r.downX,
                        r.downY,
                        r.upX,
                        r.upY,
                        r.holdMicros / 1000.0,
                        r.downToCommitMicros / 1000.0,
                        r.outcome.name,
                    )
                )
            }
        }
        return sb.toString()
    }
}
