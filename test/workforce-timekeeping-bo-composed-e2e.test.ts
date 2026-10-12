import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { CenterService } from "../src/modules/center/application/center-service";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { CenterTimeContextAdapter } from "../src/modules/workforce/application/center-time-context-adapter";
import { StaffMemberService } from "../src/modules/workforce/application/staff-member-service";
import { WorkforceTimekeepingService } from "../src/modules/workforce/application/timekeeping-service";
import type { ManagerTimekeepingPage } from "../src/modules/workforce/application/timekeeping-manager-read-service";
import type { TimekeepingCorrectionResult } from "../src/modules/workforce/application/timekeeping-correction-service";
import type { WorkforceShiftAuthorizer } from "../src/modules/workforce/application/shift-operations-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal, type BoAccessResponse } from "../src/transport/bo/bo-transport";

const db=env.DB;

describe("WFM-TIME-BO F6 composed acceptance",()=>{
  it("composes assignment → self attendance → BO read → correction without rewriting raw history",async()=>{
    const ctx=createRequestContext("development"),boot=await ensureFounderBootstrap(db,ctx,"timekeeping-f6-founder@pino.invalid");
    const founder:AccessPrincipal={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:`local-password:${boot.founderUserId}`,email:boot.normalizedEmail};
    await ensurePermissionRegistry(db,ctx);
    const centerRepo=new D1CenterRepository(db),centerId=(await ensureInitialCenter(centerRepo)).id;
    const staffId=createCanonicalId<"staff_member">(),staffUserId=createCanonicalId<"access_user">(),managerUserId=createCanonicalId<"access_user">();
    const at="2026-09-06T00:00:00.000Z";
    await db.batch([
      db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'F6 Staff','active',?,?)`).bind(staffId,at,at),
      db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(staffUserId,staffId,at,at),
      db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(managerUserId,at,at),
    ]);
    const templateId=createCanonicalId<"shift_template">(),assignmentId=createCanonicalId<"shift_assignment">();
    await db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,'F6','F6 Shift','08:00','12:00','ACTIVE',?,?)`).bind(templateId,centerId,at,at).run();
    await db.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at) VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)`).bind(assignmentId,staffId,centerId,"2026-09-06",templateId,"2026-09-06T08:00","2026-09-06T12:00",JSON.stringify({sourceType:"SHIFT_TEMPLATE",shiftTemplateId:templateId}),founder.userId,at,founder.userId,at,at,at).run();
    const staffPrincipal:AccessPrincipal={userId:staffUserId,staffMemberId:staffId,externalProvider:"local_password",externalSubject:`local-password:${staffUserId}`,email:"f6-staff@pino.invalid"};
    const allow:WorkforceShiftAuthorizer={authorizeSurface:()=>Promise.resolve(),authorize:()=>Promise.resolve()};
    let now=new Date("2026-09-06T01:00:00.000Z");
    const timekeeping=new WorkforceTimekeepingService(db,allow,new StaffMemberService(db),new CenterTimeContextAdapter(new CenterService(centerRepo)),{decide:()=>Promise.resolve({allowed:true})},()=>now);
    const opened=await timekeeping.checkInSelf(ctx,staffPrincipal,centerId,assignmentId);
    expect(opened).toMatchObject({status:"OPEN",assignmentId,workDate:"2026-09-06"});
    const access=new AccessService(db),roleId=await access.createRole(ctx,founder,{roleKey:`f6-manager-${managerUserId.slice(-8)}`,displayName:"F6 Timekeeping Manager",permissionKeys:["team.bo.access","staff.timekeeping.view","staff.timekeeping.correct"]});
    await access.assignRole(ctx,founder,{userId:managerUserId,roleId,scopeType:"CENTER",scopeId:centerId});
    const manager:AccessPrincipal={userId:managerUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:`local-password:${managerUserId}`,email:"f6-manager@pino.invalid"};
    const openRead=await bo(manager,`workforce/timekeeping?centerId=${centerId}&workDate=2026-09-06`,`GET`);
    expect(timekeepingPage(openRead).data).toContainEqual(expect.objectContaining({id:opened.id,status:"OPEN",assignmentId}));
    now=new Date("2026-09-06T04:30:00.000Z");
    const closed=await timekeeping.checkOutSelf(ctx,staffPrincipal);
    expect(closed.status).toBe("CLOSED");
    const rawBefore=await db.prepare(`SELECT check_in_at,check_out_at,status FROM workforce_timekeeping_sessions WHERE id=?`).bind(opened.id).first<RawSession>();
    const closedRead=await bo(manager,`workforce/timekeeping?centerId=${centerId}&workDate=2026-09-06`,`GET`);
    expect(timekeepingPage(closedRead).data).toContainEqual(expect.objectContaining({id:opened.id,status:"CLOSED",durationSeconds:12600}));
    const correction=await executeBoAccessAsPrincipal(env,{method:"POST",path:`workforce/timekeeping/${opened.id}/corrections`,idempotencyKey:"f6-correction",body:{correctionType:"CHECK_IN_AT",correctedAt:"2026-09-06T01:15:00.000Z",reason:"F6 verified corrected arrival",expectedLatestCorrectionId:null}},manager);
    expect(correction.status).toBe(201);
    const rawAfter=await db.prepare(`SELECT check_in_at,check_out_at,status FROM workforce_timekeeping_sessions WHERE id=?`).bind(opened.id).first<RawSession>();
    expect(rawAfter).toEqual(rawBefore);
    const effective=await bo(manager,`workforce/timekeeping?centerId=${centerId}&workDate=2026-09-06`,`GET`);
    expect(timekeepingPage(effective).data).toContainEqual(expect.objectContaining({id:opened.id,anomalyFlags:["CORRECTED"],recorded:{checkInAt:"2026-09-06T01:00:00.000Z",checkOutAt:"2026-09-06T04:30:00.000Z",durationSeconds:12600},effective:{checkInAt:"2026-09-06T01:15:00.000Z",checkOutAt:"2026-09-06T04:30:00.000Z",durationSeconds:11700}}));
    const correctionResult=correctionData(correction);
    const audits=(await db.prepare(`SELECT action FROM audit_events WHERE subject_id IN (?,?) ORDER BY occurred_at,id`).bind(opened.id,correctionResult.correction.id).all<{action:string}>()).results.map((row)=>row.action);
    expect(audits).toEqual(expect.arrayContaining(["WORKFORCE_TIMEKEEPING_CHECKED_IN","WORKFORCE_TIMEKEEPING_CHECKED_OUT","WORKFORCE_TIMEKEEPING_CORRECTION_CREATED"]));
  });
});
type RawSession={check_in_at:string;check_out_at:string|null;status:"OPEN"|"CLOSED"};
function timekeepingPage(response:BoAccessResponse):ManagerTimekeepingPage{return (response.body as {data:ManagerTimekeepingPage}).data;}
function correctionData(response:BoAccessResponse):TimekeepingCorrectionResult{return (response.body as {data:TimekeepingCorrectionResult}).data;}
async function bo(principal:AccessPrincipal,path:string,method:"GET"|"POST"):Promise<BoAccessResponse>{return executeBoAccessAsPrincipal(env,{method,path},principal);}