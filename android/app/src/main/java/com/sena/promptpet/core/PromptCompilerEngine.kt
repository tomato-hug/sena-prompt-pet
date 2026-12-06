package com.sena.promptpet.core

import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.concurrent.atomic.AtomicBoolean

data class CompileOutcome(
    val ok: Boolean,
    val optimizedPrompt: String,
    val matchedRoleId: String = "general_structurer",
    val matchedRoleTitle: String = "",
    val triageTriggered: Boolean = false,
    val triageIntent: String? = null,
    val triageAmbiguities: String? = null,
    val missingHardTokens: List<String> = emptyList(),
    val error: String? = null,
)

/**
 * Shared prompt compiler powering `MainActivity`, `ProcessTextOptimizeActivity`,
 * `SenaFloatingBadgeService`, and `SenaCompanionImeService`.
 *
 * Combines `< 1ms` Rust JNI Stage-0 preprocessing & D-06 secret protection with:
 * - Zero-extra-RTT single-stream `@role:` & `@triage:` header parsing
 * - Real-time token-by-token SSE streaming (`onPartialUpdate`)
 * - Deterministic post-stream Hard-Token Fidelity Audit (`auditMissingHardTokens` / `appendMissingHardConstraints`)
 */
object PromptCompilerEngine {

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

    private fun normalizeEndpoint(rawBase: String): String {
        val clean = rawBase.trim().trimEnd('/')
        val base = clean.ifEmpty { "https://api.deepseek.com" }
        return if (base.endsWith("/chat/completions")) base else "$base/chat/completions"
    }

    fun streamOptimize(
        rawInput: String,
        selectedRoleId: String,
        thinkingMode: String,
        cfg: SyncedConfig,
        cancelFlag: AtomicBoolean,
        autoAppendMissing: Boolean = true,
        onRoleMatched: (String) -> Unit,
        onPartialUpdate: (String) -> Unit,
    ): CompileOutcome {
        val trimmed = rawInput.trim()
        if (trimmed.isEmpty()) {
            return CompileOutcome(
                ok = false,
                optimizedPrompt = "",
                error = if (cfg.isEn) "Input text is empty." else "请先输入或选中需要优化的内容。",
            )
        }
        if (!cfg.hasApiKey) {
            return CompileOutcome(
                ok = false,
                optimizedPrompt = "",
                error = if (cfg.isEn) {
                    "No API Key configured yet — open Sena app first to paste your key."
                } else {
                    "尚未配置模型 API Key，请先打开「星奈提示词」主应用完成配置。"
                },
            )
        }

        // 1. Run Rust JNI Stage-0 lossless preprocessing & D-06 secret scanner when available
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

        val cleanInput = rustPrep?.optString("losslessText")?.ifBlank { trimmed } ?: trimmed
        val mustKeepTokens = mutableListOf<String>()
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

        val enableInlineTriage = when (cfg.triageMode) {
            "off" -> false
            "on" -> trimmed.length >= 16
            else -> rustPrep?.optBoolean("enableInlineTriage", false)
                ?: (trimmed.length >= 24 && ORAL_BACKTRACK_HINTS.any { trimmed.lowercase().contains(it) })
        }

        val roles = SenaNativePrefs.allRoleOptions(cfg)
        val isAuto = selectedRoleId.isBlank() || selectedRoleId == "auto"
        val chosenRole = roles.find { it.id == selectedRoleId }
            ?: SenaNativePrefs.BUILTIN_ROLES.last()
        val isGenMedia = !isAuto && (chosenRole.id == "image_generator" || chosenRole.id == "video_generator")
        val isDeep = thinkingMode == "deep"

        val systemPrompt = buildSystemPrompt(
            isAuto = isAuto,
            roleId = chosenRole.id,
            isDeep = isDeep,
            enableInlineTriage = enableInlineTriage,
            isEn = cfg.isEn,
        )
        val userPayload = buildUserPayload(
            cleanInput = cleanInput,
            isAuto = isAuto,
            isGenMedia = isGenMedia,
            enableInlineTriage = enableInlineTriage,
            chosenRole = chosenRole,
            allRoles = roles.filter { it.id != "auto" },
            mustKeepTokens = mustKeepTokens,
            isEn = cfg.isEn,
        )

        var conn: HttpURLConnection? = null
        try {
            val url = URL(normalizeEndpoint(cfg.apiBaseUrl))
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 10_000
                readTimeout = 45_000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Accept", "text/event-stream")
                val authKey = cfg.apiKey.ifBlank { "ollama" }
                setRequestProperty("Authorization", "Bearer $authKey")
            }

            val reqBody = JSONObject()
                .put("model", cfg.modelName)
                .put("stream", true)
                .put("temperature", 0.35)
                .put(
                    "messages",
                    JSONArray()
                        .put(JSONObject().put("role", "system").put("content", systemPrompt))
                        .put(JSONObject().put("role", "user").put("content", userPayload))
                )
                .toString()

            conn.outputStream.use { os ->
                os.write(reqBody.toByteArray(StandardCharsets.UTF_8))
                os.flush()
            }

            val code = conn.responseCode
            if (code !in 200..299) {
                val errBody = try {
                    conn.errorStream?.bufferedReader(StandardCharsets.UTF_8)?.readText().orEmpty()
                } catch (_: Exception) {
                    ""
                }
                return CompileOutcome(
                    ok = false,
                    optimizedPrompt = "",
                    error = formatHttpError(code, errBody, cfg.isEn),
                )
            }

            val expectedHeaderMax = (if (isAuto) 1 else 0) + (if (enableInlineTriage) 1 else 0)
            var headersResolved = expectedHeaderMax == 0
            var parsedHeaderLines = 0
            var matchedRoleId = chosenRole.id
            var matchedTitle = if (isAuto) "" else chosenRole.displayTitle(cfg.isEn)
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
                        onPartialUpdate(stripOuterCodeFence(bodyBuf.toString()))
                    }
                }
            }

            if (headerBuf.isNotEmpty()) {
                val rem = headerBuf.toString()
                if (!consumeSingleHeaderLine(rem)) {
                    bodyBuf.append(rem)
                }
            }

            val finalIsGenMedia = matchedRoleId == "image_generator" || matchedRoleId == "video_generator"
            var finalPrompt = stripOuterCodeFence(bodyBuf.toString()).trim()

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

            // Post-stream Hard-Token Fidelity Audit
            var missingTokens = auditMissingHardTokens(finalPrompt, mustKeepTokens).toMutableList()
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
                )
            }
        } catch (e: Exception) {
            return CompileOutcome(
                ok = false,
                optimizedPrompt = "",
                error = if (cfg.isEn) "Network error: ${e.message}" else "网络请求失败：${e.message}",
            )
        } finally {
            conn?.disconnect()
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
        return when (code) {
            401 -> if (isEn) "Invalid API Key (401)." else "API Key 无效或未授权 (401)。"
            402 -> if (isEn) "Insufficient API balance (402)." else "API 账户余额不足 (402)。"
            429 -> if (isEn) "Rate limit reached (429), retry shortly." else "请求频率超限 (429)，请稍后重试。"
            else -> if (isEn) "API error ($code): ${body.take(100)}" else "接口返回错误 ($code)：${body.take(100)}"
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
