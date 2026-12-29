import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createCanonicalId,parseCanonicalId} from '../src/platform/ids/canonical-id.ts';

// PAP-2733 / PAP-2718 synthetic only. Exact source fixtures, not a deployment migration.
const fixture=(name,digest)=>{
 const bytes=readFileSync(new URL('./fixtures/pap2733-quote-continuity/'+name,import.meta.url));
 assert.equal(createHash('sha256').update(bytes).digest('hex'),digest);
 return bytes.toString('utf8');
};
const legacy=fixture('legacy.sql','fd38902be1831d64d03a47339a806c6a41141ab978613395c41393f54e7cd1e6');
const retention=fixture('retention.sql','4af8f16eccd126e1826a853480b36eb1718a214e1e9cf0a92c4d2f778fedc864');
const scopeSchema=[
 'CREATE TABLE candidate_operator_scope(quote_id INTEGER PRIMARY KEY REFERENCES quotes(id), center_id TEXT NOT NULL, creator_actor TEXT NOT NULL, creator_shift TEXT NOT NULL);',
 'CREATE TRIGGER candidate_scope_no_update BEFORE UPDATE ON candidate_operator_scope BEGIN SELECT RAISE(ABORT, \'immutable quote scope\'); END;',
 'CREATE TRIGGER candidate_scope_no_delete BEFORE DELETE ON candidate_operator_scope BEGIN SELECT RAISE(ABORT, \'immutable quote scope\'); END;',
].join('\n');
const createIntent='fixture-create-id';
const draft=JSON.stringify({learners:[{name:'Synthetic'}],_createIntent:{id:createIntent,fingerprint:'fixture'}});
const clock=1_700_000_000;
function setup(){
 const db=new DatabaseSync(':memory:');
 db.exec('PRAGMA foreign_keys=ON;'+legacy+retention);
 const initial=db.prepare("INSERT INTO quotes(status,draft_json,updated_at,event) VALUES('draft',?,?,'CREATE') RETURNING id").get(draft,clock).id;
 db.prepare("UPDATE quotes SET status='issued',revision=2,snapshot_json=?,token_hash=?,slug_hash=?,issued_at=?,expires_at=?,updated_at=?,event='ISSUE' WHERE id=?").run('{}','a'.repeat(64),'b'.repeat(64),clock,clock+604800,clock,initial);
 return {db,initial};
}
const readAll=db=>({quotes:db.prepare('SELECT * FROM quotes ORDER BY id').all(),audit:db.prepare('SELECT * FROM quote_audit ORDER BY quote_id,revision').all()});
const visible=(db,center)=>db.prepare("SELECT q.id FROM quotes q JOIN candidate_operator_scope s ON s.quote_id=q.id WHERE s.center_id=? AND q.status!='archived' ORDER BY q.id").all(center).map(x=>x.id);
test('additive candidate retains legacy identity, issued snapshot, hashes, expiry and complete audit byte-for-byte',()=>{
 const {db,initial}=setup();try{
  const pre=readAll(db);db.exec(scopeSchema);
  assert.deepEqual(readAll(db),pre);
  assert.deepEqual(visible(db,'center-a'),[]);assert.deepEqual(visible(db,'center-b'),[]);
  assert.equal(db.prepare("SELECT id FROM quotes WHERE token_hash=? AND slug_hash=? AND status='issued' AND expires_at>?").get('a'.repeat(64),'b'.repeat(64),clock).id,initial);
  assert.throws(()=>db.prepare("UPDATE quote_audit SET event='UPDATE'").run(),/append only/);
 }finally{db.close()}
});
test('new candidate scope is Center-partitioned, immutable and shares the original quote ID sequence',()=>{
 const {db,initial}=setup();try{
  db.exec(scopeSchema);
  const insert=db.prepare("INSERT INTO quotes(status,draft_json,updated_at,event) VALUES('draft',?,?,'CREATE') RETURNING id");
  function create(center,actor,shift){
   db.exec('BEGIN');
   try{const id=insert.get('{}',clock).id;db.prepare('INSERT INTO candidate_operator_scope VALUES(?,?,?,?)').run(id,center,actor,shift);db.exec('COMMIT');return id}
   catch(error){db.exec('ROLLBACK');throw error}
  }
  const a=create('center-a','actor-a','shift-a'),b=create('center-b','actor-b','shift-b');
  assert.equal(a,initial+1);assert.equal(b,a+1);
  assert.deepEqual(visible(db,'center-a'),[a]);assert.deepEqual(visible(db,'center-b'),[b]);
  assert.throws(()=>db.prepare('UPDATE candidate_operator_scope SET center_id=? WHERE quote_id=?').run('center-b',a),/immutable quote scope/);
  assert.throws(()=>db.prepare('DELETE FROM candidate_operator_scope WHERE quote_id=?').run(a),/immutable quote scope/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM quote_audit').get().n,4);
 }finally{db.close()}
});
test('PAP-2718 expiry redaction stays append-only with original create id, receipt and immutable tombstone',()=>{
 const {db,initial}=setup();try{
  db.exec(scopeSchema);
  const tomb=JSON.stringify({_createIntent:{id:createIntent},_retention:{policySha256:'c'.repeat(64),reason:'ISSUE_EXPIRED',decisionRef:'SYNTHETIC',priorRevision:2}});
  const expire=db.prepare("UPDATE quotes SET draft_json=?,snapshot_json=NULL,token_hash=NULL,slug_hash=NULL,issued_at=NULL,expires_at=NULL,status='archived',revision=3,event='ARCHIVE',updated_at=? WHERE id=?");
  assert.throws(()=>expire.run(tomb,clock+1,initial),/invalid retention tombstone/);
  assert.equal(expire.run(tomb,clock+604800,initial).changes,1);
  assert.deepEqual(JSON.parse(db.prepare('SELECT draft_json FROM quotes WHERE id=?').get(initial).draft_json),JSON.parse(tomb));
  const receipt=db.prepare('SELECT quote_id,prior_revision,revision FROM quote_retention_receipts').get();
  assert.deepEqual({...receipt},{quote_id:initial,prior_revision:2,revision:3});
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM quote_audit').get().n,3);
  assert.throws(()=>db.prepare('UPDATE quotes SET updated_at=updated_at+1 WHERE id=?').run(initial),/tombstone immutable/);
  assert.throws(()=>db.prepare('DELETE FROM quote_retention_receipts').run(),/append only/);
  assert.deepEqual(visible(db,'center-a'),[]);
 }finally{db.close()}
});

test('metadata failure rolls back candidate draft and original audit in the same transaction',()=>{
 const {db}=setup();try{
  db.exec(scopeSchema);const before=readAll(db);
  db.exec('BEGIN');
  const id=db.prepare("INSERT INTO quotes(status,draft_json,updated_at,event) VALUES('draft','{}',?,'CREATE') RETURNING id").get(clock).id;
  assert.throws(()=>db.prepare('INSERT INTO candidate_operator_scope VALUES(?,?,?,?)').run(id,null,'actor','shift'),/NOT NULL/);
  db.exec('ROLLBACK');
  assert.deepEqual(readAll(db),before);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM candidate_operator_scope').get().n,0);
 }finally{db.close()}
});
test('PAP-2718 keeps locked payment-report records on hold even after expiry',()=>{
 const {db,initial}=setup();try{
  db.exec(scopeSchema);
  db.prepare("UPDATE quotes SET locked_json='{}',reports_json='[{}]',revision=3,event='REPORT',updated_at=? WHERE id=?").run(clock+1,initial);
  const before=readAll(db);
  const tomb=JSON.stringify({_createIntent:{id:createIntent},_retention:{policySha256:'c'.repeat(64),reason:'ISSUE_EXPIRED',decisionRef:'SYNTHETIC',priorRevision:3}});
  assert.throws(()=>db.prepare("UPDATE quotes SET draft_json=?,snapshot_json=NULL,token_hash=NULL,slug_hash=NULL,issued_at=NULL,expires_at=NULL,locked_json=NULL,reports_json='[]',status='archived',revision=4,event='ARCHIVE',updated_at=? WHERE id=?").run(tomb,clock+604800,initial),/invalid retention tombstone/);
  assert.deepEqual(readAll(db),before);
 }finally{db.close()}
});


// PAP-2733 proposal rehearsal: Core UUIDv7 is an internal identity, not a new
// public capability. No production rows or runtime migration are used.
const candidateIdentitySchema = [
 "CREATE TABLE candidate_quote_identity(quote_id INTEGER PRIMARY KEY REFERENCES quotes(id), core_id TEXT NOT NULL UNIQUE);",
 "CREATE TRIGGER candidate_identity_no_update BEFORE UPDATE ON candidate_quote_identity BEGIN SELECT RAISE(ABORT, 'immutable quote identity'); END;",
 "CREATE TRIGGER candidate_identity_no_delete BEFORE DELETE ON candidate_quote_identity BEGIN SELECT RAISE(ABORT, 'immutable quote identity'); END;",
].join('\n');
function mapCandidateIdentities(db, nextId=createCanonicalId) {
 db.exec('BEGIN IMMEDIATE');
 try {
  const unmapped=db.prepare('SELECT q.id FROM quotes q LEFT JOIN candidate_quote_identity m ON m.quote_id=q.id WHERE m.quote_id IS NULL ORDER BY q.id').all();
  const insert=db.prepare('INSERT INTO candidate_quote_identity VALUES(?,?)');
  for(const row of unmapped) insert.run(row.id,parseCanonicalId(nextId()));
  db.exec('COMMIT');
 } catch(error) {db.exec('ROLLBACK');throw error}
}
const identityManifest=db=>db.prepare('SELECT * FROM candidate_quote_identity ORDER BY quote_id').all();
test('Core identity rehearsal preserves legacy link, audit, and numeric mapping across retry',()=>{
 const {db,initial}=setup();try{
  db.exec(candidateIdentitySchema);
  const before=readAll(db);
  const seq=db.prepare("SELECT seq FROM sqlite_sequence WHERE name='quotes'").get();
  mapCandidateIdentities(db);
  const mapping=identityManifest(db);
  assert.equal(mapping.length,1);assert.equal(mapping[0].quote_id,initial);
  assert.equal(parseCanonicalId(mapping[0].core_id),mapping[0].core_id);
  mapCandidateIdentities(db,()=>{throw Error('already mapped')});
  assert.deepEqual(identityManifest(db),mapping);
  assert.deepEqual(readAll(db),before);
  assert.deepEqual(db.prepare("SELECT seq FROM sqlite_sequence WHERE name='quotes'").get(),seq);
  assert.equal(db.prepare("SELECT id FROM quotes WHERE token_hash=? AND slug_hash=? AND expires_at>?").get('a'.repeat(64),'b'.repeat(64),clock).id,initial);
  assert.throws(()=>db.prepare('UPDATE candidate_quote_identity SET core_id=? WHERE quote_id=?').run(createCanonicalId(),initial),/immutable quote identity/);
  assert.throws(()=>db.prepare('DELETE FROM candidate_quote_identity WHERE quote_id=?').run(initial),/immutable quote identity/);
 }finally{db.close()}
});
test('Core identity rehearsal fails atomically on collision or malformed canonical ID',()=>{
 const {db}=setup();try{
  db.exec(candidateIdentitySchema);
  db.prepare("INSERT INTO quotes(status,draft_json,updated_at,event) VALUES('draft','{}',?,'CREATE')").run(clock);
  const before=readAll(db);
  const duplicate=createCanonicalId();
  assert.throws(()=>mapCandidateIdentities(db,()=>duplicate),/UNIQUE/);
  assert.deepEqual(identityManifest(db),[]);
  assert.throws(()=>mapCandidateIdentities(db,()=> 'legacy-slug'),/UUIDv7/);
  assert.deepEqual(identityManifest(db),[]);
  assert.deepEqual(readAll(db),before);
  mapCandidateIdentities(db);
  assert.equal(new Set(identityManifest(db).map(x=>x.core_id)).size,2);
 }finally{db.close()}
});
test('Core identity rehearsal maps new drafts without assigning legacy quotes to guessed Centers',()=>{
 const {db,initial}=setup();try{
  db.exec(candidateIdentitySchema+scopeSchema);
  mapCandidateIdentities(db);
  const original=identityManifest(db)[0];
  const id=db.prepare("INSERT INTO quotes(status,draft_json,updated_at,event) VALUES('draft','{}',?,'CREATE') RETURNING id").get(clock).id;
  db.prepare('INSERT INTO candidate_operator_scope VALUES(?,?,?,?)').run(id,'center-a','actor-a','shift-a');
  mapCandidateIdentities(db);
  const mappings=identityManifest(db);
  assert.equal(id,initial+1);assert.equal(mappings.length,2);
  assert.deepEqual(mappings[0],original);
  assert.notEqual(mappings[0].core_id,mappings[1].core_id);
  assert.deepEqual(visible(db,'center-a'),[id]);
  assert.deepEqual(visible(db,'center-b'),[]);
 }finally{db.close()}
});
