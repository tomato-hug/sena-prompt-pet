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
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import com.sena.promptpet.core.PromptCompilerEngine
import com.sena.promptpet.core.PromptHistoryStore
import com.sena.promptpet.core.SenaHapticEngine
import com.sena.promptpet.core.SenaNativePrefs
import com.sena.promptpet.ui.PeekingSenaView
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Minimalist `ACTION_PROCESS_TEXT` & Share Sheet quick optimizer aligned with Sogou clean UI.
 */
class ProcessTextOptimizeActivity : AppCompatActivity() {

    private val worker = Executors.newSingleThreadExecutor()
    private var activeRoundCancel: AtomicBoolean? = null

    private var sourceText: String = ""
    private var isReadOnlySelection: Boolean = true
    private var selectedRoleId: String = "auto"
    private var thinkingMode: String = "direct"
    private var latestOptimized: String = ""

    private lateinit var avatarView: PeekingSenaView
    private lateinit var statusLabel: TextView
    private lateinit var outputView: TextView
    private lateinit var primaryActionBtn: Button
    private lateinit var modeBtn: TextView
    private val rolePillViews = mutableMapOf<String, TextView>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val cfg = SenaNativePrefs.loadConfig(this)
        selectedRoleId = SenaNativePrefs.getSelectedQuickRole(this)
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
            text = if (isEn) "Optimizing…" else "正在优化提示词…"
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
        val roleRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val cfg = SenaNativePrefs.loadConfig(this)
        for (role in SenaNativePrefs.orderedQuickRoleOptions(this, cfg)) {
            val chip = TextView(this).apply {
                text = role.displayShort(isEn).removePrefix("✦ ")
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                setPadding(dp(11), dp(6), dp(11), dp(6))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(6) }
                setOnClickListener {
                    if (selectedRoleId != role.id) {
                        SenaHapticEngine.onLightTap(this@ProcessTextOptimizeActivity, this)
                        selectedRoleId = role.id
                        SenaNativePrefs.setSelectedQuickRole(this@ProcessTextOptimizeActivity, role.id)
                        refreshRoleChipStyles()
                        startStreamingCompile()
                    }
                }
            }
            rolePillViews[role.id] = chip
            roleRow.addView(chip)
        }
        refreshRoleChipStyles()
        roleScroll.addView(roleRow)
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

        root.addView(card)
        setContentView(root)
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
            if (isEn) "Copy Prompt" else "复制提示词"
        }
    }

    private fun refreshRoleChipStyles() {
        for ((id, tv) in rolePillViews) {
            val active = id == selectedRoleId
            tv.setTextColor(Color.parseColor(if (active) "#1677FF" else "#4B5563"))
            tv.setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
            tv.background = surfaceBg(if (active) "#EBF3FF" else "#F3F4F6", cornerDp = 999)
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
        SenaNativePrefs.recordRoleUsageIfExplicit(this, selectedRoleId)
        latestOptimized = ""
        avatarView.setCastingPulse(true)
        primaryActionBtn.isEnabled = false
        primaryActionBtn.text = if (cfg.isEn) "Generating…" else "生成中…"
        statusLabel.text = if (cfg.isEn) "Optimizing…" else "正在优化提示词…"
        outputView.text = if (cfg.isEn) "Streaming…" else "正在重构…"

        worker.execute {
            val outcome = PromptCompilerEngine.streamOptimize(
                rawInput = sourceText,
                selectedRoleId = selectedRoleId,
                thinkingMode = thinkingMode,
                cfg = cfg,
                cancelFlag = roundCancel,
                autoAppendMissing = true,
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
                        sourceChannel = "process_text"
                    )
                    statusLabel.text = outcome.matchedRoleTitle.ifBlank {
                        if (cfg.isEn) "Optimized" else "优化完成"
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
