use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const MAX_MUST_KEEP_TOKENS: usize = 16;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TriageMode {
    Auto,
    On,
    Off,
}

impl TriageMode {
    pub fn from_str_lossy(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "on" | "always" | "true" => Self::On,
            "off" | "never" | "false" => Self::Off,
            _ => Self::Auto,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ExemptReason {
    ShortClear,
    ProofreadOrTranslate,
    CodeOrRegexHeavy,
    StyleMimicry,
    Oversized,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PreprocessReport {
    pub lossless_text: String,
    pub chaos_score: f32,
    pub exempt_reason: Option<ExemptReason>,
    pub enable_inline_triage: bool,
    pub must_keep_tokens: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedTriageMeta {
    pub intent: String,
    pub ambiguities: Option<String>,
}

const ORAL_CORRECTION_PATTERNS_ZH: &[&str] = &[
    "不对应该是",
    "不对，应该是",
    "不对改成",
    "不对，改成",
    "不对换成",
    "不对，换成",
    "不对我是说",
    "说错了应该是",
    "刚才说错了",
    "前面说错了",
    "算了改成",
    "算了，改成",
    "算了换成",
    "算了，换成",
    "算了不用",
    "更正一下",
    "哦不对",
    "啊不对",
];

const ORAL_CORRECTION_PATTERNS_EN: &[&str] = &[
    "wait no ",
    "wait, no",
    "no wait,",
    "actually no,",
    "scratch that",
    "nevermind use ",
    "never mind, use ",
    "never mind use ",
    "i mean use ",
    "correction:",
];

const PROOFREAD_OR_TRANSLATE_PATTERNS: &[&str] = &[
    "找错",
    "错别字",
    "纠错",
    "语病",
    "修改病句",
    "校对",
    "润色以下",
    "逐字翻译",
    "直译",
    "翻译成",
    "翻译以下",
    "proofread",
    "fix typos",
    "spot typos",
    "grammar check",
    "check grammar",
    "translate verbatim",
    "literal translation",
    "translate the following",
];

const STYLE_MIMICRY_PATTERNS: &[&str] = &[
    "模仿文风",
    "保留口语",
    "按原话",
    "方言",
    "谐音梗",
    "押韵",
    "写一首诗",
    "七言绝句",
    "五言律诗",
    "rap歌词",
    "keep exact tone",
    "mimic the style",
    "preserve slang",
];

const STACK_LOG_MARKERS: &[&str] = &[
    "traceback (most recent",
    "panicked at",
    "exception in thread",
    "error[e0",
    "caused by:",
    "syntaxerror:",
    "typeerror:",
    "referenceerror:",
    "at async ",
    "npm err!",
    "cargo error",
];

fn is_disallowed_control_char(ch: char) -> bool {
    let code = ch as u32;
    if code == 0x09 || code == 0x0A {
        return false;
    }
    if code <= 0x1F || code == 0x7F {
        return true;
    }
    if (0x200B..=0x200D).contains(&code) || code == 0xFEFF {
        return true;
    }
    false
}

fn is_cjk(ch: char) -> bool {
    let cp = ch as u32;
    (0x4E00..=0x9FFF).contains(&cp) || (0x3400..=0x4DBF).contains(&cp)
}

/// Stage 0 本地零损耗确定性规整（< 1ms 纯函数，零语义改写）
pub fn sanitize_lossless_input(raw: &str) -> String {
    if raw.is_empty() {
        return String::new();
    }

    let mut normalized = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\r' {
            if chars.peek() == Some(&'\n') {
                continue;
            }
            normalized.push('\n');
            continue;
        }
        if is_disallowed_control_char(ch) {
            continue;
        }
        normalized.push(ch);
    }

    let mut out_lines: Vec<String> = Vec::new();
    let mut in_fence = false;
    let mut blank_streak = 0usize;

    for line in normalized.split('\n') {
        let trimmed_start = line.trim_start();
        if trimmed_start.starts_with("```") || trimmed_start.starts_with("~~~") {
            in_fence = !in_fence;
            blank_streak = 0;
            out_lines.push(line.to_string());
            continue;
        }

        if in_fence {
            out_lines.push(line.to_string());
            continue;
        }

        if let Some(fence_idx) = line.find("```") {
            if fence_idx > 0 {
                let prefix = &line[..fence_idx];
                let suffix = &line[fence_idx..];
                let has_inline_tick = prefix.contains('`');
                let suffix_tag = suffix.trim_start_matches('`').trim();
                let valid_fence_open = suffix.starts_with("```")
                    && suffix_tag
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
                if !has_inline_tick && !prefix.trim().is_empty() && valid_fence_open {
                    blank_streak = 0;
                    out_lines.push(prefix.trim_end().to_string());
                    out_lines.push(suffix.trim().to_string());
                    in_fence = true;
                    continue;
                }
            }
        }

        if line.trim().is_empty() {
            blank_streak += 1;
            if blank_streak <= 2 {
                out_lines.push(String::new());
            }
        } else {
            blank_streak = 0;
            out_lines.push(line.to_string());
        }
    }

    out_lines.join("\n").trim().to_string()
}

fn strip_fenced_code_blocks(text: &str) -> String {
    let mut prose = Vec::new();
    let mut in_fence = false;
    for line in text.split('\n') {
        let ts = line.trim_start();
        if ts.starts_with("```") || ts.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if !in_fence {
            prose.push(line);
        }
    }
    prose.join("\n")
}

fn has_oral_self_correction(prose: &str) -> bool {
    for pat in ORAL_CORRECTION_PATTERNS_ZH {
        if prose.contains(pat) {
            return true;
        }
    }
    let lower = prose.to_lowercase();
    for pat in ORAL_CORRECTION_PATTERNS_EN {
        if lower.contains(pat) {
            return true;
        }
    }
    false
}

fn has_long_unpunctuated_asr_run(prose: &str) -> bool {
    let is_clause_sep = |c: char| {
        matches!(
            c,
            '，' | '。'
                | '！'
                | '？'
                | '；'
                | '：'
                | ','
                | '.'
                | '!'
                | '?'
                | ';'
                | ':'
                | '\n'
                | '\r'
                | '('
                | ')'
                | '（'
                | '）'
                | '【'
                | '】'
                | '['
                | ']'
                | '—'
                | '…'
        )
    };

    for clause in prose.split(is_clause_sep) {
        let trimmed = clause.trim();
        if trimmed.is_empty() || trimmed.contains("http://") || trimmed.contains("https://") {
            continue;
        }
        let cjk_count = trimmed.chars().filter(|&c| is_cjk(c)).count();
        if cjk_count >= 70 {
            return true;
        }
        let latin_words = trimmed
            .split_whitespace()
            .filter(|w| w.chars().all(|c| c.is_ascii_alphabetic() || c == '\''))
            .count();
        if latin_words >= 48 {
            return true;
        }
    }
    false
}

fn has_glued_stack_and_prose(text: &str, prose: &str) -> bool {
    if text.contains("```") {
        return false;
    }
    let lower = text.to_lowercase();
    if !STACK_LOG_MARKERS.iter().any(|m| lower.contains(m)) {
        return false;
    }
    let cjk_count = prose.chars().filter(|&c| is_cjk(c)).count();
    cjk_count >= 10 || prose.split_whitespace().count() >= 16
}

fn is_code_line_likely(line: &str) -> bool {
    let t = line.trim();
    if t.is_empty() {
        return false;
    }
    let lower = t.to_ascii_lowercase();
    const CODE_PREFIXES: &[&str] = &[
        "fn ", "pub ", "let ", "const ", "var ", "import ", "export ", "from ", "def ", "class ",
        "return ", "if ", "for ", "while ", "match ", "select ", "insert ", "update ", "delete ",
        "create ", "alter ", "#include ", "package ", "func ", "//", "/*", "* ", "#!/", "$ ",
    ];
    if CODE_PREFIXES.iter().any(|p| lower.starts_with(p)) {
        return true;
    }
    let sym_count = t
        .chars()
        .filter(|c| matches!(c, '{' | '}' | ';' | '(' | ')' | '=' | '<' | '>' | '[' | ']' | '|' | '&' | '\\'))
        .count();
    let cjk_count = t.chars().filter(|&c| is_cjk(c)).count();
    sym_count >= 3 && cjk_count < 4
}

pub fn detect_exemption_reason(lossless_text: &str) -> Option<ExemptReason> {
    let char_count = lossless_text.chars().count();
    if char_count > 4000 {
        return Some(ExemptReason::Oversized);
    }

    let prose = strip_fenced_code_blocks(lossless_text);
    let lower_prose = prose.to_lowercase();
    let head_slice: String = lower_prose.chars().take(260).collect();

    if PROOFREAD_OR_TRANSLATE_PATTERNS
        .iter()
        .any(|p| head_slice.contains(p))
    {
        return Some(ExemptReason::ProofreadOrTranslate);
    }
    if STYLE_MIMICRY_PATTERNS.iter().any(|p| head_slice.contains(p)) {
        return Some(ExemptReason::StyleMimicry);
    }

    let trimmed = lossless_text.trim();
    if (trimmed.starts_with("```")
        && trimmed.ends_with("```")
        && trimmed.len() >= 6
        && !trimmed[3..trimmed.len() - 3].contains("```"))
        || prose.trim().chars().count() < 8
    {
        return Some(ExemptReason::CodeOrRegexHeavy);
    }

    let non_empty_lines: Vec<&str> = lossless_text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    if non_empty_lines.len() >= 3 && !has_glued_stack_and_prose(lossless_text, &prose) {
        let code_lines = non_empty_lines
            .iter()
            .filter(|l| is_code_line_likely(l))
            .count();
        if (code_lines as f32) / (non_empty_lines.len() as f32) > 0.60 {
            return Some(ExemptReason::CodeOrRegexHeavy);
        }
    }

    if char_count < 45 && !has_oral_self_correction(&prose) {
        return Some(ExemptReason::ShortClear);
    }

    None
}

fn is_stop_token(low: &str) -> bool {
    matches!(
        low,
        "http"
            | "https"
            | "true"
            | "false"
            | "null"
            | "none"
            | "todo"
            | "json"
            | "bash"
            | "text"
            | "rust"
            | "html"
    )
}

fn has_mixed_identifier_shape(token: &str) -> bool {
    if !token
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return false;
    }
    let first = match token.chars().next() {
        Some(c) if c.is_ascii_alphabetic() => c,
        _ => return false,
    };
    let _ = first;
    if (token.contains('_') || token.contains('-'))
        && token.chars().any(|c| c.is_ascii_alphabetic())
        && !token.ends_with('_')
        && !token.ends_with('-')
    {
        return true;
    }
    let has_lower = token.chars().any(|c| c.is_ascii_lowercase());
    let has_upper = token.chars().any(|c| c.is_ascii_uppercase());
    if has_lower && has_upper {
        // Reject ordinary capitalized English words like "Please" or "Python"
        let upper_after_first = token.chars().skip(1).any(|c| c.is_ascii_uppercase());
        if upper_after_first {
            return true;
        }
    }
    false
}

fn looks_like_file_or_flag_or_metric(tok: &str) -> bool {
    if tok.starts_with("--")
        && tok.len() >= 4
        && tok[2..]
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return true;
    }
    if tok.starts_with('/')
        && tok.matches('/').count() >= 2
        && tok
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '.' | '_' | '-'))
    {
        return true;
    }
    if tok.contains('/')
        && tok
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '.' | '_' | '-'))
    {
        for ext in [
            ".rs", ".ts", ".tsx", ".js", ".mjs", ".py", ".go", ".json", ".toml", ".yaml", ".yml",
            ".md", ".sql", ".sh", ".css", ".html", ".swift", ".kt", ".cpp", ".h",
        ] {
            if tok.ends_with(ext) {
                return true;
            }
        }
    } else {
        for ext in [
            ".rs", ".ts", ".tsx", ".js", ".mjs", ".py", ".go", ".json", ".toml", ".yaml", ".yml",
            ".md", ".sql", ".sh", ".css", ".html", ".swift", ".kt", ".cpp", ".h",
        ] {
            if tok.len() > ext.len()
                && tok.ends_with(ext)
                && tok[..tok.len() - ext.len()]
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')
            {
                return true;
            }
        }
    }

    // Version tags like v1.4.0 or error codes E0382 or HTTP 402/404/429/500
    if let Some(rest) = tok.strip_prefix('v') {
        if rest.contains('.') && rest.chars().all(|c| c.is_ascii_digit() || c == '.') {
            return true;
        }
    }
    if let Some(rest) = tok.strip_prefix('E') {
        if rest.len() == 4 && rest.chars().all(|c| c.is_ascii_digit()) {
            return true;
        }
    }
    if matches!(
        tok,
        "401" | "402" | "403" | "404" | "409" | "422" | "429" | "500" | "502" | "503" | "504"
    ) {
        return true;
    }

    // Numbers with units (e.g. 224ms, 60fps, 100MB, 10秒)
    for unit in [
        "ms", "sec", "fps", "kHz", "Hz", "MB", "GB", "KB", "TB", "px", "pt", "vw", "vh", "%", "s",
        "毫秒", "分钟", "小时", "秒", "帧",
    ] {
        if let Some(num_part) = tok.strip_suffix(unit) {
            if !num_part.is_empty()
                && num_part.chars().any(|c| c.is_ascii_digit())
                && num_part.chars().all(|c| c.is_ascii_digit() || c == '.')
            {
                return true;
            }
        }
    }

    false
}

