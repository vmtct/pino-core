/** PAP-2400 / PNR-APP-HUB — canonical numbered migration regression. No runtime route or actual G4. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
const at="2026-11-25T04:00:00.000Z",expires="2026-11-25T05:00:00.000Z",sha="a".repeat(64);
const migrations=new URL("../migrations/",import.meta.url);
const draft=readFileSync(new URL("../migrations/0206_piner_post_workflow.sql",import.meta.url),"utf8");
function setup(){
 const db=new DatabaseSync(":memory:");
 db.exec("PRAGMA foreign_keys=ON");
 for(const f of readdirSync(migrations).filter(n=>n.endsWith(".sql")&&n<"0206_").sort())db.exec(readFileSync(new URL(f,migrations),"utf8"));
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

const numbered=readFileSync(new URL("../migrations/0211_piner_post_editorial_lifecycle.sql",import.meta.url),"utf8");
const [rehearsal,editorialTail]=numbered.split("-- PAP2400_SECTION_RETURN\n");
if(!rehearsal||!editorialTail)throw Error("Revision/return section missing");
const [returnRehearsal,publicationRehearsal]=editorialTail.split("-- PAP2400_SECTION_PUBLICATION\n");
if(!returnRehearsal||!publicationRehearsal)throw Error("Return/publication section missing");
const snapshotTables=["piner_post_submissions","piner_post_submission_media","piner_post_submission_diaries","piner_post_submission_diary_media"] as const;
function upgrade(db:DatabaseSync,sql=rehearsal!){
 db.exec("BEGIN IMMEDIATE");
 try {db.exec(sql);assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);db.exec("COMMIT");}
 catch(e){db.exec("ROLLBACK");throw e;}
}
function laterMigrations(db:DatabaseSync){
 for(const f of readdirSync(migrations).filter(n=>n.endsWith(".sql")&&n>"0206_piner_post_workflow.sql"&&n<"0211_").sort())db.exec(readFileSync(new URL(f,migrations),"utf8"));
}
function withDiary(x:ReturnType<typeof setup>){
 const db=x.db,diary=createCanonicalId(),claim=createCanonicalId(),evidence=createCanonicalId();
 db.prepare("INSERT INTO learning_path_diaries(id,center_id,student_id,teaching_context_key,path_key,registered_at,registered_by_user_id,created_at,updated_at) VALUES(?,?,?,'qa-context','qa-path',?,?,?,?)").run(diary,x.center,x.student,at,x.actor,at,at);
 db.prepare("INSERT INTO learning_path_diary_private_evidence(id,diary_id,center_id,object_key,bucket_identity,mime_type,byte_size,object_etag,object_version,checksum_sha256,confirmed_at,confirmed_by_user_id,created_at) VALUES(?,?,?,?,?,'image/png',10,'etag','ver',?,?,?,?)").run(evidence,diary,x.center,"learning/path-diaries/"+diary+"/evidence","private-bucket",sha,at,x.actor,at);
 const c=x.bump();
 db.prepare("INSERT INTO piner_post_diary_claims(id,diary_id,post_id,center_id,student_id,person_id,state,claimed_at,claimed_by_user_id,claimed_post_version,claimed_event_id) VALUES(?,?,?,?,?,?,'ACTIVE',?,?,?,?)").run(claim,diary,x.post,x.center,x.student,x.person,at,x.actor,c.version,c.event);
 const a=x.reserve(),asset=x.confirm(a),p=x.bump();
 db.prepare("INSERT INTO piner_post_attachment_diary_provenance VALUES(?,?,?,?,?,?,?,?,?)").run(a,claim,evidence,"RAW",sha,at,x.actor,p.version,p.event);
 return {a,asset,claim,diary,evidence};
}
void test("PAP-2400 populated immutable revision migration preserves all four snapshots and unrelated rows",()=>{
 const x=setup(),db=x.db;db.exec(draft);laterMigrations(db);
 const f=withDiary(x),a2=x.reserve();x.confirm(a2);x.submit([a2,f.a]);
 const old=snapshotTables.map(t=>db.prepare("SELECT * FROM "+t+" ORDER BY 1,2").all());
 assert.deepEqual(old.map(r=>r.length),[1,2,1,1]);
 const v=Number(old[0]![0]!.submitted_version),unrelated=x.snapshot();
 upgrade(db,numbered);
 assert.deepEqual(x.snapshot(),unrelated);
 for(const [i,t] of snapshotTables.entries()){
  const now=db.prepare("SELECT * FROM "+t+" ORDER BY 1,"+(i===0?"2":i===2?"claim_id":"position")).all();
  assert.deepEqual(now.map(row=>({...row})),old[i]!.map(row=>({...row,submitted_version:v})));
  assert.throws(()=>db.exec("DELETE FROM "+t),i<2?/PINER_POST_SUBMISSION_IMMUTABLE/:/PINER_POST_DIARY_SUBMISSION_IMMUTABLE/);
 }
 assert.deepEqual(db.prepare("SELECT position,attachment_id FROM piner_post_submission_media WHERE post_id=? AND submitted_version=? ORDER BY position").all(x.post,v).map(r=>r.attachment_id),[a2,f.a]);
 assert.throws(()=>db.prepare("INSERT INTO piner_post_submission_media SELECT post_id,submitted_version+1,position,attachment_id,attachment_version,media_asset_id FROM piner_post_submission_media WHERE attachment_id=?").run(f.a),/SUBMISSION_MEDIA_INVALID/);
 assert.throws(()=>db.prepare("UPDATE media_assets SET status='archived' WHERE id=?").run(f.asset),/PINER_POST_PENDING_MEDIA_IMMUTABLE/);
 assert.throws(()=>x.bump(),/PINER_POST_DRAFT_IMMUTABLE_SCOPE/);
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);db.close();
});
void test("PAP-2400 new submission after upgrade preserves exact ordering and Diary snapshot links",()=>{
 const x=setup(),db=x.db;db.exec(draft);laterMigrations(db);upgrade(db);
 const f=withDiary(x),a2=x.reserve();x.confirm(a2);
 assert.throws(()=>x.submit([f.a,f.a]),/PINER_POST_SUBMISSION_INVALID/);
 assert.equal(db.prepare("SELECT count(*) n FROM piner_post_submissions").get()!.n,0);
 x.submit([a2,f.a]);
 const v=Number(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(x.post)!.version);
 assert.deepEqual(db.prepare("SELECT attachment_id FROM piner_post_submission_media WHERE post_id=? AND submitted_version=? ORDER BY position").all(x.post,v).map(r=>r.attachment_id),[a2,f.a]);
 const dm=db.prepare("SELECT * FROM piner_post_submission_diary_media WHERE post_id=? AND submitted_version=?").get(x.post,v)!;
 assert.equal(dm.position,2);assert.equal(dm.attachment_id,f.a);assert.equal(dm.claim_id,f.claim);assert.equal(dm.evidence_id,f.evidence);
 assert.equal(db.prepare("SELECT diary_id FROM piner_post_submission_diaries WHERE post_id=? AND submitted_version=? AND claim_id=?").get(x.post,v,f.claim)!.diary_id,f.diary);
 assert.throws(()=>db.prepare("INSERT INTO piner_post_submission_diary_media SELECT post_id,submitted_version+1,position,attachment_id,claim_id,evidence_id,transform,source_checksum_sha256 FROM piner_post_submission_diary_media").run(),/PINER_POST_DIARY_SUBMISSION_INVALID/);
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);db.close();
});


void test("PAP-2400 audit-bound Return and resubmit preserve exact historical media and Diary revisions",()=>{
 const x=setup(),db=x.db;db.exec(draft);laterMigrations(db);upgrade(db);db.exec(returnRehearsal);
 const f=withDiary(x),a2=x.reserve();x.confirm(a2);x.submit([a2,f.a]);
 const v=Number(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(x.post)!.version);
 const old=snapshotTables.map(t=>db.prepare("SELECT * FROM "+t+" WHERE post_id=? AND submitted_version=? ORDER BY 1,2,3").all(x.post,v));
 const event=createCanonicalId(),reason="Correct the caption";
 const ret=db.prepare("INSERT INTO piner_post_editorial_returns VALUES(?,?,?,?,?,?,?,?,?,?)");
 const attempt=(version:number,center:string,why:string,eventId:string,action="piner.post.returned")=>{
  db.exec("BEGIN IMMEDIATE");
  try{
   db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json) VALUES(?,?,?,'user',?,?,'piner_post_draft',?,'succeeded','development',?)")
    .run(eventId,at,createCanonicalId(),x.actor,action,x.post,JSON.stringify({centerId:center,fromVersion:version,toVersion:version+1,reason:why}));
   ret.run(x.post,version,version+1,center,x.actor,at,why,sha,"b".repeat(64),eventId);
   db.exec("COMMIT");
  }catch(e){db.exec("ROLLBACK");throw e}
 };
 assert.throws(()=>db.prepare("UPDATE piner_post_drafts SET status='DRAFT',submission_order_json=NULL,version=version+1,last_audit_event_id=? WHERE id=?").run(createCanonicalId(),x.post),/PINER_POST_DRAFT_IMMUTABLE_SCOPE/);
 assert.throws(()=>attempt(v-1,x.center,reason,createCanonicalId()),/PINER_POST_EDITORIAL_RETURN_INVALID/);
 assert.throws(()=>attempt(v,x.center," ",createCanonicalId()),/CHECK/);
 assert.throws(()=>attempt(v,x.center,reason,createCanonicalId(),"unrelated"),/PINER_POST_EDITORIAL_RETURN_INVALID/);
 assert.equal(db.prepare("SELECT count(*) n FROM audit_events WHERE action='piner.post.returned'").get()!.n,0);
 attempt(v,x.center,reason,event);
 const returned=db.prepare("SELECT status,version,submission_order_json,last_audit_event_id FROM piner_post_drafts WHERE id=?").get(x.post)!;
 assert.equal(returned.status,"DRAFT");assert.equal(returned.version,v+1);assert.equal(returned.submission_order_json,null);assert.equal(returned.last_audit_event_id,event);
 assert.throws(()=>attempt(v,x.center,reason,createCanonicalId()),/PINER_POST_EDITORIAL_RETURN_INVALID/);
 assert.throws(()=>db.exec("DELETE FROM piner_post_editorial_returns"),/IMMUTABLE/);
 db.prepare("UPDATE piner_post_drafts SET caption='Corrected',version=version+1,last_audit_event_id=? WHERE id=?").run(createCanonicalId(),x.post);
 x.submit([f.a,a2]);const latest=Number(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(x.post)!.version);
 assert.equal(latest,v+3);
 for(const [i,t] of snapshotTables.entries())assert.deepEqual(db.prepare("SELECT * FROM "+t+" WHERE post_id=? AND submitted_version=? ORDER BY 1,2,3").all(x.post,v),old[i]);
 const read=db.prepare("SELECT m.attachment_id FROM piner_post_submission_media m JOIN piner_post_submissions s ON s.post_id=m.post_id AND s.submitted_version=m.submitted_version WHERE m.post_id=? AND s.submitted_version=? ORDER BY m.position LIMIT 6");
 assert.deepEqual(read.all(x.post,v).map(r=>r.attachment_id),[a2,f.a]);
 assert.deepEqual(read.all(x.post,latest).map(r=>r.attachment_id),[f.a,a2]);
 assert.equal(db.prepare("SELECT position FROM piner_post_submission_diary_media WHERE post_id=? AND submitted_version=?").get(x.post,v)!.position,2);
 assert.equal(db.prepare("SELECT position FROM piner_post_submission_diary_media WHERE post_id=? AND submitted_version=?").get(x.post,latest)!.position,1);
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);db.close();
});


void test("PAP-2400 atomic publication/revocation preserves snapshots and rejects stale or foreign media",()=>{
 const x=setup(),db=x.db;db.exec(draft);laterMigrations(db);upgrade(db);db.exec(returnRehearsal);db.exec(publicationRehearsal);
 const f=withDiary(x),a2=x.reserve();x.confirm(a2);x.submit([a2,f.a]);
 const v=Number(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(x.post)!.version);
 const current=()=>db.prepare("SELECT * FROM piner_post_current_publication WHERE post_id=?").get(x.post);
 const count=()=>db.prepare("SELECT count(*) n FROM piner_post_editorial_events").get()!.n;
 const change=(action:string,version:number,media:string[]|null,caption:string|null,center=x.center)=>{
  const event=createCanonicalId(),eventAction=action==="PUBLISH"?"piner.post.published":action==="HIDE"?"piner.post.hidden":"piner.post.republished";
  db.exec("BEGIN IMMEDIATE");
  try {
   db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json) VALUES(?,?,?,'user',?,?,'piner_post_draft',?,'succeeded','development',?)")
    .run(event,at,createCanonicalId(),x.actor,eventAction,x.post,JSON.stringify({centerId:center,submittedVersion:v,fromVersion:version-1,toVersion:version}));
   db.prepare("INSERT INTO piner_post_editorial_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(x.post,v,version,action,center,x.actor,at,caption,media===null?null:JSON.stringify(media),event.replaceAll("-","").padEnd(64,"0"),sha,event);
   db.exec("COMMIT");
  }catch(e){db.exec("ROLLBACK");throw e;}
 };
 assert.equal(current(),undefined);
 for(const ids of [[f.a,f.a],[createCanonicalId()]])assert.throws(()=>change("PUBLISH",v+1,ids,"Reviewed"),/EDITORIAL_EVENT_INVALID/);
 assert.throws(()=>change("PUBLISH",v+2,[f.a],"Reviewed"),/EDITORIAL_EVENT_INVALID/);
 assert.throws(()=>change("HIDE",v+1,null,null),/EDITORIAL_EVENT_INVALID/);
 assert.equal(count(),0);
 assert.equal(db.prepare("SELECT count(*) n FROM audit_events WHERE action='piner.post.published'").get()!.n,0);
 change("PUBLISH",v+1,[f.a,a2],"Reviewed");
 assert.equal(current()!.editorial_version,v+1);assert.equal(current()!.caption,"Reviewed");
 const media=db.prepare("SELECT * FROM piner_post_publication_media WHERE post_id=? AND editorial_version=? ORDER BY position");
 const first=media.all(x.post,v+1);
 assert.deepEqual(first.map(r=>r.attachment_id),[f.a,a2]);assert.deepEqual(first.map(r=>r.source_position),[2,1]);
 assert.throws(()=>change("PUBLISH",v+2,[f.a],"Duplicate"),/EDITORIAL_EVENT_INVALID/);
 assert.throws(()=>change("HIDE",v+3,null,null),/EDITORIAL_EVENT_INVALID/);
 assert.throws(()=>db.prepare("INSERT INTO piner_post_editorial_returns VALUES(?,?,?,?,?,?,?,?,?,?)").run(x.post,v,v+1,x.center,x.actor,at,"Return",sha,sha,createCanonicalId()),/EDITORIAL_RETURN_PUBLISHED/);
 // Hiding remains possible after eligibility revocation.
 db.prepare("UPDATE student_profiles SET status='INACTIVE' WHERE id=?").run(x.student);
 change("HIDE",v+2,null,null);
 assert.equal(current(),undefined);
 assert.throws(()=>change("REPUBLISH",v+3,[f.a],"Again"),/EDITORIAL_EVENT_INVALID/);
 db.prepare("UPDATE student_profiles SET status='ACTIVE' WHERE id=?").run(x.student);
 change("REPUBLISH",v+3,[a2],"Again");
 assert.equal(current()!.editorial_version,v+3);
 assert.deepEqual(media.all(x.post,v+3).map(r=>r.attachment_id),[a2]);
 assert.deepEqual(media.all(x.post,v+1),first);
 assert.throws(()=>db.exec("DELETE FROM piner_post_publication_media"),/IMMUTABLE/);
 assert.throws(()=>db.exec("UPDATE piner_post_editorial_events SET caption='Changed'"),/IMMUTABLE/);
 assert.equal(count(),3);assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);db.close();
});

void test("PAP-2400 actual atomic command, ordered pins, replay and deny boundaries on isolated SQLite",async()=>{
 const {EditorialCommandService}=await import("../src/modules/piner-post/application/post-editorial-command-service");
 const {EditorialMediaProof}=await import("../src/modules/piner-post/application/post-editorial-media-proof");
 const {HoEditorialAuthority}=await import("../src/modules/piner-post/application/ho-editorial-authority");
 const {parseCanonicalId}=await import("../src/platform/ids/canonical-id");
 const x=setup(),db=x.db;db.exec(draft);laterMigrations(db);upgrade(db);db.exec(returnRehearsal);db.exec(publicationRehearsal);
 const a=x.reserve(),asset=x.confirm(a);x.submit([a]);
 const v=Number(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(x.post)!.version);
 class Stmt{
  constructor(readonly query:string,readonly args:unknown[]=[]){}
  bind(...args:unknown[]){return new Stmt(this.query,args)}
  first<T>(){return Promise.resolve((db.prepare(this.query).get(...this.args as never[])??null) as T|null)}
  all<T>(){return Promise.resolve({results:db.prepare(this.query).all(...this.args as never[]) as T[]})}
 }
 let batches=0,deny=false,reads=0;
 const d1={prepare:(q:string)=>new Stmt(q),batch:(stmts:Stmt[])=>{
  batches++;db.exec("BEGIN IMMEDIATE");
  try{const result=stmts.map(s=>db.prepare(s.query).run(...s.args as never[]));db.exec("COMMIT");return Promise.resolve(result)}
  catch(e){db.exec("ROLLBACK");return Promise.reject(e instanceof Error?e:new Error(String(e)))}
 }} as unknown as D1Database;
 const userId=parseCanonicalId<"access_user">(x.actor);
 const principal={userId,staffMemberId:null,externalProvider:"local_password" as const,externalSubject:"synthetic",email:"qa@example.invalid"};
 const context={requestId:createCanonicalId<"request">(),environment:"staging" as const,actor:{actorType:"user" as const,actorId:userId,subject:"synthetic"}};
 const auth=new HoEditorialAuthority({authorizeFounderHo:()=>deny?Promise.reject(new Error("denied")):Promise.resolve(),authorize:()=>Promise.resolve()});
 const proof=new EditorialMediaProof(d1,{readPinned:()=>{reads++;return Promise.resolve(new ArrayBuffer(10))}},"private-bucket");
 const svc=new EditorialCommandService(d1,auth,proof,()=>new Date(at));
 const pub={postId:x.post,centerId:x.center,expectedVersion:v,idempotencyKey:"publish-command-0001",action:"PUBLISH" as const,caption:"Reviewed",attachmentIds:[a]};
 deny=true;await assert.rejects(svc.execute(context,principal,"HO",pub),/denied/);deny=false;
 assert.equal(batches,0);assert.equal(reads,0);
 await assert.rejects(svc.execute(context,principal,"BO",pub),/Authenticated HO/);
 const badProof=new EditorialCommandService(d1,auth,{verify:async(input,authorize)=>(await proof.verify(input,authorize)).map(p=>({...p,storage_version:"stale-pin"}))},()=>new Date(at));
 await assert.rejects(badProof.execute(context,principal,"HO",pub),(e:unknown)=>(e as {httpStatus:number}).httpStatus===409);
 assert.equal(db.prepare("SELECT count(*) n FROM audit_events WHERE action='piner.post.published'").get()!.n,0);
 assert.equal(db.prepare("SELECT count(*) n FROM piner_post_editorial_events").get()!.n,0);
 const result=await svc.execute(context,principal,"HO",pub);assert.equal(result.committedVersion,v+1);assert.equal(result.replayed,false);
 assert.equal(db.prepare("SELECT media_asset_id FROM piner_post_publication_media WHERE post_id=?").get(x.post)!.media_asset_id,asset);
 const beforeReads=reads,beforeBatches=batches;
 assert.equal((await svc.execute(context,principal,"HO",pub)).replayed,true);assert.equal(reads,beforeReads);assert.equal(batches,beforeBatches);
 await assert.rejects(svc.execute(context,principal,"HO",{...pub,caption:"Different"}),(e:unknown)=>(e as {httpStatus:number}).httpStatus===409);
 deny=true;await assert.rejects(svc.execute(context,principal,"HO",pub),/denied/);deny=false;
 const hide={postId:x.post,centerId:x.center,expectedVersion:v+1,idempotencyKey:"hide-command-000001",action:"HIDE" as const};
 db.prepare("UPDATE student_profiles SET status='INACTIVE' WHERE id=?").run(x.student);
 assert.equal((await svc.execute(context,principal,"HO",hide)).committedVersion,v+2);assert.equal(reads,beforeReads);
 assert.equal(db.prepare("SELECT count(*) n FROM piner_post_current_publication").get()!.n,0);
 // Real Return followed by producer resubmit, then fresh publication.
 db.prepare("UPDATE student_profiles SET status='ACTIVE' WHERE id=?").run(x.student);
 const rep={...pub,action:"REPUBLISH" as const,expectedVersion:v+2,idempotencyKey:"republish-command-0001",caption:"Revised"};
 const repResult=await svc.execute(context,principal,"HO",rep);assert.equal(repResult.committedVersion,v+3);
 assert.equal(db.prepare("SELECT editorial_version FROM piner_post_current_publication WHERE post_id=?").get(x.post)!.editorial_version,v+3);
 assert.equal((await svc.execute(context,principal,"HO",pub)).committedVersion,v+1);
 assert.equal(db.prepare("SELECT count(*) n FROM piner_post_publication_media WHERE post_id=?").get(x.post)!.n,2);
 const second=createCanonicalId();
 db.prepare("INSERT INTO piner_post_drafts(id,student_id,center_id,subject_person_id,caption,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,?,'Second',?,?,?,?,?)").run(second,x.student,x.center,x.person,at,x.actor,at,x.actor,createCanonicalId());
 // Reuse the real producer SQL on a second synthetic Post, not another aggregate.
 const sa=createCanonicalId(),ss=createCanonicalId(),event=createCanonicalId();
 db.prepare("UPDATE piner_post_drafts SET version=2,last_audit_event_id=? WHERE id=?").run(event,second);
 db.prepare("INSERT INTO piner_post_attachments(id,post_id,student_id,center_id,bucket,object_key,mime_type,byte_size,checksum_sha256,state,created_at,expires_at,updated_at,created_by_user_id,updated_by_user_id,version,post_version,last_audit_event_id) VALUES(?,?,?,?,?,?,'image/png',10,?,'RESERVED',?,?,?,?,?,1,2,?)").run(sa,second,x.student,x.center,"private-bucket","piner/posts/"+sa,sha,at,expires,at,x.actor,x.actor,event);
 const event2=createCanonicalId();
 db.prepare("UPDATE piner_post_drafts SET version=3,last_audit_event_id=? WHERE id=?").run(event2,second);
 db.prepare("INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,byte_size,checksum_sha256,status,created_at,updated_at,delivery_class) VALUES(?,'r2','private-bucket',?,'image/png',10,?,'ready',?,?,'PROTECTED_MEMBER')").run(ss,"piner/posts/"+sa,sha,at,at);
 db.prepare("UPDATE piner_post_attachments SET state='READY',media_asset_id=?,storage_etag='etag',storage_version='ver',version=2,post_version=3,last_audit_event_id=? WHERE id=?").run(ss,event2,sa);
 const submitSecond=()=>db.prepare("UPDATE piner_post_drafts SET status='PENDING_APPROVAL',submission_order_json=?,version=version+1,last_audit_event_id=? WHERE id=?").run(JSON.stringify([sa]),createCanonicalId(),second);
 submitSecond();
 const ret={postId:second,centerId:x.center,expectedVersion:4,idempotencyKey:"return-command-00001",action:"RETURN" as const,returnReason:"Correct caption"};
 const aud=()=>db.prepare("SELECT count(*) n FROM audit_events").get()!.n;
 const pre=aud();
 await assert.rejects(svc.execute(context,principal,"HO",{...ret,idempotencyKey:pub.idempotencyKey}),(e:unknown)=>(e as {httpStatus:number}).httpStatus===409);
 assert.equal(aud(),pre);
 const returned=await svc.execute(context,principal,"HO",ret);assert.equal(returned.committedVersion,5);
 assert.equal(db.prepare("SELECT status FROM piner_post_drafts WHERE id=?").get(second)!.status,"DRAFT");
 db.prepare("UPDATE piner_post_drafts SET caption='Corrected',version=version+1,last_audit_event_id=? WHERE id=?").run(createCanonicalId(),second);submitSecond();
 assert.equal((await svc.execute(context,principal,"HO",ret)).committedVersion,5);
 assert.equal(db.prepare("SELECT count(*) n FROM piner_post_submissions WHERE post_id=?").get(second)!.n,2);
 const secondPub={...pub,postId:second,expectedVersion:7,idempotencyKey:"second-publish-0001",attachmentIds:[sa]};
 const countBefore=aud();
 await assert.rejects(svc.execute(context,principal,"HO",{...secondPub,idempotencyKey:ret.idempotencyKey}),(e:unknown)=>(e as {httpStatus:number}).httpStatus===409);
 assert.equal(aud(),countBefore);
 assert.equal((await svc.execute(context,principal,"HO",secondPub)).committedVersion,8);
 assert.equal(db.prepare("SELECT submitted_version FROM piner_post_current_publication WHERE post_id=?").get(second)!.submitted_version,7);
 const {PostDraftService}=await import("../src/modules/piner-post/application/post-draft-service");
 const {PostDiaryReadbackService}=await import("../src/modules/piner-post/application/post-diary-readback-service");
 const centerId=parseCanonicalId<"center">(x.center);
 const access:ConstructorParameters<typeof PostDraftService>[1]={
  validatePrincipal:()=>Promise.resolve(principal),authorizeSurface:()=>Promise.resolve(),authorize:()=>Promise.resolve(),
  getAuthorizedBoFeatureCenterScope:()=>Promise.resolve({global:false,centerIds:[centerId]}),
  getAuthorizedCenterScope:()=>Promise.resolve({global:false,centerIds:[centerId]}),
  hasFounderCenterAuthority:()=>Promise.resolve(false)
 };
 const bo=new PostDraftService(d1,access,()=>new Date(at),undefined,{authorizeSubmit:()=>Promise.resolve()});
 const diaryReader=new PostDiaryReadbackService(d1,{authorizePost:()=>Promise.resolve(),authorizeDiary:()=>Promise.resolve()});
 const currentBo=await bo.submissionState(context,principal,x.center,second);
 assert.equal(currentBo.status,"PENDING_APPROVAL");assert.equal(currentBo.version,7);assert.deepEqual(currentBo.submittedAttachmentIds,[sa]);
 const currentDiary=await diaryReader.read(context,principal,{centerId:x.center,postId:second});
 assert.equal(currentDiary.status,"PENDING_APPROVAL");assert.equal(currentDiary.version,7);assert.deepEqual(currentDiary.submittedAttachmentIds,[sa]);
 const {BoEditorialProjectionService}=await import("../src/modules/piner-post/application/bo-editorial-projection-service");
 const projection=new BoEditorialProjectionService(d1,bo);
 assert.deepEqual(await projection.read(context,principal,x.center,second),{status:"PUBLISHED",editorialVersion:8,submittedVersion:7,returnReason:null});
 assert.deepEqual(await projection.read(context,principal,x.center,x.post),{status:"PUBLISHED",editorialVersion:v+3,submittedVersion:v,returnReason:null});
 assert.equal((await bo.detail(context,principal,x.center,second)).status,"PENDING_APPROVAL");



 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);db.close();
});

/** PAP-2472: local schema/atomicity proof, never a mounted command. */
import {planBoDirectPublication} from "../src/modules/piner-post/application/bo-direct-publication-plan";
void test("PAP-2472 direct publication uses one transaction and rolls back failed publication",()=>{
 const x=setup(),db=x.db;db.exec(draft);laterMigrations(db);upgrade(db,numbered);
 const f=withDiary(x),a=x.reserve(),asset=x.confirm(a);
 const version=Number(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(x.post)!.version);
 const scope={postId:x.post,personId:x.person,centerId:x.center,studentId:x.student,programKey:"AFTERSCHOOL" as const};
 const facts={scope,status:"DRAFT" as const,version,caption:"QA caption"};
 const order=[a,f.a],pins=[{attachmentId:a,attachmentVersion:2,mediaAssetId:asset},{attachmentId:f.a,attachmentVersion:2,mediaAssetId:f.asset}];
 const plan=planBoDirectPublication(facts,version,order,pins);
 assert.ok(plan);assert.equal(plan.submission.submittedVersion,version+1);assert.equal(plan.publication.publishedVersion,version+2);
 assert.deepEqual(plan.publication.media,pins);
 assert.ok(Object.isFrozen(plan.publication.media));
 const current=()=>db.prepare("SELECT * FROM piner_post_current_publication WHERE post_id=?").get(x.post);
 const counts=()=>["piner_post_submissions","piner_post_submission_media","piner_post_submission_diaries","piner_post_submission_diary_media","piner_post_editorial_events","piner_post_publication_media","audit_events"].map(t=>Number(db.prepare("SELECT count(*) n FROM "+t).get()!.n));
 const before=counts(),original=x.snapshot();
 function atomic(publishedOrder:string[]){
  const submitEvent=createCanonicalId(),publishEvent=createCanonicalId(),v=plan!.submission.submittedVersion,pv=plan!.publication.publishedVersion;
  db.exec("BEGIN IMMEDIATE");
  try{
   const update=db.prepare("UPDATE piner_post_drafts SET status='PENDING_APPROVAL',submission_order_json=?,version=version+1,last_audit_event_id=? WHERE id=? AND center_id=? AND subject_person_id=? AND student_id IS ? AND program_key=? AND status='DRAFT' AND version=?").run(JSON.stringify(order),submitEvent,x.post,x.center,x.person,x.student,scope.programKey,version);
   assert.equal(update.changes,1);
   const audit=db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json) VALUES(?,?,?,'user',?,?,'piner_post_draft',?,'succeeded','development',?)");
   audit.run(submitEvent,at,createCanonicalId(),x.actor,"piner.post.submitted",x.post,JSON.stringify({centerId:x.center,personId:x.person,programKey:scope.programKey,fromVersion:version,toVersion:v,attachmentIds:order}));
   assert.equal(current(),undefined);
   audit.run(publishEvent,at,createCanonicalId(),x.actor,"piner.post.published",x.post,JSON.stringify({centerId:x.center,submittedVersion:v,fromVersion:v,toVersion:pv,attachmentIds:publishedOrder}));
   db.prepare("INSERT INTO piner_post_editorial_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(x.post,v,pv,"PUBLISH",x.center,x.actor,at,plan!.publication.caption,JSON.stringify(publishedOrder),publishEvent.replaceAll("-","").padEnd(64,"0"),sha,publishEvent);
   db.exec("COMMIT");
  }catch(e){db.exec("ROLLBACK");throw e;}
 }
 assert.equal(current(),undefined);
 assert.throws(()=>atomic([createCanonicalId()]),/PINER_POST_EDITORIAL_EVENT_INVALID/);
 assert.deepEqual(counts(),before);assert.deepEqual(x.snapshot(),original);assert.equal(current(),undefined);
 atomic(order);
 assert.equal(current()!.editorial_version,version+2);assert.equal(current()!.caption,facts.caption);
 assert.deepEqual(db.prepare("SELECT attachment_id FROM piner_post_publication_media WHERE post_id=? ORDER BY position").all(x.post).map(r=>r.attachment_id),order);
 assert.equal(db.prepare("SELECT actor_id FROM piner_post_editorial_events WHERE post_id=?").get(x.post)!.actor_id,x.actor);
 assert.equal(db.prepare("SELECT submitted_by_user_id FROM piner_post_submissions WHERE post_id=?").get(x.post)!.submitted_by_user_id,x.actor);
 assert.equal(db.prepare("SELECT position FROM piner_post_submission_diary_media WHERE post_id=?").get(x.post)!.position,2);
 const committed=counts();assert.throws(()=>atomic(order));assert.deepEqual(counts(),committed);
 assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);db.close();
});
void test("PAP-2472 direct plan rejects incomplete, stale or mismatched facts and preserves MyTime scope",()=>{
 const id=()=>createCanonicalId(),scope={postId:id(),personId:id(),centerId:id(),studentId:null,programKey:"MYTIME" as const};
 const facts={scope,status:"DRAFT" as const,version:3,caption:"QA"};
 const media=[{attachmentId:id(),attachmentVersion:2,mediaAssetId:id()}],order=media.map(m=>m.attachmentId);
 assert.equal(planBoDirectPublication(facts,3,order,media)?.publication.scope.studentId,null);
 assert.equal(planBoDirectPublication(facts,2,order,media),null);
 assert.equal(planBoDirectPublication({...facts,status:"PENDING_APPROVAL"},3,order,media),null);
 assert.equal(planBoDirectPublication({...facts,caption:" "},3,order,media),null);
 assert.equal(planBoDirectPublication({...facts,scope:{...scope,studentId:id()}},3,order,media),null);
 assert.equal(planBoDirectPublication({...facts,version:Number.MAX_SAFE_INTEGER-1},Number.MAX_SAFE_INTEGER-1,order,media),null);
 assert.equal(planBoDirectPublication(facts,3,[],[]),null);
 assert.equal(planBoDirectPublication(facts,3,[id()],media),null);
 assert.equal(planBoDirectPublication(facts,3,[order[0]!,order[0]!],[media[0]!,media[0]!]),null);
 assert.equal(planBoDirectPublication(facts,3,order,[{...media[0]!,attachmentVersion:1}]),null);
});

