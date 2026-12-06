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
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.speech.RecognizerIntent
import android.text.Editable
import android.text.InputType
import android.text.TextUtils
import android.text.TextWatcher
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
import com.sena.promptpet.core.MobileReleaseParser
import com.sena.promptpet.core.MobileReleaseSummary
import com.sena.promptpet.core.PromptCompilerEngine
import com.sena.promptpet.core.PromptHistoryEntry
import com.sena.promptpet.core.PromptHistoryStore
import com.sena.promptpet.core.RoleOption
import com.sena.promptpet.core.RoleShelfEngine
import com.sena.promptpet.core.RoleShelfState
import com.sena.promptpet.core.RustPromptBridge
import com.sena.promptpet.core.SenaNativePrefs
import com.sena.promptpet.core.SenaTactileAudioEngine
import com.sena.promptpet.core.SyncedConfig
import com.sena.promptpet.overlay.SenaFloatingBadgeService
import com.sena.promptpet.ui.PeekingSenaView
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

/**
 * Pure Native Android Warm-Porcelain Workbench (`MainActivity`) — Desktop `v2.1.10` Full Parity.
 *
 * Includes:
 * - Single-row 14-day Frecency Adaptive Role Shelf + up to 3 Pins + Transient Active Slot + Custom Roles CRUD
 * - Feather-light Tactile HapticFeedback + Offline 24 kHz PCM Pebble (`🪨 石子音`) & Music Box (`🎐 八音盒`) Engine
 * - Zero-permission `RecognizerIntent` Speech-to-Draft (`🎤 语音`)
 * - Single-stream `@triage:` oral backtrack summary + Hard-Token Fidelity Audit (`[一键补回]`)
 * - Cross-channel Local Prompt History & Starred Vault (`🕘 历史`)
 * - `mobile-latest` In-App Update Checker (`↻ 更新`) & `中 / EN` bilingual switch
 */
class MainActivity : AppCompatActivity() {

    private val worker = Executors.newSingleThreadExecutor()
    private var activeCancel: AtomicBoolean? = null

    private var currentLocale: String = "zh-CN"
    private var selectedRoleId: String = "auto"
    private var thinkingMode: String = "direct"
    private var triageMode: String = "auto"
    private var providerMode: String = "deepseek"
    private var currentSkin: String = "classic"
    private var hapticEnabled: Boolean = true
    private var typingSoundMode: String = "pebble"
    private var soundVolume: Float = 0.68f
    private var musicBoxPiece: String = "auto_cycle"
    private var suppressDraftTypingSfx: Boolean = false

    private var customRoles: MutableList<RoleOption> = mutableListOf()
    private var roleShelfState: RoleShelfState = RoleShelfState()
    private var sessionFrozenSlotIds: List<String> = emptyList()

    private var settingsExpanded: Boolean = false
    private var hubExpanded: Boolean = true
    private var checkingRelease: Boolean = false
    private var cachedNewerRelease: MobileReleaseSummary? = null

    private var latestOptimized: String = ""
    private var latestMatchedRoleId: String = "general_structurer"
    private var pendingMissingTokens: MutableList<String> = mutableListOf()

    private lateinit var avatarView: PeekingSenaView
    private lateinit var appTitleTv: TextView
    private lateinit var bubbleLabel: TextView
    private lateinit var topUpdateBtn: TextView
    private lateinit var langBtn: TextView
    private lateinit var roleSectionLabel: TextView
    private lateinit var roleBadgeLabel: TextView
    private lateinit var roleShelfContainer: LinearLayout
    private lateinit var draftInput: EditText
    private lateinit var toolbarSoundChip: TextView
    private lateinit var toolbarHapticChip: TextView
    private lateinit var triageModeChip: TextView
    private lateinit var generateBtn: Button
    private lateinit var outputCard: LinearLayout
    private lateinit var triageBannerTv: TextView
    private lateinit var fidelityBannerWrap: LinearLayout
    private lateinit var fidelityBannerTv: TextView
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
    private lateinit var settingsHapticChip: TextView
    private lateinit var musicBoxPieceWrap: HorizontalScrollView

    private val skinChipViews = mutableMapOf<String, TextView>()
    private val soundModeChipViews = mutableMapOf<String, TextView>()
    private val musicBoxPieceViews = mutableMapOf<String, TextView>()
    private lateinit var directPill: TextView
    private lateinit var deepPill: TextView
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
                setDraftTextSilently(combined)
                SenaTactileAudioEngine.onActionClick(this, draftInput)
                bubbleLabel.text = if (isEn) {
                    "✦ Voice draft captured — tap Generate to refine!"
                } else {
                    "✦ 语音口语草稿已填入，点下方按钮即可自动消噪重构！"
                }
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
        typingSoundMode = cfg.typingSoundMode
        soundVolume = cfg.soundVolume
        musicBoxPiece = cfg.musicBoxPiece
        customRoles = cfg.customRoles.toMutableList()
        roleShelfState = SenaNativePrefs.loadRoleShelfState(this)
        recomputeFrozenRoleSlots()
        settingsExpanded = !cfg.hasApiKey

        buildWorkbenchUi(cfg)
        applyIncomingIntentDraft(intent)

