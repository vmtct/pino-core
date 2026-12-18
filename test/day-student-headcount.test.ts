import { describe, expect, it } from "vitest";
import { hourlyForecast, summarizeDayHeadcounts } from "../src/modules/participation/application/day-student-headcount-service";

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

describe("PAP-2919 hourly forecast", () => {
  const day = "2026-12-22";
  const entry = (start:string, end:string, ...ids:string[]) => ({
    occurrence: {pathProgramId:"LP", localInterval:{startsAt:day+"T"+start,endsAt:day+"T"+end}},
    roster: ids.map(studentProfileId=>({studentProfileId})),
  });
  const run = (entries: ReturnType<typeof entry>[]) => hourlyForecast(day, entries,
    new Map([["a","MALE"],["b","FEMALE"]]), new Map([["LP","Little Piner"]]));
  it("counts each learner once per slot with positive overlap and exclusive ends",()=>{
    const result = run([entry("17:00","18:00","b"),entry("18:00","19:00","a"),
      entry("18:30","19:00:01","a","x"),entry("20:00","21:00","b"),entry("21:00","22:00","a")]);
    expect(result.slots.map(s=>s.rows.map(r=>[r.male,r.female,r.unknown]))).toEqual([[[1,0,1]],[[1,0,1]],[[0,1,0]]]);
    expect(result.incomplete).toBe(false);
  });
  it("distinguishes a valid empty roster from invalid times",()=>{
    expect(run([]).incomplete).toBe(false);
    expect(run([entry("19:00","18:59","a")]).incomplete).toBe(true);
  });
});
