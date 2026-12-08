package com.sena.promptpet.core

import android.content.Context
import android.os.Build
import android.os.UserManager
import com.sena.promptpet.BuildConfig
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

data class RoleOption(
    val id: String,
    val shortNameZh: String,
    val shortNameEn: String,
    val roleTitleZh: String,
    val roleTitleEn: String,
    val systemSpecZh: String,
    val accentColor: Int,
    val accentHex: String = "#1677FF",
    val isCustom: Boolean = false,
    val audienceMode: AudienceMode = AudienceMode.AI,
) {
    fun displayShort(isEn: Boolean): String = if (isEn) shortNameEn else shortNameZh
    fun displayTitle(isEn: Boolean): String = if (isEn) roleTitleEn else roleTitleZh
}

data class SkinMeta(
    val id: String,
    val nameZh: String,
    val nameEn: String,
)

enum class ImeKeyboardLayout(
    val wireValue: String,
    val labelZh: String,
    val labelEn: String,
    val badgeZh: String,
    val badgeEn: String,
) {
    QWERTY_PINYIN("qwerty_pinyin", "26键全拼", "26-Key Pinyin", "拼", "拼"),
    T9_PINYIN("t9_pinyin", "九宫格拼音", "9-Key T9 Pinyin", "九键", "T9"),
    SHUANGPIN_XIAOHE("shuangpin_xiaohe", "小鹤双拼", "Xiaohe Shuangpin", "鹤双", "XH"),
    SHUANGPIN_ZIRANMA("shuangpin_ziranma", "自然码双拼", "Ziranma Shuangpin", "自双", "ZR"),
    ENGLISH_QWERTY("english_qwerty", "智能英文", "English QWERTY", "EN", "EN");

    fun displayLabel(isEn: Boolean): String = if (isEn) labelEn else labelZh
    fun displayBadge(isEn: Boolean): String = if (isEn) badgeEn else badgeZh

    companion object {
        fun fromWire(raw: String?): ImeKeyboardLayout {
            val clean = raw?.trim()?.lowercase().orEmpty()
            return entries.find { it.wireValue == clean } ?: QWERTY_PINYIN
        }

        fun nextChineseOrEnglishToggle(current: ImeKeyboardLayout, lastChinese: ImeKeyboardLayout): ImeKeyboardLayout {
            return if (current == ENGLISH_QWERTY) {
                if (lastChinese == ENGLISH_QWERTY) QWERTY_PINYIN else lastChinese
            } else {
                ENGLISH_QWERTY
            }
        }
    }
}

data class RelayQuotaState(
    val monthlyLimit: Int = 100,
    val monthlyUsed: Int = 0,
    val monthlyRemaining: Int = 100,
    val dailyLimit: Int = 25,
    val dailyRemaining: Int = 25,
    val resetAtIso: String = "",
    val providerUsed: String = "",
    val circuitOpen: Boolean = false,
    val updatedAtMs: Long = 0L,
)

data class SyncedConfig(
    val locale: String = "zh-CN",
    val skin: String = "classic",
    val providerMode: String = "official_relay",
    val officialRelayUrl: String = "",
    val installClientId: String = SenaNativePrefs.generateInstallClientId(),
    val apiBaseUrl: String = "https://api.deepseek.com",
    val modelName: String = "deepseek-chat",
    val apiKey: String = "",
    val triageMode: String = "auto",
    val defaultThinkingMode: String = "direct",
    val customRoles: List<RoleOption> = emptyList(),
    val hapticEnabled: Boolean = true,
    val imeLayout: String = ImeKeyboardLayout.QWERTY_PINYIN.wireValue,
    val lastChineseLayout: String = ImeKeyboardLayout.QWERTY_PINYIN.wireValue,
    val numberRowEnabled: Boolean = false,
    val idleSuggestEnabled: Boolean = true,
    val keyboardHeightTier: String = "standard",
    val candidateFontLarge: Boolean = false,
    val oneHandMode: String = "off",
    val doubleSpacePeriodEnabled: Boolean = true,
    val autoAudienceSwitchEnabled: Boolean = true,
    val defaultAudienceMode: String = AudienceMode.HUMAN.wireValue,
    val spatialErrorCorrectionEnabled: Boolean = true,
    val fuzzyPinyinEnabled: Boolean = false,
) {
    val isEn: Boolean get() = locale == "en"

    fun heightScaleFactor(): Float = when (keyboardHeightTier) {
        "compact" -> 0.92f
        "tall" -> 1.10f
        else -> 1.0f
    }

    fun effectiveRelayUrl(): String =
        officialRelayUrl.trim()
            .ifEmpty { BuildConfig.OFFICIAL_RELAY_URL.trim() }
            .ifEmpty { SenaNativePrefs.DEFAULT_OFFICIAL_RELAY_URL }

    val isOfficialRelayMode: Boolean
        get() = providerMode == "official_relay"

    val isReadyToOptimize: Boolean
        get() = if (isOfficialRelayMode) {
            effectiveRelayUrl().isNotEmpty()
        } else {
            apiKey.isNotBlank() || apiBaseUrl.contains("localhost") || apiBaseUrl.contains("127.0.0.1")
        }
}

