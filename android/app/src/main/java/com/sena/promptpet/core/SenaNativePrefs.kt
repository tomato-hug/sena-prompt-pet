package com.sena.promptpet.core

import android.content.Context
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
    val accentHex: String = "#0EA5E9",
    val isCustom: Boolean = false,
) {
    fun displayShort(isEn: Boolean): String = if (isEn) shortNameEn else shortNameZh
    fun displayTitle(isEn: Boolean): String = if (isEn) roleTitleEn else roleTitleZh
}

data class SyncedConfig(
    val locale: String,
    val skin: String,
    val providerMode: String,
    val apiBaseUrl: String,
    val modelName: String,
    val apiKey: String,
    val triageMode: String,
    val defaultThinkingMode: String,
    val customRoles: List<RoleOption>,
    val hapticEnabled: Boolean = true,
    val typingSoundMode: String = "pebble",
    val soundVolume: Float = 0.68f,
    val musicBoxPiece: String = "auto_cycle",
) {
    val isEn: Boolean get() = locale == "en"
    val hasApiKey: Boolean get() = apiKey.isNotBlank() || apiBaseUrl.contains("localhost") || apiBaseUrl.contains("127.0.0.1")
}

object SenaNativePrefs {
    private const val PREF_FILE = "sena_mobile_native_prefs_v1"
    private const val KEY_SYNCED_JSON = "synced_config_json"
    private const val KEY_FLOATING_ACTIVE = "floating_badge_active"
    private const val KEY_SELECTED_QUICK_ROLE = "selected_quick_role"
    private const val KEY_ROLE_SHELF_JSON = "role_shelf_v1_json"

    val CUSTOM_ROLE_SWATCHES: List<String> = listOf(
        "#0EA5E9",
        "#7C3AED",
        "#D97706",
        "#059669",
        "#E11D48",
        "#4F46E5",
    )

    val BUILTIN_ROLES: List<RoleOption> = listOf(
        RoleOption(
            id = "auto",
            shortNameZh = "✦ 智能",
            shortNameEn = "✦ Auto",
            roleTitleZh = "智能匹配最佳专家",
            roleTitleEn = "Smart Auto Match",
            systemSpecZh = "",
            accentColor = 0xFF0EA5E9.toInt(),
            accentHex = "#0EA5E9",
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
        ),
    )

    fun normalizeTypingSoundMode(raw: String?): String = when (raw?.trim()?.lowercase()) {
        "off", "mute", "none" -> "off"
        "music_box", "musicbox" -> "music_box"
        else -> "pebble"
    }

    fun cycleTypingSoundMode(current: String): String = when (normalizeTypingSoundMode(current)) {
        "pebble" -> "music_box"
        "music_box" -> "off"
        else -> "pebble"
    }

    fun normalizeMusicBoxPiece(raw: String?): String {
        val clean = raw?.trim()?.lowercase().orEmpty()
        return if (SenaTactileAudioEngine.REPERTOIRE_PIECES.any { it.id == clean }) {
            clean
        } else {
            "auto_cycle"
        }
    }

    fun clampSoundVolume(raw: Double): Float {
        if (raw.isNaN() || raw.isInfinite()) return 0.68f
        return raw.toFloat().coerceIn(0.05f, 1.0f)
    }

    fun parseHexColorSafe(hex: String): Pair<String, Int> {
        val clean = hex.trim().ifEmpty { "#0EA5E9" }
        val digits = clean.removePrefix("#")
        return try {
            val argbLong = when (digits.length) {
                6 -> (0xFF000000L or digits.toLong(16))
                8 -> digits.toLong(16)
                else -> return "#0EA5E9" to 0xFF0EA5E9.toInt()
            }
            "#$digits" to argbLong.toInt()
        } catch (_: Exception) {
            "#0EA5E9" to 0xFF0EA5E9.toInt()
        }
    }

    fun buildCustomRoleOption(
        existingId: String?,
        nameInput: String,
        specInput: String,
        accentHexInput: String,
    ): RoleOption {
        val cleanName = nameInput.trim().take(24)
        val id = existingId?.takeIf { it.startsWith("custom_") }
            ?: "custom_${UUID.randomUUID().toString().take(8)}"
        val cleanSpec = specInput.trim().ifEmpty {
            "以「$cleanName」领域的资深专家标准审视用户原始输入，将其重构为目标明确、边界严密、可直接执行的高质量专业提示词。"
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
        )
    }

    fun encodeConfigJson(cfg: SyncedConfig): String {
        val customArr = JSONArray()
        for (c in cfg.customRoles) {
            customArr.put(
                JSONObject()
                    .put("id", c.id)
                    .put("name", c.shortNameZh)
                    .put("roleTitle", c.roleTitleZh)
                    .put("systemSpec", c.systemSpecZh)
                    .put("accentHex", c.accentHex)
            )
        }
        return JSONObject()
            .put("locale", cfg.locale)
            .put("skin", cfg.skin)
            .put("providerMode", cfg.providerMode)
            .put("apiBaseUrl", cfg.apiBaseUrl)
            .put("modelName", cfg.modelName)
            .put("apiKey", cfg.apiKey)
            .put("triageMode", cfg.triageMode)
            .put("defaultThinkingMode", cfg.defaultThinkingMode)
            .put("customRoles", customArr)
            .put("hapticEnabled", cfg.hapticEnabled)
            .put("typingSoundMode", normalizeTypingSoundMode(cfg.typingSoundMode))
            .put("soundVolume", clampSoundVolume(cfg.soundVolume.toDouble()).toDouble())
            .put("musicBoxPiece", normalizeMusicBoxPiece(cfg.musicBoxPiece))
            .toString()
    }

