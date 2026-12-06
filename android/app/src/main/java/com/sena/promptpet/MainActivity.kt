package com.sena.promptpet

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import com.sena.promptpet.core.MobileReleaseParser
import com.sena.promptpet.core.MobileReleaseSummary
import com.sena.promptpet.core.PromptCompilerEngine
import com.sena.promptpet.core.RustPromptBridge
import com.sena.promptpet.core.SenaNativePrefs
import com.sena.promptpet.core.SyncedConfig
import com.sena.promptpet.overlay.SenaFloatingBadgeService
import com.sena.promptpet.ui.PeekingSenaView
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Pure Native Android Warm-Porcelain Workbench (`MainActivity`).
 *
 * Shares 100% of configuration (`SenaNativePrefs`) and Rust JNI core (`libsena_mobile_core.so`)
 * directly with `ProcessTextOptimizeActivity`, `SenaFloatingBadgeService`, and `SenaCompanionImeService`
 * with sub-80ms cold start and ~22MB memory footprint.
 */
class MainActivity : AppCompatActivity() {

    private val worker = Executors.newSingleThreadExecutor()
    private var activeCancel: AtomicBoolean? = null

    private var selectedRoleId: String = "auto"
    private var thinkingMode: String = "direct"
    private var providerMode: String = "deepseek"
    private var currentSkin: String = "classic"
    private var settingsExpanded: Boolean = false
    private var hubExpanded: Boolean = true
    private var checkingRelease: Boolean = false
    private var cachedNewerRelease: MobileReleaseSummary? = null
    private var latestOptimized: String = ""

    private lateinit var avatarView: PeekingSenaView
    private lateinit var bubbleLabel: TextView
    private lateinit var topUpdateBtn: TextView
    private lateinit var roleBadgeLabel: TextView
    private lateinit var draftInput: EditText
    private lateinit var generateBtn: Button
    private lateinit var outputCard: LinearLayout
    private lateinit var outputText: TextView
    private lateinit var hubContainer: LinearLayout
    private lateinit var settingsContainer: LinearLayout
    private lateinit var overlayActionBtn: Button
    private lateinit var imeActionBtn: Button
    private lateinit var apiKeyInput: EditText
    private lateinit var baseUrlInput: EditText
    private lateinit var modelIdInput: EditText
    private lateinit var connStatusTv: TextView
    private lateinit var settingsVersionTv: TextView
    private lateinit var settingsUpdateBtn: Button
    private lateinit var customFieldsWrap: LinearLayout

    private val roleChipViews = mutableMapOf<String, TextView>()
    private val skinChipViews = mutableMapOf<String, TextView>()
    private lateinit var directPill: TextView
    private lateinit var deepPill: TextView
    private lateinit var deepseekTab: TextView
    private lateinit var customTab: TextView

    private fun dp(v: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            v.toFloat(),
            resources.displayMetrics
        ).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val cfg = SenaNativePrefs.loadConfig(this)
        selectedRoleId = SenaNativePrefs.getSelectedQuickRole(this)
        thinkingMode = cfg.defaultThinkingMode
        providerMode = cfg.providerMode
        currentSkin = cfg.skin
        settingsExpanded = !cfg.hasApiKey

        buildWorkbenchUi(cfg)
        applyIncomingIntentDraft(intent)

