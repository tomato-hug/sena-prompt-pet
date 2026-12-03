import assert from 'node:assert/strict';
import test from 'node:test';
import { StreamCadenceController } from '../src/shared/streamAudio.ts';

test('StreamCadenceController decimates high-speed chunks, ascends C-pentatonic on clause breaks, and avoids 2-step pebble repeats', () => {
  const ctrl = new StreamCadenceController(0x20261130);
  let now = 1000;
  const pebbles: number[] = [];
  const chimes: number[] = [];

  for (let i = 1; i <= 45; i++) {
    now += 26; // ~77 chars/s high-speed streaming
    const delta = i % 10 === 0 ? '。\n' : '石子';
    const events = ctrl.evaluateChunk(delta, now);
    for (const ev of events) {
      if (ev.kind === 'pebble') {
        pebbles.push(ev.variantIndex);
      } else {
        chimes.push(ev.variantIndex);
      }
    }
  }

  // Adaptive decimation keeps event count bounded instead of 45 raw hits
  assert.ok(pebbles.length + chimes.length >= 6 && pebbles.length + chimes.length <= 22);

  // Zero 1-step or 2-step adjacent pebble repeats
  for (let i = 2; i < pebbles.length; i++) {
    assert.notEqual(pebbles[i], pebbles[i - 1]);
    assert.notEqual(pebbles[i], pebbles[i - 2]);
  }

  // Clause breaks ascend the C5-D5-E5-G5-A5 pentatonic ladder in order
  assert.ok(chimes.length >= 2);
  assert.equal(chimes[0], 0);
  assert.equal(chimes[1], 1);
});

test('StreamCadenceController S4 bulk guard converts >=42 char dumps into a single 2-note flourish without backlog', () => {
  const ctrl = new StreamCadenceController(42);
  const appendix = '# 推进与决策协议\n1. 第一性原理与伪需求校准：动笔前先甄别上述诉求是否把表面症状当根因、把实现手段当最终目标。';
  assert.ok(Array.from(appendix).length >= 42);

  const burst = ctrl.evaluateChunk(appendix, 2000);
  assert.equal(burst.length, 2);
  assert.equal(burst[0].kind, 'pebble');
  assert.equal(burst[1].kind, 'pentatonic_chime');
  assert.ok(burst[1].delaySec > 0.04);

  // Immediate duplicate bulk frame within 45ms is suppressed cleanly
  assert.deepEqual(ctrl.evaluateChunk(appendix, 2015), []);
});
