import bundledProfile from './default.json' with { type: 'json' };
import {
  EMOTIONS, GESTURES, LOOPS, SCENES, WALL_STATES,
  type CompanionConfig, type DialogueLine, type ReactionRule, type Scene, type WallSubState,
} from './contracts.ts';

const MAX_BYTES = 256 * 1024;
const DAY = 86_400_000;
const LOCALES = ['zh-CN', 'en'] as const;
type Reader<T> = (value: unknown, path: string) => T;
type Fields = Record<string, Reader<unknown>>;
type FieldValues<T extends Fields> = { [K in keyof T]: ReturnType<T[K]> };

function invalid(path: string, reason: string): never {
  throw new Error(`Companion profile ${path} ${reason}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Only the declared fields are read. Build a fresh value after each child has
// passed its reader so an invalid reload cannot mutate a live profile.
function record<T extends Fields>(fields: T): Reader<FieldValues<T>> {
  return (value, path) => {
    if (!isRecord(value)) invalid(path, 'must be an object');
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(fields, key)) invalid(`${path}.${key}`, 'is an unknown field');
    }
    const result: Record<string, unknown> = {};
    for (const [key, read] of Object.entries(fields)) {
      const child = `${path}.${key}`;
      if (!Object.hasOwn(value, key)) invalid(child, 'is required');
      result[key] = read(value[key], child);
    }
    return result as FieldValues<T>;
  };
}

function numberIn(min: number, max: number, integer = false): Reader<number> {
  return (value, path) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max ||
        (integer && !Number.isInteger(value))) {
      invalid(path, `must be ${integer ? 'an integer' : 'a finite number'} between ${min} and ${max}`);
    }
    return value;
  };
}

const integerIn = (min: number, max: number) => numberIn(min, max, true);
const probability = numberIn(0, 1);
const weight = numberIn(0.001, 1000);
const cooldown = integerIn(0, 7 * DAY);
const version: Reader<1> = (v, p) => v === 1 ? 1 : invalid(p, 'must be 1');
const bool: Reader<boolean> = (v, p) => typeof v === 'boolean' ? v : invalid(p, 'must be a boolean');

function oneOf<T extends string>(allowed: readonly T[]): Reader<T> {
  return (value, path) => allowed.find(entry => entry === value) ?? invalid(path, `must be one of ${allowed.join(', ')}`);
}

function arrayOf<T>(item: Reader<T>, limit: number): Reader<T[]> {
  return (value, path) => {
    if (!Array.isArray(value) || value.length === 0 || value.length > limit) {
      invalid(path, `must contain between 1 and ${limit} entries`);
    }
    return value.map((entry, i) => item(entry, `${path}[${i}]`));
  };
}

function subsetOf<T extends string>(allowed: readonly T[]): Reader<T[]> {
  const read = arrayOf(oneOf(allowed), allowed.length);
  return (value, path) => {
    const entries = read(value, path);
    if (new Set(entries).size !== entries.length) invalid(path, 'contains a duplicate');
    return entries;
  };
}

const id: Reader<string> = (v, path) => {
  if (typeof v !== 'string' || v.length > 64 || !/^[A-Za-z][A-Za-z0-9]*(?:[._-][A-Za-z0-9]+)*$/.test(v)) {
    invalid(path, 'must be a short identifier containing letters, numbers, dots, underscores or hyphens');
  }
  return v;
};

// Copy is rendered as plain text. Asset fields have their own exact atlas allowlist.
const markupOrUrl = /<\/?[a-z][^>]*>|[a-z][a-z\d+.\-]*:\/\/|\/\/[^/\s]|\b(?:data|javascript|vbscript|file):|\bwww\./iu;
const controlCharacter = /\p{Cc}|[\u2028\u2029]/u;
const charCount = (s: string) => Array.from(s).length;

function phrase(max: number): Reader<string> {
  return (value, path) => {
    if (typeof value !== 'string' || value.trim().length === 0 || charCount(value) > max ||
        controlCharacter.test(value) || markupOrUrl.test(value)) {
      invalid(path, `must be a nonempty single line of plain text up to ${max} characters without URLs or markup`);
    }
    return value;
  };
}

function localized(zh: number, en: number) {
  return record({ 'zh-CN': phrase(zh), en: phrase(en) });
}

const stateMeta = record({
  clip: oneOf(LOOPS), speed: numberIn(0.25, 3), fallback: oneOf(LOOPS),
});

const ruleReader: Reader<ReactionRule> = record({
  id, scene: oneOf(SCENES), from: subsetOf(WALL_STATES), to: oneOf([...WALL_STATES, 'keep'] as const),
  emotion: oneOf(EMOTIONS), gesture: oneOf(GESTURES), priority: integerIn(0, 100), weight,
  cooldownMs: cooldown, durationMs: integerIn(0, 30_000), speakChance: probability,
});

const lineReader: Reader<DialogueLine> = record({
  id, scenes: subsetOf(SCENES), emotions: subsetOf(EMOTIONS), length: oneOf(['short', 'medium', 'long'] as const),
  text: localized(160, 320), weight, cooldownMs: cooldown, minQuietMs: integerIn(0, DAY),
});

const readProfile: Reader<CompanionConfig> = record({
  version,
  persona: record({
    name: localized(48, 64), role: localized(256, 512),
    traits: record({ warmth: probability, curiosity: probability, playfulness: probability, reserve: probability, patience: probability }),
    voice: record({
      oralRatio: probability, maxChars: record({ 'zh-CN': integerIn(4, 160), en: integerIn(8, 320) }),
      catchphrase: localized(160, 320), emoticons: bool,
    }),
    baseline: oneOf(EMOTIONS),
  }),
  thresholds: record({
    comboGapMs: integerIn(100, 5000), comboCount: integerIn(2, 64), burstHz: numberIn(0.5, 80),
    sustainMs: integerIn(1000, DAY), listenMs: integerIn(250, 120_000), restMs: integerIn(500, 300_000),
    idleMs: integerIn(1000, DAY), longIdleMs: integerIn(60_000, DAY),
    breakMs: integerIn(60_000, DAY), breakResetMs: integerIn(1000, DAY),
    nightStart: integerIn(0, 23), nightEnd: integerIn(0, 23),
    gestureGapMs: integerIn(0, 60_000), speechGapMs: integerIn(1000, DAY),
    maxSpeechPerMinute: integerIn(0, 10), historySize: integerIn(1, 128),
  }),
  states: record({
    offWall: stateMeta, ready: stateMeta, ack: stateMeta, rhythm: stateMeta,
    focus: stateMeta, listening: stateMeta, resting: stateMeta,
  }),
  rules: arrayOf(ruleReader, 256), dialogue: arrayOf(lineReader, 1024),
});

function validateTiming(t: CompanionConfig['thresholds']) {
  if (!(t.comboGapMs < t.listenMs && t.listenMs < t.restMs && t.restMs < t.idleMs && t.idleMs < t.longIdleMs)) {
    invalid('$.thresholds', 'requires comboGapMs < listenMs < restMs < idleMs < longIdleMs');
  }
  if (t.sustainMs <= t.comboGapMs) invalid('$.thresholds.sustainMs', 'must exceed the combo gap');
  if (t.breakResetMs >= t.breakMs) invalid('$.thresholds.breakResetMs', 'must be shorter than breakMs');
  if (t.nightStart === t.nightEnd) invalid('$.thresholds.nightEnd', 'must differ from nightStart');
}

const quietScenes: ReadonlySet<Scene> = new Set(['idle', 'longIdle', 'break', 'night']);

function validateWallRule(rule: ReactionRule, path: string) {
  const offWall = rule.from.includes('offWall');
  if (rule.scene === 'arrive') {
    if (rule.from.length !== 1 || !offWall || rule.to === 'offWall' || rule.to === 'keep') {
      invalid(path, 'must enter a wall state from offWall on arrival');
    }
  } else if (rule.scene === 'leave') {
    if (offWall || rule.to !== 'offWall') invalid(path, 'must leave a wall state for offWall');
  } else if (rule.to === 'offWall' || (offWall && (rule.to !== 'keep' || !quietScenes.has(rule.scene)))) {
    invalid(path, 'may change wall attachment only on arrival or departure');
  }
  if (rule.gesture !== 'still' && rule.durationMs === 0) invalid(`${path}.durationMs`, 'must allow time for the gesture');
}

function rulesByScene(rules: ReactionRule[]) {
  const groups = new Map<Scene, ReactionRule[]>(SCENES.map(s => [s, []]));
  const motionSources = new Map<ReactionRule, WallSubState[]>();
  for (const [i, r] of rules.entries()) {
    validateWallRule(r, `$.rules[${i}]`);
    groups.get(r.scene)!.push(r);
  }
  for (const [scene, group] of groups) {
    if (!group.length) invalid('$.rules', `requires a reaction for scene ${scene}`);
    for (const r of group) {
      const alwaysHigher = group.filter(other => other.priority > r.priority && other.cooldownMs === 0);
      // A variation with an available line can perform this entire reaction when
      // the higher rules are silent or draw on a different, unavailable line pool.
      const sources = r.from.filter(state => {
        const higher = alwaysHigher.filter(other => other.from.includes(state));
        return !higher.length || (r.speakChance > 0 && !higher.some(other => other.speakChance > 0 && other.emotion === r.emotion));
      });
      motionSources.set(r, sources);
      if (!sources.length) invalid('$.rules', `contains permanently shadowed reaction ${r.id}`);
    }
  }
  const reachable = new Set<WallSubState>(['offWall']);
  let previousSize = 0;
  while (previousSize !== reachable.size) {
    previousSize = reachable.size;
    for (const r of rules) {
      if (r.to !== 'keep' && motionSources.get(r)!.some(s => reachable.has(s))) reachable.add(r.to);
    }
  }
  for (const state of WALL_STATES) {
    if (!reachable.has(state)) invalid('$.rules', `cannot reach state ${state} from offWall`);
    if (state !== 'offWall' && !groups.get('leave')!.some(r => r.from.includes(state))) {
      invalid('$.rules', `cannot leave wall state ${state}`);
    }
  }
  return groups;
}

function quietTimePossible(scene: Scene, minQuietMs: number, t: CompanionConfig['thresholds']) {
  switch (scene) {
    case 'tap': case 'run': case 'burst': case 'sustain': return minQuietMs <= t.comboGapMs;
    case 'pause': return minQuietMs < t.restMs;
    case 'idle': case 'night': return minQuietMs < t.longIdleMs;
    case 'break': return minQuietMs < t.breakResetMs;
    default: return true;
  }
}

function validateReferences(profile: CompanionConfig) {
  const groups = rulesByScene(profile.rules);
  const ids = new Set<string>();
  for (const row of [...profile.rules, ...profile.dialogue]) {
    if (ids.has(row.id)) invalid('$.rules / $.dialogue', `contains duplicate ID ${row.id}`);
    ids.add(row.id);
  }
  const { maxChars, catchphrase } = profile.persona.voice;
  const textSeen = new Set<string>();
  for (const lang of LOCALES) {
    if (charCount(catchphrase[lang]) > maxChars[lang]) invalid(`$.persona.voice.catchphrase.${lang}`, 'exceeds maxChars');
  }
  for (const [i, line] of profile.dialogue.entries()) {
    const path = `$.dialogue[${i}]`;
    for (const lang of LOCALES) {
      if (charCount(line.text[lang]) > maxChars[lang]) invalid(`${path}.text.${lang}`, 'exceeds persona.voice.maxChars');
      for (const scene of line.scenes) {
        const key = `${scene}/${lang}/${line.text[lang].trim().normalize('NFC')}`;
        if (textSeen.has(key)) invalid(`${path}.text.${lang}`, `duplicates an existing line in ${scene}`);
        textSeen.add(key);
      }
    }
    for (const scene of line.scenes) {
      if (!quietTimePossible(scene, line.minQuietMs, profile.thresholds)) {
        invalid(`${path}.minQuietMs`, `cannot be reached during scene ${scene}`);
      }
      if (!groups.get(scene)!.some(r => line.emotions.includes(r.emotion))) {
        invalid(`${path}.scenes`, `has no reaction matching the line's emotions in ${scene}`);
      }
    }
    for (const emotion of line.emotions) {
      if (!line.scenes.some(scene => groups.get(scene)!.some(r => r.emotion === emotion))) {
        invalid(`${path}.emotions`, `has no matching reaction for ${emotion}`);
      }
    }
  }
  for (const [scene, rules] of groups) {
    const lines = profile.dialogue.filter(line => line.scenes.includes(scene));
    if (!lines.length) invalid('$.dialogue', `requires dialogue for scene ${scene}`);
    for (const rule of rules) {
      if (rule.speakChance > 0 && !lines.some(line => line.emotions.includes(rule.emotion))) {
        invalid('$.dialogue', `has no matching line for reaction ${rule.id}`);
      }
    }
  }
}

export function parseCompanionConfig(text: string): CompanionConfig {
  if (typeof text !== 'string' || text.length > MAX_BYTES || new TextEncoder().encode(text).byteLength > MAX_BYTES) {
    invalid('$', 'must be UTF-8 JSON of at most 256 KiB');
  }
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    invalid('$', 'is not valid JSON');
  }
  const profile = readProfile(input, '$');
  validateTiming(profile.thresholds);
  validateReferences(profile);
  return profile;
}

export const defaultConfig: CompanionConfig = parseCompanionConfig(JSON.stringify(bundledProfile));
