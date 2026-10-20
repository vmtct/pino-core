import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {PathDiaryEvidenceService} from '../src/modules/learning-mission/application/path-diary-evidence-service.ts';
import {countVerifiedPrivateDiaryEvidence} from '../src/modules/learning-mission/application/private-diary-evidence.ts';
import {PathDiaryPrivateEvidenceReader} from '../src/modules/learning-mission/application/path-diary-private-evidence-reader.ts';

const diary='018dfafb-8840-7a22-a95f-785cc68d4f09';
const center='018dfafb-8840-7a22-a95f-785cc68d4f02';
const student='018dfafb-8840-7a22-a95f-785cc68d4f04';
const user='018dfafb-8840-7a22-a95f-785cc68d4f05';
const classId='018dfafb-8840-7a22-a95f-785cc68d4f01';
const path='018dfafb-8840-7a22-a95f-785cc68d4f03';
const img=Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,0]);
const encoded=btoa(String.fromCharCode(...img));
function setup(){
 const sql=new DatabaseSync(':memory:');
 sql.exec('PRAGMA foreign_keys=ON');
 for(const n of ['0127_learning_path_diaries_v18b.sql','0129_learning_path_diary_private_evidence.sql']){
  sql.exec(readFileSync(new URL('../migrations/'+n,import.meta.url),'utf8'));
 }
 sql.exec("CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER);");
 sql.exec("CREATE TABLE command_receipts(id TEXT PRIMARY KEY,command_scope TEXT,idempotency_key_hash TEXT,request_fingerprint TEXT,subject_id TEXT,result_json TEXT,completed_at TEXT,UNIQUE(command_scope,idempotency_key_hash));");
 sql.prepare('INSERT INTO learning_path_diaries(id,center_id,student_id,teaching_context_key,path_key,running_class_id,registered_at,registered_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
  .run(diary,center,student,classId+':2026-10-20',path,classId,'now',user,'now','now');
 class Stmt {
  constructor(q,args=[]){this.q=q;this.args=args;}
  bind(...args){return new Stmt(this.q,args);}
  first(){return Promise.resolve(sql.prepare(this.q).get(...this.args)??null);}
  all(){return Promise.resolve({results:sql.prepare(this.q).all(...this.args)});}
  run(){return Promise.resolve(sql.prepare(this.q).run(...this.args));}
 }
 let beforeBatch=null;
 const db={prepare:q=>new Stmt(q),batch:async statements=>{
  if(beforeBatch){const f=beforeBatch;beforeBatch=null;f(sql);}
  sql.exec('BEGIN');try{for(const s of statements)await s.run();sql.exec('COMMIT');return [];}
  catch(e){sql.exec('ROLLBACK');throw e;}
 }};
 let deny=false,modifyHead=false;
 const objects=new Map(),writes=[];
 const bucket={
  put:async(key,bytes,opt)=>{
   writes.push({key,opt});
   const data={size:bytes.byteLength,etag:'etag-'+writes.length,version:'ver-'+writes.length,
    httpMetadata:{contentType:opt.httpMetadata.contentType},customMetadata:opt.customMetadata};
   objects.set(key,data);return data;
  },
  head:async key=>modifyHead?{...objects.get(key),size:1}:objects.get(key)??null,
  delete:async key=>{objects.delete(key)},
 };
 const auth={authorize:async()=>{if(deny)throw new Error('DENIED')}};
 const service=new PathDiaryEvidenceService(db,auth,bucket,'pino-private',()=>new Date('2026-10-20T07:00:00.000Z'));
 const ctx={requestId:'r1',environment:'development',actor:{actorType:'user',actorId:user}};
 let n=0;
 const command=()=>{n++;return {mimeType:'image/png',base64:encoded,
  idempotencyKeyHash:n.toString(16).padStart(64,'0'),requestFingerprint:(n+40).toString(16).padStart(64,'0')}};
 const count=table=>sql.prepare('SELECT count(*) n FROM '+table).get().n;
 return {service,db,bucket,objects,writes,sql,auth,ctx,command,count,deny:()=>{deny=true},modify:()=>{modifyHead=true},beforeBatch:fn=>{beforeBatch=fn}};
}
test('R2 write then immutable D1 receipt: verified object allows Close proof; replay does not reupload',async()=>{
 const x=setup(),req=x.command();
 const saved=await x.service.upload(x.ctx,diary,center,req);
 assert.equal(saved.diaryId,diary);
 assert.equal(saved.byteSize,img.length);
 assert.equal(x.count('learning_path_diary_private_evidence'),1);
 assert.equal(x.count('command_receipts'),1);
 assert.equal(x.count('audit_events'),1);
 assert.equal(await countVerifiedPrivateDiaryEvidence(x.db,x.bucket,'pino-private',diary,center),1);
 assert.equal((await x.service.upload(x.ctx,diary,center,req)).id,saved.id);
 assert.equal(x.writes.length,1);
 x.sql.close();
});
test('wrong Center and actor are rejected before R2 write',async()=>{
 const x=setup(),req=x.command();
 await assert.rejects(x.service.upload(x.ctx,diary,'wrong-center',req),/DIARY_NOT_FOUND/);
 x.deny();
 await assert.rejects(x.service.upload(x.ctx,diary,center,req),/DENIED/);
 assert.equal(x.writes.length,0);x.sql.close();
});
test('closed Diary, untrusted MIME signature, malformed base64 cannot create proof',async()=>{
 const x=setup();
 await assert.rejects(x.service.upload(x.ctx,diary,center,{...x.command(),base64:'%%%%'}),/DIARY_PHOTO_INVALID_BASE64/);
 await assert.rejects(x.service.upload(x.ctx,diary,center,{...x.command(),mimeType:'image/jpeg'}),/DIARY_PHOTO_MIME_MISMATCH/);
 x.sql.prepare('INSERT INTO learning_path_diary_missions(id,diary_id,mission_code_snapshot,mission_name_snapshot,ordinal,completed,outcome_saved_at,outcome_saved_by_user_id,assigned_at,assigned_by_user_id) VALUES(?,?,?,?,1,1,?,?,?,?)').run('mission-1',diary,'ART-01','First','now',user,'now',user);
 x.sql.prepare("UPDATE learning_path_diaries SET status='CLOSED',interest=3,notes='ok',closed_at='now',closed_by_user_id=? WHERE id=?").run(user,diary);
 await assert.rejects(x.service.upload(x.ctx,diary,center,x.command()),/DIARY_CLOSED/);
 assert.equal(x.writes.length,0);x.sql.close();
});
test('R2 HEAD tampering blocks D1 evidence, audits and receipt; orphan is cleaned',async()=>{
 const x=setup();x.modify();
 await assert.rejects(x.service.upload(x.ctx,diary,center,x.command()),/DIARY_EVIDENCE_R2_UNCONFIRMED/);
 assert.equal(x.count('learning_path_diary_private_evidence'),0);
 assert.equal(x.count('audit_events'),0);
 assert.equal(x.count('command_receipts'),0);
 assert.equal(x.objects.size,0);x.sql.close();
});
test('R2 deleted or changed metadata never counts as verified proof',async()=>{
 const x=setup();await x.service.upload(x.ctx,diary,center,x.command());
 assert.equal(await countVerifiedPrivateDiaryEvidence(x.db,x.bucket,'other-bucket',diary,center),0);
 const [key,value]=[...x.objects][0];
 x.objects.set(key,{...value,customMetadata:{...value.customMetadata,diaryId:'forged'}});
 assert.equal(await countVerifiedPrivateDiaryEvidence(x.db,x.bucket,'pino-private',diary,center),0);
 x.objects.clear();
 assert.equal(await countVerifiedPrivateDiaryEvidence(x.db,x.bucket,'pino-private',diary,center),0);
 x.sql.close();
});
test('replayed idempotency with a modified body fails without new objects',async()=>{
 const x=setup(),req=x.command();await x.service.upload(x.ctx,diary,center,req);
 await assert.rejects(x.service.upload(x.ctx,diary,center,{...req,requestFingerprint:'f'.repeat(64)}),/Idempotency key was reused/);
 assert.equal(x.writes.length,1);x.sql.close();
});

test('Diary closes between R2 HEAD and D1 batch: receipt rolls back and orphan object is removed',async()=>{
 const x=setup();
 x.sql.prepare('INSERT INTO learning_path_diary_missions(id,diary_id,mission_code_snapshot,mission_name_snapshot,ordinal,completed,outcome_saved_at,outcome_saved_by_user_id,assigned_at,assigned_by_user_id) VALUES(?,?,?,?,1,1,?,?,?,?)')
  .run('mission-race',diary,'ART-01','First','now',user,'now',user);
 x.beforeBatch(sql=>sql.prepare("UPDATE learning_path_diaries SET status='CLOSED',interest=3,notes='ok',closed_at='now',closed_by_user_id=? WHERE id=?").run(user,diary));
 await assert.rejects(x.service.upload(x.ctx,diary,center,x.command()),/PATH_DIARY_EVIDENCE_SCOPE/);
 assert.equal(x.count('learning_path_diary_private_evidence'),0);
 assert.equal(x.count('command_receipts'),0);
 assert.equal(x.count('audit_events'),0);
 assert.equal(x.objects.size,0);
 x.sql.close();
});
test('immutable evidence receipt cannot be updated, deleted or linked to forged student context',async()=>{
 const x=setup();const proof=await x.service.upload(x.ctx,diary,center,x.command());
 assert.throws(()=>x.sql.prepare('UPDATE learning_path_diary_private_evidence SET mime_type=? WHERE id=?').run('image/jpeg',proof.id),/PATH_DIARY_EVIDENCE_IMMUTABLE/);
 assert.throws(()=>x.sql.prepare('DELETE FROM learning_path_diary_private_evidence WHERE id=?').run(proof.id),/PATH_DIARY_EVIDENCE_DELETE_DENIED/);
 assert.throws(()=>x.sql.prepare("UPDATE learning_path_diary_private_evidence SET object_key='learning/path-diaries/forged/1.png' WHERE id=?").run(proof.id),/PATH_DIARY_EVIDENCE_IMMUTABLE/);
 x.sql.close();
});

test('authenticated private photo listing and byte-verified read hide R2 keys',async()=>{
 const x=setup();const rec=await x.service.upload(x.ctx,diary,center,x.command());
 const privateBucket={head:x.bucket.head,
  get:async key=>{const value=x.objects.get(key);return value?{...value,arrayBuffer:async()=>img.buffer.slice(0)}:null}};
 const reader=new PathDiaryPrivateEvidenceReader(x.db,x.auth,privateBucket,'pino-private');
 const list=await reader.list(x.ctx,diary,center);
 assert.equal(list.length,1);assert.equal(list[0].id,rec.id);
 assert.equal(list[0].objectKey,undefined);
 const read=await reader.read(x.ctx,diary,center,rec.id);
 assert.equal(read.base64,encoded);assert.equal(read.id,rec.id);
 assert.equal(read.objectKey,undefined);
 await assert.rejects(reader.read(x.ctx,diary,'wrong-center',rec.id),/DIARY_NOT_FOUND/);
 await assert.rejects(reader.read(x.ctx,diary,center,'other-photo'),/DIARY_EVIDENCE_NOT_FOUND/);
 x.sql.close();
});
test('private photo read rejects mismatched bytes, changed metadata and denied actors',async()=>{
 const x=setup();const rec=await x.service.upload(x.ctx,diary,center,x.command());
 const bucket={head:x.bucket.head,get:async key=>{const value=x.objects.get(key);
  return value?{...value,arrayBuffer:async()=>Uint8Array.from([1,...img.slice(1)]).buffer}:null}};
 const reader=new PathDiaryPrivateEvidenceReader(x.db,x.auth,bucket,'pino-private');
 await assert.rejects(reader.read(x.ctx,diary,center,rec.id),/DIARY_EVIDENCE_UNAVAILABLE/);
 x.deny();
 await assert.rejects(reader.list(x.ctx,diary,center),/DENIED/);
 assert.equal(x.count('learning_path_diary_private_evidence'),1);
 x.sql.close();
});
