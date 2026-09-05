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

export function normalizeRows(payload) {
  const containers = Array.isArray(payload) ? payload : [payload];
  const rows = [];
  for (const item of containers) rows.push(...(item?.results ?? item?.result?.[0]?.results ?? item?.result?.results ?? []));
  return rows;
}

export function normalizeLedgerRows(payload) {
  return normalizeRows(payload).map((row) => row?.name).filter((name) => typeof name === 'string');
}

function migrationNumber(name) {
  return /^\d{4}_/.test(name) ? Number(name.slice(0, 4)) : null;
}

export function classifyProductionLedger(appliedNames) {
  const applied = new Set(appliedNames);
  const numbered = appliedNames.map((name) => [name, migrationNumber(name)]).filter(([, n]) => n !== null);
  const later = numbered.filter(([, n]) => n > 78).map(([name]) => name);
  if (later.length) throw new Error(`Unexpected production migrations exist after 0078: ${later.join(', ')}`);
  const highest = numbered.reduce((max, [, n]) => Math.max(max, n), 0);
  const baseline = applied.has(BASELINE_FILENAME);
  const target = applied.has(TARGET_FILENAME);
  if (target && baseline && highest === 78) return { state: 'ALREADY_COMPLETE', head: '0078' };
  if (!target && baseline && highest === 77) return { state: 'READY', head: '0077' };
  throw new Error(`Production migration ledger is not exact 0077 baseline or exact 0078 completion (highest=${String(highest).padStart(4, '0')}).`);
}

export function verifyPostflight(appliedNames) {
  const state = classifyProductionLedger(appliedNames);
  if (state.state !== 'ALREADY_COMPLETE') throw new Error('Postflight migration ledger is not exact 0078.');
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

if (import.meta.url === `file://${process.argv[1]}`) {
  const [command, arg] = process.argv.slice(2);
  try {
    if (command === 'verify-files') {
      validateCanonicalTargetSet(fs.readdirSync(path.resolve(arg ?? 'migrations')));
      console.log('PROD_MIGRATION_0078_FILES: PASS');
    } else if (command === 'preflight-ledger') {
      if (!arg) throw new Error('ledger JSON file is required');
      console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(arg)))));
    } else if (command === 'postflight-ledger') {
      if (!arg) throw new Error('ledger JSON file is required');
      console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(arg)))));
    } else if (command === 'postflight-schema') {
      if (!arg) throw new Error('schema JSON file is required');
      console.log(JSON.stringify(verifySchemaObjects(readJson(arg))));
    } else {
      throw new Error('usage: verify-files [dir] | preflight-ledger <json> | postflight-ledger <json> | postflight-schema <json>');
    }
  } catch (error) {
    console.error(`PROD_MIGRATION_0078_GUARD: FAIL_SAFE ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
