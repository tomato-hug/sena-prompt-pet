package com.sena.promptpet

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import com.sena.promptpet.core.AudienceMode
import com.sena.promptpet.core.PromptCompilerEngine
import com.sena.promptpet.core.PromptHistoryStore
import com.sena.promptpet.core.SenaHapticEngine
import com.sena.promptpet.core.SenaNativePrefs
import com.sena.promptpet.ui.PeekingSenaView
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Minimalist `ACTION_PROCESS_TEXT` & Share Sheet quick optimizer supporting both
 * `面向人` (H2H natural plain-text polish) and `面向AI` (H2A structured prompt compilation).
 */
class ProcessTextOptimizeActivity : AppCompatActivity() {

    private val worker = Executors.newSingleThreadExecutor()
    private var activeRoundCancel: AtomicBoolean? = null

    private var sourceText: String = ""
    private var isReadOnlySelection: Boolean = true
    private var activeAudienceMode: AudienceMode = AudienceMode.HUMAN
    private var selectedAiRoleId: String = "auto"
    private var selectedHumanRoleId: String = "h2h_auto"
    private var thinkingMode: String = "direct"
    private var latestOptimized: String = ""

    private val currentActiveRoleId: String
        get() = if (activeAudienceMode == AudienceMode.HUMAN) selectedHumanRoleId else selectedAiRoleId

    private lateinit var avatarView: PeekingSenaView
    private lateinit var statusLabel: TextView
    private lateinit var audienceToggleBtn: TextView
    private lateinit var outputView: TextView
    private lateinit var primaryActionBtn: Button
    private lateinit var modeBtn: TextView
    private lateinit var roleRowContainer: LinearLayout
    private val rolePillViews = mutableMapOf<String, TextView>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val cfg = SenaNativePrefs.loadConfig(this)
        activeAudienceMode = AudienceMode.fromWire(cfg.defaultAudienceMode)
        selectedAiRoleId = SenaNativePrefs.getSelectedQuickRole(this)
        selectedHumanRoleId = SenaNativePrefs.getSelectedHumanRole(this)
        thinkingMode = cfg.defaultThinkingMode

