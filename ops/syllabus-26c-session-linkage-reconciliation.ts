import { deterministicId } from "./notion-syllabus-26c-import-plan";
import { loadExpectedSyllabus26c, type Syllabus26cExpected } from "./notion-syllabus-26c-prod-reconciliation";

const SOURCE_PATH = "docs/migrations/notion-syllabus-26c-source.json";
const SOURCE_SCOPE = "pino-syllabus-26c-2026-08-28";
const EXPECTED_COUNT = 36;
const SEQUENCE_01_START = "2026-08-24";
const SEQUENCE_02_START = "2026-09-07";
const AUDIT_ACTION = "delivery.syllabus_26c_session_linkage_reconciled";
const ACTOR_SUBJECT = "github:vmtct/syllabus-26c-session-linkage";

export interface SyllabusDeliveryWindowExpected extends Syllabus26cExpected {
  windowId: string;
  startsOnLocalDate: string;
  endsBeforeLocalDate: string;
  provenanceJson: string;
}

export interface SyllabusDeliveryWindowPreflightRow {
  path_code: string;
  sequence: number;
  window_id: string;
  syllabus_id: string;
  path_program_id: string;
  starts_on_local_date: string;
  ends_before_local_date: string;
  provenance_json: string;
  syllabus_exact: number;
  alternate_overlap_count: number;
  actual_window_id: string | null;
  actual_path_program_id: string | null;
  actual_syllabus_id: string | null;
  actual_starts_on_local_date: string | null;
  actual_ends_before_local_date: string | null;
  actual_provenance_json: string | null;
  actual_status: string | null;
  actual_version: number | null;
  actual_created_at: string | null;
  actual_updated_at: string | null;
  scheduled_total: number;
  scheduled_missing: number;
  scheduled_exact: number;
  scheduled_mismatch: number;
}

export type SyllabusSessionLinkageState = "READY" | "ALREADY_APPLIED" | "BLOCKED";

