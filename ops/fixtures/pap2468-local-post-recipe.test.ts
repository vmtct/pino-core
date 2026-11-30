/** Local actual canonical services + migrated D1/R2. Not authenticated Staging G4. */
import {env} from "cloudflare:test";
import {it,expect} from "vitest";
import {createRequestContext} from "../../src/app/request-context";
import {AccessService} from "../../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../../src/modules/access-control/application/permission-registry-sync";
import {createCanonicalId} from "../../src/platform/ids/canonical-id";
import type {AccessPrincipal} from "../../src/modules/access-control/domain/types";
import {PostWorkflowAuthority} from "../../src/modules/piner-post/application/post-workflow-authority";
import {PostDraftService} from "../../src/modules/piner-post/application/post-draft-service";
import {PostAttachmentReservationService} from "../../src/modules/piner-post/application/post-attachment-reservation-service";
import {PostAttachmentConfirmationService} from "../../src/modules/piner-post/application/post-attachment-confirmation-service";
import {R2PostAttachmentStorage} from "../../src/modules/piner-post/infrastructure/r2/r2-post-attachment-storage";
import {EditorialMediaProof} from "../../src/modules/piner-post/application/post-editorial-media-proof";
import {EditorialCommandService} from "../../src/modules/piner-post/application/post-editorial-command-service";
import {HoEditorialAuthority} from "../../src/modules/piner-post/application/ho-editorial-authority";
import {advancePostStep,type Journal,type Observation,type PostIntent} from "./pap2468-post-recipe-runner";

