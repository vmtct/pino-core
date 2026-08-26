import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { buildImportPlan, deterministicId } from "../ops/notion-wave1a-import-plan";

const roots: string[] = [];
const SOURCE_CHECKSUM = "b697e3a603de03fcb6482d0ac9ab1105eab52bbbfaef48864612bee889e016bc";
const sourceId = (prefix: string, value: number) => `${prefix}${value.toString(16).padStart(31, "0")}`;

function csv(rows: Record<string, string | number | null>[]): string {
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]!);
  const q = (value: string | number | null | undefined) => {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return `${headers.join(",")}\n${rows.map((row) => headers.map((header) => q(row[header])).join(",")).join("\n")}\n`;
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "wave1a-import-plan-"));
  roots.push(root);
  const bundle = join(root, "bundle");
  const output = join(root, "output");
  await mkdir(bundle);

  const parents = Array.from({ length: 92 }, (_, index) => ({
    source_page_id: sourceId("2", index + 1),
    display_name: `Parent ${index + 1}`,
    status: "ACTIVE",
    normalized_phone: index < 74 ? `+849${(10000000 + index).toString().padStart(8, "0")}` : "",
  }));
  const students = Array.from({ length: 118 }, (_, index) => ({
    source_page_id: sourceId("1", index + 1),
    display_name: `Student ${index + 1}`,
    birth_year: index < 97 ? 2015 : "",
    birth_month: "",
    birth_day: "",
    birth_precision: index < 97 ? "YEAR_ONLY" : "UNKNOWN",
    status: "ACTIVE",
    source_registration_id: "",
  }));
  const guardians = Array.from({ length: 117 }, (_, index) => ({
    source_key: `${students[index % students.length]!.source_page_id}#${parents[index % parents.length]!.source_page_id}`,
    student_source_page_id: students[index % students.length]!.source_page_id,
    parent_source_page_id: parents[index % parents.length]!.source_page_id,
    relationship_role: "GUARDIAN",
    is_primary: 0,
  }));
  const pathCodes = ["little-piner-art", "little-piner-piano", "artchitect", "pianohouse"];
  const paths = pathCodes.map((code) => ({ code, display_name: code, status: "ACTIVE", source_path_program_page_ids: sourceId("4", pathCodes.indexOf(code) + 1) }));
  const subscriptions = Array.from({ length: 33 }, (_, index) => {
    const pageId = sourceId("3", index + 1);
    const sourceKey = index === 0 ? `${pageId}#little-piner-art` : pageId;
    const opening = index === 32 ? 11 : 12;
    return {
      source_key: sourceKey,
      source_page_id: pageId,
      display_name: index === 0 ? "Bảo Trân — Little Piner Art" : `Subscription ${index + 1}`,
      student_source_page_id: students[index]!.source_page_id,
      path_code: pathCodes[index % pathCodes.length]!,
      weekly_session_commitment: 2,
      schedule_weekdays_iso: "1|3",
      schedule_labels: "Monday|Wednesday",
      service_starts_on: "2026-08-26",
      source_start_date: "2026-06-01",
      source_end_date: "2026-10-01",
      last_session_date: "2026-09-30",
      opening_service_units: opening,
      status: "ACTIVE",
      cadence_basis: "TEST_REVIEWED_POLICY",
    };
  });
  const movements = subscriptions.map((row) => ({
    source_key: `${row.source_key}#opening-balance`,
    subscription_source_key: row.source_key,
    movement_type: "PURCHASED",
    quantity: row.opening_service_units,
    effective_on: "2026-08-26",
    reason_code: "NOTION_WAVE1A_CUTOVER",
    provenance: "fixture",
  }));
  const manifest = {
    schemaVersion: "notion-wave1a-reviewed-canonical/v1",
    generatedAt: "2026-08-26T00:00:00.000Z",
    asOfLocalDate: "2026-08-26",
    sourceChecksum: SOURCE_CHECKSUM,
    productionMutation: false,
    canonicalCounts: { students: 118, parents: 92, guardianRelationships: 117, paths: 4, subscriptions: 33, serviceUnitMovements: 33 },
    findings: { blockers: 0, warnings: 40, info: 9 },
  };
  await Promise.all([
    writeFile(join(bundle, "manifest.json"), JSON.stringify(manifest)),
    writeFile(join(bundle, "canonical_students.csv"), csv(students)),
    writeFile(join(bundle, "canonical_parents.csv"), csv(parents)),
    writeFile(join(bundle, "canonical_guardian_relationships.csv"), csv(guardians)),
    writeFile(join(bundle, "canonical_paths.csv"), csv(paths)),
    writeFile(join(bundle, "canonical_subscriptions.csv"), csv(subscriptions)),
    writeFile(join(bundle, "canonical_service_unit_movements.csv"), csv(movements)),
    writeFile(join(bundle, "blocker_report.csv"), "severity,entityKind,sourceKey,sourceName,code,detail,resolution\n"),
  ]);
  return { root, bundle, output, subscriptions };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("Notion Wave 1A D1 import plan", () => {
  it("generates deterministic UUIDv7 ids and an exact fail-closed plan", async () => {
    const { bundle, subscriptions } = await fixture();
    const first = await buildImportPlan(bundle);
    const second = await buildImportPlan(bundle);

    expect(first.manifest).toEqual(second.manifest);
    expect(first.sql).toEqual(second.sql);
    expect(first.manifest.statementCount).toBe(864);
    expect(first.manifest.expectedCounts).toEqual(expect.objectContaining({
      studentProfiles: 118,
      parentUsers: 92,
      parentContactIdentifiers: 74,
      guardianRelationships: 117,
      subscriptions: 33,
      serviceUnitMovements: 33,
      openingServiceUnits: 395,
      legacyIdMappings: 364,
      pathPrograms: 4,
    }));
    expect(deterministicId("student", sourceId("1", 1))).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    const splitKey = subscriptions[0]!.source_key;
    expect(first.sql).toContain(`'${splitKey}'`);
    expect(first.sql).toContain("'subscription'");
    expect(first.sql.indexOf("INSERT INTO subscriptions")).toBeLessThan(first.sql.indexOf("INSERT INTO service_unit_movements"));
    expect(first.sql.indexOf("INSERT INTO service_unit_movements")).toBeLessThan(first.sql.indexOf("UPDATE subscriptions SET lifecycle='ACTIVE'"));
    expect(first.sql).toContain("'01a03c6e-cc58-7d81-ac8e-aa15cdc52a9c'");
    expect(first.sql).not.toContain("BEGIN TRANSACTION");
  });

  it("fails closed when blocker_report contains a blocker", async () => {
    const { bundle } = await fixture();
    await writeFile(join(bundle, "blocker_report.csv"), "severity,entityKind,sourceKey,sourceName,code,detail,resolution\nBLOCKER,student_profile,x,X,BAD,bad,review\n");
    await expect(buildImportPlan(bundle)).rejects.toThrow("NOTION_WAVE1A_IMPORT_BLOCKER_REPORT_CONTAINS_BLOCKER");
  });

  it("fails closed when the canonical Path set drifts", async () => {
    const { bundle } = await fixture();
    const pathFile = join(bundle, "canonical_paths.csv");
    const original = await readFile(pathFile, "utf8");
    await writeFile(pathFile, original.replace("little-piner-art", "unknown-path"));
    await expect(buildImportPlan(bundle)).rejects.toThrow("NOTION_WAVE1A_IMPORT_PATH_CODE_INVALID");
  });
});
