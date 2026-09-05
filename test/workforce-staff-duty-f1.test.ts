import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { createRequestContext } from "../src/app/request-context";
import { WorkforceStaffDutyService } from "../src/modules/workforce/application/staff-duty-orchestration-service";
import { WorkforceStaffDutyGateService } from "../src/modules/workforce/application/staff-duty-gate-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { LearningStaffDutyObligationSource, StaffDutyAcknowledgementObligationSource } from "../src/modules/workforce/application/staff-duty-source-adapters";
import type { StaffDutyGateContext } from "../src/modules/workforce/domain/staff-duty";
import type { StaffDutyAcknowledgement, StaffDutyAcknowledgementRepository, StaffDutyBriefing } from "../src/modules/workforce/domain/staff-duty-runtime";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const staffMemberId=createCanonicalId<"staff_member">();
const centerId=createCanonicalId<"center">();
const sessionId=createCanonicalId<"timekeeping_session">();
const base:StaffDutyGateContext={action:"CHECK_IN",staffMemberId,centerId,workDate:"2026-09-05",now:"2026-09-05T10:00:00.000Z",mode:"ADVISORY"};
const briefing:StaffDutyBriefing={briefingRef:`shift:${centerId}:2026-09-05`,revision:"a".repeat(64),staffMemberId,centerId,workDate:"2026-09-05",items:[{key:"assignment:1",label:"Piano",value:"18:00–21:00",sourceDomain:"WORKFORCE",sourceRef:"assignment-1",critical:true}]};

function ackRepo(value:StaffDutyAcknowledgement|null):StaffDutyAcknowledgementRepository{return{
  find:()=>Promise.resolve(value),
  createAcknowledgement:item=>Promise.resolve(item),
};}

describe("WFM-DUTY F1 source composition",()=>{
  it("projects current briefing revision as a pending CHECK_IN acknowledgement",async()=>{
    const source=new StaffDutyAcknowledgementObligationSource({getBriefing:()=>Promise.resolve(briefing)},ackRepo(null));
    const duties=await source.listForGate(base);
    expect(duties).toHaveLength(1);
    expect(duties[0]).toMatchObject({type:"SHIFT_BRIEFING_ACKNOWLEDGEMENT",status:"PENDING",blocking:true,sourceDomain:"WORKFORCE"});
  });

  it("only satisfies the exact briefing revision",async()=>{
    const acknowledgement:StaffDutyAcknowledgement={id:createCanonicalId<"staff_duty_acknowledgement">(),staffMemberId,centerId,workDate:base.workDate,briefingRef:briefing.briefingRef,briefingRevision:briefing.revision,acknowledgedAt:base.now,actorUserId:createCanonicalId<"access_user">()};
    const source=new StaffDutyAcknowledgementObligationSource({getBriefing:()=>Promise.resolve(briefing)},ackRepo(acknowledgement));
    expect((await source.listForGate(base))[0]).toMatchObject({status:"SATISFIED",resolutionRef:acknowledgement.id});
  });

  it("projects Learning Attendance and Diary as separate non-blocking timed duties",async()=>{
    const source=new LearningStaffDutyObligationSource({listOwnedSessions:()=>Promise.resolve([{sessionId:"session-1",scheduledEndsAt:"2026-09-05T12:00:00.000Z",attendanceSettled:false,diaryComplete:false}])});
    const context:StaffDutyGateContext={...base,action:"TIMED_MILESTONE",timekeepingSessionId:sessionId};
    const duties=await source.listForGate(context);
    expect(duties.map(item=>item.type)).toEqual(["LEARNING_SESSION_ATTENDANCE_SETTLEMENT","CLASSROOM_DIARY_COMPLETION"]);
    expect(duties.every(item=>item.blocking===false)).toBe(true);
    expect(duties[0]).toMatchObject({dueAt:"2026-09-05T12:10:00.000Z",status:"PENDING"});
    expect(duties[1]).toMatchObject({dueAt:"2026-09-05T12:30:00.000Z",status:"PENDING"});
  });

  it("filters a named milestone so the gate never receives unrelated duties",async()=>{
    const source=new LearningStaffDutyObligationSource({listOwnedSessions:()=>Promise.resolve([{sessionId:"session-1",scheduledEndsAt:"2026-09-05T12:00:00.000Z",attendanceSettled:true,diaryComplete:false}])});
    const context:StaffDutyGateContext={...base,action:"TIMED_MILESTONE",timekeepingSessionId:sessionId,milestoneRef:"session:session-1:diary"};
    const duties=await source.listForGate(context);
    expect(duties).toHaveLength(1);
    expect(duties[0]).toMatchObject({type:"CLASSROOM_DIARY_COMPLETION",milestoneRef:"session:session-1:diary"});
  });

  it("carries timed Learning duties into CHECK_OUT without changing source ownership",async()=>{
    const source=new LearningStaffDutyObligationSource({listOwnedSessions:()=>Promise.resolve([{sessionId:"session-1",scheduledEndsAt:"2026-09-05T12:00:00.000Z",attendanceSettled:true,diaryComplete:false}])});
    const context:StaffDutyGateContext={...base,action:"CHECK_OUT",timekeepingSessionId:sessionId};
    const duties=await source.listForGate(context);
    expect(duties).toHaveLength(2);
    expect(duties[1]).toMatchObject({action:"TIMED_MILESTONE",sourceDomain:"LEARNING",status:"PENDING",type:"CLASSROOM_DIARY_COMPLETION"});
  });
});