/** PAP-2472: actual migrated draft query + synthetic pinned storage port, no live storage. */
import {DraftPublicationMediaProof} from "../src/modules/piner-post/application/bo-direct-publication-media-proof";
void test("PAP-2472 draft proof checks exact complete READY order, scope, pins and reauthorization",async()=>{
 const x=setup(),db=x.db;db.exec(draft);laterMigrations(db);upgrade(db,numbered);
 try{
  const a=x.reserve(),assetA=x.confirm(a),b=x.reserve(),assetB=x.confirm(b);
  const version=Number(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(x.post)!.version);
  const scope={postId:x.post,personId:x.person,centerId:x.center,studentId:x.student,programKey:"AFTERSCHOOL" as const};
  const input={scope,expectedVersion:version,attachmentIds:[b,a]};
  let queries=0,reads=0,auth=0,drift=false,denyAfter=false,denyBefore=false,failStorage=false;
  const d1={prepare:(sql:string)=>({bind:(...args:unknown[])=>({all:()=>{
   queries++;const rows=db.prepare(sql).all(...args as never[]);
   return Promise.resolve({results:drift&&queries===2?rows.map(r=>({...r,storage_etag:"changed"})):rows});
  }})})} as unknown as D1Database;
  const storage={readPinned:async(id:string,image:{mimeType:string;byteSize:number;checksumSha256:string},pin:{etag:string;version:string})=>{
   reads++;assert.ok(id===a||id===b);assert.deepEqual(image,{mimeType:"image/png",byteSize:10,checksumSha256:sha});
   assert.deepEqual(pin,{etag:"etag",version:"ver"});
   if(failStorage)throw Error("storage rejected");
   await Promise.resolve();return new ArrayBuffer(10);
  }};
  const proof=new DraftPublicationMediaProof(d1,storage,"private-bucket");
  const authorize=async()=>{auth++;await Promise.resolve();if(denyBefore||denyAfter&&auth===2)throw Error("denied");};
  const reset=()=>{queries=0;reads=0;auth=0;drift=false;denyAfter=false;denyBefore=false;failStorage=false;};
  const pins=await proof.verify(input,authorize);
  assert.deepEqual(pins.map(p=>[p.attachment_id,p.media_asset_id]),[[b,assetB],[a,assetA]]);
  assert.equal(queries,2);assert.equal(auth,2);assert.equal(reads,2);assert.ok(Object.isFrozen(pins)&&Object.isFrozen(pins[0]));
  for(const bad of [{...input,expectedVersion:version-1},{...input,scope:{...scope,personId:createCanonicalId()}},
    {...input,scope:{...scope,centerId:createCanonicalId()}},{...input,attachmentIds:[a]},{...input,attachmentIds:[a,a]},
    {...input,attachmentIds:[a,createCanonicalId()]}]){
   reset();await assert.rejects(proof.verify(bad,authorize),/media proof conflict/);assert.equal(reads,0);
  }
  reset();denyBefore=true;await assert.rejects(proof.verify(input,authorize),/denied/);assert.equal(queries,0);assert.equal(reads,0);
  reset();denyAfter=true;await assert.rejects(proof.verify(input,authorize),/denied/);assert.equal(reads,2);assert.equal(queries,1);
  reset();drift=true;await assert.rejects(proof.verify(input,authorize),/media proof conflict/);assert.equal(queries,2);
  reset();failStorage=true;await assert.rejects(proof.verify(input,authorize),/storage rejected/);assert.equal(queries,1);
  reset();x.reserve();
  const now=Number(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(x.post)!.version);
  await assert.rejects(proof.verify({...input,expectedVersion:now},authorize),/media proof conflict/);assert.equal(reads,0);
  assert.equal(db.prepare("SELECT count(*) n FROM piner_post_current_publication").get()!.n,0);
 }finally{db.close();}
});

