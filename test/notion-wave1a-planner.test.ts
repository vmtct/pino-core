import { describe, expect, it } from "vitest";
import {
  dryRunNotionWave1A,
  inventoryNotionWave1A,
  planNotionWave1A,
  type LegacyMappingSnapshot,
  type NotionWave1ASource,
} from "../src/ops/notion-wave1a-planner";

const SOURCE_SCOPE = "pino-crm-wave1a-2026-08-25";
const CUTOVER = "2026-08-25";
const notionId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const canonicalId = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;

function source(): NotionWave1ASource {
  const parent = notionId(1), lead = notionId(2), student = notionId(3), missingDob = notionId(4), path = notionId(5), location = notionId(6), studio = notionId(7), runningClass = notionId(8), productPlan = notionId(9), bill = notionId(10), subscription = notionId(11);
  return {
    parents: [
      { pageId: parent, name: "Hồng Liên", mobile: "0939980039", phoneNormalized: null, identityStatus: null, studentPageIds: [student], billPageIds: [bill], contractPageIds: [subscription], createdTime: "2026-06-18T08:18:55.917Z", updatedTime: "2026-07-15T03:59:58.385Z" },
      { pageId: lead, name: "Lead only", mobile: "0901234567", phoneNormalized: null, identityStatus: "Lead", studentPageIds: [], billPageIds: [], contractPageIds: [], createdTime: "2026-08-01T00:00:00.000Z", updatedTime: null },
    ],
    students: [
      { pageId: student, name: "Thảo My", birthDate: "2014-01-01", birthPrecision: "YEAR_ONLY", parentPageIds: [parent], subscriptionPageIds: [subscription], createdTime: "2026-06-18T08:20:41.059Z", updatedTime: null },
      { pageId: missingDob, name: "No DOB", birthDate: null, parentPageIds: [], subscriptionPageIds: [], createdTime: "2026-08-12T00:00:00.000Z", updatedTime: null },
    ],
    pathPrograms: [
      { pageId: path, name: "Hội Họa Tiểu Học - Nhân Vật", rootPath: "Architect", active: false, createdTime: "2026-08-10T08:39:45.975Z", updatedTime: null },
    ],
    locations: [
      { pageId: location, name: "PINO Cần Thơ", code: "CT", city: "Cần Thơ", address: null, status: "Active", createdTime: "2026-08-10T08:47:00.000Z", updatedTime: null },
    ],
    studios: [
      { pageId: studio, name: "Art Studio", locationPageIds: [location], status: "Active", createdTime: "2026-08-10T08:47:00.000Z", updatedTime: null },
    ],
    runningClasses: [
      { pageId: runningClass, name: "AC 2-4-1800", classId: "1", pathProgramPageIds: [path], dayLabels: ["Thứ 2", "Thứ 4"], startTime: 1800, endTime: 1930, capacity: 4, locationPageIds: [location], studioPageIds: [studio], createdTime: "2026-08-10T08:51:00.000Z", updatedTime: null },
    ],
    productPlans: [
      { pageId: productPlan, name: "A - TRẢI NGHIỆM 12 Tuần", lengthWeeks: 12, sessionPerWeek: 2, sessionUnits: 24, price: 5_600_000, createdTime: "2026-03-20T22:57:34.684Z", updatedTime: null },
    ],
    bills: [
      { pageId: bill, detail: "Thảo My - 110625", parentPageIds: [parent], studentPageIds: [student], subscriptionPageIds: [subscription], productPlanPageIds: [productPlan], revenue: 6_600_000, paymentDate: "2026-06-11", paymentMethod: "Credit Card", createdTime: "2026-06-11T00:00:00.000Z", updatedTime: null },
    ],
    subscriptions: [
      { pageId: subscription, name: "Thảo My - 200826", studentPageIds: [student], learningPathPageIds: [path], billPageIds: [bill], scheduleLabels: ["Monday", "Wednesday", "Thursday"], startTime: 1930, endTime: 2100, startDate: "2026-06-03", endDate: "2026-09-10", actionLabel: "Reselling", remainingUnits: 11, createdTime: "2026-06-03T00:00:00.000Z", updatedTime: "2026-08-24T12:26:00.119Z" },
    ],
  };
}

async function inventory(value = source()) {
  return inventoryNotionWave1A(SOURCE_SCOPE, CUTOVER, value);
}

