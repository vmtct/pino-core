import { describe, expect, it } from "vitest";

import {
  inventoryNotionWave1A,
  type NotionWave1ASource,
} from "../src/ops/notion-wave1a-planner";
import {
  planNotionWave1AIdentityCommercialCutover,
  type Wave1AIdentityCommercialTargetSnapshot,
} from "../src/ops/notion-wave1a-identity-commercial-cutover";

const notionId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const canonicalId = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const SOURCE_SCOPE = "pino-crm-wave1a-csv-2026-08-25";
const CUTOVER = "2026-08-25";

function source(options: { remainingUnits?: number | null; historical?: boolean } = {}): NotionWave1ASource {
  const student = notionId(1);
  const path = notionId(2);
  const productPlan = notionId(3);
  const bill = notionId(4);
  const subscription = notionId(5);
  return {
    parents: [],
    students: [{
      pageId: student,
      createdTime: "2026-01-01T00:00:00.000Z",
      updatedTime: null,
      name: "Learner",
      birthDate: "2018-02-03",
      parentPageIds: [],
      subscriptionPageIds: [subscription],
    }],
    pathPrograms: [{
      pageId: path,
      createdTime: null,
      updatedTime: null,
      name: "Legacy Art Path",
      rootPath: "Architect",
      active: true,
    }],
    locations: [],
    studios: [],
    runningClasses: [],
    productPlans: [{
      pageId: productPlan,
      createdTime: null,
      updatedTime: null,
      name: "Legacy 12 weeks",
      lengthWeeks: 12,
      sessionPerWeek: 2,
      sessionUnits: null,
      price: 5_600_000,
    }],
    bills: [{
      pageId: bill,
      createdTime: null,
      updatedTime: null,
      detail: "Legacy bill",
      parentPageIds: [],
      studentPageIds: [student],
      subscriptionPageIds: [subscription],
      productPlanPageIds: [productPlan],
      revenue: 5_600_000,
      paymentDate: "2026-06-01",
      paymentMethod: "Cash",
    }],
    subscriptions: [{
      pageId: subscription,
      createdTime: null,
      updatedTime: null,
      name: "Legacy subscription",
      studentPageIds: [student],
      learningPathPageIds: [path],
      billPageIds: [bill],
      // Deliberately 3 operational weekdays versus 2 commercial sessions/week.
      // This mismatch belongs to discarded delivery topology in this cutover mode.
      scheduleLabels: ["Monday", "Wednesday", "Thursday"],
      startTime: 1800,
      endTime: 1930,
      startDate: "2026-06-01",
      endDate: options.historical ? "2026-08-01" : "2026-12-01",
      actionLabel: options.historical ? "Success" : "Winning",
      remainingUnits: options.remainingUnits === undefined ? 7 : options.remainingUnits,
    }],
  };
}

async function inventory(value = source()) {
  return inventoryNotionWave1A(SOURCE_SCOPE, CUTOVER, value);
}

function target(withPath = true): Wave1AIdentityCommercialTargetSnapshot {
  return {
    legacyMappings: [],
    canonicalPaths: withPath ? [{ code: "artchitect", canonicalId: canonicalId(10) }] : [],
  };
}

function itemByKind(plan: ReturnType<typeof planNotionWave1AIdentityCommercialCutover>, kind: string) {
  return plan.items.find((item) => item.entityKind === kind);
}

describe("Notion Wave 1A identity/commercial cutover planner", () => {
  it("reuses a target-owned canonical Path and discards delivery topology authority", async () => {
    const plan = planNotionWave1AIdentityCommercialCutover(await inventory(), target());
    const path = itemByKind(plan, "path_program");
    const subscription = itemByKind(plan, "subscription");

    expect(path).toMatchObject({
      action: "REUSE",
      canonicalId: canonicalId(10),
      payload: { canonicalPathProgramId: canonicalId(10) },
    });
    expect(subscription).toMatchObject({
      action: "CREATE",
      payload: {
        weeklySessionCommitment: 2,
        cutoverPurchasedUnits: 7,
        canonicalPathProgramId: canonicalId(10),
        sourceScheduleAuthority: "DISCARDED",
      },
    });
    expect(subscription?.issues.map((value) => value.code)).not.toContain("SUBSCRIPTION_CADENCE_MISMATCH");
    expect(plan.items.some((item) => ["center", "learning_space", "running_class", "enrollment", "house_membership"].includes(item.entityKind))).toBe(false);
  });

  it("never creates a canonical Path from a mapped Notion Path", async () => {
    const plan = planNotionWave1AIdentityCommercialCutover(await inventory(), target(false));
    const path = itemByKind(plan, "path_program");
    const subscription = itemByKind(plan, "subscription");

    expect(path?.action).toBe("BLOCKED");
    expect(path?.issues.map((value) => value.code)).toContain("CANONICAL_PATH_TARGET_REQUIRED");
    expect(subscription?.action).toBe("BLOCKED");
    expect(subscription?.issues.map((value) => value.code)).toContain("SUBSCRIPTION_CANONICAL_PATH_TARGET_REQUIRED");
  });

  it("still blocks current Subscription when explicit cutover Service Units are missing", async () => {
    const plan = planNotionWave1AIdentityCommercialCutover(
      await inventory(source({ remainingUnits: null })),
      target(),
    );
    const subscription = itemByKind(plan, "subscription");

    expect(subscription?.action).toBe("BLOCKED");
    expect(subscription?.issues.map((value) => value.code)).toContain("SUBSCRIPTION_REMAINING_UNITS_REQUIRED");
  });

  it("keeps historical Subscription deferred without requiring a current target Path", async () => {
    const plan = planNotionWave1AIdentityCommercialCutover(
      await inventory(source({ historical: true, remainingUnits: null })),
      target(false),
    );
    const subscription = itemByKind(plan, "subscription");

    expect(subscription?.action).toBe("DEFER");
    expect(subscription?.issues.map((value) => value.code)).not.toContain("SUBSCRIPTION_CANONICAL_PATH_TARGET_REQUIRED");
  });

  it("fails closed on duplicate canonical Path targets", async () => {
    const waveInventory = await inventory();
    expect(() => planNotionWave1AIdentityCommercialCutover(waveInventory, {
      legacyMappings: [],
      canonicalPaths: [
        { code: "artchitect", canonicalId: canonicalId(10) },
        { code: "artchitect", canonicalId: canonicalId(11) },
      ],
    })).toThrow("NOTION_WAVE1A_CANONICAL_PATH_CODE_DUPLICATE");
  });
});
