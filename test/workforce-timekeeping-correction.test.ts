import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { WorkforceTimekeepingService } from "../src/modules/workforce/application/timekeeping-service";
import { StaffMemberService } from "../src/modules/workforce/application/staff-member-service";
import { CenterTimeContextAdapter } from "../src/modules/workforce/application/center-time-context-adapter";
import { CenterService } from "../src/modules/center/application/center-service";
import type { TimekeepingCorrectionResult } from "../src/modules/workforce/application/timekeeping-correction-service";
import type { ManagerTimekeepingPage } from "../src/modules/workforce/application/timekeeping-manager-read-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal, type BoAccessResponse } from "../src/transport/bo/bo-transport";

const db=env.DB;
let founder:AccessPrincipal,scoped:AccessPrincipal,centerId:CanonicalId<"center">,otherCenterId:CanonicalId<"center">;
let staffId:CanonicalId<"staff_member">,closedId:CanonicalId<"timekeeping_session">,openId:CanonicalId<"timekeeping_session">;
const rawIn="2026-09-06T01:00:00.000Z",rawOut="2026-09-06T04:30:00.000Z";

describe("WFM-TIME-BO F2 append-only correction authority",()=>{
  beforeAll(async()=>{
    const context=createRequestContext("development"),bootstrap=await ensureFounderBootstrap(db,context,"timekeeping-correction-founder@pino.invalid");
    founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:`local-password:${bootstrap.founderUserId}`,email:bootstrap.normalizedEmail};
    await ensurePermissionRegistry(db,context);centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
    otherCenterId=createCanonicalId<"center">();const at="2026-09-06T00:00:00.000Z";
    await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'wfm-time-correct-other','Other Correction Center','Asia/Ho_Chi_Minh','active',?,?)`).bind(otherCenterId,at,at).run();
    staffId=await insertStaff("Correction Staff");const assignmentId=await insertAssignment(staffId,centerId,"2026-09-06");
    closedId=await insertSession(staffId,centerId,assignmentId,"2026-09-06",rawIn,rawOut);openId=await insertSession(staffId,centerId,assignmentId,"2026-09-06","2026-09-06T05:00:00.000Z",null);
    const userId=createCanonicalId<"access_user">();await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId,at,at).run();
    const access=new AccessService(db),roleId=await access.createRole(context,founder,{roleKey:`timekeeping-correct-${userId.slice(-8)}`,displayName:"Timekeeping Corrector",permissionKeys:["team.bo.access","staff.timekeeping.view","staff.timekeeping.correct"]});
    await access.assignRole(context,founder,{userId,roleId,scopeType:"CENTER",scopeId:centerId});
    scoped={userId,staffMemberId:null,externalProvider:"local_password",externalSubject:`local-password:${userId}`,email:"timekeeping-corrector@pino.invalid"};
  });

  it("appends a correction while raw CLOSED TimekeepingSession remains unchanged",async()=>{
    const before=await rawSession(closedId),first=await correct(closedId,"key-first",{correctionType:"CHECK_IN_AT",correctedAt:"2026-09-06T01:15:00.000Z",reason:"Manager verified late recorded check-in",expectedLatestCorrectionId:null},scoped);
    expect(first.status).toBe(201);const result=correctionData(first);
    expect(result.effective).toEqual({checkInAt:"2026-09-06T01:15:00.000Z",checkOutAt:rawOut,durationSeconds:11700});
    expect(await rawSession(closedId)).toEqual(before);
    const read=await executeBoAccessAsPrincipal(env,{method:"GET",path:"workforce/timekeeping",body:{centerId,workDate:"2026-09-06",staffMemberId:staffId,status:"CLOSED"}},scoped);
    const page=(read.body as {data:ManagerTimekeepingPage}).data;
    const row=page.data.find((item)=>item.id===closedId);
    expect(row).toMatchObject({checkInAt:rawIn,checkOutAt:rawOut,durationSeconds:12600,anomalyFlags:["CORRECTED"],recorded:{checkInAt:rawIn,checkOutAt:rawOut,durationSeconds:12600},effective:{checkInAt:"2026-09-06T01:15:00.000Z",checkOutAt:rawOut,durationSeconds:11700},latestCorrection:{id:result.correction.id,correctionType:"CHECK_IN_AT",reason:"Manager verified late recorded check-in"}});

  });

  it("PAP-2429 projects own corrected history without exposing correction actor or overwriting recorded facts",async()=>{
    const service=new WorkforceTimekeepingService(db,{
      authorizeSurface:()=>Promise.resolve(),authorize:()=>Promise.resolve(),
    },new StaffMemberService(db),new CenterTimeContextAdapter(new CenterService(new D1CenterRepository(db))));
    const self={...scoped,staffMemberId:staffId};
    const history=await service.listSelfSessions(self,{centerId,startDate:"2026-09-06",endDate:"2026-09-06"});
    const closed=history.find(row=>row.id===closedId);
    expect(closed).toMatchObject({checkInAt:rawIn,checkOutAt:rawOut,corrected:true,
      effective:{checkInAt:"2026-09-06T01:15:00.000Z",checkOutAt:rawOut,durationSeconds:11700}});
    expect(closed).not.toHaveProperty("latestCorrection");
    expect(history.find(row=>row.id===openId)).toMatchObject({status:"OPEN",corrected:false,
      effective:{checkOutAt:null,durationSeconds:null}});
    expect(await service.listSelfSessions(self,{centerId:otherCenterId,startDate:"2026-09-06",endDate:"2026-09-06"})).toEqual([]);
  });

  it("accepts millisecond-precision corrected timestamps and floors duration to whole seconds",async()=>{
    const member=await insertStaff("Millisecond Correction Staff"),assignment=await insertAssignment(member,centerId,"2026-09-07");
    const session=await insertSession(member,centerId,assignment,"2026-09-07","2026-09-07T01:00:00.683Z","2026-09-07T02:00:00.752Z");
    const response=await correct(session,"key-ms-duration",{correctionType:"CHECK_OUT_AT",correctedAt:"2026-09-07T02:00:00.900Z",reason:"Preserve millisecond precision",expectedLatestCorrectionId:null},scoped);
    expect(response.status).toBe(201);
    expect(correctionData(response).effective).toEqual({checkInAt:"2026-09-07T01:00:00.683Z",checkOutAt:"2026-09-07T02:00:00.900Z",durationSeconds:3600.217});
  });

  it("supports linear supersession and rejects stale lineage",async()=>{
    const first=await latestCorrection(closedId);expect(first).not.toBeNull();
    const second=await correct(closedId,"key-second",{correctionType:"CHECK_OUT_AT",correctedAt:"2026-09-06T04:45:00.000Z",reason:"Manager verified actual checkout",expectedLatestCorrectionId:first!.id},scoped);
    expect(second.status).toBe(201);expect(correctionData(second).effective).toEqual({checkInAt:"2026-09-06T01:15:00.000Z",checkOutAt:"2026-09-06T04:45:00.000Z",durationSeconds:12600});
    const stale=await correct(closedId,"key-stale",{correctionType:"CHECK_OUT_AT",correctedAt:"2026-09-06T04:50:00.000Z",reason:"Stale manager attempt",expectedLatestCorrectionId:first!.id},scoped);
    expect(stale.status).toBe(409);
  });

  it("replays exact idempotent command even after lineage advances and rejects changed payload",async()=>{
    const first=await correctionByReason("Manager verified late recorded check-in");
    const replay=await correct(closedId,"key-first",{correctionType:"CHECK_IN_AT",correctedAt:"2026-09-06T01:15:00.000Z",reason:"Manager verified late recorded check-in",expectedLatestCorrectionId:null},scoped);
    expect(replay.status).toBe(201);expect(correctionData(replay).correction.id).toBe(first!.id);
    const changed=await correct(closedId,"key-first",{correctionType:"CHECK_IN_AT",correctedAt:"2026-09-06T01:16:00.000Z",reason:"Manager verified late recorded check-in",expectedLatestCorrectionId:null},scoped);
    expect(changed.status).toBe(409);
  });

  it("fails closed on invalid ordering, wrong workDate, OPEN session and MISSED_CHECKOUT in F2",async()=>{
    const latest=await latestCorrection(closedId);
    const badOrder=await correct(closedId,"key-order",{correctionType:"CHECK_IN_AT",correctedAt:"2026-09-06T05:00:00.000Z",reason:"Impossible ordering test",expectedLatestCorrectionId:latest!.id},scoped);expect(badOrder.status).toBe(400);
    const wrongDate=await correct(closedId,"key-date",{correctionType:"CHECK_IN_AT",correctedAt:"2026-09-05T10:00:00.000Z",reason:"Wrong work date test",expectedLatestCorrectionId:latest!.id},scoped);expect(wrongDate.status).toBe(400);
    const open=await correct(openId,"key-open",{correctionType:"CHECK_OUT_AT",correctedAt:"2026-09-06T06:00:00.000Z",reason:"Open session belongs to F4",expectedLatestCorrectionId:null},scoped);expect(open.status).toBe(409);
    const missed=await executeBoAccessAsPrincipal(env,{method:"POST",path:`workforce/timekeeping/${closedId}/corrections`,idempotencyKey:"key-missed",body:{correctionType:"MISSED_CHECKOUT",correctedAt:"2026-09-06T05:00:00.000Z",reason:"Reserved for F4",expectedLatestCorrectionId:latest!.id}},scoped);expect(missed.status).toBe(400);
  });

  it("enforces Center scope and append-only correction rows",async()=>{
    const foreignStaff=await insertStaff("Foreign Correction Staff"),assignment=await insertAssignment(foreignStaff,otherCenterId,"2026-09-06"),foreign=await insertSession(foreignStaff,otherCenterId,assignment,"2026-09-06",rawIn,rawOut);
    const denied=await correct(foreign,"key-foreign",{correctionType:"CHECK_IN_AT",correctedAt:"2026-09-06T01:10:00.000Z",reason:"Wrong Center scope",expectedLatestCorrectionId:null},scoped);expect(denied.status).toBe(403);
    const latest=await latestCorrection(closedId);await expect(db.prepare(`UPDATE workforce_timekeeping_corrections SET reason='tampered' WHERE id=?`).bind(latest!.id).run()).rejects.toThrow(/append-only/);
    await expect(db.prepare(`DELETE FROM workforce_timekeeping_corrections WHERE id=?`).bind(latest!.id).run()).rejects.toThrow(/append-only/);
  });

  it("allows only one concurrent successor and emits audit lineage",async()=>{
    const latest=await latestCorrection(closedId);
    const body={correctionType:"CHECK_OUT_AT" as const,correctedAt:"2026-09-06T04:55:00.000Z",reason:"Concurrent correction test",expectedLatestCorrectionId:latest!.id};
    const [a,b]=await Promise.all([correct(closedId,"key-race-a",body,scoped),correct(closedId,"key-race-b",body,scoped)]);
    expect([a.status,b.status].sort()).toEqual([201,409]);
    const audits=(await db.prepare(`SELECT action,subject_type,payload_json FROM audit_events WHERE action='WORKFORCE_TIMEKEEPING_CORRECTION_CREATED'`).all<{subject_type:string}>()).results;
    expect(audits.length).toBeGreaterThanOrEqual(3);expect(audits.every((item)=>item.subject_type==="timekeeping_correction")).toBe(true);
    expect(await rawSession(closedId)).toMatchObject({check_in_at:rawIn,check_out_at:rawOut,status:"CLOSED"});
  });
});

async function correct(sessionId:CanonicalId<"timekeeping_session">,key:string,body:Record<string,unknown>,principal:AccessPrincipal){return executeBoAccessAsPrincipal(env,{method:"POST",path:`workforce/timekeeping/${sessionId}/corrections`,idempotencyKey:key,body},principal);}
async function insertStaff(label:string){const id=createCanonicalId<"staff_member">(),at="2026-09-06T00:00:00.000Z";await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(id,label,at,at).run();return id;}
async function insertAssignment(memberId:CanonicalId<"staff_member">,assignmentCenterId:CanonicalId<"center">,workDate:string){const templateId=createCanonicalId<"shift_template">(),assignmentId=createCanonicalId<"shift_assignment">(),at="2026-09-06T00:00:00.000Z";await db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,'Correction Shift','08:00','12:00','ACTIVE',?,?)`).bind(templateId,assignmentCenterId,`COR-${templateId.slice(-8)}`,at,at).run();await db.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at) VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)`).bind(assignmentId,memberId,assignmentCenterId,workDate,templateId,`${workDate}T08:00`,`${workDate}T12:00`,JSON.stringify({sourceType:"SHIFT_TEMPLATE",shiftTemplateId:templateId}),founder.userId,at,founder.userId,at,at,at).run();return assignmentId;}
async function insertSession(memberId:CanonicalId<"staff_member">,sessionCenterId:CanonicalId<"center">,assignmentId:CanonicalId<"shift_assignment">,workDate:string,checkInAt:string,checkOutAt:string|null){const id=createCanonicalId<"timekeeping_session">();await db.prepare(`INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at) VALUES(?,?,?,?,?,'OPEN',?,NULL,NULL,?,?)`).bind(id,memberId,sessionCenterId,assignmentId,workDate,checkInAt,checkInAt,checkInAt).run();if(checkOutAt)await db.prepare(`UPDATE workforce_timekeeping_sessions SET status='CLOSED',check_out_at=?,close_mutation_id=?,updated_at=? WHERE id=?`).bind(checkOutAt,createCanonicalId<"workforce_mutation">(),checkOutAt,id).run();return id;}
type RawSession={id:string;staff_member_id:string;center_id:string;assignment_id:string|null;work_date:string;status:"OPEN"|"CLOSED";check_in_at:string;check_out_at:string|null;close_mutation_id:string|null;created_at:string;updated_at:string};
function correctionData(response:BoAccessResponse):TimekeepingCorrectionResult{return (response.body as {data:TimekeepingCorrectionResult}).data;}
async function rawSession(id:CanonicalId<"timekeeping_session">):Promise<RawSession|null>{return db.prepare(`SELECT id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at FROM workforce_timekeeping_sessions WHERE id=?`).bind(id).first<RawSession>();}
async function latestCorrection(id:CanonicalId<"timekeeping_session">){return db.prepare(`SELECT id,corrected_check_in_at,corrected_check_out_at FROM workforce_timekeeping_corrections c WHERE timekeeping_session_id=? AND NOT EXISTS(SELECT 1 FROM workforce_timekeeping_corrections n WHERE n.supersedes_correction_id=c.id) LIMIT 1`).bind(id).first<{id:CanonicalId<"timekeeping_correction">;corrected_check_in_at:string;corrected_check_out_at:string}>();}
async function correctionByReason(reason:string){return db.prepare(`SELECT id FROM workforce_timekeeping_corrections WHERE reason=? LIMIT 1`).bind(reason).first<{id:string}>();}