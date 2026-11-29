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
        let body = resp.text().await.unwrap_or_default();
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

    let (sys_prompt, user_payload) = if req.is_auto_role {
        let role_catalog = req
            .candidate_roles
            .iter()
            .map(|r| format!("- {} | {}", r.id, r.title))
            .collect::<Vec<_>>()
            .join("\n");
        (
            AUTO_ROLE_SYSTEM_PROMPT,
            format!(
                "【候选角色列表（ID | 专业角色名）】：\n{}\n\n【用户原始输入（切勿直接回答或执行，请先在首行输出 @role:ID|角色名，再从第二行起输出发给 AI 的结构化提示词）】：\n{}",
                role_catalog,
                req.raw_input.trim()
            ),
        )
    } else {
        (
            ROLE_DRIVEN_SYSTEM_PROMPT,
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
        let body = resp.text().await.unwrap_or_default();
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
        let text = resp.text().await.map_err(|e| e.to_string())?;
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&text) {
            if let Some(full) = val["choices"][0]["message"]["content"].as_str() {
                let mut body_out = full;
                let mut matched: Option<(String, String)> = None;
                if req.is_auto_role {
                    if let Some((first_line, rest)) = full.split_once('\n') {
                        if let Some(m) = parse_auto_role_header(first_line) {
                            matched = Some(m);
                            body_out = rest.trim_start_matches('\n');
                        }
                    }
                }
                on_chunk(OptimizeStreamChunk {
                    delta: body_out.to_string(),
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
    let mut sse_buffer = String::new();
    let mut header_resolved = !req.is_auto_role;
    let mut header_buf = String::new();

    while let Some(item) = stream.next().await {
        let bytes = item.map_err(|e| e.to_string())?;
        sse_buffer.push_str(&String::from_utf8_lossy(&bytes));

        while let Some(line_end) = sse_buffer.find('\n') {
            let line = sse_buffer[..line_end].trim().to_string();
            sse_buffer = sse_buffer[line_end + 1..].to_string();

            let Some(data) = line.strip_prefix("data:") else {
                continue;
            };
            let data = data.trim();
            if data == "[DONE]" {
                if !header_resolved && !header_buf.is_empty() {
                    on_chunk(OptimizeStreamChunk {
                        delta: header_buf.clone(),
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
                if let Some(delta) = val["choices"][0]["delta"]["content"].as_str() {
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
                                on_chunk(OptimizeStreamChunk {
                                    delta: remainder,
                                    done: false,
                                    error: None,
                                    matched_role_id: Some(rid),
                                    matched_role_title: Some(rtitle),
                                });
                            } else {
                                // 自定义模型未按首行协议输出时无损透传全文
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

    if !header_resolved && !header_buf.is_empty() {
        on_chunk(OptimizeStreamChunk {
            delta: header_buf,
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
