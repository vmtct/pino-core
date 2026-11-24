/** PAP-2202: real isolated SQLite candidate; never touches live D1. */
import {test} from "node:test";
import {createHash} from "node:crypto";
import {guestFingerprintInput} from "../src/modules/identity/domain/mytime-guest";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {MyTimeGuestService} from "../src/modules/identity/application/mytime-guest-service";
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
 const parent=createCanonicalId<"parent_user">(),foreignParent=createCanonicalId<"parent_user">(),noPhoneParent=createCanonicalId<"parent_user">();
 for(const id of [parent,foreignParent,noPhoneParent])sql.prepare("INSERT INTO parent_users VALUES(?,'ACTIVE','QA Parent')").run(id);
 for(const [parentId,c] of [[parent,a],[foreignParent,b],[noPhoneParent,a]])sql.prepare("INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at) VALUES(?,?,'ACTIVE','BO_STANDALONE_CREATE','qa','2026-11-18T07:00:00Z')").run(parentId!,c!);
 for(const id of [parent,foreignParent])sql.prepare("INSERT INTO parent_contact_identifiers VALUES(?,?,'PHONE',NULL,'+84900000001',1,NULL)").run(createCanonicalId(),id);
 const legacyGuest=createCanonicalId<"mytime_guest">(),legacyPerson=createCanonicalId<"person">(),legacyAt="2026-11-18T07:00:00Z";
 sql.prepare("INSERT INTO persons VALUES(?,?,?,1)").run(legacyPerson,legacyAt,legacyAt);
 sql.prepare("INSERT INTO mytime_guest_profiles(id,person_id,center_id,name,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,?,?,?,?,?,?)").run(legacyGuest,legacyPerson,a,"Legacy",legacyAt,actor,legacyAt,actor,createCanonicalId());
 sql.prepare("INSERT INTO mytime_guest_receipts VALUES(?,?,?,?,?,?,?)").run(actor,a,"CREATE",createHash("sha256").update("legacy-create-replay-key").digest("hex"),createHash("sha256").update(guestFingerprintInput(a,"create",null,null,{name:"Legacy"})).digest("hex"),legacyGuest,1);
 sql.exec(readFileSync(new URL("../migrations/0196_mytime_guest_intake.sql",import.meta.url),"utf8"));
 class Stmt{constructor(readonly query:string,readonly args:unknown[]=[]){}
  bind(...args:unknown[]){return new Stmt(this.query,args);}
  first<T>():Promise<T|null>{return Promise.resolve((sql.prepare(this.query).get(...this.args as never[])??null) as T|null);}
  all<T>(){return Promise.resolve({results:sql.prepare(this.query).all(...this.args as never[]) as T[]});}
 }
 const db={prepare:(q:string)=>new Stmt(q),batch:(stmts:Stmt[])=>{sql.exec("BEGIN IMMEDIATE");try{const out=stmts.map(x=>sql.prepare(x.query).run(...x.args as never[]));sql.exec("COMMIT");return Promise.resolve(out);}catch(e){sql.exec("ROLLBACK");return Promise.reject(e instanceof Error?e:new Error(String(e)));}}} as unknown as D1Database;
 const p:AccessPrincipal={userId:actor,staffMemberId:null,externalProvider:"cloudflare_access",externalSubject:"qa",email:"qa@example.invalid"};
 const ctx:RequestContext={requestId:createCanonicalId<"request">(),environment:"development",actor:{actorType:"user",actorId:actor,subject:"qa"}};
 let allowed=true,write=true,global=false,founder=false,bo=true,audit=true,parentAllowed=true;
 const scoped=(_p:unknown,permission:string)=>Promise.resolve({global,centerIds:(!parentAllowed&&["identity.parent_directory.view","student.profile.view","membership.subscription.view"].includes(permission))?[]:permission.endsWith(".view")||write?[a]:[]});
 const access={validatePrincipal:()=>allowed?Promise.resolve():Promise.reject(new Error("revoked")),getAuthorizedBoFeatureCenterScope:scoped,getAuthorizedCenterScope:scoped,hasFounderCenterAuthority:()=>Promise.resolve(founder),authorizeSurface:()=>bo?Promise.resolve():Promise.reject(new Error("surface denied")),authorize:(_p:unknown,permission:string)=>permission==="access.audit.view"&&!audit?Promise.reject(new Error("audit denied")):Promise.resolve()} as unknown as ConstructorParameters<typeof MyTimeGuestService>[1];
 const service=new MyTimeGuestService(db,access,()=>new Date("2026-11-18T07:00:00Z"),ids=>Promise.resolve(new Map(ids.map(i=>[i,"QA Actor"]))));
 const create=(fields:unknown={name:"QA Guest"},idempotencyKey="guest-create-00001",centerId:string=a)=>service.create(ctx,p,{centerId,fields,idempotencyKey});
 const edit=(guestId:string,expectedVersion:number,fields:unknown,idempotencyKey="guest-update-00001")=>service.edit(ctx,p,{centerId:a,guestId,expectedVersion,fields,idempotencyKey});
 const count=(table:string)=>Number(sql.prepare("SELECT COUNT(*) AS n FROM "+table).get()!.n);
 return {sql,actor,a,b,p,ctx,service,create,edit,count,parent,foreignParent,noPhoneParent,legacyGuest,noParent:()=>{parentAllowed=false;},revoke:()=>{allowed=false;},readOnly:()=>{write=false;},globalGrant:()=>{global=true;},founder:()=>{global=true;founder=true;},noBo:()=>{bo=false;},noAudit:()=>{audit=false;}};
}

