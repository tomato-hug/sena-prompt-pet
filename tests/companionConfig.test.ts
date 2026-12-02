import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { defaultConfig, parseCompanionConfig } from '../src/companion/config.ts';
import { LOOPS, SCENES, WALL_STATES, type CompanionConfig } from '../src/companion/contracts.ts';

const raw = readFileSync(new URL('../src/companion/default.json', import.meta.url), 'utf8');
const maxBytes = 256 * 1024;
const locales = ['zh-CN', 'en'] as const;
const fresh = () => structuredClone(defaultConfig);

function rejected(edit: (p: CompanionConfig) => void, error: RegExp) {
  const profile = fresh();
  edit(profile);
  assert.throws(() => parseCompanionConfig(JSON.stringify(profile)), error);
}

test('the packaged JSON passes the production parser and all animation names identify shipped WebPs', () => {
  assert.deepEqual(defaultConfig, JSON.parse(raw));
  assert.deepEqual(parseCompanionConfig(raw), defaultConfig);
  assert.deepEqual(Object.keys(defaultConfig.states).sort(), [...WALL_STATES].sort());
  for (const clip of LOOPS) {
    const webp = readFileSync(new URL(`../public/sprites/${clip}.webp`, import.meta.url));
    assert.equal(webp.subarray(0, 4).toString('ascii'), 'RIFF', `${clip} RIFF header`);
    assert.equal(webp.subarray(8, 12).toString('ascii'), 'WEBP', `${clip} WEBP header`);
  }
});

test('each default scene offers weighted reactions and three distinct lines of each length in each language', () => {
  for (const scene of SCENES) {
    const rules = defaultConfig.rules.filter(rule => rule.scene === scene);
    assert.ok(rules.length >= 2, scene);
    assert.ok(rules.every(r => r.weight > 0), scene);
    const lines = defaultConfig.dialogue.filter(line => line.scenes.includes(scene));
    for (const locale of locales) {
      assert.equal(new Set(lines.map(l => l.text[locale])).size, lines.length, `${scene}/${locale}`);
      for (const length of ['short', 'medium', 'long']) {
        assert.ok(lines.filter(l => l.length === length && l.text[locale].trim()).length >= 3, `${scene}/${length}/${locale}`);
      }
    }
    for (const r of rules) assert.ok(lines.some(line => line.emotions.includes(r.emotion)), r.id);
  }
});

test('an override can change persona, dialogue, rule, time and local clip together', () => {
  const draft = fresh();
  draft.persona.traits.patience = 0.25;
  draft.persona.name.en = 'Little Fox';
  draft.dialogue[0].text['zh-CN'] = '窗边见。';
  draft.rules[0].weight = 1.5;
  draft.thresholds.restMs = 6700;
  draft.states.focus.clip = 'peeking_listen_loop';
  const profile = parseCompanionConfig(JSON.stringify(draft));
  assert.deepEqual(profile, draft);
  assert.notDeepEqual(profile, defaultConfig);
  assert.throws(() => parseCompanionConfig('{"version":1,'));
  assert.equal(profile.dialogue[0].text['zh-CN'], '窗边见。');
  assert.deepEqual(defaultConfig, JSON.parse(raw));
});

test('the size limit applies to UTF-8 bytes before parsing and includes the exact boundary', () => {
  const padded = raw + ' '.repeat(maxBytes - Buffer.byteLength(raw));
  assert.equal(Buffer.byteLength(padded), maxBytes);
  assert.deepEqual(parseCompanionConfig(padded), defaultConfig);
  assert.throws(() => parseCompanionConfig(padded + ' '), /256 KiB/);
  const draft = fresh();
  draft.persona.role.en = '狐'.repeat(90_000);
  const multi = JSON.stringify(draft);
  assert.ok(multi.length < maxBytes && Buffer.byteLength(multi) > maxBytes);
  assert.throws(() => parseCompanionConfig(multi), /256 KiB/);
});