fn push_unique_must_keep(
    found: &mut Vec<String>,
    seen_lower: &mut HashSet<String>,
    raw_tok: &str,
) {
    if found.len() >= MAX_MUST_KEEP_TOKENS {
        return;
    }
    let trimmed = raw_tok.trim_matches(|c: char| {
        matches!(
            c,
            '`' | '\''
                | '"'
                | ','
                | '.'
                | ';'
                | ':'
                | '!'
                | '?'
                | '('
                | ')'
                | '['
                | ']'
                | '{'
                | '}'
                | '，'
                | '。'
                | '、'
                | '：'
                | '；'
                | '（'
                | '）'
        )
    });
    let char_len = trimmed.chars().count();
    if !(2..=48).contains(&char_len) {
        return;
    }
    let is_http_code = matches!(
        trimmed,
        "401" | "402" | "403" | "404" | "409" | "422" | "429" | "500" | "502" | "503" | "504"
    );
    if trimmed.chars().all(|c| c.is_ascii_digit()) && !is_http_code {
        return;
    }
    let low = trimmed.to_lowercase();
    if is_stop_token(&low) || seen_lower.contains(&low) {
        return;
    }
    seen_lower.insert(low);
    found.push(trimmed.to_string());
}

/// 提取不可漂移硬约束词指纹（上限 16 项）
pub fn extract_must_keep_tokens(lossless_text: &str) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    let mut seen_lower: HashSet<String> = HashSet::new();

    // 1) Inline backticked short literals (`foo_bar`, `homing-server`)
    let mut rest = lossless_text;
    while let Some(open_idx) = rest.find('`') {
        let after_open = &rest[open_idx + 1..];
        if after_open.starts_with("``") {
            rest = &after_open[2..];
            continue;
        }
        if let Some(close_idx) = after_open.find('`') {
            let inner = &after_open[..close_idx];
            if !inner.contains('\n') && inner.split_whitespace().count() <= 3 {
                push_unique_must_keep(&mut found, &mut seen_lower, inner);
            }
            rest = &after_open[close_idx + 1..];
        } else {
            break;
        }
        if found.len() >= MAX_MUST_KEEP_TOKENS {
            return found;
        }
    }

    // 2) Tokenize on whitespace & CJK punctuation/prose boundaries to capture flags, paths, metrics, and code identifiers
    let mut ascii_span = String::new();
    let flush_span = |span: &mut String,
                      next_cjk_unit: Option<&str>,
                      found_out: &mut Vec<String>,
                      seen_out: &mut HashSet<String>| {
        if span.is_empty() {
            return;
        }
        let candidate = if let Some(unit) = next_cjk_unit {
            if span.chars().all(|c| c.is_ascii_digit() || c == '.') {
                format!("{span}{unit}")
            } else {
                span.clone()
            }
        } else {
            span.clone()
        };
        let clean = candidate.trim_end_matches(|c: char| matches!(c, ',' | '.' | ':' | ';' | ')'));
        if looks_like_file_or_flag_or_metric(clean) || has_mixed_identifier_shape(clean) {
            push_unique_must_keep(found_out, seen_out, clean);
        }
        span.clear();
    };

    let chars: Vec<char> = lossless_text.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        let ch = chars[i];
        if ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-' | '/' | '.' | '%') {
            ascii_span.push(ch);
            i += 1;
            continue;
        }
        let mut cjk_unit: Option<&str> = None;
        if !ascii_span.is_empty()
            && ascii_span
                .chars()
                .all(|c| c.is_ascii_digit() || c == '.')
        {
            let tail: String = chars[i..].iter().take(3).collect();
            for u in ["毫秒", "分钟", "小时", "秒", "帧"] {
                if tail.starts_with(u) {
                    cjk_unit = Some(u);
                    break;
                }
            }
        }
        flush_span(&mut ascii_span, cjk_unit, &mut found, &mut seen_lower);
        if found.len() >= MAX_MUST_KEEP_TOKENS {
            return found;
        }
        i += 1;
    }
    flush_span(&mut ascii_span, None, &mut found, &mut seen_lower);

    found
}