object SenaNativePrefs {
    const val DEFAULT_OFFICIAL_RELAY_URL = "https://relay.douqu.online/v1"
    private const val PREF_FILE = "sena_mobile_native_prefs_v1"
    private const val KEY_SYNCED_JSON = "synced_config_json"
    private const val KEY_SELECTED_QUICK_ROLE = "selected_quick_role"
    private const val KEY_SELECTED_HUMAN_ROLE = "selected_human_quick_role"
    private const val KEY_ROLE_SHELF_JSON = "role_shelf_v1_json"
    private const val KEY_HUMAN_ROLE_SHELF_JSON = "human_role_shelf_v1_json"
    private const val KEY_PER_APP_AUDIENCE_JSON = "per_app_audience_v1_json"
    private const val KEY_RELAY_QUOTA_JSON = "relay_quota_v1_json"
    private const val KEY_DE_MIGRATED = "de_migrated_v2"

    private val DEVICE_ID_REGEX = Regex("^[a-zA-Z0-9_-]{16,128}$")

    val SKINS_CATALOG: List<SkinMeta> = listOf(
        SkinMeta("classic", "星月学院", "Classic"),
        SkinMeta("qingci", "青瓷云鹤", "Celadon"),
        SkinMeta("jinli", "锦鲤灯会", "Koi"),
        SkinMeta("shanhai", "山海星图", "Shanhai"),
        SkinMeta("patissier", "草莓甜心", "Patissier"),
    )

    val CUSTOM_ROLE_SWATCHES: List<String> = listOf(
        "#1677FF",
        "#7C3AED",
        "#D97706",
        "#059669",
        "#E11D48",
        "#4F46E5",
    )

