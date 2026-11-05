import { describe, expect, it } from "vitest";
import {
  projectSpecialtyMissionAvailability,
  type SpecialtyEligibilityEvidence,
  type SpecialtyScopedMission,
} from "../src/modules/learning-mission/domain/specialty-mission-availability";

const mission = (overrides: Partial<SpecialtyScopedMission> = {}): SpecialtyScopedMission => ({
  missionId: "mission-1", code: "ART-01", name: "Vẽ hình", level: 1,
  pathProgramId: "art", status: "ACTIVE", reconciliation: "READY",
  assignmentId: null, linkedSpecialtyIds: ["anime"], prerequisiteMissionIds: [], ...overrides,
});
const input = (overrides: Partial<SpecialtyEligibilityEvidence> = {}): SpecialtyEligibilityEvidence => ({
  occurrencePathProgramId: "art", occurrenceLocalDate: "2026-11-05",
  missions: [mission()],
  grantsForVerifiedStudent: [{ specialtyId: "anime", startDate: "2026-11-01" }],
  prerequisitesBySpecialty: new Map([["anime", []]]),
  completedSpecialtyIdsForVerifiedStudent: new Set(),
  completedMissionIdsForVerifiedStudent: new Set(),
  ...overrides,
});
describe("PAP-1494 / SPEC-UNLOCK scoped TOS Mission availability", () => {
  it("keeps all active ready same-Path Missions, available first and code order", () => {
    const list = projectSpecialtyMissionAvailability(input({
      missions: [mission({ missionId: "m2", code: "ART-02", linkedSpecialtyIds: ["not-granted"] }),
        mission({ missionId: "m1", code: "ART-01" })],
    }));
    expect(list.map(x => [x.missionId, x.available])).toEqual([["m1", true], ["m2", false]]);
    expect(list[1]?.lockReasons).toEqual([{ code: "NO_EFFECTIVE_SPECIALTY_GRANT", relatedId: "not-granted" }]);
  });
  it("same-Path Student A granted, Student B not granted: no cross-student leakage", () => {
    expect(projectSpecialtyMissionAvailability(input())[0]?.available).toBe(true);
    const b = projectSpecialtyMissionAvailability(input({ grantsForVerifiedStudent: [] }));
    expect(b[0]?.available).toBe(false);
    expect(b[0]?.lockReasons).toEqual([{ code: "NO_EFFECTIVE_SPECIALTY_GRANT", relatedId: "anime" }]);
  });
  it("future grant locks until actual occurrence date; no fake current unlock", () => {
    const future = projectSpecialtyMissionAvailability(input({
      grantsForVerifiedStudent: [{ specialtyId: "anime", startDate: "2026-11-06" }],
    }));
    expect(future[0]?.lockReasons).toEqual([{ code: "FUTURE_START_DATE", relatedId: "anime" }]);
  });
  it("specialty prerequisite is AND-gated and cannot be bypassed by a grant", () => {
    const policy = new Map([["anime", ["intro", "colors"]]]);
    const base = { prerequisitesBySpecialty: policy };
    const incomplete = projectSpecialtyMissionAvailability(input({
      ...base, completedSpecialtyIdsForVerifiedStudent: new Set(["intro"]),
    }));
    expect(incomplete[0]?.lockReasons).toEqual([{ code: "PREREQUISITE_SPECIALTY_INCOMPLETE", relatedId: "anime" }]);
    const complete = projectSpecialtyMissionAvailability(input({
      ...base, completedSpecialtyIdsForVerifiedStudent: new Set(["intro", "colors"]),
    }));
    expect(complete[0]?.available).toBe(true);
  });
  it("one qualifying effective Specialty grant allows a reused Mission", () => {
    const list = projectSpecialtyMissionAvailability(input({
      missions: [mission({ linkedSpecialtyIds: ["ungranted", "anime", "future"] })],
      grantsForVerifiedStudent: [
        { specialtyId: "future", startDate: "2026-12-01" },
        { specialtyId: "anime", startDate: "2026-11-01" },
      ],
    }));
    expect(list[0]?.available).toBe(true);
    expect(list[0]?.lockReasons).toEqual([]);
  });
  it("Mission prerequisite remains separately enforced even for granted Specialty", () => {
    const locked = projectSpecialtyMissionAvailability(input({
      missions: [mission({ prerequisiteMissionIds: ["prior", "second"] })],
      completedMissionIdsForVerifiedStudent: new Set(["prior"]),
    }));
    expect(locked[0]?.lockReasons).toEqual([
      { code: "MISSION_PREREQUISITE_INCOMPLETE", relatedId: "second" },
    ]);
  });
  it("aggregates multiple lock reasons without enabling a selection", () => {
    const locked = projectSpecialtyMissionAvailability(input({
      missions: [mission({ linkedSpecialtyIds: ["anime", "ungranted"],
        prerequisiteMissionIds: ["prior"] })],
      grantsForVerifiedStudent: [{ specialtyId: "anime", startDate: "2026-11-06" }],
    }));
    expect(locked[0]?.available).toBe(false);
    expect(locked[0]?.lockReasons).toEqual([
      { code: "FUTURE_START_DATE", relatedId: "anime" },
      { code: "NO_EFFECTIVE_SPECIALTY_GRANT", relatedId: "ungranted" },
      { code: "MISSION_PREREQUISITE_INCOMPLETE", relatedId: "prior" },
    ]);
  });
  it("never includes wrong Path, inactive, unreconciled definitions", () => {
    const list = projectSpecialtyMissionAvailability(input({
      missions: [
        mission({ missionId: "art1" }),
        mission({ missionId: "piano1", pathProgramId: "piano" }),
        mission({ missionId: "inactive", status: "INACTIVE" }),
        mission({ missionId: "pending", reconciliation: "PENDING" }),
      ],
    }));
    expect(list.map(x => x.missionId)).toEqual(["art1"]);
  });
  it("fails closed when Student/Center occurrence scope or grants are corrupt", () => {
    expect(() => projectSpecialtyMissionAvailability(input({ occurrenceLocalDate: "2026-02-30" }))).toThrow(TypeError);
    expect(() => projectSpecialtyMissionAvailability(input({ occurrencePathProgramId: "" }))).toThrow(TypeError);
    expect(() => projectSpecialtyMissionAvailability(input({
      grantsForVerifiedStudent: [{ specialtyId: "anime", startDate: "bad-date" }],
    }))).toThrow(TypeError);
  });
  it("does not change caller Mission or grant evidence", () => {
    const scoped = input();
    projectSpecialtyMissionAvailability(scoped);
    expect(scoped.missions[0]?.linkedSpecialtyIds).toEqual(["anime"]);
    expect(scoped.grantsForVerifiedStudent).toEqual([{ specialtyId: "anime", startDate: "2026-11-01" }]);
  });
});