pub fn analyze_prompt_preprocess(raw_input: &str, mode: TriageMode) -> PreprocessReport {
    let lossless_text = sanitize_lossless_input(raw_input);
    let must_keep_tokens = extract_must_keep_tokens(&lossless_text);
    let exempt_reason = detect_exemption_reason(&lossless_text);
    let prose = strip_fenced_code_blocks(&lossless_text);

    let mut raw_score = 0.0f32;
    if has_oral_self_correction(&prose) {
        raw_score += 0.60;
    }
    if has_long_unpunctuated_asr_run(&prose) {
        raw_score += 0.55;
    }
    if has_glued_stack_and_prose(&lossless_text, &prose) {
        raw_score += 0.50;
    }

    let chaos_score = raw_score.clamp(0.0, 1.0);
    let char_count = lossless_text.chars().count();

    let enable_inline_triage = match mode {
        TriageMode::Off => false,
        _ if matches!(
            exempt_reason,
            Some(
                ExemptReason::ProofreadOrTranslate
                    | ExemptReason::StyleMimicry
                    | ExemptReason::Oversized
                    | ExemptReason::CodeOrRegexHeavy
            )
        ) =>
        {
            false
        }
        TriageMode::On => char_count >= 12,
        TriageMode::Auto => exempt_reason.is_none() && chaos_score >= 0.48,
    };

    PreprocessReport {
        lossless_text,
        chaos_score,
        exempt_reason,
        enable_inline_triage,
        must_keep_tokens,
    }
}

