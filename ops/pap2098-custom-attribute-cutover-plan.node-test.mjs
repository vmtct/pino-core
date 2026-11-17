import assert from "node:assert/strict";
import { test } from "node:test";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";
import { planCutover, requireUnchangedCutoverPlan, SHARED_KEY } from "./pap2098-custom-attribute-cutover-plan";
const shared = PERMISSION_REGISTRY.find(p => p.key === SHARED_KEY);
const now = "2026-11-17T01:20:00.000Z";
const legacy = ["identity.parent_custom_attribute.manage","student.custom_attribute.manage"];
const reads = ["team.bo.access","student.profile.view","membership.subscription.view","identity.parent_directory.view"];
function fixture() {
  return {
    environment: "staging",
    identities: legacy.map((key, i) => ({...shared,key,domain:i===0?"identity":"student"})),
    legacyGrantRoleKeys: ["pino-center-manager-staging"],
    role: {id:"synthetic-role",key:"pino-center-manager-staging",type:"custom",status:"active",updatedAt:"2026-11-16T01:00:00.000Z",permissionKeys:[...legacy,...reads,"staff.registration.view"]},
    assignments:[{id:"synthetic-assignment",userId:"synthetic-manager",centerId:"synthetic-center",scopeType:"CENTER",centerKey:"can-tho",status:"active",userStatus:"active",centerStatus:"active",effectiveFrom:"2026-11-16T00:00:00.000Z",effectiveUntil:null}],
    founderBinding:{founderUserId:"synthetic-founder",managerRoleId:"synthetic-role",revision:1,status:"active",permissionKeys:["student.profile.edit","student.intake.create_center"],revision2Rows:0},
  };
}
test("exact proposal preserves all other keys, assignment, old identities and Rev1",()=>{
  const input=fixture(), before=JSON.stringify(input);
  const out=planCutover(PERMISSION_REGISTRY,input,now);
  assert.equal(out.outcome,"PROPOSAL_ONLY");
  assert.equal(out.identity.add.key,SHARED_KEY);
  assert.deepEqual(out.role.permissionKeys,[...reads,"staff.registration.view",SHARED_KEY].sort());
  assert.deepEqual(out.retainLegacyIdentities,legacy);
  assert.equal(out.role.expectedUpdatedAt,input.role.updatedAt);
  assert.deepEqual(out.expectedAssignment,input.assignments[0]);
  assert.equal(out.founderRevision,1);
  assert.equal(out.requiresFreshAdmission,true);
  assert.equal(JSON.stringify(input),before);
});
test("rejects Production, missing or enlarged shared definition, legacy source",()=>{
  const f=fixture();f.environment="production";
  assert.throws(()=>planCutover(PERMISSION_REGISTRY,f,now),/STAGING_ONLY/);
  assert.throws(()=>planCutover(PERMISSION_REGISTRY.filter(p=>p.key!==SHARED_KEY),fixture(),now),/SHARED_SOURCE_CONTRACT/);
  assert.throws(()=>planCutover(PERMISSION_REGISTRY.map(p=>p.key===SHARED_KEY?{...p,allowedScopes:["GLOBAL"]}:p),fixture(),now),/SHARED_SOURCE_CONTRACT/);
  assert.throws(()=>planCutover([...PERMISSION_REGISTRY,...fixture().identities],fixture(),now),/ACTIVE_LEGACY_SOURCE/);
});
test("rejects replay, missing predecessor and duplicate identity",()=>{
  for(const mutate of [s=>s.identities.push(shared),s=>s.identities.pop(),s=>s.identities.push(s.identities[0])]){
    const f=fixture();mutate(f);
    assert.throws(()=>planCutover(PERMISSION_REGISTRY,f,now));
  }
});
test("rejects role or native access drift and extra legacy grant roles",()=>{
  for(const mutate of [s=>s.legacyGrantRoleKeys.push("another-role"),s=>s.role.permissionKeys.shift(),s=>s.role.permissionKeys=s.role.permissionKeys.filter(x=>x!==reads[0]),s=>s.role.type="system",s=>s.role.permissionKeys.push("unknown.key"),s=>s.role.permissionKeys.push(SHARED_KEY)]){
    const f=fixture();mutate(f);
    assert.throws(()=>planCutover(PERMISSION_REGISTRY,f,now));
  }
});
test("rejects global, other Center, expired, future or additional assignments",()=>{
  for(const mutate of [s=>s.assignments[0].scopeType="GLOBAL",s=>s.assignments[0].centerKey="other",s=>s.assignments[0].effectiveUntil=now,s=>s.assignments[0].effectiveFrom="2027-01-01T00:00:00.000Z",s=>s.assignments.push({...s.assignments[0],id:"another"}),s=>s.assignments[0].userStatus="inactive"]){
    const f=fixture();mutate(f);
    assert.throws(()=>planCutover(PERMISSION_REGISTRY,f,now),/ASSIGNMENT_DRIFT/);
  }
});
test("rejects Founder policy revision drift without proposing any activation",()=>{
  for(const mutate of [s=>s.founderBinding.revision=2,s=>s.founderBinding.revision2Rows=1,s=>s.founderBinding.permissionKeys.push(SHARED_KEY)]){
    const f=fixture();mutate(f);
    assert.throws(()=>planCutover(PERMISSION_REGISTRY,f,now),/FOUNDER_REVISION_DRIFT/);
  }
});

test("approved snapshot rejects assignment actor or Center identity change without role timestamp change",()=>{
  const f=fixture(), approved=planCutover(PERMISSION_REGISTRY,f,now);
  assert.deepEqual(requireUnchangedCutoverPlan(approved,PERMISSION_REGISTRY,fixture(),now),approved);
  for(const mutate of [s=>s.assignments[0].userId="other-manager",s=>s.assignments[0].centerId="other-center",s=>s.assignments[0].id="replacement-assignment",s=>s.role.permissionKeys.push("student.profile.edit"),s=>s.founderBinding.founderUserId="other-founder"]){
    const fresh=fixture();mutate(fresh);
    assert.equal(fresh.role.updatedAt,f.role.updatedAt);
    assert.throws(()=>requireUnchangedCutoverPlan(approved,PERMISSION_REGISTRY,fresh,now),/APPROVED_SNAPSHOT_DRIFT/);
  }
});
test("rejects Founder self-role assignment and other bound role",()=>{
  const f=fixture();f.assignments[0].userId=f.founderBinding.founderUserId;
  assert.throws(()=>planCutover(PERMISSION_REGISTRY,f,now),/FOUNDER_REVISION_DRIFT/);
  const g=fixture();g.founderBinding.managerRoleId="other-role";
  assert.throws(()=>planCutover(PERMISSION_REGISTRY,g,now),/FOUNDER_REVISION_DRIFT/);
});