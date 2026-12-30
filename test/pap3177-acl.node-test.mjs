import {test} from "node:test";
import assert from "node:assert/strict";
import {stationShiftRolePlan,STATION_SHIFT_KEYS} from "../src/modules/access-control/domain/station-shift-permissions.ts";
import {getPermissionDefinition} from "../src/modules/access-control/domain/permission-registry.ts";
import {eligibleRegistrationStaffRole,PA_REGISTRATION_PERMISSION_KEYS} from "../src/app/staff-registration-selected-center-policy.ts";
test("station checks only extend Manager and PA with Center TOS self permissions",()=>{
 for(const [i,key] of STATION_SHIFT_KEYS.entries()){
  const p=getPermissionDefinition(key);
  assert.deepEqual([p.allowedScopes,p.surfaceApplicability,p.contextualPolicy,p.accessKind],[["CENTER"],"TOS","SELF_STAFF_ONLY",i?"mutation":"read"]);
 }
 for(const role of ["manager","pa-staff"]){
  const plan=stationShiftRolePlan(role,["staff.schedule.view_self"]);
  assert.equal(plan.length,3);assert.deepEqual(stationShiftRolePlan(role,plan),plan);
 }
 for(const role of ["founder","staff","pa-staff-copy"])assert.throws(()=>stationShiftRolePlan(role,[]));
});
test("PA selection follows HO grants within Center limits",()=>{
 const ok=permissionKeys=>eligibleRegistrationStaffRole({roleKey:"pa-staff",status:"active",permissionKeys});
 const old=PA_REGISTRATION_PERMISSION_KEYS.filter(k=>!STATION_SHIFT_KEYS.includes(k));
 assert.equal(old.length,66);assert.equal(ok(old),true);
 for(const key of PA_REGISTRATION_PERMISSION_KEYS)assert.equal(ok(PA_REGISTRATION_PERMISSION_KEYS.filter(k=>k!==key)),key!=="staff.schedule.view_self",key);
 const next=stationShiftRolePlan("pa-staff",old);
 assert.equal(ok(next),true);assert.equal(ok([...next,"team.bo.access"]),false);
});
