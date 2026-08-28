import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { buildSyllabus26cImportPlan, deterministicId } from "./notion-syllabus-26c-import-plan";

const SOURCE_PATH = "docs/migrations/notion-syllabus-26c-source.json";
const SOURCE_SCOPE = "pino-syllabus-26c-2026-08-28";
const CUTOVER_AT = "2026-08-28T00:00:00.000Z";
const EXPECTED_COUNT = 36;
const AUDIT_ACTION = "catalog.syllabus_26c_identity_reconciled";
const ACTOR_SUBJECT = "github:vmtct/syllabus-26c-prod-reconciliation";

interface SourceRow {
  pathCode: string;
  sequence: number;
  sourcePageId: string;
  title: string;
}
interface SourceSnapshot {
  sourceDataSource: string;
  sourceScope: string;
  cycle: string;
  pathMappings: Record<string, { corePathProgramId: string; status: string }>;
  weekSourcePageIds: Record<string, string>;
  rows: SourceRow[];
}

export interface Syllabus26cExpected {
  pathCode: string;
  sequence: number;
  legacyId: string;
  syllabusId: string;
  mappingId: string;
  sourceScope: string;
  pathProgramId: string;
  title: string;
  metadataJson: string;
  createdAt: string;
}

export interface Syllabus26cPreflightRow {
  path_code: string;
  sequence: number;
  legacy_id: string;
  syllabus_id: string;
  mapping_id: string;
  source_scope: string;
  path_program_id: string;
  title: string;
  metadata_json: string;
  created_at: string;
  path_program_exists: number;
  scope_all_mapping_count: number;
  scope_syllabus_mapping_count: number;
  other_mapping_count: number;
  actual_mapping_id: string | null;
  actual_mapping_canonical_id: string | null;
  actual_mapping_created_at: string | null;
  actual_mapping_created_by: string | null;
  actual_mapping_metadata_json: string | null;
  actual_syllabus_id: string | null;
  actual_path_program_id: string | null;
  actual_title: string | null;
  actual_short_description: string | null;
  actual_public_description: string | null;
  actual_skill_summary: string | null;
  actual_keywords: string | null;
  actual_age_min_months: number | null;
  actual_age_max_months: number | null;
  actual_thumbnail_media_asset_id: string | null;
  actual_cover_media_asset_id: string | null;
  actual_specialty_module_id: string | null;
  actual_publication_status: string | null;
  actual_sort_order: number | null;
  actual_version: number | null;
  actual_created_at: string | null;
  actual_updated_at: string | null;
}

export type Syllabus26cReconciliationState = "READY" | "ALREADY_APPLIED" | "BLOCKED";

