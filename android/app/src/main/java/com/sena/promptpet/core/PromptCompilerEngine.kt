package com.sena.promptpet.core

import com.sena.promptpet.BuildConfig
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.concurrent.atomic.AtomicBoolean

enum class RelayExhaustionKind {
    MONTHLY_EXHAUSTED,
    DAILY_LIMIT,
    BUDGET_CIRCUIT_OPEN,
}

data class CompileOutcome(
    val ok: Boolean,
    val optimizedPrompt: String,
    val matchedRoleId: String = "general_structurer",
    val matchedRoleTitle: String = "",
    val triageTriggered: Boolean = false,
    val triageIntent: String? = null,
    val triageAmbiguities: String? = null,
    val missingHardTokens: List<String> = emptyList(),
    val relayQuota: RelayQuotaState? = null,
    val relayExhaustion: RelayExhaustionKind? = null,
    val needsEndpointSetup: Boolean = false,
    val error: String? = null,
)

data class EndpointPingResult(
    val ok: Boolean,
    val latencyMs: Long,
    val message: String,
    val relayQuota: RelayQuotaState? = null,
)

/**
 * Dual-track compiler & polisher powering `SenaCompanionImeService`, `MainActivity`,
 * and `ProcessTextOptimizeActivity`.
 *
 * Supports two distinct audience modes:
 * - [AudienceMode.HUMAN] (H2H): Polishes rough/emotional interpersonal drafts into natural, ready-to-send
 *   single-message plain text (zero Markdown headers/bullets, strict length anchor, zero hallucinated facts).
 * - [AudienceMode.AI] (H2A): Compiles rough ideas into structured expert prompts for LLMs & media models.
 */
object PromptCompilerEngine {

    private const val MAX_RELAY_BODY_BYTES = 64 * 1024

    private val SECRET_PREFIXES = listOf(
        "sk-" to 20,
        "ghp_" to 24,
        "github_pat_" to 28,
        "AKIA" to 16,
        "AIzaSy" to 24,
        "xoxb-" to 20,
        "xoxp-" to 20,
    )

    private val ORAL_BACKTRACK_HINTS = listOf(
        "不对", "算了", "改成", "换成", "还是用", "不要了", "口误", "说错了",
        "actually", "no wait", "scratch that", "instead of",
    )

    private val FALLBACK_FLAG_REGEX =
        Regex("""(--[a-zA-Z][\w-]*(?:\s+[^\s,，。；;]+)?|\b\d{2,3}mm\b|\bf/\d(?:\.\d)?\b|\b\d{1,2}:\d{1,2}\b)""")

    fun containsSensitiveSecret(text: String): Boolean {
        val trimmed = text.trim()
        val pemStart = "-----" + "BEGIN "
        val pemEnd = "PRIVATE " + "KEY-----"
        if (trimmed.contains(pemStart) && trimmed.contains(pemEnd)) {
            return true
        }
        val tokens = trimmed.split(Regex("[\\s\"',;=:`()]+"))
        for (tok in tokens) {
            for ((prefix, minLen) in SECRET_PREFIXES) {
                if (tok.startsWith(prefix) && tok.length >= minLen) {
                    val rest = tok.substring(prefix.length)
                    if (rest.all { it.isLetterOrDigit() || it == '-' || it == '_' }) {
                        return true
                    }
                }
            }
        }
        return false
    }

    /**
     * Deterministic sanitizer enforcing zero Markdown formatting, zero outer quotes,
     * and zero meta lead-in chatter on [AudienceMode.HUMAN] outputs.
     */
    fun sanitizeHumanPlainText(raw: String): String {
        var text = stripOuterCodeFence(raw).trim()
        if (text.isEmpty()) return ""

        // Strip common AI meta prefixes if the model leaked one
        val metaPrefixRegex = Regex("""^(润色后(的)?(内容|消息|回复|话术|版本)?|建议(发送|回复)|修改后|优化后)\s*[：:]\s*""")
        text = text.replaceFirst(metaPrefixRegex, "").trim()

        val cleanedLines = text.lines().mapNotNull { rawLine ->
            var line = rawLine.trim()
            if (line.isEmpty()) return@mapNotNull null
            if (line == "---" || line == "***") return@mapNotNull null
            // Strip markdown heading prefixes (#, ##, ###)
            line = line.replaceFirst(Regex("""^#{1,6}\s+"""), "")
            // Strip markdown blockquote prefix (>)
            line = line.replaceFirst(Regex("""^>\s*"""), "")
            // Strip markdown unordered bullet prefixes (- , * , • )
            line = line.replaceFirst(Regex("""^[-*•]\s+"""), "")
            // Strip inline bold/italic/code markers (**foo** -> foo, `foo` -> foo)
            line = line.replace("**", "").replace("__", "").replace("`", "")
            line.trim().takeIf { it.isNotEmpty() }
        }
        var joined = cleanedLines.joinToString("\n").trim()
        if ((joined.startsWith("“") && joined.endsWith("”") && joined.count { it == '“' } == 1) ||
            (joined.startsWith("\"") && joined.endsWith("\"") && joined.count { it == '"' } == 2)
        ) {
            joined = joined.substring(1, joined.length - 1).trim()
        }
        return joined
    }

