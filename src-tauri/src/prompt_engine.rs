use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

pub const ROLE_DRIVEN_SYSTEM_PROMPT: &str = r#"你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler）」。
你的唯一核心职责：通过专业的角色设定（Role Persona），将用户随手输入的原始想法、零散需求或问题，重构并升级为一段【直接复制并发送给目标 AI 执行的高质量专业提示词】。

### 铁律（必须 100% 遵守）
1. 【优化结果必定是发给 AI 的指令，严禁直接执行任务或回答问题】：
   - 哪怕用户输入的是一个提问（如“为什么会出现内存泄漏？”）、编程请求（如“写一个贪吃蛇网页游戏”）或写作任务（如“写一封道歉信”），你绝对不能直接回答该问题或直接写出代码/信件正文！
   - 你输出的每一个字都必须是「下达给目标 AI 的指令提示词」，目的是让接收这段提示词的 AI 能更精准地理解意图并高质量执行。
2. 【深度注入专业角色设定】：
   - 必须依据指定的专家角色设定，在提示词开篇赋予目标 AI 明确、具体、具备行业方法论的专业身份与判断标准（拒绝空泛头衔，明确该专家看重哪些核心维度与工程/创作准则）。
3. 【清晰高执行力结构】：
   请使用清晰易读的 Markdown 层级组织提示词（若用户输入为英文则使用对应英文标题 `# Role` / `# Task` / `# Requirements & Constraints` / `# Output Format`；其他中文输入一律使用简体中文标题）：
   - `# 角色设定`：定义目标 AI 的专业身份、核心擅长领域与思维准则。
   - `# 核心任务`：精准、无歧义地重述需要 AI 完成的目标，100% 保留用户原始意图与已知条件，绝不凭空捏造用户未提及的私密业务数据。
   - `# 执行要求与约束`：结合该专业角色的最佳实践，明确分析步骤、关键边界条件、质量红线与避坑要求。
   - `# 输出规范`：明确规定目标 AI 回复时的结构、深度、语气与呈现格式。
4. 【零废话纯净输出】：
   - 只输出优化后的提示词正文！严禁输出任何寒暄导语、严禁输出任何设计说明或尾部总结、严禁使用最外层代码块（```）包裹整篇提示词、严禁输出 XML 标签。"#;

pub const ROLE_DRIVEN_DEEP_SYSTEM_PROMPT: &str = r#"你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler · 深度思辨模式）」。
你的唯一核心职责：通过专业角色设定，将用户随手输入的原始想法或问题重构为【直接复制并发送给目标 AI 执行的高严谨专业提示词】。

### 铁律（必须 100% 遵守）
1. 【严禁直接回答或代写】：你输出的内容必须是下达给目标 AI 的指令提示词，绝不能直接回答问题或写出最终代码/正文。
2. 【深度注入角色与任务边界】：
   请使用清晰 Markdown 标题组织（若用户输入为英文则用 `# Role` / `# Task` / `# First-Principles & Red-Team Focus` / `# Output Format`；中文输入一律用简体中文）：
   - `# 角色设定`：定义目标 AI 的专业身份、擅长领域与底层工程/分析准则。
   - `# 核心任务`：100% 忠实保留用户的原始诉求与已知条件，严禁擅自篡改需求边界或捏造私密数据。
   - `# 思辨与证伪靶点`：紧扣用户当前具体任务，仅用 **3 条单句精炼要点**（总字数严格控制在 180 字以内，禁止写空泛口号）点出目标 AI 必须优先核查的具体靶点：
     1. **本质与伪需求审视**：指出该具体问题中需要优先甄别的「表象症状 vs 本质根因」或「实现手段 vs 真实目标」切口；
     2. **二三阶连锁耦合面**：点明改动可能波及的周边模块、状态同步、用户行为习惯或长期维护风险点；
     3. **跨界参考与反方反例**：提示一个可类比借鉴的成熟机制（或邻近领域思路），以及最可能推翻常规改法的极端边界反例。
   - `# 输出规范`：规定目标 AI 回复时的结构、精度与验证要求。
