import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const BUNDLE_SCHEMA = "notion-wave1a-reviewed-canonical/v1";
const PLAN_SCHEMA = "notion-wave1a-d1-import-plan/v1";
const SOURCE_SCOPE = "pino-crm-wave1a-2026-08-25";
const SOURCE_CHECKSUM = "b697e3a603de03fcb6482d0ac9ab1105eab52bbbfaef48864612bee889e016bc";
const AS_OF_LOCAL_DATE = "2026-08-26";
const CUTOVER_AT = "2026-08-26T00:00:00.000Z";

const PATH_TARGETS = {
  "little-piner-art": "01a03c6e-cc58-7d81-ac8e-aa15cdc52a9c",
  "little-piner-piano": "01a03c6e-cc58-7175-bec5-b518313a1584",
  artchitect: "01a03c6e-cc58-78f3-aa4f-3e9b3ac2afe2",
  pianohouse: "01a03c6e-cc59-725c-a74b-efd1712cd555",
} as const;

type PathCode = keyof typeof PATH_TARGETS;
type CsvRow = Record<string, string>;

export interface ImportPlanManifest {
  schemaVersion: string;
  sourceScope: string;
  sourceChecksum: string;
  bundleChecksum: string;
  planChecksum: string;
  asOfLocalDate: string;
  productionMutation: false;
  statementCount: number;
  expectedCounts: {
    studentProfiles: number;
    parentUsers: number;
    parentContactIdentifiers: number;
    guardianRelationships: number;
    subscriptions: number;
    serviceUnitMovements: number;
    openingServiceUnits: number;
    legacyIdMappings: number;
    pathPrograms: number;
  };
  pathTargets: typeof PATH_TARGETS;
}

export interface ImportPlanResult {
  manifest: ImportPlanManifest;
  sql: string;
  statements: readonly string[];
}

interface BundleManifest {
  schemaVersion: string;
  sourceChecksum: string;
  asOfLocalDate: string;
  productionMutation: boolean;
  canonicalCounts?: Record<string, number>;
  findings?: { blockers?: number };
}

const EXPECTED = {
  studentProfiles: 118,
  parentUsers: 92,
  parentContactIdentifiers: 74,
  guardianRelationships: 117,
  subscriptions: 33,
  serviceUnitMovements: 33,
  openingServiceUnits: 395,
  legacyIdMappings: 364,
  pathPrograms: 4,
} as const;

