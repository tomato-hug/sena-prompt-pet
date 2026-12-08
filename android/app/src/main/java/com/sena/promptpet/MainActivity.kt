package com.sena.promptpet

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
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
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.sena.promptpet.core.AudienceMode
import com.sena.promptpet.core.ImeKeyboardLayout
import com.sena.promptpet.core.MobileReleaseParser
import com.sena.promptpet.core.MobileReleaseSummary
import com.sena.promptpet.core.PromptCompilerEngine
import com.sena.promptpet.core.PromptHistoryEntry
import com.sena.promptpet.core.PromptHistoryStore
import com.sena.promptpet.core.RoleOption
import com.sena.promptpet.core.RoleShelfEngine
import com.sena.promptpet.core.RoleShelfState
import com.sena.promptpet.core.SenaHapticEngine
import com.sena.promptpet.core.SenaNativePrefs
import com.sena.promptpet.core.SenaSkinTheme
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
 * Sogou-Inspired Minimalist Sena Input Method App (`MainActivity` v2.2).
 *
 * Fixes & Upgrades:
 * - Android 15 (`targetSdk = 35`) Edge-to-Edge WindowInsets safe-area padding on top bar & bottom tabs
 *   (`statusBars() | displayCutout()` and `navigationBars()`), eliminating status bar overlap.
 * - Dual-Mode Studio & Settings (`面向人` 8 H2H Communication Polisher Roles vs `面向AI` 10 H2A Expert Roles
 *   + Smart App Auto-Switch toggle & per-app learned override reset).
 * - Non-clipping 2-row equal-width skin grid (all 5 skins visible at once with live keyboard theme preview)
 *   and 3-column Shuangpin/English row (zero horizontal truncation even at 130% system font scale).
 * - Dynamic `WRAP_CONTENT` (`minHeight = 52dp`) setting rows across 4 complete setting groups.
 */
class MainActivity : AppCompatActivity() {

    private val worker = Executors.newSingleThreadExecutor()
    private var activeCancel: AtomicBoolean? = null

    private var activeTabIndex: Int = 0
    private var currentLocale: String = "zh-CN"
    private var studioAudienceMode: AudienceMode = AudienceMode.HUMAN
    private var selectedRoleId: String = "auto"
    private var selectedHumanRoleId: String = "h2h_auto"
    private var thinkingMode: String = "direct"
    private var triageMode: String = "auto"
    private var providerMode: String = "official_relay"
    private var currentSkin: String = "classic"
    private var hapticEnabled: Boolean = true
    private var imeLayout: String = ImeKeyboardLayout.QWERTY_PINYIN.wireValue
    private var numberRowEnabled: Boolean = false
    private var idleSuggestEnabled: Boolean = true
    private var keyboardHeightTier: String = "standard"
    private var candidateFontLarge: Boolean = false
    private var oneHandMode: String = "off"
    private var doubleSpacePeriodEnabled: Boolean = true
    private var spatialErrorCorrectionEnabled: Boolean = true
    private var fuzzyPinyinEnabled: Boolean = false
    private var autoAudienceSwitchEnabled: Boolean = true
    private var defaultAudienceMode: String = AudienceMode.HUMAN.wireValue

    private var customRoles: MutableList<RoleOption> = mutableListOf()
    private var roleShelfState: RoleShelfState = RoleShelfState()
    private var humanRoleShelfState: RoleShelfState = RoleShelfState()

    private var checkingRelease: Boolean = false
    private var cachedNewerRelease: MobileReleaseSummary? = null

    private var latestOptimized: String = ""
    private var latestMatchedRoleId: String = "general_structurer"
    private var pendingMissingTokens: MutableList<String> = mutableListOf()

    // Top bar & tab navigation views
    private lateinit var topBarContainer: LinearLayout
    private lateinit var bottomNavContainer: LinearLayout
    private lateinit var topTitleTv: TextView
    private lateinit var topImeStatusBadge: TextView
    private val tabPages = mutableListOf<View>()
    private val tabIndicatorViews = mutableListOf<View>()
    private val tabLabelViews = mutableListOf<TextView>()

    // Tab 0 (`键盘`) views
    private lateinit var activationHost: LinearLayout
    private lateinit var t9VisualCard: LinearLayout
    private lateinit var qwertyVisualCard: LinearLayout
    private lateinit var t9TitleTv: TextView
    private lateinit var qwertyTitleTv: TextView
    private val extraSchemePills = mutableMapOf<String, TextView>()
    private lateinit var avatarBoxFrame: FrameLayout
    private lateinit var avatarView: PeekingSenaView
    private lateinit var activeSkinNameTv: TextView
    private val skinCardViews = mutableMapOf<String, LinearLayout>()
    private val skinTitleViews = mutableMapOf<String, TextView>()
    private lateinit var quickChannelSubTv: TextView
    private lateinit var quickHeightSubTv: TextView
    private lateinit var quickOneHandSubTv: TextView

    // Tab 1 (`帮写`) views
    private lateinit var studioHumanModeTv: TextView
    private lateinit var studioAiModeTv: TextView
    private lateinit var studioRoleTriggerTv: TextView
    private lateinit var studioThinkingWrap: LinearLayout
    private lateinit var directSegTv: TextView
    private lateinit var deepSegTv: TextView
    private lateinit var draftInput: EditText
    private lateinit var generateBtn: Button
    private lateinit var outputCard: LinearLayout
    private lateinit var triageBannerTv: TextView
    private lateinit var fidelityBannerWrap: LinearLayout
    private lateinit var fidelityBannerTv: TextView
    private lateinit var outputText: TextView
    private lateinit var recentHistoryContainer: LinearLayout

