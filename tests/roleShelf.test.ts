import assert from 'node:assert/strict';
import test from 'node:test';
import { BUILTIN_EXPERT_PERSONAS, getAllPersonas } from '../src/shared/personas.ts';
import {
  COLD_START_DEFAULT_ROLES,
  computeDecayedRoleScore,
  computeSessionFrozenSlotIds,
  DEFAULT_ROLE_SHELF_STATE,
  recordExplicitRoleUsage,
  resetRoleShelfToDefaults,
  resolveVisibleRoleRow,
  ROLE_FRECENCY_HALF_LIFE_MS,
  toggleRolePin,
} from '../src/shared/roleShelf.ts';

const ALL_BUILTIN = getAllPersonas([]);

test('cold start defaults to software_architect + general_structurer on row 1', () => {
  assert.deepEqual(COLD_START_DEFAULT_ROLES, [
    'software_architect',
    'general_structurer',
  ]);

  const frozen = computeSessionFrozenSlotIds({
    allRoles: ALL_BUILTIN,
    shelf: DEFAULT_ROLE_SHELF_STATE,
    slotCount: 2,
    nowMs: 1_000_000,
  });
  assert.deepEqual(frozen, ['software_architect', 'general_structurer']);

  const row = resolveVisibleRoleRow({
    allRoles: ALL_BUILTIN,
    frozenSlotIds: frozen,
    selectedRole: 'auto',
    slotCount: 2,
  });
  assert.deepEqual(
    row.visibleRoles.map((r) => r.id),
    ['software_architect', 'general_structurer']
  );
  assert.equal(row.overflowCount, ALL_BUILTIN.length - 2);
  assert.equal(row.transientRoleId, null);
  assert.equal(row.dotPreviewHexes.length, 2);
});

test('14-day Frecency half-life decays score by 50% at 14d, ignores auto, and respects pins + hysteresis', () => {
  const t0 = 1_700_000_000_000;
  let shelf = DEFAULT_ROLE_SHELF_STATE;

  // 'auto' usage must never pollute frecency
  shelf = recordExplicitRoleUsage(shelf, 'auto', t0);
  assert.deepEqual(shelf.frecency, {});

  // 4 explicit uses of copywriting_strategist at t0 -> score = 4
  for (let i = 0; i < 4; i += 1) {
    shelf = recordExplicitRoleUsage(shelf, 'copywriting_strategist', t0);
  }
  assert.ok(Math.abs(computeDecayedRoleScore(shelf.frecency.copywriting_strategist, t0) - 4) < 1e-4);

  // After exactly 14 days, score halves to 2.0
  const t14d = t0 + ROLE_FRECENCY_HALF_LIFE_MS;
  assert.ok(
    Math.abs(computeDecayedRoleScore(shelf.frecency.copywriting_strategist, t14d) - 2.0) < 1e-4
  );

  // 3 fresh uses of image_generator at t14d -> score 3.0; copywriting_strategist (2.0) + software_architect cold fallback
  for (let i = 0; i < 3; i += 1) {
    shelf = recordExplicitRoleUsage(shelf, 'image_generator', t14d);
  }
  const slotsAt14d = computeSessionFrozenSlotIds({
    allRoles: ALL_BUILTIN,
    shelf,
    slotCount: 2,
    nowMs: t14d,
  });
  assert.deepEqual(slotsAt14d, ['image_generator', 'copywriting_strategist']);

  // Hysteresis protects current slot holder against a tiny +1 single-click challenger
  shelf = recordExplicitRoleUsage(shelf, 'official_document', t14d + 1000);
  const protectedSlots = computeSessionFrozenSlotIds({
    allRoles: ALL_BUILTIN,
    shelf,
    slotCount: 2,
    previousSlotIds: slotsAt14d,
    nowMs: t14d + 1000,
  });
  assert.deepEqual(protectedSlots, ['image_generator', 'copywriting_strategist']);

  // Manual Pin strictly overrides Frecency and caps at 3 FIFO
  shelf = toggleRolePin(shelf, 'official_document');
  shelf = toggleRolePin(shelf, 'research_analyst');
  const pinnedSlots = computeSessionFrozenSlotIds({
    allRoles: ALL_BUILTIN,
    shelf,
    slotCount: 2,
    nowMs: t14d + 2000,
  });
  assert.deepEqual(pinnedSlots, ['official_document', 'research_analyst']);

  shelf = toggleRolePin(shelf, 'visual_director');
  shelf = toggleRolePin(shelf, 'video_generator'); // 4th pin evicts oldest ('official_document')
  assert.deepEqual(shelf.pinnedIds, [
    'research_analyst',
    'visual_director',
    'video_generator',
  ]);

  assert.deepEqual(resetRoleShelfToDefaults(), DEFAULT_ROLE_SHELF_STATE);
});

test('transient active slot surfaces selected overflow role on row 1 without changing frozen slots', () => {
  const frozen = ['software_architect', 'general_structurer'];
  const rowOverflowSelected = resolveVisibleRoleRow({
    allRoles: ALL_BUILTIN,
    frozenSlotIds: frozen,
    selectedRole: 'official_document',
    slotCount: 2,
  });

  assert.deepEqual(
    rowOverflowSelected.visibleRoles.map((r) => r.id),
    ['software_architect', 'official_document']
  );
  assert.equal(rowOverflowSelected.transientRoleId, 'official_document');
  assert.equal(rowOverflowSelected.overflowCount, ALL_BUILTIN.length - 2);

  // Switching back to 'auto' restores the frozen slot immediately within the same session
  const rowBackToAuto = resolveVisibleRoleRow({
    allRoles: ALL_BUILTIN,
    frozenSlotIds: frozen,
    selectedRole: 'auto',
    slotCount: 2,
  });
  assert.deepEqual(
    rowBackToAuto.visibleRoles.map((r) => r.id),
    ['software_architect', 'general_structurer']
  );
  assert.equal(rowBackToAuto.transientRoleId, null);
});

test('AI image and AI video specs enforce single-language zero-edit output without bilingual or negative labels', () => {
  for (const id of ['image_generator', 'video_generator'] as const) {
    const specZh = BUILTIN_EXPERT_PERSONAS[id].roleSystemSpecZh;
    const specEn = BUILTIN_EXPERT_PERSONAS[id].roleSystemSpecEn;
    assert.ok(specZh.includes('零二次编辑'), `${id} zh spec must state zero-edit`);
    assert.ok(specZh.includes('严禁回答用户提问'), `${id} zh spec must forbid answering`);
    assert.ok(!specZh.includes('中文输入输出高密度中文提示词 + `Prompt (EN):`'), `${id} must not demand bilingual output`);
    assert.ok(specEn.includes('NEVER answer user questions'), `${id} en spec must forbid answering`);
  }
});
