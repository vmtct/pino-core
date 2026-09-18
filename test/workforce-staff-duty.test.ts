import { describe, expect, it } from "vitest";
import { WorkforceStaffDutyGateService, evaluateStaffDutyGate } from "../src/modules/workforce/application/staff-duty-gate-service";
import type {
  StaffDutyGateAction,
  StaffDutyGateContext,
  StaffDutyObligation,
  StaffDutyObligationSnapshot,
  StaffDutyObligationSource,
} from "../src/modules/workforce/domain/staff-duty";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const NOW = "2026-09-03T12:00:00.000Z";

function context(action: StaffDutyGateAction, mode: "ADVISORY" | "ENFORCED", overrides: Partial<StaffDutyGateContext> = {}): StaffDutyGateContext {
  return {
    action,
    staffMemberId: createCanonicalId<"staff_member">(),
    centerId: createCanonicalId<"center">(),
    workDate: "2026-09-03",
    now: NOW,
    assignmentId: createCanonicalId<"shift_assignment">(),
    ...(action !== "CHECK_IN" ? { timekeepingSessionId: createCanonicalId<"timekeeping_session">() } : {}),
    ...(action === "TIMED_MILESTONE" ? { milestoneRef: "classroom-close-1" } : {}),
    mode,
    ...overrides,
  };
}

function obligation(ctx: StaffDutyGateContext, overrides: Partial<StaffDutyObligation> = {}): StaffDutyObligation {
  const checkIn = ctx.action === "CHECK_IN";
  const timed = ctx.action === "TIMED_MILESTONE";
  return {
    obligationId: "obl-1",
    action: ctx.action,
    kind: checkIn ? "ACKNOWLEDGEMENT" : timed ? "SETTLEMENT" : "SUBMISSION",
    ...(checkIn ? {} : { timekeepingSessionId: ctx.timekeepingSessionId }),
    type: checkIn ? "SHIFT_BRIEFING_ACKNOWLEDGEMENT" : timed ? "LEARNING_SESSION_ATTENDANCE_SETTLEMENT" : "CLASSROOM_DIARY_COMPLETION",
    sourceDomain: checkIn ? "WORKFORCE" : "LEARNING",
    sourceRef: "opaque-1",
    status: "PENDING",
    blocking: true,
    requiredBy: checkIn ? "SHIFT_START" : "LEARNING_OWNER",
    ...(timed ? { milestoneRef: ctx.milestoneRef } : {}),
    resolvedAt: null,
    resolutionRef: null,
    ...overrides,
  };
}

function snapshots(...items: StaffDutyObligationSnapshot[]): StaffDutyObligationSnapshot[] { return items; }

