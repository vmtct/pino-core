import { describe, expect, it } from "vitest";
import { coalesceTeachingWindows, projectTeachingSessionWindows, teachingSessionTimeBasisAllowed } from "../src/modules/workforce/application/effective-work-window-service";

describe("Workforce Teaching Session time basis", () => {
  it("WFTB-002 allows class time only for Teacher-only responsibility", () => {
    expect(teachingSessionTimeBasisAllowed({ hasFrontDesk:false, teacherCount:1 })).toBe(true);
    expect(teachingSessionTimeBasisAllowed({ hasFrontDesk:false, teacherCount:2 })).toBe(true);
    expect(teachingSessionTimeBasisAllowed({ hasFrontDesk:true, teacherCount:1 })).toBe(false);
    expect(teachingSessionTimeBasisAllowed({ hasFrontDesk:false, teacherCount:0 })).toBe(false);
  });

  it("WFTB-004 coalesces touching and overlapping classes but preserves real gaps", () => {
    expect(coalesceTeachingWindows([
      { startsLocal:"2026-10-06T18:00", endsLocal:"2026-10-06T19:00", sourceType:"SESSION", sourceIds:["a"] },
      { startsLocal:"2026-10-06T18:45", endsLocal:"2026-10-06T19:30", sourceType:"SESSION", sourceIds:["b"] },
      { startsLocal:"2026-10-06T19:30", endsLocal:"2026-10-06T20:00", sourceType:"SESSION", sourceIds:["c"] },
      { startsLocal:"2026-10-06T20:30", endsLocal:"2026-10-06T21:00", sourceType:"SESSION", sourceIds:["d"] },
    ])).toEqual([
      { startsLocal:"2026-10-06T18:00", endsLocal:"2026-10-06T20:00", sourceType:"SESSION", sourceIds:["a","b","c"] },
      { startsLocal:"2026-10-06T20:30", endsLocal:"2026-10-06T21:00", sourceType:"SESSION", sourceIds:["d"] },
    ]);
  });
});

  it("WFTB-007 preserves surviving windows but requires reconciliation after partial cancellation", () => {
    expect(projectTeachingSessionWindows([
      {id:"session-a",scheduled_starts_local:"2026-10-06T18:00",scheduled_ends_local:"2026-10-06T19:00",status:"CANCELLED"},
      {id:"session-b",scheduled_starts_local:"2026-10-06T20:00",scheduled_ends_local:"2026-10-06T21:00",status:"SCHEDULED"},
    ])).toEqual({
      windows:[{startsLocal:"2026-10-06T20:00",endsLocal:"2026-10-06T21:00",sourceType:"SESSION",sourceIds:["session-b"]}],
      reconciliationRequired:true,
    });
  });
