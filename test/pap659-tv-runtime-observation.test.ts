import {describe, expect, it} from "vitest";
import {bindTvRuntimeObservation, parseTvRuntimeObservation} from "../src/modules/display/domain/tv-runtime-observation";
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
  it("fails closed on missing scope identity, unknown version, forged fields and uncertain asset facts", () => {
    for (const altered of [
      {...valid, sessionId: ""}, {...valid, deviceId: ""}, {...valid, version: 2},
      {...valid, buildDigest: "unknown"}, {...valid, appliedConfigRevision: 0},
      {...valid, assetStatus: "OK"}, {...valid, rendererAcknowledged: true},
    ]) expect(parseTvRuntimeObservation(altered)).toBeNull();
    expect(parseTvRuntimeObservation(null)).toBeNull();
  });
});