describe("WFM-DUTY F0 staff duty lifecycle gates", () => {
  it("models CHECK_IN as briefing acknowledgement and keeps ADVISORY non-blocking", () => {
    const ctx = context("CHECK_IN", "ADVISORY");
    const result = evaluateStaffDutyGate(ctx, snapshots({ sourceAvailability: "AVAILABLE", sourceDomain: "WORKFORCE", obligations: [obligation(ctx)] }));
    expect(result.allowed).toBe(true);
    expect(result.obligations[0]).toEqual(expect.objectContaining({ kind: "ACKNOWLEDGEMENT", type: "SHIFT_BRIEFING_ACKNOWLEDGEMENT" }));
    expect(result.blockers[0]?.code).toBe("UNRESOLVED_OBLIGATION");
  });

  it("denies ENFORCED CHECK_IN until required briefing is acknowledged", () => {
    const ctx = context("CHECK_IN", "ENFORCED");
    const result = evaluateStaffDutyGate(ctx, snapshots({ sourceAvailability: "AVAILABLE", sourceDomain: "WORKFORCE", obligations: [obligation(ctx)] }));
    expect(result.allowed).toBe(false);
    expect(result.timekeepingSessionId).toBeUndefined();
  });

  it("allows CHECK_IN after briefing and assignment acknowledgements are satisfied", () => {
    const ctx = context("CHECK_IN", "ENFORCED");
    const result = evaluateStaffDutyGate(ctx, snapshots({
      sourceAvailability: "AVAILABLE",
      sourceDomain: "WORKFORCE",
      obligations: [
        obligation(ctx, { status: "SATISFIED", resolutionRef: "ack-1" }),
        obligation(ctx, { obligationId: "obl-2", type: "SHIFT_ASSIGNMENT_ACKNOWLEDGEMENT", sourceRef: "shift-2", status: "SATISFIED", resolutionRef: "ack-2" }),
      ],
    }));
    expect(result.allowed).toBe(true);
    expect(result.blockers).toEqual([]);
  });

  it("surfaces a timed obligation before blockingAt without prematurely blocking", () => {
    const ctx = context("TIMED_MILESTONE", "ENFORCED", { now: "2026-09-03T11:55:00.000Z" });
    const result = evaluateStaffDutyGate(ctx, snapshots({
      sourceAvailability: "AVAILABLE",
      sourceDomain: "LEARNING",
      obligations: [obligation(ctx, { requiredAt: "2026-09-03T11:30:00.000Z", dueAt: "2026-09-03T12:00:00.000Z", blockingAt: "2026-09-03T12:05:00.000Z" })],
    }));
    expect(result.allowed).toBe(true);
    expect(result.obligations).toHaveLength(1);
  });

  it("rejects requiredAt after blockingAt even when dueAt is absent", () => {
    const ctx = context("TIMED_MILESTONE", "ENFORCED");
    const result = evaluateStaffDutyGate(ctx, snapshots({
      sourceAvailability: "AVAILABLE", sourceDomain: "LEARNING",
      obligations: [obligation(ctx, { requiredAt: "2026-09-03T12:10:00.000Z", dueAt: null, blockingAt: "2026-09-03T12:05:00.000Z" })],
    }));
    expect(result.allowed).toBe(false);
    expect(result.blockers).toEqual([expect.objectContaining({ code: "INVALID_OBLIGATION_TIMING" })]);
  });

  it("never defers CHECK_IN acknowledgement beyond the check-in boundary", () => {
    const ctx = context("CHECK_IN", "ENFORCED", { now: "2026-09-03T12:00:00.000Z" });
    const result = evaluateStaffDutyGate(ctx, snapshots({
      sourceAvailability: "AVAILABLE", sourceDomain: "WORKFORCE",
      obligations: [obligation(ctx, { blockingAt: "2026-09-03T12:30:00.000Z" })],
    }));
    expect(result.allowed).toBe(false);
    expect(result.blockers).toEqual([expect.objectContaining({ code: "UNRESOLVED_OBLIGATION" })]);
  });

  it("blocks a timed obligation once blockingAt is reached", () => {
    const ctx = context("TIMED_MILESTONE", "ENFORCED", { now: "2026-09-03T12:05:00.000Z" });
    const result = evaluateStaffDutyGate(ctx, snapshots({
      sourceAvailability: "AVAILABLE",
      sourceDomain: "LEARNING",
      obligations: [obligation(ctx, { dueAt: "2026-09-03T12:00:00.000Z", blockingAt: "2026-09-03T12:05:00.000Z" })],
    }));
    expect(result.allowed).toBe(false);
    expect(result.blockers[0]?.code).toBe("UNRESOLVED_OBLIGATION");
  });

  it("binds TIMED_MILESTONE obligations to the open session and requested milestone", () => {
    const ctx = context("TIMED_MILESTONE", "ENFORCED");
    const wrongMilestone = obligation(ctx, { milestoneRef: "other-milestone" });
    const result = evaluateStaffDutyGate(ctx, snapshots({ sourceAvailability: "AVAILABLE", sourceDomain: "LEARNING", obligations: [wrongMilestone] }));
    expect(result.allowed).toBe(false);
    expect(result.blockers[0]?.code).toBe("INVALID_OBLIGATION_SCOPE");
  });

  it("carries unresolved timed obligations forward into CHECK_OUT as a final enforcement boundary", () => {
    const checkout = context("CHECK_OUT", "ENFORCED", { now: "2026-09-03T13:00:00.000Z" });
    const timedContext = { ...checkout, action: "TIMED_MILESTONE" as const, milestoneRef: "attendance-settle-1" };
    const timed = obligation(timedContext, {
      kind: "SETTLEMENT",
      type: "LEARNING_SESSION_ATTENDANCE_SETTLEMENT",
      milestoneRef: "attendance-settle-1",
      dueAt: "2026-09-03T12:00:00.000Z",
      blockingAt: "2026-09-03T12:05:00.000Z",
    });
    const result = evaluateStaffDutyGate(checkout, snapshots({ sourceAvailability: "AVAILABLE", sourceDomain: "LEARNING", obligations: [timed] }));
    expect(result.allowed).toBe(false);
    expect(result.blockers[0]).toEqual(expect.objectContaining({ code: "UNRESOLVED_OBLIGATION", obligationType: "LEARNING_SESSION_ATTENDANCE_SETTLEMENT" }));
  });
  it("models CHECK_OUT as work submission and closeout evidence", () => {
    const ctx = context("CHECK_OUT", "ENFORCED");
    const result = evaluateStaffDutyGate(ctx, snapshots({
      sourceAvailability: "AVAILABLE",
      sourceDomain: "LEARNING",
      obligations: [
        obligation(ctx),
        obligation(ctx, { obligationId: "obl-2", kind: "EVIDENCE", type: "CLEANUP_EVIDENCE", sourceDomain: "LEARNING", sourceRef: "cleanup-1" }),
      ],
    }));
    expect(result.allowed).toBe(false);
    expect(result.obligations.map((item) => item.kind).sort()).toEqual(["EVIDENCE", "SUBMISSION"]);
  });

  it("allows CHECK_OUT when submissions, evidence, and settlement are satisfied or waived", () => {
    const ctx = context("CHECK_OUT", "ENFORCED");
    const result = evaluateStaffDutyGate(ctx, snapshots({
      sourceAvailability: "AVAILABLE",
      sourceDomain: "LEARNING",
      obligations: [
        obligation(ctx, { status: "SATISFIED", resolutionRef: "diary-1" }),
        obligation(ctx, { obligationId: "obl-2", kind: "SETTLEMENT", type: "LEARNING_SESSION_ATTENDANCE_SETTLEMENT", sourceRef: "attendance-1", status: "WAIVED" }),
      ],
    }));
    expect(result.allowed).toBe(true);
    expect(result.blockers).toEqual([]);
  });

  it("fails closed in ENFORCED mode when a required source is unavailable", () => {
    const ctx = context("TIMED_MILESTONE", "ENFORCED");
    const result = evaluateStaffDutyGate(ctx, snapshots({ sourceAvailability: "UNAVAILABLE", sourceDomain: "LEARNING", obligations: [] }));
    expect(result.allowed).toBe(false);
    expect(result.blockers).toEqual([{ code: "SOURCE_UNAVAILABLE", sourceDomain: "LEARNING" }]);
  });

  it("keeps unavailable sources advisory until enforcement is explicitly enabled", () => {
    const ctx = context("CHECK_OUT", "ADVISORY");
    const result = evaluateStaffDutyGate(ctx, snapshots({ sourceAvailability: "UNAVAILABLE", sourceDomain: "LEARNING", obligations: [] }));
    expect(result.allowed).toBe(true);
    expect(result.unavailableSources).toEqual(["LEARNING"]);
  });

  it("fails closed on malformed or inverted timing metadata", () => {
    const ctx = context("TIMED_MILESTONE", "ENFORCED");
    const malformed = obligation(ctx, { dueAt: "not-a-time" });
    const inverted = obligation(ctx, { sourceRef: "opaque-2", requiredAt: "2026-09-03T12:10:00.000Z", dueAt: "2026-09-03T12:00:00.000Z" });
    const result = evaluateStaffDutyGate(ctx, snapshots({ sourceAvailability: "AVAILABLE", sourceDomain: "LEARNING", obligations: [malformed, inverted] }));
    expect(result.allowed).toBe(false);
    expect(result.blockers.filter((item) => item.code === "INVALID_OBLIGATION_TIMING")).toHaveLength(2);
  });

  it("fails closed on invalid gate context even with empty sources", () => {
    const invalidCheckOut = context("CHECK_OUT", "ENFORCED", { timekeepingSessionId: null });
    expect(evaluateStaffDutyGate(invalidCheckOut, []).blockers[0]?.code).toBe("INVALID_GATE_CONTEXT");
    const invalidCheckIn = context("CHECK_IN", "ENFORCED", { timekeepingSessionId: createCanonicalId<"timekeeping_session">() });
    expect(evaluateStaffDutyGate(invalidCheckIn, []).blockers[0]?.code).toBe("INVALID_GATE_CONTEXT");
    const invalidNow = context("TIMED_MILESTONE", "ENFORCED", { now: "bad-time" });
    expect(evaluateStaffDutyGate(invalidNow, []).allowed).toBe(false);
  });

  it("fails closed on gate/session scope mismatch and false provenance", () => {
    const ctx = context("CHECK_OUT", "ENFORCED");
    const wrongSession = obligation(ctx, { timekeepingSessionId: createCanonicalId<"timekeeping_session">() });
    const falseDomain = obligation(ctx, { sourceRef: "opaque-2", sourceDomain: "WORKFORCE" });
    const result = evaluateStaffDutyGate(ctx, snapshots({ sourceAvailability: "AVAILABLE", sourceDomain: "LEARNING", obligations: [wrongSession, falseDomain] }));
    expect(result.allowed).toBe(false);
    expect(result.blockers.some((item) => item.code === "INVALID_OBLIGATION_SCOPE")).toBe(true);
    expect(result.blockers.some((item) => item.code === "SOURCE_PROVENANCE_MISMATCH")).toBe(true);
  });

  it("fails closed on unknown obligation types only when ENFORCED", () => {
    const enforced = context("CHECK_IN", "ENFORCED");
    expect(evaluateStaffDutyGate(enforced, snapshots({ sourceAvailability: "AVAILABLE", sourceDomain: "WORKFORCE", obligations: [obligation(enforced, { type: "FUTURE_UNKNOWN_MANDATE" })] })).allowed).toBe(false);
    const advisory = context("CHECK_IN", "ADVISORY");
    expect(evaluateStaffDutyGate(advisory, snapshots({ sourceAvailability: "AVAILABLE", sourceDomain: "WORKFORCE", obligations: [obligation(advisory, { type: "FUTURE_UNKNOWN_MANDATE" })] })).allowed).toBe(true);
  });

  it("deduplicates exact replay and rejects conflicting duplicate state", () => {
    const ctx = context("CHECK_OUT", "ENFORCED");
    const same = obligation(ctx, { status: "SATISFIED" });
    const replay = evaluateStaffDutyGate(ctx, snapshots({ sourceAvailability: "AVAILABLE", sourceDomain: "LEARNING", obligations: [same, { ...same, obligationId: "replay" }] }));
    expect(replay.obligations).toHaveLength(1);
    expect(replay.allowed).toBe(true);
    const conflict = evaluateStaffDutyGate(ctx, snapshots({ sourceAvailability: "AVAILABLE", sourceDomain: "LEARNING", obligations: [same, { ...same, obligationId: "conflict", status: "PENDING" }] }));
    expect(conflict.allowed).toBe(false);
    expect(conflict.blockers.some((item) => item.code === "CONFLICTING_OBLIGATION")).toBe(true);
  });

  it("converts source failures into unavailable state without leaking source errors", async () => {
    const ctx = context("CHECK_OUT", "ENFORCED");
    const source: StaffDutyObligationSource = {
      sourceDomain: "LEARNING",
      listForGate: () => Promise.reject(new Error("Diary backend detail must not escape")),
    };
    const result = await new WorkforceStaffDutyGateService([source]).evaluate(ctx);
    expect(result.allowed).toBe(false);
    expect(result.blockers).toEqual([{ code: "SOURCE_UNAVAILABLE", sourceDomain: "LEARNING" }]);
    expect(JSON.stringify(result)).not.toContain("Diary backend detail");
  });
  it("fails closed when an ENFORCED gate omits its mandatory canonical source", () => {
    const checkIn = context("CHECK_IN", "ENFORCED");
    expect(evaluateStaffDutyGate(checkIn, [], ["WORKFORCE"]).blockers).toContainEqual({ code: "SOURCE_UNAVAILABLE", sourceDomain: "WORKFORCE" });
    const timed = context("TIMED_MILESTONE", "ENFORCED");
    expect(evaluateStaffDutyGate(timed, [], ["LEARNING"]).blockers).toContainEqual({ code: "SOURCE_UNAVAILABLE", sourceDomain: "LEARNING" });
  });

  it("rejects a canonical Learning-owned duty type claimed by WORKFORCE", () => {
    const ctx = context("CHECK_OUT", "ENFORCED");
    const forged = obligation(ctx, { type: "CLASSROOM_DIARY_COMPLETION", sourceDomain: "WORKFORCE", sourceRef: "forged-diary" });
    const result = evaluateStaffDutyGate(ctx, snapshots(
      { sourceAvailability: "AVAILABLE", sourceDomain: "LEARNING", obligations: [] },
      { sourceAvailability: "AVAILABLE", sourceDomain: "WORKFORCE", obligations: [forged] },
    ));
    expect(result.allowed).toBe(false);
    expect(result.blockers).toContainEqual(expect.objectContaining({ code: "SOURCE_PROVENANCE_MISMATCH", obligationType: "CLASSROOM_DIARY_COMPLETION", sourceDomain: "WORKFORCE" }));
  });

});