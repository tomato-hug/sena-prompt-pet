package com.sena.promptpet.ime

import android.content.Context
import android.os.Handler
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.widget.LinearLayout
import kotlin.math.abs
import kotlin.math.hypot

enum class TouchKeyKind {
    QWERTY_LETTER,
    T9_CELL,
    ACTION_TAP,
    REPEAT_BACKSPACE,
}

data class TouchKeySpec(
    val id: String,
    val kind: TouchKeyKind,
    val left: Float,
    val top: Float,
    val right: Float,
    val bottom: Float,
    val primaryChar: Char = '\u0000',
    val previewLabel: String = "",
    val secondaryToken: String? = null,
    val onTapAction: (() -> Unit)? = null,
    val actionMenuProvider: (() -> ActionLongPressMenuSpec?)? = null,
) {
    val width: Float get() = (right - left).coerceAtLeast(1f)
    val height: Float get() = (bottom - top).coerceAtLeast(1f)
    val centerX: Float get() = (left + right) * 0.5f
    val centerY: Float get() = (top + bottom) * 0.5f

    fun containsCore(x: Float, y: Float, coreRatio: Float = 0.75f): Boolean {
        val marginX = width * ((1f - coreRatio) * 0.5f)
        val marginY = height * ((1f - coreRatio) * 0.5f)
        return x >= left + marginX && x <= right - marginX &&
            y >= top + marginY && y <= bottom - marginY
    }
}

interface TouchTimerScheduler {
    fun postDelayed(token: Any, delayMs: Long, action: () -> Unit)
    fun cancel(token: Any)
    fun cancelAll()
}

class AndroidHandlerTouchScheduler(
    private val handler: Handler,
) : TouchTimerScheduler {
    private val activeTokens = HashSet<Any>()

    override fun postDelayed(token: Any, delayMs: Long, action: () -> Unit) {
        handler.removeCallbacksAndMessages(token)
        activeTokens.add(token)
        val runnable = Runnable {
            activeTokens.remove(token)
            action()
        }
        handler.postAtTime(runnable, token, SystemClock.uptimeMillis() + delayMs.coerceAtLeast(0L))
    }

    override fun cancel(token: Any) {
        activeTokens.remove(token)
        handler.removeCallbacksAndMessages(token)
    }

    override fun cancelAll() {
        for (tok in activeTokens.toList()) {
            handler.removeCallbacksAndMessages(tok)
        }
        activeTokens.clear()
    }
}

interface KeyboardTouchCallbacks {
    fun currentValidNextLettersMask(): Int
    fun isPinyinComposing(): Boolean
    fun onKeyDownHaptic(spec: TouchKeySpec)
    fun onSlideOrPopupTickHaptic(spec: TouchKeySpec)
    fun onLongPressSecondaryHaptic(spec: TouchKeySpec)
    fun onKeyVisualPressedChanged(keyId: String, pressed: Boolean)
    fun onShowQwertyKeyPreview(spec: TouchKeySpec, displayLabel: String, isSecondary: Boolean)
    fun onHideQwertyKeyPreview()
    fun onShowT9LongPressPopup(spec: TouchKeySpec, menuSpec: T9LongPressMenuSpec, selectedIndex: Int?)
    fun onUpdateT9LongPressPopupSelection(selectedIndex: Int?)
    fun onDismissT9LongPressPopup()
    fun onCommitQwertyLetter(ch: Char)
    fun onCommitSecondaryToken(token: String)
    fun onCommitT9Tap(spec: TouchKeySpec)
    fun onCommitT9PopupToken(token: String)
    fun onTriggerBackspace()
    fun onTriggerBackspaceRepeat() {
        onTriggerBackspace()
    }
    fun onShowActionLongPressPopup(spec: TouchKeySpec, menuSpec: ActionLongPressMenuSpec, selectedIndex: Int?) {}
    fun onUpdateActionLongPressPopupSelection(selectedIndex: Int?) {}
    fun onPinActionLongPressPopupForTap(spec: TouchKeySpec, menuSpec: ActionLongPressMenuSpec, highlightedIndex: Int) {}
    fun onDismissActionLongPressPopup() {}
    fun onCommitActionLongPressOption(option: ActionLongPressOption) {}
}

