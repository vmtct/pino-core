import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const SOURCE_SCHEMA = "notion-syllabus-26c-source/v1";
const PLAN_SCHEMA = "notion-syllabus-26c-d1-import-plan/v1";
const CUTOVER_AT = "2026-08-28T00:00:00.000Z";
const ELIGIBLE_PATHS = ["artchitect", "little-piner-art", "little-piner-piano"] as const;
type EligiblePathCode = (typeof ELIGIBLE_PATHS)[number];

interface PathMapping {
  sourcePathPageId: string;
  corePathProgramId: string;
  status: "ELIGIBLE" | "BLOCKED";
  reason?: string;
}
interface SourceRow {
  pathCode: string;
  sequence: number;
  sourcePageId: string;
  title: string;
}
interface SourceSnapshot {
  schemaVersion: string;
  sourceSystem: string;
  sourceDataSource: string;
  sourceScope: string;
  cycle: string;
  asOfLocalDate: string;
  productionMutation: boolean;
  sequenceAuthority: string;
  calendarWarning: string;
  pathMappings: Record<string, PathMapping>;
  weekSourcePageIds: Record<string, string>;
  rows: SourceRow[];
}
export interface SyllabusImportPlan {
  manifest: {
    schemaVersion: string;
    sourceScope: string;
    sourceChecksum: string;
    planChecksum: string;
    cycle: string;
    productionMutation: false;
    expectedSyllabi: number;
    expectedMappings: number;
    eligiblePaths: readonly EligiblePathCode[];
    blockedPaths: readonly string[];
    identityOnly: true;
  };
  statements: readonly string[];
  sql: string;
}

export async function buildSyllabus26cImportPlan(sourcePath: string): Promise<SyllabusImportPlan> {
  const raw = await readFile(resolve(sourcePath), "utf8");
  const source = JSON.parse(raw) as SourceSnapshot;
  validateSource(source);
  const sourceChecksum = checksum(raw);
  const statements: string[] = [];

  for (const row of [...source.rows].sort((a, b) => a.pathCode.localeCompare(b.pathCode) || a.sequence - b.sequence)) {
    const pathCode = row.pathCode as EligiblePathCode;
    const pathProgramId = source.pathMappings[pathCode]!.corePathProgramId;
    const sourceWeekPageId = source.weekSourcePageIds[String(row.sequence)]!;
    const syllabusId = deterministicId("syllabus", `${source.sourceScope}|${row.sourcePageId}`);
    const mappingId = deterministicId("legacy-mapping", `${source.sourceScope}|${row.sourcePageId}`);
    const metadata = JSON.stringify({
      migration: PLAN_SCHEMA,
      sourceDataSource: source.sourceDataSource,
      cycle: source.cycle,
      sequence: row.sequence,
      sourceWeekPageId,
      pathCode,
      identityOnly: true,
    });
    statements.push(
      `INSERT INTO syllabi(id,path_program_id,title,short_description,public_description,skill_summary,keywords,age_min_months,age_max_months,thumbnail_media_asset_id,cover_media_asset_id,specialty_module_id,piano_repertoire_item_id,publication_status,sort_order,version,created_at,updated_at) VALUES(${q(syllabusId)},${q(pathProgramId)},${q(row.title)},NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'DRAFT',${row.sequence},1,${q(CUTOVER_AT)},${q(CUTOVER_AT)});`,
    );
    statements.push(
      `INSERT INTO legacy_id_mappings(id,source_system,source_scope,legacy_id,entity_kind,canonical_id,created_at,created_by,metadata_json) VALUES(${q(mappingId)},'notion',${q(source.sourceScope)},${q(row.sourcePageId)},'syllabus',${q(syllabusId)},${q(CUTOVER_AT)},NULL,${q(metadata)});`,
    );
  }

  const sqlBody = `${statements.join("\n")}\n`;
  const planChecksum = checksum(sqlBody);
  const blockedPaths = Object.entries(source.pathMappings)
    .filter(([, mapping]) => mapping.status === "BLOCKED")
    .map(([code]) => code)
    .sort();
  const manifest = {
    schemaVersion: PLAN_SCHEMA,
    sourceScope: source.sourceScope,
    sourceChecksum,
    planChecksum,
    cycle: source.cycle,
    productionMutation: false as const,
    expectedSyllabi: 36,
    expectedMappings: 36,
    eligiblePaths: ELIGIBLE_PATHS,
    blockedPaths,
    identityOnly: true as const,
  };
  const header = [
    "-- PINO Notion 26C Syllabus identity import plan",
    `-- source-checksum: ${sourceChecksum}`,
    `-- plan-checksum: ${planChecksum}`,
    "-- 36 DRAFT Syllabi + 36 immutable Notion provenance mappings.",
    "-- PianoHouse is intentionally absent until normalized 26C source rows exist.",
    "-- Generated only; this planner never executes D1.",
    "",
  ].join("\n");
  return { manifest, statements, sql: `${header}${sqlBody}` };
}