        if (Settings.canDrawOverlays(this) && SenaNativePrefs.isFloatingBadgeMarkedActive(this)) {
            startBadgeService(true)
        }
    }

    override fun onResume() {
        super.onResume()
        // Sync live preferences & role shelf freshly when returning from external apps / 48dp keyboard
        val liveCfg = SenaNativePrefs.loadConfig(this)
        hapticEnabled = liveCfg.hapticEnabled
        typingSoundMode = liveCfg.typingSoundMode
        soundVolume = liveCfg.soundVolume
        musicBoxPiece = liveCfg.musicBoxPiece
        roleShelfState = SenaNativePrefs.loadRoleShelfState(this)
        selectedRoleId = SenaNativePrefs.getSelectedQuickRole(this)
        recomputeFrozenRoleSlots()
        if (this::roleShelfContainer.isInitialized) {
            rebuildAdaptiveRoleRow()
        }
        refreshTactileAndSoundUi()
        refreshIntegrationButtons()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        applyIncomingIntentDraft(intent)
    }

    private fun setDraftTextSilently(text: String) {
        if (!this::draftInput.isInitialized) return
        suppressDraftTypingSfx = true
        try {
            draftInput.setText(text)
            draftInput.setSelection(draftInput.text?.length ?: 0)
        } finally {
            suppressDraftTypingSfx = false
        }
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
            setDraftTextSilently(incoming.trim())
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
            setPadding(dp(10), dp(8), dp(10), dp(8))
        }

        avatarView = PeekingSenaView(this, PeekingSenaView.Mode.IME_PEEKING_BAR).apply {
            loadSkinSprite(currentSkin)
            layoutParams = LinearLayout.LayoutParams(dp(54), dp(48))
            setOnClickListener {
                SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
                bubbleLabel.text = if (isEn) {
                    "Hehe ~ select text anywhere or switch to Sena keyboard to summon me ✦"
                } else {
                    "嘿嘿～长按划词、点贴边微章或切到伴写键盘都能召唤我 ✦"
                }
                setCastingPulse(true)
                postDelayed({ setCastingPulse(false) }, 1100L)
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
        appTitleTv = TextView(this).apply {
            text = if (isEn) "Sena · Prompt Optimizer" else "星奈 · 提示词专业优化"
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
            setTypeface(typeface, Typeface.BOLD)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        stageTextCol.addView(appTitleTv)

        bubbleLabel = TextView(this).apply {
            text = if (isEn) {
                if (RustPromptBridge.isLoaded) "Rust JNI Core Ready ✦ 3 Cross-App Channels" else "Dual Core Ready ✦ 3 Cross-App Channels"
            } else {
                if (RustPromptBridge.isLoaded) "Rust 原生引擎就绪 ✦ 划词 / 悬浮微章 / 伴写键盘" else "移动双核就绪 ✦ 划词 / 悬浮微章 / 伴写键盘"
            }
            setTextColor(Color.parseColor("#686E80"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
        }
        stageTextCol.addView(bubbleLabel)
        stageCard.addView(stageTextCol)

        langBtn = TextView(this).apply {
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
                SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
                currentLocale = if (isEn) "zh-CN" else "en"
                persistCurrentConfig()
                recreate()
            }
        }
        stageCard.addView(langBtn)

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
                SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
                checkMobileLatestRelease(forceNetwork = false)
            }
        }
        stageCard.addView(topUpdateBtn)

        val gearBtn = TextView(this).apply {
            text = if (isEn) "⚙️" else "⚙️ 设置"
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTypeface(typeface, Typeface.BOLD)
            background = cardBg("#F3F0EA", "#22181B25", 999)
            setPadding(dp(9), dp(6), dp(9), dp(6))
            setOnClickListener {
                SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
                settingsExpanded = !settingsExpanded
                settingsContainer.visibility = if (settingsExpanded) View.VISIBLE else View.GONE
            }
        }
        stageCard.addView(gearBtn)
        page.addView(stageCard)

        // 2. Model API, Skin & Tactile/Sound Settings Drawer
        settingsContainer = buildSettingsCard(cfg)
        settingsContainer.visibility = if (settingsExpanded) View.VISIBLE else View.GONE
        page.addView(settingsContainer)

        // 3. Cross-App 1-Tap Optimization Modes Hub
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

        // Role Header Row + History Vault Entry
        val roleMetaRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        roleSectionLabel = TextView(this).apply {
            text = if (isEn) "Expert Role" else "专业角色"
            setTextColor(Color.parseColor("#4A5060"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
        }
        roleMetaRow.addView(roleSectionLabel)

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

        val historyBtn = TextView(this).apply {
            text = if (isEn) "🕘 History" else "🕘 历史"
            setTextColor(Color.parseColor("#4A5060"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(typeface, Typeface.BOLD)
            background = cardBg("#F3F0EA", "#20181B25", 999)
            setPadding(dp(9), dp(4), dp(9), dp(4))
            setOnClickListener {
                SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
                showHistoryVaultDialog()
            }
        }
        roleMetaRow.addView(historyBtn)
        mainCard.addView(roleMetaRow)

        // Single-Row 14-Day Frecency Adaptive Role Shelf (`[✦ 智能] + Frozen Slots + [更多 (N) ▾]`)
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

        // Draft Input Box with Live Pebble / Music Box Keystroke Watcher
        draftInput = EditText(this).apply {
            hint = if (isEn) {
                "Type, paste, or speak your rough draft (e.g. flash-sale Redis API / rainy neon fox portrait --ar 9:16)…"
            } else {
                "输入、粘贴或点下方「🎤 语音」说出草稿（支持口语反悔自动消噪与 --ar 9:16 硬参数保护）…"
            }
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
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                    if (suppressDraftTypingSfx) return
                    if ((count > 0 || before > 0) && abs(count - before) <= 10) {
                        SenaTactileAudioEngine.onKeystroke(this@MainActivity, this@apply)
                    }
                }
                override fun afterTextChanged(s: Editable?) {}
            })
        }
        mainCard.addView(draftInput)

        // Input Toolbar (Paste / Voice / Clear / Sound Mode / Haptic / Triage Mode / Direct vs Deep)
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
            SenaTactileAudioEngine.onLightTap(this, view)
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            val clip = cm?.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty()
            if (clip.isNotBlank()) {
                setDraftTextSilently(clip)
            }
        })

        toolbar.addView(makeSmallToolBtn(if (isEn) "🎤 Voice" else "🎤 语音") { view ->
            SenaTactileAudioEngine.onLightTap(this, view)
            launchSystemSpeechInput()
        })

        toolbar.addView(makeSmallToolBtn(if (isEn) "Clear" else "清空") { view ->
            SenaTactileAudioEngine.onLightTap(this, view)
            setDraftTextSilently("")
            pendingMissingTokens.clear()
            outputCard.visibility = View.GONE
        })

        // Quick Cycling Sound Mode Pill (`🪨 石子音` -> `🎐 八音盒` -> `🔇 静音`)
        toolbarSoundChip = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(9), dp(6), dp(9), dp(6))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(6) }
            setOnClickListener {
                typingSoundMode = SenaNativePrefs.cycleTypingSoundMode(typingSoundMode)
                persistCurrentConfig()
                refreshTactileAndSoundUi()
                if (hapticEnabled) {
                    SenaTactileAudioEngine.performHaptic(
                        this@MainActivity,
                        this,
                        SenaTactileAudioEngine.HapticKind.KEY_TICK,
                        force = true
                    )
                }
                if (typingSoundMode != "off") {
                    SenaTactileAudioEngine.previewSoundMode(this@MainActivity, typingSoundMode, musicBoxPiece)
                }
            }
        }
        toolbar.addView(toolbarSoundChip)

        // Quick Haptic Toggle Pill (`📳 轻震` / `📴 关震`)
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
                refreshTactileAndSoundUi()
                if (hapticEnabled) {
                    SenaTactileAudioEngine.performHaptic(
                        this@MainActivity,
                        this,
                        SenaTactileAudioEngine.HapticKind.ACTION_CLICK,
                        force = true
                    )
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
                SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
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
                SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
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
                SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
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

        // Primary Generate Button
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
                SenaTactileAudioEngine.onActionClick(this@MainActivity, this)
                triggerWorkbenchOptimize()
            }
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
            text = if (isEn) "Optimized Output" else "优化结果"
            setTextColor(Color.parseColor("#4A5060"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })

        outHead.addView(makeSmallToolBtn(if (isEn) "Share" else "分享") { view ->
            SenaTactileAudioEngine.onLightTap(this, view)
            if (latestOptimized.isNotBlank()) {
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, latestOptimized)
                }
                startActivity(Intent.createChooser(send, if (isEn) "Share Prompt" else "分享优化提示词"))
            }
        })

        outHead.addView(makeSmallToolBtn(if (isEn) "📋 Copy" else "📋 复制提示词", primary = true) { view ->
            SenaTactileAudioEngine.onActionClick(this, view)
            if (latestOptimized.isNotBlank()) {
                copyToClipboard(latestOptimized)
            }
        })
        outputCard.addView(outHead)

        // @triage: Oral Denoising Intent Summary Banner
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

        // Hard-Token Fidelity Audit & 1-Tap Restore Banner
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
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(8)
            }
        }
        val appendMissingBtn = TextView(this).apply {
            text = if (isEn) "+ Restore" else "一键补回"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(null, Typeface.BOLD)
            background = cardBg("#D97706", "#D97706", 7)
            setPadding(dp(9), dp(5), dp(9), dp(5))
            setOnClickListener {
                SenaTactileAudioEngine.onActionClick(this@MainActivity, this)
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

        page.addView(mainCard)
        outerScroll.addView(page)
        setContentView(outerScroll)
        refreshTactileAndSoundUi()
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

        val moreLabel = if (isEn) {
            "More (${resolved.overflowCount}) ▾"
        } else {
            "更多 (${resolved.overflowCount}) ▾"
        }
        val moreChip = TextView(this).apply {
            text = moreLabel
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#4A5060"))
            background = cardBg("#F3F0EA", "#24181B25", 999)
            setPadding(dp(11), dp(7), dp(11), dp(7))
            setOnClickListener {
                SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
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
                SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
                selectedRoleId = role.id
                SenaNativePrefs.setSelectedQuickRole(this@MainActivity, role.id)
                roleBadgeLabel.text = resolveCurrentRoleBadgeText()
                rebuildAdaptiveRoleRow()
            }
            if (role.isCustom) {
                setOnLongClickListener {
                    SenaTactileAudioEngine.onActionClick(this@MainActivity, this)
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
            val subHint = TextView(this).apply {
                text = if (isEn) {
                    "Auto-ranked by 14-day usage frequency. Pin up to 3 favorites (📌), or create custom expert roles:"
                } else {
                    "按 14 天使用频次自动进化排序；支持置顶最多 3 个常用角色（📌），以及新建自定义专家："
                }
                setTextColor(Color.parseColor("#686E80"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setPadding(0, 0, 0, dp(8))
            }
            container.addView(subHint)

            val domainRoles = allCurrentRoles().filter { it.id != "auto" }
            for (role in domainRoles) {
                val isSel = selectedRoleId == role.id
                val isPin = roleShelfState.pinnedIds.contains(role.id)

                val row = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    background = cardBg(
                        if (isSel) "#F0F9FF" else "#F7F4EE",
                        if (isSel) "#0EA5E9" else "#16181B25",
                        10
                    )
                    setPadding(dp(10), dp(8), dp(8), dp(8))
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    ).apply { bottomMargin = dp(6) }
                }

                val dot = View(this).apply {
                    background = GradientDrawable().apply {
                        shape = GradientDrawable.OVAL
                        setColor(role.accentColor)
                    }
                    layoutParams = LinearLayout.LayoutParams(dp(8), dp(8)).apply {
                        marginEnd = dp(8)
                    }
                }
                row.addView(dot)

                val titleCol = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                    setOnClickListener {
                        SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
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
                    val editBtn = TextView(this).apply {
                        text = "✎"
                        setTextColor(Color.parseColor("#4A5060"))
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                        background = cardBg("#FFFFFF", "#22181B25", 7)
                        setPadding(dp(8), dp(4), dp(8), dp(4))
                        layoutParams = LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.WRAP_CONTENT,
                            ViewGroup.LayoutParams.WRAP_CONTENT
                        ).apply { marginEnd = dp(6) }
                        setOnClickListener {
                            SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
                            dialogRef?.dismiss()
                            showCustomRoleEditorDialog(role)
                        }
                    }
                    row.addView(editBtn)
                }

                val pinBtn = TextView(this).apply {
                    text = if (isPin) "📌 已置顶" else "📌 置顶"
                    setTextColor(Color.parseColor(if (isPin) "#0369A1" else "#686E80"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                    setTypeface(null, if (isPin) Typeface.BOLD else Typeface.NORMAL)
                    background = cardBg(
                        if (isPin) "#E0F2FE" else "#FFFFFF",
                        if (isPin) "#0EA5E9" else "#22181B25",
                        7
                    )
                    setOnClickListener {
                        SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
                        roleShelfState = RoleShelfEngine.toggleRolePin(roleShelfState, role.id)
                        SenaNativePrefs.saveRoleShelfState(this@MainActivity, roleShelfState)
                        recomputeFrozenRoleSlots()
                        rebuildAdaptiveRoleRow()
                        populateRows()
                    }
                    setPadding(dp(8), dp(5), dp(8), dp(5))
                }
                row.addView(pinBtn)
                container.addView(row)
            }
        }

        populateRows()

        dialogRef = AlertDialog.Builder(this)
            .setTitle(if (isEn) "All Expert Roles" else "全部专业角色与排序管理")
            .setView(scroll)
            .setPositiveButton(if (isEn) "+ New Custom Role" else "+ 新建自定义角色") { _, _ ->
                showCustomRoleEditorDialog(null)
            }
            .setNeutralButton(if (isEn) "↺ Reset Order" else "↺ 重置默认排序") { _, _ ->
                roleShelfState = RoleShelfState()
                SenaNativePrefs.saveRoleShelfState(this, roleShelfState)
                recomputeFrozenRoleSlots()
                rebuildAdaptiveRoleRow()
                Toast.makeText(this, if (isEn) "Role order reset ✓" else "已重置为默认常用角色排序 ✓", Toast.LENGTH_SHORT).show()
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
            hint = if (isEn) "Role Name (e.g. Legal Reviewer)" else "角色名称（如：跨境电商法务审校）"
            setText(editing?.roleTitleZh.orEmpty())
            setSingleLine(true)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            background = cardBg("#FCFAF6", "#22181B25", 10)
            setPadding(dp(10), dp(8), dp(10), dp(8))
        }
        wrap.addView(nameInput)

        val specInput = EditText(this).apply {
            hint = if (isEn) {
                "Expert instructions & constraints (how target AI should think and structure outputs)…"
            } else {
                "专业身份准则与约束规范（例如：严格排查合同漏洞、明确违约责任条款与修改对照表）…"
            }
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

        var pickedHex = editing?.accentHex ?: SenaNativePrefs.CUSTOM_ROLE_SWATCHES.first()
        val swatchViews = mutableMapOf<String, View>()
        fun refreshSwatches() {
            for ((hex, v) in swatchViews) {
                val active = hex.equals(pickedHex, ignoreCase = true)
                v.background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(Color.parseColor(hex))
                    if (active) setStroke(dp(3), Color.parseColor("#181B25"))
                }
            }
        }
        val swatchRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(12) }
        }
        for (hex in SenaNativePrefs.CUSTOM_ROLE_SWATCHES) {
            val dot = View(this).apply {
                layoutParams = LinearLayout.LayoutParams(dp(26), dp(26)).apply {
                    marginEnd = dp(10)
                }
                setOnClickListener {
                    SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
                    pickedHex = hex
                    refreshSwatches()
                }
            }
            swatchViews[hex] = dot
            swatchRow.addView(dot)
        }
        refreshSwatches()
        wrap.addView(swatchRow)

        val builder = AlertDialog.Builder(this)
            .setTitle(
                if (editing != null) {
                    if (isEn) "Edit Custom Role" else "编辑自定义角色"
                } else {
                    if (isEn) "New Custom Role" else "新建自定义专家角色"
                }
            )
            .setView(wrap)
            .setPositiveButton(if (isEn) "Save" else "保存角色") { _, _ ->
                val rawName = nameInput.text?.toString().orEmpty().trim()
                if (rawName.isEmpty()) {
                    Toast.makeText(this, if (isEn) "Role name required" else "请填写角色名称", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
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
                Toast.makeText(
                    this,
                    if (isEn) "Custom role synced across all channels ✓" else "角色已保存并同步至划词、悬浮窗与伴写键盘 ✓",
                    Toast.LENGTH_SHORT
                ).show()
            }
            .setNegativeButton(if (isEn) "Cancel" else "取消", null)

        if (editing != null) {
            builder.setNeutralButton(if (isEn) "Delete" else "删除角色") { _, _ ->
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

        fun channelBadge(ch: String): String = when (ch) {
            "process_text" -> if (isEn) "Selection" else "划词快改"
            "floating_badge" -> if (isEn) "Badge" else "悬浮微章"
            "ime_keyboard" -> if (isEn) "Keyboard" else "伴写键盘"
            else -> if (isEn) "Workbench" else "主工作台"
        }

        fun renderEntries(entries: List<PromptHistoryEntry>) {
            container.removeAllViews()
            if (entries.isEmpty()) {
                container.addView(TextView(this).apply {
                    text = if (isEn) {
                        "No history yet. Prompts optimized in Workbench, Selection Menu, Floating Badge, or Sena Keyboard are automatically saved here locally."
                    } else {
                        "暂无历史记录。在主工作台、系统划词、44dp 悬浮微章或 48dp 伴写键盘生成的提示词都会自动归档在本机，防止手机剪贴板被冲掉。"
                    }
                    setTextColor(Color.parseColor("#686E80"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                    setPadding(0, dp(8), 0, dp(12))
                })
                return
            }

            for (item in entries) {
                val card = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    background = cardBg(
                        if (item.starred) "#FFFBEB" else "#F7F4EE",
                        if (item.starred) "#F59E0B" else "#18181B25",
                        11
                    )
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
                    text = "${channelBadge(item.sourceChannel)} · ${item.roleTitle} · ${fmt.format(Date(item.createdAtMs))}"
                    setTextColor(Color.parseColor("#686E80"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                })

                val starTv = TextView(this).apply {
                    text = if (item.starred) "★ 已收藏" else "☆ 收藏"
                    setTextColor(Color.parseColor(if (item.starred) "#D97706" else "#686E80"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                    setTypeface(null, Typeface.BOLD)
                    setPadding(dp(6), dp(2), dp(6), dp(2))
                    setOnClickListener {
                        SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
                        renderEntries(PromptHistoryStore.toggleStar(this@MainActivity, item.id))
                    }
                }
                metaRow.addView(starTv)
                card.addView(metaRow)

                card.addView(TextView(this).apply {
                    text = item.optimizedPrompt.replace('\n', ' ').take(110) +
                        (if (item.optimizedPrompt.length > 110) "…" else "")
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
                btnRow.addView(makeSmallToolBtn(if (isEn) "Load" else "回填工作台") { view ->
                    SenaTactileAudioEngine.onLightTap(this, view)
                    setDraftTextSilently(item.rawDraft)
                    latestOptimized = item.optimizedPrompt
                    outputText.text = item.optimizedPrompt
                    outputCard.visibility = View.VISIBLE
                    dialogRef?.dismiss()
                })
                btnRow.addView(makeSmallToolBtn(if (isEn) "📋 Copy" else "📋 复制", primary = true) { view ->
                    SenaTactileAudioEngine.onActionClick(this, view)
                    copyToClipboard(item.optimizedPrompt)
                })
                card.addView(btnRow)
                container.addView(card)
            }
        }

        renderEntries(PromptHistoryStore.loadEntries(this))

        dialogRef = AlertDialog.Builder(this)
            .setTitle(if (isEn) "Prompt History & Starred Vault" else "🕘 本机优化历史与星标收藏")
            .setView(scroll)
            .setNeutralButton(if (isEn) "Clear Unstarred" else "清空未收藏") { _, _ ->
                PromptHistoryStore.clearUnstarred(this)
                Toast.makeText(this, if (isEn) "Cleared unstarred items" else "已清理未收藏记录（星标项已保留）", Toast.LENGTH_SHORT).show()
            }
            .setNegativeButton(if (isEn) "Close" else "关闭", null)
            .create()
        dialogRef.show()
    }

    private fun launchSystemSpeechInput() {
        try {
            val speechIntent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(
                    RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                    RecognizerIntent.LANGUAGE_MODEL_FREE_FORM
                )
                putExtra(
                    RecognizerIntent.EXTRA_LANGUAGE,
                    if (isEn) "en-US" else "zh-CN"
                )
                putExtra(
                    RecognizerIntent.EXTRA_PROMPT,
                    if (isEn) "Speak your rough prompt idea…" else "请直接说出你的想法（说错反悔也能自动消噪）…"
                )
            }
            speechLauncher.launch(speechIntent)
        } catch (_: Exception) {
            Toast.makeText(
                this,
                if (isEn) "System voice recognizer unavailable on this device" else "当前设备未启用系统语音识别服务，可直接用输入法麦克风口述",
                Toast.LENGTH_SHORT
            ).show()
        }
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
            text = if (isEn) {
                "Model API, Skin & Tactile Sound (Synced Across All Channels)"
            } else {
                "模型接口、桌宠皮肤与触感声效（全局同步至伴写键盘）"
            }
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
            text = if (isEn) "DeepSeek" else "默认 DeepSeek"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setPadding(dp(10), dp(7), dp(10), dp(7))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(6)
            }
            setOnClickListener {
                SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
                providerMode = "deepseek"
                refreshProviderTabs()
            }
        }
        customTab = TextView(this).apply {
            text = if (isEn) "Custom OpenAI API" else "自定义接口"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setPadding(dp(10), dp(7), dp(10), dp(7))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener {
                SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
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
            hint = "Base URL (https://api.openai.com/v1)"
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
            hint = "Model ID (gpt-4o-mini / qwen-plus)"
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
            hint = if (isEn) "Paste API Key (sk-... stored locally only)" else "粘贴 API Key (如 sk-... 仅保存在本机)"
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
            "classic" to (if (isEn) "Classic" else "星月学院"),
            "qingci" to (if (isEn) "Celadon" else "青瓷云鹤"),
            "jinli" to (if (isEn) "Koi" else "锦鲤灯会"),
            "shanhai" to (if (isEn) "Shanhai" else "山海星图"),
        )
        skinChipViews.clear()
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
                    SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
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

        // Tactile HapticFeedback & Pebble / Music-Box Typing Sound Section
        val tactileBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg("#FAF8F4", "#1A181B25", 12)
            setPadding(dp(10), dp(9), dp(10), dp(10))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }

        val tactileHeader = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        tactileHeader.addView(TextView(this).apply {
            text = if (isEn) "Tactile Haptics & Typing Sound" else "触感微震动与敲击音效（主界面 + 伴写键盘）"
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(typeface, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(6)
            }
        })

        settingsHapticChip = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(9), dp(5), dp(9), dp(5))
            setOnClickListener {
                hapticEnabled = !hapticEnabled
                persistCurrentConfig()
                refreshTactileAndSoundUi()
                if (hapticEnabled) {
                    SenaTactileAudioEngine.performHaptic(
                        this@MainActivity,
                        this,
                        SenaTactileAudioEngine.HapticKind.ACTION_CLICK,
                        force = true
                    )
                }
            }
        }
        tactileHeader.addView(settingsHapticChip)
        tactileBox.addView(tactileHeader)

        val soundModeRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        val soundModes = listOf(
            "pebble" to (if (isEn) "🪨 Pebble" else "🪨 温润石子音"),
            "music_box" to (if (isEn) "🎐 Music Box" else "🎐 清脆八音盒"),
            "off" to (if (isEn) "🔇 Mute" else "🔇 静音"),
        )
        soundModeChipViews.clear()
        for ((mid, mlabel) in soundModes) {
            val chip = TextView(this).apply {
                text = mlabel
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setPadding(dp(6), dp(7), dp(6), dp(7))
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = if (mid != "off") dp(5) else 0
                }
                setOnClickListener {
                    typingSoundMode = mid
                    persistCurrentConfig()
                    refreshTactileAndSoundUi()
                    if (hapticEnabled) {
                        SenaTactileAudioEngine.performHaptic(
                            this@MainActivity,
                            this,
                            SenaTactileAudioEngine.HapticKind.KEY_TICK,
                            force = true
                        )
                    }
                    if (mid != "off") {
                        SenaTactileAudioEngine.previewSoundMode(this@MainActivity, mid, musicBoxPiece)
                    }
                }
            }
            soundModeChipViews[mid] = chip
            soundModeRow.addView(chip)
        }
        tactileBox.addView(soundModeRow)

        // Repertoire Selector Row (visible when Music Box mode is active)
        musicBoxPieceWrap = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        val pieceRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        musicBoxPieceViews.clear()
        for (piece in SenaTactileAudioEngine.REPERTOIRE_PIECES) {
            val pChip = TextView(this).apply {
                text = if (isEn) piece.titleEn else piece.titleZh
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                setPadding(dp(9), dp(5), dp(9), dp(5))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(5) }
                setOnClickListener {
                    musicBoxPiece = piece.id
                    typingSoundMode = "music_box"
                    persistCurrentConfig()
                    refreshTactileAndSoundUi()
                    if (hapticEnabled) {
                        SenaTactileAudioEngine.performHaptic(
                            this@MainActivity,
                            this,
                            SenaTactileAudioEngine.HapticKind.KEY_TICK,
                            force = true
                        )
                    }
                    SenaTactileAudioEngine.previewSoundMode(this@MainActivity, "music_box", piece.id)
                }
            }
            musicBoxPieceViews[piece.id] = pChip
            pieceRow.addView(pChip)
        }
        musicBoxPieceWrap.addView(pieceRow)
        tactileBox.addView(musicBoxPieceWrap)
        card.addView(tactileBox)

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
            text = if (isEn) "Test API" else "测试连接"
            isAllCaps = false
            setTextColor(Color.parseColor("#0284C7"))
            background = cardBg("#F0F9FF", "#0EA5E9", 10)
            layoutParams = LinearLayout.LayoutParams(0, dp(38), 1f).apply {
                marginEnd = dp(8)
            }
            setOnClickListener {
                SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
                testCurrentEndpoint()
            }
        }
        val saveBtn = Button(this).apply {
            text = if (isEn) "Save ✓" else "保存配置 ✓"
            isAllCaps = false
            setTextColor(Color.WHITE)
            background = cardBg("#0284C7", "#0284C7", 10)
            layoutParams = LinearLayout.LayoutParams(0, dp(38), 1f)
            setOnClickListener {
                SenaTactileAudioEngine.onActionClick(this@MainActivity, this)
                persistCurrentConfig()
                Toast.makeText(
                    this@MainActivity,
                    if (isEn) "Saved & synced across all channels ✓" else "配置已保存并同步至划词、悬浮球与伴写键盘 ✓",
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
                "Current: v${BuildConfig.VERSION_NAME} (Build ${BuildConfig.VERSION_CODE})"
            } else {
                "当前版本：v${BuildConfig.VERSION_NAME} (Build ${BuildConfig.VERSION_CODE})"
            }
            setTextColor(Color.parseColor("#4A5060"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(8)
            }
        }
        settingsUpdateBtn = Button(this).apply {
            text = if (isEn) "Check Update" else "检查新版本"
            isAllCaps = false
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTextColor(Color.parseColor("#0284C7"))
            background = cardBg("#F0F9FF", "#0EA5E9", 9)
            layoutParams = LinearLayout.LayoutParams(dp(98), dp(34))
            setOnClickListener {
                SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
                checkMobileLatestRelease(forceNetwork = true)
            }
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
                SenaTactileAudioEngine.onLightTap(this@MainActivity, this)
                hubExpanded = !hubExpanded
                bodyWrap.visibility = if (hubExpanded) View.VISIBLE else View.GONE
            }
        }
        head.addView(TextView(this).apply {
            text = if (isEn) "⚡ Cross-App 1-Tap Optimization Channels" else "⚡ 安卓跨应用「快速一键优化」三通道"
            setTextColor(Color.parseColor("#181B25"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setTypeface(typeface, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        head.addView(TextView(this).apply {
            text = if (isEn) "Toggle" else "点击收展"
            setTextColor(Color.parseColor("#686E80"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
        })
        card.addView(head)

        bodyWrap.addView(buildHubRow(
            title = if (isEn) "① Text Selection Menu (✦ Sena Optimize)" else "① 系统划词菜单「✦ 星奈优化」",
            subtitle = if (isEn) {
                "Zero permission: select draft in any app and tap menu to replace in place"
            } else {
                "零权限默认开启：在微信/豆包/浏览器任意输入框全选草稿，点菜单即可原地替换"
            },
            rightButton = Button(this).apply {
                text = if (isEn) "Ready ✓" else "默认就绪 ✓"
                isEnabled = false
                isAllCaps = false
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                setTextColor(Color.parseColor("#059669"))
                background = cardBg("#ECFDF5", "#34D399", 9)
                layoutParams = LinearLayout.LayoutParams(dp(94), dp(34))
            }
        ))

        overlayActionBtn = Button(this).apply {
            isAllCaps = false
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            layoutParams = LinearLayout.LayoutParams(dp(94), dp(34))
            setOnClickListener {
                SenaTactileAudioEngine.onActionClick(this@MainActivity, this)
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
            title = if (isEn) "② 44dp Magnetic Floating Star Badge" else "② 44dp 贴边磁吸星芒悬浮微章",
            subtitle = if (isEn) {
                "Auto-tucks after 3s idle without stealing focus; tap to open quick sheet"
            } else {
                "空闲 3 秒贴边半隐不抢焦点，点击在任意应用上方弹出带角色条的快改小窗"
            },
            rightButton = overlayActionBtn
        ))

        imeActionBtn = Button(this).apply {
            isAllCaps = false
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            layoutParams = LinearLayout.LayoutParams(dp(94), dp(34))
            setOnClickListener {
                SenaTactileAudioEngine.onActionClick(this@MainActivity, this)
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
            title = if (isEn) "③ 48dp Peeking Sena Companion Keyboard" else "③ 48dp 扒沿探头「星奈伴写键盘」",
            subtitle = if (isEn) {
                "Detects any input box automatically; 1-tap rewrite in place with 8s Undo & Pebble/Music-Box haptics"
            } else {
                "自动感知任意输入框，点顶栏「✦ 一键优化」原地改写（自带微震动与石子/八音盒音效开关）"
            },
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
                overlayActionBtn.text = if (isEn) "Grant" else "授权悬浮窗"
                overlayActionBtn.setTextColor(Color.parseColor("#0284C7"))
                overlayActionBtn.background = cardBg("#F0F9FF", "#0EA5E9", 9)
            }
            badgeActive -> {
                overlayActionBtn.text = if (isEn) "Active ✓" else "运行中 ✓"
                overlayActionBtn.setTextColor(Color.WHITE)
                overlayActionBtn.background = cardBg("#0284C7", "#0284C7", 9)
            }
            else -> {
                overlayActionBtn.text = if (isEn) "Enable" else "开启微章"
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
                imeActionBtn.text = if (isEn) "Enable IME" else "去启用键盘"
                imeActionBtn.setTextColor(Color.parseColor("#0284C7"))
                imeActionBtn.background = cardBg("#F0F9FF", "#0EA5E9", 9)
            }
            imeSelected -> {
                imeActionBtn.text = if (isEn) "Active ✓" else "使用中 ✓"
                imeActionBtn.setTextColor(Color.WHITE)
                imeActionBtn.background = cardBg("#0284C7", "#0284C7", 9)
            }
            else -> {
                imeActionBtn.text = if (isEn) "Switch IME" else "切换体验"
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
        val fallback = SenaNativePrefs.loadConfig(this)
        val key = if (this::apiKeyInput.isInitialized) {
            apiKeyInput.text?.toString().orEmpty().trim()
        } else {
            fallback.apiKey
        }
        val baseUrl = if (providerMode == "custom") {
            if (this::baseUrlInput.isInitialized) {
                baseUrlInput.text?.toString().orEmpty().trim().ifEmpty { "https://api.openai.com/v1" }
            } else {
                fallback.apiBaseUrl
            }
        } else {
            "https://api.deepseek.com"
        }
        val model = if (providerMode == "custom") {
            if (this::modelIdInput.isInitialized) {
                modelIdInput.text?.toString().orEmpty().trim().ifEmpty { "gpt-4o-mini" }
            } else {
                fallback.modelName
            }
        } else {
            "deepseek-chat"
        }

        val next = SyncedConfig(
            locale = currentLocale,
            skin = currentSkin,
            providerMode = providerMode,
            apiBaseUrl = baseUrl,
            modelName = model,
            apiKey = key,
            triageMode = triageMode,
            defaultThinkingMode = thinkingMode,
            customRoles = customRoles.toList(),
            hapticEnabled = hapticEnabled,
            typingSoundMode = typingSoundMode,
            soundVolume = soundVolume,
            musicBoxPiece = musicBoxPiece,
        )
        SenaNativePrefs.saveConfig(this, next)
        return next
    }

    private fun testCurrentEndpoint() {
        val cfg = persistCurrentConfig()
        if (!cfg.hasApiKey) {
            connStatusTv.visibility = View.VISIBLE
            connStatusTv.setTextColor(Color.parseColor("#B91C1C"))
            connStatusTv.text = if (isEn) "Please paste your API Key first" else "请先填写 API Key"
            return
        }
        connStatusTv.visibility = View.VISIBLE
        connStatusTv.setTextColor(Color.parseColor("#4A5060"))
        connStatusTv.text = if (isEn) "Testing connection…" else "正在测试模型连接…"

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
                        connStatusTv.text = if (isEn) "✓ Connected (${dt} ms)" else "✓ 连接正常（${dt} ms）"
                        SenaTactileAudioEngine.onOptimizationSuccess(this@MainActivity, connStatusTv)
                    } else {
                        connStatusTv.setTextColor(Color.parseColor("#B91C1C"))
                        connStatusTv.text = if (isEn) "✕ HTTP $code — check API Key & URL" else "✕ 接口返回 HTTP $code，请检查密钥与地址"
                    }
                }
            } catch (e: Exception) {
                runOnUiThread {
                    connStatusTv.setTextColor(Color.parseColor("#B91C1C"))
                    connStatusTv.text = "✕ ${e.message}"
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

        topUpdateBtn.text = if (isEn) "…" else "检查中…"
        if (this::settingsUpdateBtn.isInitialized) {
            settingsUpdateBtn.isEnabled = false
            settingsUpdateBtn.text = if (isEn) "Checking…" else "检查中…"
        }
        bubbleLabel.text = if (isEn) "✦ Checking mobile-latest release…" else "✦ 正在读取 mobile-latest 最新版本信息…"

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
                                showReleaseFallbackDialog(
                                    if (isEn) "Could not parse versionCode; open in browser?" else "未能从 mobile-latest 解析出版本号，是否打开浏览器查看？",
                                    webChannelUrl
                                )
                            } else if (MobileReleaseParser.isNewerRelease(localCode, summary)) {
                                cachedNewerRelease = summary
                                highlightNewVersionBadge(summary)
                                showUpdateAvailableDialog(localName, localCode, summary)
                            } else {
                                cachedNewerRelease = null
                                resetUpdateButtonsIdle()
                                bubbleLabel.text = if (isEn) {
                                    "✓ Up to date (v$localName · Build $localCode)"
                                } else {
                                    "✓ 当前已是最新版本（v$localName · Build $localCode）"
                                }
                                if (this::settingsVersionTv.isInitialized) {
                                    settingsVersionTv.setTextColor(Color.parseColor("#047857"))
                                    settingsVersionTv.text = if (isEn) {
                                        "Up to date: v$localName (Build $localCode) ✓"
                                    } else {
                                        "已是最新：v$localName (Build $localCode) ✓"
                                    }
                                }
                                Toast.makeText(
                                    this@MainActivity,
                                    if (isEn) "Already on latest version ✓" else "当前已是最新版本 ✓",
                                    Toast.LENGTH_SHORT
                                ).show()
                            }
                        }
                        code == 404 -> {
                            showReleaseFallbackDialog(
                                if (isEn) "No mobile-latest preview published yet; open Releases?" else "仓库尚未发布 mobile-latest 预览标签，是否前往发布页查看？",
                                webChannelUrl.substringBeforeLast("/tag/")
                            )
                        }
                        else -> {
                            showReleaseFallbackDialog(
                                if (isEn) "GitHub HTTP $code — open mobile-latest in browser?" else "接口返回 HTTP $code（可能触发匿名频次限制），可一键拉起手机浏览器直接打开 mobile-latest 页面升级。",
                                webChannelUrl
                            )
                        }
                    }
                }
            } catch (e: Exception) {
                runOnUiThread {
                    resetUpdateButtonsIdle()
                    showReleaseFallbackDialog(
                        if (isEn) "Network timeout (${e.message}); open in browser?" else "当前网络无法直连检查接口（${e.message ?: "连接超时"}），是否拉起手机浏览器打开 mobile-latest 页面？",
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
            topUpdateBtn.text = if (isEn) "⬆ New" else "⬆ 新版"
            topUpdateBtn.setTextColor(Color.WHITE)
            topUpdateBtn.background = cardBg("#0284C7", "#0284C7", 999)
        } else {
            topUpdateBtn.text = if (isEn) "↻" else "↻ 更新"
            topUpdateBtn.setTextColor(Color.parseColor("#0369A1"))
            topUpdateBtn.background = cardBg("#F0F9FF", "#550EA5E9", 999)
        }
        if (this::settingsUpdateBtn.isInitialized) {
            settingsUpdateBtn.isEnabled = true
            settingsUpdateBtn.text = if (isEn) "Check Update" else "检查新版本"
        }
    }

    private fun highlightNewVersionBadge(summary: MobileReleaseSummary) {
        topUpdateBtn.text = if (isEn) "⬆ New" else "⬆ 新版"
        topUpdateBtn.setTextColor(Color.WHITE)
        topUpdateBtn.background = cardBg("#0284C7", "#0284C7", 999)
        bubbleLabel.text = if (isEn) {
            "✦ New build ${summary.tagName} available!"
        } else {
            "✦ 发现新版本 ${summary.tagName}，点击一键拉起浏览器覆盖升级"
        }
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
            "\n\n${if (isEn) "Highlights:" else "更新内容："}\n${summary.notesPreview}"
        } else {
            ""
        }
        val msg = if (isEn) {
            "Installed: v$localName (Build $localCode)\nLatest: v${summary.versionName} (Build ${summary.versionCode})$sizeTag\n\nDownload in browser and tap Update to preserve all API keys and roles.$notesBlock"
        } else {
            "当前版本：v$localName (Build $localCode)\n最新版本：v${summary.versionName} (Build ${summary.versionCode})$sizeTag\n\n点击下方按钮将拉起手机浏览器直接下载最新签名包，安装时选择「继续安装 / 更新」即可无损保留全部 API Key 与键盘配置。$notesBlock"
        }

        AlertDialog.Builder(this)
            .setTitle("✦ ${summary.tagName}")
            .setMessage(msg)
            .setPositiveButton(if (isEn) "Download in Browser" else "浏览器下载升级") { _, _ ->
                openExternalBrowser(summary.targetBrowserUrl)
            }
            .setNeutralButton(if (isEn) "Release Page" else "查看发布页") { _, _ ->
                openExternalBrowser(summary.releaseWebUrl)
            }
            .setNegativeButton(if (isEn) "Later" else "稍后", null)
            .show()
    }

    private fun showReleaseFallbackDialog(reason: String, webUrl: String) {
        AlertDialog.Builder(this)
            .setTitle(if (isEn) "Check Update" else "检查新版本")
            .setMessage(reason)
            .setPositiveButton(if (isEn) "Open Browser" else "拉起浏览器查看") { _, _ ->
                openExternalBrowser(webUrl)
            }
            .setNegativeButton(if (isEn) "Cancel" else "取消", null)
            .show()
    }

    private fun openExternalBrowser(url: String) {
        try {
            val browseIntent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(browseIntent)
        } catch (_: Exception) {
            Toast.makeText(this, if (isEn) "No browser found" else "未找到可用浏览器打开链接", Toast.LENGTH_SHORT).show()
        }
    }

    private fun triggerWorkbenchOptimize() {
        val raw = draftInput.text?.toString().orEmpty().trim()
        if (raw.isEmpty()) {
            Toast.makeText(this, if (isEn) "Please enter a draft first" else "请先输入、粘贴或语音说出草稿", Toast.LENGTH_SHORT).show()
            return
        }
        val cfg = persistCurrentConfig()
        if (!cfg.hasApiKey) {
            settingsExpanded = true
            settingsContainer.visibility = View.VISIBLE
            Toast.makeText(this, if (isEn) "Paste your API Key above first" else "请先在上方填写 API Key 后再生成", Toast.LENGTH_SHORT).show()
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
        outputText.text = if (isEn) "Structuring expert prompt…" else "正在精炼提示词结构…"
        generateBtn.isEnabled = false
        generateBtn.text = if (isEn) "Generating…" else "生成中…"
        avatarView.setCastingPulse(true)
        bubbleLabel.text = if (isEn) "✦ Structuring prompt…" else "✦ 正在调用专家角色重构提示词…"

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
                            roleBadgeLabel.text = if (isEn) "Matched: $matchedTitle" else "自动匹配：$matchedTitle"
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
                if (res.ok) {
                    latestOptimized = res.optimizedPrompt
                    latestMatchedRoleId = res.matchedRoleId
                    outputText.text = res.optimizedPrompt
                    SenaTactileAudioEngine.onOptimizationSuccess(this@MainActivity, outputCard)
                    bubbleLabel.text = if (isEn) {
                        "✦ Done! Saved to local History Vault"
                    } else {
                        "✦ 优化完成！已自动归档至本机历史（防剪贴板冲刷）"
                    }

                    if (res.triageTriggered && (!res.triageIntent.isNullOrBlank() || !res.triageAmbiguities.isNullOrBlank())) {
                        val lines = mutableListOf<String>()
                        if (!res.triageIntent.isNullOrBlank()) {
                            lines.add((if (isEn) "✦ Denoised Intent: " else "✦ 已剔除口语反悔，锁定终态意图：") + res.triageIntent)
                        }
                        if (!res.triageAmbiguities.isNullOrBlank()) {
                            lines.add((if (isEn) "⚠️ Open Ambiguity: " else "⚠️ 待确认歧义：") + res.triageAmbiguities)
                        }
                        triageBannerTv.text = lines.joinToString("\n")
                        triageBannerTv.visibility = View.VISIBLE
                    }

                    if (res.missingHardTokens.isNotEmpty()) {
                        pendingMissingTokens.clear()
                        pendingMissingTokens.addAll(res.missingHardTokens)
                        val joined = res.missingHardTokens.joinToString(if (isEn) ", " else "、") { "`$it`" }
                        fidelityBannerTv.text = if (isEn) {
                            "⚠️ Omitted constraints: $joined"
                        } else {
                            "⚠️ 检测到遗漏硬约束参数：$joined"
                        }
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
                    bubbleLabel.text = if (isEn) "✦ Check network or API settings" else "✦ 遇到一点问题，请检查网络或接口设置"
                }
            }
        }
    }

    private fun copyToClipboard(text: String) {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        cm?.setPrimaryClip(ClipData.newPlainText("Sena Optimized Prompt", text))
        Toast.makeText(
            this,
            if (isEn) "Copied to clipboard ✦" else "已复制到剪贴板 ✦",
            Toast.LENGTH_SHORT
        ).show()
    }

    private fun refreshTactileAndSoundUi() {
        val normMode = SenaNativePrefs.normalizeTypingSoundMode(typingSoundMode)
        val normPiece = SenaNativePrefs.normalizeMusicBoxPiece(musicBoxPiece)

        if (this::toolbarSoundChip.isInitialized) {
            toolbarSoundChip.text = SenaTactileAudioEngine.soundBadgeLabel(normMode, isEn)
            val soundOn = normMode != "off"
            toolbarSoundChip.setTextColor(Color.parseColor(if (soundOn) "#0369A1" else "#686E80"))
            toolbarSoundChip.background = cardBg(
                if (soundOn) "#F0F9FF" else "#F3F0EA",
                if (soundOn) "#550EA5E9" else "#22181B25",
                8
            )
        }

        if (this::toolbarHapticChip.isInitialized) {
            toolbarHapticChip.text = SenaTactileAudioEngine.hapticBadgeLabel(hapticEnabled, isEn)
            toolbarHapticChip.setTextColor(Color.parseColor(if (hapticEnabled) "#047857" else "#686E80"))
            toolbarHapticChip.background = cardBg(
                if (hapticEnabled) "#ECFDF5" else "#F3F0EA",
                if (hapticEnabled) "#34D399" else "#22181B25",
                8
            )
        }

        if (this::settingsHapticChip.isInitialized) {
            settingsHapticChip.text = if (hapticEnabled) {
                if (isEn) "📳 Haptic: ON" else "📳 微震动: 开"
            } else {
                if (isEn) "📴 Haptic: OFF" else "📴 微震动: 关"
            }
            settingsHapticChip.setTextColor(Color.parseColor(if (hapticEnabled) "#047857" else "#686E80"))
            settingsHapticChip.background = cardBg(
                if (hapticEnabled) "#ECFDF5" else "#FFFFFF",
                if (hapticEnabled) "#34D399" else "#22181B25",
                999
            )
        }

        for ((mid, tv) in soundModeChipViews) {
            val active = mid == normMode
            tv.setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
            tv.setTextColor(Color.parseColor(if (active) "#0369A1" else "#4A5060"))
            tv.background = cardBg(
                if (active) "#E0F2FE" else "#FFFFFF",
                if (active) "#0EA5E9" else "#1E181B25",
                9
            )
        }

        if (this::musicBoxPieceWrap.isInitialized) {
            musicBoxPieceWrap.visibility = if (normMode == "music_box") View.VISIBLE else View.GONE
        }

        for ((pid, tv) in musicBoxPieceViews) {
            val active = pid == normPiece
            tv.setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
            tv.setTextColor(Color.parseColor(if (active) "#7C3AED" else "#4A5060"))
            tv.background = cardBg(
                if (active) "#F3E8FF" else "#FFFFFF",
                if (active) "#8B5CF6" else "#1C181B25",
                999
            )
        }
    }

    private fun refreshTriageChip() {
        if (!this::triageModeChip.isInitialized) return
        when (triageMode) {
            "on" -> {
                triageModeChip.text = if (isEn) "Triage: ON" else "梳理: 开"
                triageModeChip.setTextColor(Color.parseColor("#0369A1"))
                triageModeChip.background = cardBg("#E0F2FE", "#0EA5E9", 8)
            }
            "off" -> {
                triageModeChip.text = if (isEn) "Triage: OFF" else "梳理: 关"
                triageModeChip.setTextColor(Color.parseColor("#686E80"))
                triageModeChip.background = cardBg("#F3F0EA", "#22181B25", 8)
            }
            else -> {
                triageModeChip.text = if (isEn) "Triage: Auto" else "梳理: 自动"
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

    private fun makeSmallToolBtn(label: String, primary: Boolean = false, onTap: (View) -> Unit): TextView {
        return TextView(this).apply {
            text = label
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor(if (primary) "#FFFFFF" else "#4A5060"))
            background = cardBg(
                if (primary) "#0284C7" else "#F3F0EA",
                if (primary) "#0284C7" else "#22181B25",
                8
            )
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
