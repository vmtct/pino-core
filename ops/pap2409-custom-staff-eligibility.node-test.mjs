/** PAP-2409: isolated test of current onboarding role catalog; no live grants or account operations. */
import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {StaffRegistrationCenterPolicy,registrationCenter} from "../src/app/staff-registration-selected-center-policy.ts";
const id=n=>"00000000-0000-7000-8000-"+String(n).padStart(12,"0");
const center=registrationCenter(id(1)),foreign=registrationCenter(id(2)),roleId=id(3);
const actor={userId:id(4),staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic",email:"qa@pino.invalid"};
test("PAP-2409 custom Staff role must pass ordinary exact-Center composition checks; empty or broad roles remain ineligible",async()=>{
 const db=new DatabaseSync(":memory:");
 try{
  db.exec("CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE access_roles(id TEXT PRIMARY KEY,role_key TEXT,status TEXT,display_name TEXT,role_type TEXT); CREATE TABLE access_permissions(id TEXT PRIMARY KEY,permission_key TEXT); CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT,PRIMARY KEY(role_id,permission_id));");
  db.prepare("INSERT INTO centers VALUES(?,'active'),(?,'active')").run(center,foreign);
  db.prepare("INSERT INTO access_roles VALUES(?,'staff','active','Staff','custom')").run(roleId);
  const adapter={prepare(sql){const s=db.prepare(sql);const bound=(args)=>({first:async()=>s.get(...args)??null,all:async()=>({results:s.all(...args)})});return {...bound([]),bind:(...args)=>bound(args)};}};
  const verify=(_actor,scope)=>{if(_actor.userId!==actor.userId||scope.centerId!==center)throw Error("unauthorized");};
  const access={authorizeSurface:async(a,s,r)=>{assert.equal(s,"BO");verify(a,r)},authorize:async(a,k,r)=>{assert.ok(["staff.registration.view","staff.registration.review"].includes(k));verify(a,r)}};
  const p=new StaffRegistrationCenterPolicy(adapter,access),assignment={roleId,scopeType:"CENTER",scopeId:center};
  assert.deepEqual(await p.listEligibleRoles(actor,center),[]);
  await assert.rejects(p.requireStaffAssignment(center,[assignment]));
  // Synthetic setup represents an independently authorized role composition, not a new provisioning path.
  for(const [n,k] of [[10,"staff.profile.view_self"],[11,"staff.schedule.view_self"]]){
   db.prepare("INSERT INTO access_permissions VALUES(?,?)").run(id(n),k);
   db.prepare("INSERT INTO access_role_permissions VALUES(?,?)").run(roleId,id(n));
  }
  assert.deepEqual(await p.listEligibleRoles(actor,center),[{id:roleId,displayName:"Staff"}]);
  assert.deepEqual(await p.requireStaffAssignment(center,[assignment]),["staff.profile.view_self","staff.schedule.view_self"]);
  await assert.rejects(p.listEligibleRoles(actor,foreign));
  await assert.rejects(p.listEligibleRoles({...actor,externalProvider:"support"},center));
  await assert.rejects(p.requireStaffAssignment(center,[{...assignment,scopeId:foreign}]));
  await assert.rejects(p.requireStaffAssignment(center,[{...assignment,scopeType:"GLOBAL",scopeId:null}]));
  db.prepare("INSERT INTO access_permissions VALUES(?,'team.bo.access')").run(id(12));
  db.prepare("INSERT INTO access_role_permissions VALUES(?,?)").run(roleId,id(12));
  assert.deepEqual(await p.listEligibleRoles(actor,center),[]);
  await assert.rejects(p.requireStaffAssignment(center,[assignment]));
  db.prepare("DELETE FROM access_role_permissions WHERE permission_id=?").run(id(12));
  db.prepare("UPDATE access_roles SET status='archived' WHERE id=?").run(roleId);
  assert.deepEqual(await p.listEligibleRoles(actor,center),[]);
  await assert.rejects(p.requireStaffAssignment(center,[assignment]));
 }finally{db.close()}
});