        val rawProcessText = intent?.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)?.toString()
        val rawSendText = intent?.getStringExtra(Intent.EXTRA_TEXT)
        sourceText = (rawProcessText ?: rawSendText).orEmpty().trim()
        isReadOnlySelection = if (intent?.action == Intent.ACTION_PROCESS_TEXT) {
            intent.getBooleanExtra(Intent.EXTRA_PROCESS_TEXT_READONLY, false)
        } else {
            true
        }

        if (sourceText.isEmpty()) {
            finish()
            return
        }

        buildBottomSheetUi(cfg.isEn, cfg.skin)
        startStreamingCompile()
    }

    private fun dp(v: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            v.toFloat(),
            resources.displayMetrics
        ).toInt()

    private fun buildBottomSheetUi(isEn: Boolean, skinId: String) {
        val root = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setOnClickListener { cancelAndClose() }
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            isClickable = true
            setPadding(dp(16), dp(14), dp(16), dp(18))
            background = GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadii = floatArrayOf(
                    dp(18).toFloat(), dp(18).toFloat(),
                    dp(18).toFloat(), dp(18).toFloat(),
                    0f, 0f, 0f, 0f
                )
            }
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM
            )
        }

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        avatarView = PeekingSenaView(this).apply {
            loadSkinSprite(skinId)
            layoutParams = LinearLayout.LayoutParams(dp(38), dp(36))
        }
        header.addView(avatarView)

        statusLabel = TextView(this).apply {
            text = if (activeAudienceMode == AudienceMode.HUMAN) {
                if (isEn) "Polishing…" else "正在得体润色…"
            } else {
                if (isEn) "Optimizing…" else "正在优化提示词…"
            }
            setTextColor(Color.parseColor("#111827"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
            setTypeface(typeface, Typeface.BOLD)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = dp(8)
            }
        }
        header.addView(statusLabel)

        audienceToggleBtn = TextView(this).apply {
            setPadding(dp(10), dp(5), dp(10), dp(5))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(null, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(6) }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@ProcessTextOptimizeActivity, this)
                activeAudienceMode = if (activeAudienceMode == AudienceMode.HUMAN) {
                    AudienceMode.AI
                } else {
                    AudienceMode.HUMAN
                }
                refreshModeHeaderAndChips(isEn)
                startStreamingCompile()
            }
        }
        header.addView(audienceToggleBtn)

        modeBtn = TextView(this).apply {
            updateModeBtnText(this, isEn)
            setPadding(dp(10), dp(5), dp(10), dp(5))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTextColor(Color.parseColor("#1677FF"))
            background = surfaceBg("#EBF3FF", cornerDp = 999)
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@ProcessTextOptimizeActivity, this)
                thinkingMode = if (thinkingMode == "deep") "direct" else "deep"
                updateModeBtnText(this, isEn)
                startStreamingCompile()
            }
        }
        header.addView(modeBtn)

        val closeBtn = TextView(this).apply {
            text = "✕"
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#6B7280"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            layoutParams = LinearLayout.LayoutParams(dp(32), dp(32)).apply {
                marginStart = dp(6)
            }
            setOnClickListener { cancelAndClose() }
        }
        header.addView(closeBtn)
        card.addView(header)

        val roleScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }
        roleRowContainer = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        roleScroll.addView(roleRowContainer)
        card.addView(roleScroll)

        val outScroll = ScrollView(this).apply {
            background = surfaceBg("#F5F6F8", cornerDp = 10)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(200)
            ).apply { topMargin = dp(10) }
        }
        outputView = TextView(this).apply {
            text = if (isEn) "Generating…" else "正在生成…"
            setTextColor(Color.parseColor("#111827"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setLineSpacing(0f, 1.38f)
            setTextIsSelectable(true)
        }
        outScroll.addView(outputView)
        card.addView(outScroll)

        val actionRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(12) }
        }

        val copySecondaryBtn = Button(this).apply {
            text = if (isEn) "Copy" else "复制"
            isAllCaps = false
            setTextColor(Color.parseColor("#374151"))
            background = surfaceBg("#F3F4F6", cornerDp = 10)
            stateListAnimator = null
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                dp(42)
            ).apply { marginEnd = dp(8) }
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@ProcessTextOptimizeActivity, this)
                if (latestOptimized.isNotBlank()) {
                    copyText(latestOptimized)
                    Toast.makeText(
                        this@ProcessTextOptimizeActivity,
                        if (isEn) "Copied" else "已复制",
                        Toast.LENGTH_SHORT
                    ).show()
                    finish()
                }
            }
        }
        if (!isReadOnlySelection) {
            actionRow.addView(copySecondaryBtn)
        }

        primaryActionBtn = Button(this).apply {
            text = primaryLabel(isEn)
            isAllCaps = false
            isEnabled = false
            setTextColor(Color.WHITE)
            background = surfaceBg("#1677FF", cornerDp = 10)
            stateListAnimator = null
            layoutParams = LinearLayout.LayoutParams(0, dp(42), 1f)
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@ProcessTextOptimizeActivity, this)
                if (latestOptimized.isBlank()) {
                    startActivity(Intent(this@ProcessTextOptimizeActivity, MainActivity::class.java).apply {
                        putExtra("sena_draft", sourceText)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    })
                    finish()
                    return@setOnClickListener
                }
                if (!isReadOnlySelection) {
                    val resultIntent = Intent().apply {
                        putExtra(Intent.EXTRA_PROCESS_TEXT, latestOptimized)
                    }
                    setResult(Activity.RESULT_OK, resultIntent)
                    finish()
                } else {
                    copyText(latestOptimized)
                    Toast.makeText(
                        this@ProcessTextOptimizeActivity,
                        if (isEn) "Copied" else "已复制",
                        Toast.LENGTH_SHORT
                    ).show()
                    finish()
                }
            }
        }
        actionRow.addView(primaryActionBtn)
        card.addView(actionRow)

        refreshModeHeaderAndChips(isEn)

        root.addView(card)
        setContentView(root)
    }

    private fun refreshModeHeaderAndChips(isEn: Boolean) {
        val isHuman = activeAudienceMode == AudienceMode.HUMAN
        audienceToggleBtn.text = if (isHuman) {
            if (isEn) "👤 Human" else "👤 面向人"
        } else {
            if (isEn) "✦ AI" else "✦ 面向AI"
        }
        audienceToggleBtn.setTextColor(Color.parseColor(if (isHuman) "#0D9488" else "#1677FF"))
        audienceToggleBtn.background = surfaceBg(if (isHuman) "#CCFBF1" else "#EBF3FF", cornerDp = 999)
        modeBtn.visibility = if (isHuman) View.GONE else View.VISIBLE

        roleRowContainer.removeAllViews()
        rolePillViews.clear()
        val cfg = SenaNativePrefs.loadConfig(this)
        for (role in SenaNativePrefs.orderedQuickRoleOptions(this, cfg, activeAudienceMode)) {
            val chip = TextView(this).apply {
                text = role.displayShort(isEn).removePrefix("✦ ").removePrefix("👤 ")
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                setPadding(dp(11), dp(6), dp(11), dp(6))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(6) }
                setOnClickListener {
                    if (currentActiveRoleId != role.id) {
                        SenaHapticEngine.onLightTap(this@ProcessTextOptimizeActivity, this)
                        if (activeAudienceMode == AudienceMode.HUMAN) {
                            selectedHumanRoleId = role.id
                            SenaNativePrefs.setSelectedHumanRole(this@ProcessTextOptimizeActivity, role.id)
                        } else {
                            selectedAiRoleId = role.id
                            SenaNativePrefs.setSelectedQuickRole(this@ProcessTextOptimizeActivity, role.id)
                        }
                        refreshRoleChipStyles()
                        startStreamingCompile()
                    }
                }
            }
            rolePillViews[role.id] = chip
            roleRowContainer.addView(chip)
        }
        refreshRoleChipStyles()
    }

    private fun updateModeBtnText(tv: TextView, isEn: Boolean) {
        tv.text = if (thinkingMode == "deep") {
            if (isEn) "Deep" else "深度"
        } else {
            if (isEn) "Direct" else "直出"
        }
    }

    private fun primaryLabel(isEn: Boolean): String {
        return if (!isReadOnlySelection) {
            if (isEn) "Replace Text" else "替换回输入框"
        } else {
            if (activeAudienceMode == AudienceMode.HUMAN) {
                if (isEn) "Copy Text" else "复制润色结果"
            } else {
                if (isEn) "Copy Prompt" else "复制提示词"
            }
        }
    }

    private fun refreshRoleChipStyles() {
        val activeId = currentActiveRoleId
        val activeColor = if (activeAudienceMode == AudienceMode.HUMAN) "#0D9488" else "#1677FF"
        val activeBg = if (activeAudienceMode == AudienceMode.HUMAN) "#CCFBF1" else "#EBF3FF"
        for ((id, tv) in rolePillViews) {
            val active = id == activeId
            tv.setTextColor(Color.parseColor(if (active) activeColor else "#4B5563"))
            tv.setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
            tv.background = surfaceBg(if (active) activeBg else "#F3F4F6", cornerDp = 999)
        }
    }

    private fun surfaceBg(fillHex: String, cornerDp: Int = 999): GradientDrawable =
        GradientDrawable().apply {
            setColor(Color.parseColor(fillHex))
            cornerRadius = dp(cornerDp).toFloat()
        }

    private fun startStreamingCompile() {
        activeRoundCancel?.set(true)
        val roundCancel = AtomicBoolean(false)
        activeRoundCancel = roundCancel
        val cfg = SenaNativePrefs.loadConfig(this)
        val modeForRun = activeAudienceMode
        val roleForRun = currentActiveRoleId
        SenaNativePrefs.recordRoleUsageIfExplicit(this, roleForRun, modeForRun)
        latestOptimized = ""
        avatarView.setCastingPulse(true)
        primaryActionBtn.isEnabled = false
        primaryActionBtn.text = if (cfg.isEn) "Generating…" else "生成中…"
        statusLabel.text = if (modeForRun == AudienceMode.HUMAN) {
            if (cfg.isEn) "Polishing…" else "正在得体润色…"
        } else {
            if (cfg.isEn) "Optimizing…" else "正在优化提示词…"
        }
        outputView.text = if (cfg.isEn) "Streaming…" else "正在生成…"

        worker.execute {
            val outcome = PromptCompilerEngine.streamOptimize(
                rawInput = sourceText,
                selectedRoleId = roleForRun,
                thinkingMode = thinkingMode,
                cfg = cfg,
                cancelFlag = roundCancel,
                audienceMode = modeForRun,
                autoAppendMissing = modeForRun == AudienceMode.AI,
                onRoleMatched = { roleTitle ->
                    runOnUiThread {
                        if (!roundCancel.get()) {
                            statusLabel.text = roleTitle
                        }
                    }
                },
                onPartialUpdate = { partial ->
                    runOnUiThread {
                        if (!roundCancel.get()) {
                            outputView.text = partial
                        }
                    }
                }
            )
            runOnUiThread {
                if (roundCancel.get()) return@runOnUiThread
                avatarView.setCastingPulse(false)
                if (outcome.relayQuota != null) {
                    SenaNativePrefs.saveRelayQuota(this@ProcessTextOptimizeActivity, outcome.relayQuota)
                }
                if (outcome.ok) {
                    latestOptimized = outcome.optimizedPrompt
                    outputView.text = outcome.optimizedPrompt
                    SenaHapticEngine.onOptimizationSuccess(this@ProcessTextOptimizeActivity, primaryActionBtn)
                    PromptHistoryStore.recordOptimization(
                        context = this@ProcessTextOptimizeActivity,
                        rawDraft = sourceText,
                        optimizedPrompt = outcome.optimizedPrompt,
                        roleId = outcome.matchedRoleId,
                        roleTitle = outcome.matchedRoleTitle,
                        sourceChannel = if (modeForRun == AudienceMode.HUMAN) "process_text_human" else "process_text"
                    )
                    statusLabel.text = outcome.matchedRoleTitle.ifBlank {
                        if (cfg.isEn) "Done" else "已完成"
                    }
                    primaryActionBtn.isEnabled = true
                    primaryActionBtn.text = primaryLabel(cfg.isEn)
                } else {
                    outputView.text = outcome.error ?: "Error"
                    statusLabel.text = if (cfg.isEn) "Check Settings" else "请检查通道设置"
                    primaryActionBtn.isEnabled = true
                    primaryActionBtn.text = if (cfg.isEn) "Open Settings" else "打开设置"
                }
            }
        }
    }

    private fun copyText(text: String) {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
        cm.setPrimaryClip(ClipData.newPlainText("Sena Optimized Prompt", text))
    }

    private fun cancelAndClose() {
        activeRoundCancel?.set(true)
        setResult(Activity.RESULT_CANCELED)
        finish()
    }

    override fun onDestroy() {
        activeRoundCancel?.set(true)
        worker.shutdownNow()
        super.onDestroy()
    }
}
