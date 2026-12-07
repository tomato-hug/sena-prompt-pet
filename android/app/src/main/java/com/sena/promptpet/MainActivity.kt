package com.sena.promptpet

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.speech.RecognizerIntent
import android.text.InputType
import android.text.TextUtils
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
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import com.sena.promptpet.core.ImeKeyboardLayout
import com.sena.promptpet.core.MobileReleaseParser
import com.sena.promptpet.core.MobileReleaseSummary
import com.sena.promptpet.core.PromptCompilerEngine
import com.sena.promptpet.core.PromptHistoryEntry
import com.sena.promptpet.core.PromptHistoryStore
import com.sena.promptpet.core.RoleOption
import com.sena.promptpet.core.RoleShelfEngine
import com.sena.promptpet.core.RoleShelfState
import com.sena.promptpet.core.RustPromptBridge
import com.sena.promptpet.core.SenaHapticEngine
import com.sena.promptpet.core.SenaNativePrefs
import com.sena.promptpet.core.SyncedConfig
import com.sena.promptpet.ui.PeekingSenaView
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Sena Input Method & Prompt Workbench (`MainActivity`) — v2.2.0 Mobile MVP.
 */
class MainActivity : AppCompatActivity() {

    private val worker = Executors.newSingleThreadExecutor()
    private var activeCancel: AtomicBoolean? = null

    private var currentLocale: String = "zh-CN"
    private var selectedRoleId: String = "auto"
    private var thinkingMode: String = "direct"
    private var triageMode: String = "auto"
    private var providerMode: String = "official_relay"
    private var currentSkin: String = "classic"
    private var hapticEnabled: Boolean = true
    private var imeLayout: String = ImeKeyboardLayout.QWERTY_PINYIN.wireValue
    private var numberRowEnabled: Boolean = true
    private var idleSuggestEnabled: Boolean = true

    private var customRoles: MutableList<RoleOption> = mutableListOf()
    private var roleShelfState: RoleShelfState = RoleShelfState()
    private var sessionFrozenSlotIds: List<String> = emptyList()

    private var settingsExpanded: Boolean = false
    private var checkingRelease: Boolean = false
    private var cachedNewerRelease: MobileReleaseSummary? = null

    private var latestOptimized: String = ""
    private var latestMatchedRoleId: String = "general_structurer"
    private var pendingMissingTokens: MutableList<String> = mutableListOf()

    private lateinit var avatarView: PeekingSenaView
    private lateinit var bubbleLabel: TextView
    private lateinit var topUpdateBtn: TextView
    private lateinit var roleBadgeLabel: TextView
    private lateinit var roleShelfContainer: LinearLayout
    private lateinit var draftInput: EditText
    private lateinit var toolbarHapticChip: TextView
    private lateinit var triageModeChip: TextView
    private lateinit var generateBtn: Button
    private lateinit var outputCard: LinearLayout
    private lateinit var triageBannerTv: TextView
    private lateinit var fidelityBannerWrap: LinearLayout
    private lateinit var fidelityBannerTv: TextView
    private lateinit var outputText: TextView
    private lateinit var settingsContainer: LinearLayout
    private lateinit var imeEnableBtn: Button
    private lateinit var imeSwitchBtn: Button
    private lateinit var relayQuotaBannerTv: TextView
    private lateinit var relayUrlWrap: LinearLayout
    private lateinit var relayUrlInput: EditText
    private lateinit var byokKeyWrap: LinearLayout
    private lateinit var apiKeyInput: EditText
    private lateinit var customFieldsWrap: LinearLayout
    private lateinit var baseUrlInput: EditText
    private lateinit var modelIdInput: EditText
    private lateinit var connStatusTv: TextView
    private lateinit var settingsVersionTv: TextView
    private lateinit var settingsUpdateBtn: Button
    private lateinit var numberRowChip: TextView
    private lateinit var idleSuggestChip: TextView

    private val skinChipViews = mutableMapOf<String, TextView>()
    private val imeLayoutChipViews = mutableMapOf<String, TextView>()
    private lateinit var directPill: TextView
    private lateinit var deepPill: TextView
    private lateinit var relayTab: TextView
    private lateinit var deepseekTab: TextView
    private lateinit var customTab: TextView

    private val isEn: Boolean get() = currentLocale == "en"

