/** PAP-1668 / PAP-1665: local fully migrated D1 rehearsal, NOT runtime write admission.
 * Actor/Center/entity IDs here are synthetic test fixtures. Live ACL integration is separate.
 */
import "./helpers/enable-legacy-person-actor-fixture-views";
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { D1AtomicWriter } from "../src/platform/persistence/atomic-writer";
import { prepareStudentValueMutation } from "../src/modules/custom-attributes/application/student-value-persistence";

import { loadStudentValueMutationSnapshot } from "../src/modules/custom-attributes/application/student-value-snapshot";

import { prepareEntityValueMutation } from "../src/modules/custom-attributes/application/entity-value-persistence";
import { loadEntityValueMutationSnapshot } from "../src/modules/custom-attributes/application/entity-value-snapshot";
import type { EntityValueTarget } from "../src/modules/custom-attributes/application/entity-value-scope";
import { dispatchCustomAttributeValueTransport } from "../src/transport/bo/custom-attribute-value-transport";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";
import { EntityValueService } from "../src/modules/custom-attributes/application/entity-value-service";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createRequestContext } from "../src/app/request-context";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";
const db=env.DB;
const at="2026-11-15T12:00:00.000Z";
const snapshot={revision:1 as number,status:"ACTIVE",valueType:"select",required:true,options:["A","B"]} as const;
const newId=()=>createCanonicalId<"attribute_test">();
async function fixture(scope:"GLOBAL"|"CENTER"="GLOBAL",visible=true){
 const actor=newId(),center=newId(),other=newId(),student=newId(),definition=newId();
 for(const id of [center,other]){
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,"qa-"+id,"QA local Center",at,at).run();
 }
 await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actor,at,at).run();
 await db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,'YEAR_ONLY','ACTIVE',?,?,1)").bind(student,"QA local Student",at,at).run();
 await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'FOUNDER_LEGACY',?,?)").bind(student,center,"local-atomic-test",at).run();
 await db.prepare("INSERT INTO attribute_definitions(id,display_name,attribute_key,entity_type,value_type,scope,center_id,status,required,visibility_json,options_json,version,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES(?,?,?,'Student','select',?,?,'ACTIVE',1,?,?,1,?,?,?,?)")
 .bind(definition,"QA local Attribute","qa_"+definition.replaceAll("-",""),scope,scope==="CENTER"?center:null,visible?'["BO"]':'["HO"]','["A","B"]',at,at,actor,actor).run();
 return {actor,center,other,student,definition};
}
type Fixture=Awaited<ReturnType<typeof fixture>>;
// Exercise the actual internal statement builder, not a test copy of its SQL.
async function write(f:Fixture,expected:number,raw="A",eventId=newId(),selected=f.center,definition=snapshot){
 const statements=prepareStudentValueMutation(db,{
  definitionId:f.definition,studentId:f.student,centerId:selected,actorUserId:f.actor,
  newValueId:newId(),auditEventId:eventId,occurredAt:at
 },definition,expected===0?null:expected,{expectedDefinitionRevision:definition.revision,expectedValueRevision:expected,value:raw});
 const r=await new D1AtomicWriter(db).commit(statements);
 return r.map(x=>x.meta.changes);
}

