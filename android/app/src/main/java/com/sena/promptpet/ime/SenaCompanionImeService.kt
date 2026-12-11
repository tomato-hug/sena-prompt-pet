package com.sena.promptpet.ime

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.inputmethodservice.InputMethodService
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.PopupWindow
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.sena.promptpet.BuildConfig
import com.sena.promptpet.core.AppAudienceRouter
import com.sena.promptpet.core.AudienceMode
import com.sena.promptpet.core.AudienceSessionTracker
import com.sena.promptpet.core.ImeKeyboardLayout
import com.sena.promptpet.core.PromptCompilerEngine
import com.sena.promptpet.core.PromptHistoryStore
import com.sena.promptpet.core.SenaHapticEngine
import com.sena.promptpet.core.SenaNativePrefs
import com.sena.promptpet.core.SenaSkinTheme
import com.sena.promptpet.core.SkinKeyboardPalette
import com.sena.promptpet.core.SyncedConfig
import com.sena.promptpet.ui.PeekingSenaView
import com.sena.promptpet.ui.SenaTopArrowView
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Sogou-Inspired Minimalist Sena Input Method (`SenaCompanionImeService` v2.3).
 *
 * Includes:
 * - Zero Full-Deck Rebuild during typing/backspacing/selection/shift + 32-slot Candidate View-Pool Recycling.
 * - Zero-I/O Hot Config Cache (`SenaNativePrefs.fastCachedConfig`) & 100% `ACTION_DOWN` linear-actuator haptic alignment.
 * - Unified Zero-Dead-Zone Touch Plane (`KeyboardTouchPlaneController` + `TouchPlaneDeckLayout`) with
 *   Multi-Pointer Chord Preemption, Dynamic Pinyin Next-Letter Seam Bias (central 75% core protected),
 *   26-Key Slide-to-Correct + Unoccluded Magnifier Bubble + 300ms Secondary Digit/Symbol Long-Press,
 *   and 9-Key T9 TouchSlop Long-Press Guard + Out-of-Bounds Slide Cancel.
 * - QWERTY 1-Edit Spatial Neighbor Error Correction + Optional Fuzzy Pinyin (`z/zh, c/ch, s/sh, n/l, in/ing`).
 * - Scheme A Two-Layer Compact Left-Aligned Composing Top Bar (`42dp` idle / `52dp` composing) and
 *   Dual-Mode Audience Architecture (`面向人` H2H Plain-Text Polisher vs `面向AI` H2A Prompt Compiler).
 */
class SenaCompanionImeService : InputMethodService() {

    private enum class SubPanelMode {
        MAIN_KEYBOARD,
        NUMERIC_123,
        SYMBOLS_PANEL,
        CANDIDATE_GRID,
        TOOLBOX_PANEL,
        ROLE_PANEL,
        SKIN_PANEL,
        INLINE_API_PANEL,
    }

    private enum class ShiftState {
        OFF,
        ONE_SHOT,
        CAPS_LOCK,
    }

    private enum class TopBarHeightMode {
        UNSET,
        IDLE,
        COMPOSING,
        ASSOC,
    }

    private enum class CandidateGridFilter {
        ALL,
        SINGLE_CHAR,
        MULTI_CHAR,
    }

    private data class ToolCell(
        val title: String,
        val sub: String,
        val active: Boolean,
        val onTap: () -> Unit,
    )

    /**
     * Lightweight 26-Key letter keycap view that draws an optional subtle top-right secondary digit
     * superscript (`1..0` on `q..p` when top number row is off) with zero extra child View overhead.
     */
    private class QwertyLetterKeyView(context: Context) : TextView(context) {
        var secondaryHint: String = ""
        private val hintPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            textAlign = Paint.Align.RIGHT
        }