    /**
     * Built-in Human-to-Human (H2H) Communication Polisher Roles (8 core scenarios).
     * Strictly emit natural, single-message plain text ready to send in WeChat/Feishu/DingTalk.
     */
    val BUILTIN_HUMAN_ROLES: List<RoleOption> = listOf(
        RoleOption(
            id = "h2h_auto",
            shortNameZh = "智能得体",
            shortNameEn = "Smart Tone",
            roleTitleZh = "智能语境得体润色",
            roleTitleEn = "Context-Aware Natural Polish",
            systemSpecZh = "自动识别请假、催办、致谢、汇报或日常沟通语境，做最小幅度的去生硬与顺畅化润色，保留说话人自然真实的口吻，得体有分寸。",
            accentColor = 0xFF0D9488.toInt(),
            accentHex = "#0D9488",
            audienceMode = AudienceMode.HUMAN,
        ),
        RoleOption(
            id = "h2h_leader",
            shortNameZh = "向上汇报",
            shortNameEn = "To Leader",
            roleTitleZh = "对领导 / 高管汇报话术",
            roleTitleEn = "Executive & Manager Update",
            systemSpecZh = "结论先行（BLUF）+ 明确进展/时间节点 + 风险与备选动作。去除过程抱怨与推诿口水话，敬语克制专业不卑微，信息密度高。",
            accentColor = 0xFF1565D8.toInt(),
            accentHex = "#1565D8",
            audienceMode = AudienceMode.HUMAN,
        ),
        RoleOption(
            id = "h2h_colleague",
            shortNameZh = "平级协作",
            shortNameEn = "To Peer",
            roleTitleZh = "对同事 / 跨部门协作催办",
            roleTitleEn = "Peer Collaboration & Follow-Up",
            systemSpecZh = "去指责化与去反问质问感，对齐共同交付目标，清晰点出当前卡点与期望同步时间，保持平等尊重、友好松弛的合作感。",
            accentColor = 0xFF059669.toInt(),
            accentHex = "#059669",
            audienceMode = AudienceMode.HUMAN,
        ),
        RoleOption(
            id = "h2h_partner",
            shortNameZh = "伴侣家人",
            shortNameEn = "Family/Love",
            roleTitleZh = "亲密伴侣 / 家人温和沟通",
            roleTitleEn = "Warm Partner & Family Tone",
            systemSpecZh = "卸下职场公事公办的冷硬防备，用温暖、在乎对方感受、共情柔和的家常语气表达诉求或化解小摩擦，杜绝说教与阴阳怪气。",
            accentColor = 0xFFE11D48.toInt(),
            accentHex = "#E11D48",
            audienceMode = AudienceMode.HUMAN,
        ),
        RoleOption(
            id = "h2h_client",
            shortNameZh = "客户商务",
            shortNameEn = "To Client",
            roleTitleZh = "对外客户 / 甲方商务沟通",
            roleTitleEn = "Client & Business Etiquette",
            systemSpecZh = "高礼貌层级与专业稳重边界：先共情确认对方诉求，再客观说明范围或排期约束，最后给出明确可执行的推进时间或替代方案。",
            accentColor = 0xFF7C3AED.toInt(),
            accentHex = "#7C3AED",
            audienceMode = AudienceMode.HUMAN,
        ),
        RoleOption(
            id = "h2h_decline",
            shortNameZh = "高情商婉拒",
            shortNameEn = "Polite No",
            roleTitleZh = "高情商温和坚定婉拒",
            roleTitleEn = "Graceful & Firm Decline",
            systemSpecZh = "态度温和体面但边界清晰封死：不编造易穿帮的虚假借口，用客观排期或职责边界明确谢绝甩锅、加塞或不便答应的请求，不留拉扯空间。",
            accentColor = 0xFFD97706.toInt(),
            accentHex = "#D97706",
            audienceMode = AudienceMode.HUMAN,
        ),
        RoleOption(
            id = "h2h_concise",
            shortNameZh = "去情绪极简",
            shortNameEn = "De-escalate",
            roleTitleZh = "剥离情绪吐槽转客观极简",
            roleTitleEn = "De-emotionalized Concise Facts",
            systemSpecZh = "100% 剥离情绪宣泄、抱怨与攻击性修饰词，仅提炼核心客观事实、当前阻塞点与明确诉求，字数精炼克制。",
            accentColor = 0xFF4F46E5.toInt(),
            accentHex = "#4F46E5",
            audienceMode = AudienceMode.HUMAN,
        ),
        RoleOption(
            id = "h2h_social",
            shortNameZh = "社群朋友圈",
            shortNameEn = "Social Post",
            roleTitleZh = "朋友圈 / 社群自然发言润色",
            roleTitleEn = "Moments & Group Chat Polish",
            systemSpecZh = "有活人感与生活呼吸感，自然真诚不端着，严禁微商感口号、油腻排比或空洞 AI 鸡汤。",
            accentColor = 0xFFEA580C.toInt(),
            accentHex = "#EA580C",
            audienceMode = AudienceMode.HUMAN,
        ),
    )

