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
import com.sena.promptpet.core.SenaNativePrefs
import com.sena.promptpet.core.SenaTactileAudioEngine
import com.sena.promptpet.ui.PeekingSenaView
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Milestone 1A — System-wide `ACTION_PROCESS_TEXT` ("✦ 星奈优化") & Share Sheet quick sheet.
 *
 * When invoked on editable text (`EXTRA_PROCESS_TEXT_READONLY == false`), tapping
 * "✦ 原地替换回输入框" returns `EXTRA_PROCESS_TEXT` directly to the host app so Android
 * replaces the selected text in place with zero clipboard pollution!
 */
class ProcessTextOptimizeActivity : AppCompatActivity() {

    private val worker = Executors.newSingleThreadExecutor()
    private var activeRoundCancel: AtomicBoolean? = null

    private var sourceText: String = ""
    private var isReadOnlySelection: Boolean = true
    private var selectedRoleId: String = "auto"
    private var thinkingMode: String = "direct"
    private var latestOptimized: String = ""
    private var isStreaming: Boolean = false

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
                setColor(Color.parseColor("#FCFAF6"))
                cornerRadii = floatArrayOf(
                    dp(22).toFloat(), dp(22).toFloat(),
                    dp(22).toFloat(), dp(22).toFloat(),
                    0f, 0f, 0f, 0f
                )
                setStroke(dp(1), Color.parseColor("#22181B25"))
            }
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM
            )
        }

        // Header row: Peeking Sena + Status + Mode switch + Close
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        avatarView = PeekingSenaView(this, PeekingSenaView.Mode.IME_PEEKING_BAR).apply {
            loadSkinSprite(skinId)
            layoutParams = LinearLayout.LayoutParams(dp(44), dp(38))
        }
        header.addView(avatarView)

        statusLabel = TextView(this).apply {
            text = if (isEn) "✦ Optimizing prompt…" else "✦ 星奈正在精炼提示词…"
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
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
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTextColor(Color.parseColor("#0EA5E9"))
            background = pillBg("#180EA5E9", "#550EA5E9")
            setOnClickListener {
                SenaTactileAudioEngine.onLightTap(this@ProcessTextOptimizeActivity, this)
                thinkingMode = if (thinkingMode == "deep") "direct" else "deep"
                updateModeBtnText(this, isEn)
                startStreamingCompile()
            }
        }
        header.addView(modeBtn)

        val closeBtn = TextView(this).apply {
            text = "✕"
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#686E80"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            layoutParams = LinearLayout.LayoutParams(dp(32), dp(32)).apply {
                marginStart = dp(6)
            }
            setOnClickListener { cancelAndClose() }
        }
        header.addView(closeBtn)
        card.addView(header)

        // Horizontal Role Shelf
        val roleScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(10)
            }
        }
        val roleRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        val cfg = SenaNativePrefs.loadConfig(this)
        for (role in SenaNativePrefs.orderedQuickRoleOptions(this, cfg)) {
            val chip = TextView(this).apply {
                text = role.displayShort(isEn)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                setPadding(dp(11), dp(6), dp(11), dp(6))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply {
                    marginEnd = dp(6)
                }
                setOnClickListener {
                    if (selectedRoleId != role.id) {
                        SenaTactileAudioEngine.onLightTap(this@ProcessTextOptimizeActivity, this)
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

        // Streaming Output Box
        val outScroll = ScrollView(this).apply {
            background = pillBg("#FFFFFF", "#22181B25", cornerDp = 12)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(210)
            ).apply {
                topMargin = dp(10)
            }
        }
        outputView = TextView(this).apply {
            text = if (isEn) "Structuring expert prompt…" else "正在理解意图并重构结构化指令…"
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setLineSpacing(0f, 1.35f)
            setTextIsSelectable(true)
        }
        outScroll.addView(outputView)
        card.addView(outScroll)

        // Action Buttons Row
        val actionRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(12)
            }
        }

        val copySecondaryBtn = Button(this).apply {
            text = if (isEn) "Copy" else "仅复制"
            isAllCaps = false
            setTextColor(Color.parseColor("#4A5060"))
            background = pillBg("#F3F0EA", "#28181B25", cornerDp = 11)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                dp(42)
            ).apply {
                marginEnd = dp(8)
            }
            setOnClickListener {
                SenaTactileAudioEngine.onActionClick(this@ProcessTextOptimizeActivity, this)
                if (latestOptimized.isNotBlank()) {
                    copyText(latestOptimized)
                    Toast.makeText(
                        this@ProcessTextOptimizeActivity,
                        if (isEn) "Copied ✦" else "已复制优化提示词 ✦",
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
            background = pillBg("#0284C7", "#0284C7", cornerDp = 11)
            layoutParams = LinearLayout.LayoutParams(0, dp(42), 1f)
            setOnClickListener {
                SenaTactileAudioEngine.onActionClick(this@ProcessTextOptimizeActivity, this)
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
                        if (isEn) "Copied ✦" else "已复制优化提示词 ✦",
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
            if (isEn) "Deep" else "思辨"
        } else {
            if (isEn) "Direct" else "直出"
        }
    }

    private fun primaryLabel(isEn: Boolean): String {
        return if (!isReadOnlySelection) {
            if (isEn) "✦ Replace in Input Box" else "✦ 原地替换回输入框"
        } else {
            if (isEn) "📋 Copy Optimized Prompt" else "📋 复制优化提示词"
        }
    }

    private fun refreshRoleChipStyles() {
        for ((id, tv) in rolePillViews) {
            val active = id == selectedRoleId
            tv.setTextColor(Color.parseColor(if (active) "#0369A1" else "#4A5060"))
            tv.setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
            tv.background = if (active) {
                pillBg("#1F0EA5E9", "#0EA5E9")
            } else {
                pillBg("#F3F0EA", "#18181B25")
            }
        }
    }

    private fun pillBg(fillHex: String, strokeHex: String, cornerDp: Int = 999): GradientDrawable =
        GradientDrawable().apply {
            setColor(Color.parseColor(fillHex))
            cornerRadius = dp(cornerDp).toFloat()
            setStroke(dp(1), Color.parseColor(strokeHex))
        }

    private fun startStreamingCompile() {
        activeRoundCancel?.set(true)
        val roundCancel = AtomicBoolean(false)
        activeRoundCancel = roundCancel
        val cfg = SenaNativePrefs.loadConfig(this)
        SenaNativePrefs.recordRoleUsageIfExplicit(this, selectedRoleId)
        latestOptimized = ""
        isStreaming = true
        avatarView.setCastingPulse(true)
        primaryActionBtn.isEnabled = false
        primaryActionBtn.text = if (cfg.isEn) "Generating…" else "生成中…"
        statusLabel.text = if (cfg.isEn) "✦ Optimizing prompt…" else "✦ 星奈正在精炼提示词…"
        outputView.text = if (cfg.isEn) "Streaming…" else "正在构思专业指令…"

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
                            statusLabel.text = "✦ $roleTitle"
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
                isStreaming = false
                avatarView.setCastingPulse(false)
                if (outcome.ok) {
                    latestOptimized = outcome.optimizedPrompt
                    outputView.text = outcome.optimizedPrompt
                    SenaTactileAudioEngine.onOptimizationSuccess(this@ProcessTextOptimizeActivity, primaryActionBtn)
                    PromptHistoryStore.recordOptimization(
                        context = this@ProcessTextOptimizeActivity,
                        rawDraft = sourceText,
                        optimizedPrompt = outcome.optimizedPrompt,
                        roleId = outcome.matchedRoleId,
                        roleTitle = outcome.matchedRoleTitle,
                        sourceChannel = "process_text"
                    )
                    statusLabel.text = if (outcome.matchedRoleTitle.isNotBlank()) {
                        "✦ ${outcome.matchedRoleTitle}"
                    } else if (cfg.isEn) {
                        "✦ Ready to apply"
                    } else {
                        "✦ 优化完成"
                    }
                    primaryActionBtn.isEnabled = true
                    primaryActionBtn.text = primaryLabel(cfg.isEn)
                } else {
                    outputView.text = outcome.error ?: "Error"
                    statusLabel.text = if (cfg.isEn) "✦ Action needed" else "✦ 需要检查配置"
                    primaryActionBtn.isEnabled = true
                    primaryActionBtn.text = if (cfg.isEn) "Open Sena Settings" else "打开星奈配置密钥"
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
