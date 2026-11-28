// PAP-2388 isolated reader SQL regression; synthetic fixture adapted from PAP-2400 canonical test.
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createHash,randomBytes} from "node:crypto";
import {ParentAuthService} from "../src/modules/identity/application/parent-auth-service";
import {createPrivatePortfolioReadComposition} from "../src/transport/member/private-portfolio-read-composition";
import {readFileSync,readdirSync} from "node:fs";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {verifyPostImage} from "../src/modules/piner-post/application/post-image-integrity";
import {R2PostAttachmentStorage} from "../src/modules/piner-post/infrastructure/r2/r2-post-attachment-storage";
const png=Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2QAAAAASUVORK5CYII=","base64")).buffer;
const at="2026-11-25T04:00:00.000Z",expires="2026-11-25T05:00:00.000Z",sha="a".repeat(64);
const migrations=new URL("../migrations/",import.meta.url);
const draft=readFileSync(new URL("../migrations/0206_piner_post_workflow.sql",import.meta.url),"utf8");
function setup(image={byteSize:10,checksumSha256:sha},bucketIdentity="private-bucket",mytime=false){
 const db=new DatabaseSync(":memory:");
 db.exec("PRAGMA foreign_keys=ON");
 for(const f of readdirSync(migrations).filter(n=>n.endsWith(".sql")&&n<"0206_").sort())db.exec(readFileSync(new URL(f,migrations),"utf8"));
 const actor=createCanonicalId(),center=createCanonicalId(),student=createCanonicalId(),person=createCanonicalId(),post=createCanonicalId();
 db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").run(actor,at,at);
 db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'QA','Asia/Ho_Chi_Minh','active',?,?)").run(center,center,at,at);
 db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").run(student,at,at);
 if(mytime)db.prepare("INSERT INTO persons(id,full_name,gender,mobile,created_at,updated_at,version) VALUES(?,'QA MyTime Guest','FEMALE','+84900000091',?,?,1)").run(person,at,at);
 else db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").run(person,at,at);
 db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").run(student,person,at);
 db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").run(student,center,student,at,actor);
 const postStudent=mytime?null:student;
 if(mytime)db.prepare("INSERT INTO mytime_guest_profiles(id,person_id,center_id,category,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,'ADULT',?,?,?,?,?)").run(createCanonicalId(),person,center,at,actor,at,actor,createCanonicalId());
 db.prepare("INSERT INTO piner_post_drafts(id,student_id,center_id,subject_person_id,caption,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id,program_key,publisher) VALUES(?,?,?,?,'QA caption',?,?,?,?,?,?,?)").run(post,postStudent,center,person,at,actor,at,actor,createCanonicalId(),mytime?"MYTIME":"AFTERSCHOOL",mytime?"MyTime by PINO":"PINO Afterschool");
 db.prepare("INSERT INTO piner_post_draft_receipts VALUES(?,?,'CREATE',?,?,?,1)").run(actor,center,sha,"b".repeat(64),post);
 function bump(){const event=createCanonicalId();db.prepare("UPDATE piner_post_drafts SET version=version+1,last_audit_event_id=? WHERE id=?").run(event,post);return {event,version:Number(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(post)!.version)}}
 function tx(fn:()=>void){db.exec("BEGIN IMMEDIATE");try{fn();db.exec("COMMIT")}catch(e){db.exec("ROLLBACK");throw e}}
 function reserve(){const id=createCanonicalId();tx(()=>{const p=bump();db.prepare("INSERT INTO piner_post_attachments(id,post_id,student_id,center_id,bucket,object_key,mime_type,byte_size,checksum_sha256,state,created_at,expires_at,updated_at,created_by_user_id,updated_by_user_id,version,post_version,last_audit_event_id) VALUES(?,?,?,?,?,?,'image/png',?,?,'RESERVED',?,?,?,?,?,1,?,?)").run(id,post,postStudent,center,bucketIdentity,"piner/posts/"+id,image.byteSize,image.checksumSha256,at,expires,at,actor,actor,p.version,p.event);db.prepare("INSERT INTO piner_post_attachment_receipts VALUES(?,?,?,'RESERVE',?,?,?,?,1)").run(actor,center,post,id.replaceAll("-","").padEnd(64,"0"),"b".repeat(64),id,p.version)});return id}
 function confirm(id:string){const asset=createCanonicalId();tx(()=>{const p=bump();db.prepare("INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,byte_size,checksum_sha256,status,created_at,updated_at,delivery_class) VALUES(?,'r2',?,?,'image/png',?,?,'ready',?,?,'PROTECTED_MEMBER')").run(asset,bucketIdentity,"piner/posts/"+id,image.byteSize,image.checksumSha256,at,at);db.prepare("UPDATE piner_post_attachments SET state='READY',media_asset_id=?,storage_etag='etag',storage_version='ver',version=version+1,post_version=?,last_audit_event_id=? WHERE id=?").run(asset,p.version,p.event,id)});return asset}
 function submit(order:string[]=[]){const event=createCanonicalId();db.prepare("UPDATE piner_post_drafts SET status='PENDING_APPROVAL',submission_order_json=?,version=version+1,last_audit_event_id=? WHERE id=?").run(JSON.stringify(order),event,post);return event}
 const tables=["piner_post_drafts","piner_post_draft_receipts","piner_post_attachments","piner_post_attachment_receipts","media_assets","audit_events"];
 const snapshot=()=>tables.map(t=>db.prepare("SELECT "+(t==="piner_post_drafts"?"id,student_id,center_id,caption,status,publisher,subject_person_id,program_key,version,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id":"*")+" FROM "+t+" ORDER BY 1").all());
 return {db,actor,center,student,person,post,reserve,confirm,submit,bump,snapshot};
}

