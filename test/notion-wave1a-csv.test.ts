import { describe, expect, it } from "vitest";

import { buildNotionWave1ASourceFromCsv, deriveRemainingUnits, parseCsv, type NotionWave1ACanonicalCrosswalk, type NotionWave1ACsvBundle } from "../src/ops/notion-wave1a-csv";

const studentId = "11111111111141118111111111111111";
const parentId = "22222222222242228222222222222222";
const pathId = "33333333333343338333333333333333";
const subscriptionId = "44444444444444448444444444444444";
const billId = "55555555555545558555555555555555";
const productPlanId = "66666666666646668666666666666666";

function bundle() {
  return {
    studentsCsv: [
      "Student Name,Parents ,Date of Birth,Subscription Plan,Created Time,Legacy Page ID",
      `Learner A,Parent A (https://app.notion.com/p/Parent-${parentId}?pvs=21),01/01/2018,Sub A (https://app.notion.com/p/Sub-${subscriptionId}?pvs=21),"August 13, 2026 8:44 PM",${studentId}`,
    ].join("\n"),
    parentsCsv: [
      "Name,Students,Mobile,Bills,Contract History,Created Time,Last edited time,Identity Status,Phone Normalized,Legacy page id",
      `Parent A,Learner A (https://app.notion.com/p/Learner-${studentId}?pvs=21),0939980039,Bill A (https://app.notion.com/p/Bill-${billId}?pvs=21),,"August 1, 2026 9:00 AM",,,,${parentId}`,
      `,,,,,,,,,77777777777747778777777777777777`,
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
    productPlansCsv: [
      "Name,Session/Week,Length (Week),Price,Legacy page id",
      `12 weeks,,12,"5,600,000",${productPlanId}`,
    ].join("\n"),
  };
}

function mappedCrosswalk(): NotionWave1ACanonicalCrosswalk {
  return {
    asOfLocalDate: "2026-08-26",
    productPlans: {
      [productPlanId]: {
        displayName: "12 weeks",
        weeklySessionCommitment: 2,
        originalPurchasedUnits: 24,
      },
    },
  };
}

describe("Notion Wave 1A CSV adapter", () => {
  it("maps CSV through explicit canonical crosswalk and discards delivery topology", () => {
    const result = buildNotionWave1ASourceFromCsv(bundle(), mappedCrosswalk());

    expect(result.source.locations).toEqual([]);
    expect(result.source.studios).toEqual([]);
    expect(result.source.runningClasses).toEqual([]);
    expect(result.source.pathPrograms[0]).toMatchObject({ rootPath: "Architect" });
    expect(result.source.productPlans[0]).toMatchObject({ sessionPerWeek: 2, sessionUnits: 24 });
    expect(result.source.subscriptions[0]).toMatchObject({ remainingUnits: 5 });
    expect(result.source.students[0]).toMatchObject({ birthDate: "2018-01-01", birthPrecision: "YEAR_ONLY" });
    expect(result.audit.studentYearOnlyBirthPageIds).toHaveLength(1);
    expect(result.audit.discardedLeadOnlyParentPageIds).toHaveLength(1);
  });

  it("uses property Path as family authority and blocks an unclassified family", () => {
    const input = bundle();
    input.pathProgramsCsv = input.pathProgramsCsv.replace(",Architect,", ",,");
    const result = buildNotionWave1ASourceFromCsv(input, mappedCrosswalk());

    expect(result.source.pathPrograms[0]?.rootPath).toBeNull();
    expect(result.audit.unresolvedPathProgramPageIds).toEqual([
      "33333333-3333-4333-8333-333333333333",
    ]);
  });

  it("splits Little Piner by the reviewed source row name", () => {
    const input = bundle();
    input.pathProgramsCsv = [
      "Name,Path,Active,Legacy page id",
      `Mầm Non - Hội Họa,Little Piner,Yes,${pathId}`,
    ].join("\n");
    const result = buildNotionWave1ASourceFromCsv(input, mappedCrosswalk());
    expect(result.source.pathPrograms[0]?.rootPath).toBe("Little Piner Art");
  });

  it("treats Parent phone 0.0 as missing", () => {
    const input = bundle();
    input.parentsCsv = input.parentsCsv.replace("0939980039", "0.0");
    const result = buildNotionWave1ASourceFromCsv(input, mappedCrosswalk());
    expect(result.source.parents[0]).toMatchObject({ mobile: null, phoneNormalized: null });
  });

  it("ignores Notion Remaining and derives inclusive units from as-of, End Date, schedule, and cadence", () => {
    const result = buildNotionWave1ASourceFromCsv(bundle(), mappedCrosswalk());
    expect(result.source.subscriptions[0]?.remainingUnits).toBe(5);
    expect(deriveRemainingUnits("2026-08-26", "2026-09-10", ["Monday", "Wednesday"], 2)).toBe(5);
    expect(deriveRemainingUnits("2026-08-26", "2026-09-10", ["Monday", "Wednesday", "Friday"], 2)).toBeNull();
  });

  it("keeps unresolved Product Plan as source evidence with null commercial facts", () => {
    const crosswalk = mappedCrosswalk();
    crosswalk.productPlans = {};
    const input: NotionWave1ACsvBundle = bundle();
    delete input.productPlansCsv;
    const result = buildNotionWave1ASourceFromCsv(input, crosswalk);

    expect(result.source.productPlans).toEqual([expect.objectContaining({
      pageId: "66666666-6666-4666-8666-666666666666",
      sessionPerWeek: null,
      sessionUnits: null,
    })]);
    expect(result.audit.unresolvedProductPlanPageIds).toEqual([
      "66666666-6666-4666-8666-666666666666",
    ]);
  });

  it("parses quoted commas and embedded newlines without adding a CSV dependency", () => {
    expect(parseCsv('Name,Note\nA,"hello, world"\nB,"line 1\nline 2"')).toEqual([
      { Name: "A", Note: "hello, world" },
      { Name: "B", Note: "line 1\nline 2" },
    ]);
  });
});