function byKey(plan: ReturnType<typeof planNotionWave1A>, key: string) {
  const item = plan.items.find((candidate) => candidate.planKey === key);
  expect(item, `missing ${key}`).toBeDefined();
  return item!;
}

describe("Notion Wave 1A inventory", () => {
  it("normalizes source IDs and produces a stable checksum independent of dataset row order", async () => {
    const first = await inventory();
    const reversed = source();
    reversed.parents = [...reversed.parents].reverse();
    reversed.students = [...reversed.students].reverse();
    const second = await inventory(reversed);
    expect(first.inventoryChecksum).toHaveLength(64);
    expect(second.inventoryChecksum).toBe(first.inventoryChecksum);
    expect(first.counts).toMatchObject({ parents: 2, students: 2, runningClasses: 1, subscriptions: 1 });
  });

  it("fails closed when a relation points outside the inventory", async () => {
    const broken = source();
    broken.students = [{ ...broken.students[0]!, parentPageIds: [notionId(999)] }, broken.students[1]!];
    await expect(inventory(broken)).rejects.toThrow("NOTION_WAVE1A_STUDENT_PARENT_MISSING");
  });
});

describe("Notion Wave 1A dry-run plan", () => {
  it("keeps root Path separate from source variants and defers lead-only Parent rows", async () => {
    const plan = planNotionWave1A(await inventory(), { legacyMappings: [] });
    expect(byKey(plan, "path-root:artchitect")).toMatchObject({ action: "CREATE", entityKind: "path_program", payload: { code: "artchitect", displayName: "Artchitect" } });
    expect(byKey(plan, `path-variant:${notionId(5)}`)).toMatchObject({ action: "DEFER", entityKind: "catalog_source_variant" });
    expect(byKey(plan, `parent:${notionId(1)}`)).toMatchObject({ action: "CREATE", payload: { normalizedPhone: "+84939980039" } });
    expect(byKey(plan, `parent:${notionId(2)}`)).toMatchObject({ action: "DEFER" });
    expect(byKey(plan, `student:${notionId(3)}`)).toMatchObject({
      payload: { birthYear: 2014, birthMonth: null, birthDay: null, birthPrecision: "YEAR_ONLY" },
    });
  });

  it("treats Notion phone 0.0 as missing without blocking a canonical Parent", async () => {
    const input = source();
    input.parents = [{ ...input.parents[0]!, mobile: "0.0" }, input.parents[1]!];
    const plan = planNotionWave1A(await inventory(input), { legacyMappings: [] });
    const parent = byKey(plan, `parent:${notionId(1)}`);
    expect(parent.action).toBe("CREATE");
    expect(parent.issues.map((value) => value.code)).toContain("PARENT_PHONE_MISSING");
    expect(parent.issues.map((value) => value.code)).not.toContain("PARENT_PHONE_INVALID");
  });

  it("blocks an unclassified Path Program without aborting the full inventory", async () => {
    const unclassified = source();
    unclassified.pathPrograms = [{ ...unclassified.pathPrograms[0]!, rootPath: null }];
    const plan = planNotionWave1A(await inventory(unclassified), { legacyMappings: [] });
    const pathVariant = byKey(plan, `path-variant:${notionId(5)}`);
    expect(pathVariant.action).toBe("BLOCKED");
    expect(pathVariant.issues.map((value) => value.code)).toContain("PATH_ROOT_REQUIRED");
    expect(plan.items.some((item) => item.planKey.startsWith("path-root:"))).toBe(false);
    expect(byKey(plan, `running-class:${notionId(8)}#weekday:1`).issues.map((value) => value.code)).toContain("RUNNING_CLASS_PATH_ROOT_REQUIRED");
    expect(byKey(plan, `subscription:${notionId(11)}`).issues.map((value) => value.code)).toContain("SUBSCRIPTION_PATH_ROOT_REQUIRED");
  });

  it("allows unknown DOB while blocking Learning Space capacity provenance and Running Class capacity semantics", async () => {
    const plan = planNotionWave1A(await inventory(), { legacyMappings: [] });
    expect(byKey(plan, `student:${notionId(4)}`)).toMatchObject({ action: "CREATE", payload: { birthYear: null, birthPrecision: "UNKNOWN" } });
    expect(byKey(plan, `student:${notionId(4)}`).issues.map((value) => value.code)).toContain("STUDENT_BIRTH_YEAR_RECONCILIATION_REQUIRED");
    expect(byKey(plan, `learning-space:${notionId(7)}`)).toMatchObject({ action: "BLOCKED" });
    const monday = byKey(plan, `running-class:${notionId(8)}#weekday:1`);
    const wednesday = byKey(plan, `running-class:${notionId(8)}#weekday:3`);
    expect(monday.action).toBe("BLOCKED");
    expect(wednesday.action).toBe("BLOCKED");
    expect(monday.issues.map((value) => value.code)).toEqual(expect.arrayContaining(["RUNNING_CLASS_SPACE_UNRESOLVED", "RUNNING_CLASS_CAPACITY_SEMANTICS_REQUIRED"]));
  });

  it("surfaces commercial cadence conflict instead of choosing schedule or Product Plan", async () => {
    const plan = planNotionWave1A(await inventory(), { legacyMappings: [] });
    const subscription = byKey(plan, `subscription:${notionId(11)}`);
    expect(subscription.action).toBe("CONFLICT");
    expect(subscription.issues.map((value) => value.code)).toContain("SUBSCRIPTION_CADENCE_MISMATCH");
    expect(subscription.payload).toMatchObject({ weeklySessionCommitment: 2, cutoverPurchasedUnits: 11, serviceStartsOn: CUTOVER });
    expect(byKey(plan, `bill:${notionId(10)}`)).toMatchObject({ action: "DEFER", entityKind: "billing_source_record" });
    expect(byKey(plan, `house-membership:${notionId(3)}`)).toMatchObject({ action: "DEFER" });
  });

  it("reuses persisted legacy mappings and keeps the dry-run immutable from caller mutation", async () => {
    const mappings: LegacyMappingSnapshot[] = [
      { sourceSystem: "notion", sourceScope: SOURCE_SCOPE, legacyId: notionId(1), entityKind: "parent_user", canonicalId: canonicalId(1) },
      { sourceSystem: "notion", sourceScope: SOURCE_SCOPE, legacyId: notionId(3), entityKind: "student_profile", canonicalId: canonicalId(2) },
      { sourceSystem: "notion", sourceScope: SOURCE_SCOPE, legacyId: "path-root:artchitect", entityKind: "path_program", canonicalId: canonicalId(3) },
      { sourceSystem: "notion", sourceScope: SOURCE_SCOPE, legacyId: notionId(7), entityKind: "learning_space", canonicalId: canonicalId(4) },
      { sourceSystem: "notion", sourceScope: `${SOURCE_SCOPE}/running-class`, legacyId: `${notionId(8)}#weekday:1`, entityKind: "running_class", canonicalId: canonicalId(5) },
      { sourceSystem: "notion", sourceScope: `${SOURCE_SCOPE}/running-class`, legacyId: `${notionId(8)}#weekday:3`, entityKind: "running_class", canonicalId: canonicalId(6) },
    ];
    const plan = planNotionWave1A(await inventory(), { legacyMappings: mappings });
    expect(byKey(plan, `parent:${notionId(1)}`)).toMatchObject({ action: "REUSE", canonicalId: canonicalId(1) });
    expect(byKey(plan, `student:${notionId(3)}`)).toMatchObject({ action: "REUSE", canonicalId: canonicalId(2) });
    expect(byKey(plan, "path-root:artchitect")).toMatchObject({ action: "REUSE", canonicalId: canonicalId(3) });
    expect(byKey(plan, `learning-space:${notionId(7)}`)).toMatchObject({ action: "REUSE", canonicalId: canonicalId(4) });
    expect(byKey(plan, `running-class:${notionId(8)}#weekday:1`)).toMatchObject({ action: "REUSE", canonicalId: canonicalId(5) });
    const dryRun = dryRunNotionWave1A(plan);
    expect(dryRun).toEqual(plan);
    expect(dryRun).not.toBe(plan);
  });

  it("rejects a legacy mapping whose entity kind disagrees with the requested target", async () => {
    const mappings: LegacyMappingSnapshot[] = [{ sourceSystem: "notion", sourceScope: SOURCE_SCOPE, legacyId: notionId(1), entityKind: "student_profile", canonicalId: canonicalId(1) }];
    const waveInventory = await inventory();
    expect(() => planNotionWave1A(waveInventory, { legacyMappings: mappings })).toThrow("NOTION_WAVE1A_MAPPING_KIND_CONFLICT");
  });
});
