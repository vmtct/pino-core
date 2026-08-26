import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { buildReviewedBundle, countScheduledDates, parseCsv, type ReviewConfig } from "../ops/notion-wave1a-reviewed-bundle";

const roots: string[] = [];
const id = (digit: string) => digit.repeat(32);

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "notion-reviewed-bundle-"));
  roots.push(root);
  const data = join(root, "data");
  await mkdir(data);
  const studentBao = id("1"), studentXuan = id("2"), studentMissing = id("3"), parent = id("4");
  const subBao = id("5"), subXuan = id("6"), subMissing = id("7"), bill = id("8"), plan = id("9");
  const pathArt = "a".repeat(32), pathPiano = "b".repeat(32), pathArchitect = "c".repeat(32), pathHouse = "d".repeat(32);
  const link = (entityId: string) => `https://app.notion.com/p/source-${entityId}?pvs=21`;
  await Promise.all([
    writeFile(join(data, "Student sample_all.csv"), [
      "Student Name,Parents ,Date of Birth,Legacy Page ID",
      `Bảo Trân,${link(parent)},01/01/2018,${studentBao}`,
      `Lâm Xuân Thảo,${link(parent)},31/12/2017,${studentXuan}`,
      `Missing DOB,${link(parent)},,${studentMissing}`,
    ].join("\n")),
    writeFile(join(data, "Parent sample_all.csv"), [
      "Name,Students,Mobile,Bills,Contract History,Identity Status,Phone Normalized,Legacy page id",
      `Vũ Vân,${link(studentBao)},0.0,${link(bill)},,Member,,${parent}`,
    ].join("\n")),
    writeFile(join(data, "Path Programs sample_all.csv"), [
      "Name,Path,Active,Legacy page id",
      `Mầm Non - Hội Họa,Little Piner,No,${pathArt}`,
      `Mầm non - Piano,Little Piner,No,${pathPiano}`,
      `Hội Họa Tiểu Học - Nhân Vật,Architect,No,${pathArchitect}`,
      `Piano - Nền Tảng,PianoHouse,Yes,${pathHouse}`,
    ].join("\n")),
    writeFile(join(data, "Product Plan sample_all.csv"), [
      "Name,Length (Week),Session/Week,Legacy page id",
      `12 Tuần,12,,${plan}`,
    ].join("\n")),
    writeFile(join(data, "Bills sample_all.csv"), [
      "Detail,Product Plan,Legacy page id",
      `Reviewed bill,${link(plan)},${bill}`,
    ].join("\n")),
    writeFile(join(data, "Subscription sample_all.csv"), [
      "Name,Action,Bills,Learning Path,Legacy page id,Schedule,Start Date,End Date,Student,Number of Weeks",
      `Bảo Trân - 180926,,${link(bill)},${link(pathArt)},${subBao},"Friday, Monday, Wednesday",29/06/2026,18/09/2026,${link(studentBao)},12`,
      `Lâm Xuân Thảo,,${link(bill)},${link(pathArchitect)},${subXuan},"Saturday, Thursday, Tuesday",14/07/2026,01/10/2026,${link(studentXuan)},12`,
      `Missing DOB,,${link(bill)},${link(pathArt)},${subMissing},"Monday, Wednesday",01/08/2026,30/09/2026,${link(studentMissing)},12`,
    ].join("\n")),
  ]);
  const config: ReviewConfig = {
    asOfLocalDate: "2026-08-26",
    cadenceOverrides: { [subXuan]: { weeklySessionCommitment: 3, basis: "FOUNDER_REVIEW_XUAN_THAO_3_PER_WEEK" } },
    subscriptionSplits: {
      [subBao]: [
        { suffix: "little-piner-art", displayName: "Bảo Trân — Little Piner Art", pathCode: "little-piner-art", scheduleLabels: ["Monday", "Wednesday"], weeklySessionCommitment: 2, basis: "FOUNDER_REVIEW_BAO_TRAN_ART_2_PER_WEEK" },
        { suffix: "little-piner-piano", displayName: "Bảo Trân — Little Piner Piano", pathCode: "little-piner-piano", scheduleLabels: ["Friday"], weeklySessionCommitment: 1, basis: "FOUNDER_REVIEW_BAO_TRAN_PIANO_1_PER_WEEK" },
      ],
    },
    deferredSubscriptionPageIds: {},
    deferredStudentPageIds: {},
    deferredParentPageIds: {},
    reviewFindings: [],
  };
  return { data, config, parent, studentBao, studentMissing };
}

describe("Notion Wave 1A reviewed canonical bundle", () => {
  it("parses quoted CSV and counts cutover sessions inclusively", () => {
    expect(parseCsv('Name,Note\nA,"hello, world"')).toEqual([{ Name: "A", Note: "hello, world" }]);
    expect(countScheduledDates("2026-08-26", "2026-09-16", [1, 3])).toBe(7);
    expect(countScheduledDates("2026-08-26", "2026-09-18", [5])).toBe(4);
    expect(countScheduledDates("2026-08-26", "2026-10-01", [2, 4, 6])).toBe(16);
  });

  it("emits YEAR_ONLY identity, keeps zero-phone Parent, and applies reviewed cadence/split rules", async () => {
    const { data, config, parent, studentBao, studentMissing } = await fixture();
    const result = await buildReviewedBundle(data, config);

    expect(result.students).toContainEqual(expect.objectContaining({ source_page_id: studentBao, birth_year: 2018, birth_month: null, birth_day: null, birth_precision: "YEAR_ONLY" }));
    expect(result.students).toContainEqual(expect.objectContaining({ source_page_id: studentMissing, birth_year: null, birth_month: null, birth_day: null, birth_precision: "UNKNOWN" }));
    expect(result.parents).toContainEqual(expect.objectContaining({ source_page_id: parent, display_name: "Vũ Vân", normalized_phone: null }));
    expect(result.subscriptions).toEqual(expect.arrayContaining([
      expect.objectContaining({ display_name: "Bảo Trân — Little Piner Art", path_code: "little-piner-art", weekly_session_commitment: 2, last_session_date: "2026-09-16", opening_service_units: 7 }),
      expect.objectContaining({ display_name: "Bảo Trân — Little Piner Piano", path_code: "little-piner-piano", weekly_session_commitment: 1, last_session_date: "2026-09-18", opening_service_units: 4 }),
      expect.objectContaining({ display_name: "Lâm Xuân Thảo", path_code: "artchitect", weekly_session_commitment: 3, opening_service_units: 16 }),
    ]));
    expect(result.subscriptions).toContainEqual(expect.objectContaining({ display_name: "Missing DOB", student_source_page_id: studentMissing }));
    expect(result.blockers.map((row) => row.code)).toEqual(expect.arrayContaining(["STUDENT_BIRTH_YEAR_RECONCILIATION_REQUIRED", "PARENT_PHONE_MISSING"]));
    expect(result.blockers.filter((row) => row.severity === "BLOCKER")).toEqual([]);
  });
});