export async function loadExpectedSyllabus26c(sourcePath = SOURCE_PATH): Promise<readonly Syllabus26cExpected[]> {
  // This call is deliberate: it reuses all source validation owned by the reviewed
  // deterministic planner before this production operator derives any fingerprint.
  const plan = await buildSyllabus26cImportPlan(sourcePath);
  if (plan.manifest.sourceScope !== SOURCE_SCOPE || plan.manifest.expectedSyllabi !== EXPECTED_COUNT
    || plan.manifest.expectedMappings !== EXPECTED_COUNT || plan.manifest.blockedPaths.join("|") !== "pianohouse") {
    throw new Error("SYLLABUS26C_REVIEWED_PLAN_MISMATCH");
  }

  const source = JSON.parse(await readFile(resolve(sourcePath), "utf8")) as SourceSnapshot;
  if (source.sourceScope !== SOURCE_SCOPE || source.rows.length !== EXPECTED_COUNT) {
    throw new Error("SYLLABUS26C_SOURCE_SCOPE_MISMATCH");
  }

  const rows = [...source.rows].sort((a, b) => a.pathCode.localeCompare(b.pathCode) || a.sequence - b.sequence);
  return rows.map((row) => {
    const pathMapping = source.pathMappings[row.pathCode];
    const sourceWeekPageId = source.weekSourcePageIds[String(row.sequence)];
    if (!pathMapping || pathMapping.status !== "ELIGIBLE" || !sourceWeekPageId) {
      throw new Error(`SYLLABUS26C_ROW_NOT_ELIGIBLE:${row.sourcePageId}`);
    }
    const syllabusId = deterministicId("syllabus", `${source.sourceScope}|${row.sourcePageId}`);
    const mappingId = deterministicId("legacy-mapping", `${source.sourceScope}|${row.sourcePageId}`);
    const metadataJson = JSON.stringify({
      migration: "notion-syllabus-26c-d1-import-plan/v1",
      sourceDataSource: source.sourceDataSource,
      cycle: source.cycle,
      sequence: row.sequence,
      sourceWeekPageId,
      pathCode: row.pathCode,
      identityOnly: true,
    });
    return {
      pathCode: row.pathCode,
      sequence: row.sequence,
      legacyId: row.sourcePageId,
      syllabusId,
      mappingId,
      sourceScope: source.sourceScope,
      pathProgramId: pathMapping.corePathProgramId,
      title: row.title,
      metadataJson,
      createdAt: CUTOVER_AT,
    };
  });
}

