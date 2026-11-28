import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {readStaffMissionTimekeepingEvidence} from '../src/modules/learning-mission/application/staff-mission-timekeeping-evidence.ts';
const id=n=>'01990000-0000-7000-8000-'+String(n).padStart(12,'0');
const staff=id(1),center=id(2),actor=id(3),foreignStaff=id(4),foreignCenter=id(5);
const scope={staffMemberId:staff,centerId:center,fromDate:'2026-11-01',throughDate:'2026-11-28'};
const at=h=>'2026-11-28T'+h+':00:00.000Z';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY);
 CREATE TABLE centers(id TEXT PRIMARY KEY);
 CREATE TABLE access_users(id TEXT PRIMARY KEY);
 CREATE TABLE workforce_shift_assignments(id TEXT PRIMARY KEY,staff_member_id TEXT,center_id TEXT,work_date TEXT,status TEXT);`);
 sql.exec(read('../migrations/0014_workforce_timekeeping.sql'));
 sql.exec(read('../migrations/0083_workforce_timekeeping_corrections.sql'));
 for(const s of [staff,foreignStaff])sql.prepare('INSERT INTO workforce_staff_members VALUES(?)').run(s);
 for(const c of [center,foreignCenter])sql.prepare('INSERT INTO centers VALUES(?)').run(c);
 sql.prepare('INSERT INTO access_users VALUES(?)').run(actor);
 function open(n,s=staff,c=center,date='2026-11-28'){
   sql.prepare(`INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,work_date,status,check_in_at,created_at,updated_at)
 VALUES(?,?,?,?,'OPEN',?,?,?)`).run(id(n),s,c,date,at('08'),at('08'),at('08'));
 }
 function close(n){
   sql.prepare("UPDATE workforce_timekeeping_sessions SET status='CLOSED',check_out_at=?,close_mutation_id=?,updated_at=? WHERE id=?").run(at('09'),id(n+100),at('09'),id(n));
 }
 function correct(n,session,previous=null){
   const row=sql.prepare('SELECT * FROM workforce_timekeeping_sessions WHERE id=?').get(id(session));
   sql.prepare(`INSERT INTO workforce_timekeeping_corrections(id,timekeeping_session_id,correction_type,reason,original_facts_json,corrected_check_in_at,corrected_check_out_at,created_by_user_id,supersedes_correction_id,created_at)
 VALUES(?,?,'CHECK_OUT_AT','Verified correction',?,?,?,?,?,?)`).run(id(n),id(session),JSON.stringify({checkInAt:row.check_in_at,checkOutAt:row.check_out_at,assignmentId:row.assignment_id,workDate:row.work_date}),at('08'),at('10'),actor,previous,at('11'));
 }
 class Stmt{
   constructor(query,args=[]){this.query=query;this.args=args}
   bind(...args){return new Stmt(this.query,args)}
   all(){return Promise.resolve({results:sql.prepare(this.query).all(...this.args)})}
   check(){return sql.prepare(this.query).get(...this.args)}
 }
 const db={prepare:q=>new Stmt(q)};
 return {sql,db,open,close,correct};
}
test('canonical evidence is scoped and uses current correction head; no approved-hours claim',async()=>{
 const x=fixture();try{
   x.open(10);x.close(10);x.correct(20,10);x.correct(21,10,id(20));
   x.open(11,foreignStaff,center);x.close(11);
   x.open(12,staff,foreignCenter);x.close(12);
   x.open(13);
   const proof=await readStaffMissionTimekeepingEvidence(x.db,scope);
   assert.equal(proof.evidence.length,2);
   assert.equal(proof.evidence[0].correctionId,id(21));
   assert.equal(proof.evidence[0].effectiveEnd,at('10'));
   assert.equal(proof.evidence[1].status,'OPEN');
   assert.equal(proof.evidence[1].effectiveEnd,null);
   assert.equal(proof.assertion.check().guard_ok,1);
 }finally{x.sql.close()}
});
test('source assertion invalidates a closure and a later correction',async()=>{
 const x=fixture();try{
   x.open(10);
   const openProof=await readStaffMissionTimekeepingEvidence(x.db,scope);
   x.close(10);
   assert.throws(()=>openProof.assertion.check(),/malformed JSON/);
   const closedProof=await readStaffMissionTimekeepingEvidence(x.db,scope);
   x.correct(20,10);
   assert.throws(()=>closedProof.assertion.check(),/malformed JSON/);
 }finally{x.sql.close()}
});
test('empty evidence is explicit and new in-scope sessions invalidate it',async()=>{
 const x=fixture();try{
   const proof=await readStaffMissionTimekeepingEvidence(x.db,scope);
   assert.deepEqual(proof.evidence,[]);
   assert.equal(proof.assertion.check().guard_ok,1);
   x.open(11,foreignStaff,center);x.close(11);
   assert.equal(proof.assertion.check().guard_ok,1);
   x.open(12);
   assert.throws(()=>proof.assertion.check(),/malformed JSON/);
   await assert.rejects(()=>readStaffMissionTimekeepingEvidence(x.db,{...scope,fromDate:'2026-02-30'}),/SCOPE_INVALID/);
 }finally{x.sql.close()}
});