    val BUILTIN_ROLES: List<RoleOption> = listOf(
        RoleOption(
            id = "auto",
            shortNameZh = "✦ 智能",
            shortNameEn = "✦ Auto",
            roleTitleZh = "智能匹配最佳专家",
            roleTitleEn = "Smart Auto Match",
            systemSpecZh = "",
            accentColor = 0xFF1677FF.toInt(),
            accentHex = "#1677FF",
            audienceMode = AudienceMode.AI,
        ),
        RoleOption(
            id = "software_architect",
            shortNameZh = "架构编程",
            shortNameEn = "Architect",
            roleTitleZh = "首席软件架构师与全栈工程专家",
            roleTitleEn = "Principal Software Architect",
            systemSpecZh = "赋予目标 AI 15 年以上大型分布式系统与生产级工程经验。明确模块化边界、类型安全、并发与边界异常处理、性能复杂度及可直接运行的工业级实现，严禁玩具伪代码。",
            accentColor = 0xFF0284C7.toInt(),
            accentHex = "#0284C7",
            audienceMode = AudienceMode.AI,
        ),
        RoleOption(
            id = "image_generator",
            shortNameZh = "AI 生图",
            shortNameEn = "AI Image",
            roleTitleZh = "资深 AI 绘图提示词架构师与商业摄影指导",
            roleTitleEn = "AI Image Prompt Director",
            systemSpecZh = "零二次编辑直投生图模式（严禁回答提问、严禁输出标题或 Prompt (EN): / Negative Prompt:）：仅按用户原始语种输出唯一一段高密度画面提示词，仅原样保留用户已写的 --ar / --v / --s 参数。",
            accentColor = 0xFFD97706.toInt(),
            accentHex = "#D97706",
            audienceMode = AudienceMode.AI,
        ),
        RoleOption(
            id = "video_generator",
            shortNameZh = "AI 生视频",
            shortNameEn = "AI Video",
            roleTitleZh = "首席 AI 视频生成导演与动态运镜提示词专家",
            roleTitleEn = "AI Video Cinematography Director",
            systemSpecZh = "零二次编辑直投生视频模式（严禁回答提问、严禁输出标题或 Prompt (EN): / Negative Prompt:）：仅按用户原始语种输出唯一一段连贯时空运镜提示词，仅原样保留用户已写的画幅帧率时长参数。",
            accentColor = 0xFF0D9488.toInt(),
            accentHex = "#0D9488",
            audienceMode = AudienceMode.AI,
        ),
        RoleOption(
            id = "product_manager",
            shortNameZh = "产品需求",
            shortNameEn = "Product",
            roleTitleZh = "资深产品总监与交互体验专家",
            roleTitleEn = "VP of Product & UX",
            systemSpecZh = "厘清目标用户痛点、核心业务价值、主操作流、异常分支态以及可量化的验收标准（Acceptance Criteria）。",
            accentColor = 0xFF7C3AED.toInt(),
            accentHex = "#7C3AED",
            audienceMode = AudienceMode.AI,
        ),
        RoleOption(
            id = "copywriting_strategist",
            shortNameZh = "爆款文案",
            shortNameEn = "Copywriting",
            roleTitleZh = "资深品牌创意总监与金牌内容主编",
            roleTitleEn = "Creative Brand Copywriter",
            systemSpecZh = "明确目标受众画像、情绪钩子、语感基调与核心卖点递进结构，严禁空洞机械的 AI 腔套话。",
            accentColor = 0xFFE11D48.toInt(),
            accentHex = "#E11D48",
            audienceMode = AudienceMode.AI,
        ),
        RoleOption(
            id = "official_document",
            shortNameZh = "公文撰写",
            shortNameEn = "Official Doc",
            roleTitleZh = "资深政务与企事业公文主笔专家",
            roleTitleEn = "Official Document Specialist",
            systemSpecZh = "严格对齐 GB/T 9704 与政企公文体式，明确文种与行文方向，序数层级严谨、用语庄重凝练，未提供数据以方括号占位。",
            accentColor = 0xFFB91C1C.toInt(),
            accentHex = "#B91C1C",
            audienceMode = AudienceMode.AI,
        ),
        RoleOption(
            id = "research_analyst",
            shortNameZh = "深度研究",
            shortNameEn = "Research",
            roleTitleZh = "首席行业研究与战略分析顾问",
            roleTitleEn = "Chief Strategy Researcher",
            systemSpecZh = "区分事实与假设、建立结构化对比框架、指出潜在风险与反例，并给出有理有据的结论建议。",
            accentColor = 0xFF059669.toInt(),
            accentHex = "#059669",
            audienceMode = AudienceMode.AI,
        ),
        RoleOption(
            id = "visual_director",
            shortNameZh = "视觉设计",
            shortNameEn = "Visual Art",
            roleTitleZh = "资深艺术指导与品牌视觉设计专家",
            roleTitleEn = "Senior Visual Art Director",
            systemSpecZh = "明确品牌调性、视觉层级、版式网格、字体排印、色彩搭配规范与 UI/平面设计交付标准。",
            accentColor = 0xFFEA580C.toInt(),
            accentHex = "#EA580C",
            audienceMode = AudienceMode.AI,
        ),
        RoleOption(
            id = "general_structurer",
            shortNameZh = "通用专家",
            shortNameEn = "General",
            roleTitleZh = "资深领域顾问与结构化提示词专家",
            roleTitleEn = "Structured Prompt Architect",
            systemSpecZh = "根据任务真实所属领域设定最契合的资深专家身份，将零散口语诉求梳理为目标明确、步骤清晰、边界完备的高执行力提示词。",
            accentColor = 0xFF4F46E5.toInt(),
            accentHex = "#4F46E5",
            audienceMode = AudienceMode.AI,
        ),
    )

    fun generateInstallClientId(): String =
        "sena_m_" + UUID.randomUUID().toString().replace("-", "")

    fun sanitizeDeviceId(raw: String?): String {
        val candidate = raw?.trim().orEmpty()
        return if (DEVICE_ID_REGEX.matches(candidate)) candidate else generateInstallClientId()
    }

    fun normalizeProviderMode(raw: String?): String = when (raw?.trim()?.lowercase()) {
        "deepseek" -> "deepseek"
        "custom" -> "custom"
        else -> "official_relay"
    }

    fun normalizeSkinId(raw: String?): String {
        val clean = raw?.trim()?.lowercase().orEmpty()
        return if (SKINS_CATALOG.any { it.id == clean }) clean else "classic"
    }

    fun normalizeHeightTier(raw: String?): String = when (raw?.trim()?.lowercase()) {
        "compact" -> "compact"
        "tall" -> "tall"
        else -> "standard"
    }

