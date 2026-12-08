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
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.sena.promptpet.core.ImeKeyboardLayout
import com.sena.promptpet.core.PromptCompilerEngine
import com.sena.promptpet.core.PromptHistoryStore
import com.sena.promptpet.core.SenaHapticEngine
import com.sena.promptpet.core.SenaNativePrefs
import com.sena.promptpet.core.SyncedConfig
import com.sena.promptpet.ui.PeekingSenaView
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Sogou-Inspired Minimalist Sena Input Method (`SenaCompanionImeService`).
 *
 * Visual & Structural Discipline:
 * - Zero stacked multi-row toolbars: ONLY ONE clean `44dp` Sogou Top Bar above the 4 keycap rows.
 * - Composing Pinyin syllable strip (`18dp`) is completely hidden (`GONE`) when idle.
 * - Borderless `#FFFFFF` / `#DCE0E8` keycaps on `#ECEEF2` silver-gray chassis with a crisp `1dp`
 *   bottom shadow rim (`LayerDrawable`) and zero outline noise.
 * - Left Sena wall-cling companion (`36dp`) serves as the Sogou-style Toolbox button (`2x4` grid),
 *   paired with a quiet single Role selector (`智能匹配 ▾`), primary `#1677FF` `AI帮写` pill,
 *   8-second lossless `撤回`, and right-edge `⌄` collapse/expand chevron.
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

    private val pinyinEngine = SenaPinyinImeEngine()
    private val icController = SafeInputConnectionController()
    private val clingController = SenaWallClingController()

    private var activeLayout: ImeKeyboardLayout = ImeKeyboardLayout.QWERTY_PINYIN
    private var subPanelMode: SubPanelMode = SubPanelMode.MAIN_KEYBOARD
    private var shiftState: ShiftState = ShiftState.OFF
    private var symbolTabIndex: Int = 0
    private var selectedRoleId: String = "auto"
    private var lockedT9SylUi: String? = null
    private var isOptimizingNow: Boolean = false
    private var currentImeActionLabel: String = "回车"

    private var rootContainer: LinearLayout? = null
    private var composingSyllableTv: TextView? = null
    private var idleTopWrap: LinearLayout? = null
    private var composingTopWrap: LinearLayout? = null
    private var peekingAvatar: PeekingSenaView? = null
    private var roleTriggerTv: TextView? = null
    private var inlineHintTv: TextView? = null
    private var undoBtn: TextView? = null
    private var optimizeBtn: TextView? = null
    private var collapseChevronTv: TextView? = null
    private var candidateRow: LinearLayout? = null
    private var expandCandChevronTv: TextView? = null
    private var deckHostFrame: FrameLayout? = null
    private val qwertyLetterViews = mutableListOf<Pair<Char, TextView>>()

    private val clearTransientHintRunnable = Runnable {
        if (!isOptimizingNow && !icController.canUndoNow()) {
            inlineHintTv?.text = ""
        }
    }

    private val clearUndoUiRunnable = Runnable {
        icController.clearUndoVault()
        if (!isOptimizingNow) {
            inlineHintTv?.text = ""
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
                suggestFeatureEnabled = cfg.idleSuggestEnabled,
                containsSecret = hasSecret,
            )
            if (next != prev) {
                peekingAvatar?.applyWallClingState(next)
                if (next == WallClingState.CLING_SUGGEST_READY && !isOptimizingNow) {
                    showInlineHint(
                        if (cfg.isEn) "Tap AI Rewrite to polish" else "点右侧「AI帮写」原地优化",
                        autoClearMs = 4500L
                    )
                }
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

    private fun dp(v: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            v.toFloat(),
            resources.displayMetrics
        ).toInt()

    override fun onCreateInputView(): View {
        val cfg = SenaNativePrefs.loadConfig(this)
        activeLayout = ImeKeyboardLayout.fromWire(cfg.imeLayout)
        selectedRoleId = SenaNativePrefs.getSelectedQuickRole(this)
        subPanelMode = SubPanelMode.MAIN_KEYBOARD

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#ECEEF2"))
            setPadding(0, 0, 0, dp(4))
        }
        rootContainer = root

        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val navBottom = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
            v.setPadding(0, 0, 0, dp(4) + navBottom)
            insets
        }

        // Composing Pinyin Syllable Strip (strictly GONE when idle for zero visual noise)
        val sylStrip = TextView(this).apply {
            visibility = View.GONE
            setTextColor(Color.parseColor("#4B5563"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.START
            setPadding(dp(12), dp(2), dp(12), 0)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        composingSyllableTv = sylStrip
        root.addView(sylStrip)

        // Single Clean 44dp Sogou Top Bar
        val topBarFrame = FrameLayout(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(44)
            )
        }

        // Mode A: Idle Top Bar [Sena Toolbox | Role ▾ | (Quiet Space) | 撤回 | AI帮写 | ⌄]
        val idleRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8), 0, dp(6), 0)
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        val avatar = PeekingSenaView(this).apply {
            layoutParams = LinearLayout.LayoutParams(dp(36), dp(36))
            onOneShotFinished = {
                val now = System.currentTimeMillis()
                val next = if (clingController.state == WallClingState.CLING_ENTER) {
                    clingController.onEnterClipFinished(now)
                } else {
                    clingController.onIdleTick(now, "", pinyinEngine.isComposing, true, false, false)
                }
                applyWallClingState(next)
            }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                if (clingController.state == WallClingState.CLING_SUGGEST_READY) {
                    triggerInPlaceOptimize()
                } else {
                    val next = clingController.onAvatarTapped(System.currentTimeMillis())
                    applyWallClingState(next)
                    subPanelMode = if (subPanelMode == SubPanelMode.TOOLBOX_PANEL) {
                        SubPanelMode.MAIN_KEYBOARD
                    } else {
                        SubPanelMode.TOOLBOX_PANEL
                    }
                    rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
                    refreshTopBarState()
                }
            }
        }
        peekingAvatar = avatar
        idleRow.addView(avatar)

        val roleBtn = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setTextColor(Color.parseColor("#374151"))
            setPadding(dp(8), dp(6), dp(8), dp(6))
            maxLines = 1
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                subPanelMode = if (subPanelMode == SubPanelMode.ROLE_PANEL) {
                    SubPanelMode.MAIN_KEYBOARD
                } else {
                    SubPanelMode.ROLE_PANEL
                }
                rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
                refreshTopBarState()
            }
        }
        roleTriggerTv = roleBtn
        idleRow.addView(roleBtn)

        val hintTv = TextView(this).apply {
            text = ""
            setTextColor(Color.parseColor("#6B7280"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(4), 0, dp(6), 0)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        inlineHintTv = hintTv
        idleRow.addView(hintTv)

        val undoPill = TextView(this).apply {
            visibility = View.GONE
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#D97706"))
            background = flatPillBg("#FEF3C7", cornerDp = 999)
            setPadding(dp(10), dp(5), dp(10), dp(5))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(6) }
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@SenaCompanionImeService, this)
                performUndoInPlace()
            }
        }
        undoBtn = undoPill
        idleRow.addView(undoPill)

        val optPill = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = flatPillBg("#1677FF", cornerDp = 999)
            setPadding(dp(12), dp(5), dp(12), dp(5))
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@SenaCompanionImeService, this)
                triggerInPlaceOptimize()
            }
        }
        optimizeBtn = optPill
        idleRow.addView(optPill)

        val chevronBtn = TextView(this).apply {
            text = "⌄"
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#4B5563"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            layoutParams = LinearLayout.LayoutParams(dp(34), dp(34)).apply {
                marginStart = dp(2)
            }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                if (subPanelMode != SubPanelMode.MAIN_KEYBOARD) {
                    subPanelMode = SubPanelMode.MAIN_KEYBOARD
                    rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
                    refreshTopBarState()
                } else {
                    requestHideSelf(0)
                }
            }
        }
        collapseChevronTv = chevronBtn
        idleRow.addView(chevronBtn)
        idleTopWrap = idleRow
        topBarFrame.addView(idleRow)

        // Mode B: Composing Candidate Bar (Flat borderless Sogou candidate typography + right ⌄)
        val compRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            visibility = View.GONE
            setPadding(dp(6), 0, dp(4), 0)
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }
        val candScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
        }
        val candInner = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        candidateRow = candInner
        candScroll.addView(candInner)
        compRow.addView(candScroll)

        val expandBtn = TextView(this).apply {
            text = "⌄"
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#4B5563"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            layoutParams = LinearLayout.LayoutParams(dp(38), ViewGroup.LayoutParams.MATCH_PARENT)
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                subPanelMode = if (subPanelMode == SubPanelMode.CANDIDATE_GRID) {
                    SubPanelMode.MAIN_KEYBOARD
                } else {
                    SubPanelMode.CANDIDATE_GRID
                }
                expandCandChevronTv?.text = if (subPanelMode == SubPanelMode.CANDIDATE_GRID) "⌃" else "⌄"
                rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
            }
        }
        expandCandChevronTv = expandBtn
        compRow.addView(expandBtn)
        composingTopWrap = compRow
        topBarFrame.addView(compRow)

        root.addView(topBarFrame)

        // Hairline divider between Sogou top bar and keycap deck
        root.addView(View(this).apply {
            setBackgroundColor(Color.parseColor("#DFE2E8"))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1)
        })

        // Keyboard Deck Host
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

    // =========================================================================
    // Sogou Minimalist Keyboard Decks
    // =========================================================================

    private fun rebuildKeyboardDeck(cfg: SyncedConfig) {
        val host = deckHostFrame ?: return
        host.removeAllViews()
        qwertyLetterViews.clear()

        val view: View = when (subPanelMode) {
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
        host.addView(view)
    }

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
                    fillHex = if (shiftActive) "#FFFFFF" else "#DCE0E8",
                    rimHex = "#C3C8D2",
                    textHex = if (shiftActive) "#1677FF" else "#111827",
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

        val row4 = makeKeyRow(heightDp = 43, bottomMarginDp = 2)
        row4.addView(makeFuncKey("符", weight = 1.15f, textSp = 13.5f) {
            subPanelMode = SubPanelMode.SYMBOLS_PANEL
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
            refreshTopBarState()
        })
        row4.addView(makeFuncKey("123", weight = 1.15f, textSp = 13f) {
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
                weight = 3.9f,
                fillHex = "#FFFFFF",
                rimHex = "#CFD4DC",
                textHex = "#6B7280",
                textSp = 12.5f,
                bold = false
            ) {
                onSpacePressed()
            }
        )

        val periodChar = if (isEnglish) "." else "。"
        row4.addView(makeFuncKey(periodChar, weight = 0.95f, textSp = 15f) {
            onDigitOrPunctuationPressed(periodChar)
        })

        val langLabel = if (isEnglish) "英/中" else "中/英"
        row4.addView(makeFuncKey(langLabel, weight = 1.2f, textSp = 12.5f) {
            toggleChineseAndEnglish()
        })

        row4.addView(makeEnterActionKey(weight = 1.65f))
        wrap.addView(row4)

        refreshQwertyLetterCase()
        return wrap
    }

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
                dp(166)
            ).apply { bottomMargin = dp(5) }
        }

        val leftScroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            background = flatPillBg("#E2E5EC", cornerDp = 6)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 0.95f).apply {
                marginStart = dp(2)
                marginEnd = dp(3)
            }
        }
        val leftCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(3), dp(3), dp(3), dp(3))
        }
        val snap = pinyinEngine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN)
        val hasSyls = snap.t9SidebarSyllables.isNotEmpty()
        val sideItems = if (hasSyls) {
            snap.t9SidebarSyllables
        } else {
            listOf("，", "。", "？", "！", "、", "：", "@")
        }
        for (item in sideItems) {
            val isLocked = hasSyls && item == lockedT9SylUi
            leftCol.addView(TextView(this).apply {
                text = item
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
                setTypeface(null, if (isLocked) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(Color.parseColor(if (isLocked) "#1677FF" else "#374151"))
                background = flatPillBg(if (isLocked) "#FFFFFF" else "#00000000", cornerDp = 5)
                setPadding(dp(2), dp(8), dp(2), dp(8))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(2) }
                setOnClickListener {
                    SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                    if (hasSyls) {
                        lockedT9SylUi = item
                        applyDecodeSnapshot(pinyinEngine.lockT9SyllableFilter(item, ImeKeyboardLayout.T9_PINYIN))
                        rebuildKeyboardDeck(cfg)
                    } else {
                        onDigitOrPunctuationPressed(item)
                    }
                }
            })
        }
        leftScroll.addView(leftCol)
        gridArea.addView(leftScroll)

        val centerCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 3.25f)
        }
        val key1Top = if (pinyinEngine.isComposing) "分词" else "@ / ."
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
                rowView.addView(makeT9Cell(mainLbl, digitLbl) {
                    if (keyCh == '1') {
                        if (pinyinEngine.isComposing) {
                            applyDecodeSnapshot(pinyinEngine.appendKey('\'', ImeKeyboardLayout.T9_PINYIN))
                        } else {
                            commitDirectText("，")
                        }
                    } else {
                        onPinyinCharPressed(keyCh)
                    }
                })
            }
            centerCol.addView(rowView)
        }
        gridArea.addView(centerCol)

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

        val bottomRow = makeKeyRow(heightDp = 43, bottomMarginDp = 2)
        bottomRow.addView(makeFuncKey("符", weight = 0.95f, textSp = 13.5f) {
            subPanelMode = SubPanelMode.SYMBOLS_PANEL
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
            refreshTopBarState()
        })
        bottomRow.addView(makeFuncKey("123", weight = 0.98f, textSp = 13f) {
            commitRawOrFirstBeforeSwitch()
            subPanelMode = SubPanelMode.NUMERIC_123
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
            refreshTopBarState()
        })
        bottomRow.addView(
            makeCustomKey(
                label = "空格",
                weight = 2.35f,
                fillHex = "#FFFFFF",
                rimHex = "#CFD4DC",
                textHex = "#6B7280",
                textSp = 13f,
                bold = false
            ) {
                onSpacePressed()
            }
        )
        bottomRow.addView(makeFuncKey("。", weight = 0.85f, textSp = 15f) {
            onDigitOrPunctuationPressed("。")
        })
        bottomRow.addView(makeFuncKey("中/英", weight = 1.05f, textSp = 12.5f) {
            toggleChineseAndEnglish()
        })
        bottomRow.addView(makeEnterActionKey(weight = 1.35f))
        outer.addView(bottomRow)

        return outer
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
                dp(166)
            ).apply { bottomMargin = dp(5) }
        }

        val leftCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = flatPillBg("#E2E5EC", cornerDp = 6)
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
                setTextColor(Color.parseColor(if (active) "#1677FF" else "#4B5563"))
                background = flatPillBg(if (active) "#FFFFFF" else "#00000000", cornerDp = 5)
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
            val row = makeKeyRow(heightDp = 39, bottomMarginDp = 4)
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
            makeCustomKey("空格", weight = 3.6f, fillHex = "#FFFFFF", rimHex = "#CFD4DC", textHex = "#6B7280", textSp = 13f, bold = false) {
                commitDirectText(" ")
            }
        )
        bottom.addView(makeRepeatableBackspaceButton(weight = 1.3f))
        outer.addView(bottom)
        return outer
    }

    private fun buildExpandedCandidateGridDeck(cfg: SyncedConfig): View {
        val snap = pinyinEngine.decodeCurrent(activeLayout)
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(214)
            )
        }

        val scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 4f)
        }
        val grid = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        val cands = snap.candidates
        val cols = 4
        var idx = 0
        while (idx < cands.size) {
            val row = makeKeyRow(heightDp = 42, bottomMarginDp = 4)
            for (c in 0 until cols) {
                val candIdx = idx + c
                val item = cands.getOrNull(candIdx)
                if (item != null) {
                    row.addView(
                        makeCustomKey(
                            label = item.text,
                            weight = 1f,
                            fillHex = "#FFFFFF",
                            rimHex = "#CFD4DC",
                            textHex = if (candIdx == 0) "#1677FF" else "#111827",
                            textSp = 15f,
                            bold = candIdx == 0
                        ) {
                            subPanelMode = SubPanelMode.MAIN_KEYBOARD
                            expandCandChevronTv?.text = "⌄"
                            selectCandidateAtIndex(candIdx)
                            rebuildKeyboardDeck(cfg)
                        }
                    )
                } else {
                    row.addView(View(this).apply {
                        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                            marginStart = dp(2)
                            marginEnd = dp(2)
                        }
                    })
                }
            }
            grid.addView(row)
            idx += cols
        }
        scroll.addView(grid)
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
            expandCandChevronTv?.text = "⌄"
            rebuildKeyboardDeck(cfg)
        })
        rightCol.addView(makeRepeatableBackspaceButton(weight = 1f, verticalStack = true))
        rightCol.addView(makeVerticalFuncKey(if (cfg.isEn) "Clear" else "重输", bottomGapDp = 0) {
            subPanelMode = SubPanelMode.MAIN_KEYBOARD
            expandCandChevronTv?.text = "⌄"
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
                dp(214)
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
                title = if (isEn) "Haptics" else "按键震动",
                sub = if (cfg.hapticEnabled) (if (isEn) "ON" else "已开启") else (if (isEn) "OFF" else "已关闭"),
                active = cfg.hapticEnabled
            ) {
                val updated = cfg.copy(hapticEnabled = !cfg.hapticEnabled)
                SenaNativePrefs.saveConfig(this, updated)
                if (updated.hapticEnabled) {
                    SenaHapticEngine.performHaptic(this, rootContainer, SenaHapticEngine.HapticKind.ACTION_CLICK, force = true)
                }
                rebuildKeyboardDeck(updated)
            },
            ToolCell(
                title = if (isEn) "123 Row" else "数字行",
                sub = if (cfg.numberRowEnabled) (if (isEn) "ON" else "已开启") else (if (isEn) "OFF" else "已关闭"),
                active = cfg.numberRowEnabled
            ) {
                val updated = cfg.copy(numberRowEnabled = !cfg.numberRowEnabled)
                SenaNativePrefs.saveConfig(this, updated)
                rebuildKeyboardDeck(updated)
            },
            ToolCell(
                title = if (isEn) "Sena Skin" else "伴写皮肤",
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
                    background = flatPillBg(if (cell.active) "#EBF3FF" else "#FFFFFF", cornerDp = 10)
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                        marginStart = dp(3)
                        marginEnd = dp(3)
                    }
                    addView(TextView(this@SenaCompanionImeService).apply {
                        text = cell.title
                        gravity = Gravity.CENTER
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                        setTypeface(null, Typeface.BOLD)
                        setTextColor(Color.parseColor(if (cell.active) "#1677FF" else "#111827"))
                    })
                    addView(TextView(this@SenaCompanionImeService).apply {
                        text = cell.sub
                        gravity = Gravity.CENTER
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
                        setTextColor(Color.parseColor(if (cell.active) "#1677FF" else "#6B7280"))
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
            setTextColor(Color.parseColor("#4B5563"))
            background = flatPillBg("#DCE0E8", cornerDp = 8)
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
            setTextColor(Color.parseColor("#111827"))
            background = flatPillBg("#FFFFFF", cornerDp = 8)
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

    private fun buildRoleSelectorDeck(cfg: SyncedConfig): View {
        val isEn = cfg.isEn
        val outer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(4), dp(2), dp(4), dp(4))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(214)
            )
        }

        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(34)).apply {
                bottomMargin = dp(6)
            }
        }
        head.addView(TextView(this).apply {
            text = if (isEn) "Expert Role" else "AI 帮写角色"
            setTextColor(Color.parseColor("#4B5563"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(null, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = dp(4)
            }
        })

        val isDeep = cfg.defaultThinkingMode == "deep"
        for ((modeKey, modeLbl) in listOf("direct" to (if (isEn) "Direct" else "直出"), "deep" to (if (isEn) "Deep" else "深度"))) {
            val active = (modeKey == "deep") == isDeep
            head.addView(TextView(this).apply {
                text = modeLbl
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(Color.parseColor(if (active) "#1677FF" else "#4B5563"))
                background = flatPillBg(if (active) "#EBF3FF" else "#DCE0E8", cornerDp = 999)
                setPadding(dp(11), dp(4), dp(11), dp(4))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(6) }
                setOnClickListener {
                    SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                    val updated = cfg.copy(defaultThinkingMode = modeKey)
                    SenaNativePrefs.saveConfig(this@SenaCompanionImeService, updated)
                    rebuildKeyboardDeck(updated)
                }
            })
        }

        head.addView(TextView(this).apply {
            text = if (isEn) "Done" else "完成"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTextColor(Color.parseColor("#111827"))
            setPadding(dp(8), dp(4), dp(6), dp(4))
            setOnClickListener {
                subPanelMode = SubPanelMode.MAIN_KEYBOARD
                rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
                refreshTopBarState()
            }
        })
        outer.addView(head)

        val scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        }
        val grid = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val roles = SenaNativePrefs.orderedQuickRoleOptions(this, cfg)
        val cols = 3
        var idx = 0
        while (idx < roles.size) {
            val row = makeKeyRow(heightDp = 40, bottomMarginDp = 5)
            for (c in 0 until cols) {
                val role = roles.getOrNull(idx + c)
                if (role != null) {
                    val active = role.id == selectedRoleId
                    val cleanName = if (role.id == "auto") {
                        if (isEn) "Smart Auto" else "智能匹配"
                    } else {
                        role.displayShort(isEn).removePrefix("✦ ")
                    }
                    row.addView(TextView(this).apply {
                        text = cleanName
                        gravity = Gravity.CENTER
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                        setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
                        setTextColor(Color.parseColor(if (active) "#1677FF" else "#111827"))
                        background = flatPillBg(if (active) "#EBF3FF" else "#FFFFFF", cornerDp = 8)
                        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                            marginStart = dp(3)
                            marginEnd = dp(3)
                        }
                        setOnClickListener {
                            SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                            selectedRoleId = role.id
                            SenaNativePrefs.setSelectedQuickRole(this@SenaCompanionImeService, role.id)
                            subPanelMode = SubPanelMode.MAIN_KEYBOARD
                            rebuildKeyboardDeck(cfg)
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
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(214))
        }
        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(34)).apply {
                bottomMargin = dp(8)
            }
        }
        head.addView(TextView(this).apply {
            text = if (isEn) "Wall-Cling Companion Skin" else "选择星奈趴墙皮肤"
            setTextColor(Color.parseColor("#374151"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setTypeface(null, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        head.addView(TextView(this).apply {
            text = if (isEn) "Back" else "返回"
            setTextColor(Color.parseColor("#1677FF"))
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
            val row = makeKeyRow(heightDp = 52, bottomMarginDp = 8)
            for (c in 0..2) {
                val skin = skins.getOrNull(r * 3 + c)
                if (skin != null) {
                    val active = cfg.skin == skin.id
                    row.addView(TextView(this).apply {
                        text = if (isEn) skin.nameEn else skin.nameZh
                        gravity = Gravity.CENTER
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                        setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
                        setTextColor(Color.parseColor(if (active) "#1677FF" else "#111827"))
                        background = flatPillBg(if (active) "#EBF3FF" else "#FFFFFF", cornerDp = 10)
                        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                            marginStart = dp(3)
                            marginEnd = dp(3)
                        }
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
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(214))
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
            setTextColor(Color.parseColor(if (isRelay) "#1677FF" else "#4B5563"))
            background = flatPillBg(if (isRelay) "#EBF3FF" else "#FFFFFF", cornerDp = 8)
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
            setTextColor(Color.parseColor(if (!isRelay) "#1677FF" else "#4B5563"))
            background = flatPillBg(if (!isRelay) "#EBF3FF" else "#FFFFFF", cornerDp = 8)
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
            setTextColor(Color.parseColor("#374151"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setLineSpacing(0f, 1.3f)
            background = flatPillBg("#FFFFFF", cornerDp = 10)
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
            background = flatPillBg("#1677FF", cornerDp = 8)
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
            setTextColor(Color.parseColor("#111827"))
            background = flatPillBg("#FFFFFF", cornerDp = 8)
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
    // Keystroke & Pinyin Composing Dispatch
    // =========================================================================

    private fun switchKeyboardLayout(next: ImeKeyboardLayout) {
        commitRawOrFirstBeforeSwitch()
        activeLayout = next
        val updated = SenaNativePrefs.updateImeLayout(this, next)
        subPanelMode = SubPanelMode.MAIN_KEYBOARD
        rebuildKeyboardDeck(updated)
        refreshTopBarState()
    }

    private fun toggleChineseAndEnglish() {
        commitRawOrFirstBeforeSwitch()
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

    private fun onSpacePressed() {
        notifyCompanionKeystroke()
        if (pinyinEngine.isComposing) {
            selectCandidateAtIndex(0)
        } else {
            commitDirectText(" ")
        }
    }

    private fun onEnterPressed() {
        SenaHapticEngine.onActionClick(this, rootContainer)
        val ic = currentInputConnection ?: return
        if (pinyinEngine.isComposing) {
            val raw = pinyinEngine.currentRawBuffer()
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
        notifyCompanionKeystroke()
        if (pinyinEngine.isComposing) {
            lockedT9SylUi = null
            pinyinEngine.backspace(activeLayout)
            val snap = pinyinEngine.decodeCurrent(activeLayout)
            applyDecodeSnapshot(snap)
            if (subPanelMode == SubPanelMode.CANDIDATE_GRID && snap.rawBuffer.isEmpty()) {
                subPanelMode = SubPanelMode.MAIN_KEYBOARD
                expandCandChevronTv?.text = "⌄"
            }
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
            return
        }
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
            val suffix = if (activeLayout == ImeKeyboardLayout.ENGLISH_QWERTY) " " else ""
            ic.commitText(committed + suffix, 1)
        } else {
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

    private fun applyDecodeSnapshot(snap: DecodeSnapshot, skipIcComposingUpdate: Boolean = false) {
        val ic = currentInputConnection
        if (snap.rawBuffer.isEmpty()) {
            if (!skipIcComposingUpdate) {
                ic?.finishComposingText()
            }
            composingSyllableTv?.visibility = View.GONE
            composingTopWrap?.visibility = View.GONE
            idleTopWrap?.visibility = View.VISIBLE
            candidateRow?.removeAllViews()
            return
        }

        if (!skipIcComposingUpdate) {
            ic?.setComposingText(snap.displayComposing, 1)
        }
        composingSyllableTv?.apply {
            text = snap.displayComposing
            visibility = View.VISIBLE
        }
        idleTopWrap?.visibility = View.GONE
        composingTopWrap?.visibility = View.VISIBLE

        val row = candidateRow ?: return
        row.removeAllViews()
        snap.candidates.forEachIndexed { idx, cand ->
            val isPrimary = idx == 0
            row.addView(TextView(this).apply {
                text = cand.text
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 16.5f)
                setTypeface(null, if (isPrimary) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(Color.parseColor(if (isPrimary) "#1677FF" else "#111827"))
                setPadding(dp(12), dp(6), dp(12), dp(6))
                setOnClickListener {
                    SenaHapticEngine.onKeystroke(this@SenaCompanionImeService, this)
                    selectCandidateAtIndex(idx)
                }
            })
        }
    }

    private fun clearComposingBuffer() {
        pinyinEngine.clear()
        lockedT9SylUi = null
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
        ic?.commitText(firstText, 1)
        applyDecodeSnapshot(pinyinEngine.decodeCurrent(activeLayout), skipIcComposingUpdate = true)
    }

    private fun commitDirectText(text: String) {
        notifyCompanionKeystroke()
        currentInputConnection?.commitText(text, 1)
    }

    private fun notifyCompanionKeystroke() {
        val prev = clingController.state
        val next = clingController.onKeystroke(System.currentTimeMillis())
        if (next != prev) {
            peekingAvatar?.applyWallClingState(next)
        }
    }

    // =========================================================================
    // Lifecycle & 1-Tap In-Place Prompt Optimization
    // =========================================================================

    override fun onStartInputView(info: EditorInfo?, restarting: Boolean) {
        super.onStartInputView(info, restarting)
        val cfg = SenaNativePrefs.loadConfig(this)
        activeLayout = ImeKeyboardLayout.fromWire(cfg.imeLayout)
        selectedRoleId = SenaNativePrefs.getSelectedQuickRole(this)
        pinyinEngine.clear()
        lockedT9SylUi = null

        icController.onStartEditorSession(info)
        currentImeActionLabel = resolveImeActionLabel(info, cfg.isEn)

        val enterState = clingController.onWindowShown(
            packageName = info?.packageName.orEmpty(),
            nowMs = System.currentTimeMillis(),
        )
        peekingAvatar?.applySkinAndState(cfg.skin, enterState)

        subPanelMode = SubPanelMode.MAIN_KEYBOARD
        expandCandChevronTv?.text = "⌄"
        inlineHintTv?.text = ""
        rebuildKeyboardDeck(cfg)
        applyDecodeSnapshot(pinyinEngine.decodeCurrent(activeLayout), skipIcComposingUpdate = true)
        refreshTopBarState()

        mainHandler.removeCallbacks(idleWatchdogRunnable)
        mainHandler.postDelayed(idleWatchdogRunnable, 500L)
    }

    override fun onFinishInputView(finishingInput: Boolean) {
        mainHandler.removeCallbacks(idleWatchdogRunnable)
        mainHandler.removeCallbacks(backspaceRepeatRunnable)
        pinyinEngine.clear()
        lockedT9SylUi = null
        icController.onFinishEditorSession()
        val hidden = clingController.onWindowHidden(System.currentTimeMillis())
        peekingAvatar?.applyWallClingState(hidden)
        super.onFinishInputView(finishingInput)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        commitRawOrFirstBeforeSwitch()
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
        inlineHintTv?.text = msg
        if (autoClearMs > 0L) {
            mainHandler.postDelayed(clearTransientHintRunnable, autoClearMs)
        }
    }

    private fun triggerInPlaceOptimize() {
        val cfg = SenaNativePrefs.loadConfig(this)
        val isEn = cfg.isEn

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

        val cancel = AtomicBoolean(false)
        activeCancel = cancel
        isOptimizingNow = true
        SenaNativePrefs.recordRoleUsageIfExplicit(this, selectedRoleId)
        val castState = clingController.onStartCasting(System.currentTimeMillis())
        peekingAvatar?.applyWallClingState(castState)
        showInlineHint(if (isEn) "Optimizing…" else "正在优化…")
        refreshTopBarState()

        worker.execute {
            var lastPreviewMs = 0L
            val res = PromptCompilerEngine.streamOptimize(
                rawInput = rawDraft,
                selectedRoleId = selectedRoleId,
                thinkingMode = cfg.defaultThinkingMode,
                cfg = cfg,
                cancelFlag = cancel,
                autoAppendMissing = true,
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
                        val preview = partial.replace('\n', ' ').take(26)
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
                        sourceChannel = "ime_keyboard",
                    )

                    when (outcome) {
                        WriteBackOutcome.ReplacedInPlace -> {
                            mainHandler.removeCallbacks(clearUndoUiRunnable)
                            mainHandler.postDelayed(clearUndoUiRunnable, SafeInputConnectionController.UNDO_WINDOW_MS)
                            showInlineHint(if (isEn) "Replaced" else "已替换")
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
        mainHandler.removeCallbacks(clearUndoUiRunnable)
        mainHandler.postDelayed(clearUndoUiRunnable, SafeInputConnectionController.UNDO_WINDOW_MS)
        refreshTopBarState()
    }

    private fun pasteClipboardIntoInput() {
        commitRawOrFirstBeforeSwitch()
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
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            if (switchToPreviousInputMethod()) return
        }
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.showInputMethodPicker()
    }

    // =========================================================================
    // Sogou Minimalist Styling & Keycap Factories
    // =========================================================================

    private fun refreshTopBarState() {
        val cfg = SenaNativePrefs.loadConfig(this)
        val isEn = cfg.isEn

        val allRoles = SenaNativePrefs.allRoleOptions(cfg)
        val curRole = allRoles.find { it.id == selectedRoleId }
        val roleShort = when {
            selectedRoleId == "auto" || curRole == null -> if (isEn) "Auto ▾" else "智能匹配 ▾"
            else -> "${curRole.displayShort(isEn).removePrefix("✦ ")} ▾"
        }
        roleTriggerTv?.apply {
            text = roleShort
            val roleOpen = subPanelMode == SubPanelMode.ROLE_PANEL
            setTextColor(Color.parseColor(if (roleOpen) "#1677FF" else "#374151"))
            setTypeface(null, if (roleOpen) Typeface.BOLD else Typeface.NORMAL)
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
            text = if (isOptimizingNow) {
                if (isEn) "Cancel" else "取消"
            } else {
                if (isEn) "AI Rewrite" else "AI帮写"
            }
            background = flatPillBg(if (isOptimizingNow) "#EF4444" else "#1677FF", cornerDp = 999)
        }

        collapseChevronTv?.text = if (subPanelMode != SubPanelMode.MAIN_KEYBOARD) "✕" else "⌄"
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

    private fun makeKeyRow(heightDp: Int, bottomMarginDp: Int = 5): LinearLayout =
        LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(heightDp)
            ).apply { bottomMargin = dp(bottomMarginDp) }
        }

    private fun makeLetterKey(baseLower: Char): TextView =
        TextView(this).apply {
            text = baseLower.toString()
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            setTypeface(null, Typeface.NORMAL)
            setTextColor(Color.parseColor("#111827"))
            background = sogouKeyBg("#FFFFFF", "#CFD4DC", cornerDp = 6)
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
        makeCustomKey(label, weight, "#FFFFFF", "#CFD4DC", "#111827", textSp, bold = false, onTap = onTap)

    private fun makeFuncKey(label: String, weight: Float, textSp: Float = 13.5f, onTap: () -> Unit): TextView =
        makeCustomKey(label, weight, "#DCE0E8", "#C3C8D2", "#111827", textSp, bold = false, onTap = onTap)

    private fun makeEnterActionKey(weight: Float): TextView {
        val label = if (pinyinEngine.isComposing) "确认" else currentImeActionLabel
        return makeCustomKey(
            label = label,
            weight = weight,
            fillHex = "#1677FF",
            rimHex = "#0F5ED6",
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
            setTextColor(Color.parseColor("#111827"))
            background = sogouKeyBg("#DCE0E8", "#C3C8D2", cornerDp = 6)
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

    private fun makeT9Cell(letters: String, digit: String, onTap: () -> Unit): LinearLayout =
        LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = sogouKeyBg("#FFFFFF", "#CFD4DC", cornerDp = 6)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                marginStart = dp(2)
                marginEnd = dp(2)
            }
            addView(TextView(this@SenaCompanionImeService).apply {
                text = letters
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15.5f)
                setTypeface(null, Typeface.BOLD)
                setTextColor(Color.parseColor("#111827"))
            })
            addView(TextView(this@SenaCompanionImeService).apply {
                text = digit
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
                setTextColor(Color.parseColor("#9CA3AF"))
            })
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

    private fun makeVerticalFuncKey(label: String, bottomGapDp: Int, onTap: () -> Unit): TextView =
        TextView(this).apply {
            text = label
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setTextColor(Color.parseColor("#111827"))
            background = sogouKeyBg("#DCE0E8", "#C3C8D2", cornerDp = 6)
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
        peekingAvatar?.releaseMemoryOnTrim()
        worker.shutdownNow()
        super.onDestroy()
    }
}
