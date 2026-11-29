import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createRequestContext} from '../src/app/request-context.ts';
import {getPermissionDefinition} from '../src/modules/access-control/domain/permission-registry.ts';
import {createStaffMissionReadCandidate} from '../src/app/staff-mission-read-candidate.ts';
const id=n=>'01990000-0000-7000-8000-'+String(n).padStart(12,'0');
const user=id(1),staff=id(2),person=id(3),center=id(4),foreign=id(5),manager=id(6),otherStaff=id(7),otherPerson=id(8),otherUser=id(9),mission=id(10),otherMission=id(11),first=id(12),second=id(13),third=id(14);
const at='2026-01-01T00:00:00.000Z';
function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE persons(id TEXT PRIMARY KEY);
 CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY,display_label TEXT,status TEXT);
 CREATE TABLE student_profiles(id TEXT PRIMARY KEY);
 CREATE TABLE student_center_affiliations(student_profile_id TEXT PRIMARY KEY,center_id TEXT);
 CREATE TABLE person_student_profile_links(student_profile_id TEXT PRIMARY KEY,person_id TEXT);
 CREATE TABLE person_staff_member_links(staff_member_id TEXT PRIMARY KEY,person_id TEXT UNIQUE);`);
 for(const f of ['0009_tos_access_control.sql','0117_learning_mission_catalog_greenfield.sql','0149_student_mission_assignments.sql','0172_student_mission_completion_events.sql','0203_workforce_staff_center_memberships.sql','0212_learning_mission_category_metadata.sql'])sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 sql.exec(readFileSync(new URL('../ops/pap2425-staff-mission-persistence-candidate.sql',import.meta.url),'utf8'));
 for(const c of [center,foreign])sql.prepare('INSERT INTO centers VALUES(?,?)').run(c,'active');
 for(const [s,p,u,label] of [[staff,person,user,'Staff One'],[otherStaff,otherPerson,otherUser,'Staff Two']]){
  sql.prepare('INSERT INTO persons VALUES(?)').run(p);
  sql.prepare('INSERT INTO workforce_staff_members VALUES(?,?,?)').run(s,label,'active');
  sql.prepare('INSERT INTO person_staff_member_links VALUES(?,?)').run(s,p);
  sql.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").run(u,s,at,at);
 }
 sql.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(manager,at,at);
 for(const [m,code,category] of [[mission,'TRAIN','Staff Training'],[otherMission,'STUDENT','PINO Afterschool']])sql.prepare("INSERT INTO learning_missions(id,code,name,level,status,category,pls_value,created_at,updated_at,created_by_user_id,updated_by_user_id,version) VALUES(?,?,?,1,'ACTIVE',?,60,?,?,?,?,3)").run(m,code,code,category,at,at,user,user);
 for(const [a,c,s,p,u] of [[first,center,staff,person,user],[second,center,otherStaff,otherPerson,otherUser],[third,foreign,staff,person,user]])sql.prepare("INSERT INTO staff_mission_assignment_candidates(id,center_id,staff_member_id,person_id,mission_id,mission_version,mission_code_snapshot,mission_name_snapshot,pls_value_snapshot,assigned_at,assigned_by_user_id) VALUES(?,?,?,?,?,3,'TRAIN','TRAIN',60,?,?)").run(a,c,s,p,mission,at,u);
 let next=100;
 const grant=(u,scope,keys)=>{
  const role=id(next++),assignment=id(next++);
  sql.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,'custom','active',?,?)").run(role,role,'Fixture',at,at);
  for(const key of keys){
   const p=getPermissionDefinition(key);assert.ok(p);const pid=id(next++);
   sql.prepare('INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(pid,key,p.domain,p.displayLabel,p.description,p.accessKind,p.surfaceApplicability,JSON.stringify(p.allowedScopes),p.contextualPolicy,at,at);
   sql.prepare('INSERT INTO access_role_permissions VALUES(?,?,?)').run(role,pid,at);
  }
  sql.prepare('INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,created_at) VALUES(?,?,?,?,?,?,?)').run(assignment,u,role,scope,scope==='GLOBAL'?null:center,at,at);
  return assignment;
 };
 const selfGrant=grant(user,'GLOBAL',['staff.mission_assignment.view_self']);
 const managerGrant=grant(manager,'CENTER',['staff.mission_assignment.view','team.bo.access']);
 const affiliate=()=>sql.prepare("INSERT INTO workforce_staff_center_memberships(id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id) VALUES(?,?,?,'ACTIVE','AUTHORIZED_ASSIGNMENT','read-fixture',?,?,?,?)").run(id(90),staff,center,at,user,at,user);
 let race=null;
 class Stmt{constructor(q,args=[]){this.q=q;this.args=args;}bind(...args){return new Stmt(this.q,args);}first(){return Promise.resolve(sql.prepare(this.q).get(...this.args)??null);}all(){return Promise.resolve({results:sql.prepare(this.q).all(...this.args)});}}
 const db={prepare:q=>new Stmt(q),batch:async statements=>{
  if(race){const r=race;race=null;r();}
  sql.exec('BEGIN');try{const rows=statements.map(s=>({success:true,results:sql.prepare(s.q).all(...s.args)}));sql.exec('COMMIT');return rows;}catch(e){sql.exec('ROLLBACK');throw e;}
 }};
 const adapter=(u,s)=>{
  const subject='local-'+u,ctx={...createRequestContext('development'),actor:{actorType:'user',actorId:u,subject}};
  return createStaffMissionReadCandidate(db,ctx,{userId:u,staffMemberId:s,externalProvider:'local_password',externalSubject:subject,email:'fixture@pino.invalid'});
 };
 return {sql,self:adapter(user,staff),bo:adapter(manager,null),affiliate,selfGrant,managerGrant,race:r=>{race=r;}};
}
test('self catalog and own assignment are scoped even with GLOBAL view; no Person ID leakage',async()=>{
 const x=fixture();try{
  await assert.rejects(()=>x.self.listCatalog({centerId:center}));x.affiliate();
  const cat=await x.self.listCatalog({centerId:center});assert.deepEqual(cat.items.map(r=>r.id),[mission]);
  const own=await x.self.listAssignments({surface:'TOS',centerId:center});assert.deepEqual(own.items.map(r=>r.id),[first]);assert.equal(own.items[0].cancelWindowOpen,true);assert.equal('personId' in own.items[0],false);
  assert.deepEqual((await x.self.listAssignments({surface:'TOS',centerId:center,assignmentId:second})).items,[]);
  await assert.rejects(()=>x.self.listAssignments({surface:'TOS',centerId:foreign}));
  await assert.rejects(()=>x.self.listAssignments({surface:'BO',centerId:center}));
 }finally{x.sql.close();}
});
test('BO exact Center list uses bounded keyset and no fabricated target; foreign detail hidden',async()=>{
 const x=fixture();try{
  const p=await x.bo.listAssignments({surface:'BO',centerId:center,limit:1});assert.equal(p.nextCursor,first);assert.equal(p.items[0].staffDisplayLabel,'Staff One');
  const q=await x.bo.listAssignments({surface:'BO',centerId:center,limit:1,afterId:p.nextCursor});assert.deepEqual(q.items.map(r=>r.id),[second]);assert.equal(q.nextCursor,null);
  assert.deepEqual((await x.bo.listAssignments({surface:'BO',centerId:center,assignmentId:third})).items,[]);
  await assert.rejects(()=>x.bo.listAssignments({surface:'BO',centerId:foreign}));await assert.rejects(()=>x.bo.listAssignments({surface:'BO',centerId:center,limit:101}));
 }finally{x.sql.close();}
});
test('read batch rejects permission or affiliation removal race; reopened assignment never shows cancel window',async()=>{
 const x=fixture();try{x.affiliate();
  const event=(n,action,before,after,reason)=>x.sql.prepare("INSERT INTO staff_mission_assignment_candidate_events(id,assignment_id,version,action,source,status_before,status_after,actor_user_id,occurred_at,reason) VALUES(?,?,?,?,'BO',?,?,?,?,?)").run(id(200+n),first,n,action,before,after,manager,at,reason);
  event(2,'COMPLETE','ASSIGNED','COMPLETED',null);event(3,'REOPEN','COMPLETED','ASSIGNED','Correct evidence');
  assert.equal((await x.self.listAssignments({surface:'TOS',centerId:center})).items[0].cancelWindowOpen,false);
  x.race(()=>x.sql.prepare("UPDATE access_role_assignments SET status='removed' WHERE id=?").run(x.managerGrant));
  await assert.rejects(()=>x.bo.listAssignments({surface:'BO',centerId:center}),/malformed JSON/);
  x.race(()=>x.sql.prepare("UPDATE workforce_staff_center_memberships SET status='ENDED',ended_at=?,ended_by_user_id=?,updated_at=?,updated_by_user_id=?,version=2").run(at,user,at,user));
  await assert.rejects(()=>x.self.listCatalog({centerId:center}),/malformed JSON/);
 }finally{x.sql.close();}
});
