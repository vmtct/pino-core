import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createRequestContext} from '../src/app/request-context.ts';
import {prepareStaffMissionPolicyARegistration,prepareStaffMissionPolicyACancel} from '../src/modules/learning-mission/application/staff-mission-policy-a-proof.ts';
const id=n=>'01990000-0000-7000-8000-'+String(n).padStart(12,'0');
const actor=id(1),staff=id(2),person=id(3),center=id(4),mission=id(5),prereq=id(6),manager=id(7),membership=id(8),assignment=id(9),other=id(10);
const now='2026-11-29T08:00:00Z';
const ctx={...createRequestContext('development'),actor:{actorType:'user',actorId:actor,subject:'synthetic'}};
const input={centerId:center,expectedStaffId:staff,expectedPersonId:person,missionId:mission};
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT);
 CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE persons(id TEXT PRIMARY KEY);
 CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE student_profiles(id TEXT PRIMARY KEY);
 CREATE TABLE student_center_affiliations(student_profile_id TEXT PRIMARY KEY,center_id TEXT);
 CREATE TABLE person_staff_member_links(staff_member_id TEXT PRIMARY KEY,person_id TEXT UNIQUE);
 CREATE TABLE person_student_profile_links(student_profile_id TEXT PRIMARY KEY,person_id TEXT);
 CREATE TABLE effects(id TEXT PRIMARY KEY);`);
 for(const f of ['0117_learning_mission_catalog_greenfield.sql','0149_student_mission_assignments.sql','0172_student_mission_completion_events.sql','0203_workforce_staff_center_memberships.sql','0212_learning_mission_category_metadata.sql'])
  sql.exec(read('../migrations/'+f));
 sql.exec(read('../ops/pap2425-staff-mission-persistence-candidate.sql'));
 sql.prepare('INSERT INTO centers VALUES(?,?)').run(center,'active');
 sql.prepare('INSERT INTO centers VALUES(?,?)').run(other,'active');
 sql.prepare('INSERT INTO persons VALUES(?)').run(person);
 sql.prepare('INSERT INTO workforce_staff_members VALUES(?,?)').run(staff,'active');
 sql.prepare('INSERT INTO person_staff_member_links VALUES(?,?)').run(staff,person);
 sql.prepare('INSERT INTO access_users VALUES(?,?,?)').run(actor,staff,'active');
 sql.prepare('INSERT INTO access_users VALUES(?,?,?)').run(manager,null,'active');
 for(const [mid,code] of [[mission,'TRAIN'],[prereq,'PRE']])sql.prepare(`INSERT INTO learning_missions
 (id,code,name,level,status,category,created_at,updated_at,created_by_user_id,updated_by_user_id,version)
 VALUES(?,?,?,1,'ACTIVE','Staff Training',?,?,?,?,3)`).run(mid,code,code,now,now,actor,actor);
 const affiliate=()=>sql.prepare(`INSERT INTO workforce_staff_center_memberships
 (id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id)
 VALUES(?,?,?,'ACTIVE','AUTHORIZED_ASSIGNMENT','fixture',?,?,?,?)`).run(membership,staff,center,now,actor,now,actor);
 const link=()=>sql.prepare('UPDATE learning_missions SET prerequisite_mission_id=? WHERE id=?').run(prereq,mission);
 const assign=(mid=prereq,where=center)=>sql.prepare(`INSERT INTO staff_mission_assignment_candidates
 (id,center_id,staff_member_id,person_id,mission_id,mission_version,mission_code_snapshot,mission_name_snapshot,pls_value_snapshot,assigned_at,assigned_by_user_id)
 VALUES(?,?,?,?,?,3,?,?,0,?,?)`).run(assignment,where,staff,person,mid,mid===mission?'TRAIN':'PRE',mid===mission?'TRAIN':'PRE',now,actor);
 const event=(action,version)=>sql.prepare(`INSERT INTO staff_mission_assignment_candidate_events
 (id,assignment_id,version,action,source,status_before,status_after,actor_user_id,occurred_at,reason)
 VALUES(?,?,?,?,'BO',?,?,?,?,?)`).run(id(20+version),assignment,version,action,action==='COMPLETE'?'ASSIGNED':'COMPLETED',action==='COMPLETE'?'COMPLETED':'ASSIGNED',manager,now,action==='COMPLETE'?null:'Correct evidence');
 class Stmt{
  constructor(q,args=[]){this.q=q;this.args=args;}
  bind(...args){return new Stmt(this.q,args);}
  first(){return Promise.resolve(sql.prepare(this.q).get(...this.args)??null);}
  all(){return Promise.resolve({results:sql.prepare(this.q).all(...this.args)});}
  run(){return sql.prepare(this.q).get(...this.args);}
 }
 const db={prepare:q=>new Stmt(q)};
 const registration=()=>prepareStaffMissionPolicyARegistration(db,ctx,input);
 const cancel=()=>prepareStaffMissionPolicyACancel(db,ctx,{...input,assignmentId:assignment});
 const check=p=>p.assertions.forEach(s=>s.run());
 return {sql,affiliate,link,assign,event,registration,cancel,check};
}
test('registration requires active affiliation; valid no-prerequisite proof',async()=>{
 const x=fixture();try{await assert.rejects(x.registration,/AFFILIATION_REQUIRED/);
 x.affiliate();const p=await x.registration();assert.equal(p.prerequisite,null);x.check(p);
 x.sql.prepare('UPDATE learning_missions SET version=4 WHERE id=?').run(mission);assert.throws(()=>x.check(p));
 }finally{x.sql.close();}
});
test('exact same-Center prerequisite must be currently completed; reopen invalidates proof',async()=>{
 const x=fixture();try{x.affiliate();x.link();await assert.rejects(x.registration,/PREREQUISITE_REQUIRED/);
 x.assign();await assert.rejects(x.registration,/PREREQUISITE_REQUIRED/);
 x.event('COMPLETE',2);const p=await x.registration();assert.equal(p.prerequisite.id,assignment);x.check(p);
 x.event('REOPEN',3);assert.throws(()=>x.check(p));await assert.rejects(x.registration,/PREREQUISITE_REQUIRED/);
 }finally{x.sql.close();}
});
test('foreign Center and unresolved code-only/metadata never satisfy prerequisite',async()=>{
 const x=fixture();try{x.affiliate();x.link();x.assign(prereq,other);x.event('COMPLETE',2);await assert.rejects(x.registration,/PREREQUISITE_REQUIRED/);
 x.sql.prepare("UPDATE learning_missions SET prerequisite_mission_id=NULL,prerequisite_code_snapshot='PRE' WHERE id=?").run(mission);
 await assert.rejects(x.registration,/PREREQUISITE_UNRESOLVED/);
 x.sql.prepare("UPDATE learning_missions SET reconciliation_status='PENDING' WHERE id=?").run(mission);
 await assert.rejects(x.registration,/DEFINITION_UNAVAILABLE/);
 }finally{x.sql.close();}
});
test('cancellation before first recorded COMPLETE only; completion race and reopen deny',async()=>{
 const x=fixture();try{x.affiliate();x.assign(mission);const p=await x.cancel();assert.equal(p.startState,'NOT_STARTED');x.check(p);
 x.event('COMPLETE',2);assert.throws(()=>x.check(p));await assert.rejects(x.cancel,/CANCEL_WINDOW_CLOSED/);
 x.event('REOPEN',3);await assert.rejects(x.cancel,/CANCEL_WINDOW_CLOSED/);
 }finally{x.sql.close();}
});

test('READY child does not authorize stale prerequisite catalog chain',async()=>{
 const x=fixture();try{x.affiliate();x.link();x.assign();x.event('COMPLETE',2);
 const leaf=id(50);
 x.sql.prepare(`INSERT INTO learning_missions(id,code,name,level,status,category,created_at,updated_at,created_by_user_id,updated_by_user_id)
 VALUES(?,?,?,1,'ACTIVE','Staff Training',?,?,?,?)`).run(leaf,'LEAF','Leaf',now,now,actor,actor);
 x.sql.prepare('UPDATE learning_missions SET prerequisite_mission_id=? WHERE id=?').run(leaf,prereq);
 const p=await x.registration();x.check(p);
 x.sql.prepare("UPDATE learning_missions SET status='INACTIVE',version=2 WHERE id=?").run(leaf);
 assert.throws(()=>x.check(p));await assert.rejects(x.registration,/PREREQUISITE_UNRESOLVED/);
 assert.equal(x.sql.prepare('SELECT reconciliation_status FROM learning_missions WHERE id=?').get(mission).reconciliation_status,'READY');
 x.sql.prepare("UPDATE learning_missions SET status='ACTIVE',version=3 WHERE id=?").run(leaf);
 const q=await x.registration();x.check(q);
 x.sql.prepare("UPDATE learning_missions SET code='RENAMED',version=4 WHERE id=?").run(prereq);
 assert.throws(()=>x.check(q));
 x.sql.prepare("UPDATE learning_missions SET prerequisite_code_snapshot='PRE' WHERE id=?").run(mission);
 await assert.rejects(x.registration,/PREREQUISITE_UNRESOLVED/);
 }finally{x.sql.close();}
});
