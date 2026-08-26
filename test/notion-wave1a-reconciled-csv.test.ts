import { describe, expect, it } from "vitest";

import {
  buildNotionWave1ASourceFromCsv,
  type NotionWave1ACanonicalCrosswalk,
} from "../src/ops/notion-wave1a-csv";
import {
  reconcileNotionWave1AForCanonicalCsv,
  serializeReconciledCsv,
} from "../src/ops/notion-wave1a-reconciled-csv";

const studentId = "11111111111141118111111111111111";
const parentId = "22222222222242228222222222222222";
const pathId = "33333333333343338333333333333333";
const subscriptionId = "44444444444444448444444444444444";
const billId = "55555555555545558555555555555555";
const productPlanId = "66666666666646668666666666666666";
const canonicalPathId = "0198a111-2222-7abc-8def-1234567890ab";

function bundle(dateOfBirth = "14/02/2018") {
  return {
    studentsCsv: [
      "Student Name,Parents ,Date of Birth,Subscription Plan,Created Time,Legacy Page ID",
      `Learner A,Parent A (https://app.notion.com/p/Parent-${parentId}?pvs=21),${dateOfBirth},Sub A (https://app.notion.com/p/Sub-${subscriptionId}?pvs=21),"August 13, 2026 8:44 PM",${studentId}`,
    ].join("\n"),
    parentsCsv: [
      "Name,Students,Mobile,Bills,Contract History,Created Time,Last edited time,Identity Status,Phone Normalized,Legacy page id",
      `Parent A,Learner A (https://app.notion.com/p/Learner-${studentId}?pvs=21),0939980039,Bill A (https://app.notion.com/p/Bill-${billId}?pvs=21),,"August 1, 2026 9:00 AM",,,,${parentId}`,
    ].join("\n"),
    subscriptionsCsv: [
      "Name,Action,Bills,Learning Path,Legacy page id,Modified Time,Schedule,Start Date,Start time,End Date,End time,Student,Remaining",
      `Sub A,Winning,Bill A (https://app.notion.com/p/Bill-${billId}?pvs=21),Legacy Path (https://app.notion.com/p/Path-${pathId}?pvs=21),${subscriptionId},"August 24, 2026 7:26 PM","Monday, Wednesday",03/06/2026,1930,10/09/2026,2100,Learner A (https://app.notion.com/p/Learner-${studentId}?pvs=21),127`,
    ].join("\n"),
    billsCsv: [
      "Detail,Parent ,Student,Subscription,Product Plan,Revenue,Payment Date,Payment Method,Legacy page id",
      `Learner A - 110625,Parent A (https://app.notion.com/p/Parent-${parentId}?pvs=21),Learner A (https://app.notion.com/p/Learner-${studentId}?pvs=21),Sub A (https://app.notion.com/p/Sub-${subscriptionId}?pvs=21),12 weeks (https://app.notion.com/p/Plan-${productPlanId}?pvs=21),"5,600,000","June 11, 2026",Cash,${billId}`,
    ].join("\n"),
    pathProgramsCsv: [
      "Name,Path,Active,Legacy page id",
      `Legacy Path,Architect,Yes,${pathId}`,
    ].join("\n"),
  };
}

function crosswalk(withUnits = false): NotionWave1ACanonicalCrosswalk {
  return {
    asOfLocalDate: "2026-08-25",
    pathPrograms: { [pathId]: "artchitect" },
    productPlans: {
      [productPlanId]: {
        displayName: "12 weeks",
        weeklySessionCommitment: 2,
        originalPurchasedUnits: 24,
        lengthWeeks: 12,
        price: 5_600_000,
      },
    },
    ...(withUnits ? { subscriptionCutoverUnits: { [subscriptionId]: 9 } } : {}),
  };
}

function build(dateOfBirth = "14/02/2018") {
  return buildNotionWave1ASourceFromCsv(bundle(dateOfBirth), crosswalk());
}