    fun auditMissingHardTokens(
        optimizedPrompt: String,
        mustKeepTokens: List<String>,
    ): List<String> {
        if (optimizedPrompt.isBlank() || mustKeepTokens.isEmpty()) return emptyList()
        val lowerOut = optimizedPrompt.lowercase()
        val missing = mutableListOf<String>()
        for (rawTok in mustKeepTokens) {
            val tok = rawTok.trim()
            if (tok.isEmpty()) continue
            if (!lowerOut.contains(tok.lowercase()) && !missing.contains(tok)) {
                missing.add(tok)
            }
        }
        return missing
    }

    fun appendMissingHardConstraints(
        optimizedPrompt: String,
        missingTokens: List<String>,
        isGenerativeMedia: Boolean,
        isEn: Boolean,
    ): String {
        val cleanBase = optimizedPrompt.trimEnd()
        if (cleanBase.isEmpty() || missingTokens.isEmpty()) return cleanBase

        if (isGenerativeMedia) {
            val suffix = missingTokens.joinToString(" ")
            return "$cleanBase $suffix".trim()
        }

        val bullets = missingTokens.joinToString("\n") { "- `$it`" }
        return if (isEn) {
            "$cleanBase\n\n# Hard Constraints Preserved\nEnsure the following parameters/identifiers from the user's original draft are strictly preserved:\n$bullets"
        } else {
            "$cleanBase\n\n# 补充硬约束要求\n请严格保留并遵循用户原始需求中的以下关键参数或标识符：\n$bullets"
        }
    }

    fun classifyRelayExhaustion(errText: String): RelayExhaustionKind? {
        val lower = errText.lowercase()
        return when {
            lower.contains("relay_budget_circuit_open") || lower.contains("budget cap reached") ->
                RelayExhaustionKind.BUDGET_CIRCUIT_OPEN
            lower.contains("relay_daily_limit_reached") || lower.contains("daily anti-abuse") ->
                RelayExhaustionKind.DAILY_LIMIT
            lower.contains("relay_quota_exhausted") || lower.contains("monthly free quota") ->
                RelayExhaustionKind.MONTHLY_EXHAUSTED
            else -> null
        }
    }

    fun formatGentleRelayNudge(kind: RelayExhaustionKind, isEn: Boolean): String = when (kind) {
        RelayExhaustionKind.BUDGET_CIRCUIT_OPEN -> if (isEn) {
            "✦ Free relay pool is full this month~ Tap 🔑 to switch to your own Key (unlimited) ✨"
        } else {
            "✦ 官方免费体验池本月已满啦～点键盘「🔑 接口」切到自带 Key 继续免费无限用 ✨"
        }
        RelayExhaustionKind.DAILY_LIMIT -> if (isEn) {
            "✦ Today's 25 free uses reached~ Resets tomorrow, or tap 🔑 to use your own Key ✨"
        } else {
            "✦ 今日 25 次免费额度已用完～明日自动恢复，或点「🔑 接口」切自带 Key 无限用 ✨"
        }
        RelayExhaustionKind.MONTHLY_EXHAUSTED -> if (isEn) {
            "✦ All 100 free monthly uses spent~ Tap 🔑 to switch to your own API Key ✨"
        } else {
            "✦ 本月 100 次免费魔法已用完啦～点「🔑 接口」切到自带 Key 继续无限用 ✨"
        }
    }

    fun parseRelayQuotaHeaders(headers: Map<String, String>, nowMs: Long = System.currentTimeMillis()): RelayQuotaState? {
        val lowerMap = HashMap<String, String>(headers.size)
        for ((k, v) in headers) {
            lowerMap[k.lowercase()] = v
        }
        val limitStr = lowerMap["x-sena-quota-limit"]
        val remStr = lowerMap["x-sena-quota-remaining"]
        if (limitStr == null && remStr == null) return null

        val monthlyLimit = limitStr?.toIntOrNull()?.coerceAtLeast(1) ?: 100
        val monthlyUsed = lowerMap["x-sena-quota-used"]?.toIntOrNull()?.coerceAtLeast(0) ?: 0
        val monthlyRem = remStr?.toIntOrNull()?.coerceAtLeast(0) ?: (monthlyLimit - monthlyUsed).coerceAtLeast(0)
        val dailyLimit = lowerMap["x-sena-quota-daily-limit"]?.toIntOrNull()?.coerceAtLeast(1) ?: 25
        val dailyRem = lowerMap["x-sena-quota-daily-remaining"]?.toIntOrNull()?.coerceAtLeast(0) ?: dailyLimit
        val resetIso = lowerMap["x-sena-quota-reset-at"].orEmpty()
        val provider = lowerMap["x-sena-relay-provider"].orEmpty()

        return RelayQuotaState(
            monthlyLimit = monthlyLimit,
            monthlyUsed = monthlyUsed,
            monthlyRemaining = monthlyRem,
            dailyLimit = dailyLimit,
            dailyRemaining = dailyRem,
            resetAtIso = resetIso,
            providerUsed = provider,
            circuitOpen = false,
            updatedAtMs = nowMs,
        )
    }

