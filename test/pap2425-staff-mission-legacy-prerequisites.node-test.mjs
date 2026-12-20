import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {readStaffMissionLegacyPrerequisites} from '../src/modules/learning-mission/application/staff-mission-legacy-prerequisites.ts';
const id=n=>'01990000-0000-7000-8000-'+String(n).padStart(12,'0');
const staff=id(1),other=id(2),actor=id(3),module=id(4),version=id(5),assignment=id(6),qualification=id(7);
const now='2026-11-28T09:10:00.000Z',past='2026-01-01T00:00:00.000Z';
const input={staffMemberId:staff,requiredLegacyVersionIds:[version]};
function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec('PRAGMA foreign_keys=ON; CREATE TABLE access_users(id TEXT PRIMARY KEY); CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY);');
 sql.exec(readFileSync(new URL('../migrations/0067_workforce_internal_training_f0.sql',import.meta.url),'utf8'));
 for(const s of [staff,other])sql.prepare('INSERT INTO workforce_staff_members VALUES(?)').run(s);
 sql.prepare('INSERT INTO access_users VALUES(?)').run(actor);
 sql.prepare("INSERT INTO workforce_training_modules(id,module_key,status,created_by_user_id,created_at,updated_at) VALUES(?,?,'PUBLISHED',?,?,?)").run(module,'legacy-training',actor,past,past);
 sql.prepare(`INSERT INTO workforce_training_module_versions(id,module_id,version_number,status,title,lessons_json,qualification_code,published_at,created_at,updated_at)
 VALUES(?,?,1,'PUBLISHED','Training','[]','QUAL-A',?,?,?)`).run(version,module,past,past,past);
 sql.prepare(`INSERT INTO workforce_training_assignments(id,staff_member_id,module_version_id,status,assignment_reason,assigned_by_user_id,assigned_at,completed_at,updated_at)
 VALUES(?,?,?,'COMPLETED','legacy',?,?,?,?)`).run(assignment,staff,version,actor,past,past,past);
 sql.prepare(`INSERT INTO workforce_staff_qualifications(id,staff_member_id,qualification_code,source_assignment_id,status,granted_by_user_id,granted_at,expires_at)
 VALUES(?,?,?,?,'ACTIVE',?,?,?)`).run(qualification,staff,'QUAL-A',assignment,actor,past,'2099-01-01T00:00:00.000Z');
 class Stmt{
   constructor(query,args=[]){this.query=query;this.args=args}
   bind(...args){return new Stmt(this.query,args)}
   all(){return Promise.resolve({results:sql.prepare(this.query).all(...this.args)})}
   check(){return sql.prepare(this.query).get(...this.args)}
 }
 const db={prepare:q=>new Stmt(q)};
 const read=(request=input)=>readStaffMissionLegacyPrerequisites(db,request,()=>new Date(now));
 return {sql,read};
}
test('exact mapped legacy source evidence and transaction guard',async()=>{
 const x=fixture();try{
   const p=await x.read();
   assert.deepEqual(p.evidence,[{legacyModuleVersionId:version,sourceAssignmentId:assignment,qualificationId:qualification,qualificationCode:'QUAL-A',grantedAt:past,expiresAt:'2099-01-01T00:00:00.000Z'}]);
   assert.equal(p.assertion.check().guard_ok,1);
   x.sql.prepare("UPDATE workforce_staff_qualifications SET status='REVOKED',revoked_at=? WHERE id=?").run(now,qualification);
   assert.throws(()=>p.assertion.check(),/malformed JSON/);
   await assert.rejects(()=>x.read(),/PREREQUISITE_REQUIRED/);
 }finally{x.sql.close()}
});
test('wrong staff, missing mapping, duplicate requirements and retired source fail closed',async()=>{
 const x=fixture();try{
   await assert.rejects(()=>x.read({...input,staffMemberId:other}),/PREREQUISITE_REQUIRED/);
   await assert.rejects(()=>x.read({...input,requiredLegacyVersionIds:[id(99)]}),/SOURCE_MISSING/);
   await assert.rejects(()=>x.read({...input,requiredLegacyVersionIds:[version,version]}),/POLICY_INVALID/);
   await assert.rejects(()=>x.read({...input,requiredLegacyVersionIds:[42]}),/POLICY_INVALID/);
   x.sql.prepare("UPDATE workforce_training_modules SET status='RETIRED' WHERE id=?").run(module);
   await assert.rejects(()=>x.read(),/PREREQUISITE_REQUIRED/);
 }finally{x.sql.close()}
});
test('expired or mismatched qualification rejected; explicit no prerequisite is empty proof',async()=>{
 const x=fixture();try{
   const empty=await x.read({...input,requiredLegacyVersionIds:[]});
   assert.deepEqual(empty.evidence,[]);
   assert.equal(empty.assertion.check().guard_ok,1);
   x.sql.prepare('UPDATE workforce_staff_qualifications SET expires_at=? WHERE id=?').run(past,qualification);
   await assert.rejects(()=>x.read(),/EXPIRED_OR_INVALID/);
   x.sql.prepare("UPDATE workforce_staff_qualifications SET expires_at=NULL,qualification_code='WRONG' WHERE id=?").run(qualification);
   await assert.rejects(()=>x.read(),/PREREQUISITE_REQUIRED/);
 }finally{x.sql.close()}
});