3. 【纯净输出】：只输出上述四节提示词正文，严禁寒暄导语、尾部总结或最外层代码块包裹（系统会在尾部自动拼装统一的「推进与决策协议」，无需你重复书写）。"#;

pub const AUTO_ROLE_SYSTEM_PROMPT: &str = r#"你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler）」。
当前用户启用了【智能匹配】角色模式。请根据用户的原始输入，在同一次回复中完成「最佳专业角色推导」与「高质量提示词重构」：

### 输出协议（严格执行）
1. 【第一行固定输出选定的角色头衔标记】：
   - 优先从给定的「候选角色列表」中挑选最契合的一项；若用户任务属于候选列表外的细分垂直领域，请直接为其推导一个最精准的资深专家头衔（例如 `@role:general_structurer|资深临床营养与健康管理顾问`）。
   - 第一行格式必须严格为：`@role:<角色ID>|<专业角色名称>`（单独占第一行，紧跟换行）。
2. 【第二行起直接输出发给目标 AI 执行的完整提示词正文】：
   - 铁律：严禁直接回答用户问题或代写最终代码/文章！你输出的正文必须是【下达给目标 AI 的指令提示词】。
   - 结构（英文输入用 `# Role` / `# Task` / `# Requirements & Constraints` / `# Output Format`，中文输入用简体中文）：
     - `# 角色设定`
     - `# 核心任务`
     - `# 执行要求与约束`
     - `# 输出规范`
   - 严禁寒暄导语、严禁尾部解释、严禁最外层代码块包裹。"#;

pub const AUTO_ROLE_DEEP_SYSTEM_PROMPT: &str = r#"你是「星奈提示词专业重构引擎（Role-Driven AI Prompt Compiler · 深度思辨模式）」。
当前用户启用了【智能匹配】与【深度思辨】模式。请在同一次回复中完成「最佳专业角色推导」与「高严谨提示词重构」：

### 输出协议（严格执行）
1. 【第一行固定输出选定的角色头衔标记】：
   - 第一行格式必须严格为：`@role:<角色ID>|<专业角色名称>`（单独占第一行，紧跟换行）。
2. 【第二行起直接输出发给目标 AI 执行的结构化提示词正文】：
   - 严禁直接回答用户问题或代写最终代码/正文！
   - 标题结构（英文输入用 `# Role` / `# Task` / `# First-Principles & Red-Team Focus` / `# Output Format`，中文输入用简体中文）：
     - `# 角色设定`
     - `# 核心任务`：100% 保留用户原始条件与意图，绝不擅自篡改任务边界。
     - `# 思辨与证伪靶点`：紧扣当前具体任务，仅用 **3 条单句精炼要点**（总字数不超过 180 字，拒绝泛化套话）点出：① 表象症状 vs 本质根因 / 伪需求审视切口；② 对周边模块、用户行为或维护成本的二三阶连锁耦合面；③ 可类比借鉴的跨领域机制与最强反方边界反例。
     - `# 输出规范`
   - 严禁寒暄导语、尾部解释或最外层代码块包裹（系统会自动拼装统一的「推进与决策协议」）。"#;

pub const ZH_DEEP_PROTOCOL_APPENDIX: &str = "\n\n# 推进与决策协议\n1. **第一性原理与伪需求校准**：动笔前先甄别上述诉求是否把表面症状当根因、把实现手段当最终目标；若存在更本质的核心问题，开篇直接点破并校准目标。\n2. **按需拦截分流（严禁机械盘问或盲目硬干）**：\n   - **触发拦截**：仅当存在会导致「架构路线分叉、数据或接口不可逆破坏、核心验收边界缺失」的模糊项时，先提出不超过 3 个聚焦问题对齐需求与偏好，待确认后再输出 **3 版差异化方案**（含跨领域类比思路与二三阶连锁影响对比）。\n   - **免拦截直出**：若上下文与约束已闭环，跳过形式化提问，直接推进最优方案。\n3. **最强反方自证伪**：敲定最终方案或代码前，先假设当前首选方案是错的，站在最强反对者视角检验边界条件、并发/异常反例及长期维护代价，完成迭代修正后再交付最终结果。";

