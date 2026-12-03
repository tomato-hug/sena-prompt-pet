import assert from 'node:assert/strict';
import { test } from 'node:test';
import { optimizerDragFrame } from '../src/windows/optimizer/resizeGrip.ts';

const start = { x: 100, y: 200, width: 412, height: 308, scale: 2 };

test('the bottom-right grip grows a borderless window while keeping its top left fixed', () => {
  assert.deepEqual(optimizerDragFrame('SouthEast', start, 40, 75), {
    x: 100, y: 200, width: 452, height: 383,
  });
});

test('the top-left grip clamps to the minimum and preserves the opposite Retina corner', () => {
  assert.deepEqual(optimizerDragFrame('NorthWest', start, 200, 100), {
    x: 244, y: 256, width: 340, height: 280,
  });
});

test('a horizontal grip leaves the native height under content control', () => {
  assert.deepEqual(optimizerDragFrame('West', start, -20, 95), {
    x: 60, y: 200, width: 432, height: null,
  });
});
