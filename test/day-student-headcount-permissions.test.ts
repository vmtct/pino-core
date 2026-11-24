import { describe, expect, it } from "vitest";
import { DayStudentHeadcountService } from "../src/modules/participation/application/day-student-headcount-service";
import type { ClassroomTodayProjection } from "../src/modules/participation/application/session-free-classroom-today-service";

describe("PAP-1938 / PAP-1064 protected per-Classroom headcount lookup", () => {
  it("reads identity/gender only for already-authorized occurrence roster and annotates filtered coverage", async () => {
    const permitted = { occurrence: { pathProgramId: "art" }, roster: [{studentProfileId:"allowed"}] };
    const forbidden = { occurrence: { pathProgramId: "piano" }, roster: [{studentProfileId:"denied"}] };
    const day = { centerId:"center", localDate:"2026-11-16", occurrences:[permitted, forbidden], diagnostics:["BOOKINGS_AND_SWAPS_REQUIRE_SESSION_RETIREMENT"] } as unknown as ClassroomTodayProjection;
    const queried:string[]=[];
    const db = {
      prepare(sql:string) {
        return { bind(...ids:string[]) { queried.push(...ids); return { all() {
          return Promise.resolve({ results: sql.includes("FROM student_profile_identity_view")
            ? [{id:"allowed",gender:"MALE"}]
            : [{id:"art",display_name:"Little Piner Art"}] });
        } }; } };
      },
    } as unknown as D1Database;
    const projected = await new DayStudentHeadcountService(db).project(day, day.occurrences.slice(0,1));
    expect(projected.rows).toEqual([{pathProgramId:"art",pathDisplayName:"Little Piner Art",male:1,female:0,unknown:0,total:1}]);
    expect(queried).not.toContain("denied");
    expect(queried).not.toContain("piano");
    expect(projected.diagnostics).toContain("SCOPE_FILTERED_OCCURRENCES");
    expect(projected.diagnostics).toContain("BOOKINGS_AND_SWAPS_REQUIRE_SESSION_RETIREMENT");
  });
});
