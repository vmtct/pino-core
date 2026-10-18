import { describe, expect, it } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { deriveLearningStaffDutyEvidence } from "../src/modules/participation/application/staff-duty-learning-projection-service";
import { LearningStaffDutyObligationSource } from "../src/modules/workforce/application/staff-duty-source-adapters";

type Roster = Parameters<typeof deriveLearningStaffDutyEvidence>[0];

function roster(): Roster {
  const studentProfileId = createCanonicalId<"student_profile">();
  return {
    entries: [{
      status: "CANDIDATE",
      studentProfileId,
      studentDisplayName: "Student A",
      sources: [{ basis: "RECURRING", sourceId: createCanonicalId<"enrollment">(), sourceType: "ENROLLMENT" }],
    }],
    unresolvedRegistrations: [],
    resolvedParticipations: [{
      studentProfileId,
      studentDisplayName: "Student A",
      participationId: createCanonicalId<"session_participation">(),
      basis: "RECURRING",
      commercialConsequence: "CONSUME_SERVICE_UNIT",
      attendanceId: createCanonicalId<"attendance">(),
      attendanceStatus: "PRESENT",
      attendanceVersion: 1,
      diaryId: createCanonicalId<"classroom_diary">(),
      diaryVersion: 1,
      diaryRecordState: "ACTIVE",
    }],
  };
}

describe("PAP-751 fail-closed Learning Duty evidence", () => {
  it("does not treat empty expected and empty present sets as success", () => {
    const e = deriveLearningStaffDutyEvidence({ entries: [], unresolvedRegistrations: [], resolvedParticipations: [] });
    expect(e).toMatchObject({ attendanceSettled: false, diaryComplete: false, expectedCount: 0, presentCount: 0 });
  });

  it("fails closed for unverified roster even when a legacy participation exists", () => {
    const input = roster();
    input.entries = [];
    expect(deriveLearningStaffDutyEvidence(input)).toMatchObject({ attendanceSettled: false, diaryComplete: false });
  });

  it("fails closed when expected students are unresolved", () => {
    const input = roster();
    input.resolvedParticipations = [];
    expect(deriveLearningStaffDutyEvidence(input)).toMatchObject({ attendanceSettled: false, diaryComplete: false });
  });

  it("fails closed for conflicting roster sources", () => {
    const input = roster();
    const candidate = input.entries[0]!;
    if (candidate.status !== "CANDIDATE") throw new Error("Invalid fixture");
    input.entries = [{
      ...candidate,
      status: "CONFLICT",
      sources: [candidate.sources[0], { basis: "RECURRING", sourceId: createCanonicalId<"enrollment">(), sourceType: "ENROLLMENT" }],
    }];
    expect(deriveLearningStaffDutyEvidence(input)).toMatchObject({ attendanceSettled: false, diaryComplete: false });
  });

  it("fails closed if a confirmed registration has not resolved identity", () => {
    const input = roster();
    input.unresolvedRegistrations = [{
      registrationId: createCanonicalId<"registration">(),
      sessionId: createCanonicalId<"session">(),
    }];
    expect(deriveLearningStaffDutyEvidence(input)).toMatchObject({ attendanceSettled: false, diaryComplete: false });
  });

  it("waives Diary only for a positive roster conclusively settled as ABSENT", () => {
    const input = roster();
    input.resolvedParticipations[0]!.attendanceStatus = "ABSENT";
    expect(deriveLearningStaffDutyEvidence(input)).toMatchObject({ attendanceSettled: true, diaryComplete: true, expectedCount: 1, presentCount: 0 });
    input.resolvedParticipations = [];
    expect(deriveLearningStaffDutyEvidence(input)).toMatchObject({ attendanceSettled: false, diaryComplete: false });
  });

  it("keeps Attendance settled but Diary pending when PRESENT evidence is missing or VOIDED", () => {
    const input = roster();
    input.resolvedParticipations[0]!.diaryId = null;
    input.resolvedParticipations[0]!.diaryRecordState = null;
    expect(deriveLearningStaffDutyEvidence(input)).toMatchObject({ attendanceSettled: true, diaryComplete: false });
    input.resolvedParticipations[0]!.diaryId = createCanonicalId<"classroom_diary">();
    input.resolvedParticipations[0]!.diaryRecordState = "VOIDED";
    expect(deriveLearningStaffDutyEvidence(input).diaryComplete).toBe(false);
  });

  it("preserves genuinely positive legacy evidence until PAP-676 migrates to CLOSED truth", () => {
    expect(deriveLearningStaffDutyEvidence(roster())).toMatchObject({
      attendanceSettled: true, diaryComplete: true, expectedCount: 1, resolvedCount: 1, presentCount: 1,
    });
  });

  it("keeps downstream obligations PENDING and nonblocking for empty evidence", async () => {
    const e = deriveLearningStaffDutyEvidence({ entries: [], unresolvedRegistrations: [], resolvedParticipations: [] });
    const source = new LearningStaffDutyObligationSource({
      listOwnedSessions() {
        return Promise.resolve([{ sessionId: createCanonicalId<"session">(), scheduledEndsAt: "2026-10-18T10:00:00Z", ...e }]);
      },
    });
    const duties = await source.listForGate({
      action: "CHECK_OUT", mode: "ENFORCED", staffMemberId: createCanonicalId<"staff_member">(),
      centerId: createCanonicalId<"center">(), workDate: "2026-10-18",
      timekeepingSessionId: createCanonicalId<"timekeeping_session">(), now: "2026-10-18T10:01:00Z",
    });
    expect(duties).toHaveLength(2);
    expect(duties.every((duty) => duty.status === "PENDING" && duty.blocking === false && duty.resolutionRef === null)).toBe(true);
  });
});