export async function buildImportPlan(bundleDir: string): Promise<ImportPlanResult> {
  const root = resolve(bundleDir);
  const names = [
    "manifest.json",
    "canonical_students.csv",
    "canonical_parents.csv",
    "canonical_guardian_relationships.csv",
    "canonical_paths.csv",
    "canonical_subscriptions.csv",
    "canonical_service_unit_movements.csv",
    "blocker_report.csv",
  ] as const;
  const contents = new Map<string, string>();
  for (const name of names) contents.set(name, await readFile(join(root, name), "utf8"));

  const manifest = JSON.parse(contents.get("manifest.json")!) as BundleManifest;
  assert(manifest.schemaVersion === BUNDLE_SCHEMA, "BUNDLE_SCHEMA_MISMATCH");
  assert(manifest.sourceChecksum === SOURCE_CHECKSUM, "SOURCE_CHECKSUM_MISMATCH");
  assert(manifest.asOfLocalDate === AS_OF_LOCAL_DATE, "AS_OF_DATE_MISMATCH");
  assert(manifest.productionMutation === false, "BUNDLE_PRODUCTION_MUTATION_INVALID");
  assert((manifest.findings?.blockers ?? -1) === 0, "BUNDLE_BLOCKERS_PRESENT");

  const students = parseCsv(contents.get("canonical_students.csv")!);
  const parents = parseCsv(contents.get("canonical_parents.csv")!);
  const guardians = parseCsv(contents.get("canonical_guardian_relationships.csv")!);
  const paths = parseCsv(contents.get("canonical_paths.csv")!);
  const subscriptions = parseCsv(contents.get("canonical_subscriptions.csv")!);
  const movements = parseCsv(contents.get("canonical_service_unit_movements.csv")!);
  const findings = parseCsv(contents.get("blocker_report.csv")!);
  assert(findings.every((row) => row.severity !== "BLOCKER"), "BLOCKER_REPORT_CONTAINS_BLOCKER");

  validateCounts(students, parents, guardians, paths, subscriptions, movements);
  validateUnique(students, "source_page_id", "STUDENT_SOURCE_DUPLICATE");
  validateUnique(parents, "source_page_id", "PARENT_SOURCE_DUPLICATE");
  validateUnique(guardians, "source_key", "GUARDIAN_SOURCE_DUPLICATE");
  validateUnique(subscriptions, "source_key", "SUBSCRIPTION_SOURCE_DUPLICATE");
  validateUnique(movements, "source_key", "MOVEMENT_SOURCE_DUPLICATE");
  validatePaths(paths);

  const studentIds = new Map(students.map((row) => [required(row, "source_page_id"), deterministicId("student", required(row, "source_page_id"))]));
  const parentIds = new Map(parents.map((row) => [required(row, "source_page_id"), deterministicId("parent", required(row, "source_page_id"))]));
  const guardianIds = new Map(guardians.map((row) => [required(row, "source_key"), deterministicId("guardian", required(row, "source_key"))]));
  const subscriptionIds = new Map(subscriptions.map((row) => [required(row, "source_key"), deterministicId("subscription", required(row, "source_key"))]));
  const movementBySubscription = new Map(movements.map((row) => [required(row, "subscription_source_key"), row]));
  assert(movementBySubscription.size === movements.length, "MOVEMENT_SUBSCRIPTION_DUPLICATE");

  const statements: string[] = [];
  const mappingStatements: string[] = [];
  const addMapping = (legacyId: string, entityKind: string, canonicalId: string, sourceScope = SOURCE_SCOPE, metadata: Record<string, unknown> = {}) => {
    const mappingKey = `${sourceScope}|${legacyId}`;
    const id = deterministicId("legacy-mapping", mappingKey);
    const payload = JSON.stringify({ migration: PLAN_SCHEMA, sourceChecksum: SOURCE_CHECKSUM, asOfLocalDate: AS_OF_LOCAL_DATE, ...metadata });
    mappingStatements.push(`INSERT INTO legacy_id_mappings(id,source_system,source_scope,legacy_id,entity_kind,canonical_id,created_at,created_by,metadata_json) VALUES(${q(id)},'notion',${q(sourceScope)},${q(legacyId)},${q(entityKind)},${q(canonicalId)},${q(CUTOVER_AT)},NULL,${q(payload)});`);
  };

  for (const row of parents) {
    const sourceId = required(row, "source_page_id");
    const id = parentIds.get(sourceId)!;
    statements.push(`INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(${q(id)},${q(required(row, "display_name"))},${q(enumValue(row, "status", ["ACTIVE", "INACTIVE", "ARCHIVED"]))},${q(CUTOVER_AT)},${q(CUTOVER_AT)},1);`);
    const phone = optional(row, "normalized_phone");
    if (phone) {
      const contactId = deterministicId("parent-contact-phone", sourceId);
      statements.push(`INSERT INTO parent_contact_identifiers(id,parent_user_id,identifier_type,normalized_value,is_primary,verified_at,created_at,retired_at) VALUES(${q(contactId)},${q(id)},'PHONE',${q(phone)},1,NULL,${q(CUTOVER_AT)},NULL);`);
    }
    addMapping(sourceId, "parent_user", id);
  }

  for (const row of students) {
    const sourceId = required(row, "source_page_id");
    const id = studentIds.get(sourceId)!;
    const precision = enumValue(row, "birth_precision", ["UNKNOWN", "YEAR_ONLY"]);
    const year = integerOrNull(row, "birth_year");
    assert((precision === "UNKNOWN" && year === null) || (precision === "YEAR_ONLY" && year !== null), "STUDENT_BIRTH_PRECISION_INVALID");
    statements.push(`INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_day,birth_precision,status,source_registration_id,created_at,updated_at,version) VALUES(${q(id)},${q(required(row, "display_name"))},${sqlInt(year)},NULL,NULL,${q(precision)},${q(enumValue(row, "status", ["ACTIVE", "INACTIVE", "ARCHIVED"]))},NULL,${q(CUTOVER_AT)},${q(CUTOVER_AT)},1);`);
    addMapping(sourceId, "student_profile", id);
  }

  for (const row of guardians) {
    const sourceKey = required(row, "source_key");
    const studentId = studentIds.get(required(row, "student_source_page_id"));
    const parentId = parentIds.get(required(row, "parent_source_page_id"));
    assert(Boolean(studentId && parentId), "GUARDIAN_ENDPOINT_MISSING");
    const id = guardianIds.get(sourceKey)!;
    const role = enumValue(row, "relationship_role", ["GUARDIAN", "PARENT", "OTHER"]);
    const primary = integer(row, "is_primary");
    assert(primary === 0 || primary === 1, "GUARDIAN_PRIMARY_INVALID");
    statements.push(`INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,effective_until_exclusive,source_registration_id,created_at,updated_at,version) VALUES(${q(id)},${q(studentId!)},${q(parentId!)},${q(role)},${primary},'ACTIVE',${q(CUTOVER_AT)},NULL,NULL,${q(CUTOVER_AT)},${q(CUTOVER_AT)},1);`);
    addMapping(sourceKey, "guardian_relationship", id, `${SOURCE_SCOPE}/guardian`);
  }

  let openingUnits = 0;
  for (const row of subscriptions) {
    const sourceKey = required(row, "source_key");
    const sourcePageId = required(row, "source_page_id");
    const studentId = studentIds.get(required(row, "student_source_page_id"));
    assert(Boolean(studentId), "SUBSCRIPTION_STUDENT_MISSING");
    const pathCode = required(row, "path_code") as PathCode;
    const pathId = PATH_TARGETS[pathCode];
    assert(Boolean(pathId), "SUBSCRIPTION_PATH_INVALID");
    const weekly = integer(row, "weekly_session_commitment");
    assert(weekly > 0, "SUBSCRIPTION_WEEKLY_COMMITMENT_INVALID");
    assert(required(row, "service_starts_on") === AS_OF_LOCAL_DATE, "SUBSCRIPTION_START_DATE_MISMATCH");
    const subscriptionId = subscriptionIds.get(sourceKey)!;
    statements.push(`INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,predecessor_subscription_id,transition_kind,commercial_reference,activated_at,completed_at,superseded_at,cancelled_by_user_id,cancelled_at,cancellation_reason,created_at,updated_at,version) VALUES(${q(subscriptionId)},${q(studentId!)},${q(pathId)},'DRAFT',${q(AS_OF_LOCAL_DATE)},${weekly},NULL,NULL,${q(required(row, "display_name"))},NULL,NULL,NULL,NULL,NULL,NULL,${q(CUTOVER_AT)},${q(CUTOVER_AT)},1);`);

    const movement = movementBySubscription.get(sourceKey);
    assert(Boolean(movement), "SUBSCRIPTION_MOVEMENT_MISSING");
    assert(required(movement!, "movement_type") === "PURCHASED", "MOVEMENT_TYPE_INVALID");
    const quantity = integer(movement!, "quantity");
    const expectedQuantity = integer(row, "opening_service_units");
    assert(quantity === expectedQuantity && quantity > 0, "MOVEMENT_QUANTITY_MISMATCH");
    openingUnits += quantity;
    const movementId = deterministicId("service-unit-movement", required(movement!, "source_key"));
    statements.push(`INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,source_subscription_id,session_id,reason_code,reason_detail,actor_user_id,created_at) VALUES(${q(movementId)},${q(subscriptionId)},'PURCHASED',${quantity},NULL,NULL,NULL,NULL,NULL,${q(CUTOVER_AT)});`);
    statements.push(`UPDATE subscriptions SET lifecycle='ACTIVE',activated_at=${q(CUTOVER_AT)},updated_at=${q(CUTOVER_AT)},version=2 WHERE id=${q(subscriptionId)} AND lifecycle='DRAFT';`);
    addMapping(sourceKey, "subscription", subscriptionId, SOURCE_SCOPE, {
      sourcePageId,
      pathCode,
      weeklySessionCommitment: weekly,
      openingServiceUnits: quantity,
      sourceEndDate: required(row, "source_end_date"),
      lastSessionDate: required(row, "last_session_date"),
      cadenceBasis: required(row, "cadence_basis"),
    });
  }
  assert(openingUnits === EXPECTED.openingServiceUnits, "OPENING_UNITS_MISMATCH");
  assert(movementBySubscription.size === subscriptions.length, "ORPHAN_MOVEMENT_PRESENT");

  for (const [code, canonicalId] of Object.entries(PATH_TARGETS)) addMapping(`path-root:${code}`, "path_program", canonicalId, SOURCE_SCOPE, { pathCode: code });
  assert(mappingStatements.length === EXPECTED.legacyIdMappings, "LEGACY_MAPPING_COUNT_MISMATCH");
  statements.push(...mappingStatements);

  const sqlBody = `${statements.join("\n")}\n`;
  const bundleChecksum = checksum(names.map((name) => `${name}\n${contents.get(name)!}`).join("\n--FILE--\n"));
  const planChecksum = checksum(sqlBody);
  const planManifest: ImportPlanManifest = {
    schemaVersion: PLAN_SCHEMA,
    sourceScope: SOURCE_SCOPE,
    sourceChecksum: SOURCE_CHECKSUM,
    bundleChecksum,
    planChecksum,
    asOfLocalDate: AS_OF_LOCAL_DATE,
    productionMutation: false,
    statementCount: statements.length,
    expectedCounts: { ...EXPECTED },
    pathTargets: PATH_TARGETS,
  };
  const header = [
    "-- PINO Notion Wave 1A deterministic application-data import plan",
    `-- source-checksum: ${SOURCE_CHECKSUM}`,
    `-- bundle-checksum: ${bundleChecksum}`,
    `-- plan-checksum: ${planChecksum}`,
    `-- statement-count: ${statements.length}`,
    "-- Generated only; this operator never executes D1.",
    "",
  ].join("\n");
  return { manifest: planManifest, sql: `${header}${sqlBody}`, statements };
}