/** PAP-2472 actual command and authority on isolated migrated SQLite. */
import {BoDirectPublicationAuthority,BoDirectPublicationService,BO_DIRECT_PUBLISH_PERMISSION} from "../src/modules/piner-post/application/bo-direct-publication-service";
void test("PAP-2472 and PAP-2960 direct publish, scoped recall and republish are atomic and replay-safe",async()=>{
 const {parseCanonicalId}=await import("../src/platform/ids/canonical-id");
 const x=setup(),db=x.db;db.exec(draft);laterMigrations(db);upgrade(db,numbered);
 try{
  const f=withDiary(x),a=x.reserve(),asset=x.confirm(a);
  const version=Number(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(x.post)!.version);
  class Stmt{
   constructor(readonly query:string,readonly args:unknown[]=[]){}
   bind(...args:unknown[]){return new Stmt(this.query,args)}
   first<T>(){return Promise.resolve((db.prepare(this.query).get(...this.args as never[])??null) as T|null)}
   all<T>(){return Promise.resolve({results:db.prepare(this.query).all(...this.args as never[]) as T[]})}
  }
  let batches=0,reads=0,deny=false,uncertain=false;
  const d1={prepare:(q:string)=>new Stmt(q),batch:(stmts:Stmt[])=>{
   batches++;db.exec("BEGIN IMMEDIATE");
   let result;
   try{result=stmts.map(s=>db.prepare(s.query).run(...s.args as never[]));db.exec("COMMIT");}
   catch(e){db.exec("ROLLBACK");return Promise.reject(e instanceof Error?e:new Error(String(e)));}
   return uncertain?Promise.reject(Error("response lost")):Promise.resolve(result);
  }} as unknown as D1Database;
  const centerId=parseCanonicalId<"center">(x.center),userId=parseCanonicalId<"access_user">(x.actor);
  const principal={userId,staffMemberId:null,externalProvider:"local_password" as const,externalSubject:"synthetic",email:"qa@example.invalid"};
  const ctx={requestId:createCanonicalId<"request">(),environment:"staging" as const,actor:{actorType:"user" as const,actorId:userId,subject:"synthetic"}};
  const permissions:string[]=[];
  const access:ConstructorParameters<typeof BoDirectPublicationAuthority>[1]={
   validatePrincipal:()=>Promise.resolve(principal),authorizeSurface:()=>Promise.resolve(),
   authorize:(_p,k)=>{permissions.push(k);return k===BO_DIRECT_PUBLISH_PERMISSION&&deny?Promise.reject(Error("denied publish")):Promise.resolve();},
   getAuthorizedBoFeatureCenterScope:()=>Promise.resolve({global:false,centerIds:[centerId]}),
   getAuthorizedCenterScope:()=>Promise.resolve({global:false,centerIds:[centerId]}),
   hasFounderCenterAuthority:()=>Promise.resolve(false)
  };
  const authority=new BoDirectPublicationAuthority(d1,access,()=>new Date(at));
  const proof=new DraftPublicationMediaProof(d1,{readPinned:()=>{reads++;return Promise.resolve(new ArrayBuffer(10));}},"private-bucket");
  const svc=new BoDirectPublicationService(d1,authority,proof,()=>new Date(at));
  const input={postId:x.post,centerId:x.center,expectedVersion:version,attachmentIds:[a,f.a],idempotencyKey:"direct-publication-0001"};
  const current=()=>db.prepare("SELECT * FROM piner_post_current_publication WHERE post_id=?").get(x.post);
  const count=(t:string)=>db.prepare("SELECT count(*) n FROM "+t).get()!.n;
  const bad=(e:unknown)=>(e as {httpStatus:number}).httpStatus===409;
  deny=true;await assert.rejects(svc.execute(ctx,principal,input),/denied publish/);deny=false;
  assert.equal(reads,0);assert.equal(batches,0);assert.ok(permissions.includes(BO_DIRECT_PUBLISH_PERMISSION));assert.ok(!permissions.includes("piner.post.submit"));
  await assert.rejects(svc.execute({...ctx,environment:"production"},principal,input),(e:unknown)=>(e as {httpStatus:number}).httpStatus===403);
  await assert.rejects(svc.execute(ctx,principal,{...input,centerId:createCanonicalId()}),(e:unknown)=>(e as {httpStatus:number}).httpStatus===403);
  const original=x.snapshot(),before=count("audit_events");
  const badProof=new BoDirectPublicationService(d1,authority,{verify:async(i,auth)=>(await proof.verify(i,auth)).map(p=>({...p,storage_version:"changed"}))},()=>new Date(at));
  await assert.rejects(badProof.execute(ctx,principal,input),bad);
  assert.deepEqual(x.snapshot(),original);assert.equal(count("audit_events"),before);assert.equal(count("piner_post_submissions"),0);assert.equal(current(),undefined);
  uncertain=true;const result=await svc.execute(ctx,principal,input);uncertain=false;
  assert.deepEqual(result,{action:"DIRECT_PUBLISH",postId:x.post,centerId:x.center,submittedVersion:version+1,committedVersion:version+2,replayed:true});
  assert.equal(current()!.editorial_version,version+2);assert.equal(count("audit_events"),Number(before)+2);
  assert.equal(count("piner_post_submissions"),1);assert.equal(count("piner_post_editorial_events"),1);
  assert.deepEqual(db.prepare("SELECT attachment_id,media_asset_id FROM piner_post_publication_media WHERE post_id=? ORDER BY position").all(x.post).map(r=>[r.attachment_id,r.media_asset_id]),[[a,asset],[f.a,f.asset]]);
  assert.equal(db.prepare("SELECT position FROM piner_post_submission_diary_media WHERE post_id=?").get(x.post)!.position,2);
  const n=batches,m=reads;
  assert.equal((await svc.execute(ctx,principal,input)).replayed,true);
  assert.equal(batches,n);assert.equal(reads,m);
  await assert.rejects(svc.execute(ctx,principal,{...input,attachmentIds:[f.a,a]}),bad);
  await assert.rejects(svc.execute(ctx,principal,{...input,idempotencyKey:"direct-publication-0002"}),bad);
  deny=true;await assert.rejects(svc.execute(ctx,principal,input),/denied publish/);deny=false;
  assert.equal(batches,n);assert.equal(reads,m);assert.equal(count("piner_post_editorial_events"),1);
  // PAP-2960: actual BO dispatch, no R2 binding for HIDE, same submitted media after recall.
  const {dispatchBoPostDraft}=await import("../src/transport/bo/piner-post-draft-transport");
  const {EditorialCommandService}=await import("../src/modules/piner-post/application/post-editorial-command-service");
  const {EditorialMediaProof}=await import("../src/modules/piner-post/application/post-editorial-media-proof");
  const dispatch=(op:string,body?:Record<string,unknown>,centerId=x.center)=>dispatchBoPostDraft({DB:d1} as Parameters<typeof dispatchBoPostDraft>[0],ctx,access as Parameters<typeof dispatchBoPostDraft>[2],principal,{
   path:"learning/piner-posts/"+x.post+"/"+op+"?centerId="+centerId,resource:{centerId},method:body?"POST":"GET",...(body?{body,idempotencyKey:"bo-recall-000000001"}:{})
  });
  const hide={expectedVersion:version+2,reason:"Wrong photo"};
  await assert.rejects(dispatch("hide",{...hide,reason:" "}));
  await assert.rejects(dispatch("hide",hide,createCanonicalId()));
  deny=true;await assert.rejects(dispatch("hide",hide));deny=false;
  await assert.rejects(dispatch("hide",{...hide,expectedVersion:version+1}));
  assert.equal(current()!.editorial_version,version+2);
  assert.equal((await dispatch("recall-state"))?.status,200);
  assert.equal((await dispatch("hide",hide))?.status,200);
  assert.equal(current(),undefined);
  assert.equal((await dispatch("hide",hide))?.status,200);
  await assert.rejects(dispatch("hide",{...hide,reason:"Changed"}));
  assert.equal(count("piner_post_editorial_events"),2);
  assert.equal(db.prepare("SELECT json_extract(payload_json,'$.reason') reason FROM audit_events WHERE action='piner.post.hidden'").get()!.reason,hide.reason);
  const media=new EditorialMediaProof(d1,{readPinned:()=>Promise.resolve(new ArrayBuffer(10))},"private-bucket");
  const edit=new EditorialCommandService(d1,{require:()=>authority.require(ctx,principal,input)},media,()=>new Date(at),{reason:null});
  const revised={...input,action:"REPUBLISH" as const,expectedVersion:version+3,idempotencyKey:"bo-republish-000001",caption:"Revised",attachmentIds:[a]};
  await assert.rejects(edit.execute(ctx,principal,"BO",{...revised,attachmentIds:[createCanonicalId()]}));
  await edit.execute(ctx,principal,"BO",revised);
  assert.equal(current()!.editorial_version,version+4);
  assert.equal((await edit.execute(ctx,principal,"BO",revised)).replayed,true);
  assert.equal((await dispatch("recall-state"))?.status,200);

  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close();}
});
