import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {prepareStaffMissionIdentityCommitProof} from '../src/modules/learning-mission/application/staff-mission-identity-commit-proof.ts';
import {createRequestContext} from '../src/app/request-context.ts';
const id=n=>'01990000-0000-7000-8000-'+String(n).padStart(12,'0');
const actor=id(1),staff=id(2),person=id(3),center=id(4),membership=id(5),other=id(6),now='2026-11-29T08:00:00Z';
const ctx={...createRequestContext('development'),actor:{actorType:'user',actorId:actor,subject:'synthetic'}};
const input={centerId:center,expectedStaffId:staff,expectedPersonId:person};
function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT);
 CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE persons(id TEXT PRIMARY KEY);
 CREATE TABLE person_staff_member_links(staff_member_id TEXT PRIMARY KEY,person_id TEXT UNIQUE);
 CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE effects(id TEXT PRIMARY KEY);`);
 sql.exec(readFileSync(new URL('../migrations/0203_workforce_staff_center_memberships.sql',import.meta.url),'utf8'));
 sql.prepare('INSERT INTO access_users VALUES(?,?,?)').run(actor,staff,'active');
 sql.prepare('INSERT INTO workforce_staff_members VALUES(?,?)').run(staff,'active');
 sql.prepare('INSERT INTO persons VALUES(?)').run(person);
 sql.prepare('INSERT INTO person_staff_member_links VALUES(?,?)').run(staff,person);
 sql.prepare('INSERT INTO centers VALUES(?,?)').run(center,'active');
 sql.prepare('INSERT INTO centers VALUES(?,?)').run(other,'active');
 const addMembership=()=>sql.prepare(`INSERT INTO workforce_staff_center_memberships
 (id,staff_member_id,center_id,status,source,source_reference,created_at,created_by_user_id,updated_at,updated_by_user_id)
 VALUES(?,?,?,'ACTIVE','AUTHORIZED_ASSIGNMENT','fixture',?,?,?,?)`).run(membership,staff,center,now,actor,now,actor);
 const endMembership=()=>sql.prepare(`UPDATE workforce_staff_center_memberships SET status='ENDED',
 ended_at=?,ended_by_user_id=?,updated_at=?,updated_by_user_id=?,version=2 WHERE id=?`).run(now,actor,now,actor,membership);
 class Stmt{
  constructor(query,args=[]){this.query=query;this.args=args;}
  bind(...args){return new Stmt(this.query,args);}
  all(){return Promise.resolve({results:sql.prepare(this.query).all(...this.args)});}
  run(){return sql.prepare(this.query).get(...this.args);}
 }
 const db={prepare:query=>new Stmt(query)};
 const proof=(i=input,c=ctx)=>prepareStaffMissionIdentityCommitProof(db,c,i);
 return {sql,proof,addMembership,endMembership};
}
test('canonical direct identity and affiliation evidence; no membership is not a grant',async()=>{
 const x=fixture();try{
  const first=await x.proof();assert.equal(first.personId,person);assert.equal(first.affiliation,null);assert.equal(first.assertion.run().identity_guard_ok,1);
  x.addMembership();const next=await x.proof();assert.deepEqual(next.affiliation,{id:membership,version:1});assert.equal(next.assertion.run().identity_guard_ok,1);
  assert.throws(()=>first.assertion.run());
  assert.equal((await x.proof({...input,centerId:other})).affiliation,null);
 }finally{x.sql.close();}
});
test('missing link, wrong Staff/Person/Center, non-user and support deny',async()=>{
 const x=fixture();try{
  for(const i of [{...input,expectedStaffId:other},{...input,expectedPersonId:other},{...input,centerId:id(9)}])await assert.rejects(()=>x.proof(i),/IDENTITY_PROOF_UNAVAILABLE/);
  await assert.rejects(()=>x.proof(input,{...ctx,actor:undefined}),/IDENTITY_PROOF_UNAVAILABLE/);
  await assert.rejects(()=>x.proof(input,{...ctx,actor:{...ctx.actor,support:{}}}),/IDENTITY_PROOF_UNAVAILABLE/);
  x.sql.exec('DELETE FROM person_staff_member_links');await assert.rejects(()=>x.proof(),/IDENTITY_PROOF_UNAVAILABLE/);
 }finally{x.sql.close();}
});
test('stale affiliation, actor, staff or Center evidence blocks transaction',async()=>{
 for(const mutation of [
  x=>x.endMembership(),
  x=>x.sql.exec("UPDATE access_users SET status='suspended'"),
  x=>x.sql.exec("UPDATE access_users SET staff_member_id=NULL"),
  x=>x.sql.exec("UPDATE workforce_staff_members SET status='inactive'"),
  x=>x.sql.exec("UPDATE centers SET status='inactive'")]){
  const x=fixture();try{
   x.addMembership();const p=await x.proof();mutation(x);
   x.sql.exec('BEGIN');
   try{x.sql.exec("INSERT INTO effects VALUES('unexpected')");p.assertion.run();assert.fail('stale proof passed');}
   catch(e){x.sql.exec('ROLLBACK');assert.match(String(e),/malformed JSON/);}
   assert.equal(x.sql.prepare('SELECT count(*) n FROM effects').get().n,0);
  }finally{x.sql.close();}
 }
});
