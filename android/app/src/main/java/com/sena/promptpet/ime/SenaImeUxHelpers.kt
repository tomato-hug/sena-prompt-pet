package com.sena.promptpet.ime

import com.sena.promptpet.core.ImeKeyboardLayout
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Pure-JVM specification for 9-Key T9 Long-Press Single-Row Quick Selection Bubbles.
 *
 * Confirmed UX spec:
 * - Single-row layout containing ONLY digits + lowercase letters (for keys 2-9) or
 *   punctuation + digit '1' (for key 1), maximizing touch target size.
 * - Default center-aligned digit is pre-highlighted on popup open.
 * - Sliding down past [CANCEL_SLIDE_DOWN_DP] cancels selection cleanly.
 */
data class T9LongPressMenuSpec(
    val keyChar: Char,
    val options: List<String>,
    val defaultIndex: Int,
) {
    companion object {
        const val LONG_PRESS_DELAY_MS = 350L
        const val CANCEL_SLIDE_DOWN_DP = 24f

        fun forKey(keyChar: Char, isComposing: Boolean): T9LongPressMenuSpec? = when (keyChar) {
            '1' -> if (isComposing) {
                T9LongPressMenuSpec('1', listOf("1", "，", "。", "？", "！"), defaultIndex = 0)
            } else {
                T9LongPressMenuSpec('1', listOf("。", "？", "1", "！", "、", "@"), defaultIndex = 2)
            }
            '2' -> T9LongPressMenuSpec('2', listOf("a", "b", "2", "c"), defaultIndex = 2)
            '3' -> T9LongPressMenuSpec('3', listOf("d", "e", "3", "f"), defaultIndex = 2)
            '4' -> T9LongPressMenuSpec('4', listOf("g", "h", "4", "i"), defaultIndex = 2)
            '5' -> T9LongPressMenuSpec('5', listOf("j", "k", "5", "l"), defaultIndex = 2)
            '6' -> T9LongPressMenuSpec('6', listOf("m", "n", "6", "o"), defaultIndex = 2)
            '7' -> T9LongPressMenuSpec('7', listOf("p", "q", "7", "r", "s"), defaultIndex = 2)
            '8' -> T9LongPressMenuSpec('8', listOf("t", "u", "8", "v"), defaultIndex = 2)
            '9' -> T9LongPressMenuSpec('9', listOf("w", "x", "9", "y", "z"), defaultIndex = 2)
            else -> null
        }

        /**
         * Maps horizontal/vertical finger offset relative to the long-press anchor into
         * an option index, or `null` if the user slid down past [cancelThresholdPx] to cancel.
         */
        fun resolveSelectedIndex(
            optionCount: Int,
            defaultIndex: Int,
            deltaXPx: Float,
            deltaYPx: Float,
            cellWidthPx: Float,
            cancelThresholdPx: Float,
        ): Int? {
            if (optionCount <= 0) return null
            if (deltaYPx > cancelThresholdPx) return null
            val safeCellWidth = cellWidthPx.coerceAtLeast(1f)
            val step = (deltaXPx / safeCellWidth).roundToInt()
            return (defaultIndex + step).coerceIn(0, optionCount - 1)
        }
    }
}

/**
 * Pure-JVM horizontal stage roaming & correction reaction controller for Sena's top bar.
 *
 * Keeps Sena bounded within `[0f, (stageWidthPx - avatarWidthPx).coerceAtLeast(0f)]`,
 * flips horizontal facing direction cleanly, and triggers correction reactions on rapid backspaces,
 * clear, or undo.
 */
class SenaRoamingStageController {

    var stageWidthPx: Float = 0f
        private set
    var avatarWidthPx: Float = 0f
        private set
    var currentXPx: Float = 0f
        private set
    var targetXPx: Float = 0f
        private set
    var facingRight: Boolean = true
        private set

    private var consecutiveBackspaces: Int = 0
    private var lastBackspaceAtMs: Long = 0L
    private var correctionUntilMs: Long = 0L
    private var stepSeed: Int = 0

    val maxXPx: Float
        get() = (stageWidthPx - avatarWidthPx).coerceAtLeast(0f)

    fun updateBounds(stageWidth: Float, avatarWidth: Float) {
        stageWidthPx = stageWidth.coerceAtLeast(0f)
        avatarWidthPx = avatarWidth.coerceAtLeast(0f)
        val cap = maxXPx
        currentXPx = currentXPx.coerceIn(0f, cap)
        targetXPx = targetXPx.coerceIn(0f, cap)
    }

