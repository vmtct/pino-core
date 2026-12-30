import test from "node:test";
import assert from "node:assert/strict";
import { StaffRegistrationCenterPolicy,eligibleRegistrationStaffRole,PA_REGISTRATION_PERMISSION_KEYS,registrationCenter,STAFF_REGISTRATION_VIEW,STAFF_REGISTRATION_REVIEW } from "../src/app/staff-registration-selected-center-policy";
import { getPermissionDefinition } from "../src/modules/access-control/domain/permission-registry";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
const id=(n:number)=>"019d1000-0001-7000-8000-"+String(n).padStart(12,"0");
const center=registrationCenter(id(1)), other=registrationCenter(id(2));
const principal={userId:parseCanonicalId<"access_user">(id(3)),staffMemberId:null,externalProvider:"local_password",externalSubject:"local",email:"qa@pino.invalid"} satisfies AccessPrincipal;
const roleId=parseCanonicalId<"access_role">(id(4));
const safe=["staff.schedule.view_self","delivery.class_opening.confirm_self"];
const role=(keys:readonly string[],status="active",roleKey="staff")=>({roleKey,status,permissionKeys:keys});
function setup({allowed=true,review=true,active=true,match=true,keys=safe,foreign=false,roleKey="staff"}: {allowed?:boolean;review?:boolean;active?:boolean;match?:boolean;keys?:string[];foreign?:boolean;roleKey?:string}={}){
 const events:string[]=[];
 const db={prepare(sql:string){return {bind(...args:unknown[]){events.push(sql);return {
  first:()=>Promise.resolve(sql.includes("FROM centers")?(active?{present:1}:null):sql.includes("FROM access_roles")?{role_key:roleKey,status:"active"}:sql.includes("WHERE id=? AND selected_center_id=?")?(match&&args[1]===center?{present:1}:null):null),
  all:()=>Promise.resolve(sql.includes("access_role_permissions")?{results:keys.map(permission_key=>({permission_key}))}:{results:[{id:id(5),selected_center_id:foreign?other:args[0],display_label:"QA",submitted_at:"2026-01-01",version:1}]} )
 }}}}} as unknown as D1Database;
 const access={authorizeSurface:(_p:AccessPrincipal,_s:string,r:{centerId?:string})=>{if(!allowed||r.centerId!==center)throw Error("surface denied");return Promise.resolve()},authorize:(_p:AccessPrincipal,key:string,r:{centerId?:string})=>{if(!allowed||r.centerId!==center||key===STAFF_REGISTRATION_REVIEW&&!review)throw Error("grant denied");return Promise.resolve()}};
 return {policy:new StaffRegistrationCenterPolicy(db,access),events};
}
void test("new permissions must be CENTER-only BO",()=>{for(const k of [STAFF_REGISTRATION_VIEW,STAFF_REGISTRATION_REVIEW]){const p=getPermissionDefinition(k);assert.deepEqual(p?.allowedScopes,["CENTER"]);assert.equal(p?.surfaceApplicability,"BO")}});
void test("exact canonical Center required",()=>{for(const v of [null,undefined,"GLOBAL","bad",id(1).toUpperCase()+"x"])assert.throws(()=>registrationCenter(v))});
void test("only self-service TOS roles allowed, deny Founder/BO/broad/unknown",()=>{assert.equal(eligibleRegistrationStaffRole(role(safe)),true);for(const v of [role([]),role(safe,"archived"),role(safe,"active","founder"),role([...safe,"team.bo.access"]),role([...safe,"access.user.manage"]),role([...safe,"student.profile.view"]),role([...safe,"unknown"])])assert.equal(eligibleRegistrationStaffRole(v),false)});
void test("own Center minimal queue, foreign denied before any DB read",async()=>{const {policy,events}=setup();const result=await policy.list(principal,center);assert.deepEqual(Object.keys(result[0]!).sort(),["centerId","displayLabel","id","submittedAt","version"]);assert.match(events[1]!,/selected_center_id=\?/);const x=setup();await assert.rejects(x.policy.list(principal,other));assert.equal(x.events.length,0)});
void test("inactive Center, foreign adapter row and support impersonation refused",async()=>{await assert.rejects(setup({active:false}).policy.list(principal,center));await assert.rejects(setup({foreign:true}).policy.list(principal,center));await assert.rejects(setup().policy.list({...principal,externalProvider:"support"},center))});
void test("review separately granted and against immutable requested Center, including replay",async()=>{assert.equal(await setup().policy.requireReviewTarget(principal,center,id(5)),center);const x=setup({review:false});await assert.rejects(x.policy.requireReviewTarget(principal,center,id(5)));assert.equal(x.events.length,0);await assert.rejects(setup({match:false}).policy.requireReviewTarget(principal,center,id(5)))});
void test("only one Center-bound Staff assignment; no existing account linking",async()=>{const {policy}=setup();const a={roleId,scopeType:"CENTER" as const,scopeId:center};assert.deepEqual(await policy.requireStaffAssignment(center,[a]),safe);for(const assignments of [[],[a,a],[{...a,scopeType:"GLOBAL" as const,scopeId:null}],[{...a,scopeId:other}]])await assert.rejects(policy.requireStaffAssignment(center,assignments));await assert.rejects(policy.requireStaffAssignment(center,[a],id(8)));await assert.rejects(setup({keys:[...safe,"access.role.assign"]}).policy.requireStaffAssignment(center,[a]))});
void test("canonical Staff Center role permits only exact bounded session roster/evidence exceptions",()=>{
  assert.equal(eligibleRegistrationStaffRole(role([...safe,"session.roster.view","session.evidence.submit"])),true);
  for (const key of ["session.attendance.submit","session.learning_owner.manage","billing.manage","tv.launch","access.role.assign","team.bo.access"])
    assert.equal(eligibleRegistrationStaffRole(role([...safe,key])),false);
});

void test("PA eligibility pins identity, capability limits and Center compatibility",()=>{
  const keys=[...PA_REGISTRATION_PERMISSION_KEYS];
  assert.equal(keys.length,68);
  assert.equal(eligibleRegistrationStaffRole(role(keys.reverse(),"active","pa-staff")),true);
  for(const v of [role(keys,"active","another-role"),role(keys,"archived","pa-staff"),role(keys.filter(k=>k!=="staff.schedule.view_self"),"active","pa-staff"),role([...keys,"team.bo.access"],"active","pa-staff"),role([...keys.slice(1),keys[1]!],"active","pa-staff"),role([],"active","pa-staff")])
    assert.equal(eligibleRegistrationStaffRole(v),false);
});
void test("PA assignment is one new same-Center grant only",async()=>{
  const keys=[...PA_REGISTRATION_PERMISSION_KEYS];
  const {policy}=setup({keys,roleKey:"pa-staff"});
  const a={roleId,scopeType:"CENTER" as const,scopeId:center};
  assert.deepEqual(await policy.requireStaffAssignment(center,[a]),keys);
  for(const assignments of [[a,a],[{...a,scopeId:other}],[{...a,scopeType:"GLOBAL" as const,scopeId:null}]])
    await assert.rejects(policy.requireStaffAssignment(center,assignments));
  await assert.rejects(policy.requireStaffAssignment(center,[a],id(8)));
});
