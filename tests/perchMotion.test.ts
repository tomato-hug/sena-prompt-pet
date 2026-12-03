import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  advanceToPerchClip,
  approachPerchGrip,
  computeDragBodyTiltDeg,
  PERCH_LOOP_FRAMES,
  type PerchLoop,
} from '../src/shared/perchMotion.ts';

test('all three scheduled clips can enter at the shared neutral grip', () => {
  for (const target of ['peeking_loop', 'peeking_listen_loop', 'peeking_rest_loop'] as const) {
    assert.equal(advanceToPerchClip('peeking_loop', 0, target, 1, 0).clip, target);
  }
});

test('continued typing plays a complete reading loop without restarting it', () => {
  let pose = { clip: 'peeking_loop' as PerchLoop, frame: 0 };
  const seen = new Set<number>();
  for (let i = 0; i < 128; i++) {
    pose = advanceToPerchClip(pose.clip, pose.frame, 'peeking_loop', 1, 1 / 32);
    assert.equal(pose.clip, 'peeking_loop');
    seen.add(Math.floor(pose.frame));
  }
  assert.equal(seen.size, PERCH_LOOP_FRAMES);
  assert.equal(pose.frame, 0);
});

test('typing interrupts either quiet pose through the nearest shared grip', () => {
  for (const clip of ['peeking_listen_loop', 'peeking_rest_loop'] as const) {
    for (const frame of [8, 16, 24]) {
      let pose = advanceToPerchClip(clip, frame, 'peeking_loop', 1, 1 / 60);
      assert.equal(pose.clip, clip);
      assert.ok(frame < 16 ? pose.frame < frame : pose.frame > frame);
      for (let i = 1; i < 13 && pose.clip !== 'peeking_loop'; i++) {
        pose = advanceToPerchClip(pose.clip, pose.frame, 'peeking_loop', 1, 1 / 60);
      }
      assert.deepEqual(pose, { clip: 'peeking_loop', frame: 0 });
    }
  }
});

test('leaving from any resting frame reaches the neutral exit pose', () => {
  for (let start = 0; start < PERCH_LOOP_FRAMES; start++) {
    let frame = start;
    for (let i = 0; i < 13; i++) frame = approachPerchGrip(frame, 1 / 60);
    assert.equal(frame, 0);
  }
});

test('computeDragBodyTiltDeg bounds rail slide sway to ±4.5 deg and lifted sway to ±14 deg', () => {
  assert.equal(computeDragBodyTiltDeg(0, false, false), 0);
  assert.equal(computeDragBodyTiltDeg(1200, false, true), 4.5);
  assert.equal(computeDragBodyTiltDeg(-1200, false, true), -4.5);
  assert.ok(Math.abs(computeDragBodyTiltDeg(400, false, true) - 2.2) < 1e-9);
  assert.equal(computeDragBodyTiltDeg(1500, true, false), -14);
  assert.equal(computeDragBodyTiltDeg(-1500, true, false), 14);
});
