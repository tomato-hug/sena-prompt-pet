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
    val matchedRoleTitle: String,
    val error: String? = null,
)

/**
 * Shared prompt compiler powering `ProcessTextOptimizeActivity`, `SenaFloatingBadgeService`,
 * and `SenaCompanionImeService`.
 *
 * Combines `< 1ms` Rust JNI Stage-0 preprocessing & D-06 secret protection with real-time
 * token-by-token SSE streaming (`onPartialUpdate`) so native Android sheets and keyboard bars
 * render live streaming text with instant cancellation support.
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

    fun containsSensitiveSecret(text: String): Boolean {
        val trimmed = text.trim()
        if (trimmed.contains("-----BEGIN ") && trimmed.contains("PRIVATE KEY-----")) {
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
        onRoleMatched: (String) -> Unit,
        onPartialUpdate: (String) -> Unit,
    ): CompileOutcome {
        val trimmed = rawInput.trim()
        if (trimmed.isEmpty()) {
            return CompileOutcome(
                ok = false,
                optimizedPrompt = "",
                matchedRoleTitle = "",
                error = if (cfg.isEn) "Input text is empty." else "请先输入或选中需要优化的内容。",
            )
        }
        if (!cfg.hasApiKey) {
            return CompileOutcome(
                ok = false,
                optimizedPrompt = "",
                matchedRoleTitle = "",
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
                matchedRoleTitle = "",
                error = if (cfg.isEn) {
                    "Detected API key or private credential — upload blocked automatically."
                } else {
                    "检测到疑似密钥或私钥凭证，已自动拦截上传以保护安全。"
                },
            )
        }

        val cleanInput = rustPrep?.optString("losslessText")?.ifBlank { trimmed } ?: trimmed
        val mustKeepArr = rustPrep?.optJSONArray("mustKeepTokens")
        val mustKeepTokens = mutableListOf<String>()
        if (mustKeepArr != null) {
            for (i in 0 until mustKeepArr.length()) {
                val tok = mustKeepArr.optString(i)
                if (tok.isNotBlank()) mustKeepTokens.add(tok)
            }
        }

        val roles = SenaNativePrefs.allRoleOptions(cfg)
        val isAuto = selectedRoleId.isBlank() || selectedRoleId == "auto"
        val chosenRole = roles.find { it.id == selectedRoleId }
            ?: SenaNativePrefs.BUILTIN_ROLES.last()
        val isGenMedia = !isAuto && (chosenRole.id == "image_generator" || chosenRole.id == "video_generator")
        val isDeep = thinkingMode == "deep"

        val systemPrompt = buildSystemPrompt(isAuto, chosenRole.id, isDeep)
        val userPayload = buildUserPayload(
            cleanInput = cleanInput,
            isAuto = isAuto,
            isGenMedia = isGenMedia,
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
                    matchedRoleTitle = "",
                    error = formatHttpError(code, errBody, cfg.isEn),
                )
            }

            var roleHeaderResolved = !isAuto
            var matchedRoleId = chosenRole.id
            var matchedTitle = if (isAuto) "" else chosenRole.displayTitle(cfg.isEn)
            val headerBuf = StringBuilder()
            val bodyBuf = StringBuilder()

            BufferedReader(InputStreamReader(conn.inputStream, StandardCharsets.UTF_8)).use { reader ->
                var line: String?
                while (reader.readLine().also { line = it } != null) {
                    if (cancelFlag.get()) {
                        return CompileOutcome(false, "", matchedTitle, if (cfg.isEn) "Cancelled" else "已取消")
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

                    if (!roleHeaderResolved) {
                        headerBuf.append(delta)
                        val nlIdx = headerBuf.indexOf("\n")
                        if (nlIdx >= 0) {
                            val firstLine = headerBuf.substring(0, nlIdx).trim()
                            val rest = headerBuf.substring(nlIdx + 1).trimStart('\r', '\n')
                            headerBuf.clear()
                            roleHeaderResolved = true
                            if (firstLine.startsWith("@role:")) {
                                val parts = firstLine.removePrefix("@role:").split("|", limit = 2)
                                matchedRoleId = parts.getOrNull(0)?.trim().orEmpty().ifEmpty { "general_structurer" }
                                matchedTitle = parts.getOrNull(1)?.trim().orEmpty()
                                if (matchedTitle.isNotEmpty()) onRoleMatched(matchedTitle)
                                if (rest.isNotEmpty()) bodyBuf.append(rest)
                            } else {
                                bodyBuf.append(firstLine)
                                if (rest.isNotEmpty()) bodyBuf.append("\n").append(rest)
                            }
                        } else if (headerBuf.length >= 10 && !headerBuf.trimStart().startsWith("@")) {
                            roleHeaderResolved = true
                            bodyBuf.append(headerBuf)
                            headerBuf.clear()
                        }
                    } else {
                        bodyBuf.append(delta)
                    }

                    if (bodyBuf.isNotEmpty()) {
                        onPartialUpdate(stripOuterCodeFence(bodyBuf.toString()))
                    }
                }
            }

            if (headerBuf.isNotEmpty() && !headerBuf.trim().startsWith("@role:")) {
                bodyBuf.append(headerBuf)
            }

            var finalPrompt = stripOuterCodeFence(bodyBuf.toString()).trim()
            if (isDeep && finalPrompt.isNotEmpty() && matchedRoleId != "image_generator" && matchedRoleId != "video_generator") {
                if (!finalPrompt.contains("# 推进与决策协议") && !finalPrompt.contains("# Execution & Alignment Protocol")) {
                    finalPrompt += if (cfg.isEn) {
                        "\n\n# Execution & Alignment Protocol\n1. Check root cause vs. symptom upfront.\n2. Ask at most 3 focused questions only if critical constraints are ambiguous; otherwise deliver directly.\n3. Stress-test edge cases before finalizing."
                    } else {
                        "\n\n# 推进与决策协议\n1. **第一性原理校准**：动笔前先甄别表象症状与本质根因。\n2. **按需拦截分流**：仅在存在架构分叉或关键边界缺失时先提不超过 3 个问题并给 3 版差异化方案；约束闭环则直接交付。\n3. **最强反方自证伪**：检验并发/异常边界反例后再输出最终结果。"
                    }
                    onPartialUpdate(finalPrompt)
                }
            }

            return if (finalPrompt.isEmpty()) {
                CompileOutcome(
                    ok = false,
                    optimizedPrompt = "",
                    matchedRoleTitle = matchedTitle,
                    error = if (cfg.isEn) "Model returned empty content." else "模型返回内容为空，已保留原文。",
                )
            } else {
                CompileOutcome(
                    ok = true,
                    optimizedPrompt = finalPrompt,
                    matchedRoleTitle = matchedTitle,
                )
            }
        } catch (e: Exception) {
            return CompileOutcome(
                ok = false,
                optimizedPrompt = "",
                matchedRoleTitle = "",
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

    private fun buildSystemPrompt(isAuto: Boolean, roleId: String, isDeep: Boolean): String {
        if (isAuto) {
            return """你是「星奈提示词专业重构引擎」。
1. 第 1 行必须单独输出选定的角色头衔：@role:<角色ID>|<专业角色名称>
2. 第 2 行起输出优化后的提示词正文（严禁回答用户提问，严禁最外层代码块包裹）：
   - 对话型顾问角色：输出 # 角色设定 / # 核心任务 / ${if (isDeep) "# 思辨与证伪靶点（≤180字3条单句）" else "# 执行要求与约束"} / # 输出规范。
   - 生成式媒体角色（image_generator 或 video_generator）：严禁输出任何标题、Prompt (EN): 双语块或 Negative Prompt: 标签行！仅按用户原语种输出唯一一段零二次编辑直投提示词，仅保留用户已写参数。"""
        }
        if (roleId == "image_generator") {
            return """你是「星奈 AI 生图提示词专业重构引擎」。严禁回答提问，严禁输出 # 角色设定、Prompt (EN):、Negative Prompt: 等任何标题、双语重复块或负向标签行！严格按用户原语种输出唯一一段可直接投喂生图引擎的高密度画面提示词，仅原样保留用户已写的 --ar / --v 等参数。"""
        }
        if (roleId == "video_generator") {
            return """你是「星奈 AI 生视频提示词专业重构引擎」。严禁回答提问，严禁输出 # 角色设定、Prompt (EN):、Negative Prompt: 等任何标题、双语重复块或负向标签行！严格按用户原语种输出唯一一段串联定场、动作节拍与摄影运镜的直投视频提示词，仅原样保留用户已写参数。"""
        }
        return """你是「星奈提示词专业重构引擎」。严禁直接回答用户问题或代写正文，只输出下达给目标 AI 的高质量指令提示词（中文用 # 角色设定 / # 核心任务 / ${if (isDeep) "# 思辨与证伪靶点" else "# 执行要求与约束"} / # 输出规范；英文用对应英文标题），严禁寒暄导语或最外层代码块包裹。"""
    }

    private fun buildUserPayload(
        cleanInput: String,
        isAuto: Boolean,
        isGenMedia: Boolean,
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
        return if (isAuto) {
            val catalog = allRoles.joinToString("\n") { r ->
                "- ${r.id} | ${r.displayTitle(isEn)}：${r.systemSpecZh}"
            }
            "【候选角色列表】：\n$catalog$guard\n\n【用户原始输入（首行输出 @role:ID|角色名，第二行起输出提示词正文，切勿直接回答）】：\n$cleanInput"
        } else {
            val hint = if (isGenMedia) {
                "请仅按原语种输出唯一一段无需二次编辑的生图/生视频直投提示词"
            } else {
                "请将其重构为直接发送给目标 AI 执行的专业提示词，切勿直接回答"
            }
            "【选定的专业角色】：${chosenRole.displayTitle(isEn)}\n【角色准则】：${chosenRole.systemSpecZh}$guard\n\n【用户原始输入（$hint）】：\n$cleanInput"
        }
    }
}
