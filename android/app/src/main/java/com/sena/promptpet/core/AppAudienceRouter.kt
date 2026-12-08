package com.sena.promptpet.core

import java.nio.charset.StandardCharsets
import java.security.MessageDigest

/**
 * Audience mode for Dual-Mode IME & Workbench optimization:
 * - [HUMAN]: Human-to-Human (H2H) communication polisher (pure plain text, natural tone, zero Markdown).
 * - [AI]: Human-to-AI (H2A) structured prompt compiler (expert role framing, constraints, verification).
 */
enum class AudienceMode(val wireValue: String) {
    HUMAN("human"),
    AI("ai");

    companion object {
        fun fromWire(raw: String?): AudienceMode = when (raw?.trim()?.lowercase()) {
            "human", "h2h" -> HUMAN
            "ai", "h2a" -> AI
            else -> HUMAN
        }
    }
}

enum class AppAudienceCategory {
    AI_AGENT,
    HUMAN_IM,
    AMBIGUOUS_HYBRID,
}

data class AudienceRouteDecision(
    val mode: AudienceMode,
    val category: AppAudienceCategory,
    val sourceTier: String,
    val autoLearnedNow: Boolean = false,
)

/**
 * Local-only, zero-permission target-app audience router (`EditorInfo.packageName` -> [AudienceMode]).
 *
 * Priority hierarchy:
 * - P0: Current editor session manual override (locks for active session + 5-min grace window on same app).
 * - P1: Per-app user preference (stored locally keyed by truncated SHA-256 package hash, zero plaintext app logs).
 *       Automatically learned when the user manually switches to the same target mode twice in an ambiguous/unknown app.
 * - P2: Deterministic built-in package dictionary (`AI_AGENT` vs `HUMAN_IM`).
 * - P3: Fallback baseline (`AudienceMode.HUMAN` on mobile IME).
 */
object AppAudienceRouter {

    const val SESSION_OVERRIDE_TTL_MS = 5 * 60 * 1000L
    const val MIN_HUMAN_POLISH_CJK_CHARS = 4

    private val AI_AGENT_EXACT_PACKAGES: Set<String> = setOf(
        "com.deepseek.chat",
        "com.larus.nova",              // 豆包 (Doubao)
        "com.moonshot.kimichat",       // Kimi
        "com.aliyun.tongyi",           // 通义 (Tongyi)
        "com.tencent.hunyuan.app.chat",// 腾讯元宝 (Yuanbao)
        "com.baichuan.ying",           // 百小应
        "com.zhipuai.qingyan",         // 智谱清言
        "com.minimax.hailuo",          // 海螺 AI
        "com.butterfly.xingye",        // 星野
        "com.openai.chatgpt",          // ChatGPT
        "com.anthropic.claude",        // Claude
        "ai.perplexity.app.android",   // Perplexity
        "com.google.android.apps.bard",// Gemini
        "com.microsoft.copilot",       // Copilot
        "com.poe.android",             // Poe
        "com.termux",                  // Termux
        "com.sonelli.juicessh",        // JuiceSSH
    )

    private val HUMAN_IM_EXACT_PACKAGES: Set<String> = setOf(
        "com.tencent.mm",              // 微信 / WeChat
        "com.tencent.wework",          // 企业微信 / WeCom
        "com.tencent.mobileqq",        // QQ
        "com.tencent.tim",             // TIM
        "com.ss.android.lark",         // 飞书
        "com.larksuite.suite",         // Lark
        "com.alibaba.android.rimet",   // 钉钉
        "com.xingin.xhs",              // 小红书
        "com.sina.weibo",              // 微博
        "com.zhihu.android",           // 知乎
        "com.ss.android.ugc.aweme",    // 抖音
        "com.smile.gifmaker",          // 快手
        "tv.danmaku.bili",             // 哔哩哔哩
        "com.coolapk.market",          // 酷安
        "com.douban.frodo",            // 豆瓣
        "org.telegram.messenger",      // Telegram
        "org.thunderdog.challegram",   // Telegram X
        "com.whatsapp",                // WhatsApp
        "com.whatsapp.w4b",            // WhatsApp Business
        "com.Slack",                   // Slack
        "com.discord",                 // Discord
        "jp.naver.line.android",       // LINE
        "com.facebook.orca",           // Messenger
        "com.instagram.android",       // Instagram
        "com.google.android.apps.messaging", // Google Messages
        "com.android.mms",             // AOSP SMS
        "com.samsung.android.messaging",
        "com.google.android.gm",       // Gmail
        "com.microsoft.office.outlook",// Outlook
        "com.tencent.androidqqmail",   // QQ邮箱
        "com.netease.mobimail",        // 网易邮箱大师
    )

