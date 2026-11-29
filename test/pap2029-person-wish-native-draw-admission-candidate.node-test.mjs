import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const sql=n=>readFileSync(new URL('../ops/'+n,import.meta.url),'utf8');
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE persons(id TEXT PRIMARY KEY);
 CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE person_student_profile_links(student_profile_id TEXT PRIMARY KEY,person_id TEXT UNIQUE);
 CREATE TABLE person_student_profile_explicit_links(student_profile_id TEXT PRIMARY KEY,person_id TEXT UNIQUE);
 CREATE VIEW student_profile_identity_view AS SELECT s.id,l.person_id,s.status FROM student_profiles s JOIN person_student_profile_links l ON l.student_profile_id=s.id UNION ALL SELECT s.id,l.person_id,s.status FROM student_profiles s JOIN person_student_profile_explicit_links l ON l.student_profile_id=s.id;
 CREATE TABLE student_center_affiliations(student_profile_id TEXT PRIMARY KEY,center_id TEXT);
 CREATE TABLE student_visits(id TEXT PRIMARY KEY,student_profile_id TEXT,center_id TEXT,checked_in_at TEXT,checked_out_at TEXT,version INTEGER);
 CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY,status TEXT);
 CREATE TABLE person_staff_member_links(staff_member_id TEXT PRIMARY KEY,person_id TEXT UNIQUE);
 CREATE TABLE workforce_timekeeping_sessions(id TEXT PRIMARY KEY,staff_member_id TEXT,center_id TEXT,status TEXT,check_in_at TEXT,check_out_at TEXT);
 INSERT INTO persons VALUES('p1'),('p2'),('p3');
 INSERT INTO centers VALUES('c1','active'),('c2','active');
 INSERT INTO student_profiles VALUES('s1','ACTIVE'),('s2','ACTIVE');
 INSERT INTO person_student_profile_links VALUES('s1','p1');
 INSERT INTO person_student_profile_explicit_links VALUES('s2','p2');
 INSERT INTO student_center_affiliations VALUES('s1','c1'),('s2','c1');
 INSERT INTO student_visits VALUES('v1','s1','c1','open',NULL,1),('v2','s2','c1','open',NULL,1);
 INSERT INTO workforce_staff_members VALUES('w1','active');
 INSERT INTO person_staff_member_links VALUES('w1','p1');
 INSERT INTO workforce_timekeeping_sessions VALUES('t1','w1','c1','OPEN','open',NULL);`);
 db.exec(sql('pap2029-person-pls-contract-candidate.sql'));
 db.exec(sql('pap2029-person-wish-native-draw-admission-candidate.sql'));
 const e=db.prepare('INSERT INTO candidate_person_pls_events VALUES(?,?,?,?,?,?,?,?,?)');
 for(const p of ['p1','p2','p3'])e.run('award-'+p,p,'c1','actor','STAFF_TRAINING','complete-'+p,100,null,'01');
 const draw=(id,p='p1',c='c1')=>e.run(id,p,c,'actor','WISH_DRAW',id,-10,null,'02');
 const receipt=(id,kind='STUDENT_VISIT',source='v1',version=1,balance=100,at='open',mode='')=>{
  if(!['','OR IGNORE','OR REPLACE'].includes(mode))throw Error('mode');
  db.prepare('INSERT '+mode+' INTO candidate_person_wish_draw_presence VALUES(?,?,?,?,?,?)').run(id,kind,source,at,version,balance);
 };
 const balance=p=>db.prepare('SELECT balance FROM candidate_person_pls_balances WHERE person_id=?').get(p).balance;
 const tx=fn=>{db.exec('BEGIN');try{fn();db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}};
 return {db,e,draw,receipt,balance,tx};
}
test('original and explicit Student and native Staff use the same Person balance',()=>{
 const {db,draw,receipt,balance,tx}=fixture();try{
  tx(()=>{draw('a');receipt('a')});
  tx(()=>{draw('b','p2');receipt('b','STUDENT_VISIT','v2')});
  tx(()=>{draw('c');receipt('c','TIMEKEEPING_SESSION','t1',null,90)});
  assert.equal(balance('p1'),80);assert.equal(balance('p2'),90);
 }finally{db.close()}
});
test('wrong Person or Center and missing/Guest source deny and roll back debit',()=>{
 const {db,draw,receipt,balance,tx}=fixture();try{
  for(const [p,c,kind,source,version] of [['p2','c1','STUDENT_VISIT','v1',1],['p1','c2','STUDENT_VISIT','v1',1],['p3','c1','TIMEKEEPING_SESSION','t1',null],['p1','c2','TIMEKEEPING_SESSION','t1',null],['p1','c1','STUDENT_VISIT','missing',1],['p1','c1','GUEST_VISIT','g1',null]]){
   assert.throws(()=>tx(()=>{draw('bad',p,c);receipt('bad',kind,source,version)}),/WISH_NATIVE_PRESENCE_STALE|CHECK constraint/);
   assert.equal(balance(p),100);
  }
 }finally{db.close()}
});
test('checkout, changed version, inactive source and affiliation drift invalidate stale snapshot',()=>{
 const {db,draw,receipt,balance,tx}=fixture();try{
  db.exec("UPDATE student_visits SET version=2 WHERE id='v1'");
  assert.throws(()=>tx(()=>{draw('a');receipt('a')}),/WISH_NATIVE_PRESENCE_STALE/);
  db.exec("UPDATE student_center_affiliations SET center_id='c2' WHERE student_profile_id='s1'");
  assert.throws(()=>tx(()=>{draw('a');receipt('a','STUDENT_VISIT','v1',2)}),/WISH_NATIVE_PRESENCE_STALE/);
  db.exec("UPDATE workforce_timekeeping_sessions SET status='CLOSED',check_out_at='closed'");
  assert.throws(()=>tx(()=>{draw('a');receipt('a','TIMEKEEPING_SESSION','t1',null)}),/WISH_NATIVE_PRESENCE_STALE/);
  assert.equal(balance('p1'),100);
 }finally{db.close()}
});
test('concurrent Quick Choice debit invalidates stale Wish balance even if enough remains',()=>{
 const {db,e,draw,receipt,balance,tx}=fixture();try{
  e.run('shop','p1',null,'actor','QUICK_CHOICE','purchase',-30,null,'02');
  assert.throws(()=>tx(()=>{draw('a');receipt('a')}),/WISH_NATIVE_BALANCE_STALE/);
  assert.equal(balance('p1'),70);
  tx(()=>{draw('a');receipt('a','STUDENT_VISIT','v1',1,70)});
  assert.equal(balance('p1'),60);
 }finally{db.close()}
});
test('receipt immutable; conflict strategies cannot silently replace or suppress replay',()=>{
 const {db,draw,receipt,tx}=fixture();try{
  tx(()=>{draw('a');receipt('a')});
  for(const mode of ['','OR IGNORE','OR REPLACE'])assert.throws(()=>receipt('a','STUDENT_VISIT','v1',1,100,'open',mode),/WISH_NATIVE_PRESENCE_DUPLICATE/);
  assert.throws(()=>db.exec("UPDATE candidate_person_wish_draw_presence SET source_id='other'"),/WISH_NATIVE_PRESENCE_IMMUTABLE/);
  assert.throws(()=>db.exec("DELETE FROM candidate_person_wish_draw_presence"),/WISH_NATIVE_PRESENCE_IMMUTABLE/);
 }finally{db.close()}
});