    fun normalizeOneHandMode(raw: String?): String = when (raw?.trim()?.lowercase()) {
        "left" -> "left"
        "right" -> "right"
        else -> "off"
    }

    fun isUserUnlocked(context: Context): Boolean {
        return try {
            val um = context.getSystemService(Context.USER_SERVICE) as? UserManager
            um?.isUserUnlocked ?: true
        } catch (_: Throwable) {
            true
        }
    }

    fun safeStorageContext(context: Context): Context {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return context
        val deCtx = context.createDeviceProtectedStorageContext() ?: return context
        if (isUserUnlocked(context)) {
            try {
                val dePrefs = deCtx.getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
                if (!dePrefs.getBoolean(KEY_DE_MIGRATED, false)) {
                    deCtx.moveSharedPreferencesFrom(context, PREF_FILE)
                    deCtx.getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
                        .edit()
                        .putBoolean(KEY_DE_MIGRATED, true)
                        .apply()
                }
            } catch (_: Throwable) {
            }
        }
        return deCtx
    }

    fun parseHexColorSafe(hex: String): Pair<String, Int> {
        val clean = hex.trim().ifEmpty { "#1677FF" }
        val digits = clean.removePrefix("#")
        return try {
            val argbLong = when (digits.length) {
                6 -> (0xFF000000L or digits.toLong(16))
                8 -> digits.toLong(16)
                else -> return "#1677FF" to 0xFF1677FF.toInt()
            }
            "#$digits" to argbLong.toInt()
        } catch (_: Exception) {
            "#1677FF" to 0xFF1677FF.toInt()
        }
    }

    fun buildCustomRoleOption(
        existingId: String?,
        nameInput: String,
        specInput: String,
        accentHexInput: String,
        audienceMode: AudienceMode = AudienceMode.AI,
    ): RoleOption {
        val cleanName = nameInput.trim().take(24)
        val id = existingId?.takeIf { it.startsWith("custom_") }
            ?: "custom_${UUID.randomUUID().toString().take(8)}"
        val cleanSpec = specInput.trim().ifEmpty {
            if (audienceMode == AudienceMode.HUMAN) {
                "按「$cleanName」人际沟通语境润色草稿，输出自然得体、可直接发出的单段纯文本消息，严禁 Markdown 标题或空洞套话。"
            } else {
                "以「$cleanName」领域的资深专家标准审视用户原始输入，将其重构为目标明确、边界严密、可直接执行的高质量专业提示词。"
            }
        }
        val (hex, colorInt) = parseHexColorSafe(accentHexInput)
        return RoleOption(
            id = id,
            shortNameZh = cleanName.take(10),
            shortNameEn = cleanName.take(12),
            roleTitleZh = cleanName,
            roleTitleEn = cleanName,
            systemSpecZh = cleanSpec,
            accentColor = colorInt,
            accentHex = hex,
            isCustom = true,
            audienceMode = audienceMode,
        )
    }

    fun encodeConfigJson(cfg: SyncedConfig, sealKeyWithKeystore: Boolean = false): String {
        val customArr = JSONArray()
        for (c in cfg.customRoles) {
            customArr.put(
                JSONObject()
                    .put("id", c.id)
                    .put("name", c.shortNameZh)
                    .put("roleTitle", c.roleTitleZh)
                    .put("systemSpec", c.systemSpecZh)
                    .put("accentHex", c.accentHex)
                    .put("audienceMode", c.audienceMode.wireValue)
            )
        }
        val storedKey = if (sealKeyWithKeystore) {
            SenaCredentialVault.sealApiKey(cfg.apiKey)
        } else {
            cfg.apiKey
        }
        return JSONObject()
            .put("locale", cfg.locale)
            .put("skin", normalizeSkinId(cfg.skin))
            .put("providerMode", normalizeProviderMode(cfg.providerMode))
            .put("officialRelayUrl", cfg.officialRelayUrl.trim())
            .put("installClientId", sanitizeDeviceId(cfg.installClientId))
            .put("apiBaseUrl", cfg.apiBaseUrl)
            .put("modelName", cfg.modelName)
            .put("apiKey", storedKey)
            .put("triageMode", cfg.triageMode)
            .put("defaultThinkingMode", cfg.defaultThinkingMode)
            .put("customRoles", customArr)
            .put("hapticEnabled", cfg.hapticEnabled)
            .put("imeLayout", ImeKeyboardLayout.fromWire(cfg.imeLayout).wireValue)
            .put("lastChineseLayout", ImeKeyboardLayout.fromWire(cfg.lastChineseLayout).wireValue)
            .put("numberRowEnabled", cfg.numberRowEnabled)
            .put("idleSuggestEnabled", cfg.idleSuggestEnabled)
            .put("keyboardHeightTier", normalizeHeightTier(cfg.keyboardHeightTier))
            .put("candidateFontLarge", cfg.candidateFontLarge)
            .put("oneHandMode", normalizeOneHandMode(cfg.oneHandMode))
            .put("doubleSpacePeriodEnabled", cfg.doubleSpacePeriodEnabled)
            .put("autoAudienceSwitchEnabled", cfg.autoAudienceSwitchEnabled)
            .put("defaultAudienceMode", AudienceMode.fromWire(cfg.defaultAudienceMode).wireValue)
            .put("spatialErrorCorrectionEnabled", cfg.spatialErrorCorrectionEnabled)
            .put("fuzzyPinyinEnabled", cfg.fuzzyPinyinEnabled)
            .toString()
    }

