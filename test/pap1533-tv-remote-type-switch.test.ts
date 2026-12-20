import {describe,expect,it} from "vitest";
import {
  checkTvRemoteTypeSwitch, parseTvRemoteTypeSwitch,
  type TvRemoteVerifiedDisplay, type TvRemoteVerifiedTarget,
} from "../src/modules/display/domain/tv-remote-type-switch";

const centerId="019b1126-0001-7000-8000-000000000001";
const deviceId="019b1126-0001-7000-8000-000000000002";
const sessionId="019b1126-0001-7000-8000-000000000003";
const displayId="019b1126-0001-7000-8000-000000000004";
const otherCenterId="019b1126-0001-7000-8000-000000000005";
const command={
  version:1,centerId,targetDeviceId:deviceId,expectedSessionId:sessionId,
  nextDisplayId:displayId,expectedRevision:3,idempotencyKey:"PAP1533-test-command-0001",
} as const;
const target:TvRemoteVerifiedTarget={
  centerId,deviceId,sessionId,status:"ACTIVE",revision:3,
};
const display:TvRemoteVerifiedDisplay={
  id:displayId,scopeType:"CENTER",scopeId:centerId,status:"ACTIVE",
  runtimeType:"PINORIA_HOUSE",
};
describe("PAP-1533 / PNR-TV remote type-selection contract",()=>{
  it("accepts only exact v1 fields and genuine canonical IDs",()=>{
    expect(parseTvRemoteTypeSwitch(command)).toEqual(command);
    for(const invalid of [
      {...command,version:2},{...command,centerId:"bad"},
      {...command,targetDeviceId:""},{...command,expectedSessionId:"wrong"},
      {...command,nextDisplayId:undefined},{...command,expectedRevision:-1},
      {...command,expectedRevision:1.5},{...command,idempotencyKey:"tiny"},
      {...command,idempotencyKey:"evil\nrequest"},{...command,token:"MUST_NOT_BE_ACCEPTED"},
      {...command,staffCanOpenAllCenters:true},null,[],
    ])expect(parseTvRemoteTypeSwitch(invalid)).toBeNull();
  });
  it("accepts a live uniquely targeted same-Center Display, but never claims render ACK",()=>{
    const parsed=parseTvRemoteTypeSwitch(command);
    expect(parsed).not.toBeNull();
    expect(checkTvRemoteTypeSwitch(parsed!,target,display)).toBeNull();
    expect(parsed).not.toHaveProperty("rendererAcknowledged");
    expect(parsed).not.toHaveProperty("runtimeToken");
  });
  it("rejects missing, stale, revoked and session-swapped physical targets",()=>{
    expect(checkTvRemoteTypeSwitch(command,null,display)).toBe("TARGET_NOT_READY");
    expect(checkTvRemoteTypeSwitch(command,{...target,status:"STALE"},display)).toBe("TARGET_NOT_READY");
    expect(checkTvRemoteTypeSwitch(command,{...target,status:"REVOKED"},display)).toBe("TARGET_NOT_READY");
    expect(checkTvRemoteTypeSwitch(command,{...target,sessionId:displayId},display)).toBe("TARGET_CHANGED");
    expect(checkTvRemoteTypeSwitch(command,{...target,deviceId:displayId},display)).toBe("TARGET_CHANGED");
    expect(checkTvRemoteTypeSwitch(command,{...target,revision:4},display)).toBe("TARGET_CHANGED");
  });
  it("rejects cross-Center targets and unknown or inactive TV types",()=>{
    expect(checkTvRemoteTypeSwitch(command,{...target,centerId:otherCenterId},display)).toBe("CENTER_MISMATCH");
    expect(checkTvRemoteTypeSwitch(command,target,null)).toBe("DISPLAY_NOT_ALLOWED");
    expect(checkTvRemoteTypeSwitch(command,target,{...display,id:sessionId})).toBe("DISPLAY_NOT_ALLOWED");
    expect(checkTvRemoteTypeSwitch(command,target,{...display,status:"INACTIVE"})).toBe("DISPLAY_NOT_ALLOWED");
    expect(checkTvRemoteTypeSwitch(command,target,{...display,scopeId:otherCenterId})).toBe("CENTER_MISMATCH");
    expect(checkTvRemoteTypeSwitch(command,target,{...display,runtimeType:""})).toBe("DISPLAY_NOT_ALLOWED");
  });
  it("supports a genuinely GLOBAL Display without granting staff cross-Center control",()=>{
    expect(checkTvRemoteTypeSwitch(command,target,{...display,scopeType:"GLOBAL",scopeId:null})).toBeNull();
    expect(checkTvRemoteTypeSwitch(command,target,{...display,scopeType:"GLOBAL",scopeId:otherCenterId})).toBe("DISPLAY_NOT_ALLOWED");
    expect(checkTvRemoteTypeSwitch(command,{...target,centerId:otherCenterId},{...display,scopeType:"GLOBAL",scopeId:null})).toBe("CENTER_MISMATCH");
  });
});
