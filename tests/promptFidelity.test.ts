import assert from 'node:assert/strict';
import test from 'node:test';
import { auditConstraintChanges, auditHardTokenFidelity } from '../src/shared/promptPreprocess.ts';
import cases from './promptFidelity.json' with { type: 'json' };

for (const [raw, output, expected] of cases.changes) {
  test(`constraint audit: ${output.slice(0, 50)}`, () => {
    assert.deepEqual(auditConstraintChanges(raw, output), expected);
  });
}

for (const [tokens, output, expected] of cases.tokens) {
  test(`literal fidelity: ${output}`, () => {
    assert.deepEqual(auditHardTokenFidelity(tokens, output), expected);
  });
}
