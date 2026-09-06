import test from 'node:test';
import assert from 'node:assert/strict';
import { EXPECTED_BASELINE_FILENAMES, EXPECTED_FILENAMES, validateCanonicalPendingSet, normalizeLedgerRows, classifyProductionLedger, verifyPostflight } from './prod-migration-wave-0060-0077.mjs';

const base = EXPECTED_BASELINE_FILENAMES;

test('accepts the exact canonical 0060-0077 file set', () => {
  assert.deepEqual(validateCanonicalPendingSet([...base, ...EXPECTED_FILENAMES]), EXPECTED_FILENAMES);
});

test('rejects missing, renamed, or reordered canonical migrations', () => {
  assert.throws(() => validateCanonicalPendingSet([...base, ...EXPECTED_FILENAMES.slice(1)]), /drift/);
  assert.throws(() => validateCanonicalPendingSet([...base, ...EXPECTED_FILENAMES.slice(0, -1), '0077_wrong.sql']), /drift/);
  assert.deepEqual(validateCanonicalPendingSet([...base, ...EXPECTED_FILENAMES, '0078_later_slice.sql']), EXPECTED_FILENAMES);
});

test('requires exact production head 0059 before mutation', () => {
  assert.deepEqual(classifyProductionLedger(base), { state: 'READY', head: '0059' });
  assert.throws(() => classifyProductionLedger([...base, EXPECTED_FILENAMES[0]]), /partial or non-canonical/);
  assert.throws(() => classifyProductionLedger(base.slice(1)), /not canonical/);
});

test('recognizes already completed 0077 idempotently', () => {
  assert.deepEqual(classifyProductionLedger([...base, ...EXPECTED_FILENAMES]), { state: 'ALREADY_COMPLETE', head: '0077' });
  assert.throws(() => classifyProductionLedger([...base, ...EXPECTED_FILENAMES, '0078_unreviewed.sql']), /not canonical/);
});

test('postflight requires complete wave and rejects later drift', () => {
  assert.deepEqual(verifyPostflight([...base, ...EXPECTED_FILENAMES]), { state: 'PASS', head: '0077' });
  assert.throws(() => verifyPostflight([...base, ...EXPECTED_FILENAMES.slice(0, -1)]), /missing/);
  assert.throws(() => verifyPostflight([...base, ...EXPECTED_FILENAMES, '0078_unreviewed.sql']), /not canonical/);
});


test('rejects unknown and duplicate migration names anywhere in the canonical ledger', () => {
  const unknownBaseline = [...base];
  unknownBaseline[10] = '0011_unexpected_name.sql';
  assert.throws(() => classifyProductionLedger(unknownBaseline), /not canonical/);
  assert.throws(() => classifyProductionLedger([...base, base.at(-1)]), /Duplicate production migration names/);
  const completed = [...base, ...EXPECTED_FILENAMES];
  assert.throws(() => verifyPostflight([...completed, EXPECTED_FILENAMES[0]]), /Duplicate production migration names/);
  const wrongWave = [...completed];
  wrongWave[base.length + 5] = '0065_unexpected_name.sql';
  assert.throws(() => classifyProductionLedger(wrongWave), /not canonical/);
});

test('normalizes Wrangler D1 execute JSON rows', () => {
  assert.deepEqual(normalizeLedgerRows([{ results: [{ name: '0059_workforce_staff_pin_rotation.sql' }] }]), ['0059_workforce_staff_pin_rotation.sql']);
});