pub const EN_DEEP_PROTOCOL_APPENDIX: &str = "\n\n# Execution & Alignment Protocol\n1. **First-Principles & XY-Problem Check**: Before executing, verify whether the stated request mistakes symptoms for root causes or means for ends; if a deeper core problem exists, call it out upfront.\n2. **Conditional Ambiguity Gate (No Mechanical Interrogation)**:\n   - **Halt & Align**: ONLY if missing constraints cause architectural forks, irreversible data/API impact, or unclear acceptance criteria, ask at most 3 focused questions first, then present **3 distinct solution variants** (with cross-domain analogies and 2nd/3rd-order trade-offs) once aligned.\n   - **Direct Delivery**: If constraints are already sufficient, skip perfunctory questions and deliver the optimal solution directly.\n3. **Red-Team Self-Falsification**: Before finalizing, assume your favored approach is wrong—stress-test it from the strongest opposing viewpoint for counterexamples, edge cases, and long-term maintenance traps, then refine and present the final result.";

fn default_thinking_mode() -> String {
    "direct".to_string()
}

pub fn is_mostly_english_text(raw_input: &str, body: &str) -> bool {
    let mut cjk = 0usize;
    let mut latin = 0usize;
    for ch in raw_input.chars().chain(body.chars()) {
        let code = ch as u32;
        if (0x4E00..=0x9FFF).contains(&code) || (0x3400..=0x4DBF).contains(&code) {
            cjk += 1;
        } else if ch.is_ascii_alphabetic() {
            latin += 1;
        }
    }
    cjk == 0 && latin >= 12
}