import {HoEditorialQueueReader} from "../src/modules/piner-post/application/ho-editorial-queue-reader";
import {HoEditorialDetailReader} from "../src/modules/piner-post/application/ho-editorial-detail-reader";
import {HoEditorialHistoryReader} from "../src/modules/piner-post/application/ho-editorial-history-reader";
import type {RequestContext} from "../src/app/request-context";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import {MemberPortfolioPublicationReader} from "../src/modules/piner-post/application/member-portfolio-publication-reader";

// Isolated test data only: no provider or live session issuance. Keep actual lineage constraints.
function syntheticSession(db:DatabaseSync,person:string,student:string){
 const parent=createCanonicalId(),handoff=createCanonicalId(),session=createCanonicalId();
 const token=randomBytes(32).toString("base64url"),hash=(v:string)=>createHash("sha256").update(v).digest("hex");
 const issued="2026-11-25T03:59:00.000Z",until="2026-11-25T05:00:00.000Z";
 db.prepare("INSERT INTO parent_users(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").run(parent,issued,issued);
 db.prepare("INSERT INTO person_parent_user_links(parent_user_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)").run(parent,person,issued);
 db.prepare("INSERT INTO piner_handoffs(id,parent_user_id,student_profile_id,token_hash,issued_at,expires_at,redeemed_at,created_at,version) VALUES(?,?,?,?,?,?,?,?,1)").run(handoff,parent,student,hash(randomBytes(32).toString("base64url")),issued,until,issued,issued);
 db.prepare("INSERT INTO parent_auth_sessions(id,parent_user_id,auth_method,source_piner_handoff_id,token_hash,issued_at,expires_at,created_at,version) VALUES(?,?,'HANDOFF',?,?,?,?,?,1)").run(session,parent,handoff,hash(token),issued,until,issued);
 return {request:()=>new Request("https://private.invalid",{headers:{authorization:"Bearer "+token}}),revoke:()=>db.prepare("UPDATE parent_auth_sessions SET revoked_at=?,revocation_reason='QA revoke',version=version+1 WHERE id=?").run(at,session)};
}
async function assertAuthenticatedComposition(db:DatabaseSync,d1:D1Database,reader:MemberPortfolioPublicationReader,storage:R2PostAttachmentStorage,x:{person:string;student:string;post:string},program:"AFTERSCHOOL"|"MYTIME",editorialVersion:number,attachmentId:string){
 const fixture=syntheticSession(db,x.person,x.student);
 const auth=new ParentAuthService(d1,{deliver:()=>Promise.reject(new Error("Test read must not deliver OTP"))},()=>new Date(at));
 const read=createPrivatePortfolioReadComposition(d1,auth,reader,storage,"private-bucket",()=>new Date(at));
 const target=program==="AFTERSCHOOL"?{programKey:program,studentId:x.student}:{programKey:program};
 const list={kind:"list",limit:10,cursor:null},detail={kind:"detail",postId:x.post},media={kind:"media",postId:x.post,editorialVersion,attachmentId};
 const page=await read(fixture.request(),target,list);
 assert.equal(page.status,200);
 assert.equal(page.headers.get("cache-control"),"no-store");
 const projection=await reader.read(x.post,()=>Promise.resolve(program==="AFTERSCHOOL"?{programKey:program,studentId:x.student,personId:x.person}:{programKey:program,personId:x.person}));
 assert.ok(projection);
 assert.deepEqual(await page.json(),{data:{items:[projection],nextCursor:null}});
 const result=await read(fixture.request(),target,detail);
 assert.equal(result.status,200);assert.deepEqual(await result.json(),{data:projection});
 const image=await read(fixture.request(),target,media);
 assert.equal(image.status,200);assert.equal(image.headers.get("content-type"),"image/png");
 assert.equal(image.headers.get("x-content-type-options"),"nosniff");
 assert.deepEqual(await image.arrayBuffer(),png);
 assert.equal((await read(fixture.request(),{programKey:"AFTERSCHOOL",studentId:createCanonicalId()},detail)).status,404);
 const otherProgram=program==="AFTERSCHOOL"?{programKey:"MYTIME"}:{programKey:"AFTERSCHOOL",studentId:x.student};
 assert.equal((await read(fixture.request(),otherProgram,detail)).status,404);
 assert.equal((await read(new Request("https://private.invalid",{headers:{authorization:"Bearer "+randomBytes(32).toString("base64url")}}),target,list)).status,401);
 fixture.revoke();
 for(const op of [list,detail,media])assert.equal((await read(fixture.request(),target,op)).status,401);
}

