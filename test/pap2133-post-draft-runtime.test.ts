/** PAP-2133 / PNR-APP-HUB. Actual local Workers+D1 migration, AccessService, and mounted BO dispatch. No staging identities or grants. */
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {dispatchBoPostDraft} from "../src/transport/bo/piner-post-draft-transport";
import {executeBoAccessAsPrincipal,type BoAccessRequest} from "../src/transport/bo/bo-transport";
import {MediaAssetService} from "../src/modules/media/application/media-asset-service";
import {SyllabusWorksheetMediaService} from "../src/modules/media/application/syllabus-worksheet-media-service";
import {ProtectedMemberMediaUsabilityService} from "../src/modules/media/application/protected-member-media-usability-service";
import {R2ProtectedMemberMediaStorage} from "../src/modules/media/infrastructure/r2/r2-protected-member-media-storage";
import {PostAttachmentCleanupService} from "../src/modules/piner-post/application/post-attachment-cleanup-service";
import {R2PostAttachmentStorage} from "../src/modules/piner-post/infrastructure/r2/r2-post-attachment-storage";
import {verifyPostImage} from "../src/modules/piner-post/application/post-image-integrity";
const db=env.DB,ctx=()=>createRequestContext("development"),at="2026-08-23T00:00:00.000Z";
let access:AccessService,founder:AccessPrincipal,a:CanonicalId<"center">,b:CanonicalId<"center">,s:CanonicalId<"student_profile">,t:CanonicalId<"student_profile">;
const actions=["piner.post.view","piner.post.create","piner.post.edit"];
const base="learning/piner-posts";
async function center(name:string){const id=createCanonicalId<"center">();await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,name+"-"+id.slice(-6),name,at,at).run();return id;}
async function student(centerId:CanonicalId<"center">){
 const id=createCanonicalId<"student_profile">(),personId=createCanonicalId<"person">();
 await db.batch([
  db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").bind(id,at,at),
  db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(personId,at,at),
  db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(id,personId,at),
  db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(id,centerId,id,at,founder.userId)
 ]);
 return id;
}
async function actor(prefix:string,permissions:string[],scopeId:CanonicalId<"center">|null){const uid=createCanonicalId<"access_user">(),email=prefix+"-"+uid.slice(-8)+"@pino.invalid";await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(uid,at,at).run();const role=await access.createRole(ctx(),founder,{roleKey:prefix+"-"+uid.slice(-8),displayName:prefix,permissionKeys:["team.bo.access",...permissions]});const assignmentId=await access.assignRole(ctx(),founder,{userId:uid,roleId:role,scopeType:scopeId?"CENTER":"GLOBAL",scopeId});const principal:AccessPrincipal={userId:uid,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+uid,email};return {principal,assignmentId};}
const call=(principal:AccessPrincipal,request:BoAccessRequest)=>executeBoAccessAsPrincipal(env,request,principal);
const path=(centerId:string,id?:string)=>base+(id?"/"+id:"")+"?centerId="+centerId;
const create=(principal:AccessPrincipal,centerId:string,studentId:string,key:string,caption="")=>call(principal,{method:"POST",path:path(centerId),body:{studentId,caption},idempotencyKey:key});
beforeAll(async()=>{const boot=await ensureFounderBootstrap(db,ctx(),"post-draft-founder@pino.invalid");await ensurePermissionRegistry(db,ctx());access=new AccessService(db);founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail};a=await center("post-draft-a");b=await center("post-draft-b");s=await student(a);t=await student(b);});
describe("PAP-2133 mounted private Draft",()=>{
 it("Center Manager create/replay/edit/readback plus actual Founder and audit",async()=>{const m=await actor("post-manager",actions,a);const first=await create(m.principal,a,s,"post-draft-create-0001");expect(first.status).toBe(201);const data=(first.body as {data:{post:{id:string;version:number};committedVersion:number}}).data;const id=data.post.id;expect(data).toMatchObject({post:{studentId:s,centerId:a,publisher:"PINO Afterschool",status:"DRAFT",caption:"",version:1},committedVersion:1,replayed:false});expect((await create(m.principal,a,s,"post-draft-create-0001")).body).toMatchObject({data:{post:{id},replayed:true}});const patch=await call(m.principal,{method:"PATCH",path:path(a,id),body:{caption:" QA caption ",expectedVersion:1},idempotencyKey:"post-draft-edit-00001"});expect(patch).toMatchObject({status:200,body:{data:{post:{id,caption:"QA caption",version:2},committedVersion:2}}});expect(await call(founder,{method:"GET",path:path(a,id)})).toMatchObject({status:200,body:{data:{id,version:2}}});expect((await call(m.principal,{method:"GET",path:path(a)})).body).toMatchObject({data:{posts:[{id}],nextBeforeId:null}});expect((await call(m.principal,{method:"PATCH",path:path(a,id),body:{caption:"stale",expectedVersion:1},idempotencyKey:"post-draft-edit-00002"})).status).toBe(409);const audits=await db.prepare("SELECT actor_id,action FROM audit_events WHERE subject_type='piner_post_draft' AND subject_id=? ORDER BY action").bind(id).all<{actor_id:string;action:string}>();expect(audits.results).toEqual([{actor_id:m.principal.userId,action:"piner.post.caption_updated"},{actor_id:m.principal.userId,action:"piner.post.draft_created"}]);await access.removeRoleAssignment(ctx(),founder,m.assignmentId);expect((await call(m.principal,{method:"GET",path:path(a,id)})).status).toBe(403);});
 it("deny foreign Center, no write, non-Founder GLOBAL, unknown keys and forged publisher",async()=>{const m=await actor("post-manager-neg",actions,a),reader=await actor("post-reader",["piner.post.view"],a),entry=await actor("post-entry",[],a),global=await actor("post-global",actions,null);expect((await create(m.principal,b,t,"foreign-command-00001")).status).toBe(403);expect((await create(m.principal,a,t,"foreign-command-00002")).status).toBe(404);expect((await create(reader.principal,a,s,"reader-command-000001")).status).toBe(403);expect((await call(entry.principal,{method:"GET",path:path(a)})).status).toBe(403);expect((await call(global.principal,{method:"GET",path:path(a)})).status).toBe(403);expect((await call(m.principal,{method:"POST",path:path(a),body:{studentId:s,publisher:"forged"},idempotencyKey:"forged-command-000001"})).status).toBe(400);expect((await call(m.principal,{method:"POST",path:base+"/publish?centerId="+a,body:{},idempotencyKey:"publish-command-00001"})).status).toBe(405);expect((await call(m.principal,{method:"GET",path:base+"/../piner-posts?centerId="+a})).status).toBe(405);expect((await call(m.principal,{method:"GET",path:path(a)+"&centerId="+b})).status).toBe(400);});
});