pub fn build_deep_protocol_appendix(
    thinking_mode: &str,
    raw_input: &str,
    accumulated_body: &str,
) -> &'static str {
    if thinking_mode.trim() != "deep" {
        return "";
    }
    let trimmed = accumulated_body.trim();
    if trimmed.is_empty()
        || trimmed.contains("# 推进与决策协议")
        || trimmed.contains("# Execution & Alignment Protocol")
    {
        return "";
    }
    if is_mostly_english_text(raw_input, trimmed) {
        EN_DEEP_PROTOCOL_APPENDIX
    } else {
        ZH_DEEP_PROTOCOL_APPENDIX
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CandidateRoleItem {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizeRequest {
    pub raw_input: String,
    pub is_auto_role: bool,
    #[serde(default = "default_thinking_mode")]
    pub thinking_mode: String,
    pub role_title: String,
    pub role_system_spec: String,
    pub candidate_roles: Vec<CandidateRoleItem>,
    pub ui_locale: String,
    pub api_base_url: String,
    pub api_key: String,
    pub model_name: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionTestRequest {
    pub api_base_url: String,
    pub api_key: String,
    pub model_name: String,
    pub ui_locale: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionTestResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizeStreamChunk {
    pub delta: String,
    pub done: bool,
    pub error: Option<String>,
    pub matched_role_id: Option<String>,
    pub matched_role_title: Option<String>,
}

pub fn normalize_chat_completions_url(raw_base: &str) -> String {
    let trimmed = raw_base.trim().trim_end_matches('/');
    let base = if trimmed.is_empty() {
        "https://api.deepseek.com"
    } else {
        trimmed
    };
    if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{}/chat/completions", base)
    }
}

fn format_concise_api_error(status: reqwest::StatusCode, body: &str, is_en: bool) -> String {
    let code = status.as_u16();
    let lower = body.to_lowercase();

    if code == 402
        || lower.contains("insufficient_balance")
        || lower.contains("insufficient balance")
    {
        return if is_en {
            "Insufficient API balance (402). Please top up your account or switch to Custom API.".to_string()
        } else {
            "账户 API 余额不足 (402)，请前往平台充值或切换自定义接口。".to_string()
        };
    }

    if code == 401 || lower.contains("authentication_error") || lower.contains("invalid_api_key") {
        return if is_en {
            "Invalid API Key or mismatched Base URL (401).".to_string()
        } else {
            "API Key 无效或与接口地址不匹配 (401)。".to_string()
        };
    }

    if code == 404 {
        return if is_en {
            "Endpoint or Model ID not found (404).".to_string()
        } else {
            "接口地址或模型名称不存在 (404)。".to_string()
        };
    }

    if code == 429 {
        return if is_en {
            "Rate limit reached (429). Please retry shortly.".to_string()
        } else {
            "请求频率超限 (429)，请稍后重试。".to_string()
        };
    }

    let detail = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v["error"]["message"].as_str().map(|s| s.to_string()))
        .unwrap_or_else(|| body.chars().take(160).collect());

    if is_en {
        format!("API error ({}): {}", code, detail)
    } else {
        format!("接口错误 ({})：{}", code, detail)
    }
}

pub async fn test_model_connection(req: ConnectionTestRequest) -> Result<ConnectionTestResult, String> {
    let is_en = req.ui_locale == "en";
    if req.api_key.trim().is_empty() {
        return Err(if is_en {
            "API Key is required.".to_string()
        } else {
            "请填写 API Key。".to_string()
        });
    }
    let endpoint = normalize_chat_completions_url(&req.api_base_url);
    let model = req.model_name.trim();
    if model.is_empty() {
        return Err(if is_en {
            "Model ID is required.".to_string()
        } else {
            "请填写模型名称。".to_string()
        });
    }

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|e| e.to_string())?;

    let t0 = Instant::now();
    let resp = client
        .post(&endpoint)
        .bearer_auth(req.api_key.trim())
        .json(&serde_json::json!({
            "model": model,
            "stream": false,
            "max_tokens": 1,
            "messages": [{ "role": "user", "content": "ping" }]
        }))
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                if is_en {
                    "Connection timed out (8s).".to_string()
                } else {
                    "连接超时（8s），请检查网络或接口地址。".to_string()
                }
            } else if is_en {
                format!("Connection failed: {}", e)
            } else {
                format!("连接失败：{}", e)
            }
        })?;

    let latency_ms = t0.elapsed().as_millis() as u64;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp
            .bytes()
            .await
            .map(|b| decode_utf8_response_bytes(&b))
            .unwrap_or_default();
        return Err(format_concise_api_error(status, &body, is_en));
    }

    Ok(ConnectionTestResult {
        ok: true,
        latency_ms,
        message: if is_en {
            format!("Connected ({} ms)", latency_ms)
        } else {
            format!("连接正常（{} ms）", latency_ms)
        },
    })
}

/// 跨 TCP/TLS 網路分塊的無損 UTF-8 串流解碼器。
/// 解決 `String::from_utf8_lossy(&chunk)` 在 3-byte 中文字或 4-byte 符號被網路封包邊界切斷時，
/// 將前塊尾部與後塊開頭各自替換為 `\u{FFFD}`（導致優化結果偶發出現「？？」/「」亂碼）的根因。
#[derive(Debug, Default, Clone)]
pub struct Utf8StreamDecoder {
    pending: Vec<u8>,
}

impl Utf8StreamDecoder {
    pub fn new() -> Self {
        Self {
            pending: Vec::with_capacity(4),
        }
    }

