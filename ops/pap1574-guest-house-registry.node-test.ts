/** PAP-1574: exact Guest House Visit source identities, not a grant or route mount. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {PERMISSION_REGISTRY,getPermissionDefinition,isPermissionApplicableToSurface} from "../src/modules/access-control/domain/permission-registry";
import {evaluateFeatureAuthorization,evaluateSurfaceEntitlement} from "../src/modules/access-control/domain/authorization";
import type {AccessPrincipal,EffectiveGrant} from "../src/modules/access-control/domain/types";
import {GUEST_HOUSE_VISIT_PERMISSIONS} from "../src/modules/pinoria/application/guest-house-visit-admission-candidate";
const {READ,TRANSITION,REPLAY}=GUEST_HOUSE_VISIT_PERMISSIONS;
const center=createCanonicalId<"center">(),other=createCanonicalId<"center">(),path=createCanonicalId<"path_program">(),staff=createCanonicalId<"staff_member">();
const principal:AccessPrincipal={userId:createCanonicalId<"access_user">(),staffMemberId:staff,externalProvider:"local_password",externalSubject:"synthetic",email:"qa@example.invalid"};
const resource={centerId:center,targetStaffMemberId:staff};
const grant=(key:string,scope:Partial<Pick<EffectiveGrant,"scopeType"|"scopeId">>={}):EffectiveGrant=>({
 roleId:createCanonicalId<"access_role">(),roleKey:"qa_guest_visit",roleType:"custom",scopeType:"CENTER",scopeId:center,permissionKey:key,surfaceApplicability:"TOS",contextualPolicy:null,...scope
});
void test("canonical registry has exactly two distinct Guest identities, TOS and CENTER only",()=>{
 assert.equal(REPLAY,TRANSITION);assert.notEqual(READ,TRANSITION);
 const defs=PERMISSION_REGISTRY.filter(p=>p.key.startsWith("pinoria.guest_house_visit."));
 assert.deepEqual(defs.map(p=>p.key).sort(),[READ,TRANSITION].sort());
 for(const [key,kind] of [[READ,"read"],[TRANSITION,"mutation"]] as const){
  const d=getPermissionDefinition(key);assert.ok(d);
  assert.equal(d.domain,"pinoria");assert.equal(d.accessKind,kind);
  assert.equal(d.surfaceApplicability,"TOS");assert.deepEqual(d.allowedScopes,["CENTER"]);
  assert.equal(d.contextualPolicy,null);assert.ok(isPermissionApplicableToSurface(d,"TOS"));
  assert.equal(isPermissionApplicableToSurface(d,"BO"),false);
 }
});
void test("read and mutation permissions are independent and never alias Student arrival",()=>{
 for(const key of [READ,TRANSITION]){
  assert.equal(evaluateFeatureAuthorization(principal,key,resource,[grant(key)]).allowed,true);
  for(const grants of [[],[grant("student.arrival.manage")],[grant(key===READ?TRANSITION:READ)]])
   assert.equal(evaluateFeatureAuthorization(principal,key,resource,grants).allowed,false);
 }
});
void test("normal Staff grant must match exact Center, never GLOBAL, PATH, RUNNING_CLASS or missing scope",()=>{
 for(const key of [READ,TRANSITION]){
  const valid=grant(key);
  for(const g of [grant(key,{scopeId:other}),grant(key,{scopeType:"GLOBAL",scopeId:null}),grant(key,{scopeType:"PATH",scopeId:path}),grant(key,{scopeType:"RUNNING_CLASS",scopeId:createCanonicalId<"running_class">()})])
   assert.equal(evaluateFeatureAuthorization(principal,key,resource,[g]).allowed,false);
  assert.equal(evaluateFeatureAuthorization(principal,key,{},[valid]).allowed,false);
  assert.equal(evaluateSurfaceEntitlement(principal,"TOS",resource,[valid],{staffMemberId:staff,active:true}).allowed,true);
  assert.equal(evaluateSurfaceEntitlement(principal,"TOS",resource,[valid],{staffMemberId:staff,active:false}).allowed,false);
  assert.equal(evaluateSurfaceEntitlement(principal,"BO",resource,[valid],{staffMemberId:staff,active:true}).allowed,false);
 }
});
