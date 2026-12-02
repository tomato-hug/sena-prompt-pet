import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CompanionEngine, KeyboardActivityAggregator } from '../src/companion/engine.ts';
import type { ActivitySample, CompanionConfig, DialogueLine, ReactionRule, Scene } from '../src/companion/contracts.ts';

const defaults: CompanionConfig = JSON.parse(readFileSync(new URL('../src/companion/default.json', import.meta.url), 'utf8'));
const wall = ['ready', 'ack', 'rhythm', 'focus', 'listening', 'resting'] as const;
const all = ['offWall', ...wall] as const;

function sample(seq: number, count = 0, idleMs = 0, options: Partial<ActivitySample> = {}): ActivitySample {
  return { seq, count, idleMs, elapsedMs: 225, perched: true, enabled: true, targetChanged: false, ...options };
}

function rule(scene: Scene, options: Partial<ReactionRule> = {}): ReactionRule {
  return {
    id: scene, scene, from: [...all], to: 'keep', emotion: 'curious', gesture: 'ear',
    priority: 50, weight: 1, cooldownMs: 0, durationMs: 400, speakChance: 1, ...options,
  };
}

function line(id: string, scene: Scene, options: Partial<DialogueLine> = {}): DialogueLine {
  return {
    id, scenes: [scene], emotions: ['curious'], length: 'short', text: { 'zh-CN': '在呢。', en: 'Here.' },
    weight: 1, cooldownMs: 0, minQuietMs: 0, ...options,
  };
}

function config(rules: ReactionRule[], dialogue: DialogueLine[] = []): CompanionConfig {
  const c = structuredClone(defaults);
  c.rules = rules;
  c.dialogue = dialogue;
  c.thresholds.gestureGapMs = 0;
  c.thresholds.speechGapMs = 0;
  return c;
}

test('one-second rate, gap-limited consecutive count, sustained duration and independent keyboard quiet', () => {
  const a = new KeyboardActivityAggregator(defaults.thresholds);
  assert.equal(a.push(sample(1, 1), 0)?.rateHz, 1);
  assert.equal(a.push(sample(2, 2), 225)?.streak, 3);
  const run = a.push(sample(3, 3), 450)!;
  assert.equal(run.rateHz, 6);
  assert.equal(run.sustainedMs, 450);
  // A pointer move leaves desktop idle at zero while the keyboard is quiet.
  assert.equal(a.push(sample(4), 675)?.quietMs, 225);
  const next = a.push(sample(5, 1), 1200)!;
  assert.equal(next.streak, 1);
  assert.equal(next.sustainedMs, 0);
  assert.equal(next.newRun, true);
  assert.equal(a.push(sample(6), 2250)?.rateHz, 0);
});

test('input, not elapsed wall time alone, accrues a desktop session; a long idle resets it', () => {
  const t = { ...defaults.thresholds, breakResetMs: 3000 };
  const a = new KeyboardActivityAggregator(t);
  a.push(sample(1, 1), 1000);
  assert.equal(a.push(sample(2, 0, 0, { perched: false }), 2000)?.sessionMs, 1000);
  assert.equal(a.push(sample(3, 0, 500, { perched: false }), 2500)?.sessionMs, 1000);
  assert.equal(a.push(sample(4, 0, 3000), 5000)?.sessionMs, 0);
  assert.equal(a.push(sample(5, 1), 5150)?.sessionMs, 0);
});

test('duplicate, malformed and out-of-order data cannot replay, consume an id or move the clock backwards', () => {
  const a = new KeyboardActivityAggregator(defaults.thresholds);
  a.push(sample(4, 1), 450);
  assert.equal(a.push(sample(4, 20), 675), null);
  assert.equal(a.push(sample(3, 20), 675), null);
  assert.equal(a.push(sample(5, 2), 220), null);
  assert.equal(a.push(sample(5, NaN), 675), null);
  assert.equal(a.push(sample(5, 2), Infinity), null);
  assert.equal(a.push(sample(5, 1), 675)?.streak, 2);
  const resumed = a.push(sample(6, 40, 0, { elapsedMs: 600_000 }), 600_675)!;
  assert.equal(resumed.discontinuity, true);
  assert.equal(resumed.streak, 0);
  assert.equal(resumed.sessionMs, 0);
  assert.equal(a.push(sample(7, 1), 600_900)?.streak, 1);
});

test('a discarded future-dated malformed batch cannot expire the next valid performance before it is displayed', () => {
  const c = config([rule('tap')], [line('tap-line', 'tap')]);
  const e = new CompanionEngine(c, () => 0);
  e.step(sample(1), 0, 12, 'en');
  e.step(sample(2, NaN), 75_000, 12, 'en');
  const tap = e.step(sample(2, 1), 225, 12, 'en');
  assert.equal(tap.speech?.id, 'tap-line');
  assert.equal(tap.expression, 'curious');
  assert.equal(tap.pose?.gesture, 'ear');
  assert.equal(tap.nextChangeAtMs, 625);
});

