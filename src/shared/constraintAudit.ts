import rules from './constraintRules.json' with { type: 'json' };

// Keep the vocabulary and sample corpus shared with the desktop audit. No model
// calls here: only an explicit bound or scope conflict should stop a writeback.
const regex = (pattern: string) => new RegExp(pattern, 'iu');
const mask = new RegExp(rules.mask, 'giu');
const split = regex(rules.split);
const skip = regex(rules.skip);
const fixed = regex(rules.fixed);
const quantity = new RegExp(rules.quantity, 'giu');
const bounds = rules.bounds.map(([symbol, before, after]) => ({
  symbol, before: regex(before), after: after ? regex(after) : null,
}));
const scopes = rules.scope.map(([label, keep, change]) => ({
  label, keep: regex(keep), change: regex(change),
}));

interface Limit {
  value: string;
  unit: string;
  op: string;
  explicit: boolean;
}

function clauses(prose: string): string[] {
  return prose.split(/\n# (?:推进与决策协议|Execution & Alignment Protocol)/, 1)[0]
    .replace(mask, ' ').replace(/[*_]/g, '').replaceAll('％', '%')
    .replace(/(例如|比如|示例|举例)[，,]/g, '$1：')
    .split(split).map(line => line.trim()).filter(line => line && !skip.test(line));
}

function limits(lines: string[]): Limit[] {
  const out: Limit[] = [];
  for (const line of lines) {
    for (const match of line.matchAll(quantity)) {
      const before = line.slice(0, match.index).trimEnd();
      const after = line.slice((match.index ?? 0) + match[0].length).trimStart();
      const [, start, end, rawUnit] = match;
      const n = '零一二三四五六七八九十'.indexOf(start);
      const first = n >= 0 ? String(n) : start === '两' ? '2' : start;
      const value = end ? first + '–' + end : first;
      const unit = rawUnit.toLowerCase().replace(/^(word|page|character|second|minute|hour|day)$/, '$1s');
      const bound = bounds.find(b => b.before.test(before) || b.after?.test(after));
      const op = end ? '' : bound?.symbol ?? '';
      const explicit = Boolean(bound || fixed.test(before) || (end && /^(字|页|words?|pages?)$/.test(unit)));
      out.push({ value, unit, op, explicit });
      if (out.length === 64) return out;
    }
  }
  return out;
}

function label(limit: Limit): string {
  return limit.op + limit.value + limit.unit;
}

export function constraintChanges(source: string, result: string, corrected: boolean): string[] {
  if (!source.trim() || !result.trim()) return [];
  const raw = clauses(source);
  const output = clauses(result);
  const original = limits(raw);
  const changes = new Set<string>();
  const rewritten = limits(output);
  for (const item of rewritten) {
    const sameUnit = original.filter(old => old.unit === item.unit);
    const sameValue = sameUnit.filter(old => old.value === item.value);
    if (sameValue.some(old => !old.op || old.op === item.op)) continue;
    // A summary may repeat a number without its comparator elsewhere.
    if (!item.op && rewritten.some(r => r.unit === item.unit && r.value === item.value && r.op)) continue;
    const prior = sameValue[0] ?? (sameUnit.length === 1 ? sameUnit[0] : undefined);
    if (!item.explicit && !prior?.explicit) continue;
    changes.add(prior ? label(prior) + ' → ' + label(item) : '+ ' + label(item));
    if (changes.size === 4) return [...changes];
  }
  // Skip deletions when speech explicitly retracts an earlier requirement.
  // Changed values above already have a combined before/after warning.
  if (!corrected) {
    for (const old of original) {
      if (old.op && !rewritten.some(r => r.unit === old.unit)) changes.add('− ' + label(old));
    }
  }
  for (const rule of scopes) {
    if (raw.some(line => rule.keep.test(line)) &&
        output.some(line => rule.change.test(line) && !rule.keep.test(line))) {
      changes.add('≠ ' + rule.label);
    }
  }
  return [...changes].slice(0, 4);
}
