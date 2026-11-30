/// <reference types="vite/client" />
// PAP-1574 / PAP-2474: exact candidate migration and actual D1 batch on local test binding only.
import {applyD1Migrations,env} from "cloudflare:test";
import type {D1Migration} from "@cloudflare/vitest-pool-workers";
import {expect,it} from "vitest";
import candidateSql from "../ops/pap1574-guest-house-visit.rehearsal.sql?raw";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createRequestContext,type RequestContext} from "../src/app/request-context";
import {GuestHouseVisitStoreCandidate,type GuestVisitCommand} from "../src/modules/pinoria/infrastructure/guest-house-visit-store-candidate";
it("PAP-1574 actual migrated local D1: atomic Guest Visit, exact replay, CAS and Student preservation",async()=>{
 const e=env as typeof env&{TEST_MIGRATIONS:D1Migration[];MIGRATION_REHEARSAL_DB:D1Database};
 const db=e.MIGRATION_REHEARSAL_DB;
 await applyD1Migrations(db,e.TEST_MIGRATIONS);
 const actor=createCanonicalId<"access_user">(),center=createCanonicalId(),other=createCanonicalId(),person=createCanonicalId(),guest=createCanonicalId(),student=createCanonicalId(),studentPerson=createCanonicalId(),studentVisit=createCanonicalId();
 const at="2026-11-30T08:00:00.000Z",out="2026-11-30T09:00:00.000Z";let now=at;
 await db.batch([
 db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actor,at,at),
 ...[center,other].map(c=>db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'QA','Asia/Ho_Chi_Minh','active',?,?)").bind(c,c,at,at)),
 db.prepare("INSERT INTO persons(id,full_name,gender,mobile,created_at,updated_at,version) VALUES(?,'Synthetic Guest','FEMALE','+84900000091',?,?,1)").bind(person,at,at),
 db.prepare("INSERT INTO persons(id,full_name,created_at,updated_at,version) VALUES(?,'Synthetic Student',?,?,1)").bind(studentPerson,at,at),
 db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").bind(student,at,at),
 db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(student,studentPerson,at),
 db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(student,center,student,at,actor),
 db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,recorded_by_user_id,check_in_reason,created_at,updated_at,version) VALUES(?,?,?,?,?,'Synthetic Student arrival',?,?,1)").bind(studentVisit,student,center,at,actor,at,at),
 db.prepare("INSERT INTO mytime_guest_profiles(id,person_id,center_id,category,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,'ADULT',?,?,?,?,?)").bind(guest,person,center,at,actor,at,actor,createCanonicalId())
 ]);
 // Snapshot only the relevant application tables in this isolated fixture.
 const tables=["persons","access_users","centers","mytime_guest_profiles","student_profiles","student_visits","person_student_profile_links","person_student_profile_explicit_links","student_center_affiliations","audit_events","pinoria_selfs","pinoria_presence_events","pinoria_presence_projection_stream","attendance_records","session_participations"];
 const counts=async()=>Object.fromEntries(await Promise.all(tables.map(async t=>[t,(await db.prepare('SELECT count(*) n FROM "'+t.replaceAll('"','""')+'"').first<{n:number}>())?.n] as const)));
 const original=await counts();
 const studentBefore=await db.prepare("SELECT * FROM student_visits WHERE id=?").bind(studentVisit).first();
 const statements=candidateSql.split(/\r?\n/).filter(line=>!/^\s*(?:--|PRAGMA foreign_keys=ON;)/.test(line)).join("\n").trim().split(/;\s*(?=CREATE\s)/).map(s=>s.trim()).filter(Boolean);
 expect(statements).toHaveLength(13);
 await db.batch(statements.map(s=>db.prepare(s)));
 expect(await counts()).toEqual(original);
 const ctx:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId:actor,subject:"synthetic"}};
 const store=new GuestHouseVisitStoreCandidate(db,()=>new Date(now));
 const entry={action:"CHECK_IN",centerId:center,personId:person,guestId:guest,idempotencyKey:"qa-entry",expectedGuestVersion:1,expectedPersonVersion:1} as const;
 const count=async(t:string)=>(await db.prepare("SELECT count(*) n FROM "+t).first<{n:number}>())?.n;
 const originalAudit=await count("audit_events");
 await expect(store.transition(ctx,{...entry,centerId:other})).rejects.toThrow();
 await expect(store.transition(ctx,{...entry,expectedPersonVersion:2})).rejects.toThrow();
 expect(await count("pinoria_guest_house_visits")).toBe(0);
 expect(await count("audit_events")).toBe(originalAudit);
 await db.prepare("CREATE TRIGGER fail_guest_audit BEFORE INSERT ON audit_events WHEN NEW.action='PINORIA_GUEST_HOUSE_CHECKED_IN' BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END;").run();
 await expect(store.transition(ctx,entry)).rejects.toThrow();
 expect(await count("pinoria_guest_house_visits")).toBe(0);
 expect(await count("pinoria_guest_house_visit_receipts")).toBe(0);
 expect(await count("audit_events")).toBe(originalAudit);
 await db.prepare("DROP TRIGGER fail_guest_audit").run();
 const arrival=await store.transition(ctx,entry);
 expect(arrival.version).toBe(1);expect(arrival.replayed).toBe(false);
 expect(await store.transition(ctx,entry)).toEqual({...arrival,replayed:true});
 await expect(store.transition(ctx,{...entry,idempotencyKey:"duplicate-entry"})).rejects.toThrow();
 await expect(store.transition(ctx,{...entry,expectedGuestVersion:2})).rejects.toThrow();
 const linkedStudent=createCanonicalId();
 await db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").bind(linkedStudent,at,at).run();
 await db.prepare("INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,recorded_by_user_id,check_in_reason,created_at,updated_at,version) VALUES(?,?,?,?,?,'Synthetic conflicting Student',?,?,1)").bind(createCanonicalId(),linkedStudent,center,at,actor,at,at).run();
 await expect(db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(linkedStudent,person,at).run()).rejects.toThrow(/HOUSE_VISIT_ALREADY_OPEN/);
 now=out;
 const exit:GuestVisitCommand={action:"CHECK_OUT",centerId:center,personId:person,guestId:guest,idempotencyKey:"qa-exit",expectedVisitId:arrival.visitId,expectedVersion:1,reason:"Guest departed"};
 await expect(store.transition(ctx,{...exit,expectedVisitId:createCanonicalId()})).rejects.toThrow();
 expect(await count("audit_events")).toBe((originalAudit??0)+1);
 const departure=await store.transition(ctx,exit);
 expect(departure.version).toBe(2);expect(departure.visitId).toBe(arrival.visitId);
 expect(await store.transition(ctx,exit)).toEqual({...departure,replayed:true});
 expect(await store.transition(ctx,entry)).toEqual({...arrival,replayed:true});
 await expect(store.transition(ctx,{...exit,idempotencyKey:"duplicate-exit"})).rejects.toThrow();
 expect(await count("pinoria_guest_house_visit_receipts")).toBe(2);
 expect(await count("audit_events")).toBe((originalAudit??0)+2);
 expect(await db.prepare("SELECT * FROM student_visits WHERE id=?").bind(studentVisit).first()).toEqual(studentBefore);
 const after=await counts();
 for(const [table,n] of Object.entries(original))expect(after[table],table).toBe((n??0)+(table==="audit_events"?2:table==="student_profiles"||table==="student_visits"?1:0));
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
},120_000);