async function sha(s:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,"0")).join("");}
function journalFor(db:D1Database):Journal{
 return {
 async claim(i){
  const identity=JSON.stringify(i);
  const x=await db.prepare("INSERT INTO fixture_intents(run_id,action,identity,state) VALUES(?,?,?,'INTENT') ON CONFLICT(run_id,action) DO NOTHING").bind(i.runId,i.action,identity).run();
  const r=await db.prepare("SELECT identity FROM fixture_intents WHERE run_id=? AND action=?").bind(i.runId,i.action).first<{identity:string}>();
  if(r?.identity!==identity)return "CONFLICT";
  return x.meta.changes===1?"NEW":"EXISTING";
 },
 async recordCommit(i,v){
  const r=await db.prepare("UPDATE fixture_intents SET state='COMMITTED',committed_version=? WHERE run_id=? AND action=? AND identity=? AND (committed_version IS NULL OR committed_version=?)").bind(v,i.runId,i.action,JSON.stringify(i),v).run();
  if(r.meta.changes!==1)throw Error("LOCAL_JOURNAL_COMMIT_MISMATCH");
 }
 };
}
it("executes actual draft/media/submit/publish; lost responses resume by original receipt without duplicate command",async()=>{
 const db=env.DB,jdb=(env as typeof env&{MIGRATION_REHEARSAL_DB:D1Database}).MIGRATION_REHEARSAL_DB;
 if(!jdb||jdb===db||env.APP_ENV!=="development"||String(env.MEMBER_MEDIA_BUCKET_IDENTITY)!=="pino-member-media-test")throw Error("LOCAL_FIXTURE_ONLY");
 await jdb.prepare("CREATE TABLE fixture_intents(run_id TEXT NOT NULL,action TEXT NOT NULL,identity TEXT NOT NULL,state TEXT NOT NULL,committed_version INTEGER,PRIMARY KEY(run_id,action))").run();
 const base=()=>createRequestContext("development");
 const boot=await ensureFounderBootstrap(db,base(),"pap2468-founder@pino.invalid");
 await ensurePermissionRegistry(db,base());
 const access=new AccessService(db),founder:AccessPrincipal={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail};
 const center=createCanonicalId<"center">(),student=createCanonicalId<"student_profile">(),person=createCanonicalId<"person">(),actor=createCanonicalId<"access_user">(),at=new Date().toISOString();
 // Disposable prerequisite seeds only; all post events use canonical services.
 await db.batch([
  db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'QA','Asia/Ho_Chi_Minh','active',?,?)").bind(center,"qa-"+center,at,at),
  db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").bind(student,at,at),
  db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(person,at,at),
  db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(student,person,at),
  db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(student,center,student,at,founder.userId),
  db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actor,at,at)
 ]);
 const role=await access.createRole(base(),founder,{roleKey:"pap2468-post-qa",displayName:"Synthetic post author",permissionKeys:["team.bo.access","piner.post.view","piner.post.create","piner.post.edit","piner.post.submit"]});
 const assignment=await access.assignRole(base(),founder,{userId:actor,roleId:role,scopeType:"CENTER",scopeId:center});
 const author:AccessPrincipal={userId:actor,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+actor,email:"pap2468-author@pino.invalid"};
 const ctx=()=>({...base(),actor:{actorType:"user" as const,actorId:actor,subject:author.externalSubject}});
 const service=new PostDraftService(db,access,undefined,undefined,new PostWorkflowAuthority(db,access));
 const bucket=env.MEMBER_MEDIA_BUCKET_IDENTITY,r2=env.MEMBER_MEDIA;if(!bucket||!r2)throw Error("LOCAL_R2_REQUIRED");
 const storage=new R2PostAttachmentStorage(r2);
 const draft=await service.create(ctx(),author,{centerId:center,studentId:student,caption:"Synthetic fixture recipe",idempotencyKey:"pap2468-create-0001"});
 const postId=draft.post.id;
 const bytes=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2QAAAAASUVORK5CYII="),v=>v.charCodeAt(0)).buffer;
 const reserved=await new PostAttachmentReservationService(db,service,bucket).reserve(ctx(),author,{centerId:center,postId,expectedPostVersion:1,idempotencyKey:"pap2468-reserve-0001",mimeType:"image/png",body:bytes});
 const attachmentId=reserved.attachment.id;
 await new PostAttachmentConfirmationService(db,service,storage,bucket).confirm(ctx(),author,{centerId:center,postId,attachmentId,expectedPostVersion:2,expectedAttachmentVersion:1,idempotencyKey:"pap2468-confirm-0001",mimeType:"image/png",body:bytes});
 expect((await r2.head("piner/posts/"+attachmentId))?.size).toBe(bytes.byteLength);
 const runId=createCanonicalId<"request">(),submitKey="pap2468-submit-0001",order=[attachmentId];
 const submit:PostIntent={runId,action:"SUBMIT",actorId:actor,centerId:center,postId,expectedVersion:3,keyHash:await sha(submitKey),fingerprint:await sha(JSON.stringify([postId,3,order]))};
 const readSubmit=async():Promise<Observation>=>{
  const rows=(await db.prepare("SELECT r.post_id,r.fingerprint,r.committed_version,s.audit_event_id,s.submitted_by_user_id,a.action AS audit_action,a.actor_id AS audit_actor,a.subject_id AS audit_subject,a.outcome AS audit_outcome,(SELECT COUNT(*) FROM piner_post_submission_media m WHERE m.post_id=r.post_id AND m.submitted_version=r.committed_version AND m.attachment_id=? AND m.position=1) AS pin FROM piner_post_draft_receipts r LEFT JOIN piner_post_submissions s ON s.post_id=r.post_id AND s.submitted_version=r.committed_version LEFT JOIN audit_events a ON a.id=s.audit_event_id WHERE r.actor_id=? AND r.center_id=? AND r.action='SUBMIT' AND r.key_hash=? LIMIT 2").bind(attachmentId,actor,center,submit.keyHash).all()).results;
  if(!rows.length)return {kind:"ABSENT"};const x=rows[0];
  if(rows.length!==1||x?.post_id!==postId||x.fingerprint!==submit.fingerprint||x.committed_version!==4||x.submitted_by_user_id!==actor||x.audit_actor!==actor||x.audit_action!=="piner.post.submitted"||x.audit_subject!==postId||x.audit_outcome!=="succeeded"||x.pin!==1)return {kind:"CONFLICT"};
  return {kind:"COMMITTED",committedVersion:4};
 };
 let submits=0,publishes=0;
 const submitOnce=async()=>{submits++;await service.submit(ctx(),author,{centerId:center,postId,expectedVersion:3,attachmentIds:order,idempotencyKey:submitKey});throw Error("SIMULATED_LOST_RESPONSE_AFTER_COMMIT");};
 expect(await advancePostStep(submit,journalFor(jdb),submitOnce,readSubmit)).toEqual({state:"WAIT_READBACK",dispatched:true});
 expect(await advancePostStep(submit,journalFor(jdb),submitOnce,readSubmit)).toEqual({state:"COMMITTED",version:4,dispatched:false});
 expect(submits).toBe(1);
 // The isolated local HO policy is exercised with its required staging context
 // label; the worker and all D1/R2 bindings remain disposable local resources.
 const founderCtx=()=>({...base(),environment:"staging" as const,actor:{actorType:"user" as const,actorId:founder.userId,subject:founder.externalSubject}});
 const editorial=new EditorialCommandService(db,new HoEditorialAuthority(access),new EditorialMediaProof(db,storage,bucket));
 const publishKey="pap2468-publish-0001",caption="Synthetic published fixture";
 const body={postId,centerId:center,expectedVersion:4,action:"PUBLISH" as const,caption,attachmentIds:order};
 const publish:PostIntent={runId,action:"PUBLISH",actorId:founder.userId,centerId:center,postId,expectedVersion:4,keyHash:await sha(publishKey),fingerprint:await sha(JSON.stringify(body))};
 const readPublish=async():Promise<Observation>=>{
  const rows=(await db.prepare("SELECT e.post_id,e.fingerprint,e.editorial_version,e.submitted_version,e.action,a.action AS audit_action,a.actor_id AS audit_actor,a.subject_id AS audit_subject,a.outcome AS audit_outcome,(SELECT COUNT(*) FROM piner_post_current_publication p WHERE p.post_id=e.post_id AND p.editorial_version=e.editorial_version AND p.subject_person_id=? AND p.student_id=? AND p.center_id=e.center_id) AS visible,(SELECT COUNT(*) FROM piner_post_publication_media m WHERE m.post_id=e.post_id AND m.editorial_version=e.editorial_version AND m.attachment_id=? AND m.position=1) AS pin FROM piner_post_editorial_events e LEFT JOIN audit_events a ON a.id=e.audit_event_id WHERE e.actor_id=? AND e.center_id=? AND e.key_hash=? LIMIT 2").bind(person,student,attachmentId,founder.userId,center,publish.keyHash).all()).results;
  if(!rows.length)return {kind:"ABSENT"};const x=rows[0];
  if(rows.length!==1||x?.post_id!==postId||x.fingerprint!==publish.fingerprint||x.editorial_version!==5||x.submitted_version!==4||x.action!=="PUBLISH"||x.audit_actor!==founder.userId||x.audit_action!=="piner.post.published"||x.audit_subject!==postId||x.audit_outcome!=="succeeded"||x.visible!==1||x.pin!==1)return {kind:"CONFLICT"};
  return {kind:"COMMITTED",committedVersion:5};
 };
 const publishOnce=async()=>{publishes++;await editorial.execute(founderCtx(),founder,"HO",{...body,idempotencyKey:publishKey});throw Error("SIMULATED_LOST_RESPONSE_AFTER_COMMIT");};
 expect(await advancePostStep(publish,journalFor(jdb),publishOnce,readPublish)).toEqual({state:"WAIT_READBACK",dispatched:true});
 expect(await advancePostStep(publish,journalFor(jdb),publishOnce,readPublish)).toEqual({state:"COMMITTED",version:5,dispatched:false});
 expect(publishes).toBe(1);
 expect(await db.prepare("SELECT COUNT(*) n FROM piner_post_draft_receipts WHERE post_id=? AND action='SUBMIT'").bind(postId).first()).toEqual({n:1});
 expect(await db.prepare("SELECT COUNT(*) n FROM piner_post_editorial_events WHERE post_id=? AND action='PUBLISH'").bind(postId).first()).toEqual({n:1});
 expect(await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE subject_id=? AND action IN ('piner.post.submitted','piner.post.published')").bind(postId).first()).toEqual({n:2});
 expect(await jdb.prepare("SELECT COUNT(*) n FROM fixture_intents WHERE state='COMMITTED'").first()).toEqual({n:2});
 expect(await advancePostStep({...publish,fingerprint:"a".repeat(64)},journalFor(jdb),publishOnce,readPublish)).toEqual({state:"CONFLICT",dispatched:false});
 await access.removeRoleAssignment(base(),founder,assignment);
 // A distinct recorded intent with no readback never re-dispatches.
 const absent={...submit,runId:createCanonicalId<"request">(),keyHash:"b".repeat(64)};
 let absentCalls=0;
 const failBeforeCommit=()=>{absentCalls++;return Promise.reject(Error("SIMULATED_UNKNOWN_OUTCOME"));};
 const empty=():Promise<Observation>=>Promise.resolve({kind:"ABSENT"});
 expect(await advancePostStep(absent,journalFor(jdb),failBeforeCommit,empty)).toEqual({state:"WAIT_READBACK",dispatched:true});
 expect(await advancePostStep(absent,journalFor(jdb),failBeforeCommit,empty)).toEqual({state:"WAIT_READBACK",dispatched:false});
 expect(absentCalls).toBe(1);
 console.log("PAP2468_LOCAL_POST_RECIPE_PASS: canonical D1/R2 draft+media, submit4/publish5, two audits, one call each, durable local journal resume; no live writes");
},120000);