    fun resetToFarLeft() {
        currentXPx = 0f
        targetXPx = 0f
        facingRight = true
    }

    fun pickNextTarget(minStepPx: Float = MIN_STAGE_TRAVEL_PX): Float {
        val cap = maxXPx
        if (cap <= minStepPx) {
            targetXPx = cap * 0.5f
            return targetXPx
        }
        // Deterministic pseudo-random patrol waypoints across [0, cap] avoiding tiny jitter
        val fractions = floatArrayOf(0.82f, 0.14f, 0.58f, 0.05f, 0.92f, 0.35f)
        var candidate = targetXPx
        for (attempt in fractions.indices) {
            val idx = (stepSeed + attempt) % fractions.size
            val proposed = (cap * fractions[idx]).coerceIn(0f, cap)
            if (abs(proposed - currentXPx) >= minStepPx) {
                candidate = proposed
                stepSeed = idx + 1
                break
            }
        }
        if (abs(candidate - currentXPx) < minStepPx) {
            candidate = if (currentXPx > cap * 0.5f) 0f else cap
        }
        targetXPx = candidate
        facingRight = targetXPx >= currentXPx
        return targetXPx
    }

    /**
     * Advances roaming position by [dtMs]. Returns `true` if Sena arrived at [targetXPx].
     */
    fun step(dtMs: Long, speedPxPerSec: Float): Boolean {
        val cap = maxXPx
        currentXPx = currentXPx.coerceIn(0f, cap)
        targetXPx = targetXPx.coerceIn(0f, cap)
        val diff = targetXPx - currentXPx
        if (abs(diff) <= 1f) {
            currentXPx = targetXPx
            return true
        }
        facingRight = diff >= 0f
        val maxMove = (speedPxPerSec.coerceAtLeast(1f) * dtMs.coerceIn(0L, 100L)) / 1000f
        if (abs(diff) <= maxMove) {
            currentXPx = targetXPx
            return true
        }
        currentXPx += if (diff > 0f) maxMove else -maxMove
        return false
    }

    fun onBackspaceTap(nowMs: Long): Boolean {
        if (nowMs - lastBackspaceAtMs <= RAPID_BACKSPACE_WINDOW_MS) {
            consecutiveBackspaces++
        } else {
            consecutiveBackspaces = 1
        }
        lastBackspaceAtMs = nowMs
        if (consecutiveBackspaces >= RAPID_BACKSPACE_TRIGGER_COUNT) {
            consecutiveBackspaces = 0
            correctionUntilMs = nowMs + CORRECTION_REACT_DURATION_MS
            return true
        }
        return false
    }

    fun onNonBackspaceKeystroke() {
        consecutiveBackspaces = 0
    }

    fun triggerCorrectionReaction(nowMs: Long) {
        consecutiveBackspaces = 0
        correctionUntilMs = nowMs + CORRECTION_REACT_DURATION_MS
    }

    fun isInCorrectionReaction(nowMs: Long): Boolean = nowMs < correctionUntilMs

    fun shouldAnimateStage(
        animatorDurationScale: Float,
        isPowerSaveMode: Boolean,
        clingState: WallClingState,
    ): Boolean {
        if (animatorDurationScale <= 0f || isPowerSaveMode) return false
        return when (clingState) {
            WallClingState.HIDDEN,
            WallClingState.CLING_DORMANT_STILL -> false
            else -> true
        }
    }

    /**
     * Updates roaming track bounds for a horizontally exclusive two-zone stage row
     * (`[ avatarRoamTrack | inlineHintTv ]`) and immediately clamps [currentXPx] & [targetXPx]
     * so `AvatarRect ∩ HintTextRect == 0 px²` across every dynamic resize (`[撤回]` show/hide or hint text change).
     */
    fun applyExclusiveTwoZoneBounds(
        stageTotalWidthPx: Int,
        hintWidthPx: Int,
        gapPx: Int,
        avatarWidth: Float,
    ): Float {
        val exclusiveTrackW = computeExclusiveTrackWidth(
            stageTotalWidthPx = stageTotalWidthPx,
            hintWidthPx = hintWidthPx,
            gapPx = gapPx,
        )
        updateBounds(exclusiveTrackW.toFloat(), avatarWidth)
        return currentXPx
    }

