#[path = "constraint_audit.rs"]
mod constraint_audit;
pub use constraint_audit::audit_constraint_changes;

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
    pub exclude_generative_media_in_auto: bool,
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

const PAIRED_GEN_FLAGS: &[&str] = &[
    "ar", "aspect", "v", "version", "niji", "s", "stylize", "c", "chaos", "w", "weird", "iw", "cw",
    "sw", "q", "quality", "seed", "sref", "cref", "oref", "p", "profile", "style", "stop",
    "repeat", "r", "fps", "motion", "cfg", "gs", "steps", "duration", "dur", "camera", "zoom",
    "pan",
];

const SHORT_GEN_BOOL_FLAGS: &[&str] = &[
    "tile", "raw", "turbo", "relax", "fast", "draft", "hd", "video", "loop",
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
        .filter(|c| {
            matches!(
                c,
                '{' | '}' | ';' | '(' | ')' | '=' | '<' | '>' | '[' | ']' | '|' | '&' | '\\'
            )
        })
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
        || prose.trim().is_empty()
        || (prose.trim().chars().count() < 8 && is_code_line_likely(&prose))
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
        let upper_after_first = token.chars().skip(1).any(|c| c.is_ascii_uppercase());
        if upper_after_first {
            return true;
        }
    }
    false
}

fn is_optics_or_aspect_or_resolution(tok: &str) -> bool {
    let low = tok.to_ascii_lowercase();
    if let Some(rest) = low.strip_prefix("f/") {
        if !rest.is_empty()
            && rest.chars().any(|c| c.is_ascii_digit())
            && rest.chars().all(|c| c.is_ascii_digit() || c == '.')
        {
            return true;
        }
    }
    if matches!(
        low.as_str(),
        "16:9"
            | "9:16"
            | "21:9"
            | "4:3"
            | "3:4"
            | "3:2"
            | "2:3"
            | "1:1"
            | "4:5"
            | "5:4"
            | "2.35:1"
            | "2.39:1"
            | "1.85:1"
            | "4k"
            | "8k"
            | "2k"
            | "2160p"
            | "1440p"
            | "1080p"
            | "720p"
    ) {
        return true;
    }
    false
}

