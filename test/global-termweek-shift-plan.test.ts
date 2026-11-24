import { applyD1Migrations, env, SELF } from "cloudflare:test";
import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { CenterService } from "../src/modules/center/application/center-service";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { OperatingCycleService } from "../src/modules/operating-cycle/application/operating-cycle-service";
import { D1OperatingCycleRepository } from "../src/modules/operating-cycle/infrastructure/d1/operating-cycle-repository";
import { WorkforceWeekControlService } from "../src/modules/workforce/application/workforce-week-control-service";
import { WorkforceShiftOperationsService } from "../src/modules/workforce/application/shift-operations-service";
import { StaffMemberService } from "../src/modules/workforce/application/staff-member-service";
import { PolicyResolver } from "../src/modules/policy-center/application/policy-resolver";
import { PolicyService } from "../src/modules/policy-center/application/policy-service";
import { createPolicyDefinitionRegistry } from "../src/app/policy-definition-registry";
import { WORKFORCE_AVAILABILITY_WINDOW_POLICY, WORKFORCE_PLANNING_WINDOW_POLICY } from "../src/modules/workforce/domain/policy";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";
import { executeWorkforcePlanningAsPrincipal } from "../src/transport/workforce/workforce-planning-transport";
import { executeWorkforceAsPrincipal } from "../src/transport/workforce/workforce-transport";
import { assignStaffCenter } from "./helpers/workforce-center-fixture";

const db=env.DB,at="2026-10-01T00:00:00.000Z",clock=()=>new Date(at);
const context=()=>createRequestContext("development");
const centers=new CenterService(new D1CenterRepository(db));
const cycles=new OperatingCycleService(new D1OperatingCycleRepository(db),centers);
const access=new AccessService(db),resolver=new PolicyResolver(db);
const controls=new WorkforceWeekControlService(db,access,resolver,clock);
const shifts=new WorkforceShiftOperationsService(db,access,cycles,{decide:()=>Promise.resolve({allowed:true})},new StaffMemberService(db),clock,controls);
let a:CanonicalId<"center">,b:CanonicalId<"center">,week:CanonicalId<"term-week">,termId:CanonicalId<"term">;
let founder:AccessPrincipal,staff:AccessPrincipal,manager:AccessPrincipal;
let n=30000;
function replay(){n++;return{idempotencyKeyHash:n.toString(16).padStart(64,"0"),requestFingerprint:(n+10000).toString(16).padStart(64,"0")};}
async function user(staffMemberId:CanonicalId<"staff_member">|null):Promise<AccessPrincipal>{
 const userId=createCanonicalId<"access_user">();
 await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(userId,staffMemberId,at,at).run();
 return{userId,staffMemberId,externalProvider:"local_password",externalSubject:`local-password:${userId}`,email:`${userId}@pino.invalid`};
}
async function newStaff(label:string){const id=createCanonicalId<"staff_member">();await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(id,label,at,at).run();return id;}