    private val AI_PACKAGE_KEYWORDS = listOf(
        "deepseek", "doubao", "kimichat", "chatgpt", "claude", "perplexity",
        "tongyi", "qingyan", "yuanbao", "copilot", "termux",
    )

    private val HUMAN_PACKAGE_KEYWORDS = listOf(
        "wechat", "wework", "mms", "messaging", "dialer", "contacts",
        "dingtalk", "feishu", "qqmail", "webmail",
    )

    fun classifyPackage(packageName: String?): AppAudienceCategory {
        val clean = packageName?.trim().orEmpty()
        if (clean.isEmpty()) return AppAudienceCategory.AMBIGUOUS_HYBRID
        if (clean in AI_AGENT_EXACT_PACKAGES) return AppAudienceCategory.AI_AGENT
        if (clean in HUMAN_IM_EXACT_PACKAGES) return AppAudienceCategory.HUMAN_IM

        val lower = clean.lowercase()
        if (AI_PACKAGE_KEYWORDS.any { lower.contains(it) }) {
            return AppAudienceCategory.AI_AGENT
        }
        if (HUMAN_PACKAGE_KEYWORDS.any { lower.contains(it) }) {
            return AppAudienceCategory.HUMAN_IM
        }
        return AppAudienceCategory.AMBIGUOUS_HYBRID
    }

    /**
     * Hashes package name into a 16-hex-char local key so `SharedPreferences` never logs plaintext app lists.
     */
    fun hashPackageKey(packageName: String): String {
        val clean = packageName.trim().lowercase()
        if (clean.isEmpty()) return ""
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(("sena_aud_v1:$clean").toByteArray(StandardCharsets.UTF_8))
        val sb = StringBuilder(16)
        for (i in 0 until 8) {
            sb.append(String.format("%02x", digest[i].toInt() and 0xFF))
        }
        return sb.toString()
    }

    /**
     * Checks whether a human-communication draft is already ultra-short (e.g. "好的", "哈哈", "OK")
     * and should be guarded against wasteful/awkward LLM expansion.
     */
    fun isDraftTooShortForHumanPolish(rawText: String): Boolean {
        val trimmed = rawText.trim()
        if (trimmed.isEmpty()) return true
        var effectiveUnits = 0
        var inAsciiWord = false
        for (ch in trimmed) {
            when {
                ch.isWhitespace() -> inAsciiWord = false
                ch.code in 0x4E00..0x9FFF -> {
                    effectiveUnits += 1
                    inAsciiWord = false
                }
                ch.isLetterOrDigit() -> {
                    if (!inAsciiWord) {
                        effectiveUnits += 1
                        inAsciiWord = true
                    }
                }
                else -> inAsciiWord = false
            }
        }
        return effectiveUnits < MIN_HUMAN_POLISH_CJK_CHARS
    }
}

/**
 * Stateful session & per-app audience resolver used by `SenaCompanionImeService`.
 */