function addDays(localDate: string, days: number): string {
  const date = new Date(`${localDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function q(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}
export async function loadExpectedSyllabusDeliveryWindows(sourcePath = SOURCE_PATH): Promise<readonly SyllabusDeliveryWindowExpected[]> {
  const syllabi = await loadExpectedSyllabus26c(sourcePath);
  if (syllabi.length !== EXPECTED_COUNT) throw new Error("SYLLABUS26C_LINKAGE_EXPECTED_COUNT_MISMATCH");
  return syllabi.map((row) => {
    const start = row.sequence === 1
      ? SEQUENCE_01_START
      : addDays(SEQUENCE_02_START, (row.sequence - 2) * 7);
    const end = addDays(start, 7);
    const windowId = deterministicId("syllabus-delivery-window", `${SOURCE_SCOPE}|${row.pathCode}|${row.sequence}`);
    const provenanceJson = JSON.stringify({
      source: "syllabus-26c-reviewed-reconciliation/v1",
      sourceScope: SOURCE_SCOPE,
      cycle: "26C",
      sequence: row.sequence,
      pathCode: row.pathCode,
      syllabusId: row.syllabusId,
    });
    return {
      ...row,
      windowId,
      startsOnLocalDate: start,
      endsBeforeLocalDate: end,
      provenanceJson,
    };
  });
}

function expectedValues(expected: readonly SyllabusDeliveryWindowExpected[]): string {
  return expected.map((row) => `(${[
    q(row.pathCode), row.sequence, q(row.windowId), q(row.syllabusId), q(row.pathProgramId),
    q(row.startsOnLocalDate), q(row.endsBeforeLocalDate), q(row.provenanceJson),
  ].join(",")})`).join(",\n    ");
}
export function buildSessionLinkagePreflightSql(expected: readonly SyllabusDeliveryWindowExpected[]): string {
  if (expected.length !== EXPECTED_COUNT) throw new Error("SYLLABUS26C_LINKAGE_EXPECTED_COUNT_MISMATCH");
  return `WITH expected(path_code,sequence,window_id,syllabus_id,path_program_id,starts_on_local_date,ends_before_local_date,provenance_json) AS (
  VALUES
    ${expectedValues(expected)}
)
SELECT
  e.*,
  (SELECT COUNT(*) FROM syllabi sy WHERE sy.id=e.syllabus_id AND sy.path_program_id=e.path_program_id) AS syllabus_exact,
  (SELECT COUNT(*) FROM syllabus_delivery_windows x
    WHERE x.status='ACTIVE' AND x.path_program_id=e.path_program_id AND x.id<>e.window_id
      AND e.starts_on_local_date<x.ends_before_local_date AND x.starts_on_local_date<e.ends_before_local_date) AS alternate_overlap_count,
  w.id AS actual_window_id,
  w.path_program_id AS actual_path_program_id,
  w.syllabus_id AS actual_syllabus_id,
  w.starts_on_local_date AS actual_starts_on_local_date,
  w.ends_before_local_date AS actual_ends_before_local_date,
  w.provenance_json AS actual_provenance_json,
  w.status AS actual_status,
  w.version AS actual_version,
  w.created_at AS actual_created_at,
  w.updated_at AS actual_updated_at,
  (SELECT COUNT(*) FROM sessions s WHERE s.status='SCHEDULED' AND s.path_program_id=e.path_program_id AND s.local_date>=e.starts_on_local_date AND s.local_date<e.ends_before_local_date) AS scheduled_total,
  (SELECT COUNT(*) FROM sessions s WHERE s.status='SCHEDULED' AND s.path_program_id=e.path_program_id AND s.local_date>=e.starts_on_local_date AND s.local_date<e.ends_before_local_date AND s.primary_syllabus_id IS NULL) AS scheduled_missing,
  (SELECT COUNT(*) FROM sessions s WHERE s.status='SCHEDULED' AND s.path_program_id=e.path_program_id AND s.local_date>=e.starts_on_local_date AND s.local_date<e.ends_before_local_date AND s.primary_syllabus_id=e.syllabus_id) AS scheduled_exact,
  (SELECT COUNT(*) FROM sessions s WHERE s.status='SCHEDULED' AND s.path_program_id=e.path_program_id AND s.local_date>=e.starts_on_local_date AND s.local_date<e.ends_before_local_date AND s.primary_syllabus_id IS NOT NULL AND s.primary_syllabus_id<>e.syllabus_id) AS scheduled_mismatch
FROM expected e
LEFT JOIN syllabus_delivery_windows w ON w.id=e.window_id
ORDER BY e.path_code,e.sequence;`;
}
function exactWindow(row: SyllabusDeliveryWindowPreflightRow): boolean {
  return row.actual_window_id === row.window_id
    && row.actual_path_program_id === row.path_program_id
    && row.actual_syllabus_id === row.syllabus_id
    && row.actual_starts_on_local_date === row.starts_on_local_date
    && row.actual_ends_before_local_date === row.ends_before_local_date
    && row.actual_provenance_json === row.provenance_json
    && row.actual_status === "ACTIVE"
    && row.actual_version === 1
    && row.actual_created_at !== null
    && row.actual_updated_at === row.actual_created_at;
}

export function classifySessionLinkage(rows: readonly SyllabusDeliveryWindowPreflightRow[]): SyllabusSessionLinkageState {
  if (rows.length !== EXPECTED_COUNT) return "BLOCKED";
  if (rows.some((row) => row.syllabus_exact !== 1 || row.alternate_overlap_count !== 0 || row.scheduled_mismatch !== 0)) return "BLOCKED";

  const ready = rows.every((row) => row.actual_window_id === null
    && row.scheduled_missing === row.scheduled_total
    && row.scheduled_exact === 0);
  if (ready) return "READY";

  const applied = rows.every((row) => exactWindow(row)
    && row.scheduled_missing === 0
    && row.scheduled_exact === row.scheduled_total);
  return applied ? "ALREADY_APPLIED" : "BLOCKED";
}

export async function sessionLinkagePreflightPayload(sourcePath = SOURCE_PATH): Promise<{ sql: string }> {
  return { sql: buildSessionLinkagePreflightSql(await loadExpectedSyllabusDeliveryWindows(sourcePath)) };
}
function expectedCte(expected: readonly SyllabusDeliveryWindowExpected[]): string {
  return `WITH expected(path_code,sequence,window_id,syllabus_id,path_program_id,starts_on_local_date,ends_before_local_date,provenance_json) AS (
  VALUES
    ${expectedValues(expected)}
)`;
}

function readyCondition(): string {
  return [
    `(SELECT COUNT(*) FROM expected)=${EXPECTED_COUNT}`,
    `NOT EXISTS(SELECT 1 FROM expected e LEFT JOIN syllabi sy ON sy.id=e.syllabus_id AND sy.path_program_id=e.path_program_id WHERE sy.id IS NULL)`,
    `NOT EXISTS(SELECT 1 FROM expected e JOIN syllabus_delivery_windows w ON w.id=e.window_id)`,
    `NOT EXISTS(SELECT 1 FROM expected e JOIN syllabus_delivery_windows w ON w.status='ACTIVE' AND w.path_program_id=e.path_program_id AND e.starts_on_local_date<w.ends_before_local_date AND w.starts_on_local_date<e.ends_before_local_date)`,
    `NOT EXISTS(SELECT 1 FROM sessions s JOIN expected e ON e.path_program_id=s.path_program_id AND s.local_date>=e.starts_on_local_date AND s.local_date<e.ends_before_local_date WHERE s.status='SCHEDULED' AND s.primary_syllabus_id IS NOT NULL)`,
  ].join(" AND ");
}

function exactAppliedCondition(): string {
  return [
    `(SELECT COUNT(*) FROM expected)=${EXPECTED_COUNT}`,
    `(SELECT COUNT(*) FROM expected e JOIN syllabus_delivery_windows w ON w.id=e.window_id AND w.path_program_id=e.path_program_id AND w.syllabus_id=e.syllabus_id AND w.starts_on_local_date=e.starts_on_local_date AND w.ends_before_local_date=e.ends_before_local_date AND w.provenance_json=e.provenance_json AND w.status='ACTIVE' AND w.version=1 AND w.updated_at=w.created_at)=${EXPECTED_COUNT}`,
    `NOT EXISTS(SELECT 1 FROM expected e JOIN syllabus_delivery_windows x ON x.status='ACTIVE' AND x.path_program_id=e.path_program_id AND x.id<>e.window_id AND e.starts_on_local_date<x.ends_before_local_date AND x.starts_on_local_date<e.ends_before_local_date)`,
    `NOT EXISTS(SELECT 1 FROM sessions s JOIN expected e ON e.path_program_id=s.path_program_id AND s.local_date>=e.starts_on_local_date AND s.local_date<e.ends_before_local_date WHERE s.status='SCHEDULED' AND s.primary_syllabus_id IS NOT e.syllabus_id)`,
  ].join(" AND ");
}
export async function buildSessionLinkageMutationStatements(
  occurredAt: string,
  coreSha: string,
  sourcePath = SOURCE_PATH,
): Promise<readonly string[]> {
  if (Number.isNaN(Date.parse(occurredAt))) throw new Error("SYLLABUS26C_LINKAGE_OCCURRED_AT_INVALID");
  if (!/^[0-9a-f]{40}$/.test(coreSha)) throw new Error("SYLLABUS26C_LINKAGE_CORE_SHA_INVALID");
  const expected = await loadExpectedSyllabusDeliveryWindows(sourcePath);
  const cte = expectedCte(expected);
  const first = expected[0]!;
  const firstInsert = `${cte}
INSERT INTO syllabus_delivery_windows(id,path_program_id,syllabus_id,starts_on_local_date,ends_before_local_date,provenance_json,status,version,created_at,updated_at)
SELECT CASE WHEN (${readyCondition()}) THEN window_id ELSE NULL END,path_program_id,syllabus_id,starts_on_local_date,ends_before_local_date,provenance_json,'ACTIVE',1,${q(occurredAt)},${q(occurredAt)}
FROM expected WHERE window_id=${q(first.windowId)};`;

  const inserts = expected.slice(1).map((row) =>
    `INSERT INTO syllabus_delivery_windows(id,path_program_id,syllabus_id,starts_on_local_date,ends_before_local_date,provenance_json,status,version,created_at,updated_at) VALUES(${q(row.windowId)},${q(row.pathProgramId)},${q(row.syllabusId)},${q(row.startsOnLocalDate)},${q(row.endsBeforeLocalDate)},${q(row.provenanceJson)},'ACTIVE',1,${q(occurredAt)},${q(occurredAt)});`,
  );

  const backfill = `${cte}
UPDATE sessions
SET primary_syllabus_id=(SELECT e.syllabus_id FROM expected e WHERE e.path_program_id=sessions.path_program_id AND sessions.local_date>=e.starts_on_local_date AND sessions.local_date<e.ends_before_local_date),
    version=version+1,
    updated_at=${q(occurredAt)}
WHERE status='SCHEDULED' AND primary_syllabus_id IS NULL
  AND EXISTS(SELECT 1 FROM expected e WHERE e.path_program_id=sessions.path_program_id AND sessions.local_date>=e.starts_on_local_date AND sessions.local_date<e.ends_before_local_date);`;

  const requestId = deterministicId("request", `${SOURCE_SCOPE}|session-linkage|${coreSha}`);
  const auditId = deterministicId("audit", `${SOURCE_SCOPE}|session-linkage|${coreSha}`);
  const audit = `${cte}
INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
VALUES(CASE WHEN (${exactAppliedCondition()}) THEN ${q(auditId)} ELSE NULL END,${q(occurredAt)},${q(requestId)},'founder',NULL,${q(AUDIT_ACTION)},'syllabus_delivery_scope',NULL,'succeeded','production',json_object('sourceScope',${q(SOURCE_SCOPE)},'cycle','26C','windows',${EXPECTED_COUNT},'blockedPath','pianohouse','coreSha',${q(coreSha)},'actorSubject',${q(ACTOR_SUBJECT)}),1);`;

  return [firstInsert, ...inserts, backfill, audit];
}

export async function buildSessionLinkageMutationSql(occurredAt: string, coreSha: string, sourcePath = SOURCE_PATH): Promise<string> {
  return (await buildSessionLinkageMutationStatements(occurredAt, coreSha, sourcePath)).join("\n");
}

function envJson<T>(name: string): T {
  const raw = process.env[name];
  if (!raw) throw new Error(`${name} is required`);
  return JSON.parse(raw) as T;
}

async function runCli(): Promise<void> {
  const mode = process.argv[2];
  if (mode === "--emit-preflight-payload") {
    process.stdout.write(JSON.stringify(await sessionLinkagePreflightPayload()));
    return;
  }
  if (mode === "--classify") {
    process.stdout.write(classifySessionLinkage(envJson<SyllabusDeliveryWindowPreflightRow[]>("SYLLABUS26C_LINKAGE_ROWS_JSON")));
    return;
  }
  if (mode === "--emit-mutation-payload") {
    const occurredAt = process.env.SYLLABUS26C_LINKAGE_OCCURRED_AT ?? "";
    const coreSha = process.env.SYLLABUS26C_LINKAGE_CORE_SHA ?? "";
    process.stdout.write(JSON.stringify({ sql: await buildSessionLinkageMutationSql(occurredAt, coreSha) }));
    return;
  }
  throw new Error("Unknown Syllabus 26C Session linkage CLI mode");
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/ops/syllabus-26c-session-linkage-reconciliation.ts")) {
  void runCli();
}
