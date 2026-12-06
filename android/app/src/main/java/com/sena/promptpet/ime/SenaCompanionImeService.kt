package com.sena.promptpet.ime

import android.content.ClipboardManager
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.inputmethodservice.InputMethodService
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.ExtractedTextRequest
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputMethodManager
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import com.sena.promptpet.core.PromptCompilerEngine
import com.sena.promptpet.core.PromptHistoryStore
import com.sena.promptpet.core.SenaNativePrefs
import com.sena.promptpet.core.SenaTactileAudioEngine
import com.sena.promptpet.ui.PeekingSenaView
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Milestone 2 — 48dp Peeking AI Companion Keyboard (`InputMethodService`).
 *
 * - Automatically detects any focused editable input box across Android via `onStartInputView`,
 *   with zero polling and automatic D-06 password-field isolation (`isPasswordInputField`).
 * - Top 48dp Peeking Bar shows Sena gripping the ledge + scrollable expert role chips +
 *   1-tap "✦ 优化" (rewriting the focused input box in place via `InputConnection`) +
 *   an 8-second "↶ 撤回" lossless undo button!
 * - Built-in feather-light `HapticFeedback` + `🪨 石子音 / 🎐 八音盒 / 🔇 静音` quick pills synced
 *   bidirectionally with the Main Workbench.
 */
class SenaCompanionImeService : InputMethodService() {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private var activeCancel: AtomicBoolean? = null

    private var selectedRoleId: String = "auto"
    private var isPasswordProtected: Boolean = false
    private var isOptimizingNow: Boolean = false

    private var undoOriginalText: String? = null
    private var undoExpireAtMs: Long = 0L

    private var peekingAvatar: PeekingSenaView? = null
    private var statusStrip: TextView? = null
    private var optimizeBtn: TextView? = null
    private var undoBtn: TextView? = null
    private var soundToggleChip: TextView? = null
    private var hapticToggleChip: TextView? = null
    private val roleChipMap = mutableMapOf<String, TextView>()

    private val clearUndoRunnable = Runnable {
        undoOriginalText = null
        undoExpireAtMs = 0L
        refreshActionButtons()
    }

    private fun dp(v: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            v.toFloat(),
            resources.displayMetrics
        ).toInt()

    override fun onCreateInputView(): View {
        val cfg = SenaNativePrefs.loadConfig(this)
        val isEn = cfg.isEn
        selectedRoleId = SenaNativePrefs.getSelectedQuickRole(this)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#F5F2EB"))
            setPadding(dp(8), dp(4), dp(8), dp(10))
        }