test('default wall posture follows the first batch, sustained work, genuine quiet and immediate resumption', () => {
  const e = new CompanionEngine(structuredClone(defaults), () => 0.999);
  const threshold = defaults.thresholds;
  let seq = 1;
  let now = 0;
  assert.equal(e.step(sample(seq++), now, 12, 'en').state, 'ready');
  assert.equal(e.step(sample(seq++, 1), now += 225, 12, 'en').state, 'ack');
  assert.equal(e.step(sample(seq++, threshold.comboCount), now += 225, 12, 'en').state, 'rhythm');
  const until = now + threshold.sustainMs;
  while (now < until) e.step(sample(seq++, 2), now += 225, 12, 'en');
  assert.equal(e.step(sample(seq++, 2), now += 225, 12, 'en').state, 'focus');
  assert.equal(e.step(sample(seq++), now + threshold.listenMs, 12, 'en').state, 'listening');
  assert.equal(e.step(sample(seq++), now + threshold.restMs, 12, 'en').state, 'resting');
  const back = e.step(sample(seq++, 1), now + threshold.restMs + 225, 12, 'en');
  assert.equal(back.state, 'ack');
  assert.equal(back.pose?.clip, defaults.states.ack.clip);
});

test('a higher priority can interrupt, equal priority coalesces, and blocked events never surface later', () => {
  const c = config([
    rule('tap', { to: 'ack', gesture: 'nod', priority: 10, durationMs: 1600 }),
    rule('run', { to: 'rhythm', gesture: 'ear', priority: 10, durationMs: 800 }),
    rule('burst', { to: 'rhythm', gesture: 'spark', priority: 70, durationMs: 500 }),
  ]);
  const e = new CompanionEngine(c, () => 0);
  e.step(sample(1), 0, 12, 'en');
  const tap = e.step(sample(2, 1), 225, 12, 'en');
  const busy = e.step(sample(3, 2), 450, 12, 'en');
  assert.equal(busy.pose?.serial, tap.pose?.serial);
  assert.equal(busy.state, 'rhythm');
  const burst = e.step(sample(4, 4), 675, 12, 'en');
  assert.equal(burst.pose?.gesture, 'spark');
  assert.notEqual(burst.pose?.serial, tap.pose?.serial);
  const after = e.step(sample(5), 1200, 12, 'en');
  assert.equal(after.pose?.gesture, 'still');
  assert.equal(after.emotion, c.persona.baseline);
  assert.equal(e.step(sample(6), 1600, 12, 'en').pose?.gesture, 'still');
});

test('slowing a streak and editing its posture uses the live structural rule without replaying a lower cue', () => {
  const c = config([
    rule('burst', { to: 'rhythm', gesture: 'spark', priority: 80 }),
    rule('run', { from: ['rhythm'], to: 'listening', priority: 40 }),
  ]);
  const e = new CompanionEngine(c, () => 0);
  const burst = e.step(sample(1, 6), 0, 12, 'en');
  e.step(sample(2, 1), 450, 12, 'en');
  e.step(sample(3, 1), 900, 12, 'en');
  const run = e.step(sample(4, 1), 1125, 12, 'en');
  assert.equal(run.state, 'listening');
  assert.equal(run.pose?.serial, burst.pose?.serial);
  const edited = structuredClone(c);
  edited.rules[1].to = 'focus';
  e.replaceConfig(edited);
  const updated = e.step(sample(5, 1), 1350, 12, 'en');
  assert.equal(updated.state, 'focus');
  assert.equal(updated.pose?.serial, run.pose?.serial);
});

test('a fast typing onset coalesces the current burst once on a fresh positive batch after the gesture gap', () => {
  const c = config([
    rule('tap', { to: 'ack', speakChance: 0, durationMs: 420 }),
    rule('run', { to: 'rhythm', speakChance: 0 }),
    rule('burst', { to: 'rhythm', emotion: 'playful', gesture: 'spark', priority: 70, speakChance: 0.5 }),
  ], [line('quick', 'burst', { emotions: ['playful'] })]);
  c.thresholds.gestureGapMs = 900;
  let draws = 0, seq = 0;
  const e = new CompanionEngine(c, () => { draws++; return 0; });
  const step = (now: number, count = 0) => e.step(sample(++seq, count), now, 12, 'en');
  step(0);
  const tap = step(225, 2);
  for (const now of [450, 675, 900]) {
    assert.equal(step(now, 2).pose?.serial, tap.pose?.serial);
  }
  assert.equal(step(1125).pose?.serial, tap.pose?.serial);
  assert.equal(draws, 0);
  const response = step(1350, 2);
  assert.equal(response.speech?.id, 'quick');
  assert.equal(response.expression, 'playful');
  assert.equal(response.pose?.gesture, 'spark');
  assert.equal(draws, 1);
  for (let now = 1575; now < 6500; now += 225) {
    const ongoing = step(now, 2);
    assert.equal(ongoing.pose?.serial, response.pose?.serial);
    assert.equal(ongoing.speech, null);
  }
  assert.equal(draws, 1);
});

test('a blocked burst cannot resurface after writing stops, slows to a run, or its presentation is cancelled', () => {
  const c = config([
    rule('tap', { speakChance: 0 }),
    rule('run', { to: 'rhythm', speakChance: 0 }),
    rule('burst', { to: 'rhythm', emotion: 'playful', gesture: 'spark', priority: 70 }),
  ], [line('quick', 'burst', { emotions: ['playful'] })]);
  c.thresholds.gestureGapMs = 1500;
  for (const ending of ['pause', 'slower', 'cancel']) {
    const e = new CompanionEngine(c, () => 0);
    let seq = 0;
    const step = (now: number, count = 0) => e.step(sample(++seq, count), now, 12, 'en');
    step(0);
    const tap = step(225, 2);
    assert.equal(step(450, 4).pose?.serial, tap.pose?.serial);
    if (ending === 'cancel') e.cancelPresentation();
    for (const now of [900, 1350, 1800, 2250]) {
      const result = step(now, ending === 'pause' ? 0 : ending === 'slower' ? 1 : 4);
      assert.equal(result.pose?.serial, tap.pose?.serial);
      assert.equal(result.speech, null);
    }
    if (ending === 'pause') assert.equal(step(2475, 1).pose?.gesture, 'ear');
  }
});