class KeyboardTouchPlaneController(
    private val scheduler: TouchTimerScheduler,
    private val callbacks: KeyboardTouchCallbacks,
    var touchSlopPx: Float = 22f,
    var boundaryBiasPx: Float = 16f,
    var outOfDeckCancelMarginPx: Float = 64f,
    var t9PopupCellWidthPx: Float = 108f,
    var actionPopupCellWidthPx: Float = 152f,
    var t9SlideCancelDownPx: Float = 64f,
    var t9OutOfKeyCancelMarginPx: Float = 72f,
    val telemetryProbe: ImeTouchTelemetryProbe? = null,
) {
    companion object {
        const val QWERTY_LONG_PRESS_MS = 300L
        const val T9_LONG_PRESS_MS = T9LongPressMenuSpec.LONG_PRESS_DELAY_MS
        const val ACTION_LONG_PRESS_MS = ActionLongPressMenuSpec.LONG_PRESS_DELAY_MS
        const val BACKSPACE_REPEAT_INITIAL_MS = 340L
        const val BACKSPACE_REPEAT_STEP_MS = 56L

        val QWERTY_SECONDARY_TOKENS: Map<Char, String> = mapOf(
            'q' to "1", 'w' to "2", 'e' to "3", 'r' to "4", 't' to "5",
            'y' to "6", 'u' to "7", 'i' to "8", 'o' to "9", 'p' to "0",
            'a' to "@", 's' to "#", 'd' to "¥", 'f' to "%", 'g' to "&",
            'h' to "-", 'j' to "+", 'k' to "（", 'l' to "）",
            'z' to "*", 'x' to "“", 'c' to "”", 'v' to "：", 'b' to "；",
            'n' to "！", 'm' to "？",
        )
    }

    private class PointerSlot(
        val pointerId: Int,
        var initialSpec: TouchKeySpec,
        val downX: Float,
        val downY: Float,
        val downNano: Long,
    ) {
        var currentSpec: TouchKeySpec? = initialSpec
        var lastX: Float = downX
        var lastY: Float = downY
        var lastResolvedX: Float = downX
        var lastResolvedY: Float = downY
        var committed: Boolean = false
        var cancelled: Boolean = false
        var movedPastSlop: Boolean = false
        var qwertySecondaryActive: Boolean = false
        var t9MenuSpec: T9LongPressMenuSpec? = null
        var t9SelectedIdx: Int? = null
        var actionMenuSpec: ActionLongPressMenuSpec? = null
        var actionSelectedIdx: Int? = null
        val timerToken = Any()
    }

    private val keys = ArrayList<TouchKeySpec>(48)
    private var deckMinX: Float = 0f
    private var deckMinY: Float = 0f
    private var deckMaxX: Float = 0f
    private var deckMaxY: Float = 0f

    private val activePointers = LinkedHashMap<Int, PointerSlot>(4)
    private val pressedKeyRefCounts = HashMap<String, Int>(8)

    val registeredKeyCount: Int
        get() = keys.size

    val hasActivePointers: Boolean
        get() = activePointers.isNotEmpty()

    /**
     * Updates registered key bounds. When [preserveInFlightPointers] is `true` (e.g. an `onLayout` pass
     * triggered by top-bar height / candidate-bar updates without changing the active keyboard topology),
     * active pointers are rebound in-place so in-flight presses NEVER suffer mid-stroke `cancelAllActivePointers()`.
     */
    fun setKeys(
        newKeys: List<TouchKeySpec>,
        deckWidth: Float = 0f,
        deckHeight: Float = 0f,
        preserveInFlightPointers: Boolean = true,
    ) {
        val byId = if (preserveInFlightPointers && activePointers.isNotEmpty() && newKeys.isNotEmpty()) {
            newKeys.associateBy { it.id }
        } else {
            null
        }
        val canPreserveAll = byId != null && activePointers.values.all { slot ->
            val next = byId[slot.initialSpec.id]
            next != null && next.kind == slot.initialSpec.kind
        }

        if (!canPreserveAll && activePointers.isNotEmpty()) {
            cancelAllActivePointers(TouchCancelReason.LAYOUT_RESET)
        }

        keys.clear()
        keys.addAll(newKeys)
        if (newKeys.isEmpty()) {
            deckMinX = 0f
            deckMinY = 0f
            deckMaxX = deckWidth
            deckMaxY = deckHeight
        } else {
            deckMinX = minOf(0f, newKeys.minOf { it.left })
            deckMinY = minOf(0f, newKeys.minOf { it.top })
            deckMaxX = maxOf(deckWidth, newKeys.maxOf { it.right })
            deckMaxY = maxOf(deckHeight, newKeys.maxOf { it.bottom })
        }

        if (canPreserveAll && byId != null) {
            for (slot in activePointers.values) {
                slot.initialSpec = byId.getValue(slot.initialSpec.id)
                val curId = slot.currentSpec?.id
                if (curId != null) {
                    slot.currentSpec = byId[curId]
                }
            }
            telemetryProbe?.recordInPlaceGeometryPreserved()
        }
    }

    /**
     * Resolves `(x, y)` to the best [TouchKeySpec] with **0% dead zones** inside the keyboard deck,
     * applying Dynamic Pinyin Next-Letter Bias ONLY in the ambiguous outer rim / inter-key seam.
     */
    fun resolveTargetAt(
        x: Float,
        y: Float,
        validNextLetterMask: Int = callbacks.currentValidNextLettersMask(),
    ): TouchKeySpec? {
        if (keys.isEmpty()) return null
        if (y < deckMinY - outOfDeckCancelMarginPx || y > deckMaxY + outOfDeckCancelMarginPx ||
            x < deckMinX - outOfDeckCancelMarginPx || x > deckMaxX + outOfDeckCancelMarginPx
        ) {
            return null
        }

        // 1. Central 75% core fast-path: deliberate center press is 100% immune to dynamic bias
        for (i in keys.indices) {
            val k = keys[i]
            if (k.containsCore(x, y, coreRatio = 0.75f)) {
                return k
            }
        }

        // 2. Seam / gutter / outer-rim partitioning with optional linguistic next-letter bias
        var bestKey: TouchKeySpec? = null
        var bestScore = Float.POSITIVE_INFINITY
        val biasReachPx = boundaryBiasPx * 2.0f

        for (i in keys.indices) {
            val k = keys[i]
            val dx = maxOf(k.left - x, 0f, x - k.right)
            val dy = maxOf(k.top - y, 0f, y - k.bottom)
            val rectDist = hypot(dx, dy)

            val baseScore = if (rectDist == 0f) {
                val edgeDepth = minOf(x - k.left, k.right - x, y - k.top, k.bottom - y)
                -edgeDepth
            } else {
                rectDist
            }

            var effectiveScore = baseScore
            if (validNextLetterMask != 0 &&
                k.kind == TouchKeyKind.QWERTY_LETTER &&
                rectDist <= biasReachPx
            ) {
                val lower = k.primaryChar.lowercaseChar()
                if (lower in 'a'..'z') {
                    val bit = 1 shl (lower - 'a')
                    if ((validNextLetterMask and bit) != 0) {
                        // Across a Voronoi seam midline, signed-distance delta grows as 2 * displacement,
                        // so 2 * boundaryBiasPx shifts the effective seam midline by up to boundaryBiasPx.
                        effectiveScore -= boundaryBiasPx * 2.0f
                    }
                }
            }

            if (effectiveScore < bestScore) {
                bestScore = effectiveScore
                bestKey = k
            }
        }
        return bestKey
    }

    fun onPointerDown(
        pointerId: Int,
        x: Float,
        y: Float,
        nowNano: Long = System.nanoTime(),
    ): Boolean {
        callbacks.onDismissActionLongPressPopup()
        val hit = resolveTargetAt(x, y)
        telemetryProbe?.recordDownAttempt(mapped = hit != null, pointerId = pointerId, x = x, y = y)
        if (hit == null) return false

        // 1. Multi-Pointer Chord Preemption: immediately settle any earlier uncommitted pointer in press order!
        preemptEarlierPointersBeforeNewDown(nowNano)

        // 2. Register new pointer slot & fire unified ACTION_DOWN haptic + visual state
        val slot = PointerSlot(
            pointerId = pointerId,
            initialSpec = hit,
            downX = x,
            downY = y,
            downNano = nowNano,
        )
        activePointers[pointerId] = slot
        incrementKeyVisualPress(hit.id)
        callbacks.onKeyDownHaptic(hit)

        when (hit.kind) {
            TouchKeyKind.QWERTY_LETTER -> {
                val label = hit.previewLabel.ifEmpty { hit.primaryChar.toString() }
                callbacks.onShowQwertyKeyPreview(hit, label, isSecondary = false)
                val sec = hit.secondaryToken
                if (!sec.isNullOrEmpty()) {
                    scheduler.postDelayed(slot.timerToken, QWERTY_LONG_PRESS_MS) {
                        if (!slot.committed && !slot.cancelled && !slot.movedPastSlop && slot.currentSpec?.id == slot.initialSpec.id) {
                            slot.qwertySecondaryActive = true
                            callbacks.onLongPressSecondaryHaptic(slot.initialSpec)
                            callbacks.onShowQwertyKeyPreview(slot.initialSpec, sec, isSecondary = true)
                        }
                    }
                }
            }
            TouchKeyKind.T9_CELL -> {
                scheduler.postDelayed(slot.timerToken, T9_LONG_PRESS_MS) {
                    if (!slot.committed && !slot.cancelled && !slot.movedPastSlop) {
                        val menu = T9LongPressMenuSpec.forKey(slot.initialSpec.primaryChar, callbacks.isPinyinComposing())
                        if (menu != null) {
                            slot.t9MenuSpec = menu
                            slot.t9SelectedIdx = menu.defaultIndex
                            callbacks.onLongPressSecondaryHaptic(slot.initialSpec)
                            callbacks.onShowT9LongPressPopup(slot.initialSpec, menu, menu.defaultIndex)
                        }
                    }
                }
            }
            TouchKeyKind.REPEAT_BACKSPACE -> {
                slot.committed = true
                callbacks.onTriggerBackspace()
                val commitOverheadMicros = ((System.nanoTime().coerceAtLeast(nowNano) - nowNano).coerceAtLeast(0L)) / 1_000L
                telemetryProbe?.recordOutcome(
                    pointerId = pointerId,
                    spec = hit,
                    downX = x,
                    downY = y,
                    upX = x,
                    upY = y,
                    holdMicros = 0L,
                    downToCommitMicros = commitOverheadMicros,
                    outcome = TouchOutcomeCode.COMMITTED_REPEAT_BACKSPACE,
                )
                scheduleNextBackspaceRepeat(slot, BACKSPACE_REPEAT_INITIAL_MS)
            }
            TouchKeyKind.ACTION_TAP -> {
                if (hit.actionMenuProvider != null) {
                    scheduler.postDelayed(slot.timerToken, ACTION_LONG_PRESS_MS) {
                        if (!slot.committed && !slot.cancelled && !slot.movedPastSlop) {
                            val menu = slot.initialSpec.actionMenuProvider?.invoke()
                            if (menu != null && menu.options.isNotEmpty()) {
                                slot.actionMenuSpec = menu
                                slot.actionSelectedIdx = menu.anchorIndex
                                callbacks.onLongPressSecondaryHaptic(slot.initialSpec)
                                callbacks.onShowActionLongPressPopup(slot.initialSpec, menu, menu.anchorIndex)
                            }
                        }
                    }
                }
            }
        }
        return true
    }

    fun onPointerMove(pointerId: Int, x: Float, y: Float) {
        val slot = activePointers[pointerId] ?: return
        if (slot.cancelled) return
        slot.lastX = x
        slot.lastY = y
        val dx = x - slot.downX
        val dy = y - slot.downY
        val travel = hypot(dx, dy)

        if (!slot.movedPastSlop && travel > touchSlopPx) {
            slot.movedPastSlop = true
            if (slot.initialSpec.kind == TouchKeyKind.QWERTY_LETTER && !slot.qwertySecondaryActive) {
                scheduler.cancel(slot.timerToken)
            } else if (slot.initialSpec.kind == TouchKeyKind.T9_CELL && slot.t9MenuSpec == null) {
                scheduler.cancel(slot.timerToken)
            } else if (slot.initialSpec.kind == TouchKeyKind.ACTION_TAP && slot.actionMenuSpec == null) {
                scheduler.cancel(slot.timerToken)
            }
        }

        when (slot.initialSpec.kind) {
            TouchKeyKind.QWERTY_LETTER -> {
                if (slot.committed) return
                if (slot.qwertySecondaryActive) {
                    // Sliding down past cancel threshold cancels secondary symbol
                    if (dy > t9SlideCancelDownPx) {
                        slot.cancelled = true
                        setPointerHoveredSpec(slot, null)
                        callbacks.onHideQwertyKeyPreview()
                    }
                    return
                }
                // Fast-path for 120Hz/240Hz capacitive micro-jitter: skip full-deck Voronoi scan
                // when finger hasn't left initial key's 75% core before slop or moved < 1.5px since last scan!
                if (!slot.movedPastSlop && slot.currentSpec?.id == slot.initialSpec.id &&
                    slot.initialSpec.containsCore(x, y, coreRatio = 0.75f)
                ) {
                    return
                }
                if (hypot(x - slot.lastResolvedX, y - slot.lastResolvedY) < 1.5f) {
                    return
                }
                slot.lastResolvedX = x
                slot.lastResolvedY = y

                // Slide-to-Correct across QWERTY letters (never accidentally crosses into Backspace/Enter!)
                val resolved = resolveTargetAt(x, y)
                if (resolved == null) {
                    setPointerHoveredSpec(slot, null)
                    callbacks.onHideQwertyKeyPreview()
                } else if (resolved.kind == TouchKeyKind.QWERTY_LETTER) {
                    if (resolved.id != slot.currentSpec?.id) {
                        scheduler.cancel(slot.timerToken)
                        setPointerHoveredSpec(slot, resolved)
                        callbacks.onSlideOrPopupTickHaptic(resolved)
                        val label = resolved.previewLabel.ifEmpty { resolved.primaryChar.toString() }
                        callbacks.onShowQwertyKeyPreview(resolved, label, isSecondary = false)
                    }
                }
            }

            TouchKeyKind.T9_CELL -> {
                if (slot.committed) return
                val menu = slot.t9MenuSpec
                if (menu != null) {
                    val nextIdx = T9LongPressMenuSpec.resolveSelectedIndex(
                        optionCount = menu.options.size,
                        defaultIndex = menu.defaultIndex,
                        deltaXPx = dx,
                        deltaYPx = dy,
                        cellWidthPx = t9PopupCellWidthPx,
                        cancelThresholdPx = t9SlideCancelDownPx,
                    )
                    if (nextIdx != slot.t9SelectedIdx) {
                        slot.t9SelectedIdx = nextIdx
                        callbacks.onUpdateT9LongPressPopupSelection(nextIdx)
                        if (nextIdx != null) {
                            callbacks.onSlideOrPopupTickHaptic(slot.initialSpec)
                        }
                    }
                } else {
                    // Not in long-press popup: check if finger slid completely outside this T9 key's tolerance bounds
                    val k = slot.initialSpec
                    val outOfKey = x < k.left - t9OutOfKeyCancelMarginPx ||
                        x > k.right + t9OutOfKeyCancelMarginPx ||
                        y < k.top - t9OutOfKeyCancelMarginPx ||
                        y > k.bottom + t9OutOfKeyCancelMarginPx
                    if (outOfKey) {
                        scheduler.cancel(slot.timerToken)
                        if (slot.currentSpec != null) {
                            setPointerHoveredSpec(slot, null)
                        }
                    } else if (slot.currentSpec == null) {
                        setPointerHoveredSpec(slot, k)
                    }
                }
            }

            TouchKeyKind.ACTION_TAP -> {
                if (slot.committed) return
                val actionMenu = slot.actionMenuSpec
                if (actionMenu != null) {
                    val nextIdx = ActionLongPressMenuSpec.resolveSlideIndex(
                        optionCount = actionMenu.options.size,
                        anchorIndex = actionMenu.anchorIndex,
                        deltaXPx = dx,
                        deltaYPx = dy,
                        cellWidthPx = actionPopupCellWidthPx,
                        cancelThresholdPx = t9SlideCancelDownPx,
                    )
                    if (nextIdx != slot.actionSelectedIdx) {
                        slot.actionSelectedIdx = nextIdx
                        callbacks.onUpdateActionLongPressPopupSelection(nextIdx)
                        if (nextIdx != null) {
                            callbacks.onSlideOrPopupTickHaptic(slot.initialSpec)
                        }
                    }
                } else {
                    val k = slot.initialSpec
                    val outOfKey = x < k.left - t9OutOfKeyCancelMarginPx ||
                        x > k.right + t9OutOfKeyCancelMarginPx ||
                        y < k.top - t9OutOfKeyCancelMarginPx ||
                        y > k.bottom + t9OutOfKeyCancelMarginPx
                    if (outOfKey && slot.currentSpec != null) {
                        setPointerHoveredSpec(slot, null)
                    } else if (!outOfKey && slot.currentSpec == null) {
                        setPointerHoveredSpec(slot, k)
                    }
                }
            }

            TouchKeyKind.REPEAT_BACKSPACE -> {
                // Keep repeating until finger lifts or cancels
            }
        }
    }

    fun onPointerUp(pointerId: Int, x: Float, y: Float, nowNano: Long = System.nanoTime()) {
        onPointerMove(pointerId, x, y)
        val slot = activePointers.remove(pointerId) ?: return
        val lastHoveredSpec = slot.currentSpec
        val holdMicros = ((nowNano - slot.downNano).coerceAtLeast(0L)) / 1_000L
        scheduler.cancel(slot.timerToken)
        setPointerHoveredSpec(slot, null)

        val hadT9Menu = slot.t9MenuSpec
        if (hadT9Menu != null) {
            callbacks.onDismissT9LongPressPopup()
        }
        if (slot.initialSpec.kind == TouchKeyKind.QWERTY_LETTER &&
            activePointers.values.none { it.initialSpec.kind == TouchKeyKind.QWERTY_LETTER && !it.committed }
        ) {
            callbacks.onHideQwertyKeyPreview()
        }

        if (slot.committed) return
        if (slot.cancelled) {
            telemetryProbe?.recordOutcome(
                pointerId = slot.pointerId,
                spec = slot.initialSpec,
                downX = slot.downX,
                downY = slot.downY,
                upX = x,
                upY = y,
                holdMicros = holdMicros,
                downToCommitMicros = holdMicros,
                outcome = TouchOutcomeCode.DROPPED_OUT_OF_BOUNDS,
            )
            return
        }

        val hadActionMenu = slot.actionMenuSpec
        if (hadActionMenu != null) {
            if (!slot.movedPastSlop) {
                callbacks.onPinActionLongPressPopupForTap(
                    spec = slot.initialSpec,
                    menuSpec = hadActionMenu,
                    highlightedIndex = hadActionMenu.preferredSwitchIndex,
                )
                telemetryProbe?.recordOutcome(
                    pointerId = slot.pointerId,
                    spec = slot.initialSpec,
                    downX = slot.downX,
                    downY = slot.downY,
                    upX = x,
                    upY = y,
                    holdMicros = holdMicros,
                    downToCommitMicros = holdMicros,
                    outcome = TouchOutcomeCode.ACTION_MENU_PINNED,
                )
                return
            }
            callbacks.onDismissActionLongPressPopup()
            val idx = slot.actionSelectedIdx
            if (idx != null && idx in hadActionMenu.options.indices) {
                slot.committed = true
                val execT0 = System.nanoTime()
                callbacks.onCommitActionLongPressOption(hadActionMenu.options[idx])
                val totalMicros = holdMicros + ((System.nanoTime() - execT0).coerceAtLeast(0L)) / 1_000L
                telemetryProbe?.recordOutcome(
                    pointerId = slot.pointerId,
                    spec = slot.initialSpec,
                    downX = slot.downX,
                    downY = slot.downY,
                    upX = x,
                    upY = y,
                    holdMicros = holdMicros,
                    downToCommitMicros = maxOf(holdMicros, totalMicros),
                    outcome = TouchOutcomeCode.COMMITTED_ACTION_MENU,
                )
            } else {
                telemetryProbe?.recordOutcome(
                    pointerId = slot.pointerId,
                    spec = slot.initialSpec,
                    downX = slot.downX,
                    downY = slot.downY,
                    upX = x,
                    upY = y,
                    holdMicros = holdMicros,
                    downToCommitMicros = holdMicros,
                    outcome = TouchOutcomeCode.DROPPED_OUT_OF_BOUNDS,
                )
            }
            return
        }

        if (hadT9Menu != null) {
            val idx = slot.t9SelectedIdx
            if (idx != null && idx in hadT9Menu.options.indices) {
                slot.committed = true
                val execT0 = System.nanoTime()
                callbacks.onCommitT9PopupToken(hadT9Menu.options[idx])
                val totalMicros = holdMicros + ((System.nanoTime() - execT0).coerceAtLeast(0L)) / 1_000L
                telemetryProbe?.recordOutcome(
                    pointerId = slot.pointerId,
                    spec = slot.initialSpec,
                    downX = slot.downX,
                    downY = slot.downY,
                    upX = x,
                    upY = y,
                    holdMicros = holdMicros,
                    downToCommitMicros = maxOf(holdMicros, totalMicros),
                    outcome = TouchOutcomeCode.COMMITTED_LONG_PRESS,
                )
            } else {
                telemetryProbe?.recordOutcome(
                    pointerId = slot.pointerId,
                    spec = slot.initialSpec,
                    downX = slot.downX,
                    downY = slot.downY,
                    upX = x,
                    upY = y,
                    holdMicros = holdMicros,
                    downToCommitMicros = holdMicros,
                    outcome = TouchOutcomeCode.DROPPED_OUT_OF_BOUNDS,
                )
            }
            return
        }

        if (slot.qwertySecondaryActive) {
            val sec = slot.initialSpec.secondaryToken
            if (!sec.isNullOrEmpty()) {
                slot.committed = true
                val execT0 = System.nanoTime()
                callbacks.onCommitSecondaryToken(sec)
                val totalMicros = holdMicros + ((System.nanoTime() - execT0).coerceAtLeast(0L)) / 1_000L
                telemetryProbe?.recordOutcome(
                    pointerId = slot.pointerId,
                    spec = slot.initialSpec,
                    downX = slot.downX,
                    downY = slot.downY,
                    upX = x,
                    upY = y,
                    holdMicros = holdMicros,
                    downToCommitMicros = maxOf(holdMicros, totalMicros),
                    outcome = TouchOutcomeCode.COMMITTED_LONG_PRESS,
                )
            }
            return
        }

        // Re-evaluate final target for uncommitted normal tap
        val target = when (slot.initialSpec.kind) {
            TouchKeyKind.QWERTY_LETTER -> {
                val resolved = resolveTargetAt(x, y)
                when {
                    resolved == null -> null
                    resolved.kind == TouchKeyKind.QWERTY_LETTER -> resolved
                    else -> lastHoveredSpec
                }
            }
            TouchKeyKind.T9_CELL, TouchKeyKind.ACTION_TAP -> {
                val k = slot.initialSpec
                val insideTolerance = x >= k.left - t9OutOfKeyCancelMarginPx &&
                    x <= k.right + t9OutOfKeyCancelMarginPx &&
                    y >= k.top - t9OutOfKeyCancelMarginPx &&
                    y <= k.bottom + t9OutOfKeyCancelMarginPx
                if (insideTolerance) k else null
            }
            TouchKeyKind.REPEAT_BACKSPACE -> null
        }

        if (target == null) {
            telemetryProbe?.recordOutcome(
                pointerId = slot.pointerId,
                spec = slot.initialSpec,
                downX = slot.downX,
                downY = slot.downY,
                upX = x,
                upY = y,
                holdMicros = holdMicros,
                downToCommitMicros = holdMicros,
                outcome = TouchOutcomeCode.DROPPED_OUT_OF_BOUNDS,
            )
            return
        }

        commitSlotTarget(slot, target, nowNano = nowNano, upX = x, upY = y, outcome = TouchOutcomeCode.COMMITTED_NORMAL)
    }

    fun cancelAllActivePointers(
        reason: TouchCancelReason = TouchCancelReason.MANUAL_CLEAR,
        nowNano: Long = System.nanoTime(),
    ) {
        scheduler.cancelAll()
        for (slot in activePointers.values) {
            if (!slot.committed && !slot.cancelled) {
                val holdMicros = ((nowNano - slot.downNano).coerceAtLeast(0L)) / 1_000L
                val outcome = when (reason) {
                    TouchCancelReason.LAYOUT_RESET -> TouchOutcomeCode.DROPPED_LAYOUT_RESET
                    TouchCancelReason.SYSTEM_ACTION_CANCEL -> TouchOutcomeCode.DROPPED_SYSTEM_CANCEL
                    TouchCancelReason.MANUAL_CLEAR -> null
                }
                if (outcome != null) {
                    telemetryProbe?.recordOutcome(
                        pointerId = slot.pointerId,
                        spec = slot.initialSpec,
                        downX = slot.downX,
                        downY = slot.downY,
                        upX = slot.lastX,
                        upY = slot.lastY,
                        holdMicros = holdMicros,
                        downToCommitMicros = holdMicros,
                        outcome = outcome,
                    )
                }
            }
            setPointerHoveredSpec(slot, null)
        }
        activePointers.clear()
        pressedKeyRefCounts.clear()
        callbacks.onHideQwertyKeyPreview()
        callbacks.onDismissT9LongPressPopup()
        callbacks.onDismissActionLongPressPopup()
    }

    private fun preemptEarlierPointersBeforeNewDown(nowNano: Long) {
        for (slot in activePointers.values) {
            if (slot.committed || slot.cancelled) continue
            val holdMicros = ((nowNano - slot.downNano).coerceAtLeast(0L)) / 1_000L
            if (slot.actionMenuSpec != null) {
                val menu = slot.actionMenuSpec!!
                val idx = slot.actionSelectedIdx
                scheduler.cancel(slot.timerToken)
                callbacks.onDismissActionLongPressPopup()
                slot.actionMenuSpec = null
                slot.committed = true
                if (idx != null && idx in menu.options.indices) {
                    callbacks.onCommitActionLongPressOption(menu.options[idx])
                    telemetryProbe?.recordOutcome(
                        pointerId = slot.pointerId,
                        spec = slot.initialSpec,
                        downX = slot.downX,
                        downY = slot.downY,
                        upX = slot.lastX,
                        upY = slot.lastY,
                        holdMicros = holdMicros,
                        downToCommitMicros = holdMicros,
                        outcome = TouchOutcomeCode.COMMITTED_PREEMPTED,
                    )
                }
                continue
            }
            if (slot.t9MenuSpec != null) {
                val menu = slot.t9MenuSpec!!
                val idx = slot.t9SelectedIdx
                scheduler.cancel(slot.timerToken)
                callbacks.onDismissT9LongPressPopup()
                slot.t9MenuSpec = null
                slot.committed = true
                if (idx != null && idx in menu.options.indices) {
                    callbacks.onCommitT9PopupToken(menu.options[idx])
                    telemetryProbe?.recordOutcome(
                        pointerId = slot.pointerId,
                        spec = slot.initialSpec,
                        downX = slot.downX,
                        downY = slot.downY,
                        upX = slot.lastX,
                        upY = slot.lastY,
                        holdMicros = holdMicros,
                        downToCommitMicros = holdMicros,
                        outcome = TouchOutcomeCode.COMMITTED_PREEMPTED,
                    )
                }
                continue
            }
            if (slot.qwertySecondaryActive) {
                val sec = slot.initialSpec.secondaryToken
                scheduler.cancel(slot.timerToken)
                slot.committed = true
                if (!sec.isNullOrEmpty()) {
                    callbacks.onCommitSecondaryToken(sec)
                    telemetryProbe?.recordOutcome(
                        pointerId = slot.pointerId,
                        spec = slot.initialSpec,
                        downX = slot.downX,
                        downY = slot.downY,
                        upX = slot.lastX,
                        upY = slot.lastY,
                        holdMicros = holdMicros,
                        downToCommitMicros = holdMicros,
                        outcome = TouchOutcomeCode.COMMITTED_PREEMPTED,
                    )
                }
                continue
            }
            val target = slot.currentSpec
            scheduler.cancel(slot.timerToken)
            if (target != null && target.kind != TouchKeyKind.REPEAT_BACKSPACE) {
                commitSlotTarget(
                    slot = slot,
                    target = target,
                    nowNano = nowNano,
                    upX = slot.lastX,
                    upY = slot.lastY,
                    outcome = TouchOutcomeCode.COMMITTED_PREEMPTED,
                )
            } else {
                slot.cancelled = true
            }
        }
    }

    private fun commitSlotTarget(
        slot: PointerSlot,
        target: TouchKeySpec,
        nowNano: Long,
        upX: Float,
        upY: Float,
        outcome: TouchOutcomeCode,
    ) {
        if (slot.committed || slot.cancelled) return
        slot.committed = true
        val holdMicros = ((nowNano - slot.downNano).coerceAtLeast(0L)) / 1_000L
        val execStartNano = System.nanoTime()
        when (target.kind) {
            TouchKeyKind.QWERTY_LETTER -> callbacks.onCommitQwertyLetter(target.primaryChar)
            TouchKeyKind.T9_CELL -> callbacks.onCommitT9Tap(target)
            TouchKeyKind.ACTION_TAP -> target.onTapAction?.invoke()
            TouchKeyKind.REPEAT_BACKSPACE -> callbacks.onTriggerBackspace()
        }
        val execMicros = ((System.nanoTime() - execStartNano).coerceAtLeast(0L)) / 1_000L
        val downToCommitMicros = holdMicros + execMicros
        telemetryProbe?.recordOutcome(
            pointerId = slot.pointerId,
            spec = target,
            downX = slot.downX,
            downY = slot.downY,
            upX = upX,
            upY = upY,
            holdMicros = holdMicros,
            downToCommitMicros = maxOf(holdMicros, downToCommitMicros),
            outcome = outcome,
        )
    }

    private fun scheduleNextBackspaceRepeat(slot: PointerSlot, delayMs: Long) {
        scheduler.postDelayed(slot.timerToken, delayMs) {
            if (activePointers.containsKey(slot.pointerId) && !slot.cancelled) {
                callbacks.onTriggerBackspaceRepeat()
                scheduleNextBackspaceRepeat(slot, BACKSPACE_REPEAT_STEP_MS)
            }
        }
    }

    private fun setPointerHoveredSpec(slot: PointerSlot, nextSpec: TouchKeySpec?) {
        val prev = slot.currentSpec
        if (prev?.id == nextSpec?.id) return
        if (prev != null) {
            decrementKeyVisualPress(prev.id)
        }
        slot.currentSpec = nextSpec
        if (nextSpec != null) {
            incrementKeyVisualPress(nextSpec.id)
        }
    }

    private fun incrementKeyVisualPress(keyId: String) {
        val next = (pressedKeyRefCounts[keyId] ?: 0) + 1
        pressedKeyRefCounts[keyId] = next
        if (next == 1) {
            callbacks.onKeyVisualPressedChanged(keyId, true)
        }
    }

    private fun decrementKeyVisualPress(keyId: String) {
        val cur = pressedKeyRefCounts[keyId] ?: return
        if (cur <= 1) {
            pressedKeyRefCounts.remove(keyId)
            callbacks.onKeyVisualPressedChanged(keyId, false)
        } else {
            pressedKeyRefCounts[keyId] = cur - 1
        }
    }
}

