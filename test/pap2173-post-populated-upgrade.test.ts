// PAP-2173 / PNR-APP-HUB: local populated predecessor rehearsal, isolated D1 only.
import {applyD1Migrations,env} from "cloudflare:test";
import type {D1Migration} from "@cloudflare/vitest-pool-workers";
import {expect,it} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createRequestContext} from "../src/app/request-context";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";

it("PAP-2173 populated 0194 to 0195 preserves draft, receipts and older media",async()=>{
 const e=env as Cloudflare.Env&{TEST_MIGRATIONS:D1Migration[];MIGRATION_REHEARSAL_DB:D1Database},db=e.MIGRATION_REHEARSAL_DB;
 const index=e.TEST_MIGRATIONS.findIndex(m=>m.name==="0195_piner_post_private_attachments.sql");
 expect(index).toBeGreaterThan(0);expect(e.TEST_MIGRATIONS[index-1]?.name).toBe("0194_mytime_workshop_events.sql");
 await applyD1Migrations(db,e.TEST_MIGRATIONS.slice(0,index));
 const at="2026-11-18T00:00:00.000Z",boot=await ensureFounderBootstrap(db,createRequestContext("development"),"qa-pap2173-upgrade@pino.invalid");
 const actor=boot.founderUserId,center=createCanonicalId<"center">(),student=createCanonicalId<"student_profile">(),post=createCanonicalId<"piner_post">(),asset=createCanonicalId<"media_asset">();
 await db.batch([
 db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'Post QA','Asia/Ho_Chi_Minh','active',?,?)").bind(center,center,at,at),
 db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,'QA student',2018,6,'YEAR_MONTH','ACTIVE',?,?,1)").bind(student,at,at),
 db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(student,center,student,at,actor),
 db.prepare("INSERT INTO piner_post_drafts(id,student_id,center_id,caption,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,'Before update',?,?,?,?,?)").bind(post,student,center,at,actor,at,actor,createCanonicalId()),
 db.prepare("INSERT INTO piner_post_draft_receipts(actor_id,center_id,action,key_hash,fingerprint,post_id,committed_version) VALUES(?,?,'CREATE',?,?,?,1)").bind(actor,center,"a".repeat(64),"b".repeat(64),post),
 db.prepare("INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,byte_size,checksum_sha256,status,created_at,updated_at,delivery_class) VALUES(?,'r2','pino-member-media-test','syllabus/f1/old','image/png',1,?,'ready',?,?,'PROTECTED_MEMBER')").bind(asset,"c".repeat(64),at,at)
 ]);
 const tables=["centers","student_profiles","student_center_affiliations","piner_post_drafts","piner_post_draft_receipts","media_assets","access_users","audit_events"];
 const snapshot=()=>Promise.all(tables.map(async table=>(await db.prepare("SELECT * FROM "+table+" ORDER BY 1").all()).results));
 const before=await snapshot();
 await applyD1Migrations(db,e.TEST_MIGRATIONS.slice(index,index+1));
 expect(await snapshot()).toEqual(before);
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
 expect((await db.prepare("SELECT count(*) n FROM piner_post_attachments").first<{n:number}>())?.n).toBe(0);
 await applyD1Migrations(db,e.TEST_MIGRATIONS.slice(index,index+1));
 expect(await snapshot()).toEqual(before);
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
},120000);
