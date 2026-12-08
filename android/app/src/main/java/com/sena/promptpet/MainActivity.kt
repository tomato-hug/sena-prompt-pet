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
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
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
 * Sogou-Inspired Minimalist Sena Input Method App (`MainActivity`).
 *
 * Clean 3-Tab Architecture (`键盘` · `帮写` · `设置`):
 * 1. `键盘` (Home): Progressive 1-step activation banner, visual 9-Key vs 26-Key layout cards,
 *    Shuangpin selector, and minimalist 5-skin companion preview.
 * 2. `帮写` (AI Studio): Clean role & Direct/Deep selector, spacious draft card, 1-tap AI prompt
 *    optimization, and recent local history list.
 * 3. `设置` (Settings): Standard grouped white cells with clean switches and modal AI channel dialog.
 */
class MainActivity : AppCompatActivity() {

    private val worker = Executors.newSingleThreadExecutor()
    private var activeCancel: AtomicBoolean? = null

    private var activeTabIndex: Int = 0
    private var currentLocale: String = "zh-CN"
    private var selectedRoleId: String = "auto"
    private var thinkingMode: String = "direct"
    private var triageMode: String = "auto"
    private var providerMode: String = "official_relay"
    private var currentSkin: String = "classic"
    private var hapticEnabled: Boolean = true
    private var imeLayout: String = ImeKeyboardLayout.QWERTY_PINYIN.wireValue
    private var numberRowEnabled: Boolean = false
    private var idleSuggestEnabled: Boolean = true

    private var customRoles: MutableList<RoleOption> = mutableListOf()
    private var roleShelfState: RoleShelfState = RoleShelfState()

    private var checkingRelease: Boolean = false
    private var cachedNewerRelease: MobileReleaseSummary? = null

    private var latestOptimized: String = ""
    private var latestMatchedRoleId: String = "general_structurer"
    private var pendingMissingTokens: MutableList<String> = mutableListOf()

    // Top bar & tab navigation views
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
    private lateinit var avatarView: PeekingSenaView
    private lateinit var activeSkinNameTv: TextView
    private val skinChipViews = mutableMapOf<String, TextView>()

