import {describe, expect, it} from "vitest";
import {bindTvRuntimeObservation, isFreshTvRuntimeObservation, parseTvRuntimeObservation, projectFreshTvRuntimeObservation} from "../src/modules/display/domain/tv-runtime-observation";
const valid = {
  version: 1, sessionId: "display_runtime_session_12345678",
  displayId: "display_definition_12345678", deviceId: "display_device_12345678",
  buildDigest: "a".repeat(64), appliedConfigRevision: 2, assetStatus: "READY",
} as const;
describe("PAP-659 runtime observation intake contract (not persistence or ACK)", () => {
  it("accepts a complete versioned report without inventing a renderer ACK", () => {
    expect(parseTvRuntimeObservation(valid)).toEqual(valid);
  });
  it("rejects reports targeting a different authenticated TV session", () => {
    const auth = {sessionId:valid.sessionId,displayId:valid.displayId,deviceId:valid.deviceId};
    expect(bindTvRuntimeObservation(valid,auth)).toEqual(valid);
    expect(bindTvRuntimeObservation(valid,{...auth,sessionId:"display_runtime_session_87654321"})).toBeNull();
    expect(bindTvRuntimeObservation(valid,{...auth,displayId:"display_definition_87654321"})).toBeNull();
    expect(bindTvRuntimeObservation(valid,{...auth,deviceId:null})).toBeNull();
  });
  it("does not treat stale, future-dated or expired telemetry as live", () => {
    const expiry = "2026-10-21T12:01:00.000Z";
    const now = Date.parse("2026-10-21T12:00:00.000Z");
    expect(isFreshTvRuntimeObservation("2026-10-21T11:59:45.000Z", expiry, now)).toBe(true);
    expect(isFreshTvRuntimeObservation("2026-10-21T11:59:29.000Z", expiry, now)).toBe(false);
    expect(isFreshTvRuntimeObservation("2026-10-21T12:00:01.000Z", expiry, now)).toBe(false);
    expect(isFreshTvRuntimeObservation("invalid", expiry, now)).toBe(false);
    expect(isFreshTvRuntimeObservation("2026-10-21T11:59:29.000Z", expiry, now, 60_000)).toBe(false);
    expect(isFreshTvRuntimeObservation("2026-10-21T11:59:59.000Z", expiry, now, Number.POSITIVE_INFINITY)).toBe(false);
    expect(isFreshTvRuntimeObservation("2026-10-21T11:59:45.000Z", expiry, Date.parse(expiry))).toBe(false);
  });  it("fails closed on missing scope identity, unknown version, forged fields and uncertain asset facts", () => {
    for (const altered of [
      {...valid, sessionId: ""}, {...valid, deviceId: ""}, {...valid, version: 2},
      {...valid, buildDigest: "unknown"}, {...valid, buildDigest: "A".repeat(64)},
      {...valid, appliedConfigRevision: 0},
      {...valid, assetStatus: "OK"}, {...valid, rendererAcknowledged: true},
    ]) expect(parseTvRuntimeObservation(altered)).toBeNull();
    expect(parseTvRuntimeObservation(null)).toBeNull();
  });
  it("projects only fresh authenticated diagnostics and never claims renderer ACK", () => {
    const auth = {sessionId:valid.sessionId,displayId:valid.displayId,deviceId:valid.deviceId};
    const expiry = "2026-10-21T12:01:00Z";
    const now = Date.parse("2026-10-21T12:00:00Z");
    const projected = projectFreshTvRuntimeObservation(valid,auth,"2026-10-21T11:59:50Z",expiry,now);
    expect(projected).toEqual({buildDigest:valid.buildDigest,configSource:"PUBLISHED",appliedConfigRevision:2,assetStatus:"READY"});
    expect(projected).not.toHaveProperty("rendererAcknowledged");
    expect(projectFreshTvRuntimeObservation(valid,auth,"2026-10-21T11:59:29Z",expiry,now)).toBeNull();
    expect(projectFreshTvRuntimeObservation(valid,{...auth,deviceId:null},"2026-10-21T11:59:50Z",expiry,now)).toBeNull();
  });});
