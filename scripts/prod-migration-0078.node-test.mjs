import test from 'node:test';
import assert from 'node:assert/strict';
import { BASELINE_FILENAME, TARGET_FILENAME, EXPECTED_SCHEMA_OBJECTS, validateCanonicalTargetSet, normalizeLedgerRows, classifyProductionLedger, verifyPostflight, verifySchemaObjects } from './prod-migration-0078.mjs';

const prior = ['0076_remove_access_external_identities.sql', BASELINE_FILENAME];

test('accepts exactly the canonical 0078 target file', () => {
  assert.deepEqual(validateCanonicalTargetSet([...prior, TARGET_FILENAME, '0079_future.sql']), [TARGET_FILENAME]);
  assert.throws(() => validateCanonicalTargetSet([...prior]), /drift/);
  assert.throws(() => validateCanonicalTargetSet([...prior, '0078_wrong.sql']), /drift/);
});

test('requires exact 0077 head before mutation', () => {
  assert.deepEqual(classifyProductionLedger(prior), { state: 'READY', head: '0077' });
  assert.throws(() => classifyProductionLedger(['0076_remove_access_external_identities.sql']), /not exact 0077/);
  assert.throws(() => classifyProductionLedger([...prior, '0079_future.sql']), /after 0078/);
});

test('recognizes exact 0078 idempotently', () => {
  assert.deepEqual(classifyProductionLedger([...prior, TARGET_FILENAME]), { state: 'ALREADY_COMPLETE', head: '0078' });
  assert.deepEqual(verifyPostflight([...prior, TARGET_FILENAME]), { state: 'PASS', head: '0078' });
  assert.throws(() => verifyPostflight(prior), /not exact 0078/);
});

test('normalizes Wrangler D1 execute JSON rows', () => {
  assert.deepEqual(normalizeLedgerRows([{ results: [{ name: BASELINE_FILENAME }] }]), [BASELINE_FILENAME]);
});

test('requires all reviewed 0078 schema objects', () => {
  const payload = [{ results: EXPECTED_SCHEMA_OBJECTS.map(([type, name]) => ({ type, name })) }];
  assert.deepEqual(verifySchemaObjects(payload), { state: 'PASS', objects: 8 });
  assert.throws(() => verifySchemaObjects([{ results: payload[0].results.slice(1) }]), /missing/);
});
