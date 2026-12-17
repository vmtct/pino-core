import {applyD1Migrations,env} from "cloudflare:test";
import type {D1Migration} from "@cloudflare/vitest-pool-workers";
import {expect,it} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";

it("PAP-2911 existing 0226 data and guards survive multi-Teacher trigger upgrade",async()=>{
 const e=env as typeof env & {TEST_MIGRATIONS:D1Migration[];MIGRATION_REHEARSAL_DB:D1Database};
 const db=e.MIGRATION_REHEARSAL_DB;
 const name="0227_workforce_multi_teacher_responsibility.sql";
 const i=e.TEST_MIGRATIONS.findIndex(m=>m.name===name);
 expect(i).toBeGreaterThan(0);
 expect(e.TEST_MIGRATIONS[i-1]?.name).toBe("0226_global_tag_association_cutover.sql");
 await applyD1Migrations(db,e.TEST_MIGRATIONS.slice(0,i));
 const at="2037-10-04T09:00:00.000Z", date="2037-10-06";
 const center=createCanonicalId(),aStaff=createCanonicalId(),bStaff=createCanonicalId(),actor=createCanonicalId(),template=createCanonicalId(),path=createCanonicalId(),space=createCanonicalId(),rc=createCanonicalId(),a=createCanonicalId(),b=createCanonicalId(),ar=createCanonicalId(),br=createCanonicalId();
 await db.batch([
   db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'multi-teacher-upgrade','Migration','Asia/Ho_Chi_Minh','active',?,?)").bind(center,at,at),
   db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Teacher A','active',?,?),(?,'Teacher B','active',?,?)").bind(aStaff,at,at,bStaff,at,at),
   db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(actor,aStaff,at,at),
   db.prepare("INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,'MULTI','Migration','18:00','21:00','ACTIVE',?,?)").bind(template,center,at,at),
   db.prepare("INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,'multi-teacher-upgrade','Migration','ACTIVE',?,?,1)").bind(path,at,at),
   db.prepare("INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,'multi-teacher-room','Migration',6,8,'ACTIVE',1,?,?)").bind(space,center,at,at),
   db.prepare("INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,'Migration',2,'18:15','19:15','FIXED_COHORT',60,6,8,'ACTIVE',1,?,?)").bind(rc,center,path,space,at,at),
 ]);
 for(const [id,staff] of [[a,aStaff],[b,bStaff]]){
   await db.prepare("INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at) VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)").bind(id,staff,center,date,template,date+"T18:00",date+"T21:00",JSON.stringify({sourceType:"SHIFT_TEMPLATE",shiftTemplateId:template}),actor,at,actor,at,at,at).run();
 }
 const responsibility=(id:string,assignment:string)=>db.prepare("INSERT INTO workforce_running_class_responsibilities(id,shift_assignment_id,role_type,running_class_id,status,version,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,created_at,updated_at) VALUES(?,?,'TEACHER',?,'ACTIVE',1,?,?,NULL,NULL,NULL,?,?)").bind(id,assignment,rc,actor,at,at,at);
 await responsibility(ar,a).run();
 await expect(responsibility(br,b).run()).rejects.toThrow(/WORKFORCE_RUNNING_CLASS_TEACHER_CONFLICT/);
 const tables=["workforce_shift_assignments","workforce_running_class_responsibilities","workforce_running_class_responsibility_legacy_sources","audit_events"];
 const snapshot=()=>Promise.all(tables.map(async t=>(await db.prepare("SELECT * FROM "+t+" ORDER BY 1").all()).results));
 const original=await snapshot();
 const schema=async()=> (await db.prepare("SELECT type,name,sql FROM sqlite_master WHERE type IN ('trigger','index') ORDER BY name").all()).results;
 const priorSchema=await schema();
 await applyD1Migrations(db,e.TEST_MIGRATIONS.slice(i,i+1));
 expect(await snapshot()).toEqual(original);
 const changed=new Set(["workforce_running_class_responsibility_context_insert","workforce_shift_role_teacher_lineage_authority_insert"]);
 const afterSchema=await schema();
 expect(afterSchema.map(row=>row.name)).toEqual(priorSchema.map(row=>row.name));
 expect(afterSchema.filter(row=>!changed.has(String(row.name)))).toEqual(priorSchema.filter(row=>!changed.has(String(row.name))));
 await responsibility(br,b).run();
 await expect(responsibility(createCanonicalId(),b).run()).rejects.toThrow(/UNIQUE constraint failed/);
 expect(await db.prepare("SELECT count(*) n FROM workforce_running_class_responsibilities WHERE running_class_id=? AND status='ACTIVE'").bind(rc).first()).toEqual({n:2});
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
},180_000);