    // Tab 1 (`帮写`) views
    private lateinit var studioRoleTriggerTv: TextView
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
    private lateinit var idleSuggestSwitch: Switch
    private lateinit var triageValueTv: TextView
    private lateinit var aiChannelValueTv: TextView
    private lateinit var roleCountValueTv: TextView
    private lateinit var languageValueTv: TextView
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
    }

    private fun allCurrentRoles(): List<RoleOption> =
        SenaNativePrefs.BUILTIN_ROLES + customRoles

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
    // Root Minimalist 3-Tab Shell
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

        // 1. Minimalist Pure White Top Bar (50dp)
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.WHITE)
            setPadding(dp(18), 0, dp(16), 0)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(50))
        }
        topTitleTv = TextView(this).apply {
            setTextColor(Color.parseColor("#111827"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17.5f)
            setTypeface(null, Typeface.BOLD)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        topBar.addView(topTitleTv)

        topImeStatusBadge = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(10), dp(4), dp(10), dp(4))
            setOnClickListener {
                SenaHapticEngine.onLightTap(this@MainActivity, this)
                handleQuickImeStatusTap()
            }
        }
        topBar.addView(topImeStatusBadge)
        root.addView(topBar)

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

        // 3. Sogou Minimalist Bottom 3-Tab Bar (54dp)
        val bottomNav = LinearLayout(this).apply {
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
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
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
            bottomNav.addView(tabCell)
        }
        root.addView(bottomNav)

        setContentView(root)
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
    // Tab 0: `键盘` (Sogou Minimalist Home)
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

        // 2. Visual Keyboard Layout Section (9-Key T9 vs 26-Key QWERTY + Shuangpin)
        page.addView(makeSectionHeader(if (isEn) "Keyboard Layout" else "默认键盘布局"))

        val layoutCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = surfaceBg("#FFFFFF", cornerDp = 14)
            setPadding(dp(14), dp(14), dp(14), dp(12))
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

        val schemeRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        schemeRow.addView(TextView(this).apply {
            text = if (isEn) "More" else "其他方案"
            setTextColor(Color.parseColor("#6B7280"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })

        extraSchemePills.clear()
        val extraLayouts = listOf(
            ImeKeyboardLayout.SHUANGPIN_XIAOHE to (if (isEn) "Xiaohe" else "小鹤双拼"),
            ImeKeyboardLayout.SHUANGPIN_ZIRANMA to (if (isEn) "Ziranma" else "自然码"),
            ImeKeyboardLayout.ENGLISH_QWERTY to (if (isEn) "English" else "默认英文"),
        )
        extraLayouts.forEachIndexed { idx, (lay, lbl) ->
            val pill = TextView(this).apply {
                text = lbl
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                setPadding(dp(10), dp(5), dp(10), dp(5))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply {
                    if (idx < extraLayouts.lastIndex) marginEnd = dp(6)
                }
                setOnClickListener {
                    SenaHapticEngine.onLightTap(this@MainActivity, this)
                    imeLayout = lay.wireValue
                    SenaNativePrefs.updateImeLayout(this@MainActivity, lay)
                    refreshLayoutCards()
                }
            }
            extraSchemePills[lay.wireValue] = pill
            schemeRow.addView(pill)
        }
        layoutCard.addView(schemeRow)
        page.addView(layoutCard)

        // 3. Minimalist Sena Companion Skin Section
        page.addView(makeSectionHeader(if (isEn) "Wall-Cling Companion" else "伴写皮肤"))

        val skinCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = surfaceBg("#FFFFFF", cornerDp = 14)
            setPadding(dp(14), dp(12), dp(14), dp(14))
        }
        val skinTop = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val avatarBox = FrameLayout(this).apply {
            background = surfaceBg("#F5F6F8", cornerDp = 10)
            layoutParams = LinearLayout.LayoutParams(dp(50), dp(46))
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
        avatarBox.addView(avatarView)
        skinTop.addView(avatarBox)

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
                "Perched quietly on keyboard top bar · Zero floating window"
            } else {
                "仅在键盘顶栏轻量趴墙伴写，无悬浮窗打扰"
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

        val skinScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(12) }
        }
        val skinRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        skinChipViews.clear()
        for (skin in SenaNativePrefs.SKINS_CATALOG) {
            val chip = TextView(this).apply {
                text = if (isEn) skin.nameEn else skin.nameZh
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                setPadding(dp(12), dp(6), dp(12), dp(6))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(8) }
                setOnClickListener {
                    SenaHapticEngine.onLightTap(this@MainActivity, this)
                    currentSkin = skin.id
                    avatarView.loadSkinSprite(skin.id)
                    persistCurrentConfig()
                    refreshSkinSection()
                }
            }
            skinChipViews[skin.id] = chip
            skinRow.addView(chip)
        }
        skinScroll.addView(skinRow)
        skinCard.addView(skinScroll)
        page.addView(skinCard)

        scroll.addView(page)
        return scroll
    }

    /**
     * Draws a crisp Sogou-style mini keycap preview card for 9-Key T9 vs 26-Key QWERTY.
     */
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

            // Mini keyboard chassis preview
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

        // Top Bar: Role Modal Trigger + 2-Segment Direct/Deep Toggle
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
                showAllRolesManagerDialog()
            }
        }
        headRow.addView(studioRoleTriggerTv)

        val segWrap = LinearLayout(this).apply {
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
        segWrap.addView(directSegTv)
        segWrap.addView(deepSegTv)
        headRow.addView(segWrap)
        studioCard.addView(headRow)

        // Spacious Borderless Input Area
        draftInput = EditText(this).apply {
            hint = if (isEn) {
                "Enter a rough idea to structure into an expert prompt…"
            } else {
                "输入零散想法，一键重构为结构化专业提示词…"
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

        // Minimalist Quiet Action Links (`粘贴` · `语音` · `清空`)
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
            text = if (isEn) "AI Optimize Prompt" else "AI 优化提示词"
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

        // Output Result Card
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
            text = if (isEn) "Optimized Result" else "优化结果"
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
                startActivity(Intent.createChooser(send, if (isEn) "Share" else "分享提示词"))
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

        // Recent History Section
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
    // Tab 2: `设置` (Sogou Minimalist Grouped White Cells)
    // =========================================================================

    private fun buildSettingsTab(): View {
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            isVerticalScrollBarEnabled = false
        }
        val page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(10), dp(16), dp(28))
        }

        // Group 1: 输入设置
        page.addView(makeSectionHeader(if (isEn) "Typing & Companion" else "输入设置"))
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

        idleSuggestSwitch = makeStyledSwitch()
        typingGroup.addView(
            makeSwitchSettingRow(
                title = if (isEn) "10s Idle Rewrite Prompt" else "停笔 10 秒伴写提示",
                switchView = idleSuggestSwitch
            ) { checked ->
                idleSuggestEnabled = checked
                persistCurrentConfig()
            }
        )
        typingGroup.addView(makeIndentedDivider())

        triageValueTv = TextView(this)
        typingGroup.addView(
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
        page.addView(typingGroup)

        // Group 2: AI 与角色
        page.addView(makeSectionHeader(if (isEn) "AI & Roles" else "AI 与角色"))
        val aiGroup = makeGroupedCard()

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
                title = if (isEn) "Expert Roles & Custom" else "专家角色与自定义",
                valueTv = roleCountValueTv
            ) {
                showAllRolesManagerDialog()
            }
        )
        aiGroup.addView(makeIndentedDivider())

        aiGroup.addView(
            makeChevronSettingRow(
                title = if (isEn) "Prompt History" else "本机历史记录",
                valueTv = TextView(this).apply { text = if (isEn) "View" else "查看" }
            ) {
                showHistoryVaultDialog()
            }
        )
        page.addView(aiGroup)

        // Group 3: 关于
        page.addView(makeSectionHeader(if (isEn) "General" else "通用与关于"))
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
            !isImeSelectedAsDefault() -> {
                val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
                imm?.showInputMethodPicker()
            }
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
                    "Offline Pinyin & English dictionary · Zero network access during typing"
                } else {
                    "纯本地拼音与英文词库，日常打字零联网，仅点击 AI 帮写时加密请求"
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

            // Clean single-line test typing field right inside the Home card
            activationHost.addView(EditText(this).apply {
                hint = if (isEn) "Tap here to test typing…" else "点此唤起键盘试打字…"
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
            pill.background = surfaceBg(if (active) "#EBF3FF" else "#F3F4F6", cornerDp = 999)
        }
    }

    private fun refreshSkinSection() {
        if (!this::avatarView.isInitialized) return
        avatarView.loadSkinSprite(currentSkin)
        val meta = SenaNativePrefs.SKINS_CATALOG.find { it.id == currentSkin }
        activeSkinNameTv.text = meta?.let { if (isEn) it.nameEn else it.nameZh } ?: currentSkin
        for ((id, tv) in skinChipViews) {
            val active = id == currentSkin
            tv.setTextColor(Color.parseColor(if (active) "#1677FF" else "#4B5563"))
            tv.setTypeface(null, if (active) Typeface.BOLD else Typeface.NORMAL)
            tv.background = surfaceBg(if (active) "#EBF3FF" else "#F3F4F6", cornerDp = 999)
        }
    }

    private fun refreshStudioHeader() {
        if (!this::studioRoleTriggerTv.isInitialized) return
        val role = allCurrentRoles().find { it.id == selectedRoleId }
        val roleName = if (selectedRoleId == "auto" || role == null) {
            if (isEn) "Smart Auto" else "智能匹配"
        } else {
            role.displayShort(isEn).removePrefix("✦ ")
        }
        studioRoleTriggerTv.text = if (isEn) "Role: $roleName ▾" else "角色：$roleName ▾"
    }

    private fun refreshThinkingSegments() {
        if (!this::directSegTv.isInitialized) return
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
                    "Prompts optimized via keyboard or studio appear here locally."
                } else {
                    "在键盘或此处优化过的提示词会自动保存在本机"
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
        idleSuggestSwitch.isChecked = idleSuggestEnabled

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
            if (isEn) "10 Built-in" else "10 个内置"
        } else {
            if (isEn) "10 + ${customRoles.size} Custom" else "10 内置 + ${customRoles.size} 自定义"
        }

        languageValueTv.text = if (isEn) "English" else "简体中文"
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
                        }
                        statusTv.setTextColor(Color.parseColor(if (res.ok) "#059669" else "#DC2626"))
                        statusTv.text = res.message
                    }
                }
            }
        }
        dialog.show()
    }

    private fun showAllRolesManagerDialog() {
        val scroll = ScrollView(this)
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(10), dp(18), dp(8))
        }
        scroll.addView(container)
        var dialogRef: AlertDialog? = null

        fun populateRows() {
            container.removeAllViews()
            for (role in allCurrentRoles()) {
                val isSel = selectedRoleId == role.id
                val isPin = roleShelfState.pinnedIds.contains(role.id)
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
                        selectedRoleId = role.id
                        SenaNativePrefs.setSelectedQuickRole(this@MainActivity, role.id)
                        refreshStudioHeader()
                        dialogRef?.dismiss()
                    }
                }
                val cleanName = if (role.id == "auto") {
                    if (isEn) "Smart Auto" else "智能匹配"
                } else {
                    role.displayShort(isEn).removePrefix("✦ ") + (if (role.isCustom) " · 自定义" else "")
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
                            showCustomRoleEditorDialog(role)
                        }
                    })
                }

                if (role.id != "auto") {
                    row.addView(TextView(this).apply {
                        text = if (isPin) (if (isEn) "Pinned" else "已置顶") else (if (isEn) "Pin" else "置顶")
                        setTextColor(Color.parseColor(if (isPin) "#1677FF" else "#6B7280"))
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                        background = surfaceBg("#FFFFFF", cornerDp = 6)
                        setPadding(dp(9), dp(4), dp(9), dp(4))
                        setOnClickListener {
                            SenaHapticEngine.onLightTap(this@MainActivity, this)
                            roleShelfState = RoleShelfEngine.toggleRolePin(roleShelfState, role.id)
                            SenaNativePrefs.saveRoleShelfState(this@MainActivity, roleShelfState)
                            populateRows()
                        }
                    })
                }
                container.addView(row)
            }
        }
        populateRows()

        dialogRef = AlertDialog.Builder(this)
            .setTitle(if (isEn) "Expert Roles" else "专家角色管理")
            .setView(scroll)
            .setPositiveButton(if (isEn) "+ Custom Role" else "+ 新建角色") { _, _ ->
                showCustomRoleEditorDialog(null)
            }
            .setNegativeButton(if (isEn) "Close" else "关闭", null)
            .create()
        dialogRef.show()
    }

    private fun showCustomRoleEditorDialog(editing: RoleOption?) {
        val wrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(12), dp(20), dp(6))
        }
        val nameInput = EditText(this).apply {
            hint = if (isEn) "Role Name" else "角色名称（如：硬件结构评审师）"
            setText(editing?.roleTitleZh.orEmpty())
            setSingleLine(true)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            background = surfaceBg("#F5F6F8", cornerDp = 8)
            setPadding(dp(12), dp(9), dp(12), dp(9))
        }
        wrap.addView(nameInput)

        val specInput = EditText(this).apply {
            hint = if (isEn) "Expert prompt rules…" else "专业准则与输出约束规范…"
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
        val builder = AlertDialog.Builder(this)
            .setTitle(if (editing != null) "编辑角色" else "新建自定义角色")
            .setView(wrap)
            .setPositiveButton(if (isEn) "Save" else "保存") { _, _ ->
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
                refreshStudioHeader()
                refreshSettingsRows()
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

        roleShelfState = SenaNativePrefs.recordRoleUsageIfExplicit(this, selectedRoleId)
        activeCancel?.set(true)
        val cancel = AtomicBoolean(false)
        activeCancel = cancel

        latestOptimized = ""
        pendingMissingTokens.clear()
        triageBannerTv.visibility = View.GONE
        fidelityBannerWrap.visibility = View.GONE
        outputCard.visibility = View.VISIBLE
        outputText.text = if (isEn) "Generating…" else "正在优化…"
        generateBtn.isEnabled = false
        generateBtn.text = if (isEn) "Generating…" else "正在生成…"

        worker.execute {
            val res = PromptCompilerEngine.streamOptimize(
                rawInput = raw,
                selectedRoleId = selectedRoleId,
                thinkingMode = thinkingMode,
                cfg = cfg,
                cancelFlag = cancel,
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
                generateBtn.text = if (isEn) "AI Optimize Prompt" else "AI 优化提示词"

                if (res.relayQuota != null) {
                    SenaNativePrefs.saveRelayQuota(this@MainActivity, res.relayQuota)
                    refreshSettingsRows()
                }

                if (res.ok) {
                    latestOptimized = res.optimizedPrompt
                    latestMatchedRoleId = res.matchedRoleId
                    outputText.text = res.optimizedPrompt
                    SenaHapticEngine.onOptimizationSuccess(this@MainActivity, outputCard)

                    if (res.triageTriggered && (!res.triageIntent.isNullOrBlank() || !res.triageAmbiguities.isNullOrBlank())) {
                        val lines = mutableListOf<String>()
                        if (!res.triageIntent.isNullOrBlank()) lines.add("核心意图：${res.triageIntent}")
                        if (!res.triageAmbiguities.isNullOrBlank()) lines.add("待补充：${res.triageAmbiguities}")
                        triageBannerTv.text = lines.joinToString("\n")
                        triageBannerTv.visibility = View.VISIBLE
                    }

                    if (res.missingHardTokens.isNotEmpty()) {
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
                        sourceChannel = "workbench",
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
    // Sogou Minimalist Component Builders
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
            setPadding(dp(16), 0, dp(14), 0)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52))
            addView(TextView(this@MainActivity).apply {
                text = title
                setTextColor(Color.parseColor("#111827"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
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
            setPadding(dp(16), 0, dp(16), 0)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52))
            addView(TextView(this@MainActivity).apply {
                text = title
                setTextColor(Color.parseColor("#111827"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            })
            valueTv.apply {
                setTextColor(Color.parseColor("#6B7280"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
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