test('speech history is conceptual across locales and across interrupt/config replacement, including exhausted pools', () => {
  const c = config([rule('tap', { to: 'ack' })], [line('a', 'tap'), line('b', 'tap')]);
  c.thresholds.maxSpeechPerMinute = 20;
  c.thresholds.historySize = 2;
  const e = new CompanionEngine(c, () => 0);
  assert.equal(e.step(sample(1, 1), 0, 12, 'en').speech?.id, 'a');
  assert.equal(e.interrupt().clearSpeech, true);
  e.replaceConfig(structuredClone(c));
  assert.equal(e.step(sample(2, 1), 5000, 12, 'zh-CN').speech?.id, 'b');
  assert.equal(e.step(sample(3, 1), 10_000, 12, 'en').speech, null);
  assert.equal(e.step(sample(3, 1), 10_225, 12, 'en').speech, null);
});

test('real target departure clears the wall once; timer returns, disable and user interruption never announce leave', () => {
  const c = config([rule('leave', { from: [...wall], to: 'offWall' })], [line('bye', 'leave')]);
  const e = new CompanionEngine(c, () => 0);
  e.step(sample(1), 0, 12, 'en');
  assert.equal(e.step(sample(2, 0, 12000, { perched: false }), 12_000, 12, 'en').speech, null);
  e.step(sample(3), 12_225, 12, 'en');
  assert.equal(e.step(sample(4, 0, 0, { perched: false, enabled: false, targetChanged: true }), 12_450, 12, 'en').speech, null);
  e.step(sample(5), 12_675, 12, 'en');
  assert.equal(e.interrupt().speech, null);
  e.step(sample(6), 13_000, 12, 'en');
  const left = e.step(sample(7, 0, 0, { perched: false, targetChanged: true }), 13_225, 12, 'en');
  assert.equal(left.pose, null);
  assert.equal(left.speech?.id, 'bye');
  assert.equal(e.step(sample(8, 0, 225, { perched: false }), 13_450, 12, 'en').speech, null);
});

test('switching directly between two perched input targets preserves wall continuity without offWall bounce or duplicate arrival', () => {
  const c = config([
    rule('arrive', { to: 'ready', emotion: 'caring', gesture: 'nod', priority: 90 }),
    rule('pause', { to: 'listening', emotion: 'curious', gesture: 'ear', priority: 50 }),
    rule('tap', { to: 'ack', emotion: 'playful', gesture: 'spark', priority: 60 }),
  ], [
    line('welcome', 'arrive', { emotions: ['caring'] }),
    line('tap-line', 'tap', { emotions: ['playful'] }),
  ]);
  const e = new CompanionEngine(c, () => 0);
  const arrival = e.step(sample(1), 0, 12, 'en');
  assert.equal(arrival.state, 'ready');
  assert.equal(arrival.speech?.id, 'welcome');
  const pausedOnFirst = e.step(sample(2, 0, 2200), 2200, 12, 'en');
  assert.equal(pausedOnFirst.state, 'listening');
  assert.notEqual(pausedOnFirst.pose, null);

  const switchedIdle = e.step(sample(3, 0, 0, { perched: true, targetChanged: true }), 2425, 12, 'en');
  assert.equal(switchedIdle.state, 'ready');
  assert.notEqual(switchedIdle.pose, null);
  assert.equal(switchedIdle.speech, null);
  assert.equal(switchedIdle.clearSpeech, true);

  const switchedTyping = e.step(sample(4, 1, 0, { perched: true, targetChanged: true }), 2650, 12, 'en');
  assert.equal(switchedTyping.state, 'ack');
  assert.notEqual(switchedTyping.pose, null);
  assert.equal(switchedTyping.speech?.id, 'tap-line');
});

test('configuration changes the pose and persona weights change both the gesture and its bounded emotion', () => {
  const rules = [
    rule('tap', { id: 'quiet', to: 'ack', emotion: 'calm', gesture: 'still' }),
    rule('tap', { id: 'bright', to: 'ack', emotion: 'playful', gesture: 'spark' }),
  ];
  const c = config(rules);
  c.states.ack = { clip: 'peeking_listen_loop', fallback: 'peeking_loop', speed: 1.23 };
  c.persona.traits.reserve = 1;
  c.persona.traits.playfulness = 0;
  const quiet = new CompanionEngine(c, () => 0.5).step(sample(1, 1), 0, 12, 'en');
  assert.equal(quiet.pose?.clip, 'peeking_listen_loop');
  assert.equal(quiet.pose?.speed, 1.23);
  assert.equal(quiet.emotion, 'calm');
  const bright = structuredClone(c);
  bright.persona.baseline = 'caring';
  bright.persona.traits.reserve = 0;
  bright.persona.traits.playfulness = 1;
  const pet = new CompanionEngine(bright, () => 0.5);
  const excited = pet.step(sample(1, 1), 0, 12, 'en');
  assert.equal(excited.emotion, 'playful');
  assert.equal(excited.pose?.gesture, 'spark');
  assert.equal(pet.step(sample(2), 450, 12, 'en').emotion, 'caring');
});