        fun configureHint(hint: String, colorInt: Int, textSizePx: Float) {
            secondaryHint = hint
            hintPaint.color = colorInt
            hintPaint.textSize = textSizePx
            invalidate()
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            if (secondaryHint.isNotEmpty() && width > 0) {
                val padRight = width * 0.13f
                val baselineY = hintPaint.textSize * 1.18f
                canvas.drawText(secondaryHint, width - padRight, baselineY, hintPaint)
            }
        }
    }

    /**
     * Language toggle keycap (`[中/英]` / `[英/中]`) drawing a subtle top-right `9/26` layout-switch badge
     * directly on Canvas with zero extra child View overhead.
     */
    private class LangSwitchKeyView(context: Context) : TextView(context) {
        private var cornerBadge: String = ""
        private val badgePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            textAlign = Paint.Align.RIGHT
        }

        fun configureBadge(badge: String, colorInt: Int, textSizePx: Float) {
            cornerBadge = badge
            badgePaint.color = colorInt
            badgePaint.alpha = 168
            badgePaint.textSize = textSizePx
            invalidate()
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            if (cornerBadge.isNotEmpty() && width > 0) {
                val padRight = width * 0.09f
                val baselineY = badgePaint.textSize * 1.22f
                canvas.drawText(cornerBadge, width - padRight, baselineY, badgePaint)
            }
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private var activeCancel: AtomicBoolean? = null

    private val pinyinEngine: SenaPinyinImeEngine by lazy { SenaPinyinImeEngine(applicationContext) }
    private val icController = SafeInputConnectionController()
    private val editorStateTracker = ImeEditorStateTracker(maxTailChars = 24)
    private val clingController = SenaWallClingController()
    private val roamingController = SenaRoamingStageController()
    private val audienceTracker = AudienceSessionTracker()
    private val touchTelemetryProbe = ImeTouchTelemetryProbe(capacity = 256)

    private var activeLayout: ImeKeyboardLayout = ImeKeyboardLayout.QWERTY_PINYIN
    private var activeTheme: SkinKeyboardPalette = SenaSkinTheme.forSkin("classic")
    private var heightScale: Float = 1.0f
    private var largeCandidateFont: Boolean = false
    private var subPanelMode: SubPanelMode = SubPanelMode.MAIN_KEYBOARD
    private var shiftState: ShiftState = ShiftState.OFF
    private var symbolTabIndex: Int = 0
    private var activeAudienceMode: AudienceMode = AudienceMode.HUMAN
    private var selectedAiRoleId: String = "auto"
    private var selectedHumanRoleId: String = "h2h_auto"
    private var currentHostPackage: String = ""
    private var lockedT9SylUi: String? = null
    private var activeAssociations: List<String> = emptyList()
    private var lastDirectSpaceMs: Long = 0L
    private var isOptimizingNow: Boolean = false
    private var currentImeActionLabel: String = "回车"
    private var activeTopBarHeightMode: TopBarHeightMode = TopBarHeightMode.UNSET
    private var transientButtonSuccessText: String? = null

    private val currentActiveRoleId: String
        get() = if (activeAudienceMode == AudienceMode.HUMAN) selectedHumanRoleId else selectedAiRoleId

    private var rootContainer: LinearLayout? = null
    private var topBarRowView: LinearLayout? = null
    private var topDividerView: View? = null
    private var composingStackWrap: LinearLayout? = null
    private var composingSyllableTv: TextView? = null
    private var roleTriggerWrap: FrameLayout? = null
    private var roleTriggerTv: TextView? = null
    private var roamingStageRow: LinearLayout? = null
    private var avatarRoamTrack: FrameLayout? = null
    private var peekingAvatar: PeekingSenaView? = null
    private var idleRightWrap: LinearLayout? = null
    private var composingRightWrap: LinearLayout? = null
    private var inlineHintTv: TextView? = null
    private var undoBtn: TextView? = null
    private var optimizeBtn: TextView? = null
    private var collapseArrowBtn: SenaTopArrowView? = null
    private var candidateScrollView: HorizontalScrollView? = null
    private var candidateRow: LinearLayout? = null
    private var expandArrowBtn: SenaTopArrowView? = null
    private var deckHostFrame: FrameLayout? = null

    // Zero-Rebuild Dynamic Deck Chrome & Reusable View Pools
    private var activeDeckLayout: TouchPlaneDeckLayout? = null
    private val keyViewsById = HashMap<String, View>(64)
    private val qwertyLetterViews = ArrayList<Pair<Char, QwertyLetterKeyView>>(28)
    private var activeEnterKeyTv: TextView? = null
    private var activeQwertySepKeyTv: TextView? = null
    private var activeEnglishShiftKeyTv: TextView? = null
    private var activeT9Key1TopTv: TextView? = null
    private var activeT9RightSepPunctTv: TextView? = null
    private var activeT9LeftRailCol: LinearLayout? = null
    private val t9LeftRailSylPool = ArrayList<TextView>(12)
    private var t9LeftRailDividerView: View? = null
    private val t9LeftRailPunctPool = ArrayList<TextView>(6)
    private var lastAppliedQwertyUpperCase: Boolean? = null
    private var lastAppliedShiftVisualState: ShiftState? = null
    private var lastAppliedCandFontSp: Float = -1f
    private var lastAppliedCandPadV: Int = -1
    private var lastAppliedTopBarSignature: String = ""

    private val candidateViewPool = ArrayList<TextView>(CANDIDATE_POOL_CAPACITY)
    private var activePooledCandCount: Int = 0
    private var activePooledCandCommit: ((Int) -> Unit)? = null
    private var activePooledHoveredIdx: Int? = null
    private var candidateGridFilter: CandidateGridFilter = CandidateGridFilter.ALL
    private var isCandidateBarTouchLocked: Boolean = false
    private var pendingDeferredDecodeSnapshot: DecodeSnapshot? = null

    // Roaming stage state
    private var lastRoamingTickMs: Long = 0L
    private var nextPatrolPickMs: Long = 0L
    private var roamingPausedUntilMs: Long = 0L

    // Reusable Floating Popups (26-Key magnifier, T9 multi-choice, Lang switcher, Candidate roaming cursor, & De-pollution menu)
    private var qwertyPreviewPopup: PopupWindow? = null
    private var qwertyPreviewTv: TextView? = null
    private var t9QuickPopup: PopupWindow? = null
    private val t9PopupOptionCells = ArrayList<TextView>(8)
    private var langSwitchPopup: PopupWindow? = null
    private val langPopupOptionCells = ArrayList<TextView>(4)
    private var candPreviewPopup: PopupWindow? = null
    private var candPreviewTv: TextView? = null
    private var candDepollutePopup: PopupWindow? = null

    private val touchScheduler = AndroidHandlerTouchScheduler(mainHandler)
    private val touchPlaneController = KeyboardTouchPlaneController(
        scheduler = touchScheduler,
        callbacks = object : KeyboardTouchCallbacks {
            override fun currentValidNextLettersMask(): Int {
                if (subPanelMode != SubPanelMode.MAIN_KEYBOARD) return 0
                return pinyinEngine.getValidNextLettersMask(activeLayout)
            }

            override fun isPinyinComposing(): Boolean = pinyinEngine.isComposing

            override fun onKeyDownHaptic(spec: TouchKeySpec) {
                SenaHapticEngine.onKeystroke(this@SenaCompanionImeService, keyViewsById[spec.id] ?: rootContainer)
            }

            override fun onSlideOrPopupTickHaptic(spec: TouchKeySpec) {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, keyViewsById[spec.id] ?: rootContainer)
            }

            override fun onLongPressSecondaryHaptic(spec: TouchKeySpec) {
                SenaHapticEngine.onActionClick(this@SenaCompanionImeService, keyViewsById[spec.id] ?: rootContainer)
            }

            override fun onKeyVisualPressedChanged(keyId: String, pressed: Boolean) {
                keyViewsById[keyId]?.alpha = if (pressed) 0.74f else 1.0f
            }

            override fun onShowQwertyKeyPreview(spec: TouchKeySpec, displayLabel: String, isSecondary: Boolean) {
                showOrUpdateQwertyPreviewBubble(spec, displayLabel, isSecondary)
            }

            override fun onHideQwertyKeyPreview() {
                runCatching { qwertyPreviewPopup?.dismiss() }
            }

            override fun onShowT9LongPressPopup(
                spec: TouchKeySpec,
                menuSpec: T9LongPressMenuSpec,
                selectedIndex: Int?,
            ) {
                showT9QuickPopupBubble(spec, menuSpec, selectedIndex)
            }

            override fun onUpdateT9LongPressPopupSelection(selectedIndex: Int?) {
                refreshT9PopupSelectionCells(selectedIndex)
            }

            override fun onDismissT9LongPressPopup() {
                runCatching { t9QuickPopup?.dismiss() }
                t9QuickPopup = null
                t9PopupOptionCells.clear()
            }

            override fun onCommitQwertyLetter(ch: Char) {
                onLetterKeyPressed(ch)
            }

            override fun onCommitSecondaryToken(token: String) {
                onDigitOrPunctuationPressed(token)
            }

            override fun onCommitT9Tap(spec: TouchKeySpec) {
                if (spec.primaryChar == '1') {
                    if (pinyinEngine.isComposing) {
                        val snap = pinyinEngine.appendKey('\'', ImeKeyboardLayout.T9_PINYIN)
                        applyDecodeSnapshot(snap)
                        updateDynamicDeckChromeInPlace(snap)
                    } else {
                        onDigitOrPunctuationPressed("，")
                    }
                } else {
                    onPinyinCharPressed(spec.primaryChar)
                }
            }

            override fun onCommitT9PopupToken(token: String) {
                if (pinyinEngine.isComposing) {
                    onDigitOrPunctuationPressed(token)
                } else {
                    commitDirectText(token)
                }
            }

            override fun onTriggerBackspace() {
                handleBackspaceTap(isRepeat = false)
            }

            override fun onTriggerBackspaceRepeat() {
                handleBackspaceTap(isRepeat = true)
            }

            override fun onShowActionLongPressPopup(
                spec: TouchKeySpec,
                menuSpec: ActionLongPressMenuSpec,
                selectedIndex: Int?,
            ) {
                showActionLayoutSwitcherPopup(spec, menuSpec, selectedIndex, interactiveTapMode = false)
            }

            override fun onUpdateActionLongPressPopupSelection(selectedIndex: Int?) {
                refreshActionLayoutPopupCells(selectedIndex)
            }

            override fun onPinActionLongPressPopupForTap(
                spec: TouchKeySpec,
                menuSpec: ActionLongPressMenuSpec,
                highlightedIndex: Int,
            ) {
                showActionLayoutSwitcherPopup(spec, menuSpec, highlightedIndex, interactiveTapMode = true)
            }

            override fun onDismissActionLongPressPopup() {
                dismissActionLayoutSwitcherPopup()
            }

            override fun onCommitActionLongPressOption(option: ActionLongPressOption) {
                applyActionLongPressLayoutOption(option)
            }
        },
        telemetryProbe = touchTelemetryProbe,
    )

    companion object {
        private const val CANDIDATE_POOL_CAPACITY = 32
    }

    override fun onCreate() {
        super.onCreate()
        SenaPinyinImeEngine.preloadAsync(applicationContext, worker)
        // v7 diagnostics: single-line lexicon provenance + capacity, so `adb logcat -s SenaIme` instantly
        // proves whether a device is running the full 146k asset lexicon or the degraded emergency seed.
        worker.execute {
            runCatching {
                SenaPinyinImeEngine.ensureLexiconLoaded(applicationContext)
                android.util.Log.i(
                    "SenaIme",
                    "[Lexicon] version=${BuildConfig.VERSION_NAME} ${SenaPinyinImeEngine.lexiconHealthSummary()}, ${pinyinEngine.hotwordEngine.healthSummary()}"
                )
            }
        }
    }

    private val dismissPinnedLangPopupRunnable = Runnable {
        dismissActionLayoutSwitcherPopup()
    }

    private val clearButtonBadgeRunnable = Runnable {
        transientButtonSuccessText = null
        refreshTopBarState()
    }

    private val clearTransientHintRunnable = Runnable {
        if (!isOptimizingNow && !icController.canUndoNow()) {
            inlineHintTv?.minWidth = 0
            inlineHintTv?.text = ""
            inlineHintTv?.visibility = View.GONE
        }
    }

    private val clearUndoUiRunnable = Runnable {
        icController.clearUndoVault()
        transientButtonSuccessText = null
        if (!isOptimizingNow) {
            inlineHintTv?.minWidth = 0
            inlineHintTv?.text = ""
            inlineHintTv?.visibility = View.GONE
        }
        refreshTopBarState()
    }

    private val idleWatchdogRunnable = object : Runnable {
        override fun run() {
            val root = rootContainer
            if (root == null || !root.isAttachedToWindow || root.windowVisibility != View.VISIBLE) {
                return
            }
            val nowMs = System.currentTimeMillis()
            val cfg = SenaNativePrefs.fastCachedConfig(this@SenaCompanionImeService)
            val isProtectedOrLocked = icController.isProtectedField || !SenaNativePrefs.isUserUnlocked(this@SenaCompanionImeService)
            val suggestEnabled = cfg.idleSuggestEnabled && activeAudienceMode == AudienceMode.AI
            // Zero-IPC Pre-Gate: ONLY call getExtractedText across Binder IPC once the 10s idle threshold is reached!
            val draft = if (clingController.needsDraftInspectionForSuggest(
                    nowMs = nowMs,
                    isComposingPinyin = pinyinEngine.isComposing,
                    isSensitiveOrProtected = isProtectedOrLocked,
                    suggestFeatureEnabled = suggestEnabled,
                )
            ) {
                icController.peekCurrentDraftForIdleCheck(currentInputConnection)
            } else {
                ""
            }
            val hasSecret = draft.isNotEmpty() && PromptCompilerEngine.containsSensitiveSecret(draft)
            val prev = clingController.state
            val next = clingController.onIdleTick(
                nowMs = nowMs,
                currentDraftText = draft,
                isComposingPinyin = pinyinEngine.isComposing,
                isSensitiveOrProtected = isProtectedOrLocked,
                suggestFeatureEnabled = suggestEnabled,
                containsSecret = hasSecret,
            )
            if (next != prev) {
                peekingAvatar?.applyWallClingState(next)
                if (next == WallClingState.CLING_SUGGEST_READY && !isOptimizingNow && activeAudienceMode == AudienceMode.AI) {
                    activeAssociations = emptyList()
                    syncTopBarModeVisibility()
                    showInlineHint(
                        if (cfg.isEn) "Tap AI Rewrite to polish" else "点右侧「AI帮写」原地优化",
                        autoClearMs = 4500L
                    )
                }
                ensureRoamingLoopState()
                refreshTopBarState()
            } else if (icController.canUndoNow()) {
                refreshTopBarState()
            }
            mainHandler.postDelayed(this, 500L)
        }
    }

    private val standaloneBackspaceRepeatRunnable = object : Runnable {
        override fun run() {
            handleBackspaceTap(isRepeat = true)
            mainHandler.postDelayed(this, 56L)
        }
    }

    private val roamingStageRunnable = object : Runnable {
        override fun run() {
            val root = rootContainer
            val avatar = peekingAvatar
            if (root == null || avatar == null || !root.isAttachedToWindow || root.windowVisibility != View.VISIBLE) {
                return
            }
            val now = SystemClock.uptimeMillis()
            val dt = if (lastRoamingTickMs == 0L) 33L else (now - lastRoamingTickMs).coerceIn(1L, 80L)
            lastRoamingTickMs = now

            val isIdleStage = !pinyinEngine.isComposing && activeAssociations.isEmpty() && subPanelMode == SubPanelMode.MAIN_KEYBOARD
            if (!isIdleStage) {
                avatar.translationX = 0f
                avatar.translationY = 0f
                avatar.scaleX = 1f
                avatar.rotation = 0f
                return
            }

            if (isSystemReducedMotionOrPowerSave() || !roamingController.shouldAnimateStage(1f, false, clingController.state)) {
                avatar.translationY = 0f
                avatar.rotation = 0f
                return
            }

            val wallNow = System.currentTimeMillis()
            if (roamingController.isInCorrectionReaction(wallNow)) {
                val wobble = sin(now * 0.032) * 8.0
                avatar.rotation = wobble.toFloat()
                avatar.translationY = 0f
            } else {
                avatar.rotation = 0f
                if (now >= roamingPausedUntilMs) {
                    val speedPx = when (clingController.state) {
                        WallClingState.CLING_RESTING -> dp(14).toFloat()
                        WallClingState.CLING_TYPING -> dp(30).toFloat()
                        else -> dp(24).toFloat()
                    }
                    if (now >= nextPatrolPickMs) {
                        roamingController.pickNextTarget(minStepPx = dp(24).toFloat())
                        nextPatrolPickMs = now + 4_500L
                    }
                    val arrived = roamingController.step(dt, speedPx)
                    avatar.translationX = roamingController.currentXPx
                    avatar.scaleX = if (roamingController.facingRight) 1f else -1f
                    avatar.translationY = if (arrived) 0f else (-abs(sin(now * 0.015)) * dp(2)).toFloat()
                    if (arrived) {
                        val restPause = if (clingController.state == WallClingState.CLING_RESTING) 3_200L else 1_600L
                        roamingPausedUntilMs = now + restPause
                        nextPatrolPickMs = roamingPausedUntilMs
                    }
                } else {
                    avatar.translationY = 0f
                }
            }

            mainHandler.postDelayed(this, 33L)
        }
    }

    private fun isSystemReducedMotionOrPowerSave(): Boolean {
        val scale = runCatching {
            Settings.Global.getFloat(contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1.0f)
        }.getOrDefault(1.0f)
        if (scale <= 0f) return true
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        return pm?.isPowerSaveMode == true
    }

    private fun ensureRoamingLoopState() {
        mainHandler.removeCallbacks(roamingStageRunnable)
        val isIdleStage = !pinyinEngine.isComposing && activeAssociations.isEmpty() && subPanelMode == SubPanelMode.MAIN_KEYBOARD
        if (isIdleStage && !isSystemReducedMotionOrPowerSave() && clingController.state != WallClingState.CLING_DORMANT_STILL) {
            lastRoamingTickMs = SystemClock.uptimeMillis()
            mainHandler.post(roamingStageRunnable)
        }
    }

    private fun dp(v: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            v.toFloat(),
            resources.displayMetrics
        ).toInt()

    private fun spPx(v: Float): Float =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_SP,
            v,
            resources.displayMetrics
        )

    private fun scaledDp(v: Int): Int =
        (dp(v) * heightScale).roundToInt().coerceAtLeast(dp(28))

    private fun syncTouchControllerMetrics() {
        touchPlaneController.touchSlopPx = dp(8).toFloat()
        touchPlaneController.boundaryBiasPx = dp(5).toFloat()
        touchPlaneController.outOfDeckCancelMarginPx = dp(26).toFloat()
        touchPlaneController.t9PopupCellWidthPx = dp(40).toFloat()
        touchPlaneController.actionPopupCellWidthPx = dp(58).toFloat()
        touchPlaneController.t9SlideCancelDownPx = dp(T9LongPressMenuSpec.CANCEL_SLIDE_DOWN_DP.toInt()).toFloat()
        touchPlaneController.t9OutOfKeyCancelMarginPx = dp(28).toFloat()
    }

    override fun onCreateInputView(): View {
        SenaPinyinImeEngine.ensureLexiconLoaded(applicationContext)
        syncTouchControllerMetrics()
        val cfg = SenaNativePrefs.loadConfig(this)
        syncVisualTokensFromConfig(cfg)
        activeLayout = ImeKeyboardLayout.fromWire(cfg.imeLayout)
        selectedAiRoleId = SenaNativePrefs.getSelectedQuickRole(this)
        selectedHumanRoleId = SenaNativePrefs.getSelectedHumanRole(this)
        subPanelMode = SubPanelMode.MAIN_KEYBOARD
        activeTopBarHeightMode = TopBarHeightMode.UNSET

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            clipChildren = false
            clipToPadding = false
            setBackgroundColor(Color.parseColor(activeTheme.chassisHex))
            setPadding(0, 0, 0, dp(4))
        }
        rootContainer = root

        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val navBottom = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
            v.setPadding(0, 0, 0, dp(4) + navBottom)
            insets
        }

        // Scheme A Unified Adaptive Top Bar (42dp Idle/Association · 52dp Two-Layer Left-Aligned Composing Stack)
        val topBarRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            clipChildren = false
            clipToPadding = false
            setPadding(dp(8), 0, dp(4), 0)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(42)
            )
        }
        topBarRowView = topBarRow

        // 1. Far-left Dual-Mode Role Pill (Tap -> Role & Mode Panel; 300ms Hold -> Instant HUMAN ⇄ AI Toggle)
        val roleWrap = FrameLayout(this).apply {
            minimumWidth = dp(48)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                dp(42)
            )
            var downRawX = 0f
            var downRawY = 0f
            var longToggleFired = false
            val touchSlopPx = dp(10).toFloat()
            val quickToggleRunnable = Runnable {
                longToggleFired = true
                alpha = 1.0f
                SenaHapticEngine.onActionClick(this@SenaCompanionImeService, this)
                val targetMode = if (activeAudienceMode == AudienceMode.HUMAN) AudienceMode.AI else AudienceMode.HUMAN
                switchAudienceModeManually(targetMode, SenaNativePrefs.fastCachedConfig(this@SenaCompanionImeService))
            }
            setOnTouchListener { v, ev ->
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        downRawX = ev.rawX
                        downRawY = ev.rawY
                        longToggleFired = false
                        v.alpha = 0.78f
                        mainHandler.removeCallbacks(quickToggleRunnable)
                        mainHandler.postDelayed(quickToggleRunnable, 300L)
                        true
                    }
                    MotionEvent.ACTION_MOVE -> {
                        if (!longToggleFired && hypot(ev.rawX - downRawX, ev.rawY - downRawY) > touchSlopPx) {
                            mainHandler.removeCallbacks(quickToggleRunnable)
                            v.alpha = 1.0f
                        }
                        true
                    }
                    MotionEvent.ACTION_UP -> {
                        v.alpha = 1.0f
                        mainHandler.removeCallbacks(quickToggleRunnable)
                        if (!longToggleFired && hypot(ev.rawX - downRawX, ev.rawY - downRawY) <= touchSlopPx) {
                            SenaHapticEngine.onLightTap(this@SenaCompanionImeService, v)
                            subPanelMode = if (subPanelMode == SubPanelMode.ROLE_PANEL) {
                                SubPanelMode.MAIN_KEYBOARD
                            } else {
                                SubPanelMode.ROLE_PANEL
                            }
                            rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this@SenaCompanionImeService))
                            refreshTopBarState()
                            ensureRoamingLoopState()
                        }
                        true
                    }
                    MotionEvent.ACTION_CANCEL -> {
                        v.alpha = 1.0f
                        mainHandler.removeCallbacks(quickToggleRunnable)
                        true
                    }
                    else -> false
                }
            }
        }
        val roleBtn = TextView(this).apply {
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setPadding(dp(10), 0, dp(10), 0)
            maxLines = 1
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                dp(30),
                Gravity.CENTER
            )
        }
        roleTriggerTv = roleBtn
        roleWrap.addView(roleBtn)
        roleTriggerWrap = roleWrap
        topBarRow.addView(roleWrap)

        // 2. Sena Horizontally Exclusive Two-Zone Stage: [ avatarRoamTrack (1f) | inlineHintTv (WRAP_CONTENT) ]
        // Guarantees AvatarRect ∩ HintTextRect == 0 px² across every dynamic resize or [撤回] pill state.
        val stageRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            clipChildren = false
            clipToPadding = false
            layoutParams = LinearLayout.LayoutParams(0, dp(42), 1f).apply {
                marginStart = dp(4)
                marginEnd = dp(4)
            }
        }

        val trackFrame = FrameLayout(this).apply {
            clipChildren = false
            clipToPadding = false
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
            addOnLayoutChangeListener { _, left, _, right, _, _, _, _, _ ->
                val trackW = (right - left).coerceAtLeast(0).toFloat()
                val avW = (peekingAvatar?.width?.takeIf { it > 0 } ?: dp(34)).toFloat()
                roamingController.updateBounds(trackW, avW)
                if (!pinyinEngine.isComposing && activeAssociations.isEmpty()) {
                    peekingAvatar?.translationX = roamingController.currentXPx
                }
            }
        }

        val avatar = PeekingSenaView(this).apply {
            layoutParams = FrameLayout.LayoutParams(dp(34), dp(34), Gravity.CENTER_VERTICAL or Gravity.START)
            onOneShotFinished = {
                val now = System.currentTimeMillis()
                val next = if (clingController.state == WallClingState.CLING_ENTER) {
                    clingController.onEnterClipFinished(now)
                } else {
                    clingController.onIdleTick(now, "", pinyinEngine.isComposing, true, false, false)
                }
                applyWallClingState(next)
                ensureRoamingLoopState()
            }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                if (clingController.state == WallClingState.CLING_SUGGEST_READY && !pinyinEngine.isComposing) {
                    triggerInPlaceOptimize()
                } else {
                    commitRawOrFirstBeforeSwitch()
                    clearAssociations()
                    val next = clingController.onAvatarTapped(System.currentTimeMillis())
                    applyWallClingState(next)
                    subPanelMode = if (subPanelMode == SubPanelMode.TOOLBOX_PANEL) {
                        SubPanelMode.MAIN_KEYBOARD
                    } else {
                        SubPanelMode.TOOLBOX_PANEL
                    }
                    rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this@SenaCompanionImeService))
                    refreshTopBarState()
                    ensureRoamingLoopState()
                }
            }
        }
        peekingAvatar = avatar
        trackFrame.addView(avatar)
        avatarRoamTrack = trackFrame
        stageRow.addView(trackFrame)

        val hintTv = TextView(this).apply {
            text = ""
            visibility = View.GONE
            gravity = Gravity.CENTER_VERTICAL or Gravity.END
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            maxWidth = dp(128)
            setPadding(dp(4), 0, dp(2), 0)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply {
                marginStart = dp(4)
            }
            addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
                val trackW = (avatarRoamTrack?.width ?: 0).coerceAtLeast(0).toFloat()
                val avW = (peekingAvatar?.width?.takeIf { it > 0 } ?: dp(34)).toFloat()
                roamingController.updateBounds(trackW, avW)
                if (!pinyinEngine.isComposing && activeAssociations.isEmpty()) {
                    peekingAvatar?.translationX = roamingController.currentXPx
                }
            }
        }
        inlineHintTv = hintTv
        stageRow.addView(hintTv)

        roamingStageRow = stageRow
        topBarRow.addView(stageRow)

        // 3. Right Area Mode A: Idle [撤回 | ✨润色 / AI帮写 | Quiet Collapse Vector (40x42dp)]
        val idleRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                dp(42)
            )
        }

        val undoPill = TextView(this).apply {
            visibility = View.GONE
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#D97706"))
            background = flatPillBg("#FEF3C7", cornerDp = 999)
            setPadding(dp(10), 0, dp(10), 0)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                dp(30)
            ).apply { marginEnd = dp(6) }
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@SenaCompanionImeService, this)
                performUndoInPlace()
            }
        }
        undoBtn = undoPill
        idleRow.addView(undoPill)

        val optPill = TextView(this).apply {
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
            setPadding(dp(11), 0, dp(11), 0)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                dp(30)
            )
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@SenaCompanionImeService, this)
                triggerInPlaceOptimize()
            }
        }
        optimizeBtn = optPill
        idleRow.addView(optPill)

        val collapseBtn = SenaTopArrowView(this).apply {
            quietBackground = true
            layoutParams = LinearLayout.LayoutParams(dp(40), dp(42)).apply {
                marginStart = dp(2)
            }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                if (subPanelMode != SubPanelMode.MAIN_KEYBOARD) {
                    subPanelMode = SubPanelMode.MAIN_KEYBOARD
                    rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this@SenaCompanionImeService))
                    refreshTopBarState()
                    ensureRoamingLoopState()
                } else {
                    requestHideSelf(0)
                }
            }
        }
        collapseArrowBtn = collapseBtn
        idleRow.addView(collapseBtn)
        idleRightWrap = idleRow
        topBarRow.addView(idleRow)

        // 4. Right Area Mode B (Scheme A): Two-Layer Compact Left-Aligned Stack + Quiet Expand Vector
        val compRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
        }

        val leftStack = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
        }
        composingStackWrap = leftStack

        val sylStrip = TextView(this).apply {
            visibility = View.GONE
            includeFontPadding = false
            gravity = Gravity.BOTTOM or Gravity.START
            setTextColor(Color.parseColor(activeTheme.textSecondaryHex))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTypeface(null, Typeface.BOLD)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.START
            setPadding(dp(10), dp(2), dp(8), 0)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(16)
            )
            setOnClickListener {
                if (pinyinEngine.isComposing && activeLayout == ImeKeyboardLayout.QWERTY_PINYIN) {
                    SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                    val resegSnap = pinyinEngine.cycleManualSyllableDelimiter(activeLayout)
                    applyDecodeSnapshot(resegSnap)
                    if (subPanelMode == SubPanelMode.CANDIDATE_GRID) {
                        rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this@SenaCompanionImeService))
                    } else {
                        updateDynamicDeckChromeInPlace(resegSnap)
                    }
                }
            }
        }
        composingSyllableTv = sylStrip
        leftStack.addView(sylStrip)

        val candScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        }
        candidateScrollView = candScroll
        val candInner = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }
        candidateRow = candInner
        initPooledHorizontalCandidateViews(candScroll, candInner)
        candScroll.addView(candInner)
        leftStack.addView(candScroll)
        compRow.addView(leftStack)

        val expandBtn = SenaTopArrowView(this).apply {
            quietBackground = true
            setState(SenaTopArrowView.IconMode.CANDIDATE_CHEVRON, expanded = false, animate = false)
            layoutParams = LinearLayout.LayoutParams(dp(40), ViewGroup.LayoutParams.MATCH_PARENT).apply {
                marginStart = dp(2)
            }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                if (!pinyinEngine.isComposing && activeAssociations.isNotEmpty()) {
                    clearAssociations()
                    return@setOnClickListener
                }
                subPanelMode = if (subPanelMode == SubPanelMode.CANDIDATE_GRID) {
                    SubPanelMode.MAIN_KEYBOARD
                } else {
                    SubPanelMode.CANDIDATE_GRID
                }
                setState(
                    SenaTopArrowView.IconMode.CANDIDATE_CHEVRON,
                    expanded = subPanelMode == SubPanelMode.CANDIDATE_GRID,
                    animate = true
                )
                rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this@SenaCompanionImeService))
            }
        }
        expandArrowBtn = expandBtn
        compRow.addView(expandBtn)
        composingRightWrap = compRow
        topBarRow.addView(compRow)

        root.addView(topBarRow)

        val divider = View(this).apply {
            setBackgroundColor(Color.parseColor(activeTheme.dividerHex))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1)
        }
        topDividerView = divider
        root.addView(divider)

        val hostFrame = FrameLayout(this).apply {
            clipChildren = false
            clipToPadding = false
            setPadding(dp(4), dp(5), dp(4), 0)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        deckHostFrame = hostFrame
        root.addView(hostFrame)

        rebuildKeyboardDeck(cfg)
        refreshTopBarState()
        return root
    }

    /**
     * Pre-allocates 32 reusable candidate [TextView] slots once per input view creation,
     * eliminating `removeAllViews()` and per-keystroke View/TouchListener GC churn.
     */
    private fun initPooledHorizontalCandidateViews(
        candScroll: HorizontalScrollView,
        candInner: LinearLayout,
    ) {
        candidateViewPool.clear()
        activePooledCandCount = 0
        activePooledCandCommit = null
        activePooledHoveredIdx = null

        val touchSlopPx = dp(8).toFloat()
        val downSwipePx = dp(14).toFloat()
        val cancelMarginPx = dp(28).toFloat()

        fun updatePoolHighlight(targetIdx: Int?) {
            if (activePooledHoveredIdx == targetIdx) return
            activePooledHoveredIdx = targetIdx
            for (i in 0 until activePooledCandCount) {
                val tv = candidateViewPool[i]
                val isHover = i == targetIdx
                tv.background = if (isHover) flatPillBg(activeTheme.accentSoftHex, cornerDp = 8) else null
                tv.setTextColor(Color.parseColor(if (isHover || i == 0) activeTheme.accentHex else activeTheme.textPrimaryHex))
                tv.setTypeface(null, if (isHover || i == 0) Typeface.BOLD else Typeface.NORMAL)
            }
        }

        fun hitTestPool(rawX: Float, rawY: Float): Pair<Int, TextView>? {
            val containerLoc = IntArray(2)
            candScroll.getLocationOnScreen(containerLoc)
            val cLeft = containerLoc[0].toFloat() - cancelMarginPx
            val cTop = containerLoc[1].toFloat() - cancelMarginPx
            val cRight = containerLoc[0].toFloat() + candScroll.width + cancelMarginPx
            val cBottom = containerLoc[1].toFloat() + candScroll.height + cancelMarginPx
            if (rawX < cLeft || rawX > cRight || rawY < cTop || rawY > cBottom) {
                return null
            }
            val loc = IntArray(2)
            for (i in 0 until activePooledCandCount) {
                val tv = candidateViewPool[i]
                if (!tv.isShown) continue
                tv.getLocationOnScreen(loc)
                if (rawX >= loc[0] && rawX <= loc[0] + tv.width && rawY >= loc[1] && rawY <= loc[1] + tv.height) {
                    return i to tv
                }
            }
            return null
        }

        for (slotIdx in 0 until CANDIDATE_POOL_CAPACITY) {
            val tv = TextView(this).apply {
                gravity = Gravity.CENTER
                visibility = View.GONE
                setPadding(dp(10), dp(3), dp(10), dp(3))
            }
            var downRawX = 0f
            var downRawY = 0f
            var lastRawX = 0f
            var lastRawY = 0f
            var downTimeMs = 0L
            var isRoamingDrag = false
            var swipeExpanded = false
            var depolluteTriggered = false

            val longPressTask = Runnable {
                if (slotIdx < activePooledCandCount && !depolluteTriggered) {
                    isRoamingDrag = true
                    candScroll.requestDisallowInterceptTouchEvent(true)
                    SenaHapticEngine.onLightTap(this@SenaCompanionImeService, tv)
                    updatePoolHighlight(slotIdx)
                    showOrMoveCandidatePreview(tv.text.toString(), downRawX, downRawY)
                }
            }

            val depolluteTask = Runnable {
                if (slotIdx < activePooledCandCount &&
                    !swipeExpanded &&
                    hypot(lastRawX - downRawX, lastRawY - downRawY) <= touchSlopPx
                ) {
                    val targetWord = tv.text?.toString().orEmpty()
                    if (targetWord.isNotEmpty() && !ImePrivacyAndSceneGuard.isUnlearnableOrSensitiveCandidate(targetWord)) {
                        depolluteTriggered = true
                        isRoamingDrag = false
                        runCatching { candPreviewPopup?.dismiss() }
                        updatePoolHighlight(null)
                        SenaHapticEngine.onActionClick(this@SenaCompanionImeService, tv)
                        showCandidateDepollutePopup(targetWord, downRawX, downRawY)
                    }
                }
            }

            tv.setOnTouchListener { v, ev ->
                if (slotIdx >= activePooledCandCount) return@setOnTouchListener false
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        runCatching { candDepollutePopup?.dismiss() }
                        isCandidateBarTouchLocked = true
                        downRawX = ev.rawX
                        downRawY = ev.rawY
                        lastRawX = ev.rawX
                        lastRawY = ev.rawY
                        downTimeMs = SystemClock.uptimeMillis()
                        isRoamingDrag = false
                        swipeExpanded = false
                        depolluteTriggered = false
                        v.alpha = 0.76f
                        mainHandler.removeCallbacks(longPressTask)
                        mainHandler.removeCallbacks(depolluteTask)
                        mainHandler.postDelayed(longPressTask, 320L)
                        mainHandler.postDelayed(depolluteTask, 620L)
                        true
                    }
                    MotionEvent.ACTION_MOVE -> {
                        lastRawX = ev.rawX
                        lastRawY = ev.rawY
                        val dx = ev.rawX - downRawX
                        val dy = ev.rawY - downRawY
                        if (hypot(dx, dy) > touchSlopPx) {
                            mainHandler.removeCallbacks(depolluteTask)
                        }
                        if (depolluteTriggered) {
                            return@setOnTouchListener true
                        }
                        if (!isRoamingDrag) {
                            if (hypot(dx, dy) > touchSlopPx) {
                                mainHandler.removeCallbacks(longPressTask)
                                v.alpha = 1.0f
                                if (!swipeExpanded && pinyinEngine.isComposing &&
                                    dy > downSwipePx && abs(dy) > 1.5f * abs(dx)
                                ) {
                                    swipeExpanded = true
                                    unlockCandidateBarTouchAndFlush()
                                    subPanelMode = SubPanelMode.CANDIDATE_GRID
                                    expandArrowBtn?.setState(
                                        SenaTopArrowView.IconMode.CANDIDATE_CHEVRON,
                                        expanded = true,
                                        animate = true
                                    )
                                    rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this@SenaCompanionImeService))
                                }
                            }
                        } else {
                            val hit = hitTestPool(ev.rawX, ev.rawY)
                            if (hit == null) {
                                updatePoolHighlight(null)
                                runCatching { candPreviewPopup?.dismiss() }
                            } else {
                                if (hit.first != activePooledHoveredIdx) {
                                    SenaHapticEngine.onLightTap(this@SenaCompanionImeService, hit.second)
                                }
                                updatePoolHighlight(hit.first)
                                showOrMoveCandidatePreview(hit.second.text.toString(), ev.rawX, ev.rawY)
                            }
                        }
                        true
                    }
                    MotionEvent.ACTION_UP -> {
                        v.alpha = 1.0f
                        mainHandler.removeCallbacks(longPressTask)
                        mainHandler.removeCallbacks(depolluteTask)
                        unlockCandidateBarTouchAndFlush()
                        if (depolluteTriggered) {
                            depolluteTriggered = false
                            isRoamingDrag = false
                            return@setOnTouchListener true
                        }
                        if (isRoamingDrag) {
                            val chosen = activePooledHoveredIdx
                            runCatching { candPreviewPopup?.dismiss() }
                            updatePoolHighlight(null)
                            if (chosen != null && chosen < activePooledCandCount) {
                                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, v)
                                activePooledCandCommit?.invoke(chosen)
                            }
                        } else if (!swipeExpanded &&
                            hypot(ev.rawX - downRawX, ev.rawY - downRawY) <= touchSlopPx &&
                            SystemClock.uptimeMillis() - downTimeMs < 320L
                        ) {
                            SenaHapticEngine.onLightTap(this@SenaCompanionImeService, v)
                            activePooledCandCommit?.invoke(slotIdx)
                        }
                        isRoamingDrag = false
                        true
                    }
                    MotionEvent.ACTION_CANCEL -> {
                        v.alpha = 1.0f
                        mainHandler.removeCallbacks(longPressTask)
                        mainHandler.removeCallbacks(depolluteTask)
                        unlockCandidateBarTouchAndFlush()
                        runCatching { candPreviewPopup?.dismiss() }
                        updatePoolHighlight(null)
                        isRoamingDrag = false
                        depolluteTriggered = false
                        true
                    }
                    else -> false
                }
            }

            candidateViewPool.add(tv)
            candInner.addView(tv)
        }
    }

    private fun setTextIfChanged(tv: TextView?, nextText: String) {
        if (tv == null) return
        if (tv.text?.toString() != nextText) {
            tv.text = nextText
        }
    }

    private fun bindPooledHorizontalCandidates(
        labels: List<String>,
        verticalPadDp: Int,
        onCommit: (Int) -> Unit,
    ) {
        val candScroll = candidateScrollView ?: return
        val count = minOf(labels.size, candidateViewPool.size)
        val candFontSp = if (largeCandidateFont) 18.5f else 16.5f
        val padH = dp(10)
        val padV = dp(verticalPadDp)
        val accentColor = Color.parseColor(activeTheme.accentHex)
        val primaryColor = Color.parseColor(activeTheme.textPrimaryHex)
        val fontOrPadChanged = candFontSp != lastAppliedCandFontSp || padV != lastAppliedCandPadV
        lastAppliedCandFontSp = candFontSp
        lastAppliedCandPadV = padV

        val prevHover = activePooledHoveredIdx
        activePooledHoveredIdx = null
        activePooledCandCount = count
        activePooledCandCommit = onCommit
        if (candScroll.scrollX != 0) {
            candScroll.scrollTo(0, 0)
        }

        for (i in 0 until count) {
            val tv = candidateViewPool[i]
            val isPrimary = i == 0
            setTextIfChanged(tv, labels[i])
            if (tv.alpha != 1.0f) tv.alpha = 1.0f
            if (prevHover == i && tv.background != null) tv.background = null
            if (fontOrPadChanged) {
                tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, candFontSp)
                tv.setPadding(padH, padV, padH, padV)
            }
            val targetColor = if (isPrimary) accentColor else primaryColor
            if (tv.currentTextColor != targetColor) {
                tv.setTextColor(targetColor)
            }
            val wantBold = isPrimary
            if ((tv.typeface?.isBold == true) != wantBold) {
                tv.setTypeface(null, if (wantBold) Typeface.BOLD else Typeface.NORMAL)
            }
            if (tv.visibility != View.VISIBLE) {
                tv.visibility = View.VISIBLE
            }
        }
        for (i in count until candidateViewPool.size) {
            val tv = candidateViewPool[i]
            if (tv.visibility != View.GONE) {
                tv.visibility = View.GONE
            }
        }
    }

    private fun syncVisualTokensFromConfig(cfg: SyncedConfig) {
        activeTheme = SenaSkinTheme.forSkin(cfg.skin)
        heightScale = cfg.heightScaleFactor()
        largeCandidateFont = cfg.candidateFontLarge
        pinyinEngine.configureTypingAssists(
            spatialCorrection = cfg.spatialErrorCorrectionEnabled,
            fuzzyPinyin = cfg.fuzzyPinyinEnabled,
        )
        rootContainer?.setBackgroundColor(Color.parseColor(activeTheme.chassisHex))
        topDividerView?.setBackgroundColor(Color.parseColor(activeTheme.dividerHex))
        composingSyllableTv?.setTextColor(Color.parseColor(activeTheme.textSecondaryHex))
        inlineHintTv?.setTextColor(Color.parseColor(activeTheme.textSecondaryHex))
        collapseArrowBtn?.applyColors(activeTheme.textSecondaryHex, activeTheme.keyFuncHex)
        expandArrowBtn?.applyColors(activeTheme.textSecondaryHex, activeTheme.keyFuncHex)
    }

    // =========================================================================
    // Sogou Minimalist Keyboard Decks (Zero-Dead-Zone Plane + One-Handed 82% Dock)
    // =========================================================================

    private fun rebuildKeyboardDeck(cfg: SyncedConfig) {
        syncVisualTokensFromConfig(cfg)
        val host = deckHostFrame ?: return
        touchPlaneController.cancelAllActivePointers()
        dismissFloatingPopups()

        host.removeAllViews()
        activeDeckLayout = null
        keyViewsById.clear()
        qwertyLetterViews.clear()
        activeEnterKeyTv = null
        activeQwertySepKeyTv = null
        activeEnglishShiftKeyTv = null
        activeT9Key1TopTv = null
        activeT9RightSepPunctTv = null
        activeT9LeftRailCol = null
        t9LeftRailSylPool.clear()
        t9LeftRailDividerView = null
        t9LeftRailPunctPool.clear()
        lastAppliedQwertyUpperCase = null
        lastAppliedShiftVisualState = null
        lastAppliedCandFontSp = -1f
        lastAppliedCandPadV = -1
        lastAppliedTopBarSignature = ""

        val innerView: View = when (subPanelMode) {
            SubPanelMode.NUMERIC_123 -> buildNumeric123Deck(cfg)
            SubPanelMode.SYMBOLS_PANEL -> buildSymbolsPanelDeck(cfg)
            SubPanelMode.CANDIDATE_GRID -> buildExpandedCandidateGridDeck(cfg)
            SubPanelMode.TOOLBOX_PANEL -> buildSogouToolboxDeck(cfg)
            SubPanelMode.ROLE_PANEL -> buildRoleSelectorDeck(cfg)
            SubPanelMode.SKIN_PANEL -> buildSkinSelectorDeck(cfg)
            SubPanelMode.INLINE_API_PANEL -> buildInlineApiDrawerDeck(cfg)
            SubPanelMode.MAIN_KEYBOARD -> {
                if (activeLayout == ImeKeyboardLayout.T9_PINYIN) {
                    buildT9PinyinDeck(cfg)
                } else {
                    buildQwertyDeck(cfg)
                }
            }
        }

        val oneHand = SenaNativePrefs.normalizeOneHandMode(cfg.oneHandMode)
        if (oneHand == "left" || oneHand == "right") {
            host.addView(wrapInOneHandedDock(innerView, oneHand == "left", cfg))
        } else {
            host.addView(innerView)
        }
    }

    /**
     * Updates dynamic deck chrome (Enter action label, 26-Key `分词/，`, English `Shift`,
     * T9 Key `1` `分词`，T9 right `。/分词`, and T9 left syllable/punctuation filter rail) strictly IN-PLACE
     * without destroying the View tree or dropping active multi-touch pointers.
     */
    private fun updateDynamicDeckChromeInPlace(snap: DecodeSnapshot? = null) {
        if (subPanelMode != SubPanelMode.MAIN_KEYBOARD && subPanelMode != SubPanelMode.NUMERIC_123) {
            return
        }
        val composing = pinyinEngine.isComposing
        setTextIfChanged(activeEnterKeyTv, if (composing) "确认" else currentImeActionLabel)
        setTextIfChanged(activeQwertySepKeyTv, if (composing) "分词" else "，")
        setTextIfChanged(activeT9Key1TopTv, if (composing) "分词" else "，/ .")
        setTextIfChanged(activeT9RightSepPunctTv, if (composing) "分词" else "。")

        activeEnglishShiftKeyTv?.let { shiftTv ->
            if (lastAppliedShiftVisualState != shiftState) {
                lastAppliedShiftVisualState = shiftState
                val shiftActive = shiftState != ShiftState.OFF
                setTextIfChanged(shiftTv, if (shiftState == ShiftState.CAPS_LOCK) "⇪" else "⇧")
                shiftTv.setTextColor(Color.parseColor(if (shiftActive) activeTheme.accentHex else activeTheme.textPrimaryHex))
                shiftTv.background = sogouKeyBg(
                    if (shiftActive) activeTheme.keyPrimaryHex else activeTheme.keyFuncHex,
                    activeTheme.keyFuncRimHex,
                    cornerDp = 6
                )
            }
        }
        if (qwertyLetterViews.isNotEmpty()) {
            refreshQwertyLetterCase()
        }

        val railCol = activeT9LeftRailCol
        if (railCol != null && activeLayout == ImeKeyboardLayout.T9_PINYIN) {
            val activeSnap = snap ?: pinyinEngine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN)
            populateT9LeftRailColumn(railCol, activeSnap)
        }
    }

    private fun registerPlaneKey(
        deck: TouchPlaneDeckLayout,
        id: String,
        view: View,
        kind: TouchKeyKind,
        primaryChar: Char = '\u0000',
        previewLabelProvider: (() -> String)? = null,
        secondaryToken: String? = null,
        actionMenuProvider: (() -> ActionLongPressMenuSpec?)? = null,
        onTapAction: (() -> Unit)? = null,
    ) {
        keyViewsById[id] = view
        deck.registerKeyView(
            TouchPlaneDeckLayout.BoundKeyView(
                id = id,
                view = view,
                kind = kind,
                primaryChar = primaryChar,
                previewLabelProvider = previewLabelProvider,
                secondaryToken = secondaryToken,
                onTapAction = onTapAction,
                actionMenuProvider = actionMenuProvider,
            )
        )
    }

    private fun wrapInOneHandedDock(deckView: View, dockLeft: Boolean, cfg: SyncedConfig): View {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        val sideRail = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(4), dp(8), dp(4), dp(8))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 0.18f)
        }

        val switchHandBtn = TextView(this).apply {
            text = if (dockLeft) "›" else "‹"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(activeTheme.textPrimaryHex))
            background = flatPillBg(activeTheme.keyFuncHex, cornerDp = 10)
            layoutParams = LinearLayout.LayoutParams(dp(44), dp(44)).apply {
                bottomMargin = dp(12)
            }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                val updated = cfg.copy(oneHandMode = if (dockLeft) "right" else "left")
                SenaNativePrefs.saveConfig(this@SenaCompanionImeService, updated)
                rebuildKeyboardDeck(updated)
            }
        }

        val restoreFullBtn = TextView(this).apply {
            text = "⤢"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            setTextColor(Color.parseColor(activeTheme.accentHex))
            background = flatPillBg(activeTheme.keyPrimaryHex, cornerDp = 10)
            layoutParams = LinearLayout.LayoutParams(dp(44), dp(44))
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                val updated = cfg.copy(oneHandMode = "off")
                SenaNativePrefs.saveConfig(this@SenaCompanionImeService, updated)
                rebuildKeyboardDeck(updated)
            }
        }

        sideRail.addView(switchHandBtn)
        sideRail.addView(restoreFullBtn)

        val deckHolder = FrameLayout(this).apply {
            clipChildren = false
            clipToPadding = false
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 0.82f)
            addView(deckView)
        }

        if (dockLeft) {
            row.addView(deckHolder)
            row.addView(sideRail)
        } else {
            row.addView(sideRail)
            row.addView(deckHolder)
        }
        return row
    }

    /**
     * Sogou 26-Key Zero-Dead-Zone Minimalist Deck (`TouchPlaneDeckLayout`).
     */
    private fun buildQwertyDeck(cfg: SyncedConfig): View {
        val deck = TouchPlaneDeckLayout(this, touchPlaneController).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        activeDeckLayout = deck

        if (cfg.numberRowEnabled) {
            val numRow = makeKeyRow(heightDp = 36)
            for (d in "1234567890") {
                val tok = d.toString()
                val tv = makePassiveKeyView(
                    label = tok,
                    weight = 1f,
                    fillHex = activeTheme.keyPrimaryHex,
                    rimHex = activeTheme.keyPrimaryRimHex,
                    textHex = activeTheme.textPrimaryHex,
                    textSp = 15f,
                    bold = false,
                )
                registerPlaneKey(deck, "num_$d", tv, TouchKeyKind.ACTION_TAP) {
                    onDigitOrPunctuationPressed(tok)
                }
                numRow.addView(tv)
            }
            deck.addView(numRow)
        }

        val showTopRowHints = !cfg.numberRowEnabled
        val hintColor = Color.parseColor(activeTheme.textSecondaryHex)
        val hintPx = spPx(9.5f)

        val row1 = makeKeyRow(heightDp = 43)
        for (c in "qwertyuiop") {
            val sec = KeyboardTouchPlaneController.QWERTY_SECONDARY_TOKENS[c]
            val tv = makePlaneLetterKeyView(c, if (showTopRowHints) sec.orEmpty() else "", hintColor, hintPx)
            qwertyLetterViews.add(c to tv)
            registerPlaneKey(
                deck = deck,
                id = "q_$c",
                view = tv,
                kind = TouchKeyKind.QWERTY_LETTER,
                primaryChar = c,
                previewLabelProvider = { tv.text.toString() },
                secondaryToken = sec,
            )
            row1.addView(tv)
        }
        deck.addView(row1)

        val row2 = makeKeyRow(heightDp = 43).apply {
            setPadding(dp(15), 0, dp(15), 0)
        }
        for (c in "asdfghjkl") {
            val sec = KeyboardTouchPlaneController.QWERTY_SECONDARY_TOKENS[c]
            val tv = makePlaneLetterKeyView(c, "", hintColor, hintPx)
            qwertyLetterViews.add(c to tv)
            registerPlaneKey(
                deck = deck,
                id = "q_$c",
                view = tv,
                kind = TouchKeyKind.QWERTY_LETTER,
                primaryChar = c,
                previewLabelProvider = { tv.text.toString() },
                secondaryToken = sec,
            )
            row2.addView(tv)
        }
        deck.addView(row2)

        val row3 = makeKeyRow(heightDp = 43)
        val isEnglish = activeLayout == ImeKeyboardLayout.ENGLISH_QWERTY
        if (isEnglish) {
            val shiftActive = shiftState != ShiftState.OFF
            val shiftLabel = if (shiftState == ShiftState.CAPS_LOCK) "⇪" else "⇧"
            val shiftTv = makePassiveKeyView(
                label = shiftLabel,
                weight = 1.45f,
                fillHex = if (shiftActive) activeTheme.keyPrimaryHex else activeTheme.keyFuncHex,
                rimHex = activeTheme.keyFuncRimHex,
                textHex = if (shiftActive) activeTheme.accentHex else activeTheme.textPrimaryHex,
                textSp = 16f,
                bold = true,
            )
            activeEnglishShiftKeyTv = shiftTv
            registerPlaneKey(deck, "q_shift", shiftTv, TouchKeyKind.ACTION_TAP) {
                shiftState = when (shiftState) {
                    ShiftState.OFF -> ShiftState.ONE_SHOT
                    ShiftState.ONE_SHOT -> ShiftState.CAPS_LOCK
                    ShiftState.CAPS_LOCK -> ShiftState.OFF
                }
                updateDynamicDeckChromeInPlace()
            }
            row3.addView(shiftTv)
        } else {
            val sepLabel = if (pinyinEngine.isComposing) "分词" else "，"
            val sepTv = makePassiveKeyView(
                label = sepLabel,
                weight = 1.45f,
                fillHex = activeTheme.keyFuncHex,
                rimHex = activeTheme.keyFuncRimHex,
                textHex = activeTheme.textPrimaryHex,
                textSp = 13.5f,
                bold = false,
            )
            activeQwertySepKeyTv = sepTv
            registerPlaneKey(deck, "q_sep", sepTv, TouchKeyKind.ACTION_TAP) {
                if (pinyinEngine.isComposing) {
                    val snap = pinyinEngine.appendKey('\'', activeLayout)
                    applyDecodeSnapshot(snap)
                    updateDynamicDeckChromeInPlace(snap)
                } else {
                    onDigitOrPunctuationPressed("，")
                }
            }
            row3.addView(sepTv)
        }

        for (c in "zxcvbnm") {
            val sec = KeyboardTouchPlaneController.QWERTY_SECONDARY_TOKENS[c]
            val tv = makePlaneLetterKeyView(c, "", hintColor, hintPx)
            qwertyLetterViews.add(c to tv)
            registerPlaneKey(
                deck = deck,
                id = "q_$c",
                view = tv,
                kind = TouchKeyKind.QWERTY_LETTER,
                primaryChar = c,
                previewLabelProvider = { tv.text.toString() },
                secondaryToken = sec,
            )
            row3.addView(tv)
        }

        val bsTv = makePassiveBackspaceView(weight = 1.45f, verticalStack = false)
        registerPlaneKey(deck, "q_backspace", bsTv, TouchKeyKind.REPEAT_BACKSPACE)
        row3.addView(bsTv)
        deck.addView(row3)

        // 5-Key Golden Ratio Bottom Bar: [符 14%] [123 14%] [空格 42%] [中/英 14%] [回车 16%]
        val row4 = makeKeyRow(heightDp = 43, bottomMarginDp = 2)
        val symTv = makePassiveKeyView("符", 1.4f, activeTheme.keyFuncHex, activeTheme.keyFuncRimHex, activeTheme.textPrimaryHex, 13.5f, false)
        registerPlaneKey(deck, "q_sym", symTv, TouchKeyKind.ACTION_TAP) {
            subPanelMode = SubPanelMode.SYMBOLS_PANEL
            rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this))
            refreshTopBarState()
        }
        row4.addView(symTv)

        val numSwitchTv = makePassiveKeyView("123", 1.4f, activeTheme.keyFuncHex, activeTheme.keyFuncRimHex, activeTheme.textPrimaryHex, 13f, false)
        registerPlaneKey(deck, "q_123", numSwitchTv, TouchKeyKind.ACTION_TAP) {
            commitRawOrFirstBeforeSwitch()
            subPanelMode = SubPanelMode.NUMERIC_123
            rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this))
            refreshTopBarState()
        }
        row4.addView(numSwitchTv)

        val spaceLabel = when (activeLayout) {
            ImeKeyboardLayout.ENGLISH_QWERTY -> "English"
            ImeKeyboardLayout.SHUANGPIN_XIAOHE -> "小鹤双拼"
            ImeKeyboardLayout.SHUANGPIN_ZIRANMA -> "自然码"
            else -> "空格"
        }
        val spaceTv = makePassiveKeyView(spaceLabel, 4.2f, activeTheme.keyPrimaryHex, activeTheme.keyPrimaryRimHex, activeTheme.textSecondaryHex, 12.5f, false)
        registerPlaneKey(deck, "q_space", spaceTv, TouchKeyKind.ACTION_TAP) {
            onSpacePressed(SenaNativePrefs.fastCachedConfig(this))
        }
        row4.addView(spaceTv)

        val langLabel = if (isEnglish) "英/中" else "中/英"
        val langTv = makePassiveLangKeyView(langLabel, 1.4f)
        registerPlaneKey(
            deck = deck,
            id = "q_lang",
            view = langTv,
            kind = TouchKeyKind.ACTION_TAP,
            actionMenuProvider = {
                ActionLongPressMenuSpec.chineseLayoutSwitcher(
                    resolvePreferredChineseLayout(SenaNativePrefs.fastCachedConfig(this))
                )
            },
        ) {
            toggleChineseAndEnglish()
        }
        row4.addView(langTv)

        val enterTv = makePassiveEnterKeyView(weight = 1.6f)
        activeEnterKeyTv = enterTv
        registerPlaneKey(deck, "q_enter", enterTv, TouchKeyKind.ACTION_TAP) {
            onEnterPressed()
        }
        row4.addView(enterTv)
        deck.addView(row4)

        refreshQwertyLetterCase()
        return deck
    }

    /**
     * Sogou 9-Key T9 Zero-Dead-Zone Minimalist Deck (`TouchPlaneDeckLayout`).
     * Left syllable/punctuation ScrollView is registered as a passthrough region, while all 9 T9 cells,
     * right function column, and bottom 5-key bar run on the unified `ACTION_DOWN`-aligned touch plane.
     */
    private fun buildT9PinyinDeck(cfg: SyncedConfig): View {
        val deck = TouchPlaneDeckLayout(this, touchPlaneController).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        activeDeckLayout = deck

        val gridArea = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                scaledDp(168)
            ).apply { bottomMargin = dp(5) }
        }

        val leftScroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            background = flatPillBg(activeTheme.railWellHex, cornerDp = 6)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 0.96f).apply {
                marginStart = dp(2)
                marginEnd = dp(3)
            }
        }
        val leftCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(3), dp(3), dp(3), dp(3))
        }
        activeT9LeftRailCol = leftCol
        populateT9LeftRailColumn(leftCol, pinyinEngine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN))
        leftScroll.addView(leftCol)
        deck.registerPassthroughRegion(leftScroll)
        gridArea.addView(leftScroll)

        // Center 3x3 T9 Grid
        val centerCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 3.25f)
        }
        val key1Top = if (pinyinEngine.isComposing) "分词" else "，/ ."
        val t9Rows = listOf(
            listOfTriple("1", key1Top, '1', "2", "ABC", '2', "3", "DEF", '3'),
            listOfTriple("4", "GHI", '4', "5", "JKL", '5', "6", "MNO", '6'),
            listOfTriple("7", "PQRS", '7', "8", "TUV", '8', "9", "WXYZ", '9'),
        )
        t9Rows.forEachIndexed { rIdx, r ->
            val rowView = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f).apply {
                    bottomMargin = if (rIdx < 2) dp(5) else 0
                }
            }
            for ((digitLbl, mainLbl, keyCh) in r) {
                val (cellView, topTv) = makePassiveT9CellView(mainLbl, digitLbl)
                if (keyCh == '1') {
                    activeT9Key1TopTv = topTv
                }
                registerPlaneKey(
                    deck = deck,
                    id = "t9_$keyCh",
                    view = cellView,
                    kind = TouchKeyKind.T9_CELL,
                    primaryChar = keyCh,
                )
                rowView.addView(cellView)
            }
            centerCol.addView(rowView)
        }
        gridArea.addView(centerCol)

        // Right Function Column: [⌫] [重输] [26键]
        val rightCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 0.98f).apply {
                marginStart = dp(3)
                marginEnd = dp(2)
            }
        }
        val bsTv = makePassiveBackspaceView(weight = 1f, verticalStack = true)
        registerPlaneKey(deck, "t9_backspace", bsTv, TouchKeyKind.REPEAT_BACKSPACE)
        rightCol.addView(bsTv)

        val clearTv = makePassiveVerticalFuncKeyView(if (cfg.isEn) "Clear" else "重输", bottomGapDp = 5)
        registerPlaneKey(deck, "t9_clear", clearTv, TouchKeyKind.ACTION_TAP) {
            if (pinyinEngine.isComposing) {
                clearComposingBuffer()
            } else {
                clearEntireFieldWithUndo()
            }
        }
        rightCol.addView(clearTv)

        val sepPeriodTv = makePassiveVerticalFuncKeyView(if (pinyinEngine.isComposing) "分词" else "。", bottomGapDp = 0)
        activeT9RightSepPunctTv = sepPeriodTv
        registerPlaneKey(deck, "t9_sep_period", sepPeriodTv, TouchKeyKind.ACTION_TAP) {
            if (pinyinEngine.isComposing) {
                val snap = pinyinEngine.appendKey('\'', ImeKeyboardLayout.T9_PINYIN)
                applyDecodeSnapshot(snap)
                updateDynamicDeckChromeInPlace(snap)
            } else {
                onDigitOrPunctuationPressed("。")
            }
        }
        rightCol.addView(sepPeriodTv)
        gridArea.addView(rightCol)
        deck.addView(gridArea)

        // 5-Key Golden Ratio Bottom Row: [符 14%] [123 14%] [空格 42%] [中/英 14%] [回车 16%]
        val bottomRow = makeKeyRow(heightDp = 43, bottomMarginDp = 2)
        val symTv = makePassiveKeyView("符", 1.4f, activeTheme.keyFuncHex, activeTheme.keyFuncRimHex, activeTheme.textPrimaryHex, 13.5f, false)
        registerPlaneKey(deck, "t9_sym", symTv, TouchKeyKind.ACTION_TAP) {
            subPanelMode = SubPanelMode.SYMBOLS_PANEL
            rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this))
            refreshTopBarState()
        }
        bottomRow.addView(symTv)

        val numTv = makePassiveKeyView("123", 1.4f, activeTheme.keyFuncHex, activeTheme.keyFuncRimHex, activeTheme.textPrimaryHex, 13f, false)
        registerPlaneKey(deck, "t9_123", numTv, TouchKeyKind.ACTION_TAP) {
            commitRawOrFirstBeforeSwitch()
            subPanelMode = SubPanelMode.NUMERIC_123
            rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this))
            refreshTopBarState()
        }
        bottomRow.addView(numTv)

        val spaceTv = makePassiveKeyView("空格", 4.2f, activeTheme.keyPrimaryHex, activeTheme.keyPrimaryRimHex, activeTheme.textSecondaryHex, 13f, false)
        registerPlaneKey(deck, "t9_space", spaceTv, TouchKeyKind.ACTION_TAP) {
            onSpacePressed(SenaNativePrefs.fastCachedConfig(this))
        }
        bottomRow.addView(spaceTv)

        val langTv = makePassiveLangKeyView("中/英", 1.4f)
        registerPlaneKey(
            deck = deck,
            id = "t9_lang",
            view = langTv,
            kind = TouchKeyKind.ACTION_TAP,
            actionMenuProvider = {
                ActionLongPressMenuSpec.chineseLayoutSwitcher(
                    resolvePreferredChineseLayout(SenaNativePrefs.fastCachedConfig(this))
                )
            },
        ) {
            toggleChineseAndEnglish()
        }
        bottomRow.addView(langTv)

        val enterTv = makePassiveEnterKeyView(weight = 1.6f)
        activeEnterKeyTv = enterTv
        registerPlaneKey(deck, "t9_enter", enterTv, TouchKeyKind.ACTION_TAP) {
            onEnterPressed()
        }
        bottomRow.addView(enterTv)
        deck.addView(bottomRow)

        return deck
    }

    private fun ensureT9LeftRailPoolInitialized(leftCol: LinearLayout) {
        if (t9LeftRailSylPool.isNotEmpty()) return
        val defaultPuncts = listOf("。", "，", "？", "！", "、", "：")
        for (i in 0 until 12) {
            val tv = TextView(this).apply {
                gravity = Gravity.CENTER
                visibility = View.GONE
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
                setPadding(dp(2), dp(8), dp(2), dp(8))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(2) }
                setOnClickListener {
                    val syl = tag as? String ?: return@setOnClickListener
                    if (syl.isEmpty()) return@setOnClickListener
                    SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                    lockedT9SylUi = if (lockedT9SylUi == syl) null else syl
                    val nextSnap = if (lockedT9SylUi != null) {
                        pinyinEngine.lockT9SyllableFilter(syl, ImeKeyboardLayout.T9_PINYIN)
                    } else {
                        pinyinEngine.lockT9SyllableFilter("", ImeKeyboardLayout.T9_PINYIN)
                    }
                    applyDecodeSnapshot(nextSnap)
                    updateDynamicDeckChromeInPlace(nextSnap)
                }
            }
            t9LeftRailSylPool.add(tv)
            leftCol.addView(tv)
        }
        val div = View(this).apply {
            visibility = View.GONE
            setBackgroundColor(Color.parseColor(activeTheme.dividerHex))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1).apply {
                topMargin = dp(3)
                bottomMargin = dp(3)
            }
        }
        t9LeftRailDividerView = div
        leftCol.addView(div)
        for (p in defaultPuncts) {
            val pTv = makeLeftRailPunctCell(p).apply { visibility = View.GONE }
            t9LeftRailPunctPool.add(pTv)
            leftCol.addView(pTv)
        }
    }

    private fun populateT9LeftRailColumn(leftCol: LinearLayout, snap: DecodeSnapshot) {
        ensureT9LeftRailPoolInitialized(leftCol)
        val sylItems = snap.t9SidebarSyllables
        val sylCount = minOf(sylItems.size, t9LeftRailSylPool.size)
        val accentColor = Color.parseColor(activeTheme.accentHex)
        val primaryColor = Color.parseColor(activeTheme.textPrimaryHex)

        for (i in 0 until sylCount) {
            val syl = sylItems[i]
            val isLocked = syl == lockedT9SylUi
            val tv = t9LeftRailSylPool[i]
            tv.tag = syl
            setTextIfChanged(tv, syl)
            val wantBold = isLocked
            if ((tv.typeface?.isBold == true) != wantBold) {
                tv.setTypeface(null, if (wantBold) Typeface.BOLD else Typeface.NORMAL)
            }
            val targetColor = if (isLocked) accentColor else primaryColor
            if (tv.currentTextColor != targetColor) {
                tv.setTextColor(targetColor)
            }
            tv.background = if (isLocked) flatPillBg(activeTheme.keyPrimaryHex, cornerDp = 5) else null
            if (tv.visibility != View.VISIBLE) tv.visibility = View.VISIBLE
        }
        for (i in sylCount until t9LeftRailSylPool.size) {
            val tv = t9LeftRailSylPool[i]
            tv.tag = null
            if (tv.visibility != View.GONE) tv.visibility = View.GONE
        }

        val showDivider = sylCount in 1..3
        val div = t9LeftRailDividerView
        if (div != null) {
            val wantDivVis = if (showDivider) View.VISIBLE else View.GONE
            if (div.visibility != wantDivVis) div.visibility = wantDivVis
        }

        val punctShowCount = when {
            sylCount == 0 -> t9LeftRailPunctPool.size
            sylCount < 4 -> minOf(t9LeftRailPunctPool.size, 4 - sylCount + 1)
            else -> 0
        }
        for (i in t9LeftRailPunctPool.indices) {
            val pTv = t9LeftRailPunctPool[i]
            val wantVis = if (i < punctShowCount) View.VISIBLE else View.GONE
            if (pTv.visibility != wantVis) pTv.visibility = wantVis
        }
    }

    private fun makeLeftRailPunctCell(punct: String): TextView =
        TextView(this).apply {
            text = punct
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setTextColor(Color.parseColor(activeTheme.textSecondaryHex))
            setPadding(dp(2), dp(7), dp(2), dp(7))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(2) }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                onDigitOrPunctuationPressed(punct)
            }
        }

    private fun buildNumeric123Deck(cfg: SyncedConfig): View {
        val deck = TouchPlaneDeckLayout(this, touchPlaneController).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        activeDeckLayout = deck

        val rows = listOf(
            listOf("+", "1", "2", "3", "⌫"),
            listOf("-", "4", "5", "6", "符"),
            listOf("*", "7", "8", "9", "@"),
            listOf("返回", ":", "0", ".", "回车"),
        )
        rows.forEachIndexed { rIdx, items ->
            val row = makeKeyRow(heightDp = 48, bottomMarginDp = if (rIdx < 3) 5 else 2)
            for (tok in items) {
                when (tok) {
                    "⌫" -> {
                        val bsTv = makePassiveBackspaceView(weight = 1f, verticalStack = false)
                        registerPlaneKey(deck, "num_bs", bsTv, TouchKeyKind.REPEAT_BACKSPACE)
                        row.addView(bsTv)
                    }
                    "返回" -> {
                        val backTv = makePassiveKeyView(if (cfg.isEn) "ABC" else "返回", 1f, activeTheme.keyFuncHex, activeTheme.keyFuncRimHex, activeTheme.textPrimaryHex, 13.5f, false)
                        registerPlaneKey(deck, "num_back", backTv, TouchKeyKind.ACTION_TAP) {
                            subPanelMode = SubPanelMode.MAIN_KEYBOARD
                            rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this))
                            refreshTopBarState()
                        }
                        row.addView(backTv)
                    }
                    "符" -> {
                        val symTv = makePassiveKeyView("符", 1f, activeTheme.keyFuncHex, activeTheme.keyFuncRimHex, activeTheme.textPrimaryHex, 13.5f, false)
                        registerPlaneKey(deck, "num_sym", symTv, TouchKeyKind.ACTION_TAP) {
                            subPanelMode = SubPanelMode.SYMBOLS_PANEL
                            rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this))
                            refreshTopBarState()
                        }
                        row.addView(symTv)
                    }
                    "回车" -> {
                        val enterTv = makePassiveEnterKeyView(weight = 1f)
                        activeEnterKeyTv = enterTv
                        registerPlaneKey(deck, "num_enter", enterTv, TouchKeyKind.ACTION_TAP) {
                            onEnterPressed()
                        }
                        row.addView(enterTv)
                    }
                    in listOf("0", "1", "2", "3", "4", "5", "6", "7", "8", "9") -> {
                        val dTv = makePassiveKeyView(tok, 1.15f, activeTheme.keyPrimaryHex, activeTheme.keyPrimaryRimHex, activeTheme.textPrimaryHex, 18f, false)
                        registerPlaneKey(deck, "num_d_$tok", dTv, TouchKeyKind.ACTION_TAP) {
                            commitDirectText(tok)
                        }
                        row.addView(dTv)
                    }
                    else -> {
                        val opTv = makePassiveKeyView(tok, 0.95f, activeTheme.keyFuncHex, activeTheme.keyFuncRimHex, activeTheme.textPrimaryHex, 15f, false)
                        registerPlaneKey(deck, "num_op_$tok", opTv, TouchKeyKind.ACTION_TAP) {
                            commitDirectText(tok)
                        }
                        row.addView(opTv)
                    }
                }
            }
            deck.addView(row)
        }
        return deck
    }

    private fun buildSymbolsPanelDeck(cfg: SyncedConfig): View {
        val categories = listOf(
            (if (cfg.isEn) "Common" else "常用") to listOf(
                "，", "。", "？", "！", "、", "：", "；", "“", "”", "（", "）", "【",
                "】", "《", "》", "—", "…", "·", "～", "/", "@", "#", "%", "&",
            ),
            (if (cfg.isEn) "ASCII" else "英文") to listOf(
                ",", ".", "?", "!", ":", ";", "\"", "'", "(", ")", "[", "]",
                "{", "}", "<", ">", "/", "\\", "|", "-", "_", "+", "=", "*",
            ),
            (if (cfg.isEn) "Prompt" else "AI指令") to listOf(
                "# ", "## ", "- ", "1. ", "```", "`", "> ", "--ar ",
                "--v ", "--s ", "16:9", "9:16", "4:3", "3:4", "85mm", "f/1.8",
            ),
            (if (cfg.isEn) "Emoji" else "表情") to listOf(
                "✨", "🚀", "💡", "🎯", "📌", "✅", "⚠️", "🔥",
                "📝", "🔍", "💻", "🎨", "🎬", "👍", "❤️", "🎉",
            ),
        )

        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        val body = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                scaledDp(168)
            ).apply { bottomMargin = dp(5) }
        }

        val leftCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = flatPillBg(activeTheme.railWellHex, cornerDp = 6)
            setPadding(dp(3), dp(3), dp(3), dp(3))
            layoutParams = LinearLayout.LayoutParams(dp(64), ViewGroup.LayoutParams.MATCH_PARENT).apply {
                marginStart = dp(2)
                marginEnd = dp(4)
            }
        }
        categories.forEachIndexed { idx, (title, _) ->
            val active = idx == symbolTabIndex
            leftCol.addView(TextView(this).apply {
                text = title
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(Color.parseColor(if (active) activeTheme.accentHex else activeTheme.textSecondaryHex))
                background = flatPillBg(if (active) activeTheme.keyPrimaryHex else "#00000000", cornerDp = 5)
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f).apply {
                    bottomMargin = if (idx < categories.lastIndex) dp(3) else 0
                }
                setOnClickListener {
                    SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                    symbolTabIndex = idx
                    rebuildKeyboardDeck(cfg)
                }
            })
        }
        body.addView(leftCol)

        val gridScroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
        }
        val gridWrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        val tokens = categories[symbolTabIndex.coerceIn(0, categories.lastIndex)].second
        val cols = 4
        var i = 0
        while (i < tokens.size) {
            val row = makeKeyRow(heightDp = 39, bottomMarginDp = 4, scaleRow = false)
            for (c in 0 until cols) {
                val tok = tokens.getOrNull(i + c)
                if (tok != null) {
                    row.addView(makeScrollSafeSymbolKey(tok, weight = 1f, textSp = 13.5f) {
                        commitDirectText(tok)
                    })
                } else {
                    row.addView(View(this).apply {
                        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                            marginStart = dp(2)
                            marginEnd = dp(2)
                        }
                    })
                }
            }
            gridWrap.addView(row)
            i += cols
        }
        gridScroll.addView(gridWrap)
        body.addView(gridScroll)
        outer.addView(body)

        val bottom = makeKeyRow(heightDp = 43, bottomMarginDp = 2)
        bottom.addView(makeStandaloneActionKey(if (cfg.isEn) "Back" else "返回", weight = 1.3f, fillHex = activeTheme.keyFuncHex, rimHex = activeTheme.keyFuncRimHex, textHex = activeTheme.textPrimaryHex, textSp = 13.5f) {
            subPanelMode = SubPanelMode.MAIN_KEYBOARD
            rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this))
            refreshTopBarState()
        })
        bottom.addView(makeStandaloneActionKey("123", weight = 1.1f, fillHex = activeTheme.keyFuncHex, rimHex = activeTheme.keyFuncRimHex, textHex = activeTheme.textPrimaryHex, textSp = 13f) {
            subPanelMode = SubPanelMode.NUMERIC_123
            rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this))
            refreshTopBarState()
        })
        bottom.addView(makeStandaloneActionKey("空格", weight = 3.6f, fillHex = activeTheme.keyPrimaryHex, rimHex = activeTheme.keyPrimaryRimHex, textHex = activeTheme.textSecondaryHex, textSp = 13f) {
            commitDirectText(" ")
        })
        bottom.addView(makeStandaloneRepeatableBackspaceButton(weight = 1.3f, verticalStack = false))
        outer.addView(bottom)
        return outer
    }

    private fun buildExpandedCandidateGridDeck(cfg: SyncedConfig): View {
        val snap = pinyinEngine.decodeCurrent(activeLayout)
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                scaledDp(216)
            )
        }

        val leftPane = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 4f)
        }

        val filterRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(2), 0, dp(2), dp(4))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(32)
            )
        }
        val filterTabs = listOf(
            CandidateGridFilter.ALL to (if (cfg.isEn) "All" else "全部"),
            CandidateGridFilter.SINGLE_CHAR to (if (cfg.isEn) "1-Char" else "仅单字"),
            CandidateGridFilter.MULTI_CHAR to (if (cfg.isEn) "Phrases" else "多字词"),
        )
        for ((mode, label) in filterTabs) {
            val active = candidateGridFilter == mode
            filterRow.addView(TextView(this).apply {
                text = label
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(Color.parseColor(if (active) activeTheme.accentHex else activeTheme.textSecondaryHex))
                background = flatPillBg(if (active) activeTheme.accentSoftHex else activeTheme.keyFuncHex, cornerDp = 999)
                setPadding(dp(10), 0, dp(10), 0)
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                ).apply { marginEnd = dp(6) }
                setOnClickListener {
                    if (candidateGridFilter != mode) {
                        SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                        candidateGridFilter = mode
                        rebuildKeyboardDeck(cfg)
                    }
                }
            })
        }
        leftPane.addView(filterRow)

        val scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = true
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        }
        val grid = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        val indexedAll = snap.candidates.withIndex().toList()
        val filteredCands = when (candidateGridFilter) {
            CandidateGridFilter.ALL -> indexedAll
            CandidateGridFilter.SINGLE_CHAR -> indexedAll.filter { it.value.text.length == 1 }.ifEmpty { indexedAll }
            CandidateGridFilter.MULTI_CHAR -> indexedAll.filter { it.value.text.length >= 2 }.ifEmpty { indexedAll }
        }
        val candFontSp = if (largeCandidateFont) 17.5f else 15.5f
        val candItems = mutableListOf<Pair<Int, TextView>>()

        var curRow = makeKeyRow(heightDp = 42, bottomMarginDp = 4, scaleRow = false)
        var usedSlots = 0
        for ((candIdx, item) in filteredCands) {
            val span = when {
                item.text.length >= 5 -> 4
                item.text.length >= 3 -> 2
                else -> 1
            }
            if (usedSlots + span > 4 && usedSlots > 0) {
                while (usedSlots < 4) {
                    curRow.addView(View(this).apply {
                        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                            marginStart = dp(2)
                            marginEnd = dp(2)
                        }
                    })
                    usedSlots++
                }
                grid.addView(curRow)
                curRow = makeKeyRow(heightDp = 42, bottomMarginDp = 4, scaleRow = false)
                usedSlots = 0
            }
            val tv = TextView(this).apply {
                text = item.text
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, candFontSp)
                setTypeface(null, if (candIdx == 0) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(Color.parseColor(if (candIdx == 0) activeTheme.accentHex else activeTheme.textPrimaryHex))
                background = sogouKeyBg(activeTheme.keyPrimaryHex, activeTheme.keyPrimaryRimHex, cornerDp = 6)
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, span.toFloat()).apply {
                    marginStart = dp(2)
                    marginEnd = dp(2)
                }
            }
            candItems.add(candIdx to tv)
            curRow.addView(tv)
            usedSlots += span
        }
        if (usedSlots > 0) {
            while (usedSlots < 4) {
                curRow.addView(View(this).apply {
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                        marginStart = dp(2)
                        marginEnd = dp(2)
                    }
                })
                usedSlots++
            }
            grid.addView(curRow)
        }

        scroll.addView(grid)
        attachVerticalGridCandidateDragGestures(
            scrollContainer = scroll,
            candidateViews = candItems,
            onCommitCandidate = { candIdx ->
                subPanelMode = SubPanelMode.MAIN_KEYBOARD
                candidateGridFilter = CandidateGridFilter.ALL
                expandArrowBtn?.setState(SenaTopArrowView.IconMode.CANDIDATE_CHEVRON, expanded = false, animate = true)
                selectCandidateAtIndex(candIdx)
                rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this))
            }
        )
        leftPane.addView(scroll)
        body.addView(leftPane)

        val rightCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(dp(64), ViewGroup.LayoutParams.MATCH_PARENT).apply {
                marginStart = dp(4)
                marginEnd = dp(2)
            }
        }
        rightCol.addView(makeStandaloneVerticalFuncKey(if (cfg.isEn) "Fold" else "收起", bottomGapDp = 5) {
            subPanelMode = SubPanelMode.MAIN_KEYBOARD
            expandArrowBtn?.setState(SenaTopArrowView.IconMode.CANDIDATE_CHEVRON, expanded = false, animate = true)
            rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this))
        })
        rightCol.addView(makeStandaloneRepeatableBackspaceButton(weight = 1f, verticalStack = true))
        rightCol.addView(makeStandaloneVerticalFuncKey(if (cfg.isEn) "Clear" else "重输", bottomGapDp = 0) {
            subPanelMode = SubPanelMode.MAIN_KEYBOARD
            expandArrowBtn?.setState(SenaTopArrowView.IconMode.CANDIDATE_CHEVRON, expanded = false, animate = true)
            clearComposingBuffer()
            rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this))
        })
        body.addView(rightCol)
        return body
    }

    private fun buildSogouToolboxDeck(cfg: SyncedConfig): View {
        val isEn = cfg.isEn
        val quota = SenaNativePrefs.loadRelayQuota(this)
        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(4), dp(2), dp(4), dp(4))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                scaledDp(216)
            )
        }

        val shuangSub = when (activeLayout) {
            ImeKeyboardLayout.SHUANGPIN_XIAOHE -> "小鹤 ✓"
            ImeKeyboardLayout.SHUANGPIN_ZIRANMA -> "自然码 ✓"
            else -> "小鹤/自然"
        }
        val skinName = SenaNativePrefs.SKINS_CATALOG.find { it.id == cfg.skin }
            ?.let { if (isEn) it.nameEn else it.nameZh } ?: "星月学院"
        val channelSub = if (cfg.isOfficialRelayMode) {
            if (isEn) "${quota.monthlyRemaining} free" else "余${quota.monthlyRemaining}次"
        } else {
            "自带Key"
        }
        val oneHandSub = when (cfg.oneHandMode) {
            "left" -> if (isEn) "Left" else "左手"
            "right" -> if (isEn) "Right" else "右手"
            else -> if (isEn) "Full" else "全宽"
        }
        val heightSub = when (cfg.keyboardHeightTier) {
            "compact" -> if (isEn) "Compact" else "紧凑"
            "tall" -> if (isEn) "Tall" else "舒适"
            else -> if (isEn) "Standard" else "标准"
        }

        val cells = listOf(
            ToolCell(
                title = if (isEn) "9-Key T9" else "九宫格",
                sub = if (activeLayout == ImeKeyboardLayout.T9_PINYIN) "当前使用" else "拼音九键",
                active = activeLayout == ImeKeyboardLayout.T9_PINYIN
            ) {
                switchKeyboardLayout(ImeKeyboardLayout.T9_PINYIN)
            },
            ToolCell(
                title = if (isEn) "26-Key" else "26键全拼",
                sub = if (activeLayout == ImeKeyboardLayout.QWERTY_PINYIN) "当前使用" else "标准全拼",
                active = activeLayout == ImeKeyboardLayout.QWERTY_PINYIN
            ) {
                switchKeyboardLayout(ImeKeyboardLayout.QWERTY_PINYIN)
            },
            ToolCell(
                title = if (isEn) "Shuangpin" else "双拼方案",
                sub = shuangSub,
                active = activeLayout == ImeKeyboardLayout.SHUANGPIN_XIAOHE || activeLayout == ImeKeyboardLayout.SHUANGPIN_ZIRANMA
            ) {
                val next = if (activeLayout == ImeKeyboardLayout.SHUANGPIN_XIAOHE) {
                    ImeKeyboardLayout.SHUANGPIN_ZIRANMA
                } else {
                    ImeKeyboardLayout.SHUANGPIN_XIAOHE
                }
                switchKeyboardLayout(next)
            },
            ToolCell(
                title = if (isEn) "Paste" else "粘贴文本",
                sub = if (isEn) "Clipboard" else "剪贴板",
                active = false
            ) {
                subPanelMode = SubPanelMode.MAIN_KEYBOARD
                pasteClipboardIntoInput()
                rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this))
            },
            ToolCell(
                title = if (isEn) "One-Hand" else "单手模式",
                sub = oneHandSub,
                active = cfg.oneHandMode != "off"
            ) {
                val nextMode = when (cfg.oneHandMode) {
                    "off" -> "right"
                    "right" -> "left"
                    else -> "off"
                }
                val updated = cfg.copy(oneHandMode = nextMode)
                SenaNativePrefs.saveConfig(this, updated)
                rebuildKeyboardDeck(updated)
            },
            ToolCell(
                title = if (isEn) "Height" else "键盘高度",
                sub = heightSub,
                active = cfg.keyboardHeightTier != "standard"
            ) {
                val nextTier = when (cfg.keyboardHeightTier) {
                    "standard" -> "tall"
                    "tall" -> "compact"
                    else -> "standard"
                }
                val updated = cfg.copy(keyboardHeightTier = nextTier)
                SenaNativePrefs.saveConfig(this, updated)
                rebuildKeyboardDeck(updated)
            },
            ToolCell(
                title = if (isEn) "Skin Theme" else "主题皮肤",
                sub = skinName,
                active = false
            ) {
                subPanelMode = SubPanelMode.SKIN_PANEL
                rebuildKeyboardDeck(cfg)
            },
            ToolCell(
                title = if (isEn) "AI Engine" else "AI 通道",
                sub = channelSub,
                active = false
            ) {
                if (!SenaNativePrefs.isUserUnlocked(this)) {
                    showInlineHint("请先解锁屏幕", autoClearMs = 3000L)
                } else {
                    subPanelMode = SubPanelMode.INLINE_API_PANEL
                    rebuildKeyboardDeck(cfg)
                }
            },
        )

        for (r in 0..1) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f).apply {
                    bottomMargin = dp(6)
                }
            }
            for (c in 0..3) {
                val cell = cells[r * 4 + c]
                row.addView(LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.CENTER
                    background = flatPillBg(
                        if (cell.active) activeTheme.accentSoftHex else activeTheme.keyPrimaryHex,
                        cornerDp = 10
                    )
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                        marginStart = dp(3)
                        marginEnd = dp(3)
                    }
                    addView(TextView(this@SenaCompanionImeService).apply {
                        text = cell.title
                        gravity = Gravity.CENTER
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                        setTypeface(null, Typeface.BOLD)
                        setTextColor(Color.parseColor(if (cell.active) activeTheme.accentHex else activeTheme.textPrimaryHex))
                    })
                    addView(TextView(this@SenaCompanionImeService).apply {
                        text = cell.sub
                        gravity = Gravity.CENTER
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
                        setTextColor(Color.parseColor(if (cell.active) activeTheme.accentHex else activeTheme.textSecondaryHex))
                        layoutParams = LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.WRAP_CONTENT,
                            ViewGroup.LayoutParams.WRAP_CONTENT
                        ).apply { topMargin = dp(2) }
                    })
                    setOnClickListener {
                        SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                        cell.onTap()
                    }
                })
            }
            outer.addView(row)
        }

        val footer = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(36))
        }
        footer.addView(TextView(this).apply {
            text = if (isEn) "Switch System Keyboard" else "切换系统输入法"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTextColor(Color.parseColor(activeTheme.textSecondaryHex))
            background = flatPillBg(activeTheme.keyFuncHex, cornerDp = 8)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                marginStart = dp(3)
                marginEnd = dp(6)
            }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                switchToOtherInputMethod()
            }
        })
        footer.addView(TextView(this).apply {
            text = if (isEn) "Back to Keyboard" else "返回打字"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(activeTheme.textPrimaryHex))
            background = flatPillBg(activeTheme.keyPrimaryHex, cornerDp = 8)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                marginEnd = dp(3)
            }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                subPanelMode = SubPanelMode.MAIN_KEYBOARD
                rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this@SenaCompanionImeService))
                refreshTopBarState()
            }
        })
        outer.addView(footer)
        return outer
    }

    private fun switchAudienceModeManually(targetMode: AudienceMode, cfg: SyncedConfig) {
        activeAudienceMode = targetMode
        val decision = audienceTracker.onManualModeOverride(
            packageName = currentHostPackage,
            targetMode = targetMode,
            nowMs = System.currentTimeMillis(),
        )
        if (decision.autoLearnedNow && currentHostPackage.isNotEmpty()) {
            SenaNativePrefs.savePerAppAudienceOverride(this, currentHostPackage, targetMode)
            val modeName = if (targetMode == AudienceMode.HUMAN) {
                if (cfg.isEn) "Human" else "面向人"
            } else {
                if (cfg.isEn) "AI" else "面向AI"
            }
            showInlineHint(
                if (cfg.isEn) "Pinned $modeName for app" else "已记住此应用默认：$modeName",
                autoClearMs = 2400L
            )
        } else {
            val hintMsg = if (targetMode == AudienceMode.HUMAN) {
                if (cfg.isEn) "Human Polish" else "已切至：面向人润色"
            } else {
                if (cfg.isEn) "AI Prompt" else "已切至：面向AI提示词"
            }
            showInlineHint(hintMsg, autoClearMs = 1800L)
        }
        if (subPanelMode == SubPanelMode.ROLE_PANEL) {
            rebuildKeyboardDeck(cfg)
        }
        refreshTopBarState()
        ensureRoamingLoopState()
    }

    private fun buildRoleSelectorDeck(cfg: SyncedConfig): View {
        val isEn = cfg.isEn
        val isHuman = activeAudienceMode == AudienceMode.HUMAN
        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(4), dp(2), dp(4), dp(4))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                scaledDp(216)
            )
        }

        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(36)).apply {
                bottomMargin = dp(6)
            }
        }

        val modeSeg = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = flatPillBg(activeTheme.keyFuncHex, cornerDp = 999)
            setPadding(dp(3), dp(3), dp(3), dp(3))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                dp(32)
            ).apply { marginStart = dp(2) }
        }
        for ((target, label) in listOf(
            AudienceMode.HUMAN to (if (isEn) "👤 Human" else "👤 面向人"),
            AudienceMode.AI to (if (isEn) "✦ AI" else "✦ 面向AI"),
        )) {
            val active = activeAudienceMode == target
            modeSeg.addView(TextView(this).apply {
                text = label
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(Color.parseColor(if (active) activeTheme.accentHex else activeTheme.textSecondaryHex))
                background = if (active) flatPillBg(activeTheme.keyPrimaryHex, cornerDp = 999) else null
                setPadding(dp(10), 0, dp(10), 0)
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
                setOnClickListener {
                    if (activeAudienceMode != target) {
                        SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                        switchAudienceModeManually(target, cfg)
                    }
                }
            })
        }
        head.addView(modeSeg)

        val curZhLayout = resolvePreferredChineseLayout(cfg)
        val kbdSeg = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = flatPillBg(activeTheme.keyFuncHex, cornerDp = 999)
            setPadding(dp(3), dp(3), dp(3), dp(3))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                dp(30)
            ).apply { marginStart = dp(6) }
        }
        for ((targetKbd, kbdLabel) in listOf(
            ImeKeyboardLayout.T9_PINYIN to (if (isEn) "9-Key" else "九键"),
            ImeKeyboardLayout.QWERTY_PINYIN to (if (isEn) "26-Key" else "26键"),
        )) {
            val isKbdActive = (targetKbd == ImeKeyboardLayout.T9_PINYIN && curZhLayout == ImeKeyboardLayout.T9_PINYIN) ||
                (targetKbd == ImeKeyboardLayout.QWERTY_PINYIN && curZhLayout != ImeKeyboardLayout.T9_PINYIN)
            kbdSeg.addView(TextView(this).apply {
                text = kbdLabel
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                setTypeface(null, if (isKbdActive) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(Color.parseColor(if (isKbdActive) activeTheme.accentHex else activeTheme.textSecondaryHex))
                background = if (isKbdActive) flatPillBg(activeTheme.keyPrimaryHex, cornerDp = 999) else null
                setPadding(dp(8), 0, dp(8), 0)
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
                setOnClickListener {
                    SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                    switchKeyboardLayoutDirectly(targetKbd)
                }
            })
        }
        head.addView(kbdSeg)

        head.addView(View(this).apply {
            layoutParams = LinearLayout.LayoutParams(0, 1, 1f)
        })

        if (!isHuman) {
            val isDeep = cfg.defaultThinkingMode == "deep"
            for ((modeKey, modeLbl) in listOf("direct" to (if (isEn) "Direct" else "直出"), "deep" to (if (isEn) "Deep" else "深度"))) {
                val active = (modeKey == "deep") == isDeep
                head.addView(TextView(this).apply {
                    text = modeLbl
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                    setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
                    setTextColor(Color.parseColor(if (active) activeTheme.accentHex else activeTheme.textSecondaryHex))
                    background = flatPillBg(if (active) activeTheme.accentSoftHex else activeTheme.keyFuncHex, cornerDp = 999)
                    setPadding(dp(10), dp(4), dp(10), dp(4))
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    ).apply { marginEnd = dp(4) }
                    setOnClickListener {
                        SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                        val updated = cfg.copy(defaultThinkingMode = modeKey)
                        SenaNativePrefs.saveConfig(this@SenaCompanionImeService, updated)
                        rebuildKeyboardDeck(updated)
                    }
                })
            }
        } else if (currentHostPackage.isNotEmpty()) {
            val pkgHash = AppAudienceRouter.hashPackageKey(currentHostPackage)
            val isPinnedHuman = SenaNativePrefs.loadPerAppAudienceOverrides(this)[pkgHash] == AudienceMode.HUMAN
            head.addView(TextView(this).apply {
                text = if (isPinnedHuman) {
                    if (isEn) "Pinned ✓" else "已锁定此应用"
                } else {
                    if (isEn) "Pin App" else "锁定此应用"
                }
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                setTypeface(null, if (isPinnedHuman) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(Color.parseColor(if (isPinnedHuman) activeTheme.accentHex else activeTheme.textSecondaryHex))
                background = flatPillBg(if (isPinnedHuman) activeTheme.accentSoftHex else activeTheme.keyFuncHex, cornerDp = 999)
                setPadding(dp(9), dp(4), dp(9), dp(4))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(4) }
                setOnClickListener {
                    SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                    SenaNativePrefs.savePerAppAudienceOverride(this@SenaCompanionImeService, currentHostPackage, AudienceMode.HUMAN)
                    rebuildKeyboardDeck(cfg)
                }
            })
        }

        head.addView(TextView(this).apply {
            text = if (isEn) "Done" else "完成"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTextColor(Color.parseColor(activeTheme.textPrimaryHex))
            setPadding(dp(8), dp(4), dp(6), dp(4))
            setOnClickListener {
                subPanelMode = SubPanelMode.MAIN_KEYBOARD
                rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this@SenaCompanionImeService))
                refreshTopBarState()
                ensureRoamingLoopState()
            }
        })
        outer.addView(head)

        val scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        }
        val grid = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val roles = SenaNativePrefs.orderedQuickRoleOptions(this, cfg, activeAudienceMode)
        val activeRoleId = currentActiveRoleId
        val cols = 3
        var idx = 0
        while (idx < roles.size) {
            val row = makeKeyRow(heightDp = 40, bottomMarginDp = 5, scaleRow = false)
            for (c in 0 until cols) {
                val role = roles.getOrNull(idx + c)
                if (role != null) {
                    val active = role.id == activeRoleId
                    val cleanName = when (role.id) {
                        "auto" -> if (isEn) "Smart Auto" else "智能匹配"
                        "h2h_auto" -> if (isEn) "Smart Tone" else "智能得体"
                        else -> role.displayShort(isEn).removePrefix("✦ ").removePrefix("👤 ")
                    }
                    row.addView(TextView(this).apply {
                        text = cleanName
                        gravity = Gravity.CENTER
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                        setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
                        setTextColor(Color.parseColor(if (active) activeTheme.accentHex else activeTheme.textPrimaryHex))
                        background = flatPillBg(if (active) activeTheme.accentSoftHex else activeTheme.keyPrimaryHex, cornerDp = 8)
                        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                            marginStart = dp(3)
                            marginEnd = dp(3)
                        }
                        setOnClickListener {
                            SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                            if (activeAudienceMode == AudienceMode.HUMAN) {
                                selectedHumanRoleId = role.id
                                SenaNativePrefs.setSelectedHumanRole(this@SenaCompanionImeService, role.id)
                            } else {
                                selectedAiRoleId = role.id
                                SenaNativePrefs.setSelectedQuickRole(this@SenaCompanionImeService, role.id)
                            }
                            subPanelMode = SubPanelMode.MAIN_KEYBOARD
                            rebuildKeyboardDeck(cfg)
                            refreshTopBarState()
                            ensureRoamingLoopState()
                        }
                    })
                } else {
                    row.addView(View(this).apply {
                        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                            marginStart = dp(3)
                            marginEnd = dp(3)
                        }
                    })
                }
            }
            grid.addView(row)
            idx += cols
        }
        scroll.addView(grid)
        outer.addView(scroll)
        return outer
    }

    private fun buildSkinSelectorDeck(cfg: SyncedConfig): View {
        val isEn = cfg.isEn
        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(6), dp(4), dp(6), dp(6))
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, scaledDp(216))
        }
        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(34)).apply {
                bottomMargin = dp(8)
            }
        }
        head.addView(TextView(this).apply {
            text = if (isEn) "Companion & Keyboard Theme" else "伴写形象与键盘主题配色"
            setTextColor(Color.parseColor(activeTheme.textPrimaryHex))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setTypeface(null, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        head.addView(TextView(this).apply {
            text = if (isEn) "Back" else "返回"
            setTextColor(Color.parseColor(activeTheme.accentHex))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setPadding(dp(8), dp(4), dp(4), dp(4))
            setOnClickListener {
                subPanelMode = SubPanelMode.MAIN_KEYBOARD
                rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this@SenaCompanionImeService))
                refreshTopBarState()
            }
        })
        outer.addView(head)

        val skins = SenaNativePrefs.SKINS_CATALOG
        for (r in 0..1) {
            val row = makeKeyRow(heightDp = 54, bottomMarginDp = 8, scaleRow = false)
            for (c in 0..2) {
                val skin = skins.getOrNull(r * 3 + c)
                if (skin != null) {
                    val pal = SenaSkinTheme.forSkin(skin.id)
                    val active = cfg.skin == skin.id
                    row.addView(LinearLayout(this).apply {
                        orientation = LinearLayout.VERTICAL
                        gravity = Gravity.CENTER
                        background = GradientDrawable().apply {
                            setColor(Color.parseColor(pal.chassisHex))
                            cornerRadius = dp(10).toFloat()
                            setStroke(dp(if (active) 2 else 1), Color.parseColor(if (active) pal.accentHex else pal.dividerHex))
                        }
                        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                            marginStart = dp(3)
                            marginEnd = dp(3)
                        }
                        addView(View(this@SenaCompanionImeService).apply {
                            background = flatPillBg(pal.accentHex, cornerDp = 999)
                            layoutParams = LinearLayout.LayoutParams(dp(18), dp(5)).apply {
                                bottomMargin = dp(5)
                            }
                        })
                        addView(TextView(this@SenaCompanionImeService).apply {
                            text = if (isEn) skin.nameEn else skin.nameZh
                            gravity = Gravity.CENTER
                            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                            setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
                            setTextColor(Color.parseColor(if (active) pal.accentHex else pal.textPrimaryHex))
                        })
                        setOnClickListener {
                            SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                            val updated = cfg.copy(skin = skin.id)
                            SenaNativePrefs.saveConfig(this@SenaCompanionImeService, updated)
                            peekingAvatar?.loadSkinSprite(skin.id)
                            subPanelMode = SubPanelMode.MAIN_KEYBOARD
                            rebuildKeyboardDeck(updated)
                            refreshTopBarState()
                        }
                    })
                } else {
                    row.addView(View(this).apply {
                        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                            marginStart = dp(3)
                            marginEnd = dp(3)
                        }
                    })
                }
            }
            outer.addView(row)
        }
        return outer
    }

    private fun buildInlineApiDrawerDeck(cfg: SyncedConfig): View {
        val isEn = cfg.isEn
        val quota = SenaNativePrefs.loadRelayQuota(this)
        val isRelay = cfg.isOfficialRelayMode

        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(8), dp(4), dp(8), dp(6))
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, scaledDp(216))
        }

        val tabRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(38)).apply {
                bottomMargin = dp(8)
            }
        }
        tabRow.addView(TextView(this).apply {
            text = if (isEn) "Official Free (100/mo)" else "官方免费通道"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setTypeface(null, if (isRelay) Typeface.BOLD else Typeface.NORMAL)
            setTextColor(Color.parseColor(if (isRelay) activeTheme.accentHex else activeTheme.textSecondaryHex))
            background = flatPillBg(if (isRelay) activeTheme.accentSoftHex else activeTheme.keyPrimaryHex, cornerDp = 8)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                marginEnd = dp(6)
            }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                val updated = cfg.copy(providerMode = "official_relay")
                SenaNativePrefs.saveConfig(this@SenaCompanionImeService, updated)
                rebuildKeyboardDeck(updated)
            }
        })
        tabRow.addView(TextView(this).apply {
            text = if (isEn) "Own DeepSeek Key" else "自带 API Key"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setTypeface(null, if (!isRelay) Typeface.BOLD else Typeface.NORMAL)
            setTextColor(Color.parseColor(if (!isRelay) activeTheme.accentHex else activeTheme.textSecondaryHex))
            background = flatPillBg(if (!isRelay) activeTheme.accentSoftHex else activeTheme.keyPrimaryHex, cornerDp = 8)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                val updated = cfg.copy(
                    providerMode = "deepseek",
                    apiBaseUrl = "https://api.deepseek.com",
                    modelName = "deepseek-chat",
                )
                SenaNativePrefs.saveConfig(this@SenaCompanionImeService, updated)
                rebuildKeyboardDeck(updated)
            }
        })
        outer.addView(tabRow)

        val summaryCard = TextView(this).apply {
            setTextColor(Color.parseColor(activeTheme.textPrimaryHex))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setLineSpacing(0f, 1.3f)
            background = flatPillBg(activeTheme.keyPrimaryHex, cornerDp = 10)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f).apply {
                bottomMargin = dp(8)
            }
            text = if (isRelay) {
                if (isEn) {
                    "Free Quota: ${quota.monthlyRemaining}/${quota.monthlyLimit} this month · ${quota.dailyRemaining}/${quota.dailyLimit} today\nDeepSeek · Zero text logging"
                } else {
                    "免费额度：本月剩余 ${quota.monthlyRemaining}/${quota.monthlyLimit} 次 · 今日剩余 ${quota.dailyRemaining}/${quota.dailyLimit} 次\n单通道 DeepSeek · 零文本日志"
                }
            } else {
                val masked = if (cfg.apiKey.length >= 10) {
                    cfg.apiKey.take(6) + "••••••" + cfg.apiKey.takeLast(4)
                } else if (cfg.apiKey.isNotEmpty()) {
                    "已配置密钥"
                } else {
                    "未配置（复制 sk-... 密钥后点下方填入即可）"
                }
                "DeepSeek Key：$masked"
            }
        }
        outer.addView(summaryCard)

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(38))
        }
        btnRow.addView(Button(this).apply {
            text = if (isEn) "Paste Key From Clipboard" else "从剪贴板填入密钥"
            isAllCaps = false
            stateListAnimator = null
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTextColor(Color.WHITE)
            background = flatPillBg(activeTheme.accentHex, cornerDp = 8)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1.4f).apply {
                marginEnd = dp(6)
            }
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@SenaCompanionImeService, this)
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                val clip = cm?.primaryClip?.getItemAt(0)?.coerceToText(this@SenaCompanionImeService)?.toString()?.trim().orEmpty()
                if (clip.isEmpty()) {
                    showInlineHint("剪贴板为空", autoClearMs = 2500L)
                    return@setOnClickListener
                }
                val parsedScheme = runCatching { Uri.parse(clip).scheme?.lowercase() }.getOrNull()
                val updated = if (parsedScheme == "http" || parsedScheme == "https") {
                    cfg.copy(providerMode = "official_relay", officialRelayUrl = clip)
                } else {
                    cfg.copy(
                        providerMode = "deepseek",
                        apiBaseUrl = "https://api.deepseek.com",
                        modelName = "deepseek-chat",
                        apiKey = clip,
                    )
                }
                SenaNativePrefs.saveConfig(this@SenaCompanionImeService, updated)
                showInlineHint("已保存通道配置", autoClearMs = 2500L)
                rebuildKeyboardDeck(updated)
            }
        })
        btnRow.addView(Button(this).apply {
            text = if (isEn) "Back" else "返回键盘"
            isAllCaps = false
            stateListAnimator = null
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTextColor(Color.parseColor(activeTheme.textPrimaryHex))
            background = flatPillBg(activeTheme.keyPrimaryHex, cornerDp = 8)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 0.9f)
            setOnClickListener {
                subPanelMode = SubPanelMode.MAIN_KEYBOARD
                rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this@SenaCompanionImeService))
                refreshTopBarState()
            }
        })
        outer.addView(btnRow)
        return outer
    }

    // =========================================================================
    // Keystroke, Composing & Bigram Association Dispatch (Zero Full-Deck Rebuild)
    // =========================================================================

    private fun switchKeyboardLayout(next: ImeKeyboardLayout) {
        commitRawOrFirstBeforeSwitch()
        clearAssociations()
        activeLayout = next
        val updated = SenaNativePrefs.updateImeLayout(this, next)
        subPanelMode = SubPanelMode.MAIN_KEYBOARD
        rebuildKeyboardDeck(updated)
        refreshTopBarState()
    }

    private fun resolvePreferredChineseLayout(cfg: SyncedConfig): ImeKeyboardLayout =
        if (activeLayout != ImeKeyboardLayout.ENGLISH_QWERTY) {
            activeLayout
        } else {
            ImeKeyboardLayout.fromWire(cfg.lastChineseLayout)
        }

    private fun switchKeyboardLayoutDirectly(target: ImeKeyboardLayout) {
        commitRawOrFirstBeforeSwitch()
        clearAssociations()
        activeLayout = target
        val updated = SenaNativePrefs.updateImeLayout(this, target)
        subPanelMode = SubPanelMode.MAIN_KEYBOARD
        rebuildKeyboardDeck(updated)
        refreshTopBarState()
    }

    private fun applyActionLongPressLayoutOption(option: ActionLongPressOption) {
        val target = when (option.id) {
            ActionLongPressMenuSpec.OPT_T9 -> ImeKeyboardLayout.T9_PINYIN
            ActionLongPressMenuSpec.OPT_SHUANGPIN -> ImeKeyboardLayout.SHUANGPIN_XIAOHE
            else -> ImeKeyboardLayout.QWERTY_PINYIN
        }
        switchKeyboardLayoutDirectly(target)
    }

    private fun toggleChineseAndEnglish() {
        commitRawOrFirstBeforeSwitch()
        clearAssociations()
        val curCfg = SenaNativePrefs.fastCachedConfig(this)
        val lastZh = ImeKeyboardLayout.fromWire(curCfg.lastChineseLayout)
        val next = ImeKeyboardLayout.nextChineseOrEnglishToggle(activeLayout, lastZh)
        activeLayout = next
        val updated = SenaNativePrefs.updateImeLayout(this, next)
        subPanelMode = SubPanelMode.MAIN_KEYBOARD
        rebuildKeyboardDeck(updated)
        refreshTopBarState()
    }

    private fun onLetterKeyPressed(baseLowerChar: Char) {
        notifyCompanionKeystroke()
        lastDirectSpaceMs = 0L
        activeAssociations = emptyList()

        if (activeLayout == ImeKeyboardLayout.ENGLISH_QWERTY) {
            val outChar = if (shiftState != ShiftState.OFF) baseLowerChar.uppercaseChar() else baseLowerChar
            if (shiftState == ShiftState.ONE_SHOT) {
                shiftState = ShiftState.OFF
            }
            val snap = pinyinEngine.appendKey(outChar, activeLayout)
            applyDecodeSnapshot(snap)
            updateDynamicDeckChromeInPlace(snap)
            return
        }

        onPinyinCharPressed(baseLowerChar)
    }

    private fun onPinyinCharPressed(ch: Char) {
        notifyCompanionKeystroke()
        lastDirectSpaceMs = 0L
        activeAssociations = emptyList()
        lockedT9SylUi = null
        val snap = pinyinEngine.appendKey(ch, activeLayout)
        applyDecodeSnapshot(snap)
        updateDynamicDeckChromeInPlace(snap)
    }

    private fun commitTextToHost(ic: android.view.inputmethod.InputConnection?, text: String) {
        if (ic == null) return
        if (editorStateTracker.canFinishComposingInPlace(text)) {
            ic.finishComposingText()
            editorStateTracker.onTextCommitted(text, finishedInPlace = true)
            return
        }
        val hadComposingSpan = editorStateTracker.lastSentComposingText.isNotEmpty()
        if (hadComposingSpan) {
            ic.beginBatchEdit()
            try {
                ic.commitText(text, 1)
            } finally {
                ic.endBatchEdit()
            }
        } else {
            ic.commitText(text, 1)
        }
        editorStateTracker.onTextCommitted(text, finishedInPlace = false)
    }

    private fun onDigitOrPunctuationPressed(token: String) {
        notifyCompanionKeystroke()
        lastDirectSpaceMs = 0L
        clearAssociations()
        if (pinyinEngine.isComposing) {
            val committed = pinyinEngine.flushComposingTopCandidates(activeLayout)
            lockedT9SylUi = null
            commitTextToHost(currentInputConnection, committed + token)
            val emptySnap = pinyinEngine.decodeCurrent(activeLayout)
            applyDecodeSnapshot(emptySnap, skipIcComposingUpdate = true)
            updateDynamicDeckChromeInPlace(emptySnap)
        } else {
            commitDirectText(token)
        }
    }

    private fun onSpacePressed(cfg: SyncedConfig) {
        notifyCompanionKeystroke()
        if (pinyinEngine.isComposing) {
            lastDirectSpaceMs = 0L
            selectCandidateAtIndex(0)
            return
        }
        clearAssociations()
        val now = SystemClock.uptimeMillis()
        val ic = currentInputConnection
        if (cfg.doubleSpacePeriodEnabled && ic != null && now - lastDirectSpaceMs in 40L..340L) {
            if (editorStateTracker.canConvertDoubleSpaceToPeriod()) {
                val period = if (activeLayout == ImeKeyboardLayout.ENGLISH_QWERTY) ". " else "。"
                ic.beginBatchEdit()
                try {
                    ic.deleteSurroundingText(1, 0)
                    ic.commitText(period, 1)
                } finally {
                    ic.endBatchEdit()
                }
                editorStateTracker.onDoubleSpaceConvertedToPeriod(period)
                lastDirectSpaceMs = 0L
                return
            }
        }
        lastDirectSpaceMs = now
        commitDirectText(" ")
    }

    private fun onEnterPressed() {
        SenaHapticEngine.onActionClick(this, rootContainer)
        lastDirectSpaceMs = 0L
        clearAssociations()
        val ic = currentInputConnection ?: return
        if (pinyinEngine.isComposing) {
            lockedT9SylUi = null
            if (activeLayout == ImeKeyboardLayout.T9_PINYIN) {
                val committed = pinyinEngine.flushComposingTopCandidates(activeLayout)
                commitTextToHost(ic, committed)
                activeAssociations = pinyinEngine.predictNextWords(
                    committedWord = committed,
                    limit = 12,
                    recentContextOverride = if (!pinyinEngine.isIncognitoSession) editorStateTracker.committedTailString() else null,
                )
            } else {
                val raw = pinyinEngine.flushComposingAsRaw()
                commitTextToHost(ic, raw)
            }
            val emptySnap = pinyinEngine.decodeCurrent(activeLayout)
            applyDecodeSnapshot(emptySnap, skipIcComposingUpdate = true)
            updateDynamicDeckChromeInPlace(emptySnap)
            return
        }
        if (!sendDefaultEditorAction(true)) {
            commitTextToHost(ic, "\n")
        }
    }

    private fun handleBackspaceTap(isRepeat: Boolean = false) {
        SenaHapticEngine.onKeystroke(this, rootContainer)
        notifyCompanionKeystroke(isBackspace = true)
        lastDirectSpaceMs = 0L
        runCatching { candDepollutePopup?.dismiss() }
        if (pinyinEngine.isComposing) {
            lockedT9SylUi = null
            isCandidateBarTouchLocked = false
            pendingDeferredDecodeSnapshot = null
            if (isRepeat) {
                pinyinEngine.backspaceSyllable(activeLayout)
            } else {
                pinyinEngine.backspace(activeLayout)
            }
            val snap = pinyinEngine.decodeCurrent(activeLayout)
            applyDecodeSnapshot(snap)
            if (subPanelMode == SubPanelMode.CANDIDATE_GRID) {
                if (!snap.hasActiveComposition) {
                    subPanelMode = SubPanelMode.MAIN_KEYBOARD
                    candidateGridFilter = CandidateGridFilter.ALL
                    expandArrowBtn?.setState(SenaTopArrowView.IconMode.CANDIDATE_CHEVRON, expanded = false, animate = false)
                }
                rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this))
            } else {
                updateDynamicDeckChromeInPlace(snap)
            }
            return
        }
        clearAssociations()
        pinyinEngine.onImmediateBackspaceAfterCommit()
        val ic = currentInputConnection ?: return
        if (editorStateTracker.hasActiveSelection) {
            editorStateTracker.onBackspaceDeletedCommitted(0)
            ic.commitText("", 1)
        } else {
            editorStateTracker.onBackspaceDeletedCommitted(1)
            ic.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL))
            ic.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DEL))
        }
    }

    private fun selectCandidateAtIndex(index: Int) {
        val ic = currentInputConnection ?: return
        lockedT9SylUi = null
        isCandidateBarTouchLocked = false
        pendingDeferredDecodeSnapshot = null
        val (committed, remainingSnap) = pinyinEngine.chooseCandidate(index, activeLayout)
        if (!remainingSnap.hasActiveComposition) {
            val isEnMode = activeLayout == ImeKeyboardLayout.ENGLISH_QWERTY
            val suffix = if (isEnMode) " " else ""
            commitTextToHost(ic, committed + suffix)
            activeAssociations = if (!isEnMode) {
                pinyinEngine.predictNextWords(
                    committedWord = committed,
                    limit = 12,
                    recentContextOverride = if (!pinyinEngine.isIncognitoSession) editorStateTracker.committedTailString() else null,
                )
            } else {
                emptyList()
            }
            applyDecodeSnapshot(remainingSnap, skipIcComposingUpdate = true)
        } else {
            activeAssociations = emptyList()
            applyDecodeSnapshot(remainingSnap, skipIcComposingUpdate = false)
        }
        updateDynamicDeckChromeInPlace(remainingSnap)
    }

    private fun clearAssociations() {
        if (activeAssociations.isEmpty()) return
        activeAssociations = emptyList()
        if (!pinyinEngine.isComposing) {
            syncTopBarModeVisibility()
        }
    }

    private fun applyCompanionBarSize(isComposing: Boolean, isAssoc: Boolean) {
        val targetMode = when {
            isComposing -> TopBarHeightMode.COMPOSING
            isAssoc -> TopBarHeightMode.ASSOC
            else -> TopBarHeightMode.IDLE
        }
        if (activeTopBarHeightMode == targetMode) {
            return
        }
        activeTopBarHeightMode = targetMode

        val bar = topBarRowView
        val stage = roamingStageRow ?: return
        val avatar = peekingAvatar ?: return
        when (targetMode) {
            TopBarHeightMode.COMPOSING -> {
                inlineHintTv?.visibility = View.GONE
                bar?.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52))
                stage.layoutParams = LinearLayout.LayoutParams(dp(30), dp(52)).apply {
                    marginStart = 0
                    marginEnd = dp(2)
                }
                avatar.layoutParams = FrameLayout.LayoutParams(dp(28), dp(28), Gravity.BOTTOM or Gravity.START).apply {
                    bottomMargin = dp(5)
                }
                avatar.translationX = 0f
                avatar.translationY = 0f
                avatar.scaleX = 1f
                avatar.rotation = 0f
            }
            TopBarHeightMode.ASSOC -> {
                inlineHintTv?.visibility = View.GONE
                bar?.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(42))
                stage.layoutParams = LinearLayout.LayoutParams(dp(30), dp(42)).apply {
                    marginStart = 0
                    marginEnd = dp(2)
                }
                avatar.layoutParams = FrameLayout.LayoutParams(dp(28), dp(28), Gravity.CENTER_VERTICAL or Gravity.START)
                avatar.translationX = 0f
                avatar.translationY = 0f
                avatar.scaleX = 1f
                avatar.rotation = 0f
            }
            TopBarHeightMode.IDLE, TopBarHeightMode.UNSET -> {
                bar?.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(42))
                stage.layoutParams = LinearLayout.LayoutParams(0, dp(42), 1f).apply {
                    marginStart = dp(4)
                    marginEnd = dp(4)
                }
                avatar.layoutParams = FrameLayout.LayoutParams(dp(34), dp(34), Gravity.CENTER_VERTICAL or Gravity.START)
                avatar.translationX = roamingController.currentXPx
            }
        }
        ensureRoamingLoopState()
    }

    private fun syncTopBarModeVisibility() {
        if (!pinyinEngine.isComposing && activeAssociations.isEmpty()) {
            composingSyllableTv?.visibility = View.GONE
            composingRightWrap?.visibility = View.GONE
            roleTriggerWrap?.visibility = View.VISIBLE
            idleRightWrap?.visibility = View.VISIBLE
            bindPooledHorizontalCandidates(emptyList(), verticalPadDp = 3) {}
            expandArrowBtn?.setState(SenaTopArrowView.IconMode.CANDIDATE_CHEVRON, expanded = false, animate = false)
            applyCompanionBarSize(isComposing = false, isAssoc = false)
            return
        }

        if (!pinyinEngine.isComposing && activeAssociations.isNotEmpty()) {
            composingSyllableTv?.visibility = View.GONE
            roleTriggerWrap?.visibility = View.GONE
            idleRightWrap?.visibility = View.GONE
            composingRightWrap?.visibility = View.VISIBLE
            expandArrowBtn?.setState(SenaTopArrowView.IconMode.CLOSE_CROSS, expanded = false, animate = false)
            applyCompanionBarSize(isComposing = false, isAssoc = true)

            bindPooledHorizontalCandidates(activeAssociations, verticalPadDp = 4) { idx ->
                val chosen = activeAssociations.getOrNull(idx) ?: return@bindPooledHorizontalCandidates
                commitTextToHost(currentInputConnection, chosen)
                pinyinEngine.recordUserSelection(chosen, wasExplicitChoice = true)
                activeAssociations = pinyinEngine.predictNextWords(
                    committedWord = chosen,
                    limit = 12,
                    recentContextOverride = if (!pinyinEngine.isIncognitoSession) editorStateTracker.committedTailString() else null,
                )
                syncTopBarModeVisibility()
            }
        }
    }

    private fun unlockCandidateBarTouchAndFlush() {
        if (!isCandidateBarTouchLocked) return
        isCandidateBarTouchLocked = false
        val deferred = pendingDeferredDecodeSnapshot
        pendingDeferredDecodeSnapshot = null
        if (deferred != null) {
            applyDecodeSnapshot(deferred, skipIcComposingUpdate = true)
        }
    }

    private fun applyDecodeSnapshot(snap: DecodeSnapshot, skipIcComposingUpdate: Boolean = false) {
        val ic = currentInputConnection
        if (!snap.hasActiveComposition) {
            isCandidateBarTouchLocked = false
            pendingDeferredDecodeSnapshot = null
            if (!skipIcComposingUpdate && editorStateTracker.lastSentComposingText.isNotEmpty()) {
                ic?.finishComposingText()
                editorStateTracker.onComposingCleared()
            }
            syncTopBarModeVisibility()
            return
        }

        activeAssociations = emptyList()
        if (!skipIcComposingUpdate && editorStateTracker.shouldDispatchComposingText(snap.displayComposing)) {
            ic?.setComposingText(snap.displayComposing, 1)
            editorStateTracker.onComposingTextDispatched(snap.displayComposing)
        }
        composingSyllableTv?.apply {
            setTextIfChanged(this, snap.displayComposing)
            if (visibility != View.VISIBLE) visibility = View.VISIBLE
        }
        if (roleTriggerWrap?.visibility != View.GONE) roleTriggerWrap?.visibility = View.GONE
        if (idleRightWrap?.visibility != View.GONE) idleRightWrap?.visibility = View.GONE
        if (composingRightWrap?.visibility != View.VISIBLE) composingRightWrap?.visibility = View.VISIBLE
        expandArrowBtn?.setState(
            SenaTopArrowView.IconMode.CANDIDATE_CHEVRON,
            expanded = subPanelMode == SubPanelMode.CANDIDATE_GRID,
            animate = false
        )
        applyCompanionBarSize(isComposing = true, isAssoc = false)

        if (isCandidateBarTouchLocked) {
            pendingDeferredDecodeSnapshot = snap
            return
        }

        val labels = ArrayList<String>(minOf(30, snap.candidates.size))
        for (i in 0 until minOf(30, snap.candidates.size)) {
            labels.add(snap.candidates[i].text)
        }
        bindPooledHorizontalCandidates(labels, verticalPadDp = 3) { idx ->
            selectCandidateAtIndex(idx)
        }
    }

    private fun clearComposingBuffer() {
        roamingController.triggerCorrectionReaction(System.currentTimeMillis())
        pinyinEngine.clear()
        lockedT9SylUi = null
        candidateGridFilter = CandidateGridFilter.ALL
        isCandidateBarTouchLocked = false
        pendingDeferredDecodeSnapshot = null
        activeAssociations = emptyList()
        val ic = currentInputConnection
        if (ic != null) {
            ic.beginBatchEdit()
            try {
                ic.commitText("", 1)
            } finally {
                ic.endBatchEdit()
            }
        }
        editorStateTracker.onComposingCleared()
        val emptySnap = pinyinEngine.decodeCurrent(activeLayout)
        applyDecodeSnapshot(emptySnap, skipIcComposingUpdate = true)
        updateDynamicDeckChromeInPlace(emptySnap)
    }

    private fun commitRawOrFirstBeforeSwitch() {
        if (!pinyinEngine.isComposing) return
        val ic = currentInputConnection
        val committed = pinyinEngine.flushComposingTopCandidates(activeLayout)
        lockedT9SylUi = null
        candidateGridFilter = CandidateGridFilter.ALL
        isCandidateBarTouchLocked = false
        pendingDeferredDecodeSnapshot = null
        activeAssociations = emptyList()
        commitTextToHost(ic, committed)
        val emptySnap = pinyinEngine.decodeCurrent(activeLayout)
        applyDecodeSnapshot(emptySnap, skipIcComposingUpdate = true)
        updateDynamicDeckChromeInPlace(emptySnap)
    }

    private fun commitDirectText(text: String) {
        notifyCompanionKeystroke()
        commitTextToHost(currentInputConnection, text)
    }

    private fun notifyCompanionKeystroke(isBackspace: Boolean = false) {
        val nowMs = System.currentTimeMillis()
        if (isBackspace) {
            roamingController.onBackspaceTap(nowMs)
        } else {
            roamingController.onNonBackspaceKeystroke()
        }
        val prev = clingController.state
        val next = clingController.onKeystroke(nowMs)
        if (next != prev) {
            peekingAvatar?.applyWallClingState(next)
            ensureRoamingLoopState()
        }
    }

    // =========================================================================
    // Lifecycle & 1-Tap In-Place Prompt Optimization
    // =========================================================================

    override fun onStartInputView(info: EditorInfo?, restarting: Boolean) {
        super.onStartInputView(info, restarting)
        syncTouchControllerMetrics()
        val cfg = SenaNativePrefs.loadConfig(this)
        syncVisualTokensFromConfig(cfg)
        activeLayout = ImeKeyboardLayout.fromWire(cfg.imeLayout)
        selectedAiRoleId = SenaNativePrefs.getSelectedQuickRole(this)
        selectedHumanRoleId = SenaNativePrefs.getSelectedHumanRole(this)
        currentHostPackage = info?.packageName?.trim().orEmpty()

        val fallbackMode = AudienceMode.fromWire(cfg.defaultAudienceMode)
        activeAudienceMode = if (cfg.autoAudienceSwitchEnabled) {
            val savedOverrides = SenaNativePrefs.loadPerAppAudienceOverrides(this)
            audienceTracker.resolveForEditorStart(
                packageName = currentHostPackage,
                nowMs = System.currentTimeMillis(),
                savedPerAppOverrides = savedOverrides,
                fallbackMode = fallbackMode,
            ).mode
        } else {
            fallbackMode
        }

        pinyinEngine.configureEditorSession(
            packageName = currentHostPackage,
            inputType = info?.inputType ?: 0,
            imeOptions = info?.imeOptions ?: 0,
        )
        lockedT9SylUi = null
        candidateGridFilter = CandidateGridFilter.ALL
        isCandidateBarTouchLocked = false
        pendingDeferredDecodeSnapshot = null
        activeAssociations = emptyList()
        lastDirectSpaceMs = 0L

        icController.onStartEditorSession(info)
        currentImeActionLabel = resolveImeActionLabel(info, cfg.isEn)
        val initialBeforeCursor = if (!icController.isProtectedField && SenaNativePrefs.isUserUnlocked(this)) {
            runCatching { currentInputConnection?.getTextBeforeCursor(24, 0)?.toString() }.getOrNull()
        } else {
            null
        }
        editorStateTracker.onStartEditor(
            initialSelStart = info?.initialSelStart ?: -1,
            initialSelEnd = info?.initialSelEnd ?: -1,
            initialBeforeCursor = initialBeforeCursor,
        )
        if (initialBeforeCursor != null) {
            pinyinEngine.primeContextFromEditor(initialBeforeCursor)
        } else {
            pinyinEngine.clearRecentContext()
        }

        val enterState = clingController.onWindowShown(
            packageName = currentHostPackage,
            nowMs = System.currentTimeMillis(),
        )
        peekingAvatar?.applySkinAndState(cfg.skin, enterState)

        subPanelMode = SubPanelMode.MAIN_KEYBOARD
        transientButtonSuccessText = null
        expandArrowBtn?.setState(SenaTopArrowView.IconMode.CANDIDATE_CHEVRON, expanded = false, animate = false)
        inlineHintTv?.minWidth = 0
        inlineHintTv?.text = ""
        inlineHintTv?.visibility = View.GONE
        rebuildKeyboardDeck(cfg)
        applyDecodeSnapshot(pinyinEngine.decodeCurrent(activeLayout), skipIcComposingUpdate = true)
        refreshTopBarState()
        ensureRoamingLoopState()

        mainHandler.removeCallbacks(idleWatchdogRunnable)
        mainHandler.postDelayed(idleWatchdogRunnable, 500L)
    }

    override fun onUpdateSelection(
        oldSelStart: Int,
        oldSelEnd: Int,
        newSelStart: Int,
        newSelEnd: Int,
        candidatesStart: Int,
        candidatesEnd: Int,
    ) {
        super.onUpdateSelection(oldSelStart, oldSelEnd, newSelStart, newSelEnd, candidatesStart, candidatesEnd)
        val action = editorStateTracker.onUpdateSelection(
            oldSelStart = oldSelStart,
            oldSelEnd = oldSelEnd,
            newSelStart = newSelStart,
            newSelEnd = newSelEnd,
            candidatesStart = candidatesStart,
            candidatesEnd = candidatesEnd,
            isEngineComposing = pinyinEngine.isComposing,
        )
        if (action == SelectionSyncAction.EXTERNAL_CURSOR_RESET_COMPOSING) {
            // User tapped outside composing span or host app cleared/sent the field:
            // finish any lingering host span and drop stale Pinyin composition cleanly!
            runCatching { currentInputConnection?.finishComposingText() }
            pinyinEngine.clear()
            if (newSelStart == 0 && newSelEnd == 0) {
                pinyinEngine.clearRecentContext()
            }
            lockedT9SylUi = null
            isCandidateBarTouchLocked = false
            pendingDeferredDecodeSnapshot = null
            activeAssociations = emptyList()
            val emptySnap = pinyinEngine.decodeCurrent(activeLayout)
            applyDecodeSnapshot(emptySnap, skipIcComposingUpdate = true)
            if (subPanelMode == SubPanelMode.CANDIDATE_GRID) {
                subPanelMode = SubPanelMode.MAIN_KEYBOARD
                candidateGridFilter = CandidateGridFilter.ALL
                rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this))
            } else {
                updateDynamicDeckChromeInPlace(emptySnap)
            }
        }
    }

    override fun onFinishInputView(finishingInput: Boolean) {
        mainHandler.removeCallbacks(idleWatchdogRunnable)
        mainHandler.removeCallbacks(standaloneBackspaceRepeatRunnable)
        mainHandler.removeCallbacks(roamingStageRunnable)
        touchPlaneController.cancelAllActivePointers()
        dismissFloatingPopups()
        pinyinEngine.clear()
        pinyinEngine.flushPendingPersonalWrites(awaitTimeoutMs = 0L)
        editorStateTracker.onStartEditor(-1, -1, null)
        lockedT9SylUi = null
        candidateGridFilter = CandidateGridFilter.ALL
        isCandidateBarTouchLocked = false
        pendingDeferredDecodeSnapshot = null
        activeAssociations = emptyList()
        icController.onFinishEditorSession()
        val hidden = clingController.onWindowHidden(System.currentTimeMillis())
        peekingAvatar?.applyWallClingState(hidden)
        super.onFinishInputView(finishingInput)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        syncTouchControllerMetrics()
        commitRawOrFirstBeforeSwitch()
        touchPlaneController.cancelAllActivePointers()
        dismissFloatingPopups()
        super.onConfigurationChanged(newConfig)
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        pinyinEngine.onTrimMemory(
            aggressive = level >= TRIM_MEMORY_RUNNING_CRITICAL || level >= TRIM_MEMORY_COMPLETE
        )
        if (level >= TRIM_MEMORY_UI_HIDDEN) {
            peekingAvatar?.releaseMemoryOnTrim()
        }
    }

    private fun resolveImeActionLabel(info: EditorInfo?, isEn: Boolean): String {
        val action = (info?.imeOptions ?: 0) and EditorInfo.IME_MASK_ACTION
        val noEnterAction = ((info?.imeOptions ?: 0) and EditorInfo.IME_FLAG_NO_ENTER_ACTION) != 0
        if (noEnterAction) return if (isEn) "Return" else "换行"
        return when (action) {
            EditorInfo.IME_ACTION_SEARCH -> if (isEn) "Search" else "搜索"
            EditorInfo.IME_ACTION_SEND -> if (isEn) "Send" else "发送"
            EditorInfo.IME_ACTION_GO -> if (isEn) "Go" else "前往"
            EditorInfo.IME_ACTION_NEXT -> if (isEn) "Next" else "下一项"
            EditorInfo.IME_ACTION_DONE -> if (isEn) "Done" else "完成"
            else -> if (isEn) "Enter" else "回车"
        }
    }

    private fun showInlineHint(
        msg: String,
        autoClearMs: Long = 0L,
        isShortCompletionBadge: Boolean = false,
    ) {
        mainHandler.removeCallbacks(clearTransientHintRunnable)
        val stageW = roamingStageRow?.width ?: 0
        if (isShortCompletionBadge && msg.isNotBlank() &&
            SenaRoamingStageController.shouldMergeShortHintIntoOptimizeButton(stageW, dp(96))
        ) {
            inlineHintTv?.apply {
                minWidth = 0
                text = ""
                visibility = View.GONE
            }
            mainHandler.removeCallbacks(clearButtonBadgeRunnable)
            val isEn = SenaNativePrefs.fastCachedConfig(this).isEn
            transientButtonSuccessText = if (activeAudienceMode == AudienceMode.HUMAN) {
                if (isEn) "✨ Polished ✓" else "✨ 已润色 ✓"
            } else {
                if (isEn) "Replaced ✓" else "AI已替换 ✓"
            }
            refreshTopBarState()
            mainHandler.postDelayed(clearButtonBadgeRunnable, 1_800L)
            return
        }
        inlineHintTv?.apply {
            minWidth = if (isOptimizingNow && msg.isNotBlank()) dp(76) else 0
            text = msg
            visibility = if (msg.isBlank()) View.GONE else View.VISIBLE
        }
        if (autoClearMs > 0L) {
            mainHandler.postDelayed(clearTransientHintRunnable, autoClearMs)
        }
    }

    private fun triggerInPlaceOptimize() {
        val cfg = SenaNativePrefs.loadConfig(this)
        val isEn = cfg.isEn
        val modeForRun = activeAudienceMode
        val roleIdForRun = currentActiveRoleId
        clearAssociations()

        if (isOptimizingNow) {
            activeCancel?.set(true)
            isOptimizingNow = false
            val aborted = clingController.onCastAbortedOrFailed(System.currentTimeMillis())
            peekingAvatar?.applyWallClingState(aborted)
            showInlineHint(if (isEn) "Cancelled" else "已取消", autoClearMs = 2000L)
            refreshTopBarState()
            return
        }

        if (!SenaNativePrefs.isUserUnlocked(this)) {
            showInlineHint("请先解锁屏幕", autoClearMs = 2800L)
            return
        }

        if (icController.isProtectedField) {
            showInlineHint(if (isEn) "Password protected" else "密码框受保护", autoClearMs = 2800L)
            return
        }

        if (!cfg.isReadyToOptimize) {
            subPanelMode = SubPanelMode.INLINE_API_PANEL
            rebuildKeyboardDeck(cfg)
            showInlineHint(if (isEn) "Configure API channel" else "请配置模型通道", autoClearMs = 3500L)
            refreshTopBarState()
            return
        }

        val snapshot = icController.captureSnapshotForOptimization(
            ic = currentInputConnection,
            flushPendingComposing = { commitRawOrFirstBeforeSwitch() }
        )
        val rawDraft = if (snapshot?.isSelectionOnly == true) {
            snapshot.selectedText
        } else {
            snapshot?.fullText.orEmpty()
        }

        if (snapshot == null || rawDraft.isBlank()) {
            showInlineHint(if (isEn) "Type draft first" else "请先输入草稿文字", autoClearMs = 2500L)
            return
        }

        if (modeForRun == AudienceMode.HUMAN && AppAudienceRouter.isDraftTooShortForHumanPolish(rawDraft)) {
            showInlineHint(if (isEn) "Already concise" else "内容已足够简明", autoClearMs = 2200L)
            return
        }

        val cancel = AtomicBoolean(false)
        activeCancel = cancel
        isOptimizingNow = true
        SenaNativePrefs.recordRoleUsageIfExplicit(this, roleIdForRun, modeForRun)
        val castState = clingController.onStartCasting(System.currentTimeMillis())
        peekingAvatar?.applyWallClingState(castState)
        showInlineHint(
            if (modeForRun == AudienceMode.HUMAN) {
                if (isEn) "Polishing…" else "正在润色…"
            } else {
                if (isEn) "Optimizing…" else "正在优化…"
            }
        )
        refreshTopBarState()

        worker.execute {
            var lastPreviewMs = 0L
            val res = PromptCompilerEngine.streamOptimize(
                rawInput = rawDraft,
                selectedRoleId = roleIdForRun,
                thinkingMode = cfg.defaultThinkingMode,
                cfg = cfg,
                cancelFlag = cancel,
                audienceMode = modeForRun,
                autoAppendMissing = modeForRun == AudienceMode.AI,
                onRoleMatched = { roleTitle ->
                    mainHandler.post {
                        if (!cancel.get()) {
                            showInlineHint(roleTitle)
                        }
                    }
                },
                onPartialUpdate = { partial ->
                    val now = System.currentTimeMillis()
                    if (now - lastPreviewMs >= 140L) {
                        lastPreviewMs = now
                        val preview = partial.replace('\n', ' ').take(24)
                        mainHandler.post {
                            if (!cancel.get()) {
                                showInlineHint("$preview…")
                            }
                        }
                    }
                }
            )

            mainHandler.post {
                if (cancel.get()) return@post
                isOptimizingNow = false

                if (res.relayQuota != null) {
                    SenaNativePrefs.saveRelayQuota(this@SenaCompanionImeService, res.relayQuota)
                }

                if (res.ok) {
                    val outcome = icController.writeOptimizedPromptAtomically(
                        ic = currentInputConnection,
                        snapshot = snapshot,
                        optimizedText = res.optimizedPrompt,
                    )
                    val fbState = clingController.onCastSucceeded(res.optimizedPrompt, System.currentTimeMillis())
                    peekingAvatar?.applyWallClingState(fbState)
                    SenaHapticEngine.onOptimizationSuccess(this@SenaCompanionImeService, optimizeBtn)

                    PromptHistoryStore.recordOptimization(
                        context = this@SenaCompanionImeService,
                        rawDraft = rawDraft,
                        optimizedPrompt = res.optimizedPrompt,
                        roleId = res.matchedRoleId,
                        roleTitle = res.matchedRoleTitle,
                        sourceChannel = if (modeForRun == AudienceMode.HUMAN) "ime_human_polish" else "ime_keyboard",
                    )

                    when (outcome) {
                        WriteBackOutcome.ReplacedInPlace -> {
                            mainHandler.removeCallbacks(clearUndoUiRunnable)
                            mainHandler.postDelayed(clearUndoUiRunnable, SafeInputConnectionController.UNDO_WINDOW_MS)
                            showInlineHint(
                                msg = if (modeForRun == AudienceMode.HUMAN) {
                                    if (isEn) "Polished" else "已润色"
                                } else {
                                    if (isEn) "Replaced" else "已替换"
                                },
                                isShortCompletionBadge = true,
                            )
                        }
                        WriteBackOutcome.SessionChangedFallbackToClipboard,
                        WriteBackOutcome.TruncatedFallbackToClipboard,
                        WriteBackOutcome.ConnectionFailedFallbackToClipboard -> {
                            copyToSystemClipboard(res.optimizedPrompt)
                            showInlineHint(if (isEn) "Copied to clipboard" else "已存入剪贴板", autoClearMs = 4000L)
                        }
                    }
                } else {
                    val failState = clingController.onCastAbortedOrFailed(System.currentTimeMillis())
                    peekingAvatar?.applyWallClingState(failState)
                    showInlineHint(res.error ?: (if (isEn) "Failed" else "优化未完成"), autoClearMs = 4500L)
                    if (res.needsEndpointSetup) {
                        subPanelMode = SubPanelMode.INLINE_API_PANEL
                        rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this@SenaCompanionImeService))
                    }
                }
                refreshTopBarState()
            }
        }
    }

    private fun performUndoInPlace() {
        val ok = icController.performLosslessUndo(currentInputConnection)
        mainHandler.removeCallbacks(clearUndoUiRunnable)
        val isEn = SenaNativePrefs.fastCachedConfig(this).isEn
        if (ok) {
            roamingController.triggerCorrectionReaction(System.currentTimeMillis())
            showInlineHint(if (isEn) "Restored" else "已还原原稿", autoClearMs = 2000L)
        }
        refreshTopBarState()
    }

    private fun clearEntireFieldWithUndo() {
        if (icController.isProtectedField) return
        val ic = currentInputConnection ?: return
        val snap = icController.captureSnapshotForOptimization(ic) ?: return
        if (snap.fullText.isBlank() || snap.isTruncated) return
        icController.writeOptimizedPromptAtomically(ic, snap.copy(isSelectionOnly = false), "")
        icController.saveManualUndoSnapshot(snap.fullText)
        roamingController.triggerCorrectionReaction(System.currentTimeMillis())
        mainHandler.removeCallbacks(clearUndoUiRunnable)
        mainHandler.postDelayed(clearUndoUiRunnable, SafeInputConnectionController.UNDO_WINDOW_MS)
        refreshTopBarState()
    }

    private fun pasteClipboardIntoInput() {
        commitRawOrFirstBeforeSwitch()
        clearAssociations()
        val ic = currentInputConnection ?: return
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
        val clip = cm.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty()
        if (clip.isNotEmpty()) {
            ic.commitText(clip, 1)
        }
    }

    private fun copyToSystemClipboard(text: String) {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
        cm.setPrimaryClip(ClipData.newPlainText("Sena Optimized Prompt", text))
    }

    private fun switchToOtherInputMethod() {
        commitRawOrFirstBeforeSwitch()
        clearAssociations()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            if (switchToPreviousInputMethod()) return
        }
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.showInputMethodPicker()
    }

    // =========================================================================
    // Floating Popups (26-Key Unoccluded Magnifier, T9 Bubble, Candidate Cursor)
    // =========================================================================

    private fun showOrUpdateQwertyPreviewBubble(
        spec: TouchKeySpec,
        displayLabel: String,
        isSecondary: Boolean,
    ) {
        val anchor = rootContainer ?: return
        val keyView = keyViewsById[spec.id] ?: return
        if (!anchor.isAttachedToWindow || anchor.windowVisibility != View.VISIBLE) return

        val upper = !isSecondary && activeLayout == ImeKeyboardLayout.ENGLISH_QWERTY && shiftState != ShiftState.OFF
        val finalText = if (upper && spec.primaryChar != '\u0000') {
            spec.primaryChar.uppercaseChar().toString()
        } else {
            displayLabel
        }

        val previewTv = qwertyPreviewTv ?: TextView(this).apply {
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 24f)
            setTypeface(null, Typeface.BOLD)
            elevation = dp(8).toFloat()
        }.also { qwertyPreviewTv = it }

        val popW = dp(46).coerceAtLeast(keyView.width + dp(10))
        val popH = dp(52)
        previewTv.text = finalText
        previewTv.setTextColor(
            Color.parseColor(if (isSecondary) activeTheme.accentHex else activeTheme.textPrimaryHex)
        )
        previewTv.background = GradientDrawable().apply {
            setColor(Color.parseColor(activeTheme.keyPrimaryHex))
            cornerRadius = dp(10).toFloat()
            setStroke(
                dp(1).coerceAtLeast(2),
                Color.parseColor(if (isSecondary) activeTheme.accentHex else activeTheme.dividerHex)
            )
        }

        val keyLoc = IntArray(2)
        keyView.getLocationInWindow(keyLoc)
        val screenW = resources.displayMetrics.widthPixels
        val desiredX = (keyLoc[0] + keyView.width / 2 - popW / 2)
            .coerceIn(dp(4), (screenW - popW - dp(4)).coerceAtLeast(dp(4)))
        val desiredY = (keyLoc[1] - popH - dp(8)).coerceAtLeast(dp(2))

        val existing = qwertyPreviewPopup
        if (existing != null && existing.isShowing) {
            runCatching { existing.update(desiredX, desiredY, popW, popH) }
        } else {
            val pop = PopupWindow(previewTv, popW, popH, false).apply {
                isFocusable = false
                isTouchable = false
                isClippingEnabled = false
                isOutsideTouchable = false
            }
            qwertyPreviewPopup = pop
            runCatching { pop.showAtLocation(anchor, Gravity.NO_GRAVITY, desiredX, desiredY) }
        }
    }

    private fun refreshT9PopupSelectionCells(selectedIdx: Int?) {
        t9PopupOptionCells.forEachIndexed { idx, cell ->
            val isSel = selectedIdx == idx
            cell.setTextColor(Color.parseColor(if (isSel) "#FFFFFF" else activeTheme.textPrimaryHex))
            cell.setTypeface(null, if (isSel) Typeface.BOLD else Typeface.NORMAL)
            cell.background = if (isSel) flatPillBg(activeTheme.accentHex, cornerDp = 8) else null
        }
    }

    private fun showT9QuickPopupBubble(
        spec: TouchKeySpec,
        menuSpec: T9LongPressMenuSpec,
        selectedIndex: Int?,
    ) {
        val anchor = rootContainer ?: return
        val keyView = keyViewsById[spec.id] ?: return
        if (!anchor.isAttachedToWindow || anchor.windowVisibility != View.VISIBLE) return

        t9PopupOptionCells.clear()
        val rowContainer = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(dp(6), dp(6), dp(6), dp(6))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(activeTheme.keyPrimaryHex))
                cornerRadius = dp(12).toFloat()
                setStroke(dp(1).coerceAtLeast(2), Color.parseColor(activeTheme.dividerHex))
            }
            elevation = dp(8).toFloat()
        }
        for (opt in menuSpec.options) {
            val cellTv = TextView(this).apply {
                text = opt
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
                layoutParams = LinearLayout.LayoutParams(dp(40), dp(42)).apply {
                    marginStart = dp(2)
                    marginEnd = dp(2)
                }
            }
            t9PopupOptionCells.add(cellTv)
            rowContainer.addView(cellTv)
        }
        refreshT9PopupSelectionCells(selectedIndex)

        rowContainer.measure(
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
        )
        val popW = rowContainer.measuredWidth
        val popH = rowContainer.measuredHeight
        val keyLoc = IntArray(2)
        keyView.getLocationInWindow(keyLoc)
        val screenW = resources.displayMetrics.widthPixels
        val desiredX = (keyLoc[0] + keyView.width / 2 - popW / 2)
            .coerceIn(dp(6), (screenW - popW - dp(6)).coerceAtLeast(dp(6)))
        val desiredY = (keyLoc[1] - popH - dp(8)).coerceAtLeast(dp(4))

        runCatching { t9QuickPopup?.dismiss() }
        val popup = PopupWindow(rowContainer, popW, popH, false).apply {
            isFocusable = false
            isTouchable = false
            isClippingEnabled = false
            isOutsideTouchable = false
        }
        t9QuickPopup = popup
        runCatching { popup.showAtLocation(anchor, Gravity.NO_GRAVITY, desiredX, desiredY) }
    }

    private fun showOrMoveCandidatePreview(text: String, rawX: Float, rawY: Float) {
        val anchor = rootContainer ?: return
        if (!anchor.isAttachedToWindow || anchor.windowVisibility != View.VISIBLE) return
        val previewTv = candPreviewTv ?: TextView(this).apply {
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 24f)
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(16), dp(8), dp(16), dp(8))
            elevation = dp(8).toFloat()
        }.also { candPreviewTv = it }

        previewTv.text = text
        previewTv.setTextColor(Color.parseColor(activeTheme.accentHex))
        previewTv.background = GradientDrawable().apply {
            setColor(Color.parseColor(activeTheme.keyPrimaryHex))
            cornerRadius = dp(12).toFloat()
            setStroke(dp(1).coerceAtLeast(2), Color.parseColor(activeTheme.accentHex))
        }
        previewTv.measure(
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
        )
        val popW = previewTv.measuredWidth
        val popH = previewTv.measuredHeight
        val winLoc = IntArray(2)
        anchor.getLocationOnScreen(winLoc)
        val anchorWinLoc = IntArray(2)
        anchor.getLocationInWindow(anchorWinLoc)
        val offsetScreenToWinX = anchorWinLoc[0] - winLoc[0]
        val offsetScreenToWinY = anchorWinLoc[1] - winLoc[1]

        val screenW = resources.displayMetrics.widthPixels
        val desiredX = (rawX.toInt() + offsetScreenToWinX - popW / 2)
            .coerceIn(dp(6), (screenW - popW - dp(6)).coerceAtLeast(dp(6)))
        val desiredY = (rawY.toInt() + offsetScreenToWinY - popH - dp(48)).coerceAtLeast(dp(4))

        val existing = candPreviewPopup
        if (existing != null && existing.isShowing) {
            runCatching { existing.update(desiredX, desiredY, popW, popH) }
        } else {
            val pop = PopupWindow(previewTv, popW, popH, false).apply {
                isFocusable = false
                isTouchable = false
                isClippingEnabled = false
                isOutsideTouchable = false
            }
            candPreviewPopup = pop
            runCatching { pop.showAtLocation(anchor, Gravity.NO_GRAVITY, desiredX, desiredY) }
        }
    }

    private fun attachVerticalGridCandidateDragGestures(
        scrollContainer: ScrollView,
        candidateViews: List<Pair<Int, TextView>>,
        onCommitCandidate: (Int) -> Unit,
    ) {
        if (candidateViews.isEmpty()) return

        val touchSlopPx = dp(8).toFloat()
        val edgeScrollBandPx = dp(32).toFloat()
        val cancelMarginPx = dp(28).toFloat()

        var activeHoveredIdx: Int? = null
        var autoScrollDir = 0

        val autoScrollRunnable = object : Runnable {
            override fun run() {
                if (autoScrollDir != 0) {
                    scrollContainer.scrollBy(0, autoScrollDir * dp(10))
                    mainHandler.postDelayed(this, 32L)
                }
            }
        }

        fun updateCandidateHighlight(targetIdx: Int?) {
            if (activeHoveredIdx == targetIdx) return
            activeHoveredIdx = targetIdx
            for ((idx, candTv) in candidateViews) {
                val isHover = idx == targetIdx
                candTv.background = if (isHover) {
                    flatPillBg(activeTheme.accentSoftHex, cornerDp = 6)
                } else {
                    sogouKeyBg(activeTheme.keyPrimaryHex, activeTheme.keyPrimaryRimHex, cornerDp = 6)
                }
                candTv.setTextColor(Color.parseColor(if (isHover || idx == 0) activeTheme.accentHex else activeTheme.textPrimaryHex))
                candTv.setTypeface(null, if (isHover || idx == 0) Typeface.BOLD else Typeface.NORMAL)
            }
        }

        fun hitTestCandidate(rawX: Float, rawY: Float): Pair<Int, TextView>? {
            val containerLoc = IntArray(2)
            scrollContainer.getLocationOnScreen(containerLoc)
            val cLeft = containerLoc[0].toFloat() - cancelMarginPx
            val cTop = containerLoc[1].toFloat() - cancelMarginPx
            val cRight = containerLoc[0].toFloat() + scrollContainer.width + cancelMarginPx
            val cBottom = containerLoc[1].toFloat() + scrollContainer.height + cancelMarginPx
            if (rawX < cLeft || rawX > cRight || rawY < cTop || rawY > cBottom) {
                return null
            }
            val loc = IntArray(2)
            for (pair in candidateViews) {
                val tv = pair.second
                if (!tv.isShown) continue
                tv.getLocationOnScreen(loc)
                if (rawX >= loc[0] && rawX <= loc[0] + tv.width && rawY >= loc[1] && rawY <= loc[1] + tv.height) {
                    return pair
                }
            }
            return null
        }

        for ((candIdx, tv) in candidateViews) {
            var downRawX = 0f
            var downRawY = 0f
            var lastRawX = 0f
            var lastRawY = 0f
            var downTimeMs = 0L
            var isRoamingDrag = false
            var depolluteTriggered = false

            val longPressTask = Runnable {
                if (!depolluteTriggered) {
                    isRoamingDrag = true
                    scrollContainer.requestDisallowInterceptTouchEvent(true)
                    SenaHapticEngine.onLightTap(this@SenaCompanionImeService, tv)
                    updateCandidateHighlight(candIdx)
                    showOrMoveCandidatePreview(tv.text.toString(), downRawX, downRawY)
                }
            }

            val depolluteTask = Runnable {
                if (hypot(lastRawX - downRawX, lastRawY - downRawY) <= touchSlopPx) {
                    val targetWord = tv.text?.toString().orEmpty()
                    if (targetWord.isNotEmpty() && !ImePrivacyAndSceneGuard.isUnlearnableOrSensitiveCandidate(targetWord)) {
                        depolluteTriggered = true
                        isRoamingDrag = false
                        autoScrollDir = 0
                        mainHandler.removeCallbacks(autoScrollRunnable)
                        runCatching { candPreviewPopup?.dismiss() }
                        updateCandidateHighlight(null)
                        SenaHapticEngine.onActionClick(this@SenaCompanionImeService, tv)
                        showCandidateDepollutePopup(targetWord, downRawX, downRawY)
                    }
                }
            }

            tv.setOnTouchListener { v, ev ->
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        runCatching { candDepollutePopup?.dismiss() }
                        downRawX = ev.rawX
                        downRawY = ev.rawY
                        lastRawX = ev.rawX
                        lastRawY = ev.rawY
                        downTimeMs = SystemClock.uptimeMillis()
                        isRoamingDrag = false
                        depolluteTriggered = false
                        autoScrollDir = 0
                        v.alpha = 0.76f
                        mainHandler.removeCallbacks(longPressTask)
                        mainHandler.removeCallbacks(depolluteTask)
                        mainHandler.postDelayed(longPressTask, 320L)
                        mainHandler.postDelayed(depolluteTask, 620L)
                        true
                    }
                    MotionEvent.ACTION_MOVE -> {
                        lastRawX = ev.rawX
                        lastRawY = ev.rawY
                        val dx = ev.rawX - downRawX
                        val dy = ev.rawY - downRawY
                        if (hypot(dx, dy) > touchSlopPx) {
                            mainHandler.removeCallbacks(depolluteTask)
                        }
                        if (depolluteTriggered) {
                            return@setOnTouchListener true
                        }
                        if (!isRoamingDrag) {
                            if (hypot(dx, dy) > touchSlopPx) {
                                mainHandler.removeCallbacks(longPressTask)
                                v.alpha = 1.0f
                            }
                        } else {
                            val hit = hitTestCandidate(ev.rawX, ev.rawY)
                            if (hit == null) {
                                updateCandidateHighlight(null)
                                runCatching { candPreviewPopup?.dismiss() }
                            } else {
                                if (hit.first != activeHoveredIdx) {
                                    SenaHapticEngine.onLightTap(this@SenaCompanionImeService, hit.second)
                                }
                                updateCandidateHighlight(hit.first)
                                showOrMoveCandidatePreview(hit.second.text.toString(), ev.rawX, ev.rawY)
                            }
                            val scLoc = IntArray(2)
                            scrollContainer.getLocationOnScreen(scLoc)
                            val nextDir = when {
                                ev.rawY < scLoc[1] + edgeScrollBandPx -> -1
                                ev.rawY > scLoc[1] + scrollContainer.height - edgeScrollBandPx -> 1
                                else -> 0
                            }
                            if (nextDir != autoScrollDir) {
                                autoScrollDir = nextDir
                                mainHandler.removeCallbacks(autoScrollRunnable)
                                if (nextDir != 0) mainHandler.post(autoScrollRunnable)
                            }
                        }
                        true
                    }
                    MotionEvent.ACTION_UP -> {
                        v.alpha = 1.0f
                        mainHandler.removeCallbacks(longPressTask)
                        mainHandler.removeCallbacks(depolluteTask)
                        mainHandler.removeCallbacks(autoScrollRunnable)
                        autoScrollDir = 0
                        if (depolluteTriggered) {
                            depolluteTriggered = false
                            isRoamingDrag = false
                            return@setOnTouchListener true
                        }
                        if (isRoamingDrag) {
                            val chosen = activeHoveredIdx
                            runCatching { candPreviewPopup?.dismiss() }
                            updateCandidateHighlight(null)
                            if (chosen != null) {
                                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, v)
                                onCommitCandidate(chosen)
                            }
                        } else if (hypot(ev.rawX - downRawX, ev.rawY - downRawY) <= touchSlopPx &&
                            SystemClock.uptimeMillis() - downTimeMs < 320L
                        ) {
                            SenaHapticEngine.onLightTap(this@SenaCompanionImeService, v)
                            onCommitCandidate(candIdx)
                        }
                        isRoamingDrag = false
                        true
                    }
                    MotionEvent.ACTION_CANCEL -> {
                        v.alpha = 1.0f
                        mainHandler.removeCallbacks(longPressTask)
                        mainHandler.removeCallbacks(depolluteTask)
                        mainHandler.removeCallbacks(autoScrollRunnable)
                        autoScrollDir = 0
                        runCatching { candPreviewPopup?.dismiss() }
                        updateCandidateHighlight(null)
                        isRoamingDrag = false
                        depolluteTriggered = false
                        true
                    }
                    else -> false
                }
            }
        }
    }

    private fun showCandidateDepollutePopup(word: String, rawX: Float, rawY: Float) {
        val anchor = rootContainer ?: return
        if (!anchor.isAttachedToWindow || anchor.windowVisibility != View.VISIBLE) return
        runCatching { candDepollutePopup?.dismiss() }

        val isEn = SenaNativePrefs.fastCachedConfig(this).isEn
        val shortWord = if (word.length > 6) word.take(6) + "…" else word
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8), dp(6), dp(8), dp(6))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(activeTheme.keyPrimaryHex))
                cornerRadius = dp(12).toFloat()
                setStroke(dp(1).coerceAtLeast(2), Color.parseColor(activeTheme.dividerHex))
            }
            elevation = dp(10).toFloat()
        }

        val hideBtn = TextView(this).apply {
            text = if (isEn) "Hide \"$shortWord\"" else "隐藏「$shortWord」"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#DC2626"))
            background = flatPillBg("#FEE2E2", cornerDp = 999)
            setPadding(dp(12), dp(5), dp(12), dp(5))
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@SenaCompanionImeService, this)
                runCatching { candDepollutePopup?.dismiss() }
                candDepollutePopup = null
                handleDepolluteCandidateConfirmed(word)
            }
        }
        container.addView(hideBtn)

        val cancelBtn = TextView(this).apply {
            text = if (isEn) "Cancel" else "取消"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTextColor(Color.parseColor(activeTheme.textSecondaryHex))
            setPadding(dp(10), dp(5), dp(8), dp(5))
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                runCatching { candDepollutePopup?.dismiss() }
                candDepollutePopup = null
            }
        }
        container.addView(cancelBtn)

        container.measure(
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
        )
        val popW = container.measuredWidth
        val popH = container.measuredHeight
        val winLoc = IntArray(2)
        anchor.getLocationOnScreen(winLoc)
        val anchorWinLoc = IntArray(2)
        anchor.getLocationInWindow(anchorWinLoc)
        val offsetScreenToWinX = anchorWinLoc[0] - winLoc[0]
        val offsetScreenToWinY = anchorWinLoc[1] - winLoc[1]

        val screenW = resources.displayMetrics.widthPixels
        val desiredX = (rawX.toInt() + offsetScreenToWinX - popW / 2)
            .coerceIn(dp(6), (screenW - popW - dp(6)).coerceAtLeast(dp(6)))
        val desiredY = (rawY.toInt() + offsetScreenToWinY - popH - dp(16)).coerceAtLeast(dp(4))

        val pop = PopupWindow(container, popW, popH, false).apply {
            isFocusable = false
            isTouchable = true
            isOutsideTouchable = true
            isClippingEnabled = false
        }
        candDepollutePopup = pop
        runCatching { pop.showAtLocation(anchor, Gravity.NO_GRAVITY, desiredX, desiredY) }
    }

    private fun handleDepolluteCandidateConfirmed(word: String) {
        pinyinEngine.forgetOrSuppressCandidate(word)
        if (pinyinEngine.isComposing) {
            val snap = pinyinEngine.decodeCurrent(activeLayout)
            applyDecodeSnapshot(snap)
            if (subPanelMode == SubPanelMode.CANDIDATE_GRID) {
                rebuildKeyboardDeck(SenaNativePrefs.fastCachedConfig(this))
            } else {
                updateDynamicDeckChromeInPlace(snap)
            }
            return
        }
        if (activeAssociations.isNotEmpty()) {
            activeAssociations = activeAssociations.filter { it != word }
            syncTopBarModeVisibility()
            return
        }
        val isEn = SenaNativePrefs.fastCachedConfig(this).isEn
        showInlineHint(if (isEn) "Hidden" else "已隐藏该词", autoClearMs = 1800L)
    }

    private fun dismissActionLayoutSwitcherPopup() {
        mainHandler.removeCallbacks(dismissPinnedLangPopupRunnable)
        runCatching { langSwitchPopup?.dismiss() }
        langSwitchPopup = null
        langPopupOptionCells.clear()
    }

    private fun refreshActionLayoutPopupCells(selectedIndex: Int?) {
        for (i in langPopupOptionCells.indices) {
            val cell = langPopupOptionCells[i]
            val isSel = selectedIndex != null && i == selectedIndex
            cell.setTextColor(Color.parseColor(if (isSel) "#FFFFFF" else activeTheme.textPrimaryHex))
            cell.setTypeface(null, if (isSel) Typeface.BOLD else Typeface.NORMAL)
            cell.background = if (isSel) flatPillBg(activeTheme.accentHex, cornerDp = 8) else null
        }
    }

    private fun showActionLayoutSwitcherPopup(
        spec: TouchKeySpec,
        menuSpec: ActionLongPressMenuSpec,
        selectedIndex: Int?,
        interactiveTapMode: Boolean,
    ) {
        val anchor = rootContainer ?: return
        val keyView = keyViewsById[spec.id] ?: return
        if (!anchor.isAttachedToWindow || anchor.windowVisibility != View.VISIBLE) return

        mainHandler.removeCallbacks(dismissPinnedLangPopupRunnable)
        langPopupOptionCells.clear()
        val rowContainer = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(dp(6), dp(6), dp(6), dp(6))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(activeTheme.keyPrimaryHex))
                cornerRadius = dp(12).toFloat()
                setStroke(dp(1).coerceAtLeast(2), Color.parseColor(activeTheme.dividerHex))
            }
            elevation = dp(8).toFloat()
        }
        for (opt in menuSpec.options) {
            val cellTv = TextView(this).apply {
                text = opt.label
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                setPadding(dp(10), 0, dp(10), 0)
                layoutParams = LinearLayout.LayoutParams(dp(56), dp(38)).apply {
                    marginStart = dp(2)
                    marginEnd = dp(2)
                }
                if (interactiveTapMode) {
                    setOnClickListener {
                        SenaHapticEngine.onActionClick(this@SenaCompanionImeService, this)
                        dismissActionLayoutSwitcherPopup()
                        applyActionLongPressLayoutOption(opt)
                    }
                }
            }
            langPopupOptionCells.add(cellTv)
            rowContainer.addView(cellTv)
        }
        refreshActionLayoutPopupCells(selectedIndex)

        rowContainer.measure(
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
        )
        val popW = rowContainer.measuredWidth
        val popH = rowContainer.measuredHeight
        val keyLoc = IntArray(2)
        keyView.getLocationInWindow(keyLoc)
        val screenW = resources.displayMetrics.widthPixels
        val desiredX = (keyLoc[0] + keyView.width / 2 - popW / 2)
            .coerceIn(dp(6), (screenW - popW - dp(6)).coerceAtLeast(dp(6)))
        val desiredY = (keyLoc[1] - popH - dp(8)).coerceAtLeast(dp(4))

        runCatching { langSwitchPopup?.dismiss() }
        val popup = PopupWindow(rowContainer, popW, popH, false).apply {
            isFocusable = false
            isTouchable = interactiveTapMode
            isClippingEnabled = false
            isOutsideTouchable = interactiveTapMode
        }
        langSwitchPopup = popup
        runCatching { popup.showAtLocation(anchor, Gravity.NO_GRAVITY, desiredX, desiredY) }
        if (interactiveTapMode) {
            mainHandler.postDelayed(dismissPinnedLangPopupRunnable, ActionLongPressMenuSpec.PINNED_POPUP_AUTO_DISMISS_MS)
        }
    }

    private fun dismissFloatingPopups() {
        runCatching { qwertyPreviewPopup?.dismiss() }
        qwertyPreviewPopup = null
        qwertyPreviewTv = null
        runCatching { t9QuickPopup?.dismiss() }
        t9QuickPopup = null
        t9PopupOptionCells.clear()
        dismissActionLayoutSwitcherPopup()
        runCatching { candPreviewPopup?.dismiss() }
        candPreviewPopup = null
        candPreviewTv = null
        runCatching { candDepollutePopup?.dismiss() }
        candDepollutePopup = null
    }

    // =========================================================================
    // Skin-Aware Styling & Keycap Factories
    // =========================================================================

    private fun refreshTopBarState() {
        val cfg = SenaNativePrefs.fastCachedConfig(this)
        syncVisualTokensFromConfig(cfg)
        val isEn = cfg.isEn
        val isHuman = activeAudienceMode == AudienceMode.HUMAN

        val modeRoles = SenaNativePrefs.roleOptionsForMode(cfg, activeAudienceMode)
        val curRoleId = currentActiveRoleId
        val curRole = modeRoles.find { it.id == curRoleId }
        val roleShort = if (isHuman) {
            val baseName = if (curRoleId == "h2h_auto" || curRole == null) {
                if (isEn) "Smart Tone" else "智能得体"
            } else {
                curRole.displayShort(isEn).removePrefix("👤 ").removePrefix("✦ ")
            }
            "👤 $baseName ▾"
        } else {
            val baseName = if (curRoleId == "auto" || curRole == null) {
                if (isEn) "Auto" else "智能匹配"
            } else {
                curRole.displayShort(isEn).removePrefix("✦ ")
            }
            "✦ $baseName ▾"
        }

        val canUndo = icController.canUndoNow()
        val locked = icController.isProtectedField || !SenaNativePrefs.isUserUnlocked(this)
        val mergedBadge = transientButtonSuccessText.orEmpty()
        val roleOpen = subPanelMode == SubPanelMode.ROLE_PANEL
        val signature = "${cfg.skin}|${cfg.locale}|$roleShort|$roleOpen|$canUndo|$locked|$isOptimizingNow|$mergedBadge|$isHuman|$subPanelMode"
        if (signature == lastAppliedTopBarSignature) {
            return
        }
        lastAppliedTopBarSignature = signature

        roleTriggerTv?.apply {
            setTextIfChanged(this, roleShort)
            setTextColor(Color.parseColor(if (roleOpen) activeTheme.accentHex else activeTheme.textPrimaryHex))
            setTypeface(null, if (roleOpen) Typeface.BOLD else Typeface.NORMAL)
            background = flatPillBg(
                if (roleOpen) activeTheme.accentSoftHex else activeTheme.keyFuncHex,
                cornerDp = 999
            )
        }

        undoBtn?.apply {
            setTextIfChanged(this, if (isEn) "Undo" else "撤回")
            visibility = if (canUndo && !isOptimizingNow) View.VISIBLE else View.GONE
        }

        optimizeBtn?.apply {
            isEnabled = !locked
            alpha = if (locked) 0.42f else 1.0f
            when {
                isOptimizingNow -> {
                    setTextIfChanged(this, if (isEn) "Cancel" else "取消")
                    setTextColor(Color.WHITE)
                    background = flatPillBg("#DC2626", cornerDp = 999)
                }
                mergedBadge.isNotBlank() -> {
                    setTextIfChanged(this, mergedBadge)
                    setTextColor(Color.parseColor(activeTheme.accentHex))
                    background = GradientDrawable().apply {
                        setColor(Color.parseColor(activeTheme.accentSoftHex))
                        cornerRadius = dp(999).toFloat()
                        setStroke(dp(1).coerceAtLeast(1), Color.parseColor(activeTheme.accentHex))
                    }
                }
                isHuman -> {
                    setTextIfChanged(this, if (isEn) "✨ Polish" else "✨ 润色")
                    setTextColor(Color.parseColor(activeTheme.accentHex))
                    background = GradientDrawable().apply {
                        setColor(Color.parseColor(activeTheme.accentSoftHex))
                        cornerRadius = dp(999).toFloat()
                        setStroke(dp(1).coerceAtLeast(1), Color.parseColor(activeTheme.accentHex))
                    }
                }
                else -> {
                    setTextIfChanged(this, if (isEn) "AI Rewrite" else "AI帮写")
                    setTextColor(Color.WHITE)
                    background = flatPillBg(activeTheme.accentHex, cornerDp = 999)
                }
            }
        }

        collapseArrowBtn?.setState(
            mode = if (subPanelMode != SubPanelMode.MAIN_KEYBOARD) {
                SenaTopArrowView.IconMode.CLOSE_CROSS
            } else {
                SenaTopArrowView.IconMode.COLLAPSE_KEYBOARD
            },
            expanded = false,
            animate = false
        )
    }

    private fun refreshQwertyLetterCase() {
        val upper = activeLayout == ImeKeyboardLayout.ENGLISH_QWERTY && shiftState != ShiftState.OFF
        if (lastAppliedQwertyUpperCase == upper) return
        lastAppliedQwertyUpperCase = upper
        for ((ch, tv) in qwertyLetterViews) {
            setTextIfChanged(tv, if (upper) ch.uppercaseChar().toString() else ch.toString())
        }
    }

    private fun sogouKeyBg(fillHex: String, rimHex: String, cornerDp: Int = 6): Drawable {
        val r = dp(cornerDp).toFloat()
        val rim = GradientDrawable().apply {
            setColor(Color.parseColor(rimHex))
            cornerRadius = r
        }
        val face = GradientDrawable().apply {
            setColor(Color.parseColor(fillHex))
            cornerRadius = r
        }
        return LayerDrawable(arrayOf(rim, face)).apply {
            setLayerInset(1, 0, 0, 0, dp(1).coerceAtLeast(1))
        }
    }

    private fun flatPillBg(fillHex: String, cornerDp: Int): GradientDrawable =
        GradientDrawable().apply {
            setColor(Color.parseColor(fillHex))
            cornerRadius = dp(cornerDp).toFloat()
        }

    private fun makeKeyRow(heightDp: Int, bottomMarginDp: Int = 5, scaleRow: Boolean = true): LinearLayout =
        LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                if (scaleRow) scaledDp(heightDp) else dp(heightDp)
            ).apply { bottomMargin = dp(bottomMarginDp) }
        }

    private fun makePlaneLetterKeyView(
        baseLower: Char,
        hintText: String,
        hintColorInt: Int,
        hintSizePx: Float,
    ): QwertyLetterKeyView =
        QwertyLetterKeyView(this).apply {
            text = baseLower.toString()
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            setTypeface(null, Typeface.NORMAL)
            setTextColor(Color.parseColor(activeTheme.textPrimaryHex))
            configureHint(hintText, hintColorInt, hintSizePx)
            background = sogouKeyBg(activeTheme.keyPrimaryHex, activeTheme.keyPrimaryRimHex, cornerDp = 6)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                marginStart = dp(2)
                marginEnd = dp(2)
            }
        }

    private fun makePassiveKeyView(
        label: String,
        weight: Float,
        fillHex: String,
        rimHex: String,
        textHex: String,
        textSp: Float,
        bold: Boolean,
    ): TextView =
        TextView(this).apply {
            text = label
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, textSp)
            setTypeface(null, if (bold) Typeface.BOLD else Typeface.NORMAL)
            setTextColor(Color.parseColor(textHex))
            background = sogouKeyBg(fillHex, rimHex, cornerDp = 6)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, weight).apply {
                marginStart = dp(2)
                marginEnd = dp(2)
            }
        }

    private fun makePassiveLangKeyView(label: String, weight: Float): TextView =
        LangSwitchKeyView(this).apply {
            text = label
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setTextColor(Color.parseColor(activeTheme.textPrimaryHex))
            configureBadge(
                badge = "9/26",
                colorInt = Color.parseColor(activeTheme.textSecondaryHex),
                textSizePx = spPx(7.5f),
            )
            background = sogouKeyBg(activeTheme.keyFuncHex, activeTheme.keyFuncRimHex, cornerDp = 6)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, weight).apply {
                marginStart = dp(2)
                marginEnd = dp(2)
            }
        }

    private fun makePassiveEnterKeyView(weight: Float): TextView {
        val label = if (pinyinEngine.isComposing) "确认" else currentImeActionLabel
        return makePassiveKeyView(
            label = label,
            weight = weight,
            fillHex = activeTheme.accentHex,
            rimHex = activeTheme.accentRimHex,
            textHex = "#FFFFFF",
            textSp = 13.5f,
            bold = true,
        )
    }

    private fun makePassiveBackspaceView(weight: Float, verticalStack: Boolean): TextView =
        TextView(this).apply {
            text = "⌫"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
            setTextColor(Color.parseColor(activeTheme.textPrimaryHex))
            background = sogouKeyBg(activeTheme.keyFuncHex, activeTheme.keyFuncRimHex, cornerDp = 6)
            layoutParams = if (verticalStack) {
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, weight).apply {
                    bottomMargin = dp(5)
                }
            } else {
                LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, weight).apply {
                    marginStart = dp(2)
                    marginEnd = dp(2)
                }
            }
        }

    private fun makePassiveVerticalFuncKeyView(label: String, bottomGapDp: Int): TextView =
        TextView(this).apply {
            text = label
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setTextColor(Color.parseColor(activeTheme.textPrimaryHex))
            background = sogouKeyBg(activeTheme.keyFuncHex, activeTheme.keyFuncRimHex, cornerDp = 6)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f).apply {
                if (bottomGapDp > 0) bottomMargin = dp(bottomGapDp)
            }
        }

    private fun makePassiveT9CellView(letters: String, digit: String): Pair<LinearLayout, TextView> {
        val topTv = TextView(this).apply {
            text = letters
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15.5f)
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(activeTheme.textPrimaryHex))
        }
        val cell = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = sogouKeyBg(activeTheme.keyPrimaryHex, activeTheme.keyPrimaryRimHex, cornerDp = 6)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                marginStart = dp(2)
                marginEnd = dp(2)
            }
            addView(topTv)
            addView(TextView(this@SenaCompanionImeService).apply {
                text = digit
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
                setTextColor(Color.parseColor(activeTheme.textSecondaryHex))
            })
        }
        return cell to topTv
    }

    private fun makeScrollSafeSymbolKey(label: String, weight: Float, textSp: Float, onTap: () -> Unit): TextView =
        TextView(this).apply {
            text = label
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, textSp)
            setTextColor(Color.parseColor(activeTheme.textPrimaryHex))
            background = sogouKeyBg(activeTheme.keyPrimaryHex, activeTheme.keyPrimaryRimHex, cornerDp = 6)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, weight).apply {
                marginStart = dp(2)
                marginEnd = dp(2)
            }
            setOnClickListener {
                SenaHapticEngine.onKeystroke(this@SenaCompanionImeService, this)
                onTap()
            }
        }

    private fun makeStandaloneActionKey(
        label: String,
        weight: Float,
        fillHex: String,
        rimHex: String,
        textHex: String,
        textSp: Float,
        onTap: () -> Unit,
    ): TextView =
        makePassiveKeyView(label, weight, fillHex, rimHex, textHex, textSp, bold = false).apply {
            setOnTouchListener { v, ev ->
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        v.alpha = 0.76f
                        SenaHapticEngine.onKeystroke(this@SenaCompanionImeService, v)
                        true
                    }
                    MotionEvent.ACTION_UP -> {
                        v.alpha = 1.0f
                        onTap()
                        true
                    }
                    MotionEvent.ACTION_CANCEL -> {
                        v.alpha = 1.0f
                        true
                    }
                    else -> false
                }
            }
        }

    private fun makeStandaloneRepeatableBackspaceButton(weight: Float, verticalStack: Boolean): TextView =
        makePassiveBackspaceView(weight, verticalStack).apply {
            setOnTouchListener { v, ev ->
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        v.alpha = 0.75f
                        handleBackspaceTap()
                        mainHandler.removeCallbacks(standaloneBackspaceRepeatRunnable)
                        mainHandler.postDelayed(standaloneBackspaceRepeatRunnable, 340L)
                        true
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        v.alpha = 1.0f
                        mainHandler.removeCallbacks(standaloneBackspaceRepeatRunnable)
                        true
                    }
                    else -> false
                }
            }
        }

    private fun makeStandaloneVerticalFuncKey(label: String, bottomGapDp: Int, onTap: () -> Unit): TextView =
        makePassiveVerticalFuncKeyView(label, bottomGapDp).apply {
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                onTap()
            }
        }

    private fun listOfTriple(
        a1: String, b1: String, c1: Char,
        a2: String, b2: String, c2: Char,
        a3: String, b3: String, c3: Char,
    ): List<Triple<String, String, Char>> = listOf(
        Triple(a1, b1, c1),
        Triple(a2, b2, c2),
        Triple(a3, b3, c3),
    )

    override fun dump(
        fd: java.io.FileDescriptor?,
        writer: java.io.PrintWriter?,
        args: Array<out String>?,
    ) {
        runCatching { super.dump(fd, writer, args) }
        val pw = writer ?: return
        val stageW = roamingStageRow?.width ?: 0
        val trackW = avatarRoamTrack?.width ?: 0
        val hintVisible = inlineHintTv?.visibility == View.VISIBLE
        val hintLeft = if (hintVisible) (inlineHintTv?.left ?: 0) else stageW
        val hintW = if (hintVisible) (inlineHintTv?.width ?: 0) else 0
        val avX = peekingAvatar?.translationX ?: 0f
        val avW = (peekingAvatar?.width ?: 0).toFloat()
        val overlap = SenaRoamingStageController.hasHorizontalOverlap(avX, avW, hintLeft.toFloat(), hintW.toFloat())
        pw.println("=== SenaCompanionImeService Runtime Diagnostics ===")
        pw.println("activeLayout=${activeLayout.wireValue} | subPanel=$subPanelMode | host=$currentHostPackage | scene=${pinyinEngine.activeScene} | topBarMode=$activeTopBarHeightMode")
        pw.println("lexicon: ${SenaPinyinImeEngine.lexiconHealthSummary()} | ${pinyinEngine.hotwordEngine.healthSummary()}")
        pw.println("stageRowWidthPx=$stageW | roamTrackWidthPx=$trackW | avatarX=$avX | avatarW=$avW | hintLeft=$hintLeft | hintW=$hintW | avatarHintOverlap=$overlap")
        pw.println(
            "editorIoTracker: sel=(${editorStateTracker.selStart},${editorStateTracker.selEnd}) | " +
                "ipcComposingSkipped=${editorStateTracker.ipcComposingSkippedCount} | " +
                "inPlaceFinishCommits=${editorStateTracker.inPlaceFinishCommitCount} | " +
                "externalComposingResets=${editorStateTracker.externalComposingResetCount}"
        )
        pw.print(touchTelemetryProbe.formatReport(tailCount = 20))
        pw.flush()
    }

    override fun onDestroy() {
        activeCancel?.set(true)
        touchPlaneController.cancelAllActivePointers()
        mainHandler.removeCallbacksAndMessages(null)
        dismissFloatingPopups()
        peekingAvatar?.releaseMemoryOnTrim()
        worker.shutdownNow()
        super.onDestroy()
    }
}