    companion object {
        const val MIN_STAGE_TRAVEL_PX = 24f
        const val RAPID_BACKSPACE_WINDOW_MS = 1_500L
        const val RAPID_BACKSPACE_TRIGGER_COUNT = 3
        const val CORRECTION_REACT_DURATION_MS = 900L

        fun computeExclusiveTrackWidth(
            stageTotalWidthPx: Int,
            hintWidthPx: Int,
            gapPx: Int,
        ): Int {
            val safeTotal = stageTotalWidthPx.coerceAtLeast(0)
            if (hintWidthPx <= 0) return safeTotal
            return (safeTotal - hintWidthPx - gapPx.coerceAtLeast(0)).coerceAtLeast(0)
        }

        fun shouldMergeShortHintIntoOptimizeButton(
            stageTotalWidthPx: Int,
            compactThresholdPx: Int,
        ): Boolean = stageTotalWidthPx in 1 until compactThresholdPx

        fun hasHorizontalOverlap(
            avatarLeftPx: Float,
            avatarWidthPx: Float,
            hintLeftPx: Float,
            hintWidthPx: Float,
        ): Boolean {
            if (avatarWidthPx <= 0f || hintWidthPx <= 0f) return false
            val avatarRight = avatarLeftPx + avatarWidthPx
            val hintRight = hintLeftPx + hintWidthPx
            return minOf(avatarRight, hintRight) > maxOf(avatarLeftPx, hintLeftPx)
        }
    }
}

data class ActionLongPressOption(
    val id: String,
    val label: String,
)

/**
 * Pure-JVM specification for Action-Key (`[中/英]`) 280ms Bidirectional Keyboard Layout Switcher Popup.
 *
 * Supports two complementary ergonomic paths without penalizing `< 280ms` short-tap Zh/En toggle:
 * 1. **One-Stroke Hold & Slide**: Hold `280ms`, slide horizontally onto `[ 九宫格 | 26键 | 双拼 ]`, and lift to commit immediately.
 * 2. **Stationary Lift -> Pin-to-Tap**: Hold `280ms` and lift without sliding (`!movedPastSlop`), keeping the touchable
 *    popup open for [PINNED_POPUP_AUTO_DISMISS_MS] so the user can tap any target pill directly.
 */
data class ActionLongPressMenuSpec(
    val options: List<ActionLongPressOption>,
    val anchorIndex: Int,
    val preferredSwitchIndex: Int,
) {
    companion object {
        const val LONG_PRESS_DELAY_MS = 280L
        const val PINNED_POPUP_AUTO_DISMISS_MS = 2_800L
        const val CANCEL_SLIDE_DOWN_DP = 28f

        const val OPT_T9 = "t9"
        const val OPT_QWERTY = "qwerty"
        const val OPT_SHUANGPIN = "shuangpin"

        fun chineseLayoutSwitcher(
            activeChineseLayout: ImeKeyboardLayout,
        ): ActionLongPressMenuSpec {
            val opts = listOf(
                ActionLongPressOption(OPT_T9, "九宫格"),
                ActionLongPressOption(OPT_QWERTY, "26键"),
                ActionLongPressOption(OPT_SHUANGPIN, "双拼"),
            )
            val currentIdx = when (activeChineseLayout) {
                ImeKeyboardLayout.T9_PINYIN -> 0
                ImeKeyboardLayout.SHUANGPIN_XIAOHE, ImeKeyboardLayout.SHUANGPIN_ZIRANMA -> 2
                else -> 1
            }
            val oppositePrimaryIdx = if (currentIdx == 0) 1 else 0
            return ActionLongPressMenuSpec(
                options = opts,
                anchorIndex = currentIdx,
                preferredSwitchIndex = oppositePrimaryIdx,
            )
        }

        fun resolveSlideIndex(
            optionCount: Int,
            anchorIndex: Int,
            deltaXPx: Float,
            deltaYPx: Float,
            cellWidthPx: Float,
            cancelThresholdPx: Float,
        ): Int? {
            if (optionCount <= 0) return null
            if (deltaYPx > cancelThresholdPx) return null
            val safeCellWidth = cellWidthPx.coerceAtLeast(1f)
            val step = (deltaXPx / safeCellWidth).roundToInt()
            return (anchorIndex + step).coerceIn(0, optionCount - 1)
        }
    }
}

enum class SelectionSyncAction {
    NO_OP,
    EXTERNAL_CURSOR_RESET_COMPOSING,
}