test('voice style affects the weighted length choice and enforces localized length and emoticon limits', () => {
  const c = config([rule('tap')], [
    line('too-long', 'tap', { text: { 'zh-CN': '一', en: 'A line over the limit' } }),
    line('face', 'tap', { text: { 'zh-CN': '🦊', en: 'Fox :)' } }),
    line('brief', 'tap'), line('long', 'tap', { length: 'long' }),
  ]);
  c.persona.voice.maxChars.en = 8;
  c.persona.voice.oralRatio = 1;
  assert.equal(new CompanionEngine(c, () => 0.6).step(sample(1, 1), 0, 12, 'en').speech?.id, 'brief');
  c.persona.voice.oralRatio = 0;
  assert.equal(new CompanionEngine(c, () => 0.6).step(sample(1, 1), 0, 12, 'en').speech?.id, 'long');
});

test('a busy higher-priority action blocks unrelated speech while speech budgets still permit silent gestures', () => {
  const c = config([
    rule('arrive', { to: 'ready', emotion: 'calm', gesture: 'nod', priority: 90, durationMs: 2000, speakChance: 0 }),
    rule('tap', { to: 'ack', priority: 30 }),
  ], Array.from({ length: 8 }, (_, i) => line('tap-' + i, 'tap')));
  c.thresholds.speechGapMs = 4000;
  c.thresholds.gestureGapMs = 1000;
  c.thresholds.maxSpeechPerMinute = 2;
  const e = new CompanionEngine(c, () => 0);
  const arrival = e.step(sample(1), 0, 12, 'en');
  const isolated = e.step(sample(2, 1), 225, 12, 'en');
  assert.equal(isolated.pose?.serial, arrival.pose?.serial);
  assert.equal(isolated.speech, null);
  assert.equal(isolated.expression, 'calm');
  const first = e.step(sample(3, 1), 2225, 12, 'en');
  assert.equal(first.speech?.id, 'tap-0');
  const silent = e.step(sample(4, 1), 4225, 12, 'en');
  assert.equal(silent.speech, null);
  assert.notEqual(silent.pose?.serial, first.pose?.serial);
  assert.equal(e.step(sample(5, 1), 6225, 12, 'en').speech?.id, 'tap-1');
  let seq = 6;
  for (let now = 11_225; now < 62_225; now += 5000) {
    assert.equal(e.step(sample(seq++, 1), now, 12, 'en').speech, null);
  }
  assert.equal(e.step(sample(seq, 1), 62_225, 12, 'en').speech?.id, 'tap-2');
});

test('arrival and typing in the same batch cannot pair a high-priority gesture with another scene’s line', () => {
  const c = config([
    rule('arrive', { to: 'ready', emotion: 'calm', gesture: 'nod', priority: 95, speakChance: 0 }),
    rule('tap', { to: 'ack', gesture: 'ear', priority: 50 }),
  ], [line('listening', 'tap')]);
  const e = new CompanionEngine(c, () => 0);
  const both = e.step(sample(1, 1), 0, 12, 'en');
  assert.equal(both.state, 'ack');
  assert.equal(both.pose?.gesture, 'nod');
  assert.equal(both.speech, null);
  assert.equal(both.expression, 'calm');
  assert.equal(e.step(sample(2), 450, 12, 'en').expression, null);
  const later = e.step(sample(3, 1), 900, 12, 'en');
  assert.equal(later.pose?.gesture, 'ear');
  assert.equal(later.speech?.id, 'listening');
  assert.equal(later.expression, 'curious');
});

test('a same-scene dialogue fallback performs its own expression, gesture and authored destination', () => {
  const c = config([
    rule('tap', { id: 'lead', to: 'ack', emotion: 'calm', gesture: 'nod', priority: 60 }),
    rule('tap', { id: 'reply', to: 'rhythm', emotion: 'playful', gesture: 'spark', priority: 45 }),
  ], [
    line('quiet-words', 'tap', { emotions: ['calm'], minQuietMs: 200 }),
    line('bright-words', 'tap', { emotions: ['playful'] }),
  ]);
  const reply = new CompanionEngine(c, () => 0).step(sample(1, 1), 0, 12, 'en');
  assert.equal(reply.speech?.id, 'bright-words');
  assert.equal(reply.pose?.gesture, 'spark');
  assert.equal(reply.expression, 'playful');
  assert.equal(reply.state, 'rhythm');
});

test('a speaking variation cannot cut in ahead of an already-running higher-priority action', () => {
  const c = config([
    rule('arrive', { to: 'ready', priority: 60, durationMs: 1800, speakChance: 0 }),
    rule('tap', { id: 'primary', emotion: 'focused', gesture: 'nod', priority: 80, speakChance: 0 }),
    rule('tap', { id: 'alternative', emotion: 'playful', gesture: 'spark', priority: 45 }),
  ], [line('excited', 'tap', { emotions: ['playful'] })]);
  const e = new CompanionEngine(c, () => 0);
  e.step(sample(1), 0, 12, 'en');
  const tap = e.step(sample(2, 1), 225, 12, 'en');
  assert.equal(tap.pose?.gesture, 'nod');
  assert.equal(tap.expression, 'focused');
  assert.equal(tap.speech, null);
});