fn looks_like_file_or_flag_or_metric(tok: &str) -> bool {
    if is_optics_or_aspect_or_resolution(tok) {
        return true;
    }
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

    // Numbers with units (including physical cm/mm/m/kg/g/ml, focal lengths & digital metrics)
    for unit in [
        "inch", "cm", "mm", "km", "kg", "mg", "ml", "mL", "ms", "sec", "fps", "kHz", "Hz", "MB",
        "GB", "KB", "TB", "px", "pt", "vw", "vh", "in", "ft", "%", "m", "g", "L", "s", "厘米",
        "毫米", "千米", "千克", "毫升", "毫秒", "分钟", "小时", "秒", "帧", "度",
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

fn push_unique_must_keep_bounded(
    found: &mut Vec<String>,
    seen_lower: &mut HashSet<String>,
    raw_tok: &str,
    max_chars: usize,
) {
    if found.len() >= MAX_MUST_KEEP_TOKENS {
        return;
    }
    let trimmed = raw_tok.trim_matches(|c: char| {
        matches!(
            c,
            '`' | '\''
                | '"'
                | '“'
                | '”'
                | '‘'
                | '’'
                | '「'
                | '」'
                | '『'
                | '』'
                | '《'
                | '》'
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
                | '！'
                | '？'
                | '（'
                | '）'
                | '【'
                | '】'
        )
    });
    let char_len = trimmed.chars().count();
    if !(2..=max_chars).contains(&char_len) {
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

fn push_unique_must_keep(
    found: &mut Vec<String>,
    seen_lower: &mut HashSet<String>,
    raw_tok: &str,
) {
    push_unique_must_keep_bounded(found, seen_lower, raw_tok, 48);
}

fn extract_full_urls(
    lossless_text: &str,
    found: &mut Vec<String>,
    seen_lower: &mut HashSet<String>,
) -> Vec<(usize, usize)> {
    let mut url_spans: Vec<(usize, usize)> = Vec::new();
    let chars: Vec<char> = lossless_text.chars().collect();
    let len = chars.len();
    let mut i = 0usize;

    while i + 8 < len {
        let rest_prefix: String = chars[i..(i + 8).min(len)].iter().collect();
        let low_prefix = rest_prefix.to_ascii_lowercase();
        let is_http = low_prefix.starts_with("http://");
        let is_https = low_prefix.starts_with("https://");
        if is_http || is_https {
            let start = i;
            let mut end = if is_https { i + 8 } else { i + 7 };
            while end < len {
                let c = chars[end];
                if c.is_whitespace()
                    || matches!(
                        c,
                        '"' | '\''
                            | '`'
                            | '“'
                            | '”'
                            | '‘'
                            | '’'
                            | '<'
                            | '>'
                            | '('
                            | ')'
                            | '（'
                            | '）'
                            | '【'
                            | '】'
                            | '['
                            | ']'
                            | '{'
                            | '}'
                            | '「'
                            | '」'
                            | '『'
                            | '』'
                            | '《'
                            | '》'
                            | '，'
                            | '。'
                            | '！'
                            | '？'
                            | '；'
                            | '、'
                    )
                {
                    break;
                }
                end += 1;
            }
            let raw_url: String = chars[start..end].iter().collect();
            let clean_url = raw_url.trim_end_matches(|c: char| {
                matches!(c, '.' | ',' | ';' | ':' | '!' | '?')
            });
            if clean_url.len() > 8 {
                push_unique_must_keep_bounded(found, seen_lower, clean_url, 128);
                url_spans.push((start, end));
                if found.len() >= MAX_MUST_KEEP_TOKENS {
                    return url_spans;
                }
            }
            i = end;
            continue;
        }
        i += 1;
    }
    url_spans
}

fn extract_generative_flags(
    lossless_text: &str,
    found: &mut Vec<String>,
    seen_lower: &mut HashSet<String>,
) -> Vec<(usize, usize)> {
    let mut paired_char_spans: Vec<(usize, usize)> = Vec::new();
    let chars: Vec<char> = lossless_text.chars().collect();
    let len = chars.len();
    let mut i = 0usize;

    while i + 2 < len {
        let at_word_start = i == 0 || chars[i - 1].is_whitespace();
        if at_word_start && chars[i] == '-' && chars[i + 1] == '-' && chars[i + 2].is_ascii_alphabetic() {
            let flag_start = i;
            let mut flag_end = i + 2;
            while flag_end < len
                && (chars[flag_end].is_ascii_alphanumeric()
                    || chars[flag_end] == '-'
                    || chars[flag_end] == '_')
            {
                flag_end += 1;
            }
            let flag_raw: String = chars[flag_start..flag_end].iter().collect();
            let flag_key = flag_raw[2..].to_ascii_lowercase();

            if PAIRED_GEN_FLAGS.contains(&flag_key.as_str()) {
                let mut sep_idx = flag_end;
                let has_sep = if sep_idx < len && chars[sep_idx] == '=' {
                    sep_idx += 1;
                    true
                } else {
                    let ws_start = sep_idx;
                    while sep_idx < len && (chars[sep_idx] == ' ' || chars[sep_idx] == '\t') {
                        sep_idx += 1;
                    }
                    sep_idx > ws_start
                };

                if has_sep && sep_idx < len && chars[sep_idx] != '-' {
                    let val_start = sep_idx;
                    let mut val_end = val_start;
                    while val_end < len
                        && (chars[val_end].is_ascii_alphanumeric()
                            || matches!(chars[val_end], '_' | '.' | ':' | '/' | '-'))
                    {
                        val_end += 1;
                    }
                    let val_raw: String = chars[val_start..val_end].iter().collect();
                    let val_clean = val_raw
                        .trim_end_matches(|c: char| matches!(c, ',' | '.' | ';' | ':' | '!' | '?' | ')'));
                    if !val_clean.is_empty() && val_clean.chars().count() <= 32 {
                        let combined = format!("{flag_raw} {val_clean}");
                        push_unique_must_keep(found, seen_lower, &combined);
                        paired_char_spans.push((flag_start, val_end));
                        if found.len() >= MAX_MUST_KEEP_TOKENS {
                            return paired_char_spans;
                        }
                        i = val_end;
                        continue;
                    }
                }
            } else if SHORT_GEN_BOOL_FLAGS.contains(&flag_key.as_str()) {
                let next_ok = flag_end == len
                    || chars[flag_end].is_whitespace()
                    || matches!(
                        chars[flag_end],
                        ',' | ';' | '!' | '?' | ')' | '，' | '。' | '！' | '？' | '；' | '、'
                    );
                if next_ok {
                    push_unique_must_keep(found, seen_lower, &flag_raw);
                    paired_char_spans.push((flag_start, flag_end));
                    if found.len() >= MAX_MUST_KEEP_TOKENS {
                        return paired_char_spans;
                    }
                    i = flag_end;
                    continue;
                }
            }
        }
        i += 1;
    }

    paired_char_spans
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

    // 1.2) Full HTTP/HTTPS URLs (including URLs wrapped in Chinese quotes “...”)
    let url_char_spans = extract_full_urls(lossless_text, &mut found, &mut seen_lower);
    if found.len() >= MAX_MUST_KEEP_TOKENS {
        return found;
    }

    // 1.5) Paired generative media CLI flags (--ar 16:9, --v 6.1, --s 250, --style raw) & short flags (--tile, --raw)
    let paired_char_spans = extract_generative_flags(lossless_text, &mut found, &mut seen_lower);
    if found.len() >= MAX_MUST_KEEP_TOKENS {
        return found;
    }
    let is_inside_paired = |char_idx: usize| -> bool {
        paired_char_spans
            .iter()
            .any(|&(s, e)| char_idx >= s && char_idx < e)
            || url_char_spans
                .iter()
                .any(|&(s, e)| char_idx >= s && char_idx < e)
    };

    // 2) Tokenize on whitespace & CJK punctuation/prose boundaries to capture flags, paths, optics, aspect ratios, metrics, and code identifiers
    let mut ascii_span = String::new();
    let mut span_start_idx = 0usize;
    let flush_span = |span: &mut String,
                      start_idx: usize,
                      next_cjk_unit: Option<&str>,
                      found_out: &mut Vec<String>,
                      seen_out: &mut HashSet<String>| {
        if span.is_empty() {
            return;
        }
        if is_inside_paired(start_idx) {
            span.clear();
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
    extract_indexed_figure_tokens(&chars, lossless_text, &mut found, &mut seen_lower);
    if found.len() >= MAX_MUST_KEEP_TOKENS {
        return found;
    }

    let mut i = 0usize;
    while i < chars.len() {
        let ch = chars[i];
        let allow_aspect_colon = ch == ':'
            && !ascii_span.is_empty()
            && ascii_span
                .chars()
                .all(|c| c.is_ascii_digit() || c == '.')
            && i + 1 < chars.len()
            && chars[i + 1].is_ascii_digit();

        if ch.is_ascii_alphanumeric()
            || matches!(ch, '_' | '-' | '/' | '.' | '%')
            || allow_aspect_colon
        {
            if ascii_span.is_empty() {
                span_start_idx = i;
            }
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
            for u in [
                "厘米", "毫米", "千米", "千克", "毫升", "毫秒", "分钟", "小时", "秒", "帧", "度",
            ] {
                if tail.starts_with(u) {
                    cjk_unit = Some(u);
                    break;
                }
            }
        }
        flush_span(
            &mut ascii_span,
            span_start_idx,
            cjk_unit,
            &mut found,
            &mut seen_lower,
        );
        if found.len() >= MAX_MUST_KEEP_TOKENS {
            return found;
        }
        i += 1;
    }
    flush_span(&mut ascii_span, span_start_idx, None, &mut found, &mut seen_lower);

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

    let exclude_generative_media_in_auto =
        should_exclude_generative_media_in_auto_role(&lossless_text);

    PreprocessReport {
        lossless_text,
        chaos_score,
        exempt_reason,
        enable_inline_triage,
        must_keep_tokens,
        exclude_generative_media_in_auto,
    }
}

const EXPLICIT_GEN_ASCII_WORDS: &[&str] = &[
    "sora", "runway", "kling", "veo", "pika", "luma", "seedance", "hailuo", "vidu", "wan2",
    "midjourney", "mj", "flux", "sdxl", "comfyui", "imagen", "controlnet", "lora", "txt2img",
    "img2img", "t2v", "i2v",
];

const EXPLICIT_GEN_PHRASES: &[&str] = &[
    "stable diffusion",
    "dall-e",
    "text-to-image",
    "text-to-video",
    "image-to-video",
    "negative prompt",
    "文生视频",
    "文生視頻",
    "图生视频",
    "圖生視頻",
    "生视频",
    "生視頻",
    "视频生成提示词",
    "視頻生成提示詞",
    "生视频提示词",
    "ai生视频",
    "ai生視頻",
    "可灵",
    "可靈",
    "即梦",
    "即夢",
    "海螺视频",
    "万相",
    "萬相",
    "文生图",
    "文生圖",
    "图生图",
    "圖生圖",
    "生图提示词",
    "ai生图",
    "ai生圖",
    "ai绘画",
    "ai繪畫",
    "ai画图",
    "ai畫圖",
];

const EXPLICIT_GEN_CLI_FLAGS: &[&str] = &[
    "--ar ", "--ar=", "--aspect ", "--aspect=", "--v ", "--v=", "--version ", "--niji",
    "--sref", "--cref", "--oref", "--stylize", "--chaos", "--weird", "--tile", "--motion ",
    "--cfg ", "--steps ",
];

const CONVERSATIONAL_OR_PRODUCTION_PHRASES: &[&str] = &[
    "github.com/",
    "gitlab.com/",
    "吸收理解",
    "理解项目",
    "阅读项目",
    "分析项目",
    "读取项目",
    "读取仓库",
    "代码仓库",
    "项目仓库",
    "开源项目",
    "参考我给你发",
    "我给你发的",
    "我发给你的",
    "发给你的这个",
    "参考这个视频",
    "参考这段视频",
    "参考原视频",
    "参考附件",
    "上传的视频",
    "上传的文件",
    "read the repo",
    "understand the project",
    "attached video",
    "reference video",
    "剪辑",
    "剪輯",
    "剪映",
    "capcut",
    "premiere",
    "final cut",
    "davinci",
    "达芬奇",
    "after effects",
    "remotion",
    "ffmpeg",
    "混剪",
    "粗剪",
    "精剪",
    "卡点",
    "转场",
    "花字",
    "字幕",
    "片头",
    "片尾",
    "后期制作",
    "音乐和语音",
    "配音",
    "旁白",
    "口播",
    "解说词",
    "台词",
    "脚本",
    "腳本",
    "策划",
    "策劃",
    "宣传视频",
    "宣传片",
    "演示视频",
    "推广视频",
    "产品视频",
    "介绍视频",
    "抖音",
    "小红书",
    "小紅書",
    "b站",
    "bilibili",
    "视频号",
    "視頻號",
    "快手",
    "公众号",
    "公眾號",
    "tiktok",
    "youtube",
    "桌宠",
    "桌面端",
    "客户端",
    "开发进入",
    "重新制作",
    "梳理需求",
];

fn contains_ascii_word(lower_text: &str, word: &str) -> bool {
    let bytes = lower_text.as_bytes();
    let wbytes = word.as_bytes();
    if wbytes.is_empty() || bytes.len() < wbytes.len() {
        return false;
    }
    let mut start = 0usize;
    while let Some(rel) = lower_text[start..].find(word) {
        let pos = start + rel;
        let end = pos + wbytes.len();
        let left_ok = pos == 0 || !bytes[pos - 1].is_ascii_alphanumeric();
        let right_ok = end == bytes.len() || !bytes[end].is_ascii_alphanumeric();
        if left_ok && right_ok {
            return true;
        }
        start = pos + 1;
    }
    false
}

const MULTIMODAL_REVISION_OR_REFERENCE_PHRASES: &[&str] = &[
    "当前生成的",
    "刚才生成的",
    "目前生成的",
    "刚生成的",
    "生成的图片有",
    "生成的图有",
    "生成结果有",
    "有几处瑕疵",
    "存在瑕疵",
    "处瑕疵",
    "几处问题",
    "以下几个问题",
    "多生成了",
    "少生成了",
    "漏生成了",
    "画错了",
    "画多了",
    "画少了",
    "生成错了",
    "比例不对",
    "结构不对",
    "结构比例",
    "尺寸不对",
    "位置不对",
    "提供的原图",
    "原图中的",
    "参考原图",
    "对比原图",
    "上传的图",
    "上传的原图",
    "上传的照片",
    "给你的图",
    "给你的原图",
    "发你的图",
    "实拍图",
    "實拍圖",
    "实物图",
    "實物圖",
    "和原图",
    "与原图",
    "跟原图",
    "和实物",
    "与实物",
    "跟实物",
    "中的实物",
    "保持原图",
    "其余保持不变",
    "其他部分保持不变",
    "其余不变",
    "在原图基础上",
    "看是否有帮助",
    "是否有帮助",
    "上一张图",
    "前一张图",
    "上一张圖",
    "前一张圖",
    "generated image has",
    "flaws in the",
    "defects in the",
    "extra groove",
    "compared to the original",
    "original reference",
    "provided photo",
    "provided image",
    "attached image",
    "attached photo",
    "uploaded image",
    "keep the rest unchanged",
    "keep everything else unchanged",
    "see if this helps",
];

fn is_figure_compound_prefix(c: char) -> bool {
    matches!(
        c,
        '试' | '企' | '意' | '贪' | '宏' | '蓝' | '版' | '拼' | '修' | '生' | '抠' | '绘' | '截' | '导'
            | '构' | '草'
    )
}

fn is_cjk_numeral_char(c: char) -> bool {
    matches!(c, '一' | '二' | '三' | '四' | '五' | '六' | '七' | '八' | '九' | '十')
}

fn extract_indexed_figure_tokens(
    chars: &[char],
    raw_text: &str,
    found: &mut Vec<String>,
    seen_lower: &mut HashSet<String>,
) {
    let len = chars.len();
    let mut idx = 0usize;
    while idx < len {
        let ch = chars[idx];
        if (ch == '图' || ch == '圖')
            && !(idx > 0 && is_figure_compound_prefix(chars[idx - 1]))
        {
            let mut j = idx + 1;
            while j < len && (chars[j] == ' ' || chars[j] == '\t') {
                j += 1;
            }
            if j < len && chars[j].is_ascii_digit() {
                let d_start = j;
                while j < len && chars[j].is_ascii_digit() {
                    j += 1;
                }
                if j - d_start <= 3 {
                    let digits: String = chars[d_start..j].iter().collect();
                    push_unique_must_keep(found, seen_lower, &format!("{ch}{digits}"));
                    if found.len() >= MAX_MUST_KEEP_TOKENS {
                        return;
                    }
                }
                idx = j;
                continue;
            } else if idx + 1 < len && is_cjk_numeral_char(chars[idx + 1]) {
                let num_ch = chars[idx + 1];
                let after_ok = match chars.get(idx + 2).copied() {
                    None => true,
                    Some(ac) => {
                        ac.is_whitespace()
                            || matches!(
                                ac,
                                '所' | '示' | '中' | '里' | '的' | '与' | '和' | '、' | '，' | '。' | '：'
                                    | ':'
                            )
                    }
                };
                if after_ok {
                    push_unique_must_keep(found, seen_lower, &format!("{ch}{num_ch}"));
                    if found.len() >= MAX_MUST_KEEP_TOKENS {
                        return;
                    }
                    idx += 2;
                    continue;
                }
            }
        }
        idx += 1;
    }

    let words: Vec<&str> = raw_text.split_whitespace().collect();
    for pair in words.windows(2) {
        let w0 = pair[0].trim_matches(|c: char| {
            matches!(c, '(' | ')' | '[' | ']' | '（' | '）' | ',' | ';' | ':' | '"' | '\'')
        });
        let w0_base = w0.trim_end_matches('.').to_ascii_lowercase();
        if matches!(w0_base.as_str(), "figure" | "fig" | "image" | "img") {
            let w1 = pair[1].trim_matches(|c: char| {
                matches!(
                    c,
                    '#' | '.' | ',' | ';' | ':' | '!' | '?' | ')' | ']' | '，' | '。' | '：'
                )
            });
            if !w1.is_empty() && w1.len() <= 3 && w1.chars().all(|c| c.is_ascii_digit()) {
                let num_tok = pair[1].trim_end_matches(|c: char| {
                    matches!(c, '.' | ',' | ';' | ':' | '!' | '?' | ')' | ']' | '，' | '。' | '：')
                });
                push_unique_must_keep(found, seen_lower, &format!("{w0} {num_tok}"));
                if found.len() >= MAX_MUST_KEEP_TOKENS {
                    return;
                }
            }
        }
    }
}

pub fn has_multimodal_reference_or_iterative_edit_signal(raw_text: &str) -> bool {
    if raw_text.trim().is_empty() {
        return false;
    }
    let chars: Vec<char> = raw_text.chars().collect();
    let mut fig_tokens = Vec::new();
    let mut fig_seen = HashSet::new();
    extract_indexed_figure_tokens(&chars, raw_text, &mut fig_tokens, &mut fig_seen);
    if !fig_tokens.is_empty() {
        return true;
    }
    // 检测 "第1张图" / "第一张图" / "Photo 1"
    for (pos, &ch) in chars.iter().enumerate() {
        if ch == '第' {
            let mut k = pos + 1;
            while k < chars.len() && (chars[k] == ' ' || chars[k] == '\t') {
                k += 1;
            }
            let n_start = k;
            while k < chars.len() && (chars[k].is_ascii_digit() || is_cjk_numeral_char(chars[k])) {
                k += 1;
            }
            while k < chars.len() && (chars[k] == ' ' || chars[k] == '\t') {
                k += 1;
            }
            if k > n_start && k + 1 < chars.len() && chars[k] == '张' {
                let tail: String = chars[k + 1..].iter().take(2).collect();
                if tail.starts_with('图') || tail.starts_with('圖') || tail.starts_with("照片") {
                    return true;
                }
            }
        }
    }
    let lower = raw_text.to_lowercase();
    MULTIMODAL_REVISION_OR_REFERENCE_PHRASES
        .iter()
        .any(|kw| lower.contains(kw))
}

pub fn has_explicit_generative_cli_flag(raw_text: &str) -> bool {
    if raw_text.trim().is_empty() {
        return false;
    }
    let padded = format!(" {} ", raw_text.to_lowercase());
    EXPLICIT_GEN_CLI_FLAGS.iter().any(|f| padded.contains(f))
}

pub fn has_explicit_generative_engine_signal(raw_text: &str) -> bool {
    if raw_text.trim().is_empty() {
        return false;
    }
    let lower = raw_text.to_lowercase();
    if EXPLICIT_GEN_ASCII_WORDS
        .iter()
        .any(|w| contains_ascii_word(&lower, w))
    {
        return true;
    }
    if has_explicit_generative_cli_flag(raw_text) {
        return true;
    }
    EXPLICIT_GEN_PHRASES.iter().any(|p| lower.contains(p))
}

/// 智能匹配（`is_auto_role = true`）下的生成式媒体误判熔断门控：
/// 1) 若输入包含多图编号（图1/图2/Fig 1）、原图实物参照或已生成图片瑕疵纠偏反馈（且未显式携带 `--ar` / `--sref` 等无状态 CLI 标志），
///    必须走对话型/多模态精修指令分支，严禁路由至 `image_generator` 从零捏造脱离原图的摄影描写！
/// 2) 若用户未显式指定 Sora/可灵/Midjourney/`--ar` 等生图生视频引擎，且原始输入包含 URL/代码仓库理解、
///    附件参考、视频剪辑/配乐/语音/脚本策划/抖音宣传片等对话式或工程制作信号，同样严禁路由至直投画面模式。
pub fn should_exclude_generative_media_in_auto_role(raw_text: &str) -> bool {
    if raw_text.trim().is_empty() {
        return false;
    }
    if has_multimodal_reference_or_iterative_edit_signal(raw_text)
        && !has_explicit_generative_cli_flag(raw_text)
    {
        return true;
    }
    if has_explicit_generative_engine_signal(raw_text) {
        return false;
    }
    let lower = raw_text.to_lowercase();
    let http_prefix = ["http", "://"].concat();
    let https_prefix = ["https", "://"].concat();
    if lower.contains(&http_prefix) || lower.contains(&https_prefix) || raw_text.contains("```") {
        return true;
    }
    for tok in lower.split(|c: char| {
        c.is_whitespace()
            || matches!(
                c,
                '"' | '\'' | '`' | '“' | '”' | '(' | ')' | '（' | '）' | '，' | '。' | ',' | ';'
            )
    }) {
        for ext in [
            ".rs", ".ts", ".tsx", ".js", ".mjs", ".py", ".go", ".json", ".toml", ".yaml", ".yml",
            ".md", ".sql", ".sh", ".swift", ".kt", ".cpp",
        ] {
            if tok.len() > ext.len() && tok.ends_with(ext) {
                return true;
            }
        }
    }
    CONVERSATIONAL_OR_PRODUCTION_PHRASES
        .iter()
        .any(|kw| lower.contains(kw))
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

fn contains_literal(hay: &str, needle: &str) -> bool {
    if needle.is_empty() {
        return true;
    }
    let starts_num = needle.as_bytes()[0].is_ascii_digit();
    let ends_num = needle.as_bytes()[needle.len() - 1].is_ascii_digit();
    hay.match_indices(needle).any(|(i, _)| {
        let left = &hay[..i];
        let right = &hay[i + needle.len()..];
        let partial_left = starts_num && left.strip_suffix('.').unwrap_or(left)
            .as_bytes().last().is_some_and(u8::is_ascii_digit);
        let partial_right = ends_num && right.strip_prefix('.').unwrap_or(right)
            .as_bytes().first().is_some_and(u8::is_ascii_digit);
        !partial_left && !partial_right
    })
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
            if needle.starts_with("https://") || needle.starts_with("http://") {
                static URL: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
                    regex::Regex::new(r#"(?i)https?://[^\s'"`“”‘’<>()（）【】\[\]「」『』《》，。！？；、]+"#).unwrap()
                });
                return !URL.find_iter(optimized_prompt).any(|m| {
                    m.as_str().trim_end_matches([',', '.', ';', ':', '!', '?']) == tok.as_str()
                });
            }
            let compact_needle: String = needle.chars().filter(|c| !c.is_whitespace()).collect();
            !contains_literal(&hay_lower, &needle) && !contains_literal(&compact_hay, &compact_needle)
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
    let has_structured_headings = base.starts_with("# ") || base.contains("\n# ");
    if !has_structured_headings {
        let flag_tokens: Vec<&str> = missing_tokens
            .iter()
            .map(String::as_str)
            .filter(|t| t.starts_with("--"))
            .collect();
        let spec_tokens: Vec<&str> = missing_tokens
            .iter()
            .map(String::as_str)
            .filter(|t| !t.starts_with("--"))
            .collect();
        let mut out = base.to_string();
        if !spec_tokens.is_empty() {
            let sep = if out.ends_with([
                '.', ',', ';', '!', '?', '，', '。', '；', '！', '？', '\n',
            ]) {
                " "
            } else {
                ", "
            };
            out.push_str(sep);
            out.push_str(&spec_tokens.join(", "));
        }
        if !flag_tokens.is_empty() {
            out.push(' ');
            out.push_str(&flag_tokens.join(" "));
        }
        return out;
    }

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
        assert!(patched.contains("# 补充硬性约束（源自原始输入）"));
        assert!(audit_hard_token_fidelity(&tokens, &patched).is_empty());
    }

    #[test]
    fn generative_media_flags_optics_and_aspect_ratios_are_preserved_without_markdown_pollution() {
        let raw = "赛博朋克雨夜霓虹少女半身像，85mm f/1.8 浅景深，4K 电影质感 --ar 16:9 --v 6.1 --s 250 --style raw --tile";
        let tokens = extract_must_keep_tokens(raw);
        assert!(tokens.contains(&"--ar 16:9".to_string()));
        assert!(tokens.contains(&"--v 6.1".to_string()));
        assert!(tokens.contains(&"--s 250".to_string()));
        assert!(tokens.contains(&"--style raw".to_string()));
        assert!(tokens.contains(&"--tile".to_string()));
        assert!(tokens.contains(&"85mm".to_string()));
        assert!(tokens.contains(&"f/1.8".to_string()));
        assert!(tokens.contains(&"4K".to_string()));

        // Heading-free generative output missing `--v 6.1`, `--tile`, and `f/1.8`
        let gen_body = "Cyberpunk girl half-body portrait in neon rain alley, 85mm lens, shallow depth of field, 4K cinematic --ar 16:9 --s 250 --style raw";
        let missing = audit_hard_token_fidelity(&tokens, gen_body);
        assert!(missing.contains(&"--v 6.1".to_string()));
        assert!(missing.contains(&"--tile".to_string()));
        assert!(missing.contains(&"f/1.8".to_string()));

        let patched = append_missing_hard_constraints(gen_body, &missing, true);
        assert!(!patched.contains("# Preserved Hard Constraints"));
        assert!(!patched.contains("# 补充硬性约束"));
        assert!(patched.ends_with("--v 6.1 --tile"));
        assert!(patched.contains("f/1.8"));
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
