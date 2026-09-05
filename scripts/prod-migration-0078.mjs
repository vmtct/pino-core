import fs from 'node:fs';
import path from 'node:path';

export const BASELINE_FILENAME = '0077_pinoria_companion_progression_f1.sql';
export const TARGET_FILENAME = '0078_workforce_staff_duty_f1.sql';
export const EXPECTED_SCHEMA_OBJECTS = [
  ['table', 'workforce_staff_duty_acknowledgements'],
  ['table', 'workforce_staff_duty_checkout_exceptions'],
  ['trigger', 'workforce_staff_duty_ack_immutable_delete'],
  ['trigger', 'workforce_staff_duty_ack_immutable_update'],
  ['trigger', 'workforce_staff_duty_exception_delete_guard'],
  ['trigger', 'workforce_staff_duty_exception_update_guard'],
  ['index', 'idx_workforce_staff_duty_ack_lookup'],
  ['index', 'idx_workforce_staff_duty_exception_session'],
];

export function validateCanonicalTargetSet(files) {
  const selected = files.filter((name) => /^0078_.+\.sql$/.test(name)).sort();
  if (selected.length !== 1 || selected[0] !== TARGET_FILENAME) {
    throw new Error(`Canonical 0078 migration drift: expected ${TARGET_FILENAME}, got ${selected.join(', ')}`);
  }
  return selected;
}

export function validateIsolatedTargetSet(files) {
  const sqlFiles = files.filter((name) => name.endsWith('.sql')).sort();
  if (sqlFiles.length !== 1 || sqlFiles[0] !== TARGET_FILENAME) {
    throw new Error(`Isolated 0078 migration set drift: expected only ${TARGET_FILENAME}, got ${sqlFiles.join(', ')}`);
  }
  return sqlFiles;
}

export function canonicalLedgerPrefix(files, head) {
  if (!Number.isInteger(head) || head < 1 || head > 78) throw new Error(`Unsupported canonical ledger head: ${head}`);
  const byNumber = new Map();
  for (const name of files.filter((value) => /^\d{4}_.+\.sql$/.test(value))) {
    const number = Number(name.slice(0, 4));
    if (number < 1 || number > head) continue;
    if (byNumber.has(number)) throw new Error(`Duplicate canonical migration number ${String(number).padStart(4, '0')}.`);
    byNumber.set(number, name);
  }
  const expected = [];
  for (let id = 1; id <= head; id += 1) {
    const name = byNumber.get(id);
    if (!name) throw new Error(`Canonical migration ${String(id).padStart(4, '0')} is missing.`);
    expected.push({ id, name });
  }
  if (head >= 77 && expected[76]?.name !== BASELINE_FILENAME) {
    throw new Error(`Canonical 0077 migration drift: expected ${BASELINE_FILENAME}, got ${expected[76]?.name ?? 'missing'}.`);
  }
  if (head >= 78 && expected[77]?.name !== TARGET_FILENAME) {
    throw new Error(`Canonical 0078 migration drift: expected ${TARGET_FILENAME}, got ${expected[77]?.name ?? 'missing'}.`);
  }
  return expected;
}

export function normalizeRows(payload) {
  const containers = Array.isArray(payload) ? payload : [payload];
  const rows = [];
  for (const item of containers) rows.push(...(item?.results ?? item?.result?.[0]?.results ?? item?.result?.results ?? []));
  return rows;
}

export function normalizeLedgerRows(payload) {
  return normalizeRows(payload).map((row) => {
    const id = Number(row?.id);
    const name = row?.name;
    if (!Number.isInteger(id) || id < 1 || typeof name !== 'string' || name.length === 0) {
      throw new Error('Production migration ledger contains an invalid id/name row.');
    }
    return { id, name };
  });
}

function mismatch(applied, expected) {
  if (applied.length !== expected.length) return `row count ${applied.length}, expected ${expected.length}`;
  for (let i = 0; i < expected.length; i += 1) {
    const actual = applied[i];
    const wanted = expected[i];
    if (actual.id !== wanted.id || actual.name !== wanted.name) {
      return `row ${i + 1} is ${actual.id}:${actual.name}, expected ${wanted.id}:${wanted.name}`;
    }
  }
  return null;
}

export function classifyProductionLedger(appliedRows, canonicalFiles) {
  const expected77 = canonicalLedgerPrefix(canonicalFiles, 77);
  const expected78 = canonicalLedgerPrefix(canonicalFiles, 78);
  const mismatch78 = mismatch(appliedRows, expected78);
  if (!mismatch78) return { state: 'ALREADY_COMPLETE', head: '0078' };
  const mismatch77 = mismatch(appliedRows, expected77);
  if (!mismatch77) return { state: 'READY', head: '0077' };
  throw new Error(`Production migration ledger is not the exact canonical 0001-0077 baseline or exact 0001-0078 completion (${mismatch77}; 0078=${mismatch78}).`);
}

export function verifyPostflight(appliedRows, canonicalFiles) {
  const expected78 = canonicalLedgerPrefix(canonicalFiles, 78);
  const drift = mismatch(appliedRows, expected78);
  if (drift) throw new Error(`Postflight migration ledger is not exact canonical 0001-0078 (${drift}).`);
  return { state: 'PASS', head: '0078' };
}

export function verifySchemaObjects(payload) {
  const actual = normalizeRows(payload).map((row) => [row?.type, row?.name]).filter(([type, name]) => typeof type === 'string' && typeof name === 'string');
  const actualKeys = new Set(actual.map(([type, name]) => `${type}:${name}`));
  const missing = EXPECTED_SCHEMA_OBJECTS.filter(([type, name]) => !actualKeys.has(`${type}:${name}`));
  if (missing.length) throw new Error(`0078 schema objects missing: ${missing.map(([type, name]) => `${type}:${name}`).join(', ')}`);
  return { state: 'PASS', objects: EXPECTED_SCHEMA_OBJECTS.length };
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function canonicalFiles(dir = 'migrations') { return fs.readdirSync(path.resolve(dir)); }

if (import.meta.url === `file://${process.argv[1]}`) {
  const [command, arg] = process.argv.slice(2);
  try {
    if (command === 'verify-files') {
      validateCanonicalTargetSet(canonicalFiles(arg ?? 'migrations'));
      canonicalLedgerPrefix(canonicalFiles(arg ?? 'migrations'), 78);
      console.log('PROD_MIGRATION_0078_FILES: PASS');
    } else if (command === 'verify-target-files') {
      validateIsolatedTargetSet(canonicalFiles(arg ?? 'migrations'));
      console.log('PROD_MIGRATION_0078_TARGET_FILES: PASS');
    } else if (command === 'preflight-ledger') {
      if (!arg) throw new Error('ledger JSON file is required');
      console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(arg)), canonicalFiles())));
    } else if (command === 'postflight-ledger') {
      if (!arg) throw new Error('ledger JSON file is required');
      console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(arg)), canonicalFiles())));
    } else if (command === 'postflight-schema') {
      if (!arg) throw new Error('schema JSON file is required');
      console.log(JSON.stringify(verifySchemaObjects(readJson(arg))));
    } else {
      throw new Error('usage: verify-files [dir] | verify-target-files [dir] | preflight-ledger <json> | postflight-ledger <json> | postflight-schema <json>');
    }
  } catch (error) {
    console.error(`PROD_MIGRATION_0078_GUARD: FAIL_SAFE ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