test('the face lasts for the whole displayed line while its short gesture ends on time', () => {
  const c = config([rule('arrive', { to: 'ready', emotion: 'caring', gesture: 'nod', durationMs: 400 })], [
    line('welcome', 'arrive', { emotions: ['caring'], text: { 'zh-CN': '在呢。', en: 'a'.repeat(110) } }),
  ]);
  c.persona.voice.maxChars.en = 120;
  for (const [locale, duration] of [['zh-CN', 2000], ['en', 6500]] as const) {
    const e = new CompanionEngine(c, () => 0);
    const start = e.step(sample(1), 100, 12, locale);
    assert.equal(start.speech?.durationMs, duration);
    const afterMotion = e.step(sample(2), 500, 12, locale);
    assert.equal(afterMotion.pose?.gesture, 'still');
    assert.equal(afterMotion.emotion, 'caring');
    assert.equal(start.nextChangeAtMs, 500);
    assert.equal(afterMotion.nextChangeAtMs, 100 + duration);
    const reading = e.viewAt(100 + duration - 1);
    assert.equal(reading.expression, 'caring');
    assert.equal(reading.clearSpeech, false);
    assert.equal(reading.speech, null);
    const end = e.viewAt(100 + duration);
    assert.equal(end.expression, null);
    assert.equal(end.emotion, c.persona.baseline);
    assert.equal(end.clearSpeech, true);
    assert.equal(end.nextChangeAtMs, null);
    assert.equal(e.viewAt(100 + duration + 1).clearSpeech, false);
  }
});

test('when a gesture outlasts its line the first deadline clears text and the second restores the original face', () => {
  const c = config([rule('arrive', { to: 'ready', durationMs: 3000 })], [line('hi', 'arrive')]);
  const e = new CompanionEngine(c, () => 0);
  const start = e.step(sample(1), 100, 12, 'en');
  assert.equal(start.nextChangeAtMs, 2100);
  const stillMoving = e.viewAt(2100);
  assert.equal(stillMoving.clearSpeech, true);
  assert.equal(stillMoving.pose?.gesture, 'ear');
  assert.equal(stillMoving.expression, 'curious');
  assert.equal(stillMoving.nextChangeAtMs, 3100);
  const still = e.viewAt(3100);
  assert.equal(still.clearSpeech, false);
  assert.equal(still.pose?.gesture, 'still');
  assert.equal(still.expression, null);
  assert.equal(still.nextChangeAtMs, null);
});

test('a higher-priority silent performance clears an interrupted line without refunding its speech gap', () => {
  const c = config([
    rule('tap', { to: 'ack', gesture: 'ear', durationMs: 1500 }),
    rule('burst', { to: 'rhythm', emotion: 'playful', gesture: 'spark', priority: 80 }),
  ], [line('heard', 'tap'), line('fast', 'burst', { emotions: ['playful'] })]);
  c.thresholds.speechGapMs = 4000;
  const e = new CompanionEngine(c, () => 0);
  assert.equal(e.step(sample(1, 1), 0, 12, 'en').speech?.id, 'heard');
  const burst = e.step(sample(2, 6), 225, 12, 'en');
  assert.equal(burst.pose?.gesture, 'spark');
  assert.equal(burst.clearSpeech, true);
  assert.equal(burst.speech, null);
  assert.equal(burst.expression, 'playful');
  assert.equal(e.step(sample(3, 6), 1200, 12, 'en').speech, null);
});

test('resuming at the keyboard cancels a quiet line and face even while the next gesture is rate-limited', () => {
  const c = config([
    rule('pause', { to: 'listening', emotion: 'sleepy', gesture: 'still', priority: 90 }),
    rule('tap', { to: 'ack', priority: 20 }),
  ], [line('still', 'pause', { emotions: ['sleepy'] })]);
  c.thresholds.gestureGapMs = 900;
  const e = new CompanionEngine(c, () => 0);
  e.step(sample(1), 0, 12, 'en');
  assert.equal(e.step(sample(2, 0, 2000), 2000, 12, 'en').speech?.id, 'still');
  const resumed = e.step(sample(3, 1), 2225, 12, 'en');
  assert.equal(resumed.state, 'ack');
  assert.equal(resumed.clearSpeech, true);
  assert.equal(resumed.expression, null);
  assert.equal(resumed.speech, null);
});

test('pointer activity ends an off-wall idle reaction as soon as desktop activity resumes', () => {
  const c = config([rule('idle', { emotion: 'sleepy', gesture: 'still', durationMs: 3000 })], [
    line('dozing', 'idle', { emotions: ['sleepy'] }),
  ]);
  const e = new CompanionEngine(c, () => 0);
  const off = { perched: false };
  assert.equal(e.step(sample(1, 0, 9000, off), 9000, 12, 'en').speech?.id, 'dozing');
  const awake = e.step(sample(2, 0, 0, off), 9225, 12, 'en');
  assert.equal(awake.clearSpeech, true);
  assert.equal(awake.expression, null);
  assert.equal(awake.pose, null);
});

test('a batch discarded after sleep clears the old performance without starting a new idle expression from the backlog', () => {
  const c = config([
    rule('arrive', { to: 'ready' }), rule('longIdle', { emotion: 'sleepy' }),
  ], [line('welcome', 'arrive')]);
  const e = new CompanionEngine(c, () => 0);
  assert.equal(e.step(sample(1), 0, 12, 'en').speech?.id, 'welcome');
  const wake = e.step(sample(2, 40, 80_000, { elapsedMs: 80_000, perched: false }), 80_000, 12, 'en');
  assert.equal(wake.clearSpeech, true);
  assert.equal(wake.expression, null);
  assert.equal(wake.speech, null);
  assert.equal(wake.nextChangeAtMs, null);
});

