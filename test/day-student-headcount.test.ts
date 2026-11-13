import { describe, expect, it } from "vitest";
import { summarizeDayHeadcounts } from "../src/modules/participation/application/day-student-headcount-service";

describe("PAP-1938 / PAP-1934 · BO day roster headcount (Epic PAP-1064)", () => {
  const occurrences = [
    { occurrence: { pathProgramId: "art" }, roster: [
      { studentProfileId: "a" }, { studentProfileId: "a" }, { studentProfileId: "b" }, { studentProfileId: "unknown" },
    ] },
    { occurrence: { pathProgramId: "art" }, roster: [{ studentProfileId: "a" }, { studentProfileId: "c" }] },
    { occurrence: { pathProgramId: "piano" }, roster: [{ studentProfileId: "a" }, { studentProfileId: "c" }] },
  ];
  const gender = new Map<string, string | null>([["a", "MALE"], ["b", "FEMALE"], ["c", "MALE"], ["unknown", null]]);
  const names = new Map([["art", "Little Piner Art"], ["piano", "Piano House"]]);

  it("deduplicates each student per Path/day, preserving cross-Path participation", () => {
    const rows = summarizeDayHeadcounts(occurrences, gender, names);
    expect(rows).toEqual([
      { pathProgramId: "art", pathDisplayName: "Little Piner Art", male: 2, female: 1, unknown: 1, total: 3 },
      { pathProgramId: "piano", pathDisplayName: "Piano House", male: 2, female: 0, unknown: 0, total: 2 },
    ]);
  });
  it("does not guess gender or return a fake zero row for no occurrence", () => {
    expect(summarizeDayHeadcounts([], new Map(), new Map())).toEqual([]);
    expect(summarizeDayHeadcounts([{ occurrence: { pathProgramId: "art" }, roster: [{ studentProfileId: "x" }] }], new Map(), names)[0]).toMatchObject({ male: 0, female: 0, unknown: 1, total: 0 });
  });
});