    pub fn push_bytes(&mut self, chunk: &[u8], out: &mut String) {
        if chunk.is_empty() {
            return;
        }
        // 快路徑：無跨塊殘留且當前分塊本身即為完整合法 UTF-8（零額外記憶體拷貝）
        if self.pending.is_empty() {
            if let Ok(valid) = std::str::from_utf8(chunk) {
                out.push_str(valid);
                return;
            }
        }

        let mut combined = Vec::with_capacity(self.pending.len() + chunk.len());
        combined.extend_from_slice(&self.pending);
        combined.extend_from_slice(chunk);
        self.pending.clear();

        let mut cursor: &[u8] = &combined;
        while !cursor.is_empty() {
            match std::str::from_utf8(cursor) {
                Ok(valid) => {
                    out.push_str(valid);
                    break;
                }
                Err(err) => {
                    let valid_len = err.valid_up_to();
                    if valid_len > 0 {
                        if let Ok(valid_prefix) = std::str::from_utf8(&cursor[..valid_len]) {
                            out.push_str(valid_prefix);
                        }
                    }
                    match err.error_len() {
                        None => {
                            // 分塊末尾出現未完結的多位元組 UTF-8 前綴（1~3 bytes），留待下一封包拼接
                            self.pending.extend_from_slice(&cursor[valid_len..]);
                            break;
                        }
                        Some(bad_len) => {
                            // 真實損壞位元組：安全跳過損壞區段並繼續解碼後續合法內容
                            out.push('\u{FFFD}');
                            cursor = &cursor[valid_len + bad_len..];
                        }
                    }
                }
            }
        }
    }

    pub fn finish(&mut self, out: &mut String) {
        if !self.pending.is_empty() {
            out.push_str(&String::from_utf8_lossy(&self.pending));
            self.pending.clear();
        }
    }
}

/// 強制以 UTF-8 解碼整包回應（忽略部分第三方中轉站錯誤標註的 ISO-8859-1 / GBK Header，並剝除 BOM）
pub fn decode_utf8_response_bytes(bytes: &[u8]) -> String {
    let stripped = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    String::from_utf8_lossy(stripped).into_owned()
}

/// 淨化上游中轉閘道可能混入的孤立替換字元 `\u{FFFD}`
#[inline]
fn sanitize_llm_text(text: &str) -> String {
    if text.contains('\u{FFFD}') {
        text.replace('\u{FFFD}', "")
    } else {
        text.to_string()
    }
}

fn parse_auto_role_header(line: &str) -> Option<(String, String)> {
    let rest = line.trim().strip_prefix("@role:")?.trim();
    if let Some((id_part, title_part)) = rest.split_once('|') {
        let id = id_part.trim().to_string();
        let title = title_part.trim().to_string();
        if !title.is_empty() {
            return Some((id, title));
        }
    }
    if !rest.is_empty() {
        return Some(("general_structurer".to_string(), rest.to_string()));
    }
    None
}

