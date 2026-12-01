/** PAP-2175: actual migrated local D1 projection; transport authorization tested separately. */
import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {describe,it,expect} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {HoPersonDirectoryReadService,personDirectoryQuery} from "../src/app/ho-person-directory-read-service";
const db=env.DB,at="2026-11-18T12:00:00.000Z";
describe("PAP-2175 HO Person read",()=>{
 it("projects one canonical Person with explicit roles, guest-only and orphan records; no provisioning",async()=>{
  const person=createCanonicalId<"person">(),guestPerson=createCanonicalId<"person">(),orphan=createCanonicalId<"person">(),student=createCanonicalId<"student_profile">(),unlinked=createCanonicalId<"student_profile">(),staff=createCanonicalId<"staff_member">(),guest=createCanonicalId<"mytime_guest">(),center=createCanonicalId<"center">(),actor=createCanonicalId<"access_user">(),audit=createCanonicalId<"audit_event">(),req=createCanonicalId<"request">();
  await db.batch([
   ...[person,guestPerson,orphan].map(id=>db.prepare("INSERT INTO persons(id,full_name,gender,birth_precision,mobile,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,1)").bind(id,id===person?"PAP2175 Student":id===guestPerson?"PAP2175 Guest":null,id===guestPerson?"FEMALE":null,"UNKNOWN",id===guestPerson?"+84900000001":null,at,at)),
   db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version,fixture_person_linked) VALUES(?, ?,2018,1,'YEAR_MONTH','ACTIVE',?,?,1,0)").bind(student,"PAP2175 Student",at,at),
   db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version,fixture_person_linked) VALUES(?, ?,2018,1,'YEAR_MONTH','ACTIVE',?,?,1,0)").bind(unlinked,"PAP2175 Unlinked",at,at),
   db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(staff,"PAP2175 Staff",at,at),
   db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(student,person,at),
   db.prepare("INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)").bind(staff,person,at),
   db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(center,"pap2175-qa","PAP2175 QA Center",at,at),
   db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actor,at,at),
   db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(?,?,?,'user',?,'identity.person_created','person',?,'succeeded','development','{}',1)").bind(audit,at,req,actor,guestPerson),
   db.prepare("INSERT INTO mytime_guest_profiles(id,person_id,center_id,category,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,'ADULT',?,?,?,?,?)").bind(guest,guestPerson,center,at,actor,at,actor,audit),
  ]);
  await db.prepare("UPDATE persons SET birth_year=1995,birth_month=5,birth_precision='YEAR_MONTH' WHERE id=?").bind(guestPerson).run();
  const before=await db.prepare("SELECT (SELECT count(*) FROM persons) people,(SELECT count(*) FROM pinoria_selfs) selfs,(SELECT count(*) FROM audit_events) audits").first();
  const svc=new HoPersonDirectoryReadService(db,()=>Promise.resolve(new Map([[actor,"QA Actor"]])));
  const found=await svc.page(personDirectoryQuery({q:"PAP2175 Student"}));expect(found.items).toHaveLength(1);expect(found.items[0]).toMatchObject({id:person,displayName:"PAP2175 Staff",roles:[{kind:"STUDENT",id:student},{kind:"STAFF",id:staff}],avatar:{id:null,status:"SELF_MISSING"}});
  expect(await svc.detail(guestPerson)).toMatchObject({id:guestPerson,demographics:{fullName:"PAP2175 Guest",mobile:"+84900000001",gender:"FEMALE",birthYear:1995,birthMonth:5,birthDay:null,birthPrecision:"YEAR_MONTH"},roles:[{kind:"GUEST",id:guest}],createdBy:"QA Actor",updatedBy:"QA Actor"});
  expect(await svc.detail(orphan)).toMatchObject({roles:[],displayName:null,demographics:{fullName:null,mobile:null,gender:null,birthYear:null,birthMonth:null,birthDay:null,birthPrecision:"UNKNOWN"}});
  expect(found.items[0]?.demographics).toEqual({fullName:"PAP2175 Student",mobile:null,gender:null,birthYear:null,birthMonth:null,birthDay:null,birthPrecision:"UNKNOWN"});
  expect((await svc.page(personDirectoryQuery({q:"PAP2175 Guest"}))).items[0]?.demographics).toEqual((await svc.detail(guestPerson))?.demographics);
  expect(await svc.page(personDirectoryQuery({q:"PAP2175 Unlinked"}))).toMatchObject({items:[]});
  expect((await svc.unlinkedCounts())?.students).toBeGreaterThanOrEqual(1);
  const a=await svc.page(personDirectoryQuery({q:"PAP2175",limit:1}));expect(a.items).toHaveLength(1);expect(a.nextAfter).toBe(a.items[0]?.id);
  const b=await svc.page(personDirectoryQuery({q:"PAP2175",limit:1,after:a.nextAfter}));expect(b.items).toHaveLength(1);expect(b.items[0]?.id).not.toBe(a.items[0]?.id);
  expect(await db.prepare("SELECT (SELECT count(*) FROM persons) people,(SELECT count(*) FROM pinoria_selfs) selfs,(SELECT count(*) FROM audit_events) audits").first()).toEqual(before);
 });
 it("projects only explicit Parent links and counts legacy Parent profiles without creating Person rows",async()=>{
  const person=createCanonicalId<"person">(),linked=createCanonicalId<"parent_user">(),legacy=createCanonicalId<"parent_user">();
  await db.batch([
   db.prepare("INSERT INTO persons(id,full_name,created_at,updated_at,version) VALUES(?,?,?,?,1)").bind(person,"PAP2175 Parent",at,at),
   db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version,fixture_person_linked) VALUES(?,?,'ACTIVE',?,?,1,0)").bind(linked,"PAP2175 Parent",at,at),
   db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version,fixture_person_linked) VALUES(?,?,'ACTIVE',?,?,1,0)").bind(legacy,"PAP2175 Legacy Parent",at,at),
   db.prepare("INSERT INTO person_parent_user_links(parent_user_id,person_id,link_source,created_at) VALUES(?,?,'PARENT_PINORIA_PROVISIONING',?)").bind(linked,person,at),
  ]);
  const before=await db.prepare("SELECT (SELECT count(*) FROM persons) people,(SELECT count(*) FROM parent_users) parents,(SELECT count(*) FROM person_parent_user_links) links").first();
  const svc=new HoPersonDirectoryReadService(db);
  const byName=await svc.page(personDirectoryQuery({q:"PAP2175 Parent"}));
  expect(byName.items).toHaveLength(1);
  expect(byName.items[0]).toMatchObject({id:person,displayName:"PAP2175 Parent",roles:[{kind:"PARENT",id:linked,displayName:"PAP2175 Parent",status:"ACTIVE"}]});
  expect((await svc.page(personDirectoryQuery({q:"PAP2175 Legacy Parent"}))).items).toEqual([]);
  expect((await svc.unlinkedCounts())?.parents).toBeGreaterThanOrEqual(1);
  expect(await db.prepare("SELECT (SELECT count(*) FROM persons) people,(SELECT count(*) FROM parent_users) parents,(SELECT count(*) FROM person_parent_user_links) links").first()).toEqual(before);
 });
 it("rejects query and ID boundary violations",async()=>{
  for(const q of [{limit:0},{limit:101},{after:"oops"},{q:"x".repeat(121)},{centerId:"global"}])expect(()=>personDirectoryQuery(q)).toThrow();
  await expect(new HoPersonDirectoryReadService(db).detail("bad")).rejects.toMatchObject({httpStatus:400});
 });
});