test('soft cancellation and profile replacement take effect immediately without replaying the current typing phase', () => {
  const c = config([rule('tap', { to: 'ack', gesture: 'nod', durationMs: 1200 })], [
    line('a', 'tap'), line('b', 'tap'),
  ]);
  c.thresholds.speechGapMs = 4000;
  for (const replace of [false, true]) {
    const e = new CompanionEngine(c, () => 0);
    const first = e.step(sample(1, 1), 0, 12, 'en');
    assert.equal(first.speech?.id, 'a');
    const cleared = replace ? e.replaceConfig(structuredClone(c)) : e.cancelPresentation();
    assert.equal(cleared?.clearSpeech, true);
    assert.equal(cleared.state, 'ack');
    assert.equal(cleared.pose?.gesture, 'still');
    assert.equal(cleared.expression, null);
    assert.equal(e.step(sample(2, 1), 225, 12, 'zh-CN').pose?.serial, first.pose?.serial);
    assert.equal(e.step(sample(3, 1), 2200, 12, 'zh-CN').speech, null);
    assert.equal(e.step(sample(4, 1), 4000, 12, 'zh-CN').speech?.id, 'b');
  }
});

test('sustained typing, listening and rest keep the selected face without repeating motion or speech', () => {
  const c = config([
    rule('sustain', { to: 'focus', emotion: 'focused', durationMs: 300, speakChance: 0 }),
    rule('pause', { to: 'listening', emotion: 'curious', durationMs: 300, speakChance: 0 }),
    rule('rest', { to: 'resting', emotion: 'sleepy', durationMs: 300, speakChance: 0 }),
  ]);
  c.thresholds.sustainMs = 1000;
  const e = new CompanionEngine(c, () => 0);
  let seq = 0;
  const step = (now: number, count = 0) => e.step(sample(++seq, count), now, 12, 'en');
  for (let now = 0; now < 1000; now += 250) step(now, 2);
  const focus = step(1000, 2);
  const writing = step(1500, 2);
  assert.equal(writing.emotion, 'focused');
  assert.equal(writing.pose?.gesture, 'still');
  assert.equal(writing.pose?.serial, focus.pose?.serial);
  assert.equal(writing.nextChangeAtMs, null);
  assert.equal(step(2250).expression, null);
  const listening = step(3500);
  assert.equal(listening.expression, 'curious');
  assert.equal(step(4000).expression, 'curious');
  const rest = step(7500);
  assert.equal(rest.expression, 'sleepy');
  assert.equal(step(9000).expression, 'sleepy');
  assert.equal(step(9225, 1).expression, null);
  assert.equal(step(11_225).expression, 'curious');
  e.cancelPresentation();
  assert.equal(step(11_450).expression, null);
});

test('a listening phase under a longer arrival line takes over the face when reading ends without replaying its gesture', () => {
  const c = config([
    rule('arrive', { to: 'ready', emotion: 'caring', gesture: 'nod', priority: 95, durationMs: 300 }),
    rule('pause', { to: 'listening', emotion: 'curious', gesture: 'ear', priority: 40 }),
  ], [line('welcome', 'arrive', { emotions: ['caring'], text: { 'zh-CN': '在呢。', en: 'a'.repeat(60) } })]);
  const e = new CompanionEngine(c, () => 0);
  const greeting = e.step(sample(1), 0, 12, 'en');
  assert.equal(greeting.speech?.durationMs, 4230);
  const paused = e.step(sample(2, 0, 2000), 2000, 12, 'en');
  assert.equal(paused.state, 'listening');
  assert.equal(paused.expression, 'caring');
  const listening = e.viewAt(4230);
  assert.equal(listening.expression, 'curious');
  assert.equal(listening.pose?.gesture, 'still');
  assert.equal(listening.pose?.serial, greeting.pose?.serial);
  assert.equal(listening.speech, null);
  assert.equal(listening.clearSpeech, true);
  assert.equal(listening.nextChangeAtMs, null);
});

test('long desktop quiet and wall rest keep their own authored face while both conditions overlap', () => {
  for (const [priority, face] of [[20, 'caring'], [80, 'sleepy']] as const) {
    const c = config([
      rule('rest', { to: 'resting', emotion: 'caring', priority: 42, speakChance: 0 }),
      rule('longIdle', { emotion: 'sleepy', priority, speakChance: 0 }),
    ]);
    const e = new CompanionEngine(c, () => 0);
    let seq = 0;
    const step = (now: number, idle = now) => e.step(sample(++seq, 0, idle), now, 12, 'en');
    step(0);
    assert.equal(step(6000).expression, 'caring');
    step(30_000);
    step(55_000);
    const long = step(75_000);
    assert.equal(long.expression, 'sleepy');
    assert.equal(e.viewAt(75_400).expression, face);
    const resumedPointer = step(75_450, 0);
    assert.equal(resumedPointer.expression, 'caring');
    assert.equal(resumedPointer.pose?.serial, long.pose?.serial);
  }
});

