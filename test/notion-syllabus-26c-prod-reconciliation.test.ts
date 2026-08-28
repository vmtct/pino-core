import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import sourceSnapshot from "../docs/migrations/notion-syllabus-26c-source.json";
import {
  buildMutationSql,
  buildPreflightSql,
  classifySyllabus26c,
  loadExpectedSyllabus26c,
  type Syllabus26cExpected,
  type Syllabus26cPreflightRow,
} from "../ops/notion-syllabus-26c-prod-reconciliation";

const roots: string[] = [];

async function sourceFixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "notion-syllabus-26c-prod-"));
  roots.push(root);
  const sourcePath = join(root, "source.json");
  await writeFile(sourcePath, JSON.stringify(sourceSnapshot), "utf8");
  return sourcePath;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function readyRow(row: Syllabus26cExpected): Syllabus26cPreflightRow {
  return {
    path_code: row.pathCode,
    sequence: row.sequence,
    legacy_id: row.legacyId,
    syllabus_id: row.syllabusId,
    mapping_id: row.mappingId,
    source_scope: row.sourceScope,
    path_program_id: row.pathProgramId,
    title: row.title,
    metadata_json: row.metadataJson,
    created_at: row.createdAt,
    path_program_exists: 1,
    scope_all_mapping_count: 0,
    scope_syllabus_mapping_count: 0,
    other_mapping_count: 0,
    actual_mapping_id: null,
    actual_mapping_canonical_id: null,
    actual_mapping_created_at: null,
    actual_mapping_created_by: null,
    actual_mapping_metadata_json: null,
    actual_syllabus_id: null,
    actual_path_program_id: null,
    actual_title: null,
    actual_short_description: null,
    actual_public_description: null,
    actual_skill_summary: null,
    actual_keywords: null,
    actual_age_min_months: null,
    actual_age_max_months: null,
    actual_thumbnail_media_asset_id: null,
    actual_cover_media_asset_id: null,
    actual_specialty_module_id: null,
    actual_publication_status: null,
    actual_sort_order: null,
    actual_version: null,
    actual_created_at: null,
    actual_updated_at: null,
  };
}

function appliedRow(row: Syllabus26cExpected): Syllabus26cPreflightRow {
  return {
    ...readyRow(row),
    scope_all_mapping_count: 36,
    scope_syllabus_mapping_count: 36,
    actual_mapping_id: row.mappingId,
    actual_mapping_canonical_id: row.syllabusId,
    actual_mapping_created_at: row.createdAt,
    actual_mapping_created_by: null,
    actual_mapping_metadata_json: row.metadataJson,
    actual_syllabus_id: row.syllabusId,
    actual_path_program_id: row.pathProgramId,
    actual_title: row.title,
    actual_publication_status: "DRAFT",
    actual_sort_order: row.sequence,
    actual_version: 1,
    actual_created_at: row.createdAt,
    actual_updated_at: row.createdAt,
  };
}

describe("Notion Syllabus 26C production reconciliation", () => {
  it("builds a SELECT-only preflight from the reviewed 36-row identity plan", async () => {
    const sourcePath = await sourceFixture();
    const expected = await loadExpectedSyllabus26c(sourcePath);
    const sql = buildPreflightSql(expected);

    expect(expected).toHaveLength(36);
    expect(new Set(expected.map((row) => row.pathCode))).toEqual(new Set(["artchitect", "little-piner-art", "little-piner-piano"]));
    expect(sql).toMatch(/^WITH expected/);
    expect(sql).toContain("scope_all_mapping_count");
    expect(sql).toContain("other_mapping_count");
    expect(sql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE)\b/i);
    expect(sql).not.toContain("01a03c6e-cc59-725c-a74b-efd1712cd555");
  });

  it("classifies only fully absent or exact fully applied states", async () => {
    const sourcePath = await sourceFixture();
    const expected = await loadExpectedSyllabus26c(sourcePath);
    const ready = expected.map(readyRow);
    const applied = expected.map(appliedRow);

    expect(classifySyllabus26c(ready)).toBe("READY");
    expect(classifySyllabus26c(applied)).toBe("ALREADY_APPLIED");

    const partial = ready.map((row) => ({ ...row, scope_all_mapping_count: 1, scope_syllabus_mapping_count: 1 }));
    partial[0] = appliedRow(expected[0]!);
    partial[0].scope_all_mapping_count = 1;
    partial[0].scope_syllabus_mapping_count = 1;
    expect(classifySyllabus26c(partial)).toBe("BLOCKED");

    const drifted = applied.map((row) => ({ ...row }));
    drifted[0]!.actual_title = `${drifted[0]!.title} drift`;
    expect(classifySyllabus26c(drifted)).toBe("BLOCKED");

    const aliased = ready.map((row) => ({ ...row }));
    aliased[0]!.other_mapping_count = 1;
    expect(classifySyllabus26c(aliased)).toBe("BLOCKED");

    const missingPath = ready.map((row) => ({ ...row }));
    missingPath[0]!.path_program_exists = 0;
    expect(classifySyllabus26c(missingPath)).toBe("BLOCKED");
  });

  it("emits exactly the reviewed 72 identity inserts plus one guarded audit completion", async () => {
    const sourcePath = await sourceFixture();
    const sql = await buildMutationSql("2026-08-28T14:00:00.000Z", "a79e32d0379a460c893679b93eaafdb8aadf78bd", sourcePath);
    const statements = sql.split("\n").filter(Boolean);

    expect(statements).toHaveLength(73);
    expect(statements.filter((statement) => statement.startsWith("INSERT INTO syllabi"))).toHaveLength(36);
    expect(statements.filter((statement) => statement.startsWith("INSERT INTO legacy_id_mappings"))).toHaveLength(36);
    expect(statements.filter((statement) => statement.startsWith("INSERT INTO audit_events"))).toHaveLength(1);
    expect(statements[0]).toContain("CASE WHEN");
    expect(statements[0]).toContain("source_scope='pino-syllabus-26c-2026-08-28'");
    expect(statements.at(-1)).toContain("catalog.syllabus_26c_identity_reconciled");
    expect(sql).not.toMatch(/\b(?:UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE)\b/i);
    expect(sql).not.toMatch(/\b(?:sessions|session_learning_owners|attendance_records|classroom_diaries)\b/i);
    expect(sql).not.toContain("01a03c6e-cc59-725c-a74b-efd1712cd555");
  });
});
