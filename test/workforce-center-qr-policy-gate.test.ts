import { describe, expect, it } from "vitest";
import { CenterQrPresenceVerifier, encodeCenterQrPayload } from "../src/modules/workforce/application/center-qr-presence-verifier";
import { CenterQrTimekeepingPolicyGate } from "../src/modules/workforce/application/center-qr-timekeeping-policy-gate";
import type { TimekeepingPolicyGate } from "../src/modules/workforce/application/timekeeping-service";
import type { CenterPresenceMarkerId, CenterPresenceMarkerProvider } from "../src/modules/workforce/domain/center-presence";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const markerId = "ctrmarker_1234567890" as CenterPresenceMarkerId;

function baseInput() {
  const centerId = createCanonicalId<"center">();
  return {
    action: "CHECK_IN" as const,
    userId: createCanonicalId<"access_user">(),
    staffMemberId: createCanonicalId<"staff_member">(),
    centerId,
    now: "2026-09-03T14:00:00.000Z",
    workDate: "2026-09-03",
    currentSession: null,
    assignment: null,
  };
}

describe("WFM-TIME Center QR policy gate", () => {
  it("requires QR when configured and forwards only verified normalized evidence", async () => {
    const input = baseInput();
    const seen: Array<Parameters<TimekeepingPolicyGate["decide"]>[0]> = [];
    const downstream: TimekeepingPolicyGate = { decide: (value) => { seen.push(value); return Promise.resolve({ allowed: true }); } };
    const markers: CenterPresenceMarkerProvider = { findMarker: () => Promise.resolve({ id: markerId, centerId: input.centerId, status: "ACTIVE", version: 2 }) };
    const gate = new CenterQrTimekeepingPolicyGate(new CenterQrPresenceVerifier(markers), downstream, { requireFor: new Set(["CHECK_IN", "CHECK_OUT"]) });

    await expect(gate.decide({ ...input, evidence: { centerPresence: { forged: true } } })).resolves.toEqual({ allowed: false, reason: "CENTER_QR_REQUIRED" });
    await expect(gate.decide({ ...input, evidence: { centerQrPayload: encodeCenterQrPayload(markerId), centerPresence: { forged: true }, deviceHint: "ios" } })).resolves.toEqual({ allowed: true });

    expect(seen).toHaveLength(1);
    expect(seen[0]?.evidence).toMatchObject({
      deviceHint: "ios",
      centerPresence: {
        kind: "CENTER_QR_MARKER",
        assurance: "MARKER_ONLY",
        centerId: input.centerId,
        markerId,
        markerVersion: 2,
        action: "CHECK_IN",
      },
    });
    expect(seen[0]?.evidence).not.toHaveProperty("centerQrPayload");
  });

  it("denies invalid QR before downstream policy", async () => {
    const input = baseInput();
    let downstreamCalls = 0;
    const downstream: TimekeepingPolicyGate = { decide: () => { downstreamCalls += 1; return Promise.resolve({ allowed: true }); } };
    const markers: CenterPresenceMarkerProvider = { findMarker: () => Promise.resolve(null) };
    const gate = new CenterQrTimekeepingPolicyGate(new CenterQrPresenceVerifier(markers), downstream, { requireFor: new Set(["CHECK_IN"]) });

    await expect(gate.decide({ ...input, evidence: { centerQrPayload: encodeCenterQrPayload(markerId) } })).resolves.toEqual({ allowed: false, reason: "CENTER_QR_MARKER_NOT_FOUND" });
    expect(downstreamCalls).toBe(0);
  });
});