test('long desktop idleness can hold a configured face silently until actual desktop activity', () => {
  const c = config([rule('longIdle', { emotion: 'caring', gesture: 'ear', durationMs: 300, speakChance: 0 })]);
  const e = new CompanionEngine(c, () => 0);
  const step = (seq: number, now: number, idle: number) =>
    e.step(sample(seq, 0, idle, { perched: false }), now, 12, 'en');
  const start = step(1, 75_000, 75_000);
  assert.equal(start.ambient?.gesture, 'ear');
  const later = step(2, 76_000, 76_000);
  assert.equal(later.emotion, 'caring');
  assert.equal(later.ambient, null);
  assert.equal(later.speech, null);
  assert.equal(later.nextChangeAtMs, null);
  assert.equal(step(3, 76_225, 0).expression, null);
});

test('rule and line cooldowns retain bans across configuration replacement and language switching', () => {
  const c = config([rule('tap', { to: 'ack', cooldownMs: 8000 })], [line('one', 'tap', { cooldownMs: 12_000 })]);
  c.thresholds.historySize = 0;
  c.thresholds.maxSpeechPerMinute = 8;
  const e = new CompanionEngine(c, () => 0);
  assert.equal(e.step(sample(1, 1), 0, 12, 'en').speech?.id, 'one');
  const edited = structuredClone(c);
  edited.rules[0].cooldownMs = edited.dialogue[0].cooldownMs = 0;
  e.replaceConfig(edited);
  const blocked = e.step(sample(2, 1), 5000, 12, 'zh-CN');
  assert.equal(blocked.state, 'ack');
  assert.equal(blocked.speech, null);
  assert.equal(blocked.clearSpeech, true);
  assert.equal(e.step(sample(3, 1), 9000, 12, 'en').speech, null);
  assert.equal(e.step(sample(4, 1), 12_000, 12, 'zh-CN').speech?.id, 'one');
});

test('desktop idleness and off-wall gestures fire once at the actual inactivity thresholds', () => {
  const c = config([rule('idle', { gesture: 'nod' }), rule('longIdle', { gesture: 'ear' })]);
  const e = new CompanionEngine(c, () => 0);
  let seq = 0;
  const step = (now: number, idle = now) => e.step(sample(++seq, 0, idle, { perched: false }), now, 12, 'en');
  assert.equal(step(0).ambient, null);
  assert.equal(step(8800).ambient, null);
  const idle = step(9000);
  assert.equal(idle.pose, null);
  assert.equal(idle.ambient?.gesture, 'nod');
  assert.equal(step(9400).ambient, null);
  for (let now = 12_000; now < 75_000; now += 3000) assert.equal(step(now).ambient, null);
  const away = step(75_000);
  assert.equal(away.ambient?.gesture, 'ear');
  assert.notEqual(away.ambient?.serial, idle.ambient?.serial);
  assert.equal(step(75_450).ambient, null);
  assert.equal(step(76_000, 0).ambient, null);
  assert.equal(step(85_000, 9000).ambient?.gesture, 'nod');
});

test('a configured desktop gesture can temporarily change a wall posture and expires back into live activity', () => {
  const c = config([rule('idle', { from: ['resting'], to: 'listening', gesture: 'ear' })]);
  const e = new CompanionEngine(c, () => 0);
  e.step(sample(1), 0, 12, 'en');
  const aside = e.step(sample(2, 0, c.thresholds.idleMs), c.thresholds.idleMs, 12, 'en');
  assert.equal(aside.state, 'listening');
  assert.equal(aside.pose?.clip, c.states.listening.clip);
  assert.equal(e.step(sample(3, 0, 9500), 9500, 12, 'en').state, 'resting');
  e.step(sample(4, 1), 9725, 12, 'en');
  const again = e.step(sample(5, 0, 9000), 18_725, 12, 'en');
  assert.equal(again.state, 'listening');
  const resumed = e.step(sample(6, 1), 18_950, 12, 'en');
  assert.equal(resumed.state, 'ack');
});

test('shipped night is eligible after arrival speech and a writing pause, once through midnight', () => {
  const e = new CompanionEngine(structuredClone(defaults), () => 0);
  const said: string[] = [];
  let seq = 0;
  for (let now = 0; now < 95_000; now += 225) {
    const stillTyping = now < 4500;
    const idle = stillTyping ? 0 : now - 4275;
    const result = e.step(sample(++seq, stillTyping ? 1 : 0, idle, { perched: idle < 12_000 }), now,
      now < 3000 ? 21 : now < 40_000 ? 22 : 0, 'en');
    if (result.speech) said.push(result.speech.id.split('.')[1]);
  }
  assert.equal(said[0], 'arrive');
  assert.equal(said.filter(scene => scene === 'night').length, 1);
  assert.equal(said.filter(scene => scene === 'sustain').length, 0);
});

test('45 minutes of real desktop batches permit one shipped break at the first quiet beat and rearm after a break', () => {
  const e = new CompanionEngine(structuredClone(defaults), () => 0);
  let seq = 0, now = 0;
  const step = (count: number, idle: number) => e.step(sample(++seq, count, idle, { perched: false }), now, 13, 'en');
  for (; now <= defaults.thresholds.breakMs; now += 225) assert.equal(step(1, 0).speech, null);
  let breaks = 0;
  const stopped = now - 225;
  for (; now < stopped + defaults.thresholds.breakResetMs + 225; now += 225) {
    const decision = step(0, now - stopped);
    if (decision.speech?.id.startsWith('line.break.')) {
      breaks++;
      assert.ok(now - stopped >= defaults.thresholds.listenMs);
      assert.equal(decision.emotion, 'caring');
    }
  }
  assert.equal(breaks, 1);
  assert.equal(step(1, 0).speech, null);
  now += 2250;
  assert.ok(!step(0, 2250).speech?.id.startsWith('line.break.'));
  const nextBreak = now + defaults.thresholds.breakMs;
  for (; now <= nextBreak; now += 225) assert.equal(step(1, 0).speech, null);
  now += defaults.thresholds.listenMs;
  assert.ok(step(0, defaults.thresholds.listenMs).speech?.id.startsWith('line.break.'));
});

