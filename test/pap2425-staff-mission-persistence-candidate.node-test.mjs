import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const read = name => readFileSync(new URL(name,import.meta.url),'utf8');
const id = n => '01990000-0000-7000-8000-'+String(n).padStart(12,'0');
const now='2026-11-28T07:50:00.000Z';
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE persons(id TEXT PRIMARY KEY);
 CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT);
 CREATE TABLE student_profiles(id TEXT PRIMARY KEY);
 CREATE TABLE student_center_affiliations(student_profile_id TEXT PRIMARY KEY,center_id TEXT);
 CREATE TABLE person_student_profile_links(student_profile_id TEXT PRIMARY KEY,person_id TEXT);
 CREATE TABLE person_staff_member_links(staff_member_id TEXT PRIMARY KEY,person_id TEXT UNIQUE);`);
 db.exec(read('../migrations/0117_learning_mission_catalog_greenfield.sql'));
 db.exec(read('../migrations/0149_student_mission_assignments.sql'));
 db.exec(read('../migrations/0172_student_mission_completion_events.sql'));
 db.exec(read('../migrations/0212_learning_mission_category_metadata.sql'));
 for(const n of [1,2])db.prepare('INSERT INTO centers VALUES(?,?)').run(id(n),'active');
 for(const n of [3,4])db.prepare('INSERT INTO workforce_staff_members VALUES(?,?)').run(id(n),'active');
 for(const n of [5,6,7])db.prepare('INSERT INTO persons VALUES(?)').run(id(n));
 db.prepare('INSERT INTO person_staff_member_links VALUES(?,?),(?,?)').run(id(3),id(5),id(4),id(6));
 db.prepare('INSERT INTO access_users VALUES(?,?,?),(?,?,?),(?,?,?)').run(id(8),id(3),'active',id(9),id(4),'active',id(10),null,'active');
 db.prepare('INSERT INTO student_profiles VALUES(?)').run(id(11));
 db.prepare('INSERT INTO student_center_affiliations VALUES(?,?)').run(id(11),id(1));
 db.prepare('INSERT INTO person_student_profile_links VALUES(?,?)').run(id(11),id(7));
 const m=db.prepare(`INSERT INTO learning_missions(id,code,name,level,status,category,created_at,updated_at,created_by_user_id,updated_by_user_id,version)
 VALUES(?,?,?,1,'ACTIVE',?,?,?,?,?,1)`);
 m.run(id(12),'TRAIN','Training','Staff Training',now,now,id(10),id(10));
 m.run(id(13),'ART','Art','PINO Afterschool',now,now,id(10),id(10));
 db.prepare('UPDATE learning_missions SET pls_value=? WHERE id=?').run(60,id(12));
 db.prepare(`INSERT INTO student_mission_assignments(id,center_id,student_profile_id,mission_id,mission_code_snapshot,mission_name_snapshot,assigned_at,assigned_by_user_id,updated_at,updated_by_user_id)
 VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id(14),id(1),id(11),id(13),'ART','Art',now,id(10),now,id(10));
 db.exec(read('../ops/pap2425-staff-mission-persistence-candidate.sql'));
 const register=(n=15,staff=3,person=5,actor=8,mission=12,version=1,center=1,points=(mission===12?60:0))=>db.prepare('INSERT INTO staff_mission_assignment_candidates VALUES(?,?,?,?,?,?,?,?,?,?,?)')
 .run(id(n),id(center),id(staff),id(person),id(mission),version,mission===12?'TRAIN':'ART',mission===12?'Training':'Art',points,now,id(actor));
 const event=(n,version,action,source,before,after,actor,reason=null)=>db.prepare('INSERT INTO staff_mission_assignment_candidate_events VALUES(?,?,?,?,?,?,?,?,?,?)')
 .run(id(n),id(15),version,action,source,before,after,id(actor),now,reason);
 return {db,register,event};
}
test('unified projection preserves legacy Student ID and explicit Staff identity',()=>{
 const x=fixture();try{x.register(); const rows=x.db.prepare('SELECT id,subject_kind,subject_id,person_id,category,execution_status FROM mission_assignment_subject_candidate_read ORDER BY id').all().map(r=>({...r}));
 assert.deepEqual(rows,[{id:id(14),subject_kind:'STUDENT',subject_id:id(11),person_id:id(7),category:'PINO Afterschool',execution_status:'IN_PROGRESS'},
 {id:id(15),subject_kind:'STAFF',subject_id:id(3),person_id:id(5),category:'Staff Training',execution_status:'IN_PROGRESS'}]);
 assert.equal(x.db.prepare('SELECT COUNT(*) n FROM student_mission_assignments').get().n,1);
 }finally{x.db.close()}
});
test('wrong actor, wrong Person, classroom category, stale definition and duplicate blocked',()=>{
 const x=fixture();try{
 assert.throws(()=>x.register(15,3,6),/IDENTITY_MISMATCH/);
 assert.throws(()=>x.register(15,3,5,9),/IDENTITY_MISMATCH/);
 assert.throws(()=>x.register(15,3,5,8,13),/DEFINITION_MISMATCH/);
 assert.throws(()=>x.register(15,3,5,8,12,2),/DEFINITION_MISMATCH/);
 assert.throws(()=>x.register(14),/DUPLICATE/);
 x.register();assert.throws(()=>x.register(16),/DUPLICATE/);
 assert.throws(()=>x.db.exec('DELETE FROM staff_mission_assignment_candidates'),/IMMUTABLE/);
 }finally{x.db.close()}
});
test('assignment PLS snapshot matches the exact Mission and remains a nonnegative integer',()=>{
 const x=fixture();try{
 assert.throws(()=>x.register(15,3,5,8,12,1,1,59),/DEFINITION_MISMATCH/);
 assert.throws(()=>x.register(15,3,5,8,12,1,1,-1),/STAFF_MISSION_DEFINITION_MISMATCH|CHECK constraint/);
 assert.throws(()=>x.register(15,3,5,8,12,1,1,1.5),/STAFF_MISSION_DEFINITION_MISMATCH|CHECK constraint/);
 x.register();
 assert.equal(x.db.prepare('SELECT pls_value_snapshot FROM staff_mission_assignment_candidates WHERE id=?').get(id(15)).pls_value_snapshot,60);
 }finally{x.db.close()}
 const zero=fixture();try{
   zero.db.prepare('UPDATE learning_missions SET pls_value=0 WHERE id=?').run(id(12));
   zero.register(15,3,5,8,12,1,1,0);
   assert.equal(zero.db.prepare('SELECT pls_value_snapshot FROM staff_mission_assignment_candidates WHERE id=?').get(id(15)).pls_value_snapshot,0);
 }finally{zero.db.close()}
});
test('immutable event CAS, BO completion/reopen, cancellation after completion denied',()=>{
 const x=fixture();try{x.register();
 assert.throws(()=>x.event(16,3,'COMPLETE','BO','ASSIGNED','COMPLETED',10),/EVENT_CONFLICT/);
 assert.throws(()=>x.event(16,2,'COMPLETE','TOS','ASSIGNED','COMPLETED',8),/CHECK constraint/);
 x.event(16,2,'COMPLETE','BO','ASSIGNED','COMPLETED',10);
 assert.throws(()=>x.event(17,2,'REOPEN','BO','COMPLETED','ASSIGNED',10,'Evidence correction'),/EVENT_CONFLICT/);
 x.event(17,3,'REOPEN','BO','COMPLETED','ASSIGNED',10,'Evidence correction');
 assert.throws(()=>x.event(18,4,'CANCEL','TOS','ASSIGNED','CANCELLED',8),/CANCEL_WINDOW_CLOSED/);
 assert.throws(()=>x.db.exec('UPDATE staff_mission_assignment_candidate_events SET reason=NULL'),/IMMUTABLE/);
 assert.throws(()=>x.db.exec('DELETE FROM staff_mission_assignment_candidate_events'),/IMMUTABLE/);
 assert.equal(x.db.prepare('SELECT version FROM staff_mission_assignment_candidate_state').get().version,3);
 }finally{x.db.close()}
});
test('self cancellation terminal and re-registration separate ID',()=>{
 const x=fixture();try{x.register();
 assert.throws(()=>x.event(16,2,'CANCEL','TOS','ASSIGNED','CANCELLED',9),/ACTOR_MISMATCH/);
 x.event(16,2,'CANCEL','TOS','ASSIGNED','CANCELLED',8);
 assert.throws(()=>x.event(17,3,'COMPLETE','BO','ASSIGNED','COMPLETED',10),/EVENT_CONFLICT/);
 x.register(18);
 assert.equal(x.db.prepare('SELECT COUNT(*) n FROM staff_mission_assignment_candidates').get().n,2);
 }finally{x.db.close()}
});
