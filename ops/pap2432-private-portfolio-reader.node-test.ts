// PAP-2388 isolated reader SQL regression; synthetic fixture adapted from PAP-2400 canonical test.
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createHash,randomBytes} from "node:crypto";
import {ParentAuthService} from "../src/modules/identity/application/parent-auth-service";
import {createPrivatePortfolioReadComposition} from "../src/transport/member/private-portfolio-read-composition";
import {executePrivatePortfolioRequest} from "../src/transport/member/private-portfolio-transport";
import {executeAfterschoolPrivateAuthRequest} from "../src/transport/member/afterschool-private-auth-transport";
import {listAfterschoolMemberStudents} from "../src/modules/identity/application/afterschool-member-students";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import {readFileSync,readdirSync} from "node:fs";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {verifyPostImage} from "../src/modules/piner-post/application/post-image-integrity";
import {R2PostAttachmentStorage} from "../src/modules/piner-post/infrastructure/r2/r2-post-attachment-storage";
const png=Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2QAAAAASUVORK5CYII=","base64")).buffer;
const at="2026-11-25T04:00:00.000Z",expires="2026-11-25T05:00:00.000Z",sha="a".repeat(64);
const migrations=new URL("../migrations/",import.meta.url);
const draft=readFileSync(new URL("../migrations/0206_piner_post_workflow.sql",import.meta.url),"utf8");
function setup(image={byteSize:10,checksumSha256:sha},bucketIdentity="pino-member-media-staging",mytime=false){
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

import {MemberPortfolioPublicationReader} from "../src/modules/piner-post/application/member-portfolio-publication-reader";

// Isolated test data only: no provider or live session issuance. Keep actual lineage constraints.
function syntheticSession(db:DatabaseSync,person:string,student:string,pin=false){
 const parent=createCanonicalId(),handoff=createCanonicalId(),session=createCanonicalId();
 const token=randomBytes(32).toString("base64url"),hash=(v:string)=>createHash("sha256").update(v).digest("hex");
 const issued="2026-11-25T03:59:00.000Z",until="2026-11-25T05:00:00.000Z";
 db.prepare("INSERT INTO parent_users(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").run(parent,issued,issued);
 db.prepare("INSERT INTO person_parent_user_links(parent_user_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)").run(parent,person,issued);
 if(pin){
  db.prepare("INSERT INTO parent_pin_credentials(parent_user_id,credential_version,pin_hash,pin_salt,pepper_version,must_change,status,issued_at,changed_at,updated_at) VALUES(?,1,?,?,1,0,'ACTIVE',?,?,?)")
   .run(parent,randomBytes(32).toString("base64url"),randomBytes(16).toString("base64url"),issued,issued,issued);
  db.prepare("INSERT INTO parent_auth_sessions(id,parent_user_id,auth_method,source_pin_credential_version,token_hash,issued_at,expires_at,created_at,version) VALUES(?,?,'PIN',1,?,?,?,?,1)").run(session,parent,hash(token),issued,until,issued);
 }else{
  db.prepare("INSERT INTO piner_handoffs(id,parent_user_id,student_profile_id,token_hash,issued_at,expires_at,redeemed_at,created_at,version) VALUES(?,?,?,?,?,?,?,?,1)").run(handoff,parent,student,hash(randomBytes(32).toString("base64url")),issued,until,issued,issued);
  db.prepare("INSERT INTO parent_auth_sessions(id,parent_user_id,auth_method,source_piner_handoff_id,token_hash,issued_at,expires_at,created_at,version) VALUES(?,?,'HANDOFF',?,?,?,?,?,1)").run(session,parent,handoff,hash(token),issued,until,issued);
 }
 return {parent,request:()=>new Request("https://private.invalid",{headers:{authorization:"Bearer "+token}}),revoke:()=>db.prepare("UPDATE parent_auth_sessions SET revoked_at=?,revocation_reason='QA revoke',version=version+1 WHERE id=?").run(at,session)};
}
async function assertAuthenticatedComposition(db:DatabaseSync,d1:D1Database,reader:MemberPortfolioPublicationReader,storage:R2PostAttachmentStorage,bucket:R2Bucket,x:{person:string;student:string;post:string},program:"AFTERSCHOOL"|"MYTIME",editorialVersion:number,attachmentId:string){
 const fixture=syntheticSession(db,x.person,x.student,true);
 const auth=new ParentAuthService(d1,{deliver:()=>Promise.reject(new Error("Test read must not deliver OTP"))},()=>new Date(at));
 const read=createPrivatePortfolioReadComposition(d1,auth,reader,storage,"pino-member-media-staging",()=>new Date(at));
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
  const env={APP_ENV:"development",DB:d1,MEDIA:bucket,STAFF_DOCUMENTS:bucket,PINER_HANDOFF_BASE_URL:"https://piner.dev.invalid",MEMBER_MEDIA:bucket,MEMBER_MEDIA_BUCKET_IDENTITY:"pino-member-media-staging",AFTERSCHOOL_PIN_BFF_ENABLED:"true",AFTERSCHOOL_PIN_BFF_SERVICE_KEY:"local-only-portfolio-capability-32-bytes",PARENT_PIN_PEPPER:"local-only-portfolio-pin-pepper-32-bytes",PRIVATE_PORTFOLIO_READER_ENABLED:"true",PRIVATE_PORTFOLIO_READER_SERVICE_KEY:"independent-local-only-portfolio-capability-32-bytes"} satisfies Parameters<typeof executePrivatePortfolioRequest>[0] & Parameters<typeof executeAfterschoolPrivateAuthRequest>[0];
  const key="independent-local-only-portfolio-capability-32-bytes";
  const make=(fixture:ReturnType<typeof syntheticSession>,kind:string,query:string,selection:string)=>new Request("https://private.invalid/private/afterschool/portfolio/"+kind+"?"+selection+"&"+query,{headers:fixture.request().headers});
  const rpc=(fixture:ReturnType<typeof syntheticSession>,kind:string,query:string,selection:string,capability=key)=>executePrivatePortfolioRequest(env,make(fixture,kind,query,selection),capability,()=>new Date(at));
  const programSelection=program==="AFTERSCHOOL"?"program=AFTERSCHOOL&studentId="+x.student:"program=MYTIME";
  const mediaQuery="postId="+x.post+"&attachmentId="+attachmentId+"&editorialVersion="+editorialVersion;
  const subjectRequest=(f:ReturnType<typeof syntheticSession>)=>new Request("https://private.invalid/private/afterschool/portfolio/subjects",{headers:f.request().headers});
  const subjectRead=(f:ReturnType<typeof syntheticSession>)=>executePrivatePortfolioRequest(env,subjectRequest(f),key,()=>new Date(at));
  // A real, full session and the valid OLD PIN capability cannot enable Portfolio.
  // Trap every D1/storage access, including authentication, before admission.
  let deniedWork=0;
  const forbidden=()=>{deniedWork++;throw new Error("Admission-off performed private work");};
  const closed={...env,DB:new Proxy(d1,{get:forbidden}),MEMBER_MEDIA:new Proxy(bucket,{get:forbidden})};
  const requests=[make(fixture,"list","limit=10",programSelection),make(fixture,"detail","postId="+x.post,programSelection),make(fixture,"media",mediaQuery,programSelection),subjectRequest(fixture)];
  // Real restricted-session lineage in isolated SQLite, with a hash-only token.
  const restricted=randomBytes(32).toString("base64url"),restrictedUntil="2026-11-25T04:15:00.000Z";
  const restrictedParent=createCanonicalId();
  db.prepare("INSERT INTO parent_users(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").run(restrictedParent,at,at);
  db.prepare("INSERT INTO parent_pin_credentials(parent_user_id,credential_version,pin_hash,pin_salt,pepper_version,must_change,status,issued_at,expires_at,temporary_authenticated_at,updated_at) VALUES(?,1,?,?,1,1,'ACTIVE',?,?,?,?)")
   .run(restrictedParent,randomBytes(32).toString("base64url"),randomBytes(16).toString("base64url"),at,restrictedUntil,at,at);
  db.prepare("INSERT INTO parent_pin_change_sessions(id,parent_user_id,credential_version,token_hash,issued_at,expires_at,created_at) VALUES(?,?,1,?,?,?,?)")
   .run(createCanonicalId(),restrictedParent,createHash("sha256").update(restricted).digest("hex"),at,restrictedUntil,at);
  for(const request of requests){
   const restrictedRequest=new Request(request,{headers:{authorization:"Bearer "+restricted}});
   assert.equal((await executePrivatePortfolioRequest(env,restrictedRequest,key,()=>new Date(at))).status,401);
  }
  const strangerPerson=createCanonicalId();
  db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").run(strangerPerson,at,at);
  const stranger=syntheticSession(db,strangerPerson,x.student);
  assert.deepEqual(await (await subjectRead(stranger)).json(),{data:[]});
  for(const [index,request] of requests.slice(0,3).entries()){
   const response=await executePrivatePortfolioRequest(env,new Request(request,{headers:stranger.request().headers}),key,()=>new Date(at));
   if(program==="MYTIME"&&index===0){
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(),{data:{items:[],nextCursor:null}});
   }else assert.equal(response.status,404);
  }
  for(const request of requests){
   for(const disabled of [undefined,"false"]){
    const response=await executePrivatePortfolioRequest({...closed,PRIVATE_PORTFOLIO_READER_ENABLED:disabled},request,env.AFTERSCHOOL_PIN_BFF_SERVICE_KEY,()=>new Date(at));
    assert.equal(response.status,503);
    assert.equal(response.headers.get("cache-control"),"no-store");
    assert.equal(response.headers.get("x-content-type-options"),"nosniff");
   }
   assert.equal((await executePrivatePortfolioRequest(closed,request,env.AFTERSCHOOL_PIN_BFF_SERVICE_KEY,()=>new Date(at))).status,401);
   assert.equal((await executePrivatePortfolioRequest({...closed,APP_ENV:"production"},request,key,()=>new Date(at))).status,503);
   assert.equal((await executeAfterschoolPrivateAuthRequest(env,request,env.AFTERSCHOOL_PIN_BFF_SERVICE_KEY,()=>new Date(at))).status,404);
  }
  assert.equal(deniedWork,0);
  // Grammar/method rejection also occurs before authentication or private reads.
  for(const request of [new Request(requests[0]!,{method:"POST"}),new Request(requests[0]!.url+"&personId="+x.person,{headers:fixture.request().headers}),make(fixture,"list","limit=11",programSelection),make(fixture,"detail","postId=invalid",programSelection),make(fixture,"media","postId="+x.post+"&attachmentId="+attachmentId+"&editorialVersion=1",programSelection)]){
   assert.ok([400,404].includes((await executePrivatePortfolioRequest(closed,request,key,()=>new Date(at))).status));
  }
  assert.equal(deniedWork,0);
  const rpcList=await rpc(fixture,"list","limit=10",programSelection);
  assert.equal(rpcList.status,200);
  assert.deepEqual(await rpcList.json(),{data:{items:[projection],nextCursor:null}});
  const rpcDetail=await rpc(fixture,"detail","postId="+x.post,programSelection);
  assert.equal(rpcDetail.status,200);
  assert.deepEqual(await rpcDetail.json(),{data:projection});
  const rpcMedia=await rpc(fixture,"media",mediaQuery,programSelection);
  assert.equal(rpcMedia.status,200);
  assert.equal(rpcMedia.headers.get("cache-control"),"no-store");
  assert.equal(rpcMedia.headers.get("content-type"),"image/png");
  assert.deepEqual(await rpcMedia.arrayBuffer(),png);
  const denied=await rpc(fixture,"list","limit=10",programSelection,"wrong");
  assert.equal(denied.status,401);
  assert.equal(denied.headers.get("cache-control"),"no-store");
  assert.equal((await rpc(fixture,"media","postId="+x.post+"&attachmentId="+attachmentId+"&editorialVersion="+(editorialVersion-1),programSelection)).status,404);
  assert.equal((await rpc(fixture,"detail","postId="+x.post,program==="AFTERSCHOOL"?"program=MYTIME":"program=AFTERSCHOOL&studentId="+x.student)).status,404);
  assert.equal((await rpc(fixture,"detail","postId="+createCanonicalId(),programSelection)).status,404);
  for(const request of requests)assert.equal((await executePrivatePortfolioRequest(env,request,key,()=>new Date("2026-11-25T05:00:00.000Z"))).status,401);
  if(program==="AFTERSCHOOL")assert.equal((await rpc(fixture,"list","limit=10","program=AFTERSCHOOL&studentId="+createCanonicalId())).status,404);
  if(program==="AFTERSCHOOL"){
   const guardianPerson=createCanonicalId();
   db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").run(guardianPerson,at,at);
   const guardian=syntheticSession(db,guardianPerson,x.student);
   const relationship=createCanonicalId(),from="2026-11-25T03:59:00.000Z";
   db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'PARENT',0,'ACTIVE',?,?,?,1)").run(relationship,x.student,guardian.parent,from,from,from);
   const guardianList=await rpc(guardian,"list","limit=10",programSelection);
   assert.equal(guardianList.status,200);
   assert.deepEqual(await guardianList.json(),{data:{items:[projection],nextCursor:null}});
   const guardianMedia=await rpc(guardian,"media",mediaQuery,programSelection);
   assert.equal(guardianMedia.status,200);
   assert.deepEqual(await guardianMedia.arrayBuffer(),png);
   db.prepare("DELETE FROM student_center_affiliations WHERE student_profile_id=?").run(x.student);
   assert.deepEqual(await listAfterschoolMemberStudents(d1,parseCanonicalId<"parent_user">(guardian.parent),at),[]);
   for(const f of [guardian,fixture]){
    const subjects=await subjectRead(f);
    assert.equal(subjects.status,200);
    const name=db.prepare("SELECT display_name FROM student_profile_identity_view WHERE id=?").get(x.student)!.display_name;
    assert.deepEqual(await subjects.json(),{data:[{id:x.student,displayName:name}]});
   }
   const historical=await rpc(guardian,"detail","postId="+x.post,programSelection);
   assert.equal(historical.status,200);
   assert.deepEqual(await historical.json(),{data:projection});
   db.prepare("UPDATE guardian_relationships SET effective_until_exclusive=? WHERE id=?").run(at,relationship);
   assert.deepEqual(await (await subjectRead(guardian)).json(),{data:[]});
   for(const [kind,query] of [["list","limit=10"],["detail","postId="+x.post],["media",mediaQuery]] as const)assert.equal((await rpc(guardian,kind,query,programSelection)).status,404);
  }
  fixture.revoke();
  assert.equal((await subjectRead(fixture)).status,401);
  for(const op of [list,detail,media])assert.equal((await read(fixture.request(),target,op)).status,401);
  for(const [kind,query] of [["list","limit=10"],["detail","postId="+x.post],["media",mediaQuery]] as const){
   const revoked=await rpc(fixture,kind,query,programSelection);
   assert.equal(revoked.status,401);
   assert.equal(revoked.headers.get("cache-control"),"no-store");
  }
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
  const scope={programKey:"AFTERSCHOOL" as const,studentId:x.student,personId:x.person};
  const load=()=>Promise.resolve(scope);
  assert.equal(await reader.read(x.post,load),null);
  assert.deepEqual(await reader.listAfterschool(load),{items:[],nextCursor:null});
  change("PUBLISH",v+1,[b,a]);
  assert.deepEqual(await reader.read(x.post,load),{postId:x.post,editorialVersion:v+1,caption:"Reviewed",occurredAt:at,media:[{attachmentId:b,position:1},{attachmentId:a,position:2}]});
  let gets=0,corrupt=false,version="ver";
  const bucket={get:(key:string)=>{
   gets++;if(![a,b].map(id=>"piner/posts/"+id).includes(key))return Promise.resolve(null);
   const data=new Uint8Array(png.slice(0));if(corrupt)data[35]=data[35]!^1;
   return Promise.resolve({size:data.byteLength,httpMetadata:{contentType:"image/png"},etag:"etag",version,
    body:new ReadableStream<Uint8Array>({start(c){c.enqueue(data);c.close();}})});
  }} as unknown as R2Bucket;
  const storage=new R2PostAttachmentStorage(bucket),request={postId:x.post,editorialVersion:v+1,attachmentId:b};
  assert.deepEqual(await reader.readMedia(request,load,storage,"pino-member-media-staging"),{bytes:png,mimeType:"image/png"});
  assert.equal(gets,1);
  assert.equal(await reader.readMedia({...request,editorialVersion:v},load,storage,"pino-member-media-staging"),null);
  assert.equal(await reader.readMedia(request,()=>Promise.resolve({...scope,personId:createCanonicalId()}),storage,"pino-member-media-staging"),null);
  assert.equal(gets,1);
  corrupt=true;await assert.rejects(reader.readMedia(request,load,storage,"pino-member-media-staging"));corrupt=false;
  version="changed";await assert.rejects(reader.readMedia(request,load,storage,"pino-member-media-staging"));version="ver";
  let mediaCalls=0;
  assert.equal(await reader.readMedia(request,()=>Promise.resolve(++mediaCalls===1?scope:null),storage,"pino-member-media-staging"),null);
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
  assert.deepEqual(await reader.listAfterschool(load),{items:[],nextCursor:null});
  assert.equal(await reader.listAfterschool(load,1,{postId:x.post,occurredAt:at,editorialVersion:v+1}),null);
  const hiddenGets=gets;
  assert.equal(await reader.readMedia(request,load,storage,"pino-member-media-staging"),null);
  assert.equal(gets,hiddenGets);
  change("REPUBLISH",v+3,[a]);
  // PAP-2960: keeping the same asset must never revive its previous link.
  assert.equal(await reader.readMedia({...request,attachmentId:a,editorialVersion:v+1},load,storage,"pino-member-media-staging"),null);
  assert.equal(gets,hiddenGets);
  assert.equal(await reader.readMedia(request,load,storage,"pino-member-media-staging"),null);
  assert.equal(await reader.readMedia({...request,editorialVersion:v+3},load,storage,"pino-member-media-staging"),null);
  assert.equal(gets,hiddenGets);
  assert.deepEqual(await reader.readMedia({...request,editorialVersion:v+3,attachmentId:a},load,storage,"pino-member-media-staging"),{bytes:png,mimeType:"image/png"});
  assert.equal((await reader.read(x.post,load))?.editorialVersion,v+3);
  assert.deepEqual((await reader.read(x.post,load))?.media,[{attachmentId:a,position:1}]);
  assert.deepEqual(await reader.listAfterschool(load),{items:[await reader.read(x.post,load)],nextCursor:null});
  await assertAuthenticatedComposition(db,d1,reader,storage,bucket,x,"AFTERSCHOOL",v+3,a);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close();}
});
void test("PAP-2391 actual SQL: MyTime Person reader list detail protected media and Hide",async()=>{
 const expected=await verifyPostImage(png,"image/png"),x=setup(expected,"pino-member-media-staging",true),db=x.db;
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
  assert.deepEqual(await reader.readMedia(request,load,storage,"pino-member-media-staging"),{bytes:png,mimeType:"image/png"});
  assert.equal(await reader.readMedia(request,()=>Promise.resolve(foreign),storage,"pino-member-media-staging"),null);
  assert.equal(gets,1);
  let calls=0;
  assert.equal(await reader.read(x.post,()=>Promise.resolve(++calls===1?scope:null)),null);
  change("HIDE",v+2);
  assert.deepEqual(await reader.listMyTime(load),{items:[],nextCursor:null});
  assert.equal(await reader.read(x.post,load),null);
  assert.equal(await reader.readMedia(request,load,storage,"pino-member-media-staging"),null);
  assert.equal(gets,1);
  change("REPUBLISH",v+3);
  assert.equal((await reader.read(x.post,load))?.editorialVersion,v+3);
  assert.equal(await reader.readMedia(request,load,storage,"pino-member-media-staging"),null);
  assert.deepEqual(await reader.readMedia({...request,editorialVersion:v+3},load,storage,"pino-member-media-staging"),{bytes:png,mimeType:"image/png"});
  await assertAuthenticatedComposition(db,d1,reader,storage,bucket,x,"MYTIME",v+3,a);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close();}
});
