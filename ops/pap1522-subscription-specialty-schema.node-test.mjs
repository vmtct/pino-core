/** PAP-1522 / PAP-1518 + PAP-1519; Epic PAP-1491 SPEC-UNLOCK.
 * Exact local SQLite contract for MIG-0177. No Cloudflare remote writes.
 */
import {test} from "node:test";
import {strict as assert} from "node:assert";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {DatabaseSync} from "node:sqlite";

const name="0177_subscription_specialty_grant_completion.sql";
const sql=readFileSync(new URL("../migrations/"+name,import.meta.url),"utf8");
const sha=()=>createHash("sha256").update(sql).digest("hex");
const id=(i)=>`019a0f22-1111-7111-8111-${String(i).padStart(12,"0")}`;
const actor=id(1),center=id(2),student=id(3),path=id(4);
const subscription=id(5),specialtyA=id(6),specialtyB=id(7),grantA=id(8);
const created="2026-11-10T06:00:00.000Z";
function dbFixture(){
 const db=new DatabaseSync(":memory:");
 db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE access_users(id TEXT PRIMARY KEY);
  CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT NOT NULL);
  CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT NOT NULL);
  CREATE TABLE student_center_affiliations(student_profile_id TEXT NOT NULL,center_id TEXT NOT NULL,PRIMARY KEY(student_profile_id,center_id));
  CREATE TABLE path_programs(id TEXT PRIMARY KEY);
  CREATE TABLE subscriptions(id TEXT PRIMARY KEY,center_id TEXT,student_profile_id TEXT NOT NULL,
    path_program_id TEXT NOT NULL,lifecycle TEXT NOT NULL,
    service_starts_on TEXT,contractual_ends_on TEXT);
  CREATE TABLE learning_specialties_v2(id TEXT PRIMARY KEY,path_program_id TEXT NOT NULL,status TEXT NOT NULL);
  CREATE TABLE learning_specialty_v2_prerequisites(specialty_id TEXT NOT NULL,prerequisite_specialty_id TEXT NOT NULL,
    PRIMARY KEY(specialty_id,prerequisite_specialty_id));
 `);
 db.exec(sql);
 const insert=(table,...values)=>db.prepare(`INSERT INTO ${table} VALUES(${values.map(()=>"?").join(",")})`).run(...values);
 insert("access_users",actor);insert("centers",center,"active");insert("student_profiles",student,"ACTIVE");
 insert("path_programs",path);insert("student_center_affiliations",student,center);
 insert("subscriptions",subscription,center,student,path,"ACTIVE","2026-11-10","2027-11-10");
 insert("learning_specialties_v2",specialtyA,path,"ACTIVE");
 insert("learning_specialties_v2",specialtyB,path,"ACTIVE");
 return {db,insert};
}
function grant(db,grantId,sub,specialty,effective="2026-11-10"){
 db.prepare("INSERT INTO subscription_specialty_grants(id,subscription_id,specialty_id,effective_from_local_date,created_at,created_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,?,?,?,?,?,?)")
 .run(grantId,sub,specialty,effective,created,actor,created,actor);
}
function complete(db,grantId,completed,version=2){
 db.prepare("UPDATE subscription_specialty_grants SET completed=?,completed_at=?,completed_by_user_id=?,version=?,updated_at=?,updated_by_user_id=? WHERE id=?")
 .run(completed,completed?"2026-11-11T07:00:00.000Z":null,completed?actor:null,version,"2026-11-11T07:00:00.000Z",actor,grantId);
}
test("PAP-1522 MIG-0177 is additive and portable with FK clean",()=>{
 const {db}=dbFixture();
 const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'subscription_specialty%' ORDER BY name").all();
 assert.deepEqual(tables.map(x=>x.name),["subscription_specialty_grant_events","subscription_specialty_grants"]);
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 assert.equal(sha().length,64);
 db.close();
});
test("PAP-1522 denies legacy Center-unknown, wrong affiliation, draft/cross-path/catalog stale",()=>{
 const {db,insert}=dbFixture();
 insert("subscriptions",id(21),null,student,path,"ACTIVE","2026-11-10","2027-11-10");
 assert.throws(()=>grant(db,id(22),id(21),specialtyA),/SUBSCRIPTION_SPECIALTY_GRANT_SUBJECT_INVALID/);
 insert("subscriptions",id(23),center,student,path,"DRAFT","2026-11-10","2027-11-10");
 assert.throws(()=>grant(db,id(24),id(23),specialtyA),/SUBSCRIPTION_SPECIALTY_GRANT_SUBJECT_INVALID/);
 insert("learning_specialties_v2",id(25),id(26),"ACTIVE");
 assert.throws(()=>grant(db,id(27),subscription,id(25)),/SUBSCRIPTION_SPECIALTY_GRANT_SUBJECT_INVALID/);
 db.prepare("UPDATE learning_specialties_v2 SET status='DRAFT' WHERE id=?").run(specialtyA);
 assert.throws(()=>grant(db,grantA,subscription,specialtyA),/SUBSCRIPTION_SPECIALTY_GRANT_SUBJECT_INVALID/);
 db.prepare("UPDATE learning_specialties_v2 SET status='ACTIVE' WHERE id=?").run(specialtyA);
 db.prepare("DELETE FROM student_center_affiliations WHERE student_profile_id=?").run(student);
 assert.throws(()=>grant(db,grantA,subscription,specialtyA),/SUBSCRIPTION_SPECIALTY_GRANT_SUBJECT_INVALID/);
 assert.equal(db.prepare("SELECT count(*) n FROM subscription_specialty_grants").get().n,0);
 db.close();
});
test("PAP-1522 prerequisite is manual completed Grant of the exact same Subscription",()=>{
 const {db,insert}=dbFixture();
 db.prepare("INSERT INTO learning_specialty_v2_prerequisites VALUES(?,?)").run(specialtyB,specialtyA);
 assert.throws(()=>grant(db,id(31),subscription,specialtyB),/SUBSCRIPTION_SPECIALTY_PREREQUISITES_INCOMPLETE/);
 grant(db,grantA,subscription,specialtyA);
 assert.throws(()=>grant(db,id(32),subscription,specialtyB),/SUBSCRIPTION_SPECIALTY_PREREQUISITES_INCOMPLETE/);
 complete(db,grantA,1);
 grant(db,id(33),subscription,specialtyB);
 assert.equal(db.prepare("SELECT count(*) n FROM subscription_specialty_grants").get().n,2);
 insert("subscriptions",id(34),center,student,path,"ACTIVE","2026-11-10","2027-11-10");
 assert.throws(()=>grant(db,id(35),id(34),specialtyB),/SUBSCRIPTION_SPECIALTY_PREREQUISITES_INCOMPLETE/);
 db.close();
});
test("PAP-1522 protects dependent Grant 409-equivalent denial, identity, CAS, and no deletes",()=>{
 const {db}=dbFixture();
 db.prepare("INSERT INTO learning_specialty_v2_prerequisites VALUES(?,?)").run(specialtyB,specialtyA);
 grant(db,grantA,subscription,specialtyA);
 complete(db,grantA,1);
 grant(db,id(41),subscription,specialtyB);
 assert.throws(()=>complete(db,grantA,0,3),/SUBSCRIPTION_SPECIALTY_DEPENDENT_GRANT_CONFLICT/);
 assert.equal(db.prepare("SELECT completed,version FROM subscription_specialty_grants WHERE id=?").get(grantA).completed,1);
 assert.throws(()=>db.prepare("UPDATE subscription_specialty_grants SET subscription_id=?,completed=1,completed_at=?,completed_by_user_id=?,version=2,updated_at=?,updated_by_user_id=? WHERE id=?").run(id(42),"2026-11-12T07:00:00.000Z",actor,"2026-11-12T07:00:00.000Z",actor,id(41)),/SUBSCRIPTION_SPECIALTY_IDENTITY_IMMUTABLE/);
 assert.throws(()=>db.prepare("UPDATE subscription_specialty_grants SET version=100 WHERE id=?").run(grantA),/SUBSCRIPTION_SPECIALTY_COMPLETION_CAS_REQUIRED/);
 assert.throws(()=>db.prepare("DELETE FROM subscription_specialty_grants WHERE id=?").run(grantA),/SUBSCRIPTION_SPECIALTY_GRANT_DELETE_DENIED/);
 db.close();
});
test("PAP-1522 exact same-Subscription unique and append-only event audit",()=>{
 const {db}=dbFixture();
 grant(db,grantA,subscription,specialtyA);
 assert.throws(()=>grant(db,id(51),subscription,specialtyA),/UNIQUE constraint failed/);
 db.prepare("INSERT INTO subscription_specialty_grant_events(id,grant_id,action,actor_user_id,resulting_version,payload_json,occurred_at) VALUES(?,?,'GRANT_CREATED',?,1,'{}',?)")
 .run(id(52),grantA,actor,created);
 assert.throws(()=>db.prepare("UPDATE subscription_specialty_grant_events SET payload_json='{\"x\":1}' WHERE id=?").run(id(52)),/SUBSCRIPTION_SPECIALTY_EVENT_IMMUTABLE/);
 assert.throws(()=>db.prepare("DELETE FROM subscription_specialty_grant_events WHERE id=?").run(id(52)),/SUBSCRIPTION_SPECIALTY_EVENT_IMMUTABLE/);
 db.close();
});