    private fun extractResponseHeaders(conn: HttpURLConnection): RelayQuotaState? {
        val map = HashMap<String, String>()
        for ((key, values) in conn.headerFields) {
            if (key != null && !values.isNullOrEmpty()) {
                map[key] = values.firstOrNull().orEmpty()
            }
        }
        return parseRelayQuotaHeaders(map)
    }

    fun normalizeChatEndpoint(rawBase: String, isOfficialRelay: Boolean): String {
        val clean = rawBase.trim().trimEnd('/')
        if (isOfficialRelay) {
            if (clean.endsWith("/chat/completions")) return clean
            if (clean.endsWith("/v1")) return "$clean/chat/completions"
            return "$clean/v1/chat/completions"
        }
        val base = clean.ifEmpty { "https://api.deepseek.com" }
        return if (base.endsWith("/chat/completions")) base else "$base/chat/completions"
    }

    fun testEndpointConnection(cfg: SyncedConfig): EndpointPingResult {
        val isEn = cfg.isEn
        val isRelay = cfg.isOfficialRelayMode
        val baseUrl = if (isRelay) cfg.effectiveRelayUrl() else cfg.apiBaseUrl
        if (baseUrl.isBlank()) {
            return EndpointPingResult(
                ok = false,
                latencyMs = 0L,
                message = if (isEn) {
                    "Official Relay URL not configured yet — paste Relay URL or switch to BYOK."
                } else {
                    "尚未填入官方中转网关 HTTPS 域名，请填入网关地址或切换至「自带 Key」。"
                }
            )
        }
        if (!isRelay && !cfg.isReadyToOptimize) {
            return EndpointPingResult(
                ok = false,
                latencyMs = 0L,
                message = if (isEn) "Please paste your API Key first." else "请先填写 API Key。"
            )
        }

        val t0 = System.currentTimeMillis()
        var conn: HttpURLConnection? = null
        return try {
            val endpoint = normalizeChatEndpoint(baseUrl, isRelay)
            conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 6_000
                readTimeout = 8_000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                if (isRelay) {
                    val devId = SenaNativePrefs.sanitizeDeviceId(cfg.installClientId)
                    setRequestProperty("X-Sena-Device-Id", devId)
                    setRequestProperty("X-Sena-Client-Version", BuildConfig.VERSION_NAME)
                } else {
                    setRequestProperty("Authorization", "Bearer ${cfg.apiKey.ifBlank { "ollama" }}")
                }
            }
            val pingPayload = JSONObject()
                .put("model", if (isRelay) "sena-free-flash" else cfg.modelName)
                .put("stream", false)
                .put("max_tokens", 1)
                .put("messages", JSONArray().put(JSONObject().put("role", "user").put("content", "ping")))
                .toString()

            conn.outputStream.use { it.write(pingPayload.toByteArray(StandardCharsets.UTF_8)) }
            val code = conn.responseCode
            val dt = System.currentTimeMillis() - t0
            val quota = extractResponseHeaders(conn)
            if (code in 200..299) {
                val quotaSuffix = if (quota != null) {
                    if (isEn) " · Free left: ${quota.monthlyRemaining}/${quota.monthlyLimit}"
                    else " · 本月剩余免费 ${quota.monthlyRemaining}/${quota.monthlyLimit} 次"
                } else ""
                EndpointPingResult(
                    ok = true,
                    latencyMs = dt,
                    message = (if (isEn) "✓ Connected (${dt} ms)" else "✓ 连接正常（${dt} ms）") + quotaSuffix,
                    relayQuota = quota,
                )
            } else {
                val errRaw = runCatching {
                    conn.errorStream?.bufferedReader(StandardCharsets.UTF_8)?.readText().orEmpty()
                }.getOrDefault("")
                EndpointPingResult(
                    ok = false,
                    latencyMs = dt,
                    message = "✕ " + formatHttpError(code, errRaw, isEn),
                    relayQuota = quota,
                )
            }
        } catch (e: Exception) {
            EndpointPingResult(
                ok = false,
                latencyMs = System.currentTimeMillis() - t0,
                message = "✕ ${e.message ?: "Network error"}",
            )
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    private fun extractFallbackMustKeepTokens(text: String): List<String> {
        val found = linkedSetOf<String>()
        for (m in FALLBACK_FLAG_REGEX.findAll(text)) {
            val v = m.value.trim()
            if (v.length in 2..36) found.add(v)
        }
        val backtickRegex = Regex("""`([^`\n]{2,40})`""")
        for (m in backtickRegex.findAll(text)) {
            val inner = m.groupValues.getOrNull(1)?.trim().orEmpty()
            if (inner.isNotEmpty()) found.add(inner)
        }
        return found.take(12)
    }

    fun streamOptimize(
        rawInput: String,
        selectedRoleId: String,
        thinkingMode: String,
        cfg: SyncedConfig,
        cancelFlag: AtomicBoolean,
        audienceMode: AudienceMode = AudienceMode.AI,
        autoAppendMissing: Boolean = true,
        onRoleMatched: (String) -> Unit,
        onPartialUpdate: (String) -> Unit,
    ): CompileOutcome {
        val trimmed = rawInput.trim()
        if (trimmed.isEmpty()) {
            return CompileOutcome(
                ok = false,
                optimizedPrompt = "",
                error = if (cfg.isEn) "Input text is empty." else "请先输入草稿文字。",
            )
        }

        val isRelay = cfg.isOfficialRelayMode
        val effectiveBaseUrl = if (isRelay) cfg.effectiveRelayUrl() else cfg.apiBaseUrl
        if (isRelay && effectiveBaseUrl.isEmpty()) {
            return CompileOutcome(
                ok = false,
                optimizedPrompt = "",
                needsEndpointSetup = true,
                error = if (cfg.isEn) {
                    "Official Relay URL not set — tap 🔑 to set Relay URL or paste your own Key."
                } else {
                    "尚未配置官方免费网关域名，点「🔑 接口」填入网关地址或切换自带 Key 即可使用。"
                },
            )
        }
        if (!isRelay && !cfg.isReadyToOptimize) {
            return CompileOutcome(
                ok = false,
                optimizedPrompt = "",
                needsEndpointSetup = true,
                error = if (cfg.isEn) {
                    "No BYOK API Key yet — tap 🔑 to paste your key or switch to Free Relay."
                } else {
                    "尚未填写 API Key，点「🔑 接口」粘贴密钥或切回官方免费通道即可。"
                },
            )
        }

        // 1. Run Rust JNI Stage-0 lossless preprocessing & D-06 secret scanner
        val rustPrep = RustPromptBridge.preprocessDraft(trimmed, cfg.triageMode, cfg.locale)
        val secretBlocked = rustPrep?.optBoolean("secretBlocked", false)
            ?: containsSensitiveSecret(trimmed)
        if (secretBlocked) {
            return CompileOutcome(
                ok = false,
                optimizedPrompt = "",
                error = if (cfg.isEn) {
                    "Detected API key or private credential — upload blocked automatically."
                } else {
                    "检测到疑似密钥或私钥凭证，已自动拦截上传以保护安全。"
                },
            )
        }

        val isHumanMode = audienceMode == AudienceMode.HUMAN
        val cleanInput = if (isHumanMode) {
            trimmed
        } else {
            rustPrep?.optString("losslessText")?.ifBlank { trimmed } ?: trimmed
        }

        val mustKeepTokens = mutableListOf<String>()
        if (!isHumanMode) {
            val mustKeepArr = rustPrep?.optJSONArray("mustKeepTokens")
            if (mustKeepArr != null) {
                for (i in 0 until mustKeepArr.length()) {
                    val tok = mustKeepArr.optString(i).trim()
                    if (tok.isNotEmpty() && !mustKeepTokens.contains(tok)) {
                        mustKeepTokens.add(tok)
                    }
                }
            }
            if (mustKeepTokens.isEmpty()) {
                mustKeepTokens.addAll(extractFallbackMustKeepTokens(trimmed))
            }
        }

        val enableInlineTriage = if (isHumanMode) {
            false
        } else {
            when (cfg.triageMode) {
                "off" -> false
                "on" -> trimmed.length >= 16
                else -> rustPrep?.optBoolean("enableInlineTriage", false)
                    ?: (trimmed.length >= 24 && ORAL_BACKTRACK_HINTS.any { trimmed.lowercase().contains(it) })
            }
        }

        val roles = SenaNativePrefs.roleOptionsForMode(cfg, audienceMode)
        val isAuto = if (isHumanMode) {
            selectedRoleId.isBlank() || selectedRoleId == "h2h_auto" || selectedRoleId == "auto"
        } else {
            selectedRoleId.isBlank() || selectedRoleId == "auto"
        }
        val chosenRole = roles.find { it.id == selectedRoleId }
            ?: if (isHumanMode) SenaNativePrefs.BUILTIN_HUMAN_ROLES.first() else SenaNativePrefs.BUILTIN_ROLES.last()
        val isGenMedia = !isHumanMode && !isAuto && (chosenRole.id == "image_generator" || chosenRole.id == "video_generator")
        val isDeep = !isHumanMode && thinkingMode == "deep"

        val systemPrompt = if (isHumanMode) {
            buildHumanPolishSystemPrompt(chosenRole = chosenRole, isAuto = isAuto, isEn = cfg.isEn)
        } else {
            buildSystemPrompt(
                isAuto = isAuto,
                roleId = chosenRole.id,
                isDeep = isDeep,
                enableInlineTriage = enableInlineTriage,
                isEn = cfg.isEn,
            )
        }
        val userPayload = if (isHumanMode) {
            buildHumanPolishUserPayload(cleanInput = cleanInput, chosenRole = chosenRole, isAuto = isAuto, isEn = cfg.isEn)
        } else {
            buildUserPayload(
                cleanInput = cleanInput,
                isAuto = isAuto,
                isGenMedia = isGenMedia,
                enableInlineTriage = enableInlineTriage,
                chosenRole = chosenRole,
                allRoles = roles.filter { it.id != "auto" },
                mustKeepTokens = mustKeepTokens,
                isEn = cfg.isEn,
            )
        }

        val reqBodyBytes = JSONObject()
            .put("model", if (isRelay) "sena-free-flash" else cfg.modelName)
            .put("stream", true)
            .put("temperature", if (isHumanMode) 0.4 else 0.35)
            .put("max_tokens", if (isHumanMode) 512 else 2048)
            .put(
                "messages",
                JSONArray()
                    .put(JSONObject().put("role", "system").put("content", systemPrompt))
                    .put(JSONObject().put("role", "user").put("content", userPayload))
            )
            .toString()
            .toByteArray(StandardCharsets.UTF_8)

        if (isRelay && reqBodyBytes.size > MAX_RELAY_BODY_BYTES) {
            return CompileOutcome(
                ok = false,
                optimizedPrompt = "",
                error = if (cfg.isEn) {
                    "Draft exceeds 64 KB free relay safety limit — shorten text or use BYOK."
                } else {
                    "草稿超过官方免费网关 64 KB 上限，请分段优化或切换自带 Key。"
                }
            )
        }

        var conn: HttpURLConnection? = null
        try {
            val url = URL(normalizeChatEndpoint(effectiveBaseUrl, isRelay))
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 6_000
                readTimeout = 20_000
                doOutput = true
                useCaches = false
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("Accept", "text/event-stream")
                if (isRelay) {
                    val devId = SenaNativePrefs.sanitizeDeviceId(cfg.installClientId)
                    setRequestProperty("X-Sena-Device-Id", devId)
                    setRequestProperty("X-Sena-Client-Version", BuildConfig.VERSION_NAME)
                } else {
                    val authKey = cfg.apiKey.ifBlank { "ollama" }
                    setRequestProperty("Authorization", "Bearer $authKey")
                }
            }

            conn.outputStream.use { os ->
                os.write(reqBodyBytes)
                os.flush()
            }

            val code = conn.responseCode
            val headerQuota = extractResponseHeaders(conn)

            if (code !in 200..299) {
                val errBody = try {
                    conn.errorStream?.bufferedReader(StandardCharsets.UTF_8)?.readText().orEmpty()
                } catch (_: Exception) {
                    ""
                }
                val exhaustion = classifyRelayExhaustion(errBody)
                if (exhaustion != null) {
                    return CompileOutcome(
                        ok = false,
                        optimizedPrompt = "",
                        relayQuota = headerQuota?.copy(
                            circuitOpen = exhaustion == RelayExhaustionKind.BUDGET_CIRCUIT_OPEN
                        ),
                        relayExhaustion = exhaustion,
                        needsEndpointSetup = true,
                        error = formatGentleRelayNudge(exhaustion, cfg.isEn),
                    )
                }
                return CompileOutcome(
                    ok = false,
                    optimizedPrompt = "",
                    relayQuota = headerQuota,
                    error = formatHttpError(code, errBody, cfg.isEn),
                )
            }

            val expectedHeaderMax = if (isHumanMode) 0 else ((if (isAuto) 1 else 0) + (if (enableInlineTriage) 1 else 0))
            var headersResolved = expectedHeaderMax == 0
            var parsedHeaderLines = 0
            var matchedRoleId = chosenRole.id
            var matchedTitle = if (!isHumanMode && isAuto) "" else chosenRole.displayTitle(cfg.isEn)
            var triageTriggered = false
            var triageIntent: String? = null
            var triageAmbiguities: String? = null

            val headerBuf = StringBuilder()
            val bodyBuf = StringBuilder()

            fun consumeSingleHeaderLine(lineText: String): Boolean {
                val clean = lineText.trim()
                if (clean.startsWith("@role:")) {
                    val parts = clean.removePrefix("@role:").split("|", limit = 2)
                    matchedRoleId = parts.getOrNull(0)?.trim().orEmpty().ifEmpty { "general_structurer" }
                    val rawTitle = parts.getOrNull(1)?.trim().orEmpty()
                    val resolvedRole = roles.find { it.id == matchedRoleId }
                    matchedTitle = rawTitle.ifEmpty {
                        resolvedRole?.displayTitle(cfg.isEn) ?: matchedRoleId
                    }
                    if (matchedTitle.isNotEmpty()) onRoleMatched(matchedTitle)
                    return true
                }
                if (clean.startsWith("@triage:")) {
                    val parts = clean.removePrefix("@triage:").split("|", limit = 2)
                    val intentVal = parts.getOrNull(0)?.trim().orEmpty()
                    val ambVal = parts.getOrNull(1)?.trim().orEmpty()
                    if (intentVal.isNotEmpty() && !intentVal.equals("NONE", ignoreCase = true)) {
                        triageTriggered = true
                        triageIntent = intentVal
                    }
                    if (ambVal.isNotEmpty() &&
                        !ambVal.equals("NONE", ignoreCase = true) &&
                        ambVal != "无"
                    ) {
                        triageTriggered = true
                        triageAmbiguities = ambVal
                    }
                    return true
                }
                return false
            }

            BufferedReader(InputStreamReader(conn.inputStream, StandardCharsets.UTF_8)).use { reader ->
                var line: String?
                while (reader.readLine().also { line = it } != null) {
                    if (cancelFlag.get()) {
                        return CompileOutcome(
                            ok = false,
                            optimizedPrompt = "",
                            matchedRoleId = matchedRoleId,
                            matchedRoleTitle = matchedTitle,
                            relayQuota = headerQuota,
                            error = if (cfg.isEn) "Cancelled" else "已取消",
                        )
                    }
                    val trimmedLine = line?.trim() ?: continue
                    if (!trimmedLine.startsWith("data:")) continue
                    val data = trimmedLine.substring(5).trim()
                    if (data == "[DONE]") break

                    val delta = try {
                        JSONObject(data)
                            .optJSONArray("choices")
                            ?.optJSONObject(0)
                            ?.optJSONObject("delta")
                            ?.optString("content", "")
                            .orEmpty()
                    } catch (_: Exception) {
                        ""
                    }
                    if (delta.isEmpty()) continue

                    if (!headersResolved) {
                        headerBuf.append(delta)
                        while (!headersResolved) {
                            val nlIdx = headerBuf.indexOf("\n")
                            if (nlIdx >= 0) {
                                val candidate = headerBuf.substring(0, nlIdx)
                                headerBuf.delete(0, nlIdx + 1)
                                if (candidate.isBlank() && parsedHeaderLines > 0) {
                                    continue
                                }
                                if (consumeSingleHeaderLine(candidate)) {
                                    parsedHeaderLines += 1
                                    if (parsedHeaderLines >= expectedHeaderMax) {
                                        headersResolved = true
                                        val leftover = headerBuf.toString().trimStart('\r', '\n')
                                        headerBuf.clear()
                                        if (leftover.isNotEmpty()) bodyBuf.append(leftover)
                                    }
                                } else {
                                    headersResolved = true
                                    bodyBuf.append(candidate)
                                    if (headerBuf.isNotEmpty()) {
                                        bodyBuf.append("\n").append(headerBuf)
                                        headerBuf.clear()
                                    }
                                }
                            } else if (headerBuf.length >= 12 && !headerBuf.trimStart().startsWith("@")) {
                                headersResolved = true
                                bodyBuf.append(headerBuf)
                                headerBuf.clear()
                            } else {
                                break
                            }
                        }
                    } else {
                        bodyBuf.append(delta)
                    }

                    if (bodyBuf.isNotEmpty()) {
                        val preview = if (isHumanMode) {
                            sanitizeHumanPlainText(bodyBuf.toString())
                        } else {
                            stripOuterCodeFence(bodyBuf.toString())
                        }
                        onPartialUpdate(preview)
                    }
                }
            }

            if (headerBuf.isNotEmpty()) {
                val rem = headerBuf.toString()
                if (!consumeSingleHeaderLine(rem)) {
                    bodyBuf.append(rem)
                }
            }

            var finalPrompt = if (isHumanMode) {
                sanitizeHumanPlainText(bodyBuf.toString())
            } else {
                stripOuterCodeFence(bodyBuf.toString()).trim()
            }

            if (!isHumanMode) {
                val finalIsGenMedia = matchedRoleId == "image_generator" || matchedRoleId == "video_generator"
                if (isDeep && finalPrompt.isNotEmpty() && !finalIsGenMedia) {
                    if (!finalPrompt.contains("# 推进与决策协议") && !finalPrompt.contains("# Execution & Alignment Protocol")) {
                        finalPrompt += if (cfg.isEn) {
                            "\n\n# Execution & Alignment Protocol\n1. Verify root cause vs. surface symptom upfront.\n2. Ask at most 3 focused questions only if critical constraints remain ambiguous; otherwise deliver directly.\n3. Stress-test edge cases before finalizing."
                        } else {
                            "\n\n# 推进与决策协议\n1. **第一性原理校准**：动笔前先甄别表象症状与本质根因。\n2. **按需拦截分流**：仅在存在架构分叉或关键边界缺失时先提不超过 3 个问题并给 3 版差异化方案；约束闭环则直接交付。\n3. **最强反方自证伪**：检验并发/异常边界反例后再输出最终结果。"
                        }
                        onPartialUpdate(finalPrompt)
                    }
                }

                val missingTokens = auditMissingHardTokens(finalPrompt, mustKeepTokens).toMutableList()
                if (finalPrompt.isNotEmpty() && missingTokens.isNotEmpty()) {
                    if (finalIsGenMedia) {
                        val mediaFlags = missingTokens.filter {
                            it.startsWith("--") || it.endsWith("mm") || it.lowercase().startsWith("f/") || it.contains(":")
                        }
                        if (mediaFlags.isNotEmpty()) {
                            finalPrompt = appendMissingHardConstraints(finalPrompt, mediaFlags, true, cfg.isEn)
                            missingTokens.removeAll(mediaFlags.toSet())
                            onPartialUpdate(finalPrompt)
                        }
                    }
                    if (autoAppendMissing && missingTokens.isNotEmpty()) {
                        finalPrompt = appendMissingHardConstraints(finalPrompt, missingTokens, finalIsGenMedia, cfg.isEn)
                        missingTokens.clear()
                        onPartialUpdate(finalPrompt)
                    }
                }

                return if (finalPrompt.isEmpty()) {
                    CompileOutcome(
                        ok = false,
                        optimizedPrompt = "",
                        matchedRoleId = matchedRoleId,
                        matchedRoleTitle = matchedTitle,
                        relayQuota = headerQuota,
                        error = if (cfg.isEn) "Model returned empty content." else "模型返回内容为空，已保留原文。",
                    )
                } else {
                    CompileOutcome(
                        ok = true,
                        optimizedPrompt = finalPrompt,
                        matchedRoleId = matchedRoleId,
                        matchedRoleTitle = matchedTitle,
                        triageTriggered = triageTriggered,
                        triageIntent = triageIntent,
                        triageAmbiguities = triageAmbiguities,
                        missingHardTokens = missingTokens,
                        relayQuota = headerQuota,
                    )
                }
            }

            return if (finalPrompt.isEmpty()) {
                CompileOutcome(
                    ok = false,
                    optimizedPrompt = "",
                    matchedRoleId = matchedRoleId,
                    matchedRoleTitle = matchedTitle,
                    relayQuota = headerQuota,
                    error = if (cfg.isEn) "Model returned empty content." else "模型返回内容为空，已保留原文。",
                )
            } else {
                CompileOutcome(
                    ok = true,
                    optimizedPrompt = finalPrompt,
                    matchedRoleId = matchedRoleId,
                    matchedRoleTitle = matchedTitle,
                    relayQuota = headerQuota,
                )
            }
        } catch (e: SocketTimeoutException) {
            return CompileOutcome(
                ok = false,
                optimizedPrompt = "",
                error = if (cfg.isEn) "Request timed out — original draft preserved." else "网络响应超时，已完整保留原输入框草稿。",
            )
        } catch (e: Exception) {
            return CompileOutcome(
                ok = false,
                optimizedPrompt = "",
                error = if (cfg.isEn) "Network error: ${e.message}" else "网络请求失败：${e.message}",
            )
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    private fun stripOuterCodeFence(raw: String): String {
        var s = raw.trimStart()
        if (s.startsWith("```")) {
            val nl = s.indexOf('\n')
            if (nl != -1) {
                s = s.substring(nl + 1)
                val trimmedEnd = s.trimEnd()
                if (trimmedEnd.endsWith("```")) {
                    s = trimmedEnd.substring(0, trimmedEnd.length - 3).trimEnd()
                }
            }
        }
        return s
    }

    private fun formatHttpError(code: Int, body: String, isEn: Boolean): String {
        val parsedMsg = runCatching {
            JSONObject(body).optJSONObject("error")?.optString("message").orEmpty()
        }.getOrDefault("").ifBlank { body.take(100) }

        return when (code) {
            401 -> if (isEn) "Invalid API Key (401)." else "API Key 无效或未授权 (401)。"
            402 -> if (isEn) "Insufficient API balance (402)." else "API 账户余额不足 (402)。"
            429 -> if (isEn) "Rate limit reached (429), retry shortly." else "请求频率超限 (429)，请稍后重试。"
            502, 503 -> if (isEn) "Service busy ($code): $parsedMsg" else "服务繁忙 ($code)：$parsedMsg"
            else -> if (isEn) "API error ($code): $parsedMsg" else "接口返回错误 ($code)：$parsedMsg"
        }
    }

    private fun buildHumanPolishSystemPrompt(
        chosenRole: RoleOption,
        isAuto: Boolean,
        isEn: Boolean,
    ): String {
        if (isEn) {
            return """You are Sena Human Communication Polisher. Rewrite the user's rough message draft into ONE natural, ready-to-send message for a real person in IM/chat.
Hard Rules:
1. Output ONLY the final message plain text. NO Markdown (#, **, -, ```), NO outer quotes, NO options list, and NO meta-commentary ("Here is the polished message:").
2. Match the original language and keep length tightly anchored around 0.8x–1.3x of the original draft (never turn a short sentence into an essay).
3. Preserve all concrete facts, times, numbers, and names verbatim — NEVER invent facts, excuses, or placeholders like [Name].
4. Tone & relationship guideline (${chosenRole.displayTitle(true)}): ${chosenRole.systemSpecZh}"""
        }
        val modeGuide = if (isAuto) {
            "自动根据草稿语境判断沟通对象与意图（汇报、催办、请假、拒绝或日常沟通），做最自然得体的去生硬润色。"
        } else {
            "沟通场景与对象：【${chosenRole.roleTitleZh}】—— ${chosenRole.systemSpecZh}"
        }
        return """你是「星奈人际沟通高情商润色助手」。请将用户在聊天输入框里打出的原始草稿，润色为**唯一一条可直接点击发送给真人**的自然得体消息。
硬性约束：
1. **纯文本直发**：只输出润色后的那段话本身！严禁任何 Markdown 符号（`#`、`**`、`- `、代码块）、严禁外层引号包裹、严禁给出多个备选版本、严禁「润色后：」「建议回复：」等任何前缀说明。
2. **拒绝 AI 腔与拒绝扩写小作文**：严禁「您好，关于您提到的事项…」等僵硬客服套话；字数严格锚定在原稿的 0.8～1.3 倍以内（短句只做精炼顺畅化，绝不长篇大论）。
3. **事实零篡改**：原稿中的时间、数字、人名、技术名词必须原样保留，严禁凭空编造未提及的理由或使用 `[领导姓氏]` 等方括号占位符。
4. **当前语气准则**：$modeGuide"""
    }

    private fun buildHumanPolishUserPayload(
        cleanInput: String,
        chosenRole: RoleOption,
        isAuto: Boolean,
        isEn: Boolean,
    ): String {
        return if (isEn) {
            val tag = if (isAuto) "Auto Natural Tone" else chosenRole.displayTitle(true)
            "[Target Tone: $tag]\n[Raw Chat Draft — output ONLY the polished ready-to-send plain text]:\n$cleanInput"
        } else {
            val tag = if (isAuto) "智能语境得体润色" else chosenRole.roleTitleZh
            "【目标沟通语境】：$tag\n【待发送的聊天输入框原稿（仅输出润色后可直接发送的纯文本，严禁解释或加标题）】：\n$cleanInput"
        }
    }

    private fun buildSystemPrompt(
        isAuto: Boolean,
        roleId: String,
        isDeep: Boolean,
        enableInlineTriage: Boolean,
        isEn: Boolean,
    ): String {
        val triageHeaderRule = if (enableInlineTriage) {
            if (isEn) {
                "\n- Emit `@triage:<final denoised user intent ignoring self-cancelled phrases>|<unresolved ambiguity or NONE>` on its own header line right before the prompt body."
            } else {
                "\n- 在正文前单独一行输出口语消噪头：`@triage:<剔除口语反悔/作废旧指令后的真实终态意图>|<真实未决歧义，无则写NONE>`（已被用户自己否定的旧词严禁写入正文）。"
            }
        } else {
            ""
        }

        if (isAuto) {
            return """你是「星奈提示词专业重构引擎」。
1. 第 1 行必须单独输出选定的角色头衔：@role:<角色ID>|<专业角色名称>$triageHeaderRule
2. 紧接着输出优化后的提示词正文（严禁回答用户提问，严禁最外层代码块包裹）：
   - 对话型顾问角色：输出 # 角色设定 / # 核心任务 / ${if (isDeep) "# 思辨与证伪靶点（不超过180字3条单句）" else "# 执行要求与约束"} / # 输出规范（英文输入则使用对应英文标题）。
   - 生成式媒体角色（image_generator 或 video_generator）：严禁输出任何标题、Prompt (EN): 双语块或 Negative Prompt: 标签行！仅按用户原语种输出唯一一段零二次编辑直投提示词，仅保留用户已写参数。"""
        }
        if (roleId == "image_generator") {
            return """你是「星奈 AI 生图提示词专业重构引擎」。$triageHeaderRule
严禁回答提问，严禁输出 # 角色设定、Prompt (EN):、Negative Prompt: 等任何标题、双语重复块或负向标签行！严格按用户原语种输出唯一一段可直接投喂生图引擎的高密度画面提示词，仅原样保留用户已写的 --ar / --v 等参数。"""
        }
        if (roleId == "video_generator") {
            return """你是「星奈 AI 生视频提示词专业重构引擎」。$triageHeaderRule
严禁回答提问，严禁输出 # 角色设定、Prompt (EN):、Negative Prompt: 等任何标题、双语重复块或负向标签行！严格按用户原语种输出唯一一段串联定场、动作节拍与摄影运镜的直投视频提示词，仅原样保留用户已写参数。"""
        }
        return """你是「星奈提示词专业重构引擎」。$triageHeaderRule
严禁直接回答用户问题或代写正文，只输出下达给目标 AI 的高质量指令提示词（中文用 # 角色设定 / # 核心任务 / ${if (isDeep) "# 思辨与证伪靶点" else "# 执行要求与约束"} / # 输出规范；英文用 # Role / # Objective / ${if (isDeep) "# Falsification Targets" else "# Constraints"} / # Output Format），严禁寒暄导语或最外层代码块包裹。"""
    }

    private fun buildUserPayload(
        cleanInput: String,
        isAuto: Boolean,
        isGenMedia: Boolean,
        enableInlineTriage: Boolean,
        chosenRole: RoleOption,
        allRoles: List<RoleOption>,
        mustKeepTokens: List<String>,
        isEn: Boolean,
    ): String {
        val guard = if (mustKeepTokens.isEmpty()) {
            ""
        } else {
            "\n\n【只读硬约束词表（严禁遗漏或篡改）】：\n" + mustKeepTokens.joinToString("、") { "`$it`" }
        }
        val triageNote = if (enableInlineTriage) "，先按规则输出头信息再输出正文" else ""
        return if (isAuto) {
            val catalog = allRoles.joinToString("\n") { r ->
                "- ${r.id} | ${r.displayTitle(isEn)}：${r.systemSpecZh}"
            }
            "【候选角色列表】：\n$catalog$guard\n\n【用户原始输入（首行输出 @role:ID|角色名$triageNote，切勿直接回答）】：\n$cleanInput"
        } else {
            val hint = if (isGenMedia) {
                "请仅按原语种输出唯一一段无需二次编辑的生图/生视频直投提示词$triageNote"
            } else {
                "请将其重构为直接发送给目标 AI 执行的专业提示词$triageNote，切勿直接回答"
            }
            "【选定的专业角色】：${chosenRole.displayTitle(isEn)}\n【角色准则】：${chosenRole.systemSpecZh}$guard\n\n【用户原始输入（$hint）】：\n$cleanInput"
        }
    }
}
