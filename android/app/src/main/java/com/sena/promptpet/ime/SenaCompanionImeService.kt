package com.sena.promptpet.ime

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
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
 * Sogou-Inspired Minimalist Sena Input Method (`SenaCompanionImeService` v2.2).
 *
 * Includes:
 * - Scheme A Two-Layer Compact Left-Aligned Composing Top Bar (`42dp` idle / `52dp` composing, zero dead upper strip).
 * - Dual-Mode Audience Architecture (`面向人` H2H Plain-Text Polisher vs `面向AI` H2A Structured Prompt Compiler)
 *   with local zero-permission target-app auto-switching (`EditorInfo.packageName`, P0 > P1 > P2 > P3).
 * - 8,105-char + 146k-phrase offline lexicon pre-warm, multi-path Viterbi T9 decoding ("鹈鹕" #1 on 8448),
 *   multi-step T9 left syllable filter + auto punctuation fill, and Bigram next-word association.
 * - Persistent left perched Sena wall-cling companion across idle, composing, and association states.
 * - 5-skin dynamic semantic color palette (`SenaSkinTheme`), 5-key spacious bottom bar (>= 48dp),
 *   double-space period, 3-level height scaling, and Left/Right 82% one-handed mode.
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

    private data class ToolCell(
        val title: String,
        val sub: String,
        val active: Boolean,
        val onTap: () -> Unit,
    )

    private val mainHandler = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private var activeCancel: AtomicBoolean? = null

    private val pinyinEngine: SenaPinyinImeEngine by lazy { SenaPinyinImeEngine(applicationContext) }
    private val icController = SafeInputConnectionController()
    private val clingController = SenaWallClingController()
    private val roamingController = SenaRoamingStageController()
    private val audienceTracker = AudienceSessionTracker()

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

    private val currentActiveRoleId: String
        get() = if (activeAudienceMode == AudienceMode.HUMAN) selectedHumanRoleId else selectedAiRoleId

    private var rootContainer: LinearLayout? = null
    private var topBarRowView: LinearLayout? = null
    private var topDividerView: View? = null
    private var composingStackWrap: LinearLayout? = null
    private var composingSyllableTv: TextView? = null
    private var roleTriggerWrap: FrameLayout? = null
    private var roleTriggerTv: TextView? = null
    private var roamingStageFrame: FrameLayout? = null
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
    private val qwertyLetterViews = mutableListOf<Pair<Char, TextView>>()

    // Roaming stage state
    private var lastRoamingTickMs: Long = 0L
    private var nextPatrolPickMs: Long = 0L
    private var roamingPausedUntilMs: Long = 0L

    // Floating popups (T9 multi-choice & Candidate magnified cursor)
    private var t9QuickPopup: PopupWindow? = null
    private var candPreviewPopup: PopupWindow? = null
    private var candPreviewTv: TextView? = null

    override fun onCreate() {
        super.onCreate()
        SenaPinyinImeEngine.preloadAsync(applicationContext, worker)
    }

    private val clearTransientHintRunnable = Runnable {
        if (!isOptimizingNow && !icController.canUndoNow()) {
            inlineHintTv?.text = ""
            inlineHintTv?.visibility = View.GONE
        }
    }

    private val clearUndoUiRunnable = Runnable {
        icController.clearUndoVault()
        if (!isOptimizingNow) {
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
            val cfg = SenaNativePrefs.loadConfig(this@SenaCompanionImeService)
            val draft = if (pinyinEngine.isComposing || icController.isProtectedField) {
                ""
            } else {
                icController.peekCurrentDraftForIdleCheck(currentInputConnection)
            }
            val hasSecret = draft.isNotEmpty() && PromptCompilerEngine.containsSensitiveSecret(draft)
            val prev = clingController.state
            val next = clingController.onIdleTick(
                nowMs = System.currentTimeMillis(),
                currentDraftText = draft,
                isComposingPinyin = pinyinEngine.isComposing,
                isSensitiveOrProtected = icController.isProtectedField || !SenaNativePrefs.isUserUnlocked(this@SenaCompanionImeService),
                suggestFeatureEnabled = cfg.idleSuggestEnabled && activeAudienceMode == AudienceMode.AI,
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
            }
            refreshTopBarState()
            mainHandler.postDelayed(this, 500L)
        }
    }

    private val backspaceRepeatRunnable = object : Runnable {
        override fun run() {
            handleBackspaceTap()
            mainHandler.postDelayed(this, 60L)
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

    private fun scaledDp(v: Int): Int =
        (dp(v) * heightScale).roundToInt().coerceAtLeast(dp(28))

    override fun onCreateInputView(): View {
        SenaPinyinImeEngine.ensureLexiconLoaded(applicationContext)
        val cfg = SenaNativePrefs.loadConfig(this)
        syncVisualTokensFromConfig(cfg)
        activeLayout = ImeKeyboardLayout.fromWire(cfg.imeLayout)
        selectedAiRoleId = SenaNativePrefs.getSelectedQuickRole(this)
        selectedHumanRoleId = SenaNativePrefs.getSelectedHumanRole(this)
        subPanelMode = SubPanelMode.MAIN_KEYBOARD

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor(activeTheme.chassisHex))
            setPadding(0, 0, 0, dp(4))
        }
        rootContainer = root

        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val navBottom = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
            v.setPadding(0, 0, 0, dp(4) + navBottom)
            insets
        }

        // Scheme A Unified Adaptive Top Bar (42dp Idle/Association · 52dp Two-Layer Left-Aligned Composing Stack):
        // - Idle (42dp):      [Dual-Mode Role Pill] [Sena Roaming Stage (weight=1)] [撤回 | ✨润色 / AI帮写 | Quiet Arrow]
        // - Composing (52dp): [Sena 28x28dp Dock]   [2-Layer Left-Aligned Stack (Syllable + Candidates, X=50dp)] [Quiet Chevron]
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
                switchAudienceModeManually(targetMode, SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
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
                            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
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

        // 2. Sena Free-Roaming Stage (Idle: elastic 42dp middle; Composing: 30x52dp far-left crouch dock)
        val stageFrame = FrameLayout(this).apply {
            clipChildren = false
            clipToPadding = false
            layoutParams = LinearLayout.LayoutParams(0, dp(42), 1f).apply {
                marginStart = dp(4)
                marginEnd = dp(4)
            }
            addOnLayoutChangeListener { _, left, _, right, _, _, _, _, _ ->
                val w = (right - left).toFloat()
                val avW = (peekingAvatar?.width ?: dp(34)).toFloat()
                roamingController.updateBounds(w, avW)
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
                    rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
                    refreshTopBarState()
                    ensureRoamingLoopState()
                }
            }
        }
        peekingAvatar = avatar
        stageFrame.addView(avatar)

        val hintTv = TextView(this).apply {
            text = ""
            visibility = View.GONE
            gravity = Gravity.CENTER_VERTICAL or Gravity.END
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(38), 0, dp(4), 0)
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER_VERTICAL
            )
        }
        inlineHintTv = hintTv
        stageFrame.addView(hintTv)

        roamingStageFrame = stageFrame
        topBarRow.addView(stageFrame)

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
                    rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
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

        // 4. Right Area Mode B (Scheme A): Two-Layer Compact Left-Aligned Stack + Quiet Expand Vector (40xmatch)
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

        // Layer 1: Left-aligned Pinyin syllable line sharing the exact X=50dp left axis with Candidate #1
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
        }
        composingSyllableTv = sylStrip
        leftStack.addView(sylStrip)

        // Layer 2: High-capacity horizontal candidate strip (5–6 two-char words per screen)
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
                rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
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

    private fun syncVisualTokensFromConfig(cfg: SyncedConfig) {
        activeTheme = SenaSkinTheme.forSkin(cfg.skin)
        heightScale = cfg.heightScaleFactor()
        largeCandidateFont = cfg.candidateFontLarge
        rootContainer?.setBackgroundColor(Color.parseColor(activeTheme.chassisHex))
        topDividerView?.setBackgroundColor(Color.parseColor(activeTheme.dividerHex))
        composingSyllableTv?.setTextColor(Color.parseColor(activeTheme.textSecondaryHex))
        inlineHintTv?.setTextColor(Color.parseColor(activeTheme.textSecondaryHex))
        collapseArrowBtn?.applyColors(activeTheme.textSecondaryHex, activeTheme.keyFuncHex)
        expandArrowBtn?.applyColors(activeTheme.textSecondaryHex, activeTheme.keyFuncHex)
    }

    // =========================================================================
    // Sogou Minimalist Keyboard Decks (with One-Handed 82% Dock Wrapper)
    // =========================================================================

    private fun rebuildKeyboardDeck(cfg: SyncedConfig) {
        syncVisualTokensFromConfig(cfg)
        val host = deckHostFrame ?: return
        host.removeAllViews()
        qwertyLetterViews.clear()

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
     * One-Handed Mode Container: shrinks active key area to 82% screen width and places
     * "Switch Hand (⇄)" + "Full Width (⤢)" quick controls in the remaining 18% gutter.
     */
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
     * Sogou 26-Key Minimalist Deck with 5-Key Spacious Bottom Bar (>= 48dp per function key)
     */
    private fun buildQwertyDeck(cfg: SyncedConfig): View {
        val wrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        if (cfg.numberRowEnabled) {
            val numRow = makeKeyRow(heightDp = 36)
            for (d in "1234567890") {
                numRow.addView(makeWhiteKey(d.toString(), weight = 1f, textSp = 15f) {
                    onDigitOrPunctuationPressed(d.toString())
                })
            }
            wrap.addView(numRow)
        }

        val row1 = makeKeyRow(heightDp = 43)
        for (c in "qwertyuiop") {
            val tv = makeLetterKey(c)
            qwertyLetterViews.add(c to tv)
            row1.addView(tv)
        }
        wrap.addView(row1)

        val row2 = makeKeyRow(heightDp = 43).apply {
            setPadding(dp(15), 0, dp(15), 0)
        }
        for (c in "asdfghjkl") {
            val tv = makeLetterKey(c)
            qwertyLetterViews.add(c to tv)
            row2.addView(tv)
        }
        wrap.addView(row2)

        val row3 = makeKeyRow(heightDp = 43)
        val isEnglish = activeLayout == ImeKeyboardLayout.ENGLISH_QWERTY
        if (isEnglish) {
            val shiftActive = shiftState != ShiftState.OFF
            val shiftLabel = if (shiftState == ShiftState.CAPS_LOCK) "⇪" else "⇧"
            row3.addView(
                makeCustomKey(
                    label = shiftLabel,
                    weight = 1.45f,
                    fillHex = if (shiftActive) activeTheme.keyPrimaryHex else activeTheme.keyFuncHex,
                    rimHex = activeTheme.keyFuncRimHex,
                    textHex = if (shiftActive) activeTheme.accentHex else activeTheme.textPrimaryHex,
                    textSp = 16f,
                    bold = true
                ) {
                    shiftState = when (shiftState) {
                        ShiftState.OFF -> ShiftState.ONE_SHOT
                        ShiftState.ONE_SHOT -> ShiftState.CAPS_LOCK
                        ShiftState.CAPS_LOCK -> ShiftState.OFF
                    }
                    rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
                }
            )
        } else {
            val sepLabel = if (pinyinEngine.isComposing) "分词" else "，"
            row3.addView(makeFuncKey(sepLabel, weight = 1.45f, textSp = 13.5f) {
                if (pinyinEngine.isComposing) {
                    applyDecodeSnapshot(pinyinEngine.appendKey('\'', activeLayout))
                } else {
                    onDigitOrPunctuationPressed("，")
                }
            })
        }

        for (c in "zxcvbnm") {
            val tv = makeLetterKey(c)
            qwertyLetterViews.add(c to tv)
            row3.addView(tv)
        }
        row3.addView(makeRepeatableBackspaceButton(weight = 1.45f))
        wrap.addView(row3)

        // 5-Key Golden Ratio Bottom Bar: [符 14%] [123 14%] [空格 42%] [中/英 14%] [回车 16%]
        val row4 = makeKeyRow(heightDp = 43, bottomMarginDp = 2)
        row4.addView(makeFuncKey("符", weight = 1.4f, textSp = 13.5f) {
            subPanelMode = SubPanelMode.SYMBOLS_PANEL
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
            refreshTopBarState()
        })
        row4.addView(makeFuncKey("123", weight = 1.4f, textSp = 13f) {
            commitRawOrFirstBeforeSwitch()
            subPanelMode = SubPanelMode.NUMERIC_123
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
            refreshTopBarState()
        })

        val spaceLabel = when (activeLayout) {
            ImeKeyboardLayout.ENGLISH_QWERTY -> "English"
            ImeKeyboardLayout.SHUANGPIN_XIAOHE -> "小鹤双拼"
            ImeKeyboardLayout.SHUANGPIN_ZIRANMA -> "自然码"
            else -> "空格"
        }
        row4.addView(
            makeCustomKey(
                label = spaceLabel,
                weight = 4.2f,
                fillHex = activeTheme.keyPrimaryHex,
                rimHex = activeTheme.keyPrimaryRimHex,
                textHex = activeTheme.textSecondaryHex,
                textSp = 12.5f,
                bold = false
            ) {
                onSpacePressed(cfg)
            }
        )

        val langLabel = if (isEnglish) "英/中" else "中/英"
        row4.addView(makeFuncKey(langLabel, weight = 1.4f, textSp = 12.5f) {
            toggleChineseAndEnglish()
        })

        row4.addView(makeEnterActionKey(weight = 1.6f))
        wrap.addView(row4)

        refreshQwertyLetterCase()
        return wrap
    }

    /**
     * Sogou 9-Key T9 Minimalist Deck:
     * - Left rail shows multi-syllable filters AND auto-fills lower rail with punctuation when < 4 syllables
     * - Bottom row uses spacious 5-key golden ratio (`[符 14%] [123 14%] [空格 42%] [中/英 14%] [回车 16%]`)
     */
    private fun buildT9PinyinDeck(cfg: SyncedConfig): View {
        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        val gridArea = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                scaledDp(168)
            ).apply { bottomMargin = dp(5) }
        }

        // Left Rail: Syllable Filter + Auto-Fill Punctuation (eliminates 80% dead empty space!)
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
        val snap = pinyinEngine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN)
        val sylItems = snap.t9SidebarSyllables
        val defaultPuncts = listOf("。", "，", "？", "！", "、", "：")

        if (sylItems.isNotEmpty()) {
            for (syl in sylItems) {
                val isLocked = syl == lockedT9SylUi
                leftCol.addView(TextView(this).apply {
                    text = syl
                    gravity = Gravity.CENTER
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
                    setTypeface(null, if (isLocked) Typeface.BOLD else Typeface.NORMAL)
                    setTextColor(Color.parseColor(if (isLocked) activeTheme.accentHex else activeTheme.textPrimaryHex))
                    background = flatPillBg(if (isLocked) activeTheme.keyPrimaryHex else "#00000000", cornerDp = 5)
                    setPadding(dp(2), dp(8), dp(2), dp(8))
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    ).apply { bottomMargin = dp(2) }
                    setOnClickListener {
                        SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                        lockedT9SylUi = if (lockedT9SylUi == syl) null else syl
                        val nextSnap = if (lockedT9SylUi != null) {
                            pinyinEngine.lockT9SyllableFilter(syl, ImeKeyboardLayout.T9_PINYIN)
                        } else {
                            pinyinEngine.lockT9SyllableFilter("", ImeKeyboardLayout.T9_PINYIN)
                        }
                        applyDecodeSnapshot(nextSnap)
                        rebuildKeyboardDeck(cfg)
                    }
                })
            }
            if (sylItems.size < 4) {
                leftCol.addView(View(this).apply {
                    setBackgroundColor(Color.parseColor(activeTheme.dividerHex))
                    layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1).apply {
                        topMargin = dp(3)
                        bottomMargin = dp(3)
                    }
                })
                for (p in defaultPuncts.take(4 - sylItems.size + 1)) {
                    leftCol.addView(makeLeftRailPunctCell(p))
                }
            }
        } else {
            for (p in defaultPuncts) {
                leftCol.addView(makeLeftRailPunctCell(p))
            }
        }
        leftScroll.addView(leftCol)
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
                rowView.addView(makeT9Cell(keyCh, mainLbl, digitLbl) {
                    if (keyCh == '1') {
                        if (pinyinEngine.isComposing) {
                            applyDecodeSnapshot(pinyinEngine.appendKey('\'', ImeKeyboardLayout.T9_PINYIN))
                        } else {
                            onDigitOrPunctuationPressed("，")
                        }
                    } else {
                        onPinyinCharPressed(keyCh)
                    }
                })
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
        rightCol.addView(makeRepeatableBackspaceButton(weight = 1f, verticalStack = true))
        rightCol.addView(makeVerticalFuncKey(if (cfg.isEn) "Clear" else "重输", bottomGapDp = 5) {
            if (pinyinEngine.isComposing) {
                clearComposingBuffer()
            } else {
                clearEntireFieldWithUndo()
            }
        })
        rightCol.addView(makeVerticalFuncKey(if (cfg.isEn) "26Key" else "26键", bottomGapDp = 0) {
            commitRawOrFirstBeforeSwitch()
            activeLayout = ImeKeyboardLayout.QWERTY_PINYIN
            val updated = SenaNativePrefs.updateImeLayout(this, activeLayout)
            rebuildKeyboardDeck(updated)
        })
        gridArea.addView(rightCol)
        outer.addView(gridArea)

        // 5-Key Golden Ratio Bottom Row: [符 14%] [123 14%] [空格 42%] [中/英 14%] [回车 16%]
        val bottomRow = makeKeyRow(heightDp = 43, bottomMarginDp = 2)
        bottomRow.addView(makeFuncKey("符", weight = 1.4f, textSp = 13.5f) {
            subPanelMode = SubPanelMode.SYMBOLS_PANEL
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
            refreshTopBarState()
        })
        bottomRow.addView(makeFuncKey("123", weight = 1.4f, textSp = 13f) {
            commitRawOrFirstBeforeSwitch()
            subPanelMode = SubPanelMode.NUMERIC_123
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
            refreshTopBarState()
        })
        bottomRow.addView(
            makeCustomKey(
                label = "空格",
                weight = 4.2f,
                fillHex = activeTheme.keyPrimaryHex,
                rimHex = activeTheme.keyPrimaryRimHex,
                textHex = activeTheme.textSecondaryHex,
                textSp = 13f,
                bold = false
            ) {
                onSpacePressed(cfg)
            }
        )
        bottomRow.addView(makeFuncKey("中/英", weight = 1.4f, textSp = 12.5f) {
            toggleChineseAndEnglish()
        })
        bottomRow.addView(makeEnterActionKey(weight = 1.6f))
        outer.addView(bottomRow)

        return outer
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
        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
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
                    "⌫" -> row.addView(makeRepeatableBackspaceButton(weight = 1f))
                    "返回" -> row.addView(makeFuncKey(if (cfg.isEn) "ABC" else "返回", weight = 1f, textSp = 13.5f) {
                        subPanelMode = SubPanelMode.MAIN_KEYBOARD
                        rebuildKeyboardDeck(cfg)
                        refreshTopBarState()
                    })
                    "符" -> row.addView(makeFuncKey("符", weight = 1f, textSp = 13.5f) {
                        subPanelMode = SubPanelMode.SYMBOLS_PANEL
                        rebuildKeyboardDeck(cfg)
                        refreshTopBarState()
                    })
                    "回车" -> row.addView(makeEnterActionKey(weight = 1f))
                    in listOf("0", "1", "2", "3", "4", "5", "6", "7", "8", "9") -> {
                        row.addView(makeWhiteKey(tok, weight = 1.15f, textSp = 18f) {
                            commitDirectText(tok)
                        })
                    }
                    else -> {
                        row.addView(makeFuncKey(tok, weight = 0.95f, textSp = 15f) {
                            commitDirectText(tok)
                        })
                    }
                }
            }
            outer.addView(row)
        }
        return outer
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
                    row.addView(makeWhiteKey(tok, weight = 1f, textSp = 13.5f) {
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
        bottom.addView(makeFuncKey(if (cfg.isEn) "Back" else "返回", weight = 1.3f, textSp = 13.5f) {
            subPanelMode = SubPanelMode.MAIN_KEYBOARD
            rebuildKeyboardDeck(cfg)
            refreshTopBarState()
        })
        bottom.addView(makeFuncKey("123", weight = 1.1f, textSp = 13f) {
            subPanelMode = SubPanelMode.NUMERIC_123
            rebuildKeyboardDeck(cfg)
            refreshTopBarState()
        })
        bottom.addView(
            makeCustomKey(
                "空格",
                weight = 3.6f,
                fillHex = activeTheme.keyPrimaryHex,
                rimHex = activeTheme.keyPrimaryRimHex,
                textHex = activeTheme.textSecondaryHex,
                textSp = 13f,
                bold = false
            ) {
                commitDirectText(" ")
            }
        )
        bottom.addView(makeRepeatableBackspaceButton(weight = 1.3f))
        outer.addView(bottom)
        return outer
    }

    /**
     * Adaptive Multi-Column Candidate Grid (up to 160 candidates: 1-2 char words take 1 slot,
     * 3-4 char words take 2 slots, 5+ char phrases take full row).
     */
    private fun buildExpandedCandidateGridDeck(cfg: SyncedConfig): View {
        val snap = pinyinEngine.decodeCurrent(activeLayout)
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                scaledDp(216)
            )
        }

        val scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = true
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 4f)
        }
        val grid = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        val cands = snap.candidates
        val candFontSp = if (largeCandidateFont) 17.5f else 15.5f
        val candItems = mutableListOf<Pair<Int, TextView>>()

        var curRow = makeKeyRow(heightDp = 42, bottomMarginDp = 4, scaleRow = false)
        var usedSlots = 0
        cands.forEachIndexed { candIdx, item ->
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
        attachCandidateDragGestures(
            scrollContainer = scroll,
            candidateViews = candItems,
            isVerticalGrid = true,
            onCommitCandidate = { candIdx ->
                subPanelMode = SubPanelMode.MAIN_KEYBOARD
                expandArrowBtn?.setState(SenaTopArrowView.IconMode.CANDIDATE_CHEVRON, expanded = false, animate = true)
                selectCandidateAtIndex(candIdx)
                rebuildKeyboardDeck(cfg)
            }
        )
        body.addView(scroll)

        val rightCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(dp(64), ViewGroup.LayoutParams.MATCH_PARENT).apply {
                marginStart = dp(4)
                marginEnd = dp(2)
            }
        }
        rightCol.addView(makeVerticalFuncKey(if (cfg.isEn) "Fold" else "收起", bottomGapDp = 5) {
            subPanelMode = SubPanelMode.MAIN_KEYBOARD
            expandArrowBtn?.setState(SenaTopArrowView.IconMode.CANDIDATE_CHEVRON, expanded = false, animate = true)
            rebuildKeyboardDeck(cfg)
        })
        rightCol.addView(makeRepeatableBackspaceButton(weight = 1f, verticalStack = true))
        rightCol.addView(makeVerticalFuncKey(if (cfg.isEn) "Clear" else "重输", bottomGapDp = 0) {
            subPanelMode = SubPanelMode.MAIN_KEYBOARD
            expandArrowBtn?.setState(SenaTopArrowView.IconMode.CANDIDATE_CHEVRON, expanded = false, animate = true)
            clearComposingBuffer()
            rebuildKeyboardDeck(cfg)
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
                rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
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
                rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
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
        rebuildKeyboardDeck(cfg)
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

        // Dual-Mode Segmented Pill: [👤 面向人 | ✦ 面向AI]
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
                rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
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
                rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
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
                rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
                refreshTopBarState()
            }
        })
        outer.addView(btnRow)
        return outer
    }

    // =========================================================================
    // Keystroke, Composing & Bigram Association Dispatch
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

    private fun toggleChineseAndEnglish() {
        commitRawOrFirstBeforeSwitch()
        clearAssociations()
        val curCfg = SenaNativePrefs.loadConfig(this)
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
                refreshQwertyLetterCase()
            }
            applyDecodeSnapshot(pinyinEngine.appendKey(outChar, activeLayout))
            return
        }

        onPinyinCharPressed(baseLowerChar)
    }

    private fun onPinyinCharPressed(ch: Char) {
        notifyCompanionKeystroke()
        lastDirectSpaceMs = 0L
        activeAssociations = emptyList()
        lockedT9SylUi = null
        val wasComposing = pinyinEngine.isComposing
        val snap = pinyinEngine.appendKey(ch, activeLayout)
        applyDecodeSnapshot(snap)
        if (subPanelMode == SubPanelMode.MAIN_KEYBOARD &&
            (activeLayout == ImeKeyboardLayout.T9_PINYIN || !wasComposing)
        ) {
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
        }
    }

    private fun onDigitOrPunctuationPressed(token: String) {
        notifyCompanionKeystroke()
        lastDirectSpaceMs = 0L
        clearAssociations()
        if (pinyinEngine.isComposing) {
            val (committed, _) = pinyinEngine.chooseCandidate(0, activeLayout)
            pinyinEngine.clear()
            lockedT9SylUi = null
            val ic = currentInputConnection
            ic?.beginBatchEdit()
            ic?.commitText(committed + token, 1)
            ic?.endBatchEdit()
            applyDecodeSnapshot(pinyinEngine.decodeCurrent(activeLayout))
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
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
            val before = ic.getTextBeforeCursor(2, 0)?.toString().orEmpty()
            if (before.length == 2 && before[1] == ' ' && !before[0].isWhitespace()) {
                val period = if (activeLayout == ImeKeyboardLayout.ENGLISH_QWERTY) ". " else "。"
                ic.beginBatchEdit()
                ic.deleteSurroundingText(1, 0)
                ic.commitText(period, 1)
                ic.endBatchEdit()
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
            if (activeLayout == ImeKeyboardLayout.T9_PINYIN) {
                selectCandidateAtIndex(0)
                return
            }
            val raw = pinyinEngine.currentRawBuffer().replace("'", "")
            pinyinEngine.clear()
            lockedT9SylUi = null
            ic.commitText(raw, 1)
            applyDecodeSnapshot(pinyinEngine.decodeCurrent(activeLayout))
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
            return
        }
        if (!sendDefaultEditorAction(true)) {
            ic.commitText("\n", 1)
        }
    }

    private fun handleBackspaceTap() {
        SenaHapticEngine.onKeystroke(this, rootContainer)
        notifyCompanionKeystroke(isBackspace = true)
        lastDirectSpaceMs = 0L
        if (pinyinEngine.isComposing) {
            lockedT9SylUi = null
            pinyinEngine.backspace(activeLayout)
            val snap = pinyinEngine.decodeCurrent(activeLayout)
            applyDecodeSnapshot(snap)
            if (subPanelMode == SubPanelMode.CANDIDATE_GRID && snap.rawBuffer.isEmpty()) {
                subPanelMode = SubPanelMode.MAIN_KEYBOARD
                expandArrowBtn?.setState(SenaTopArrowView.IconMode.CANDIDATE_CHEVRON, expanded = false, animate = false)
            }
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
            return
        }
        clearAssociations()
        pinyinEngine.onImmediateBackspaceAfterCommit()
        val ic = currentInputConnection ?: return
        val selected = ic.getSelectedText(0)
        if (!selected.isNullOrEmpty()) {
            ic.commitText("", 1)
        } else {
            ic.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL))
            ic.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DEL))
        }
    }

    private fun selectCandidateAtIndex(index: Int) {
        val ic = currentInputConnection ?: return
        lockedT9SylUi = null
        val (committed, remainingSnap) = pinyinEngine.chooseCandidate(index, activeLayout)
        if (remainingSnap.rawBuffer.isEmpty()) {
            val isEnMode = activeLayout == ImeKeyboardLayout.ENGLISH_QWERTY
            val suffix = if (isEnMode) " " else ""
            ic.commitText(committed + suffix, 1)
            activeAssociations = if (!isEnMode) {
                pinyinEngine.predictNextWords(committed, limit = 12)
            } else {
                emptyList()
            }
        } else {
            activeAssociations = emptyList()
            ic.beginBatchEdit()
            ic.commitText(committed, 1)
            ic.setComposingText(remainingSnap.displayComposing, 1)
            ic.endBatchEdit()
        }
        applyDecodeSnapshot(remainingSnap, skipIcComposingUpdate = remainingSnap.rawBuffer.isNotEmpty())
        if (subPanelMode == SubPanelMode.MAIN_KEYBOARD) {
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
        }
    }

    private fun clearAssociations() {
        if (activeAssociations.isEmpty()) return
        activeAssociations = emptyList()
        if (!pinyinEngine.isComposing) {
            syncTopBarModeVisibility()
        }
    }

    private fun applyCompanionBarSize(isComposing: Boolean, isAssoc: Boolean) {
        val bar = topBarRowView
        val stage = roamingStageFrame ?: return
        val avatar = peekingAvatar ?: return
        when {
            isComposing -> {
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
            isAssoc -> {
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
            else -> {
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
        val candFontSp = if (largeCandidateFont) 18.5f else 16.5f
        if (!pinyinEngine.isComposing && activeAssociations.isEmpty()) {
            composingSyllableTv?.visibility = View.GONE
            composingRightWrap?.visibility = View.GONE
            roleTriggerWrap?.visibility = View.VISIBLE
            idleRightWrap?.visibility = View.VISIBLE
            candidateRow?.removeAllViews()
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

            val row = candidateRow ?: return
            val candScroll = candidateScrollView ?: return
            row.removeAllViews()
            candScroll.scrollTo(0, 0)
            val assocViews = mutableListOf<Pair<Int, TextView>>()
            activeAssociations.forEachIndexed { idx, assoc ->
                val tv = TextView(this).apply {
                    text = assoc
                    gravity = Gravity.CENTER
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, candFontSp)
                    setTypeface(null, if (idx == 0) Typeface.BOLD else Typeface.NORMAL)
                    setTextColor(Color.parseColor(if (idx == 0) activeTheme.accentHex else activeTheme.textPrimaryHex))
                    setPadding(dp(10), dp(4), dp(10), dp(4))
                }
                assocViews.add(idx to tv)
                row.addView(tv)
            }
            attachCandidateDragGestures(
                scrollContainer = candScroll,
                candidateViews = assocViews,
                isVerticalGrid = false,
                onCommitCandidate = { idx ->
                    val chosen = activeAssociations.getOrNull(idx) ?: return@attachCandidateDragGestures
                    currentInputConnection?.commitText(chosen, 1)
                    pinyinEngine.recordUserSelection(chosen)
                    activeAssociations = pinyinEngine.predictNextWords(chosen, limit = 12)
                    syncTopBarModeVisibility()
                }
            )
        }
    }

    private fun applyDecodeSnapshot(snap: DecodeSnapshot, skipIcComposingUpdate: Boolean = false) {
        val ic = currentInputConnection
        if (snap.rawBuffer.isEmpty()) {
            if (!skipIcComposingUpdate) {
                ic?.finishComposingText()
            }
            syncTopBarModeVisibility()
            return
        }

        activeAssociations = emptyList()
        if (!skipIcComposingUpdate) {
            ic?.setComposingText(snap.displayComposing, 1)
        }
        composingSyllableTv?.apply {
            text = snap.displayComposing
            visibility = View.VISIBLE
        }
        roleTriggerWrap?.visibility = View.GONE
        idleRightWrap?.visibility = View.GONE
        composingRightWrap?.visibility = View.VISIBLE
        expandArrowBtn?.setState(
            SenaTopArrowView.IconMode.CANDIDATE_CHEVRON,
            expanded = subPanelMode == SubPanelMode.CANDIDATE_GRID,
            animate = false
        )
        applyCompanionBarSize(isComposing = true, isAssoc = false)

        val row = candidateRow ?: return
        val candScroll = candidateScrollView ?: return
        row.removeAllViews()
        candScroll.scrollTo(0, 0)
        val candFontSp = if (largeCandidateFont) 18.5f else 16.5f
        val candViews = mutableListOf<Pair<Int, TextView>>()

        snap.candidates.take(30).forEachIndexed { idx, cand ->
            val isPrimary = idx == 0
            val tv = TextView(this).apply {
                text = cand.text
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, candFontSp)
                setTypeface(null, if (isPrimary) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(Color.parseColor(if (isPrimary) activeTheme.accentHex else activeTheme.textPrimaryHex))
                setPadding(dp(10), dp(3), dp(10), dp(3))
            }
            candViews.add(idx to tv)
            row.addView(tv)
        }
        attachCandidateDragGestures(
            scrollContainer = candScroll,
            candidateViews = candViews,
            isVerticalGrid = false,
            onCommitCandidate = { idx ->
                selectCandidateAtIndex(idx)
            }
        )
    }

    private fun clearComposingBuffer() {
        roamingController.triggerCorrectionReaction(System.currentTimeMillis())
        pinyinEngine.clear()
        lockedT9SylUi = null
        activeAssociations = emptyList()
        currentInputConnection?.commitText("", 1)
        applyDecodeSnapshot(pinyinEngine.decodeCurrent(activeLayout))
        rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
    }

    private fun commitRawOrFirstBeforeSwitch() {
        if (!pinyinEngine.isComposing) return
        val ic = currentInputConnection
        val (firstText, _) = pinyinEngine.chooseCandidate(0, activeLayout)
        pinyinEngine.clear()
        lockedT9SylUi = null
        activeAssociations = emptyList()
        ic?.commitText(firstText, 1)
        applyDecodeSnapshot(pinyinEngine.decodeCurrent(activeLayout), skipIcComposingUpdate = true)
    }

    private fun commitDirectText(text: String) {
        notifyCompanionKeystroke()
        currentInputConnection?.commitText(text, 1)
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

        pinyinEngine.clear()
        lockedT9SylUi = null
        activeAssociations = emptyList()
        lastDirectSpaceMs = 0L

        icController.onStartEditorSession(info)
        currentImeActionLabel = resolveImeActionLabel(info, cfg.isEn)

        val enterState = clingController.onWindowShown(
            packageName = currentHostPackage,
            nowMs = System.currentTimeMillis(),
        )
        peekingAvatar?.applySkinAndState(cfg.skin, enterState)

        subPanelMode = SubPanelMode.MAIN_KEYBOARD
        expandArrowBtn?.setState(SenaTopArrowView.IconMode.CANDIDATE_CHEVRON, expanded = false, animate = false)
        inlineHintTv?.text = ""
        inlineHintTv?.visibility = View.GONE
        rebuildKeyboardDeck(cfg)
        applyDecodeSnapshot(pinyinEngine.decodeCurrent(activeLayout), skipIcComposingUpdate = true)
        refreshTopBarState()
        ensureRoamingLoopState()

        mainHandler.removeCallbacks(idleWatchdogRunnable)
        mainHandler.postDelayed(idleWatchdogRunnable, 500L)
    }

    override fun onFinishInputView(finishingInput: Boolean) {
        mainHandler.removeCallbacks(idleWatchdogRunnable)
        mainHandler.removeCallbacks(backspaceRepeatRunnable)
        mainHandler.removeCallbacks(roamingStageRunnable)
        dismissFloatingPopups()
        pinyinEngine.clear()
        lockedT9SylUi = null
        activeAssociations = emptyList()
        icController.onFinishEditorSession()
        val hidden = clingController.onWindowHidden(System.currentTimeMillis())
        peekingAvatar?.applyWallClingState(hidden)
        super.onFinishInputView(finishingInput)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        commitRawOrFirstBeforeSwitch()
        dismissFloatingPopups()
        super.onConfigurationChanged(newConfig)
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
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

    private fun showInlineHint(msg: String, autoClearMs: Long = 0L) {
        mainHandler.removeCallbacks(clearTransientHintRunnable)
        inlineHintTv?.apply {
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
                                if (modeForRun == AudienceMode.HUMAN) {
                                    if (isEn) "Polished" else "已润色"
                                } else {
                                    if (isEn) "Replaced" else "已替换"
                                }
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
                        rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
                    }
                }
                refreshTopBarState()
            }
        }
    }

    private fun performUndoInPlace() {
        val ok = icController.performLosslessUndo(currentInputConnection)
        mainHandler.removeCallbacks(clearUndoUiRunnable)
        val isEn = SenaNativePrefs.loadConfig(this).isEn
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
    // Skin-Aware Styling & Keycap Factories
    // =========================================================================

    private fun refreshTopBarState() {
        val cfg = SenaNativePrefs.loadConfig(this)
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

        roleTriggerTv?.apply {
            text = roleShort
            val roleOpen = subPanelMode == SubPanelMode.ROLE_PANEL
            setTextColor(Color.parseColor(if (roleOpen) activeTheme.accentHex else activeTheme.textPrimaryHex))
            setTypeface(null, if (roleOpen) Typeface.BOLD else Typeface.NORMAL)
            background = flatPillBg(
                if (roleOpen) activeTheme.accentSoftHex else activeTheme.keyFuncHex,
                cornerDp = 999
            )
        }

        val canUndo = icController.canUndoNow()
        undoBtn?.apply {
            text = if (isEn) "Undo" else "撤回"
            visibility = if (canUndo && !isOptimizingNow) View.VISIBLE else View.GONE
        }

        val locked = icController.isProtectedField || !SenaNativePrefs.isUserUnlocked(this)
        optimizeBtn?.apply {
            isEnabled = !locked
            alpha = if (locked) 0.42f else 1.0f
            when {
                isOptimizingNow -> {
                    text = if (isEn) "Cancel" else "取消"
                    setTextColor(Color.WHITE)
                    background = flatPillBg("#DC2626", cornerDp = 999)
                }
                isHuman -> {
                    text = if (isEn) "✨ Polish" else "✨ 润色"
                    setTextColor(Color.parseColor(activeTheme.accentHex))
                    background = GradientDrawable().apply {
                        setColor(Color.parseColor(activeTheme.accentSoftHex))
                        cornerRadius = dp(999).toFloat()
                        setStroke(dp(1).coerceAtLeast(1), Color.parseColor(activeTheme.accentHex))
                    }
                }
                else -> {
                    text = if (isEn) "AI Rewrite" else "AI帮写"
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
        for ((ch, tv) in qwertyLetterViews) {
            tv.text = if (upper) ch.uppercaseChar().toString() else ch.toString()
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

    private fun makeLetterKey(baseLower: Char): TextView =
        TextView(this).apply {
            text = baseLower.toString()
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            setTypeface(null, Typeface.NORMAL)
            setTextColor(Color.parseColor(activeTheme.textPrimaryHex))
            background = sogouKeyBg(activeTheme.keyPrimaryHex, activeTheme.keyPrimaryRimHex, cornerDp = 6)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                marginStart = dp(2)
                marginEnd = dp(2)
            }
            setOnTouchListener { v, ev ->
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        v.alpha = 0.76f
                        SenaHapticEngine.onKeystroke(this@SenaCompanionImeService, v)
                        onLetterKeyPressed(baseLower)
                        true
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        v.alpha = 1.0f
                        true
                    }
                    else -> false
                }
            }
        }

    private fun makeWhiteKey(label: String, weight: Float, textSp: Float = 15f, onTap: () -> Unit): TextView =
        makeCustomKey(
            label,
            weight,
            activeTheme.keyPrimaryHex,
            activeTheme.keyPrimaryRimHex,
            activeTheme.textPrimaryHex,
            textSp,
            bold = false,
            onTap = onTap
        )

    private fun makeFuncKey(label: String, weight: Float, textSp: Float = 13.5f, onTap: () -> Unit): TextView =
        makeCustomKey(
            label,
            weight,
            activeTheme.keyFuncHex,
            activeTheme.keyFuncRimHex,
            activeTheme.textPrimaryHex,
            textSp,
            bold = false,
            onTap = onTap
        )

    private fun makeEnterActionKey(weight: Float): TextView {
        val label = if (pinyinEngine.isComposing) "确认" else currentImeActionLabel
        return makeCustomKey(
            label = label,
            weight = weight,
            fillHex = activeTheme.accentHex,
            rimHex = activeTheme.accentRimHex,
            textHex = "#FFFFFF",
            textSp = 13.5f,
            bold = true
        ) {
            onEnterPressed()
        }
    }

    private fun makeCustomKey(
        label: String,
        weight: Float,
        fillHex: String,
        rimHex: String,
        textHex: String,
        textSp: Float,
        bold: Boolean,
        onTap: () -> Unit,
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
            setOnTouchListener { v, ev ->
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        v.alpha = 0.76f
                        SenaHapticEngine.onKeystroke(this@SenaCompanionImeService, v)
                        onTap()
                        true
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        v.alpha = 1.0f
                        true
                    }
                    else -> false
                }
            }
        }

    private fun makeRepeatableBackspaceButton(weight: Float, verticalStack: Boolean = false): TextView =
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
            setOnTouchListener { v, ev ->
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        v.alpha = 0.75f
                        handleBackspaceTap()
                        mainHandler.removeCallbacks(backspaceRepeatRunnable)
                        mainHandler.postDelayed(backspaceRepeatRunnable, 350L)
                        true
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        v.alpha = 1.0f
                        mainHandler.removeCallbacks(backspaceRepeatRunnable)
                        true
                    }
                    else -> false
                }
            }
        }

    private fun makeT9Cell(keyChar: Char, letters: String, digit: String, onTap: () -> Unit): LinearLayout =
        LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = sogouKeyBg(activeTheme.keyPrimaryHex, activeTheme.keyPrimaryRimHex, cornerDp = 6)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                marginStart = dp(2)
                marginEnd = dp(2)
            }
            addView(TextView(this@SenaCompanionImeService).apply {
                text = letters
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15.5f)
                setTypeface(null, Typeface.BOLD)
                setTextColor(Color.parseColor(activeTheme.textPrimaryHex))
            })
            addView(TextView(this@SenaCompanionImeService).apply {
                text = digit
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
                setTextColor(Color.parseColor(activeTheme.textSecondaryHex))
            })

            var downRawX = 0f
            var downRawY = 0f
            var popupShown = false
            var committedByPointerDown = false
            var activeSpec: T9LongPressMenuSpec? = null
            var selectedIdx: Int? = null
            val optionCells = mutableListOf<TextView>()
            val cellWidthPx = dp(40).toFloat()
            val cancelThresholdPx = dp(T9LongPressMenuSpec.CANCEL_SLIDE_DOWN_DP.toInt()).toFloat()

            fun refreshPopupSelection(newIdx: Int?) {
                selectedIdx = newIdx
                optionCells.forEachIndexed { idx, cell ->
                    val isSel = newIdx == idx
                    cell.setTextColor(Color.parseColor(if (isSel) "#FFFFFF" else activeTheme.textPrimaryHex))
                    cell.setTypeface(null, if (isSel) Typeface.BOLD else Typeface.NORMAL)
                    cell.background = if (isSel) flatPillBg(activeTheme.accentHex, cornerDp = 8) else null
                }
            }

            val longPressTask = Runnable {
                val anchor = rootContainer ?: return@Runnable
                if (!anchor.isAttachedToWindow || anchor.windowVisibility != View.VISIBLE) return@Runnable
                val spec = T9LongPressMenuSpec.forKey(keyChar, pinyinEngine.isComposing) ?: return@Runnable
                activeSpec = spec
                popupShown = true
                parent?.requestDisallowInterceptTouchEvent(true)
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)

                optionCells.clear()
                val rowContainer = LinearLayout(this@SenaCompanionImeService).apply {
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
                for (opt in spec.options) {
                    val cellTv = TextView(this@SenaCompanionImeService).apply {
                        text = opt
                        gravity = Gravity.CENTER
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
                        layoutParams = LinearLayout.LayoutParams(dp(40), dp(42)).apply {
                            marginStart = dp(2)
                            marginEnd = dp(2)
                        }
                    }
                    optionCells.add(cellTv)
                    rowContainer.addView(cellTv)
                }
                refreshPopupSelection(spec.defaultIndex)

                rowContainer.measure(
                    View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
                    View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
                )
                val popW = rowContainer.measuredWidth
                val popH = rowContainer.measuredHeight
                val keyLoc = IntArray(2)
                getLocationInWindow(keyLoc)
                val screenW = resources.displayMetrics.widthPixels
                val desiredX = (keyLoc[0] + width / 2 - popW / 2).coerceIn(dp(6), (screenW - popW - dp(6)).coerceAtLeast(dp(6)))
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

            setOnTouchListener { v, ev ->
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        v.alpha = 0.76f
                        downRawX = ev.rawX
                        downRawY = ev.rawY
                        popupShown = false
                        committedByPointerDown = false
                        activeSpec = null
                        selectedIdx = null
                        mainHandler.removeCallbacks(longPressTask)
                        mainHandler.postDelayed(longPressTask, T9LongPressMenuSpec.LONG_PRESS_DELAY_MS)
                        true
                    }
                    MotionEvent.ACTION_POINTER_DOWN -> {
                        if (!popupShown && !committedByPointerDown) {
                            mainHandler.removeCallbacks(longPressTask)
                            committedByPointerDown = true
                            v.alpha = 1.0f
                            SenaHapticEngine.onKeystroke(this@SenaCompanionImeService, v)
                            onTap()
                        }
                        false
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val spec = activeSpec
                        if (popupShown && spec != null) {
                            val nextIdx = T9LongPressMenuSpec.resolveSelectedIndex(
                                optionCount = spec.options.size,
                                defaultIndex = spec.defaultIndex,
                                deltaXPx = ev.rawX - downRawX,
                                deltaYPx = ev.rawY - downRawY,
                                cellWidthPx = cellWidthPx,
                                cancelThresholdPx = cancelThresholdPx
                            )
                            if (nextIdx != selectedIdx) {
                                refreshPopupSelection(nextIdx)
                                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, v)
                            }
                        }
                        true
                    }
                    MotionEvent.ACTION_UP -> {
                        v.alpha = 1.0f
                        mainHandler.removeCallbacks(longPressTask)
                        if (!committedByPointerDown) {
                            val spec = activeSpec
                            if (popupShown && spec != null) {
                                val chosenIdx = selectedIdx
                                runCatching { t9QuickPopup?.dismiss() }
                                t9QuickPopup = null
                                if (chosenIdx != null && chosenIdx in spec.options.indices) {
                                    val chosen = spec.options[chosenIdx]
                                    SenaHapticEngine.onKeystroke(this@SenaCompanionImeService, v)
                                    if (pinyinEngine.isComposing) {
                                        onDigitOrPunctuationPressed(chosen)
                                    } else {
                                        commitDirectText(chosen)
                                    }
                                }
                            } else {
                                SenaHapticEngine.onKeystroke(this@SenaCompanionImeService, v)
                                onTap()
                            }
                        }
                        popupShown = false
                        activeSpec = null
                        selectedIdx = null
                        true
                    }
                    MotionEvent.ACTION_CANCEL -> {
                        v.alpha = 1.0f
                        mainHandler.removeCallbacks(longPressTask)
                        runCatching { t9QuickPopup?.dismiss() }
                        t9QuickPopup = null
                        popupShown = false
                        activeSpec = null
                        selectedIdx = null
                        true
                    }
                    else -> false
                }
            }
        }

    private fun attachCandidateDragGestures(
        scrollContainer: ViewGroup,
        candidateViews: List<Pair<Int, TextView>>,
        isVerticalGrid: Boolean,
        onCommitCandidate: (Int) -> Unit,
    ) {
        if (candidateViews.isEmpty()) return

        val touchSlopPx = dp(8).toFloat()
        val downSwipePx = dp(14).toFloat()
        val edgeScrollBandPx = dp(32).toFloat()
        val cancelMarginPx = dp(28).toFloat()

        var activeHoveredIdx: Int? = null
        var autoScrollDir = 0

        val autoScrollRunnable = object : Runnable {
            override fun run() {
                if (isVerticalGrid && autoScrollDir != 0) {
                    (scrollContainer as? ScrollView)?.scrollBy(0, autoScrollDir * dp(10))
                    mainHandler.postDelayed(this, 32L)
                }
            }
        }

        fun updateCandidateHighlight(targetIdx: Int?) {
            if (activeHoveredIdx == targetIdx) return
            activeHoveredIdx = targetIdx
            for ((idx, candTv) in candidateViews) {
                val isHover = idx == targetIdx
                if (isVerticalGrid) {
                    candTv.background = if (isHover) {
                        flatPillBg(activeTheme.accentSoftHex, cornerDp = 6)
                    } else {
                        sogouKeyBg(activeTheme.keyPrimaryHex, activeTheme.keyPrimaryRimHex, cornerDp = 6)
                    }
                    candTv.setTextColor(Color.parseColor(if (isHover || idx == 0) activeTheme.accentHex else activeTheme.textPrimaryHex))
                    candTv.setTypeface(null, if (isHover || idx == 0) Typeface.BOLD else Typeface.NORMAL)
                } else {
                    candTv.background = if (isHover) flatPillBg(activeTheme.accentSoftHex, cornerDp = 8) else null
                    candTv.setTextColor(Color.parseColor(if (isHover || idx == 0) activeTheme.accentHex else activeTheme.textPrimaryHex))
                    candTv.setTypeface(null, if (isHover || idx == 0) Typeface.BOLD else Typeface.NORMAL)
                }
            }
        }

        fun showOrMovePreview(text: String, rawX: Float, rawY: Float) {
            val anchor = rootContainer ?: return
            if (!anchor.isAttachedToWindow || anchor.windowVisibility != View.VISIBLE) return
            val previewTv = candPreviewTv ?: TextView(this).apply {
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 24f)
                setTypeface(null, Typeface.BOLD)
                setPadding(dp(16), dp(8), dp(16), dp(8))
                background = GradientDrawable().apply {
                    setColor(Color.parseColor(activeTheme.keyPrimaryHex))
                    cornerRadius = dp(12).toFloat()
                    setStroke(dp(1).coerceAtLeast(2), Color.parseColor(activeTheme.accentHex))
                }
                elevation = dp(8).toFloat()
            }.also { candPreviewTv = it }

            previewTv.text = text
            previewTv.setTextColor(Color.parseColor(activeTheme.accentHex))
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
            var downTimeMs = 0L
            var isRoamingDrag = false
            var swipeExpanded = false

            val longPressTask = Runnable {
                isRoamingDrag = true
                scrollContainer.requestDisallowInterceptTouchEvent(true)
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, tv)
                updateCandidateHighlight(candIdx)
                showOrMovePreview(tv.text.toString(), downRawX, downRawY)
            }

            tv.setOnTouchListener { v, ev ->
                when (ev.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        downRawX = ev.rawX
                        downRawY = ev.rawY
                        downTimeMs = SystemClock.uptimeMillis()
                        isRoamingDrag = false
                        swipeExpanded = false
                        autoScrollDir = 0
                        v.alpha = 0.76f
                        mainHandler.removeCallbacks(longPressTask)
                        mainHandler.postDelayed(longPressTask, 320L)
                        true
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val dx = ev.rawX - downRawX
                        val dy = ev.rawY - downRawY
                        if (!isRoamingDrag) {
                            if (hypot(dx, dy) > touchSlopPx) {
                                mainHandler.removeCallbacks(longPressTask)
                                v.alpha = 1.0f
                                if (!isVerticalGrid && !swipeExpanded && pinyinEngine.isComposing &&
                                    dy > downSwipePx && abs(dy) > 1.5f * abs(dx)
                                ) {
                                    swipeExpanded = true
                                    subPanelMode = SubPanelMode.CANDIDATE_GRID
                                    expandArrowBtn?.setState(
                                        SenaTopArrowView.IconMode.CANDIDATE_CHEVRON,
                                        expanded = true,
                                        animate = true
                                    )
                                    rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
                                }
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
                                showOrMovePreview(hit.second.text.toString(), ev.rawX, ev.rawY)
                            }
                            if (isVerticalGrid) {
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
                        }
                        true
                    }
                    MotionEvent.ACTION_UP -> {
                        v.alpha = 1.0f
                        mainHandler.removeCallbacks(longPressTask)
                        mainHandler.removeCallbacks(autoScrollRunnable)
                        autoScrollDir = 0
                        if (isRoamingDrag) {
                            val chosen = activeHoveredIdx
                            runCatching { candPreviewPopup?.dismiss() }
                            updateCandidateHighlight(null)
                            if (chosen != null) {
                                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, v)
                                onCommitCandidate(chosen)
                            }
                        } else if (!swipeExpanded &&
                            hypot(ev.rawX - downRawX, ev.rawY - downRawY) <= touchSlopPx &&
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
                        mainHandler.removeCallbacks(autoScrollRunnable)
                        autoScrollDir = 0
                        runCatching { candPreviewPopup?.dismiss() }
                        updateCandidateHighlight(null)
                        isRoamingDrag = false
                        true
                    }
                    else -> false
                }
            }
        }
    }

    private fun dismissFloatingPopups() {
        runCatching { t9QuickPopup?.dismiss() }
        t9QuickPopup = null
        runCatching { candPreviewPopup?.dismiss() }
        candPreviewPopup = null
        candPreviewTv = null
    }

    private fun makeVerticalFuncKey(label: String, bottomGapDp: Int, onTap: () -> Unit): TextView =
        TextView(this).apply {
            text = label
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setTextColor(Color.parseColor(activeTheme.textPrimaryHex))
            background = sogouKeyBg(activeTheme.keyFuncHex, activeTheme.keyFuncRimHex, cornerDp = 6)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f).apply {
                if (bottomGapDp > 0) bottomMargin = dp(bottomGapDp)
            }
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

    override fun onDestroy() {
        activeCancel?.set(true)
        mainHandler.removeCallbacksAndMessages(null)
        dismissFloatingPopups()
        peekingAvatar?.releaseMemoryOnTrim()
        worker.shutdownNow()
        super.onDestroy()
    }
}
