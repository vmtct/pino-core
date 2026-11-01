import {describe,expect,it} from "vitest";
import {bindTvRuntimeObservation,isFreshTvRuntimeObservation,parseTvRuntimeObservation,projectFreshTvRuntimeObservation} from "../src/modules/display/domain/tv-runtime-observation";
const base={
  version:1,sessionId:"display_runtime_session_12345678",
  displayId:"display_definition_12345678",deviceId:"display_device_12345678",
  buildDigest:"a".repeat(64),appliedConfigRevision:2,assetStatus:"READY"
} as const;
const fallback={...base,version:2,configSource:"FALLBACK",appliedConfigRevision:0} as const;
const auth={sessionId:base.sessionId,displayId:base.displayId,deviceId:base.deviceId};
describe("PAP-1251 TV runtime observation compatibility and fallback",()=>{
  it("preserves published v1 bytes and validates genuine fallback v2",()=>{
    expect(parseTvRuntimeObservation(base)).toEqual(base);
    expect(parseTvRuntimeObservation(fallback)).toEqual(fallback);
    expect(bindTvRuntimeObservation(fallback,auth)).toEqual(fallback);
    expect(bindTvRuntimeObservation(fallback,{...auth,deviceId:"display_device_87654321"})).toBeNull();
    expect(bindTvRuntimeObservation(fallback,{...auth,sessionId:"display_runtime_session_87654321"})).toBeNull();
    expect(bindTvRuntimeObservation(fallback,{...auth,displayId:"display_definition_87654321"})).toBeNull();
    expect(bindTvRuntimeObservation(fallback,{...auth,deviceId:null})).toBeNull();
  });
  it("requires a trusted published-config read before admitting fallback",async()=>{
    const {mayPersistTvRuntimeSource}=await import("../src/modules/display/domain/tv-runtime-observation");
    expect(await mayPersistTvRuntimeSource(fallback,()=>Promise.resolve(null))).toBe(true);
    expect(await mayPersistTvRuntimeSource(fallback,()=>Promise.resolve({appliedRevision:1}))).toBe(false);
    await expect(mayPersistTvRuntimeSource(fallback,()=>Promise.reject(new Error("D1 unavailable"))))
      .rejects.toThrow("D1 unavailable");
    // Published v1 behavior is unchanged: Core still requires the v1 positive revision.
    expect(await mayPersistTvRuntimeSource(base,()=>Promise.reject(new Error("should not read")))).toBe(true);
  });
  it("rejects spoofed revision, source, version, extra fields and build digest",()=>{
    for(const invalid of [
      {...base,appliedConfigRevision:0},{...base,appliedConfigRevision:null},
      {...base,configSource:"FALLBACK"},{...fallback,appliedConfigRevision:1},
      {...fallback,appliedConfigRevision:-1},{...fallback,configSource:"PUBLISHED"},
      {...fallback,configSource:"UNKNOWN"},{...fallback,version:3},
      {...fallback,assetStatus:"OK"},{...fallback,rendererAcknowledged:true},
      {...fallback,sessionId:"forged"},{...fallback,deviceId:""},
      {...fallback,buildDigest:"A".repeat(64)},
    ])expect(parseTvRuntimeObservation(invalid)).toBeNull();
  });
  it("projects source only with fresh authenticated session; no ACK",()=>{
    const now=Date.parse("2026-11-01T03:00:00Z"),expiry="2026-11-01T03:01:00Z";
    expect(projectFreshTvRuntimeObservation(fallback,auth,"2026-11-01T02:59:55Z",expiry,now))
      .toEqual({buildDigest:base.buildDigest,configSource:"FALLBACK",appliedConfigRevision:0,assetStatus:"READY"});
    expect(projectFreshTvRuntimeObservation(base,auth,"2026-11-01T02:59:55Z",expiry,now))
      .toEqual({buildDigest:base.buildDigest,configSource:"PUBLISHED",appliedConfigRevision:2,assetStatus:"READY"});
    expect(projectFreshTvRuntimeObservation(fallback,auth,"2026-11-01T02:59:00Z",expiry,now)).toBeNull();
    expect(isFreshTvRuntimeObservation("2026-11-01T03:00:01Z",expiry,now)).toBe(false);
  });
});