function validateCounts(students: CsvRow[], parents: CsvRow[], guardians: CsvRow[], paths: CsvRow[], subscriptions: CsvRow[], movements: CsvRow[]) {
  assert(students.length === EXPECTED.studentProfiles, "STUDENT_COUNT_MISMATCH");
  assert(parents.length === EXPECTED.parentUsers, "PARENT_COUNT_MISMATCH");
  assert(parents.filter((row) => Boolean(optional(row, "normalized_phone"))).length === EXPECTED.parentContactIdentifiers, "PARENT_CONTACT_COUNT_MISMATCH");
  assert(guardians.length === EXPECTED.guardianRelationships, "GUARDIAN_COUNT_MISMATCH");
  assert(paths.length === EXPECTED.pathPrograms, "PATH_COUNT_MISMATCH");
  assert(subscriptions.length === EXPECTED.subscriptions, "SUBSCRIPTION_COUNT_MISMATCH");
  assert(movements.length === EXPECTED.serviceUnitMovements, "MOVEMENT_COUNT_MISMATCH");
}

function validatePaths(paths: CsvRow[]) {
  const seen = new Set<string>();
  for (const row of paths) {
    const code = required(row, "code") as PathCode;
    assert(Boolean(PATH_TARGETS[code]), "PATH_CODE_INVALID");
    assert(!seen.has(code), "PATH_CODE_DUPLICATE");
    seen.add(code);
  }
  assert(seen.size === Object.keys(PATH_TARGETS).length, "PATH_TARGET_SET_MISMATCH");
}