void test("PAP-2388 actual SQL: published exact scope, reordered media, Hide, Republish and revocation",async()=>{
 const expected=await verifyPostImage(png,"image/png"),x=setup(expected),db=x.db;
 try {
  db.exec(draft);
  for(const f of readdirSync(migrations).filter(n=>n.endsWith(".sql")&&n>"0206_piner_post_workflow.sql"&&n<"0212_").sort())db.exec(readFileSync(new URL(f,migrations),"utf8"));
  const a=x.reserve(),b=x.reserve();x.confirm(a);x.confirm(b);x.submit([a,b]);
  const firstSubmission=Number(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(x.post)?.version);
  const returnEvent=createCanonicalId(),reason="Correct the caption";
  db.exec("BEGIN IMMEDIATE");
  try{
   db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json) VALUES(?,?,?,'user',?,'piner.post.returned','piner_post_draft',?,'succeeded','development',?)").run(returnEvent,at,createCanonicalId(),x.actor,x.post,JSON.stringify({centerId:x.center,fromVersion:firstSubmission,toVersion:firstSubmission+1,reason}));
   db.prepare("INSERT INTO piner_post_editorial_returns VALUES(?,?,?,?,?,?,?,?,?,?)").run(x.post,firstSubmission,firstSubmission+1,x.center,x.actor,at,reason,"c".repeat(64),sha,returnEvent);
   db.exec("COMMIT");
  }catch(e){db.exec("ROLLBACK");throw e;}
  assert.equal(db.prepare("SELECT status FROM piner_post_drafts WHERE id=?").get(x.post)?.status,"DRAFT");
  x.submit([a,b]);
  const v=Number(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(x.post)?.version);
  assert.equal(v,firstSubmission+2);
  function change(action:"PUBLISH"|"HIDE"|"REPUBLISH",version:number,order:string[]|null){
   const event=createCanonicalId(),actionName=action==="PUBLISH"?"piner.post.published":action==="HIDE"?"piner.post.hidden":"piner.post.republished";
   db.exec("BEGIN IMMEDIATE");
   try{
    db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json) VALUES(?,?,?,'user',?,?,'piner_post_draft',?,'succeeded','development',?)").run(event,at,createCanonicalId(),x.actor,actionName,x.post,JSON.stringify({centerId:x.center,submittedVersion:v,fromVersion:version-1,toVersion:version}));
    db.prepare("INSERT INTO piner_post_editorial_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(x.post,v,version,action,x.center,x.actor,at,order?"Reviewed":null,order?JSON.stringify(order):null,event.replaceAll("-","").padEnd(64,"0"),sha,event);
    db.exec("COMMIT");
   }catch(e){db.exec("ROLLBACK");throw e;}
  }
  const d1={prepare:(query:string)=>({bind:(...args:(string|number|null)[])=>({first:()=>Promise.resolve(db.prepare(query).get(...args)??null),all:()=>Promise.resolve({results:db.prepare(query).all(...args)})})})} as unknown as D1Database;
  const reader=new MemberPortfolioPublicationReader(d1);
  const principal:AccessPrincipal={userId:parseCanonicalId<"access_user">(x.actor),staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic",email:"qa@example.invalid"};
  const ctx:RequestContext={requestId:parseCanonicalId<"request">(createCanonicalId()),environment:"staging",actor:{actorType:"user",actorId:principal.userId,subject:principal.externalSubject}};
  let admitted=true;
  const detail=new HoEditorialDetailReader(d1,{require:()=>admitted?Promise.resolve():Promise.reject(new Error("revoked"))});
  const readDetail=()=>detail.read(ctx,principal,"HO",x.center,x.post);
  const queue=new HoEditorialQueueReader(d1,{require:()=>admitted?Promise.resolve():Promise.reject(new Error("revoked"))});
  const readQueue=(status:"PENDING_APPROVAL"|"PUBLISHED"|"HIDDEN",center=x.center)=>queue.list(ctx,principal,"HO",center,status,10,0);
  assert.deepEqual((await readQueue("PENDING_APPROVAL"))?.rows.map(r=>r.postId),[x.post]);
  assert.deepEqual(await readQueue("PUBLISHED"),{rows:[],hasMore:false});
  assert.deepEqual(await readQueue("PENDING_APPROVAL",createCanonicalId()),{rows:[],hasMore:false});
  const history=new HoEditorialHistoryReader(d1,{require:()=>admitted?Promise.resolve():Promise.reject(new Error("revoked"))});
  const readHistory=(limit=10,offset=0,center=x.center)=>history.list(ctx,principal,"HO",center,x.post,limit,offset);
  assert.deepEqual((await readHistory())?.rows.map(r=>[r.action,r.decisionVersion,r.submittedVersion,r.returnReason]),[["RETURN",firstSubmission+1,firstSubmission,reason]]);
  const pending=await readDetail();
  assert.equal(pending?.status,"PENDING_APPROVAL");
  assert.equal(pending?.editorialVersion,v);
  assert.deepEqual(pending?.selectedAttachmentIds,[a,b]);
  assert.equal(await detail.read(ctx,principal,"HO",createCanonicalId(),x.post),null);
  admitted=false;await assert.rejects(readDetail());admitted=true;
  const scope={programKey:"AFTERSCHOOL" as const,studentId:x.student,personId:x.person};
  const load=()=>Promise.resolve(scope);
  assert.equal(await reader.read(x.post,load),null);
  assert.deepEqual(await reader.listAfterschool(load),{items:[],nextCursor:null});
  change("PUBLISH",v+1,[b,a]);
  assert.deepEqual(await readQueue("PENDING_APPROVAL"),{rows:[],hasMore:false});
  assert.deepEqual((await readQueue("PUBLISHED"))?.rows.map(r=>[r.postId,r.editorialVersion]),[[x.post,v+1]]);
  const published=await readDetail();
  assert.equal(published?.status,"PUBLISHED");
  assert.equal(published?.editorialVersion,v+1);
  assert.equal(published?.caption,"Reviewed");
  assert.deepEqual(published?.selectedAttachmentIds,[b,a]);
  assert.deepEqual(published?.submissionMedia,[{attachmentId:a,position:1},{attachmentId:b,position:2}]);
  assert.deepEqual(await reader.read(x.post,load),{postId:x.post,editorialVersion:v+1,caption:"Reviewed",occurredAt:at,media:[{attachmentId:b,position:1},{attachmentId:a,position:2}]});
  let gets=0,corrupt=false,version="ver";
  const bucket={get:(key:string)=>{
   gets++;if(![a,b].map(id=>"piner/posts/"+id).includes(key))return Promise.resolve(null);
   const data=new Uint8Array(png.slice(0));if(corrupt)data[35]=data[35]!^1;
   return Promise.resolve({size:data.byteLength,httpMetadata:{contentType:"image/png"},etag:"etag",version,
    body:new ReadableStream<Uint8Array>({start(c){c.enqueue(data);c.close();}})});
  }} as unknown as R2Bucket;
  const storage=new R2PostAttachmentStorage(bucket),request={postId:x.post,editorialVersion:v+1,attachmentId:b};
  assert.deepEqual(await reader.readMedia(request,load,storage,"private-bucket"),{bytes:png,mimeType:"image/png"});
  assert.equal(gets,1);
  assert.equal(await reader.readMedia({...request,editorialVersion:v},load,storage,"private-bucket"),null);
  assert.equal(await reader.readMedia(request,()=>Promise.resolve({...scope,personId:createCanonicalId()}),storage,"private-bucket"),null);
  assert.equal(gets,1);
  corrupt=true;await assert.rejects(reader.readMedia(request,load,storage,"private-bucket"));corrupt=false;
  version="changed";await assert.rejects(reader.readMedia(request,load,storage,"private-bucket"));version="ver";
  let mediaCalls=0;
  assert.equal(await reader.readMedia(request,()=>Promise.resolve(++mediaCalls===1?scope:null),storage,"private-bucket"),null);
  const page=await reader.listAfterschool(load,1);
  assert.deepEqual(page,{items:[await reader.read(x.post,load)],nextCursor:null});
  const foreignScope={...scope,personId:createCanonicalId()};
  assert.deepEqual(await reader.listAfterschool(()=>Promise.resolve(foreignScope)),{items:[],nextCursor:null});
  let scopeReads=0;
  assert.equal(await reader.listAfterschool(()=>Promise.resolve(++scopeReads===1?scope:foreignScope)),null);
  assert.deepEqual(await reader.listAfterschool(load,1,{postId:x.post,occurredAt:at,editorialVersion:v+1}),{items:[],nextCursor:null});
  assert.equal(await reader.listAfterschool(load,1,{postId:x.post,occurredAt:at,editorialVersion:v}),null);
  let listCalls=0;
  assert.equal(await reader.listAfterschool(()=>Promise.resolve(++listCalls===1?scope:null)),null);
  assert.equal(await reader.read(x.post,()=>Promise.resolve({...scope,personId:createCanonicalId()})),null);
  assert.equal(await reader.read(x.post,()=>Promise.resolve({...scope,studentId:createCanonicalId()})),null);
  let calls=0;
  assert.equal(await reader.read(x.post,()=>Promise.resolve(++calls===1?scope:null)),null);
  calls=0;
  assert.equal(await reader.read(x.post,()=>{if(++calls===2)change("HIDE",v+2,null);return Promise.resolve(scope);}),null);
  assert.equal(await reader.read(x.post,load),null);
  assert.deepEqual(await readQueue("PUBLISHED"),{rows:[],hasMore:false});
  assert.deepEqual((await readQueue("HIDDEN"))?.rows.map(r=>r.editorialVersion),[v+2]);
  const hidden=await readDetail();
  assert.equal(hidden?.status,"HIDDEN");
  assert.equal(hidden?.editorialVersion,v+2);
  assert.deepEqual(hidden?.selectedAttachmentIds,[b,a]);
  assert.deepEqual(await reader.listAfterschool(load),{items:[],nextCursor:null});
  assert.equal(await reader.listAfterschool(load,1,{postId:x.post,occurredAt:at,editorialVersion:v+1}),null);
  const hiddenGets=gets;
  assert.equal(await reader.readMedia(request,load,storage,"private-bucket"),null);
  assert.equal(gets,hiddenGets);
  change("REPUBLISH",v+3,[a]);
  assert.deepEqual(await readQueue("HIDDEN"),{rows:[],hasMore:false});
  assert.deepEqual((await readQueue("PUBLISHED"))?.rows.map(r=>r.editorialVersion),[v+3]);
  admitted=false;await assert.rejects(readQueue("PUBLISHED"));admitted=true;
  const republished=await readDetail();
  assert.equal(republished?.status,"PUBLISHED");
  assert.equal(republished?.editorialVersion,v+3);
  assert.deepEqual(republished?.selectedAttachmentIds,[a]);
  assert.equal(await reader.readMedia(request,load,storage,"private-bucket"),null);
  assert.equal(await reader.readMedia({...request,editorialVersion:v+3},load,storage,"private-bucket"),null);
  assert.equal(gets,hiddenGets);
  assert.deepEqual(await reader.readMedia({...request,editorialVersion:v+3,attachmentId:a},load,storage,"private-bucket"),{bytes:png,mimeType:"image/png"});
  assert.equal((await reader.read(x.post,load))?.editorialVersion,v+3);
  assert.deepEqual((await reader.read(x.post,load))?.media,[{attachmentId:a,position:1}]);
  assert.deepEqual(await reader.listAfterschool(load),{items:[await reader.read(x.post,load)],nextCursor:null});
  await assertAuthenticatedComposition(db,d1,reader,storage,x,"AFTERSCHOOL",v+3,a);
  const decisions=await readHistory();
  assert.deepEqual(decisions?.rows.map(r=>[r.action,r.decisionVersion,r.submittedVersion,r.actorId,r.returnReason]),[
   ["REPUBLISH",v+3,v,x.actor,null],["HIDE",v+2,v,x.actor,null],["PUBLISH",v+1,v,x.actor,null],["RETURN",firstSubmission+1,firstSubmission,x.actor,reason]]);
  assert.equal(decisions?.hasMore,false);
  const first=await readHistory(2);
  assert.deepEqual(first?.rows.map(r=>r.action),["REPUBLISH","HIDE"]);
  assert.equal(first?.hasMore,true);
  const second=await readHistory(2,2);
  assert.deepEqual(second?.rows.map(r=>r.action),["PUBLISH","RETURN"]);
  assert.equal(second?.hasMore,false);
  assert.deepEqual(await readHistory(10,0,createCanonicalId()),{rows:[],hasMore:false});
  admitted=false;await assert.rejects(readHistory());admitted=true;
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close();}
});