class AudienceSessionTracker(
    private var defaultFallbackMode: AudienceMode = AudienceMode.HUMAN,
) {
    private var sessionOverridePkg: String = ""
    private var sessionOverrideMode: AudienceMode? = null
    private var sessionOverrideTimestampMs: Long = 0L

    // Tracks consecutive manual switches on ambiguous/unknown packages: pkgHash -> (targetMode to count)
    private val manualSwitchStreaks = HashMap<String, Pair<AudienceMode, Int>>()

    fun resolveForEditorStart(
        packageName: String?,
        nowMs: Long,
        savedPerAppOverrides: Map<String, AudienceMode>,
        fallbackMode: AudienceMode = defaultFallbackMode,
    ): AudienceRouteDecision {
        defaultFallbackMode = fallbackMode
        val cleanPkg = packageName?.trim().orEmpty()

        // P0: Active session override on the same host package within 5-minute sliding TTL
        val activeOverride = sessionOverrideMode
        if (cleanPkg.isNotEmpty() && activeOverride != null && cleanPkg == sessionOverridePkg) {
            if (nowMs - sessionOverrideTimestampMs < AppAudienceRouter.SESSION_OVERRIDE_TTL_MS) {
                sessionOverrideTimestampMs = nowMs
                return AudienceRouteDecision(
                    mode = activeOverride,
                    category = AppAudienceRouter.classifyPackage(cleanPkg),
                    sourceTier = "P0_SESSION_OVERRIDE",
                )
            } else {
                clearSessionOverride()
            }
        }

        val category = AppAudienceRouter.classifyPackage(cleanPkg)

        // P1: User-pinned or auto-learned per-app mode preference
        if (cleanPkg.isNotEmpty()) {
            val pkgHash = AppAudienceRouter.hashPackageKey(cleanPkg)
            val pinnedMode = savedPerAppOverrides[pkgHash]
            if (pinnedMode != null) {
                return AudienceRouteDecision(
                    mode = pinnedMode,
                    category = category,
                    sourceTier = "P1_PER_APP_PREF",
                )
            }
        }

        // P2: Deterministic built-in dictionary
        return when (category) {
            AppAudienceCategory.AI_AGENT -> AudienceRouteDecision(
                mode = AudienceMode.AI,
                category = category,
                sourceTier = "P2_BUILTIN_AI",
            )
            AppAudienceCategory.HUMAN_IM -> AudienceRouteDecision(
                mode = AudienceMode.HUMAN,
                category = category,
                sourceTier = "P2_BUILTIN_HUMAN",
            )
            // P3: Fallback baseline for ambiguous/unknown apps
            AppAudienceCategory.AMBIGUOUS_HYBRID -> AudienceRouteDecision(
                mode = fallbackMode,
                category = category,
                sourceTier = "P3_FALLBACK",
            )
        }
    }

    /**
     * Records an explicit manual mode switch by the user inside [packageName].
     * Returns an [AudienceRouteDecision] with `autoLearnedNow = true` if the user switched to [targetMode]
     * twice consecutively in an ambiguous/unknown app so the caller can persist it into P1 preferences.
     */
    fun onManualModeOverride(
        packageName: String?,
        targetMode: AudienceMode,
        nowMs: Long,
    ): AudienceRouteDecision {
        val cleanPkg = packageName?.trim().orEmpty()
        sessionOverridePkg = cleanPkg
        sessionOverrideMode = targetMode
        sessionOverrideTimestampMs = nowMs

        val category = AppAudienceRouter.classifyPackage(cleanPkg)
        var autoLearned = false
        if (cleanPkg.isNotEmpty() && category == AppAudienceCategory.AMBIGUOUS_HYBRID) {
            val pkgHash = AppAudienceRouter.hashPackageKey(cleanPkg)
            val prev = manualSwitchStreaks[pkgHash]
            val nextCount = if (prev != null && prev.first == targetMode) prev.second + 1 else 1
            if (nextCount >= 2) {
                autoLearned = true
                manualSwitchStreaks.remove(pkgHash)
            } else {
                manualSwitchStreaks[pkgHash] = targetMode to nextCount
            }
        }

        return AudienceRouteDecision(
            mode = targetMode,
            category = category,
            sourceTier = "P0_SESSION_OVERRIDE",
            autoLearnedNow = autoLearned,
        )
    }

    fun clearSessionOverride() {
        sessionOverridePkg = ""
        sessionOverrideMode = null
        sessionOverrideTimestampMs = 0L
    }
}
