import { describe, expect, it } from "vitest";
import { CenterQrPresenceVerifier, encodeCenterQrPayload } from "../src/modules/workforce/application/center-qr-presence-verifier";
import type { CenterPresenceMarker, CenterPresenceMarkerId, CenterPresenceMarkerProvider } from "../src/modules/workforce/domain/center-presence";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const id = "ctrmarker_1234567890" as CenterPresenceMarkerId;
const provider = (marker: CenterPresenceMarker | null): CenterPresenceMarkerProvider => ({ findMarker: () => Promise.resolve(marker) });

describe("WFM-TIME center QR marker verification", () => {
  it("verifies an active marker for the expected Center and action", async () => {
    const centerId = createCanonicalId<"center">();
    const verifier = new CenterQrPresenceVerifier(provider({ id, centerId, status: "ACTIVE", version: 3 }));
    const result = await verifier.verify({ payload: encodeCenterQrPayload(id), expectedCenterId: centerId, action: "CHECK_IN", scannedAt: "2026-09-03T14:00:00.000Z" });
    expect(result).toEqual({ ok: true, evidence: { kind: "CENTER_QR_MARKER", assurance: "MARKER_ONLY", centerId, markerId: id, markerVersion: 3, action: "CHECK_IN", verifiedAt: "2026-09-03T14:00:00.000Z" } });
  });

  it("rejects invalid marker states and Center mismatch", async () => {
    const centerId = createCanonicalId<"center">();
    const otherCenterId = createCanonicalId<"center">();
    const input = { payload: encodeCenterQrPayload(id), expectedCenterId: centerId, action: "CHECK_OUT" as const, scannedAt: "2026-09-03T21:00:00.000Z" };
    await expect(new CenterQrPresenceVerifier(provider(null)).verify(input)).resolves.toEqual({ ok: false, reason: "MARKER_NOT_FOUND" });
    await expect(new CenterQrPresenceVerifier(provider({ id, centerId, status: "REVOKED", version: 1 })).verify(input)).resolves.toEqual({ ok: false, reason: "MARKER_REVOKED" });
    await expect(new CenterQrPresenceVerifier(provider({ id, centerId: otherCenterId, status: "ACTIVE", version: 1 })).verify(input)).resolves.toEqual({ ok: false, reason: "CENTER_MISMATCH" });
    await expect(new CenterQrPresenceVerifier(provider(null)).verify({ ...input, payload: "bad-payload" })).resolves.toEqual({ ok: false, reason: "MALFORMED_QR" });
  });
});
