import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { StaffRegistrationCenterPolicy,PA_REGISTRATION_PERMISSION_KEYS,registrationCenter } from "../src/app/staff-registration-selected-center-policy";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
const id=(n:number)=>"019d1000-0001-7000-8000-"+String(n).padStart(12,"0");
const actorId=parseCanonicalId<"access_user">(id(1)),centerId=registrationCenter(id(2)),requestId=id(3),staffRoleId=id(4),managerRoleId=id(5);
const actor={userId:actorId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local",email:"qa@pino.invalid"} satisfies AccessPrincipal;
const staffKeys=["staff.schedule.view_self","delivery.class_opening.confirm_self"];
function fixture(roleKey="staff", targetKeys:readonly string[]=staffKeys){
 const db=new DatabaseSync(":memory:");
 db.exec(`CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE workforce_staff_registration_requests(id TEXT PRIMARY KEY,selected_center_id TEXT,status TEXT,version INTEGER);
 CREATE TABLE workforce_staff_registration_intake_settings(singleton_key TEXT PRIMARY KEY,enabled INTEGER CHECK(enabled IN (0,1)),updated_at TEXT,version INTEGER);
 CREATE TABLE access_users(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE access_roles(id TEXT PRIMARY KEY,role_key TEXT,status TEXT);
 CREATE TABLE access_permissions(id TEXT PRIMARY KEY,permission_key TEXT UNIQUE);
 CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT,PRIMARY KEY(role_id,permission_id));
 CREATE TABLE access_role_assignments(user_id TEXT,role_id TEXT,scope_type TEXT,scope_id TEXT,status TEXT,effective_from TEXT,effective_until TEXT);
 CREATE TABLE sentinel(id TEXT PRIMARY KEY);`);
 db.prepare("INSERT INTO centers VALUES(?,'active')").run(centerId);
 db.prepare("INSERT INTO workforce_staff_registration_requests VALUES(?,?,'PENDING',1)").run(requestId,centerId);
 db.prepare("INSERT INTO access_users VALUES(?,'active')").run(actorId);
 db.prepare("INSERT INTO access_roles VALUES(?,?,'active'),(?,'manager','active')").run(staffRoleId,roleKey,managerRoleId);
 for(const [key,r] of [...targetKeys.map(k=>[k,staffRoleId]),...["team.bo.access","staff.registration.view","staff.registration.review"].map(k=>[k,managerRoleId])]){
  db.prepare("INSERT INTO access_permissions VALUES(?,?)").run(key!,key!);
  db.prepare("INSERT INTO access_role_permissions VALUES(?,?)").run(r!,key!);
 }
 db.prepare("INSERT INTO access_role_assignments VALUES(?,?,'CENTER',?,'active','2000-01-01T00:00:00.000Z',NULL)").run(actorId,managerRoleId,centerId);
 const adapter={prepare(sql:string){return {bind(...args:string[]){return {run:()=>db.prepare(sql).run(...args)}}}}} as unknown as D1Database;
 const policy=new StaffRegistrationCenterPolicy(adapter,{} as never);
 function run(approve=true){
  const g=policy.prepareReviewCommitGuard(actor,centerId,requestId,1,approve?{roleId:staffRoleId,permissionKeys:targetKeys}:undefined) as unknown as {run():unknown};
  db.exec("BEGIN");
  try{db.exec("INSERT INTO sentinel VALUES('mutation')");g.run();db.exec("COMMIT")}catch(e){db.exec("ROLLBACK");throw e}
 }
 return {db,run};
}
void test("current exact role and grants admit the atomic guard without writing intake",()=>{const {db,run}=fixture();run();assert.equal(db.prepare("SELECT COUNT(*) n FROM sentinel").get()?.n,1);assert.equal(db.prepare("SELECT COUNT(*) n FROM workforce_staff_registration_intake_settings").get()?.n,0);db.close()});
void test("reject does not require a target role",()=>{const {db,run}=fixture();run(false);assert.equal(db.prepare("SELECT COUNT(*) n FROM sentinel").get()?.n,1);db.close()});
const failures=[
 "UPDATE access_users SET status='suspended'",
 "UPDATE centers SET status='inactive'",
 "UPDATE workforce_staff_registration_requests SET version=2",
 "UPDATE workforce_staff_registration_requests SET status='APPROVED'",
 "UPDATE workforce_staff_registration_requests SET selected_center_id=NULL",
 "UPDATE access_role_assignments SET status='removed'",
 "UPDATE access_role_assignments SET effective_until='2000-01-02T00:00:00.000Z'",
 "UPDATE access_role_assignments SET scope_type='GLOBAL',scope_id=NULL",
 "DELETE FROM access_role_permissions WHERE permission_id='staff.registration.review'",
 "UPDATE access_roles SET status='archived' WHERE role_key='staff'",
 "UPDATE access_roles SET role_key='founder' WHERE role_key='staff'",
 "DELETE FROM access_role_permissions WHERE permission_id='delivery.class_opening.confirm_self'",
 "INSERT INTO access_role_permissions SELECT id,'team.bo.access' FROM access_roles WHERE role_key='staff'",
];
for(const change of failures)void test("atomic rollback: "+change,()=>{const {db,run}=fixture();db.exec(change);assert.throws(run,/constraint/i);assert.equal(db.prepare("SELECT COUNT(*) n FROM sentinel").get()?.n,0);assert.equal(db.prepare("SELECT COUNT(*) n FROM workforce_staff_registration_intake_settings").get()?.n,0);db.close()});

void test("PA exact composition and role key admit atomic guard",()=>{
 const {db,run}=fixture("pa-staff",PA_REGISTRATION_PERMISSION_KEYS);
 run(); assert.equal(db.prepare("SELECT COUNT(*) n FROM sentinel").get()?.n,1); db.close();
});
for(const change of [
 "UPDATE access_roles SET role_key='other' WHERE role_key='pa-staff'",
 "UPDATE access_roles SET status='archived' WHERE role_key='pa-staff'",
 "DELETE FROM access_role_permissions WHERE permission_id='billing.manage'",
 "INSERT INTO access_role_permissions SELECT id,'team.bo.access' FROM access_roles WHERE role_key='pa-staff'",
 "UPDATE access_role_assignments SET scope_type='GLOBAL',scope_id=NULL"
])void test("PA atomic rollback: "+change,()=>{
 const {db,run}=fixture("pa-staff",PA_REGISTRATION_PERMISSION_KEYS);
 db.exec(change); assert.throws(run,/constraint/i);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM sentinel").get()?.n,0); db.close();
});
void test("identical PA permissions under other role key do not admit guard",()=>{
 const {db,run}=fixture("other",PA_REGISTRATION_PERMISSION_KEYS);
 assert.throws(run,/constraint/i); db.close();
});

for(const keys of [staffKeys,["staff.schedule.view_self","student.visit.view"]]){
 void test("PA subset chosen in HO stays valid until a concurrent grant changes",()=>{
  const {db,run}=fixture("pa-staff",keys);
  try{run();db.exec("DELETE FROM sentinel");db.exec("DELETE FROM access_role_permissions WHERE role_id IN (SELECT id FROM access_roles WHERE role_key='pa-staff')");
   assert.throws(run,/constraint/i);
  }finally{db.close()}
 });
}
