/** PAP-2380 / PNR-APP-HUB — private unnumbered migration rehearsal. No runtime route or actual G4. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import type {RequestContext} from "../src/app/request-context";
const at="2026-11-25T04:00:00.000Z",expires="2026-11-25T05:00:00.000Z",sha="a".repeat(64);
const migrations=new URL("../migrations/",import.meta.url);
const draft=readFileSync(new URL("../docs/features/approved/pap2380-post-submit-migration-draft.sql",import.meta.url),"utf8");
function setup(){
 const db=new DatabaseSync(":memory:");
 db.exec("PRAGMA foreign_keys=ON");
 for(const f of readdirSync(migrations).filter(n=>n.endsWith(".sql")).sort())db.exec(readFileSync(new URL(f,migrations),"utf8"));
 const actor=createCanonicalId(),center=createCanonicalId(),student=createCanonicalId(),person=createCanonicalId(),post=createCanonicalId();
 db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(actor,at,at);
 db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'QA','Asia/Ho_Chi_Minh','active',?,?)").run(center,center,at,at);
 db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").run(student,at,at);
 db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").run(person,at,at);
 db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").run(student,person,at);
 db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").run(student,center,student,at,actor);
 db.prepare("INSERT INTO piner_post_drafts(id,student_id,center_id,subject_person_id,caption,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,?,'QA caption',?,?,?,?,?)").run(post,student,center,person,at,actor,at,actor,createCanonicalId());
 db.prepare("INSERT INTO piner_post_draft_receipts VALUES(?,?,'CREATE',?,?,?,1)").run(actor,center,sha,"b".repeat(64),post);
 function bump(){const event=createCanonicalId();db.prepare("UPDATE piner_post_drafts SET version=version+1,last_audit_event_id=? WHERE id=?").run(event,post);return {event,version:Number(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(post)!.version)}}
 function tx(fn:()=>void){db.exec("BEGIN IMMEDIATE");try{fn();db.exec("COMMIT")}catch(e){db.exec("ROLLBACK");throw e}}
 function reserve(){const id=createCanonicalId();tx(()=>{const p=bump();db.prepare("INSERT INTO piner_post_attachments(id,post_id,student_id,center_id,bucket,object_key,mime_type,byte_size,checksum_sha256,state,created_at,expires_at,updated_at,created_by_user_id,updated_by_user_id,version,post_version,last_audit_event_id) VALUES(?,?,?,?,?,?,'image/png',10,?,'RESERVED',?,?,?,?,?,1,?,?)").run(id,post,student,center,"private-bucket","piner/posts/"+id,sha,at,expires,at,actor,actor,p.version,p.event);db.prepare("INSERT INTO piner_post_attachment_receipts VALUES(?,?,?,'RESERVE',?,?,?,?,1)").run(actor,center,post,id.replaceAll("-","").padEnd(64,"0"),"b".repeat(64),id,p.version)});return id}
 function confirm(id:string){const asset=createCanonicalId();tx(()=>{const p=bump();db.prepare("INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,byte_size,checksum_sha256,status,created_at,updated_at,delivery_class) VALUES(?,'r2','private-bucket',?,'image/png',10,?,'ready',?,?,'PROTECTED_MEMBER')").run(asset,"piner/posts/"+id,sha,at,at);db.prepare("UPDATE piner_post_attachments SET state='READY',media_asset_id=?,storage_etag='etag',storage_version='ver',version=version+1,post_version=?,last_audit_event_id=? WHERE id=?").run(asset,p.version,p.event,id)});return asset}
 function submit(order:string[]=[]){const event=createCanonicalId();db.prepare("UPDATE piner_post_drafts SET status='PENDING_APPROVAL',submission_order_json=?,version=version+1,last_audit_event_id=? WHERE id=?").run(JSON.stringify(order),event,post);return event}
 const tables=["piner_post_drafts","piner_post_draft_receipts","piner_post_attachments","piner_post_attachment_receipts","media_assets","audit_events"];
 const snapshot=()=>tables.map(t=>db.prepare("SELECT "+(t==="piner_post_drafts"?"id,student_id,center_id,caption,status,publisher,subject_person_id,program_key,version,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id":"*")+" FROM "+t+" ORDER BY 1").all());
 return {db,actor,center,student,person,post,reserve,confirm,submit,bump,snapshot};
}
void test("full populated chain preserves canonical tables, snapshots exact submit, locks pending",()=>{
 const x=setup(),id=x.reserve(),asset=x.confirm(id),before=x.snapshot();
 x.db.exec(draft);assert.deepEqual(x.snapshot(),before);assert.deepEqual(x.db.prepare("PRAGMA foreign_key_check").all(),[]);
 const event=x.submit([id]);
 const submission=x.db.prepare("SELECT * FROM piner_post_submissions").get()!;
 assert.equal(submission.post_id,x.post);assert.equal(submission.submitted_version,4);assert.equal(submission.caption,"QA caption");assert.equal(submission.submitted_by_user_id,x.actor);assert.equal(submission.submitted_at,at);assert.equal(submission.audit_event_id,event);
 const media=x.db.prepare("SELECT * FROM piner_post_submission_media").get()!;
 assert.equal(media.attachment_id,id);assert.equal(media.media_asset_id,asset);assert.equal(media.position,1);assert.equal(media.attachment_version,2);
 assert.throws(()=>x.bump(),/PINER_POST_DRAFT_IMMUTABLE_SCOPE/);
 assert.throws(()=>x.submit(),/PINER_POST_/);
 assert.throws(()=>x.db.prepare("UPDATE piner_post_submissions SET caption='altered'").run(),/PINER_POST_SUBMISSION_IMMUTABLE/);
 assert.throws(()=>x.db.prepare("DELETE FROM piner_post_submission_media").run(),/PINER_POST_SUBMISSION_IMMUTABLE/);
 assert.deepEqual(x.db.prepare("PRAGMA foreign_key_check").all(),[]);x.db.close();
});
void test("no media or pending reservation cannot submit, and no snapshot on failure",()=>{
 const x=setup();x.db.exec(draft);
 assert.throws(()=>x.submit(),/PINER_POST_SUBMISSION_INVALID/);
 const id=x.reserve();assert.throws(()=>x.submit(),/PINER_POST_SUBMISSION_INVALID/);
 assert.equal(x.db.prepare("SELECT count(*) n FROM piner_post_submissions").get()!.n,0);
 x.confirm(id);x.db.prepare("UPDATE student_profiles SET status='INACTIVE' WHERE id=?").run(x.student);
 assert.throws(()=>x.submit([id]),/PINER_POST_SUBMISSION_INVALID/);
 assert.equal(x.db.prepare("SELECT status FROM piner_post_drafts WHERE id=?").get(x.post)!.status,"DRAFT");x.db.close();
});
void test("author ordering is exact, missing/duplicate/foreign attachment IDs reject",()=>{
 const x=setup(),a=x.reserve(),b=x.reserve();x.confirm(a);x.confirm(b);x.db.exec(draft);
 for(const order of [[a],[a,a],[a,createCanonicalId()]])assert.throws(()=>x.submit(order),/PINER_POST_SUBMISSION_INVALID/);
 assert.equal(x.db.prepare("SELECT count(*) n FROM piner_post_submissions").get()!.n,0);
 x.submit([b,a]);assert.deepEqual(x.db.prepare("SELECT attachment_id FROM piner_post_submission_media ORDER BY position").all().map(r=>r.attachment_id),[b,a]);x.db.close();
});

const diaryDraft=readFileSync(new URL("../docs/features/approved/pap2382-post-diary-claims-migration-draft.sql",import.meta.url),"utf8");
void test("PAP-2382 exclusive claim, scoped provenance and draft-only release",()=>{
 const x=setup(),db=x.db;db.exec(draft);db.exec(diaryDraft);
 const diary=createCanonicalId(),evidence=createCanonicalId(),other=createCanonicalId(),claim=createCanonicalId(),otherClaim=createCanonicalId();
 db.prepare("INSERT INTO learning_path_diaries(id,center_id,student_id,teaching_context_key,path_key,registered_at,registered_by_user_id,created_at,updated_at) VALUES(?,?,?,'qa-context','qa-path',?,?,?,?)").run(diary,x.center,x.student,at,x.actor,at,at);
 db.prepare("INSERT INTO learning_path_diary_private_evidence(id,diary_id,center_id,object_key,bucket_identity,mime_type,byte_size,object_etag,object_version,checksum_sha256,confirmed_at,confirmed_by_user_id,created_at) VALUES(?,?,?,?,?,'image/png',10,'etag','ver',?,?,?,?)").run(evidence,diary,x.center,"learning/path-diaries/"+diary+"/evidence","private-bucket",sha,at,x.actor,at);
 db.prepare("INSERT INTO piner_post_drafts(id,student_id,center_id,subject_person_id,caption,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,?,'Other',?,?,?,?,?)").run(other,x.student,x.center,x.person,at,x.actor,at,x.actor,createCanonicalId());
 const original=db.prepare("SELECT * FROM learning_path_diaries WHERE id=?").get(diary);
 function claimFor(id:string,post:string,diaryId:string=diary){
  const event=createCanonicalId();
  db.exec("BEGIN");
  try{db.prepare("UPDATE piner_post_drafts SET version=version+1,last_audit_event_id=? WHERE id=?").run(event,post);
  const version=Number(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(post)!.version);
  db.prepare("INSERT INTO piner_post_diary_claims(id,diary_id,post_id,center_id,student_id,person_id,state,claimed_at,claimed_by_user_id,claimed_post_version,claimed_event_id) VALUES(?,?,?,?,?,?,'ACTIVE',?,?,?,?)").run(id,diaryId,post,x.center,x.student,x.person,at,x.actor,version,event);db.exec("COMMIT");}
  catch(e){db.exec("ROLLBACK");throw e;}
 }
 claimFor(claim,x.post);
 assert.throws(()=>claimFor(otherClaim,other),/UNIQUE/);
 assert.equal(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(other)!.version,1);
 assert.throws(()=>claimFor(otherClaim,other,createCanonicalId()),/PINER_POST_DIARY_CLAIM_SCOPE/);
 const attachment=x.reserve();x.confirm(attachment);const p=x.bump();
 const link=db.prepare("INSERT INTO piner_post_attachment_diary_provenance VALUES(?,?,?,?,?,?,?,?,?)");
 assert.throws(()=>link.run(attachment,claim,evidence,"RAW","b".repeat(64),at,x.actor,p.version,p.event),/PINER_POST_DIARY_PROVENANCE_SCOPE/);
 link.run(attachment,claim,evidence,"RAW",sha,at,x.actor,p.version,p.event);
 assert.throws(()=>db.prepare("DELETE FROM piner_post_attachment_diary_provenance").run(),/IMMUTABLE/);
 function release(){
  db.exec("BEGIN");
  try{const p=x.bump();db.prepare("UPDATE piner_post_diary_claims SET state='RELEASED',released_at=?,released_by_user_id=?,released_post_version=?,released_event_id=? WHERE id=?").run(at,x.actor,p.version,p.event,claim);db.exec("COMMIT");}
  catch(e){db.exec("ROLLBACK");throw e;}
 }
 assert.throws(release,/PINER_POST_DIARY_RELEASE_DENIED/);
 db.exec("BEGIN");const rev=x.bump();db.prepare("UPDATE piner_post_attachments SET state='REVOKED',version=version+1,post_version=?,last_audit_event_id=? WHERE id=?").run(rev.version,rev.event,attachment);db.exec("COMMIT");
 release();claimFor(otherClaim,other);
 assert.deepEqual(db.prepare("SELECT state FROM piner_post_diary_claims WHERE diary_id=? ORDER BY claimed_post_version").all(diary).map(r=>r.state).sort(),["ACTIVE","RELEASED"]);
 assert.deepEqual(db.prepare("SELECT * FROM learning_path_diaries WHERE id=?").get(diary),original);
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);db.close();
});

void test("PAP-2382 multi-Diary command: atomic conflict, source denial, replay and release",async()=>{
 const {PostDiarySelectionService}=await import("../src/modules/piner-post/application/post-diary-selection-service");
 const x=setup(),db=x.db;db.exec(draft);db.exec(diaryDraft);
 const first=createCanonicalId(),second=createCanonicalId(),other=createCanonicalId();
 for(const diary of [first,second]){
  db.prepare("INSERT INTO learning_path_diaries(id,center_id,student_id,teaching_context_key,path_key,registered_at,registered_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)").run(diary,x.center,x.student,diary,"qa-path",at,x.actor,at,at);
  db.prepare("INSERT INTO learning_path_diary_private_evidence(id,diary_id,center_id,object_key,bucket_identity,mime_type,byte_size,object_etag,object_version,checksum_sha256,confirmed_at,confirmed_by_user_id,created_at) VALUES(?,?,?,?,?,'image/png',10,'etag','ver',?,?,?,?)").run(createCanonicalId(),diary,x.center,"learning/path-diaries/"+diary+"/evidence","private-bucket",sha,at,x.actor,at);
 }
 db.prepare("INSERT INTO piner_post_drafts(id,student_id,center_id,subject_person_id,caption,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,?,'Other',?,?,?,?,?)").run(other,x.student,x.center,x.person,at,x.actor,at,x.actor,createCanonicalId());
 class Stmt{constructor(readonly query:string,readonly args:unknown[]=[]){}bind(...args:unknown[]){return new Stmt(this.query,args)}first<T>(){return Promise.resolve((db.prepare(this.query).get(...this.args as never[])??null) as T|null)}all<T>(){return Promise.resolve({results:db.prepare(this.query).all(...this.args as never[]) as T[]})}}
 const d1={prepare:(q:string)=>new Stmt(q),batch:(stmts:Stmt[])=>{db.exec("BEGIN IMMEDIATE");try{const result=stmts.map(s=>db.prepare(s.query).run(...s.args as never[]));db.exec("COMMIT");return Promise.resolve(result)}catch(e){db.exec("ROLLBACK");return Promise.reject(e instanceof Error?e:new Error(String(e)))}}} as unknown as D1Database;
 const actor= x.actor as CanonicalId<"access_user">;
 const principal:AccessPrincipal={userId:actor,staffMemberId:null,externalProvider:"local_password",externalSubject:"qa",email:"qa@example.invalid"};
 const ctx:RequestContext={requestId:createCanonicalId(),environment:"development",actor:{actorType:"user",actorId:actor,subject:"qa"}};
 let denied=false,postDenied=false;
 const service=new PostDiarySelectionService(d1,{authorizePost:()=>postDenied?Promise.reject(new Error("post denied")):Promise.resolve(),authorizeDiary:(_ctx,_p,scope)=>denied&&scope.diaryId===second?Promise.reject(new Error("source denied")):Promise.resolve()},()=>new Date(at));
 const input={centerId:x.center,postId:x.post,expectedVersion:1,diaryIds:[second,first],idempotencyKey:"diary-select-0001"};
 denied=true;await assert.rejects(service.save(ctx,principal,input),/source denied/);denied=false;
 const result=await service.save(ctx,principal,input);assert.deepEqual(result.diaryIds,[first,second].sort());assert.equal(result.committedVersion,2);assert.equal(result.replayed,false);
 assert.equal((await service.save(ctx,principal,{...input,diaryIds:[first,second]})).replayed,true);
 denied=true;await assert.rejects(service.save(ctx,principal,input),/source denied/);denied=false;
 await assert.rejects(service.save(ctx,principal,{...input,diaryIds:[first]}),(e:unknown)=>(e as {httpStatus:number}).httpStatus===409);
 await assert.rejects(service.save(ctx,principal,{...input,postId:other,diaryIds:[first],idempotencyKey:"diary-other-00001"}),(e:unknown)=>(e as {httpStatus:number}).httpStatus===409);
 assert.equal(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(other)!.version,1);
 const release=await service.save(ctx,principal,{...input,expectedVersion:2,diaryIds:[second],idempotencyKey:"diary-release-001"});assert.equal(release.committedVersion,3);
 await service.save(ctx,principal,{...input,postId:other,diaryIds:[first],idempotencyKey:"diary-other-00001"});
 assert.equal(db.prepare("SELECT count(*) n FROM piner_post_diary_selection_receipts").get()!.n,3);
 assert.equal(db.prepare("SELECT count(*) n FROM audit_events WHERE action='piner.post.diary_selection_saved'").get()!.n,3);
 postDenied=true;await assert.rejects(service.save(ctx,principal,input),/post denied/);
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);db.close();
});
