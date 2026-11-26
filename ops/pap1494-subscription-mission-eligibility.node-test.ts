/** PAP-1494 / SPEC-UNLOCK: isolated SQLite evidence adapter; no Staging writes. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readSubscriptionSpecialtyMissionGates} from "../src/modules/learning-mission/application/subscription-specialty-mission-eligibility";
const id=(i:number)=>"019a0f22-1111-7111-8111-"+String(i).padStart(12,"0");
const [center,student,path,sub,sub2,otherStudent,otherCenter,otherPath,mA,mB,mBoth,mUnlinked,mWrong,mInactive,mPending,A,B,C,otherSpec]=Array.from({length:19},(_,i)=>id(i+1)) as [string,string,string,string,string,string,string,string,string,string,string,string,string,string,string,string,string,string,string];
const scope={centerId:center,studentId:student,pathProgramId:path,localDate:"2026-11-14"};
function fixture(){
 const s=new DatabaseSync(":memory:");
 s.exec("CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT); CREATE TABLE subscriptions(id TEXT PRIMARY KEY,center_id TEXT,student_profile_id TEXT,path_program_id TEXT,lifecycle TEXT,service_starts_on TEXT,contractual_ends_on TEXT); CREATE TABLE learning_missions(id TEXT PRIMARY KEY,code TEXT,name TEXT,level INTEGER,path_program_id TEXT,status TEXT,reconciliation_status TEXT); CREATE TABLE learning_specialties_v2(id TEXT PRIMARY KEY,path_program_id TEXT,status TEXT); CREATE TABLE learning_specialty_v2_mission_links(specialty_id TEXT,mission_id TEXT); CREATE TABLE learning_specialty_v2_prerequisites(specialty_id TEXT,prerequisite_specialty_id TEXT); CREATE TABLE subscription_specialty_grants(subscription_id TEXT,specialty_id TEXT,effective_from_local_date TEXT,completed INTEGER,completed_at TEXT,PRIMARY KEY(subscription_id,specialty_id));");
 for(const c of [center,otherCenter])s.prepare("INSERT INTO centers VALUES(?,'active')").run(c);
 for(const p of [student,otherStudent])s.prepare("INSERT INTO student_profiles VALUES(?,'ACTIVE')").run(p);
 for(const p of [student,otherStudent])for(const c of [center,otherCenter])s.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(p,c);
 const addSub=(key:string,person=student,c=center,p=path,lifecycle="ACTIVE",start="2026-11-01",end:string|null="2026-12-01")=>s.prepare("INSERT INTO subscriptions VALUES(?,?,?,?,?,?,?)").run(key,c,person,p,lifecycle,start,end);
 addSub(sub);
 for(const m of [mA,mB,mBoth,mUnlinked,mWrong,mInactive,mPending])s.prepare("INSERT INTO learning_missions VALUES(?,?,?,?,?,?,?)").run(m,m,m,1,m===mWrong?otherPath:path,m===mInactive?"INACTIVE":"ACTIVE",m===mPending?"PENDING":"READY");
 s.exec("ALTER TABLE learning_missions ADD COLUMN category TEXT; CREATE VIEW student_profile_identity_view AS SELECT id,status FROM student_profiles");
 for(const x of [A,B,C,otherSpec])s.prepare("INSERT INTO learning_specialties_v2 VALUES(?,?,?)").run(x,x===otherSpec?otherPath:path,"ACTIVE");
 for(const [spec,m] of [[A,mA],[B,mB],[A,mBoth],[B,mBoth],[otherSpec,mUnlinked]] as [string,string][])s.prepare("INSERT INTO learning_specialty_v2_mission_links VALUES(?,?)").run(spec,m);
 for(const p of [A,C])s.prepare("INSERT INTO learning_specialty_v2_prerequisites VALUES(?,?)").run(B,p);
 const grant=(sp:string,subscription=sub,start="2026-11-01",completed=0,at:string|null=null)=>s.prepare("INSERT OR REPLACE INTO subscription_specialty_grants VALUES(?,?,?,?,?)").run(subscription,sp,start,completed,at);
 let reads=0;
 const db={prepare(sql:string){assert.match(sql,/^WITH scope AS/);return{bind(...args:string[]){return{all<T>(){reads++;return Promise.resolve({results:s.prepare(sql).all(...args) as T[]})}}}}}} as unknown as D1Database;
 const read=(ids:readonly string[]= [mA,mB,mBoth,mUnlinked])=>readSubscriptionSpecialtyMissionGates(db,scope,ids);
 return {s,db,addSub,grant,read,reads:()=>reads};
}
void test("PAP-1494 one snapshot, all active same-Path missions; no linked grant is locked, other Path/inactive/pending hidden",async()=>{
 const x=fixture();try{
  const rows=await x.read([mA,mWrong,mInactive,mPending,mUnlinked]);assert.equal(x.reads(),1);
  assert.deepEqual(rows.map(r=>[r.missionId,r.subscriptionResolution,r.specialtyAvailable]),[[mA,"UNIQUE",false],[mUnlinked,"UNIQUE",false]]);
  assert.deepEqual(rows[0]?.lockReasons,[{code:"NO_EFFECTIVE_SPECIALTY_GRANT",relatedId:A}]);
  assert.deepEqual(rows[1]?.lockReasons,[{code:"NO_EFFECTIVE_SPECIALTY_GRANT"}]);
 }finally{x.s.close()}
});
void test("PAP-1494 grant is effective by occurrence date; one qualifying Specialty of multiple links suffices",async()=>{
 const x=fixture();try{
  x.grant(A);x.grant(B,sub,"2026-11-15");
  const rows=await x.read();assert.equal(rows[0]?.specialtyAvailable,true);
  assert.deepEqual(rows[1]?.lockReasons,[{code:"FUTURE_START_DATE",relatedId:B}]);
  assert.equal(rows[2]?.specialtyAvailable,true);
 }finally{x.s.close()}
});
void test("PAP-1494 all manual prerequisites in the same Subscription AND, future completion cannot unlock a prior occurrence",async()=>{
 const x=fixture();try{
  x.grant(B);x.grant(A,sub,"2026-11-01",1,"2026-11-13T02:00:00Z");
  assert.equal((await x.read([mB]))[0]?.specialtyAvailable,false);
  x.addSub(sub2,student,center,otherPath);
  x.grant(C,sub2,"2026-11-01",1,"2026-11-13T02:00:00Z");
  assert.equal((await x.read([mB]))[0]?.specialtyAvailable,false);
  x.grant(C,sub,"2026-11-01",1,"2026-11-14T18:00:00Z");
  assert.equal((await x.read([mB]))[0]?.specialtyAvailable,false);
  x.grant(C,sub,"2026-11-01",1,"2026-11-14T10:00:00Z");
  assert.equal((await x.read([mB]))[0]?.specialtyAvailable,true);
  x.s.prepare("UPDATE learning_specialties_v2 SET status='ARCHIVED' WHERE id=?").run(C);
  assert.equal((await x.read([mB]))[0]?.specialtyAvailable,false);
 }finally{x.s.close()}
});
void test("PAP-1494 two effective ACTIVE same-Path Subscriptions fail closed EVEN if one has a qualifying grant",async()=>{
 const x=fixture();try{
  x.grant(A);x.addSub(sub2);
  const result=(await x.read([mA]))[0];assert.equal(result?.subscriptionResolution,"AMBIGUOUS");assert.equal(result?.specialtyAvailable,false);
  x.s.prepare("UPDATE subscriptions SET lifecycle='DRAFT' WHERE id=?").run(sub2);
  assert.equal((await x.read([mA]))[0]?.specialtyAvailable,true);
  x.s.prepare("UPDATE subscriptions SET lifecycle='ACTIVE',service_starts_on='2026-11-15' WHERE id=?").run(sub2);
  assert.equal((await x.read([mA]))[0]?.specialtyAvailable,true);
  x.s.prepare("UPDATE subscriptions SET contractual_ends_on='2026-11-13' WHERE id=?").run(sub);
  const none=(await x.read([mA]))[0];assert.equal(none?.subscriptionResolution,"NONE");assert.equal(none?.specialtyAvailable,false);
 }finally{x.s.close()}
});
void test("PAP-1494 ignore other Student/Center/Path and null-owned legacy subscriptions",async()=>{
 const x=fixture();try{
  x.addSub(id(30),otherStudent);x.grant(A,id(30));
  x.addSub(id(31),student,otherCenter);x.grant(A,id(31));
  x.addSub(id(32),student,center,otherPath);x.grant(A,id(32));
  x.addSub(id(33));x.s.prepare("UPDATE subscriptions SET center_id=NULL WHERE id=?").run(id(33));x.grant(A,id(33));
  const locked=(await x.read([mA]))[0];assert.equal(locked?.subscriptionResolution,"UNIQUE");assert.equal(locked?.specialtyAvailable,false);
 }finally{x.s.close()}
});
void test("PAP-1494 unpublished linked Specialty, absent Center affiliation or inactive Student cannot unlock",async()=>{
 const x=fixture();try{
  x.grant(A);x.s.prepare("UPDATE learning_specialties_v2 SET status='DRAFT' WHERE id=?").run(A);
  assert.equal((await x.read([mA]))[0]?.specialtyAvailable,false);
  x.s.prepare("UPDATE learning_specialties_v2 SET status='ACTIVE' WHERE id=?").run(A);
  x.s.prepare("DELETE FROM student_center_affiliations WHERE center_id=? AND student_profile_id=?").run(center,student);
  assert.equal((await x.read([mA]))[0]?.subscriptionResolution,"NONE");
  x.s.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(student,center);
  x.s.prepare("UPDATE student_profiles SET status='INACTIVE' WHERE id=?").run(student);
  assert.equal((await x.read([mA]))[0]?.subscriptionResolution,"NONE");
 }finally{x.s.close()}
});
void test("PAP-1494 reject malformed scope/date and duplicate mission IDs before querying",async()=>{
 const x=fixture();try{
  await assert.rejects(readSubscriptionSpecialtyMissionGates(x.db,{...scope,localDate:"2026-02-30"},[mA]),TypeError);
  await assert.rejects(readSubscriptionSpecialtyMissionGates(x.db,scope,[mA,mA]),TypeError);
  assert.deepEqual(await readSubscriptionSpecialtyMissionGates(x.db,scope,[]),[]);
  assert.equal(x.reads(),0);
 }finally{x.s.close()}
});
