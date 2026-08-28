import { buildSyllabus26cImportPlan } from "./notion-syllabus-26c-import-plan";
import {
  classifySyllabus26c,
  loadExpectedSyllabus26c,
  preflightPayload,
  type Syllabus26cExpected,
  type Syllabus26cPreflightRow,
} from "./notion-syllabus-26c-prod-reconciliation";

const SOURCE_PATH = "docs/migrations/notion-syllabus-26c-source.json";
const SOURCE_SCOPE = "pino-syllabus-26c-2026-08-28";
const EXPECTED_COUNT = 36;
const AUDIT_ACTION = "catalog.syllabus_26c_identity_reconciled";
const ACTOR_SUBJECT = "github:vmtct/syllabus-26c-prod-reconciliation-v2";

function q(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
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

function exactFinalCte(expected: readonly Syllabus26cExpected[]): string {
  const values = expected.map((row) => `(${[
    q(row.mappingId), q(row.sourceScope), q(row.legacyId), q(row.syllabusId), q(row.pathProgramId),
    q(row.title), q(row.metadataJson), q(row.createdAt), row.sequence,
  ].join(",")})`).join(",\n    ");

  return `WITH expected_final(mapping_id,source_scope,legacy_id,syllabus_id,path_program_id,title,metadata_json,created_at,sequence) AS (\n  VALUES\n    ${values}\n),\nexact_rows AS (\n  SELECT e.syllabus_id\n  FROM expected_final e\n  JOIN legacy_id_mappings m ON m.id=e.mapping_id AND m.source_system='notion' AND m.source_scope=e.source_scope AND m.legacy_id=e.legacy_id AND m.entity_kind='syllabus' AND m.canonical_id=e.syllabus_id AND m.created_at=e.created_at AND m.created_by IS NULL AND m.metadata_json=e.metadata_json\n  JOIN syllabi s ON s.id=e.syllabus_id AND s.path_program_id=e.path_program_id AND s.title=e.title AND s.short_description IS NULL AND s.public_description IS NULL AND s.skill_summary IS NULL AND s.keywords IS NULL AND s.age_min_months IS NULL AND s.age_max_months IS NULL AND s.thumbnail_media_asset_id IS NULL AND s.cover_media_asset_id IS NULL AND s.specialty_module_id IS NULL AND s.publication_status='DRAFT' AND s.sort_order=e.sequence AND s.version=1 AND s.created_at=e.created_at AND s.updated_at=e.created_at\n  LEFT JOIN legacy_id_mappings x ON x.canonical_id=e.syllabus_id AND NOT (x.source_system='notion' AND x.source_scope=e.source_scope AND x.entity_kind='syllabus' AND x.legacy_id=e.legacy_id)\n  WHERE x.id IS NULL\n)\n`;
}

function exactFinalCondition(): string {
  return [
    `(SELECT COUNT(*) FROM legacy_id_mappings WHERE source_system='notion' AND source_scope=${q(SOURCE_SCOPE)})=${EXPECTED_COUNT}`,
    `(SELECT COUNT(*) FROM legacy_id_mappings WHERE source_system='notion' AND source_scope=${q(SOURCE_SCOPE)} AND entity_kind='syllabus')=${EXPECTED_COUNT}`,
    `(SELECT COUNT(*) FROM expected_final)=${EXPECTED_COUNT}`,
    `(SELECT COUNT(*) FROM exact_rows)=${EXPECTED_COUNT}`,
  ].join(" AND ");
}

function createCanonicalId(now = Date.now()): string {
  if (!Number.isSafeInteger(now) || now < 0 || now > 0xffffffffffff) {
    throw new RangeError("UUIDv7 timestamp must fit in 48 bits");
  }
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

export async function buildMutationStatements(
  occurredAt: string,
  coreSha: string,
  sourcePath = SOURCE_PATH,
): Promise<readonly string[]> {
  if (Number.isNaN(Date.parse(occurredAt))) throw new Error("SYLLABUS26C_OCCURRED_AT_INVALID");
  if (!/^[0-9a-f]{40}$/.test(coreSha)) throw new Error("SYLLABUS26C_CORE_SHA_INVALID");

  const expected = await loadExpectedSyllabus26c(sourcePath);
  const plan = await buildSyllabus26cImportPlan(sourcePath);
  if (expected.length !== EXPECTED_COUNT || plan.statements.length !== EXPECTED_COUNT * 2) {
    throw new Error("SYLLABUS26C_MUTATION_STATEMENT_COUNT_MISMATCH");
  }

  const first = expected[0]!;
  const firstNeedle = `VALUES(${q(first.syllabusId)},`;
  const firstGuarded = plan.statements[0]!.replace(
    firstNeedle,
    `VALUES(CASE WHEN (${preconditionSql(expected)}) THEN ${q(first.syllabusId)} ELSE NULL END,`,
  );
  if (firstGuarded === plan.statements[0]) throw new Error("SYLLABUS26C_FIRST_GUARD_NOT_APPLIED");

  const requestId = createCanonicalId();
  const auditId = createCanonicalId();
  const finalCte = exactFinalCte(expected);
  const finalGuard = exactFinalCondition();
  const audit = `${finalCte}INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(CASE WHEN (${finalGuard}) THEN ${q(auditId)} ELSE NULL END,${q(occurredAt)},${q(requestId)},'founder',NULL,${q(AUDIT_ACTION)},'migration_scope',NULL,'succeeded','production',json_object('sourceScope',${q(SOURCE_SCOPE)},'cycle','26C','syllabi',${EXPECTED_COUNT},'legacyMappings',${EXPECTED_COUNT},'identityOnly',1,'blockedPath','pianohouse','coreSha',${q(coreSha)},'actorSubject',${q(ACTOR_SUBJECT)}),1);`;

  return [firstGuarded, ...plan.statements.slice(1), audit];
}

export async function buildMutationSql(occurredAt: string, coreSha: string, sourcePath = SOURCE_PATH): Promise<string> {
  return (await buildMutationStatements(occurredAt, coreSha, sourcePath)).join("\n");
}

export async function mutationPayload(occurredAt: string, coreSha: string, sourcePath = SOURCE_PATH): Promise<{ sql: string }> {
  return { sql: await buildMutationSql(occurredAt, coreSha, sourcePath) };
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
  throw new Error("Unknown Syllabus 26C reconciliation v2 CLI mode");
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/ops/notion-syllabus-26c-prod-reconciliation-v2.ts")) {
  void runCli();
}
