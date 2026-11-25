/** PAP-2382 actual local canonical D1 + private R2, explicit test-only action authority. */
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
import {PostDiaryProvenanceService} from "../src/modules/piner-post/application/post-diary-provenance-service";
import {PostDiarySelectionService} from "../src/modules/piner-post/application/post-diary-selection-service";
import {PathDiaryPrivateEvidenceReader} from "../src/modules/learning-mission/application/path-diary-private-evidence-reader";
import {PostAttachmentReservationService} from "../src/modules/piner-post/application/post-attachment-reservation-service";
import {PostAttachmentConfirmationService} from "../src/modules/piner-post/application/post-attachment-confirmation-service";
import {R2PostAttachmentStorage} from "../src/modules/piner-post/infrastructure/r2/r2-post-attachment-storage";
it("PAP-2382 D1 selection and verified canonical source bytes, private Post attachment provenance",async()=>{
 const db=env.DB,r2=env.MEMBER_MEDIA,bucket=env.MEMBER_MEDIA_BUCKET_IDENTITY,at="2026-11-25T04:00:00.000Z",base=()=>createRequestContext("development");
 if(!r2||!bucket)throw Error("missing local media binding");
 const boot=await ensureFounderBootstrap(db,base(),"pap2382-founder@pino.invalid");
 await ensurePermissionRegistry(db,base());
 const access=new AccessService(db),founder:AccessPrincipal={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail};
 const center=createCanonicalId<"center">(),student=createCanonicalId<"student_profile">(),person=createCanonicalId<"person">(),path=createCanonicalId<"path_program">();
 await db.batch([
 db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'QA','Asia/Ho_Chi_Minh','active',?,?)").bind(center,"qa-"+center,at,at),
 db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").bind(student,at,at),
 db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(person,at,at),
 db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(student,person,at),
 db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(student,center,student,at,founder.userId)
 ]);
 const ctx=()=>({...base(),actor:{actorType:"user" as const,actorId:founder.userId,subject:founder.externalSubject}});
 const service=new PostDraftService(db,access,undefined,undefined,{authorizeSubmit:(_ctx,p,scope)=>p.userId===founder.userId&&scope.centerId===center?Promise.resolve():Promise.reject(Object.assign(new Error("test submit denied"),{httpStatus:403}))});
 const post=(await service.create(ctx(),founder,{centerId:center,studentId:student,caption:"Diary QA",idempotencyKey:"pap2382-create-0001"})).post.id;
 const other=(await service.create(ctx(),founder,{centerId:center,studentId:student,caption:"Other",idempotencyKey:"pap2382-create-0002"})).post.id;
 const drafts=(env as Cloudflare.Env&{POST_SUBMIT_DRAFT:D1Migration;POST_DIARY_DRAFT:D1Migration});
 await applyD1Migrations(db,[drafts.POST_SUBMIT_DRAFT,drafts.POST_DIARY_DRAFT]);
 const bytes=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2QAAAAASUVORK5CYII="),c=>c.charCodeAt(0));
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");
 const diary=createCanonicalId(),evidence=createCanonicalId(),key="learning/path-diaries/"+diary+"/"+evidence;
 await db.prepare("INSERT INTO learning_path_diaries(id,center_id,student_id,teaching_context_key,path_key,registered_at,registered_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(diary,center,student,"qa-diary",path,at,founder.userId,at,at).run();
 const object=await r2.put(key,bytes,{httpMetadata:{contentType:"image/png"},customMetadata:{source:"PAP-724/DIARY-V1",diaryId:diary,centerId:center,contentSha256:digest}});
 if(!object)throw Error("source fixture failed");
 await db.prepare("INSERT INTO learning_path_diary_private_evidence(id,diary_id,center_id,object_key,bucket_identity,mime_type,byte_size,object_etag,object_version,checksum_sha256,confirmed_at,confirmed_by_user_id,created_at) VALUES(?,?,?,?,?,'image/png',?,?,?,?,?,?,?)").bind(evidence,diary,center,key,bucket,bytes.byteLength,object.etag,object.version,digest,at,founder.userId,at).run();
 const managerId=createCanonicalId<"access_user">();
 await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(managerId,at,at).run();
 const manager:AccessPrincipal={userId:managerId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+managerId,email:"pap2382-manager@pino.invalid"};
 const managerCtx=()=>({...base(),actor:{actorType:"user" as const,actorId:managerId,subject:manager.externalSubject}});
 const composeRole=await access.createRole(base(),founder,{roleKey:"pap2382-compose",displayName:"Compose QA",permissionKeys:["team.bo.access","piner.post.view","piner.post.diary.compose"]});
 const composeAssignment=await access.assignRole(base(),founder,{userId:managerId,roleId:composeRole,scopeType:"CENTER",scopeId:center});
 const realAuthority=new PostWorkflowAuthority(db,access),realSelection=new PostDiarySelectionService(db,realAuthority);
 const realInput={centerId:center,postId:other,expectedVersion:1,diaryIds:[diary],idempotencyKey:"pap2382-real-select-0001"};
 await expect(realSelection.save(managerCtx(),manager,realInput)).rejects.toMatchObject({httpStatus:403});
 const sourceRole=await access.createRole(base(),founder,{roleKey:"pap2382-source",displayName:"Diary source QA",permissionKeys:["session.roster.view"]});
 const sourceAssignment=await access.assignRole(base(),founder,{userId:managerId,roleId:sourceRole,scopeType:"CENTER",scopeId:center});
 expect(await realSelection.save(managerCtx(),manager,realInput)).toMatchObject({committedVersion:2,replayed:false});
 expect(await realSelection.save(managerCtx(),manager,realInput)).toMatchObject({committedVersion:2,replayed:true});
 await expect(realAuthority.authorizeSubmit(managerCtx(),manager,{centerId:center,postId:other})).rejects.toMatchObject({httpStatus:403});
 await access.removeRoleAssignment(base(),founder,sourceAssignment);
 await expect(realSelection.save(managerCtx(),manager,realInput)).rejects.toMatchObject({httpStatus:403});
 await access.assignRole(base(),founder,{userId:managerId,roleId:sourceRole,scopeType:"CENTER",scopeId:center});
 expect(await realSelection.save(managerCtx(),manager,{...realInput,expectedVersion:2,diaryIds:[],idempotencyKey:"pap2382-real-release-0001"})).toMatchObject({committedVersion:3});
 await access.removeRoleAssignment(base(),founder,composeAssignment);
 await expect(realSelection.save(managerCtx(),manager,realInput)).rejects.toMatchObject({httpStatus:403});

 let allow=true;
 const verifyScope=(scope:{centerId:string;studentId:string})=>allow&&scope.centerId===center&&scope.studentId===student?Promise.resolve():Promise.reject(new Error("source denied"));
 const reader=new PathDiaryPrivateEvidenceReader(db,{authorize:(_ctx,verb,scope)=>verb==="READ"?verifyScope(scope):Promise.reject(new Error("read only")),countConfirmedEvidence:()=>Promise.resolve(0),resolveMission:()=>Promise.reject(new Error("read only"))},r2,bucket);
 const selection=new PostDiarySelectionService(db,{authorizePost:(_ctx,p,s)=>p.userId===founder.userId&&s.centerId===center?Promise.resolve():Promise.reject(new Error("test action denied")),authorizeDiary:(_ctx,_p,s)=>verifyScope(s)});
 const input={centerId:center,postId:post,expectedVersion:1,diaryIds:[diary],idempotencyKey:"pap2382-select-0001"};
 expect(await selection.save(ctx(),founder,input)).toMatchObject({committedVersion:2,replayed:false});
 expect(await selection.save(ctx(),founder,input)).toMatchObject({committedVersion:2,replayed:true});
 await expect(selection.save(ctx(),founder,{...input,postId:other,expectedVersion:3,idempotencyKey:"pap2382-select-0002"})).rejects.toMatchObject({httpStatus:409});
 expect(await db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").bind(other).first()).toEqual({version:3});
 allow=false;
 await expect(selection.save(ctx(),founder,input)).rejects.toThrow("source denied");
 await expect(reader.read(ctx(),diary,center,evidence)).rejects.toThrow("source denied");
 allow=true;
 const raw=await reader.read(ctx(),diary,center,evidence);
 expect(raw.base64).toBe(btoa(String.fromCharCode(...bytes)));expect(raw).not.toHaveProperty("objectKey");
 const reserve=new PostAttachmentReservationService(db,service,bucket),confirm=new PostAttachmentConfirmationService(db,service,new R2PostAttachmentStorage(r2),bucket);
 const buffer=Uint8Array.from(atob(raw.base64),c=>c.charCodeAt(0)).buffer;
 const a=(await reserve.reserve(ctx(),founder,{centerId:center,postId:post,expectedPostVersion:2,idempotencyKey:"pap2382-reserve-0001",mimeType:"image/png",body:buffer})).attachment.id;
 await confirm.confirm(ctx(),founder,{centerId:center,postId:post,attachmentId:a,expectedPostVersion:3,expectedAttachmentVersion:1,idempotencyKey:"pap2382-confirm-0001",mimeType:"image/png",body:buffer});
 expect((await r2.head("piner/posts/"+a))?.size).toBe(bytes.byteLength);
 expect((await r2.head(key))?.version).toBe(object.version);
 const provenance=new PostDiaryProvenanceService(db,{authorizePost:(_ctx,p,s)=>p.userId===founder.userId&&s.centerId===center?Promise.resolve():Promise.reject(new Error("test action denied")),authorizeDiary:(_ctx,_p,s)=>verifyScope(s)},reader,new R2PostAttachmentStorage(r2));
 const link={centerId:center,postId:post,attachmentId:a,diaryId:diary,evidenceId:evidence,transform:"RAW" as const,expectedVersion:4,expectedAttachmentVersion:2,idempotencyKey:"pap2382-link-0001"};
 await expect(provenance.link(ctx(),founder,{...link,expectedVersion:3})).rejects.toMatchObject({httpStatus:409});
 expect(await provenance.link(ctx(),founder,link)).toMatchObject({committedVersion:5,replayed:false});
 expect(await provenance.link(ctx(),founder,link)).toMatchObject({committedVersion:5,replayed:true});
 await expect(provenance.link(ctx(),founder,{...link,transform:"RETOUCHED"})).rejects.toMatchObject({httpStatus:409});
 allow=false;await expect(provenance.link(ctx(),founder,link)).rejects.toThrow("source denied");allow=true;
 expect(await db.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='piner.post.diary_provenance_linked'").bind(post).first()).toEqual({n:1});
 await expect(selection.save(ctx(),founder,{...input,expectedVersion:5,diaryIds:[],idempotencyKey:"pap2382-unlink-0001"})).rejects.toMatchObject({httpStatus:409});
 expect(await db.prepare("SELECT version FROM piner_post_drafts WHERE id=?").bind(post).first()).toEqual({version:5});
 const changed=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2QAAAAASUVORK5CYII="),c=>c.charCodeAt(0));
 // Local fixture: same PNG envelope with distinct bytes, no claim of a verified AI transformation.
 changed[changed.length-16]=changed[changed.length-16]!^1;
 const b=(await reserve.reserve(ctx(),founder,{centerId:center,postId:post,expectedPostVersion:5,idempotencyKey:"pap2382-reserve-0002",mimeType:"image/png",body:changed.buffer})).attachment.id;
 await confirm.confirm(ctx(),founder,{centerId:center,postId:post,attachmentId:b,expectedPostVersion:6,expectedAttachmentVersion:1,idempotencyKey:"pap2382-confirm-0002",mimeType:"image/png",body:changed.buffer});
 const retouch={...link,attachmentId:b,expectedVersion:7,idempotencyKey:"pap2382-link-0002"};
 await expect(provenance.link(ctx(),founder,retouch)).rejects.toMatchObject({httpStatus:409});
 expect(await provenance.link(ctx(),founder,{...retouch,transform:"RETOUCHED"})).toMatchObject({committedVersion:8,replayed:false});
 expect(await db.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='piner.post.diary_provenance_linked'").bind(post).first()).toEqual({n:2});

 const submitted=await service.submit(ctx(),founder,{centerId:center,postId:post,expectedVersion:8,attachmentIds:[b,a],idempotencyKey:"pap2382-submit-0001"});
 expect(submitted).toMatchObject({committedVersion:9,post:{status:"PENDING_APPROVAL"}});
 expect((await db.prepare("SELECT diary_id FROM piner_post_submission_diaries WHERE post_id=?").bind(post).all()).results).toEqual([{diary_id:diary}]);
 expect((await db.prepare("SELECT position,attachment_id,evidence_id,transform,source_checksum_sha256 FROM piner_post_submission_diary_media WHERE post_id=? ORDER BY position").bind(post).all()).results).toEqual([{position:1,attachment_id:b,evidence_id:evidence,transform:"RETOUCHED",source_checksum_sha256:digest},{position:2,attachment_id:a,evidence_id:evidence,transform:"RAW",source_checksum_sha256:digest}]);
 await expect(db.prepare("DELETE FROM piner_post_submission_diaries WHERE post_id=?").bind(post).run()).rejects.toThrow("PINER_POST_DIARY_SUBMISSION_IMMUTABLE");
 await expect(db.prepare("UPDATE piner_post_submission_diary_media SET transform='RETOUCHED' WHERE post_id=?").bind(post).run()).rejects.toThrow("PINER_POST_DIARY_SUBMISSION_IMMUTABLE");
 await expect(db.prepare("UPDATE media_assets SET status='archived' WHERE id=(SELECT media_asset_id FROM piner_post_submission_media WHERE post_id=?)").bind(post).run()).rejects.toThrow("PINER_POST_PENDING_MEDIA_IMMUTABLE");

 await r2.put(key,bytes,{httpMetadata:{contentType:"image/png"},customMetadata:{source:"PAP-724/DIARY-V1",diaryId:diary,centerId:center,contentSha256:digest}});
 await expect(reader.read(ctx(),diary,center,evidence)).rejects.toThrow("DIARY_EVIDENCE_UNAVAILABLE");
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
},120000);