async function state(f:Fixture){
 const values=(await db.prepare("SELECT id,center_id,value_json,version FROM entity_attribute_values WHERE definition_id=? ORDER BY id").bind(f.definition).all()).results;
 const audits=(await db.prepare("SELECT action,entity_value_id,resulting_version,actor_user_id,center_id,payload_json FROM attribute_audit_events WHERE definition_id=? ORDER BY resulting_version").bind(f.definition).all()).results;
 return {values,audits};
}
describe("PAP-1668 atomic sidecar D1 rehearsal (local only)",()=>{
 it("commits create and update with exact redacted audit",async()=>{
  const f=await fixture();
  expect(await write(f,0)).toEqual([1,1]);
  expect(await write(f,1,"B")).toEqual([1,1]);
  const s=await state(f);
  expect(s.values).toHaveLength(1);
  expect(s.values[0]).toMatchObject({value_json:'"B"',version:2,center_id:f.center});
  expect(s.audits).toHaveLength(2);
  expect(s.audits[0]).toMatchObject({action:"VALUE_CREATED",resulting_version:1,actor_user_id:f.actor,center_id:f.center,entity_value_id:s.values[0]?.id});
  expect(s.audits[1]).toMatchObject({action:"VALUE_UPDATED",resulting_version:2,entity_value_id:s.values[0]?.id,payload_json:'{"previousRevision":1,"definitionRevision":1}'});
 });
 it("does not audit stale creates or updates",async()=>{
  const f=await fixture();
  expect(await write(f,1)).toEqual([0,0]);
  expect(await write(f,0)).toEqual([1,1]);
  expect(await write(f,0,"B")).toEqual([0,0]);
  expect(await write(f,2,"B")).toEqual([0,0]);
  expect((await state(f)).audits).toHaveLength(1);
 });
 it("serializes concurrent creates and subsequent same-revision updates",async()=>{
  const f=await fixture();
  expect((await Promise.all([write(f,0),write(f,0,"B")])).map(x=>x[0]).sort()).toEqual([0,1]);
  expect((await Promise.all([write(f,1),write(f,1,"B")])).map(x=>x[0]).sort()).toEqual([0,1]);
  const s=await state(f);expect(s.values).toHaveLength(1);
  expect(s.values[0]?.version).toBe(2);expect(s.audits).toHaveLength(2);
 });
 it("rejects a foreign Center and a moved Student without writing",async()=>{
  const f=await fixture("CENTER");
  expect(await write(f,0,"A",newId(),f.other)).toEqual([0,0]);
  expect(await write(f,0)).toEqual([1,1]);
  await db.prepare("UPDATE student_center_affiliations SET center_id=? WHERE student_profile_id=?").bind(f.other,f.student).run();
  expect(await write(f,1,"B")).toEqual([0,0]);
  expect(await write(f,0,"A",newId(),f.other)).toEqual([0,0]);
  expect((await state(f)).audits).toHaveLength(1);
 });
 it("rejects version drift and an archived definition",async()=>{
  const f=await fixture();
  expect(await write(f,0)).toEqual([1,1]);
  await db.prepare("UPDATE attribute_definitions SET status='DEPRECATED',version=version+1 WHERE id=?").bind(f.definition).run();
  expect(await write(f,1,"B")).toEqual([0,0]);
  await db.prepare("UPDATE attribute_definitions SET status='ARCHIVED',version=version+1 WHERE id=?").bind(f.definition).run();
  expect(await write(f,1,"B")).toEqual([0,0]);
  expect((await state(f)).audits).toHaveLength(1);
 });
 it("rejects missing BO visibility and inactive Center or actor",async()=>{
  const f=await fixture();
  await db.prepare("UPDATE centers SET status='inactive' WHERE id=?").bind(f.center).run();
  expect(await write(f,0)).toEqual([0,0]);
  await db.prepare("UPDATE centers SET status='active' WHERE id=?").bind(f.center).run();
  await db.prepare("UPDATE access_users SET status='suspended' WHERE id=?").bind(f.actor).run();
  expect(await write(f,0)).toEqual([0,0]);
  await db.prepare("UPDATE access_users SET status='active' WHERE id=?").bind(f.actor).run();
  const hidden=await fixture("GLOBAL",false);
  expect(await write(hidden,0)).toEqual([0,0]);
  expect(await state(hidden)).toEqual({values:[],audits:[]});
  expect(await state(f)).toEqual({values:[],audits:[]});
 });
 it("rejects an archived Student and independently stale ACTIVE definition",async()=>{
  const f=await fixture();
  await db.prepare("UPDATE student_profiles SET status='ARCHIVED',version=version+1 WHERE id=?").bind(f.student).run();
  expect(await write(f,0)).toEqual([0,0]);
  expect(await state(f)).toEqual({values:[],audits:[]});
  const g=await fixture();
  await db.prepare("UPDATE attribute_definitions SET display_name='Changed definition',version=version+1 WHERE id=?").bind(g.definition).run();
  expect(await write(g,0)).toEqual([0,0]);
  expect(await state(g)).toEqual({values:[],audits:[]});
 });
 it("binds the current definition revision instead of assuming revision one",async()=>{
  const f=await fixture();
  await db.prepare("UPDATE attribute_definitions SET display_name='Revised',version=version+1 WHERE id=?").bind(f.definition).run();
  expect(await write(f,0)).toEqual([0,0]);
  expect(await write(f,0,"A",newId(),f.center,{...snapshot,revision:2})).toEqual([1,1]);
  expect((await state(f)).audits[0]?.payload_json).toBe('{"previousRevision":0,"definitionRevision":2}');
 });

 it("loads an exact scoped mutation snapshot without exposing stored values",async()=>{
  const f=await fixture();
  const target={definitionId:f.definition,studentId:f.student,centerId:f.center,actorUserId:f.actor};
  expect(await loadStudentValueMutationSnapshot(db,target)).toEqual({definition:snapshot,storedRevision:null});
  await write(f,0);
  expect(await loadStudentValueMutationSnapshot(db,target)).toEqual({definition:snapshot,storedRevision:1});
  await db.prepare("UPDATE attribute_definitions SET display_name='Revised',version=version+1 WHERE id=?").bind(f.definition).run();
  expect(await loadStudentValueMutationSnapshot(db,target)).toEqual({definition:{...snapshot,revision:2},storedRevision:1});
  expect(await loadStudentValueMutationSnapshot(db,{...target,centerId:f.other})).toBeNull();
  await db.prepare("UPDATE student_center_affiliations SET center_id=? WHERE student_profile_id=?").bind(f.other,f.student).run();
  expect(await loadStudentValueMutationSnapshot(db,target)).toBeNull();
  expect(await loadStudentValueMutationSnapshot(db,{...target,centerId:f.other})).toEqual({definition:{...snapshot,revision:2},storedRevision:null});
 });
 it("does not load hidden, foreign, draft, inactive or nonexistent mutation targets",async()=>{
  const f=await fixture("CENTER");
  const target={definitionId:f.definition,studentId:f.student,centerId:f.center,actorUserId:f.actor};
  const hidden=await fixture("GLOBAL",false);
  expect(await loadStudentValueMutationSnapshot(db,{definitionId:hidden.definition,studentId:hidden.student,centerId:hidden.center,actorUserId:hidden.actor})).toBeNull();
  expect(await loadStudentValueMutationSnapshot(db,{...target,definitionId:newId()})).toBeNull();
  expect(await loadStudentValueMutationSnapshot(db,{...target,actorUserId:newId()})).toBeNull();
  await db.prepare("UPDATE access_users SET status='suspended' WHERE id=?").bind(f.actor).run();
  expect(await loadStudentValueMutationSnapshot(db,target)).toBeNull();
  await db.prepare("UPDATE access_users SET status='active' WHERE id=?").bind(f.actor).run();
  await db.prepare("UPDATE attribute_definitions SET status='DEPRECATED',version=version+1 WHERE id=?").bind(f.definition).run();
  expect(await loadStudentValueMutationSnapshot(db,target)).toBeNull();
  const g=await fixture("CENTER");
  await db.prepare("UPDATE student_center_affiliations SET center_id=? WHERE student_profile_id=?").bind(g.other,g.student).run();
  expect(await loadStudentValueMutationSnapshot(db,{definitionId:g.definition,studentId:g.student,centerId:g.other,actorUserId:g.actor})).toBeNull();
 });

 it("rolls back value and revision when audit insert fails",async()=>{
  const occupied=await fixture(),f=await fixture(),eventId=newId();
  expect(await write(occupied,0,"A",eventId)).toEqual([1,1]);
  await expect(write(f,0,"A",eventId)).rejects.toThrow();
  expect(await state(f)).toEqual({values:[],audits:[]});
  await write(f,0);
  const before=await state(f);
  await expect(write(f,1,"B",eventId)).rejects.toThrow();
  expect(await state(f)).toEqual(before);
 });
});