function q(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

export function buildPreflightSql(expected: readonly Syllabus26cExpected[]): string {
  assertExpected(expected);
  const values = expected.map((row) => `(${[
    q(row.pathCode), row.sequence, q(row.legacyId), q(row.syllabusId), q(row.mappingId), q(row.sourceScope),
    q(row.pathProgramId), q(row.title), q(row.metadataJson), q(row.createdAt),
  ].join(",")})`).join(",\n    ");

  return `WITH expected(path_code,sequence,legacy_id,syllabus_id,mapping_id,source_scope,path_program_id,title,metadata_json,created_at) AS (\n  VALUES\n    ${values}\n)\nSELECT\n  e.*,
  (SELECT COUNT(*) FROM path_programs p WHERE p.id=e.path_program_id) AS path_program_exists,
  (SELECT COUNT(*) FROM legacy_id_mappings lm0 WHERE lm0.source_system='notion' AND lm0.source_scope=e.source_scope) AS scope_all_mapping_count,
  (SELECT COUNT(*) FROM legacy_id_mappings lm1 WHERE lm1.source_system='notion' AND lm1.source_scope=e.source_scope AND lm1.entity_kind='syllabus') AS scope_syllabus_mapping_count,
  (SELECT COUNT(*) FROM legacy_id_mappings lmx WHERE lmx.canonical_id=e.syllabus_id AND NOT (lmx.source_system='notion' AND lmx.source_scope=e.source_scope AND lmx.entity_kind='syllabus' AND lmx.legacy_id=e.legacy_id)) AS other_mapping_count,
  m.id AS actual_mapping_id,
  m.canonical_id AS actual_mapping_canonical_id,
  m.created_at AS actual_mapping_created_at,
  m.created_by AS actual_mapping_created_by,
  m.metadata_json AS actual_mapping_metadata_json,
  s.id AS actual_syllabus_id,
  s.path_program_id AS actual_path_program_id,
  s.title AS actual_title,
  s.short_description AS actual_short_description,
  s.public_description AS actual_public_description,
  s.skill_summary AS actual_skill_summary,
  s.keywords AS actual_keywords,
  s.age_min_months AS actual_age_min_months,
  s.age_max_months AS actual_age_max_months,
  s.thumbnail_media_asset_id AS actual_thumbnail_media_asset_id,
  s.cover_media_asset_id AS actual_cover_media_asset_id,
  s.specialty_module_id AS actual_specialty_module_id,
  s.publication_status AS actual_publication_status,
  s.sort_order AS actual_sort_order,
  s.version AS actual_version,
  s.created_at AS actual_created_at,
  s.updated_at AS actual_updated_at
FROM expected e
LEFT JOIN legacy_id_mappings m ON m.source_system='notion' AND m.source_scope=e.source_scope AND m.entity_kind='syllabus' AND m.legacy_id=e.legacy_id
LEFT JOIN syllabi s ON s.id=e.syllabus_id
ORDER BY e.path_code,e.sequence,e.legacy_id;`;
}

export async function preflightPayload(sourcePath = SOURCE_PATH): Promise<{ sql: string }> {
  return { sql: buildPreflightSql(await loadExpectedSyllabus26c(sourcePath)) };
}

function hasNoActualState(row: Syllabus26cPreflightRow): boolean {
  return row.actual_mapping_id === null
    && row.actual_mapping_canonical_id === null
    && row.actual_mapping_created_at === null
    && row.actual_mapping_created_by === null
    && row.actual_mapping_metadata_json === null
    && row.actual_syllabus_id === null
    && row.actual_path_program_id === null
    && row.actual_title === null
    && row.actual_short_description === null
    && row.actual_public_description === null
    && row.actual_skill_summary === null
    && row.actual_keywords === null
    && row.actual_age_min_months === null
    && row.actual_age_max_months === null
    && row.actual_thumbnail_media_asset_id === null
    && row.actual_cover_media_asset_id === null
    && row.actual_specialty_module_id === null
    && row.actual_publication_status === null
    && row.actual_sort_order === null
    && row.actual_version === null
    && row.actual_created_at === null
    && row.actual_updated_at === null;
}

function isExactAppliedRow(row: Syllabus26cPreflightRow): boolean {
  return row.path_program_exists === 1
    && row.other_mapping_count === 0
    && row.actual_mapping_id === row.mapping_id
    && row.actual_mapping_canonical_id === row.syllabus_id
    && row.actual_mapping_created_at === row.created_at
    && row.actual_mapping_created_by === null
    && row.actual_mapping_metadata_json === row.metadata_json
    && row.actual_syllabus_id === row.syllabus_id
    && row.actual_path_program_id === row.path_program_id
    && row.actual_title === row.title
    && row.actual_short_description === null
    && row.actual_public_description === null
    && row.actual_skill_summary === null
    && row.actual_keywords === null
    && row.actual_age_min_months === null
    && row.actual_age_max_months === null
    && row.actual_thumbnail_media_asset_id === null
    && row.actual_cover_media_asset_id === null
    && row.actual_specialty_module_id === null
    && row.actual_publication_status === "DRAFT"
    && row.actual_sort_order === row.sequence
    && row.actual_version === 1
    && row.actual_created_at === row.created_at
    && row.actual_updated_at === row.created_at;
}

export function classifySyllabus26c(rows: readonly Syllabus26cPreflightRow[]): Syllabus26cReconciliationState {
  if (rows.length !== EXPECTED_COUNT) return "BLOCKED";
  const keys = new Set(rows.map((row) => `${row.path_code}|${row.sequence}|${row.legacy_id}`));
  if (keys.size !== EXPECTED_COUNT || rows.some((row) => row.path_program_exists !== 1 || row.other_mapping_count !== 0)) return "BLOCKED";

  const scopeAll = new Set(rows.map((row) => row.scope_all_mapping_count));
  const scopeSyllabus = new Set(rows.map((row) => row.scope_syllabus_mapping_count));
  if (scopeAll.size !== 1 || scopeSyllabus.size !== 1) return "BLOCKED";
  const [scopeAllCount] = scopeAll;
  const [scopeSyllabusCount] = scopeSyllabus;

  if (scopeAllCount === 0 && scopeSyllabusCount === 0 && rows.every(hasNoActualState)) return "READY";
  if (scopeAllCount === EXPECTED_COUNT && scopeSyllabusCount === EXPECTED_COUNT && rows.every(isExactAppliedRow)) return "ALREADY_APPLIED";
  return "BLOCKED";
}

function preconditionSql(expected: readonly Syllabus26cExpected[]): string {
  const syllabusIds = expected.map((row) => q(row.syllabusId)).join(",");
  const mappingIds = expected.map((row) => q(row.mappingId)).join(",");
  const pathIds = [...new Set(expected.map((row) => row.pathProgramId))].map(q).join(",");
  return [
    `(SELECT COUNT(*) FROM legacy_id_mappings WHERE source_system='notion' AND source_scope=${q(SOURCE_SCOPE)})=0`,
    `NOT EXISTS(SELECT 1 FROM legacy_id_mappings WHERE id IN (${mappingIds}))`,
    `NOT EXISTS(SELECT 1 FROM legacy_id_mappings WHERE canonical_id IN (${syllabusIds}))`,
    `NOT EXISTS(SELECT 1 FROM syllabi WHERE id IN (${syllabusIds}))`,
    `(SELECT COUNT(*) FROM path_programs WHERE id IN (${pathIds}))=3`,
  ].join(" AND ");
}

function exactFinalCondition(expected: readonly Syllabus26cExpected[]): string {
  const base = [
    `(SELECT COUNT(*) FROM legacy_id_mappings WHERE source_system='notion' AND source_scope=${q(SOURCE_SCOPE)})=${EXPECTED_COUNT}`,
    `(SELECT COUNT(*) FROM legacy_id_mappings WHERE source_system='notion' AND source_scope=${q(SOURCE_SCOPE)} AND entity_kind='syllabus')=${EXPECTED_COUNT}`,
  ];
  for (const row of expected) {
    base.push(`EXISTS(SELECT 1 FROM legacy_id_mappings m WHERE m.id=${q(row.mappingId)} AND m.source_system='notion' AND m.source_scope=${q(row.sourceScope)} AND m.legacy_id=${q(row.legacyId)} AND m.entity_kind='syllabus' AND m.canonical_id=${q(row.syllabusId)} AND m.created_at=${q(row.createdAt)} AND m.created_by IS NULL AND m.metadata_json=${q(row.metadataJson)})`);
    base.push(`NOT EXISTS(SELECT 1 FROM legacy_id_mappings x WHERE x.canonical_id=${q(row.syllabusId)} AND NOT (x.source_system='notion' AND x.source_scope=${q(row.sourceScope)} AND x.entity_kind='syllabus' AND x.legacy_id=${q(row.legacyId)}))`);
    base.push(`EXISTS(SELECT 1 FROM syllabi s WHERE s.id=${q(row.syllabusId)} AND s.path_program_id=${q(row.pathProgramId)} AND s.title=${q(row.title)} AND s.short_description IS NULL AND s.public_description IS NULL AND s.skill_summary IS NULL AND s.keywords IS NULL AND s.age_min_months IS NULL AND s.age_max_months IS NULL AND s.thumbnail_media_asset_id IS NULL AND s.cover_media_asset_id IS NULL AND s.specialty_module_id IS NULL AND s.publication_status='DRAFT' AND s.sort_order=${row.sequence} AND s.version=1 AND s.created_at=${q(row.createdAt)} AND s.updated_at=${q(row.createdAt)})`);
  }
  return base.join(" AND ");
}

function createCanonicalId(now = Date.now()): string {
  if (!Number.isSafeInteger(now) || now < 0 || now > 0xffffffffffff) throw new RangeError("UUIDv7 timestamp must fit in 48 bits");
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let timestamp = now;
  for (let index = 5; index >= 0; index -= 1) {
    bytes[index] = timestamp % 256;
    timestamp = Math.floor(timestamp / 256);
  }
  bytes[6] = 0x70 | (bytes[6]! & 0x0f);
  bytes[8] = 0x80 | (bytes[8]! & 0x3f);
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function buildMutationSql(occurredAt: string, coreSha: string, sourcePath = SOURCE_PATH): Promise<string> {
  if (Number.isNaN(Date.parse(occurredAt))) throw new Error("SYLLABUS26C_OCCURRED_AT_INVALID");
  if (!/^[0-9a-f]{40}$/.test(coreSha)) throw new Error("SYLLABUS26C_CORE_SHA_INVALID");
  const expected = await loadExpectedSyllabus26c(sourcePath);
  const plan = await buildSyllabus26cImportPlan(sourcePath);
  assertExpected(expected);
  if (plan.statements.length !== EXPECTED_COUNT * 2) throw new Error("SYLLABUS26C_MUTATION_STATEMENT_COUNT_MISMATCH");

  const first = expected[0]!;
  const firstNeedle = `VALUES(${q(first.syllabusId)},`;
  const firstGuarded = plan.statements[0]!.replace(firstNeedle, `VALUES(CASE WHEN (${preconditionSql(expected)}) THEN ${q(first.syllabusId)} ELSE NULL END,`);
  if (firstGuarded === plan.statements[0]) throw new Error("SYLLABUS26C_FIRST_GUARD_NOT_APPLIED");

  const requestId = createCanonicalId();
  const auditId = createCanonicalId();
  const finalGuard = exactFinalCondition(expected);
  const audit = `INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(CASE WHEN (${finalGuard}) THEN ${q(auditId)} ELSE NULL END,${q(occurredAt)},${q(requestId)},'founder',NULL,${q(AUDIT_ACTION)},'migration_scope',NULL,'succeeded','production',json_object('sourceScope',${q(SOURCE_SCOPE)},'cycle','26C','syllabi',${EXPECTED_COUNT},'legacyMappings',${EXPECTED_COUNT},'identityOnly',1,'blockedPath','pianohouse','coreSha',${q(coreSha)},'actorSubject',${q(ACTOR_SUBJECT)}),1);`;
  return [firstGuarded, ...plan.statements.slice(1), audit].join("\n");
}

export async function mutationPayload(occurredAt: string, coreSha: string, sourcePath = SOURCE_PATH): Promise<{ sql: string }> {
  return { sql: await buildMutationSql(occurredAt, coreSha, sourcePath) };
}

function assertExpected(expected: readonly Syllabus26cExpected[]): void {
  if (expected.length !== EXPECTED_COUNT) throw new Error("SYLLABUS26C_EXPECTED_COUNT_MISMATCH");
  if (new Set(expected.map((row) => row.legacyId)).size !== EXPECTED_COUNT
    || new Set(expected.map((row) => row.syllabusId)).size !== EXPECTED_COUNT
    || new Set(expected.map((row) => row.mappingId)).size !== EXPECTED_COUNT) {
    throw new Error("SYLLABUS26C_EXPECTED_ID_DUPLICATE");
  }
}

function envJson<T>(name: string): T {
  const raw = process.env[name];
  if (!raw) throw new Error(`${name} is required`);
  return JSON.parse(raw) as T;
}

async function runCli(): Promise<void> {
  const mode = process.argv[2];
  if (mode === "--emit-preflight-payload") {
    process.stdout.write(JSON.stringify(await preflightPayload()));
    return;
  }
  if (mode === "--classify") {
    process.stdout.write(classifySyllabus26c(envJson<Syllabus26cPreflightRow[]>("SYLLABUS26C_ROWS_JSON")));
    return;
  }
  if (mode === "--emit-mutation-payload") {
    const occurredAt = process.env.SYLLABUS26C_OCCURRED_AT ?? "";
    const coreSha = process.env.SYLLABUS26C_CORE_SHA ?? "";
    process.stdout.write(JSON.stringify(await mutationPayload(occurredAt, coreSha)));
    return;
  }
  throw new Error("Unknown Syllabus 26C reconciliation CLI mode");
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/ops/notion-syllabus-26c-prod-reconciliation.ts")) void runCli();