    fun decodeConfigJson(raw: String?, unsealFromKeystore: Boolean = false): SyncedConfig {
        if (raw.isNullOrBlank()) {
            return SyncedConfig()
        }
        return try {
            val obj = JSONObject(raw)
            val customList = mutableListOf<RoleOption>()
            val arr: JSONArray? = obj.optJSONArray("customRoles")
            if (arr != null) {
                for (i in 0 until arr.length()) {
                    val item = arr.optJSONObject(i) ?: continue
                    val id = item.optString("id").trim()
                    val name = item.optString("name").trim()
                    val title = item.optString("roleTitle", name).trim()
                    val spec = item.optString("systemSpec").trim()
                    val hexRaw = item.optString("accentHex", "#1677FF")
                    val audMode = AudienceMode.fromWire(item.optString("audienceMode", "ai"))
                    if (id.isNotEmpty() && name.isNotEmpty()) {
                        val (hex, colorInt) = parseHexColorSafe(hexRaw)
                        customList.add(
                            RoleOption(
                                id = id,
                                shortNameZh = name,
                                shortNameEn = name,
                                roleTitleZh = title.ifEmpty { name },
                                roleTitleEn = title.ifEmpty { name },
                                systemSpecZh = spec,
                                accentColor = colorInt,
                                accentHex = hex,
                                isCustom = true,
                                audienceMode = audMode,
                            )
                        )
                    }
                }
            }
            val rawKey = obj.optString("apiKey", "").trim()
            val plainKey = if (unsealFromKeystore) SenaCredentialVault.unsealApiKey(rawKey) else rawKey

            SyncedConfig(
                locale = obj.optString("locale", "zh-CN").ifBlank { "zh-CN" },
                skin = normalizeSkinId(obj.optString("skin", "classic")),
                providerMode = normalizeProviderMode(obj.optString("providerMode", "official_relay")),
                officialRelayUrl = obj.optString("officialRelayUrl", "").trim(),
                installClientId = sanitizeDeviceId(obj.optString("installClientId", "")),
                apiBaseUrl = obj.optString("apiBaseUrl", "https://api.deepseek.com").ifBlank { "https://api.deepseek.com" },
                modelName = obj.optString("modelName", "deepseek-chat").ifBlank { "deepseek-chat" },
                apiKey = plainKey,
                triageMode = obj.optString("triageMode", "auto").ifBlank { "auto" },
                defaultThinkingMode = obj.optString("defaultThinkingMode", "direct").ifBlank { "direct" },
                customRoles = customList,
                hapticEnabled = obj.optBoolean("hapticEnabled", true),
                imeLayout = ImeKeyboardLayout.fromWire(obj.optString("imeLayout", "qwerty_pinyin")).wireValue,
                lastChineseLayout = ImeKeyboardLayout.fromWire(obj.optString("lastChineseLayout", "qwerty_pinyin")).wireValue,
                numberRowEnabled = obj.optBoolean("numberRowEnabled", false),
                idleSuggestEnabled = obj.optBoolean("idleSuggestEnabled", true),
                keyboardHeightTier = normalizeHeightTier(obj.optString("keyboardHeightTier", "standard")),
                candidateFontLarge = obj.optBoolean("candidateFontLarge", false),
                oneHandMode = normalizeOneHandMode(obj.optString("oneHandMode", "off")),
                doubleSpacePeriodEnabled = obj.optBoolean("doubleSpacePeriodEnabled", true),
                autoAudienceSwitchEnabled = obj.optBoolean("autoAudienceSwitchEnabled", true),
                defaultAudienceMode = AudienceMode.fromWire(obj.optString("defaultAudienceMode", "human")).wireValue,
                spatialErrorCorrectionEnabled = obj.optBoolean("spatialErrorCorrectionEnabled", true),
                fuzzyPinyinEnabled = obj.optBoolean("fuzzyPinyinEnabled", false),
            )
        } catch (_: Exception) {
            SyncedConfig()
        }
    }