describe("PAP-2173 mounted private Post attachment lifecycle",()=>{
 it("real local D1 and R2 reserve, confirm, private preview, revoke with scoped actors and replay",async()=>{
  const r2=env.MEMBER_MEDIA,bucketIdentity=env.MEMBER_MEDIA_BUCKET_IDENTITY;
  if(!r2||!bucketIdentity)throw new Error("Local Post media test bindings missing");
  const manager=await actor("post-media-manager",actions,a),reader=await actor("post-media-reader",["piner.post.view"],a),foreign=await actor("post-media-foreign",actions,b);
  const first=await create(manager.principal,a,s,"media-draft-create-0001");expect(first.status).toBe(201);
  const post=(first.body as {data:{post:{id:string}}}).data.post.id,root=base+"/"+post+"/attachments",query="?centerId="+a;
  const encoded="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2QAAAAASUVORK5CYII=";
  const bytes=Uint8Array.from(atob(encoded),v=>v.charCodeAt(0)).buffer;
  const reserved={method:"POST",path:root+query,body:{expectedPostVersion:1,mimeType:"image/png",bytes},idempotencyKey:"media-reserve-0000001"};
  expect((await call(reader.principal,reserved)).status).toBe(403);
  expect((await call(foreign.principal,reserved)).status).toBe(403);
  const reserve=await call(manager.principal,reserved);expect(reserve.status).toBe(201);
  const id=(reserve.body as {data:{attachment:{id:string}}}).data.attachment.id;
  expect(await r2.head("piner/posts/"+id)).toBeNull();
  expect(await call(manager.principal,reserved)).toMatchObject({status:200,body:{data:{attachment:{id,state:"RESERVED"},replayed:true}}});
  const confirm={method:"POST",path:root+"/"+id+"/confirm"+query,body:{expectedPostVersion:2,expectedAttachmentVersion:1,mimeType:"image/png",bytes},idempotencyKey:"media-confirm-0000001"};
  expect(await call(manager.principal,confirm)).toMatchObject({status:200,body:{data:{attachment:{id,state:"READY",version:2},committedPostVersion:3,replayed:false}}});
  expect(await call(manager.principal,confirm)).toMatchObject({status:200,body:{data:{replayed:true}}});
  const object=await r2.head("piner/posts/"+id);expect(object?.size).toBe(bytes.byteLength);
  const preview={method:"GET",path:root+"/"+id+"/preview"+query};
  expect(await call(reader.principal,preview)).toMatchObject({status:200,body:{data:{mimeType:"image/png",byteSize:bytes.byteLength,bytesBase64:encoded}}});
  expect((await call(foreign.principal,preview)).status).toBe(403);
  expect(await call(founder,{method:"GET",path:root+query})).toMatchObject({status:200,body:{data:{mediaCount:1,attachments:[{id,state:"READY"}]}}});
  expect(await call(manager.principal,{method:"GET",path:path(a,post)})).toMatchObject({status:200,body:{data:{mediaCount:1,version:3}}});
  const assetRow=await db.prepare("SELECT media_asset_id FROM piner_post_attachments WHERE id=?").bind(id).first<{media_asset_id:string}>();expect(assetRow?.media_asset_id).toBeTruthy();
  const asset=assetRow!.media_asset_id as CanonicalId<"media_asset">;
  const generic=new MediaAssetService(db),storage=new R2ProtectedMemberMediaStorage(r2),bucket=bucketIdentity;
  expect(await generic.get(asset)).toBeNull();
  const syllabus=new SyllabusWorksheetMediaService(db,null,storage,bucket);
  expect((await syllabus.listSelectable()).some(v=>v.mediaAssetId===asset)).toBe(false);
  await expect(syllabus.preview(asset)).rejects.toMatchObject({httpStatus:400});
  await expect(new ProtectedMemberMediaUsabilityService(generic,storage,bucket).requireUsable(asset)).rejects.toMatchObject({httpStatus:404});
  const revoke={method:"POST",path:root+"/"+id+"/revoke"+query,body:{expectedPostVersion:3,expectedAttachmentVersion:2},idempotencyKey:"media-revoke-00000001"};
  expect((await call(reader.principal,revoke)).status).toBe(403);
  expect(await call(manager.principal,revoke)).toMatchObject({status:200,body:{data:{attachment:{id,state:"REVOKED"},committedPostVersion:4}}});
  expect((await call(reader.principal,preview)).status).toBe(404);
  expect(await call(founder,{method:"GET",path:root+query})).toMatchObject({status:200,body:{data:{mediaCount:0,attachments:[]}}});
  expect(await db.prepare("SELECT status FROM media_assets WHERE id=?").bind(asset).first()).toMatchObject({status:"archived"});
  expect((await db.prepare("SELECT count(*) n FROM piner_post_attachment_receipts WHERE post_id=?").bind(post).first<{n:number}>())?.n).toBe(3);
  expect((await db.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=? AND subject_type='piner_post_attachment'").bind(id).first<{n:number}>())?.n).toBe(3);
  await access.removeRoleAssignment(ctx(),founder,manager.assignmentId);await access.removeRoleAssignment(ctx(),founder,reader.assignmentId);await access.removeRoleAssignment(ctx(),founder,foreign.assignmentId);
  expect((await call(manager.principal,{method:"GET",path:root+query})).status).toBe(403);
 },30000);
});

describe("PAP-2173 internal cleanup on local D1/R2",()=>{
 it("expires reservation, purges only terminal abandoned object after grace and repeats late-write sweep",async()=>{
  const r2=env.MEMBER_MEDIA,bucket=env.MEMBER_MEDIA_BUCKET_IDENTITY;if(!r2||!bucket)throw new Error("Missing local cleanup bindings");
  const manager=await actor("post-cleanup-manager",actions,a),first=await create(manager.principal,a,s,"cleanup-draft-create-001");
  expect(first.status).toBe(201);const post=(first.body as {data:{post:{id:string}}}).data.post.id,root=base+"/"+post+"/attachments?centerId="+a;
  const bytes=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2QAAAAASUVORK5CYII="),v=>v.charCodeAt(0)).buffer;
  const reserve=await call(manager.principal,{method:"POST",path:root,body:{expectedPostVersion:1,mimeType:"image/png",bytes},idempotencyKey:"cleanup-reserve-0001"});
  expect(reserve.status).toBe(201);const item=(reserve.body as {data:{attachment:{id:string;expiresAt:string}}}).data.attachment;
  const storage=new R2PostAttachmentStorage(r2);
  await storage.putReserved(item.id,await verifyPostImage(bytes,"image/png"),bytes);
  let time=new Date(item.expiresAt);
  const cleanup=new PostAttachmentCleanupService(db,storage,bucket,()=>time);
  const system=createRequestContext("development");
  expect(await cleanup.expire(system,item.id)).toBe(true);
  expect(await cleanup.purgeAbandoned(system,item.id)).toBe(false);
  time=new Date(time.getTime()+86400000);
  expect(await cleanup.purgeAbandoned(system,item.id)).toBe(true);
  expect(await r2.head("piner/posts/"+item.id)).toBeNull();
  expect(await cleanup.purgeAbandoned(system,item.id)).toBe(false);
  await storage.putReserved(item.id,await verifyPostImage(bytes,"image/png"),bytes);
  expect(await cleanup.purgeAbandoned(system,item.id)).toBe(true);
  expect(await r2.head("piner/posts/"+item.id)).toBeNull();
  expect(await db.prepare("SELECT state FROM piner_post_attachments WHERE id=?").bind(item.id).first()).toMatchObject({state:"REVOKED"});
  await access.removeRoleAssignment(ctx(),founder,manager.assignmentId);
 },30000);
});

describe("PAP-2390 MyTime submit-only immutable readback",()=>{
 it("uses canonical Guest Person and Center, exact ordered attachments, no compose grant",async()=>{
  const person=createCanonicalId<"person">(),guest=createCanonicalId(),audit=createCanonicalId();
  await db.batch([
   db.prepare("INSERT INTO persons(id,full_name,gender,mobile,created_at,updated_at,version) VALUES(?,'QA MyTime Guest','FEMALE','+84900000091',?,?,1)").bind(person,at,at),
   db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(?,?,?,'user',?,'identity.person_created','person',?,'succeeded','development','{}',1)").bind(audit,at,createCanonicalId(),founder.userId,person),
   db.prepare("INSERT INTO mytime_guest_profiles(id,person_id,center_id,category,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,'ADULT',?,?,?,?,?)").bind(guest,person,a,at,founder.userId,at,founder.userId,audit)
  ]);
  const writer=await actor("mytime-post-writer",actions,a),submitter=await actor("mytime-post-submit",["piner.post.view","piner.post.submit"],a);
  const created=await call(writer.principal,{method:"POST",path:base+"?centerId="+a,body:{programKey:"MYTIME",personId:person,caption:"QA MyTime"},idempotencyKey:"mytime-workflow-create-1"});
  expect(created.status).toBe(201);
  const post=(created.body as {data:{post:{id:string}}}).data.post.id,root=base+"/"+post,q="?centerId="+a;
  const bytes=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2QAAAAASUVORK5CYII="),v=>v.charCodeAt(0)).buffer;
  const attachments:string[]=[];
  for(let i=0;i<2;i++){
   const reserve=await call(writer.principal,{method:"POST",path:root+"/attachments"+q,body:{expectedPostVersion:1+i*2,mimeType:"image/png",bytes},idempotencyKey:"mytime-workflow-reserve-"+i});
   expect(reserve.status).toBe(201);
   const id=(reserve.body as {data:{attachment:{id:string}}}).data.attachment.id;attachments.push(id);
   expect((await call(writer.principal,{method:"POST",path:root+"/attachments/"+id+"/confirm"+q,body:{expectedPostVersion:2+i*2,expectedAttachmentVersion:1,mimeType:"image/png",bytes},idempotencyKey:"mytime-workflow-confirm-"+i})).status).toBe(200);
  }
  const order=[...attachments].reverse(),state={method:"GET",path:root+"/submission-state"+q};
  expect(await call(submitter.principal,{method:"POST",path:root+"/submit"+q,body:{expectedVersion:5,attachmentIds:order},idempotencyKey:"mytime-workflow-submit-1"})).toMatchObject({status:200,body:{data:{post:{programKey:"MYTIME",personId:person,studentId:null,status:"PENDING_APPROVAL",version:6}}}});
  const read=await call(submitter.principal,state);expect(read.status).toBe(200);
  expect(read.body).toEqual({data:{postId:post,centerId:a,version:6,status:"PENDING_APPROVAL",submittedAttachmentIds:order}});
  expect((await call(submitter.principal,{method:"GET",path:root+"/workflow-state"+q})).status).toBe(403);
  expect((await call(submitter.principal,{...state,path:root+"/submission-state?centerId="+b})).status).toBe(403);
  await access.removeRoleAssignment(ctx(),founder,submitter.assignmentId);
  expect((await call(submitter.principal,state)).status).toBe(403);
 },60000);
});
describe("PAP-2380 mounted BO workflow",()=>{
 it("requires separate action and source permissions, validates shape and locks submitted media",async()=>{
  const writer=await actor("workflow-writer",actions,a),submitter=await actor("workflow-submit",[...actions,"piner.post.submit"],a),composer=await actor("workflow-compose",[...actions,"piner.post.diary.compose"],a);
  const first=await create(writer.principal,a,s,"workflow-create-0001","QA workflow");
  expect(first.status).toBe(201);
  const post=(first.body as {data:{post:{id:string}}}).data.post.id,root=base+"/"+post,query="?centerId="+a;
  const bytes=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2QAAAAASUVORK5CYII="),v=>v.charCodeAt(0)).buffer;
  const reserve=await call(writer.principal,{method:"POST",path:root+"/attachments"+query,body:{expectedPostVersion:1,mimeType:"image/png",bytes},idempotencyKey:"workflow-reserve-0001"});
  expect(reserve.status).toBe(201);
  const id=(reserve.body as {data:{attachment:{id:string}}}).data.attachment.id;
  expect((await call(writer.principal,{method:"POST",path:root+"/attachments/"+id+"/confirm"+query,body:{expectedPostVersion:2,expectedAttachmentVersion:1,mimeType:"image/png",bytes},idempotencyKey:"workflow-confirm-0001"})).status).toBe(200);
  const command={method:"POST",path:root+"/submit"+query,body:{expectedVersion:3,attachmentIds:[id]},idempotencyKey:"workflow-submit-0001"};
  const state={method:"GET",path:root+"/submission-state"+query};
  expect(await call(submitter.principal,state)).toMatchObject({status:200,body:{data:{postId:post,centerId:a,version:3,status:"DRAFT",submittedAttachmentIds:null}}});
  expect((await call(writer.principal,state)).status).toBe(403);
  expect((await call(composer.principal,state)).status).toBe(403);
  expect((await call(submitter.principal,{...state,path:root+"/submission-state?centerId="+b})).status).toBe(403);
  expect((await call(submitter.principal,{...state,method:"POST"})).status).toBe(405);
  expect((await call(writer.principal,command)).status).toBe(403);
  expect((await call(composer.principal,command)).status).toBe(403);
  expect((await call(submitter.principal,{...command,method:"GET"})).status).toBe(405);
  expect((await call(submitter.principal,{...command,body:{...command.body,centerId:a}})).status).toBe(400);
  expect((await call(submitter.principal,{...command,body:{...command.body,attachmentIds:[id,id]}})).status).toBe(400);
  expect((await call(submitter.principal,{...command,path:root+"/submit?centerId="+b})).status).toBe(403);
  expect(await call(submitter.principal,command)).toMatchObject({status:200,body:{data:{post:{status:"PENDING_APPROVAL",version:4},committedVersion:4,replayed:false}}});
  expect(await call(submitter.principal,command)).toMatchObject({status:200,body:{data:{replayed:true}}});
  expect(await call(submitter.principal,state)).toEqual(expect.objectContaining({status:200,body:{data:{postId:post,centerId:a,version:4,status:"PENDING_APPROVAL",submittedAttachmentIds:[id]}}}));
  expect((await call(writer.principal,{method:"PATCH",path:root+query,body:{caption:"blocked",expectedVersion:4},idempotencyKey:"workflow-edit-0001"})).status).toBe(409);
  await access.removeRoleAssignment(ctx(),founder,submitter.assignmentId);
  expect((await call(submitter.principal,state)).status).toBe(403);
  expect((await call(submitter.principal,command)).status).toBe(403);
  const selection={method:"POST",path:root+"/diary-selection"+query,body:{expectedVersion:4,diaryIds:[]},idempotencyKey:"workflow-select-0001"};
  expect((await call(writer.principal,selection)).status).toBe(403);
  expect((await call(composer.principal,selection)).status).toBe(409);
  expect((await call(composer.principal,{...selection,body:{expectedVersion:4,diaryIds:["invalid"]}})).status).toBe(400);
  await access.removeRoleAssignment(ctx(),founder,composer.assignmentId);
  expect((await call(composer.principal,selection)).status).toBe(403);
  expect((await db.prepare("SELECT count(*) n FROM piner_post_submissions WHERE post_id=?").bind(post).first<{n:number}>())?.n).toBe(1);
 },60000);

 it("mounts scoped Diary selection and verified source provenance, rejects production context",async()=>{
  const r2=env.MEMBER_MEDIA,bucket=env.MEMBER_MEDIA_BUCKET_IDENTITY;
  if(!r2||!bucket)throw Error("Missing test media bindings");
  const composer=await actor("workflow-source",[...actions,"piner.post.diary.compose","session.roster.view"],a),noSource=await actor("workflow-no-source",[...actions,"piner.post.diary.compose"],a);
  const first=await create(composer.principal,a,s,"workflow-source-create-1","Diary");
  expect(first.status).toBe(201);
  const post=(first.body as {data:{post:{id:string}}}).data.post.id,root=base+"/"+post,query="?centerId="+a;
  const diary=createCanonicalId(),evidence=createCanonicalId(),pathId=createCanonicalId<"path_program">(),key="learning/path-diaries/"+diary+"/"+evidence;
  const bytes=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2QAAAAASUVORK5CYII="),v=>v.charCodeAt(0));
  const checksum=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");
  await db.prepare("INSERT INTO learning_path_diaries(id,center_id,student_id,teaching_context_key,path_key,registered_at,registered_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(diary,a,s,"workflow-source",pathId,at,founder.userId,at,at).run();
  const object=await r2.put(key,bytes,{httpMetadata:{contentType:"image/png"},customMetadata:{source:"PAP-724/DIARY-V1",diaryId:diary,centerId:a,contentSha256:checksum}});
  if(!object)throw Error("Missing source");
  await db.prepare("INSERT INTO learning_path_diary_private_evidence(id,diary_id,center_id,object_key,bucket_identity,mime_type,byte_size,object_etag,object_version,checksum_sha256,confirmed_at,confirmed_by_user_id,created_at) VALUES(?,?,?,?,?,'image/png',?,?,?,?,?,?,?)").bind(evidence,diary,a,key,bucket,bytes.byteLength,object.etag,object.version,checksum,at,founder.userId,at).run();
  const select={method:"POST",path:root+"/diary-selection"+query,body:{expectedVersion:1,diaryIds:[diary]},idempotencyKey:"workflow-source-select-1"};
  const discovery={method:"GET",path:root+"/diaries"+query},state={method:"GET",path:root+"/workflow-state"+query};
  const photos={method:"GET",path:root+"/diaries/"+diary+"/photos"+query};
  const photo={method:"GET",path:root+"/diaries/"+diary+"/photos/"+evidence+query};
  const discovered=await call(composer.principal,discovery);
  expect(discovered.status).toBe(200);
  const rows=(discovered.body as {data:{diaries:{diaryId:string;claimState:string}[]}}).data.diaries;
  expect(rows.find(row=>row.diaryId===diary)).toMatchObject({diaryId:diary,claimState:"AVAILABLE"});
  expect(await call(composer.principal,photos)).toMatchObject({status:200,body:{data:{photos:[{id:evidence}]}}});
  expect(await call(composer.principal,photo)).toMatchObject({status:200,body:{data:{id:evidence,base64:btoa(String.fromCharCode(...bytes))}}});
  expect((await call(noSource.principal,photo)).status).toBe(403);
  expect((await call(composer.principal,{...photo,path:root+"/diaries/"+diary+"/photos/"+evidence+"?centerId="+b})).status).toBe(403);
  expect((await call(composer.principal,{...state,method:"POST"})).status).toBe(405);
  expect((await call(noSource.principal,select)).status).toBe(403);
  const production={...createRequestContext("production"),actor:{actorType:"user" as const,actorId:composer.principal.userId,subject:composer.principal.externalSubject}};
  await expect(dispatchBoPostDraft(env,production,access,composer.principal,select)).rejects.toMatchObject({httpStatus:405});
  await expect(dispatchBoPostDraft(env,production,access,composer.principal,photo)).rejects.toMatchObject({httpStatus:403});
  expect(await call(composer.principal,select)).toMatchObject({status:200,body:{data:{committedVersion:2,replayed:false}}});
  const reserve=await call(composer.principal,{method:"POST",path:root+"/attachments"+query,body:{expectedPostVersion:2,mimeType:"image/png",bytes:bytes.buffer},idempotencyKey:"workflow-source-reserve-1"});
  expect(reserve.status).toBe(201);
  const id=(reserve.body as {data:{attachment:{id:string}}}).data.attachment.id;
  expect((await call(composer.principal,{method:"POST",path:root+"/attachments/"+id+"/confirm"+query,body:{expectedPostVersion:3,expectedAttachmentVersion:1,mimeType:"image/png",bytes:bytes.buffer},idempotencyKey:"workflow-source-confirm-1"})).status).toBe(200);
  const link={method:"POST",path:root+"/attachments/"+id+"/diary-provenance"+query,body:{expectedVersion:4,expectedAttachmentVersion:2,diaryId:diary,evidenceId:evidence,transform:"RAW"},idempotencyKey:"workflow-source-link-1"};
  expect((await call(noSource.principal,link)).status).toBe(403);
  expect(await call(composer.principal,link)).toMatchObject({status:200,body:{data:{attachmentId:id,committedVersion:5,replayed:false}}});
  expect(await call(composer.principal,link)).toMatchObject({status:200,body:{data:{replayed:true}}});
  expect(await call(composer.principal,state)).toMatchObject({status:200,body:{data:{version:5,diaryIds:[diary],provenance:[{attachmentId:id,diaryId:diary,evidenceId:evidence,transform:"RAW"}]}}});
  expect((await call(noSource.principal,state)).status).toBe(403);
  expect((await r2.head(key))?.version).toBe(object.version);
  await access.removeRoleAssignment(ctx(),founder,composer.assignmentId);
  expect((await call(composer.principal,link)).status).toBe(403);
  expect((await call(composer.principal,state)).status).toBe(403);
  expect((await call(composer.principal,photo)).status).toBe(403);
 },60000);

});