describe("PAP-1668 generic entity pilots (local D1 only, no ACL admission)",()=>{
 async function parentFixture(direct=true){
  const f=await fixture(),parent=newId(),definition=newId();
  await db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,'QA Parent','ACTIVE',?,?,1)").bind(parent,at,at).run();
  if(direct)await db.prepare("INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at,assigned_by_user_id) VALUES(?,?,'ACTIVE','BO_STANDALONE_CREATE',?,?,NULL)").bind(parent,f.center,"qa",at).run();
  else await db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'PARENT',0,'ACTIVE',?,?,?,1)").bind(newId(),f.student,parent,at,at,at).run();
  await db.prepare("INSERT INTO attribute_definitions(id,display_name,attribute_key,entity_type,value_type,scope,center_id,status,required,visibility_json,options_json,version,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES(?,?,?,'Parent','select','GLOBAL',NULL,'ACTIVE',1,?,?,1,?,?,?,?)").bind(definition,"QA Parent Attribute","qa_"+definition.replaceAll("-",""),'["BO"]','["A","B"]',at,at,f.actor,f.actor).run();
  const target:EntityValueTarget={definitionId:definition,entityType:"Parent",entityId:parent,centerId:f.center,actorUserId:f.actor,surface:"BO",effectiveAt:at};
  return {f,parent,target};
 }
 const mutate=async(t:EntityValueTarget,revision=0,value="A")=>{
  const statements=prepareEntityValueMutation(db,{...t,newValueId:newId(),auditEventId:newId()},snapshot,revision===0?null:revision,{expectedDefinitionRevision:1,expectedValueRevision:revision,value});
  return (await new D1AtomicWriter(db).commit(statements)).map(x=>x.meta.changes);
 };
 it("uses the shared engine for Parent direct membership and same CAS/audit",async()=>{
  const {f,target}=await parentFixture();
  expect(await loadEntityValueMutationSnapshot(db,target)).toEqual({definition:snapshot,storedRevision:null});
  expect(await mutate(target)).toEqual([1,1]);
  expect(await mutate(target,1,"B")).toEqual([1,1]);
  expect(await mutate(target,1,"A")).toEqual([0,0]);
  expect(await loadEntityValueMutationSnapshot(db,target)).toEqual({definition:snapshot,storedRevision:2});
  expect(await loadEntityValueMutationSnapshot(db,{...target,centerId:f.other})).toBeNull();
  expect(await mutate({...target,centerId:f.other})).toEqual([0,0]);
  const row=await db.prepare("SELECT entity_type,entity_id,value_json,version FROM entity_attribute_values WHERE definition_id=?").bind(target.definitionId).first();
  expect(row).toMatchObject({entity_type:"Parent",entity_id:target.entityId,value_json:'"B"',version:2});
  const audits=await db.prepare("SELECT COUNT(*) AS n FROM attribute_audit_events WHERE definition_id=?").bind(target.definitionId).first();
  expect(audits).toMatchObject({n:2});
 });
 it("rechecks live inherited membership at persistence and blocks wrong type",async()=>{
  const {f,target,parent}=await parentFixture(false);
  expect(await loadEntityValueMutationSnapshot(db,target)).not.toBeNull();
  expect(await mutate({...target,entityType:"Student",entityId:f.student})).toEqual([0,0]);
  await db.prepare("UPDATE guardian_relationships SET effective_until_exclusive=?,updated_at=?,version=version+1 WHERE parent_user_id=?").bind("2026-11-15T12:01:00.000Z",at,parent).run();
  const later={...target,effectiveAt:"2026-11-15T12:02:00.000Z"};
  expect(await loadEntityValueMutationSnapshot(db,later)).toBeNull();
  expect(await mutate(later)).toEqual([0,0]);
 });
 it("fails closed for unmounted recognized adapters and surfaces",async()=>{
  const {target}=await parentFixture();
  for(const entityType of ["Staff","Center","Subscription","Mission"] as const)
   await expect(loadEntityValueMutationSnapshot(db,{...target,entityType})).rejects.toThrow("ATTRIBUTE_VALUE_ADAPTER_UNAVAILABLE");
  await expect(loadEntityValueMutationSnapshot(db,{...target,surface:"TOS"})).rejects.toThrow("ATTRIBUTE_VALUE_ADAPTER_UNAVAILABLE");
  await expect(loadEntityValueMutationSnapshot(db,{...target,entityId:"invalid"})).rejects.toThrow("ATTRIBUTE_VALUE_TARGET_INVALID");
 });
});