    fun decodeConfigJson(raw: String?): SyncedConfig {
        if (raw.isNullOrBlank()) {
            return defaultConfig()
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
                    val hexRaw = item.optString("accentHex", "#0EA5E9")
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
                            )
                        )
                    }
                }
            }
            SyncedConfig(
                locale = obj.optString("locale", "zh-CN"),
                skin = obj.optString("skin", "classic"),
                providerMode = obj.optString("providerMode", "deepseek"),
                apiBaseUrl = obj.optString("apiBaseUrl", "https://api.deepseek.com").ifBlank { "https://api.deepseek.com" },
                modelName = obj.optString("modelName", "deepseek-chat").ifBlank { "deepseek-chat" },
                apiKey = obj.optString("apiKey", "").trim(),
                triageMode = obj.optString("triageMode", "auto").ifBlank { "auto" },
                defaultThinkingMode = obj.optString("defaultThinkingMode", "direct").ifBlank { "direct" },
                customRoles = customList,
                hapticEnabled = obj.optBoolean("hapticEnabled", true),
                typingSoundMode = normalizeTypingSoundMode(obj.optString("typingSoundMode", "pebble")),
                soundVolume = clampSoundVolume(obj.optDouble("soundVolume", 0.68)),
                musicBoxPiece = normalizeMusicBoxPiece(obj.optString("musicBoxPiece", "auto_cycle")),
            )
        } catch (_: Exception) {
            defaultConfig()
        }
    }

    private fun defaultConfig(): SyncedConfig = SyncedConfig(
        locale = "zh-CN",
        skin = "classic",
        providerMode = "deepseek",
        apiBaseUrl = "https://api.deepseek.com",
        modelName = "deepseek-chat",
        apiKey = "",
        triageMode = "auto",
        defaultThinkingMode = "direct",
        customRoles = emptyList(),
        hapticEnabled = true,
        typingSoundMode = "pebble",
        soundVolume = 0.68f,
        musicBoxPiece = "auto_cycle",
    )

    fun saveSyncedConfigJson(context: Context, payloadJson: String): Boolean {
        return try {
            JSONObject(payloadJson)
            context.getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_SYNCED_JSON, payloadJson)
                .apply()
            true
        } catch (_: Exception) {
            false
        }
    }

    fun saveConfig(context: Context, cfg: SyncedConfig) {
        saveSyncedConfigJson(context, encodeConfigJson(cfg))
    }

    fun loadConfig(context: Context): SyncedConfig {
        val raw = context.getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .getString(KEY_SYNCED_JSON, null)
        return decodeConfigJson(raw)
    }

    fun updateTactileAndSoundConfig(
        context: Context,
        hapticEnabled: Boolean? = null,
        typingSoundMode: String? = null,
        musicBoxPiece: String? = null,
    ): SyncedConfig {
        val cur = loadConfig(context)
        val next = cur.copy(
            hapticEnabled = hapticEnabled ?: cur.hapticEnabled,
            typingSoundMode = typingSoundMode?.let { normalizeTypingSoundMode(it) } ?: cur.typingSoundMode,
            musicBoxPiece = musicBoxPiece?.let { normalizeMusicBoxPiece(it) } ?: cur.musicBoxPiece,
        )
        saveConfig(context, next)
        return next
    }

    fun allRoleOptions(cfg: SyncedConfig): List<RoleOption> = BUILTIN_ROLES + cfg.customRoles

    fun orderedQuickRoleOptions(context: Context, cfg: SyncedConfig): List<RoleOption> =
        RoleShelfEngine.orderRolesForQuickStrip(allRoleOptions(cfg), loadRoleShelfState(context))

    fun loadRoleShelfState(context: Context): RoleShelfState {
        val raw = context.getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .getString(KEY_ROLE_SHELF_JSON, null)
        return RoleShelfEngine.fromJsonString(raw)
    }

    fun saveRoleShelfState(context: Context, state: RoleShelfState) {
        context.getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_ROLE_SHELF_JSON, RoleShelfEngine.toJsonString(state))
            .apply()
    }

    fun recordRoleUsageIfExplicit(context: Context, selectedRoleId: String): RoleShelfState {
        val cur = loadRoleShelfState(context)
        val next = RoleShelfEngine.recordExplicitRoleUsage(cur, selectedRoleId)
        if (next != cur) {
            saveRoleShelfState(context, next)
        }
        return next
    }

    fun isFloatingBadgeMarkedActive(context: Context): Boolean =
        context.getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .getBoolean(KEY_FLOATING_ACTIVE, false)

    fun setFloatingBadgeMarkedActive(context: Context, active: Boolean) {
        context.getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_FLOATING_ACTIVE, active)
            .apply()
    }

    fun getSelectedQuickRole(context: Context): String =
        context.getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .getString(KEY_SELECTED_QUICK_ROLE, "auto") ?: "auto"

    fun setSelectedQuickRole(context: Context, roleId: String) {
        context.getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_SELECTED_QUICK_ROLE, roleId)
            .apply()
    }
}