    private val speechLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            val matches = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
            val spoken = matches?.firstOrNull()?.trim().orEmpty()
            if (spoken.isNotEmpty() && this::draftInput.isInitialized) {
                val cur = draftInput.text?.toString().orEmpty().trim()
                val combined = if (cur.isEmpty()) spoken else "$cur $spoken"
                draftInput.setText(combined)
                draftInput.setSelection(draftInput.text?.length ?: 0)
                SenaHapticEngine.onActionClick(this, draftInput)
            }
        }
    }

    private fun dp(v: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            v.toFloat(),
            resources.displayMetrics
        ).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val cfg = SenaNativePrefs.loadConfig(this)
        currentLocale = cfg.locale
        selectedRoleId = SenaNativePrefs.getSelectedQuickRole(this)
        thinkingMode = cfg.defaultThinkingMode
        triageMode = cfg.triageMode
        providerMode = cfg.providerMode
        currentSkin = cfg.skin
        hapticEnabled = cfg.hapticEnabled
        imeLayout = cfg.imeLayout
        numberRowEnabled = cfg.numberRowEnabled
        idleSuggestEnabled = cfg.idleSuggestEnabled
        customRoles = cfg.customRoles.toMutableList()
        roleShelfState = SenaNativePrefs.loadRoleShelfState(this)
        recomputeFrozenRoleSlots()
        settingsExpanded = !cfg.isReadyToOptimize

        buildWorkbenchUi(cfg)
        applyIncomingIntentDraft(intent)
    }

    override fun onResume() {
        super.onResume()
        val liveCfg = SenaNativePrefs.loadConfig(this)
        currentSkin = liveCfg.skin
        providerMode = liveCfg.providerMode
        hapticEnabled = liveCfg.hapticEnabled
        imeLayout = liveCfg.imeLayout
        numberRowEnabled = liveCfg.numberRowEnabled
        idleSuggestEnabled = liveCfg.idleSuggestEnabled
        roleShelfState = SenaNativePrefs.loadRoleShelfState(this)
        selectedRoleId = SenaNativePrefs.getSelectedQuickRole(this)
        recomputeFrozenRoleSlots()

        if (this::avatarView.isInitialized) avatarView.loadSkinSprite(currentSkin)
        if (this::roleShelfContainer.isInitialized) rebuildAdaptiveRoleRow()
        refreshImeActivationButtons()
        refreshImePreferenceChips()
        refreshSkinPills()
        refreshProviderTabs()
        refreshRelayQuotaBanner()
        refreshHapticChip()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        applyIncomingIntentDraft(intent)
    }

    private fun allCurrentRoles(): List<RoleOption> =
        SenaNativePrefs.BUILTIN_ROLES + customRoles

    private fun slotCountForScreen(): Int {
        val widthDp = resources.displayMetrics.widthPixels / resources.displayMetrics.density
        return if (widthDp >= 420f) 3 else 2
    }

    private fun recomputeFrozenRoleSlots() {
        sessionFrozenSlotIds = RoleShelfEngine.computeSessionFrozenSlotIds(
            allDomainRoles = allCurrentRoles(),
            shelf = roleShelfState,
            slotCount = slotCountForScreen(),
            previousSlotIds = sessionFrozenSlotIds,
        )
    }

    private fun applyIncomingIntentDraft(intent: Intent?) {
        if (intent == null || !this::draftInput.isInitialized) return
        val incoming = intent.getStringExtra("sena_draft")
            ?: intent.getStringExtra(Intent.EXTRA_TEXT)
        if (!incoming.isNullOrBlank()) {
            draftInput.setText(incoming.trim())
            draftInput.setSelection(draftInput.text?.length ?: 0)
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

        val stageCard = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = cardBg("#FFFCF7", "#18181B25", 18)
            setPadding(dp(10), dp(8), dp(10), dp(8))
        }

        avatarView = PeekingSenaView(this).apply {
            loadSkinSprite(currentSkin)
            layoutParams = LinearLayout.LayoutParams(dp(52), dp(48))
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                setCastingPulse(true)
                postDelayed({ setCastingPulse(false) }, 950L)
            }
        }
        stageCard.addView(avatarView)

        val stageTextCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = dp(8)
                marginEnd = dp(6)
            }
        }
        stageTextCol.addView(TextView(this).apply {
            text = if (isEn) "Sena Input Method · AI Companion" else "星奈输入法 · 趴墙伴写与一键优化"
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
            setTypeface(typeface, Typeface.BOLD)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        })

        bubbleLabel = TextView(this).apply {
            text = if (isEn) {
                if (RustPromptBridge.isLoaded) "Rust Core Ready ✦ Free Relay + BYOK Dual-Track" else "Sena IME Ready ✦ Free Relay + BYOK Dual-Track"
            } else {
                if (RustPromptBridge.isLoaded) "Rust 原生引擎就绪 ✦ 免配置免费通道 + 自带 Key 双轨" else "定制输入法就绪 ✦ 免配置免费通道 + 自带 Key 双轨"
            }
            setTextColor(Color.parseColor("#686E80"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
        }
        stageTextCol.addView(bubbleLabel)
        stageCard.addView(stageTextCol)

        stageCard.addView(TextView(this).apply {
            text = if (isEn) "中" else "EN"
            setTextColor(Color.parseColor("#4A5060"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(typeface, Typeface.BOLD)
            background = cardBg("#F3F0EA", "#22181B25", 999)
            setPadding(dp(8), dp(6), dp(8), dp(6))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(5) }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                currentLocale = if (isEn) "zh-CN" else "en"
                persistCurrentConfig()
                recreate()
            }
        })

        topUpdateBtn = TextView(this).apply {
            text = if (isEn) "↻" else "↻ 更新"
            setTextColor(Color.parseColor("#0369A1"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(typeface, Typeface.BOLD)
            background = cardBg("#F0F9FF", "#550EA5E9", 999)
            setPadding(dp(8), dp(6), dp(8), dp(6))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(5) }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                checkMobileLatestRelease(forceNetwork = false)
            }
        }
        stageCard.addView(topUpdateBtn)

        stageCard.addView(TextView(this).apply {
            text = if (isEn) "⚙️" else "⚙️ 接口"
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTypeface(typeface, Typeface.BOLD)
            background = cardBg("#F3F0EA", "#22181B25", 999)
            setPadding(dp(9), dp(6), dp(9), dp(6))
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                settingsExpanded = !settingsExpanded
                settingsContainer.visibility = if (settingsExpanded) View.VISIBLE else View.GONE
            }
        })
        page.addView(stageCard)

        settingsContainer = buildSettingsCard(cfg)
        settingsContainer.visibility = if (settingsExpanded) View.VISIBLE else View.GONE
        page.addView(settingsContainer)

        page.addView(buildImeSetupCard())
        page.addView(buildPromptTestWorkbenchCard())

        outerScroll.addView(page)
        setContentView(outerScroll)
        refreshHapticChip()
        refreshImeActivationButtons()
        refreshImePreferenceChips()
        refreshRelayQuotaBanner()
    }

    private fun buildImeSetupCard(): LinearLayout {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg("#FFFFFF", "#1F0EA5E9", 16)
            setPadding(dp(14), dp(12), dp(14), dp(13))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }

        card.addView(TextView(this).apply {
            text = if (isEn) "⌨️ Enable Sena Input Method & Layout" else "⌨️ 启用星奈输入法与键盘方案定制"
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setTypeface(typeface, Typeface.BOLD)
        })

        card.addView(TextView(this).apply {
            text = if (isEn) {
                "Full offline Pinyin (26-Key / T9 / Shuangpin) + English QWERTY, with Sena clinging to the top rim for 1-tap in-place optimization (8s Undo)."
            } else {
                "内置纯本地 26 键全拼、九宫格、小鹤/自然码双拼与智能英文键盘；日常打字零联网，星奈趴在顶栏随时一键原地改写提示词（8 秒可撤回）。"
            }
            setTextColor(Color.parseColor("#686E80"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(4) }
        })

        val stepBtnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }

        imeEnableBtn = Button(this).apply {
            isAllCaps = false
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            layoutParams = LinearLayout.LayoutParams(0, dp(38), 1f).apply { marginEnd = dp(8) }
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@MainActivity, this)
                startActivity(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS))
            }
        }
        imeSwitchBtn = Button(this).apply {
            isAllCaps = false
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            layoutParams = LinearLayout.LayoutParams(0, dp(38), 1f)
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@MainActivity, this)
                val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
                imm?.showInputMethodPicker()
            }
        }
        stepBtnRow.addView(imeEnableBtn)
        stepBtnRow.addView(imeSwitchBtn)
        card.addView(stepBtnRow)

        val layoutScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }
        val layoutRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        imeLayoutChipViews.clear()
        for (lay in ImeKeyboardLayout.entries) {
            val chip = TextView(this).apply {
                text = lay.displayLabel(isEn)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setPadding(dp(10), dp(6), dp(10), dp(6))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(6) }
                setOnClickListener {
                    SenaHapticEngine.onLightTap(this@MainActivity, this)
                    imeLayout = lay.wireValue
                    SenaNativePrefs.updateImeLayout(this@MainActivity, lay)
                    refreshImePreferenceChips()
                }
            }
            imeLayoutChipViews[lay.wireValue] = chip
            layoutRow.addView(chip)
        }
        layoutScroll.addView(layoutRow)
        card.addView(layoutScroll)

        val optToggleRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        numberRowChip = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(10), dp(5), dp(10), dp(5))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(8) }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                numberRowEnabled = !numberRowEnabled
                persistCurrentConfig()
                refreshImePreferenceChips()
            }
        }
        idleSuggestChip = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(10), dp(5), dp(10), dp(5))
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                idleSuggestEnabled = !idleSuggestEnabled
                persistCurrentConfig()
                refreshImePreferenceChips()
            }
        }
        optToggleRow.addView(numberRowChip)
        optToggleRow.addView(idleSuggestChip)
        card.addView(optToggleRow)

        return card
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

        card.addView(TextView(this).apply {
            text = if (isEn) {
                "Dual-Track AI Engine & 5 Wall-Cling Skins"
            } else {
                "模型双轨通道（免配置官方网关 + 自带 Key）与 5 套趴墙皮肤"
            }
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setTypeface(typeface, Typeface.BOLD)
        })

        relayQuotaBannerTv = TextView(this).apply {
            setTextColor(Color.parseColor("#6D28D9"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            background = cardBg("#F5F3FF", "#558B5CF6", 10)
            setPadding(dp(10), dp(7), dp(10), dp(7))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        card.addView(relayQuotaBannerTv)

        val tabRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        relayTab = TextView(this).apply {
            text = if (isEn) "🎁 Free Relay" else "🎁 官方免费"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setPadding(dp(6), dp(7), dp(6), dp(7))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(5) }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                providerMode = "official_relay"
                refreshProviderTabs()
            }
        }
        deepseekTab = TextView(this).apply {
            text = "DeepSeek Key"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setPadding(dp(6), dp(7), dp(6), dp(7))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(5) }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                providerMode = "deepseek"
                refreshProviderTabs()
            }
        }
        customTab = TextView(this).apply {
            text = if (isEn) "Custom API" else "自定义接口"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setPadding(dp(6), dp(7), dp(6), dp(7))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                providerMode = "custom"
                refreshProviderTabs()
            }
        }
        tabRow.addView(relayTab)
        tabRow.addView(deepseekTab)
        tabRow.addView(customTab)
        card.addView(tabRow)

        relayUrlWrap = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        relayUrlInput = EditText(this).apply {
            val builtIn = BuildConfig.OFFICIAL_RELAY_URL.trim()
            hint = if (builtIn.isNotEmpty()) {
                "已内置官方网关 ($builtIn)，留空即默认启用"
            } else {
                if (isEn) "Official Relay HTTPS URL" else "填入已部署的 relay-gateway 正式 HTTPS 域名"
            }
            setText(cfg.officialRelayUrl)
            setSingleLine(true)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            background = cardBg("#FCFAF6", "#22181B25", 10)
            setPadding(dp(10), dp(8), dp(10), dp(8))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        relayUrlWrap.addView(relayUrlInput)
        card.addView(relayUrlWrap)

        customFieldsWrap = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        baseUrlInput = EditText(this).apply {
            hint = "OpenAI-Compatible Base URL"
            setText(if (cfg.providerMode == "custom") cfg.apiBaseUrl else "")
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setSingleLine(true)
            background = cardBg("#FCFAF6", "#22181B25", 10)
            setPadding(dp(10), dp(8), dp(10), dp(8))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        modelIdInput = EditText(this).apply {
            hint = "Model ID (gpt-4o-mini / qwen-plus)"
            setText(if (cfg.providerMode == "custom") cfg.modelName else "")
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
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

        byokKeyWrap = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        apiKeyInput = EditText(this).apply {
            hint = if (isEn) "Paste API Key (KeyStore AES-256 encrypted)" else "粘贴 API Key（本机 KeyStore 硬件级加密存储）"
            setText(cfg.apiKey)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setSingleLine(true)
            background = cardBg("#FCFAF6", "#22181B25", 10)
            setPadding(dp(10), dp(8), dp(10), dp(8))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        byokKeyWrap.addView(apiKeyInput)
        card.addView(byokKeyWrap)

        val skinScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }
        val skinRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        skinChipViews.clear()
        for (skin in SenaNativePrefs.SKINS_CATALOG) {
            val chip = TextView(this).apply {
                text = if (isEn) skin.nameEn else skin.nameZh
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setPadding(dp(10), dp(6), dp(10), dp(6))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(6) }
                setOnClickListener {
                    SenaHapticEngine.onLightTap(this@MainActivity, this)
                    currentSkin = skin.id
                    avatarView.loadSkinSprite(skin.id)
                    persistCurrentConfig()
                    refreshSkinPills()
                }
            }
            skinChipViews[skin.id] = chip
            skinRow.addView(chip)
        }
        refreshSkinPills()
        skinScroll.addView(skinRow)
        card.addView(skinScroll)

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
            text = if (isEn) "Test Connection" else "测试通道 (不扣次数)"
            isAllCaps = false
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTextColor(Color.parseColor("#0284C7"))
            background = cardBg("#F0F9FF", "#0EA5E9", 10)
            layoutParams = LinearLayout.LayoutParams(0, dp(38), 1f).apply { marginEnd = dp(8) }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                testCurrentEndpoint()
            }
        }
        val saveBtn = Button(this).apply {
            text = if (isEn) "Save & Sync ✓" else "保存并同步至键盘 ✓"
            isAllCaps = false
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTextColor(Color.WHITE)
            background = cardBg("#0284C7", "#0284C7", 10)
            layoutParams = LinearLayout.LayoutParams(0, dp(38), 1f)
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@MainActivity, this)
                persistCurrentConfig()
                refreshRelayQuotaBanner()
                Toast.makeText(
                    this@MainActivity,
                    if (isEn) "Synced to Sena IME ✓" else "配置已加密保存并实时同步至星奈输入法 ✓",
                    Toast.LENGTH_SHORT
                ).show()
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
            text = if (isEn) {
                "Version: v${BuildConfig.VERSION_NAME} (Build ${BuildConfig.VERSION_CODE})"
            } else {
                "当前版本：v${BuildConfig.VERSION_NAME} (Build ${BuildConfig.VERSION_CODE})"
            }
            setTextColor(Color.parseColor("#4A5060"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(8) }
        }
        settingsUpdateBtn = Button(this).apply {
            text = if (isEn) "Check Update" else "检查更新"
            isAllCaps = false
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTextColor(Color.parseColor("#0284C7"))
            background = cardBg("#F0F9FF", "#0EA5E9", 9)
            layoutParams = LinearLayout.LayoutParams(dp(92), dp(34))
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                checkMobileLatestRelease(forceNetwork = true)
            }
        }
        versionBar.addView(settingsVersionTv)
        versionBar.addView(settingsUpdateBtn)
        card.addView(versionBar)

        refreshProviderTabs()
        return card
    }

    private fun buildPromptTestWorkbenchCard(): LinearLayout {
        val mainCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg("#FFFFFF", "#1F181B25", 18)
            setPadding(dp(14), dp(13), dp(14), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }

        val roleMetaRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        roleMetaRow.addView(TextView(this).apply {
            text = if (isEn) "IME Test Sandbox & Roles" else "输入法试写沙盒与专家角色管理"
            setTextColor(Color.parseColor("#4A5060"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
        })

        roleBadgeLabel = TextView(this).apply {
            text = resolveCurrentRoleBadgeText()
            setTextColor(Color.parseColor("#0284C7"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTypeface(typeface, Typeface.BOLD)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            gravity = Gravity.END
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = dp(8)
                marginEnd = dp(8)
            }
        }
        roleMetaRow.addView(roleBadgeLabel)

        roleMetaRow.addView(TextView(this).apply {
            text = if (isEn) "🕘 History" else "🕘 历史库"
            setTextColor(Color.parseColor("#4A5060"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(typeface, Typeface.BOLD)
            background = cardBg("#F3F0EA", "#20181B25", 999)
            setPadding(dp(9), dp(4), dp(9), dp(4))
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                showHistoryVaultDialog()
            }
        })
        mainCard.addView(roleMetaRow)

        val roleScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        roleShelfContainer = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        rebuildAdaptiveRoleRow()
        roleScroll.addView(roleShelfContainer)
        mainCard.addView(roleScroll)

        draftInput = EditText(this).apply {
            hint = if (isEn) {
                "Tap here to pop up Sena Input Method and test typing + 1-tap in-place optimization…"
            } else {
                "点此唤起「星奈输入法」试打字并点击键盘右上角「✦ 一键优化」（也可直接在下方点击生成）…"
            }
            setTextColor(Color.parseColor("#181B25"))
            setHintTextColor(Color.parseColor("#94A3B8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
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

        val toolbarScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        val toolbar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        toolbar.addView(makeSmallToolBtn(if (isEn) "📋 Paste" else "📋 粘贴") { view ->
            SenaHapticEngine.onLightTap(this, view)
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            val clip = cm?.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty()
            if (clip.isNotBlank()) {
                draftInput.setText(clip)
                draftInput.setSelection(draftInput.text?.length ?: 0)
            }
        })

        toolbar.addView(makeSmallToolBtn(if (isEn) "🎤 Voice" else "🎤 语音") { view ->
            SenaHapticEngine.onLightTap(this, view)
            launchSystemSpeechInput()
        })

        toolbar.addView(makeSmallToolBtn(if (isEn) "Clear" else "清空") { view ->
            SenaHapticEngine.onLightTap(this, view)
            draftInput.setText("")
            pendingMissingTokens.clear()
            outputCard.visibility = View.GONE
        })

        toolbarHapticChip = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(9), dp(6), dp(9), dp(6))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(6) }
            setOnClickListener {
                hapticEnabled = !hapticEnabled
                persistCurrentConfig()
                refreshHapticChip()
                if (hapticEnabled) {
                    SenaHapticEngine.performHaptic(this@MainActivity, this, SenaHapticEngine.HapticKind.ACTION_CLICK, force = true)
                }
            }
        }
        toolbar.addView(toolbarHapticChip)

        triageModeChip = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(9), dp(6), dp(9), dp(6))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(6) }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                triageMode = when (triageMode) {
                    "auto" -> "on"
                    "on" -> "off"
                    else -> "auto"
                }
                persistCurrentConfig()
                refreshTriageChip()
            }
        }
        refreshTriageChip()
        toolbar.addView(triageModeChip)

        directPill = TextView(this).apply {
            text = if (isEn) "Direct" else "直出"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setPadding(dp(10), dp(5), dp(10), dp(5))
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                thinkingMode = "direct"
                persistCurrentConfig()
                refreshThinkingModePills()
            }
        }
        deepPill = TextView(this).apply {
            text = if (isEn) "Deep" else "思辨"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setPadding(dp(10), dp(5), dp(10), dp(5))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginStart = dp(4) }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                thinkingMode = "deep"
                persistCurrentConfig()
                refreshThinkingModePills()
            }
        }
        refreshThinkingModePills()
        toolbar.addView(directPill)
        toolbar.addView(deepPill)
        toolbarScroll.addView(toolbar)
        mainCard.addView(toolbarScroll)

        generateBtn = Button(this).apply {
            text = if (isEn) "✦ Optimize Prompt" else "✦ 生成优化提示词"
            isAllCaps = false
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            setTypeface(typeface, Typeface.BOLD)
            background = cardBg("#0284C7", "#0284C7", 13)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(46)
            ).apply { topMargin = dp(12) }
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@MainActivity, this)
                triggerWorkbenchOptimize()
            }
        }
        mainCard.addView(generateBtn)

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
            text = if (isEn) "Optimized Output" else "优化结果"
            setTextColor(Color.parseColor("#4A5060"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        outHead.addView(makeSmallToolBtn(if (isEn) "Share" else "分享") { view ->
            SenaHapticEngine.onLightTap(this, view)
            if (latestOptimized.isNotBlank()) {
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, latestOptimized)
                }
                startActivity(Intent.createChooser(send, if (isEn) "Share Prompt" else "分享优化提示词"))
            }
        })
        outHead.addView(makeSmallToolBtn(if (isEn) "📋 Copy" else "📋 复制提示词", primary = true) { view ->
            SenaHapticEngine.onActionClick(this, view)
            if (latestOptimized.isNotBlank()) {
                copyToClipboard(latestOptimized)
            }
        })
        outputCard.addView(outHead)

        triageBannerTv = TextView(this).apply {
            visibility = View.GONE
            setTextColor(Color.parseColor("#0369A1"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            background = cardBg("#F0F9FF", "#550EA5E9", 9)
            setPadding(dp(10), dp(6), dp(10), dp(6))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        outputCard.addView(triageBannerTv)

        fidelityBannerWrap = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            visibility = View.GONE
            background = cardBg("#FFFBEB", "#F59E0B", 9)
            setPadding(dp(10), dp(6), dp(8), dp(6))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        fidelityBannerTv = TextView(this).apply {
            setTextColor(Color.parseColor("#B45309"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(8) }
        }
        val appendMissingBtn = TextView(this).apply {
            text = if (isEn) "+ Restore" else "一键补回"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(null, Typeface.BOLD)
            background = cardBg("#D97706", "#D97706", 7)
            setPadding(dp(9), dp(5), dp(9), dp(5))
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@MainActivity, this)
                if (pendingMissingTokens.isNotEmpty() && latestOptimized.isNotBlank()) {
                    val isGen = latestMatchedRoleId == "image_generator" || latestMatchedRoleId == "video_generator"
                    latestOptimized = PromptCompilerEngine.appendMissingHardConstraints(
                        optimizedPrompt = latestOptimized,
                        missingTokens = pendingMissingTokens,
                        isGenerativeMedia = isGen,
                        isEn = isEn,
                    )
                    outputText.text = latestOptimized
                    pendingMissingTokens.clear()
                    fidelityBannerWrap.visibility = View.GONE
                }
            }
        }
        fidelityBannerWrap.addView(fidelityBannerTv)
        fidelityBannerWrap.addView(appendMissingBtn)
        outputCard.addView(fidelityBannerWrap)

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
        return mainCard
    }

    private fun refreshImeActivationButtons() {
        if (!this::imeEnableBtn.isInitialized || !this::imeSwitchBtn.isInitialized) return
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        val imeEnabled = imm?.enabledInputMethodList?.any { it.packageName == packageName } == true
        val curIme = Settings.Secure.getString(contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD).orEmpty()
        val imeSelected = curIme.startsWith("$packageName/")

        if (imeEnabled) {
            imeEnableBtn.text = if (isEn) "① Enabled ✓" else "① 已在系统启用 ✓"
            imeEnableBtn.setTextColor(Color.parseColor("#047857"))
            imeEnableBtn.background = cardBg("#ECFDF5", "#34D399", 9)
        } else {
            imeEnableBtn.text = if (isEn) "① Enable Sena IME" else "① 第一步：去启用输入法"
            imeEnableBtn.setTextColor(Color.WHITE)
            imeEnableBtn.background = cardBg("#0284C7", "#0284C7", 9)
        }

        if (imeSelected) {
            imeSwitchBtn.text = if (isEn) "② Default Active ✓" else "② 当前正在使用星奈 ✓"
            imeSwitchBtn.setTextColor(Color.WHITE)
            imeSwitchBtn.background = cardBg("#059669", "#059669", 9)
        } else {
            imeSwitchBtn.text = if (isEn) "② Switch Keyboard" else "② 第二步：切换为星奈"
            imeSwitchBtn.setTextColor(Color.parseColor("#0284C7"))
            imeSwitchBtn.background = cardBg("#F0F9FF", "#0EA5E9", 9)
        }
    }

    private fun refreshImePreferenceChips() {
        for ((wire, tv) in imeLayoutChipViews) {
            val active = wire == imeLayout
            tv.setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
            tv.setTextColor(Color.parseColor(if (active) "#0369A1" else "#4A5060"))
            tv.background = cardBg(if (active) "#E0F2FE" else "#F3F0EA", if (active) "#0EA5E9" else "#18181B25", 999)
        }
        if (this::numberRowChip.isInitialized) {
            numberRowChip.text = if (numberRowEnabled) {
                if (isEn) "123 Row: ON" else "顶部数字行: 开"
            } else {
                if (isEn) "123 Row: OFF" else "顶部数字行: 关"
            }
            numberRowChip.setTextColor(Color.parseColor(if (numberRowEnabled) "#047857" else "#686E80"))
            numberRowChip.background = cardBg(if (numberRowEnabled) "#ECFDF5" else "#F3F0EA", if (numberRowEnabled) "#34D399" else "#22181B25", 8)
        }
        if (this::idleSuggestChip.isInitialized) {
            idleSuggestChip.text = if (idleSuggestEnabled) {
                if (isEn) "10s Idle Suggest: ON" else "10秒停笔建议: 开"
            } else {
                if (isEn) "10s Idle Suggest: OFF" else "10秒停笔建议: 关"
            }
            idleSuggestChip.setTextColor(Color.parseColor(if (idleSuggestEnabled) "#0369A1" else "#686E80"))
            idleSuggestChip.background = cardBg(if (idleSuggestEnabled) "#E0F2FE" else "#F3F0EA", if (idleSuggestEnabled) "#0EA5E9" else "#22181B25", 8)
        }
    }

    private fun refreshRelayQuotaBanner() {
        if (!this::relayQuotaBannerTv.isInitialized) return
        val q = SenaNativePrefs.loadRelayQuota(this)
        val cfg = SenaNativePrefs.loadConfig(this)
        val hasUrl = cfg.effectiveRelayUrl().isNotEmpty()
        relayQuotaBannerTv.text = if (hasUrl) {
            if (isEn) {
                "🎁 Official Free Relay: ${q.monthlyRemaining}/${q.monthlyLimit} left this month · ${q.dailyRemaining}/${q.dailyLimit} today (DeepSeek · Zero-text logging)"
            } else {
                "🎁 官方免费中转额度：本月剩余 ${q.monthlyRemaining}/${q.monthlyLimit} 次 · 今日剩余 ${q.dailyRemaining}/${q.dailyLimit} 次（DeepSeek 通道 · 零文本日志）"
            }
        } else {
            if (isEn) {
                "🎁 Official Free Relay (100/mo): Enter your deployed relay-gateway HTTPS URL below, or switch to BYOK."
            } else {
                "🎁 官方免费通道（100次/月）：请在下方填入已部署的 relay-gateway 正式 HTTPS 域名，或随时切换自带 API Key。"
            }
        }
    }

    private fun resolveCurrentRoleBadgeText(): String {
        val roles = allCurrentRoles()
        if (selectedRoleId == "auto") {
            return if (isEn) "Smart Auto Match" else "自动匹配最佳专家"
        }
        val r = roles.find { it.id == selectedRoleId }
        return r?.displayTitle(isEn) ?: selectedRoleId
    }

    private fun rebuildAdaptiveRoleRow() {
        roleShelfContainer.removeAllViews()
        val roles = allCurrentRoles()
        val resolved = RoleShelfEngine.resolveVisibleRoleRow(
            allDomainRoles = roles,
            frozenSlotIds = sessionFrozenSlotIds,
            selectedRoleId = selectedRoleId,
            slotCount = slotCountForScreen(),
        )

        val autoRole = SenaNativePrefs.BUILTIN_ROLES.first()
        roleShelfContainer.addView(buildRoleChip(autoRole, isSelected = selectedRoleId == "auto", isPinned = false, isTransient = false))

        for (role in resolved.visibleRoles) {
            val isSel = selectedRoleId == role.id
            val isPin = roleShelfState.pinnedIds.contains(role.id)
            val isTrans = resolved.transientRoleId == role.id
            roleShelfContainer.addView(buildRoleChip(role, isSelected = isSel, isPinned = isPin, isTransient = isTrans))
        }

        val moreChip = TextView(this).apply {
            text = if (isEn) "More (${resolved.overflowCount}) ▾" else "更多 (${resolved.overflowCount}) ▾"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#4A5060"))
            background = cardBg("#F3F0EA", "#24181B25", 999)
            setPadding(dp(11), dp(7), dp(11), dp(7))
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                showAllRolesManagerDialog()
            }
        }
        roleShelfContainer.addView(moreChip)
    }

    private fun buildRoleChip(
        role: RoleOption,
        isSelected: Boolean,
        isPinned: Boolean,
        isTransient: Boolean,
    ): TextView {
        val pinBadge = if (isPinned && role.id != "auto") "📌 " else ""
        return TextView(this).apply {
            text = "$pinBadge${role.displayShort(isEn)}"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(null, if (isSelected) Typeface.BOLD else Typeface.NORMAL)
            setTextColor(if (isSelected) role.accentColor else Color.parseColor("#4A5060"))
            background = GradientDrawable().apply {
                setColor(Color.parseColor(if (isSelected) "#160EA5E9" else "#F3F0EA"))
                cornerRadius = dp(999).toFloat()
                if (isTransient) {
                    setStroke(dp(1), role.accentColor, dp(4).toFloat(), dp(2).toFloat())
                } else {
                    setStroke(dp(1), if (isSelected) role.accentColor else Color.parseColor("#18181B25"))
                }
            }
            setPadding(dp(11), dp(7), dp(11), dp(7))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(6) }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                selectedRoleId = role.id
                SenaNativePrefs.setSelectedQuickRole(this@MainActivity, role.id)
                roleBadgeLabel.text = resolveCurrentRoleBadgeText()
                rebuildAdaptiveRoleRow()
            }
            if (role.isCustom) {
                setOnLongClickListener {
                    SenaHapticEngine.onActionClick(this@MainActivity, this)
                    showCustomRoleEditorDialog(role)
                    true
                }
            }
        }
    }

    private fun showAllRolesManagerDialog() {
        val scroll = ScrollView(this)
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(10), dp(16), dp(8))
        }
        scroll.addView(container)
        var dialogRef: AlertDialog? = null

        fun populateRows() {
            container.removeAllViews()
            val domainRoles = allCurrentRoles().filter { it.id != "auto" }
            for (role in domainRoles) {
                val isSel = selectedRoleId == role.id
                val isPin = roleShelfState.pinnedIds.contains(role.id)
                val row = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    background = cardBg(if (isSel) "#F0F9FF" else "#F7F4EE", if (isSel) "#0EA5E9" else "#16181B25", 10)
                    setPadding(dp(10), dp(8), dp(8), dp(8))
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    ).apply { bottomMargin = dp(6) }
                }
                val titleCol = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                    setOnClickListener {
                        SenaHapticEngine.onLightTap(this@MainActivity, this)
                        selectedRoleId = role.id
                        SenaNativePrefs.setSelectedQuickRole(this@MainActivity, role.id)
                        roleBadgeLabel.text = resolveCurrentRoleBadgeText()
                        rebuildAdaptiveRoleRow()
                        dialogRef?.dismiss()
                    }
                }
                titleCol.addView(TextView(this).apply {
                    text = role.displayShort(isEn) + (if (role.isCustom) " · 自定义" else "")
                    setTextColor(Color.parseColor("#181B25"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                    setTypeface(null, Typeface.BOLD)
                })
                titleCol.addView(TextView(this).apply {
                    text = role.displayTitle(isEn)
                    setTextColor(Color.parseColor("#686E80"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                })
                row.addView(titleCol)

                if (role.isCustom) {
                    row.addView(TextView(this).apply {
                        text = "✎"
                        setTextColor(Color.parseColor("#4A5060"))
                        background = cardBg("#FFFFFF", "#22181B25", 7)
                        setPadding(dp(8), dp(4), dp(8), dp(4))
                        layoutParams = LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.WRAP_CONTENT,
                            ViewGroup.LayoutParams.WRAP_CONTENT
                        ).apply { marginEnd = dp(6) }
                        setOnClickListener {
                            dialogRef?.dismiss()
                            showCustomRoleEditorDialog(role)
                        }
                    })
                }

                row.addView(TextView(this).apply {
                    text = if (isPin) "📌 已置顶" else "📌 置顶"
                    setTextColor(Color.parseColor(if (isPin) "#0369A1" else "#686E80"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                    background = cardBg(if (isPin) "#E0F2FE" else "#FFFFFF", if (isPin) "#0EA5E9" else "#22181B25", 7)
                    setPadding(dp(8), dp(5), dp(8), dp(5))
                    setOnClickListener {
                        SenaHapticEngine.onLightTap(this@MainActivity, this)
                        roleShelfState = RoleShelfEngine.toggleRolePin(roleShelfState, role.id)
                        SenaNativePrefs.saveRoleShelfState(this@MainActivity, roleShelfState)
                        recomputeFrozenRoleSlots()
                        rebuildAdaptiveRoleRow()
                        populateRows()
                    }
                })
                container.addView(row)
            }
        }
        populateRows()

        dialogRef = AlertDialog.Builder(this)
            .setTitle(if (isEn) "All Expert Roles" else "全部专家角色与置顶管理")
            .setView(scroll)
            .setPositiveButton(if (isEn) "+ Custom Role" else "+ 新建自定义角色") { _, _ ->
                showCustomRoleEditorDialog(null)
            }
            .setNegativeButton(if (isEn) "Close" else "关闭", null)
            .create()
        dialogRef.show()
    }

    private fun showCustomRoleEditorDialog(editing: RoleOption?) {
        val wrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(12), dp(18), dp(6))
        }
        val nameInput = EditText(this).apply {
            hint = if (isEn) "Role Name" else "角色名称（如：硬件结构评审师）"
            setText(editing?.roleTitleZh.orEmpty())
            setSingleLine(true)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            background = cardBg("#FCFAF6", "#22181B25", 10)
            setPadding(dp(10), dp(8), dp(10), dp(8))
        }
        wrap.addView(nameInput)

        val specInput = EditText(this).apply {
            hint = if (isEn) "Expert system specification…" else "专业准则与输出约束规范…"
            setText(editing?.systemSpecZh.orEmpty())
            minLines = 3
            maxLines = 6
            gravity = Gravity.TOP or Gravity.START
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            background = cardBg("#FCFAF6", "#22181B25", 10)
            setPadding(dp(10), dp(8), dp(10), dp(8))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }
        wrap.addView(specInput)

        val pickedHex = editing?.accentHex ?: SenaNativePrefs.CUSTOM_ROLE_SWATCHES.first()
        val builder = AlertDialog.Builder(this)
            .setTitle(if (editing != null) "编辑自定义角色" else "新建自定义专家角色")
            .setView(wrap)
            .setPositiveButton(if (isEn) "Save" else "保存并同步键盘") { _, _ ->
                val rawName = nameInput.text?.toString().orEmpty().trim()
                if (rawName.isEmpty()) return@setPositiveButton
                val built = SenaNativePrefs.buildCustomRoleOption(
                    existingId = editing?.id,
                    nameInput = rawName,
                    specInput = specInput.text?.toString().orEmpty(),
                    accentHexInput = pickedHex,
                )
                val idx = customRoles.indexOfFirst { it.id == built.id }
                if (idx >= 0) customRoles[idx] = built else customRoles.add(built)
                selectedRoleId = built.id
                SenaNativePrefs.setSelectedQuickRole(this, built.id)
                persistCurrentConfig()
                recomputeFrozenRoleSlots()
                roleBadgeLabel.text = resolveCurrentRoleBadgeText()
                rebuildAdaptiveRoleRow()
            }
            .setNegativeButton(if (isEn) "Cancel" else "取消", null)

        if (editing != null) {
            builder.setNeutralButton(if (isEn) "Delete" else "删除") { _, _ ->
                customRoles.removeAll { it.id == editing.id }
                if (selectedRoleId == editing.id) {
                    selectedRoleId = "auto"
                    SenaNativePrefs.setSelectedQuickRole(this, "auto")
                }
                persistCurrentConfig()
                recomputeFrozenRoleSlots()
                roleBadgeLabel.text = resolveCurrentRoleBadgeText()
                rebuildAdaptiveRoleRow()
            }
        }
        builder.show()
    }

    private fun showHistoryVaultDialog() {
        val scroll = ScrollView(this)
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(10), dp(16), dp(8))
        }
        scroll.addView(container)
        var dialogRef: AlertDialog? = null
        val fmt = SimpleDateFormat("MM-dd HH:mm", Locale.getDefault())

        fun renderEntries(entries: List<PromptHistoryEntry>) {
            container.removeAllViews()
            if (entries.isEmpty()) {
                container.addView(TextView(this).apply {
                    text = "暂无本机优化历史。在星奈输入法、划词菜单或沙盒生成的提示词均会自动保存在本机。"
                    setTextColor(Color.parseColor("#686E80"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                    setPadding(0, dp(8), 0, dp(12))
                })
                return
            }
            for (item in entries) {
                val card = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    background = cardBg(if (item.starred) "#FFFBEB" else "#F7F4EE", if (item.starred) "#F59E0B" else "#18181B25", 11)
                    setPadding(dp(10), dp(8), dp(10), dp(8))
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    ).apply { bottomMargin = dp(8) }
                }
                val metaRow = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                }
                metaRow.addView(TextView(this).apply {
                    text = "${item.roleTitle} · ${fmt.format(Date(item.createdAtMs))}"
                    setTextColor(Color.parseColor("#686E80"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                })
                metaRow.addView(TextView(this).apply {
                    text = if (item.starred) "★ 已收藏" else "☆ 收藏"
                    setTextColor(Color.parseColor(if (item.starred) "#D97706" else "#686E80"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                    setPadding(dp(6), dp(2), dp(6), dp(2))
                    setOnClickListener {
                        renderEntries(PromptHistoryStore.toggleStar(this@MainActivity, item.id))
                    }
                })
                card.addView(metaRow)
                card.addView(TextView(this).apply {
                    text = item.optimizedPrompt.replace('\n', ' ').take(100)
                    setTextColor(Color.parseColor("#181B25"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    ).apply { topMargin = dp(4) }
                })
                val btnRow = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.END
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    ).apply { topMargin = dp(6) }
                }
                btnRow.addView(makeSmallToolBtn("📋 复制", primary = true) {
                    copyToClipboard(item.optimizedPrompt)
                    dialogRef?.dismiss()
                })
                card.addView(btnRow)
                container.addView(card)
            }
        }
        renderEntries(PromptHistoryStore.loadEntries(this))

        dialogRef = AlertDialog.Builder(this)
            .setTitle("🕘 本机优化历史库")
            .setView(scroll)
            .setNeutralButton("清空未收藏") { _, _ -> PromptHistoryStore.clearUnstarred(this) }
            .setNegativeButton("关闭", null)
            .create()
        dialogRef.show()
    }

    private fun launchSystemSpeechInput() {
        try {
            val speechIntent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, if (isEn) "en-US" else "zh-CN")
            }
            speechLauncher.launch(speechIntent)
        } catch (_: Exception) {
            Toast.makeText(this, "当前设备未安装系统语音识别服务", Toast.LENGTH_SHORT).show()
        }
    }

    private fun persistCurrentConfig(): SyncedConfig {
        val fallback = SenaNativePrefs.loadConfig(this)
        val relayUrl = if (this::relayUrlInput.isInitialized) {
            relayUrlInput.text?.toString().orEmpty().trim()
        } else {
            fallback.officialRelayUrl
        }
        val key = if (this::apiKeyInput.isInitialized) {
            apiKeyInput.text?.toString().orEmpty().trim()
        } else {
            fallback.apiKey
        }
        val baseUrl = if (providerMode == "custom") {
            if (this::baseUrlInput.isInitialized) {
                baseUrlInput.text?.toString().orEmpty().trim().ifEmpty { "https://api.deepseek.com" }
            } else {
                fallback.apiBaseUrl
            }
        } else {
            "https://api.deepseek.com"
        }
        val model = if (providerMode == "custom") {
            if (this::modelIdInput.isInitialized) {
                modelIdInput.text?.toString().orEmpty().trim().ifEmpty { "deepseek-chat" }
            } else {
                fallback.modelName
            }
        } else {
            "deepseek-chat"
        }

        val next = fallback.copy(
            locale = currentLocale,
            skin = currentSkin,
            providerMode = providerMode,
            officialRelayUrl = relayUrl,
            apiBaseUrl = baseUrl,
            modelName = model,
            apiKey = key,
            triageMode = triageMode,
            defaultThinkingMode = thinkingMode,
            customRoles = customRoles.toList(),
            hapticEnabled = hapticEnabled,
            imeLayout = imeLayout,
            numberRowEnabled = numberRowEnabled,
            idleSuggestEnabled = idleSuggestEnabled,
        )
        SenaNativePrefs.saveConfig(this, next)
        return next
    }

    private fun testCurrentEndpoint() {
        val cfg = persistCurrentConfig()
        connStatusTv.visibility = View.VISIBLE
        connStatusTv.setTextColor(Color.parseColor("#4A5060"))
        connStatusTv.text = if (isEn) "Testing endpoint…" else "正在探测接口连通性（免费网关 ping 不扣额度）…"

        worker.execute {
            val res = PromptCompilerEngine.testEndpointConnection(cfg)
            runOnUiThread {
                if (res.relayQuota != null) {
                    SenaNativePrefs.saveRelayQuota(this@MainActivity, res.relayQuota)
                    refreshRelayQuotaBanner()
                }
                connStatusTv.setTextColor(Color.parseColor(if (res.ok) "#047857" else "#B91C1C"))
                connStatusTv.text = res.message
                if (res.ok) {
                    SenaHapticEngine.onOptimizationSuccess(this@MainActivity, connStatusTv)
                }
            }
        }
    }

    private fun triggerWorkbenchOptimize() {
        val raw = draftInput.text?.toString().orEmpty().trim()
        if (raw.isEmpty()) {
            Toast.makeText(this, if (isEn) "Enter a draft first" else "请先输入草稿文本", Toast.LENGTH_SHORT).show()
            return
        }
        val cfg = persistCurrentConfig()
        if (!cfg.isReadyToOptimize) {
            settingsExpanded = true
            settingsContainer.visibility = View.VISIBLE
            Toast.makeText(
                this,
                if (cfg.isOfficialRelayMode) "请先在上方填入官方中转网关 HTTPS 地址或切换自带 Key" else "请先在上方粘贴 API Key",
                Toast.LENGTH_SHORT
            ).show()
            return
        }

        roleShelfState = SenaNativePrefs.recordRoleUsageIfExplicit(this, selectedRoleId)
        activeCancel?.set(true)
        val cancel = AtomicBoolean(false)
        activeCancel = cancel

        latestOptimized = ""
        pendingMissingTokens.clear()
        triageBannerTv.visibility = View.GONE
        fidelityBannerWrap.visibility = View.GONE
        outputCard.visibility = View.VISIBLE
        outputText.text = if (isEn) "Structuring expert prompt…" else "正在重构结构化提示词…"
        generateBtn.isEnabled = false
        generateBtn.text = if (isEn) "Generating…" else "生成中…"
        avatarView.setCastingPulse(true)

        worker.execute {
            val res = PromptCompilerEngine.streamOptimize(
                rawInput = raw,
                selectedRoleId = selectedRoleId,
                thinkingMode = thinkingMode,
                cfg = cfg,
                cancelFlag = cancel,
                autoAppendMissing = false,
                onRoleMatched = { matchedTitle ->
                    runOnUiThread {
                        if (!cancel.get()) {
                            roleBadgeLabel.text = if (isEn) "Matched: $matchedTitle" else "匹配：$matchedTitle"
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
                generateBtn.text = if (isEn) "✦ Optimize Prompt" else "✦ 生成优化提示词"
                avatarView.setCastingPulse(false)

                if (res.relayQuota != null) {
                    SenaNativePrefs.saveRelayQuota(this@MainActivity, res.relayQuota)
                    refreshRelayQuotaBanner()
                }

                if (res.ok) {
                    latestOptimized = res.optimizedPrompt
                    latestMatchedRoleId = res.matchedRoleId
                    outputText.text = res.optimizedPrompt
                    SenaHapticEngine.onOptimizationSuccess(this@MainActivity, outputCard)

                    if (res.triageTriggered && (!res.triageIntent.isNullOrBlank() || !res.triageAmbiguities.isNullOrBlank())) {
                        val lines = mutableListOf<String>()
                        if (!res.triageIntent.isNullOrBlank()) {
                            lines.add("✦ 终态意图：${res.triageIntent}")
                        }
                        if (!res.triageAmbiguities.isNullOrBlank()) {
                            lines.add("⚠️ 待澄清：${res.triageAmbiguities}")
                        }
                        triageBannerTv.text = lines.joinToString("\n")
                        triageBannerTv.visibility = View.VISIBLE
                    }

                    if (res.missingHardTokens.isNotEmpty()) {
                        pendingMissingTokens.clear()
                        pendingMissingTokens.addAll(res.missingHardTokens)
                        fidelityBannerTv.text = "⚠️ 遗漏硬约束：" + res.missingHardTokens.joinToString("、") { "`$it`" }
                        fidelityBannerWrap.visibility = View.VISIBLE
                    }

                    PromptHistoryStore.recordOptimization(
                        context = this@MainActivity,
                        rawDraft = raw,
                        optimizedPrompt = res.optimizedPrompt,
                        roleId = res.matchedRoleId,
                        roleTitle = res.matchedRoleTitle,
                        sourceChannel = "workbench",
                    )
                } else {
                    outputText.text = res.error ?: "Error"
                    if (res.needsEndpointSetup) {
                        settingsExpanded = true
                        settingsContainer.visibility = View.VISIBLE
                    }
                }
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

        topUpdateBtn.text = "…"
        worker.execute {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(apiEndpoint).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 8000
                    readTimeout = 8000
                    setRequestProperty("Accept", "application/vnd.github+json")
                    setRequestProperty("User-Agent", "SenaIME-Mobile/$localName")
                }
                val code = conn.responseCode
                val bodyText = (if (code in 200..299) conn.inputStream else conn.errorStream)
                    ?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() }.orEmpty()

                runOnUiThread {
                    checkingRelease = false
                    topUpdateBtn.text = if (isEn) "↻" else "↻ 更新"
                    if (code in 200..299) {
                        val summary = MobileReleaseParser.parseGitHubTagJson(bodyText, webChannelUrl)
                        if (summary != null && MobileReleaseParser.isNewerRelease(localCode, summary)) {
                            cachedNewerRelease = summary
                            showUpdateAvailableDialog(localName, localCode, summary)
                        } else {
                            Toast.makeText(this@MainActivity, "当前已是最新版本 (v$localName) ✓", Toast.LENGTH_SHORT).show()
                        }
                    } else {
                        Toast.makeText(
                            this@MainActivity,
                            if (isEn) "Internal beta build (v$localName) — not publicly released ✓"
                            else "当前为内部测试版 (v$localName)，暂未对外公开发布 ✓",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                }
            } catch (_: Exception) {
                runOnUiThread {
                    checkingRelease = false
                    topUpdateBtn.text = if (isEn) "↻" else "↻ 更新"
                    Toast.makeText(
                        this@MainActivity,
                        if (isEn) "Internal beta build (v$localName)"
                        else "当前为内部测试版 (v$localName)",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            } finally {
                conn?.disconnect()
            }
        }
    }

    private fun showUpdateAvailableDialog(localName: String, localCode: Int, summary: MobileReleaseSummary) {
        AlertDialog.Builder(this)
            .setTitle("✦ 发现新版 ${summary.tagName}")
            .setMessage("当前：v$localName (Build $localCode)\n最新：v${summary.versionName} (Build ${summary.versionCode})\n\n下载后直接点击覆盖安装即可保留全部输入法配置与密钥。")
            .setPositiveButton("浏览器下载覆盖升级") { _, _ -> openExternalBrowser(summary.targetBrowserUrl) }
            .setNegativeButton("稍后", null)
            .show()
    }

    private fun openExternalBrowser(url: String) {
        runCatching {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }

    private fun copyToClipboard(text: String) {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        cm?.setPrimaryClip(ClipData.newPlainText("Sena Optimized Prompt", text))
        Toast.makeText(this, if (isEn) "Copied ✦" else "已复制到剪贴板 ✦", Toast.LENGTH_SHORT).show()
    }

    private fun refreshHapticChip() {
        if (!this::toolbarHapticChip.isInitialized) return
        toolbarHapticChip.text = SenaHapticEngine.hapticBadgeLabel(hapticEnabled, isEn)
        toolbarHapticChip.setTextColor(Color.parseColor(if (hapticEnabled) "#047857" else "#686E80"))
        toolbarHapticChip.background = cardBg(if (hapticEnabled) "#ECFDF5" else "#F3F0EA", if (hapticEnabled) "#34D399" else "#22181B25", 8)
    }

    private fun refreshTriageChip() {
        if (!this::triageModeChip.isInitialized) return
        when (triageMode) {
            "on" -> {
                triageModeChip.text = if (isEn) "Triage: ON" else "消噪: 开"
                triageModeChip.setTextColor(Color.parseColor("#0369A1"))
                triageModeChip.background = cardBg("#E0F2FE", "#0EA5E9", 8)
            }
            "off" -> {
                triageModeChip.text = if (isEn) "Triage: OFF" else "消噪: 关"
                triageModeChip.setTextColor(Color.parseColor("#686E80"))
                triageModeChip.background = cardBg("#F3F0EA", "#22181B25", 8)
            }
            else -> {
                triageModeChip.text = if (isEn) "Triage: Auto" else "消噪: 自动"
                triageModeChip.setTextColor(Color.parseColor("#4A5060"))
                triageModeChip.background = cardBg("#F7F4EE", "#22181B25", 8)
            }
        }
    }

    private fun refreshSkinPills() {
        for ((id, tv) in skinChipViews) {
            val active = id == currentSkin
            tv.setTextColor(Color.parseColor(if (active) "#0369A1" else "#4A5060"))
            tv.setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
            tv.background = cardBg(if (active) "#1E0EA5E9" else "#F3F0EA", if (active) "#0EA5E9" else "#18181B25", 999)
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
        val isRelay = providerMode == "official_relay"
        val isDeepseek = providerMode == "deepseek"
        val isCustom = providerMode == "custom"

        relayUrlWrap.visibility = if (isRelay) View.VISIBLE else View.GONE
        customFieldsWrap.visibility = if (isCustom) View.VISIBLE else View.GONE
        byokKeyWrap.visibility = if (!isRelay) View.VISIBLE else View.GONE

        fun styleTab(tv: TextView, active: Boolean, activeColor: String, activeFill: String, activeStroke: String) {
            tv.setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
            tv.setTextColor(Color.parseColor(if (active) activeColor else "#686E80"))
            tv.background = cardBg(if (active) activeFill else "#F3F0EA", if (active) activeStroke else "#18181B25", 9)
        }

        styleTab(relayTab, isRelay, "#6D28D9", "#F3E8FF", "#8B5CF6")
        styleTab(deepseekTab, isDeepseek, "#0369A1", "#F0F9FF", "#0EA5E9")
        styleTab(customTab, isCustom, "#0369A1", "#F0F9FF", "#0EA5E9")
    }

    private fun makeSmallToolBtn(label: String, primary: Boolean = false, onTap: (View) -> Unit): TextView {
        return TextView(this).apply {
            text = label
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(if (primary) "#FFFFFF" else "#4A5060"))
            background = cardBg(if (primary) "#0284C7" else "#F3F0EA", if (primary) "#0284C7" else "#22181B25", 8)
            setPadding(dp(9), dp(6), dp(9), dp(6))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(6) }
            setOnClickListener { onTap(this) }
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