/**
 * Pure-JVM local Editor Cursor, Composing-Span & Committed-Tail Tracker inspired by
 * `Helium314/HeliBoard` (`RichInputConnection`), `fcitx5-android` (`CursorTracker`), and `osfans/trime`.
 *
 * Eliminates synchronous cross-process `InputConnection` Binder read IPCs (`getTextBeforeCursor`,
 * `getSelectedText`) from the per-keystroke / per-commit / 56ms-repeat-backspace hot path,
 * deduplicates identical `setComposingText` calls, enables in-place `finishComposingText()` commits
 * when composing text already matches the commit string, and detects external cursor moves or
 * host-app input clearing (`onUpdateSelection`) so stale Pinyin compositions never leak.
 */
class ImeEditorStateTracker(
    private val maxTailChars: Int = 24,
) {
    var selStart: Int = -1
        private set
    var selEnd: Int = -1
        private set
    var lastSentComposingText: String = ""
        private set

    var ipcComposingSkippedCount: Long = 0L
        private set
    var inPlaceFinishCommitCount: Long = 0L
        private set
    var externalComposingResetCount: Long = 0L
        private set

    private val expectedCursorEnds = ArrayDeque<Int>(16)
    private val committedTail = StringBuilder(maxTailChars + 8)

    val hasActiveSelection: Boolean
        get() = selStart >= 0 && selEnd >= 0 && selStart != selEnd

    fun committedTailString(): String = committedTail.toString()

    fun onStartEditor(
        initialSelStart: Int,
        initialSelEnd: Int,
        initialBeforeCursor: String? = null,
    ) {
        selStart = initialSelStart
        selEnd = initialSelEnd
        lastSentComposingText = ""
        expectedCursorEnds.clear()
        committedTail.setLength(0)
        if (!initialBeforeCursor.isNullOrEmpty()) {
            appendCommittedTail(initialBeforeCursor)
        }
    }

    /**
     * Returns `true` ONLY when [nextComposing] differs from [lastSentComposingText],
     * skipping redundant `InputConnection.setComposingText` Binder IPC calls.
     */
    fun shouldDispatchComposingText(nextComposing: String): Boolean {
        if (nextComposing == lastSentComposingText) {
            ipcComposingSkippedCount++
            return false
        }
        return true
    }

    fun onComposingTextDispatched(nextComposing: String) {
        val prevLen = lastSentComposingText.length
        lastSentComposingText = nextComposing
        if (selStart >= 0 && selEnd >= 0) {
            val baseStart = if (prevLen > 0) (minOf(selStart, selEnd) - prevLen).coerceAtLeast(0) else minOf(selStart, selEnd)
            val predictedEnd = baseStart + nextComposing.length
            selStart = predictedEnd
            selEnd = predictedEnd
            enqueueExpectedCursorEnd(predictedEnd)
        }
    }

    /**
     * Fast-path from `fcitx5-android` & `osfans/trime`: when active composing text in the host editor
     * is already identical to [committedText] (e.g. English word or raw ASCII commit), calling
     * `ic.finishComposingText()` commits in-place without tearing down and re-inserting text spans.
     */
    fun canFinishComposingInPlace(committedText: String): Boolean =
        committedText.isNotEmpty() && lastSentComposingText == committedText

    fun onTextCommitted(committedText: String, finishedInPlace: Boolean = false) {
        val prevCompLen = lastSentComposingText.length
        lastSentComposingText = ""
        if (finishedInPlace) {
            inPlaceFinishCommitCount++
        }
        if (committedText.isNotEmpty()) {
            appendCommittedTail(committedText)
        }
        if (selStart >= 0 && selEnd >= 0) {
            val replaceStart = if (prevCompLen > 0) {
                (minOf(selStart, selEnd) - prevCompLen).coerceAtLeast(0)
            } else {
                minOf(selStart, selEnd)
            }
            val predictedEnd = replaceStart + committedText.length
            selStart = predictedEnd
            selEnd = predictedEnd
            enqueueExpectedCursorEnd(predictedEnd)
        }
    }

    fun onComposingCleared() {
        val prevCompLen = lastSentComposingText.length
        lastSentComposingText = ""
        if (prevCompLen > 0 && selStart >= 0) {
            val predictedEnd = (minOf(selStart, selEnd) - prevCompLen).coerceAtLeast(0)
            selStart = predictedEnd
            selEnd = predictedEnd
            enqueueExpectedCursorEnd(predictedEnd)
        }
    }

    fun onBackspaceDeletedCommitted(codeUnitsDeleted: Int = 1) {
        lastSentComposingText = ""
        if (hasActiveSelection) {
            val collapsed = minOf(selStart, selEnd).coerceAtLeast(0)
            selStart = collapsed
            selEnd = collapsed
            enqueueExpectedCursorEnd(collapsed)
            return
        }
        if (codeUnitsDeleted > 0 && committedTail.isNotEmpty()) {
            val drop = minOf(codeUnitsDeleted, committedTail.length)
            committedTail.delete(committedTail.length - drop, committedTail.length)
        }
        if (selStart > 0) {
            val nextPos = (selStart - codeUnitsDeleted.coerceAtLeast(1)).coerceAtLeast(0)
            selStart = nextPos
            selEnd = nextPos
            enqueueExpectedCursorEnd(nextPos)
        }
    }

    /**
     * Zero-IPC check for double-space-to-period (`"a "` -> `"a。"` / `"a. "`):
     * returns `true` if the local committed tail ends with a non-whitespace char followed by `' '`.
     */
    fun canConvertDoubleSpaceToPeriod(): Boolean {
        val len = committedTail.length
        if (len < 2) return false
        return committedTail[len - 1] == ' ' && !committedTail[len - 2].isWhitespace()
    }

    fun onDoubleSpaceConvertedToPeriod(periodText: String) {
        if (committedTail.isNotEmpty() && committedTail.last() == ' ') {
            committedTail.deleteCharAt(committedTail.length - 1)
        }
        appendCommittedTail(periodText)
        if (selStart >= 1) {
            val nextPos = (selStart - 1 + periodText.length).coerceAtLeast(0)
            selStart = nextPos
            selEnd = nextPos
            enqueueExpectedCursorEnd(nextPos)
        }
    }

    /**
     * Reconciles asynchronous `InputMethodService.onUpdateSelection` callbacks from the host editor:
     * - Consumes predicted cursor updates caused by our own `setComposingText` / `commitText` (`NO_OP`).
     * - Detects external cursor jumps outside `[candidatesStart, candidatesEnd]` or host-app field
     *   clears (e.g. user tapped WeChat Send button while Pinyin was composing) -> `EXTERNAL_CURSOR_RESET_COMPOSING`.
     */
    fun onUpdateSelection(
        @Suppress("UNUSED_PARAMETER") oldSelStart: Int,
        @Suppress("UNUSED_PARAMETER") oldSelEnd: Int,
        newSelStart: Int,
        newSelEnd: Int,
        candidatesStart: Int,
        candidatesEnd: Int,
        isEngineComposing: Boolean,
    ): SelectionSyncAction {
        selStart = newSelStart
        selEnd = newSelEnd

        if (newSelStart == newSelEnd) {
            val matchIdx = expectedCursorEnds.indexOf(newSelEnd)
            if (matchIdx >= 0) {
                repeat(matchIdx + 1) {
                    if (expectedCursorEnds.isNotEmpty()) expectedCursorEnds.removeFirst()
                }
                return SelectionSyncAction.NO_OP
            }
        }

        if (!isEngineComposing) {
            if (newSelStart == 0 && newSelEnd == 0) {
                committedTail.setLength(0)
            }
            lastSentComposingText = ""
            return SelectionSyncAction.NO_OP
        }

        // Case 1: Host app cleared the input box while IME had an active composing span (e.g. tapped Send / Clear)
        val hostClearedField = newSelStart == 0 &&
            newSelEnd == 0 &&
            candidatesStart < 0 &&
            candidatesEnd < 0 &&
            lastSentComposingText.isNotEmpty()

        // Case 2: User explicitly tapped or selected outside the active composing span
        val jumpedOutsideComposingSpan = candidatesStart >= 0 &&
            candidatesEnd > candidatesStart &&
            (newSelStart < candidatesStart || newSelEnd > candidatesEnd || newSelStart != newSelEnd)

        if (hostClearedField || jumpedOutsideComposingSpan) {
            lastSentComposingText = ""
            expectedCursorEnds.clear()
            if (newSelStart == 0 && newSelEnd == 0) {
                committedTail.setLength(0)
            }
            externalComposingResetCount++
            return SelectionSyncAction.EXTERNAL_CURSOR_RESET_COMPOSING
        }

        return SelectionSyncAction.NO_OP
    }

    private fun enqueueExpectedCursorEnd(pos: Int) {
        if (expectedCursorEnds.size >= 16) {
            expectedCursorEnds.removeFirst()
        }
        expectedCursorEnds.addLast(pos)
    }

    private fun appendCommittedTail(text: String) {
        committedTail.append(text)
        if (committedTail.length > maxTailChars) {
            committedTail.delete(0, committedTail.length - maxTailChars)
        }
    }
}