describe("global TermWeek and Center Shift Plan",()=>{
 beforeAll(async()=>{
  vi.useFakeTimers();vi.setSystemTime(clock());
  const boot=await ensureFounderBootstrap(db,context(),"global-weeks-founder@pino.invalid");
  founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:`local-password:${boot.founderUserId}`,email:boot.normalizedEmail};
  a=(await ensureInitialCenter(new D1CenterRepository(db))).id;b=createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'Center B','Asia/Ho_Chi_Minh','active',?,?)").bind(b,`global-b-${b}`,at,at).run();
  const result=await executeBoAccessAsPrincipal(env,{method:"POST",path:"operating-cycle/global/terms",idempotencyKey:"global-term",body:{code:"GLOBAL-2026",displayName:"HO Global",startDate:"2026-10-01",endDate:"2026-12-31"}},founder);
  expect(result.status).toBe(201);termId=(result.body as {data:{id:typeof termId}}).data.id;
  const weekResult=await executeBoAccessAsPrincipal(env,{method:"POST",path:`operating-cycle/global/terms/${termId}/weeks`,idempotencyKey:"global-week",body:{code:"W1",ordinal:1,startDate:"2026-10-12",endDate:"2026-10-18",rhythmKey:"BUILD"}},founder);
  expect(weekResult.status).toBe(201);week=(weekResult.body as {data:{id:typeof week}}).data.id;
  staff=await user(await newStaff("Two Center Staff"));
  const roleId=await access.createRole(context(),founder,{roleKey:"multi-center-staff",displayName:"Multi Center Staff",permissionKeys:["workforce.availability.submit","staff.schedule.view_self"]});
  for(const centerId of [a,b])await access.assignRole(context(),founder,{userId:staff.userId,roleId,scopeType:"CENTER",scopeId:centerId});
  manager=await user(null);
  const managerRole=await access.createRole(context(),founder,{roleKey:"center-a-manager",displayName:"A manager",permissionKeys:["team.bo.access","operating_cycle.manage","workforce.plan.view","workforce.plan.edit","workforce.assignment.assign","workforce.availability.lock","workforce.availability.reopen","workforce.availability.registration.manage"]});
  await access.assignRole(context(),founder,{userId:manager.userId,roleId:managerRole,scopeType:"CENTER",scopeId:a});
  const ps=new PolicyService(db,access,createPolicyDefinitionRegistry(),clock);
  for(const definition of [WORKFORCE_AVAILABILITY_WINDOW_POLICY,WORKFORCE_PLANNING_WINDOW_POLICY]){
   const draft=await ps.createDraft(context(),founder,definition,{type:"GLOBAL",id:null},{...replay(),value:{autoLock:{enabled:false,timeLocal:"20:00",daysBeforeWeekStart:1}},changeReason:"Test global window"});
   await ps.publish(context(),founder,definition,draft.versionId,{...replay(),effectiveFrom:at,expectedRevision:draft.revision});
  }
 });
 afterAll(()=>vi.useRealTimers());
 it("shares one canonical week and prevents Center permission from authoring global time",async()=>{
  for(const centerId of [a,b]){
   const read=await executeWorkforcePlanningAsPrincipal(env,{method:"GET",path:"global-weeks",body:{centerId}},founder);
   expect(read.status).toBe(200);expect(read.body).toMatchObject({data:{termWeeks:[{id:week,termId}]}});
  }
  const denied=await executeBoAccessAsPrincipal(env,{method:"POST",path:"operating-cycle/global/terms",idempotencyKey:"denied",body:{code:"BAD",displayName:"bad",startDate:"2026-10-01",endDate:"2026-12-31"}},manager);
  expect(denied.status).toBe(403);
  expect((await executeWorkforcePlanningAsPrincipal(env,{method:"GET",path:"global-weeks",body:{centerId:b}},manager)).status).toBe(403);
  expect(await cycles.getTerm(termId,a)).toBeNull();
  await expect(db.prepare("UPDATE term_weeks SET term_id=? WHERE id=?").bind(createCanonicalId(),week).run()).rejects.toThrow(/TERM_WEEK_IDENTITY_IMMUTABLE/);
  await expect(db.prepare("UPDATE terms SET scope_type='CENTER' WHERE id=?").bind(termId).run()).rejects.toThrow(/TERM_SCOPE_IDENTITY_IMMUTABLE/);
  expect((await SELF.fetch("https://core.invalid/operating-cycle/global/terms",{method:"POST"})).status).toBe(404);
 });
 it("does not create a plan through the toggle; A open does not open B",async()=>{
  await expect(controls.setAvailabilityRegistration(context(),manager,{...replay(),centerId:a,termWeekId:week,expectedVersion:0,reason:"toggle absent",open:true})).rejects.toMatchObject({httpStatus:409});
  expect(await db.prepare("SELECT 1 FROM workforce_week_controls WHERE center_id=? AND term_week_id=?").bind(a,week).first()).toBeNull();
  const command={...replay(),centerId:a,termWeekId:week,expectedVersion:0,reason:"Explicit plan A",open:true};
  expect(await controls.createShiftPlan(context(),manager,command)).toMatchObject({shiftPlanExists:true,state:"OPEN",controlVersion:1});
  expect(await controls.createShiftPlan(context(),manager,command)).toMatchObject({controlVersion:1});
  expect(await controls.availability(b,week)).toMatchObject({shiftPlanExists:false,state:"LOCKED",reason:"REGISTRATION_CLOSED"});
  await expect(shifts.getOrCreateOwnAvailabilityDraft(staff,week,b)).rejects.toMatchObject({httpStatus:403});
  await expect(shifts.listOwnAvailableShiftTemplates(staff,week,b)).rejects.toMatchObject({httpStatus:403});
  await expect(controls.createShiftPlan(context(),manager,{...replay(),centerId:b,termWeekId:week,expectedVersion:0,reason:"unauthorized",open:true})).rejects.toMatchObject({httpStatus:403});
 });
 it("stores independent availability for the same staff/week and leaves submitted history readable when closed",async()=>{
  await controls.createShiftPlan(context(),founder,{...replay(),centerId:b,termWeekId:week,expectedVersion:0,reason:"Explicit plan B",open:false});
  await expect(shifts.getOrCreateOwnAvailabilityDraft(staff,week,b)).rejects.toMatchObject({httpStatus:403});
  await controls.setAvailabilityRegistration(context(),founder,{...replay(),centerId:b,termWeekId:week,expectedVersion:1,reason:"Open B",open:true});
  const first=await shifts.getOrCreateOwnAvailabilityDraft(staff,week,a),second=await shifts.getOrCreateOwnAvailabilityDraft(staff,week,b);
  expect(first.id).not.toBe(second.id);expect(first.termWeekId).toBe(second.termWeekId);
  const submitted=await shifts.submitOwnAvailability(context(),staff,first.id,first.version);
  await controls.setAvailabilityRegistration(context(),founder,{...replay(),centerId:a,termWeekId:week,expectedVersion:1,reason:"Close A",open:false});
  expect((await shifts.getOwnAvailability(staff,week,a))?.id).toBe(first.id);
  expect((await shifts.getOwnAvailability(staff,week,b))?.id).toBe(second.id);
  await expect(shifts.replaceOwnAvailabilityItems(staff,submitted.id,submitted.version,[])).rejects.toMatchObject({httpStatus:403});
  await expect(shifts.submitOwnAvailability(context(),staff,submitted.id,submitted.version)).rejects.toMatchObject({httpStatus:403});
  const read=await executeWorkforceAsPrincipal(env,{method:"GET",path:"availability",body:{centerId:a,termWeekId:week}},staff);
  expect(read.status).toBe(200);expect(read.body).toMatchObject({data:{id:first.id,status:"SUBMITTED"}});
  const wrong=await executeWorkforceAsPrincipal(env,{method:"PUT",path:"availability/items",body:{centerId:b,termWeekId:week,submissionId:first.id,expectedVersion:submitted.version,items:[]}},staff);
  expect(wrong.status).toBe(404);
  await expect(db.prepare("UPDATE workforce_availability_submissions SET center_id=?,version=version+1 WHERE id=?").bind(a,second.id).run()).rejects.toThrow();
 });
 it("filters active assigned staff and rejects cross-Center overlap while allowing replacement",async()=>{
  const outsider=await newStaff("No Center"),onlyA=await newStaff("Only A");await assignStaffCenter(db,onlyA,a);
  const projection=await shifts.getWeeklyPlanningProjection(founder,{centerId:b,termWeekId:week});
  expect(projection.staff.map(row=>row.id)).toContain(staff.staffMemberId);
  expect(projection.staff.map(row=>row.id)).not.toContain(outsider);expect(projection.staff.map(row=>row.id)).not.toContain(onlyA);
  const ta=await shifts.createShiftTemplate(founder,{centerId:a,code:"GA",displayLabel:"A",startLocalTime:"09:00",endLocalTime:"12:00"});
  const tb=await shifts.createShiftTemplate(founder,{centerId:b,code:"GB",displayLabel:"B",startLocalTime:"10:00",endLocalTime:"13:00"});
  const payload={staffMemberId:staff.staffMemberId!,workDate:"2026-10-13",termWeekId:week};
  await expect(shifts.createAssignment(context(),founder,{...replay(),...payload,staffMemberId:onlyA,centerId:b,shiftTemplateId:tb.id})).rejects.toMatchObject({httpStatus:403});
  const first=await shifts.createAssignment(context(),founder,{...replay(),...payload,centerId:a,shiftTemplateId:ta.id});
  await expect(shifts.createAssignment(context(),founder,{...replay(),...payload,centerId:b,shiftTemplateId:tb.id})).rejects.toMatchObject({httpStatus:409});
  await shifts.cancelAssignment(context(),founder,first.id,"Replace",replay());
  const replacement=await shifts.createAssignment(context(),founder,{...replay(),...payload,centerId:a,shiftTemplateId:ta.id,replacesAssignmentId:first.id});
  expect(replacement.replacesAssignmentId).toBe(first.id);
  expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
 });
 it("requires the policy window as well as registration and filters expired/inactive Center assignments",async()=>{
  await controls.setAvailabilityRegistration(context(),founder,{...replay(),centerId:a,termWeekId:week,expectedVersion:2,reason:"Open A for policy check",open:true});
  await controls.lockAvailability(context(),founder,{...replay(),centerId:a,termWeekId:week,expectedVersion:3,reason:"Policy review lock"});
  expect(await controls.availability(a,week)).toMatchObject({availabilityRegistrationOpen:true,state:"LOCKED"});
  await expect(shifts.listOwnAvailableShiftTemplates(staff,week,a)).rejects.toMatchObject({httpStatus:403});
  const expired=await newStaff("Expired Center staff"),archived=await newStaff("Archived Role staff");
  const expiredAssignment=await assignStaffCenter(db,expired,b),archivedAssignment=await assignStaffCenter(db,archived,b);
  await db.prepare("UPDATE access_role_assignments SET effective_until=? WHERE user_id=? AND role_id=?").bind(at,expiredAssignment.userId,expiredAssignment.roleId).run();
  await db.prepare("UPDATE access_roles SET status='archived',archived_at=? WHERE id=?").bind(at,archivedAssignment.roleId).run();
  const projection=await shifts.getWeeklyPlanningProjection(founder,{centerId:b,termWeekId:week});
  expect(projection.staff.map(row=>row.id)).not.toContain(expired);expect(projection.staff.map(row=>row.id)).not.toContain(archived);
  expect((await db.prepare("SELECT count(*) n FROM audit_events WHERE action='WORKFORCE_SHIFT_PLAN_CREATED' AND subject_id=?").bind(week).first<{n:number}>())?.n).toBe(2);
 });

});

