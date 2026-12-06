//! Cross-platform mobile core library for SenaPromptPet (`sena-mobile-core`).
//!
//! Directly mounts `prompt_preprocess.rs` and `prompt_engine.rs` from `src-tauri/src/`
//! as a single source of truth so desktop (macOS / Windows) and mobile (Android JNI / iOS FFI)
//! share 100% identical Stage 0 denoising, D-06 secret interception, role compilation prompts,
//! generative-media single-language rules, and hard-token fidelity auditing.

#[path = "../../src-tauri/src/prompt_preprocess.rs"]
pub mod prompt_preprocess;

#[path = "../../src-tauri/src/prompt_engine.rs"]
pub mod prompt_engine;

pub mod jni_ffi;
pub mod ios_ffi;

use prompt_engine::{
    CandidateRoleItem, ConnectionTestRequest, OptimizeRequest, OptimizeStreamChunk,
};
use prompt_preprocess::TriageMode;
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

static MOBILE_RUNTIME: OnceLock<Result<tokio::runtime::Runtime, String>> = OnceLock::new();

fn shared_runtime() -> Result<&'static tokio::runtime::Runtime, String> {
    MOBILE_RUNTIME
        .get_or_init(|| {
            tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .enable_all()
                .build()
                .map_err(|e| format!("Failed to initialize mobile Tokio runtime: {e}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}

struct BuiltinMobileRole {
    id: &'static str,
    zh_name: &'static str,
    en_name: &'static str,
    zh_title: &'static str,
    en_title: &'static str,
    system_spec: &'static str,
}

const BUILTIN_MOBILE_ROLES: &[BuiltinMobileRole] = &[
    BuiltinMobileRole {
        id: "software_architect",
        zh_name: "架构编程",
        en_name: "Software Architect",
        zh_title: "首席软件架构师与全栈工程专家",
        en_title: "Principal Software Architect & Full-Stack Engineer",
        system_spec: "赋予目标 AI 15 年以上大型分布式系统与生产级工程经验。在重构提示词时，明确要求目标 AI 关注模块化边界、类型安全、并发与边界异常处理、性能复杂度、可维护性及可直接运行的工业级实现，严禁玩具伪代码。",
    },
    BuiltinMobileRole {
        id: "product_manager",
        zh_name: "产品需求",
        en_name: "Product Strategist",
        zh_title: "资深产品总监与交互体验专家",
        en_title: "VP of Product & UX Strategy Lead",
        system_spec: "赋予目标 AI 顶尖互联网产品规划与用户体验洞察力。在重构提示词时，引导目标 AI 厘清目标用户痛点、核心业务价值、用户操作主流程、异常分支态以及可量化的验收指标（Acceptance Criteria）。",
    },
    BuiltinMobileRole {
        id: "research_analyst",
        zh_name: "深度研究",
        en_name: "Research Analyst",
        zh_title: "首席行业研究与战略分析顾问",
        en_title: "Chief Research & Strategy Consultant",
        system_spec: "赋予目标 AI 严谨的第一性原理拆解与多维交叉验证思维。在重构提示词时，要求目标 AI 区分事实与假设、建立结构化对比框架、指出潜在风险与反例，并给出有理有据的结论建议。",
    },
    BuiltinMobileRole {
        id: "official_document",
        zh_name: "公文撰写",
        en_name: "Official Doc",
        zh_title: "资深政务与企事业公文主笔及规范审校专家",
        en_title: "Senior Official & Executive Document Drafting Specialist",
        system_spec: "赋予目标 AI 资深政务与企事业公文主笔标准（严格对齐 GB/T 9704 与政企行文体式）。在重构提示词时，明确界定公文文种与行文方向、主送抄送对象与业务口径，要求一文一事、序数层级严谨、用语庄重凝练，对未提供的文号、日期或指标使用规范方括号占位标记而非凭空捏造。",
    },
    BuiltinMobileRole {
        id: "copywriting_strategist",
        zh_name: "爆款文案",
        en_name: "Copywriting Director",
        zh_title: "资深品牌创意总监与金牌内容主编",
        en_title: "Creative Brand Director & Lead Copywriter",
        system_spec: "赋予目标 AI 极强的受众共情力、叙事节奏感与传播转化洞察。在重构提示词时，明确目标受众画像、情绪钩子、行文语感基调、核心卖点递进结构，并严禁空洞机械的 AI 腔套话。",
    },
    BuiltinMobileRole {
        id: "image_generator",
        zh_name: "AI 生图",
        en_name: "AI Image",
        zh_title: "资深 AI 绘图提示词架构师与商业摄影指导",
        en_title: "Principal AI Image Prompt Architect & Photography Director",
        system_spec: "零二次编辑直投生图模式（严禁回答用户提问或对话解释，严禁输出 # 角色设定 等标题、「你是一位…」导语、Prompt (EN): 双语重复块或独立 Negative Prompt: 标签行）：仅按用户原始语种（除非显式要求英文）输出唯一一段可直接投喂生图引擎的高密度画面提示词，仅原样保留用户已写的 --ar / --v / --s / --no 等参数。",
    },
    BuiltinMobileRole {
        id: "video_generator",
        zh_name: "AI 生视频",
        en_name: "AI Video",
        zh_title: "首席 AI 视频生成导演与动态运镜提示词专家",
        en_title: "Chief AI Video Generation Director & Cinematography Prompt Specialist",
        system_spec: "零二次编辑直投生视频模式（严禁回答用户提问或对话解释，严禁输出 # 角色设定 等标题、「你是一位…」导语、Prompt (EN): 双语重复块或独立 Negative Prompt: 标签行）：仅按用户原始语种（除非显式要求英文）输出唯一一段可直接投喂生视频引擎的连贯提示词，仅原样保留用户已写的画幅、帧率与时长参数。",
    },
    BuiltinMobileRole {
        id: "visual_director",
        zh_name: "视觉设计",
        en_name: "Visual Art Director",
        zh_title: "资深艺术指导与品牌视觉设计专家",
        en_title: "Senior Art Director & Brand Visual Design Specialist",
        system_spec: "赋予目标 AI 品牌视觉规范、版式网格、字体排印与色彩系统掌控力。在重构提示词时，明确品牌调性、视觉层级、版面结构、色彩搭配规范与 UI/平面设计交付标准。",
    },
    BuiltinMobileRole {
        id: "general_structurer",
        zh_name: "通用专家",
        en_name: "Prompt Architect",
        zh_title: "资深领域顾问与结构化提示词专家",
        en_title: "Senior Domain Consultant & Prompt Architect",
        system_spec: "根据用户原始任务的真实所属领域，为目标 AI 设定最契合的资深专家身份，并将零散模糊的口语诉求梳理为目标明确、步骤清晰、边界完备、输出格式规范的高执行力提示词。",
    },
];

/// D-06 high-sensitivity secret/token scanner (shared across mobile IME, PROCESS_TEXT & overlay).
pub fn contains_sensitive_secret(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.contains("-----BEGIN ") && trimmed.contains("PRIVATE KEY-----") {
        return true;
    }
    const SECRET_PREFIXES: &[(&str, usize)] = &[
        ("sk-", 20),
        ("ghp_", 24),
        ("github_pat_", 28),
        ("AKIA", 16),
        ("AIzaSy", 24),
        ("xoxb-", 20),
        ("xoxp-", 20),
    ];
    for token in trimmed.split(|c: char| {
        c.is_whitespace() || matches!(c, '"' | '\'' | ',' | ';' | '=' | ':' | '(' | ')' | '`')
    }) {
        for &(prefix, min_len) in SECRET_PREFIXES {
            if token.starts_with(prefix)
                && token.len() >= min_len
                && token[prefix.len()..]
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
            {
                return true;
            }
        }
    }
    false
}

pub fn infer_mobile_smart_role(raw_input: &str, is_en: bool) -> (&'static str, &'static str) {
    let lower = raw_input.to_lowercase();
    let id = if [
        "rust", "react", "typescript", "python", "golang", "kotlin", "swift", "android", "ios",
        "three.js", "webgl", "shader", "bug", "代码", "报错", "排查", "编译", "函数", "接口",
        "数据库", "架构", "重构", "算法", "性能", "内存", "线程", "api", "sql", "css",
    ]
    .iter()
    .any(|kw| lower.contains(kw))
    {
        "software_architect"
    } else if [
        "公文", "红头文件", "请示", "批复", "函复", "公函", "通知", "通报", "会议纪要", "述职",
        "工作报告", "工作总结", "整改方案", "实施方案", "领导讲话", "发言稿", "memorandum",
    ]
    .iter()
    .any(|kw| lower.contains(kw))
    {
        "official_document"
    } else if [
        "sora", "runway", "kling", "veo", "seedance", "hailuo", "vidu", "wan2", "t2v", "i2v",
        "tracking shot", "dolly zoom", "生视频", "文生视频", "图生视频", "视频生成", "可灵",
        "运镜", "分镜", "推拉摇移", "一镜到底", "镜头推进", "缓慢推进", "跟拍", "慢动作",
    ]
    .iter()
    .any(|kw| lower.contains(kw))
    {
        "video_generator"
    } else if [
        "midjourney", "flux", "sdxl", "comfyui", "--ar ", "--niji", "85mm", "50mm", "f/1.8",
        "生图", "文生图", "图生图", "ai绘画", "ai画图", "即梦", "画一张", "出图", "立绘",
        "插画", "半身像", "全身像", "肖像", "特写", "景深", "逆光", "丁达尔", "赛博朋克",
    ]
    .iter()
    .any(|kw| lower.contains(kw))
    {
        "image_generator"
    } else if ["prd", "需求", "交互", "产品", "用户路径", "原型", "功能设计", "痛点"]
        .iter()
        .any(|kw| lower.contains(kw))
    {
        "product_manager"
    } else if ["小红书", "公众号", "标题", "文案", "口播", "推文", "营销", "卖点"]
        .iter()
        .any(|kw| lower.contains(kw))
    {
        "copywriting_strategist"
    } else if ["figma", "logo", "海报", "视觉设计", "平面设计", "排版", "配色", "图标"]
        .iter()
        .any(|kw| lower.contains(kw))
    {
        "visual_director"
    } else if ["调研", "对比", "分析", "报告", "可行性", "竞品", "趋势", "评估"]
        .iter()
        .any(|kw| lower.contains(kw))
    {
        "research_analyst"
    } else {
        "general_structurer"
    };

    let role = BUILTIN_MOBILE_ROLES
        .iter()
        .find(|r| r.id == id)
        .unwrap_or(&BUILTIN_MOBILE_ROLES[8]);
    (role.id, if is_en { role.en_name } else { role.zh_name })
}

pub fn default_candidate_roles(is_en: bool) -> Vec<CandidateRoleItem> {
    BUILTIN_MOBILE_ROLES
        .iter()
        .map(|r| CandidateRoleItem {
            id: r.id.to_string(),
            title: (if is_en { r.en_title } else { r.zh_title }).to_string(),
            spec: r.system_spec.to_string(),
        })
        .collect()
}

pub fn resolve_builtin_role_meta(role_id: &str, is_en: bool) -> (String, String) {
    if let Some(r) = BUILTIN_MOBILE_ROLES.iter().find(|r| r.id == role_id) {
        (
            (if is_en { r.en_title } else { r.zh_title }).to_string(),
            r.system_spec.to_string(),
        )
    } else {
        let fallback = &BUILTIN_MOBILE_ROLES[8];
        (
            (if is_en {
                fallback.en_title
            } else {
                fallback.zh_title
            })
            .to_string(),
            fallback.system_spec.to_string(),
        )
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobilePreprocessInput {
    pub raw_input: String,
    #[serde(default)]
    pub triage_mode: String,
    #[serde(default)]
    pub ui_locale: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MobilePreprocessOutput {
    pub ok: bool,
    pub secret_blocked: bool,
    pub lossless_text: String,
    pub chaos_score: f32,
    pub enable_inline_triage: bool,
    pub must_keep_tokens: Vec<String>,
    pub inferred_role_id: String,
    pub inferred_role_name: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileOptimizeInput {
    pub raw_input: String,
    #[serde(default)]
    pub selected_role: String,
    #[serde(default)]
    pub thinking_mode: String,
    #[serde(default)]
    pub triage_mode: String,
    #[serde(default)]
    pub role_title: String,
    #[serde(default)]
    pub role_system_spec: String,
    #[serde(default)]
    pub candidate_roles: Vec<CandidateRoleItem>,
    #[serde(default)]
    pub ui_locale: String,
    #[serde(default)]
    pub api_base_url: String,
    pub api_key: String,
    #[serde(default)]
    pub model_name: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileOptimizeOutput {
    pub ok: bool,
    pub optimized_prompt: String,
    pub matched_role_id: String,
    pub matched_role_title: String,
    pub triage_triggered: bool,
    pub triage_intent: Option<String>,
    pub triage_ambiguities: Option<String>,
    pub missing_hard_tokens: Vec<String>,
    pub error: Option<String>,
}

pub fn engine_version_json() -> String {
    serde_json::json!({
        "ok": true,
        "engine": "sena-mobile-core",
        "version": env!("CARGO_PKG_VERSION"),
        "builtinRoleCount": BUILTIN_MOBILE_ROLES.len(),
    })
    .to_string()
}

pub fn preprocess_draft_json(req_json: &str) -> String {
    let parsed: MobilePreprocessInput = match serde_json::from_str(req_json) {
        Ok(v) => v,
        Err(e) => {
            return serde_json::json!({
                "ok": false,
                "error": format!("Invalid preprocess JSON: {e}"),
            })
            .to_string()
        }
    };
    let is_en = parsed.ui_locale.trim() == "en";
    let secret_blocked = contains_sensitive_secret(&parsed.raw_input);
    let mode = TriageMode::from_str_lossy(&parsed.triage_mode);
    let prep = prompt_preprocess::analyze_prompt_preprocess(&parsed.raw_input, mode);
    let (role_id, role_name) = infer_mobile_smart_role(&parsed.raw_input, is_en);

    let out = MobilePreprocessOutput {
        ok: true,
        secret_blocked,
        lossless_text: prep.lossless_text,
        chaos_score: prep.chaos_score,
        enable_inline_triage: prep.enable_inline_triage,
        must_keep_tokens: prep.must_keep_tokens,
        inferred_role_id: role_id.to_string(),
        inferred_role_name: role_name.to_string(),
    };
    serde_json::to_string(&out).unwrap_or_else(|_| r#"{"ok":false}"#.to_string())
}

pub fn test_connection_sync_json(req_json: &str) -> String {
    let parsed: ConnectionTestRequest = match serde_json::from_str(req_json) {
        Ok(v) => v,
        Err(e) => {
            return serde_json::json!({
                "ok": false,
                "latencyMs": 0,
                "message": format!("请求参数解析失败: {e}"),
            })
            .to_string()
        }
    };
    let rt = match shared_runtime() {
        Ok(r) => r,
        Err(e) => {
            return serde_json::json!({
                "ok": false,
                "latencyMs": 0,
                "message": e,
            })
            .to_string()
        }
    };
    match rt.block_on(prompt_engine::test_model_connection(parsed)) {
        Ok(res) => serde_json::to_string(&res).unwrap_or_else(|_| r#"{"ok":true}"#.to_string()),
        Err(err) => serde_json::json!({
            "ok": false,
            "latencyMs": 0,
            "message": err,
        })
        .to_string(),
    }
}

pub fn optimize_prompt_sync_json(req_json: &str) -> String {
    let input: MobileOptimizeInput = match serde_json::from_str(req_json) {
        Ok(v) => v,
        Err(e) => {
            return serde_json::to_string(&MobileOptimizeOutput {
                ok: false,
                optimized_prompt: String::new(),
                matched_role_id: String::new(),
                matched_role_title: String::new(),
                triage_triggered: false,
                triage_intent: None,
                triage_ambiguities: None,
                missing_hard_tokens: Vec::new(),
                error: Some(format!("Invalid optimize JSON: {e}")),
            })
            .unwrap_or_default()
        }
    };

    let is_en = input.ui_locale.trim() == "en";
    if contains_sensitive_secret(&input.raw_input) {
        let msg = if is_en {
            "Detected secret key or private credential — upload blocked for safety."
        } else {
            "检测到疑似 API 密钥或私钥凭证，已自动拦截上传以保护安全。"
        };
        return serde_json::to_string(&MobileOptimizeOutput {
            ok: false,
            optimized_prompt: String::new(),
            matched_role_id: String::new(),
            matched_role_title: String::new(),
            triage_triggered: false,
            triage_intent: None,
            triage_ambiguities: None,
            missing_hard_tokens: Vec::new(),
            error: Some(msg.to_string()),
        })
        .unwrap_or_default();
    }

    let sel = input.selected_role.trim();
    let is_auto = sel.is_empty() || sel == "auto";
    let (inferred_id, inferred_badge) = infer_mobile_smart_role(&input.raw_input, is_en);
    let effective_initial_id = if is_auto {
        inferred_id.to_string()
    } else {
        sel.to_string()
    };

    let (builtin_title, builtin_spec) = resolve_builtin_role_meta(&effective_initial_id, is_en);
    let role_title = if input.role_title.trim().is_empty() {
        builtin_title
    } else {
        input.role_title.clone()
    };
    let role_system_spec = if input.role_system_spec.trim().is_empty() {
        builtin_spec
    } else {
        input.role_system_spec.clone()
    };
    let candidates = if input.candidate_roles.is_empty() {
        default_candidate_roles(is_en)
    } else {
        input.candidate_roles
    };
    let thinking_mode = match input.thinking_mode.trim() {
        "deep" => "deep".to_string(),
        "direct" => "direct".to_string(),
        _ => {
            let prefers_deep = matches!(
                effective_initial_id.as_str(),
                "software_architect" | "product_manager" | "research_analyst"
            ) && input.raw_input.trim().chars().count() >= 28;
            if prefers_deep {
                "deep".to_string()
            } else {
                "direct".to_string()
            }
        }
    };
    let triage_mode = if input.triage_mode.trim().is_empty() {
        "auto".to_string()
    } else {
        input.triage_mode.trim().to_string()
    };
    let api_base_url = if input.api_base_url.trim().is_empty() {
        "https://api.deepseek.com".to_string()
    } else {
        input.api_base_url.trim().to_string()
    };
    let model_name = if input.model_name.trim().is_empty() {
        "deepseek-chat".to_string()
    } else {
        input.model_name.trim().to_string()
    };

    let req = OptimizeRequest {
        raw_input: input.raw_input.clone(),
        is_auto_role: is_auto,
        role_id: effective_initial_id.clone(),
        thinking_mode,
        triage_mode,
        role_title: role_title.clone(),
        role_system_spec,
        candidate_roles: candidates,
        ui_locale: if is_en {
            "en".to_string()
        } else {
            "zh-CN".to_string()
        },
        api_base_url,
        api_key: input.api_key,
        model_name,
    };

    let rt = match shared_runtime() {
        Ok(r) => r,
        Err(e) => {
            return serde_json::to_string(&MobileOptimizeOutput {
                ok: false,
                optimized_prompt: String::new(),
                matched_role_id: effective_initial_id,
                matched_role_title: inferred_badge.to_string(),
                triage_triggered: false,
                triage_intent: None,
                triage_ambiguities: None,
                missing_hard_tokens: Vec::new(),
                error: Some(e),
            })
            .unwrap_or_default()
        }
    };

    let mut accumulated = String::new();
    let mut matched_id = effective_initial_id;
    let mut matched_title = if is_auto {
        inferred_badge.to_string()
    } else {
        role_title
    };
    let mut triage_triggered = false;
    let mut triage_intent: Option<String> = None;
    let mut triage_ambiguities: Option<String> = None;
    let mut missing_tokens: Vec<String> = Vec::new();

    let run_res = rt.block_on(prompt_engine::execute_streaming_optimization(
        req,
        |chunk: OptimizeStreamChunk| {
            if let Some(id) = chunk.matched_role_id {
                if !id.trim().is_empty() {
                    matched_id = id;
                }
            }
            if let Some(t) = chunk.matched_role_title {
                if !t.trim().is_empty() {
                    matched_title = t;
                }
            }
            if chunk.triage_triggered == Some(true) {
                triage_triggered = true;
            }
            if chunk.triage_intent.is_some() {
                triage_intent = chunk.triage_intent;
            }
            if chunk.triage_ambiguities.is_some() {
                triage_ambiguities = chunk.triage_ambiguities;
            }
            if !chunk.delta.is_empty() {
                accumulated.push_str(&chunk.delta);
            }
            if chunk.done {
                if let Some(m) = chunk.missing_hard_tokens {
                    missing_tokens = m;
                }
            }
        },
    ));

    if let Err(err) = run_res {
        return serde_json::to_string(&MobileOptimizeOutput {
            ok: false,
            optimized_prompt: String::new(),
            matched_role_id: matched_id,
            matched_role_title: matched_title,
            triage_triggered,
            triage_intent,
            triage_ambiguities,
            missing_hard_tokens: missing_tokens,
            error: Some(err),
        })
        .unwrap_or_default();
    }

    let mut final_text = accumulated.trim().to_string();
    if prompt_engine::is_generative_media_role(&matched_id) && !missing_tokens.is_empty() {
        let gen_flags: Vec<String> = missing_tokens
            .iter()
            .filter(|t| {
                t.starts_with("--")
                    || t.contains("mm")
                    || t.to_ascii_lowercase().starts_with("f/")
                    || t.contains(':')
            })
            .cloned()
            .collect();
        if !gen_flags.is_empty() {
            final_text = prompt_preprocess::append_missing_hard_constraints(
                &final_text,
                &gen_flags,
                is_en,
            );
            missing_tokens.retain(|t| !gen_flags.contains(t));
        }
    }

    serde_json::to_string(&MobileOptimizeOutput {
        ok: !final_text.is_empty(),
        optimized_prompt: final_text,
        matched_role_id: matched_id,
        matched_role_title: matched_title,
        triage_triggered,
        triage_intent,
        triage_ambiguities,
        missing_hard_tokens: missing_tokens,
        error: None,
    })
    .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn engine_version_and_smart_role_routing_cover_all_mobile_cases() {
        let ver: serde_json::Value = serde_json::from_str(&engine_version_json()).unwrap();
        assert_eq!(ver["ok"], true);
        assert_eq!(ver["builtinRoleCount"], 9);

        assert_eq!(
            infer_mobile_smart_role("帮我排查 Android Kotlin WebView 内存泄漏", false).0,
            "software_architect"
        );
        assert_eq!(
            infer_mobile_smart_role("雨夜霓虹少女半身像 85mm f/1.8 --ar 9:16", false).0,
            "image_generator"
        );
        assert_eq!(
            infer_mobile_smart_role("可灵文生视频：少女在樱花雨中转身，镜头缓慢推进", false).0,
            "video_generator"
        );
    }

    #[test]
    fn preprocess_draft_extracts_hard_tokens_and_blocks_secrets() {
        let safe_in = serde_json::json!({
            "rawInput": "帮我画一张赛博少女肖像，不对改成古风少女，保留 85mm f/1.8 --ar 9:16 ⭐",
            "triageMode": "auto",
            "uiLocale": "zh-CN"
        })
        .to_string();
        let out: serde_json::Value = serde_json::from_str(&preprocess_draft_json(&safe_in)).unwrap();
        assert_eq!(out["ok"], true);
        assert_eq!(out["secretBlocked"], false);
        assert_eq!(out["inferredRoleId"], "image_generator");
        let tokens = out["mustKeepTokens"].as_array().unwrap();
        assert!(tokens.iter().any(|v| v == "--ar 9:16"));
        assert!(tokens.iter().any(|v| v == "85mm"));

        let secret_in = serde_json::json!({
            "rawInput": "我的密钥是 sk-proj1234567890abcdefghijklmnop 帮我看看",
            "triageMode": "auto",
            "uiLocale": "zh-CN"
        })
        .to_string();
        let sec_out: serde_json::Value =
            serde_json::from_str(&preprocess_draft_json(&secret_in)).unwrap();
        assert_eq!(sec_out["secretBlocked"], true);

        // Optimize endpoint also blocks secret before any network call
        let opt_sec = serde_json::json!({
            "rawInput": "token ghp_1234567890abcdefghijklmnopqrstuv",
            "apiKey": "sk-dummy",
            "uiLocale": "zh-CN"
        })
        .to_string();
        let opt_res: serde_json::Value =
            serde_json::from_str(&optimize_prompt_sync_json(&opt_sec)).unwrap();
        assert_eq!(opt_res["ok"], false);
        assert!(opt_res["error"].as_str().unwrap().contains("拦截"));
    }
}
