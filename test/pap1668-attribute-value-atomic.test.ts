/** PAP-1668 / PAP-1665: local fully migrated D1 rehearsal, NOT runtime write admission.
 * Actor/Center/entity IDs here are synthetic test fixtures. Live ACL integration is separate.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { D1AtomicWriter } from "../src/platform/persistence/atomic-writer";
import { planValueMutation } from "../src/modules/custom-attributes/domain/attribute-value-command";

const db=env.DB;
const at="2026-11-15T12:00:00.000Z";
const snapshot={revision:1,status:"ACTIVE",valueType:"select",required:true,options:["A","B"]} as const;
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
// Prototype of the persistence predicates; deliberately confined to test code.
async function write(f:Fixture,expected:number,raw="A",eventId=newId(),selected=f.center){
 const plan=planValueMutation(snapshot,expected===0?null:expected,{expectedDefinitionRevision:1,expectedValueRevision:expected,value:raw});
 const guard="EXISTS(SELECT 1 FROM attribute_definitions d WHERE d.id=? AND d.version=1 AND d.entity_type='Student' AND d.status IN ('PILOT','ACTIVE') AND (d.scope='GLOBAL' OR d.center_id=?) AND EXISTS(SELECT 1 FROM json_each(d.visibility_json) WHERE value='BO')) "+
 "AND EXISTS(SELECT 1 FROM student_profiles s JOIN student_center_affiliations a ON a.student_profile_id=s.id JOIN centers c ON c.id=a.center_id WHERE s.id=? AND s.status='ACTIVE' AND a.center_id=? AND c.status='active') "+
 "AND EXISTS(SELECT 1 FROM access_users u WHERE u.id=? AND u.status='active')";
 const guardArgs=[f.definition,selected,f.student,selected,f.actor];
 const change=expected===0?
 db.prepare("INSERT INTO entity_attribute_values(id,definition_id,entity_type,entity_id,center_id,value_json,version,created_at,updated_at,created_by_user_id,updated_by_user_id) SELECT ?,?,'Student',?,?,?,1,?,?,?,? WHERE "+guard+" AND NOT EXISTS(SELECT 1 FROM entity_attribute_values WHERE definition_id=? AND entity_type='Student' AND entity_id=? AND center_id=?)")
 .bind(newId(),f.definition,f.student,selected,plan.valueJson,at,at,f.actor,f.actor,...guardArgs,f.definition,f.student,selected):
 db.prepare("UPDATE entity_attribute_values SET value_json=?,version=version+1,updated_at=?,updated_by_user_id=? WHERE definition_id=? AND entity_type='Student' AND entity_id=? AND center_id=? AND version=? AND "+guard)
 .bind(plan.valueJson,at,f.actor,f.definition,f.student,selected,expected,...guardArgs);
 const audit=db.prepare("INSERT INTO attribute_audit_events(id,definition_id,entity_value_id,action,resulting_version,actor_user_id,center_id,payload_json,occurred_at) SELECT ?,definition_id,id,?,version,updated_by_user_id,center_id,?,? FROM entity_attribute_values WHERE changes()=1 AND definition_id=? AND entity_type='Student' AND entity_id=? AND center_id=? AND version=? AND updated_by_user_id=? AND updated_at=?")
 .bind(eventId,plan.action,JSON.stringify({previousRevision:expected,definitionRevision:1}),at,f.definition,f.student,selected,plan.nextRevision,f.actor,at);
 const r=await new D1AtomicWriter(db).commit([change,audit]);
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