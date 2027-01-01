use regex::{Regex, RegexBuilder};
use std::sync::LazyLock;

type Rule = (String, Regex, Regex);

struct Rules {
    skip: Regex,
    mask: Regex,
    split: Regex,
    fixed: Regex,
    quantity: Regex,
    bounds: Vec<Rule>,
    scope: Vec<Rule>,
}

// This vocabulary and the parity cases are shared with the web preview.
static RULES: LazyLock<Rules> = LazyLock::new(|| {
    #[derive(serde::Deserialize)]
    struct Patterns {
        skip: String,
        mask: String,
        split: String,
        fixed: String,
        quantity: String,
        bounds: Vec<[String; 3]>,
        scope: Vec<[String; 3]>,
    }
    fn compile(s: &str) -> Regex {
        RegexBuilder::new(s).case_insensitive(true).build().expect("constraint pattern")
    }
    fn pairs(rows: Vec<[String; 3]>) -> Vec<Rule> {
        rows.into_iter().map(|[label, a, b]| (label, compile(&a), compile(&b))).collect()
    }
    let src: Patterns = serde_json::from_str(include_str!("../../src/shared/constraintRules.json"))
        .expect("bundled constraint rules");
    Rules {
        skip: compile(&src.skip),
        mask: compile(&src.mask),
        split: compile(&src.split),
        fixed: compile(&src.fixed),
        quantity: compile(&src.quantity),
        bounds: pairs(src.bounds),
        scope: pairs(src.scope),
    }
});

fn clauses(prose: &str) -> Vec<String> {
    let body = prose.split("\n# 推进与决策协议").next().unwrap_or_default()
        .split("\n# Execution & Alignment Protocol").next().unwrap_or_default();
    static EXAMPLE: LazyLock<Regex> = LazyLock::new(|| Regex::new("(例如|比如|示例|举例)[，,]").unwrap());
    let clean = RULES.mask.replace_all(body, " ").replace(['*', '_'], "").replace('％', "%");
    let clean = EXAMPLE.replace_all(&clean, "$1：");
    RULES.split.split(&clean).map(str::trim)
        .filter(|line| !line.is_empty() && !RULES.skip.is_match(line))
        .map(str::to_owned)
        .collect()
}

struct Limit {
    value: String,
    unit: String,
    op: &'static str,
    explicit: bool,
}

impl Limit {
    fn label(&self) -> String {
        format!("{}{}{}", self.op, self.value, self.unit)
    }
}

fn limits(lines: &[String]) -> Vec<Limit> {
    let mut out = Vec::new();
    for line in lines {
        for caps in RULES.quantity.captures_iter(line) {
            let m = caps.get(0).unwrap();
            let before = line[..m.start()].trim_end();
            let after = line[m.end()..].trim_start();
            let first = match &caps[1] {
                "两" => "2".to_owned(),
                s => "零一二三四五六七八九十".chars().position(|c| s.starts_with(c))
                    .map(|n| n.to_string()).unwrap_or_else(|| s.to_owned()),
            };
            let end = caps.get(2);
            let value = match end {
                Some(n) => format!("{first}–{}", n.as_str()),
                None => first,
            };
            let mut unit = caps[3].to_ascii_lowercase();
            if matches!(unit.as_str(), "word" | "page" | "character" | "second" | "minute" | "hour" | "day") {
                unit.push('s');
            }
            let bound = RULES.bounds.iter().find(|(_, left, right)| {
                left.is_match(before) || (!right.as_str().is_empty() && right.is_match(after))
            });
            let op = if end.is_some() { "" } else { bound.map_or("", |r| r.0.as_str()) };
            let explicit = bound.is_some() || RULES.fixed.is_match(before)
                || (end.is_some() && matches!(unit.as_str(), "字" | "页" | "word" | "words" | "page" | "pages"));
            out.push(Limit { value, unit, op, explicit });
            if out.len() == 64 {
                return out;
            }
        }
    }
    out
}

pub fn audit_constraint_changes(raw: &str, output: &str) -> Vec<String> {
    if raw.trim().is_empty() || output.trim().is_empty() {
        return Vec::new();
    }
    let source = super::strip_fenced_code_blocks(raw);
    let raw = clauses(&source);
    let output = clauses(&super::strip_fenced_code_blocks(output));
    let original = limits(&raw);
    let mut changes = Vec::new();
    let rewritten = limits(&output);
    for item in &rewritten {
        let same_unit: Vec<_> = original.iter().filter(|old| old.unit == item.unit).collect();
        let same_value: Vec<_> = same_unit.iter().copied().filter(|old| old.value == item.value).collect();
        if same_value.iter().any(|old| old.op.is_empty() || old.op == item.op) {
            continue;
        }
        // A summary may repeat a number without its comparator elsewhere.
        if item.op.is_empty() && rewritten.iter().any(|r| {
            r.unit == item.unit && r.value == item.value && !r.op.is_empty()
        }) {
            continue;
        }
        let prior = same_value.first().copied().or_else(|| {
            (same_unit.len() == 1).then(|| same_unit[0])
        });
        if !item.explicit && !prior.is_some_and(|old| old.explicit) {
            continue;
        }
        let change = match prior {
            Some(old) => format!("{} → {}", old.label(), item.label()),
            None => format!("+ {}", item.label()),
        };
        if !changes.contains(&change) {
            changes.push(change);
        }
        if changes.len() == 4 {
            return changes;
        }
    }
    // Skip deletions on spoken corrections. Replacements already have a
    // combined before/after warning.
    if !super::has_oral_self_correction(&source) {
        for old in &original {
            if !old.op.is_empty() && !rewritten.iter().any(|r| r.unit == old.unit) {
                let removed = format!("− {}", old.label());
                if !changes.contains(&removed) {
                    changes.push(removed);
                }
            }
        }
    }
    for (label, keep, change) in &RULES.scope {
        if raw.iter().any(|line| keep.is_match(line))
            && output.iter().any(|line| change.is_match(line) && !keep.is_match(line))
        {
            changes.push(format!("≠ {label}"));
        }
    }
    changes.truncate(4);
    changes
}

#[cfg(test)]
mod tests {
    use super::audit_constraint_changes;
    use super::super::audit_hard_token_fidelity;

    #[test]
    fn shared_fidelity_cases() {
        #[derive(serde::Deserialize)]
        struct Cases {
            changes: Vec<(String, String, Vec<String>)>,
            tokens: Vec<(Vec<String>, String, Vec<String>)>,
        }
        let cases: Cases = serde_json::from_str(include_str!("../../tests/promptFidelity.json")).unwrap();
        for (raw, output, expected) in cases.changes {
            assert_eq!(audit_constraint_changes(&raw, &output), expected, "{raw} / {output}");
        }
        for (tokens, output, expected) in cases.tokens {
            assert_eq!(audit_hard_token_fidelity(&tokens, &output), expected, "{output}");
        }
    }
}
