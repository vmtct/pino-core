// PAP-2029: synthetic SQLite contract, no mounted routes or live data.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const sql=name=>readFileSync(new URL('../ops/'+name,import.meta.url),'utf8');
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE persons(id TEXT PRIMARY KEY); CREATE TABLE centers(id TEXT PRIMARY KEY); INSERT INTO persons VALUES('p1'),('p2'); INSERT INTO centers VALUES('c1'),('c2'); CREATE TABLE pinoria_pls_wish_settlements(debit_id TEXT PRIMARY KEY,student_profile_id TEXT,center_id TEXT,family_id TEXT); CREATE TABLE pinoria_pls_wish_settlement_commits(debit_id TEXT PRIMARY KEY); CREATE TABLE pinoria_pls_wish_reversal_commits(debit_id TEXT PRIMARY KEY); CREATE TABLE pinoria_pls_wish_pity_transitions(debit_id TEXT,student_profile_id TEXT,center_id TEXT,family_id TEXT,action TEXT,before4 INTEGER,before5 INTEGER,before_featured INTEGER,after4 INTEGER,after5 INTEGER,after_featured INTEGER);");
 db.exec(sql('pap2029-person-pls-contract-candidate.sql'));
 db.exec(sql('pap2029-person-wish-pity-candidate.sql'));
 const event=db.prepare('INSERT INTO candidate_person_pls_events VALUES(?,?,?,?,?,?,?,?,?)');
 for(const p of ['p1','p2'])event.run('award-'+p,p,'c1','actor','STAFF_TRAINING','complete-'+p,1000,null,'00');
 const source=(id,{person='p1',center='c1',family='f1',before=[0,0,0],after=[1,1,0],commit=true}={})=>{
  db.prepare('INSERT INTO pinoria_pls_wish_settlements VALUES(?,?,?,?)').run(id,'s-'+person,center,family);
  if(commit)db.prepare('INSERT INTO pinoria_pls_wish_settlement_commits VALUES(?)').run(id);
  db.prepare('INSERT INTO pinoria_pls_wish_pity_transitions VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id,'s-'+person,center,family,'DRAW',...before,...after);
  event.run('draw-'+id,person,center,'actor','WISH_DRAW',id,-10,null,'01');
 };
 const refund=(id,{person='p1',center='c1',family='f1',before=[1,1,0],after=[0,0,0],commit=true}={})=>{
  if(commit)db.prepare('INSERT INTO pinoria_pls_wish_reversal_commits VALUES(?)').run(id);
  db.prepare('INSERT INTO pinoria_pls_wish_pity_transitions VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id,'s-'+person,center,family,'REVERSE',...before,...after);
  event.run('refund-'+id,person,center,'actor','WISH_REFUND',id,10,'draw-'+id,'02');
 };
 const append=(id,{person='p1',center='c1',family='f1',revision=1,action='DRAW',before=[0,0,0],after=[1,1,0],mode=''}={})=>{
  if(!['','OR IGNORE','OR REPLACE'].includes(mode))throw Error('test mode');
  db.prepare('INSERT '+mode+' INTO candidate_person_wish_pity_transitions VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(person,center,family,revision,id,action,...before,...after);
 };
 return {db,source,refund,append};
}
test('Person Center family scopes share sequential state and partition independent scopes',()=>{
 const {db,source,append}=fixture();try{
  source('a');append('draw-a');
  source('b',{before:[1,1,0],after:[2,2,0]});append('draw-b',{revision:2,before:[1,1,0],after:[2,2,0]});
  source('c',{center:'c2'});append('draw-c',{center:'c2'});
  source('d',{family:'f2'});append('draw-d',{family:'f2'});
  source('e',{person:'p2'});append('draw-e',{person:'p2'});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM candidate_person_wish_pity_transitions').get().n,5);
 }finally{db.close()}
});
test('wrong identity, family, state and uncommitted source fail closed',()=>{
 const {db,source,append}=fixture();try{
  source('a');source('b',{commit:false});
  for(const input of [{person:'p2'},{center:'c2'},{family:'f2'},{after:[2,2,0]}])assert.throws(()=>append('draw-a',input),/PERSON_WISH_PITY_SOURCE/);
  assert.throws(()=>append('draw-b'),/PERSON_WISH_PITY_SOURCE/);
  assert.throws(()=>append('draw-a',{revision:2}),/PERSON_WISH_PITY_STALE/);
 }finally{db.close()}
});
test('exact latest reversal restores prior head; older reversal cannot erase later pity',()=>{
 const {db,source,refund,append}=fixture();try{
  source('a');append('draw-a');
  source('b',{before:[1,1,0],after:[2,2,0]});append('draw-b',{revision:2,before:[1,1,0],after:[2,2,0]});
  refund('a',{before:[2,2,0],after:[0,0,0]});
  assert.throws(()=>append('refund-a',{action:'REVERSE',revision:3,before:[2,2,0],after:[0,0,0]}),/PERSON_WISH_PITY_REVERSAL_DEPENDENCY/);
  refund('b',{before:[2,2,0],after:[1,1,0]});
  append('refund-b',{action:'REVERSE',revision:3,before:[2,2,0],after:[1,1,0]});
  assert.equal(db.prepare('SELECT after4 FROM candidate_person_wish_pity_transitions WHERE revision=3').get().after4,1);
 }finally{db.close()}
});
test('replay and immutable transition cannot be suppressed or overwritten',()=>{
 const {db,source,append}=fixture();try{
  source('a');append('draw-a');
  for(const mode of ['','OR IGNORE','OR REPLACE'])assert.throws(()=>append('draw-a',{mode}),/PERSON_WISH_PITY_DUPLICATE/);
  assert.throws(()=>db.exec('UPDATE candidate_person_wish_pity_transitions SET after4=0'),/PERSON_WISH_PITY_IMMUTABLE/);
  assert.throws(()=>db.exec('DELETE FROM candidate_person_wish_pity_transitions'),/PERSON_WISH_PITY_IMMUTABLE/);
 }finally{db.close()}
});
test('failed pity CAS rolls back ledger/source in same caller transaction',()=>{
 const {db,source,append}=fixture();try{
  source('a');append('draw-a');
  db.exec('BEGIN');
  source('b');
  assert.throws(()=>append('draw-b',{revision:2}),/PERSON_WISH_PITY_STALE/);
  db.exec('ROLLBACK');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events WHERE id='draw-b'").get().n,0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM pinoria_pls_wish_settlements WHERE debit_id='b'").get().n,0);
 }finally{db.close()}
});
