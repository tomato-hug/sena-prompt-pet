package com.sena.promptpet.core

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

data class RoleOption(
    val id: String,
    val shortNameZh: String,
    val shortNameEn: String,
    val roleTitleZh: String,
    val roleTitleEn: String,
    val systemSpecZh: String,
    val accentColor: Int,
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
) {
    val isEn: Boolean get() = locale == "en"
    val hasApiKey: Boolean get() = apiKey.isNotBlank() || apiBaseUrl.contains("localhost") || apiBaseUrl.contains("127.0.0.1")
}

object SenaNativePrefs {
    private const val PREF_FILE = "sena_mobile_native_prefs_v1"
    private const val KEY_SYNCED_JSON = "synced_config_json"
    private const val KEY_FLOATING_ACTIVE = "floating_badge_active"
    private const val KEY_SELECTED_QUICK_ROLE = "selected_quick_role"

    val BUILTIN_ROLES: List<RoleOption> = listOf(
        RoleOption(
            id = "auto",
            shortNameZh = "✦ 智能",
            shortNameEn = "✦ Auto",
            roleTitleZh = "智能匹配最佳专家",
            roleTitleEn = "Smart Auto Match",
            systemSpecZh = "",
            accentColor = 0xFF0EA5E9.toInt(),
        ),
        RoleOption(
            id = "software_architect",
            shortNameZh = "架构编程",
            shortNameEn = "Architect",
            roleTitleZh = "首席软件架构师与全栈工程专家",
            roleTitleEn = "Principal Software Architect",
            systemSpecZh = "赋予目标 AI 15 年以上大型分布式系统与生产级工程经验。明确模块化边界、类型安全、并发与边界异常处理、性能复杂度及可直接运行的工业级实现，严禁玩具伪代码。",
            accentColor = 0xFF0284C7.toInt(),
        ),
        RoleOption(
            id = "image_generator",
            shortNameZh = "AI 生图",
            shortNameEn = "AI Image",
            roleTitleZh = "资深 AI 绘图提示词架构师与商业摄影指导",
            roleTitleEn = "AI Image Prompt Director",
            systemSpecZh = "零二次编辑直投生图模式（严禁回答提问、严禁输出标题或 Prompt (EN): / Negative Prompt:）：仅按用户原始语种输出唯一一段高密度画面提示词，仅原样保留用户已写的 --ar / --v / --s 参数。",
            accentColor = 0xFFD97706.toInt(),
        ),
        RoleOption(
            id = "video_generator",
            shortNameZh = "AI 生视频",
            shortNameEn = "AI Video",
            roleTitleZh = "首席 AI 视频生成导演与动态运镜提示词专家",
            roleTitleEn = "AI Video Cinematography Director",
            systemSpecZh = "零二次编辑直投生视频模式（严禁回答提问、严禁输出标题或 Prompt (EN): / Negative Prompt:）：仅按用户原始语种输出唯一一段连贯时空运镜提示词，仅原样保留用户已写的画幅帧率时长参数。",
            accentColor = 0xFF0D9488.toInt(),
        ),
        RoleOption(
            id = "product_manager",
            shortNameZh = "产品需求",
            shortNameEn = "Product",
            roleTitleZh = "资深产品总监与交互体验专家",
            roleTitleEn = "VP of Product & UX",
            systemSpecZh = "厘清目标用户痛点、核心业务价值、主操作流、异常分支态以及可量化的验收标准（Acceptance Criteria）。",
            accentColor = 0xFF7C3AED.toInt(),
        ),
        RoleOption(
            id = "copywriting_strategist",
            shortNameZh = "爆款文案",
            shortNameEn = "Copywriting",
            roleTitleZh = "资深品牌创意总监与金牌内容主编",
            roleTitleEn = "Creative Brand Copywriter",
            systemSpecZh = "明确目标受众画像、情绪钩子、语感基调与核心卖点递进结构，严禁空洞机械的 AI 腔套话。",
            accentColor = 0xFFE11D48.toInt(),
        ),
        RoleOption(
            id = "official_document",
            shortNameZh = "公文撰写",
            shortNameEn = "Official Doc",
            roleTitleZh = "资深政务与企事业公文主笔专家",
            roleTitleEn = "Official Document Specialist",
            systemSpecZh = "严格对齐 GB/T 9704 与政企公文体式，明确文种与行文方向，序数层级严谨、用语庄重凝练，未提供数据以方括号占位。",
            accentColor = 0xFFB91C1C.toInt(),
        ),
        RoleOption(
            id = "research_analyst",
            shortNameZh = "深度研究",
            shortNameEn = "Research",
            roleTitleZh = "首席行业研究与战略分析顾问",
            roleTitleEn = "Chief Strategy Researcher",
            systemSpecZh = "区分事实与假设、建立结构化对比框架、指出潜在风险与反例，并给出有理有据的结论建议。",
            accentColor = 0xFF059669.toInt(),
        ),
        RoleOption(
            id = "general_structurer",
            shortNameZh = "通用专家",
            shortNameEn = "General",
            roleTitleZh = "资深领域顾问与结构化提示词专家",
            roleTitleEn = "Structured Prompt Architect",
            systemSpecZh = "根据任务真实所属领域设定最契合的资深专家身份，将零散口语诉求梳理为目标明确、步骤清晰、边界完备的高执行力提示词。",
            accentColor = 0xFF4F46E5.toInt(),
        ),
    )

    fun saveSyncedConfigJson(context: Context, payloadJson: String): Boolean {
        return try {
            JSONObject(payloadJson) // validate JSON
            context.getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_SYNCED_JSON, payloadJson)
                .apply()
            true
        } catch (_: Exception) {
            false
        }
    }

    fun loadConfig(context: Context): SyncedConfig {
        val raw = context.getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .getString(KEY_SYNCED_JSON, null)
        if (raw.isNullOrBlank()) {
            return SyncedConfig(
                locale = "zh-CN",
                skin = "classic",
                providerMode = "deepseek",
                apiBaseUrl = "https://api.deepseek.com",
                modelName = "deepseek-chat",
                apiKey = "",
                triageMode = "auto",
                defaultThinkingMode = "direct",
                customRoles = emptyList(),
            )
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
                    if (id.isNotEmpty() && name.isNotEmpty()) {
                        customList.add(
                            RoleOption(
                                id = id,
                                shortNameZh = name,
                                shortNameEn = name,
                                roleTitleZh = title.ifEmpty { name },
                                roleTitleEn = title.ifEmpty { name },
                                systemSpecZh = spec,
                                accentColor = 0xFF0EA5E9.toInt(),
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
                triageMode = obj.optString("triageMode", "auto"),
                defaultThinkingMode = obj.optString("defaultThinkingMode", "direct"),
                customRoles = customList,
            )
        } catch (_: Exception) {
            SyncedConfig(
                locale = "zh-CN",
                skin = "classic",
                providerMode = "deepseek",
                apiBaseUrl = "https://api.deepseek.com",
                modelName = "deepseek-chat",
                apiKey = "",
                triageMode = "auto",
                defaultThinkingMode = "direct",
                customRoles = emptyList(),
            )
        }
    }

    fun allRoleOptions(cfg: SyncedConfig): List<RoleOption> = BUILTIN_ROLES + cfg.customRoles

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
