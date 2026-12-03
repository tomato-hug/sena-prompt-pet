import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizePetSkin,
  PET_SKINS,
  petSkinLabel,
  resolveSpriteUrl,
} from '../src/shared/petSkin.ts';

test('pet skin ids and sprite namespaces are stable', () => {
  assert.deepEqual(
    PET_SKINS.map((skin) => skin.id),
    ['classic', 'qingci', 'jinli', 'shanhai']
  );
  assert.equal(normalizePetSkin('qingci'), 'qingci');
  assert.equal(normalizePetSkin('not-a-skin'), 'classic');
  assert.equal(resolveSpriteUrl('classic', 'idle_loop'), '/sprites/idle_loop.webp');
  assert.equal(
    resolveSpriteUrl('shanhai', 'waiting_perk_loop'),
    '/sprites/skins/shanhai/waiting_perk_loop.webp'
  );
  assert.equal(petSkinLabel('jinli', 'zh-CN'), '錦鯉燈會');
  assert.equal(petSkinLabel('jinli', 'en'), 'Koi Lantern');
});
