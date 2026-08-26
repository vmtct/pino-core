import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const PLAN_SCHEMA = "notion-wave1a-dob-reconciliation/v1";
const SOURCE_SCOPE = "pino-crm-wave1a-2026-08-25";
type CsvRow = Record<string, string>;

export interface DobReconciliationManifest {
  schemaVersion: string;
  sourceScope: string;
  inputChecksum: string;
  planChecksum: string;
  effectiveAt: string;
  productionMutation: false;
  totalRows: number;
  reviewedRows: number;
  pendingRows: number;
  statementCount: number;
  requestId: string;
}

export interface DobReconciliationPlan {
  manifest: DobReconciliationManifest;
  sql: string;
  statements: readonly string[];
}

export function buildDobReconciliationPlan(csv: string, effectiveAt: string): DobReconciliationPlan {
  assertIsoInstant(effectiveAt);
  const rows = parseCsv(csv);
  assert(rows.length > 0, "EMPTY_REVIEW_FILE");
  validateUnique(rows, "canonical_student_id", "STUDENT_ID_DUPLICATE");
  validateUnique(rows, "notion_legacy_id", "LEGACY_ID_DUPLICATE");

  const inputChecksum = checksum(csv.replace(/^\uFEFF/, ""));
  const reviewed = rows.filter((row) => Boolean(optional(row, "reviewed_birth_year")));
  const pending = rows.length - reviewed.length;
  const requestId = deterministicUuid("request", `${inputChecksum}|${effectiveAt}`, effectiveAt);
  const statements: string[] = [];

  if (reviewed.length > 0) {
    statements.push("CREATE TEMP TABLE _dob_reconciliation_guard(ok INTEGER NOT NULL CHECK(ok = 1));");
  }

  for (const row of rows) {
    const studentId = required(row, "canonical_student_id");
    const legacyId = required(row, "notion_legacy_id");
    const currentPrecision = required(row, "current_birth_precision");
    const currentVersion = integer(row, "current_version");
    assertUuid(studentId, "STUDENT_ID_INVALID");
    assert(currentPrecision === "UNKNOWN", "CURRENT_PRECISION_MUST_BE_UNKNOWN");
    assert(currentVersion >= 1, "CURRENT_VERSION_INVALID");

    const reviewedYearRaw = optional(row, "reviewed_birth_year");
    if (!reviewedYearRaw) continue;
    const reviewedYear = Number(reviewedYearRaw);
    assert(Number.isInteger(reviewedYear) && reviewedYear >= 1900 && reviewedYear <= 2100, "REVIEWED_YEAR_INVALID");
    const reviewerRef = required(row, "reviewer_ref");
    const reviewerNote = optional(row, "reviewer_note");

    statements.push(
      `UPDATE student_profiles SET birth_year=${reviewedYear},birth_month=NULL,birth_day=NULL,birth_precision='YEAR_ONLY',updated_at=${q(effectiveAt)},version=version+1 WHERE id=${q(studentId)} AND birth_precision='UNKNOWN' AND birth_year IS NULL AND birth_month IS NULL AND birth_day IS NULL AND version=${currentVersion};`,
    );
    statements.push(
      `INSERT INTO _dob_reconciliation_guard(ok) SELECT CASE WHEN EXISTS(SELECT 1 FROM student_profiles WHERE id=${q(studentId)} AND birth_precision='YEAR_ONLY' AND birth_year=${reviewedYear} AND birth_month IS NULL AND birth_day IS NULL AND version=${currentVersion + 1} AND updated_at=${q(effectiveAt)}) THEN 1 ELSE 0 END;`,
    );

    const auditId = deterministicUuid("audit", `${studentId}|${inputChecksum}|${effectiveAt}`, effectiveAt);
    const payload = JSON.stringify({
      migration: PLAN_SCHEMA,
      sourceScope: SOURCE_SCOPE,
      notionLegacyId: legacyId,
      previousPrecision: "UNKNOWN",
      newPrecision: "YEAR_ONLY",
      reviewedBirthYear: reviewedYear,
      reviewerRef,
      reviewerNote: reviewerNote || undefined,
      inputChecksum,
    });
    statements.push(
      `INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(${q(auditId)},${q(effectiveAt)},${q(requestId)},'migration_review',NULL,'identity.birth_year.reconciled','student_profile',${q(studentId)},'succeeded','production',${q(payload)},1);`,
    );
  }

  if (reviewed.length > 0) statements.push("DROP TABLE _dob_reconciliation_guard;");

  const sqlBody = statements.length ? `${statements.join("\n")}\n` : "";
  const planChecksum = checksum(sqlBody);
  const manifest: DobReconciliationManifest = {
    schemaVersion: PLAN_SCHEMA,
    sourceScope: SOURCE_SCOPE,
    inputChecksum,
    planChecksum,
    effectiveAt,
    productionMutation: false,
    totalRows: rows.length,
    reviewedRows: reviewed.length,
    pendingRows: pending,
    statementCount: statements.length,
    requestId,
  };
  const header = [
    "-- PINO Notion Wave 1A reviewed DOB reconciliation plan",
    `-- input-checksum: ${inputChecksum}`,
    `-- plan-checksum: ${planChecksum}`,
    `-- reviewed-rows: ${reviewed.length}`,
    `-- pending-rows: ${pending}`,
    `-- statement-count: ${statements.length}`,
    "-- Generated only; this operator never executes D1.",
    "",
  ].join("\n");
  return { manifest, sql: `${header}${sqlBody}`, statements };
}

