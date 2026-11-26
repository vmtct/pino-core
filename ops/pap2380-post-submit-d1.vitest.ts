/** PAP-2380 local Workers/D1/R2, actual AccessService, unmounted submit command. */
import {applyD1Migrations,env} from "cloudflare:test";
import type {D1Migration} from "@cloudflare/vitest-pool-workers";
import {expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {PostWorkflowAuthority} from "../src/modules/piner-post/application/post-workflow-authority";
import {PostDraftService} from "../src/modules/piner-post/application/post-draft-service";
import {PostAttachmentReservationService} from "../src/modules/piner-post/application/post-attachment-reservation-service";
import {PostAttachmentConfirmationService} from "../src/modules/piner-post/application/post-attachment-confirmation-service";
import {R2PostAttachmentStorage} from "../src/modules/piner-post/infrastructure/r2/r2-post-attachment-storage";
it("canonical D1 upgrade, exact authored order, replay, scoped ACL and real private R2",async()=>{
 const db=env.DB,now="2026-11-25T04:00:00.000Z",base=()=>createRequestContext("development");
 const boot=await ensureFounderBootstrap(db,base(),"pap2380-founder@pino.invalid");
 await ensurePermissionRegistry(db,base());
 const access=new AccessService(db),founder:AccessPrincipal={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail};
 const center=createCanonicalId<"center">(),student=createCanonicalId<"student_profile">(),person=createCanonicalId<"person">();
 await db.batch([
  db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'QA','Asia/Ho_Chi_Minh','active',?,?)").bind(center,"qa-"+center,now,now),
  db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").bind(student,now,now),
  db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(person,now,now),
  db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(student,person,now),
  db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(student,center,student,now,founder.userId)
 ]);
 const userId=createCanonicalId<"access_user">(),email="pap2380-manager@pino.invalid";
 await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,now,now).run();
 const role=await access.createRole(base(),founder,{roleKey:"pap2380-manager",displayName:"Post QA",permissionKeys:["team.bo.access","piner.post.view","piner.post.create","piner.post.edit"]});
 const assignment=await access.assignRole(base(),founder,{userId,roleId:role,scopeType:"CENTER",scopeId:center});
 const principal:AccessPrincipal={userId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+userId,email};
 const ctx=()=>({...base(),actor:{actorType:"user" as const,actorId:userId,subject:principal.externalSubject}});
 let submitAllowed=true; const service=new PostDraftService(db,access,undefined,undefined,{authorizeSubmit:(_ctx,p,scope)=>submitAllowed&&p.userId===userId&&scope.centerId===center?Promise.resolve():Promise.reject(Object.assign(new Error("test submit denied"),{httpStatus:403}))});
 const created=await service.create(ctx(),principal,{centerId:center,studentId:student,caption:"QA ordered",idempotencyKey:"pap2380-create-0001"});
 const post=created.post.id;
 const bucket=env.MEMBER_MEDIA_BUCKET_IDENTITY,r2=env.MEMBER_MEDIA;
 if(!r2||!bucket)throw new Error("Local media binding missing");
 const reserve=new PostAttachmentReservationService(db,service,bucket),confirm=new PostAttachmentConfirmationService(db,service,new R2PostAttachmentStorage(r2),bucket);
 const bytes=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2QAAAAASUVORK5CYII="),v=>v.charCodeAt(0)).buffer;
 const ids:string[]=[];
 for(let i=0;i<2;i++){
  const reserved=await reserve.reserve(ctx(),principal,{centerId:center,postId:post,expectedPostVersion:1+i*2,idempotencyKey:"pap2380-reserve-000"+i,mimeType:"image/png",body:bytes});
  const id=reserved.attachment.id;ids.push(id);
  await confirm.confirm(ctx(),principal,{centerId:center,postId:post,attachmentId:id,expectedPostVersion:2+i*2,expectedAttachmentVersion:1,idempotencyKey:"pap2380-confirm-000"+i,mimeType:"image/png",body:bytes});
  expect((await r2.head("piner/posts/"+id))?.size).toBe(bytes.byteLength);
 }
 const tables=["piner_post_drafts","piner_post_draft_receipts","piner_post_attachments","piner_post_attachment_receipts","media_assets","audit_events"];
 const snapshot=()=>Promise.all(tables.map(async t=>(await db.prepare("SELECT "+(t==="piner_post_drafts"?"id,student_id,center_id,caption,status,publisher,subject_person_id,program_key,version,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id":"*")+" FROM "+t+" ORDER BY 1").all()).results));
 const before=await snapshot(),draft=(env as Cloudflare.Env&{POST_SUBMIT_DRAFT:D1Migration}).POST_SUBMIT_DRAFT;
 await applyD1Migrations(db,[draft]);
 expect(await snapshot()).toEqual(before);
 await applyD1Migrations(db,[(env as Cloudflare.Env&{POST_REVISION_REHEARSAL:D1Migration}).POST_REVISION_REHEARSAL]);
expect(await snapshot()).toEqual(before);
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
 const order=[...ids].reverse(),input={centerId:center,postId:post,expectedVersion:5,attachmentIds:order,idempotencyKey:"pap2380-submit-0001"};
 await expect(service.submit(ctx(),principal,{...input,expectedVersion:4})).rejects.toMatchObject({httpStatus:409});
 await expect(service.submit(ctx(),principal,{...input,attachmentIds:[ids[0]]})).rejects.toMatchObject({httpStatus:409});
 await expect(new PostDraftService(db,access).submit(ctx(),principal,input)).rejects.toMatchObject({httpStatus:403});
 submitAllowed=false;
 await expect(service.submit(ctx(),principal,input)).rejects.toMatchObject({httpStatus:403});
 submitAllowed=true;
 const realAuthority=new PostWorkflowAuthority(db,access);
 const realService=new PostDraftService(db,access,undefined,undefined,realAuthority);
 await expect(realService.submit(ctx(),principal,input)).rejects.toMatchObject({httpStatus:403});
 const submitRole=await access.createRole(base(),founder,{roleKey:"pap2381-submit",displayName:"Submit QA",permissionKeys:["piner.post.submit"]});
 const submitAssignment=await access.assignRole(base(),founder,{userId,roleId:submitRole,scopeType:"CENTER",scopeId:center});
 await realAuthority.authorizeSubmit(ctx(),principal,{centerId:center,postId:post});
 await expect(realAuthority.authorizePost(ctx(),principal,{centerId:center,postId:post})).rejects.toMatchObject({httpStatus:403});
 await expect(realAuthority.authorizeSubmit(ctx(),principal,{centerId:createCanonicalId(),postId:post})).rejects.toMatchObject({httpStatus:403});
 await access.removeRoleAssignment(base(),founder,submitAssignment);
 await expect(realService.submit(ctx(),principal,input)).rejects.toMatchObject({httpStatus:403});
 const result=await service.submit(ctx(),principal,input);
 expect(result).toMatchObject({post:{id:post,status:"PENDING_APPROVAL",version:6},committedVersion:6,replayed:false});
 expect(await service.submit(ctx(),principal,input)).toMatchObject({committedVersion:6,replayed:true});
 expect(await service.submissionState(ctx(),principal,center,post)).toMatchObject({version:6,status:"PENDING_APPROVAL",submittedAttachmentIds:order});
 expect((await db.prepare("SELECT attachment_id FROM piner_post_submission_media WHERE post_id=? ORDER BY position").bind(post).all()).results.map(r=>r.attachment_id)).toEqual(order);
 expect(await db.prepare("SELECT submitted_by_user_id,submitted_version FROM piner_post_submissions WHERE post_id=?").bind(post).first()).toEqual({submitted_by_user_id:userId,submitted_version:6});
 expect(await db.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='piner.post.submitted'").bind(post).first()).toEqual({n:1});
 expect(await db.prepare("SELECT count(*) n FROM piner_post_draft_receipts WHERE post_id=? AND action='SUBMIT'").bind(post).first()).toEqual({n:1});
 await expect(service.edit(ctx(),principal,{centerId:center,postId:post,expectedVersion:6,caption:"locked",idempotencyKey:"pap2380-edit-0001"})).rejects.toMatchObject({httpStatus:409});
 await expect(reserve.reserve(ctx(),principal,{centerId:center,postId:post,expectedPostVersion:6,idempotencyKey:"pap2380-reserve-new",mimeType:"image/png",body:bytes})).rejects.toMatchObject({httpStatus:409});
 submitAllowed=false;
 await expect(service.submit(ctx(),principal,input)).rejects.toMatchObject({httpStatus:403});
 submitAllowed=true;
 await access.removeRoleAssignment(base(),founder,assignment);
 await expect(service.submit(ctx(),principal,input)).rejects.toMatchObject({httpStatus:403});
},120000);
