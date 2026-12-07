package com.sena.promptpet.ime

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.inputmethodservice.InputMethodService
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
import android.widget.EditText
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
 * Custom Sena Input Method (`Sena IME`) — Full Bilingual Keyboard + 48dp Wall-Cling Companion
 * + Out-of-the-Box `relay-gateway` / BYOK 1-Tap In-Place Prompt Optimizer.
 *
 * Key architectural features:
 * - Dual-mode 48dp top header: seamlessly toggles between Pinyin candidate selection (while
 *   composing) and Sena wall-cling role shelf + 1-tap Optimize + 8s lossless Undo (when committed).
 * - Multi-layout offline input: 26-Key Full Pinyin, 9-Key T9 Pinyin (with left syllable sidebar),
 *   Xiaohe Shuangpin, Ziranma Shuangpin, Smart English QWERTY, Symbols/Prompt Flags/Emoji.
 * - In-keyboard collapsible API/Quota drawer (`🔑 接口`): lets MIUI/HyperOS/ColorOS users view
 *   remaining free monthly quota or paste a Relay URL / BYOK API Key directly inside the IME
 *   without relying on background-Activity launch permissions.
 * - Direct Boot (`android:directBootAware="true"`) & D-06 password/terminal isolation.
 */
class SenaCompanionImeService : InputMethodService() {

    private enum class SubPanelMode {
        MAIN_KEYBOARD,
        SYMBOLS_AND_EMOJI,
        QUICK_SNIPPETS,
        INLINE_API_DRAWER,
    }

    private enum class ShiftState {
        OFF,
        ONE_SHOT,
        CAPS_LOCK,
    }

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
    private var isOptimizingNow: Boolean = false

    private var rootContainer: LinearLayout? = null
    private var peekingAvatar: PeekingSenaView? = null
    private var companionRightWrap: LinearLayout? = null
    private var composingRightWrap: LinearLayout? = null
    private var composingSyllableTv: TextView? = null
    private var candidateRow: LinearLayout? = null
    private var statusStrip: TextView? = null
    private var optimizeBtn: TextView? = null
    private var undoBtn: TextView? = null
    private var layoutPillTv: TextView? = null
    private var hapticPillTv: TextView? = null
    private var quotaPillTv: TextView? = null
    private var deckHostFrame: FrameLayout? = null
    private val roleChipMap = mutableMapOf<String, TextView>()
    private val qwertyLetterViews = mutableListOf<Pair<Char, TextView>>()

