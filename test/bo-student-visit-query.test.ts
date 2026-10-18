import { describe, expect, it } from "vitest";
import { normalizedVisitQuery, type VisitQuery } from "../src/modules/participation/application/bo-student-visit-read-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
const base: VisitQuery = { centerId: createCanonicalId<"center">() };
describe("BO Student Visit query guardrails", () => {
  it("defaults to bounded recent-first pagination", () => {
    expect(normalizedVisitQuery(base)).toEqual({ limit: 25, offset: 0, sort: "checkIn", order: "desc" });
  });
  it("accepts explicit bounded paging and sorting", () => {
    expect(normalizedVisitQuery({ ...base, limit: 100, offset: 100000, sort: "student", order: "asc" }))
      .toEqual({ limit: 100, offset: 100000, sort: "student", order: "asc" });
  });
  it.each([{limit:0},{limit:101},{limit:1.5},{offset:-1},{offset:100001},{offset:0.2},
    {sort:"injected"},{order:"invalid"}])("rejects invalid pagination/sort %j", (override) => {
    expect(() => normalizedVisitQuery({ ...base, ...override } as VisitQuery)).toThrow();
  });
});