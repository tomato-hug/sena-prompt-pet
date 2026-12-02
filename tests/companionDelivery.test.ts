import test from 'node:test';
import assert from 'node:assert/strict';
import { NativeBatchClock } from '../src/companion/nativeDelivery.ts';
import { KeyboardActivityAggregator } from '../src/companion/engine.ts';
import { defaultConfig } from '../src/companion/config.ts';

const box = (seq: number, t: number, count = 1) => ({
  observedAtMs: 150000 + t, sample: { seq, count, elapsedMs: 225, idleMs: 0, enabled: true, perched: true, targetChanged: false },
});
test('WebContent waking after seven seconds cannot replay isolated presses as a six-key burst', () => {
  const clock = new NativeBatchClock();
  const aggregate = new KeyboardActivityAggregator(defaultConfig.thresholds);
  clock.receive(box(1, 0), 150000, 0);
  let resets = 0, accepted = 0, maxRate = 0;
  for (let t = 225, seq = 2; t <= 7200; t += 225, seq++) {
    const result = clock.receive(box(seq, t, seq % 5 === 0 ? 1 : 0), 157200, 7200);
    if (result.reset) { resets++; aggregate.reset(); }
    if (result.at !== null) {
      accepted++;
      const event = aggregate.push(box(seq, t, seq % 5 === 0 ? 1 : 0).sample, result.at);
      maxRate = Math.max(maxRate, event?.rateHz ?? 0);
    }
  }
  assert.equal(resets, 1);
  assert.ok(accepted <= 3 && maxRate <= 1);
});
test('future, stale and duplicate envelopes cannot revive an interrupted target', () => {
  const c = new NativeBatchClock();
  c.receive(box(1, 200),150225,225);
  c.interrupt(150400);
  assert.equal(c.receive(box(2,300),150450,450).at,null);
  assert.equal(c.receive(box(3,675),150675,675).at,675);
  assert.equal(c.receive(box(3,675),150700,700).at,null);
  assert.equal(c.receive(box(4,10000),150750,750).at,null);
  // A clock correction must not keep sensible future input behind the old barrier.
  c.interrupt(90000);
  assert.notEqual(c.receive({ ...box(5, 0), observedAtMs:90500 }, 90500, 1000).at,null);
});
