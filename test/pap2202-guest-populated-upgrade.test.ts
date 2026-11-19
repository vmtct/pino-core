// PAP-2202 / PLT-GUEST populated predecessor rehearsal: no live D1.
/// <reference types="vite/client" />
import {applyD1Migrations,env} from "cloudflare:test";
import type {D1Migration} from "@cloudflare/vitest-pool-workers";
import {expect,it} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createRequestContext} from "../src/app/request-context";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import candidateSql from "../ops/pap2202-guest-intake-candidate.sql?raw";
it("PAP-2202 populated actual 0195 additive upgrade preserves identity, receipt and Parent facts",async()=>{
 const e=env as Cloudflare.Env&{TEST_MIGRATIONS:D1Migration[];MIGRATION_REHEARSAL_DB:D1Database},db=e.MIGRATION_REHEARSAL_DB;
 const predecessor=e.TEST_MIGRATIONS.findIndex(m=>m.name==="0195_piner_post_private_attachments.sql");
 expect(predecessor).toBeGreaterThan(0);
 await applyD1Migrations(db,e.TEST_MIGRATIONS.slice(0,predecessor+1));
 const at="2026-11-19T13:00:00.000Z",boot=await ensureFounderBootstrap(db,createRequestContext("development"),"qa-pap2202-upgrade@pino.invalid"),actor=boot.founderUserId;
 const center=createCanonicalId<"center">(),person=createCanonicalId<"person">(),guest=createCanonicalId<"mytime_guest">(),parent=createCanonicalId<"parent_user">(),contact=createCanonicalId(),audit=createCanonicalId(),req=createCanonicalId();
 await db.batch([
  db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'Guest QA','Asia/Ho_Chi_Minh','active',?,?)").bind(center,center,at,at),
  db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(person,at,at),
  db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,'QA Parent','ACTIVE',?,?,1)").bind(parent,at,at),
  db.prepare("INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at) VALUES(?,?,'ACTIVE','BO_STANDALONE_CREATE','qa',?)").bind(parent,center,at),
  db.prepare("INSERT INTO parent_contact_identifiers(id,parent_user_id,identifier_type,normalized_value,is_primary,created_at) VALUES(?,?,'PHONE','+84900000001',1,?)").bind(contact,parent,at),
  db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(?,?,?,'user',?,'identity.mytime_guest_created','mytime_guest',?,'succeeded','development','{}',1)").bind(audit,at,req,actor,guest),
  db.prepare("INSERT INTO mytime_guest_profiles(id,person_id,center_id,name,gender,phone,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,'QA Legacy','FEMALE','0900000001',?,?,?,?,?)").bind(guest,person,center,at,actor,at,actor,audit),
  db.prepare("INSERT INTO mytime_guest_receipts VALUES(?,?,'CREATE',?,?,?,1)").bind(actor,center,"a".repeat(64),"b".repeat(64),guest)
 ]);
 const tables=["persons","parent_users","parent_center_affiliations","parent_contact_identifiers","student_profiles","guardian_relationships","mytime_guest_receipts","audit_events","centers","access_users"];
 const snapshot=()=>Promise.all(tables.map(async table=>(await db.prepare("SELECT * FROM "+table+" ORDER BY 1").all()).results));
 const before=await snapshot(),legacy=await db.prepare("SELECT * FROM mytime_guest_profiles WHERE id=?").bind(guest).first();
 const statements=candidateSql.split(/;(?=\s*(?:ALTER|CREATE|$))/).map(s=>s.trim()).filter(Boolean);
 const migration={name:"pap2202-unnumbered-rehearsal.sql",queries:statements};
 await applyD1Migrations(db,[migration]);
 expect(await snapshot()).toEqual(before);
 expect(await db.prepare("SELECT * FROM mytime_guest_profiles WHERE id=?").bind(guest).first()).toEqual({...legacy,category:"UNKNOWN",guardian_parent_user_id:null,guardian_relationship:null});
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
 const p2=createCanonicalId(),g2=createCanonicalId(),audit2=createCanonicalId();
 await db.batch([db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(p2,at,at),db.prepare("INSERT INTO mytime_guest_profiles(id,person_id,center_id,name,gender,category,guardian_parent_user_id,guardian_relationship,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,'QA Minor','FEMALE','MINOR',?,'PARENT',?,?,?,?,?)").bind(g2,p2,center,parent,at,actor,at,actor,audit2)]);
 expect(await db.prepare("SELECT category,guardian_parent_user_id,phone FROM mytime_guest_profiles WHERE id=?").bind(g2).first()).toEqual({category:"MINOR",guardian_parent_user_id:parent,phone:null});
 const after=await snapshot(),guests=(await db.prepare("SELECT * FROM mytime_guest_profiles ORDER BY id").all()).results;
 await applyD1Migrations(db,[migration]);expect(await snapshot()).toEqual(after);
 expect((await db.prepare("SELECT * FROM mytime_guest_profiles ORDER BY id").all()).results).toEqual(guests);
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
},120_000);