it("rehearses 0140–0141 on nonempty local D1: workforce data, non-retired triggers and FK survive",async()=>{
 const e=env as typeof env & {TEST_MIGRATIONS:D1Migration[];MIGRATION_REHEARSAL_DB:D1Database};
 const rehearsal=e.MIGRATION_REHEARSAL_DB;
 const previous=e.TEST_MIGRATIONS.filter(m=>m.name<"0140");
 await applyD1Migrations(rehearsal,previous);
 const cid=createCanonicalId(),sid=createCanonicalId(),uid=createCanonicalId(),tid=createCanonicalId(),wid=createCanonicalId(),template=createCanonicalId(),submission=createCanonicalId();
 await rehearsal.batch([
  rehearsal.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'migration-center','Migration','Asia/Ho_Chi_Minh','active',?,?)").bind(cid,at,at),
  rehearsal.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Migration Staff','active',?,?)").bind(sid,at,at),
  rehearsal.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(uid,sid,at,at),
  rehearsal.prepare("INSERT INTO terms(id,center_id,code,display_name,start_date,end_date,created_at,updated_at) VALUES(?,?,'LEGACY','Legacy','2026-01-01','2026-12-31',?,?)").bind(tid,cid,at,at),
  rehearsal.prepare("INSERT INTO term_weeks(id,term_id,code,ordinal,start_date,end_date,rhythm_key,created_at,updated_at) VALUES(?,?,'W1',1,'2026-01-01','2026-12-31','BUILD',?,?)").bind(wid,tid,at,at),
  rehearsal.prepare("INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,'MIG','Migration','09:00','12:00','ACTIVE',?,?)").bind(template,cid,at,at),
  rehearsal.prepare("INSERT INTO workforce_availability_submissions(id,staff_member_id,center_id,term_week_id,status,version,last_mutation_id,submitted_at,created_at,updated_at) VALUES(?,?,?,?,'SUBMITTED',3,?,?,?,?)").bind(submission,sid,cid,wid,createCanonicalId(),at,at,at),
  rehearsal.prepare("INSERT INTO workforce_availability_items(submission_id,work_date,shift_template_id,created_at) VALUES(?,'2026-10-13',?,?)").bind(submission,template,at),
 ]);
 for(let i=0;i<63;i++){
  const date=new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10);
  await rehearsal.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,term_week_id,status,assigned_by_user_id,assigned_at,created_at,updated_at,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at)
   VALUES(?,?,?,?,?,?,'ACTIVE',?,?,?,?,'FULL_SHIFT',?,?,?,?,?)`).bind(createCanonicalId(),sid,cid,date,template,wid,uid,at,at,at,`${date}T09:00`,`${date}T12:00`,JSON.stringify({sourceType:"SHIFT_TEMPLATE",shiftTemplateId:template}),uid,at).run();
 }
 const tables=["workforce_availability_submissions","workforce_availability_items","workforce_shift_assignments","term_weeks"];
 const originalColumns=await Promise.all(tables.map(async t=>(await rehearsal.prepare(`PRAGMA table_info(${t})`).all<{name:string}>()).results.map(({name})=>`"${name.replaceAll('"','""')}"`).join(",")));
 const before=await Promise.all(tables.map((t,i)=>rehearsal.prepare(`SELECT ${originalColumns[i]} FROM ${t} ORDER BY 1`).all()));
 const oldTriggers=(await rehearsal.prepare("SELECT name FROM sqlite_master WHERE type='trigger' ORDER BY name").all<{name:string}>()).results.map(r=>r.name);
 await applyD1Migrations(rehearsal,e.TEST_MIGRATIONS.filter(m=>m.name==="0140_global_terms_center_shift_plans.sql"||m.name==="0141_pinoria_loadout_subject_guard_fix.sql"));
 for(let i=0;i<tables.length;i++)expect((await rehearsal.prepare(`SELECT ${originalColumns[i]} FROM ${tables[i]} ORDER BY 1`).all()).results).toEqual(before[i]!.results);
 expect((await rehearsal.prepare("SELECT count(*) n FROM workforce_shift_assignments").first<{n:number}>())?.n).toBe(63);
 const afterTriggers=(await rehearsal.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all<{name:string}>()).results.map(r=>r.name);
 const retiredBy0141=new Set(["pinoria_character_loadout_update_learner_guard"]);
 expect(oldTriggers).toContain("pinoria_character_loadout_update_learner_guard");
 expect(afterTriggers).not.toContain("pinoria_character_loadout_update_learner_guard");
 expect(afterTriggers).toContain("pinoria_character_loadout_update_subject_guard");
 expect(afterTriggers).toEqual(expect.arrayContaining(oldTriggers.filter(name=>!retiredBy0141.has(name))));
 expect((await rehearsal.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
 expect(await rehearsal.prepare("SELECT scope_type FROM terms WHERE id=?").bind(tid).first()).toEqual({scope_type:"CENTER"});
 const optionalNoteMigration=e.TEST_MIGRATIONS.find(m=>m.name==="0145_optional_workforce_shift_assignment_note.sql");
 expect(optionalNoteMigration?.name).toBe("0145_optional_workforce_shift_assignment_note.sql");
 if(!optionalNoteMigration)throw new Error("PAP-1111 · Optional Shift Assignment Note migration is missing");
 await applyD1Migrations(rehearsal,[optionalNoteMigration]);
 const assignmentColumns=(await rehearsal.prepare("PRAGMA table_info(workforce_shift_assignments)").all<{name:string}>()).results.map(row=>row.name);
 expect(assignmentColumns).toContain("note");
 expect((await rehearsal.prepare("SELECT count(*) n FROM workforce_shift_assignments WHERE note IS NOT NULL").first<{n:number}>())?.n).toBe(0);
 expect((await rehearsal.prepare("SELECT count(*) n FROM workforce_shift_assignments").first<{n:number}>())?.n).toBe(63);
 for(let i=0;i<tables.length;i++)expect((await rehearsal.prepare(`SELECT ${originalColumns[i]} FROM ${tables[i]} ORDER BY 1`).all()).results).toEqual(before[i]!.results);
},60_000);
