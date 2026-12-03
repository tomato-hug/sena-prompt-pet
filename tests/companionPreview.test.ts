import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultConfig, parseCompanionConfig } from '../src/companion/config.ts';
import { SCENES } from '../src/companion/contracts.ts';
import { previewPerformance, previewScene } from '../src/companion/preview.ts';

test('every scene exposes every matching line, in profile order, with its own compatible reactions', () => {
  for (const scene of SCENES) {
    const rows = previewScene(defaultConfig, scene);
    assert.deepEqual(rows.map(row => row.line), defaultConfig.dialogue.filter(line => line.scenes.includes(scene)));
    for (const { line, reactions } of rows) {
      assert.ok(reactions.length, line.id);
      assert.deepEqual(reactions, defaultConfig.rules.filter(rule => rule.scene === scene && line.emotions.includes(rule.emotion)));
    }
  }
});

test('a validated custom profile supplies the bilingual text, wall clip, fallback, speed and gesture', () => {
  const draft = structuredClone(defaultConfig);
  const line = draft.dialogue[0];
  line.text = { 'zh-CN': '抓稳啦。', en: 'Got a grip.' };
  line.scenes.push('pause');
  const arrival = draft.rules[0];
  arrival.to = 'listening';
  arrival.gesture = 'spark';
  arrival.durationMs = 935;
  draft.states.listening = { clip: 'peeking_rest_loop', speed: 1.3, fallback: 'peeking_listen_loop' };
  draft.thresholds.maxSpeechPerMinute = 0;
  const profile = parseCompanionConfig(JSON.stringify(draft));
  const row = previewScene(profile, 'arrive')[0];
  assert.deepEqual(row.line.text, line.text);
  assert.ok(previewScene(profile, 'pause').some(row => row.line.id === line.id));
  assert.deepEqual(previewPerformance(profile, row.reactions[0], 27), {
    state: 'listening', motion: 'peeking',
    wallPose: { ...draft.states.listening, gesture: 'spark', durationMs: 935, serial: 27 }, ambient: null,
  });
  assert.equal(row.reactions[0].emotion, 'calm');
});

test('off-wall previews use a desktop pose, and keep also respects wall-only custom reactions', () => {
  const profile = structuredClone(defaultConfig);
  const curiousIdle = profile.rules.find(rule => rule.scene === 'idle' && rule.gesture === 'ear')!;
  curiousIdle.from.reverse();
  assert.deepEqual(previewPerformance(profile, curiousIdle, 3), {
    state: 'offWall', motion: 'idle', wallPose: null,
    ambient: { gesture: 'ear', durationMs: curiousIdle.durationMs, serial: 3 },
  });
  curiousIdle.from = ['resting'];
  assert.deepEqual(previewPerformance(profile, curiousIdle, 4), {
    state: 'resting', motion: 'peeking', ambient: null,
    wallPose: { ...profile.states.resting, gesture: 'ear', durationMs: curiousIdle.durationMs, serial: 4 },
  });
  const doze = previewScene(profile, 'longIdle')[0].reactions[0];
  assert.deepEqual(previewPerformance(profile, doze, 5), {
    state: 'offWall', motion: 'sleepy', wallPose: null, ambient: null,
  });
  const leave = previewScene(profile, 'leave')[0].reactions[0];
  assert.deepEqual(previewPerformance(profile, leave, 6), {
    state: 'offWall', motion: 'idle', wallPose: null, ambient: null,
  });
});