export function deterministicId(namespace: string, sourceKey: string): string {
  const millis = Date.parse(`${AS_OF_LOCAL_DATE}T00:00:00.000Z`);
  const bytes = new Uint8Array(16);
  let timestamp = millis;
  for (let index = 5; index >= 0; index -= 1) {
    bytes[index] = timestamp % 256;
    timestamp = Math.floor(timestamp / 256);
  }
  const digest = createHash("sha256").update(`${SOURCE_CHECKSUM}|${namespace}|${sourceKey}`).digest();
  for (let index = 6; index < 16; index += 1) bytes[index] = digest[index - 6]!;
  bytes[6] = 0x70 | (bytes[6]! & 0x0f);
  bytes[8] = 0x80 | (bytes[8]! & 0x3f);
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function parseCsv(csv: string): CsvRow[] {
  const text = csv.replace(/^\uFEFF/, "");
  if (!text.trim()) return [];
  const matrix: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n") { row.push(field.replace(/\r$/, "")); matrix.push(row); row = []; field = ""; }
    else field += char;
  }
  if (quoted) throw new Error("IMPORT_CSV_UNTERMINATED_QUOTE");
  if (field || row.length) { row.push(field.replace(/\r$/, "")); matrix.push(row); }
  const headers = matrix[0]?.map((value) => value.trim());
  if (!headers?.length) return [];
  return matrix.slice(1).filter((values) => values.some((value) => value.trim())).map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""])));
}

