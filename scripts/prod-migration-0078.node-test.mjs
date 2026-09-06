import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASELINE_FILENAME,
  TARGET_FILENAME,
  EXPECTED_SCHEMA_OBJECTS,
  validateCanonicalTargetSet,
  validateIsolatedTargetSet,
  canonicalLedgerPrefix,
  normalizeLedgerRows,
  classifyProductionLedger,
  verifyPostflight,
  verifySchemaObjects,
} from './prod-migration-0078.mjs';

const canonicalFiles = Array.from({ length: 78 }, (_, i) => `${String(i + 1).padStart(4, '0')}_canonical_${i + 1}.sql`);
canonicalFiles[76] = BASELINE_FILENAME;
canonicalFiles[77] = TARGET_FILENAME;
const rows77 = canonicalLedgerPrefix(canonicalFiles, 77);
const rows78 = canonicalLedgerPrefix(canonicalFiles, 78);

test('accepts exactly the canonical 0078 target file and contiguous canonical ledger', () => {
  assert.deepEqual(validateCanonicalTargetSet(canonicalFiles), [TARGET_FILENAME]);
  assert.equal(rows78.length, 78);
  assert.deepEqual(rows78[76], { id: 77, name: BASELINE_FILENAME });
  assert.deepEqual(rows78[77], { id: 78, name: TARGET_FILENAME });
  assert.throws(() => canonicalLedgerPrefix(canonicalFiles.filter((name) => !name.startsWith('0042_')), 78), /0042 is missing/);
  assert.throws(() => canonicalLedgerPrefix([...canonicalFiles, '0042_duplicate.sql'], 78), /Duplicate canonical migration number 0042/);
});

test('requires an isolated target directory to contain exactly migration 0078', () => {
  assert.deepEqual(validateIsolatedTargetSet([TARGET_FILENAME]), [TARGET_FILENAME]);
  assert.throws(() => validateIsolatedTargetSet([]), /Isolated 0078 migration set drift/);
  assert.throws(() => validateIsolatedTargetSet(['0078_wrong.sql']), /Isolated 0078 migration set drift/);
  assert.throws(() => validateIsolatedTargetSet([TARGET_FILENAME, '0077_extra.sql']), /Isolated 0078 migration set drift/);
});

test('requires the exact canonical 0001-0077 id and filename sequence before mutation', () => {
  assert.deepEqual(classifyProductionLedger(rows77, canonicalFiles), { state: 'READY', head: '0077' });
  assert.throws(() => classifyProductionLedger(rows77.filter((row) => row.id !== 42), canonicalFiles), /not the exact canonical/);
  assert.throws(() => classifyProductionLedger(rows77.map((row) => row.id === 42 ? { ...row, name: '0042_wrong.sql' } : row), canonicalFiles), /row 42/);
  assert.throws(() => classifyProductionLedger(rows77.map((row) => row.id === 42 ? { ...row, id: 99 } : row), canonicalFiles), /row 42/);
  assert.throws(() => classifyProductionLedger([...rows77, rows77[76]], canonicalFiles), /not the exact canonical/);
});

test('recognizes only exact canonical 0001-0078 idempotently', () => {
  assert.deepEqual(classifyProductionLedger(rows78, canonicalFiles), { state: 'ALREADY_COMPLETE', head: '0078' });
  assert.deepEqual(verifyPostflight(rows78, canonicalFiles), { state: 'PASS', head: '0078' });
  assert.throws(() => verifyPostflight(rows78.slice(1), canonicalFiles), /not exact canonical/);
});

test('normalizes Wrangler D1 execute JSON id/name rows and rejects malformed rows', () => {
  assert.deepEqual(normalizeLedgerRows([{ results: [{ id: 77, name: BASELINE_FILENAME }] }]), [{ id: 77, name: BASELINE_FILENAME }]);
  assert.deepEqual(normalizeLedgerRows([{ result: [{ results: [{ id: '78', name: TARGET_FILENAME }] }] }]), [{ id: 78, name: TARGET_FILENAME }]);
  assert.throws(() => normalizeLedgerRows([{ results: [{ name: BASELINE_FILENAME }] }]), /invalid id\/name/);
});

test('requires all reviewed 0078 schema objects', () => {
  const payload = [{ results: EXPECTED_SCHEMA_OBJECTS.map(([type, name]) => ({ type, name })) }];
  assert.deepEqual(verifySchemaObjects(payload), { state: 'PASS', objects: 8 });
  assert.throws(() => verifySchemaObjects([{ results: payload[0].results.slice(1) }]), /missing/);
});