    // Tab 2 (`设置`) views
    private lateinit var hapticSwitch: Switch
    private lateinit var numberRowSwitch: Switch
    private lateinit var doubleSpaceSwitch: Switch
    private lateinit var spatialCorrectionSwitch: Switch
    private lateinit var fuzzyPinyinSwitch: Switch
    private lateinit var idleSuggestSwitch: Switch
    private lateinit var autoAudienceSwitch: Switch
    private lateinit var heightValueTv: TextView
    private lateinit var candFontValueTv: TextView
    private lateinit var oneHandValueTv: TextView
    private lateinit var triageValueTv: TextView
    private lateinit var aiChannelValueTv: TextView
    private lateinit var roleCountValueTv: TextView
    private lateinit var languageValueTv: TextView
    private lateinit var lexiconInfoValueTv: TextView
    private lateinit var versionValueTv: TextView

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
        syncStateFromPrefs()
        buildMinimalistRootUi()
        applyIncomingIntentDraft(intent)
    }

    override fun onResume() {
        super.onResume()
        syncStateFromPrefs()
        refreshAllUiStates()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        applyIncomingIntentDraft(intent)
    }

    private fun syncStateFromPrefs() {
        val cfg = SenaNativePrefs.loadConfig(this)
        currentLocale = cfg.locale
        selectedRoleId = SenaNativePrefs.getSelectedQuickRole(this)
        selectedHumanRoleId = SenaNativePrefs.getSelectedHumanRole(this)
        thinkingMode = cfg.defaultThinkingMode
        triageMode = cfg.triageMode
        providerMode = cfg.providerMode
        currentSkin = cfg.skin
        hapticEnabled = cfg.hapticEnabled
        imeLayout = cfg.imeLayout
        numberRowEnabled = cfg.numberRowEnabled
        idleSuggestEnabled = cfg.idleSuggestEnabled
        keyboardHeightTier = cfg.keyboardHeightTier
        candidateFontLarge = cfg.candidateFontLarge
        oneHandMode = cfg.oneHandMode
        doubleSpacePeriodEnabled = cfg.doubleSpacePeriodEnabled
        spatialErrorCorrectionEnabled = cfg.spatialErrorCorrectionEnabled
        fuzzyPinyinEnabled = cfg.fuzzyPinyinEnabled
        autoAudienceSwitchEnabled = cfg.autoAudienceSwitchEnabled
        defaultAudienceMode = cfg.defaultAudienceMode
        customRoles = cfg.customRoles.toMutableList()
        roleShelfState = SenaNativePrefs.loadRoleShelfState(this)
        humanRoleShelfState = SenaNativePrefs.loadHumanRoleShelfState(this)
    }

    private fun rolesForMode(mode: AudienceMode): List<RoleOption> =
        if (mode == AudienceMode.HUMAN) {
            SenaNativePrefs.BUILTIN_HUMAN_ROLES + customRoles.filter { it.audienceMode == AudienceMode.HUMAN }
        } else {
            SenaNativePrefs.BUILTIN_ROLES + customRoles.filter { it.audienceMode == AudienceMode.AI }
        }

    private fun applyIncomingIntentDraft(intent: Intent?) {
        if (intent == null || !this::draftInput.isInitialized) return
        val incoming = intent.getStringExtra("sena_draft")
            ?: intent.getStringExtra(Intent.EXTRA_TEXT)
        if (!incoming.isNullOrBlank()) {
            selectTab(1)
            draftInput.setText(incoming.trim())
            draftInput.setSelection(draftInput.text?.length ?: 0)
        }
    }

    // =========================================================================
    // Root Minimalist 3-Tab Shell with Android 15 Edge-to-Edge Safe Area
    // =========================================================================

    private fun buildMinimalistRootUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#F5F6F8"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        // 1. Minimalist Pure White Top Bar (Safe-Area Insets dynamically applied below)
        topBarContainer = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.WHITE)
            setPadding(dp(18), 0, dp(16), 0)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(52)
            )
        }
        topTitleTv = TextView(this).apply {
            setTextColor(Color.parseColor("#111827"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17.5f)
            setTypeface(null, Typeface.BOLD)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(10)
            }
        }
        topBarContainer.addView(topTitleTv)

        topImeStatusBadge = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(11), dp(5), dp(11), dp(5))
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                handleQuickImeStatusTap()
            }
        }
        topBarContainer.addView(topImeStatusBadge)
        root.addView(topBarContainer)

        root.addView(makeHairline("#EBECEF"))

        // 2. Content Host Frame
        val pageHost = FrameLayout(this).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        }
        tabPages.clear()
        val p0 = buildKeyboardHomeTab()
        val p1 = buildAiStudioTab()
        val p2 = buildSettingsTab()
        tabPages.addAll(listOf(p0, p1, p2))
        tabPages.forEach { pageHost.addView(it) }
        root.addView(pageHost)

        root.addView(makeHairline("#E5E7EB"))

        // 3. Sogou Minimalist Bottom 3-Tab Bar (Safe-Area Navigation Bar Inset applied below)
        bottomNavContainer = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(54))
        }
        tabIndicatorViews.clear()
        tabLabelViews.clear()

        val tabTitles = if (isEn) {
            listOf("Keyboard", "AI Studio", "Settings")
        } else {
            listOf("键盘", "帮写", "设置")
        }
        tabTitles.forEachIndexed { idx, title ->
            val tabCell = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                layoutParams = LinearLayout.LayoutParams(0, dp(54), 1f)
                setOnClickListener {
                    if (activeTabIndex != idx) {
                        SenaHapticEngine.onLightTap(this@MainActivity, this)
                        selectTab(idx)
                    }
                }
            }
            val labelTv = TextView(this).apply {
                text = title
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
            }
            val indicator = View(this).apply {
                background = surfaceBg("#1677FF", cornerDp = 999)
                layoutParams = LinearLayout.LayoutParams(dp(20), dp(3)).apply {
                    topMargin = dp(5)
                }
            }
            tabLabelViews.add(labelTv)
            tabIndicatorViews.add(indicator)
            tabCell.addView(labelTv)
            tabCell.addView(indicator)
            bottomNavContainer.addView(tabCell)
        }
        root.addView(bottomNavContainer)

        // Android 15 (targetSdk 35) Edge-to-Edge Safe-Area Listener
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, windowInsets ->
            val sysBars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            topBarContainer.setPadding(dp(18), sysBars.top, dp(16), 0)
            topBarContainer.layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(52) + sysBars.top
            )
            bottomNavContainer.setPadding(0, 0, 0, sysBars.bottom)
            bottomNavContainer.layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(54) + sysBars.bottom
            )
            windowInsets
        }

        setContentView(root)
        ViewCompat.requestApplyInsets(root)
        selectTab(activeTabIndex)
        refreshAllUiStates()
    }

    private fun selectTab(index: Int) {
        activeTabIndex = index.coerceIn(0, 2)
        tabPages.forEachIndexed { idx, view ->
            view.visibility = if (idx == activeTabIndex) View.VISIBLE else View.GONE
        }
        tabLabelViews.forEachIndexed { idx, tv ->
            val active = idx == activeTabIndex
            tv.setTextColor(Color.parseColor(if (active) "#1677FF" else "#6B7280"))
            tv.setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
        }
        tabIndicatorViews.forEachIndexed { idx, bar ->
            bar.visibility = if (idx == activeTabIndex) View.VISIBLE else View.INVISIBLE
        }
        topTitleTv.text = when (activeTabIndex) {
            1 -> if (isEn) "AI Prompt Studio" else "AI 帮写"
            2 -> if (isEn) "Settings" else "设置"
            else -> if (isEn) "Sena Keyboard" else "星奈输入法"
        }
        if (activeTabIndex == 1) {
            refreshRecentHistoryList()
        }
    }

    // =========================================================================
    // Tab 0: `键盘` (Sogou Minimalist Home — Zero Clipping)
    // =========================================================================

    private fun buildKeyboardHomeTab(): View {
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            isVerticalScrollBarEnabled = false
        }
        val page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(14), dp(16), dp(24))
        }

        // 1. Progressive 1-Button Activation / Ready Card
        activationHost = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = surfaceBg("#FFFFFF", cornerDp = 14)
            setPadding(dp(16), dp(14), dp(16), dp(14))
        }
        page.addView(activationHost)

        // 2. Visual Keyboard Layout Section (9-Key T9 vs 26-Key QWERTY + Full-Width 3-Column Extra Schemes)
        page.addView(makeSectionHeader(if (isEn) "Keyboard Layout" else "默认键盘布局"))

        val layoutCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = surfaceBg("#FFFFFF", cornerDp = 14)
            setPadding(dp(14), dp(14), dp(14), dp(14))
        }

        val visualRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

        t9TitleTv = TextView(this)
        t9VisualCard = buildVisualLayoutOptionCard(
            isT9 = true,
            titleTv = t9TitleTv,
            titleText = if (isEn) "9-Key T9" else "九宫格拼音",
            subText = if (isEn) "One-hand fast typing" else "单手盲打更轻松"
        ) {
            SenaHapticEngine.onLightTap(this, t9VisualCard)
            imeLayout = ImeKeyboardLayout.T9_PINYIN.wireValue
            SenaNativePrefs.updateImeLayout(this, ImeKeyboardLayout.T9_PINYIN)
            refreshLayoutCards()
        }
        t9VisualCard.layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginEnd = dp(6)
        }

        qwertyTitleTv = TextView(this)
        qwertyVisualCard = buildVisualLayoutOptionCard(
            isT9 = false,
            titleTv = qwertyTitleTv,
            titleText = if (isEn) "26-Key Pinyin" else "26 键全拼",
            subText = if (isEn) "Standard PC layout" else "标准全键盘布局"
        ) {
            SenaHapticEngine.onLightTap(this, qwertyVisualCard)
            imeLayout = ImeKeyboardLayout.QWERTY_PINYIN.wireValue
            SenaNativePrefs.updateImeLayout(this, ImeKeyboardLayout.QWERTY_PINYIN)
            refreshLayoutCards()
        }
        qwertyVisualCard.layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginStart = dp(6)
        }

        visualRow.addView(t9VisualCard)
        visualRow.addView(qwertyVisualCard)
        layoutCard.addView(visualRow)

        layoutCard.addView(makeHairline("#F0F1F5", topMarginDp = 12, bottomMarginDp = 10))

        layoutCard.addView(TextView(this).apply {
            text = if (isEn) "Other Input Schemes" else "其他输入方案"
            setTextColor(Color.parseColor("#6B7280"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(8) }
        })

        // 3-Column Equal-Width Grid (Zero horizontal overflow even at 130% large font!)
        val schemeGridRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        extraSchemePills.clear()
        val extraLayouts = listOf(
            ImeKeyboardLayout.SHUANGPIN_XIAOHE to (if (isEn) "Xiaohe" else "小鹤双拼"),
            ImeKeyboardLayout.SHUANGPIN_ZIRANMA to (if (isEn) "Ziranma" else "自然码"),
            ImeKeyboardLayout.ENGLISH_QWERTY to (if (isEn) "English" else "默认英文"),
        )
        extraLayouts.forEachIndexed { idx, (lay, lbl) ->
            val pill = TextView(this).apply {
                text = lbl
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                setPadding(dp(6), dp(8), dp(6), dp(8))
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                    if (idx < extraLayouts.lastIndex) marginEnd = dp(8)
                }
                setOnClickListener {
                    SenaHapticEngine.onLightTap(this@MainActivity, this)
                    imeLayout = lay.wireValue
                    SenaNativePrefs.updateImeLayout(this@MainActivity, lay)
                    refreshLayoutCards()
                }
            }
            extraSchemePills[lay.wireValue] = pill
            schemeGridRow.addView(pill)
        }
        layoutCard.addView(schemeGridRow)
        page.addView(layoutCard)

        // 3. Companion Skin & Keyboard Theme Card (Non-Clipping 2-Row 3+2 Grid!)
        page.addView(makeSectionHeader(if (isEn) "Companion & Keyboard Theme" else "伴写形象与键盘主题"))

        val skinCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = surfaceBg("#FFFFFF", cornerDp = 14)
            setPadding(dp(14), dp(12), dp(14), dp(14))
        }
        val skinTop = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        avatarBoxFrame = FrameLayout(this).apply {
            background = surfaceBg("#ECEEF2", cornerDp = 10)
            layoutParams = LinearLayout.LayoutParams(dp(52), dp(48))
        }
        avatarView = PeekingSenaView(this).apply {
            loadSkinSprite(currentSkin)
            layoutParams = FrameLayout.LayoutParams(dp(44), dp(42), Gravity.CENTER)
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                setCastingPulse(true)
                postDelayed({ setCastingPulse(false) }, 900L)
            }
        }
        avatarBoxFrame.addView(avatarView)
        skinTop.addView(avatarBoxFrame)

        val skinMetaCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = dp(12)
            }
        }
        activeSkinNameTv = TextView(this).apply {
            setTextColor(Color.parseColor("#111827"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
            setTypeface(null, Typeface.BOLD)
        }
        skinMetaCol.addView(activeSkinNameTv)
        skinMetaCol.addView(TextView(this).apply {
            text = if (isEn) {
                "Syncs wall-cling companion with low-glare keyboard theme colors"
            } else {
                "切换皮肤同步联动键盘护眼主题色，无悬浮窗打扰"
            }
            setTextColor(Color.parseColor("#6B7280"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(2) }
        })
        skinTop.addView(skinMetaCol)
        skinCard.addView(skinTop)

        // 2-Row Non-Clipping Skin Grid (Row 1: 3 skins, Row 2: 2 skins) — Zero "瓷云鹤" cutoff!
        skinCardViews.clear()
        skinTitleViews.clear()
        val skins = SenaNativePrefs.SKINS_CATALOG
        val rowsSpec = listOf(skins.subList(0, 3), skins.subList(3, skins.size))
        rowsSpec.forEachIndexed { rIdx, rowSkins ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply {
                    topMargin = if (rIdx == 0) dp(12) else dp(8)
                }
            }
            rowSkins.forEachIndexed { cIdx, skin ->
                val pal = SenaSkinTheme.forSkin(skin.id)
                val titleTv = TextView(this).apply {
                    text = if (isEn) skin.nameEn else skin.nameZh
                    gravity = Gravity.CENTER
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                }
                val cell = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER
                    setPadding(dp(8), dp(9), dp(8), dp(9))
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                        if (cIdx < rowSkins.lastIndex) marginEnd = dp(8)
                    }
                    addView(View(this@MainActivity).apply {
                        background = surfaceBg(pal.accentHex, cornerDp = 999)
                        layoutParams = LinearLayout.LayoutParams(dp(8), dp(8)).apply {
                            marginEnd = dp(6)
                        }
                    })
                    addView(titleTv)
                    setOnClickListener {
                        SenaHapticEngine.onLightTap(this@MainActivity, this)
                        currentSkin = skin.id
                        avatarView.loadSkinSprite(skin.id)
                        persistCurrentConfig()
                        refreshSkinSection()
                    }
                }
                skinCardViews[skin.id] = cell
                skinTitleViews[skin.id] = titleTv
                row.addView(cell)
            }
            if (rowSkins.size < 3) {
                // Keep 3-column grid width symmetry on Row 2
                row.addView(View(this).apply {
                    layoutParams = LinearLayout.LayoutParams(0, 1, 1f).apply {
                        marginStart = dp(8)
                    }
                })
            }
            skinCard.addView(row)
        }
        page.addView(skinCard)

        // 4. Quick Appearance & AI Channel Summary Strip (Prevents key options feeling buried!)
        page.addView(makeSectionHeader(if (isEn) "Quick Controls" else "快捷状态与外观"))
        val quickRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        quickChannelSubTv = TextView(this)
        quickHeightSubTv = TextView(this)
        quickOneHandSubTv = TextView(this)

        quickRow.addView(
            makeQuickSummaryTile(
                title = if (isEn) "AI Channel" else "AI 通道",
                subTv = quickChannelSubTv,
                marginEndDp = 8
            ) {
                showAiChannelModalDialog()
            }
        )
        quickRow.addView(
            makeQuickSummaryTile(
                title = if (isEn) "Height" else "键盘高度",
                subTv = quickHeightSubTv,
                marginEndDp = 8
            ) {
                cycleKeyboardHeightTier()
            }
        )
        quickRow.addView(
            makeQuickSummaryTile(
                title = if (isEn) "One-Hand" else "单手模式",
                subTv = quickOneHandSubTv,
                marginEndDp = 0
            ) {
                cycleOneHandMode()
            }
        )
        page.addView(quickRow)

        scroll.addView(page)
        return scroll
    }

    private fun makeQuickSummaryTile(
        title: String,
        subTv: TextView,
        marginEndDp: Int,
        onTap: () -> Unit,
    ): LinearLayout =
        LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = surfaceBg("#FFFFFF", cornerDp = 12)
            setPadding(dp(8), dp(12), dp(8), dp(12))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                if (marginEndDp > 0) marginEnd = dp(marginEndDp)
            }
            addView(TextView(this@MainActivity).apply {
                text = title
                gravity = Gravity.CENTER
                setTextColor(Color.parseColor("#111827"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                setTypeface(null, Typeface.BOLD)
            })
            subTv.apply {
                gravity = Gravity.CENTER
                setTextColor(Color.parseColor("#1677FF"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(3) }
            }
            addView(subTv)
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                onTap()
            }
        }

    private fun buildVisualLayoutOptionCard(
        isT9: Boolean,
        titleTv: TextView,
        titleText: String,
        subText: String,
        onTap: () -> Unit,
    ): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(10), dp(12), dp(10), dp(12))
            setOnClickListener { onTap() }

            val miniChassis = LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                background = surfaceBg("#ECEEF2", cornerDp = 8)
                setPadding(dp(8), dp(7), dp(8), dp(7))
                layoutParams = LinearLayout.LayoutParams(dp(116), dp(64))
            }
            if (isT9) {
                for (r in 0..2) {
                    val row = LinearLayout(this@MainActivity).apply {
                        orientation = LinearLayout.HORIZONTAL
                        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f).apply {
                            if (r < 2) bottomMargin = dp(3)
                        }
                    }
                    for (c in 0..2) {
                        row.addView(View(this@MainActivity).apply {
                            background = surfaceBg("#FFFFFF", cornerDp = 3)
                            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                                marginStart = dp(2)
                                marginEnd = dp(2)
                            }
                        })
                    }
                    miniChassis.addView(row)
                }
            } else {
                val counts = listOf(8, 7, 5)
                counts.forEachIndexed { r, cols ->
                    val row = LinearLayout(this@MainActivity).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER
                        if (r == 1) setPadding(dp(4), 0, dp(4), 0)
                        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f).apply {
                            if (r < 2) bottomMargin = dp(3)
                        }
                    }
                    if (r == 2) {
                        row.addView(View(this@MainActivity).apply {
                            background = surfaceBg("#DCE0E8", cornerDp = 2)
                            layoutParams = LinearLayout.LayoutParams(dp(12), ViewGroup.LayoutParams.MATCH_PARENT).apply {
                                marginEnd = dp(2)
                            }
                        })
                    }
                    for (c in 0 until cols) {
                        row.addView(View(this@MainActivity).apply {
                            background = surfaceBg("#FFFFFF", cornerDp = 2)
                            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                                marginStart = dp(1)
                                marginEnd = dp(1)
                            }
                        })
                    }
                    if (r == 2) {
                        row.addView(View(this@MainActivity).apply {
                            background = surfaceBg("#1677FF", cornerDp = 2)
                            layoutParams = LinearLayout.LayoutParams(dp(12), ViewGroup.LayoutParams.MATCH_PARENT).apply {
                                marginStart = dp(2)
                            }
                        })
                    }
                    miniChassis.addView(row)
                }
            }
            addView(miniChassis)

            titleTv.apply {
                text = titleText
                gravity = Gravity.CENTER
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                setTypeface(null, Typeface.BOLD)
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(10) }
            }
            addView(titleTv)

            addView(TextView(this@MainActivity).apply {
                text = subText
                gravity = Gravity.CENTER
                setTextColor(Color.parseColor("#6B7280"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(2) }
            })
        }
    }

    // =========================================================================
    // Tab 1: `帮写` (Minimalist AI Prompt Studio)
    // =========================================================================

    private fun buildAiStudioTab(): View {
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            isVerticalScrollBarEnabled = false
        }
        val page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(14), dp(16), dp(24))
        }

        val studioCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = surfaceBg("#FFFFFF", cornerDp = 14)
            setPadding(dp(14), dp(12), dp(14), dp(14))
        }

        // Top Dual-Mode Switcher: [👤 面向人润色 | ✦ 面向AI指令]
        val audienceBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            background = surfaceBg("#F3F4F6", cornerDp = 10)
            setPadding(dp(3), dp(3), dp(3), dp(3))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(10) }
        }
        studioHumanModeTv = TextView(this).apply {
            text = if (isEn) "👤 Human Polish" else "👤 面向人润色"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setPadding(dp(10), dp(7), dp(10), dp(7))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener {
                if (studioAudienceMode != AudienceMode.HUMAN) {
                    SenaHapticEngine.onLightTap(this@MainActivity, this)
                    studioAudienceMode = AudienceMode.HUMAN
                    refreshStudioHeader()
                    refreshThinkingSegments()
                }
            }
        }
        studioAiModeTv = TextView(this).apply {
            text = if (isEn) "✦ AI Prompt" else "✦ 面向AI提示词"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setPadding(dp(10), dp(7), dp(10), dp(7))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener {
                if (studioAudienceMode != AudienceMode.AI) {
                    SenaHapticEngine.onLightTap(this@MainActivity, this)
                    studioAudienceMode = AudienceMode.AI
                    refreshStudioHeader()
                    refreshThinkingSegments()
                }
            }
        }
        audienceBar.addView(studioHumanModeTv)
        audienceBar.addView(studioAiModeTv)
        studioCard.addView(audienceBar)

        val headRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        studioRoleTriggerTv = TextView(this).apply {
            setTextColor(Color.parseColor("#111827"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(2), dp(4), dp(8), dp(4))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                showAllRolesManagerDialog(studioAudienceMode)
            }
        }
        headRow.addView(studioRoleTriggerTv)

        studioThinkingWrap = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            background = surfaceBg("#F3F4F6", cornerDp = 8)
            setPadding(dp(2), dp(2), dp(2), dp(2))
        }
        directSegTv = TextView(this).apply {
            text = if (isEn) "Direct" else "直出"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setPadding(dp(11), dp(4), dp(11), dp(4))
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                thinkingMode = "direct"
                persistCurrentConfig()
                refreshThinkingSegments()
            }
        }
        deepSegTv = TextView(this).apply {
            text = if (isEn) "Deep" else "深度"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setPadding(dp(11), dp(4), dp(11), dp(4))
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                thinkingMode = "deep"
                persistCurrentConfig()
                refreshThinkingSegments()
            }
        }
        studioThinkingWrap.addView(directSegTv)
        studioThinkingWrap.addView(deepSegTv)
        headRow.addView(studioThinkingWrap)
        studioCard.addView(headRow)

        draftInput = EditText(this).apply {
            hint = if (isEn) {
                "Enter rough message draft to polish into natural plain text…"
            } else {
                "输入待发送的聊天原稿，一键润色为自然得体的纯文本…"
            }
            setTextColor(Color.parseColor("#111827"))
            setHintTextColor(Color.parseColor("#9CA3AF"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            minLines = 5
            maxLines = 9
            gravity = Gravity.TOP or Gravity.START
            background = surfaceBg("#F5F6F8", cornerDp = 10)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }
        studioCard.addView(draftInput)

        val actionBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        actionBar.addView(makeQuietTextLink(if (isEn) "Paste" else "粘贴") {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            val clip = cm?.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty()
            if (clip.isNotBlank()) {
                draftInput.setText(clip)
                draftInput.setSelection(draftInput.text?.length ?: 0)
            }
        })
        actionBar.addView(makeQuietTextLink(if (isEn) "Voice" else "语音") {
            launchSystemSpeechInput()
        })
        actionBar.addView(View(this).apply {
            layoutParams = LinearLayout.LayoutParams(0, 1, 1f)
        })
        actionBar.addView(makeQuietTextLink(if (isEn) "Clear" else "清空") {
            draftInput.setText("")
            pendingMissingTokens.clear()
            outputCard.visibility = View.GONE
        })
        studioCard.addView(actionBar)

        generateBtn = Button(this).apply {
            text = if (isEn) "✨ Polish Message" else "✨ 一键得体润色"
            isAllCaps = false
            stateListAnimator = null
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            setTypeface(null, Typeface.BOLD)
            background = surfaceBg("#1677FF", cornerDp = 10)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(44)
            ).apply { topMargin = dp(10) }
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@MainActivity, this)
                triggerWorkbenchOptimize()
            }
        }
        studioCard.addView(generateBtn)
        page.addView(studioCard)

        outputCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            background = surfaceBg("#FFFFFF", cornerDp = 14)
            setPadding(dp(14), dp(12), dp(14), dp(14))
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
            text = if (isEn) "Result" else "生成结果"
            setTextColor(Color.parseColor("#111827"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setTypeface(null, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        outHead.addView(makeQuietTextLink(if (isEn) "Share" else "分享") {
            if (latestOptimized.isNotBlank()) {
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, latestOptimized)
                }
                startActivity(Intent.createChooser(send, if (isEn) "Share" else "分享内容"))
            }
        })
        outHead.addView(TextView(this).apply {
            text = if (isEn) "Copy" else "复制"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setTypeface(null, Typeface.BOLD)
            background = surfaceBg("#1677FF", cornerDp = 8)
            setPadding(dp(12), dp(5), dp(12), dp(5))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginStart = dp(6) }
            setOnClickListener {
                SenaHapticEngine.onActionClick(this@MainActivity, this)
                if (latestOptimized.isNotBlank()) {
                    copyToClipboard(latestOptimized)
                }
            }
        })
        outputCard.addView(outHead)

        triageBannerTv = TextView(this).apply {
            visibility = View.GONE
            setTextColor(Color.parseColor("#1677FF"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            background = surfaceBg("#EBF3FF", cornerDp = 8)
            setPadding(dp(10), dp(7), dp(10), dp(7))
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
            background = surfaceBg("#FEF3C7", cornerDp = 8)
            setPadding(dp(10), dp(7), dp(8), dp(7))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        fidelityBannerTv = TextView(this).apply {
            setTextColor(Color.parseColor("#B45309"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(8)
            }
        }
        val restoreBtn = TextView(this).apply {
            text = if (isEn) "Restore" else "补回"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            setTypeface(null, Typeface.BOLD)
            background = surfaceBg("#D97706", cornerDp = 6)
            setPadding(dp(9), dp(4), dp(9), dp(4))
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
        fidelityBannerWrap.addView(restoreBtn)
        outputCard.addView(fidelityBannerWrap)

        outputText = TextView(this).apply {
            setTextColor(Color.parseColor("#111827"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            setLineSpacing(0f, 1.4f)
            setTextIsSelectable(true)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }
        outputCard.addView(outputText)
        page.addView(outputCard)

        val histHead = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(18)
                bottomMargin = dp(8)
            }
        }
        histHead.addView(TextView(this).apply {
            text = if (isEn) "Recent History" else "最近记录"
            setTextColor(Color.parseColor("#6B7280"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginStart = dp(4)
            }
        })
        histHead.addView(TextView(this).apply {
            text = if (isEn) "All >" else "全部 >"
            setTextColor(Color.parseColor("#1677FF"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setPadding(dp(8), dp(2), dp(4), dp(2))
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                showHistoryVaultDialog()
            }
        })
        page.addView(histHead)

        recentHistoryContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = surfaceBg("#FFFFFF", cornerDp = 14)
        }
        page.addView(recentHistoryContainer)

        scroll.addView(page)
        return scroll
    }

    // =========================================================================
    // Tab 2: `设置` (Complete 4-Group Architecture & Dynamic Multi-Line Height)
    // =========================================================================

    private fun buildSettingsTab(): View {
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            isVerticalScrollBarEnabled = true
        }
        val page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(10), dp(16), dp(32))
        }

        // Group 1: 输入与词库
        page.addView(makeSectionHeader(if (isEn) "Typing & Dictionary" else "输入与词库"))
        val typingGroup = makeGroupedCard()

        hapticSwitch = makeStyledSwitch()
        typingGroup.addView(
            makeSwitchSettingRow(
                title = if (isEn) "Keypress Vibration" else "按键震动反馈",
                switchView = hapticSwitch
            ) { checked ->
                hapticEnabled = checked
                persistCurrentConfig()
                if (checked) {
                    SenaHapticEngine.performHaptic(this, hapticSwitch, SenaHapticEngine.HapticKind.ACTION_CLICK, force = true)
                }
            }
        )
        typingGroup.addView(makeIndentedDivider())

        numberRowSwitch = makeStyledSwitch()
        typingGroup.addView(
            makeSwitchSettingRow(
                title = if (isEn) "Top Number Row (26-Key)" else "26 键顶部数字行",
                switchView = numberRowSwitch
            ) { checked ->
                numberRowEnabled = checked
                persistCurrentConfig()
            }
        )
        typingGroup.addView(makeIndentedDivider())

        doubleSpaceSwitch = makeStyledSwitch()
        typingGroup.addView(
            makeSwitchSettingRow(
                title = if (isEn) "Double-Space Period" else "双击空格输入句号",
                switchView = doubleSpaceSwitch
            ) { checked ->
                doubleSpacePeriodEnabled = checked
                persistCurrentConfig()
            }
        )
        typingGroup.addView(makeIndentedDivider())

        spatialCorrectionSwitch = makeStyledSwitch()
        typingGroup.addView(
            makeSwitchSettingRow(
                title = if (isEn) "26-Key Smart Typo Correction" else "26 键智能邻键纠错",
                switchView = spatialCorrectionSwitch
            ) { checked ->
                spatialErrorCorrectionEnabled = checked
                persistCurrentConfig()
            }
        )
        typingGroup.addView(makeIndentedDivider())

        fuzzyPinyinSwitch = makeStyledSwitch()
        typingGroup.addView(
            makeSwitchSettingRow(
                title = if (isEn) "Fuzzy Pinyin (z/zh, in/ing)" else "拼音模糊音 (z/zh, in/ing)",
                switchView = fuzzyPinyinSwitch
            ) { checked ->
                fuzzyPinyinEnabled = checked
                persistCurrentConfig()
            }
        )
        page.addView(typingGroup)

        // Group 2: 键盘外观
        page.addView(makeSectionHeader(if (isEn) "Keyboard Appearance" else "键盘外观"))
        val appearanceGroup = makeGroupedCard()

        heightValueTv = TextView(this)
        appearanceGroup.addView(
            makeChevronSettingRow(
                title = if (isEn) "Keyboard Height" else "键盘高度调节",
                valueTv = heightValueTv
            ) {
                cycleKeyboardHeightTier()
            }
        )
        appearanceGroup.addView(makeIndentedDivider())

        candFontValueTv = TextView(this)
        appearanceGroup.addView(
            makeChevronSettingRow(
                title = if (isEn) "Candidate Font Size" else "候选词字号",
                valueTv = candFontValueTv
            ) {
                candidateFontLarge = !candidateFontLarge
                persistCurrentConfig()
                refreshSettingsRows()
            }
        )
        appearanceGroup.addView(makeIndentedDivider())

        oneHandValueTv = TextView(this)
        appearanceGroup.addView(
            makeChevronSettingRow(
                title = if (isEn) "One-Handed Mode" else "单手键盘模式",
                valueTv = oneHandValueTv
            ) {
                cycleOneHandMode()
            }
        )
        page.addView(appearanceGroup)

        // Group 3: AI 与双模式场景
        page.addView(makeSectionHeader(if (isEn) "Dual-Mode & AI Engine" else "人际润色与 AI 引擎"))
        val aiGroup = makeGroupedCard()

        autoAudienceSwitch = makeStyledSwitch()
        aiGroup.addView(
            makeSwitchSettingRow(
                title = if (isEn) "Smart App Auto-Switch (IM / AI)" else "按所在应用自动切换「面向人 / AI」",
                switchView = autoAudienceSwitch
            ) { checked ->
                autoAudienceSwitchEnabled = checked
                persistCurrentConfig()
            }
        )
        aiGroup.addView(makeIndentedDivider())

        aiChannelValueTv = TextView(this)
        aiGroup.addView(
            makeChevronSettingRow(
                title = if (isEn) "AI Model Channel" else "AI 模型通道",
                valueTv = aiChannelValueTv
            ) {
                showAiChannelModalDialog()
            }
        )
        aiGroup.addView(makeIndentedDivider())

        roleCountValueTv = TextView(this)
        aiGroup.addView(
            makeChevronSettingRow(
                title = if (isEn) "Human & AI Roles" else "人际话术与 AI 角色管理",
                valueTv = roleCountValueTv
            ) {
                showAllRolesManagerDialog(studioAudienceMode)
            }
        )
        aiGroup.addView(makeIndentedDivider())

        idleSuggestSwitch = makeStyledSwitch()
        aiGroup.addView(
            makeSwitchSettingRow(
                title = if (isEn) "10s Idle Suggest (AI Mode Only)" else "停笔 10 秒伴写提示（仅面向AI模式）",
                switchView = idleSuggestSwitch
            ) { checked ->
                idleSuggestEnabled = checked
                persistCurrentConfig()
            }
        )
        aiGroup.addView(makeIndentedDivider())

        triageValueTv = TextView(this)
        aiGroup.addView(
            makeChevronSettingRow(
                title = if (isEn) "Spoken Noise Filter" else "口语消噪模式",
                valueTv = triageValueTv
            ) {
                triageMode = when (triageMode) {
                    "auto" -> "on"
                    "on" -> "off"
                    else -> "auto"
                }
                persistCurrentConfig()
                refreshSettingsRows()
            }
        )
        aiGroup.addView(makeIndentedDivider())

        aiGroup.addView(
            makeChevronSettingRow(
                title = if (isEn) "Reset Per-App Learned Modes" else "清空应用专属模式记忆",
                valueTv = TextView(this).apply { text = if (isEn) "Reset" else "重置" }
            ) {
                SenaNativePrefs.clearAllPerAppAudienceOverrides(this)
                Toast.makeText(
                    this,
                    if (isEn) "Cleared per-app mode memory" else "已恢复默认智能场景识别",
                    Toast.LENGTH_SHORT
                ).show()
            }
        )
        aiGroup.addView(makeIndentedDivider())

        aiGroup.addView(
            makeChevronSettingRow(
                title = if (isEn) "Local History" else "本机历史记录",
                valueTv = TextView(this).apply { text = if (isEn) "View" else "查看" }
            ) {
                showHistoryVaultDialog()
            }
        )
        page.addView(aiGroup)

        // Group 4: 通用与关于
        page.addView(makeSectionHeader(if (isEn) "General & About" else "通用与关于"))
        val aboutGroup = makeGroupedCard()

        languageValueTv = TextView(this)
        aboutGroup.addView(
            makeChevronSettingRow(
                title = if (isEn) "Language" else "界面语言",
                valueTv = languageValueTv
            ) {
                currentLocale = if (isEn) "zh-CN" else "en"
                persistCurrentConfig()
                recreate()
            }
        )
        aboutGroup.addView(makeIndentedDivider())

        lexiconInfoValueTv = TextView(this)
        aboutGroup.addView(
            makeChevronSettingRow(
                title = if (isEn) "Offline Lexicon" else "离线内置词库",
                valueTv = lexiconInfoValueTv
            ) {
                Toast.makeText(
                    this,
                    if (isEn) "8,105 Standard Characters + 146k+ Mandarin Phrases Ready"
                    else "已内置《通用规范汉字表》8,105 字与 14 万+ 现代汉语常用词组",
                    Toast.LENGTH_SHORT
                ).show()
            }
        )
        aboutGroup.addView(makeIndentedDivider())

        versionValueTv = TextView(this)
        aboutGroup.addView(
            makeChevronSettingRow(
                title = if (isEn) "Version" else "当前版本",
                valueTv = versionValueTv
            ) {
                checkMobileLatestRelease(forceNetwork = true)
            }
        )
        page.addView(aboutGroup)

        scroll.addView(page)
        return scroll
    }

    private fun cycleKeyboardHeightTier() {
        keyboardHeightTier = when (keyboardHeightTier) {
            "standard" -> "tall"
            "tall" -> "compact"
            else -> "standard"
        }
        persistCurrentConfig()
        refreshSettingsRows()
        refreshQuickSummaryStrip()
    }

    private fun cycleOneHandMode() {
        oneHandMode = when (oneHandMode) {
            "off" -> "right"
            "right" -> "left"
            else -> "off"
        }
        persistCurrentConfig()
        refreshSettingsRows()
        refreshQuickSummaryStrip()
    }

    // =========================================================================
    // UI State Synchronization & Clean Refreshers
    // =========================================================================

    private fun isImeEnabledInSystem(): Boolean {
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        return imm?.enabledInputMethodList?.any { it.packageName == packageName } == true
    }

    private fun isImeSelectedAsDefault(): Boolean {
        val curIme = Settings.Secure.getString(contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD).orEmpty()
        return curIme.startsWith("$packageName/")
    }

    private fun handleQuickImeStatusTap() {
        when {
            !isImeEnabledInSystem() -> startActivity(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS))
            else -> {
                val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
                imm?.showInputMethodPicker()
            }
        }
    }

    private fun refreshAllUiStates() {
        refreshTopBadgeAndActivationCard()
        refreshLayoutCards()
        refreshSkinSection()
        refreshQuickSummaryStrip()
        refreshStudioHeader()
        refreshThinkingSegments()
        refreshRecentHistoryList()
        refreshSettingsRows()
    }

    private fun refreshTopBadgeAndActivationCard() {
        val enabled = isImeEnabledInSystem()
        val selected = isImeSelectedAsDefault()

        if (enabled && selected) {
            topImeStatusBadge.text = if (isEn) "Active" else "已启用"
            topImeStatusBadge.setTextColor(Color.parseColor("#059669"))
            topImeStatusBadge.background = surfaceBg("#ECFDF5", cornerDp = 999)
        } else {
            topImeStatusBadge.text = if (isEn) "Setup" else "去启用"
            topImeStatusBadge.setTextColor(Color.parseColor("#1677FF"))
            topImeStatusBadge.background = surfaceBg("#EBF3FF", cornerDp = 999)
        }

        if (!this::activationHost.isInitialized) return
        activationHost.removeAllViews()

        if (!enabled || !selected) {
            activationHost.addView(TextView(this).apply {
                text = if (!enabled) {
                    if (isEn) "Step 1: Enable Sena Keyboard" else "第一步：启用星奈输入法"
                } else {
                    if (isEn) "Step 2: Set Sena as Default Keyboard" else "第二步：切换当前输入法为星奈"
                }
                setTextColor(Color.parseColor("#111827"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15.5f)
                setTypeface(null, Typeface.BOLD)
            })
            activationHost.addView(TextView(this).apply {
                text = if (isEn) {
                    "Offline 8,105 chars & 146k+ phrases · Zero network access during typing"
                } else {
                    "内置 8,105 规范字与 14 万+ 常用词库，日常打字零联网，仅点击 AI 帮写时加密请求"
                }
                setTextColor(Color.parseColor("#6B7280"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(4) }
            })
            activationHost.addView(Button(this).apply {
                text = if (!enabled) {
                    if (isEn) "Enable in System Settings" else "前往系统设置启用"
                } else {
                    if (isEn) "Switch Keyboard Now" else "立即切换为星奈输入法"
                }
                isAllCaps = false
                stateListAnimator = null
                setTextColor(Color.WHITE)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                setTypeface(null, Typeface.BOLD)
                background = surfaceBg("#1677FF", cornerDp = 10)
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    dp(42)
                ).apply { topMargin = dp(12) }
                setOnClickListener {
                    SenaHapticEngine.onActionClick(this@MainActivity, this)
                    handleQuickImeStatusTap()
                }
            })
        } else {
            val readyHead = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            readyHead.addView(TextView(this).apply {
                text = if (isEn) "✓ Sena Keyboard Active" else "✓ 星奈输入法正在运行"
                setTextColor(Color.parseColor("#059669"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                setTypeface(null, Typeface.BOLD)
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            })
            readyHead.addView(TextView(this).apply {
                text = if (isEn) "Switch Keyboard" else "切换输入法"
                setTextColor(Color.parseColor("#6B7280"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                setOnClickListener {
                    val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
                    imm?.showInputMethodPicker()
                }
            })
            activationHost.addView(readyHead)

            activationHost.addView(EditText(this).apply {
                hint = if (isEn) "Tap here to test typing (e.g. 鹈鹕)…" else "点此唤起键盘试打字（试试九键 8448 打“鹈鹕”）…"
                setTextColor(Color.parseColor("#111827"))
                setHintTextColor(Color.parseColor("#9CA3AF"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                setSingleLine(true)
                background = surfaceBg("#F5F6F8", cornerDp = 10)
                setPadding(dp(12), dp(9), dp(12), dp(9))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(10) }
            })
        }
    }

    private fun refreshLayoutCards() {
        if (!this::t9VisualCard.isInitialized) return
        val isT9 = imeLayout == ImeKeyboardLayout.T9_PINYIN.wireValue
        val isQwerty = imeLayout == ImeKeyboardLayout.QWERTY_PINYIN.wireValue

        t9VisualCard.background = GradientDrawable().apply {
            setColor(Color.parseColor(if (isT9) "#F0F7FF" else "#F8F9FB"))
            cornerRadius = dp(12).toFloat()
            setStroke(dp(if (isT9) 2 else 1), Color.parseColor(if (isT9) "#1677FF" else "#ECEEF2"))
        }
        t9TitleTv.setTextColor(Color.parseColor(if (isT9) "#1677FF" else "#111827"))

        qwertyVisualCard.background = GradientDrawable().apply {
            setColor(Color.parseColor(if (isQwerty) "#F0F7FF" else "#F8F9FB"))
            cornerRadius = dp(12).toFloat()
            setStroke(dp(if (isQwerty) 2 else 1), Color.parseColor(if (isQwerty) "#1677FF" else "#ECEEF2"))
        }
        qwertyTitleTv.setTextColor(Color.parseColor(if (isQwerty) "#1677FF" else "#111827"))

        for ((wire, pill) in extraSchemePills) {
            val active = wire == imeLayout
            pill.setTextColor(Color.parseColor(if (active) "#1677FF" else "#4B5563"))
            pill.setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
            pill.background = GradientDrawable().apply {
                setColor(Color.parseColor(if (active) "#EBF3FF" else "#F5F6F8"))
                cornerRadius = dp(8).toFloat()
                if (active) setStroke(dp(1), Color.parseColor("#1677FF"))
            }
        }
    }

    private fun refreshSkinSection() {
        if (!this::avatarView.isInitialized) return
        avatarView.loadSkinSprite(currentSkin)
        val curPal = SenaSkinTheme.forSkin(currentSkin)
        if (this::avatarBoxFrame.isInitialized) {
            avatarBoxFrame.background = GradientDrawable().apply {
                setColor(Color.parseColor(curPal.chassisHex))
                cornerRadius = dp(10).toFloat()
                setStroke(dp(1), Color.parseColor(curPal.dividerHex))
            }
        }
        val meta = SenaNativePrefs.SKINS_CATALOG.find { it.id == currentSkin }
        activeSkinNameTv.text = meta?.let { if (isEn) it.nameEn else it.nameZh } ?: currentSkin
        activeSkinNameTv.setTextColor(Color.parseColor(curPal.accentHex))

        for ((id, cell) in skinCardViews) {
            val pal = SenaSkinTheme.forSkin(id)
            val active = id == currentSkin
            val titleTv = skinTitleViews[id]
            titleTv?.setTextColor(Color.parseColor(if (active) pal.accentHex else "#374151"))
            titleTv?.setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
            cell.background = GradientDrawable().apply {
                setColor(Color.parseColor(if (active) pal.accentSoftHex else "#F5F6F8"))
                cornerRadius = dp(10).toFloat()
                if (active) {
                    setStroke(dp(1), Color.parseColor(pal.accentHex))
                }
            }
        }
    }

    private fun refreshQuickSummaryStrip() {
        if (!this::quickChannelSubTv.isInitialized) return
        val quota = SenaNativePrefs.loadRelayQuota(this)
        quickChannelSubTv.text = when (providerMode) {
            "deepseek" -> "DeepSeek Key"
            "custom" -> if (isEn) "Custom API" else "自定义接口"
            else -> if (isEn) "${quota.monthlyRemaining}/${quota.monthlyLimit} Free" else "免费余 ${quota.monthlyRemaining} 次"
        }
        quickHeightSubTv.text = when (keyboardHeightTier) {
            "compact" -> if (isEn) "Compact" else "紧凑 (0.92x)"
            "tall" -> if (isEn) "Comfort" else "舒适 (1.10x)"
            else -> if (isEn) "Standard" else "标准 (1.0x)"
        }
        quickOneHandSubTv.text = when (oneHandMode) {
            "left" -> if (isEn) "Left Hand" else "左手偏置"
            "right" -> if (isEn) "Right Hand" else "右手偏置"
            else -> if (isEn) "Full Width" else "全宽标准"
        }
    }

    private fun refreshStudioHeader() {
        if (!this::studioRoleTriggerTv.isInitialized) return
        val isHuman = studioAudienceMode == AudienceMode.HUMAN

        if (this::studioHumanModeTv.isInitialized && this::studioAiModeTv.isInitialized) {
            studioHumanModeTv.setTextColor(Color.parseColor(if (isHuman) "#0D9488" else "#6B7280"))
            studioHumanModeTv.setTypeface(null, if (isHuman) Typeface.BOLD else Typeface.NORMAL)
            studioHumanModeTv.background = surfaceBg(if (isHuman) "#FFFFFF" else "#00000000", cornerDp = 8)

            studioAiModeTv.setTextColor(Color.parseColor(if (!isHuman) "#1677FF" else "#6B7280"))
            studioAiModeTv.setTypeface(null, if (!isHuman) Typeface.BOLD else Typeface.NORMAL)
            studioAiModeTv.background = surfaceBg(if (!isHuman) "#FFFFFF" else "#00000000", cornerDp = 8)
        }

        val activeId = if (isHuman) selectedHumanRoleId else selectedRoleId
        val role = rolesForMode(studioAudienceMode).find { it.id == activeId }
        val roleName = if (isHuman) {
            if (activeId == "h2h_auto" || role == null) {
                if (isEn) "Smart Tone" else "智能得体"
            } else {
                role.displayShort(isEn).removePrefix("👤 ").removePrefix("✦ ")
            }
        } else {
            if (activeId == "auto" || role == null) {
                if (isEn) "Smart Auto" else "智能匹配"
            } else {
                role.displayShort(isEn).removePrefix("✦ ")
            }
        }
        studioRoleTriggerTv.text = if (isHuman) {
            if (isEn) "Tone: $roleName ▾" else "人际话术：$roleName ▾"
        } else {
            if (isEn) "Role: $roleName ▾" else "AI 专家：$roleName ▾"
        }

        if (this::draftInput.isInitialized) {
            draftInput.hint = if (isHuman) {
                if (isEn) "Enter rough message draft to polish into natural plain text…"
                else "输入待发送的聊天原稿，一键润色为自然得体的纯文本…"
            } else {
                if (isEn) "Enter a rough idea to structure into an expert prompt…"
                else "输入零散想法，一键重构为结构化专业提示词…"
            }
        }
        if (this::generateBtn.isInitialized && generateBtn.isEnabled) {
            generateBtn.text = if (isHuman) {
                if (isEn) "✨ Polish Message" else "✨ 一键得体润色"
            } else {
                if (isEn) "AI Optimize Prompt" else "AI 优化提示词"
            }
        }
    }

    private fun refreshThinkingSegments() {
        if (!this::directSegTv.isInitialized) return
        if (this::studioThinkingWrap.isInitialized) {
            studioThinkingWrap.visibility = if (studioAudienceMode == AudienceMode.HUMAN) View.GONE else View.VISIBLE
        }
        val isDeep = thinkingMode == "deep"
        directSegTv.setTextColor(Color.parseColor(if (!isDeep) "#1677FF" else "#6B7280"))
        directSegTv.setTypeface(null, if (!isDeep) Typeface.BOLD else Typeface.NORMAL)
        directSegTv.background = surfaceBg(if (!isDeep) "#FFFFFF" else "#00000000", cornerDp = 6)

        deepSegTv.setTextColor(Color.parseColor(if (isDeep) "#1677FF" else "#6B7280"))
        deepSegTv.setTypeface(null, if (isDeep) Typeface.BOLD else Typeface.NORMAL)
        deepSegTv.background = surfaceBg(if (isDeep) "#FFFFFF" else "#00000000", cornerDp = 6)
    }

    private fun refreshRecentHistoryList() {
        if (!this::recentHistoryContainer.isInitialized) return
        recentHistoryContainer.removeAllViews()
        val entries = PromptHistoryStore.loadEntries(this).take(3)
        if (entries.isEmpty()) {
            recentHistoryContainer.addView(TextView(this).apply {
                text = if (isEn) {
                    "Messages polished or prompts optimized appear here locally."
                } else {
                    "在键盘或此处润色/优化过的文本会自动保存在本机"
                }
                setTextColor(Color.parseColor("#9CA3AF"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                setPadding(dp(16), dp(16), dp(16), dp(16))
            })
            return
        }
        val fmt = SimpleDateFormat("MM-dd HH:mm", Locale.getDefault())
        entries.forEachIndexed { idx, item ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(16), dp(12), dp(16), dp(12))
                setOnClickListener {
                    SenaHapticEngine.onLightTap(this@MainActivity, this)
                    copyToClipboard(item.optimizedPrompt)
                }
            }
            val metaRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            metaRow.addView(TextView(this).apply {
                text = item.roleTitle.ifBlank { if (isEn) "Optimized" else "通用优化" }
                setTextColor(Color.parseColor("#1677FF"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                setTypeface(null, Typeface.BOLD)
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            })
            metaRow.addView(TextView(this).apply {
                text = fmt.format(Date(item.createdAtMs))
                setTextColor(Color.parseColor("#9CA3AF"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            })
            row.addView(metaRow)

            row.addView(TextView(this).apply {
                text = item.optimizedPrompt.replace('\n', ' ').take(72)
                setTextColor(Color.parseColor("#374151"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                maxLines = 2
                ellipsize = TextUtils.TruncateAt.END
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = dp(4) }
            })
            recentHistoryContainer.addView(row)
            if (idx < entries.lastIndex) {
                recentHistoryContainer.addView(makeIndentedDivider())
            }
        }
    }

    private fun refreshSettingsRows() {
        if (!this::hapticSwitch.isInitialized) return
        hapticSwitch.isChecked = hapticEnabled
        numberRowSwitch.isChecked = numberRowEnabled
        doubleSpaceSwitch.isChecked = doubleSpacePeriodEnabled
        spatialCorrectionSwitch.isChecked = spatialErrorCorrectionEnabled
        fuzzyPinyinSwitch.isChecked = fuzzyPinyinEnabled
        idleSuggestSwitch.isChecked = idleSuggestEnabled
        if (this::autoAudienceSwitch.isInitialized) {
            autoAudienceSwitch.isChecked = autoAudienceSwitchEnabled
        }

        heightValueTv.text = when (keyboardHeightTier) {
            "compact" -> if (isEn) "Compact" else "紧凑"
            "tall" -> if (isEn) "Comfort" else "舒适"
            else -> if (isEn) "Standard" else "标准"
        }

        candFontValueTv.text = if (candidateFontLarge) {
            if (isEn) "Large" else "大号"
        } else {
            if (isEn) "Standard" else "标准"
        }

        oneHandValueTv.text = when (oneHandMode) {
            "left" -> if (isEn) "Left Dock" else "左手偏置"
            "right" -> if (isEn) "Right Dock" else "右手偏置"
            else -> if (isEn) "Off" else "关闭"
        }

        triageValueTv.text = when (triageMode) {
            "on" -> if (isEn) "Always On" else "始终开启"
            "off" -> if (isEn) "Off" else "关闭"
            else -> if (isEn) "Auto" else "自动"
        }

        val quota = SenaNativePrefs.loadRelayQuota(this)
        aiChannelValueTv.text = when (providerMode) {
            "deepseek" -> "DeepSeek Key"
            "custom" -> if (isEn) "Custom API" else "自定义接口"
            else -> if (isEn) "Free (${quota.monthlyRemaining}/${quota.monthlyLimit})" else "官方免费 · 余 ${quota.monthlyRemaining} 次"
        }

        roleCountValueTv.text = if (customRoles.isEmpty()) {
            if (isEn) "8 Human · 10 AI" else "8 人际 + 10 AI"
        } else {
            if (isEn) "18 + ${customRoles.size} Custom" else "18 内置 + ${customRoles.size} 自定义"
        }

        languageValueTv.text = if (isEn) "English" else "简体中文"
        lexiconInfoValueTv.text = if (isEn) "8,105 Chars · 146k Words" else "8,105 字 · 14万词"
        versionValueTv.text = "v${BuildConfig.VERSION_NAME}"
    }

    // =========================================================================
    // Clean Modals: AI Model Channel, Expert Roles, History Vault
    // =========================================================================

    private fun showAiChannelModalDialog() {
        val cfg = SenaNativePrefs.loadConfig(this)
        val quota = SenaNativePrefs.loadRelayQuota(this)
        var draftProvider = cfg.providerMode

        val wrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(12), dp(20), dp(6))
        }

        val quotaTv = TextView(this).apply {
            text = if (isEn) {
                "Official Free Quota: ${quota.monthlyRemaining}/${quota.monthlyLimit} month · ${quota.dailyRemaining}/${quota.dailyLimit} today\nSingle-channel DeepSeek · Zero text logging"
            } else {
                "官方免费额度：本月余 ${quota.monthlyRemaining}/${quota.monthlyLimit} 次 · 今日余 ${quota.dailyRemaining}/${quota.dailyLimit} 次\n单通道 DeepSeek · 零文本日志"
            }
            setTextColor(Color.parseColor("#374151"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setLineSpacing(0f, 1.3f)
            background = surfaceBg("#F5F6F8", cornerDp = 10)
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        wrap.addView(quotaTv)

        val segRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            background = surfaceBg("#F3F4F6", cornerDp = 8)
            setPadding(dp(3), dp(3), dp(3), dp(3))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(12) }
        }
        val tabRelay = TextView(this)
        val tabDeepseek = TextView(this)
        val tabCustom = TextView(this)

        val baseUrlField = EditText(this).apply {
            hint = "OpenAI-Compatible Base URL"
            setText(if (cfg.providerMode == "custom") cfg.apiBaseUrl else "")
            setSingleLine(true)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            background = surfaceBg("#F5F6F8", cornerDp = 8)
            setPadding(dp(12), dp(9), dp(12), dp(9))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }
        val modelField = EditText(this).apply {
            hint = "Model ID (e.g. deepseek-chat)"
            setText(if (cfg.providerMode == "custom") cfg.modelName else "")
            setSingleLine(true)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            background = surfaceBg("#F5F6F8", cornerDp = 8)
            setPadding(dp(12), dp(9), dp(12), dp(9))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        val keyField = EditText(this).apply {
            hint = if (isEn) "API Key (KeyStore AES-256 encrypted)" else "粘贴 API Key（本机 KeyStore 加密存储）"
            setText(cfg.apiKey)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setSingleLine(true)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            background = surfaceBg("#F5F6F8", cornerDp = 8)
            setPadding(dp(12), dp(9), dp(12), dp(9))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }
        val statusTv = TextView(this).apply {
            visibility = View.GONE
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }

        fun refreshModalMode() {
            val modes = listOf(
                Triple(tabRelay, "official_relay", if (isEn) "Official Free" else "官方免费"),
                Triple(tabDeepseek, "deepseek", "DeepSeek"),
                Triple(tabCustom, "custom", if (isEn) "Custom" else "自定义"),
            )
            for ((tv, key, lbl) in modes) {
                val active = draftProvider == key
                tv.text = lbl
                tv.gravity = Gravity.CENTER
                tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                tv.setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
                tv.setTextColor(Color.parseColor(if (active) "#1677FF" else "#6B7280"))
                tv.background = surfaceBg(if (active) "#FFFFFF" else "#00000000", cornerDp = 6)
                tv.setPadding(dp(6), dp(7), dp(6), dp(7))
                tv.layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            }
            val isRelay = draftProvider == "official_relay"
            val isCustom = draftProvider == "custom"
            baseUrlField.visibility = if (isCustom) View.VISIBLE else View.GONE
            modelField.visibility = if (isCustom) View.VISIBLE else View.GONE
            keyField.visibility = if (!isRelay) View.VISIBLE else View.GONE
        }

        tabRelay.setOnClickListener { draftProvider = "official_relay"; refreshModalMode() }
        tabDeepseek.setOnClickListener { draftProvider = "deepseek"; refreshModalMode() }
        tabCustom.setOnClickListener { draftProvider = "custom"; refreshModalMode() }
        segRow.addView(tabRelay)
        segRow.addView(tabDeepseek)
        segRow.addView(tabCustom)
        wrap.addView(segRow)
        wrap.addView(baseUrlField)
        wrap.addView(modelField)
        wrap.addView(keyField)
        wrap.addView(statusTv)
        refreshModalMode()

        fun buildCandidateConfig(): SyncedConfig {
            val base = SenaNativePrefs.loadConfig(this)
            val resolvedUrl = if (draftProvider == "custom") {
                baseUrlField.text?.toString().orEmpty().trim().ifEmpty { "https://api.deepseek.com" }
            } else {
                "https://api.deepseek.com"
            }
            val resolvedModel = if (draftProvider == "custom") {
                modelField.text?.toString().orEmpty().trim().ifEmpty { "deepseek-chat" }
            } else {
                "deepseek-chat"
            }
            return base.copy(
                providerMode = draftProvider,
                apiBaseUrl = resolvedUrl,
                modelName = resolvedModel,
                apiKey = keyField.text?.toString().orEmpty().trim(),
            )
        }

        val dialog = AlertDialog.Builder(this)
            .setTitle(if (isEn) "AI Model Channel" else "AI 模型通道")
            .setView(wrap)
            .setNeutralButton(if (isEn) "Test Ping" else "测试连通性", null)
            .setNegativeButton(if (isEn) "Cancel" else "取消", null)
            .setPositiveButton(if (isEn) "Save" else "保存") { _, _ ->
                val updated = buildCandidateConfig()
                providerMode = updated.providerMode
                SenaNativePrefs.saveConfig(this, updated)
                refreshSettingsRows()
                refreshQuickSummaryStrip()
                Toast.makeText(this, if (isEn) "Saved" else "已保存并同步至输入法", Toast.LENGTH_SHORT).show()
            }
            .create()

        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL)?.setOnClickListener {
                val testCfg = buildCandidateConfig()
                statusTv.visibility = View.VISIBLE
                statusTv.setTextColor(Color.parseColor("#6B7280"))
                statusTv.text = if (isEn) "Testing (0 quota cost)…" else "正在探活（官方免费通道不扣次数）…"
                worker.execute {
                    val res = PromptCompilerEngine.testEndpointConnection(testCfg)
                    runOnUiThread {
                        if (res.relayQuota != null) {
                            SenaNativePrefs.saveRelayQuota(this@MainActivity, res.relayQuota)
                            refreshSettingsRows()
                            refreshQuickSummaryStrip()
                        }
                        statusTv.setTextColor(Color.parseColor(if (res.ok) "#059669" else "#DC2626"))
                        statusTv.text = res.message
                    }
                }
            }
        }
        dialog.show()
    }

    private fun showAllRolesManagerDialog(initialMode: AudienceMode = studioAudienceMode) {
        var browsingMode = initialMode
        val scroll = ScrollView(this)
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(10), dp(18), dp(8))
        }
        scroll.addView(container)
        var dialogRef: AlertDialog? = null

        fun populateRows() {
            container.removeAllViews()

            val modeSeg = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                background = surfaceBg("#F3F4F6", cornerDp = 10)
                setPadding(dp(3), dp(3), dp(3), dp(3))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(10) }
            }
            for ((target, label) in listOf(
                AudienceMode.HUMAN to (if (isEn) "👤 Human Roles (8)" else "👤 面向人话术 (8内置)"),
                AudienceMode.AI to (if (isEn) "✦ AI Roles (10)" else "✦ 面向AI专家 (10内置)"),
            )) {
                val active = browsingMode == target
                modeSeg.addView(TextView(this).apply {
                    text = label
                    gravity = Gravity.CENTER
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                    setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
                    setTextColor(Color.parseColor(if (active) "#1677FF" else "#6B7280"))
                    background = surfaceBg(if (active) "#FFFFFF" else "#00000000", cornerDp = 8)
                    setPadding(dp(8), dp(7), dp(8), dp(7))
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                    setOnClickListener {
                        if (browsingMode != target) {
                            SenaHapticEngine.onLightTap(this@MainActivity, this)
                            browsingMode = target
                            populateRows()
                        }
                    }
                })
            }
            container.addView(modeSeg)

            val roles = rolesForMode(browsingMode)
            val activeId = if (browsingMode == AudienceMode.HUMAN) selectedHumanRoleId else selectedRoleId
            val activeShelf = if (browsingMode == AudienceMode.HUMAN) humanRoleShelfState else roleShelfState
            val autoRoleId = if (browsingMode == AudienceMode.HUMAN) "h2h_auto" else "auto"

            for (role in roles) {
                val isSel = activeId == role.id
                val isPin = activeShelf.pinnedIds.contains(role.id)
                val row = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    background = surfaceBg(if (isSel) "#EBF3FF" else "#F5F6F8", cornerDp = 10)
                    setPadding(dp(12), dp(10), dp(10), dp(10))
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
                        studioAudienceMode = browsingMode
                        if (browsingMode == AudienceMode.HUMAN) {
                            selectedHumanRoleId = role.id
                            SenaNativePrefs.setSelectedHumanRole(this@MainActivity, role.id)
                        } else {
                            selectedRoleId = role.id
                            SenaNativePrefs.setSelectedQuickRole(this@MainActivity, role.id)
                        }
                        refreshStudioHeader()
                        refreshThinkingSegments()
                        dialogRef?.dismiss()
                    }
                }
                val cleanName = when (role.id) {
                    "auto" -> if (isEn) "Smart Auto" else "智能匹配"
                    "h2h_auto" -> if (isEn) "Smart Tone" else "智能得体"
                    else -> role.displayShort(isEn).removePrefix("✦ ").removePrefix("👤 ") + (if (role.isCustom) " · 自定义" else "")
                }
                titleCol.addView(TextView(this).apply {
                    text = cleanName
                    setTextColor(Color.parseColor(if (isSel) "#1677FF" else "#111827"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
                    setTypeface(null, Typeface.BOLD)
                })
                titleCol.addView(TextView(this).apply {
                    text = role.displayTitle(isEn)
                    setTextColor(Color.parseColor("#6B7280"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                })
                row.addView(titleCol)

                if (role.isCustom) {
                    row.addView(TextView(this).apply {
                        text = if (isEn) "Edit" else "编辑"
                        setTextColor(Color.parseColor("#4B5563"))
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                        background = surfaceBg("#FFFFFF", cornerDp = 6)
                        setPadding(dp(8), dp(4), dp(8), dp(4))
                        layoutParams = LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.WRAP_CONTENT,
                            ViewGroup.LayoutParams.WRAP_CONTENT
                        ).apply { marginEnd = dp(6) }
                        setOnClickListener {
                            dialogRef?.dismiss()
                            showCustomRoleEditorDialog(role, browsingMode)
                        }
                    })
                }

                if (role.id != autoRoleId) {
                    row.addView(TextView(this).apply {
                        text = if (isPin) (if (isEn) "Pinned" else "已置顶") else (if (isEn) "Pin" else "置顶")
                        setTextColor(Color.parseColor(if (isPin) "#1677FF" else "#6B7280"))
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                        background = surfaceBg("#FFFFFF", cornerDp = 6)
                        setPadding(dp(9), dp(4), dp(9), dp(4))
                        setOnClickListener {
                            SenaHapticEngine.onLightTap(this@MainActivity, this)
                            if (browsingMode == AudienceMode.HUMAN) {
                                humanRoleShelfState = RoleShelfEngine.toggleRolePin(humanRoleShelfState, role.id)
                                SenaNativePrefs.saveHumanRoleShelfState(this@MainActivity, humanRoleShelfState)
                            } else {
                                roleShelfState = RoleShelfEngine.toggleRolePin(roleShelfState, role.id)
                                SenaNativePrefs.saveRoleShelfState(this@MainActivity, roleShelfState)
                            }
                            populateRows()
                        }
                    })
                }
                container.addView(row)
            }
        }
        populateRows()

        dialogRef = AlertDialog.Builder(this)
            .setTitle(if (isEn) "Roles & Communication Tones" else "双模式角色与话术管理")
            .setView(scroll)
            .setPositiveButton(if (isEn) "+ Custom Role" else "+ 新建角色") { _, _ ->
                showCustomRoleEditorDialog(null, browsingMode)
            }
            .setNegativeButton(if (isEn) "Close" else "关闭", null)
            .create()
        dialogRef.show()
    }

    private fun showCustomRoleEditorDialog(editing: RoleOption?, targetMode: AudienceMode = studioAudienceMode) {
        val roleAudience = editing?.audienceMode ?: targetMode
        val wrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(12), dp(20), dp(6))
        }
        val nameInput = EditText(this).apply {
            hint = if (roleAudience == AudienceMode.HUMAN) {
                if (isEn) "Tone Name (e.g. To Landlord)" else "话术名称（如：对房东 / 导师沟通）"
            } else {
                if (isEn) "Role Name" else "专家角色名称（如：硬件结构评审师）"
            }
            setText(editing?.roleTitleZh.orEmpty())
            setSingleLine(true)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            background = surfaceBg("#F5F6F8", cornerDp = 8)
            setPadding(dp(12), dp(9), dp(12), dp(9))
        }
        wrap.addView(nameInput)

        val specInput = EditText(this).apply {
            hint = if (roleAudience == AudienceMode.HUMAN) {
                if (isEn) "Tone & etiquette guideline…" else "语气分寸、礼貌层级与措辞规范…"
            } else {
                if (isEn) "Expert prompt rules…" else "专业准则与输出约束规范…"
            }
            setText(editing?.systemSpecZh.orEmpty())
            minLines = 3
            maxLines = 6
            gravity = Gravity.TOP or Gravity.START
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            background = surfaceBg("#F5F6F8", cornerDp = 8)
            setPadding(dp(12), dp(9), dp(12), dp(9))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }
        wrap.addView(specInput)

        val pickedHex = editing?.accentHex ?: SenaNativePrefs.CUSTOM_ROLE_SWATCHES.first()
        val dialogTitle = if (editing != null) {
            "编辑角色"
        } else if (roleAudience == AudienceMode.HUMAN) {
            "新建「面向人」话术角色"
        } else {
            "新建「面向AI」专家角色"
        }
        val builder = AlertDialog.Builder(this)
            .setTitle(dialogTitle)
            .setView(wrap)
            .setPositiveButton(if (isEn) "Save" else "保存") { _, _ ->
                val rawName = nameInput.text?.toString().orEmpty().trim()
                if (rawName.isEmpty()) return@setPositiveButton
                val built = SenaNativePrefs.buildCustomRoleOption(
                    existingId = editing?.id,
                    nameInput = rawName,
                    specInput = specInput.text?.toString().orEmpty(),
                    accentHexInput = pickedHex,
                    audienceMode = roleAudience,
                )
                val idx = customRoles.indexOfFirst { it.id == built.id }
                if (idx >= 0) customRoles[idx] = built else customRoles.add(built)
                studioAudienceMode = roleAudience
                if (roleAudience == AudienceMode.HUMAN) {
                    selectedHumanRoleId = built.id
                    SenaNativePrefs.setSelectedHumanRole(this, built.id)
                } else {
                    selectedRoleId = built.id
                    SenaNativePrefs.setSelectedQuickRole(this, built.id)
                }
                persistCurrentConfig()
                refreshStudioHeader()
                refreshThinkingSegments()
                refreshSettingsRows()
            }
            .setNegativeButton(if (isEn) "Cancel" else "取消", null)

        if (editing != null) {
            builder.setNeutralButton(if (isEn) "Delete" else "删除") { _, _ ->
                customRoles.removeAll { it.id == editing.id }
                if (roleAudience == AudienceMode.HUMAN && selectedHumanRoleId == editing.id) {
                    selectedHumanRoleId = "h2h_auto"
                    SenaNativePrefs.setSelectedHumanRole(this, "h2h_auto")
                } else if (roleAudience == AudienceMode.AI && selectedRoleId == editing.id) {
                    selectedRoleId = "auto"
                    SenaNativePrefs.setSelectedQuickRole(this, "auto")
                }
                persistCurrentConfig()
                refreshStudioHeader()
                refreshSettingsRows()
            }
        }
        builder.show()
    }

    private fun showHistoryVaultDialog() {
        val scroll = ScrollView(this)
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(10), dp(18), dp(8))
        }
        scroll.addView(container)
        var dialogRef: AlertDialog? = null
        val fmt = SimpleDateFormat("MM-dd HH:mm", Locale.getDefault())

        fun renderEntries(entries: List<PromptHistoryEntry>) {
            container.removeAllViews()
            if (entries.isEmpty()) {
                container.addView(TextView(this).apply {
                    text = "暂无本机记录。"
                    setTextColor(Color.parseColor("#6B7280"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                    setPadding(0, dp(8), 0, dp(12))
                })
                return
            }
            for (item in entries) {
                val card = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    background = surfaceBg(if (item.starred) "#FFFBEB" else "#F5F6F8", cornerDp = 10)
                    setPadding(dp(12), dp(10), dp(12), dp(10))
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
                    setTextColor(Color.parseColor("#6B7280"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                })
                metaRow.addView(TextView(this).apply {
                    text = if (item.starred) "★ 已收藏" else "☆ 收藏"
                    setTextColor(Color.parseColor(if (item.starred) "#D97706" else "#6B7280"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                    setPadding(dp(6), dp(2), dp(6), dp(2))
                    setOnClickListener {
                        val next = PromptHistoryStore.toggleStar(this@MainActivity, item.id)
                        renderEntries(next)
                        refreshRecentHistoryList()
                    }
                })
                card.addView(metaRow)
                card.addView(TextView(this).apply {
                    text = item.optimizedPrompt.replace('\n', ' ').take(110)
                    setTextColor(Color.parseColor("#111827"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    ).apply { topMargin = dp(4) }
                })
                card.addView(TextView(this).apply {
                    text = if (isEn) "Copy" else "复制"
                    setTextColor(Color.parseColor("#1677FF"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                    setTypeface(null, Typeface.BOLD)
                    gravity = Gravity.END
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    ).apply { topMargin = dp(6) }
                    setOnClickListener {
                        copyToClipboard(item.optimizedPrompt)
                        dialogRef?.dismiss()
                    }
                })
                container.addView(card)
            }
        }
        renderEntries(PromptHistoryStore.loadEntries(this))

        dialogRef = AlertDialog.Builder(this)
            .setTitle(if (isEn) "Prompt History" else "本机历史记录")
            .setView(scroll)
            .setNeutralButton(if (isEn) "Clear Unstarred" else "清空未收藏") { _, _ ->
                PromptHistoryStore.clearUnstarred(this)
                refreshRecentHistoryList()
            }
            .setNegativeButton(if (isEn) "Close" else "关闭", null)
            .create()
        dialogRef.show()
    }

    // =========================================================================
    // Core Actions: Optimize, Persist, Speech, Internal Version Check
    // =========================================================================

    private fun triggerWorkbenchOptimize() {
        val raw = draftInput.text?.toString().orEmpty().trim()
        if (raw.isEmpty()) {
            Toast.makeText(this, if (isEn) "Enter draft text first" else "请先输入草稿文字", Toast.LENGTH_SHORT).show()
            return
        }
        val cfg = persistCurrentConfig()
        if (!cfg.isReadyToOptimize) {
            showAiChannelModalDialog()
            return
        }

        val modeForRun = studioAudienceMode
        val roleForRun = if (modeForRun == AudienceMode.HUMAN) selectedHumanRoleId else selectedRoleId
        if (modeForRun == AudienceMode.HUMAN) {
            humanRoleShelfState = SenaNativePrefs.recordRoleUsageIfExplicit(this, roleForRun, AudienceMode.HUMAN)
        } else {
            roleShelfState = SenaNativePrefs.recordRoleUsageIfExplicit(this, roleForRun, AudienceMode.AI)
        }

        activeCancel?.set(true)
        val cancel = AtomicBoolean(false)
        activeCancel = cancel

        latestOptimized = ""
        pendingMissingTokens.clear()
        triageBannerTv.visibility = View.GONE
        fidelityBannerWrap.visibility = View.GONE
        outputCard.visibility = View.VISIBLE
        outputText.text = if (modeForRun == AudienceMode.HUMAN) {
            if (isEn) "Polishing…" else "正在润色…"
        } else {
            if (isEn) "Generating…" else "正在优化…"
        }
        generateBtn.isEnabled = false
        generateBtn.text = if (isEn) "Generating…" else "正在生成…"

        worker.execute {
            val res = PromptCompilerEngine.streamOptimize(
                rawInput = raw,
                selectedRoleId = roleForRun,
                thinkingMode = thinkingMode,
                cfg = cfg,
                cancelFlag = cancel,
                audienceMode = modeForRun,
                autoAppendMissing = false,
                onRoleMatched = {},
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
                generateBtn.text = if (studioAudienceMode == AudienceMode.HUMAN) {
                    if (isEn) "✨ Polish Message" else "✨ 一键得体润色"
                } else {
                    if (isEn) "AI Optimize Prompt" else "AI 优化提示词"
                }

                if (res.relayQuota != null) {
                    SenaNativePrefs.saveRelayQuota(this@MainActivity, res.relayQuota)
                    refreshSettingsRows()
                    refreshQuickSummaryStrip()
                }

                if (res.ok) {
                    latestOptimized = res.optimizedPrompt
                    latestMatchedRoleId = res.matchedRoleId
                    outputText.text = res.optimizedPrompt
                    SenaHapticEngine.onOptimizationSuccess(this@MainActivity, outputCard)

                    if (modeForRun == AudienceMode.AI && res.triageTriggered && (!res.triageIntent.isNullOrBlank() || !res.triageAmbiguities.isNullOrBlank())) {
                        val lines = mutableListOf<String>()
                        if (!res.triageIntent.isNullOrBlank()) lines.add("核心意图：${res.triageIntent}")
                        if (!res.triageAmbiguities.isNullOrBlank()) lines.add("待补充：${res.triageAmbiguities}")
                        triageBannerTv.text = lines.joinToString("\n")
                        triageBannerTv.visibility = View.VISIBLE
                    }

                    if (modeForRun == AudienceMode.AI && res.missingHardTokens.isNotEmpty()) {
                        pendingMissingTokens.clear()
                        pendingMissingTokens.addAll(res.missingHardTokens)
                        fidelityBannerTv.text = "检测到未包含参数：" + res.missingHardTokens.joinToString("、")
                        fidelityBannerWrap.visibility = View.VISIBLE
                    }

                    PromptHistoryStore.recordOptimization(
                        context = this@MainActivity,
                        rawDraft = raw,
                        optimizedPrompt = res.optimizedPrompt,
                        roleId = res.matchedRoleId,
                        roleTitle = res.matchedRoleTitle,
                        sourceChannel = if (modeForRun == AudienceMode.HUMAN) "workbench_human" else "workbench",
                    )
                    refreshRecentHistoryList()
                } else {
                    outputText.text = res.error ?: "Error"
                    if (res.needsEndpointSetup) {
                        showAiChannelModalDialog()
                    }
                }
            }
        }
    }

    private fun persistCurrentConfig(): SyncedConfig {
        val prev = SenaNativePrefs.loadConfig(this)
        val next = prev.copy(
            locale = currentLocale,
            skin = currentSkin,
            providerMode = providerMode,
            triageMode = triageMode,
            defaultThinkingMode = thinkingMode,
            customRoles = customRoles.toList(),
            hapticEnabled = hapticEnabled,
            imeLayout = imeLayout,
            numberRowEnabled = numberRowEnabled,
            idleSuggestEnabled = idleSuggestEnabled,
            keyboardHeightTier = keyboardHeightTier,
            candidateFontLarge = candidateFontLarge,
            oneHandMode = oneHandMode,
            doubleSpacePeriodEnabled = doubleSpacePeriodEnabled,
            spatialErrorCorrectionEnabled = spatialErrorCorrectionEnabled,
            fuzzyPinyinEnabled = fuzzyPinyinEnabled,
            autoAudienceSwitchEnabled = autoAudienceSwitchEnabled,
            defaultAudienceMode = defaultAudienceMode,
        )
        SenaNativePrefs.saveConfig(this, next)
        return next
    }

    private fun launchSystemSpeechInput() {
        try {
            val speechIntent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, if (isEn) "en-US" else "zh-CN")
            }
            speechLauncher.launch(speechIntent)
        } catch (_: Exception) {
            Toast.makeText(this, "未检测到系统语音输入服务", Toast.LENGTH_SHORT).show()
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

        worker.execute {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(apiEndpoint).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 7000
                    readTimeout = 7000
                    setRequestProperty("Accept", "application/vnd.github+json")
                    setRequestProperty("User-Agent", "SenaIME-Mobile/$localName")
                }
                val code = conn.responseCode
                val bodyText = (if (code in 200..299) conn.inputStream else conn.errorStream)
                    ?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() }.orEmpty()

                runOnUiThread {
                    checkingRelease = false
                    if (code in 200..299) {
                        val summary = MobileReleaseParser.parseGitHubTagJson(bodyText, webChannelUrl)
                        if (summary != null && MobileReleaseParser.isNewerRelease(localCode, summary)) {
                            cachedNewerRelease = summary
                            showUpdateAvailableDialog(localName, localCode, summary)
                        } else {
                            Toast.makeText(this@MainActivity, "当前已是最新版本 (v$localName)", Toast.LENGTH_SHORT).show()
                        }
                    } else {
                        Toast.makeText(
                            this@MainActivity,
                            if (isEn) "Internal Beta v$localName" else "内部测试版 v$localName",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                }
            } catch (_: Exception) {
                runOnUiThread {
                    checkingRelease = false
                    Toast.makeText(
                        this@MainActivity,
                        if (isEn) "Internal Beta v$localName" else "内部测试版 v$localName",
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
            .setTitle("发现新版本 ${summary.tagName}")
            .setMessage("当前：v$localName (Build $localCode)\n最新：v${summary.versionName} (Build ${summary.versionCode})")
            .setPositiveButton("下载更新") { _, _ ->
                runCatching {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(summary.targetBrowserUrl)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }
            }
            .setNegativeButton("稍后", null)
            .show()
    }

    private fun copyToClipboard(text: String) {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        cm?.setPrimaryClip(ClipData.newPlainText("Sena Optimized Prompt", text))
        Toast.makeText(this, if (isEn) "Copied" else "已复制", Toast.LENGTH_SHORT).show()
    }

    // =========================================================================
    // Sogou Minimalist Component Builders (Large-Font & Multi-Line Safe)
    // =========================================================================

    private fun surfaceBg(fillHex: String, cornerDp: Int): GradientDrawable =
        GradientDrawable().apply {
            setColor(Color.parseColor(fillHex))
            cornerRadius = dp(cornerDp).toFloat()
        }

    private fun makeHairline(hex: String, topMarginDp: Int = 0, bottomMarginDp: Int = 0): View =
        View(this).apply {
            setBackgroundColor(Color.parseColor(hex))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1).apply {
                if (topMarginDp > 0) topMargin = dp(topMarginDp)
                if (bottomMarginDp > 0) bottomMargin = dp(bottomMarginDp)
            }
        }

    private fun makeIndentedDivider(): View =
        View(this).apply {
            setBackgroundColor(Color.parseColor("#F0F1F5"))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1).apply {
                marginStart = dp(16)
            }
        }

    private fun makeSectionHeader(title: String): TextView =
        TextView(this).apply {
            text = title
            setTextColor(Color.parseColor("#6B7280"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = dp(18)
                bottomMargin = dp(8)
                marginStart = dp(4)
            }
        }

    private fun makeGroupedCard(): LinearLayout =
        LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = surfaceBg("#FFFFFF", cornerDp = 14)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }

    private fun makeStyledSwitch(): Switch {
        val states = arrayOf(
            intArrayOf(android.R.attr.state_checked),
            intArrayOf(-android.R.attr.state_checked),
        )
        val thumbColors = intArrayOf(
            Color.WHITE,
            Color.WHITE,
        )
        val trackColors = intArrayOf(
            Color.parseColor("#1677FF"),
            Color.parseColor("#D1D5DB"),
        )
        return Switch(this).apply {
            thumbTintList = ColorStateList(states, thumbColors)
            trackTintList = ColorStateList(states, trackColors)
        }
    }

    private fun makeSwitchSettingRow(
        title: String,
        switchView: Switch,
        onToggle: (Boolean) -> Unit,
    ): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(52)
            setPadding(dp(16), dp(13), dp(14), dp(13))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            addView(TextView(this@MainActivity).apply {
                text = title
                setTextColor(Color.parseColor("#111827"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                maxLines = 2
                ellipsize = TextUtils.TruncateAt.END
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = dp(12)
                }
            })
            switchView.setOnClickListener {
                onToggle(switchView.isChecked)
            }
            addView(switchView)
            setOnClickListener {
                switchView.isChecked = !switchView.isChecked
                onToggle(switchView.isChecked)
            }
        }
    }

    private fun makeChevronSettingRow(
        title: String,
        valueTv: TextView,
        onTap: () -> Unit,
    ): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(52)
            setPadding(dp(16), dp(13), dp(16), dp(13))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            addView(TextView(this@MainActivity).apply {
                text = title
                setTextColor(Color.parseColor("#111827"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                maxLines = 2
                ellipsize = TextUtils.TruncateAt.END
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = dp(10)
                }
            })
            valueTv.apply {
                setTextColor(Color.parseColor("#6B7280"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
                maxLines = 1
                maxWidth = dp(152)
                ellipsize = TextUtils.TruncateAt.END
            }
            addView(valueTv)
            addView(TextView(this@MainActivity).apply {
                text = "›"
                setTextColor(Color.parseColor("#9CA3AF"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { marginStart = dp(6) }
            })
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                onTap()
            }
        }
    }

    private fun makeQuietTextLink(label: String, onTap: () -> Unit): TextView =
        TextView(this).apply {
            text = label
            setTextColor(Color.parseColor("#4B5563"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setPadding(dp(8), dp(5), dp(8), dp(5))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(4) }
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                onTap()
            }
        }

    override fun onDestroy() {
        activeCancel?.set(true)
        worker.shutdownNow()
        super.onDestroy()
    }
}