function validateUnique(rows: CsvRow[], field: string, code: string) {
  const values = rows.map((row) => required(row, field));
  assert(new Set(values).size === values.length, code);
}

function required(row: CsvRow, field: string): string {
  const value = row[field]?.trim() ?? "";
  assert(Boolean(value), `FIELD_REQUIRED:${field}`);
  return value;
}
function optional(row: CsvRow, field: string): string { return row[field]?.trim() ?? ""; }
function integer(row: CsvRow, field: string): number {
  const value = Number(required(row, field));
  assert(Number.isInteger(value), `INTEGER_REQUIRED:${field}`);
  return value;
}
function integerOrNull(row: CsvRow, field: string): number | null {
  const raw = optional(row, field);
  if (!raw) return null;
  const value = Number(raw);
  assert(Number.isInteger(value), `INTEGER_REQUIRED:${field}`);
  return value;
}
function enumValue(row: CsvRow, field: string, allowed: readonly string[]): string {
  const value = required(row, field);
  assert(allowed.includes(value), `ENUM_INVALID:${field}`);
  return value;
}
function sqlInt(value: number | null): string { return value === null ? "NULL" : String(value); }
function q(value: string): string { return `'${value.replace(/'/g, "''")}'`; }
function checksum(value: string): string { return createHash("sha256").update(value).digest("hex"); }
function assert(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Error(`NOTION_WAVE1A_IMPORT_${code}`);
}

async function main() {
  const args = new Map<string, string>();
  for (let index = 2; index < process.argv.length; index += 2) args.set(process.argv[index]!, process.argv[index + 1]!);
  const bundleDir = args.get("--bundle-dir");
  const outputDir = args.get("--output-dir");
  if (!bundleDir || !outputDir) throw new Error("Usage: --bundle-dir <dir> --output-dir <dir>");
  const result = await buildImportPlan(bundleDir);
  await mkdir(outputDir, { recursive: true });
  await Promise.all([
    writeFile(join(outputDir, "import-plan.json"), `${JSON.stringify(result.manifest, null, 2)}\n`),
    writeFile(join(outputDir, "wave1a-import.sql"), result.sql),
  ]);
  process.stdout.write(`${JSON.stringify(result.manifest, null, 2)}\n`);
}

const invoked = process.argv[1] ? resolve(process.argv[1]).replace(/\\/g, "/") : "";
const current = new URL(import.meta.url).pathname.replace(/^\/(?:[A-Za-z]:)/, (value) => value.slice(1));
if (invoked && invoked.toLowerCase() === current.toLowerCase()) await main();
