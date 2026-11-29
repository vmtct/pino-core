// Shared real-database scenarios for hosted D1 and the existing Node/SQLite runner.
import assert from "node:assert/strict";
import { createRequestContext, type AccessActorContext, type RequestContext } from "../../src/app/request-context";
import { AccessService } from "../../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../../src/modules/access-control/domain/types";
import { MyTimeGuestService } from "../../src/modules/identity/application/mytime-guest-service";
import { readPersonAccountPickerPage } from "../../src/modules/identity/application/person-account-picker";
import { PostDraftService } from "../../src/modules/piner-post/application/post-draft-service";
import { createCanonicalId, type CanonicalId } from "../../src/platform/ids/canonical-id";
import { dispatchBoMyTimeGuest } from "../../src/transport/bo/mytime-guest-transport";

const at="2026-11-29T03:00:00.000Z";
// Hosted D1 is shared across cases in this test file.
let sequence=0;
const guestPermissions=["identity.mytime_guest.view","identity.mytime_guest.create","identity.mytime_guest.edit"];
const readPermissions=["identity.parent_directory.view","student.profile.view","membership.subscription.view"];
const unchangedTables=["persons","parent_users","person_parent_user_links","student_profiles","person_student_profile_links","person_student_profile_explicit_links","guardian_relationships","access_users","parent_pin_credentials","parent_auth_sessions","person_piner_accounts"];
const domainTables=["mytime_guest_profiles","audit_events","mytime_guest_receipts"];
async function fixture(raw:D1Database){
 const boot=await ensureFounderBootstrap(raw,createRequestContext("development"),"pap2445-founder@pino.invalid");
 await ensurePermissionRegistry(raw,createRequestContext("development"));
 let beforeBatch:(()=>Promise<void>)|undefined;
 const db={prepare:raw.prepare.bind(raw),batch:async(statements:D1PreparedStatement[])=>{
  const hook=beforeBatch;beforeBatch=undefined;if(hook)await hook();return raw.batch(statements);
 }} as D1Database;
 const access=new AccessService(db);
 const founder:AccessPrincipal={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail};
 const center=async()=>{const id=createCanonicalId<"center">();await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,id,"Synthetic PAP2445",at,at).run();return id;};
 const a=await center(),b=await center();
 const actor=async(permissions=[...guestPermissions,...readPermissions],scope:CanonicalId<"center">|null=a)=>{
  const id=createCanonicalId<"access_user">();await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(id,at,at).run();
  const role=await access.createRole(createRequestContext("development"),founder,{roleKey:"pap2445-"+id,displayName:"Synthetic",permissionKeys:["team.bo.access",...permissions]});
  const assignment=await access.assignRole(createRequestContext("development"),founder,{userId:id,roleId:role,scopeType:scope?"CENTER":"GLOBAL",scopeId:scope});
  return {principal:{userId:id,staffMemberId:null,externalProvider:"local_password",externalSubject:"local-password:"+id,email:id+"@pino.invalid"} as AccessPrincipal,assignment};
 };
 const manager=await actor();
 const context=(p=manager.principal):RequestContext & {actor:AccessActorContext}=>({...createRequestContext("development"),actor:{actorType:"user" as const,actorId:p.userId,subject:p.externalSubject}});

 const person=async(role:"Parent"|"Student"|"None"="Parent",centerId=a,options:{gender?:string|null;mobile?:string|null;status?:string;birthPrecision?:string}={})=>{
  const id=createCanonicalId<"person">(),actorId=createCanonicalId(),mobile=options.mobile===undefined?"+849"+String(++sequence).padStart(8,"0"):options.mobile;
  const precision=options.birthPrecision??"YEAR_ONLY";
  await db.prepare("INSERT INTO persons(id,full_name,gender,mobile,birth_year,birth_month,birth_day,birth_precision,created_at,updated_at,version) VALUES(?,'Canonical Person',?,?,2000,?,?,?, ?,?,1)")
   .bind(id,options.gender===undefined?"FEMALE":options.gender,mobile,precision==="FULL_DATE"?1:null,precision==="FULL_DATE"?2:null,precision,at,at).run();
  if(role==="Parent")await db.batch([
   db.prepare("INSERT INTO parent_users(id,status,created_at,updated_at,version) VALUES(?,?,?,?,1)").bind(actorId,options.status??"ACTIVE",at,at),
   db.prepare("INSERT INTO person_parent_user_links(parent_user_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)").bind(actorId,id,at),
   db.prepare("INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at) VALUES(?,?,'ACTIVE','BO_STANDALONE_CREATE','pap2445',?)").bind(actorId,centerId,at),
   db.prepare("INSERT INTO parent_contact_identifiers(id,parent_user_id,identifier_type,normalized_value,is_primary,created_at) VALUES(?,?,'PHONE',?,1,?)").bind(createCanonicalId(),actorId,mobile??("+849"+String(++sequence).padStart(8,"0")),at),
  ]);
  if(role==="Student")await db.batch([
   db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,?,?,?,1)").bind(actorId,options.status??"ACTIVE",at,at),
   db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(actorId,id,at),
   db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(actorId,centerId,actorId,at,manager.principal.userId),
  ]);
  return {id,actorId,mobile};
 };
 const service=new MyTimeGuestService(db,access,()=>new Date());
 const body=(id:string)=>({personId:id,expectedPersonVersion:1,category:"ADULT",email:"guest@pino.invalid",note:"Guest domain note"});
 const create=(fields:unknown,p=manager.principal,centerId:string=a,key="pap2445-create-key-0001",ctx:RequestContext=context(p))=>service.create(ctx,p,{centerId,idempotencyKey:key,fields});
 const snapshot=async(tables=domainTables)=>Promise.all(tables.map(async t=>(await db.prepare("SELECT * FROM "+t+" ORDER BY 1").all()).results));
 return {db,raw,access,founder,a,b,actor,manager,context,person,service,body,create,snapshot,hook:(fn:()=>Promise<void>)=>{beforeBatch=fn;}};
}
type Fixture=Awaited<ReturnType<typeof fixture>>;
type Case={name:string;run:(f:Fixture)=>Promise<void>};
const rejects=(run:Promise<unknown>,httpStatus:number)=>assert.rejects(run,{httpStatus});
const cases:Case[]=[];
for(const role of ["Parent","Student"] as const)cases.push({name:role+" creates only Guest, preserves canonical partial DOB and accepts real MyTime Post subject",run:async f=>{
 const p=await f.person(role),before=await f.snapshot(unchangedTables);
 const picker=await readPersonAccountPickerPage(f.db,{centerId:f.a,personId:p.id,readableRoles:new Set([role]),includeInheritedParentScope:false,limit:1,now:new Date()});
 assert.equal(picker.items[0]?.personId,p.id);
 const result=await f.create(f.body(p.id));assert.equal(result.replayed,false);assert.equal(result.guest.personId,p.id);
 assert.equal(result.guest.name,"Canonical Person");assert.equal(result.guest.phone,p.mobile);assert.equal(result.guest.birthDate,null);
 assert.deepEqual(await f.snapshot(unchangedTables),before);
 const audits=(await f.db.prepare("SELECT action,payload_json FROM audit_events WHERE subject_id=?").bind(result.guest.id).all<{action:string;payload_json:string}>()).results;
 assert.equal(audits.length,1);assert.equal(audits[0]?.action,"identity.mytime_guest_created");assert.ok(!JSON.stringify(audits).includes(p.mobile!));
 const view=await f.db.prepare("SELECT person_id,name,birth_year,birth_precision FROM mytime_guest_identity_view WHERE id=?").bind(result.guest.id).first();
 assert.deepEqual(view,{person_id:p.id,name:"Canonical Person",birth_year:2000,birth_precision:"YEAR_ONLY"});
 // Existing service performs its own Post CREATE authorization and subject validation.
 const postActor=await f.actor(["piner.post.view","piner.post.create"]);
 const post=await new PostDraftService(f.db,f.access,()=>new Date()).create(f.context(postActor.principal),postActor.principal,{centerId:f.a,programKey:"MYTIME",personId:p.id,idempotencyKey:"pap2445-post-key-0001",caption:"Synthetic compatibility"});
 assert.ok(post.post.id);
 await rejects(new PostDraftService(f.db,f.access,()=>new Date()).create(f.context(),f.manager.principal,{centerId:f.a,programKey:"MYTIME",personId:p.id,idempotencyKey:"pap2445-post-key-0002",caption:"Denied"}),403);
}});
cases.push({name:"strict existing grammar rejects malformed, mixed, aliased and invalid domain payloads without writes",run:async f=>{
 const p=await f.person(),body=f.body(p.id),before=await f.snapshot();
 for(const patch of [{personId:"bad"},{personId:p.id.toUpperCase()},{personId:null},{expectedPersonVersion:undefined},{expectedPersonVersion:0},{expectedPersonVersion:1.5},{expectedPersonVersion:"1"},{expectedPersonVersion:Number.MAX_SAFE_INTEGER+1},{category:"UNKNOWN"},{category:undefined},{guardian:{parentUserId:p.actorId,relationship:"PARENT"}},...(["name","gender","phone","birthDate","birthYear","mobile","fullName","person_id","mode","unknown"] .map(k=>({[k]:null})))])await rejects(f.create({...body,...patch}),400);
 await rejects(f.create({expectedPersonVersion:1,category:"ADULT"}),400);
 await rejects(f.create({existingPersonId:p.id,expectedPersonVersion:1,category:"ADULT"}),400);
 await rejects(f.create({...body,category:"MINOR"}),400);
 await rejects(f.create({...body,category:"MINOR",guardian:{parentUserId:p.actorId,relationship:"PARENT",phone:"0900000000"}}),400);
 assert.deepEqual(await f.snapshot(),before);
}});
cases.push({name:"unknown, unlinked, inactive, wrong-Center and account-only Persons are indistinguishable and unwritten",run:async f=>{
 const targets=[createCanonicalId(),(await f.person("None")).id,(await f.person("Parent",f.b)).id,(await f.person("Student",f.a,{status:"INACTIVE"})).id,(await f.person("Parent",f.a,{status:"INACTIVE"})).id];
 const account=await f.person("Parent");
 await f.db.prepare("INSERT INTO person_piner_accounts(person_id,status,created_center_id,person_version_at_creation,created_at,updated_at,version) VALUES(?,'ACTIVE',?,1,?,?,1)").bind(account.id,f.a,at,at).run();
 await f.db.prepare("UPDATE parent_center_affiliations SET status='REVOKED',revoked_at=? WHERE parent_user_id=?").bind(at,account.actorId).run();targets.push(account.id);
 const before=await f.snapshot();for(const id of targets)await rejects(f.create(f.body(id)),404);assert.deepEqual(await f.snapshot(),before);
}});
cases.push({name:"real Guest VIEW/CREATE, actor read, selected Center, GLOBAL authority and support boundaries",run:async f=>{
 const parent=await f.person(),student=await f.person("Student");
 for(const missing of ["identity.mytime_guest.view","identity.mytime_guest.create"]){const p=await f.actor([...guestPermissions,...readPermissions].filter(x=>x!==missing));await rejects(f.create(f.body(parent.id),p.principal),403);}
 const noRead=await f.actor(guestPermissions);for(const p of [parent,student])await rejects(f.create(f.body(p.id),noRead.principal),404);
 await rejects(f.create(f.body(parent.id),f.manager.principal,f.b),403);
 const global=await f.actor([...guestPermissions,...readPermissions],null);await rejects(f.create(f.body(parent.id),global.principal),403);
 await rejects(f.create(f.body(parent.id),f.manager.principal,f.a,undefined,{...f.context(),actor:{...f.context().actor,support:{sessionId:createCanonicalId(),mode:"VIEW",subjectUserId:f.manager.principal.userId,subjectStaffMemberId:null}}}),403);
 await rejects(f.create(f.body(parent.id),{...f.manager.principal,externalProvider:"support"}),403);
 await rejects(f.create(f.body(parent.id),f.manager.principal,f.a,undefined,createRequestContext("development")),403);
 assert.equal((await f.create(f.body(parent.id),f.founder)).guest.personId,parent.id);
}});
cases.push({name:"canonical incomplete Person fails intake; minor uses existing guardian rules and never completes Person",run:async f=>{
 for(const options of [{gender:null},{mobile:null}]){const p=await f.person("Parent",f.a,options),before=await f.snapshot();await rejects(f.create(f.body(p.id)),400);assert.deepEqual(await f.snapshot(),before);}
 const child=await f.person("Student",f.a,{mobile:null,birthPrecision:"FULL_DATE"}),parent=await f.person(),foreign=await f.person("Parent",f.b);
 const body={...f.body(child.id),category:"MINOR",guardian:{parentUserId:parent.actorId,relationship:"PARENT"}};
 await rejects(f.create({...body,guardian:{...body.guardian,parentUserId:foreign.actorId}}),404);
 const noParent=await f.actor([...guestPermissions,"student.profile.view"]);await rejects(f.create(body,noParent.principal),403);
 const before=await f.snapshot(unchangedTables),result=await f.create(body);assert.equal(result.guest.phone,null);assert.equal(result.guest.birthDate,"2000-01-02");assert.equal(result.guest.guardian?.parentUserId,parent.actorId);assert.deepEqual(await f.snapshot(unchangedTables),before);
}});
cases.push({name:"replay is deterministic, actor/Center/key scoped, conflicts on mode/target/version/data and denies revoked rights",run:async f=>{
 const p=await f.person(),other=await f.person(),body=f.body(p.id),first=await f.create(body),before=await f.snapshot();
 const replay=await f.create({note:body.note,email:body.email,category:body.category,expectedPersonVersion:1,personId:p.id});assert.equal(replay.replayed,true);assert.equal(replay.guest.id,first.guest.id);assert.deepEqual(await f.snapshot(),before);
 for(const patch of [{personId:other.id},{expectedPersonVersion:2},{note:"different"},{category:"MINOR",guardian:{parentUserId:other.actorId,relationship:"PARENT"}}])await rejects(f.create({...body,...patch}),409);
 await rejects(f.create({name:"Fresh",gender:"FEMALE",phone:"0900999900",category:"ADULT"}),409);
 const second=await f.actor();assert.equal((await f.create(f.body(other.id),second.principal)).replayed,false);
 const bPerson=await f.person("Parent",f.b),bActor=await f.actor([...guestPermissions,...readPermissions],f.b);assert.equal((await f.create(f.body(bPerson.id),bActor.principal,f.b)).replayed,false);
 await f.access.removeRoleAssignment(createRequestContext("development"),f.founder,f.manager.assignment);await rejects(f.create(body),403);
}});
cases.push({name:"duplicate and cross-Center duplicate fail without disclosing Guest identifiers",run:async f=>{
 const p=await f.person();const first=await f.create(f.body(p.id));
 await rejects(f.create(f.body(p.id),undefined,undefined,"pap2445-duplicate-key"),409);
 await f.db.prepare("INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at) VALUES(?,?,'ACTIVE','BO_STANDALONE_CREATE','pap2445',?)").bind(p.actorId,f.b,at).run();
 const actor=await f.actor([...guestPermissions,...readPermissions],f.b),before=await f.snapshot();
 try{await f.create(f.body(p.id),actor.principal,f.b);assert.fail("duplicate accepted");}catch(e){assert.equal((e as {httpStatus:number}).httpStatus,409);assert.ok(!JSON.stringify(e).includes(first.guest.id));assert.ok(!JSON.stringify(e).includes(f.a));}
 assert.deepEqual(await f.snapshot(),before);
}});
cases.push({name:"stale version fails before write and Person CAS race rolls back all Guest state",run:async f=>{
 const p=await f.person(),before=await f.snapshot();await rejects(f.create({...f.body(p.id),expectedPersonVersion:2}),409);
 f.hook(async()=>{await f.raw.prepare("UPDATE persons SET version=version+1,updated_at=? WHERE id=?").bind(at,p.id).run();});
 await rejects(f.create(f.body(p.id)),409);assert.deepEqual(await f.snapshot(),before);
 assert.equal((await f.db.prepare("SELECT version FROM persons WHERE id=?").bind(p.id).first<{version:number}>())?.version,2);
}});
for(const race of ["affiliation","actor","center","guardian"] as const)cases.push({name:race+" eligibility race aborts insert and leaves no audit or receipt",run:async f=>{
 const p=await f.person(),guardian=race==="guardian"?await f.person():null;
 const body=guardian?{...f.body(p.id),category:"MINOR",guardian:{parentUserId:guardian.actorId,relationship:"GUARDIAN"}}:f.body(p.id);
 const before=await f.snapshot();f.hook(async()=>{
  if(race==="affiliation")await f.raw.prepare("UPDATE parent_center_affiliations SET status='REVOKED',revoked_at=? WHERE parent_user_id=?").bind(at,p.actorId).run();
  if(race==="actor")await f.raw.prepare("UPDATE parent_users SET status='INACTIVE',version=version+1 WHERE id=?").bind(p.actorId).run();
  if(race==="center")await f.raw.prepare("UPDATE centers SET status='inactive' WHERE id=?").bind(f.a).run();
  if(guardian)await f.raw.prepare("UPDATE parent_contact_identifiers SET retired_at=? WHERE parent_user_id=?").bind(at,guardian.actorId).run();
 });await rejects(f.create(body),409);assert.deepEqual(await f.snapshot(),before);
}});
for(const table of ["mytime_guest_profiles","audit_events","mytime_guest_receipts"])cases.push({name:table+" injected failure rolls back entire transaction",run:async f=>{
 const p=await f.person(),before=await f.snapshot(),canonical=await f.snapshot(unchangedTables);
 await f.raw.prepare(`CREATE TRIGGER pap2445_injected_failure BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT,'PAP2445_INJECTED_FAILURE'); END`).run();
 try{await assert.rejects(f.create(f.body(p.id)),/PAP2445_INJECTED_FAILURE/);assert.deepEqual(await f.snapshot(),before);assert.deepEqual(await f.snapshot(unchangedTables),canonical);}finally{await f.raw.prepare("DROP TRIGGER pap2445_injected_failure").run();}
}});
cases.push({name:"fresh create/replay and edit keep their existing API and canonical Person behavior",run:async f=>{
 const fields={category:"ADULT",name:"Fresh Canonical",gender:"MALE",phone:"0900999901"};
 const result=await f.create(fields);assert.equal(result.guest.name,fields.name);assert.equal((await f.create(fields)).guest.id,result.guest.id);
 assert.equal((await f.db.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='identity.person_created'").bind(result.guest.personId).first<{n:number}>())?.n,1);
 const edited=await f.service.edit(f.context(),f.manager.principal,{centerId:f.a,guestId:result.guest.id,expectedVersion:1,idempotencyKey:"pap2445-edit-key-00001",fields:{note:"Updated Guest only"}});assert.equal(edited.guest.version,2);
 await rejects(f.service.edit(f.context(),f.manager.principal,{centerId:f.a,guestId:result.guest.id,expectedVersion:2,idempotencyKey:"pap2445-edit-key-00002",fields:{personId:createCanonicalId()}}),400);
}});
cases.push({name:"existing BO POST returns 201 then 200 replay with no transport or entitlement changes",run:async f=>{
 const p=await f.person(),request={method:"POST",path:"identity/mytime-guests?centerId="+f.a,body:f.body(p.id),idempotencyKey:"pap2445-transport-key"};
 const env={DB:f.db} as Env;
 assert.equal((await dispatchBoMyTimeGuest(env,f.context(),f.access,f.manager.principal,request,f.service))?.status,201);
 assert.equal((await dispatchBoMyTimeGuest(env,f.context(),f.access,f.manager.principal,request,f.service))?.status,200);
}});

export const existingPersonGuestCases=cases.map(({name,run})=>({name,run:async(db:D1Database)=>run(await fixture(db))}));
