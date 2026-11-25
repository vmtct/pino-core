/** PAP-2133 real SQL transaction regression; isolated SQLite, no runtime grants. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {dispatchBoPostDraft} from "../src/transport/bo/piner-post-draft-transport";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import {runPostCleanupPage,runScheduledPostCleanup,POST_CLEANUP_CRON} from "../src/modules/piner-post/application/post-attachment-cleanup-scheduled";
import {PostAttachmentCleanupService} from "../src/modules/piner-post/application/post-attachment-cleanup-service";
import {MediaAssetService} from "../src/modules/media/application/media-asset-service";
import {SyllabusWorksheetMediaService} from "../src/modules/media/application/syllabus-worksheet-media-service";
import {ProtectedMemberMediaUsabilityService} from "../src/modules/media/application/protected-member-media-usability-service";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import {PostAttachmentAccessService} from "../src/modules/piner-post/application/post-attachment-access-service";
import {PostAttachmentConfirmationService} from "../src/modules/piner-post/application/post-attachment-confirmation-service";
import {PostAttachmentReservationService} from "../src/modules/piner-post/application/post-attachment-reservation-service";
import {PostDraftService} from "../src/modules/piner-post/application/post-draft-service";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import type {RequestContext} from "../src/app/request-context";
const isStatus=(status:number)=>(e:unknown)=>{assert.equal((e as {httpStatus:number}).httpStatus,status);return true;};
function setup(){
 const sql=new DatabaseSync(":memory:");sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE student_profiles(id TEXT PRIMARY KEY,display_name TEXT,status TEXT,birth_year INTEGER,birth_month INTEGER,birth_day INTEGER,birth_precision TEXT);CREATE TABLE centers(id TEXT PRIMARY KEY,display_name TEXT,status TEXT);CREATE TABLE access_users(id TEXT PRIMARY KEY);CREATE TABLE student_center_affiliations(student_profile_id TEXT PRIMARY KEY,center_id TEXT);CREATE TABLE persons(id TEXT PRIMARY KEY,mobile TEXT);CREATE TABLE person_student_profile_links(student_profile_id TEXT NOT NULL,person_id TEXT NOT NULL);CREATE TABLE person_student_profile_explicit_links(student_profile_id TEXT NOT NULL,person_id TEXT NOT NULL);CREATE TABLE workforce_staff_members(id TEXT PRIMARY KEY,display_label TEXT,date_of_birth TEXT);CREATE TABLE person_staff_member_links(person_id TEXT,staff_member_id TEXT);CREATE TABLE parent_users(id TEXT PRIMARY KEY,display_name TEXT);CREATE TABLE person_parent_user_links(person_id TEXT,parent_user_id TEXT);CREATE TABLE mytime_guest_profiles(id TEXT PRIMARY KEY,person_id TEXT UNIQUE,center_id TEXT,name TEXT,birth_date TEXT);CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER);");
 sql.exec(readFileSync(new URL("../migrations/0191_piner_private_post_drafts.sql",import.meta.url),"utf8"));
 sql.exec(readFileSync(new URL("../migrations/0005_media_foundation.sql",import.meta.url),"utf8"));
 sql.exec("ALTER TABLE media_assets ADD COLUMN delivery_class TEXT NOT NULL DEFAULT 'PUBLIC' CHECK(delivery_class IN ('PUBLIC','PROTECTED_MEMBER'));");
 sql.exec(readFileSync(new URL("../migrations/0195_piner_post_private_attachments.sql",import.meta.url),"utf8"));
 sql.exec(readFileSync(new URL("../migrations/0200_piner_post_person_subject.sql",import.meta.url),"utf8"));

 // PAP-2380: this intentionally minimal legacy SQLite fixture needs the read projection names introduced by 0202. Actual canonical views are exercised by the mounted Workers/D1 suite.
 sql.exec("CREATE VIEW student_profile_identity_view AS SELECT * FROM student_profiles; CREATE VIEW parent_user_identity_view AS SELECT * FROM parent_users; CREATE VIEW mytime_guest_identity_view AS SELECT * FROM mytime_guest_profiles;");
 const actor=createCanonicalId<"access_user">(),a=createCanonicalId<"center">(),b=createCanonicalId<"center">(),s=createCanonicalId<"student_profile">(),t=createCanonicalId<"student_profile">(),p=createCanonicalId<"person">(),q=createCanonicalId<"person">(),g=createCanonicalId<"person">(),gp=createCanonicalId<"mytime_guest_profile">();
 sql.prepare("INSERT INTO access_users VALUES(?)").run(actor);
 for(const [center,student,person,name] of [[a,s,p,"A"],[b,t,q,"B"]] as const){sql.prepare("INSERT INTO centers VALUES(?,?,'active')").run(center,name);sql.prepare("INSERT INTO student_profiles(id,display_name,status) VALUES(?,?,'ACTIVE')").run(student,"QA "+name);sql.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(student,center);sql.prepare("INSERT INTO persons VALUES(?,?)").run(person,"000000"+name+"1234");sql.prepare("INSERT INTO person_student_profile_links VALUES(?,?)").run(student,person);}sql.prepare("INSERT INTO persons VALUES(?,?)").run(g,"0987654321");sql.prepare("INSERT INTO mytime_guest_profiles VALUES(?,?,?,?,?)").run(gp,g,a,"Guest A","1996-01-02");
 class Stmt{constructor(readonly query:string,readonly args:unknown[]=[]){}
 bind(...args:unknown[]){return new Stmt(this.query,args)}
 first<T>():Promise<T|null>{return Promise.resolve((sql.prepare(this.query).get(...this.args as never[])??null) as T|null)}
 all<T>(){return Promise.resolve({results:sql.prepare(this.query).all(...this.args as never[]) as T[]})}
 run(){const result=sql.prepare(this.query).run(...this.args as never[]);return Promise.resolve({success:true,meta:{changes:Number(result.changes)},results:[]})}
 }
 const db={prepare:(q:string)=>new Stmt(q),batch:(stmts:Stmt[])=>{sql.exec("BEGIN IMMEDIATE");try{const out=stmts.map(x=>sql.prepare(x.query).run(...x.args as never[]));sql.exec("COMMIT");return Promise.resolve(out)}catch(e){sql.exec("ROLLBACK");return Promise.reject(e instanceof Error?e:new Error(String(e)))}}} as unknown as D1Database;
 const principal:AccessPrincipal={userId:actor,staffMemberId:null,externalProvider:"cloudflare_access",externalSubject:"qa",email:"qa@example.invalid"};
 const ctx:RequestContext={requestId:createCanonicalId<"request">(),environment:"development",actor:{actorType:"user",actorId:actor,subject:"qa"}};
 let allowed=true,write=true,global=false,actualFounder=false;
 const access={validatePrincipal:()=>allowed?Promise.resolve():Promise.reject(new Error("revoked")),getAuthorizedBoFeatureCenterScope:(_p:unknown,permission:string)=>Promise.resolve({global,centerIds:permission.endsWith(".view")||write?[a]:[]}),getAuthorizedCenterScope:(_p:unknown,permission:string)=>Promise.resolve({global,centerIds:permission.endsWith(".view")||write?[a]:[]}),hasFounderCenterAuthority:()=>Promise.resolve(actualFounder),authorizeSurface:async()=>{},authorize:async()=>{}} as unknown as ConstructorParameters<typeof PostDraftService>[1];
 const service=new PostDraftService(db,access,undefined,undefined,{authorizeSubmit:()=>write?Promise.resolve():Promise.reject(Object.assign(new Error("submit denied"),{httpStatus:403}))});
 const create=(over:Partial<{centerId:string;studentId:string;caption:string;idempotencyKey:string}>={})=>service.create(ctx,principal,{centerId:a,studentId:s,idempotencyKey:"create-command-0001",...over});
  const createPerson=(personId:string,programKey:"AFTERSCHOOL"|"MYTIME"="MYTIME",over:Partial<{centerId:string;caption:string;idempotencyKey:string}>={})=>service.create(ctx,principal,{centerId:a,personId,programKey,idempotencyKey:"create-person-0001",...over});
 const count=(table:string)=>Number(sql.prepare("SELECT COUNT(*) AS n FROM "+table).get()!.n);
 return {sql,db,actor,a,b,s,t,p,q,g,gp,ctx,principal,service,create,createPerson,count,revoke:()=>{allowed=false},readOnly:()=>{write=false},globalGrant:()=>{global=true},founder:()=>{global=true;actualFounder=true}};
}
void test("create blank caption, fixed publisher, replay and immutable original actor",async()=>{
 const x=setup(),r=await x.create({caption:"   "});assert.equal(r.post.caption,"");assert.equal(r.post.publisher,"PINO Afterschool");assert.equal(r.post.status,"DRAFT");assert.equal(r.post.version,1);
 const replay=await x.create();assert.equal(replay.post.id,r.post.id);assert.equal(replay.replayed,true);assert.equal(x.count("piner_post_drafts"),1);assert.equal(x.count("audit_events"),1);
 assert.equal(x.sql.prepare("SELECT actor_id FROM audit_events").get()!.actor_id,x.actor);
 await assert.rejects(x.create({caption:"changed"}),isStatus(409));assert.equal(x.count("audit_events"),1);
 assert.equal((await x.service.list(x.ctx,x.principal,x.a)).posts[0]!.id,r.post.id);
 assert.equal((await x.service.detail(x.ctx,x.principal,x.a,r.post.id)).createdBy,null);
 x.sql.close();
});
void test("edit CAS, idempotent replay and blank clear; no extra audit on stale/conflicting requests",async()=>{
 const x=setup(),r=await x.create();
 const edit=(expectedVersion:number,caption:string,idempotencyKey="edit-command-00001")=>x.service.edit(x.ctx,x.principal,{centerId:x.a,postId:r.post.id,expectedVersion,caption,idempotencyKey});
 const e=await edit(1,"new");assert.equal(e.post.version,2);assert.equal(e.post.caption,"new");
 assert.equal((await edit(1,"new")).replayed,true);await assert.rejects(edit(1,"different"),isStatus(409));
 await assert.rejects(edit(1,"stale","edit-command-00002"),isStatus(409));assert.equal(x.count("audit_events"),2);
 assert.equal((await edit(2,"  ","edit-command-00003")).post.caption,"");assert.equal(x.count("audit_events"),3);
 assert.throws(()=>x.sql.prepare("UPDATE piner_post_drafts SET center_id=? WHERE id=?").run(x.b,r.post.id));
 x.sql.close();
});
void test("deny foreign Center, mismatched student and read-only action; transfer hides existing draft",async()=>{
 const x=setup();await assert.rejects(x.create({studentId:x.t}),isStatus(404));await assert.rejects(x.create({centerId:x.b,studentId:x.t}),isStatus(403));
 const r=await x.create();await assert.rejects(x.service.detail(x.ctx,x.principal,x.b,r.post.id),isStatus(403));x.readOnly();
 await assert.rejects(x.service.edit(x.ctx,x.principal,{centerId:x.a,postId:r.post.id,expectedVersion:1,caption:"denied",idempotencyKey:"edit-command-00001"}),isStatus(403));
 x.sql.prepare("UPDATE student_center_affiliations SET center_id=? WHERE student_profile_id=?").run(x.b,x.s);
 assert.equal((await x.service.list(x.ctx,x.principal,x.a)).posts.length,0);await assert.rejects(x.service.detail(x.ctx,x.principal,x.a,r.post.id),isStatus(404));
 assert.equal(x.count("audit_events"),1);x.sql.close();
});
void test("atomic audit failure rolls back create and edit",async()=>{
 const x=setup();x.sql.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'test audit failure'); END;");
 await assert.rejects(x.create());assert.equal(x.count("piner_post_drafts"),0);assert.equal(x.count("piner_post_draft_receipts"),0);
 x.sql.exec("DROP TRIGGER fail_audit");const r=await x.create();x.sql.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'test audit failure'); END;");
 await assert.rejects(x.service.edit(x.ctx,x.principal,{centerId:x.a,postId:r.post.id,expectedVersion:1,caption:"fail",idempotencyKey:"edit-command-00001"}));
 assert.equal((await x.service.detail(x.ctx,x.principal,x.a,r.post.id)).version,1);assert.equal(x.count("piner_post_draft_receipts"),1);assert.equal(x.count("audit_events"),1);x.sql.close();
});
void test("revoked principal, invalid caption and wrong actor never commit",async()=>{
 const x=setup();await assert.rejects(x.create({caption:"x".repeat(2001)}),isStatus(400));
 await assert.rejects(x.service.create({...x.ctx,actor:{actorType:"public_anonymous"}},x.principal,{centerId:x.a,studentId:x.s,idempotencyKey:"create-command-0001"}),isStatus(403));
 x.revoke();await assert.rejects(x.create());assert.equal(x.count("piner_post_drafts"),0);x.sql.close();
});
void test("concurrent same key creates only once; concurrent different edit keys one CAS winner",async()=>{
 const x=setup();const r=await Promise.all([x.create(),x.create()]);assert.equal(r[0].post.id,r[1].post.id);assert.equal(x.count("audit_events"),1);
 const edit=(n:number)=>x.service.edit(x.ctx,x.principal,{centerId:x.a,postId:r[0].post.id,expectedVersion:1,caption:"edit "+n,idempotencyKey:"edit-command-0000"+n});
 const results=await Promise.allSettled([edit(1),edit(2)]);assert.equal(results.filter(v=>v.status==="fulfilled").length,1);assert.equal(results.filter(v=>v.status==="rejected"&&(v.reason as {httpStatus:number}).httpStatus===409).length,1);assert.equal(x.count("audit_events"),2);assert.equal(x.count("piner_post_draft_receipts"),2);x.sql.close();
});

void test("global feature grant cannot substitute Founder authority; valid Founder scoped by active Center",async()=>{const x=setup();x.globalGrant();await assert.rejects(x.create(),isStatus(403));x.founder();const r=await x.create({centerId:x.b,studentId:x.t});assert.equal(r.post.centerId,x.b);x.sql.prepare("UPDATE centers SET status='inactive' WHERE id=?").run(x.b);await assert.rejects(x.service.list(x.ctx,x.principal,x.b),isStatus(404));x.sql.close();});

void test("private dispatcher exact draft contract; extra fields and publication rejected",async()=>{const x=setup(),base="learning/piner-posts",query="?centerId="+x.a;const run=(request:Parameters<typeof dispatchBoPostDraft>[4])=>dispatchBoPostDraft({} as Env,x.ctx,{} as AccessService,x.principal,request,x.service);const created=await run({method:"POST",path:base+query,body:{studentId:x.s},idempotencyKey:"create-dispatch-001"});assert.equal(created?.status,201);const post=(await x.service.list(x.ctx,x.principal,x.a)).posts[0]!;assert.equal((await run({method:"GET",path:base+"/"+post.id+query}))?.status,200);assert.equal((await run({method:"PATCH",path:base+"/"+post.id+query,body:{caption:"",expectedVersion:1},idempotencyKey:"edit-dispatch-0001"}))?.status,200);await assert.rejects(run({method:"POST",path:base+query,body:{studentId:x.s,publisher:"fake"},idempotencyKey:"create-dispatch-002"}),isStatus(400));await assert.rejects(run({method:"GET",path:base+query+"&centerId="+x.b}),isStatus(400));await assert.rejects(run({method:"GET",path:base+query,resource:{centerId:x.b}}),isStatus(400));await assert.rejects(run({method:"POST",path:base+"/"+post.id+"/publish"+query}),isStatus(405));assert.equal(x.count("audit_events"),2);x.sql.close();});

const image = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2QAAAAASUVORK5CYII=","base64")).buffer;
void test("PAP-2228 Person directory and MyTime Post attachment keep null Student subject through READY receipt",async()=>{
 const x=setup();
 const directory=await x.service.personOptions(x.ctx,x.principal,x.a,{programKey:"MYTIME"});
 assert.deepEqual(directory.people.map(p=>p.personId),[x.g]);
 assert.equal(directory.people[0]?.actorLabels.includes("GUEST"),true);
 assert.equal(directory.people[0]?.phoneLast4,"4321");
 const afterschool=await x.service.personOptions(x.ctx,x.principal,x.a,{programKey:"AFTERSCHOOL"});
 assert.deepEqual(afterschool.people.map(p=>p.personId),[x.p]);
 const created=await x.createPerson(x.g);assert.equal(created.post.personId,x.g);assert.equal(created.post.studentId,null);assert.equal(created.post.programKey,"MYTIME");
 const reserveService=new PostAttachmentReservationService(x.db,x.service,"private-bucket");
 const reserved=await reserveService.reserve(x.ctx,x.principal,{centerId:x.a,postId:created.post.id,expectedPostVersion:1,idempotencyKey:"mytime-reserve-0001",mimeType:"image/png",body:image});
 assert.equal(x.sql.prepare("SELECT student_id IS NULL AS ok FROM piner_post_attachments WHERE id=?").get(reserved.attachment.id)!.ok,1);
 const storage={putReserved:()=>Promise.resolve({etag:"etag",version:"version"})};
 const confirmation=new PostAttachmentConfirmationService(x.db,x.service,storage,"private-bucket");
 const input={centerId:x.a,postId:created.post.id,attachmentId:reserved.attachment.id,expectedPostVersion:2,expectedAttachmentVersion:1,idempotencyKey:"mytime-confirm-0001",mimeType:"image/png",body:image};
 const ready=await confirmation.confirm(x.ctx,x.principal,input);
 assert.equal(ready.attachment.state,"READY");assert.equal(ready.committedPostVersion,3);
 assert.equal((await confirmation.confirm(x.ctx,x.principal,input)).replayed,true);
 assert.equal(x.sql.prepare("SELECT COUNT(*) AS n FROM piner_post_attachment_receipts WHERE action='CONFIRM' AND post_id=?").get(created.post.id)!.n,1);
 assert.equal(x.sql.prepare("SELECT student_id IS NULL AS ok FROM piner_post_drafts WHERE id=?").get(created.post.id)!.ok,1);
 assert.equal((await x.service.detail(x.ctx,x.principal,x.a,created.post.id)).mediaCount,1);
 assert.equal(x.sql.prepare("PRAGMA foreign_key_check").all().length,0);
 x.sql.close();
});
async function setupReservation(){
 const x=setup(),r=await x.create();
 const service=new PostAttachmentReservationService(x.db,x.service,"private-bucket");
 const input={centerId:x.a,postId:r.post.id,expectedPostVersion:1,idempotencyKey:"reserve-command-0001",mimeType:"image/png",body:image};
 const reserve=(over:Partial<typeof input>={})=>service.reserve(x.ctx,x.principal,{...input,...over});
 return {...x,reserve,input};
}
void test("PAP2173 reserve atomic receipt, replay, no object or checksum disclosure",async()=>{
 const x=await setupReservation();
 const first=await x.reserve();assert.equal(first.attachment.state,"RESERVED");assert.equal(first.committedPostVersion,2);assert.equal(first.replayed,false);
 assert.deepEqual(Object.keys(first.attachment).sort(),["id","state","mimeType","byteSize","version","postVersion","expiresAt"].sort());
 const again=await x.reserve();assert.equal(again.replayed,true);assert.equal(again.attachment.id,first.attachment.id);
 const changed=new Uint8Array(image.slice(0));changed[35]=changed[35]!^1;
 await assert.rejects(x.reserve({body:changed.buffer}),isStatus(409));
 assert.equal(x.count("piner_post_attachments"),1);assert.equal(x.count("piner_post_attachment_receipts"),1);assert.equal(x.count("audit_events"),2);assert.equal(x.count("media_assets"),0);
 assert.equal(x.sql.prepare("SELECT actor_id FROM audit_events WHERE action='piner.post.attachment_reserved'").get()!.actor_id,x.actor);x.sql.close();
});
void test("PAP2173 concurrent same key replays; distinct keys only one CAS winner",async()=>{
 const x=await setupReservation();
 const same=await Promise.all([x.reserve(),x.reserve()]);assert.equal(same[0].attachment.id,same[1].attachment.id);assert.equal(same.filter(r=>r.replayed).length,1);
 const distinct=await Promise.allSettled([x.reserve({expectedPostVersion:2,idempotencyKey:"reserve-command-0002"}),x.reserve({expectedPostVersion:2,idempotencyKey:"reserve-command-0003"})]);
 assert.equal(distinct.filter(r=>r.status==="fulfilled").length,1);assert.equal(distinct.filter(r=>r.status==="rejected").length,1);
 assert.equal(x.count("piner_post_attachments"),2);assert.equal(x.count("audit_events"),3);x.sql.close();
});
void test("PAP2173 reserve rollback on audit failure; no parent CAS drift",async()=>{
 const x=await setupReservation();x.sql.exec("CREATE TRIGGER fail_attachment_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'test audit failure'); END;");
 await assert.rejects(x.reserve());assert.equal(x.count("piner_post_attachments"),0);assert.equal(x.count("piner_post_attachment_receipts"),0);assert.equal(x.count("audit_events"),1);
 assert.equal((await x.service.detail(x.ctx,x.principal,x.a,x.input.postId)).version,1);x.sql.close();
});
void test("PAP2173 reserve denies foreign Center, non-Founder global grant and revoked scope on replay",async()=>{
 const x=await setupReservation();await assert.rejects(x.reserve({centerId:x.b}),isStatus(403));await x.reserve();
 x.globalGrant();await assert.rejects(x.reserve(),isStatus(403));x.founder();assert.equal((await x.reserve()).replayed,true);
 x.sql.prepare("UPDATE student_center_affiliations SET center_id=? WHERE student_profile_id=?").run(x.b,x.s);
 await assert.rejects(x.reserve(),isStatus(404));assert.equal(x.count("piner_post_attachments"),1);x.sql.close();
});
void test("PAP2173 read-only denied; maximum five actual reservations, sixth rolls back",async()=>{
 const read=await setupReservation();read.readOnly();await assert.rejects(read.reserve(),isStatus(403));assert.equal(read.count("piner_post_attachments"),0);read.sql.close();
 const x=await setupReservation();for(let i=1;i<=5;i++)await x.reserve({expectedPostVersion:i,idempotencyKey:"reserve-command-"+String(i).padStart(4,"0")});
 await assert.rejects(x.reserve({expectedPostVersion:6,idempotencyKey:"reserve-command-0006"}),isStatus(409));assert.equal(x.count("piner_post_attachments"),5);assert.equal(x.count("audit_events"),6);assert.equal((await x.service.detail(x.ctx,x.principal,x.a,x.input.postId)).version,6);x.sql.close();
});

void test("PAP2173 confirm canonical asset, audit, CAS, replay without storage replay",async()=>{
 const x=await setupReservation(),r=await x.reserve();let puts=0;
 const storage={putReserved:()=>{puts++;return Promise.resolve({etag:"etag",version:"version"})}};
 const confirm=new PostAttachmentConfirmationService(x.db,x.service,storage,"private-bucket");
 const input={...x.input,attachmentId:r.attachment.id,expectedPostVersion:2,expectedAttachmentVersion:1,idempotencyKey:"confirm-command-0001"};
 const run=(over:Partial<typeof input>={})=>confirm.confirm(x.ctx,x.principal,{...input,...over});
 const result=await run();assert.equal(result.attachment.state,"READY");assert.equal(result.committedPostVersion,3);assert.equal(result.committedAttachmentVersion,2);assert.equal(result.replayed,false);
 assert.equal((await run()).replayed,true);assert.equal(puts,1);assert.equal(x.count("media_assets"),1);assert.equal(x.count("audit_events"),3);
 assert.equal(x.sql.prepare("SELECT delivery_class FROM media_assets").get()!.delivery_class,"PROTECTED_MEMBER");
 await assert.rejects(run({idempotencyKey:"confirm-command-0002"}),isStatus(409));x.sql.close();
});
void test("PAP2173 confirm denied before storage and rollback on audit failure",async()=>{
 const x=await setupReservation(),r=await x.reserve();let puts=0;
 const storage={putReserved:()=>{puts++;return Promise.resolve({etag:"etag",version:"version"})}};
 const svc=new PostAttachmentConfirmationService(x.db,x.service,storage,"private-bucket");
 const input={...x.input,attachmentId:r.attachment.id,expectedPostVersion:2,expectedAttachmentVersion:1,idempotencyKey:"confirm-command-0001"};
 const run=(over:Partial<typeof input>={})=>svc.confirm(x.ctx,x.principal,{...input,...over});
 await assert.rejects(run({centerId:x.b}),isStatus(403));await assert.rejects(run({expectedPostVersion:1}),isStatus(409));assert.equal(puts,0);
 x.sql.exec("CREATE TRIGGER fail_confirm_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'test audit failure'); END;");
 await assert.rejects(run());assert.equal(puts,1);assert.equal(x.count("media_assets"),0);assert.equal(x.count("audit_events"),2);assert.equal(x.sql.prepare("SELECT state FROM piner_post_attachments").get()!.state,"RESERVED");
 assert.equal((await x.service.detail(x.ctx,x.principal,x.a,x.input.postId)).version,2);x.sql.close();
});

async function setupReadyAttachment(){
 const x=await setupReservation(),r=await x.reserve();const storage={putReserved:()=>Promise.resolve({etag:"etag",version:"version"})};
 const confirm=new PostAttachmentConfirmationService(x.db,x.service,storage,"private-bucket");
 const input={...x.input,attachmentId:r.attachment.id,expectedPostVersion:2,expectedAttachmentVersion:1,idempotencyKey:"confirm-command-0001"};
 await confirm.confirm(x.ctx,x.principal,input);
 const scope={centerId:x.a,postId:x.input.postId,attachmentId:r.attachment.id};
 const revokeInput={...scope,expectedPostVersion:3,expectedAttachmentVersion:2,idempotencyKey:"revoke-command-00001"};
 return {...x,scope,revokeInput};
}
void test("PAP2173 preview read-only; revoke archives asset, replay and denies bytes",async()=>{
 const x=await setupReadyAttachment();let reads=0;
 const svc=new PostAttachmentAccessService(x.db,x.service,{readPinned:()=>{reads++;return Promise.resolve(x.input.body.slice(0));}},"private-bucket");
 const result=await svc.preview(x.ctx,x.principal,x.scope);assert.equal(result.mimeType,"image/png");assert.deepEqual(result.bytes,x.input.body);
 await assert.rejects(svc.preview(x.ctx,x.principal,{...x.scope,centerId:x.b}),isStatus(403));assert.equal(reads,1);
 const removed=await svc.revoke(x.ctx,x.principal,x.revokeInput);assert.equal(removed.attachment.state,"REVOKED");assert.equal(removed.committedPostVersion,4);
 assert.equal(x.sql.prepare("SELECT status FROM media_assets").get()!.status,"archived");
 assert.equal((await svc.revoke(x.ctx,x.principal,x.revokeInput)).replayed,true);assert.equal(x.count("audit_events"),4);
 await assert.rejects(svc.preview(x.ctx,x.principal,x.scope),isStatus(404));assert.equal(reads,1);x.sql.close();
});
void test("PAP2173 preview rechecks revoke during slow storage read",async()=>{
 const x=await setupReadyAttachment();
 const preview=new PostAttachmentAccessService(x.db,x.service,{readPinned:async()=>{await preview.revoke(x.ctx,x.principal,x.revokeInput);return x.input.body.slice(0);}},"private-bucket");
 await assert.rejects(preview.preview(x.ctx,x.principal,x.scope),isStatus(404));x.sql.close();
});
void test("PAP2173 revoke audit rollback restores canonical ready and parent version",async()=>{
 const x=await setupReadyAttachment(),svc=new PostAttachmentAccessService(x.db,x.service,{readPinned:()=>Promise.resolve(x.input.body)},"private-bucket");
 x.sql.exec("CREATE TRIGGER fail_revoke_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'test audit failure'); END;");
 await assert.rejects(svc.revoke(x.ctx,x.principal,x.revokeInput));
 assert.equal(x.sql.prepare("SELECT status FROM media_assets").get()!.status,"ready");assert.equal(x.sql.prepare("SELECT state FROM piner_post_attachments").get()!.state,"READY");assert.equal((await x.service.detail(x.ctx,x.principal,x.a,x.input.postId)).version,3);x.sql.close();
});
void test("PAP2173 confirm concurrent matching key commits exactly one asset and receipt",async()=>{
 const x=await setupReservation(),r=await x.reserve(),storage={putReserved:()=>Promise.resolve({etag:"etag",version:"version"})},svc=new PostAttachmentConfirmationService(x.db,x.service,storage,"private-bucket");
 const input={...x.input,attachmentId:r.attachment.id,expectedPostVersion:2,expectedAttachmentVersion:1,idempotencyKey:"confirm-command-0001"};
 const both=await Promise.all([svc.confirm(x.ctx,x.principal,input),svc.confirm(x.ctx,x.principal,input)]);
 assert.equal(both.filter(v=>v.replayed).length,1);assert.equal(x.count("media_assets"),1);assert.equal(x.count("audit_events"),3);x.sql.close();
});
void test("PAP2173 expiry during storage write cannot confirm or publish asset",async()=>{
 const x=await setupReservation(),r=await x.reserve();let time=new Date(r.attachment.expiresAt);time=new Date(time.getTime()-1000);
 const storage={putReserved:()=>{time=new Date(r.attachment.expiresAt);return Promise.resolve({etag:"etag",version:"version"});}};
 const svc=new PostAttachmentConfirmationService(x.db,x.service,storage,"private-bucket",()=>time);
 await assert.rejects(svc.confirm(x.ctx,x.principal,{...x.input,attachmentId:r.attachment.id,expectedPostVersion:2,expectedAttachmentVersion:1,idempotencyKey:"confirm-command-0001"}),isStatus(409));
 assert.equal(x.count("media_assets"),0);assert.equal(x.sql.prepare("SELECT state FROM piner_post_attachments").get()!.state,"RESERVED");x.sql.close();
});

void test("PAP2173 internal expiry releases abandoned slot with system audit, no user actor fabrication",async()=>{
 const x=await setupReservation(),r=await x.reserve();let time=new Date(r.attachment.expiresAt);
 const svc=new PostAttachmentCleanupService(x.db,{deleteAbandoned:()=>Promise.resolve()},"private-bucket",()=>time);
 const system={requestId:createCanonicalId<"request">(),environment:"development" as const};
 await assert.rejects(svc.expire(x.ctx,r.attachment.id));
 time=new Date(time.getTime()-1);assert.equal(await svc.expire(system,r.attachment.id),false);
 time=new Date(r.attachment.expiresAt);assert.equal(await svc.expire(system,r.attachment.id),true);
 assert.equal(await svc.expire(system,r.attachment.id),false);
 assert.equal(x.sql.prepare("SELECT state FROM piner_post_attachments").get()!.state,"REVOKED");
 const audit=x.sql.prepare("SELECT actor_type,actor_id FROM audit_events WHERE action='piner.post.attachment_expired'").get()!;
 assert.equal(audit.actor_type,"system");assert.equal(audit.actor_id,null);
 assert.equal((await x.service.detail(x.ctx,x.principal,x.a,x.input.postId)).version,3);
 x.sql.close();
});
void test("PAP2173 cleanup never purges live, confirmed, young or canonically referenced objects",async()=>{
 const x=await setupReservation(),r=await x.reserve();let time=new Date(r.attachment.expiresAt),deletes=0;
 const svc=new PostAttachmentCleanupService(x.db,{deleteAbandoned:()=>{deletes++;return Promise.resolve();}},"private-bucket",()=>time);
 const system={requestId:createCanonicalId<"request">(),environment:"development" as const};
 assert.equal(await svc.purgeAbandoned(system,r.attachment.id),false);await svc.expire(system,r.attachment.id);
 assert.equal(await svc.purgeAbandoned(system,r.attachment.id),false);
 time=new Date(time.getTime()+86400000);assert.equal(await svc.purgeAbandoned(system,r.attachment.id),true);
 assert.equal(await svc.purgeAbandoned(system,r.attachment.id),true);assert.equal(deletes,2);
 // Simulate pre-existing inconsistent metadata in an isolated SQLite test only.
 x.sql.exec("DROP TRIGGER piner_post_media_namespace_insert");
 const asset=createCanonicalId();x.sql.prepare("INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,byte_size,checksum_sha256,status,created_at,updated_at,delivery_class) VALUES(?,'r2','private-bucket',?,'image/png',1,?,'ready',?,?,'PROTECTED_MEMBER')").run(asset,"piner/posts/"+r.attachment.id,"a".repeat(64),time.toISOString(),time.toISOString());
 assert.equal(await svc.purgeAbandoned(system,r.attachment.id),false);assert.equal(deletes,2);x.sql.close();
 const ready=await setupReadyAttachment();const access=new PostAttachmentAccessService(ready.db,ready.service,{readPinned:()=>Promise.resolve(ready.input.body)},"private-bucket");
 await access.revoke(ready.ctx,ready.principal,ready.revokeInput);
 const cleanup=new PostAttachmentCleanupService(ready.db,{deleteAbandoned:()=>{deletes++;return Promise.resolve();}},"private-bucket",()=>new Date(Date.now()+172800000));
 assert.equal(await cleanup.purgeAbandoned(system,ready.scope.attachmentId),false);assert.equal(deletes,2);ready.sql.close();
});
void test("PAP2173 expired reservation audit failure rolls back parent and state",async()=>{
 const x=await setupReservation(),r=await x.reserve();
 const svc=new PostAttachmentCleanupService(x.db,{deleteAbandoned:()=>Promise.resolve()},"private-bucket",()=>new Date(r.attachment.expiresAt));
 const system={requestId:createCanonicalId<"request">(),environment:"development" as const};
 x.sql.exec("CREATE TRIGGER fail_expire_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'test audit failure'); END;");
 await assert.rejects(svc.expire(system,r.attachment.id));
 assert.equal(x.sql.prepare("SELECT state FROM piner_post_attachments").get()!.state,"RESERVED");assert.equal((await x.service.detail(x.ctx,x.principal,x.a,x.input.postId)).version,2);x.sql.close();
});

void test("PAP2173 media list/count only ready authorized attachments, no storage internals",async()=>{
 const x=await setupReadyAttachment(),svc=new PostAttachmentAccessService(x.db,x.service,{readPinned:()=>Promise.resolve(x.input.body)},"private-bucket");
 const listed=await svc.list(x.ctx,x.principal,x.a,x.input.postId);
 assert.equal(listed.mediaCount,1);assert.equal(listed.attachments[0]?.id,x.scope.attachmentId);
 assert.equal((await x.service.detail(x.ctx,x.principal,x.a,x.input.postId)).mediaCount,1);
 assert.equal((await x.service.list(x.ctx,x.principal,x.a)).posts[0]?.mediaCount,1);
 assert.ok(!JSON.stringify(listed).includes("private-bucket"));assert.ok(!JSON.stringify(listed).includes("checksum"));assert.ok(!JSON.stringify(listed).includes("mediaAssetId"));
 await assert.rejects(svc.list(x.ctx,x.principal,x.b,x.input.postId),isStatus(403));
 await svc.revoke(x.ctx,x.principal,x.revokeInput);
 assert.equal((await svc.list(x.ctx,x.principal,x.a,x.input.postId)).mediaCount,0);
 assert.equal((await x.service.detail(x.ctx,x.principal,x.a,x.input.postId)).mediaCount,0);
 x.sql.close();
});

void test("PAP2173 private dispatcher exact media lifecycle, rejects foreign scope and body fields",async()=>{
 const x=await setupReservation(),objects=new Map<string,ArrayBuffer>();
 const bucket={put:(key:string,bytes:ArrayBuffer)=>{if(objects.has(key))return Promise.resolve(null);objects.set(key,bytes.slice(0));return Promise.resolve({etag:"etag",version:"version"});},get:(key:string)=>{const stored=objects.get(key);if(!stored)return Promise.resolve(null);const data=stored.slice(0);return Promise.resolve({size:data.byteLength,httpMetadata:{contentType:"image/png"},etag:"etag",version:"version",body:new ReadableStream<Uint8Array>({start(c){c.enqueue(new Uint8Array(data));c.close();}})});}} as unknown as R2Bucket;
 const env={DB:x.db,MEMBER_MEDIA:bucket,MEMBER_MEDIA_BUCKET_IDENTITY:"private-bucket"} as unknown as Env;
 const root="learning/piner-posts/"+x.input.postId+"/attachments",query="?centerId="+x.a;
 const run=(request:Parameters<typeof dispatchBoPostDraft>[4])=>dispatchBoPostDraft(env,x.ctx,{} as AccessService,x.principal,request,x.service);
 const input={expectedPostVersion:1,mimeType:"image/png",bytes:x.input.body};
 await assert.rejects(run({method:"POST",path:root+query,body:{...input,objectKey:"anything"},idempotencyKey:"reserve-transport-001"}),isStatus(400));
 await assert.rejects(run({method:"POST",path:root+"?centerId="+x.b,body:input,idempotencyKey:"reserve-transport-001"}),isStatus(403));
 const reserved=await run({method:"POST",path:root+query,body:input,idempotencyKey:"reserve-transport-001"});
 assert.equal(reserved?.status,201);const result=reserved?.body as {data:{attachment:{id:string}}};const id=result.data.attachment.id;assert.equal(objects.size,0);
 const confirm=await run({method:"POST",path:root+"/"+id+"/confirm"+query,body:{...input,expectedPostVersion:2,expectedAttachmentVersion:1},idempotencyKey:"confirm-transport-001"});
 assert.equal(confirm?.status,200);assert.equal(objects.size,1);
 const preview=await run({method:"GET",path:root+"/"+id+"/preview"+query});
 assert.equal(preview?.status,200);assert.deepEqual(Buffer.from((preview?.body as {data:{bytesBase64:string}}).data.bytesBase64,"base64"),Buffer.from(x.input.body));
 assert.equal((await run({method:"GET",path:root+query}))?.status,200);
 await assert.rejects(run({method:"GET",path:root+"/"+id+"/preview"+query+"&centerId="+x.b}),isStatus(400));
 await assert.rejects(run({method:"GET",path:root+"/"+id+"/preview"+query,body:{}}),isStatus(400));
 await assert.rejects(run({method:"POST",path:root+"/"+id+"/preview"+query,body:{}}),isStatus(405));
 assert.equal((await run({method:"POST",path:root+"/"+id+"/revoke"+query,body:{expectedPostVersion:3,expectedAttachmentVersion:2},idempotencyKey:"revoke-transport-001"}))?.status,200);
 await assert.rejects(run({method:"GET",path:root+"/"+id+"/preview"+query}),isStatus(404));x.sql.close();
});

void test("PAP2173 Post canonical media hidden from generic media, Syllabus list/preview and Practice usability",async()=>{
 const x=await setupReadyAttachment(),asset=x.sql.prepare("SELECT id,object_key FROM media_assets").get()!;
 const assetId=parseCanonicalId<"media_asset">(String(asset.id));
 const generic=new MediaAssetService(x.db);assert.equal(await generic.get(assetId),null);
 // Minimal isolated adjunct tables used by the legacy list query; no live DB.
 x.sql.exec("CREATE TABLE IF NOT EXISTS command_receipts(subject_id TEXT,command_scope TEXT,result_json TEXT,completed_at TEXT); CREATE TABLE IF NOT EXISTS practice_media_bindings(media_asset_id TEXT);");
 const reads={get:()=>{throw new Error("must not read Post object through another domain");}};
 const syllabus=new SyllabusWorksheetMediaService(x.db,null,reads,"private-bucket");
 assert.equal((await syllabus.listSelectable()).length,0);
 await assert.rejects(syllabus.preview(assetId),isStatus(400));
 const usability=new ProtectedMemberMediaUsabilityService(generic,reads,"private-bucket");
 await assert.rejects(usability.requireUsable(assetId),isStatus(404));
 const ordinary=createCanonicalId<"media_asset">();x.sql.prepare("INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,byte_size,checksum_sha256,status,created_at,updated_at,delivery_class) VALUES(?,'r2','private-bucket',?,'image/png',1,?,'ready',?,?,'PROTECTED_MEMBER')").run(ordinary,"syllabus/f1/ordinary","a".repeat(64),new Date().toISOString(),new Date().toISOString());
 assert.equal((await generic.get(ordinary))?.id,ordinary);assert.equal((await syllabus.listSelectable())[0]?.mediaAssetId,ordinary);
 const ordinaryAsset=await generic.get(ordinary);const injected={get:()=>Promise.resolve({...(ordinaryAsset!),id:assetId,objectKey:String(asset.object_key),bucket:"private-bucket",mimeType:"image/png",status:"ready" as const,deliveryClass:"PROTECTED_MEMBER" as const})};
 await assert.rejects(new ProtectedMemberMediaUsabilityService(injected,reads,"private-bucket").requireUsable(assetId),isStatus(404));
 x.sql.close();
});

void test("PAP2173 bounded sweep pages expired reservations and reconciles late writes without absent-object audit",async()=>{
 const x=await setupReservation();let time=new Date(),putBack=0;
 const r1=await x.reserve(),r2=await x.reserve({expectedPostVersion:2,idempotencyKey:"reserve-command-0002"});
 time=new Date(Math.max(Date.parse(r1.attachment.expiresAt),Date.parse(r2.attachment.expiresAt)));
 const objects=new Set<string>([r1.attachment.id]);
 const storage={deleteAbandoned:(id:string)=>Promise.resolve(objects.delete(id))};
 const svc=new PostAttachmentCleanupService(x.db,storage,"private-bucket",()=>time),system={requestId:createCanonicalId<"request">(),environment:"development" as const};
 const first=await svc.sweep(system,1);assert.equal(first.examined,1);assert.equal(first.expired,1);assert.ok(first.nextAfterId);
 const second=await svc.sweep(system,1,first.nextAfterId);assert.equal(second.expired,1);assert.equal(second.nextAfterId,null);
 time=new Date(time.getTime()+86400000);const page=await svc.sweep(system,20);assert.equal(page.purged,1);assert.equal(page.skipped,1);assert.equal(page.failed,0);
 const audits=x.count("audit_events");assert.equal((await svc.sweep(system,20)).purged,0);assert.equal(x.count("audit_events"),audits);
 objects.add(r1.attachment.id);putBack++;assert.equal(putBack,1);assert.equal((await svc.sweep(system,20)).purged,1);
 await assert.rejects(svc.sweep(system,51));await assert.rejects(svc.sweep(x.ctx));
 x.sql.close();
});

void test("PAP2173 leased cleanup cursor advances and busy lease is never overwritten",async()=>{
 const x=await setupReservation(),r=await x.reserve();let time=new Date(r.attachment.expiresAt);
 const system={requestId:createCanonicalId<"request">(),environment:"development" as const},storage={deleteAbandoned:()=>Promise.resolve(false)};
 x.sql.prepare("INSERT INTO piner_post_cleanup_cursor(bucket,lease_token,lease_until) VALUES(?,?,?)").run("private-bucket","other",new Date(time.getTime()+1000).toISOString());
 assert.deepEqual(await runPostCleanupPage(system,x.db,storage,"private-bucket",()=>time),{status:"busy"});
 assert.equal(x.sql.prepare("SELECT state FROM piner_post_attachments").get()!.state,"RESERVED");
 time=new Date(time.getTime()+1001);
 const result=await runPostCleanupPage(system,x.db,storage,"private-bucket",()=>time);assert.equal(result.status,"processed");if(result.status==="processed")assert.equal(result.expired,1);
 assert.equal(x.sql.prepare("SELECT lease_token FROM piner_post_cleanup_cursor").get()!.lease_token,null);
 await assert.rejects(runPostCleanupPage({...system,environment:"production"},x.db,storage,"private-bucket",()=>time));
 await assert.rejects(runPostCleanupPage(x.ctx,x.db,storage,"private-bucket",()=>time));
 x.sql.close();
});

void test("PAP2173 scheduled boundary ignores nonstaging and unrelated cron, fails closed on missing binding",async()=>{
 const forbidden=()=>{throw new Error("unexpected DB access");};
 const envFor=(environment:string)=>({APP_ENV:environment,get DB(){return forbidden();}} as unknown as Env);
 await runScheduledPostCleanup(POST_CLEANUP_CRON,envFor("production"));
 await runScheduledPostCleanup(POST_CLEANUP_CRON,envFor("development"));
 await runScheduledPostCleanup("* * * * *",envFor("staging"));
 await assert.rejects(runScheduledPostCleanup(POST_CLEANUP_CRON,envFor("staging")),/binding mismatch/);
 const x=setup(),r2={head:()=>{throw new Error("unexpected R2 access");}} as unknown as R2Bucket;
 await assert.rejects(runScheduledPostCleanup(POST_CLEANUP_CRON,{APP_ENV:"staging",DB:x.db,MEMBER_MEDIA:r2,MEMBER_MEDIA_BUCKET_IDENTITY:"wrong-bucket"} as unknown as Env),/binding mismatch/);
 assert.equal(x.count("piner_post_cleanup_cursor"),0);
 await runScheduledPostCleanup(POST_CLEANUP_CRON,{APP_ENV:"staging",DB:x.db,MEMBER_MEDIA:r2,MEMBER_MEDIA_BUCKET_IDENTITY:"pino-member-media-staging"} as unknown as Env);
 assert.equal(x.count("piner_post_cleanup_cursor"),1);
 assert.deepEqual({...x.sql.prepare("SELECT after_id,lease_token,lease_until FROM piner_post_cleanup_cursor").get()},{after_id:null,lease_token:null,lease_until:null});
 assert.equal(x.count("audit_events"),0);
 x.sql.close();
});

void test("PAP-2380 atomic submit: ordered snapshot, replay, CAS and locked attachments",async()=>{
 const x=setup();x.sql.exec(readFileSync(new URL("../docs/features/approved/pap2384-post-workflow-migration-draft.sql",import.meta.url),"utf8").split("-- PAP-2382 / PNR-APP-HUB. UNNUMBERED rehearsal after PAP-2380; not deployable.")[0]!);
 const created=await x.create({caption:"Caption"}),post=created.post.id;
 const reserve=new PostAttachmentReservationService(x.db,x.service,"private-bucket");
 let puts=0;
 const confirm=new PostAttachmentConfirmationService(x.db,x.service,{putReserved:()=>{puts++;return Promise.resolve({etag:"etag",version:"version"});}},"private-bucket");
 const first=await reserve.reserve(x.ctx,x.principal,{centerId:x.a,postId:post,expectedPostVersion:1,idempotencyKey:"submit-reserve-001",mimeType:"image/png",body:image});
 const firstConfirm={centerId:x.a,postId:post,attachmentId:first.attachment.id,expectedPostVersion:2,expectedAttachmentVersion:1,idempotencyKey:"submit-confirm-001",mimeType:"image/png",body:image};
 await confirm.confirm(x.ctx,x.principal,firstConfirm);
 const second=await reserve.reserve(x.ctx,x.principal,{centerId:x.a,postId:post,expectedPostVersion:3,idempotencyKey:"submit-reserve-002",mimeType:"image/png",body:image});
 const submit={centerId:x.a,postId:post,expectedVersion:5,attachmentIds:[second.attachment.id,first.attachment.id],idempotencyKey:"submit-command-001"};
 await assert.rejects(x.service.submit(x.ctx,x.principal,{...submit,expectedVersion:4}),isStatus(409));
 const secondConfirm={...firstConfirm,attachmentId:second.attachment.id,expectedPostVersion:4,idempotencyKey:"submit-confirm-002"};
 await confirm.confirm(x.ctx,x.principal,secondConfirm);
 await assert.rejects(x.service.submit(x.ctx,x.principal,{...submit,attachmentIds:[first.attachment.id]}),isStatus(409));
 await assert.rejects(x.service.submit(x.ctx,x.principal,{...submit,attachmentIds:[first.attachment.id,first.attachment.id]}),isStatus(400));
 x.sql.exec("CREATE TRIGGER fail_submit_audit BEFORE INSERT ON audit_events WHEN NEW.action='piner.post.submitted' BEGIN SELECT RAISE(ABORT,'test audit failure'); END;");
 await assert.rejects(x.service.submit(x.ctx,x.principal,submit));assert.equal(x.count("piner_post_submissions"),0);
 assert.equal((await x.service.detail(x.ctx,x.principal,x.a,post)).status,"DRAFT");
 x.sql.exec("DROP TRIGGER fail_submit_audit");
 const results=await Promise.all([x.service.submit(x.ctx,x.principal,submit),x.service.submit(x.ctx,x.principal,submit)]);
 assert.equal(results.filter(r=>r.replayed).length,1);assert.equal(results[0].post.status,"PENDING_APPROVAL");assert.equal(results[0].committedVersion,6);
 assert.deepEqual(x.sql.prepare("SELECT attachment_id FROM piner_post_submission_media ORDER BY position").all().map(r=>r.attachment_id),submit.attachmentIds);
 assert.equal(x.sql.prepare("SELECT count(*) n FROM audit_events WHERE action='piner.post.submitted'").get()!.n,1);
 assert.equal(x.sql.prepare("SELECT count(*) n FROM piner_post_draft_receipts WHERE action='SUBMIT'").get()!.n,1);
 await assert.rejects(x.service.submit(x.ctx,x.principal,{...submit,attachmentIds:[...submit.attachmentIds].reverse()}),isStatus(409));
 await assert.rejects(x.service.edit(x.ctx,x.principal,{centerId:x.a,postId:post,expectedVersion:6,caption:"new",idempotencyKey:"submit-edit-00001"}),isStatus(409));
 await assert.rejects(reserve.reserve(x.ctx,x.principal,{centerId:x.a,postId:post,expectedPostVersion:6,idempotencyKey:"submit-reserve-003",mimeType:"image/png",body:image}),isStatus(409));
 assert.equal((await confirm.confirm(x.ctx,x.principal,secondConfirm)).replayed,true);assert.equal(puts,2);
 x.readOnly();await assert.rejects(x.service.submit(x.ctx,x.principal,submit),isStatus(403));x.sql.close();
});
