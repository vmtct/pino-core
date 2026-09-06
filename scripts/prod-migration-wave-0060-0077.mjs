import fs from 'node:fs';
import path from 'node:path';

export const START = 60;
export const END = 77;
const MIGRATIONS_DIR = new URL('../migrations/', import.meta.url);
export const EXPECTED_BASELINE_FILENAMES = fs.readdirSync(MIGRATIONS_DIR).filter((name) => /^\d{4}_.+\.sql$/.test(name) && Number(name.slice(0, 4)) <= 59).sort();
if (EXPECTED_BASELINE_FILENAMES.at(-1) !== '0059_workforce_staff_pin_rotation.sql') throw new Error('Canonical migration baseline must end at 0059');
export const EXPECTED_FILENAMES = [
  '0060_toppi_session_attendance_settlement.sql',
  '0061_shared_learning_syllabus_catalog.sql',
  '0062_pinoria_wardrobe_loadout.sql',
  '0063_piano_practice_f0.sql',
  '0064_piano_repertoire_access_grants.sql',
  '0065_shared_learning_syllabus_profiles_f1.sql',
  '0066_workforce_staff_registration_requests.sql',
  '0067_workforce_internal_training_f0.sql',
  '0068_shared_acquisition_lead.sql',
  '0069_workforce_center_network_presence.sql',
  '0070_pino_house_syllabus_child_profiles.sql',
  '0071_pinoria_ward_catalog_f0.sql',
  '0072_public_web_editorial_cms.sql',
  '0073_pinoria_ward_set_f1.sql',
  '0074_access_staff_local_password_auth.sql',
  '0075_workforce_staff_registration_local_password.sql',
  '0076_remove_access_external_identities.sql',
  '0077_pinoria_companion_progression_f1.sql',
];

export function validateCanonicalPendingSet(files) {
  const numbered = files.filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
  const selected = numbered.filter((name) => {
    const n = Number(name.slice(0, 4));
    return n >= START && n <= END;
  });
  if (selected.length !== EXPECTED_FILENAMES.length || selected.some((name, i) => name !== EXPECTED_FILENAMES[i])) {
    throw new Error(`Canonical migration wave drift: expected ${EXPECTED_FILENAMES.join(', ')}, got ${selected.join(', ')}`);
  }
  return selected;
}

export function normalizeLedgerRows(payload) {
  const containers = Array.isArray(payload) ? payload : [payload];
  const names = [];
  for (const item of containers) {
    const rows = item?.results ?? item?.result?.[0]?.results ?? item?.result?.results ?? [];
    for (const row of rows) {
      const name = row?.name;
      if (typeof name === 'string') names.push(name);
    }
  }
  return names;
}

function assertNoDuplicateLedgerNames(appliedNames) {
  const seen = new Set();
  const duplicates = new Set();
  for (const name of appliedNames) {
    if (seen.has(name)) duplicates.add(name);
    seen.add(name);
  }
  if (duplicates.size) throw new Error(`Duplicate production migration names detected: ${[...duplicates].sort().join(', ')}`);
}

function assertExactLedger(appliedNames, expected, label) {
  assertNoDuplicateLedgerNames(appliedNames);
  const expectedSet = new Set(expected);
  const actualSet = new Set(appliedNames);
  const missing = expected.filter((name) => !actualSet.has(name));
  const unexpected = appliedNames.filter((name) => !expectedSet.has(name));
  if (missing.length || unexpected.length || appliedNames.length !== expected.length) {
    throw new Error(`${label} migration ledger is not canonical (missing=${missing.join(', ') || 'none'}; unexpected=${unexpected.join(', ') || 'none'}).`);
  }
  for (let index = 0; index < expected.length; index += 1) {
    if (appliedNames[index] !== expected[index]) throw new Error(`${label} migration ledger order is not canonical at index ${index}: expected ${expected[index]}, got ${appliedNames[index]}.`);
  }
}

export function classifyProductionLedger(appliedNames) {
  assertNoDuplicateLedgerNames(appliedNames);
  const baselineAndWave = [...EXPECTED_BASELINE_FILENAMES, ...EXPECTED_FILENAMES];
  const waveNames = appliedNames.filter((name) => {
    const match = /^(\d{4})_/.exec(name);
    if (!match) return false;
    const number = Number(match[1]);
    return number >= START && number <= END;
  });
  if (waveNames.length === 0) {
    assertExactLedger(appliedNames, EXPECTED_BASELINE_FILENAMES, 'Production baseline');
    return { state: 'READY', head: '0059' };
  }
  if (waveNames.length === EXPECTED_FILENAMES.length) {
    assertExactLedger(appliedNames, baselineAndWave, 'Completed production');
    return { state: 'ALREADY_COMPLETE', head: '0077' };
  }
  throw new Error(`Production migration wave is partial or non-canonical (waveApplied=${waveNames.length}).`);
}

export function verifyPostflight(appliedNames) {
  assertExactLedger(appliedNames, [...EXPECTED_BASELINE_FILENAMES, ...EXPECTED_FILENAMES], 'Postflight');
  return { state: 'PASS', head: '0077' };
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

if (import.meta.url === `file://${process.argv[1]}`) {
  const [command, arg] = process.argv.slice(2);
  try {
    if (command === 'verify-files') {
      const dir = arg ?? 'migrations';
      validateCanonicalPendingSet(fs.readdirSync(path.resolve(dir)));
      console.log('MIGRATION_WAVE_FILES: PASS 0060-0077');
    } else if (command === 'preflight-ledger') {
      if (!arg) throw new Error('ledger JSON file is required');
      console.log(JSON.stringify(classifyProductionLedger(normalizeLedgerRows(readJson(arg)))));
    } else if (command === 'postflight-ledger') {
      if (!arg) throw new Error('ledger JSON file is required');
      console.log(JSON.stringify(verifyPostflight(normalizeLedgerRows(readJson(arg)))));
    } else {
      throw new Error('usage: verify-files [dir] | preflight-ledger <json> | postflight-ledger <json>');
    }
  } catch (error) {
    console.error(`MIGRATION_WAVE_GUARD: FAIL_SAFE ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