import {HoEditorialAdmittedAuthority} from "../src/modules/piner-post/application/ho-editorial-admitted-authority";

void test("PAP-2391 actual SQL: MyTime Person reader list detail protected media and Hide",async()=>{
 const expected=await verifyPostImage(png,"image/png"),x=setup(expected,"private-bucket",true),db=x.db;
 try{
  db.exec(draft);
  for(const f of readdirSync(migrations).filter(n=>n.endsWith(".sql")&&n>"0206_piner_post_workflow.sql"&&n<"0212_").sort())db.exec(readFileSync(new URL(f,migrations),"utf8"));
  const a=x.reserve();x.confirm(a);x.submit([a]);
  const v=Number(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(x.post)?.version);
  function change(action:"PUBLISH"|"HIDE"|"REPUBLISH",version:number){
   const event=createCanonicalId(),actionName=action==="PUBLISH"?"piner.post.published":action==="HIDE"?"piner.post.hidden":"piner.post.republished";
   db.exec("BEGIN IMMEDIATE");
   try{
    db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json) VALUES(?,?,?,'user',?,?,'piner_post_draft',?,'succeeded','development',?)").run(event,at,createCanonicalId(),x.actor,actionName,x.post,JSON.stringify({centerId:x.center,submittedVersion:v,fromVersion:version-1,toVersion:version}));
    db.prepare("INSERT INTO piner_post_editorial_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(x.post,v,version,action,x.center,x.actor,at,action==="HIDE"?null:"Reviewed",action==="HIDE"?null:JSON.stringify([a]),event.replaceAll("-","").padEnd(64,"0"),sha,event);
    db.exec("COMMIT");
   }catch(e){db.exec("ROLLBACK");throw e;}
  }
  const d1={prepare:(query:string)=>({bind:(...args:(string|number|null)[])=>({first:()=>Promise.resolve(db.prepare(query).get(...args)??null),all:()=>Promise.resolve({results:db.prepare(query).all(...args)})})})} as unknown as D1Database;
  const reader=new MemberPortfolioPublicationReader(d1),scope={programKey:"MYTIME" as const,personId:x.person},load=()=>Promise.resolve(scope);
  const foreign={...scope,personId:createCanonicalId()};
  const afterschool={programKey:"AFTERSCHOOL" as const,studentId:x.student,personId:x.person};
  assert.deepEqual(await reader.listMyTime(load),{items:[],nextCursor:null});
  change("PUBLISH",v+1);
  const item={postId:x.post,editorialVersion:v+1,caption:"Reviewed",occurredAt:at,media:[{attachmentId:a,position:1}]};
  assert.deepEqual(await reader.read(x.post,load),item);
  assert.deepEqual(await reader.listMyTime(load),{items:[item],nextCursor:null});
  assert.deepEqual(await reader.listMyTime(()=>Promise.resolve(foreign)),{items:[],nextCursor:null});
  assert.equal(await reader.read(x.post,()=>Promise.resolve(foreign)),null);
  assert.equal(await reader.read(x.post,()=>Promise.resolve(afterschool)),null);
  assert.deepEqual(await reader.listAfterschool(()=>Promise.resolve(afterschool)),{items:[],nextCursor:null});
  const cursor={postId:x.post,occurredAt:at,editorialVersion:v+1};
  assert.deepEqual(await reader.listMyTime(load,1,cursor),{items:[],nextCursor:null});
  assert.equal(await reader.listMyTime(()=>Promise.resolve(foreign),1,cursor),null);
  const request={postId:x.post,editorialVersion:v+1,attachmentId:a};
  let gets=0;
  const bucket={get:(key:string)=>{
   gets++;if(key!=="piner/posts/"+a)return Promise.resolve(null);
   const data=new Uint8Array(png.slice(0));return Promise.resolve({size:data.byteLength,httpMetadata:{contentType:"image/png"},etag:"etag",version:"ver",body:new ReadableStream<Uint8Array>({start(c){c.enqueue(data);c.close();}})});
  }} as unknown as R2Bucket;
  const storage=new R2PostAttachmentStorage(bucket);
  assert.deepEqual(await reader.readMedia(request,load,storage,"private-bucket"),{bytes:png,mimeType:"image/png"});
  assert.equal(await reader.readMedia(request,()=>Promise.resolve(foreign),storage,"private-bucket"),null);
  assert.equal(gets,1);
  let calls=0;
  assert.equal(await reader.read(x.post,()=>Promise.resolve(++calls===1?scope:null)),null);
  change("HIDE",v+2);
  assert.deepEqual(await reader.listMyTime(load),{items:[],nextCursor:null});
  assert.equal(await reader.read(x.post,load),null);
  assert.equal(await reader.readMedia(request,load,storage,"private-bucket"),null);
  assert.equal(gets,1);
  change("REPUBLISH",v+3);
  assert.equal((await reader.read(x.post,load))?.editorialVersion,v+3);
  assert.equal(await reader.readMedia(request,load,storage,"private-bucket"),null);
  assert.deepEqual(await reader.readMedia({...request,editorialVersion:v+3},load,storage,"private-bucket"),{bytes:png,mimeType:"image/png"});
  await assertAuthenticatedComposition(db,d1,reader,storage,x,"MYTIME",v+3,a);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close();}
});

