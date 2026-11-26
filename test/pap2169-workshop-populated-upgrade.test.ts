// PAP-2169 MIG-0194: populated local predecessor upgrade, never Staging D1.
import {applyMissionCategoryRehearsal} from "./helpers/pap2394-mission-category-rehearsal";
import {applyD1Migrations,env} from "cloudflare:test";
import type {D1Migration} from "@cloudflare/vitest-pool-workers";
import {expect,it} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createFounderRequestContext,createRequestContext} from "../src/app/request-context";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {MyTimeWorkshopService,type WorkshopCaller} from "../src/modules/learning-mission/application/mytime-workshop-service";
import {D1MyTimeWorkshopStore} from "../src/modules/learning-mission/application/mytime-workshop-store";
it("PAP-2169 populated actual MIG0193 -> MIG0194 preserves canonical owners and Guest profile",async()=>{
 const e=env as Cloudflare.Env&{TEST_MIGRATIONS:D1Migration[];MIGRATION_REHEARSAL_DB:D1Database},db=e.MIGRATION_REHEARSAL_DB;
 const index=e.TEST_MIGRATIONS.findIndex(m=>m.name==="0194_mytime_workshop_events.sql");expect(index).toBeGreaterThan(0);
 await applyD1Migrations(db,e.TEST_MIGRATIONS.slice(0,index));
 const at="2026-11-18T00:00:00.000Z",boot=await ensureFounderBootstrap(db,createRequestContext("development"),"qa-pap2169@pino.invalid");
 const actor=boot.founderUserId,center=createCanonicalId<"center">(),mission=createCanonicalId<"learning_mission">(),staff=createCanonicalId<"staff_member">(),person=createCanonicalId<"person">(),guest=createCanonicalId<"mytime_guest">();
 await db.batch([
 db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'Workshop QA','Asia/Ho_Chi_Minh','active',?,?)").bind(center,center,at,at),
 db.prepare("INSERT INTO learning_missions(id,code,name,level,status,reconciliation_status,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES(?,?,?,1,'ACTIVE','READY',?,?,?,?)").bind(mission,mission,"QA Mission",at,at,actor,actor),
 db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Workshop QA Staff','active',?,?)").bind(staff,at,at),
 db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(person,at,at),
 db.prepare("INSERT INTO mytime_guest_profiles(id,person_id,center_id,name,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,?,'QA Guest',?,?,?,?,?)").bind(guest,person,center,at,actor,at,actor,createCanonicalId())
 ]);
 const tables=["centers","learning_missions","workforce_staff_members","persons","mytime_guest_profiles","access_users","audit_events"];
 const snapshot=()=>Promise.all(tables.map(async table=>(await db.prepare("SELECT * FROM "+table+" ORDER BY 1").all()).results));
 const before=await snapshot();
 await applyD1Migrations(db,e.TEST_MIGRATIONS.slice(index,index+1));
 expect(await snapshot()).toEqual(before);
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
 await applyMissionCategoryRehearsal(db);
 const successorBefore=await snapshot();
 const refs={requireActiveCenter:()=>Promise.resolve(),requireActiveMission:()=>Promise.resolve(),requireActiveSpecialty:()=>Promise.resolve(),requireActiveStaff:()=>Promise.resolve()};
 const authority={authorizeHo:()=>Promise.resolve(),authorizeBoRead:()=>Promise.resolve()},store=new D1MyTimeWorkshopStore(db),svc=new MyTimeWorkshopService(store,authority,refs);
 const founder:WorkshopCaller={surface:"HO",actorId:actor,context:createFounderRequestContext("development",{actorType:"founder",subject:actor})};
 const first=await svc.create(founder,{idempotencyKey:createCanonicalId(),fields:{name:"QA After Upgrade",centerId:center,startAt:"2026-11-29T14:00:00+07:00",endAt:"2026-11-29T17:00:00+07:00",missionIds:[mission],eventLeadStaffId:staff}});
 expect((await store.get(first.event.id,center))?.missionIds).toEqual([mission]);
 expect((await snapshot()).slice(0,6)).toEqual(successorBefore.slice(0,6));
 const after=await snapshot();await applyD1Migrations(db,e.TEST_MIGRATIONS.slice(index,index+1));expect(await snapshot()).toEqual(after);
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
},120_000);
