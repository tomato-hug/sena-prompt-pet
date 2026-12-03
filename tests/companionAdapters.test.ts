import assert from 'node:assert/strict';
import test from 'node:test';
import { BrowserActivity } from '../src/companion/browserActivity.ts';
import { AtlasCache, gestureAmount } from '../src/companion/animation.ts';
import { advanceToPerchClip } from '../src/shared/perchMotion.ts';

test('browser batches chords, repeats, IME and ordinary presses without consulting key contents', () => {
  const source = new BrowserActivity(0);
  const plain = { repeat: false, isComposing: false, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false };
  source.key({ ...plain, repeat: true });
  source.key({ ...plain, ctrlKey: true });
  source.key(plain, 100);
  source.startComposition(101);
  source.key({ ...plain, isComposing: true });
  source.committedComposition();
  source.key(plain);
  const batch = source.flush(225, true);
  assert.equal(batch.count, 2);
  assert.equal(batch.idleMs, 0);
  for (let i = 0; i < 100; i++) source.key(plain);
  assert.equal(source.flush(450, true).count, 12);
  source.pointer();
  assert.equal(source.flush(675, true).idleMs, 0);
  assert.equal(source.flush(900, true).idleMs, 225);
  source.key(plain);
  source.reset(2000);
  assert.equal(source.flush(2225, false).count, 0);
  source.key(plain);
  assert.equal(source.flush(7000, true).count, 0);
});

test('one atlas request per path, bounded residency and a one-time failure', async () => {
  const requests: string[] = [];
  const atlas = new AtlasCache<string>(2, async url => {
    requests.push(url);
    if (url === 'missing') throw Error('absent');
    return url;
  });
  atlas.get('idle'); atlas.get('idle'); atlas.get('missing');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(atlas.get('idle'), 'idle');
  assert.equal(atlas.get('missing'), undefined);
  atlas.get('read'); await new Promise(resolve => setTimeout(resolve, 0));
  atlas.get('rest'); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(atlas.size, 2);
  assert.deepEqual(requests, ['idle','missing','read','rest']);
});

test('gesture envelope starts and ends on the same grip and choosing a speed never resets a loop', () => {
  assert.equal(gestureAmount(0, 600), 0);
  assert.equal(gestureAmount(601, 600), 0);
  assert.equal(gestureAmount(100, 0), 0);
  assert.ok(gestureAmount(300, 600) >= 0.99);
  assert.equal(advanceToPerchClip('peeking_loop', 10, 'peeking_loop', 0.5, 0.125).frame, 10.5);
  assert.deepEqual(advanceToPerchClip('peeking_rest_loop', 16, 'peeking_loop', 1, 0.2), {clip:'peeking_loop',frame:0});
});

test('invalid or remote custom artwork falls back to bundled art', async () => {
  const { normalizeCustomArtPack } = await import('../src/shared/customArtStore.ts');
  const base = { mode: 'sprite_strip', frameCount: 8, updatedAt: 12 };
  assert.equal(normalizeCustomArtPack({ ...base, dataUrls: null }), null);
  assert.equal(normalizeCustomArtPack({ ...base, dataUrls: { all: 'https://example.test/art.png' } }), null);
  const local = { ...base, dataUrls: { all: 'data:image/png;base64,AAAA' } };
  assert.deepEqual(normalizeCustomArtPack(local), local);
});
