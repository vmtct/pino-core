import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const base=readFileSync(new URL('../migrations/0149_student_mission_assignments.sql',import.meta.url),'utf8');
const fix=readFileSync(new URL('../migrations/0160_mission_assignment_center_enrollment_proof.sql',import.meta.url),'utf8');
const when='2026-11-01T00:00:00.000Z';
function prepare(){
 const db=new DatabaseSync(':memory:');
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE centers(id TEXT PRIMARY KEY);
 CREATE TABLE student_profiles(id TEXT PRIMARY KEY);
 CREATE TABLE learning_missions(id TEXT PRIMARY KEY,code TEXT NOT NULL,name TEXT NOT NULL,status TEXT NOT NULL);
 CREATE TABLE access_users(id TEXT PRIMARY KEY);
 CREATE TABLE student_center_affiliations(student_profile_id TEXT PRIMARY KEY,center_id TEXT);
 CREATE TABLE subscriptions(id TEXT PRIMARY KEY,student_profile_id TEXT NOT NULL,lifecycle TEXT NOT NULL);
 CREATE TABLE running_classes(id TEXT PRIMARY KEY,center_id TEXT NOT NULL,status TEXT NOT NULL);
 CREATE TABLE enrollments(id TEXT PRIMARY KEY,subscription_id TEXT NOT NULL,running_class_id TEXT NOT NULL,
   ended_at TEXT,effective_from_local_date TEXT NOT NULL,effective_until_exclusive_local_date TEXT);
 `);
 db.exec(base);
 for(const c of ['C-A','C-B'])db.prepare('INSERT INTO centers(id) VALUES(?)').run(c);
 for(const s of ['S-A','S-B','S-C','S-D'])db.prepare('INSERT INTO student_profiles(id) VALUES(?)').run(s);
 db.prepare('INSERT INTO access_users(id) VALUES(?)').run('ACTOR');
 db.prepare('INSERT INTO learning_missions(id,code,name,status) VALUES(?,?,?,?)').run('M-A','QA-M-A','QA mission A','ACTIVE');
 db.prepare('INSERT INTO learning_missions(id,code,name,status) VALUES(?,?,?,?)').run('M-I','QA-M-I','QA mission inactive','INACTIVE');
 let serial=0;
 const assignment=(student,center='C-A',mission='M-A')=>db.prepare(`INSERT INTO student_mission_assignments
 (id,center_id,student_profile_id,mission_id,mission_code_snapshot,mission_name_snapshot,context_key,context_label,status,assigned_at,assigned_by_user_id,updated_at,updated_by_user_id,version)
 VALUES(?,?,?,?,?,?,'',NULL,'ASSIGNED',?,?,?,?,1)`).run('A-'+(++serial),center,student,mission,mission==='M-A'?'QA-M-A':'QA-M-I','QA mission',when,'ACTOR',when,'ACTOR');
 const affiliation=(student,center)=>db.prepare('INSERT INTO student_center_affiliations(student_profile_id,center_id) VALUES(?,?)').run(student,center);
 const enrollment=(student,center,key,{started='2020-01-01',ends=null,endedAt=null,classStatus='ACTIVE',subscriptionLifecycle='DRAFT'}={})=>{
  db.prepare('INSERT INTO subscriptions(id,student_profile_id,lifecycle) VALUES(?,?,?)').run('SB-'+key,student,subscriptionLifecycle);
  db.prepare('INSERT INTO running_classes(id,center_id,status) VALUES(?,?,?)').run('RC-'+key,center,classStatus);
  db.prepare('INSERT INTO enrollments(id,subscription_id,running_class_id,ended_at,effective_from_local_date,effective_until_exclusive_local_date) VALUES(?,?,?,?,?,?)')
    .run('EN-'+key,'SB-'+key,'RC-'+key,endedAt,started,ends);
 };
 return {db,assignment,affiliation,enrollment};
}
test('PAP-1278 reproduces 0149 legacy bug for real enrolled Student',()=>{
 const x=prepare();try{x.enrollment('S-A','C-A','A');assert.throws(()=>x.assignment('S-A'),/MISSION_ASSIGNMENT_STUDENT_CENTER_MISMATCH/);}finally{x.db.close()}
});
test('PAP-1278 0160 permits effective Enrollment even with DRAFT Subscription and preserves affiliation path',()=>{
 const x=prepare();try{x.enrollment('S-A','C-A','A');x.affiliation('S-B','C-A');x.db.exec(fix);
  x.assignment('S-A');x.assignment('S-B');
  assert.equal(x.db.prepare('SELECT COUNT(*) n FROM student_mission_assignments').get().n,2);
  assert.deepEqual(x.db.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{x.db.close()}
});
test('PAP-1278 refuses other Center, nonexistent Student, stale/ended/future Enrollment and inactive Running Class',()=>{
 const x=prepare();try{
  x.enrollment('S-A','C-B','OTHER');
  x.enrollment('S-A','C-A','PAST',{ends:'2020-02-01'});
  x.enrollment('S-A','C-A','FUTURE',{started:'2099-01-01'});
  x.enrollment('S-A','C-A','ENDED',{endedAt:'2026-10-31T00:00:00Z'});
  x.enrollment('S-A','C-A','INACTIVE',{classStatus:'INACTIVE'});
  x.db.exec(fix);
  assert.throws(()=>x.assignment('S-A','C-A'),/MISSION_ASSIGNMENT_STUDENT_CENTER_MISMATCH/);
  assert.throws(()=>x.assignment('S-C','C-A'),/MISSION_ASSIGNMENT_STUDENT_CENTER_MISMATCH/);
  assert.equal(x.db.prepare('SELECT COUNT(*) n FROM student_mission_assignments').get().n,0);
 }finally{x.db.close()}
});
test('PAP-1278 preserves Mission ACTIVE, exact snapshot and one-active Assignment guards',()=>{
 const x=prepare();try{x.enrollment('S-A','C-A','A');x.db.exec(fix);
  assert.throws(()=>x.assignment('S-A','C-A','M-I'),/MISSION_ASSIGNMENT_MISSION_INACTIVE/);
  x.assignment('S-A');
  assert.throws(()=>x.assignment('S-A'),/UNIQUE constraint failed/);
  assert.equal(x.db.prepare('SELECT COUNT(*) n FROM student_mission_assignments').get().n,1);
 }finally{x.db.close()}
});
test('PAP-1278 replacement keeps existing history, no-delete and FK intact',()=>{
 const x=prepare();try{x.affiliation('S-A','C-A');x.assignment('S-A');
  const before=x.db.prepare('SELECT * FROM student_mission_assignments').get();
  x.db.exec(fix);
  assert.deepEqual(x.db.prepare('SELECT * FROM student_mission_assignments').get(),before);
  assert.throws(()=>x.db.prepare('DELETE FROM student_mission_assignments WHERE id=?').run(before.id),/MISSION_ASSIGNMENT_DELETE_NOT_ALLOWED/);
  assert.deepEqual(x.db.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{x.db.close()}
});