test('shipped sustain enters focus and returns to its steady gesture when the variation is cooling down', () => {
  const e = new CompanionEngine(structuredClone(defaults), () => 0.999);
  let seq = 0, now = 0;
  const step = (count: number) => e.step(sample(++seq, count), now, 12, 'en');
  const write = () => {
    const end = now + defaults.thresholds.sustainMs;
    while (now < end) { step(2); now += 225; }
    return step(2);
  };
  const first = write();
  assert.equal(first.state, 'focus');
  assert.equal(first.pose?.gesture, 'ear');
  now += 900;
  const second = write();
  assert.equal(second.state, 'focus');
  assert.equal(second.pose?.gesture, 'still');
  assert.equal(second.emotion, 'focused');
});

test('a failed night voice draw is final for that night, including after edits and crossing midnight', () => {
  const c = config([rule('night', { speakChance: 0.5 })], [line('late', 'night')]);
  let chance = 1;
  const e = new CompanionEngine(c, () => chance);
  const step = (seq: number, now: number, h: number) => e.step(sample(seq, 0, now, { perched: false }), now, h, 'en');
  assert.equal(step(1, 2250, 23).speech, null);
  chance = 0;
  e.replaceConfig(structuredClone(c));
  assert.equal(step(2, 4500, 23).speech, null);
  assert.equal(step(3, 6750, 0).speech, null);
  assert.equal(step(4, 9000, 12).speech, null);
  assert.equal(step(5, 11_250, 22).speech?.id, 'late');
});

test('a night performance waits for speech spacing and its authored quiet time before performing once', () => {
  const c = config([
    rule('arrive', { to: 'ready' }),
    rule('night', { emotion: 'sleepy', gesture: 'nod' }),
  ], [line('welcome', 'arrive'), line('late', 'night', { emotions: ['sleepy'], minQuietMs: 5000 })]);
  c.thresholds.speechGapMs = 4000;
  const e = new CompanionEngine(c, () => 0);
  const arrival = e.step(sample(1), 0, 12, 'en');
  assert.equal(arrival.speech?.id, 'welcome');
  const gap = e.step(sample(2, 0, 2000), 2000, 22, 'en');
  assert.equal(gap.pose?.serial, arrival.pose?.serial);
  const tooEarly = e.step(sample(3, 0, 4000), 4000, 22, 'en');
  assert.equal(tooEarly.pose?.serial, arrival.pose?.serial);
  const night = e.step(sample(4, 0, 5000), 5000, 22, 'en');
  assert.equal(night.pose?.gesture, 'nod');
  assert.equal(night.expression, 'sleepy');
  assert.equal(night.speech?.id, 'late');
  assert.equal(e.step(sample(5, 0, 8000), 8000, 0, 'en').pose?.serial, night.pose?.serial);

  c.thresholds.maxSpeechPerMinute = 0;
  const muted = new CompanionEngine(c, () => 0);
  const off = { perched: false };
  const silentNight = muted.step(sample(1, 0, 2000, off), 2000, 23, 'en');
  assert.equal(silentNight.speech, null);
  assert.equal(silentNight.expression, 'sleepy');
  assert.equal(silentNight.ambient?.gesture, 'nod');
});

test('a night whose only line is still in recent history can speak after a different real event', () => {
  const c = config([
    rule('arrive', { to: 'ready' }),
    rule('night', { emotion: 'sleepy', gesture: 'nod' }),
  ], [line('welcome', 'arrive'), line('late', 'night', { emotions: ['sleepy'] })]);
  c.thresholds.historySize = 1;
  c.thresholds.maxSpeechPerMinute = 4;
  const e = new CompanionEngine(c, () => 0);
  const off = { perched: false };
  assert.equal(e.step(sample(1, 0, 2250, off), 2250, 23, 'en').speech?.id, 'late');
  e.step(sample(2, 0, 0, off), 4250, 12, 'en');
  assert.equal(e.step(sample(3, 0, 2250, off), 6500, 23, 'en').speech, null);
  assert.equal(e.step(sample(4), 6725, 23, 'en').speech?.id, 'welcome');
  const opportunity = e.step(sample(5, 0, 2250), 8975, 23, 'en');
  assert.equal(opportunity.speech?.id, 'late');
  assert.equal(opportunity.expression, 'sleepy');
  assert.equal(opportunity.pose?.gesture, 'nod');
});

test('45 minutes of uninterrupted wall typing produces at most one cue per typing phase', () => {
  const e = new CompanionEngine(structuredClone(defaults), () => 0);
  const scenes: string[] = [];
  const gestures = new Set<number>();
  for (let seq = 0, now = 0; now <= defaults.thresholds.breakMs + 5000; seq++, now += 225) {
    const d = e.step(sample(seq, 2), now, 23, 'en');
    if (d.speech) scenes.push(d.speech.id.split('.')[1]);
    if (d.pose?.durationMs) gestures.add(d.pose.serial);
    if (now > defaults.thresholds.sustainMs) assert.equal(d.state, 'focus');
  }
  assert.deepEqual(scenes, ['arrive', 'sustain']);
  assert.ok(gestures.size <= 4);
});