test('the parser rejects malformed JSON, wrong roots, unknown versions and incomplete objects', () => {
  for (const bad of ['{', 'null', '[]', '"text"', '{}']) assert.throws(() => parseCompanionConfig(bad));
  rejected(p => { Object.assign(p, { version: 2 }); }, /version/);
  rejected(p => { Reflect.deleteProperty(p.states, 'listening'); }, /states\.listening/);
  rejected(p => { Reflect.deleteProperty(p.persona.traits, 'reserve'); }, /traits\.reserve/);
  rejected(p => { Reflect.deleteProperty(p.rules[0], 'from'); }, /rules\[0\]\.from/);
  rejected(p => { Reflect.deleteProperty(p.dialogue[0].text, 'en'); }, /text\.en/);
  rejected(p => { Object.assign(p.persona.voice, { emoticons: 'false' }); }, /voice\.emoticons/);
  rejected(p => { Object.assign(p.states, { ack: [] }); }, /states\.ack/);
});

test('unknown fields are rejected throughout the profile, including prototype-like JSON keys', () => {
  const nested: Array<(p: CompanionConfig) => object> = [
    p => p, p => p.persona, p => p.persona.name, p => p.persona.role, p => p.persona.traits,
    p => p.persona.voice, p => p.persona.voice.maxChars, p => p.persona.voice.catchphrase,
    p => p.thresholds, p => p.states, p => p.states.ready, p => p.rules[0], p => p.dialogue[0], p => p.dialogue[0].text,
  ];
  for (const at of nested) {
    rejected(p => { Object.defineProperty(at(p), '__proto__', { enumerable: true, value: {} }); }, /unknown field/);
  }
});

test('both clip references are allowlisted and localized text is bounded plain copy', () => {
  for (const key of ['clip', 'fallback']) {
    for (const bad of ['../../sprites/peeking_loop', 'https://example.org/a.png', 'typing_loop']) {
      rejected(p => { Object.assign(p.states.ready, { [key]: bad }); }, /states\.ready/);
    }
  }
  for (const bad of [' ', 'a\nb', 'https://example.org', '//example.org/s', 'data:text/html,hello', '<b>Hello</b>']) {
    rejected(p => { p.dialogue[0].text.en = bad; }, /text\.en/);
  }
  rejected(p => { p.dialogue[0].text['zh-CN'] = '星'.repeat(33); }, /text\.zh-CN.*maxChars/);
  rejected(p => { p.persona.voice.catchphrase.en = 'a'.repeat(89); }, /catchphrase\.en.*maxChars/);
  const draft = fresh();
  draft.dialogue[0].text['zh-CN'] = '𠮷'.repeat(32);
  assert.equal(Array.from(parseCompanionConfig(JSON.stringify(draft)).dialogue[0].text['zh-CN']).length, 32);
});

test('numbers must be finite and in range, with integral budgets and ordered timing thresholds', () => {
  assert.throws(() => parseCompanionConfig(raw.replace(/"burstHz":\s*6,/, '"burstHz":1e400,')), /burstHz/);
  rejected(p => { Object.assign(p.thresholds, { burstHz: '6' }); }, /thresholds\.burstHz/);
  rejected(p => { p.persona.traits.curiosity = -0.1; }, /traits\.curiosity/);
  rejected(p => { p.persona.voice.oralRatio = 1.01; }, /voice\.oralRatio/);
  rejected(p => { p.rules[0].speakChance = 2; }, /speakChance/);
  rejected(p => { p.rules[0].weight = 0; }, /weight/);
  rejected(p => { p.rules[0].cooldownMs = -1; }, /cooldownMs/);
  rejected(p => { p.rules[0].durationMs = 0; }, /durationMs/);
  rejected(p => { p.dialogue[0].minQuietMs = -1; }, /minQuietMs/);
  rejected(p => { p.states.ack.speed = 100; }, /states\.ack\.speed/);
  rejected(p => { p.thresholds.maxSpeechPerMinute = 1.5; }, /maxSpeechPerMinute/);
  rejected(p => { p.thresholds.comboCount = 1; }, /comboCount/);
  rejected(p => { p.thresholds.restMs = p.thresholds.listenMs; }, /listenMs < restMs/);
  rejected(p => { p.thresholds.longIdleMs = 59_999; }, /longIdleMs/);
  rejected(p => { p.thresholds.breakResetMs = p.thresholds.breakMs; }, /breakResetMs/);
  rejected(p => { p.thresholds.nightEnd = p.thresholds.nightStart; }, /nightEnd/);
});

