import { describe, expect, it } from "vitest";

import { buildDobReconciliationPlan } from "../ops/notion-wave1a-dob-reconciliation";

const EFFECTIVE_AT = "2026-08-26T10:30:00.000Z";
const STUDENT_A = "0198e321-0000-7000-8000-000000000001";
const STUDENT_B = "0198e321-0000-7000-8000-000000000002";

function reviewCsv(overrides: Partial<Record<string, string>> = {}) {
  const headers = [
    "canonical_student_id",
    "display_name",
    "notion_legacy_id",
    "current_birth_precision",
    "current_version",
    "reviewed_birth_year",
    "reviewer_ref",
    "reviewer_note",
  ];
  const rowA = {
    canonical_student_id: STUDENT_A,
    display_name: "Learner A",
    notion_legacy_id: "11111111111111111111111111111111",
    current_birth_precision: "UNKNOWN",
    current_version: "1",
    reviewed_birth_year: "2017",
    reviewer_ref: "founder:vmtct",
    reviewer_note: "Verified from enrollment record",
    ...overrides,
  };
  const rowB = {
    canonical_student_id: STUDENT_B,
    display_name: "Learner B",
    notion_legacy_id: "22222222222222222222222222222222",
    current_birth_precision: "UNKNOWN",
    current_version: "1",
    reviewed_birth_year: "",
    reviewer_ref: "",
    reviewer_note: "",
  };
  return `${headers.join(",")}\n${[rowA, rowB].map((row) => headers.map((header) => row[header as keyof typeof row] ?? "").join(",")).join("\n")}\n`;
}

describe("Notion Wave 1A DOB reconciliation", () => {
  it("generates a deterministic guarded YEAR_ONLY update and append-only audit event", () => {
    const csv = reviewCsv();
    const first = buildDobReconciliationPlan(csv, EFFECTIVE_AT);
    const second = buildDobReconciliationPlan(csv, EFFECTIVE_AT);

    expect(first.manifest).toEqual(second.manifest);
    expect(first.sql).toEqual(second.sql);
    expect(first.manifest.totalRows).toBe(2);
    expect(first.manifest.reviewedRows).toBe(1);
    expect(first.manifest.pendingRows).toBe(1);
    expect(first.manifest.statementCount).toBe(5);
    expect(first.sql).toContain("birth_precision='YEAR_ONLY'");
    expect(first.sql).toContain("birth_precision='UNKNOWN'");
    expect(first.sql).toContain("version=1");
    expect(first.sql).toContain("version=version+1");
    expect(first.sql).toContain("INSERT INTO audit_events");
    expect(first.sql).toContain("identity.birth_year.reconciled");
    expect(first.sql).toContain("CREATE TEMP TABLE _dob_reconciliation_guard");
    expect(first.sql).not.toContain("Learner A");
  });

  it("keeps unreviewed rows pending and produces no mutation statements when none are reviewed", () => {
    const csv = reviewCsv({ reviewed_birth_year: "", reviewer_ref: "", reviewer_note: "" });
    const plan = buildDobReconciliationPlan(csv, EFFECTIVE_AT);
    expect(plan.manifest.reviewedRows).toBe(0);
    expect(plan.manifest.pendingRows).toBe(2);
    expect(plan.manifest.statementCount).toBe(0);
    expect(plan.sql).not.toContain("UPDATE student_profiles");
  });

  it("fails closed when the source row is no longer UNKNOWN", () => {
    expect(() => buildDobReconciliationPlan(reviewCsv({ current_birth_precision: "YEAR_ONLY" }), EFFECTIVE_AT))
      .toThrow("NOTION_WAVE1A_DOB_CURRENT_PRECISION_MUST_BE_UNKNOWN");
  });

  it("fails closed on invalid reviewed years", () => {
    expect(() => buildDobReconciliationPlan(reviewCsv({ reviewed_birth_year: "0" }), EFFECTIVE_AT))
      .toThrow("NOTION_WAVE1A_DOB_REVIEWED_YEAR_INVALID");
  });

  it("requires reviewer provenance before creating an audited update", () => {
    expect(() => buildDobReconciliationPlan(reviewCsv({ reviewer_ref: "" }), EFFECTIVE_AT))
      .toThrow("NOTION_WAVE1A_DOB_FIELD_REQUIRED:reviewer_ref");
  });
});
