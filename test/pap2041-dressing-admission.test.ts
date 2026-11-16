import { afterEach, describe, expect, it, vi } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";
import { PinoriaDressingAvatarReadService } from "../src/modules/pinoria/application/pinoria-dressing-avatar-read-service";
import { PinoriaTvLogicalVisibilityService } from "../src/modules/pinoria/application/pinoria-tv-logical-visibility-service";
import { PinoriaTvProjectionPolicyService } from "../src/modules/pinoria/application/pinoria-tv-projection-policy-service";
import { WorkforceStaffMemberAccessProofProvider } from "../src/modules/workforce/application/staff-member-access-proof-provider";
import { safeDefaultTvProjectionPolicy } from "../src/modules/pinoria/domain/pinoria-tv-projection-policy";
import { formatHouseAmbientInstanceRef } from "../src/modules/pinoria/domain/house-ambient-instance-ref";
import { dispatchTosTvDressingRead, DRESSING_READ_PATH } from "../src/transport/tos/tos-tv-dressing-read";

const center=createCanonicalId<"center">(),foreign=createCanonicalId<"center">();
const visit=createCanonicalId<"student_visit">(),staff=createCanonicalId<"staff_member">();
const proof={staffMemberId:staff,active:true},principal={staffMemberId:staff,userId:createCanonicalId<"access_user">()} as never;
const body={centerId:center,policyRef:formatHouseAmbientInstanceRef(center),visitId:visit};
const env={DB:{},MEDIA:{}} as never;
const denied=()=>Promise.reject(Object.assign(new Error("denied"),{httpStatus:403}));
function setup() {
  const getProof=vi.spyOn(WorkforceStaffMemberAccessProofProvider.prototype,"getProof").mockResolvedValue(proof);
  const assignment={id:"tvp1-default",originCenterId:null,name:"House",scope:"CENTER" as const,assignedCenterIds:[center],revision:1,createdAt:null,createdByUserId:null,updatedAt:null,updatedByUserId:null};
  const visibility=vi.spyOn(PinoriaTvLogicalVisibilityService.prototype,"get").mockResolvedValue(assignment);
  const policy=safeDefaultTvProjectionPolicy();policy.events.ARRIVAL.enabled=true;
  const versionId=createCanonicalId<"pinoria_tv_config_version">();
  vi.spyOn(PinoriaTvProjectionPolicyService.prototype,"head").mockResolvedValue({active_version_id:versionId} as never);
  const version=vi.spyOn(PinoriaTvProjectionPolicyService.prototype,"version").mockResolvedValue({id:versionId,revision:1,applied:true,configuration:policy});
  const access={authorizeSurface:vi.fn(async()=>{}),authorize:vi.fn(async()=>{})};
  const items=[{itemId:createCanonicalId<"pinoria_item">(),displayName:"Hat",image:{mimeType:"image/png" as const,bytesBase64:"AA=="}}];
  const read=vi.spyOn(PinoriaDressingAvatarReadService.prototype,"read").mockImplementation(async (scope,authorize)=>{
    await authorize(scope);await authorize(scope);return items;
  });
  const call=(requestBody:unknown=body,method="GET",p:typeof proof|null=proof,support=false)=>
    dispatchTosTvDressingRead(env,access,principal,{path:DRESSING_READ_PATH,method,body:requestBody},p,support);
  return {getProof,assignment,visibility,policy,version,access,items,read,call};
}
afterEach(()=>vi.restoreAllMocks());
describe("PAP-2041 logical TV Dressing read admission",()=>{
  it("has exactly one supplemental Center-only TOS permission",()=>{
    expect(PERMISSION_REGISTRY.filter(p=>p.key==="pinoria.tv.dressing.view")).toMatchObject([{accessKind:"read",surfaceApplicability:"TOS",allowedScopes:["CENTER"]}]);
  });
  it("requires both scoped permissions and policy checks twice",async()=>{
    const f=setup();
    expect(await f.call()).toEqual({status:200,body:{data:{...body,items:f.items}}});
    expect(f.getProof).toHaveBeenCalledTimes(2);
    expect(f.access.authorizeSurface).toHaveBeenCalledTimes(2);
    expect(f.access.authorize.mock.calls).toEqual([
      [principal,"pinoria.tv.published.view",{centerId:center}],
      [principal,"pinoria.tv.dressing.view",{centerId:center}],
      [principal,"pinoria.tv.published.view",{centerId:center}],
      [principal,"pinoria.tv.dressing.view",{centerId:center}],
    ]);
    expect(f.visibility).toHaveBeenCalledTimes(2);
  });
  it("rejects support, missing Staff proof, foreign policy, extra raw key and mutations before read",async()=>{
    const f=setup();
    await expect(f.call(body,"GET",proof,true)).rejects.toMatchObject({httpStatus:403});
    await expect(f.call(body,"GET",null)).rejects.toMatchObject({httpStatus:403});
    await expect(f.call({...body,policyRef:formatHouseAmbientInstanceRef(foreign)})).rejects.toMatchObject({httpStatus:403});
    await expect(f.call({...body,selfId:visit})).rejects.toMatchObject({httpStatus:400});
    await expect(f.call({...body,visitId:"bad"})).rejects.toMatchObject({httpStatus:400});
    await expect(f.call(body,"POST")).rejects.toMatchObject({httpStatus:405});
    expect(f.read).not.toHaveBeenCalled();
  });
  it("denies missing supplemental permission and revoked permission during projection",async()=>{
    const f=setup();f.access.authorize.mockImplementationOnce(async()=>{}).mockImplementationOnce(denied);
    await expect(f.call()).rejects.toMatchObject({httpStatus:403});
    f.access.authorize.mockReset().mockImplementationOnce(async()=>{}).mockImplementationOnce(async()=>{}).mockImplementationOnce(async()=>{}).mockImplementationOnce(denied);
    await expect(f.call()).rejects.toMatchObject({httpStatus:403});
  });
  it("denies inactive Staff after media read and removed Center assignment",async()=>{
    const f=setup();f.getProof.mockResolvedValueOnce(proof).mockResolvedValueOnce({...proof,active:false});
    await expect(f.call()).rejects.toMatchObject({httpStatus:403});
    f.visibility.mockResolvedValueOnce(f.assignment).mockResolvedValueOnce({...f.assignment,assignedCenterIds:[foreign]});
    await expect(f.call()).rejects.toMatchObject({httpStatus:404});
  });
  it("respects disabled Arrival or quiet suppression, never uses commerce policy",async()=>{
    const f=setup();f.policy.events.ARRIVAL.enabled=false;
    await expect(f.call()).rejects.toMatchObject({httpStatus:403});
    f.policy.events.ARRIVAL.enabled=true;f.policy.quietMode=true;f.policy.events.ARRIVAL.suppressInQuietMode=true;
    await expect(f.call()).rejects.toMatchObject({httpStatus:403});
  });
});
