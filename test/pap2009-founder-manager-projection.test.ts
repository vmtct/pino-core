// PAP-2009: local pure projection regression; no runtime or live access mutations.
import { describe,expect,it } from "vitest";
import { projectFounderManagerCenterGrants } from "../src/modules/access-control/domain/founder-manager-projection";
import { evaluateFeatureAuthorization } from "../src/modules/access-control/domain/authorization";
import type { AccessPrincipal,EffectiveGrant } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const managerRoleId=createCanonicalId<"access_role">();
const founderRoleId=createCanonicalId<"access_role">();
const otherRoleId=createCanonicalId<"access_role">();
const a=createCanonicalId<"center">(),b=createCanonicalId<"center">(),c=createCanonicalId<"center">();
const principal:AccessPrincipal={userId:createCanonicalId<"access_user">(),staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic",email:"pap2009@pino.invalid"};
function grant(roleId:EffectiveGrant["roleId"],permissionKey:string,roleType:EffectiveGrant["roleType"]="custom",roleKey="custom"):EffectiveGrant{
  return {roleId,permissionKey,roleType,roleKey,scopeType:"GLOBAL",scopeId:null,surfaceApplicability:"BO",contextualPolicy:null};
}
const founder=grant(founderRoleId,"student.profile.edit","system","founder");
const manager=grant(managerRoleId,"student.profile.edit");
const base={principal,activeUser:true,grants:[founder,manager],admittedManagerRoleId:managerRoleId,activeCenterIds:[a,b]};

describe("PAP-2009 Founder Manager projection",()=>{
  it("projects admitted Manager Center-only key to active Centers and no others",()=>{
    const result=projectFounderManagerCenterGrants(base);
    expect(result.map(g=>g.scopeId)).toEqual([a,b]);
    for(const centerId of [a,b])expect(evaluateFeatureAuthorization(principal,manager.permissionKey,{centerId},result).allowed).toBe(true);
    expect(evaluateFeatureAuthorization(principal,manager.permissionKey,{centerId:c},result).allowed).toBe(false);
    expect(evaluateFeatureAuthorization(principal,manager.permissionKey,{},result).allowed).toBe(false);
  });
  it("requires active actor and protected GLOBAL SYSTEM Founder",()=>{
    expect(projectFounderManagerCenterGrants({...base,activeUser:false})).toEqual([]);
    expect(projectFounderManagerCenterGrants({...base,grants:[manager]})).toEqual([]);
    expect(projectFounderManagerCenterGrants({...base,grants:[{...founder,roleType:"custom"},manager]})).toEqual([]);
    expect(projectFounderManagerCenterGrants({...base,grants:[{...founder,scopeType:"CENTER",scopeId:a},manager]})).toEqual([]);
  });
  it("requires explicit role identity rather than matching role name or permission",()=>{
    expect(projectFounderManagerCenterGrants({...base,admittedManagerRoleId:null})).toEqual([]);
    expect(projectFounderManagerCenterGrants({...base,admittedManagerRoleId:otherRoleId})).toEqual([]);
    expect(projectFounderManagerCenterGrants({...base,grants:[founder,{...manager,scopeType:"CENTER",scopeId:a}]})).toEqual([]);
  });
  it("does not inherit unknown, Staff-self, GLOBAL or unadmitted keys",()=>{
    const grants=[founder,manager,grant(managerRoleId,"staff.profile.view_self"),grant(managerRoleId,"access.role.assign"),grant(managerRoleId,"not.registered"),grant(otherRoleId,"student.intake.create_center")];
    expect(new Set(projectFounderManagerCenterGrants({...base,grants}).map(g=>g.permissionKey))).toEqual(new Set([manager.permissionKey]));
  });
  it("reflects active Center and role membership changes without cached copies",()=>{
    expect(projectFounderManagerCenterGrants({...base,activeCenterIds:[a,c,a]}).map(g=>g.scopeId)).toEqual([a,c]);
    expect(projectFounderManagerCenterGrants({...base,grants:[founder]})).toEqual([]);
    expect(projectFounderManagerCenterGrants({...base,activeCenterIds:[]})).toEqual([]);
  });
});