export function parseCsv(csv: string): CsvRow[] {
  const text = csv.replace(/^\uFEFF/, "");
  if (!text.trim()) return [];
  const matrix: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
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
  if (quoted) throw new Error("NOTION_WAVE1A_DOB_CSV_UNTERMINATED_QUOTE");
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
function q(value: string): string { return `'${value.replace(/'/g, "''")}'`; }
function checksum(value: string): string { return createHash("sha256").update(value).digest("hex"); }
function assert(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Error(`NOTION_WAVE1A_DOB_${code}`);
}
function assertUuid(value: string, code: string) {
  assert(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value), code);
}
function assertIsoInstant(value: string) {
  assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && !Number.isNaN(Date.parse(value)), "EFFECTIVE_AT_INVALID");
}
function deterministicUuid(namespace: string, sourceKey: string, effectiveAt: string): string {
  const millis = Date.parse(effectiveAt);
  const bytes = new Uint8Array(16);
  let timestamp = millis;
  for (let index = 5; index >= 0; index -= 1) {
    bytes[index] = timestamp % 256;
    timestamp = Math.floor(timestamp / 256);
  }
  const digest = createHash("sha256").update(`${namespace}|${sourceKey}`).digest();
  for (let index = 6; index < 16; index += 1) bytes[index] = digest[index - 6]!;
  bytes[6] = 0x70 | (bytes[6]! & 0x0f);
  bytes[8] = 0x80 | (bytes[8]! & 0x3f);
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function main() {
  const args = new Map<string, string>();
  for (let index = 2; index < process.argv.length; index += 2) args.set(process.argv[index]!, process.argv[index + 1]!);
  const reviewFile = args.get("--review-file");
  const outputDir = args.get("--output-dir");
  const effectiveAt = args.get("--effective-at");
  if (!reviewFile || !outputDir || !effectiveAt) throw new Error("Usage: --review-file <csv> --output-dir <dir> --effective-at <ISO instant>");
  const csv = await readFile(reviewFile, "utf8");
  const result = buildDobReconciliationPlan(csv, effectiveAt);
  await mkdir(outputDir, { recursive: true });
  await Promise.all([
    writeFile(join(outputDir, "dob-reconciliation-plan.json"), `${JSON.stringify(result.manifest, null, 2)}\n`),
    writeFile(join(outputDir, "dob-reconciliation.sql"), result.sql),
  ]);
  process.stdout.write(`${JSON.stringify(result.manifest, null, 2)}\n`);
}

const invoked = process.argv[1] ? resolve(process.argv[1]).replace(/\\/g, "/") : "";
const current = new URL(import.meta.url).pathname.replace(/^\/(?:[A-Za-z]:)/, (value) => value.slice(1));
if (invoked && invoked.toLowerCase() === current.toLowerCase()) await main();
