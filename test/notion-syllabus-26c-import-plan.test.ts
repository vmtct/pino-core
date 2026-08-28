import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import sourceSnapshot from "../docs/migrations/notion-syllabus-26c-source.json";
import { buildSyllabus26cImportPlan, deterministicId } from "../ops/notion-syllabus-26c-import-plan";

const uuidV7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const roots: string[] = [];

async function sourceFixture() {
  const root = await mkdtemp(join(tmpdir(), "notion-syllabus-26c-"));
  roots.push(root);
  const sourcePath = join(root, "source.json");
  await writeFile(sourcePath, JSON.stringify(sourceSnapshot), "utf8");
  return sourcePath;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("Notion 26C Syllabus deterministic import plan", () => {
  it("plans only the 36 normalized rows and keeps PianoHouse fail-closed", async () => {
    const sourcePath = await sourceFixture();
    const plan = await buildSyllabus26cImportPlan(sourcePath);

    expect(plan.manifest.schemaVersion).toBe("notion-syllabus-26c-d1-import-plan/v1");
    expect(plan.manifest.cycle).toBe("26C");
    expect(plan.manifest.productionMutation).toBe(false);
    expect(plan.manifest.identityOnly).toBe(true);
    expect(plan.manifest.expectedSyllabi).toBe(36);
    expect(plan.manifest.expectedMappings).toBe(36);
    expect(plan.manifest.eligiblePaths).toEqual(["artchitect", "little-piner-art", "little-piner-piano"]);
    expect(plan.manifest.blockedPaths).toEqual(["pianohouse"]);
    expect(plan.manifest.sourceChecksum).toMatch(/^[0-9a-f]{64}$/);
    expect(plan.manifest.planChecksum).toMatch(/^[0-9a-f]{64}$/);

    expect(plan.statements).toHaveLength(72);
    expect(plan.statements.filter((statement) => statement.startsWith("INSERT INTO syllabi"))).toHaveLength(36);
    expect(plan.statements.filter((statement) => statement.startsWith("INSERT INTO legacy_id_mappings"))).toHaveLength(36);
    expect(plan.sql.match(/'DRAFT'/g)).toHaveLength(36);
    expect(plan.sql).toContain("'notion','pino-syllabus-26c-2026-08-28'");
    expect(plan.sql).toContain('"identityOnly":true');
    expect(plan.sql).not.toContain("01a03c6e-cc59-725c-a74b-efd1712cd555");
    expect(plan.sql).toContain("W1 - ABC Song");
    expect(plan.sql).toContain("W9 - ABC Song");
    expect(plan.sql).toContain("Những Hình Khối Đầu Tiên");
    expect(plan.sql).toContain("Sâu Con Háu Ăn");
  });

  it("derives stable distinct UUIDv7 identities from immutable Notion row identity", () => {
    const first = deterministicId("syllabus", "pino-syllabus-26c-2026-08-28|3ba8156e326f818c9fe6ef9bf65311f5");
    const replay = deterministicId("syllabus", "pino-syllabus-26c-2026-08-28|3ba8156e326f818c9fe6ef9bf65311f5");
    const repeatedTitleDifferentSource = deterministicId("syllabus", "pino-syllabus-26c-2026-08-28|3ba8156e326f81a8b394d793f9d35c12");

    expect(first).toBe(replay);
    expect(first).not.toBe(repeatedTitleDifferentSource);
    expect(first).toMatch(uuidV7);
    expect(repeatedTitleDifferentSource).toMatch(uuidV7);
  });
});