const minor=(parentUserId:string)=>({category:"MINOR",name:"QA Minor",gender:"FEMALE",guardian:{parentUserId,relationship:"PARENT"}});
const adult={category:"ADULT",name:"QA Adult",gender:"MALE",phone:"0900000001"};
void test("same canonical writer: adult, minor, real Parent, redaction and receipt replay",async()=>{const x=setup();try{
 const a=await x.create(adult,"adult-valid-create-001"),m=await x.create(minor(x.parent),"minor-valid-create-001");
 assert.equal(a.guest.category,"ADULT");assert.equal(m.guest.category,"MINOR");assert.equal(m.guest.phone,null);
 assert.deepEqual(m.guest.guardian,{parentUserId:x.parent,relationship:"PARENT",displayName:"QA Parent",maskedPhone:"+8••••01",phoneVerified:false});
 const payload=JSON.stringify(m);assert.doesNotMatch(payload,/\+84900000001/);assert.equal(x.count("persons"),3);assert.equal(x.count("parent_users"),3);assert.equal(x.count("student_profiles"),0);
 assert.equal((await x.create(minor(x.parent),"minor-valid-create-001")).replayed,true);
 await assert.rejects(x.create({...minor(x.parent),guardian:{parentUserId:x.parent,relationship:"GUARDIAN"}},"minor-valid-create-001"),status(409));
 assert.equal((await x.service.list(x.ctx,x.p,x.a)).guests.find(g=>g.id===m.guest.id)?.guardian,undefined);
 assert.equal(x.count("audit_events"),4);assert.equal(x.count("mytime_guest_receipts"),3);
 }finally{x.sql.close();}});
void test("legacy receipt compatibility, new unknown and malformed intake denied",async()=>{const x=setup();try{
 const replay=await x.create({name:"Legacy"},"legacy-create-replay-key");assert.equal(replay.replayed,true);assert.equal(replay.guest.id,x.legacyGuest);assert.equal(replay.guest.category,"UNKNOWN");
 for(const body of [{name:"Legacy"},{...adult,category:"UNKNOWN"},{...adult,phone:null},{...minor(x.parent),guardian:null}])await assert.rejects(x.create(body,"new-invalid-create-001"),status(400));
 assert.equal(x.count("persons"),1);assert.equal(x.count("mytime_guest_profiles"),1);
 }finally{x.sql.close();}});
void test("authorization and parent eligibility at selected Center; no raw data or side effects",async()=>{const x=setup();try{
 await assert.rejects(x.create(minor(x.foreignParent),"foreign-parent-key-001"),status(404));
 await assert.rejects(x.create(minor(x.noPhoneParent),"no-phone-parent-key-01"),status(404));
 const m=await x.create(minor(x.parent),"valid-parent-key-0001");
 x.noParent();assert.equal((await x.service.detail(x.ctx,x.p,x.a,m.guest.id)).guardian,null);
 await assert.rejects(x.create(minor(x.parent),"denied-parent-key-001"),status(403));
 await assert.rejects(x.edit(m.guest.id,1,{category:"ADULT",phone:"0900000001"}),status(403));
 assert.equal(x.count("persons"),2);assert.equal(x.count("audit_events"),2);
 }finally{x.sql.close();}});
void test("CAS, partial merge, replay after update, relationship change and audit rollback",async()=>{const x=setup();try{
 const m=await x.create(minor(x.parent),"minor-valid-create-001"),id=m.guest.id;
 const changed=await x.edit(id,1,{name:"QA Changed"},"partial-update-key-001");assert.equal(changed.guest.version,2);assert.equal(changed.guest.guardian?.parentUserId,x.parent);
 const adultified=await x.edit(id,2,{category:"ADULT",phone:"0900000001"},"classify-adult-key-001");assert.equal(adultified.guest.guardian,null);assert.equal(adultified.guest.version,3);
 const guardianAudit=x.sql.prepare("SELECT payload_json FROM audit_events WHERE subject_id=? AND action=?").all(id,"identity.mytime_guest_updated").map(row=>JSON.parse(String(row.payload_json)) as {toVersion?:number;changedFields:string[]}).find(p=>p.toVersion===3);
 assert.ok(guardianAudit);assert.deepEqual([...guardianAudit.changedFields].sort(),["category","guardian","phone"]);assert.equal(JSON.stringify(guardianAudit).includes(x.parent),false);
 assert.equal((await x.edit(id,1,{name:"QA Changed"},"partial-update-key-001")).replayed,true);
 await assert.rejects(x.edit(id,1,{name:"QA Stale"},"stale-update-key-0001"),status(409));
 x.sql.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'test audit failure'); END;");
 await assert.rejects(x.edit(id,3,{category:"MINOR",guardian:{parentUserId:x.parent,relationship:"PARENT"}},"rollback-edit-key-001"));
 assert.equal((await x.service.detail(x.ctx,x.p,x.a,id)).category,"ADULT");
 assert.equal(x.count("mytime_guest_receipts"),4);
 }finally{x.sql.close();}});
void test("atomic race: parent affiliation revoked between precheck and batch, person and audit rollback",async()=>{const x=setup();try{
 x.sql.exec("CREATE TRIGGER expire_parent_on_person BEFORE INSERT ON persons BEGIN UPDATE parent_center_affiliations SET status='REVOKED',revoked_at='2026-11-18T07:00:00Z' WHERE parent_user_id='"+x.parent+"'; END;");
 await assert.rejects(x.create(minor(x.parent),"race-parent-create-001"),status(409));assert.equal(x.count("persons"),1);assert.equal(x.count("audit_events"),0);assert.equal(x.count("mytime_guest_receipts"),1);
 assert.equal(x.sql.prepare("SELECT status FROM parent_center_affiliations WHERE parent_user_id=?").get(x.parent)!.status,"ACTIVE");
 }finally{x.sql.close();}});