describe("WFM-DUTY F1 checkout exception persistence",()=>{
  it("approves an exact unresolved set without resolving the source duty",async()=>{
    const db=env.DB,at="2026-09-05T12:00:00.000Z";
    const center=createCanonicalId<"center">(),staff=createCanonicalId<"staff_member">(),user=createCanonicalId<"access_user">(),manager=createCanonicalId<"access_user">(),timekeeping=createCanonicalId<"timekeeping_session">();
    await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'Duty F1','Asia/Ho_Chi_Minh','active',?,?)`).bind(center,`duty-${center.slice(-8)}`,at,at).run();
    await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Duty Staff','active',?,?)`).bind(staff,at,at).run();
    await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(user,staff,at,at).run();
    await db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(manager,at,at).run();
    await db.prepare(`INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at) VALUES(?,?,?,NULL,'2026-09-05','OPEN',?,NULL,NULL,?,?)`).bind(timekeeping,staff,center,at,at,at).run();
    const principal:AccessPrincipal={userId:user,staffMemberId:staff,externalProvider:"local_password",externalSubject:"duty-user",email:"duty@example.com"};
    let approvalCalls=0;
    const dutySource={sourceDomain:"WORKFORCE",listForGate:(ctx:StaffDutyGateContext)=>Promise.resolve(ctx.action==="CHECK_OUT"?[{obligationId:"work-1",action:"CHECK_OUT" as const,kind:"SUBMISSION" as const,timekeepingSessionId:timekeeping,type:"WORK_SUBMISSION",sourceDomain:"WORKFORCE",sourceRef:"work:1",status:"PENDING" as const,blocking:false,requiredBy:"SHIFT_CLOSE",resolvedAt:null,resolutionRef:null}]:[])};
    const service=new WorkforceStaffDutyService(db,{authorize:()=>Promise.resolve()},{getBriefing:()=>Promise.resolve(null)},new WorkforceStaffDutyGateService([dutySource]),{authorize:()=>{approvalCalls++;return Promise.resolve();}},()=>new Date(at));
    const requested=await service.requestCheckoutException(createRequestContext("development"),principal,{reason:"Thiếu submission do hệ thống lớp chưa đồng bộ"});
    expect(requested).toMatchObject({status:"REQUESTED",reason:"Thiếu submission do hệ thống lớp chưa đồng bộ",obligationRefs:["WORKFORCE::WORK_SUBMISSION::work:1"]});
    const approved=await service.approveCheckoutException(createRequestContext("development"),{exceptionId:requested.id,expectedVersion:requested.version,proof:{managerUserId:manager,verifiedAt:at,proofRef:"fresh-auth:manager-1"}});
    expect(approved).toMatchObject({status:"APPROVED",approvedByUserId:manager,approvalProofRef:"fresh-auth:manager-1"});
    expect(approvalCalls).toBe(1);
    const gate=await new WorkforceStaffDutyGateService([dutySource]).evaluate({action:"CHECK_OUT",staffMemberId:staff,centerId:center,workDate:"2026-09-05",now:at,timekeepingSessionId:timekeeping,mode:"ADVISORY"});
    expect(gate.obligations[0]).toMatchObject({status:"PENDING",type:"WORK_SUBMISSION"});
    const audit=(await db.prepare(`SELECT action,payload_json FROM audit_events WHERE subject_id=? ORDER BY occurred_at`).bind(requested.id).all<{action:string;payload_json:string}>()).results;
    expect(audit.map(row=>row.action)).toEqual(["WORKFORCE_STAFF_DUTY_CHECKOUT_EXCEPTION_REQUESTED","WORKFORCE_STAFF_DUTY_CHECKOUT_EXCEPTION_APPROVED"]);
    expect(JSON.stringify(audit)).not.toContain("password");
  });
});