function validateSource(source: SourceSnapshot): void {
  assert(source.schemaVersion === SOURCE_SCHEMA, "SOURCE_SCHEMA_MISMATCH");
  assert(source.sourceSystem === "notion", "SOURCE_SYSTEM_MISMATCH");
  assert(source.sourceDataSource === "3168156e-326f-80f3-abf6-000b79aa7614", "SOURCE_DATA_SOURCE_MISMATCH");
  assert(source.sourceScope === "pino-syllabus-26c-2026-08-28", "SOURCE_SCOPE_MISMATCH");
  assert(source.cycle === "26C", "SOURCE_CYCLE_MISMATCH");
  assert(source.asOfLocalDate === "2026-08-28", "SOURCE_DATE_MISMATCH");
  assert(source.productionMutation === false, "SOURCE_MUTATION_FLAG_INVALID");
  assert(source.sequenceAuthority === "WEEK_RELATION_LABEL_26C_01_TO_12", "SEQUENCE_AUTHORITY_MISMATCH");
  assert(source.calendarWarning.includes("2026-08-31") && source.calendarWarning.includes("2026-09-07"), "CALENDAR_WARNING_MISSING");
  assert(source.rows.length === 36, "SOURCE_ROW_COUNT_MISMATCH");
  assert(Object.keys(source.weekSourcePageIds).length === 12, "WEEK_SOURCE_COUNT_MISMATCH");
  for (let sequence = 1; sequence <= 12; sequence += 1) assert(isNotionPageId(source.weekSourcePageIds[String(sequence)]), "WEEK_SOURCE_ID_INVALID");

  const expectedMappingStatus: Record<string, "ELIGIBLE" | "BLOCKED"> = {
    artchitect: "ELIGIBLE",
    "little-piner-art": "ELIGIBLE",
    "little-piner-piano": "ELIGIBLE",
    pianohouse: "BLOCKED",
  };
  assert(Object.keys(source.pathMappings).sort().join("|") === Object.keys(expectedMappingStatus).sort().join("|"), "PATH_MAPPING_SET_MISMATCH");
  for (const [code, expectedStatus] of Object.entries(expectedMappingStatus)) {
    const mapping = source.pathMappings[code];
    assert(Boolean(mapping), "PATH_MAPPING_MISSING");
    assert(mapping!.status === expectedStatus, "PATH_MAPPING_STATUS_MISMATCH");
    assert(isNotionPageId(mapping!.sourcePathPageId), "PATH_SOURCE_ID_INVALID");
    assert(isCanonicalId(mapping!.corePathProgramId), "CORE_PATH_ID_INVALID");
  }
  assert(source.pathMappings.pianohouse?.reason === "NO_NORMALIZED_26C_WEEK_ROWS", "PIANOHOUSE_BLOCKER_MISMATCH");

  const sourceIds = new Set<string>();
  for (const pathCode of ELIGIBLE_PATHS) {
    const rows = source.rows.filter((row) => row.pathCode === pathCode);
    assert(rows.length === 12, `PATH_ROW_COUNT_MISMATCH:${pathCode}`);
    const sequences = rows.map((row) => row.sequence).sort((a, b) => a - b);
    assert(sequences.every((value, index) => value === index + 1), `PATH_SEQUENCE_MISMATCH:${pathCode}`);
  }
  for (const row of source.rows) {
    assert((ELIGIBLE_PATHS as readonly string[]).includes(row.pathCode), "ROW_PATH_NOT_ELIGIBLE");
    assert(Number.isInteger(row.sequence) && row.sequence >= 1 && row.sequence <= 12, "ROW_SEQUENCE_INVALID");
    assert(isNotionPageId(row.sourcePageId), "ROW_SOURCE_ID_INVALID");
    assert(row.title.trim().length >= 1 && row.title.trim().length <= 200, "ROW_TITLE_INVALID");
    assert(!sourceIds.has(row.sourcePageId), "ROW_SOURCE_DUPLICATE");
    sourceIds.add(row.sourcePageId);
  }
}

export function deterministicId(namespace: string, sourceKey: string): string {
  const millis = Date.parse(CUTOVER_AT);
  const bytes = new Uint8Array(16);
  let timestamp = millis;
  for (let index = 5; index >= 0; index -= 1) {
    bytes[index] = timestamp % 256;
    timestamp = Math.floor(timestamp / 256);
  }
  const digest = createHash("sha256").update(`${namespace}\0${sourceKey}`, "utf8").digest();
  bytes.set(digest.subarray(0, 10), 6);
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function checksum(value: string): string { return createHash("sha256").update(value, "utf8").digest("hex"); }
function q(value: string): string { return `'${value.replaceAll("'", "''")}'`; }
function isNotionPageId(value: string | undefined): value is string { return Boolean(value && /^[0-9a-f]{32}$/.test(value)); }
function isCanonicalId(value: string | undefined): value is string { return Boolean(value && /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)); }
function assert(condition: unknown, code: string): asserts condition { if (!condition) throw new Error(code); }

async function runCli(): Promise<void> {
  const sourcePath = process.argv[2] ?? "docs/migrations/notion-syllabus-26c-source.json";
  const plan = await buildSyllabus26cImportPlan(sourcePath);
  process.stdout.write(`${JSON.stringify(plan.manifest, null, 2)}\n\n${plan.sql}`);
}
if (process.argv[1]?.replaceAll("\\", "/").endsWith("/ops/notion-syllabus-26c-import-plan.ts")) void runCli();