void test("PAP-2404 isolated SQLite admission proof requires persisted exact keys and exclusive canonical Founder",async()=>{
 const x=setup(),db=x.db;
 try{
  const founder=createCanonicalId(),custom=createCanonicalId(),assignment=createCanonicalId(),view=createCanonicalId(),manage=createCanonicalId();
  const role=db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,?,'active',?,?)");
  role.run(founder,"founder","Founder","system",at,at);
  role.run(custom,"qa-editor","QA Editor","custom",at,at);
  const principal:AccessPrincipal={userId:parseCanonicalId<"access_user">(x.actor),staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic",email:"qa@example.invalid"};
  const ctx:RequestContext={requestId:parseCanonicalId<"request">(createCanonicalId()),environment:"staging",actor:{actorType:"user",actorId:principal.userId,subject:principal.externalSubject}};
  const d1={prepare:(sql:string)=>({bind:(...args:string[])=>({first:()=>Promise.resolve(db.prepare(sql).get(...args)??null)})})} as unknown as D1Database;
  const auth=new HoEditorialAdmittedAuthority(d1,{authorizeFounderHo:()=>Promise.resolve(),authorize:()=>Promise.resolve()});
  const read=()=>auth.require(ctx,principal,"HO","read"),write=()=>auth.require(ctx,principal,"HO","manage");
  await assert.rejects(write(),/not materialized exclusively/);
  db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,effective_from,status,created_at,created_by_user_id) VALUES(?,?,?,'GLOBAL',?,'active',?,?)").run(assignment,x.actor,founder,at,at,x.actor);
  db.prepare("INSERT INTO access_bootstrap_state VALUES('founder-v1',?,?,?,?)").run(at,x.actor,founder,"qa@example.invalid");
  await assert.rejects(read(),/not materialized exclusively/);
  const insert=db.prepare("INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,created_at,updated_at) VALUES(?,?,'piner','QA','QA',?,'BO','[\"GLOBAL\"]',?,?)");
  insert.run(view,"piner.post.ho_view","read",at,at);
  await read();await assert.rejects(write(),/not materialized exclusively/);
  insert.run(manage,"piner.post.ho_manage","mutation",at,at);
  await write();
  db.prepare("INSERT INTO access_role_permissions VALUES(?,?,?)").run(custom,manage,at);
  await read();await assert.rejects(write(),/not materialized exclusively/);
  db.prepare("INSERT INTO access_role_permissions VALUES(?,?,?)").run(custom,view,at);
  await assert.rejects(read(),/not materialized exclusively/);
  db.prepare("DELETE FROM access_role_permissions WHERE role_id=?").run(custom);
  await write();
  const other={...principal,userId:parseCanonicalId<"access_user">(createCanonicalId())};
  await assert.rejects(auth.require({...ctx,actor:{actorType:"user",actorId:other.userId,subject:other.externalSubject}},other,"HO","read"),/not materialized exclusively/);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close();}
});

