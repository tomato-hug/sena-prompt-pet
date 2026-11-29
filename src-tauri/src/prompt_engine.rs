use futures_util::StreamExt;
use serde::{Deserialize, Serialize};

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
   - 只输出优化后的提示词正文！严禁输出任何寒暄导语（如“好的，这是为您优化后的提示词：”）、严禁输出任何设计说明或尾部总结、严禁使用最外层代码块（```）包裹整篇提示词、严禁输出 XML 标签。确保用户一键复制即可直接发送给 AI。"#;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizeRequest {
    pub raw_input: String,
    pub role_title: String,
    pub role_system_spec: String,
    pub ui_locale: String,
    pub api_base_url: String,
    pub api_key: String,
    pub model_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizeStreamChunk {
    pub delta: String,
    pub done: bool,
    pub error: Option<String>,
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

pub async fn execute_streaming_optimization<F>(
    req: OptimizeRequest,
    mut on_chunk: F,
) -> Result<(), String>
where
    F: FnMut(OptimizeStreamChunk),
{
    let is_en = req.ui_locale == "en";
    let endpoint = normalize_chat_completions_url(&req.api_base_url);
    let is_local = endpoint.to_lowercase().contains("localhost");

    if req.api_key.trim().is_empty() && !is_local {
        return Err(if is_en {
            "Please paste your API Key first, or switch to the keyless Built-in Expert Engine in Settings.".to_string()
        } else {
            "请先粘贴 API 密钥后再生成，或在右上角设置中切换为「内置专家引擎（免 Key）」。".to_string()
        });
    }

    let model = if req.model_name.trim().is_empty() {
        "deepseek-flash"
    } else {
        req.model_name.trim()
    };

    let user_payload = format!(
        "【选定的专业角色】：{}\n【角色赋能与优化准则】：{}\n\n【用户原始输入（请将其重构为直接发送给 AI 执行的专业提示词，切勿直接回答或执行该任务）】：\n{}",
        req.role_title.trim(),
        req.role_system_spec.trim(),
        req.raw_input.trim()
    );

    let client = reqwest::Client::new();
    let mut req_builder = client.post(&endpoint).json(&serde_json::json!({
        "model": model,
        "stream": true,
        "temperature": 0.35,
        "messages": [
            { "role": "system", "content": ROLE_DRIVEN_SYSTEM_PROMPT },
            { "role": "user", "content": user_payload }
        ]
    }));

    if !req.api_key.trim().is_empty() {
        req_builder = req_builder.bearer_auth(req.api_key.trim());
    }

    let resp = req_builder.send().await.map_err(|e| {
        if is_en {
            format!("Failed to connect to model endpoint: {}", e)
        } else {
            format!("连接大模型接口失败：{}", e)
        }
    })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        let code = status.as_u16();
        let lower = body.to_lowercase();

        if code == 402
            || lower.contains("insufficient_balance")
            || lower.contains("insufficient balance")
        {
            return Err(if is_en {
                "ERR_402_BALANCE::API Key authenticated, but your DeepSeek Open Platform API balance is 0 (web chat is free, while API calls require prepaid balance). Top up your DeepSeek API account, switch to Zhipu Free GLM-4-Flash in Settings, or click below to generate right now via the built-in Expert Engine.".to_string()
            } else {
                "ERR_402_BALANCE::API 密钥验证已通过，但当前账户的开放平台 API 可用余额为 0（DeepSeek 网页对话免费，API 接口需在开放平台充值后扣费）。你可充值后重试，或点击下方按钮一键切换免费大模型 / 使用内置专家引擎立即生成。".to_string()
            });
        }

        if code == 401 || lower.contains("authentication_error") || lower.contains("invalid_api_key") {
            return Err(if is_en {
                "API Key invalid or does not match the current API Base URL (401 Unauthorized). Please verify your key and endpoint in Settings.".to_string()
            } else {
                "API 密钥无效或与当前接口地址不匹配 (401 Unauthorized)，请检查密钥或在右上角设置中核对接口地址。".to_string()
            });
        }

        if code == 429 {
            return Err(if is_en {
                "Rate limit reached (429 Too Many Requests). Please retry shortly or use the built-in Expert Engine.".to_string()
            } else {
                "请求过于频繁或达到并发上限 (429 Too Many Requests)，请稍后重试或使用内置专家引擎生成。".to_string()
            });
        }

        return Err(if is_en {
            format!("Model API error ({}): {}", status, body)
        } else {
            format!("模型接口返回错误 ({})：{}", status, body)
        });
    }

    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();

    // 兼容部分自定义网关未启用 SSE 流式而直接返回整包 JSON 的情况
    if content_type.contains("application/json") && !content_type.contains("event-stream") {
        let text = resp.text().await.map_err(|e| e.to_string())?;
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&text) {
            if let Some(full) = val["choices"][0]["message"]["content"].as_str() {
                on_chunk(OptimizeStreamChunk {
                    delta: full.to_string(),
                    done: false,
                    error: None,
                });
            }
        }
        on_chunk(OptimizeStreamChunk {
            delta: String::new(),
            done: true,
            error: None,
        });
        return Ok(());
    }

    let mut stream = resp.bytes_stream();
    let mut buffer = String::new();

    while let Some(item) = stream.next().await {
        let bytes = item.map_err(|e| e.to_string())?;
        buffer.push_str(&String::from_utf8_lossy(&bytes));

        while let Some(line_end) = buffer.find('\n') {
            let line = buffer[..line_end].trim().to_string();
            buffer = buffer[line_end + 1..].to_string();

            if let Some(data) = line.strip_prefix("data:") {
                let data = data.trim();
                if data == "[DONE]" {
                    on_chunk(OptimizeStreamChunk {
                        delta: String::new(),
                        done: true,
                        error: None,
                    });
                    return Ok(());
                }
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(data) {
                    if let Some(delta) = val["choices"][0]["delta"]["content"].as_str() {
                        if !delta.is_empty() {
                            on_chunk(OptimizeStreamChunk {
                                delta: delta.to_string(),
                                done: false,
                                error: None,
                            });
                        }
                    }
                }
            }
        }
    }

    on_chunk(OptimizeStreamChunk {
        delta: String::new(),
        done: true,
        error: None,
    });
    Ok(())
}
