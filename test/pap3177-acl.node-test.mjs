import {test} from "node:test";
import assert from "node:assert/strict";
import {stationShiftRolePlan,STATION_SHIFT_KEYS,STATION_SHIFT_WORKSPACE_KEY} from "../src/modules/access-control/domain/station-shift-permissions.ts";
import {getPermissionDefinition} from "../src/modules/access-control/domain/permission-registry.ts";
import {eligibleRegistrationStaffRole} from "../src/app/staff-registration-selected-center-policy.ts";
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
test("HO owns PA permissions, copied permissions never authorize a different role",()=>{
 const permissionKeys=["billing.manage",...STATION_SHIFT_KEYS,"student.visit.manage"];
 for(const roleKey of ["pa-staff","pa-staff-copy","founder"])
  assert.equal(eligibleRegistrationStaffRole({roleKey,status:"active",permissionKeys}),roleKey==="pa-staff");
});

test("workspace admission is an explicit Center TOS self read, not an implicit operation grant",()=>{
 const p=getPermissionDefinition(STATION_SHIFT_WORKSPACE_KEY);
 assert.deepEqual([p.allowedScopes,p.surfaceApplicability,p.contextualPolicy,p.accessKind],[["CENTER"],"TOS","SELF_STAFF_ONLY","read"]);
 for(const role of ["manager","pa-staff"])assert(!stationShiftRolePlan(role,[]).includes(STATION_SHIFT_WORKSPACE_KEY));
 assert(!STATION_SHIFT_KEYS.includes(STATION_SHIFT_WORKSPACE_KEY));
});