        // 1. Top 48dp Peeking Sena Bar (Avatar + Scrollable Role Chips + Optimize / Undo)
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = roundedBg("#FCFAF6", "#20181B25", cornerDp = 14)
            setPadding(dp(6), dp(2), dp(6), dp(2))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(48)
            )
        }

        val avatar = PeekingSenaView(this, PeekingSenaView.Mode.IME_PEEKING_BAR).apply {
            loadSkinSprite(cfg.skin)
            layoutParams = LinearLayout.LayoutParams(dp(48), dp(44))
            setOnClickListener {
                SenaTactileAudioEngine.onLightTap(this@SenaCompanionImeService, this)
                setCastingPulse(true)
                postDelayed({ if (!isOptimizingNow) setCastingPulse(false) }, 900L)
            }
        }
        peekingAvatar = avatar
        topBar.addView(avatar)

        val roleScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = dp(4)
                marginEnd = dp(6)
            }
        }
        val roleRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        roleChipMap.clear()
        for (role in SenaNativePrefs.orderedQuickRoleOptions(this, cfg)) {
            val chip = TextView(this).apply {
                text = role.displayShort(isEn)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setPadding(dp(9), dp(5), dp(9), dp(5))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(5) }
                setOnClickListener {
                    SenaTactileAudioEngine.onLightTap(this@SenaCompanionImeService, this)
                    selectedRoleId = role.id
                    SenaNativePrefs.setSelectedQuickRole(this@SenaCompanionImeService, role.id)
                    refreshRoleChipStyles()
                    statusStrip?.text = "✦ ${role.displayTitle(isEn)}"
                }
            }
            roleChipMap[role.id] = chip
            roleRow.addView(chip)
        }
        refreshRoleChipStyles()
        roleScroll.addView(roleRow)
        topBar.addView(roleScroll)

        val undoPill = TextView(this).apply {
            text = if (isEn) "↶ Undo" else "↶ 撤回"
            visibility = View.GONE
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#B45309"))
            background = roundedBg("#FEF3C7", "#F59E0B", cornerDp = 999)
            setPadding(dp(10), dp(6), dp(10), dp(6))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(5) }
            setOnClickListener {
                SenaTactileAudioEngine.onActionClick(this@SenaCompanionImeService, this)
                performUndoInPlace()
            }
        }
        undoBtn = undoPill
        topBar.addView(undoPill)

        val optPill = TextView(this).apply {
            text = if (isEn) "✦ Optimize" else "✦ 一键优化"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = roundedBg("#0284C7", "#0284C7", cornerDp = 999)
            setPadding(dp(12), dp(7), dp(12), dp(7))
            setOnClickListener {
                SenaTactileAudioEngine.onActionClick(this@SenaCompanionImeService, this)
                triggerInPlaceOptimize()
            }
        }
        optimizeBtn = optPill
        topBar.addView(optPill)
        root.addView(topBar)

        // 2. Live Status / Hint Strip
        val hintTv = TextView(this).apply {
            text = if (isEn) {
                "✦ Ready — reads current input box & rewrites in place (8s undoable)"
            } else {
                "✦ 已连接当前输入框：点右上角「✦ 一键优化」原地改写（8 秒内可一键撤回）"
            }
            setTextColor(Color.parseColor("#686E80"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setPadding(dp(6), dp(5), dp(6), dp(4))
        }
        statusStrip = hintTv
        root.addView(hintTv)

        // 3. Tactile / Sound Quick Toggles + Prompt Snippet Chips
        val quickTokenScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(6) }
        }
        val quickTokenRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        // In-Keyboard Pebble / Music-Box / Mute Cycling Pill
        val soundChip = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(9), dp(5), dp(9), dp(5))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(5) }
            setOnClickListener {
                val curCfg = SenaNativePrefs.loadConfig(this@SenaCompanionImeService)
                val nextMode = SenaNativePrefs.cycleTypingSoundMode(curCfg.typingSoundMode)
                val updated = SenaNativePrefs.updateTactileAndSoundConfig(
                    context = this@SenaCompanionImeService,
                    typingSoundMode = nextMode
                )
                refreshTactileQuickChips(updated)
                if (updated.hapticEnabled) {
                    SenaTactileAudioEngine.performHaptic(
                        this@SenaCompanionImeService,
                        this,
                        SenaTactileAudioEngine.HapticKind.KEY_TICK,
                        force = true
                    )
                }
                if (nextMode != "off") {
                    SenaTactileAudioEngine.previewSoundMode(
                        this@SenaCompanionImeService,
                        nextMode,
                        updated.musicBoxPiece
                    )
                }
                statusStrip?.text = when (nextMode) {
                    "pebble" -> if (updated.isEn) "✦ Sound: 🪨 Warm Pebble" else "✦ 敲击声效已切至：🪨 温润石子音"
                    "music_box" -> if (updated.isEn) "✦ Sound: 🎐 Crystal Music Box" else "✦ 敲击声效已切至：🎐 清脆八音盒"
                    else -> if (updated.isEn) "✦ Sound: 🔇 Muted" else "✦ 敲击声效已静音（全局同步）"
                }
            }
        }
        soundToggleChip = soundChip
        quickTokenRow.addView(soundChip)

        // In-Keyboard Feather-Light Haptic Toggle Pill
        val vibChip = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(9), dp(5), dp(9), dp(5))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(6) }
            setOnClickListener {
                val curCfg = SenaNativePrefs.loadConfig(this@SenaCompanionImeService)
                val nextVib = !curCfg.hapticEnabled
                val updated = SenaNativePrefs.updateTactileAndSoundConfig(
                    context = this@SenaCompanionImeService,
                    hapticEnabled = nextVib
                )
                refreshTactileQuickChips(updated)
                if (nextVib) {
                    SenaTactileAudioEngine.performHaptic(
                        this@SenaCompanionImeService,
                        this,
                        SenaTactileAudioEngine.HapticKind.ACTION_CLICK,
                        force = true
                    )
                }
                statusStrip?.text = if (nextVib) {
                    if (updated.isEn) "✦ Tactile Haptic: ON" else "✦ 触觉微震动反馈：已开启"
                } else {
                    if (updated.isEn) "✦ Tactile Haptic: OFF" else "✦ 触觉微震动反馈：已关闭"
                }
            }
        }
        hapticToggleChip = vibChip
        quickTokenRow.addView(vibChip)

        val quickSnippets = listOf(
            "--ar 9:16",
            "--ar 16:9",
            "85mm, f/1.8",
            if (isEn) "Step-by-step" else "分步骤给出可执行方案",
            if (isEn) "With acceptance criteria" else "附带量化验收标准",
        )
        for (snip in quickSnippets) {
            val btn = TextView(this).apply {
                text = "+ $snip"
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                setTextColor(Color.parseColor("#4A5060"))
                background = roundedBg("#FFFFFF", "#1E181B25", cornerDp = 8)
                setPadding(dp(9), dp(5), dp(9), dp(5))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(6) }
                setOnClickListener {
                    SenaTactileAudioEngine.onKeystroke(this@SenaCompanionImeService, this)
                    currentInputConnection?.commitText(" $snip", 1)
                }
            }
            quickTokenRow.addView(btn)
        }
        quickTokenScroll.addView(quickTokenRow)
        root.addView(quickTokenScroll)

        // 4. Auxiliary Action Key Deck (Switch back to Pinyin IME / Paste / Clear / Backspace / Send)
        val deckRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(44)
            )
        }

        deckRow.addView(makeDeckButton(if (isEn) "🌐 Switch IME" else "🌐 切回原键盘", weight = 1.25f) { view ->
            SenaTactileAudioEngine.onLightTap(this, view)
            switchBackToRegularKeyboard()
        })
        deckRow.addView(makeDeckButton(if (isEn) "📋 Paste" else "📋 粘贴", weight = 1f) { view ->
            SenaTactileAudioEngine.onLightTap(this, view)
            pasteClipboardIntoInput()
        })
        deckRow.addView(makeDeckButton(if (isEn) "Clear" else "清空", weight = 0.85f) { view ->
            SenaTactileAudioEngine.onLightTap(this, view)
            clearFocusedInputWithUndo()
        })
        deckRow.addView(makeDeckButton("⌫", weight = 0.75f) { view ->
            SenaTactileAudioEngine.onKeystroke(this, view)
            currentInputConnection?.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL))
            currentInputConnection?.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DEL))
        })
        deckRow.addView(
            makeDeckButton(
                label = if (isEn) "↵ Send" else "↵ 发送",
                weight = 1f,
                bgHex = "#181B25",
                textHex = "#FFFFFF"
            ) { view ->
                SenaTactileAudioEngine.onActionClick(this, view)
                val ic = currentInputConnection ?: return@makeDeckButton
                if (!this@SenaCompanionImeService.sendDefaultEditorAction(true)) {
                    ic.commitText("\n", 1)
                }
            }
        )
        root.addView(deckRow)

        refreshTactileQuickChips(cfg)
        refreshActionButtons()
        return root
    }

    override fun onStartInputView(info: EditorInfo?, restarting: Boolean) {
        super.onStartInputView(info, restarting)
        val cfg = SenaNativePrefs.loadConfig(this)
        peekingAvatar?.loadSkinSprite(cfg.skin)
        selectedRoleId = SenaNativePrefs.getSelectedQuickRole(this)
        refreshRoleChipStyles()
        refreshTactileQuickChips(cfg)

        isPasswordProtected = isPasswordField(info)
        if (isPasswordProtected) {
            statusStrip?.text = if (cfg.isEn) {
                "🔒 Password field detected — Sena never reads or uploads passwords."
            } else {
                "🔒 检测到密码/安全输入框，星奈自动静默保护，绝不读取内容。"
            }
        } else {
            statusStrip?.text = if (cfg.isEn) {
                "✦ Connected to input box — tap Optimize to rewrite in place"
            } else {
                "✦ 已感知当前输入框：输入或粘贴草稿后点「✦ 一键优化」原地改写"
            }
        }
        refreshActionButtons()
    }

    private fun refreshTactileQuickChips(cfg: com.sena.promptpet.core.SyncedConfig) {
        val normMode = SenaNativePrefs.normalizeTypingSoundMode(cfg.typingSoundMode)
        soundToggleChip?.apply {
            text = SenaTactileAudioEngine.soundBadgeLabel(normMode, cfg.isEn)
            val active = normMode != "off"
            setTextColor(Color.parseColor(if (active) "#0369A1" else "#686E80"))
            background = roundedBg(
                if (active) "#E0F2FE" else "#ECE9E2",
                if (active) "#0EA5E9" else "#22181B25",
                cornerDp = 8
            )
        }
        hapticToggleChip?.apply {
            text = SenaTactileAudioEngine.hapticBadgeLabel(cfg.hapticEnabled, cfg.isEn)
            setTextColor(Color.parseColor(if (cfg.hapticEnabled) "#047857" else "#686E80"))
            background = roundedBg(
                if (cfg.hapticEnabled) "#ECFDF5" else "#ECE9E2",
                if (cfg.hapticEnabled) "#34D399" else "#22181B25",
                cornerDp = 8
            )
        }
    }

    private fun isPasswordField(info: EditorInfo?): Boolean {
        if (info == null) return false
        val inputType = info.inputType
        val cls = inputType and InputType.TYPE_MASK_CLASS
        val variation = inputType and InputType.TYPE_MASK_VARIATION
        if (cls == InputType.TYPE_CLASS_TEXT) {
            if (variation == InputType.TYPE_TEXT_VARIATION_PASSWORD ||
                variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD ||
                variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
            ) {
                return true
            }
        } else if (cls == InputType.TYPE_CLASS_NUMBER &&
            variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD
        ) {
            return true
        }
        return (info.imeOptions and EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING) != 0 &&
            variation == InputType.TYPE_TEXT_VARIATION_PASSWORD
    }

    private fun readFullInputBoxText(ic: InputConnection): String {
        val extracted = ic.getExtractedText(ExtractedTextRequest(), 0)
        if (extracted?.text != null) {
            return extracted.text.toString()
        }
        val before = ic.getTextBeforeCursor(4000, 0)?.toString().orEmpty()
        val selected = ic.getSelectedText(0)?.toString().orEmpty()
        val after = ic.getTextAfterCursor(4000, 0)?.toString().orEmpty()
        return before + selected + after
    }

    private fun replaceEntireInputBoxText(ic: InputConnection, newText: String) {
        ic.beginBatchEdit()
        try {
            val extracted = ic.getExtractedText(ExtractedTextRequest(), 0)
            if (extracted?.text != null) {
                val len = extracted.text.length
                ic.setSelection(0, len)
                ic.commitText(newText, 1)
            } else {
                val beforeLen = ic.getTextBeforeCursor(4000, 0)?.length ?: 0
                val afterLen = ic.getTextAfterCursor(4000, 0)?.length ?: 0
                ic.deleteSurroundingText(beforeLen, afterLen)
                ic.commitText(newText, 1)
            }
        } finally {
            ic.endBatchEdit()
        }
    }

    private fun triggerInPlaceOptimize() {
        val cfg = SenaNativePrefs.loadConfig(this)
        val isEn = cfg.isEn

        if (isOptimizingNow) {
            activeCancel?.set(true)
            isOptimizingNow = false
            peekingAvatar?.setCastingPulse(false)
            statusStrip?.text = if (isEn) "✦ Cancelled — original draft kept" else "✦ 已取消施法，原输入框草稿保留不变"
            refreshActionButtons()
            return
        }

        if (isPasswordProtected) return

        val ic = currentInputConnection ?: return
        val original = readFullInputBoxText(ic)
        if (original.isBlank()) {
            statusStrip?.text = if (isEn) {
                "✦ Input box is empty — type or paste a draft first"
            } else {
                "✦ 当前输入框为空，请先输入或点下方「粘贴」放入草稿"
            }
            return
        }

        val cancel = AtomicBoolean(false)
        activeCancel = cancel
        isOptimizingNow = true
        SenaNativePrefs.recordRoleUsageIfExplicit(this, selectedRoleId)
        peekingAvatar?.setCastingPulse(true)
        statusStrip?.text = if (isEn) "✦ Sena is rewriting in place…" else "✦ 星奈正在原地重构提示词（再点一次可取消）…"
        refreshActionButtons()

        worker.execute {
            var lastPreviewTime = 0L
            val res = PromptCompilerEngine.streamOptimize(
                rawInput = original,
                selectedRoleId = selectedRoleId,
                thinkingMode = cfg.defaultThinkingMode,
                cfg = cfg,
                cancelFlag = cancel,
                autoAppendMissing = true,
                onRoleMatched = { roleTitle ->
                    mainHandler.post {
                        if (!cancel.get()) {
                            statusStrip?.text = "✦ 匹配角色：$roleTitle（流式生成中…）"
                        }
                    }
                },
                onPartialUpdate = { partial ->
                    val now = System.currentTimeMillis()
                    if (now - lastPreviewTime >= 160L) {
                        lastPreviewTime = now
                        val preview = partial.replace('\n', ' ').take(44)
                        mainHandler.post {
                            if (!cancel.get()) {
                                statusStrip?.text = "✦ $preview…"
                            }
                        }
                    }
                }
            )

            mainHandler.post {
                if (cancel.get()) return@post
                isOptimizingNow = false
                peekingAvatar?.setCastingPulse(false)
                val liveIc = currentInputConnection
                if (res.ok && liveIc != null) {
                    undoOriginalText = original
                    undoExpireAtMs = System.currentTimeMillis() + 8000L
                    mainHandler.removeCallbacks(clearUndoRunnable)
                    mainHandler.postDelayed(clearUndoRunnable, 8000L)

                    replaceEntireInputBoxText(liveIc, res.optimizedPrompt)
                    SenaTactileAudioEngine.onOptimizationSuccess(this@SenaCompanionImeService, optimizeBtn)
                    PromptHistoryStore.recordOptimization(
                        context = this@SenaCompanionImeService,
                        rawDraft = original,
                        optimizedPrompt = res.optimizedPrompt,
                        roleId = res.matchedRoleId,
                        roleTitle = res.matchedRoleTitle,
                        sourceChannel = "ime_keyboard"
                    )
                    statusStrip?.text = if (isEn) {
                        "✨ Replaced in place! Tap Undo within 8s to restore."
                    } else {
                        "✨ 已原地替换为专业提示词！8 秒内可点「↶ 撤回」还原原文"
                    }
                } else {
                    statusStrip?.text = "✦ ${res.error ?: "优化未完成，已保留原文"}"
                }
                refreshActionButtons()
            }
        }
    }

    private fun performUndoInPlace() {
        val backup = undoOriginalText ?: return
        val ic = currentInputConnection ?: return
        mainHandler.removeCallbacks(clearUndoRunnable)
        undoOriginalText = null
        undoExpireAtMs = 0L
        replaceEntireInputBoxText(ic, backup)
        val isEn = SenaNativePrefs.loadConfig(this).isEn
        statusStrip?.text = if (isEn) "✦ Original draft restored." else "✦ 已无损恢复原输入框草稿。"
        refreshActionButtons()
    }

    private fun clearFocusedInputWithUndo() {
        if (isPasswordProtected) return
        val ic = currentInputConnection ?: return
        val cur = readFullInputBoxText(ic)
        if (cur.isBlank()) return
        undoOriginalText = cur
        undoExpireAtMs = System.currentTimeMillis() + 8000L
        mainHandler.removeCallbacks(clearUndoRunnable)
        mainHandler.postDelayed(clearUndoRunnable, 8000L)
        replaceEntireInputBoxText(ic, "")
        refreshActionButtons()
    }

    private fun pasteClipboardIntoInput() {
        val ic = currentInputConnection ?: return
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
        val clip = cm.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty()
        if (clip.isNotEmpty()) {
            ic.commitText(clip, 1)
        }
    }

    private fun switchBackToRegularKeyboard() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            if (switchToPreviousInputMethod()) return
        }
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.showInputMethodPicker()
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

    private fun refreshActionButtons() {
        val isEn = SenaNativePrefs.loadConfig(this).isEn
        val canUndo = undoOriginalText != null && System.currentTimeMillis() < undoExpireAtMs
        undoBtn?.visibility = if (canUndo && !isOptimizingNow) View.VISIBLE else View.GONE

        optimizeBtn?.apply {
            isEnabled = !isPasswordProtected
            alpha = if (isPasswordProtected) 0.45f else 1.0f
            text = when {
                isOptimizingNow -> if (isEn) "✕ Cancel" else "✕ 取消"
                else -> if (isEn) "✦ Optimize" else "✦ 一键优化"
            }
            background = if (isOptimizingNow) {
                roundedBg("#DC2626", "#DC2626", cornerDp = 999)
            } else {
                roundedBg("#0284C7", "#0284C7", cornerDp = 999)
            }
        }
    }

    private fun makeDeckButton(
        label: String,
        weight: Float,
        bgHex: String = "#FFFFFF",
        textHex: String = "#181B25",
        onTap: (View) -> Unit,
    ): TextView {
        return TextView(this).apply {
            text = label
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor(textHex))
            background = roundedBg(bgHex, "#22181B25", cornerDp = 10)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, weight).apply {
                marginEnd = dp(5)
            }
            setOnClickListener { onTap(this) }
        }
    }

    private fun roundedBg(fillHex: String, strokeHex: String, cornerDp: Int): GradientDrawable =
        GradientDrawable().apply {
            setColor(Color.parseColor(fillHex))
            cornerRadius = dp(cornerDp).toFloat()
            setStroke(dp(1), Color.parseColor(strokeHex))
        }

    override fun onDestroy() {
        activeCancel?.set(true)
        mainHandler.removeCallbacksAndMessages(null)
        worker.shutdownNow()
        super.onDestroy()
    }
}