pub fn normalize_ambiguity_field(raw: &str) -> Option<String> {
    let t = raw.trim();
    if t.is_empty() {
        return None;
    }
    let low = t.to_ascii_lowercase();
    if matches!(low.as_str(), "none" | "n/a" | "null")
        || matches!(t, "无" | "暂无" | "-" | "—")
    {
        return None;
    }
    Some(t.to_string())
}

pub fn parse_triage_header_line(line: &str) -> Option<ParsedTriageMeta> {
    let rest = line.trim().strip_prefix("@triage:")?.trim();
    if rest.is_empty() {
        return None;
    }
    if let Some((intent_part, amb_part)) = rest.split_once('|') {
        let intent = intent_part.trim();
        if intent.is_empty() {
            return None;
        }
        Some(ParsedTriageMeta {
            intent: intent.to_string(),
            ambiguities: normalize_ambiguity_field(amb_part),
        })
    } else {
        Some(ParsedTriageMeta {
            intent: rest.to_string(),
            ambiguities: None,
        })
    }
}

pub fn audit_hard_token_fidelity(
    must_keep_tokens: &[String],
    optimized_prompt: &str,
) -> Vec<String> {
    if must_keep_tokens.is_empty() || optimized_prompt.trim().is_empty() {
        return Vec::new();
    }
    let hay_lower = optimized_prompt.to_lowercase();
    let compact_hay: String = hay_lower.chars().filter(|c| !c.is_whitespace()).collect();
    must_keep_tokens
        .iter()
        .filter(|tok| {
            let needle = tok.to_lowercase();
            let compact_needle: String = needle.chars().filter(|c| !c.is_whitespace()).collect();
            !hay_lower.contains(&needle) && !compact_hay.contains(&compact_needle)
        })
        .cloned()
        .collect()
}