describe("PAP-1668 actual access admission (fully migrated local D1; no live grants)",()=>{
 const service=new EntityValueService(db);
 const access=new AccessService(db);
 const read=["team.bo.access","student.profile.view","membership.subscription.view"];
 const context=()=>createRequestContext("development");
 async function actor(f:Fixture,keys:string[],selected=f.center):Promise<AccessPrincipal>{
  const b=await ensureFounderBootstrap(db,context(),"pap1668-local-founder@pino.invalid");
  await ensurePermissionRegistry(db,context());
  const founder:AccessPrincipal={userId:b.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"pap1668-founder",email:b.normalizedEmail};
  const userId=createCanonicalId<"access_user">();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at).run();
  const roleId=await access.createRole(context(),founder,{roleKey:"qa-attr-"+userId.slice(-12),displayName:"QA local attribute",permissionKeys:keys});
  await access.assignRole(context(),founder,{userId,roleId,scopeType:"CENTER",scopeId:parseCanonicalId<"center">(selected)});
  return {userId,staffMemberId:null,externalProvider:"local_password",externalSubject:"qa-attr-"+userId,email:"qa-"+userId+"@pino.invalid"};
 }
 const target=(f:Fixture)=>({definitionId:f.definition,entityType:"Student" as const,entityId:f.student,centerId:f.center,surface:"BO" as const});
 const command={expectedDefinitionRevision:1,expectedValueRevision:0,value:"A"};
 it("allows native scoped READ and explicit WRITE, returns audited revision and reload",async()=>{
  const f=await fixture(),editor=await actor(f,[...read,"student.custom_attribute.manage"]),viewer=await actor(f,read);
  const t=target(f);
  expect((await service.list(viewer,t,{limit:100})).items.find(x=>x.definitionId===f.definition)).toMatchObject({writable:false,value:null,valueRevision:0});
  await expect(service.mutate(viewer,t,command)).rejects.toMatchObject({httpStatus:403});
  const receipt=await service.mutate(editor,t,command);
  expect(receipt).toMatchObject({revision:1,definitionRevision:1});
  expect((await service.list(editor,t,{limit:100})).items.find(x=>x.definitionId===f.definition)).toMatchObject({writable:true,value:"A",valueRevision:1});
  await expect(service.mutate(editor,t,command)).rejects.toMatchObject({status:409});
  expect((await state(f)).audits).toHaveLength(1);
  expect((await state(f)).audits[0]).toMatchObject({actor_user_id:editor.userId,center_id:f.center});
  await db.prepare("UPDATE attribute_definitions SET status='DEPRECATED',version=version+1 WHERE id=?").bind(f.definition).run();
  expect((await service.list(editor,t,{limit:100})).items.find(x=>x.definitionId===f.definition)).toMatchObject({writable:false,value:"A",status:"DEPRECATED"});
  await expect(service.mutate(editor,t,{...command,expectedDefinitionRevision:2,expectedValueRevision:1})).rejects.toMatchObject({httpStatus:404});
 });
 it("denies native rename, missing native READ, wrong capability, selected Center and foreign ownership",async()=>{
  const f=await fixture(),t=target(f);
  for(const keys of [[...read,"student.profile.edit"],["team.bo.access","student.custom_attribute.manage"],[...read,"identity.parent_custom_attribute.manage"]]){
   const user=await actor(f,keys);
   await expect(service.mutate(user,t,command)).rejects.toMatchObject({httpStatus:403});
  }
  const editor=await actor(f,[...read,"student.custom_attribute.manage"]);
  await expect(service.list(editor,{...t,centerId:f.other},{limit:100})).rejects.toMatchObject({httpStatus:403});
  await expect(service.mutate(editor,{...t,centerId:f.other},command)).rejects.toMatchObject({httpStatus:403});
  const foreign=await actor(f,[...read,"student.custom_attribute.manage"],f.other);
  await expect(service.list(foreign,{...t,centerId:f.other},{limit:100})).rejects.toMatchObject({httpStatus:404});
  await expect(service.mutate(foreign,{...t,centerId:f.other},command)).rejects.toMatchObject({httpStatus:404});
  await expect(service.mutate(editor,{...t,surface:"TOS"},command)).rejects.toMatchObject({httpStatus:403});
  expect((await state(f)).values).toHaveLength(0);
  expect((await state(f)).audits).toHaveLength(0);
 });
 it("unmounted private BO transport admits only canonical native read and patch, maps safe CAS errors",async()=>{
  const f=await fixture(),editor=await actor(f,[...read,"student.custom_attribute.manage"]),viewer=await actor(f,read);
  const path="students/"+f.student+"/custom-attributes",resource={centerId:f.center};
  const call=(user:AccessPrincipal,method:string,p:string,body?:unknown,ctx=resource)=>
   dispatchCustomAttributeValueTransport(env,user,{method,path:p,resource:ctx,...(body===undefined?{}:{body})});
  expect(await call(editor,"GET","students/"+f.student)).toBeNull();
  expect(await call(viewer,"GET",path+"?limit=1")).toMatchObject({status:200,body:{data:{scopeCenterId:f.center,items:[{writable:false}]}}});
  await expect(call(viewer,"PATCH",path+"/"+f.definition,command)).rejects.toMatchObject({httpStatus:403});
  expect(await call(editor,"PATCH",path+"/"+f.definition,command)).toMatchObject({status:200,body:{data:{revision:1}}});
  await expect(call(editor,"PATCH",path+"/"+f.definition,command)).rejects.toMatchObject({httpStatus:409,message:"ATTRIBUTE_VALUE_REVISION_CONFLICT"});
  await expect(call(editor,"PATCH",path+"/"+f.definition,{...command,expectedValueRevision:1,value:"not-an-option"})).rejects.toMatchObject({httpStatus:422});
  expect((await state(f)).audits).toHaveLength(1);
 });
 it("unmounted private BO transport rejects ambiguous Center, unsupported method, bad cursor and extra write fields",async()=>{
  const f=await fixture(),editor=await actor(f,[...read,"student.custom_attribute.manage"]);
  const path="students/"+f.student+"/custom-attributes";
  const call=(method:string,p:string,resource?:{centerId:string},body?:unknown)=>
   dispatchCustomAttributeValueTransport(env,editor,{method,path:p,...(resource?{resource}:{}),...(body===undefined?{}:{body})});
  const scope={centerId:f.center};
  for(const q of ["?centerId="+f.other,"?limit=2&limit=2","?afterDefinitionId=bad","?limit=101","?actorUserId="+f.actor])
   await expect(call("GET",path+q,scope)).rejects.toMatchObject({httpStatus:400});
  await expect(call("GET",path)).rejects.toMatchObject({httpStatus:400});
  await expect(call("GET",path,scope,{unexpected:true})).rejects.toMatchObject({httpStatus:400});
  await expect(call("PATCH",path+"/"+f.definition,scope,{...command,actorUserId:f.actor})).rejects.toMatchObject({httpStatus:400});
  await expect(call("DELETE",path+"/"+f.definition,scope)).rejects.toMatchObject({httpStatus:404});
  await expect(call("PATCH",path+"/"+f.definition,{centerId:f.other},command)).rejects.toMatchObject({httpStatus:403});
  expect((await state(f)).values).toHaveLength(0);expect((await state(f)).audits).toHaveLength(0);
 });
 it("mounts the Student value route through the actual authenticated BO dispatcher",async()=>{
  const f=await fixture(),editor=await actor(f,[...read,"student.custom_attribute.manage"]),viewer=await actor(f,read);
  const path="students/"+f.student+"/custom-attributes",resource={centerId:f.center};
  const call=(user:AccessPrincipal,method:string,p:string,body?:unknown,ctx=resource)=>
   executeBoAccessAsPrincipal(env,{method,path:p,resource:ctx,...(body===undefined?{}:{body})},user);
  expect(await call(viewer,"GET",path+"?limit=100")).toMatchObject({status:200,body:{data:{scopeCenterId:f.center,items:expect.arrayContaining([expect.objectContaining({definitionId:f.definition,writable:false,valueRevision:0})]) as unknown}}});
  expect((await call(viewer,"PATCH",path+"/"+f.definition,command)).status).toBe(403);
  expect(await call(editor,"PATCH",path+"/"+f.definition,command)).toMatchObject({status:200,body:{data:{revision:1,definitionRevision:1}}});
  expect(await call(editor,"GET",path)).toMatchObject({status:200,body:{data:{items:expect.arrayContaining([expect.objectContaining({definitionId:f.definition,value:"A",valueRevision:1,writable:true})]) as unknown}}});
  expect((await call(editor,"PATCH",path+"/"+f.definition,command)).status).toBe(409);
  expect((await call(editor,"PATCH",path+"/"+f.definition,{...command,expectedValueRevision:1,value:"bad"})).status).toBe(422);
  expect((await call(editor,"GET",path,undefined,{centerId:f.other})).status).toBe(403);
  expect((await call(editor,"GET",path+"?centerId="+f.other)).status).toBe(400);
  expect((await call(editor,"DELETE",path+"/"+f.definition)).status).toBe(404);
  expect((await state(f)).audits).toHaveLength(1);
 });
 it("requires Parent-specific native READ and WRITE while using the same service",async()=>{
  const f=await fixture(),parent=newId(),definition=newId();
  await db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,'QA Parent','ACTIVE',?,?,1)").bind(parent,at,at).run();
  await db.prepare("INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at,assigned_by_user_id) VALUES(?,?,'ACTIVE','BO_STANDALONE_CREATE',?,?,NULL)").bind(parent,f.center,"qa",at).run();
  await db.prepare("INSERT INTO attribute_definitions(id,display_name,attribute_key,entity_type,value_type,scope,center_id,status,required,visibility_json,options_json,version,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES(?,?,?,'Parent','select','CENTER',?,'ACTIVE',1,?,?,1,?,?,?,?)").bind(definition,"QA Parent Attribute","qa_"+definition.replaceAll("-",""),f.center,'["BO"]','["A","B"]',at,at,f.actor,f.actor).run();
  const t={...target(f),entityType:"Parent" as const,entityId:parent,definitionId:definition};
  const missing=await actor(f,[...read,"identity.parent_custom_attribute.manage"]);
  await expect(service.list(missing,t,{limit:100})).rejects.toMatchObject({httpStatus:403});
  await expect(service.mutate(missing,t,command)).rejects.toMatchObject({httpStatus:403});
  const editor=await actor(f,[...read,"identity.parent_directory.view","identity.parent_custom_attribute.manage"]);
  const path="identity/parents/"+parent+"/custom-attributes",resource={centerId:f.center};
  expect((await executeBoAccessAsPrincipal(env,{method:"GET",path,resource},missing)).status).toBe(403);
  expect(await executeBoAccessAsPrincipal(env,{method:"GET",path,resource},editor)).toMatchObject({status:200,body:{data:{scopeCenterId:f.center,items:expect.arrayContaining([expect.objectContaining({definitionId:definition,writable:true})]) as unknown}}});
  expect(await executeBoAccessAsPrincipal(env,{method:"PATCH",path:path+"/"+definition,resource,body:command},editor)).toMatchObject({status:200,body:{data:{revision:1}}});
  expect((await service.list(editor,t,{limit:100})).items.find(x=>x.definitionId===definition)).toMatchObject({value:"A",writable:true});
  await db.prepare("UPDATE parent_center_affiliations SET status='REVOKED',revoked_at=? WHERE parent_user_id=?").bind(new Date().toISOString(),parent).run();
  await expect(service.list(editor,t,{limit:100})).rejects.toMatchObject({httpStatus:404});
  await expect(service.mutate(editor,t,{...command,expectedValueRevision:1})).rejects.toMatchObject({httpStatus:404});
 });
});