        if (Settings.canDrawOverlays(this) && SenaNativePrefs.isFloatingBadgeMarkedActive(this)) {
            startBadgeService(true)
        }
    }

    override fun onResume() {
        super.onResume()
        refreshIntegrationButtons()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        applyIncomingIntentDraft(intent)
    }

    private fun applyIncomingIntentDraft(intent: Intent?) {
        if (intent == null || !this::draftInput.isInitialized) return
        val incoming = intent.getStringExtra("sena_draft")
            ?: intent.getStringExtra(Intent.EXTRA_TEXT)
        if (!incoming.isNullOrBlank()) {
            draftInput.setText(incoming.trim())
            draftInput.setSelection(draftInput.text.length)
        }
    }

    private fun buildWorkbenchUi(cfg: SyncedConfig) {
        val outerScroll = ScrollView(this).apply {
            setBackgroundColor(Color.parseColor("#FAF7F0"))
            isFillViewport = true
        }

        val page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(14), dp(14), dp(28))
        }

        // 1. Top Peeking Sena Stage Banner + Quick Action Pills
        val stageCard = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = cardBg("#FFFCF7", "#18181B25", 18)
            setPadding(dp(12), dp(8), dp(12), dp(8))
        }

        avatarView = PeekingSenaView(this, PeekingSenaView.Mode.IME_PEEKING_BAR).apply {
            loadSkinSprite(currentSkin)
            layoutParams = LinearLayout.LayoutParams(dp(58), dp(52))
            setOnClickListener {
                bubbleLabel.text = "嘿嘿～点选任意文字或切到伴写键盘都能召唤我 ✦"
                setCastingPulse(true)
                postDelayed({ setCastingPulse(false) }, 1100L)
            }
        }
        stageCard.addView(avatarView)

        val stageTextCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = dp(10)
                marginEnd = dp(8)
            }
        }
        val appTitleTv = TextView(this).apply {
            text = "星奈 · 提示词专业优化"
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            setTypeface(typeface, Typeface.BOLD)
        }
        stageTextCol.addView(appTitleTv)

        bubbleLabel = TextView(this).apply {
            text = if (RustPromptBridge.isLoaded) {
                "Rust 原生引擎已就绪 ✦ 支持划词、悬浮微章与伴写键盘"
            } else {
                "移动双核引擎已就绪 ✦ 支持划词、悬浮微章与伴写键盘"
            }
            setTextColor(Color.parseColor("#686E80"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
        }
        stageTextCol.addView(bubbleLabel)
        stageCard.addView(stageTextCol)

        topUpdateBtn = TextView(this).apply {
            text = "↻ 更新"
            setTextColor(Color.parseColor("#0369A1"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTypeface(typeface, Typeface.BOLD)
            background = cardBg("#F0F9FF", "#550EA5E9", 999)
            setPadding(dp(9), dp(7), dp(9), dp(7))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(6) }
            setOnClickListener { checkMobileLatestRelease(forceNetwork = false) }
        }
        stageCard.addView(topUpdateBtn)

        val gearBtn = TextView(this).apply {
            text = "⚙️ 设置"
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
            background = cardBg("#F3F0EA", "#22181B25", 999)
            setPadding(dp(10), dp(7), dp(10), dp(7))
            setOnClickListener {
                settingsExpanded = !settingsExpanded
                settingsContainer.visibility = if (settingsExpanded) View.VISIBLE else View.GONE
            }
        }
        stageCard.addView(gearBtn)
        page.addView(stageCard)

        // 2. Model API & Skin Settings Drawer
        settingsContainer = buildSettingsCard(cfg)
        settingsContainer.visibility = if (settingsExpanded) View.VISIBLE else View.GONE
        page.addView(settingsContainer)

        // 3. Cross-App 1-Tap Optimization Modes Hub (Milestones 1A + 1B + 2)
        hubContainer = buildCrossAppHubCard()
        page.addView(hubContainer)

        // 4. Main Prompt Optimizer Card
        val mainCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg("#FFFFFF", "#1F181B25", 18)
            setPadding(dp(14), dp(13), dp(14), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }

        // Role Header Row
        val roleMetaRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        roleMetaRow.addView(TextView(this).apply {
            text = "专业角色"
            setTextColor(Color.parseColor("#4A5060"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        roleBadgeLabel = TextView(this).apply {
            text = "自动匹配最佳专家"
            setTextColor(Color.parseColor("#0284C7"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTypeface(typeface, Typeface.BOLD)
        }
        roleMetaRow.addView(roleBadgeLabel)
        mainCard.addView(roleMetaRow)

        // Horizontal Scrollable Role Shelf
        val roleScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        val roleRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        for (role in SenaNativePrefs.allRoleOptions(cfg)) {
            val chip = TextView(this).apply {
                text = role.displayShort(false)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                setPadding(dp(12), dp(7), dp(12), dp(7))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(6) }
                setOnClickListener {
                    selectedRoleId = role.id
                    SenaNativePrefs.setSelectedQuickRole(this@MainActivity, role.id)
                    roleBadgeLabel.text = role.displayTitle(false)
                    refreshRolePills()
                }
            }
            roleChipViews[role.id] = chip
            roleRow.addView(chip)
        }
        refreshRolePills()
        roleScroll.addView(roleRow)
        mainCard.addView(roleScroll)

        // Draft Input Box (16sp prevents zoom / clipping, generous touch target)
        draftInput = EditText(this).apply {
            hint = "输入或粘贴你的口语草稿（例如：帮我写个防超卖秒杀接口 / 雨夜赛博少女肖像 --ar 9:16）…"
            setTextColor(Color.parseColor("#181B25"))
            setHintTextColor(Color.parseColor("#94A3B8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15.5f)
            minLines = 4
            maxLines = 8
            gravity = Gravity.TOP or Gravity.START
            background = cardBg("#FCFAF6", "#22181B25", 12)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }
        mainCard.addView(draftInput)

        // Input Toolbar (Paste / Clear / Direct vs Deep)
        val toolbar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }

        toolbar.addView(makeSmallToolBtn("📋 粘贴") {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            val clip = cm?.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty()
            if (clip.isNotBlank()) {
                draftInput.setText(clip)
                draftInput.setSelection(draftInput.text.length)
            }
        })
        toolbar.addView(makeSmallToolBtn("清空") {
            draftInput.setText("")
            outputCard.visibility = View.GONE
        })

        toolbar.addView(View(this).apply {
            layoutParams = LinearLayout.LayoutParams(0, 1, 1f)
        })

        directPill = TextView(this).apply {
            text = "直出"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setPadding(dp(10), dp(5), dp(10), dp(5))
            setOnClickListener {
                thinkingMode = "direct"
                persistCurrentConfig()
                refreshThinkingModePills()
            }
        }
        deepPill = TextView(this).apply {
            text = "思辨"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setPadding(dp(10), dp(5), dp(10), dp(5))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginStart = dp(4) }
            setOnClickListener {
                thinkingMode = "deep"
                persistCurrentConfig()
                refreshThinkingModePills()
            }
        }
        refreshThinkingModePills()
        toolbar.addView(directPill)
        toolbar.addView(deepPill)
        mainCard.addView(toolbar)

        // Primary Generate Button
        generateBtn = Button(this).apply {
            text = "✦ 生成优化提示词"
            isAllCaps = false
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            setTypeface(typeface, Typeface.BOLD)
            background = cardBg("#0284C7", "#0284C7", 13)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(46)
            ).apply { topMargin = dp(12) }
            setOnClickListener { triggerWorkbenchOptimize() }
        }
        mainCard.addView(generateBtn)

        // Streaming Output Card
        outputCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            background = cardBg("#F5F2EB", "#440EA5E9", 13)
            setPadding(dp(12), dp(10), dp(12), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(12) }
        }

        val outHead = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        outHead.addView(TextView(this).apply {
            text = "优化结果"
            setTextColor(Color.parseColor("#4A5060"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })

        outHead.addView(makeSmallToolBtn("分享") {
            if (latestOptimized.isNotBlank()) {
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, latestOptimized)
                }
                startActivity(Intent.createChooser(send, "分享优化提示词"))
            }
        })

        outHead.addView(makeSmallToolBtn("📋 复制提示词", primary = true) {
            if (latestOptimized.isNotBlank()) {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                cm?.setPrimaryClip(ClipData.newPlainText("Sena Optimized Prompt", latestOptimized))
                Toast.makeText(this@MainActivity, "已复制到剪贴板 ✦", Toast.LENGTH_SHORT).show()
            }
        })
        outputCard.addView(outHead)

        outputText = TextView(this).apply {
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setLineSpacing(0f, 1.38f)
            setTextIsSelectable(true)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        outputCard.addView(outputText)
        mainCard.addView(outputCard)

        page.addView(mainCard)
        outerScroll.addView(page)
        setContentView(outerScroll)
    }

    private fun buildSettingsCard(cfg: SyncedConfig): LinearLayout {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg("#FFFFFF", "#260EA5E9", 16)
            setPadding(dp(14), dp(12), dp(14), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }

        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        head.addView(TextView(this).apply {
            text = "模型接口与桌宠皮肤配置（全局三通道自动同步）"
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setTypeface(typeface, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        card.addView(head)

        // Provider Switcher
        val tabRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        deepseekTab = TextView(this).apply {
            text = "默认 DeepSeek"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setPadding(dp(10), dp(7), dp(10), dp(7))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(6)
            }
            setOnClickListener {
                providerMode = "deepseek"
                refreshProviderTabs()
            }
        }
        customTab = TextView(this).apply {
            text = "自定义接口"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setPadding(dp(10), dp(7), dp(10), dp(7))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener {
                providerMode = "custom"
                refreshProviderTabs()
            }
        }
        tabRow.addView(deepseekTab)
        tabRow.addView(customTab)
        card.addView(tabRow)

        customFieldsWrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        baseUrlInput = EditText(this).apply {
            hint = "接口地址 Base URL (如 https://api.openai.com/v1)"
            setText(if (cfg.providerMode == "custom") cfg.apiBaseUrl else "")
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setSingleLine(true)
            background = cardBg("#FCFAF6", "#22181B25", 10)
            setPadding(dp(10), dp(8), dp(10), dp(8))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        modelIdInput = EditText(this).apply {
            hint = "模型名称 Model ID (如 gpt-4o-mini / qwen-plus)"
            setText(if (cfg.providerMode == "custom") cfg.modelName else "")
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setSingleLine(true)
            background = cardBg("#FCFAF6", "#22181B25", 10)
            setPadding(dp(10), dp(8), dp(10), dp(8))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(6) }
        }
        customFieldsWrap.addView(baseUrlInput)
        customFieldsWrap.addView(modelIdInput)
        card.addView(customFieldsWrap)

        apiKeyInput = EditText(this).apply {
            hint = "粘贴 API Key (如 sk-... 仅保存在本机)"
            setText(cfg.apiKey)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setSingleLine(true)
            background = cardBg("#FCFAF6", "#22181B25", 10)
            setPadding(dp(10), dp(8), dp(10), dp(8))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        card.addView(apiKeyInput)

        // Skin Selector Row
        val skinRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }
        val skins = listOf(
            "classic" to "星月学院",
            "qingci" to "青瓷云鹤",
            "jinli" to "锦鲤灯会",
            "shanhai" to "山海星图",
        )
        for ((sid, sname) in skins) {
            val chip = TextView(this).apply {
                text = sname
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setPadding(dp(6), dp(6), dp(6), dp(6))
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = dp(4)
                }
                setOnClickListener {
                    currentSkin = sid
                    avatarView.loadSkinSprite(sid)
                    persistCurrentConfig()
                    refreshSkinPills()
                }
            }
            skinChipViews[sid] = chip
            skinRow.addView(chip)
        }
        refreshSkinPills()
        card.addView(skinRow)

        connStatusTv = TextView(this).apply {
            visibility = View.GONE
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        card.addView(connStatusTv)

        val saveRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }

        val testBtn = Button(this).apply {
            text = "测试连接"
            isAllCaps = false
            setTextColor(Color.parseColor("#0284C7"))
            background = cardBg("#F0F9FF", "#0EA5E9", 10)
            layoutParams = LinearLayout.LayoutParams(0, dp(38), 1f).apply {
                marginEnd = dp(8)
            }
            setOnClickListener { testCurrentEndpoint() }
        }
        val saveBtn = Button(this).apply {
            text = "保存配置 ✓"
            isAllCaps = false
            setTextColor(Color.WHITE)
            background = cardBg("#0284C7", "#0284C7", 10)
            layoutParams = LinearLayout.LayoutParams(0, dp(38), 1f)
            setOnClickListener {
                persistCurrentConfig()
                Toast.makeText(this@MainActivity, "配置已保存并同步至划词、悬浮球与伴写键盘 ✓", Toast.LENGTH_SHORT).show()
                settingsExpanded = false
                settingsContainer.visibility = View.GONE
            }
        }
        saveRow.addView(testBtn)
        saveRow.addView(saveBtn)
        card.addView(saveRow)

        val versionBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = cardBg("#F7F4EE", "#18181B25", 11)
            setPadding(dp(10), dp(8), dp(10), dp(8))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }
        settingsVersionTv = TextView(this).apply {
            text = "当前版本：v${BuildConfig.VERSION_NAME} (Build ${BuildConfig.VERSION_CODE})"
            setTextColor(Color.parseColor("#4A5060"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(8)
            }
        }
        settingsUpdateBtn = Button(this).apply {
            text = "检查新版本"
            isAllCaps = false
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTextColor(Color.parseColor("#0284C7"))
            background = cardBg("#F0F9FF", "#0EA5E9", 9)
            layoutParams = LinearLayout.LayoutParams(dp(94), dp(34))
            setOnClickListener { checkMobileLatestRelease(forceNetwork = true) }
        }
        versionBar.addView(settingsVersionTv)
        versionBar.addView(settingsUpdateBtn)
        card.addView(versionBar)

        refreshProviderTabs()
        return card
    }

    private fun buildCrossAppHubCard(): LinearLayout {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg("#FFFFFF", "#1C181B25", 16)
            setPadding(dp(14), dp(12), dp(14), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }

        val bodyWrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }

        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setOnClickListener {
                hubExpanded = !hubExpanded
                bodyWrap.visibility = if (hubExpanded) View.VISIBLE else View.GONE
            }
        }
        head.addView(TextView(this).apply {
            text = "⚡ 安卓跨应用「快速一键优化」三通道"
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setTypeface(typeface, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        head.addView(TextView(this).apply {
            text = "点击收展"
            setTextColor(Color.parseColor("#686E80"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
        })
        card.addView(head)

        // Item 1: ACTION_PROCESS_TEXT
        bodyWrap.addView(buildHubRow(
            title = "① 系统划词菜单「✦ 星奈优化」",
            subtitle = "零权限默认开启：在微信/豆包/浏览器任意输入框全选草稿，点菜单即可原地替换",
            rightButton = Button(this).apply {
                text = "默认就绪 ✓"
                isEnabled = false
                isAllCaps = false
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setTextColor(Color.parseColor("#059669"))
                background = cardBg("#ECFDF5", "#34D399", 9)
                layoutParams = LinearLayout.LayoutParams(dp(94), dp(34))
            }
        ))

        // Item 2: 44dp Floating Star Badge
        overlayActionBtn = Button(this).apply {
            isAllCaps = false
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            layoutParams = LinearLayout.LayoutParams(dp(94), dp(34))
            setOnClickListener {
                if (!Settings.canDrawOverlays(this@MainActivity)) {
                    val intent = Intent(
                        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                        Uri.parse("package:$packageName")
                    )
                    startActivity(intent)
                } else {
                    val next = !(SenaFloatingBadgeService.isRunning || SenaNativePrefs.isFloatingBadgeMarkedActive(this@MainActivity))
                    SenaNativePrefs.setFloatingBadgeMarkedActive(this@MainActivity, next)
                    startBadgeService(next)
                    window.decorView.postDelayed({ refreshIntegrationButtons() }, 200L)
                }
            }
        }
        bodyWrap.addView(buildHubRow(
            title = "② 44dp 贴边磁吸星芒悬浮微章",
            subtitle = "空闲 3 秒贴边半隐不抢焦点，点击在任意应用上方弹出快改小窗",
            rightButton = overlayActionBtn
        ))

        // Item 3: 48dp Peeking AI Companion Keyboard
        imeActionBtn = Button(this).apply {
            isAllCaps = false
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            layoutParams = LinearLayout.LayoutParams(dp(94), dp(34))
            setOnClickListener {
                val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
                val enabled = imm?.enabledInputMethodList?.any { it.packageName == packageName } == true
                if (!enabled) {
                    startActivity(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS))
                } else {
                    imm?.showInputMethodPicker()
                }
            }
        }
        bodyWrap.addView(buildHubRow(
            title = "③ 48dp 扒沿探头「星奈伴写键盘」",
            subtitle = "自动感知任意输入框，点顶栏「✦ 一键优化」原地改写（8秒可撤回，一键切回原输入法）",
            rightButton = imeActionBtn
        ))

        card.addView(bodyWrap)
        refreshIntegrationButtons()
        return card
    }

    private fun buildHubRow(title: String, subtitle: String, rightButton: Button): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = cardBg("#F7F4EE", "#14181B25", 11)
            setPadding(dp(10), dp(8), dp(10), dp(8))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }

            val col = LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = dp(8)
                }
            }
            col.addView(TextView(this@MainActivity).apply {
                text = title
                setTextColor(Color.parseColor("#181B25"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                setTypeface(typeface, Typeface.BOLD)
            })
            col.addView(TextView(this@MainActivity).apply {
                text = subtitle
                setTextColor(Color.parseColor("#686E80"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            })
            addView(col)
            addView(rightButton)
        }
    }

    private fun refreshIntegrationButtons() {
        if (!this::overlayActionBtn.isInitialized || !this::imeActionBtn.isInitialized) return
        val overlayGranted = Settings.canDrawOverlays(this)
        val badgeActive = overlayGranted && (SenaFloatingBadgeService.isRunning || SenaNativePrefs.isFloatingBadgeMarkedActive(this))
        when {
            !overlayGranted -> {
                overlayActionBtn.text = "授权悬浮窗"
                overlayActionBtn.setTextColor(Color.parseColor("#0284C7"))
                overlayActionBtn.background = cardBg("#F0F9FF", "#0EA5E9", 9)
            }
            badgeActive -> {
                overlayActionBtn.text = "运行中 ✓"
                overlayActionBtn.setTextColor(Color.WHITE)
                overlayActionBtn.background = cardBg("#0284C7", "#0284C7", 9)
            }
            else -> {
                overlayActionBtn.text = "开启微章"
                overlayActionBtn.setTextColor(Color.parseColor("#181B25"))
                overlayActionBtn.background = cardBg("#FFFFFF", "#33181B25", 9)
            }
        }

        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        val imeEnabled = imm?.enabledInputMethodList?.any { it.packageName == packageName } == true
        val curIme = Settings.Secure.getString(contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD).orEmpty()
        val imeSelected = curIme.startsWith("$packageName/")

        when {
            !imeEnabled -> {
                imeActionBtn.text = "去启用键盘"
                imeActionBtn.setTextColor(Color.parseColor("#0284C7"))
                imeActionBtn.background = cardBg("#F0F9FF", "#0EA5E9", 9)
            }
            imeSelected -> {
                imeActionBtn.text = "使用中 ✓"
                imeActionBtn.setTextColor(Color.WHITE)
                imeActionBtn.background = cardBg("#0284C7", "#0284C7", 9)
            }
            else -> {
                imeActionBtn.text = "切换体验"
                imeActionBtn.setTextColor(Color.parseColor("#181B25"))
                imeActionBtn.background = cardBg("#FFFFFF", "#33181B25", 9)
            }
        }
    }

    private fun startBadgeService(enable: Boolean) {
        val svc = Intent(this, SenaFloatingBadgeService::class.java)
        if (enable) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(svc)
            } else {
                startService(svc)
            }
        } else {
            stopService(svc)
        }
    }

    private fun persistCurrentConfig(): SyncedConfig {
        val prev = SenaNativePrefs.loadConfig(this)
        val key = apiKeyInput.text?.toString().orEmpty().trim()
        val baseUrl = if (providerMode == "custom") {
            baseUrlInput.text?.toString().orEmpty().trim().ifEmpty { "https://api.openai.com/v1" }
        } else {
            "https://api.deepseek.com"
        }
        val model = if (providerMode == "custom") {
            modelIdInput.text?.toString().orEmpty().trim().ifEmpty { "gpt-4o-mini" }
        } else {
            "deepseek-chat"
        }

        val customArr = JSONArray()
        for (c in prev.customRoles) {
            customArr.put(
                JSONObject()
                    .put("id", c.id)
                    .put("name", c.shortNameZh)
                    .put("roleTitle", c.roleTitleZh)
                    .put("systemSpec", c.systemSpecZh)
            )
        }

        val json = JSONObject()
            .put("locale", prev.locale)
            .put("skin", currentSkin)
            .put("providerMode", providerMode)
            .put("apiBaseUrl", baseUrl)
            .put("modelName", model)
            .put("apiKey", key)
            .put("triageMode", prev.triageMode)
            .put("defaultThinkingMode", thinkingMode)
            .put("customRoles", customArr)
            .toString()

        SenaNativePrefs.saveSyncedConfigJson(this, json)
        return SenaNativePrefs.loadConfig(this)
    }

    private fun testCurrentEndpoint() {
        val cfg = persistCurrentConfig()
        if (!cfg.hasApiKey) {
            connStatusTv.visibility = View.VISIBLE
            connStatusTv.setTextColor(Color.parseColor("#B91C1C"))
            connStatusTv.text = "请先填写 API Key"
            return
        }
        connStatusTv.visibility = View.VISIBLE
        connStatusTv.setTextColor(Color.parseColor("#4A5060"))
        connStatusTv.text = "正在测试模型连接…"

        worker.execute {
            val t0 = System.currentTimeMillis()
            var conn: HttpURLConnection? = null
            try {
                val base = cfg.apiBaseUrl.trimEnd('/')
                val endpoint = if (base.endsWith("/chat/completions")) base else "$base/chat/completions"
                conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 8000
                    readTimeout = 8000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    setRequestProperty("Authorization", "Bearer ${cfg.apiKey.ifBlank { "ollama" }}")
                }
                val ping = JSONObject()
                    .put("model", cfg.modelName)
                    .put("stream", false)
                    .put("max_tokens", 1)
                    .put("messages", JSONArray().put(JSONObject().put("role", "user").put("content", "ping")))
                    .toString()
                conn.outputStream.use { it.write(ping.toByteArray(StandardCharsets.UTF_8)) }
                val code = conn.responseCode
                val dt = System.currentTimeMillis() - t0
                runOnUiThread {
                    if (code in 200..299) {
                        connStatusTv.setTextColor(Color.parseColor("#047857"))
                        connStatusTv.text = "✓ 连接正常（${dt} ms）"
                    } else {
                        connStatusTv.setTextColor(Color.parseColor("#B91C1C"))
                        connStatusTv.text = "✕ 接口返回 HTTP $code，请检查密钥与地址"
                    }
                }
            } catch (e: Exception) {
                runOnUiThread {
                    connStatusTv.setTextColor(Color.parseColor("#B91C1C"))
                    connStatusTv.text = "✕ 连接失败：${e.message}"
                }
            } finally {
                conn?.disconnect()
            }
        }
    }

    private fun checkMobileLatestRelease(forceNetwork: Boolean = false) {
        val localCode = BuildConfig.VERSION_CODE
        val localName = BuildConfig.VERSION_NAME
        val cached = cachedNewerRelease
        if (!forceNetwork && cached != null && MobileReleaseParser.isNewerRelease(localCode, cached)) {
            showUpdateAvailableDialog(localName, localCode, cached)
            return
        }

        if (checkingRelease) return
        checkingRelease = true

        val slug = getString(R.string.sena_repo_slug)
        val apiEndpoint = Uri.Builder()
            .scheme("https")
            .authority("api.github.com")
            .appendPath("repos")
            .appendEncodedPath(slug)
            .appendPath("releases")
            .appendPath("tags")
            .appendPath("mobile-latest")
            .build()
            .toString()
        val webChannelUrl = Uri.Builder()
            .scheme("https")
            .authority("github.com")
            .appendEncodedPath(slug)
            .appendPath("releases")
            .appendPath("tag")
            .appendPath("mobile-latest")
            .build()
            .toString()

        topUpdateBtn.text = "检查中…"
        if (this::settingsUpdateBtn.isInitialized) {
            settingsUpdateBtn.isEnabled = false
            settingsUpdateBtn.text = "检查中…"
        }
        bubbleLabel.text = "✦ 正在读取 mobile-latest 最新版本信息…"

        worker.execute {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(apiEndpoint).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    instanceFollowRedirects = true
                    connectTimeout = 8000
                    readTimeout = 8000
                    setRequestProperty("Accept", "application/vnd.github+json")
                    setRequestProperty("User-Agent", "SenaPromptPet-Mobile/$localName")
                }
                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val bodyText = stream?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() }.orEmpty()

                runOnUiThread {
                    resetUpdateButtonsIdle()
                    when {
                        code in 200..299 -> {
                            val summary = MobileReleaseParser.parseGitHubTagJson(bodyText, webChannelUrl)
                            if (summary == null) {
                                showReleaseFallbackDialog("未能从 mobile-latest 解析出版本号，是否打开浏览器查看？", webChannelUrl)
                            } else if (MobileReleaseParser.isNewerRelease(localCode, summary)) {
                                cachedNewerRelease = summary
                                highlightNewVersionBadge(summary)
                                showUpdateAvailableDialog(localName, localCode, summary)
                            } else {
                                cachedNewerRelease = null
                                resetUpdateButtonsIdle()
                                bubbleLabel.text = "✓ 当前已是最新版本（v$localName · Build $localCode）"
                                if (this::settingsVersionTv.isInitialized) {
                                    settingsVersionTv.setTextColor(Color.parseColor("#047857"))
                                    settingsVersionTv.text = "已是最新：v$localName (Build $localCode) ✓"
                                }
                                Toast.makeText(this@MainActivity, "当前已是最新版本 ✓", Toast.LENGTH_SHORT).show()
                            }
                        }
                        code == 404 -> {
                            bubbleLabel.text = "✦ 远端尚未发布首个 mobile-latest 预览包"
                            showReleaseFallbackDialog(
                                "仓库尚未发布首个 mobile-latest 预览标签，是否前往发布页查看？",
                                webChannelUrl.substringBeforeLast("/tag/")
                            )
                        }
                        else -> {
                            showReleaseFallbackDialog(
                                "接口返回 HTTP $code（可能触发匿名频次限制），可一键拉起手机浏览器直接打开 mobile-latest 页面升级。",
                                webChannelUrl
                            )
                        }
                    }
                }
            } catch (e: Exception) {
                runOnUiThread {
                    resetUpdateButtonsIdle()
                    showReleaseFallbackDialog(
                        "当前网络无法直连检查接口（${e.message ?: "连接超时"}），是否拉起手机浏览器打开 mobile-latest 页面？",
                        webChannelUrl
                    )
                }
            } finally {
                conn?.disconnect()
            }
        }
    }

    private fun resetUpdateButtonsIdle() {
        checkingRelease = false
        if (cachedNewerRelease != null) {
            topUpdateBtn.text = "⬆ 新版"
            topUpdateBtn.setTextColor(Color.WHITE)
            topUpdateBtn.background = cardBg("#0284C7", "#0284C7", 999)
        } else {
            topUpdateBtn.text = "↻ 更新"
            topUpdateBtn.setTextColor(Color.parseColor("#0369A1"))
            topUpdateBtn.background = cardBg("#F0F9FF", "#550EA5E9", 999)
        }
        if (this::settingsUpdateBtn.isInitialized) {
            settingsUpdateBtn.isEnabled = true
            settingsUpdateBtn.text = "检查新版本"
        }
    }

    private fun highlightNewVersionBadge(summary: MobileReleaseSummary) {
        topUpdateBtn.text = "⬆ 新版"
        topUpdateBtn.setTextColor(Color.WHITE)
        topUpdateBtn.background = cardBg("#0284C7", "#0284C7", 999)
        bubbleLabel.text = "✦ 发现新版本 ${summary.tagName}，点击一键拉起浏览器覆盖升级"
        if (this::settingsVersionTv.isInitialized) {
            settingsVersionTv.setTextColor(Color.parseColor("#0369A1"))
            settingsVersionTv.text = "发现新版：${summary.tagName} (Build ${summary.versionCode})"
        }
    }

    private fun showUpdateAvailableDialog(
        localName: String,
        localCode: Int,
        summary: MobileReleaseSummary,
    ) {
        val sizeTag = if (summary.apkSizeHuman.isNotBlank()) " (${summary.apkSizeHuman})" else ""
        val notesBlock = if (summary.notesPreview.isNotBlank()) {
            "\n\n更新内容：\n${summary.notesPreview}"
        } else {
            ""
        }
        val msg = "当前版本：v$localName (Build $localCode)\n" +
            "最新版本：v${summary.versionName} (Build ${summary.versionCode})$sizeTag\n\n" +
            "点击下方按钮将拉起手机浏览器直接下载最新签名包，安装时选择「继续安装 / 更新」即可无损保留全部 API Key 与键盘配置。" +
            notesBlock

        AlertDialog.Builder(this)
            .setTitle("✦ 发现新版本 ${summary.tagName}")
            .setMessage(msg)
            .setPositiveButton("浏览器下载升级") { _, _ ->
                openExternalBrowser(summary.targetBrowserUrl)
            }
            .setNeutralButton("查看发布页") { _, _ ->
                openExternalBrowser(summary.releaseWebUrl)
            }
            .setNegativeButton("稍后", null)
            .show()
    }

    private fun showReleaseFallbackDialog(reason: String, webUrl: String) {
        bubbleLabel.text = "✦ 可拉起手机浏览器查看最新预览包"
        AlertDialog.Builder(this)
            .setTitle("检查新版本")
            .setMessage(reason)
            .setPositiveButton("拉起浏览器查看") { _, _ ->
                openExternalBrowser(webUrl)
            }
            .setNegativeButton("取消", null)
            .show()
    }

    private fun openExternalBrowser(url: String) {
        try {
            val browseIntent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(browseIntent)
        } catch (_: Exception) {
            Toast.makeText(this, "未找到可用浏览器打开链接", Toast.LENGTH_SHORT).show()
        }
    }

    private fun triggerWorkbenchOptimize() {
        val raw = draftInput.text?.toString().orEmpty().trim()
        if (raw.isEmpty()) {
            Toast.makeText(this, "请先输入或粘贴原始草稿", Toast.LENGTH_SHORT).show()
            return
        }
        val cfg = persistCurrentConfig()
        if (!cfg.hasApiKey) {
            settingsExpanded = true
            settingsContainer.visibility = View.VISIBLE
            Toast.makeText(this, "请先在上方填写 API Key 后再生成", Toast.LENGTH_SHORT).show()
            return
        }

        activeCancel?.set(true)
        val cancel = AtomicBoolean(false)
        activeCancel = cancel

        latestOptimized = ""
        outputCard.visibility = View.VISIBLE
        outputText.text = "正在精炼提示词结构…"
        generateBtn.isEnabled = false
        generateBtn.text = "生成中…"
        avatarView.setCastingPulse(true)
        bubbleLabel.text = "✦ 正在调用专家角色重构提示词…"

        worker.execute {
            val res = PromptCompilerEngine.streamOptimize(
                rawInput = raw,
                selectedRoleId = selectedRoleId,
                thinkingMode = thinkingMode,
                cfg = cfg,
                cancelFlag = cancel,
                onRoleMatched = { matchedTitle ->
                    runOnUiThread {
                        if (!cancel.get()) {
                            roleBadgeLabel.text = "自动匹配：$matchedTitle"
                        }
                    }
                },
                onPartialUpdate = { partial ->
                    runOnUiThread {
                        if (!cancel.get()) {
                            outputText.text = partial
                        }
                    }
                }
            )
            runOnUiThread {
                if (cancel.get()) return@runOnUiThread
                generateBtn.isEnabled = true
                generateBtn.text = "✦ 生成优化提示词"
                avatarView.setCastingPulse(false)
                if (res.ok) {
                    latestOptimized = res.optimizedPrompt
                    outputText.text = res.optimizedPrompt
                    bubbleLabel.text = "✦ 优化完成！可一键复制或分享至任意 AI 应用"
                } else {
                    outputText.text = res.error ?: "生成失败"
                    bubbleLabel.text = "✦ 遇到一点问题，请检查网络或接口设置"
                }
            }
        }
    }

    private fun refreshRolePills() {
        for ((id, tv) in roleChipViews) {
            val active = id == selectedRoleId
            tv.setTextColor(Color.parseColor(if (active) "#0369A1" else "#4A5060"))
            tv.setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
            tv.background = if (active) {
                cardBg("#1E0EA5E9", "#0EA5E9", 999)
            } else {
                cardBg("#F3F0EA", "#18181B25", 999)
            }
        }
    }

    private fun refreshSkinPills() {
        for ((id, tv) in skinChipViews) {
            val active = id == currentSkin
            tv.setTextColor(Color.parseColor(if (active) "#0369A1" else "#4A5060"))
            tv.setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
            tv.background = if (active) {
                cardBg("#1E0EA5E9", "#0EA5E9", 9)
            } else {
                cardBg("#F3F0EA", "#18181B25", 9)
            }
        }
    }

    private fun refreshThinkingModePills() {
        val isDeep = thinkingMode == "deep"
        directPill.setTextColor(Color.parseColor(if (!isDeep) "#181B25" else "#686E80"))
        directPill.setTypeface(null, if (!isDeep) Typeface.BOLD else Typeface.NORMAL)
        directPill.background = cardBg(if (!isDeep) "#FFFFFF" else "#F3F0EA", "#22181B25", 999)

        deepPill.setTextColor(Color.parseColor(if (isDeep) "#FFFFFF" else "#686E80"))
        deepPill.setTypeface(null, if (isDeep) Typeface.BOLD else Typeface.NORMAL)
        deepPill.background = cardBg(if (isDeep) "#0284C7" else "#F3F0EA", if (isDeep) "#0284C7" else "#22181B25", 999)
    }

    private fun refreshProviderTabs() {
        val isCustom = providerMode == "custom"
        customFieldsWrap.visibility = if (isCustom) View.VISIBLE else View.GONE
        deepseekTab.setTypeface(null, if (!isCustom) Typeface.BOLD else Typeface.NORMAL)
        deepseekTab.setTextColor(Color.parseColor(if (!isCustom) "#0369A1" else "#686E80"))
        deepseekTab.background = cardBg(if (!isCustom) "#F0F9FF" else "#F3F0EA", if (!isCustom) "#0EA5E9" else "#18181B25", 9)

        customTab.setTypeface(null, if (isCustom) Typeface.BOLD else Typeface.NORMAL)
        customTab.setTextColor(Color.parseColor(if (isCustom) "#0369A1" else "#686E80"))
        customTab.background = cardBg(if (isCustom) "#F0F9FF" else "#F3F0EA", if (isCustom) "#0EA5E9" else "#18181B25", 9)
    }

    private fun makeSmallToolBtn(label: String, primary: Boolean = false, onTap: () -> Unit): TextView {
        return TextView(this).apply {
            text = label
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(if (primary) "#FFFFFF" else "#4A5060"))
            background = cardBg(
                if (primary) "#0284C7" else "#F3F0EA",
                if (primary) "#0284C7" else "#22181B25",
                8
            )
            setPadding(dp(10), dp(6), dp(10), dp(6))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(6) }
            setOnClickListener { onTap() }
        }
    }

    private fun cardBg(fillHex: String, strokeHex: String, cornerDp: Int): GradientDrawable =
        GradientDrawable().apply {
            setColor(Color.parseColor(fillHex))
            cornerRadius = dp(cornerDp).toFloat()
            setStroke(dp(1), Color.parseColor(strokeHex))
        }

    override fun onDestroy() {
        activeCancel?.set(true)
        worker.shutdownNow()
        super.onDestroy()
    }
}
