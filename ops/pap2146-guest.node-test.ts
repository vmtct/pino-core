/** PAP-2146 / PAP-2157: real isolated SQLite candidate; never touches live D1. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {MyTimeGuestService} from "../src/modules/identity/application/mytime-guest-service";
import {dispatchBoMyTimeGuest} from "../src/transport/bo/mytime-guest-transport";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import type {RequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
const status=(code:number)=>(e:unknown)=>{assert.equal((e as {httpStatus:number}).httpStatus,code);return true;};
function setup(){
 const sql=new DatabaseSync(":memory:");
 sql.exec("PRAGMA foreign_keys=ON;CREATE TABLE persons(id TEXT PRIMARY KEY,created_at TEXT,updated_at TEXT,version INTEGER);CREATE TABLE centers(id TEXT PRIMARY KEY,display_name TEXT,status TEXT);CREATE TABLE access_users(id TEXT PRIMARY KEY);CREATE TABLE audit_events(id TEXT PRIMARY KEY,occurred_at TEXT,request_id TEXT,actor_type TEXT,actor_id TEXT,action TEXT,subject_type TEXT,subject_id TEXT,outcome TEXT,environment TEXT,payload_json TEXT CHECK(json_valid(payload_json)),schema_version INTEGER);");
 sql.exec(readFileSync(new URL("../migrations/0193_mytime_guest_profiles.sql",import.meta.url),"utf8"));
 const actor=createCanonicalId<"access_user">(),a=createCanonicalId<"center">(),b=createCanonicalId<"center">();
 sql.prepare("INSERT INTO access_users VALUES(?)").run(actor);
 for(const [id,name] of [[a,"A"],[b,"B"]])sql.prepare("INSERT INTO centers VALUES(?,?,'active')").run(id!,name!);
 const extraSchema="CREATE TABLE parent_users(id TEXT PRIMARY KEY,status TEXT,display_name TEXT);CREATE TABLE parent_contact_identifiers(id TEXT PRIMARY KEY,parent_user_id TEXT,identifier_type TEXT,retired_at TEXT,normalized_value TEXT,is_primary INTEGER,verified_at TEXT);CREATE TABLE student_profiles(id TEXT PRIMARY KEY,status TEXT);CREATE TABLE guardian_relationships(parent_user_id TEXT,student_id TEXT,status TEXT,effective_from TEXT,effective_until_exclusive TEXT);CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT);CREATE TABLE subscriptions(id TEXT PRIMARY KEY,student_profile_id TEXT,lifecycle TEXT);CREATE TABLE running_classes(id TEXT PRIMARY KEY,center_id TEXT);CREATE TABLE enrollments(subscription_id TEXT,running_class_id TEXT,effective_from_local_date TEXT,effective_until_exclusive_local_date TEXT);";
 sql.exec(extraSchema);
 sql.exec(readFileSync(new URL("../migrations/0173_parent_center_affiliations.sql",import.meta.url),"utf8"));
 sql.exec(readFileSync(new URL("../migrations/0196_mytime_guest_intake.sql",import.meta.url),"utf8"));
 class Stmt{constructor(readonly query:string,readonly args:unknown[]=[]){}
  bind(...args:unknown[]){return new Stmt(this.query,args);}
  first<T>():Promise<T|null>{return Promise.resolve((sql.prepare(this.query).get(...this.args as never[])??null) as T|null);}
  all<T>(){return Promise.resolve({results:sql.prepare(this.query).all(...this.args as never[]) as T[]});}
 }
 const db={prepare:(q:string)=>new Stmt(q),batch:(stmts:Stmt[])=>{sql.exec("BEGIN IMMEDIATE");try{const out=stmts.map(x=>sql.prepare(x.query).run(...x.args as never[]));sql.exec("COMMIT");return Promise.resolve(out);}catch(e){sql.exec("ROLLBACK");return Promise.reject(e instanceof Error?e:new Error(String(e)));}}} as unknown as D1Database;
 const p:AccessPrincipal={userId:actor,staffMemberId:null,externalProvider:"cloudflare_access",externalSubject:"qa",email:"qa@example.invalid"};
 const ctx:RequestContext={requestId:createCanonicalId<"request">(),environment:"development",actor:{actorType:"user",actorId:actor,subject:"qa"}};
 let allowed=true,write=true,global=false,founder=false,bo=true,audit=true;
 const scoped=(_p:unknown,permission:string)=>Promise.resolve({global,centerIds:permission.endsWith(".view")||write?[a]:[]});
 const access={validatePrincipal:()=>allowed?Promise.resolve():Promise.reject(new Error("revoked")),getAuthorizedBoFeatureCenterScope:scoped,getAuthorizedCenterScope:scoped,hasFounderCenterAuthority:()=>Promise.resolve(founder),authorizeSurface:()=>bo?Promise.resolve():Promise.reject(new Error("surface denied")),authorize:(_p:unknown,permission:string)=>permission==="access.audit.view"&&!audit?Promise.reject(new Error("audit denied")):Promise.resolve()} as unknown as ConstructorParameters<typeof MyTimeGuestService>[1];
 const service=new MyTimeGuestService(db,access,()=>new Date("2026-11-18T07:00:00Z"),ids=>Promise.resolve(new Map(ids.map(i=>[i,"QA Actor"]))));
 const create=(fields:unknown={category:"ADULT",name:"QA Guest",gender:"FEMALE",phone:"0900000001"},idempotencyKey="guest-create-00001",centerId:string=a)=>service.create(ctx,p,{centerId,fields,idempotencyKey});
 const edit=(guestId:string,expectedVersion:number,fields:unknown,idempotencyKey="guest-update-00001")=>service.edit(ctx,p,{centerId:a,guestId,expectedVersion,fields,idempotencyKey});
 const count=(table:string)=>Number(sql.prepare("SELECT COUNT(*) AS n FROM "+table).get()!.n);
 return {sql,actor,a,b,p,ctx,service,create,edit,count,revoke:()=>{allowed=false;},readOnly:()=>{write=false;},globalGrant:()=>{global=true;},founder:()=>{global=true;founder=true;},noBo:()=>{bo=false;},noAudit:()=>{audit=false;}};
}
void test("explicit intake, Person link, audit, replay and no automatic phone merge",async()=>{const x=setup();try{
 const r=await x.create({category:"ADULT",name:"QA Guest",gender:"FEMALE",phone:"0900000001"});assert.equal(r.guest.name,"QA Guest");assert.equal(r.guest.createdBy,"QA Actor");assert.equal(r.guest.centerName,"A");assert.equal(r.committedVersion,1);
 assert.equal((await x.create({category:"ADULT",name:"QA Guest",gender:"FEMALE",phone:"0900000001"})).guest.id,r.guest.id);assert.equal(x.count("persons"),1);assert.equal(x.count("mytime_guest_profiles"),1);assert.equal(x.count("audit_events"),2);
 await assert.rejects(x.create({category:"ADULT",name:"QA Guest",gender:"FEMALE",phone:"0900000002"}),status(409));
 const another=await x.create({category:"ADULT",name:"QA Guest",gender:"FEMALE",phone:"0900000001"},"guest-create-00002");assert.notEqual(another.guest.personId,r.guest.personId);
 assert.equal(x.count("persons"),2);assert.equal((await x.service.list(x.ctx,x.p,x.a,{limit:1})).guests.length,1);
 assert.equal(x.sql.prepare("SELECT count(*) AS n FROM mytime_guest_profiles g JOIN persons p ON p.id=g.person_id").get()!.n,2);
 assert.equal(x.sql.prepare("SELECT count(*) AS n FROM audit_events WHERE payload_json LIKE '%0900000001%'").get()!.n,0);
 assert.deepEqual(x.sql.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{x.sql.close();}});
void test("CAS, replay, explicit clear, immutable identity and receipt",async()=>{const x=setup();try{
 const r=await x.create(),id=r.guest.id;const updated=await x.edit(id,1,{name:"New",email:"qa@example.invalid"});assert.equal(updated.guest.version,2);
 assert.equal((await x.edit(id,1,{email:"qa@example.invalid",name:"New"})).replayed,true);
 await assert.rejects(x.edit(id,1,{name:"different"}),status(409));await assert.rejects(x.edit(id,1,{name:"stale"},"guest-update-00002"),status(409));
 await assert.rejects(x.edit(id,2,{name:null},"guest-invalid-clear-01"),status(400));assert.equal((await x.edit(id,2,{email:null},"guest-update-00003")).guest.email,null);
 assert.equal(x.count("audit_events"),4);assert.equal(x.count("mytime_guest_receipts"),3);
 assert.throws(()=>x.sql.prepare("UPDATE mytime_guest_profiles SET center_id=? WHERE id=?").run(x.b,id));assert.throws(()=>x.sql.prepare("DELETE FROM mytime_guest_profiles WHERE id=?").run(id));assert.throws(()=>x.sql.exec("UPDATE mytime_guest_receipts SET committed_version=9"));
 }finally{x.sql.close();}});
void test("atomic audit failure rolls back both Person and Guest and update",async()=>{const x=setup();try{
 x.sql.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'test audit failure'); END;");
 await assert.rejects(x.create());for(const table of ["persons","mytime_guest_profiles","mytime_guest_receipts","audit_events"])assert.equal(x.count(table),0);
 x.sql.exec("DROP TRIGGER fail_audit");const r=await x.create();x.sql.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'test audit failure'); END;");
 await assert.rejects(x.edit(r.guest.id,1,{name:"fail"}));assert.equal((await x.service.detail(x.ctx,x.p,x.a,r.guest.id)).version,1);assert.equal(x.count("audit_events"),2);assert.equal(x.count("mytime_guest_receipts"),1);
 }finally{x.sql.close();}});
void test("concurrent replay and one CAS winner",async()=>{const x=setup();try{const rs=await Promise.all([x.create(),x.create()]);const id=rs[0].guest.id;assert.equal(rs[1].guest.id,id);assert.equal(x.count("persons"),1);
 const edits=await Promise.allSettled([x.edit(id,1,{name:"First"},"guest-update-00002"),x.edit(id,1,{name:"Second"},"guest-update-00003")]);assert.equal(edits.filter(e=>e.status==="fulfilled").length,1);assert.equal(edits.filter(e=>e.status==="rejected"&&(e.reason as {httpStatus:number}).httpStatus===409).length,1);assert.equal(x.count("audit_events"),3);assert.equal(x.count("mytime_guest_receipts"),2);
 }finally{x.sql.close();}});
void test("selected Center, read-only, revocation, wrong actor and non-Founder GLOBAL",async()=>{const x=setup();try{await assert.rejects(x.create({},"guest-create-00001",x.b),status(403));const r=await x.create();await assert.rejects(x.service.detail(x.ctx,x.p,x.b,r.guest.id),status(403));x.readOnly();await assert.rejects(x.edit(r.guest.id,1,{name:"denied"}),status(403));x.globalGrant();await assert.rejects(x.service.list(x.ctx,x.p,x.a),status(403));x.founder();assert.equal((await x.service.list(x.ctx,x.p,x.b)).guests.length,0);await assert.rejects(x.service.detail(x.ctx,x.p,x.b,r.guest.id),status(404));await assert.rejects(x.service.list({...x.ctx,actor:{actorType:"public_anonymous"}},x.p,x.a),status(403));x.revoke();await assert.rejects(x.service.list(x.ctx,x.p,x.a));assert.equal(x.count("audit_events"),2);}finally{x.sql.close();}});
void test("exact BO adapter rejects foreign scope, unknown keys, delete and duplicate query",async()=>{const x=setup();try{
 const base="identity/mytime-guests",q="?centerId="+x.a,run=(request:Parameters<typeof dispatchBoMyTimeGuest>[4])=>dispatchBoMyTimeGuest({} as Env,x.ctx,{} as AccessService,x.p,request,x.service);
 assert.equal((await run({method:"POST",path:base+q,body:{category:"ADULT",name:"QA",gender:"MALE",phone:"0900000001"},idempotencyKey:"guest-create-dispatch-01"}))?.status,201);
 const id=(await x.service.list(x.ctx,x.p,x.a)).guests[0]!.id;
 assert.equal((await run({method:"GET",path:base+"/"+id+q}))?.status,200);
 assert.equal((await run({method:"PATCH",path:base+"/"+id+q,body:{expectedVersion:1,note:"QA"},idempotencyKey:"guest-edit-dispatch-001"}))?.status,200);
 await assert.rejects(run({method:"POST",path:base+q,body:{status:"ACTIVE"},idempotencyKey:"guest-create-dispatch-02"}),status(400));
 await assert.rejects(run({method:"GET",path:base+q+"&centerId="+x.b}),status(400));await assert.rejects(run({method:"GET",path:base+q,resource:{centerId:x.b}}),status(400));
 await assert.rejects(run({method:"DELETE",path:base+"/"+id+q}),status(405));await assert.rejects(run({method:"GET",path:base+"/activity"+q}),status(405));
 x.noBo();await assert.rejects(run({method:"GET",path:base+q}));assert.equal(x.count("audit_events"),3);
 }finally{x.sql.close();}});

void test("subject-specific audit history, redacted and separately authorized",async()=>{const x=setup();try{
 const first=await x.create({category:"ADULT",name:"QA Guest",gender:"FEMALE",phone:"0900000001"});const id=first.guest.id;
 await x.edit(id,1,{note:"private contact reference"});
 await x.create({category:"ADULT",name:"Other",gender:"MALE",phone:"0900000002"},"guest-create-00002");
 const run=(request:Parameters<typeof dispatchBoMyTimeGuest>[4])=>dispatchBoMyTimeGuest({} as Env,x.ctx,{} as AccessService,x.p,request,x.service);
 const path="identity/mytime-guests/"+id+"/history?centerId="+x.a;
 const history=await x.service.history(x.ctx,x.p,x.a,id);
 assert.equal(history.events.length,2);assert.ok(history.events.every(e=>e.actorName==="QA Actor"));
 assert.doesNotMatch(JSON.stringify(history),/0900000001|private contact reference|payload_json|actor_id/);
 assert.equal((await run({method:"GET",path}))?.status,200);
 await assert.rejects(run({method:"PATCH",path,body:{expectedVersion:2,name:"No"},idempotencyKey:"guest-update-00002"}),status(405));
 await assert.rejects(x.service.history(x.ctx,x.p,x.b,id),status(403));
 x.noAudit();await assert.rejects(x.service.history(x.ctx,x.p,x.a,id));
 assert.equal((await x.service.detail(x.ctx,x.p,x.a,id)).version,2);
 }finally{x.sql.close();}});