describe("Notion Wave 1A reconciled canonical CSV staging", () => {
  it("produces source-ready canonical rows when target Path and explicit cutover units are supplied", () => {
    const reconciled = reconcileNotionWave1AForCanonicalCsv(build(), {
      sourceScope: "pino-crm-wave1a-2026-08-25",
      asOfLocalDate: "2026-08-25",
      canonicalPathIds: { artchitect: canonicalPathId },
      cutoverUnits: { [subscriptionId]: 9 },
    });

    expect(reconciled.tables.parentUsers[0]).toMatchObject({
      migration_status: "READY",
      normalized_phone: "+84939980039",
    });
    expect(reconciled.tables.studentProfiles[0]).toMatchObject({
      migration_status: "READY",
      birth_year: "2018",
      birth_month: "",
      birth_day: "",
      birth_precision: "YEAR_ONLY",
    });
    expect(reconciled.tables.guardianRelationships[0]).toMatchObject({
      migration_status: "READY",
      relationship_type: "PARENT",
      is_primary_guardian: "0",
    });
    expect(reconciled.tables.pathCrosswalk[0]).toMatchObject({
      canonical_path_code: "artchitect",
      canonical_path_id: canonicalPathId,
      migration_status: "READY",
    });
    expect(reconciled.tables.productPlanCrosswalk[0]).toMatchObject({
      nominal_package_units: "24",
      cutover_balance_authority: "false",
      migration_status: "EVIDENCE_ONLY",
    });
    expect(reconciled.tables.subscriptions[0]).toMatchObject({
      lifecycle: "DRAFT",
      weekly_session_commitment: "2",
      path_program_id: canonicalPathId,
      cutover_remaining_units: "5",
      migration_status: "READY",
    });
    expect(reconciled.tables.serviceUnitMovements[0]).toMatchObject({
      movement_type: "PURCHASED",
      quantity_delta: "5",
      migration_status: "READY",
    });
  });

  it("blocks current commercial rows rather than inferring target Path UUID or remaining Service Units", () => {
    const reconciled = reconcileNotionWave1AForCanonicalCsv(build(), {
      sourceScope: "pino-crm-wave1a-2026-08-25",
      asOfLocalDate: "2026-08-25",
    });

    expect(reconciled.tables.pathCrosswalk[0]).toMatchObject({
      canonical_path_code: "artchitect",
      canonical_path_id: "",
      migration_status: "TARGET_PENDING",
      blocker_codes: "TARGET_PATH_ID_UNVERIFIED",
    });
    expect(reconciled.tables.subscriptions[0]?.migration_status).toBe("BLOCKED");
    expect(reconciled.tables.subscriptions[0]?.blocker_codes).toContain("TARGET_PATH_ID_UNVERIFIED");
    expect(reconciled.tables.subscriptions[0]?.blocker_codes).not.toContain("CUTOVER_REMAINING_UNITS_REQUIRED");
    expect(reconciled.tables.serviceUnitMovements[0]).toMatchObject({
      quantity_delta: "5",
      migration_status: "BLOCKED",
    });
    expect(reconciled.tables.serviceUnitMovements[0]?.blocker_codes).toContain("TARGET_PATH_ID_UNVERIFIED");
    expect(reconciled.tables.serviceUnitMovements[0]?.blocker_codes).not.toContain("CUTOVER_REMAINING_UNITS_REQUIRED");
  });

  it("reduces Notion DOB to an approved YEAR_ONLY canonical fact", () => {
    const buildWithPlaceholderDob = buildNotionWave1ASourceFromCsv(bundle("01/01/2018"), crosswalk());
    const reconciled = reconcileNotionWave1AForCanonicalCsv(buildWithPlaceholderDob, {
      sourceScope: "pino-crm-wave1a-2026-08-25",
      asOfLocalDate: "2026-08-25",
      canonicalPathIds: { artchitect: canonicalPathId },
      cutoverUnits: { [subscriptionId]: 9 },
    });

    expect(reconciled.tables.studentProfiles[0]).toMatchObject({
      migration_status: "READY",
      birth_year: "2018",
      birth_month: "",
      birth_day: "",
      birth_precision: "YEAR_ONLY",
      blocker_codes: "",
    });
    expect(reconciled.tables.subscriptions[0]?.blocker_codes).not.toContain("SUBSCRIPTION_STUDENT_UNRESOLVED");
  });

  it("keeps a Student with no source DOB importable as UNKNOWN", () => {
    const reconciled = reconcileNotionWave1AForCanonicalCsv(build(""), {
      sourceScope: "pino-crm-wave1a-2026-08-25",
      asOfLocalDate: "2026-08-25",
      canonicalPathIds: { artchitect: canonicalPathId },
    });

    expect(reconciled.tables.studentProfiles[0]).toMatchObject({
      migration_status: "READY",
      birth_year: "",
      birth_month: "",
      birth_day: "",
      birth_precision: "UNKNOWN",
      blocker_codes: "",
    });
    expect(reconciled.tables.subscriptions[0]?.blocker_codes).not.toContain("SUBSCRIPTION_STUDENT_UNRESOLVED");
    expect(reconciled.issues).toContainEqual(expect.objectContaining({
      code: "STUDENT_BIRTH_YEAR_RECONCILIATION_REQUIRED",
      severity: "WARNING",
    }));
  });

  it("serializes reconciled rows as stable CSV with correct quoting", () => {
    expect(serializeReconciledCsv([
      { id: "a", note: "hello, world" },
      { id: "b", note: "line 1\nline 2" },
    ])).toBe('id,note\na,"hello, world"\nb,"line 1\nline 2"\n');
  });
});