pub fn append_missing_hard_constraints(
    optimized_prompt: &str,
    missing_tokens: &[String],
    is_en: bool,
) -> String {
    if missing_tokens.is_empty() {
        return optimized_prompt.to_string();
    }
    let base = optimized_prompt.trim_end();
    let sep = if is_en { ", " } else { "、" };
    let formatted = missing_tokens
        .iter()
        .map(|t| format!("`{t}`"))
        .collect::<Vec<_>>()
        .join(sep);
    let title = if is_en {
        "# Preserved Hard Constraints"
    } else {
        "# 补充硬性约束（源自原始输入）"
    };
    if base.contains(title) {
        return format!("{base}\n- {formatted}");
    }
    if is_en {
        format!(
            "{base}\n\n{title}\n- Strictly preserve and honor these exact identifiers, flags, paths, and metrics from the raw request without renaming or altering them: {formatted}."
        )
    } else {
        format!(
            "{base}\n\n{title}\n- 执行时请严格保留并对齐以下源自原始输入的专有标识符、路径参数与量化指标，禁止擅自改名或省略：{formatted}。"
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stage0_sanitizer_preserves_fenced_blocks_and_splits_glued_fences() {
        let raw = "\u{FEFF}帮我看下报错\u{200B}```rust\r\nfn demo() {\r\n\r\n\r\n\r\n    let x = 1;\r\n}\r\n```\r\n\r\n\r\n\r\n多谢";
        let out = sanitize_lossless_input(raw);
        assert!(!out.contains('\u{FEFF}'));
        assert!(!out.contains('\u{200B}'));
        assert!(!out.contains('\r'));
        assert!(out.starts_with("帮我看下报错\n```rust\n"));
        assert!(out.contains("fn demo() {\n\n\n\n    let x = 1;\n}"));
        assert!(out.ends_with("```\n\n\n多谢"));
    }

    #[test]
    fn exemptions_and_chaos_gate_protect_proofreading_and_trigger_on_oral_noise() {
        let short = analyze_prompt_preprocess("用 Rust 实现一个无锁队列", TriageMode::Auto);
        assert_eq!(short.exempt_reason, Some(ExemptReason::ShortClear));
        assert!(!short.enable_inline_triage);

        let proof = analyze_prompt_preprocess(
            "请帮我找错并校对下面这段话的错别字：不对应该是这个方案得效果非常好但是细节还要观察",
            TriageMode::On,
        );
        assert_eq!(
            proof.exempt_reason,
            Some(ExemptReason::ProofreadOrTranslate)
        );
        assert!(!proof.enable_inline_triage);

        let oral = analyze_prompt_preprocess(
            "帮我写个贪吃蛇小游戏不对改成俄罗斯方块用 Three.js 锁定 60fps",
            TriageMode::Auto,
        );
        assert_eq!(oral.exempt_reason, None);
        assert!(oral.enable_inline_triage);
        assert!(oral.must_keep_tokens.iter().any(|t| t == "60fps"));
    }

    #[test]
    fn must_keep_extractor_and_fidelity_audit_catch_dropped_identifiers() {
        let raw = "排查 `homing-server` 在 ralph_loop 下调用 AXObserver 超过 224ms 报 402 的 bug，见 src/window_perch.rs 并带 --notify";
        let tokens = extract_must_keep_tokens(raw);
        assert!(tokens.contains(&"homing-server".to_string()));
        assert!(tokens.contains(&"ralph_loop".to_string()));
        assert!(tokens.contains(&"AXObserver".to_string()));
        assert!(tokens.contains(&"224ms".to_string()));
        assert!(tokens.contains(&"402".to_string()));
        assert!(tokens.contains(&"src/window_perch.rs".to_string()));
        assert!(tokens.contains(&"--notify".to_string()));

        let drifted = "# 角色设定\n架构师\n\n# 核心任务\n排查服务监听超过 224ms 的问题";
        let missing = audit_hard_token_fidelity(&tokens, drifted);
        assert!(missing.contains(&"homing-server".to_string()));
        assert!(!missing.contains(&"224ms".to_string()));

        let patched = append_missing_hard_constraints(drifted, &missing, false);
        assert!(audit_hard_token_fidelity(&tokens, &patched).is_empty());
    }

    #[test]
    fn triage_header_parser_handles_ambiguities_and_none() {
        let p = parse_triage_header_line("@triage:实现俄罗斯方块|未指定移动端或桌面端键位")
            .unwrap();
        assert_eq!(p.intent, "实现俄罗斯方块");
        assert_eq!(
            p.ambiguities.as_deref(),
            Some("未指定移动端或桌面端键位")
        );

        let p_none = parse_triage_header_line("@triage:修复 402 错误|无").unwrap();
        assert_eq!(p_none.ambiguities, None);
    }
}
