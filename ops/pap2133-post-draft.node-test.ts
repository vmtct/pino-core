/** PAP-2133 real SQL transaction regression; isolated SQLite, no runtime grants. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {dispatchBoPostDraft} from "../src/transport/bo/piner-post-draft-transport";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import {PostDraftService} from "../src/modules/piner-post/application/post-draft-service";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import type {RequestContext} from "../src/app/request-context";
const isStatus=(status:number)=>(e:unknown)=>{assert.equal((e as {httpStatus:number}).httpStatus,status);return true;};
function setup(){
 const sql=new DatabaseSync(":memory:");sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE student_profiles(id TEXT PRIMARY KEY,display_name TEXT,status TEXT);CREATE TABLE centers(id TEXT PRIMARY KEY,display_name TEXT,status TEXT);CREATE TABLE access_users(id TEXT PRIMARY KEY);CREATE TABLE student_center_affiliations(student_profile_id TEXT PRIMARY KEY,center_id TEXT);CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER);");
 sql.exec(readFileSync(new URL("../migrations/0191_piner_private_post_drafts.sql",import.meta.url),"utf8"));
 const actor=createCanonicalId<"access_user">(),a=createCanonicalId<"center">(),b=createCanonicalId<"center">(),s=createCanonicalId<"student_profile">(),t=createCanonicalId<"student_profile">();
 sql.prepare("INSERT INTO access_users VALUES(?)").run(actor);
 for(const [center,student,name] of [[a,s,"A"],[b,t,"B"]] as const){sql.prepare("INSERT INTO centers VALUES(?,?,'active')").run(center,name);sql.prepare("INSERT INTO student_profiles VALUES(?,?,'ACTIVE')").run(student,"QA "+name);sql.prepare("INSERT INTO student_center_affiliations VALUES(?,?)").run(student,center);}
 class Stmt{constructor(readonly query:string,readonly args:unknown[]=[]){}
 bind(...args:unknown[]){return new Stmt(this.query,args)}
 first<T>():Promise<T|null>{return Promise.resolve((sql.prepare(this.query).get(...this.args as never[])??null) as T|null)}
 all<T>(){return Promise.resolve({results:sql.prepare(this.query).all(...this.args as never[]) as T[]})}
 }
 const db={prepare:(q:string)=>new Stmt(q),batch:(stmts:Stmt[])=>{sql.exec("BEGIN IMMEDIATE");try{const out=stmts.map(x=>sql.prepare(x.query).run(...x.args as never[]));sql.exec("COMMIT");return Promise.resolve(out)}catch(e){sql.exec("ROLLBACK");return Promise.reject(e instanceof Error?e:new Error(String(e)))}}} as unknown as D1Database;
 const principal:AccessPrincipal={userId:actor,staffMemberId:null,externalProvider:"cloudflare_access",externalSubject:"qa",email:"qa@example.invalid"};
 const ctx:RequestContext={requestId:createCanonicalId<"request">(),environment:"development",actor:{actorType:"user",actorId:actor,subject:"qa"}};
 let allowed=true,write=true,global=false,actualFounder=false;
 const access={validatePrincipal:()=>allowed?Promise.resolve():Promise.reject(new Error("revoked")),getAuthorizedBoFeatureCenterScope:(_p:unknown,permission:string)=>Promise.resolve({global,centerIds:permission.endsWith(".view")||write?[a]:[]}),getAuthorizedCenterScope:(_p:unknown,permission:string)=>Promise.resolve({global,centerIds:permission.endsWith(".view")||write?[a]:[]}),hasFounderCenterAuthority:()=>Promise.resolve(actualFounder),authorizeSurface:async()=>{},authorize:async()=>{}} as unknown as ConstructorParameters<typeof PostDraftService>[1];
 const service=new PostDraftService(db,access);
 const create=(over:Partial<{centerId:string;studentId:string;caption:string;idempotencyKey:string}>={})=>service.create(ctx,principal,{centerId:a,studentId:s,idempotencyKey:"create-command-0001",...over});
 const count=(table:string)=>Number(sql.prepare("SELECT COUNT(*) AS n FROM "+table).get()!.n);
 return {sql,actor,a,b,s,t,ctx,principal,service,create,count,revoke:()=>{allowed=false},readOnly:()=>{write=false},globalGrant:()=>{global=true},founder:()=>{global=true;actualFounder=true}};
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