test('IDs, reference arrays and per-scene localized lines are unique and all enums are checked', () => {
  rejected(p => { p.rules[0].id = '../bad'; }, /rules\[0\]\.id/);
  rejected(p => { p.dialogue[0].id = p.rules[0].id; }, /duplicate ID/);
  rejected(p => { p.rules[0].from.push('offWall'); }, /duplicate/);
  rejected(p => { p.dialogue[0].scenes.push('arrive'); }, /duplicate/);
  rejected(p => { p.dialogue[0].emotions = []; }, /emotions/);
  rejected(p => { p.dialogue[1].text.en = p.dialogue[0].text.en; }, /duplicates an existing line/);
  rejected(p => { Object.assign(p.rules[0], { to: 'jump' }); }, /rules\[0\]\.to/);
  rejected(p => { Object.assign(p.rules[0], { gesture: 'wave' }); }, /gesture/);
  rejected(p => { Object.assign(p.persona, { baseline: 'cross' }); }, /baseline/);
  rejected(p => { Object.assign(p.dialogue[0], { length: 'huge' }); }, /length/);
  rejected(p => { Object.assign(p.dialogue[0], { scenes: ['typo'] }); }, /scenes/);
});

test('rejects missing scenes, unreachable wall states, impossible attachment and shadowed rules', () => {
  rejected(p => { p.rules = p.rules.filter(r => r.scene !== 'sustain'); }, /scene sustain/);
  rejected(p => { p.rules.forEach(r => { if (r.to === 'rhythm') r.to = 'focus'; }); }, /cannot reach state rhythm/);
  rejected(p => { p.rules.filter(r => r.scene === 'leave').forEach(r => { r.from = r.from.filter(s => s !== 'focus'); }); }, /cannot leave wall state focus/);
  rejected(p => { p.rules[0].to = 'keep'; }, /must enter a wall state/);
  rejected(p => { p.rules.find(r => r.scene === 'night')!.to = 'resting'; }, /wall attachment/);
  rejected(p => { p.rules[1].priority = p.rules[0].priority - 1; p.rules[1].speakChance = 0; }, /shadowed reaction/);
  // A lower variation can perform its own line, gesture and destination when the lead has no eligible line.
  const voiceFallback = fresh();
  voiceFallback.rules[1].priority = voiceFallback.rules[0].priority - 1;
  voiceFallback.rules[1].to = 'ack';
  for (const r of voiceFallback.rules.filter(rule => rule.scene === 'tap')) r.to = 'ready';
  assert.doesNotThrow(() => parseCompanionConfig(JSON.stringify(voiceFallback)));
});

test('every dialogue reference and every speaking reaction has a matching scene and emotion', () => {
  rejected(p => { p.dialogue = p.dialogue.filter(l => !l.scenes.includes('leave')); }, /scene leave/);
  rejected(p => { p.dialogue[0].emotions = ['playful']; }, /no reaction matching/);
  rejected(p => { p.dialogue[0].emotions.push('playful'); }, /no matching reaction for playful/);
  rejected(p => { p.dialogue.find(l => l.scenes.includes('tap'))!.minQuietMs = p.thresholds.comboGapMs + 1; }, /minQuietMs.*scene tap/);
  rejected(p => { p.dialogue.find(l => l.scenes.includes('pause'))!.minQuietMs = p.thresholds.restMs; }, /minQuietMs.*scene pause/);
  rejected(p => { p.dialogue.find(l => l.scenes.includes('break'))!.minQuietMs = p.thresholds.breakResetMs; }, /minQuietMs.*scene break/);
  rejected(p => { p.dialogue = p.dialogue.filter(l => !(l.scenes.includes('arrive') && l.emotions.includes('curious'))); }, /no matching line for reaction arrive\.peek/);
});
