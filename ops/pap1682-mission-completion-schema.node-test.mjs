// PAP-1682 / PAP-1676 MISSION-ASSIGNMENT: SQLite emulation of independent D1 SQL.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';

const schema=readFileSync(new URL('../migrations/0172_student_mission_completion_events.sql',import.meta.url),'utf8');
const aSchema=readFileSync(new URL('../migrations/0149_student_mission_assignments.sql',import.meta.url),'utf8');
function fixture(){
 const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON;');
 db.exec('CREATE TABLE centers(id TEXT PRIMARY KEY);CREATE TABLE student_profiles(id TEXT PRIMARY KEY);'
   +'CREATE TABLE access_users(id TEXT PRIMARY KEY);'
   +'CREATE TABLE learning_missions(id TEXT PRIMARY KEY,code TEXT UNIQUE,name TEXT,status TEXT);'
   +'CREATE TABLE student_center_affiliations(student_profile_id TEXT PRIMARY KEY,center_id TEXT);');
 db.exec(aSchema);db.exec(schema);
 const center=randomUUID(),student=randomUUID(),actor=randomUUID(),mission=randomUUID(),assignment=randomUUID();
 db.prepare('INSERT INTO centers(id) VALUES(?)').run(center);
 db.prepare('INSERT INTO student_profiles(id) VALUES(?)').run(student);
 db.prepare('INSERT INTO access_users(id) VALUES(?)').run(actor);
 db.prepare('INSERT INTO learning_missions(id,code,name,status) VALUES(?,?,?,?)')
  .run(mission,'ART-SCHEMA-QA','Art Schema QA','ACTIVE');
 db.prepare('INSERT INTO student_center_affiliations VALUES(?,?)').run(student,center);
 const now=new Date().toISOString();
 db.prepare(`INSERT INTO student_mission_assignments
  (id,center_id,student_profile_id,mission_id,mission_code_snapshot,mission_name_snapshot,
  context_key,context_label,status,assigned_at,assigned_by_user_id,updated_at,updated_by_user_id,version)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1)`).run(assignment,center,student,mission,'ART-SCHEMA-QA',
 'Art Schema QA','class-day','CLASS','ASSIGNED',now,actor,now,actor);
 return {db,center,student,actor,mission,assignment,now,close:()=>db.close()};
}
const state=(x,status,version)=>x.db.prepare(`INSERT INTO student_mission_execution_states
 (assignment_id,center_id,status,version,updated_at,updated_by_user_id) VALUES(?,?,?,?,?,?)`)
 .run(x.assignment,x.center,status,version,x.now,x.actor);
const event=(x,action,source,prior,next,version,reason=null)=>x.db.prepare(`INSERT INTO student_mission_completion_events
 (id,assignment_id,center_id,version,action,source,status_before,status_after,actor_user_id,reason,occurred_at)
 VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(randomUUID(),x.assignment,x.center,version,action,source,prior,next,x.actor,reason,x.now);

test('Migration is compatible with real Assignment 0149 and starts with no implicit completion',()=>{
 const x=fixture();try{
  assert.equal(x.db.prepare('SELECT count(*) n FROM student_mission_completion_events').get().n,0);
  assert.equal(x.db.prepare('SELECT count(*) n FROM student_mission_execution_states').get().n,0);
 }finally{x.close()}
});
test('COMPLETE v1 then REOPEN v2; both immutable events remain',()=>{
 const x=fixture();try{
  state(x,'COMPLETED',1);event(x,'COMPLETE','TOS','IN_PROGRESS','COMPLETED',1);
  x.db.prepare(`UPDATE student_mission_execution_states
 SET status='IN_PROGRESS',version=version+1,updated_at=? WHERE assignment_id=?`).run(x.now,x.assignment);
  event(x,'REOPEN','BO','COMPLETED','IN_PROGRESS',2,'Chưa đạt yêu cầu nghệ thuật');
  assert.deepEqual(x.db.prepare('SELECT action,version FROM student_mission_completion_events ORDER BY version').all().map(x=>({...x})),
   [{action:'COMPLETE',version:1},{action:'REOPEN',version:2}]);
  assert.equal(x.db.prepare('SELECT status FROM student_mission_execution_states').get().status,'IN_PROGRESS');
 }finally{x.close()}
});
test('Invalid terminal/center insert, out-of-order update and event mismatch rejected',()=>{
 const x=fixture();try{
  assert.throws(()=>state(x,'IN_PROGRESS',1),/MISSION_EXECUTION_INITIAL_STATE_INVALID/);
  assert.throws(()=>state(x,'COMPLETED',2),/MISSION_EXECUTION_INITIAL_STATE_INVALID/);
  state(x,'COMPLETED',1);
  assert.throws(()=>x.db.prepare(`UPDATE student_mission_execution_states
   SET version=3,status='IN_PROGRESS' WHERE assignment_id=?`).run(x.assignment),
   /MISSION_EXECUTION_STATE_TRANSITION_INVALID/);
  assert.throws(()=>event(x,'REOPEN','BO','COMPLETED','IN_PROGRESS',2,'Chưa đạt yêu cầu nghệ thuật'),
   /MISSION_COMPLETION_EVENT_STATE_MISMATCH/);
 }finally{x.close()}
});
test('Cannot spoof COMPLETE via BO or REOPEN via TOS, must provide meaningful reason',()=>{
 const x=fixture();try{
  state(x,'COMPLETED',1);
  assert.throws(()=>event(x,'COMPLETE','BO','IN_PROGRESS','COMPLETED',1),/CHECK constraint failed/);
  event(x,'COMPLETE','TOS','IN_PROGRESS','COMPLETED',1);
  x.db.prepare(`UPDATE student_mission_execution_states SET status='IN_PROGRESS',version=2 WHERE assignment_id=?`).run(x.assignment);
  assert.throws(()=>event(x,'REOPEN','TOS','COMPLETED','IN_PROGRESS',2,'Chưa đủ điều kiện'),
   /CHECK constraint failed/);
  assert.throws(()=>event(x,'REOPEN','BO','COMPLETED','IN_PROGRESS',2,'short'),
   /CHECK constraint failed/);
 }finally{x.close()}
});
test('Event history cannot be updated/deleted and Assignment terminal cannot transition',()=>{
 const x=fixture();try{
  state(x,'COMPLETED',1);event(x,'COMPLETE','TOS','IN_PROGRESS','COMPLETED',1);
  assert.throws(()=>x.db.exec(`UPDATE student_mission_completion_events SET action='REOPEN'`),
   /MISSION_COMPLETION_EVENT_IMMUTABLE/);
  assert.throws(()=>x.db.exec('DELETE FROM student_mission_completion_events'),
   /MISSION_COMPLETION_EVENT_IMMUTABLE/);
  assert.throws(()=>x.db.exec('DELETE FROM student_mission_execution_states'),
   /MISSION_EXECUTION_STATE_NO_DELETE/);
  x.db.prepare(`UPDATE student_mission_assignments SET status='CANCELLED',cancelled_at=?,
    cancelled_reason='cancelled',version=version+1 WHERE id=?`).run(x.now,x.assignment);
  assert.throws(()=>x.db.prepare(`UPDATE student_mission_execution_states
   SET status='IN_PROGRESS',version=2 WHERE assignment_id=?`).run(x.assignment),
   /MISSION_EXECUTION_STATE_TRANSITION_INVALID/);
 }finally{x.close()}
});
