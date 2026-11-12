import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {verifiedDiaryTeacherLegalName} from '../src/modules/learning-mission/application/verified-diary-teacher-name.ts';
// PAP-1819 / Epic PAP-1676 — no identity inferred from a naked Staff label.
const actor='11111111-1111-7111-8111-111111111111';
const staff='22222222-2222-7222-8222-222222222222';
function setup(){
 const sql=new DatabaseSync(':memory:');
 sql.exec("CREATE TABLE access_users(id TEXT,staff_member_id TEXT,status TEXT);"
 +"CREATE TABLE workforce_staff_members(id TEXT,display_label TEXT,status TEXT);"
 +"CREATE TABLE workforce_staff_registration_requests(id TEXT,approved_staff_member_id TEXT,status TEXT,display_label TEXT,government_id_last4 TEXT,reviewed_at TEXT,reviewed_by_user_id TEXT);"
 +"CREATE TABLE workforce_staff_registration_documents(registration_request_id TEXT,document_kind TEXT,side TEXT);");
 sql.prepare('INSERT INTO access_users VALUES(?,?,?)').run(actor,staff,'active');
 sql.prepare('INSERT INTO workforce_staff_members VALUES(?,?,?)').run(staff,'Nguyễn Thị Trang','active');
 sql.prepare('INSERT INTO workforce_staff_registration_requests VALUES(?,?,?,?,?,?,?)')
  .run('reg',staff,'APPROVED','Nguyễn Thị Trang','1234','2026-11-01T00:00:00Z','reviewer');
 sql.prepare('INSERT INTO workforce_staff_registration_documents VALUES(?,?,?)').run('reg','government_id','front');
 sql.prepare('INSERT INTO workforce_staff_registration_documents VALUES(?,?,?)').run('reg','government_id','back');
 const db={prepare:q=>({bind:(...params)=>({first:async()=>sql.prepare(q).get(...params)})})};
 const read=()=>verifiedDiaryTeacherLegalName(db,actor);
 return {sql,read};
}
test('PAP-1819 name only from approved source with both CCCD sides',async()=>{
 const x=setup();try{assert.equal(await x.read(),'Nguyễn Thị Trang');}finally{x.sql.close();}
});
test('PAP-1819 fail closed on missing back, mismatched name, unapproved registration',async()=>{
 const x=setup();try{
  x.sql.exec("DELETE FROM workforce_staff_registration_documents WHERE side='back'");
  assert.equal(await x.read(),null);
  x.sql.exec("INSERT INTO workforce_staff_registration_documents VALUES('reg','government_id','back')");
  x.sql.exec("UPDATE workforce_staff_registration_requests SET display_label='Tên khác'");
  assert.equal(await x.read(),null);
  x.sql.exec("UPDATE workforce_staff_registration_requests SET display_label='Nguyễn Thị Trang',status='PENDING'");
  assert.equal(await x.read(),null);
 }finally{x.sql.close();}
});
test('PAP-1819 denies unknown actor and disabled account',async()=>{
 const x=setup();try{
  assert.equal(await verifiedDiaryTeacherLegalName({prepare(){throw Error('should not query')}},'not-an-id'),null);
  x.sql.exec("UPDATE access_users SET status='disabled'");
  assert.equal(await x.read(),null);
 }finally{x.sql.close();}
});