    private val clearUndoUiRunnable = Runnable {
        icController.clearUndoVault()
        refreshTopBarModeAndButtons()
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
                    statusStrip?.text = if (cfg.isEn) {
                        "✦ Draft ready — tap Sena or Optimize to structure in place!"
                    } else {
                        "✦ 草稿写好啦～点我或点右上角「✦ 一键优化」即可原地升级专业提示词"
                    }
                }
            }
            refreshTopBarModeAndButtons()
            mainHandler.postDelayed(this, 500L)
        }
    }

    private val backspaceRepeatRunnable = object : Runnable {
        override fun run() {
            handleBackspaceTap()
            mainHandler.postDelayed(this, 62L)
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
            setBackgroundColor(Color.parseColor("#ECE8DF"))
            setPadding(dp(5), dp(4), dp(5), dp(6))
        }
        rootContainer = root

        // Respect full-screen Android gesture navigation bar bottom inset
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val navBottom = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
            v.setPadding(dp(5), dp(4), dp(5), dp(6) + navBottom)
            insets
        }

        // 1. Dual-Mode 48dp Top Bar: Left Perched Sena + (Companion Role Bar <-> Composing Candidate Bar)
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = roundedBg("#FCFAF6", "#20181B25", cornerDp = 13)
            setPadding(dp(5), dp(2), dp(6), dp(2))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(48)
            )
        }

        val avatar = PeekingSenaView(this).apply {
            layoutParams = LinearLayout.LayoutParams(dp(46), dp(44))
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
                }
            }
        }
        peekingAvatar = avatar
        topBar.addView(avatar)

        // 1A. Companion Ready Right Area (Role Chips + 8s Undo + 1-Tap Optimize)
        val compRight = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
        }
        val roleScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = dp(4)
                marginEnd = dp(5)
            }
        }
        val roleRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        rebuildRoleChips(roleRow, cfg)
        roleScroll.addView(roleRow)
        compRight.addView(roleScroll)

        val undoPill = TextView(this).apply {
            text = if (cfg.isEn) "↶ Undo" else "↶ 撤回"
            visibility = View.GONE
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#B45309"))
            background = roundedBg("#FEF3C7", "#F59E0B", cornerDp = 999)
            setPadding(dp(9), dp(6), dp(9), dp(6))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(5) }
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@SenaCompanionImeService, this)
                performUndoInPlace()
            }
        }
        undoBtn = undoPill
        compRight.addView(undoPill)

        val optPill = TextView(this).apply {
            text = if (cfg.isEn) "✦ Optimize" else "✦ 一键优化"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = roundedBg("#0284C7", "#0284C7", cornerDp = 999)
            setPadding(dp(11), dp(6), dp(11), dp(6))
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@SenaCompanionImeService, this)
                triggerInPlaceOptimize()
            }
        }
        optimizeBtn = optPill
        compRight.addView(optPill)
        companionRightWrap = compRight
        topBar.addView(compRight)

        // 1B. Pinyin / English Composing Candidate Right Area
        val candRight = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
        }
        val sylBadge = TextView(this).apply {
            setTextColor(Color.parseColor("#0284C7"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTypeface(null, Typeface.BOLD)
            background = roundedBg("#E0F2FE", "#550EA5E9", cornerDp = 7)
            setPadding(dp(7), dp(3), dp(7), dp(3))
            maxLines = 1
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                marginStart = dp(4)
                marginEnd = dp(6)
            }
        }
        composingSyllableTv = sylBadge
        candRight.addView(sylBadge)

        val candScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
        }
        val candRowInner = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        candidateRow = candRowInner
        candScroll.addView(candRowInner)
        candRight.addView(candScroll)

        val clearCandBtn = TextView(this).apply {
            text = "✕"
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#686E80"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setPadding(dp(8), dp(4), dp(8), dp(4))
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                clearComposingBuffer()
            }
        }
        candRight.addView(clearCandBtn)
        composingRightWrap = candRight
        topBar.addView(candRight)

        root.addView(topBar)

        // 2. Compact Live Status & Streaming Preview Strip
        val hintTv = TextView(this).apply {
            setTextColor(Color.parseColor("#5C6274"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(6), dp(3), dp(6), dp(2))
        }
        statusStrip = hintTv
        root.addView(hintTv)

        // 3. Quick Utility & Layout Toolbar Row
        root.addView(buildUtilityToolbarRow(cfg))

        // 4. Dynamic Keyboard / Sub-Panel Deck Host
        val hostFrame = FrameLayout(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(3) }
        }
        deckHostFrame = hostFrame
        root.addView(hostFrame)

        rebuildKeyboardDeck(cfg)
        refreshStatusBannerText(cfg)
        refreshTopBarModeAndButtons()
        return root
    }

    private fun buildUtilityToolbarRow(cfg: SyncedConfig): View {
        val scroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(2), dp(1), dp(2), dp(2))
        }

        // Layout Mode Selector Pill (cycles: 26键全拼 -> 九宫格 -> 小鹤双拼 -> 自然码双拼 -> 英文)
        val layoutChip = makeToolbarPill("") { view ->
            SenaHapticEngine.onLightTap(this, view)
            commitRawOrFirstBeforeSwitch()
            val all = ImeKeyboardLayout.entries
            val next = all[(all.indexOf(activeLayout) + 1) % all.size]
            activeLayout = next
            val updated = SenaNativePrefs.updateImeLayout(this, next)
            subPanelMode = SubPanelMode.MAIN_KEYBOARD
            rebuildKeyboardDeck(updated)
            refreshToolbarBadges(updated)
            statusStrip?.text = if (updated.isEn) {
                "✦ Keyboard Layout: ${next.displayLabel(true)}"
            } else {
                "✦ 已切换键盘方案：${next.displayLabel(false)}"
            }
        }
        layoutPillTv = layoutChip
        row.addView(layoutChip)

        // Quick Prompt Snippets Toggle
        row.addView(makeToolbarPill(if (cfg.isEn) "⚡ Flags" else "⚡ 常用词") { view ->
            SenaHapticEngine.onLightTap(this, view)
            subPanelMode = if (subPanelMode == SubPanelMode.QUICK_SNIPPETS) {
                SubPanelMode.MAIN_KEYBOARD
            } else {
                SubPanelMode.QUICK_SNIPPETS
            }
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
        })

        // Symbols & Emoji Toggle
        row.addView(makeToolbarPill(if (cfg.isEn) "😊 Sym" else "😊 符号") { view ->
            SenaHapticEngine.onLightTap(this, view)
            subPanelMode = if (subPanelMode == SubPanelMode.SYMBOLS_AND_EMOJI) {
                SubPanelMode.MAIN_KEYBOARD
            } else {
                SubPanelMode.SYMBOLS_AND_EMOJI
            }
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
        })

        // Clipboard 1-Tap Paste
        row.addView(makeToolbarPill(if (cfg.isEn) "📋 Paste" else "📋 粘贴") { view ->
            SenaHapticEngine.onLightTap(this, view)
            pasteClipboardIntoInput()
        })

        // In-Keyboard Free Quota / BYOK API Drawer (works even on Xiaomi/HyperOS without launching Activity!)
        val quotaChip = makeToolbarPill("") { view ->
            SenaHapticEngine.onLightTap(this, view)
            if (!SenaNativePrefs.isUserUnlocked(this)) {
                statusStrip?.text = "🔒 请先解锁手机屏幕后再修改模型接口配置"
                return@makeToolbarPill
            }
            subPanelMode = if (subPanelMode == SubPanelMode.INLINE_API_DRAWER) {
                SubPanelMode.MAIN_KEYBOARD
            } else {
                SubPanelMode.INLINE_API_DRAWER
            }
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
        }
        quotaPillTv = quotaChip
        row.addView(quotaChip)

        // Haptic Toggle Pill
        val vibChip = makeToolbarPill("") { view ->
            val cur = SenaNativePrefs.loadConfig(this)
            val nextVib = !cur.hapticEnabled
            val updated = cur.copy(hapticEnabled = nextVib)
            SenaNativePrefs.saveConfig(this, updated)
            refreshToolbarBadges(updated)
            if (nextVib) {
                SenaHapticEngine.performHaptic(this, view, SenaHapticEngine.HapticKind.ACTION_CLICK, force = true)
            }
        }
        hapticPillTv = vibChip
        row.addView(vibChip)

        // Switch to Next System IME
        row.addView(makeToolbarPill(if (cfg.isEn) "🌐 IME" else "🌐 切键盘") { view ->
            SenaHapticEngine.onLightTap(this, view)
            switchToOtherInputMethod()
        })

        refreshToolbarBadges(cfg)
        scroll.addView(row)
        return scroll
    }

    private fun refreshToolbarBadges(cfg: SyncedConfig) {
        val isEn = cfg.isEn
        layoutPillTv?.apply {
            text = "⌨ ${activeLayout.displayLabel(isEn)}"
            setTextColor(Color.parseColor("#0369A1"))
            background = roundedBg("#E0F2FE", "#550EA5E9", cornerDp = 8)
        }
        hapticPillTv?.apply {
            text = SenaHapticEngine.hapticBadgeLabel(cfg.hapticEnabled, isEn)
            setTextColor(Color.parseColor(if (cfg.hapticEnabled) "#047857" else "#686E80"))
            background = roundedBg(
                if (cfg.hapticEnabled) "#ECFDF5" else "#F3F0EA",
                if (cfg.hapticEnabled) "#34D399" else "#22181B25",
                cornerDp = 8
            )
        }
        val quota = SenaNativePrefs.loadRelayQuota(this)
        quotaPillTv?.apply {
            if (cfg.isOfficialRelayMode) {
                val hasUrl = cfg.effectiveRelayUrl().isNotEmpty()
                text = if (!hasUrl) {
                    if (isEn) "🔑 Setup Relay/Key" else "🔑 配网关/Key"
                } else {
                    if (isEn) "🎁 Free ${quota.monthlyRemaining}/${quota.monthlyLimit}" else "🎁 免费 ${quota.monthlyRemaining}/${quota.monthlyLimit}"
                }
                setTextColor(Color.parseColor(if (hasUrl) "#7C3AED" else "#B45309"))
                background = roundedBg(
                    if (hasUrl) "#F3E8FF" else "#FEF3C7",
                    if (hasUrl) "#A855F7" else "#F59E0B",
                    cornerDp = 8
                )
            } else {
                val ready = cfg.isReadyToOptimize
                text = if (ready) {
                    if (isEn) "🔑 BYOK Ready" else "🔑 自带Key就绪"
                } else {
                    if (isEn) "🔑 Add Key" else "🔑 填API Key"
                }
                setTextColor(Color.parseColor(if (ready) "#047857" else "#B45309"))
                background = roundedBg(
                    if (ready) "#ECFDF5" else "#FEF3C7",
                    if (ready) "#34D399" else "#F59E0B",
                    cornerDp = 8
                )
            }
        }
    }

    private fun rebuildKeyboardDeck(cfg: SyncedConfig) {
        val host = deckHostFrame ?: return
        host.removeAllViews()
        qwertyLetterViews.clear()

        val contentView: View = when (subPanelMode) {
            SubPanelMode.SYMBOLS_AND_EMOJI -> buildSymbolsAndEmojiDeck(cfg)
            SubPanelMode.QUICK_SNIPPETS -> buildQuickSnippetsDeck(cfg)
            SubPanelMode.INLINE_API_DRAWER -> buildInlineApiSettingsDeck(cfg)
            SubPanelMode.MAIN_KEYBOARD -> {
                if (activeLayout == ImeKeyboardLayout.T9_PINYIN) {
                    buildT9PinyinDeck(cfg)
                } else {
                    buildQwertyDeck(cfg)
                }
            }
        }
        host.addView(contentView)
    }

    private fun buildQwertyDeck(cfg: SyncedConfig): View {
        val wrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        // Optional Number Row (1..0)
        if (cfg.numberRowEnabled) {
            val numRow = makeKeyRow(heightDp = 36)
            for (d in listOf('1', '2', '3', '4', '5', '6', '7', '8', '9', '0')) {
                numRow.addView(makeKeyButton(d.toString(), weight = 1f, bgHex = "#F7F4EE", textSp = 14f) {
                    onDigitOrPunctuationPressed(d.toString())
                })
            }
            wrap.addView(numRow)
        }

        // Row 1: Q W E R T Y U I O P
        val row1 = makeKeyRow(heightDp = 43)
        for (c in "qwertyuiop") {
            val tv = makeLetterKey(c)
            qwertyLetterViews.add(c to tv)
            row1.addView(tv)
        }
        wrap.addView(row1)

        // Row 2: A S D F G H J K L (indented half-key on both sides for natural thumb ergonomics)
        val row2 = makeKeyRow(heightDp = 43).apply {
            setPadding(dp(14), 0, dp(14), 0)
        }
        for (c in "asdfghjkl") {
            val tv = makeLetterKey(c)
            qwertyLetterViews.add(c to tv)
            row2.addView(tv)
        }
        wrap.addView(row2)

        // Row 3: Shift / Syll-Sep + Z X C V B N M + Repeatable Backspace
        val row3 = makeKeyRow(heightDp = 43)
        val isEnglish = activeLayout == ImeKeyboardLayout.ENGLISH_QWERTY
        val leftFuncLabel = if (isEnglish) {
            when (shiftState) {
                ShiftState.CAPS_LOCK -> "⇪"
                ShiftState.ONE_SHOT -> "⇧"
                ShiftState.OFF -> "⇧"
            }
        } else {
            "分词 '"
        }
        val leftFuncBg = if (isEnglish && shiftState != ShiftState.OFF) "#DBEAFE" else "#DFDBD0"
        row3.addView(makeKeyButton(leftFuncLabel, weight = 1.45f, bgHex = leftFuncBg, textSp = 13f) {
            if (isEnglish) {
                shiftState = when (shiftState) {
                    ShiftState.OFF -> ShiftState.ONE_SHOT
                    ShiftState.ONE_SHOT -> ShiftState.CAPS_LOCK
                    ShiftState.CAPS_LOCK -> ShiftState.OFF
                }
                refreshQwertyLetterCase()
                rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
            } else {
                if (pinyinEngine.isComposing) {
                    applyDecodeSnapshot(pinyinEngine.appendKey('\'', activeLayout))
                } else {
                    commitDirectText("'")
                }
            }
        })

        for (c in "zxcvbnm") {
            val tv = makeLetterKey(c)
            qwertyLetterViews.add(c to tv)
            row3.addView(tv)
        }

        row3.addView(makeRepeatableBackspaceButton(weight = 1.45f))
        wrap.addView(row3)

        // Row 4: Symbols | CN/EN Quick Toggle | Comma | Spacebar | Period | Enter/Send
        val row4 = makeKeyRow(heightDp = 44)
        row4.addView(makeKeyButton("?123", weight = 1.3f, bgHex = "#DFDBD0", textSp = 12.5f) {
            subPanelMode = SubPanelMode.SYMBOLS_AND_EMOJI
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
        })

        val toggleLabel = if (isEnglish) "英/中" else "中/英"
        row4.addView(makeKeyButton(toggleLabel, weight = 1.25f, bgHex = "#DFDBD0", textSp = 12.5f) {
            commitRawOrFirstBeforeSwitch()
            val curCfg = SenaNativePrefs.loadConfig(this)
            val lastZh = ImeKeyboardLayout.fromWire(curCfg.lastChineseLayout)
            val next = ImeKeyboardLayout.nextChineseOrEnglishToggle(activeLayout, lastZh)
            activeLayout = next
            val updated = SenaNativePrefs.updateImeLayout(this, next)
            rebuildKeyboardDeck(updated)
            refreshToolbarBadges(updated)
        })

        val commaChar = if (isEnglish) "," else "，"
        row4.addView(makeKeyButton(commaChar, weight = 0.95f, bgHex = "#DFDBD0", textSp = 15f) {
            onDigitOrPunctuationPressed(commaChar)
        })

        val spaceTitle = "星奈 · ${activeLayout.displayLabel(cfg.isEn)}"
        row4.addView(makeKeyButton(spaceTitle, weight = 3.6f, bgHex = "#FFFFFF", textSp = 12.5f) {
            onSpacePressed()
        })

        val periodChar = if (isEnglish) "." else "。"
        row4.addView(makeKeyButton(periodChar, weight = 0.95f, bgHex = "#DFDBD0", textSp = 15f) {
            onDigitOrPunctuationPressed(periodChar)
        })

        row4.addView(
            makeKeyButton(
                label = if (cfg.isEn) "↵ Send" else "↵ 发送",
                weight = 1.55f,
                bgHex = "#0284C7",
                textHex = "#FFFFFF",
                textSp = 13f
            ) {
                onEnterPressed()
            }
        )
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
                dp(168)
            )
        }

        // Left Column: YuyanIme-style T9 Syllable Disambiguation Filter / Punctuation Sidebar
        val leftScroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            background = roundedBg("#E4E0D5", "#18181B25", cornerDp = 9)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1.05f).apply {
                marginEnd = dp(4)
            }
        }
        val leftCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(3), dp(3), dp(3), dp(3))
        }
        val snap = pinyinEngine.decodeCurrent(ImeKeyboardLayout.T9_PINYIN)
        val sideItems = if (snap.t9SidebarSyllables.isNotEmpty()) {
            snap.t9SidebarSyllables
        } else {
            listOf("，", "。", "？", "！", "：", "--ar", "/")
        }
        for (item in sideItems) {
            val isSyl = snap.t9SidebarSyllables.isNotEmpty()
            leftCol.addView(TextView(this).apply {
                text = item
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                setTypeface(null, Typeface.BOLD)
                setTextColor(Color.parseColor(if (isSyl) "#0369A1" else "#334155"))
                background = roundedBg("#FAF8F3", "#1A181B25", cornerDp = 7)
                setPadding(dp(4), dp(8), dp(4), dp(8))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(4) }
                setOnClickListener {
                    SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                    if (isSyl) {
                        applyDecodeSnapshot(pinyinEngine.lockT9SyllableFilter(item, ImeKeyboardLayout.T9_PINYIN))
                    } else {
                        onDigitOrPunctuationPressed(item)
                    }
                }
            })
        }
        leftScroll.addView(leftCol)
        gridArea.addView(leftScroll)

        // Center 3x3 T9 Grid
        val centerCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 3.2f)
        }
        val t9Rows = listOf(
            listOfTriple("1", "@ / .", '1', "2", "ABC", '2', "3", "DEF", '3'),
            listOfTriple("4", "GHI", '4', "5", "JKL", '5', "6", "MNO", '6'),
            listOfTriple("7", "PQRS", '7', "8", "TUV", '8', "9", "WXYZ", '9'),
        )
        for (r in t9Rows) {
            val rowView = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f).apply {
                    bottomMargin = dp(4)
                }
            }
            for ((mainLbl, subLbl, keyCh) in r) {
                rowView.addView(makeT9Cell(mainLbl, subLbl) {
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

        // Right Function Column: Backspace / Re-input / Clear / Enter
        val rightCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1.1f).apply {
                marginStart = dp(2)
            }
        }
        rightCol.addView(makeRepeatableBackspaceButton(weight = 1f, verticalStack = true))
        rightCol.addView(makeVerticalFuncKey(if (cfg.isEn) "Reset" else "重输", "#DFDBD0", "#181B25") {
            if (pinyinEngine.isComposing) {
                clearComposingBuffer()
            } else {
                clearEntireFieldWithUndo()
            }
        })
        rightCol.addView(makeVerticalFuncKey(if (cfg.isEn) "26-Key" else "26键", "#DFDBD0", "#0369A1") {
            commitRawOrFirstBeforeSwitch()
            activeLayout = ImeKeyboardLayout.QWERTY_PINYIN
            val updated = SenaNativePrefs.updateImeLayout(this, activeLayout)
            rebuildKeyboardDeck(updated)
            refreshToolbarBadges(updated)
        })
        outer.addView(gridArea)

        // Bottom Row for T9
        val bottomRow = makeKeyRow(heightDp = 42)
        bottomRow.addView(makeKeyButton("符", weight = 1.1f, bgHex = "#DFDBD0", textSp = 13f) {
            subPanelMode = SubPanelMode.SYMBOLS_AND_EMOJI
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
        })
        bottomRow.addView(makeKeyButton("EN", weight = 1.1f, bgHex = "#DFDBD0", textSp = 13f) {
            commitRawOrFirstBeforeSwitch()
            activeLayout = ImeKeyboardLayout.ENGLISH_QWERTY
            val updated = SenaNativePrefs.updateImeLayout(this, activeLayout)
            rebuildKeyboardDeck(updated)
            refreshToolbarBadges(updated)
        })
        bottomRow.addView(makeKeyButton("0 / 空格", weight = 2.8f, bgHex = "#FFFFFF", textSp = 13f) {
            onSpacePressed()
        })
        bottomRow.addView(makeKeyButton("。", weight = 0.9f, bgHex = "#DFDBD0", textSp = 15f) {
            onDigitOrPunctuationPressed("。")
        })
        bottomRow.addView(
            makeKeyButton(
                label = if (cfg.isEn) "↵ Send" else "↵ 发送",
                weight = 1.4f,
                bgHex = "#0284C7",
                textHex = "#FFFFFF",
                textSp = 13f
            ) {
                onEnterPressed()
            }
        )
        outer.addView(bottomRow)
        return outer
    }

    private fun buildSymbolsAndEmojiDeck(cfg: SyncedConfig): View {
        val wrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBg("#F5F2EB", "#1A181B25", cornerDp = 12)
            setPadding(dp(6), dp(6), dp(6), dp(6))
        }

        val tabs = listOf(
            (if (cfg.isEn) "Punctuation" else "常用标点") to listOf(
                "，", "。", "？", "！", "：", "；", "“", "”", "（", "）",
                "【", "】", "《", "》", "、", "—", "…", "·", "/", "@",
                ",", ".", "?", "!", ":", ";", "\"", "'", "(", ")",
            ),
            (if (cfg.isEn) "AI Prompt" else "AI 提示词符号") to listOf(
                "# ", "## ", "- ", "1. ", "```", "`", "|", "> ", "[", "]",
                "--ar ", "--v ", "--s ", "--no ", "9:16", "16:9", "3:4", "4:3", "85mm", "f/1.8",
                "{", "}", "<", ">", "=", "+", "*", "_", "~", "\\",
            ),
            "Emoji" to listOf(
                "✦", "✨", "🚀", "💡", "🦊", "⭐", "🎯", "📌", "✅", "⚠️",
                "🔥", "🎨", "🎬", "📝", "🔍", "💻", "📱", "🎉", "❤️", "👍",
            ),
        )

        val tabBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(6) }
        }
        tabs.forEachIndexed { idx, (tabTitle, _) ->
            val active = idx == symbolTabIndex
            tabBar.addView(TextView(this).apply {
                text = tabTitle
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(Color.parseColor(if (active) "#0369A1" else "#4A5060"))
                background = roundedBg(
                    if (active) "#E0F2FE" else "#ECE8DF",
                    if (active) "#0EA5E9" else "#18181B25",
                    cornerDp = 8
                )
                setPadding(dp(10), dp(6), dp(10), dp(6))
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = dp(5)
                }
                setOnClickListener {
                    SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                    symbolTabIndex = idx
                    rebuildKeyboardDeck(cfg)
                }
            })
        }
        tabBar.addView(TextView(this).apply {
            text = if (cfg.isEn) "↩ ABC" else "↩ 返回"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = roundedBg("#181B25", "#181B25", cornerDp = 8)
            setPadding(dp(11), dp(6), dp(11), dp(6))
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                subPanelMode = SubPanelMode.MAIN_KEYBOARD
                rebuildKeyboardDeck(cfg)
            }
        })
        wrap.addView(tabBar)

        val tokens = tabs[symbolTabIndex.coerceIn(0, tabs.lastIndex)].second
        val cols = 5
        var idx = 0
        while (idx < tokens.size) {
            val row = makeKeyRow(heightDp = 39)
            for (c in 0 until cols) {
                val tok = tokens.getOrNull(idx + c)
                if (tok != null) {
                    row.addView(makeKeyButton(tok, weight = 1f, bgHex = "#FFFFFF", textSp = 13f) {
                        commitDirectText(tok)
                    })
                } else {
                    row.addView(View(this).apply {
                        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
                    })
                }
            }
            wrap.addView(row)
            idx += cols
        }
        return wrap
    }

    private fun buildQuickSnippetsDeck(cfg: SyncedConfig): View {
        val isEn = cfg.isEn
        val snippets = if (isEn) {
            listOf(
                "Give a step-by-step executable plan",
                "Include measurable acceptance criteria",
                "Output clean production-ready code without pseudocode",
                "Analyze edge cases & concurrency risks",
                "85mm portrait lens, f/1.8 shallow depth of field, cinematic lighting --ar 9:16",
                "Slow push-in tracking shot, natural motion physics --ar 16:9",
            )
        } else {
            listOf(
                "请分步骤给出可直接落地的可执行方案",
                "附带可量化的验收标准（Acceptance Criteria）",
                "严禁玩具伪代码，给出完整可编译的生产级实现与异常处理",
                "区分事实与假设，指出边界风险与反例",
                "85mm 人像焦段，f/1.8 柔和景深，电影级体积光 --ar 9:16",
                "镜头缓慢推进跟拍，自然流体与物理惯性连贯稳定 --ar 16:9",
            )
        }

        val wrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBg("#F5F2EB", "#1A181B25", cornerDp = 12)
            setPadding(dp(8), dp(6), dp(8), dp(6))
        }
        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(6) }
        }
        head.addView(TextView(this).apply {
            text = if (isEn) "⚡ Tap to insert high-value prompt constraint:" else "⚡ 点击一键插入高频提示词约束或光学参数："
            setTextColor(Color.parseColor("#4A5060"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTypeface(null, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        head.addView(TextView(this).apply {
            text = if (isEn) "↩ Back" else "↩ 返回键盘"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(null, Typeface.BOLD)
            background = roundedBg("#181B25", "#181B25", cornerDp = 8)
            setPadding(dp(10), dp(5), dp(10), dp(5))
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                subPanelMode = SubPanelMode.MAIN_KEYBOARD
                rebuildKeyboardDeck(cfg)
            }
        })
        wrap.addView(head)

        for (snip in snippets) {
            wrap.addView(TextView(this).apply {
                text = "+ $snip"
                setTextColor(Color.parseColor("#181B25"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                background = roundedBg("#FFFFFF", "#1E181B25", cornerDp = 9)
                setPadding(dp(10), dp(7), dp(10), dp(7))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(5) }
                setOnClickListener {
                    commitDirectText(if (snip.startsWith("--")) " $snip" else snip)
                    subPanelMode = SubPanelMode.MAIN_KEYBOARD
                    rebuildKeyboardDeck(cfg)
                }
            })
        }
        return wrap
    }

    /**
     * In-Keyboard API & Free Quota Drawer:
     * Allows switching between `official_relay` (100/month free) and `deepseek` / `custom` BYOK,
     * plus pasting from clipboard directly inside the IME without launching an external Activity.
     */
    private fun buildInlineApiSettingsDeck(cfg: SyncedConfig): View {
        val isEn = cfg.isEn
        val quota = SenaNativePrefs.loadRelayQuota(this)
        var draftMode = cfg.providerMode

        val wrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBg("#FAF8F3", "#240EA5E9", cornerDp = 12)
            setPadding(dp(10), dp(8), dp(10), dp(8))
        }

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        header.addView(TextView(this).apply {
            text = if (isEn) {
                "🔑 Dual-Track Engine (Free Relay: ${quota.monthlyRemaining}/${quota.monthlyLimit} left)"
            } else {
                "🔑 模型双轨切换（官方免费剩余 ${quota.monthlyRemaining}/${quota.monthlyLimit} 次 · 今日余 ${quota.dailyRemaining} 次）"
            }
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTypeface(null, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        header.addView(TextView(this).apply {
            text = "✕"
            setTextColor(Color.parseColor("#686E80"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setPadding(dp(8), dp(2), dp(4), dp(2))
            setOnClickListener {
                subPanelMode = SubPanelMode.MAIN_KEYBOARD
                rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
            }
        })
        wrap.addView(header)

        val valueDisplay = TextView(this).apply {
            setTextColor(Color.parseColor("#334155"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            background = roundedBg("#FFFFFF", "#22181B25", cornerDp = 8)
            setPadding(dp(9), dp(7), dp(9), dp(7))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(6) }
        }

        val tabRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(6) }
        }
        val relayTab = TextView(this)
        val byokTab = TextView(this)

        fun refreshDrawerState() {
            val isRelay = draftMode == "official_relay"
            relayTab.apply {
                text = if (isEn) "🎁 Free Relay (100/mo)" else "🎁 官方免费 (100次/月)"
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setTypeface(null, if (isRelay) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(Color.parseColor(if (isRelay) "#7C3AED" else "#4A5060"))
                background = roundedBg(if (isRelay) "#F3E8FF" else "#ECE8DF", if (isRelay) "#8B5CF6" else "#18181B25", 8)
                setPadding(dp(8), dp(6), dp(8), dp(6))
            }
            byokTab.apply {
                text = if (isEn) "⚡ Own Key (Unlimited)" else "⚡ 自带 DeepSeek Key"
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setTypeface(null, if (!isRelay) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(Color.parseColor(if (!isRelay) "#0369A1" else "#4A5060"))
                background = roundedBg(if (!isRelay) "#E0F2FE" else "#ECE8DF", if (!isRelay) "#0EA5E9" else "#18181B25", 8)
                setPadding(dp(8), dp(6), dp(8), dp(6))
            }
            val live = SenaNativePrefs.loadConfig(this@SenaCompanionImeService)
            if (isRelay) {
                val url = live.effectiveRelayUrl()
                valueDisplay.text = if (url.isNotEmpty()) {
                    "当前网关：$url\n（如复制了新网关 https:// 地址，点下方「从剪贴板填入」即可更新）"
                } else {
                    "尚未注入默认网关地址：请先复制部署好的 relay-gateway HTTPS 域名，再点下方「从剪贴板填入」"
                }
            } else {
                val masked = if (live.apiKey.length >= 10) {
                    live.apiKey.take(6) + "••••••••" + live.apiKey.takeLast(4)
                } else if (live.apiKey.isNotEmpty()) {
                    "已配置密钥"
                } else {
                    "尚未填写（先复制 sk-... 密钥，再点下方「从剪贴板填入」即刻生效，免跳出当前聊天）"
                }
                valueDisplay.text = "DeepSeek API Key：$masked"
            }
        }

        relayTab.layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginEnd = dp(6)
        }
        byokTab.layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)

        relayTab.setOnClickListener {
            SenaHapticEngine.onLightTap(this, it)
            draftMode = "official_relay"
            val updated = SenaNativePrefs.loadConfig(this).copy(providerMode = "official_relay")
            SenaNativePrefs.saveConfig(this, updated)
            refreshDrawerState()
            refreshToolbarBadges(updated)
        }
        byokTab.setOnClickListener {
            SenaHapticEngine.onLightTap(this, it)
            draftMode = "deepseek"
            val updated = SenaNativePrefs.loadConfig(this).copy(
                providerMode = "deepseek",
                apiBaseUrl = "https://api.deepseek.com",
                modelName = "deepseek-chat",
            )
            SenaNativePrefs.saveConfig(this, updated)
            refreshDrawerState()
            refreshToolbarBadges(updated)
        }
        tabRow.addView(relayTab)
        tabRow.addView(byokTab)
        wrap.addView(tabRow)
        wrap.addView(valueDisplay)

        // Skin Quick Switcher inside drawer (all 5 v2.2.0 skins!)
        val skinScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(6) }
        }
        val skinRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (skin in SenaNativePrefs.SKINS_CATALOG) {
            val activeSkin = SenaNativePrefs.loadConfig(this).skin == skin.id
            skinRow.addView(TextView(this).apply {
                text = if (isEn) skin.nameEn else skin.nameZh
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                setTypeface(null, if (activeSkin) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(Color.parseColor(if (activeSkin) "#0369A1" else "#4A5060"))
                background = roundedBg(if (activeSkin) "#E0F2FE" else "#FFFFFF", if (activeSkin) "#0EA5E9" else "#1C181B25", 999)
                setPadding(dp(9), dp(4), dp(9), dp(4))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(5) }
                setOnClickListener {
                    SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                    val nextCfg = SenaNativePrefs.loadConfig(this@SenaCompanionImeService).copy(skin = skin.id)
                    SenaNativePrefs.saveConfig(this@SenaCompanionImeService, nextCfg)
                    peekingAvatar?.loadSkinSprite(skin.id)
                    rebuildKeyboardDeck(nextCfg)
                }
            })
        }
        skinScroll.addView(skinRow)
        wrap.addView(skinScroll)

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }

        val pasteSaveBtn = Button(this).apply {
            text = if (isEn) "📋 Paste From Clipboard & Save" else "📋 从剪贴板填入网关/Key并保存"
            isAllCaps = false
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTextColor(Color.WHITE)
            background = roundedBg("#0284C7", "#0284C7", cornerDp = 9)
            layoutParams = LinearLayout.LayoutParams(0, dp(36), 1.6f).apply { marginEnd = dp(6) }
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@SenaCompanionImeService, this)
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                val clip = cm?.primaryClip?.getItemAt(0)?.coerceToText(this@SenaCompanionImeService)?.toString()?.trim().orEmpty()
                if (clip.isEmpty()) {
                    statusStrip?.text = "✦ 剪贴板为空，请先复制 https:// 网关域名或 sk-... 密钥"
                    return@setOnClickListener
                }
                val live = SenaNativePrefs.loadConfig(this@SenaCompanionImeService)
                val updated = if (clip.startsWith("http://") || clip.startsWith("https://")) {
                    draftMode = "official_relay"
                    live.copy(providerMode = "official_relay", officialRelayUrl = clip)
                } else {
                    draftMode = "deepseek"
                    live.copy(
                        providerMode = "deepseek",
                        apiBaseUrl = "https://api.deepseek.com",
                        modelName = "deepseek-chat",
                        apiKey = clip,
                    )
                }
                SenaNativePrefs.saveConfig(this@SenaCompanionImeService, updated)
                refreshDrawerState()
                refreshToolbarBadges(updated)
                refreshTopBarModeAndButtons()
                statusStrip?.text = "✨ 已保存接口配置！现在可直接点右上角「✦ 一键优化」"
            }
        }
        val doneBtn = Button(this).apply {
            text = if (isEn) "Done ✓" else "返回打字 ✓"
            isAllCaps = false
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTextColor(Color.parseColor("#181B25"))
            background = roundedBg("#FFFFFF", "#28181B25", cornerDp = 9)
            layoutParams = LinearLayout.LayoutParams(0, dp(36), 1f)
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                subPanelMode = SubPanelMode.MAIN_KEYBOARD
                rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
            }
        }
        btnRow.addView(pasteSaveBtn)
        btnRow.addView(doneBtn)
        wrap.addView(btnRow)

        refreshDrawerState()
        return wrap
    }

    // =========================================================================
    // Keystroke & Pinyin Composing Dispatch
    // =========================================================================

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
        val snap = pinyinEngine.appendKey(ch, activeLayout)
        applyDecodeSnapshot(snap)
        if (activeLayout == ImeKeyboardLayout.T9_PINYIN && subPanelMode == SubPanelMode.MAIN_KEYBOARD) {
            // Refresh T9 left syllable sidebar dynamically
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
        }
    }

    private fun onDigitOrPunctuationPressed(token: String) {
        notifyCompanionKeystroke()
        if (pinyinEngine.isComposing) {
            val (committed, _) = pinyinEngine.chooseCandidate(0, activeLayout)
            pinyinEngine.clear()
            val ic = currentInputConnection
            ic?.beginBatchEdit()
            ic?.commitText(committed + token, 1)
            ic?.endBatchEdit()
            applyDecodeSnapshot(pinyinEngine.decodeCurrent(activeLayout))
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
            // Commit raw ASCII letters on Enter (standard Chinese IME behavior for typing English inline!)
            val raw = pinyinEngine.currentRawBuffer()
            pinyinEngine.clear()
            ic.commitText(raw, 1)
            applyDecodeSnapshot(pinyinEngine.decodeCurrent(activeLayout))
            if (activeLayout == ImeKeyboardLayout.T9_PINYIN) {
                rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
            }
            return
        }
        if (!this.sendDefaultEditorAction(true)) {
            ic.commitText("\n", 1)
        }
    }

    private fun handleBackspaceTap() {
        SenaHapticEngine.onKeystroke(this, rootContainer)
        notifyCompanionKeystroke()
        if (pinyinEngine.isComposing) {
            pinyinEngine.backspace(activeLayout)
            applyDecodeSnapshot(pinyinEngine.decodeCurrent(activeLayout))
            if (activeLayout == ImeKeyboardLayout.T9_PINYIN && subPanelMode == SubPanelMode.MAIN_KEYBOARD) {
                rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
            }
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
        if (activeLayout == ImeKeyboardLayout.T9_PINYIN && subPanelMode == SubPanelMode.MAIN_KEYBOARD) {
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
        }
    }

    private fun applyDecodeSnapshot(snap: DecodeSnapshot, skipIcComposingUpdate: Boolean = false) {
        val ic = currentInputConnection
        if (snap.rawBuffer.isEmpty()) {
            if (!skipIcComposingUpdate) {
                ic?.finishComposingText()
            }
            composingRightWrap?.visibility = View.GONE
            companionRightWrap?.visibility = View.VISIBLE
            candidateRow?.removeAllViews()
            return
        }

        if (!skipIcComposingUpdate) {
            ic?.setComposingText(snap.displayComposing, 1)
        }
        companionRightWrap?.visibility = View.GONE
        composingRightWrap?.visibility = View.VISIBLE
        composingSyllableTv?.text = snap.displayComposing

        val row = candidateRow ?: return
        row.removeAllViews()
        snap.candidates.forEachIndexed { idx, cand ->
            val isPrimary = idx == 0
            row.addView(TextView(this).apply {
                text = cand.text
                setTextSize(TypedValue.COMPLEX_UNIT_SP, if (isPrimary) 15f else 14f)
                setTypeface(null, if (isPrimary) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(Color.parseColor(if (isPrimary) "#0284C7" else "#181B25"))
                background = if (isPrimary) {
                    roundedBg("#E0F2FE", "#550EA5E9", cornerDp = 8)
                } else {
                    roundedBg("#F7F4EE", "#14181B25", cornerDp = 8)
                }
                setPadding(dp(10), dp(5), dp(10), dp(5))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(5) }
                setOnClickListener {
                    SenaHapticEngine.onKeystroke(this@SenaCompanionImeService, this)
                    selectCandidateAtIndex(idx)
                }
            })
        }
    }

    private fun clearComposingBuffer() {
        pinyinEngine.clear()
        currentInputConnection?.commitText("", 1)
        applyDecodeSnapshot(pinyinEngine.decodeCurrent(activeLayout))
        if (activeLayout == ImeKeyboardLayout.T9_PINYIN && subPanelMode == SubPanelMode.MAIN_KEYBOARD) {
            rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this))
        }
    }

    private fun commitRawOrFirstBeforeSwitch() {
        if (!pinyinEngine.isComposing) return
        val ic = currentInputConnection
        val (firstText, _) = pinyinEngine.chooseCandidate(0, activeLayout)
        pinyinEngine.clear()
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
            if (prev == WallClingState.CLING_SUGGEST_READY) {
                refreshStatusBannerText(SenaNativePrefs.loadConfig(this))
            }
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

        icController.onStartEditorSession(info)
        val enterState = clingController.onWindowShown(
            packageName = info?.packageName.orEmpty(),
            nowMs = System.currentTimeMillis(),
        )
        peekingAvatar?.applySkinAndState(cfg.skin, enterState)

        subPanelMode = SubPanelMode.MAIN_KEYBOARD
        rebuildKeyboardDeck(cfg)
        refreshRoleChipStyles()
        refreshToolbarBadges(cfg)
        applyDecodeSnapshot(pinyinEngine.decodeCurrent(activeLayout), skipIcComposingUpdate = true)
        refreshStatusBannerText(cfg)
        refreshTopBarModeAndButtons()

        mainHandler.removeCallbacks(idleWatchdogRunnable)
        mainHandler.postDelayed(idleWatchdogRunnable, 500L)
    }

    override fun onFinishInputView(finishingInput: Boolean) {
        mainHandler.removeCallbacks(idleWatchdogRunnable)
        mainHandler.removeCallbacks(backspaceRepeatRunnable)
        pinyinEngine.clear()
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

    private fun triggerInPlaceOptimize() {
        val cfg = SenaNativePrefs.loadConfig(this)
        val isEn = cfg.isEn

        if (isOptimizingNow) {
            activeCancel?.set(true)
            isOptimizingNow = false
            val aborted = clingController.onCastAbortedOrFailed(System.currentTimeMillis())
            peekingAvatar?.applyWallClingState(aborted)
            statusStrip?.text = if (isEn) "✦ Cancelled — original draft kept" else "✦ 已取消施法，原输入框草稿毫发无损"
            refreshTopBarModeAndButtons()
            return
        }

        if (!SenaNativePrefs.isUserUnlocked(this)) {
            statusStrip?.text = "🔒 手机重启后尚未解锁屏幕，解锁后即可使用一键优化"
            return
        }

        if (icController.isProtectedField) {
            statusStrip?.text = if (isEn) {
                "🔒 Protected password/terminal field — Sena never reads sensitive inputs."
            } else {
                "🔒 密码框或终端受安全沙箱保护，星奈绝不读取或改写内容。"
            }
            return
        }

        if (!cfg.isReadyToOptimize) {
            subPanelMode = SubPanelMode.INLINE_API_DRAWER
            rebuildKeyboardDeck(cfg)
            statusStrip?.text = if (isEn) {
                "✦ Tap below to paste Relay URL or your API Key once to activate!"
            } else {
                "✦ 请在下方内嵌面板粘贴网关地址或 API Key，无需跳出当前聊天即可开启！"
            }
            return
        }

        // Flush any uncommitted Pinyin syllable first so half-typed ASCII never leaks into prompt!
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
            statusStrip?.text = if (isEn) {
                "✦ Input box is empty — type a rough idea first, then tap Optimize!"
            } else {
                "✦ 当前输入框为空，先用星奈打几个字写出想法，再点「✦ 一键优化」吧～"
            }
            return
        }

        val cancel = AtomicBoolean(false)
        activeCancel = cancel
        isOptimizingNow = true
        SenaNativePrefs.recordRoleUsageIfExplicit(this, selectedRoleId)
        val castState = clingController.onStartCasting(System.currentTimeMillis())
        peekingAvatar?.applyWallClingState(castState)
        statusStrip?.text = if (isEn) {
            "✦ Sena is rewriting in place… (tap Cancel anytime)"
        } else {
            "✦ 星奈正在原地施法重构提示词…（再点一次右上角可随时取消）"
        }
        refreshTopBarModeAndButtons()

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
                            statusStrip?.text = "✦ 匹配专家：$roleTitle（流式重构中…）"
                        }
                    }
                },
                onPartialUpdate = { partial ->
                    val now = System.currentTimeMillis()
                    if (now - lastPreviewMs >= 120L) {
                        lastPreviewMs = now
                        val oneLine = partial.replace('\n', ' ').take(46)
                        mainHandler.post {
                            if (!cancel.get()) {
                                statusStrip?.text = "✦ $oneLine…"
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
                    refreshToolbarBadges(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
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
                            statusStrip?.text = if (isEn) {
                                "✨ Replaced in place! Tap ↶ Undo within 8s to restore original."
                            } else {
                                "✨ 已原地替换为专业提示词！8 秒内点「↶ 撤回」可无损还原原稿"
                            }
                        }
                        WriteBackOutcome.SessionChangedFallbackToClipboard,
                        WriteBackOutcome.TruncatedFallbackToClipboard,
                        WriteBackOutcome.ConnectionFailedFallbackToClipboard -> {
                            copyToSystemClipboard(res.optimizedPrompt)
                            statusStrip?.text = if (isEn) {
                                "✨ Focus changed — result copied safely to clipboard (tap Paste)!"
                            } else {
                                "✨ 输入框焦点已变更，为防误写已安全存入剪贴板，点「📋 粘贴」即可使用"
                            }
                        }
                    }
                } else {
                    val failState = clingController.onCastAbortedOrFailed(System.currentTimeMillis())
                    peekingAvatar?.applyWallClingState(failState)
                    statusStrip?.text = res.error ?: "✦ 优化未完成，原输入框内容保留不变"
                    if (res.needsEndpointSetup) {
                        subPanelMode = SubPanelMode.INLINE_API_DRAWER
                        rebuildKeyboardDeck(SenaNativePrefs.loadConfig(this@SenaCompanionImeService))
                    }
                }
                refreshTopBarModeAndButtons()
            }
        }
    }

    private fun performUndoInPlace() {
        val ok = icController.performLosslessUndo(currentInputConnection)
        mainHandler.removeCallbacks(clearUndoUiRunnable)
        val isEn = SenaNativePrefs.loadConfig(this).isEn
        if (ok) {
            statusStrip?.text = if (isEn) "✦ Original draft restored." else "✦ 已无损恢复原输入框草稿。"
        }
        refreshTopBarModeAndButtons()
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
        refreshTopBarModeAndButtons()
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
    // View Helpers & Styling
    // =========================================================================

    private fun rebuildRoleChips(roleRow: LinearLayout, cfg: SyncedConfig) {
        roleRow.removeAllViews()
        roleChipMap.clear()
        for (role in SenaNativePrefs.orderedQuickRoleOptions(this, cfg)) {
            val chip = TextView(this).apply {
                text = role.displayShort(cfg.isEn)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                setPadding(dp(8), dp(4), dp(8), dp(4))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(4) }
                setOnClickListener {
                    SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                    selectedRoleId = role.id
                    SenaNativePrefs.setSelectedQuickRole(this@SenaCompanionImeService, role.id)
                    refreshRoleChipStyles()
                    statusStrip?.text = "✦ ${role.displayTitle(cfg.isEn)}"
                }
            }
            roleChipMap[role.id] = chip
            roleRow.addView(chip)
        }
        refreshRoleChipStyles()
    }

    private fun refreshRoleChipStyles() {
        for ((id, tv) in roleChipMap) {
            val active = id == selectedRoleId
            tv.setTextColor(Color.parseColor(if (active) "#0369A1" else "#4A5060"))
            tv.setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
            tv.background = if (active) {
                roundedBg("#1E0EA5E9", "#0EA5E9", cornerDp = 999)
            } else {
                roundedBg("#F3F0EA", "#16181B25", cornerDp = 999)
            }
        }
    }

    private fun refreshStatusBannerText(cfg: SyncedConfig) {
        if (isOptimizingNow) return
        statusStrip?.text = when {
            icController.isProtectedField -> if (cfg.isEn) {
                "🔒 Password / security field — Sena companion stays silent & local."
            } else {
                "🔒 检测到密码或安全输入框，星奈自动静默保护，绝不读取内容。"
            }
            !SenaNativePrefs.isUserUnlocked(this) ->
                "🔒 锁屏保护模式：本地中英打字正常可用，解锁后开启 AI 一键优化"
            else -> if (cfg.isEn) {
                "✦ Sena IME ready — type draft & tap Optimize to rewrite in place (8s Undo)"
            } else {
                "✦ 星奈伴写中：直接打字输入草稿，点右上角「✦ 一键优化」原地改写（8 秒可撤回）"
            }
        }
    }

    private fun refreshTopBarModeAndButtons() {
        val cfg = SenaNativePrefs.loadConfig(this)
        val isEn = cfg.isEn
        val canUndo = icController.canUndoNow()
        undoBtn?.visibility = if (canUndo && !isOptimizingNow) View.VISIBLE else View.GONE

        val locked = icController.isProtectedField || !SenaNativePrefs.isUserUnlocked(this)
        optimizeBtn?.apply {
            isEnabled = !locked
            alpha = if (locked) 0.45f else 1.0f
            text = if (isOptimizingNow) {
                if (isEn) "✕ Cancel" else "✕ 取消"
            } else {
                if (isEn) "✦ Optimize" else "✦ 一键优化"
            }
            background = if (isOptimizingNow) {
                roundedBg("#DC2626", "#DC2626", cornerDp = 999)
            } else {
                roundedBg("#0284C7", "#0284C7", cornerDp = 999)
            }
        }
    }

    private fun refreshQwertyLetterCase() {
        val upper = activeLayout == ImeKeyboardLayout.ENGLISH_QWERTY && shiftState != ShiftState.OFF
        for ((ch, tv) in qwertyLetterViews) {
            tv.text = if (upper) ch.uppercaseChar().toString() else ch.toString()
        }
    }

    private fun makeKeyRow(heightDp: Int): LinearLayout =
        LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(heightDp)
            ).apply { bottomMargin = dp(5) }
        }

    private fun makeLetterKey(baseLower: Char): TextView {
        return TextView(this).apply {
            text = baseLower.toString()
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
            setTypeface(null, Typeface.NORMAL)
            setTextColor(Color.parseColor("#181B25"))
            background = roundedBg("#FFFFFF", "#1F181B25", cornerDp = 7)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                marginStart = dp(2)
                marginEnd = dp(2)
            }
            setOnTouchListener { v, ev ->
                if (ev.actionMasked == MotionEvent.ACTION_DOWN) {
                    v.alpha = 0.72f
                    SenaHapticEngine.onKeystroke(this@SenaCompanionImeService, v)
                    onLetterKeyPressed(baseLower)
                    true
                } else if (ev.actionMasked == MotionEvent.ACTION_UP || ev.actionMasked == MotionEvent.ACTION_CANCEL) {
                    v.alpha = 1.0f
                    true
                } else {
                    false
                }
            }
        }
    }

    private fun makeKeyButton(
        label: String,
        weight: Float,
        bgHex: String = "#FFFFFF",
        textHex: String = "#181B25",
        textSp: Float = 14f,
        onTap: () -> Unit,
    ): TextView {
        return TextView(this).apply {
            text = label
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, textSp)
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(textHex))
            background = roundedBg(bgHex, "#22181B25", cornerDp = 7)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, weight).apply {
                marginStart = dp(2)
                marginEnd = dp(2)
            }
            setOnTouchListener { v, ev ->
                if (ev.actionMasked == MotionEvent.ACTION_DOWN) {
                    v.alpha = 0.75f
                    SenaHapticEngine.onKeystroke(this@SenaCompanionImeService, v)
                    onTap()
                    true
                } else if (ev.actionMasked == MotionEvent.ACTION_UP || ev.actionMasked == MotionEvent.ACTION_CANCEL) {
                    v.alpha = 1.0f
                    true
                } else {
                    false
                }
            }
        }
    }

    private fun makeRepeatableBackspaceButton(weight: Float, verticalStack: Boolean = false): TextView {
        return TextView(this).apply {
            text = "⌫"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#181B25"))
            background = roundedBg("#DFDBD0", "#22181B25", cornerDp = 7)
            layoutParams = if (verticalStack) {
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, weight).apply {
                    bottomMargin = dp(4)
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
                        v.alpha = 0.72f
                        handleBackspaceTap()
                        mainHandler.removeCallbacks(backspaceRepeatRunnable)
                        mainHandler.postDelayed(backspaceRepeatRunnable, 360L)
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
    }

    private fun makeT9Cell(digit: String, letters: String, onTap: () -> Unit): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = roundedBg("#FFFFFF", "#1F181B25", cornerDp = 8)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                marginStart = dp(2)
                marginEnd = dp(2)
            }
            addView(TextView(this@SenaCompanionImeService).apply {
                text = letters
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
                setTypeface(null, Typeface.BOLD)
                setTextColor(Color.parseColor("#181B25"))
            })
            addView(TextView(this@SenaCompanionImeService).apply {
                text = digit
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
                setTextColor(Color.parseColor("#94A3B8"))
            })
            setOnTouchListener { v, ev ->
                if (ev.actionMasked == MotionEvent.ACTION_DOWN) {
                    v.alpha = 0.74f
                    SenaHapticEngine.onKeystroke(this@SenaCompanionImeService, v)
                    onTap()
                    true
                } else if (ev.actionMasked == MotionEvent.ACTION_UP || ev.actionMasked == MotionEvent.ACTION_CANCEL) {
                    v.alpha = 1.0f
                    true
                } else {
                    false
                }
            }
        }
    }

    private fun makeVerticalFuncKey(label: String, bgHex: String, textHex: String, onTap: () -> Unit): TextView {
        return TextView(this).apply {
            text = label
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(textHex))
            background = roundedBg(bgHex, "#22181B25", cornerDp = 7)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f).apply {
                bottomMargin = dp(4)
            }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@SenaCompanionImeService, this)
                onTap()
            }
        }
    }

    private fun makeToolbarPill(label: String, onTap: (View) -> Unit): TextView {
        return TextView(this).apply {
            text = label
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#334155"))
            background = roundedBg("#F7F4EE", "#1E181B25", cornerDp = 8)
            setPadding(dp(8), dp(4), dp(8), dp(4))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(5) }
            setOnClickListener { onTap(this) }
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

    private fun roundedBg(fillHex: String, strokeHex: String, cornerDp: Int): GradientDrawable =
        GradientDrawable().apply {
            setColor(Color.parseColor(fillHex))
            cornerRadius = dp(cornerDp).toFloat()
            setStroke(dp(1), Color.parseColor(strokeHex))
        }

    override fun onDestroy() {
        activeCancel?.set(true)
        mainHandler.removeCallbacksAndMessages(null)
        peekingAvatar?.releaseMemoryOnTrim()
        worker.shutdownNow()
        super.onDestroy()
    }
}