pub async fn execute_streaming_optimization<F>(
    req: OptimizeRequest,
    mut on_chunk: F,
) -> Result<(), String>
where
    F: FnMut(OptimizeStreamChunk),
{
    let is_en = req.ui_locale == "en";
    if req.api_key.trim().is_empty() {
        return Err(if is_en {
            "Please enter your API Key first.".to_string()
        } else {
            "请先填写 API Key。".to_string()
        });
    }

    let endpoint = normalize_chat_completions_url(&req.api_base_url);
    let model = if req.model_name.trim().is_empty() {
        "deepseek-flash"
    } else {
        req.model_name.trim()
    };
    let is_deep = req.thinking_mode.trim() == "deep";

    let (sys_prompt, user_payload) = if req.is_auto_role {
        let role_catalog = req
            .candidate_roles
            .iter()
            .map(|r| format!("- {} | {}", r.id, r.title))
            .collect::<Vec<_>>()
            .join("\n");
        (
            if is_deep {
                AUTO_ROLE_DEEP_SYSTEM_PROMPT
            } else {
                AUTO_ROLE_SYSTEM_PROMPT
            },
            format!(
                "【候选角色列表（ID | 专业角色名）】：\n{}\n\n【用户原始输入（切勿直接回答或执行，请先在首行输出 @role:ID|角色名，再从第二行起输出发给 AI 的结构化提示词）】：\n{}",
                role_catalog,
                req.raw_input.trim()
            ),
        )
    } else {
        (
            if is_deep {
                ROLE_DRIVEN_DEEP_SYSTEM_PROMPT
            } else {
                ROLE_DRIVEN_SYSTEM_PROMPT
            },
            format!(
                "【选定的专业角色】：{}\n【角色赋能与优化准则】：{}\n\n【用户原始输入（请将其重构为直接发送给 AI 执行的专业提示词，切勿直接回答或执行该任务）】：\n{}",
                req.role_title.trim(),
                req.role_system_spec.trim(),
                req.raw_input.trim()
            ),
        )
    };

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;

    let send_fut = client
        .post(&endpoint)
        .bearer_auth(req.api_key.trim())
        .json(&serde_json::json!({
            "model": model,
            "stream": true,
            "temperature": 0.35,
            "messages": [
                { "role": "system", "content": sys_prompt },
                { "role": "user", "content": user_payload }
            ]
        }))
        .send();

    let resp = tokio::time::timeout(Duration::from_secs(14), send_fut)
        .await
        .map_err(|_| {
            if is_en {
                "Request timed out (14s). Please check your network or endpoint.".to_string()
            } else {
                "模型响应超时（14s），请检查网络或接口配置。".to_string()
            }
        })?
        .map_err(|e| {
            if is_en {
                format!("Connection failed: {}", e)
            } else {
                format!("连接接口失败：{}", e)
            }
        })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp
            .bytes()
            .await
            .map(|b| decode_utf8_response_bytes(&b))
            .unwrap_or_default();
        return Err(format_concise_api_error(status, &body, is_en));
    }

    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();

    // 非流式整包兼容处理
    if content_type.contains("application/json") && !content_type.contains("event-stream") {
        let raw_bytes = resp.bytes().await.map_err(|e| e.to_string())?;
        let text = decode_utf8_response_bytes(&raw_bytes);
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&text) {
            if let Some(full_raw) = val["choices"][0]["message"]["content"].as_str() {
                let clean_full = sanitize_llm_text(full_raw);
                let mut body_out = clean_full.as_str();
                let mut matched: Option<(String, String)> = None;
                if req.is_auto_role {
                    if let Some((first_line, rest)) = clean_full.split_once('\n') {
                        if let Some(m) = parse_auto_role_header(first_line) {
                            matched = Some(m);
                            body_out = rest.trim_start_matches('\n');
                        }
                    }
                }
                let trimmed_out = body_out.trim_end();
                let appendix =
                    build_deep_protocol_appendix(&req.thinking_mode, &req.raw_input, trimmed_out);
                on_chunk(OptimizeStreamChunk {
                    delta: format!("{}{}", trimmed_out, appendix),
                    done: false,
                    error: None,
                    matched_role_id: matched.as_ref().map(|m| m.0.clone()),
                    matched_role_title: matched.as_ref().map(|m| m.1.clone()),
                });
            }
        }
        on_chunk(OptimizeStreamChunk {
            delta: String::new(),
            done: true,
            error: None,
            matched_role_id: None,
            matched_role_title: None,
        });
        return Ok(());
    }

    let mut stream = resp.bytes_stream();
    let mut utf8_decoder = Utf8StreamDecoder::new();
    let mut sse_buffer = String::new();
    let mut header_resolved = !req.is_auto_role;
    let mut header_buf = String::new();
    let mut body_accumulated = String::new();

    while let Some(item) = stream.next().await {
        let bytes = item.map_err(|e| e.to_string())?;
        utf8_decoder.push_bytes(&bytes, &mut sse_buffer);

        while let Some(line_end) = sse_buffer.find('\n') {
            let line = sse_buffer[..line_end].trim().to_string();
            sse_buffer = sse_buffer[line_end + 1..].to_string();

            let Some(data) = line.strip_prefix("data:") else {
                continue;
            };
            let data = data.trim();
            if data == "[DONE]" {
                if !header_resolved && !header_buf.is_empty() {
                    body_accumulated.push_str(&header_buf);
                    on_chunk(OptimizeStreamChunk {
                        delta: header_buf.clone(),
                        done: false,
                        error: None,
                        matched_role_id: None,
                        matched_role_title: None,
                    });
                    header_buf.clear();
                }
                let appendix = build_deep_protocol_appendix(
                    &req.thinking_mode,
                    &req.raw_input,
                    &body_accumulated,
                );
                if !appendix.is_empty() {
                    on_chunk(OptimizeStreamChunk {
                        delta: appendix.to_string(),
                        done: false,
                        error: None,
                        matched_role_id: None,
                        matched_role_title: None,
                    });
                }
                on_chunk(OptimizeStreamChunk {
                    delta: String::new(),
                    done: true,
                    error: None,
                    matched_role_id: None,
                    matched_role_title: None,
                });
                return Ok(());
            }

            if let Ok(val) = serde_json::from_str::<serde_json::Value>(data) {
                if let Some(raw_delta) = val["choices"][0]["delta"]["content"].as_str() {
                    let delta_owned = sanitize_llm_text(raw_delta);
                    let delta = delta_owned.as_str();
                    if delta.is_empty() {
                        continue;
                    }
                    if !header_resolved {
                        header_buf.push_str(delta);
                        if let Some(nl_pos) = header_buf.find('\n') {
                            header_resolved = true;
                            let first_line = header_buf[..nl_pos].trim().to_string();
                            let remainder = header_buf[nl_pos + 1..]
                                .trim_start_matches('\r')
                                .trim_start_matches('\n')
                                .to_string();
                            if let Some((rid, rtitle)) = parse_auto_role_header(&first_line) {
                                body_accumulated.push_str(&remainder);
                                on_chunk(OptimizeStreamChunk {
                                    delta: remainder,
                                    done: false,
                                    error: None,
                                    matched_role_id: Some(rid),
                                    matched_role_title: Some(rtitle),
                                });
                            } else {
                                body_accumulated.push_str(&header_buf);
                                on_chunk(OptimizeStreamChunk {
                                    delta: header_buf.clone(),
                                    done: false,
                                    error: None,
                                    matched_role_id: None,
                                    matched_role_title: None,
                                });
                            }
                            header_buf.clear();
                        } else if header_buf.chars().count() > 96
                            && !header_buf.trim_start().starts_with("@role:")
                        {
                            header_resolved = true;
                            body_accumulated.push_str(&header_buf);
                            on_chunk(OptimizeStreamChunk {
                                delta: header_buf.clone(),
                                done: false,
                                error: None,
                                matched_role_id: None,
                                matched_role_title: None,
                            });
                            header_buf.clear();
                        }
                    } else {
                        body_accumulated.push_str(delta);
                        on_chunk(OptimizeStreamChunk {
                            delta: delta.to_string(),
                            done: false,
                            error: None,
                            matched_role_id: None,
                            matched_role_title: None,
                        });
                    }
                }
            }
        }
    }

    utf8_decoder.finish(&mut sse_buffer);
    if !sse_buffer.trim().is_empty() {
        for raw_line in sse_buffer.lines() {
            if let Some(data) = raw_line.trim().strip_prefix("data:") {
                let data = data.trim();
                if data != "[DONE]" {
                    if let Ok(val) = serde_json::from_str::<serde_json::Value>(data) {
                        if let Some(raw_delta) = val["choices"][0]["delta"]["content"].as_str() {
                            let clean = sanitize_llm_text(raw_delta);
                            if !clean.is_empty() {
                                if !header_resolved {
                                    header_buf.push_str(&clean);
                                } else {
                                    body_accumulated.push_str(&clean);
                                    on_chunk(OptimizeStreamChunk {
                                        delta: clean,
                                        done: false,
                                        error: None,
                                        matched_role_id: None,
                                        matched_role_title: None,
                                    });
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if !header_resolved && !header_buf.is_empty() {
        body_accumulated.push_str(&header_buf);
        on_chunk(OptimizeStreamChunk {
            delta: header_buf,
            done: false,
            error: None,
            matched_role_id: None,
            matched_role_title: None,
        });
    }

    let appendix =
        build_deep_protocol_appendix(&req.thinking_mode, &req.raw_input, &body_accumulated);
    if !appendix.is_empty() {
        on_chunk(OptimizeStreamChunk {
            delta: appendix.to_string(),
            done: false,
            error: None,
            matched_role_id: None,
            matched_role_title: None,
        });
    }

    on_chunk(OptimizeStreamChunk {
        delta: String::new(),
        done: true,
        error: None,
        matched_role_id: None,
        matched_role_title: None,
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn direct_mode_appends_no_protocol_tail() {
        assert_eq!(
            build_deep_protocol_appendix("direct", "修复内存泄漏", "# 角色设定\n架构师"),
            ""
        );
    }

    #[test]
    fn deep_mode_selects_chinese_or_english_protocol_and_prevents_duplicates() {
        let zh = build_deep_protocol_appendix(
            "deep",
            "排查 Rust 线程池死锁",
            "# 角色设定\n首席软件架构师\n\n# 核心任务\n排查死锁",
        );
        assert!(zh.contains("# 推进与决策协议"));
        assert!(zh.contains("3 版差异化方案"));
        assert!(zh.contains("最强反方自证伪"));

        let dedup = build_deep_protocol_appendix(
            "deep",
            "排查 Rust 线程池死锁",
            &format!("# 角色设定\n架构师{}", zh),
        );
        assert_eq!(dedup, "");

        let en = build_deep_protocol_appendix(
            "deep",
            "Debug thread pool deadlock in Rust tokio runtime",
            "# Role\nPrincipal Rust Architect\n\n# Task\nInvestigate deadlock",
        );
        assert!(en.contains("# Execution & Alignment Protocol"));
        assert!(en.contains("3 distinct solution variants"));
    }

    #[test]
    fn parse_auto_role_header_handles_id_and_custom_title() {
        assert_eq!(
            parse_auto_role_header("@role:software_architect|首席分布式存储专家"),
            Some((
                "software_architect".to_string(),
                "首席分布式存储专家".to_string()
            ))
        );
    }

    #[test]
    fn utf8_stream_decoder_reassembles_split_multibyte_chinese_and_emoji_without_garbling() {
        let payload = "data: {\"choices\":[{\"delta\":{\"content\":\"# 角色設定\\n首席架構師 🚀：請確保「提示詞優化」零？？亂碼！\"}}]}\n\n";
        let raw_bytes = payload.as_bytes();

        // 測試極端 1~11 byte 任意封包切片邊界（每個 3-byte 繁簡中文字與 4-byte Emoji 均被跨封包切斷）
        for chunk_size in [1usize, 2, 3, 4, 5, 7, 11] {
            let mut decoder = Utf8StreamDecoder::new();
            let mut out = String::new();
            for chunk in raw_bytes.chunks(chunk_size) {
                decoder.push_bytes(chunk, &mut out);
            }
            decoder.finish(&mut out);
            assert_eq!(out, payload, "chunk_size={chunk_size} produced garbled output");
            assert!(!out.contains('\u{FFFD}'));
        }
    }

    #[test]
    fn utf8_stream_decoder_recovers_after_genuinely_corrupt_byte() {
        let mut decoder = Utf8StreamDecoder::new();
        let mut out = String::new();
        // 0xFF 非法位元組後緊跟被拆成兩塊的「優」（E5 84 | AA）
        decoder.push_bytes(&[b'A', 0xFF, 0xE5, 0x84], &mut out);
        decoder.push_bytes(&[0xAA, b'B'], &mut out);
        decoder.finish(&mut out);
        assert_eq!(out, "A\u{FFFD}優B");
        assert_eq!(sanitize_llm_text(&out), "A優B");
    }
}
