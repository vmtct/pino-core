/** PAP-1668 / PAP-1665: local fully migrated D1 rehearsal, NOT runtime write admission.
 * Actor/Center/entity IDs here are synthetic test fixtures. Live ACL integration is separate.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { D1AtomicWriter } from "../src/platform/persistence/atomic-writer";
import { prepareStudentValueMutation } from "../src/modules/custom-attributes/application/student-value-persistence";

import { loadStudentValueMutationSnapshot } from "../src/modules/custom-attributes/application/student-value-snapshot";

import { prepareEntityValueMutation } from "../src/modules/custom-attributes/application/entity-value-persistence";
import { loadEntityValueMutationSnapshot } from "../src/modules/custom-attributes/application/entity-value-snapshot";
import type { EntityValueTarget } from "../src/modules/custom-attributes/application/entity-value-scope";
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