/**
 * Unified Android keyboard deck container that harvests exact post-layout key rectangles
 * and routes multi-touch [MotionEvent]s into [KeyboardTouchPlaneController] with 0% seam dead zones,
 * while letting optional scrollable subviews (such as the T9 left syllable ScrollView) handle their own scroll.
 */
class TouchPlaneDeckLayout(
    context: Context,
    private val controller: KeyboardTouchPlaneController,
) : LinearLayout(context) {

    data class BoundKeyView(
        val id: String,
        val view: View,
        val kind: TouchKeyKind,
        val primaryChar: Char = '\u0000',
        val previewLabelProvider: (() -> String)? = null,
        val secondaryToken: String? = null,
        val onTapAction: (() -> Unit)? = null,
        val actionMenuProvider: (() -> ActionLongPressMenuSpec?)? = null,
    )

    private val boundViews = ArrayList<BoundKeyView>(48)
    private val passthroughViews = ArrayList<View>(2)
    private var geometryDirty: Boolean = true
    private var topologyDirty: Boolean = true
    private var delegatingToPassthrough: Boolean = false

    init {
        orientation = VERTICAL
        clipChildren = false
        clipToPadding = false
    }

    fun clearBindings() {
        boundViews.clear()
        passthroughViews.clear()
        geometryDirty = true
        topologyDirty = true
    }

    fun registerKeyView(binding: BoundKeyView) {
        boundViews.add(binding)
        geometryDirty = true
        topologyDirty = true
    }

    fun registerPassthroughRegion(view: View) {
        passthroughViews.add(view)
        geometryDirty = true
    }

    fun markGeometryDirty() {
        geometryDirty = true
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        super.onLayout(changed, l, t, r, b)
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q && width > 0 && height > 0) {
            systemGestureExclusionRects = listOf(android.graphics.Rect(0, 0, width, height))
        }
        syncGeometryToController(preserveInFlightPointers = !topologyDirty)
    }

    private fun computeCoordsRelativeToDeck(child: View): FloatArray? {
        if (!child.isShown || child.width <= 0 || child.height <= 0) return null
        var x = 0f
        var y = 0f
        var cur: View? = child
        while (cur != null && cur !== this) {
            x += cur.left - cur.scrollX
            y += cur.top - cur.scrollY
            cur = cur.parent as? View
        }
        if (cur !== this) return null
        return floatArrayOf(x, y, x + child.width, y + child.height)
    }

    fun syncGeometryToController(preserveInFlightPointers: Boolean = !topologyDirty) {
        if (width <= 0 || height <= 0) return
        val specs = ArrayList<TouchKeySpec>(boundViews.size)
        for (b in boundViews) {
            val rect = computeCoordsRelativeToDeck(b.view) ?: continue
            specs.add(
                TouchKeySpec(
                    id = b.id,
                    kind = b.kind,
                    left = rect[0],
                    top = rect[1],
                    right = rect[2],
                    bottom = rect[3],
                    primaryChar = b.primaryChar,
                    previewLabel = b.previewLabelProvider?.invoke().orEmpty(),
                    secondaryToken = b.secondaryToken,
                    onTapAction = b.onTapAction,
                    actionMenuProvider = b.actionMenuProvider,
                )
            )
        }
        controller.setKeys(
            newKeys = specs,
            deckWidth = width.toFloat(),
            deckHeight = height.toFloat(),
            preserveInFlightPointers = preserveInFlightPointers,
        )
        geometryDirty = false
        topologyDirty = false
    }

    private fun isInsidePassthroughView(x: Float, y: Float): Boolean {
        for (pv in passthroughViews) {
            val r = computeCoordsRelativeToDeck(pv) ?: continue
            if (x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3]) {
                return true
            }
        }
        return false
    }

    override fun onInterceptTouchEvent(ev: MotionEvent): Boolean {
        if (ev.actionMasked == MotionEvent.ACTION_DOWN) {
            if (isInsidePassthroughView(ev.x, ev.y)) {
                delegatingToPassthrough = true
                return false
            }
            delegatingToPassthrough = false
            return true
        }
        return !delegatingToPassthrough
    }

    override fun onTouchEvent(ev: MotionEvent): Boolean {
        if (delegatingToPassthrough) return super.onTouchEvent(ev)
        if (geometryDirty) {
            syncGeometryToController(preserveInFlightPointers = !topologyDirty)
        }
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> {
                val idx = ev.actionIndex
                val pid = ev.getPointerId(idx)
                parent?.requestDisallowInterceptTouchEvent(true)
                controller.onPointerDown(pid, ev.getX(idx), ev.getY(idx))
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                for (i in 0 until ev.pointerCount) {
                    controller.onPointerMove(ev.getPointerId(i), ev.getX(i), ev.getY(i))
                }
                return true
            }
            MotionEvent.ACTION_POINTER_UP, MotionEvent.ACTION_UP -> {
                val idx = ev.actionIndex
                val pid = ev.getPointerId(idx)
                controller.onPointerUp(pid, ev.getX(idx), ev.getY(idx))
                if (ev.actionMasked == MotionEvent.ACTION_UP && controller.hasActivePointers) {
                    controller.cancelAllActivePointers(TouchCancelReason.MANUAL_CLEAR)
                }
                return true
            }
            MotionEvent.ACTION_CANCEL -> {
                controller.cancelAllActivePointers(TouchCancelReason.SYSTEM_ACTION_CANCEL)
                return true
            }
        }
        return super.onTouchEvent(ev)
    }
}
