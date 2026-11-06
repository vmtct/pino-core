import { describe, expect, it } from "vitest";
import {
  areSpecialtyPrerequisitesComplete,
  projectSpecialtyProgress,
} from "../src/modules/catalog/domain/specialty-unlock-v2-progress";

describe("PAP-1519 / SPEC-UNLOCK derived completion from externally verified Mission Result IDs", () => {
  it("never auto-completes empty Specialty", () => {
    expect(projectSpecialtyProgress([], new Set()).completionStatus).toBe("NOT_COMPLETED");
    expect(projectSpecialtyProgress([], new Set()).totalDistinctMissionCount).toBe(0);
  });
  it("returns 0/3 and missing IDs without mutating source", () => {
    const ids = ["m1", "m2", "m3"];
    const state = projectSpecialtyProgress(ids, new Set());
    expect(state).toEqual({
      totalDistinctMissionCount: 3, completedDistinctMissionCount: 0,
      missingMissionIds: ["m1", "m2", "m3"], completionStatus: "NOT_COMPLETED",
    });
    expect(ids).toEqual(["m1", "m2", "m3"]);
  });
  it("2/3 remains incomplete despite another unrelated completed Mission", () => {
    const state = projectSpecialtyProgress(["m1", "m2", "m3"], new Set(["m1", "m3", "other"]));
    expect(state.completedDistinctMissionCount).toBe(2);
    expect(state.missingMissionIds).toEqual(["m2"]);
    expect(state.completionStatus).toBe("NOT_COMPLETED");
  });
  it("3/3 true across levels, duplicate references count ONCE", () => {
    const state = projectSpecialtyProgress(["m1", "m2", "m1", "m3"], new Set(["m1", "m2", "m3"]));
    expect(state.totalDistinctMissionCount).toBe(3);
    expect(state.completedDistinctMissionCount).toBe(3);
    expect(state.missingMissionIds).toEqual([]);
    expect(state.completionStatus).toBe("COMPLETED");
  });
  it("Result correction is reflected on each independent read", () => {
    const ids = ["m1", "m2", "m3"];
    const before = new Set(["m1", "m2", "m3"]);
    expect(projectSpecialtyProgress(ids, before).completionStatus).toBe("COMPLETED");
    const after = new Set(["m1", "m3"]);
    expect(projectSpecialtyProgress(ids, after).completionStatus).toBe("NOT_COMPLETED");
  });
  it("requires every prerequisite Specialty to be completed; unlock alone is not evidence", () => {
    expect(areSpecialtyPrerequisitesComplete(["sA", "sB"], new Set(["sA"]))).toBe(false);
    expect(areSpecialtyPrerequisitesComplete(["sA", "sB"], new Set(["sA", "sB"]))).toBe(true);
    expect(areSpecialtyPrerequisitesComplete([], new Set())).toBe(true);
    expect(areSpecialtyPrerequisitesComplete([""], new Set([""]))).toBe(false);
  });
  it("fails closed on corrupt Mission link IDs", () => {
    expect(() => projectSpecialtyProgress(["m1", ""], new Set(["m1"]))).toThrow(TypeError);
  });
});