import {dispatchHoEditorial} from "../src/transport/ho/post-editorial-transport";
import type {SQLInputValue} from "node:sqlite";

void test("PAP-2400 actual dispatcher SQL: versioned commands, atomic audit, replay and member revocation",async()=>{
 const expected=await verifyPostImage(png,"image/png"),x=setup(expected,"pino-member-media-staging"),db=x.db;
 try{
  db.exec(draft);
  for(const f of readdirSync(migrations).filter(n=>n.endsWith(".sql")&&n>"0206_piner_post_workflow.sql"&&n<"0212_").sort())db.exec(readFileSync(new URL(f,migrations),"utf8"));
  const a=x.reserve(),b=x.reserve();x.confirm(a);x.confirm(b);x.submit([a,b]);
  const version=()=>Number(db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").get(x.post)?.version);
  const initial=version(),founder=createCanonicalId(),view=createCanonicalId(),manage=createCanonicalId();
  db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'founder','Founder','system','active',?,?)").run(founder,at,at);
  db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,effective_from,status,created_at,created_by_user_id) VALUES(?,?,?,'GLOBAL',?,'active',?,?)").run(createCanonicalId(),x.actor,founder,at,at,x.actor);
  db.prepare("INSERT INTO access_bootstrap_state VALUES('founder-v1',?,?,?,?)").run(at,x.actor,founder,"qa@example.invalid");
  const insert=db.prepare("INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,created_at,updated_at) VALUES(?,?,'piner','QA','QA',?,'BO','[\"GLOBAL\"]',?,?)");
  const principal:AccessPrincipal={userId:parseCanonicalId<"access_user">(x.actor),staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic",email:"qa@example.invalid"};
  const ctx:RequestContext={requestId:parseCanonicalId<"request">(createCanonicalId()),environment:"staging",actor:{actorType:"user",actorId:principal.userId,subject:principal.externalSubject}};
  // Actual SQLite statements and one transaction per D1 batch; only session resolution and R2 are synthetic.
  const prepare=(sql:string)=>{
   const bind=(...args:SQLInputValue[])=>({
    first:()=>Promise.resolve(db.prepare(sql).get(...args)??null),
    all:()=>Promise.resolve({results:db.prepare(sql).all(...args)}),
    execute:()=>{const result=db.prepare(sql).run(...args);return {success:true,meta:{changes:Number(result.changes)}};}
   });
   return {bind};
  };
  type Statement=ReturnType<ReturnType<typeof prepare>["bind"]>;
  const d1={prepare,batch:async(statements:Statement[])=>{
   db.exec("BEGIN IMMEDIATE");
   try{const result=statements.map(s=>s.execute());db.exec("COMMIT");return Promise.resolve(result);}
   catch(e){db.exec("ROLLBACK");throw e;}
  }} as unknown as D1Database;
  let gets=0,corrupt=false;
  const bucket={get:(key:string)=>{
   gets++;if(![a,b].map(id=>"piner/posts/"+id).includes(key))return Promise.resolve(null);
   const data=new Uint8Array(png.slice(0));if(corrupt)data[35]=data[35]!^1;
   return Promise.resolve({size:data.byteLength,httpMetadata:{contentType:"image/png"},etag:"etag",version:"ver",
    body:new ReadableStream<Uint8Array>({start(c){c.enqueue(data);c.close();}})});
  }} as unknown as R2Bucket;
  const env={DB:d1,MEMBER_MEDIA:bucket,MEMBER_MEDIA_BUCKET_IDENTITY:"pino-member-media-staging" as const};
  const access={authorizeFounderHo:()=>Promise.resolve(),authorize:()=>Promise.resolve()};
  const root="ho/learning/piner-posts/editorial",server={surface:"HO",passwordSession:true};
  const read=(suffix:string)=>dispatchHoEditorial(env,ctx,access,principal,{method:"GET",path:root+suffix},server);
  const command=(action:string,expectedVersion:number,key:string,extra:Record<string,unknown>={})=>dispatchHoEditorial(env,ctx,access,principal,{method:"POST",path:root+"/decision",idempotencyKey:key,body:{action,expectedVersion,postId:x.post,centerId:x.center,...extra}},server);
  const decisionCount=()=>Number(db.prepare("SELECT (SELECT COUNT(*) FROM piner_post_editorial_events)+(SELECT COUNT(*) FROM piner_post_editorial_returns) n").get()?.n);
  const audits=()=>Number(db.prepare("SELECT COUNT(*) n FROM audit_events WHERE subject_id=? AND action IN ('piner.post.returned','piner.post.published','piner.post.hidden','piner.post.republished')").get(x.post)?.n);
  const queue=(status:string)=>read("?centerId="+x.center+"&status="+status);
  await assert.rejects(queue("PENDING_APPROVAL"),/not materialized exclusively/);
  insert.run(view,"piner.post.ho_view","read",at,at);
  assert.deepEqual((await queue("PENDING_APPROVAL"))?.status,200);
  await assert.rejects(command("RETURN",initial,"qa-return-command-01",{returnReason:"Revise caption"}),/not materialized exclusively/);
  insert.run(manage,"piner.post.ho_manage","mutation",at,at);
  assert.equal(decisionCount(),0);assert.equal(audits(),0);
  const returned=await command("RETURN",initial,"qa-return-command-01",{returnReason:"Revise caption"});
  assert.deepEqual(returned,{status:200,body:{data:{postId:x.post,centerId:x.center,action:"RETURN",committedVersion:initial+1,submittedVersion:initial,replayed:false}}});
  assert.equal(db.prepare("SELECT status FROM piner_post_drafts WHERE id=?").get(x.post)?.status,"DRAFT");
  const replay=await command("RETURN",initial,"qa-return-command-01",{returnReason:"Revise caption"});
  assert.deepEqual(replay,{status:200,body:{data:{postId:x.post,centerId:x.center,action:"RETURN",committedVersion:initial+1,submittedVersion:initial,replayed:true}}});
  assert.equal(audits(),1);assert.equal(decisionCount(),1);
  x.submit([a,b]);const v=version();assert.equal(v,initial+2);
  await assert.rejects(command("PUBLISH",initial,"qa-stale-command-001",{caption:"Reviewed",attachmentIds:[b,a]}),/rejected/);
  await assert.rejects(command("PUBLISH",v,"qa-foreign-command-1",{centerId:createCanonicalId(),caption:"Reviewed",attachmentIds:[b,a]}),/rejected/);
  corrupt=true;await assert.rejects(command("PUBLISH",v,"qa-publish-command-1",{caption:"Reviewed",attachmentIds:[b,a]}));corrupt=false;
  assert.equal(audits(),1);assert.equal(decisionCount(),1);
  const published=await command("PUBLISH",v,"qa-publish-command-1",{caption:"Reviewed",attachmentIds:[b,a]});
  assert.deepEqual(published,{status:200,body:{data:{postId:x.post,centerId:x.center,action:"PUBLISH",committedVersion:v+1,submittedVersion:v,replayed:false}}});
  const reader=new MemberPortfolioPublicationReader(d1),load=()=>Promise.resolve({programKey:"AFTERSCHOOL" as const,studentId:x.student,personId:x.person,centerId:x.center});
  assert.deepEqual((await reader.read(x.post,load))?.media,[{attachmentId:b,position:1},{attachmentId:a,position:2}]);
  assert.equal((await queue("PUBLISHED"))?.status,200);
  const beforeHide=gets;
  const hidden=await command("HIDE",v+1,"qa-hide-command-0001");
  assert.deepEqual(hidden,{status:200,body:{data:{postId:x.post,centerId:x.center,action:"HIDE",committedVersion:v+2,submittedVersion:v,replayed:false}}});
  assert.equal(gets,beforeHide);assert.equal(await reader.read(x.post,load),null);
  const republished=await command("REPUBLISH",v+2,"qa-republish-command",{caption:"Revised",attachmentIds:[a]});
  assert.deepEqual(republished,{status:200,body:{data:{postId:x.post,centerId:x.center,action:"REPUBLISH",committedVersion:v+3,submittedVersion:v,replayed:false}}});
  assert.equal((await reader.read(x.post,load))?.caption,"Revised");
  assert.equal((await read("/"+x.post+"/history?centerId="+x.center))?.status,200);
  assert.equal(audits(),4);assert.equal(decisionCount(),4);
  await assert.rejects(command("HIDE",v+2,"qa-stale-hide-0001"),/rejected/);
  assert.equal(audits(),4);assert.equal(decisionCount(),4);
  db.prepare("DELETE FROM access_permissions WHERE id=?").run(manage);
  await assert.rejects(command("HIDE",v+3,"qa-denied-hide-001"),/not materialized exclusively/);
  assert.equal(audits(),4);assert.equal(decisionCount(),4);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close();}
});