    @Volatile
    private var hotCachedConfig: SyncedConfig? = null

    fun primeHotCacheForTesting(cfg: SyncedConfig?) {
        hotCachedConfig = cfg
    }

    /**
     * O(1) lock-free memory snapshot read for the typing & haptic hot path:
     * zero SharedPreferences reads, zero JSON deserialization, and zero KeyStore IPC.
     */
    fun fastCachedConfig(context: Context): SyncedConfig =
        hotCachedConfig ?: loadConfig(context)

    fun saveConfig(context: Context, cfg: SyncedConfig) {
        hotCachedConfig = cfg
        val unlocked = isUserUnlocked(context)
        val json = encodeConfigJson(cfg, sealKeyWithKeystore = unlocked)
        safeStorageContext(context)
            .getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_SYNCED_JSON, json)
            .apply()
    }

    fun loadConfig(context: Context): SyncedConfig {
        val prefs = safeStorageContext(context).getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_SYNCED_JSON, null)
        val decoded = decodeConfigJson(raw, unsealFromKeystore = isUserUnlocked(context))
        hotCachedConfig = decoded
        if (raw.isNullOrBlank()) {
            saveConfig(context, decoded)
        }
        return decoded
    }

    fun updateImeLayout(context: Context, nextLayout: ImeKeyboardLayout): SyncedConfig {
        val cur = loadConfig(context)
        val nextLastZh = if (nextLayout != ImeKeyboardLayout.ENGLISH_QWERTY) {
            nextLayout.wireValue
        } else {
            cur.lastChineseLayout
        }
        val updated = cur.copy(
            imeLayout = nextLayout.wireValue,
            lastChineseLayout = nextLastZh,
        )
        saveConfig(context, updated)
        return updated
    }

    fun encodeRelayQuotaJson(q: RelayQuotaState): String =
        JSONObject()
            .put("monthlyLimit", q.monthlyLimit)
            .put("monthlyUsed", q.monthlyUsed)
            .put("monthlyRemaining", q.monthlyRemaining)
            .put("dailyLimit", q.dailyLimit)
            .put("dailyRemaining", q.dailyRemaining)
            .put("resetAtIso", q.resetAtIso)
            .put("providerUsed", q.providerUsed)
            .put("circuitOpen", q.circuitOpen)
            .put("updatedAtMs", q.updatedAtMs)
            .toString()

    fun decodeRelayQuotaJson(raw: String?): RelayQuotaState {
        if (raw.isNullOrBlank()) return RelayQuotaState()
        return try {
            val o = JSONObject(raw)
            RelayQuotaState(
                monthlyLimit = o.optInt("monthlyLimit", 100).coerceAtLeast(1),
                monthlyUsed = o.optInt("monthlyUsed", 0).coerceAtLeast(0),
                monthlyRemaining = o.optInt("monthlyRemaining", 100).coerceAtLeast(0),
                dailyLimit = o.optInt("dailyLimit", 25).coerceAtLeast(1),
                dailyRemaining = o.optInt("dailyRemaining", 25).coerceAtLeast(0),
                resetAtIso = o.optString("resetAtIso", ""),
                providerUsed = o.optString("providerUsed", ""),
                circuitOpen = o.optBoolean("circuitOpen", false),
                updatedAtMs = o.optLong("updatedAtMs", 0L),
            )
        } catch (_: Exception) {
            RelayQuotaState()
        }
    }

    fun loadRelayQuota(context: Context): RelayQuotaState {
        val raw = safeStorageContext(context)
            .getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .getString(KEY_RELAY_QUOTA_JSON, null)
        return decodeRelayQuotaJson(raw)
    }

    fun saveRelayQuota(context: Context, quota: RelayQuotaState) {
        safeStorageContext(context)
            .getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_RELAY_QUOTA_JSON, encodeRelayQuotaJson(quota))
            .apply()
    }

    fun allRoleOptions(cfg: SyncedConfig): List<RoleOption> =
        BUILTIN_ROLES + cfg.customRoles.filter { it.audienceMode == AudienceMode.AI }

    fun allHumanRoleOptions(cfg: SyncedConfig): List<RoleOption> =
        BUILTIN_HUMAN_ROLES + cfg.customRoles.filter { it.audienceMode == AudienceMode.HUMAN }

    fun roleOptionsForMode(cfg: SyncedConfig, mode: AudienceMode): List<RoleOption> =
        if (mode == AudienceMode.HUMAN) allHumanRoleOptions(cfg) else allRoleOptions(cfg)

    fun orderedQuickRoleOptions(
        context: Context,
        cfg: SyncedConfig,
        mode: AudienceMode = AudienceMode.AI,
    ): List<RoleOption> {
        val roles = roleOptionsForMode(cfg, mode)
        val shelf = if (mode == AudienceMode.HUMAN) loadHumanRoleShelfState(context) else loadRoleShelfState(context)
        val autoId = if (mode == AudienceMode.HUMAN) "h2h_auto" else "auto"
        val autoRole = roles.find { it.id == autoId }
        val restOrdered = RoleShelfEngine.orderRolesForQuickStrip(roles.filter { it.id != autoId }, shelf)
            .filter { it.id != autoId }
        return if (autoRole != null) listOf(autoRole) + restOrdered else restOrdered
    }

    fun loadRoleShelfState(context: Context): RoleShelfState {
        val raw = safeStorageContext(context)
            .getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .getString(KEY_ROLE_SHELF_JSON, null)
        return RoleShelfEngine.fromJsonString(raw)
    }

    fun saveRoleShelfState(context: Context, state: RoleShelfState) {
        safeStorageContext(context)
            .getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_ROLE_SHELF_JSON, RoleShelfEngine.toJsonString(state))
            .apply()
    }

    fun loadHumanRoleShelfState(context: Context): RoleShelfState {
        val raw = safeStorageContext(context)
            .getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .getString(KEY_HUMAN_ROLE_SHELF_JSON, null)
        return RoleShelfEngine.fromJsonString(raw)
    }

    fun saveHumanRoleShelfState(context: Context, state: RoleShelfState) {
        safeStorageContext(context)
            .getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_HUMAN_ROLE_SHELF_JSON, RoleShelfEngine.toJsonString(state))
            .apply()
    }

    fun recordRoleUsageIfExplicit(
        context: Context,
        selectedRoleId: String,
        mode: AudienceMode = AudienceMode.AI,
    ): RoleShelfState {
        if (mode == AudienceMode.HUMAN) {
            if (selectedRoleId == "h2h_auto" || selectedRoleId.isBlank()) {
                return loadHumanRoleShelfState(context)
            }
            val cur = loadHumanRoleShelfState(context)
            val next = RoleShelfEngine.recordExplicitRoleUsage(cur, selectedRoleId)
            if (next != cur) {
                saveHumanRoleShelfState(context, next)
            }
            return next
        }
        val cur = loadRoleShelfState(context)
        val next = RoleShelfEngine.recordExplicitRoleUsage(cur, selectedRoleId)
        if (next != cur) {
            saveRoleShelfState(context, next)
        }
        return next
    }

    fun getSelectedQuickRole(context: Context): String =
        safeStorageContext(context)
            .getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .getString(KEY_SELECTED_QUICK_ROLE, "auto") ?: "auto"

    fun setSelectedQuickRole(context: Context, roleId: String) {
        safeStorageContext(context)
            .getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_SELECTED_QUICK_ROLE, roleId)
            .apply()
    }

    fun getSelectedHumanRole(context: Context): String =
        safeStorageContext(context)
            .getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .getString(KEY_SELECTED_HUMAN_ROLE, "h2h_auto") ?: "h2h_auto"

    fun setSelectedHumanRole(context: Context, roleId: String) {
        safeStorageContext(context)
            .getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_SELECTED_HUMAN_ROLE, roleId)
            .apply()
    }

    fun loadPerAppAudienceOverrides(context: Context): Map<String, AudienceMode> {
        val raw = safeStorageContext(context)
            .getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .getString(KEY_PER_APP_AUDIENCE_JSON, null)
        if (raw.isNullOrBlank()) return emptyMap()
        return try {
            val obj = JSONObject(raw)
            val out = HashMap<String, AudienceMode>()
            val keys = obj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val v = obj.optString(k, "")
                if (k.isNotEmpty() && v.isNotEmpty()) {
                    out[k] = AudienceMode.fromWire(v)
                }
            }
            out
        } catch (_: Exception) {
            emptyMap()
        }
    }

    fun savePerAppAudienceOverride(context: Context, packageName: String, mode: AudienceMode) {
        val pkgHash = AppAudienceRouter.hashPackageKey(packageName)
        if (pkgHash.isEmpty()) return
        val cur = loadPerAppAudienceOverrides(context).toMutableMap()
        cur[pkgHash] = mode
        val obj = JSONObject()
        for ((k, v) in cur) {
            obj.put(k, v.wireValue)
        }
        safeStorageContext(context)
            .getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_PER_APP_AUDIENCE_JSON, obj.toString())
            .apply()
    }

    fun clearAllPerAppAudienceOverrides(context: Context) {
        safeStorageContext(context)
            .getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .edit()
            .remove(KEY_PER_APP_AUDIENCE_JSON)
            .apply()
    }
}
