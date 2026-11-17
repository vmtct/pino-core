/** PAP-2043 / PAP-1665 PLT-ATTR: source declaration tests; no live role grant. */
import { describe, expect, it } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { evaluateFeatureAuthorization } from "../src/modules/access-control/domain/authorization";
import { getPermissionDefinition, isPermissionApplicableToSurface, PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";
import type { AccessPrincipal, EffectiveGrant } from "../src/modules/access-control/domain/types";

const keys=["custom_attribute.manage"] as const;
const center=createCanonicalId<"center">(),other=createCanonicalId<"center">();
const actor:AccessPrincipal={userId:createCanonicalId<"access_user">(),staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic",email:"synthetic@example.invalid"};
const roleId=createCanonicalId<"access_role">();
function grant(permissionKey:string,scopeType:EffectiveGrant["scopeType"]="CENTER"):EffectiveGrant{
 return {roleId,roleKey:"synthetic",roleType:"custom",scopeType,scopeId:scopeType==="GLOBAL"?null:center,permissionKey,surfaceApplicability:"BO",contextualPolicy:null};
}

describe("PAP-2043 pilot native action declarations",()=>{
 it("declares one shared BO Center-only mutation and retires old keys",()=>{
  for(const key of keys){
   const p=getPermissionDefinition(key);
   expect(p).toMatchObject({accessKind:"mutation",surfaceApplicability:"BO",allowedScopes:["CENTER"],contextualPolicy:null});
   expect(PERMISSION_REGISTRY.filter(x=>x.key===key)).toHaveLength(1);
   expect(isPermissionApplicableToSurface(p!,"TOS")).toBe(false);
  }
 });
 it("requires an explicit matching permission and Center, never a role name or global grant",()=>{
  for(const key of keys){
   expect(evaluateFeatureAuthorization(actor,key,{centerId:center},[])).toMatchObject({allowed:false});
   expect(evaluateFeatureAuthorization(actor,key,{centerId:center},[grant(key)])).toMatchObject({allowed:true});
   expect(evaluateFeatureAuthorization(actor,key,{centerId:other},[grant(key)])).toMatchObject({allowed:false});
   expect(evaluateFeatureAuthorization(actor,key,{},[grant(key)])).toMatchObject({allowed:false});
   expect(evaluateFeatureAuthorization(actor,key,{centerId:center},[grant(key,"GLOBAL")])).toMatchObject({allowed:false});
   expect(evaluateFeatureAuthorization(actor,key,{centerId:center},[grant("student.profile.edit"),grant("identity.parent.edit"),grant("student.profile.view"),grant("membership.subscription.view"),grant("identity.parent_directory.view")])).toMatchObject({allowed:false});
   for(const otherKey of ["student.custom_attribute.manage","identity.parent_custom_attribute.manage"]){
    expect(getPermissionDefinition(otherKey)).toBeNull();
   expect(evaluateFeatureAuthorization(actor,key,{centerId:center},[grant(otherKey)])).toMatchObject({allowed:false});
   }
  }
 });
 it("does not widen the existing name-only actions",()=>{
  expect(getPermissionDefinition("student.profile.edit")).toMatchObject({displayLabel:"Edit Student name in current Center",allowedScopes:["CENTER"]});
  expect(getPermissionDefinition("identity.parent.edit")).toMatchObject({displayLabel:"Edit Parent name",allowedScopes:["GLOBAL","CENTER"]});
 });
});
