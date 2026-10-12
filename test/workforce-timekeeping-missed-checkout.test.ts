import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import type { ResolveMissedCheckoutResult } from "../src/modules/workforce/application/timekeeping-manager-close-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal, type BoAccessResponse } from "../src/transport/bo/bo-transport";

const db=env.DB;
let founder:AccessPrincipal,manager:AccessPrincipal,centerId:CanonicalId<"center">,otherCenterId:CanonicalId<"center">;
let managerRoleId:CanonicalId<"access_role">,managerAssignmentId:CanonicalId<"access_role_assignment">;

describe("WFM-TIME-BO F4 missed checkout resolution",()=>{
  beforeAll(async()=>{
    const context=createRequestContext("development"),bootstrap=await ensureFounderBootstrap(db,context,"timekeeping-f4-founder@pino.invalid");
    founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:`local-password:${bootstrap.founderUserId}`,email:bootstrap.normalizedEmail};
    await ensurePermissionRegistry(db,context);centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
    otherCenterId=createCanonicalId<"center">();const at="2026-09-06T00:00:00.000Z";
    await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'wfm-time-f4-other','Other F4 Center','Asia/Ho_Chi_Minh','active',?,?)`).bind(otherCenterId,at,at).run();
    const userId=createCanonicalId<"access_user">();await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId,at,at).run();
    const access=new AccessService(db);
    managerRoleId=await access.createRole(context,founder,{roleKey:`timekeeping-f4-${userId.slice(-8)}`,displayName:"Timekeeping F4 Manager",permissionKeys:["team.bo.access","staff.timekeeping.view","staff.timekeeping.correct"]});
    managerAssignmentId=await access.assignRole(context,founder,{userId,roleId:managerRoleId,scopeType:"CENTER",scopeId:centerId});
    manager={userId,staffMemberId:null,externalProvider:"local_password",externalSubject:`local-password:${userId}`,email:"timekeeping-f4-manager@pino.invalid"};
  });

  it("closes the exact OPEN session with manager reason/audit while preserving Duty exception authority",async()=>{
    const f=await fixture(centerId,"resolve");
    const dutyException=createCanonicalId<"staff_duty_checkout_exception">();
    await db.prepare(`INSERT INTO workforce_staff_duty_checkout_exceptions(id,timekeeping_session_id,staff_member_id,center_id,reason,obligation_refs_json,obligation_set_hash,status,requested_at,requested_by_user_id,approved_at,approved_by_user_id,approval_proof_ref,version,created_at,updated_at) VALUES(?,?,?,?,?,'[]','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','REQUESTED',?,?,NULL,NULL,NULL,1,?,?)`).bind(dutyException,f.sessionId,f.staffId,centerId,"Duty remains separately governed",f.checkInAt,founder.userId,f.checkInAt,f.checkInAt).run();
    const response=await resolve(f.sessionId,"missed-1",{checkOutAt:"2026-09-06T04:30:00.000Z",reason:"Manager confirmed staff left at 11:30"},manager);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({data:{session:{id:f.sessionId,status:"CLOSED",checkInAt:f.checkInAt,checkOutAt:"2026-09-06T04:30:00.000Z"},resolution:{reason:"Manager confirmed staff left at 11:30",resolvedByUserId:manager.userId}}});
    const raw=await session(f.sessionId);expect(raw).toMatchObject({status:"CLOSED",check_in_at:f.checkInAt,check_out_at:"2026-09-06T04:30:00.000Z"});
    expect((await db.prepare(`SELECT count(*) count FROM workforce_timekeeping_corrections WHERE timekeeping_session_id=?`).bind(f.sessionId).first<{count:number}>())?.count).toBe(0);
    expect((await db.prepare(`SELECT status FROM workforce_staff_duty_checkout_exceptions WHERE id=?`).bind(dutyException).first<{status:string}>())?.status).toBe("REQUESTED");
    const audit=await db.prepare(`SELECT actor_id,payload_json FROM audit_events WHERE action='WORKFORCE_TIMEKEEPING_MISSED_CHECKOUT_RESOLVED' AND subject_id=?`).bind(f.sessionId).first<{actor_id:string;payload_json:string}>();
    expect(audit?.actor_id).toBe(manager.userId);
    const auditPayload=JSON.parse(audit!.payload_json) as Record<string,unknown>;
    expect(auditPayload).toMatchObject({reason:"Manager confirmed staff left at 11:30",resolutionType:"MANAGER_MISSED_CHECKOUT"});
  });

  it("replays the exact idempotent resolution and rejects changed payload",async()=>{
    const f=await fixture(centerId,"replay"),body={checkOutAt:"2026-09-06T04:00:00.000Z",reason:"Manager confirmed checkout from handover log"};
    const first=await resolve(f.sessionId,"missed-replay",body,manager);expect(first.status).toBe(200);
    const second=await resolve(f.sessionId,"missed-replay",body,manager);expect(second.status).toBe(200);expect(responseData(second)).toEqual(responseData(first));
    const changed=await resolve(f.sessionId,"missed-replay",{...body,checkOutAt:"2026-09-06T04:10:00.000Z"},manager);expect(changed.status).toBe(409);
    expect((await db.prepare(`SELECT count(*) count FROM audit_events WHERE action='WORKFORCE_TIMEKEEPING_MISSED_CHECKOUT_RESOLVED' AND subject_id=?`).bind(f.sessionId).first<{count:number}>())?.count).toBe(1);
  });

  it("requires current manager authorization even for an exact idempotent replay",async()=>{
    const f=await fixture(centerId,"revoked-replay"),body={checkOutAt:"2026-09-06T04:05:00.000Z",reason:"Replay requires current manager authority"};
    const first=await resolve(f.sessionId,"missed-revoked-replay",body,manager);expect(first.status).toBe(200);
    const access=new AccessService(db),context=createRequestContext("development");
    await access.removeRoleAssignment(context,founder,managerAssignmentId);
    expect((await resolve(f.sessionId,"missed-revoked-replay",body,manager)).status).toBe(403);
    managerAssignmentId=await access.assignRole(context,founder,{userId:manager.userId,roleId:managerRoleId,scopeType:"CENTER",scopeId:centerId});
    const restored=await resolve(f.sessionId,"missed-revoked-replay",body,manager);expect(restored.status).toBe(200);
    expect(responseData(restored)).toEqual(responseData(first));
    expect((await db.prepare(`SELECT count(*) count FROM audit_events WHERE action='WORKFORCE_TIMEKEEPING_MISSED_CHECKOUT_RESOLVED' AND subject_id=?`).bind(f.sessionId).first<{count:number}>())?.count).toBe(1);
  });

  it("fails closed on invalid timestamp/reason and unauthorized Center",async()=>{
    const f=await fixture(centerId,"invalid");
    expect((await resolve(f.sessionId,"missed-bad-order",{checkOutAt:f.checkInAt,reason:"Confirmed"},manager)).status).toBe(400);
    expect((await resolve(f.sessionId,"missed-bad-reason",{checkOutAt:"2026-09-06T04:00:00.000Z",reason:"x"},manager)).status).toBe(400);
    expect((await resolve(f.sessionId,"missed-bad-date",{checkOutAt:"not-a-date",reason:"Confirmed by manager"},manager)).status).toBe(400);
    expect((await session(f.sessionId))?.status).toBe("OPEN");
    const foreign=await fixture(otherCenterId,"foreign");
    expect((await resolve(foreign.sessionId,"missed-foreign",{checkOutAt:"2026-09-06T04:00:00.000Z",reason:"Confirmed by manager"},manager)).status).toBe(403);
    expect((await session(foreign.sessionId))?.status).toBe("OPEN");
  });

  it("allows only one concurrent resolver and preserves one audit",async()=>{
    const f=await fixture(centerId,"race"),body={checkOutAt:"2026-09-06T04:20:00.000Z",reason:"Concurrent manager resolution test"};
    const [a,b]=await Promise.all([resolve(f.sessionId,"missed-race-a",body,manager),resolve(f.sessionId,"missed-race-b",body,manager)]);
    expect([a.status,b.status].sort()).toEqual([200,409]);
    expect((await session(f.sessionId))?.status).toBe("CLOSED");
    expect((await db.prepare(`SELECT count(*) count FROM audit_events WHERE action='WORKFORCE_TIMEKEEPING_MISSED_CHECKOUT_RESOLVED' AND subject_id=?`).bind(f.sessionId).first<{count:number}>())?.count).toBe(1);
  });
});

async function fixture(targetCenter:CanonicalId<"center">,seed:string){const staffId=createCanonicalId<"staff_member">(),templateId=createCanonicalId<"shift_template">(),assignmentId=createCanonicalId<"shift_assignment">(),sessionId=createCanonicalId<"timekeeping_session">(),checkInAt="2026-09-06T01:00:00.000Z",at="2026-09-06T00:00:00.000Z";await db.batch([db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(staffId,`${seed} Staff`,at,at),db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,'F4 Shift','08:00','12:00','ACTIVE',?,?)`).bind(templateId,targetCenter,`F4-${templateId.slice(-8)}`,at,at)]);await db.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at) VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)`).bind(assignmentId,staffId,targetCenter,"2026-09-06",templateId,"2026-09-06T08:00","2026-09-06T12:00",JSON.stringify({sourceType:"SHIFT_TEMPLATE",shiftTemplateId:templateId}),founder.userId,at,founder.userId,at,at,at).run();await db.prepare(`INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at) VALUES(?,?,?,?,?,'OPEN',?,NULL,NULL,?,?)`).bind(sessionId,staffId,targetCenter,assignmentId,"2026-09-06",checkInAt,checkInAt,checkInAt).run();return{staffId,sessionId,checkInAt};}
async function resolve(sessionId:CanonicalId<"timekeeping_session">,key:string,body:Record<string,unknown>,principal:AccessPrincipal){return executeBoAccessAsPrincipal(env,{method:"POST",path:`workforce/timekeeping/${sessionId}/resolve-missed-checkout`,idempotencyKey:key,body},principal);}
type SessionSnapshot={status:"OPEN"|"CLOSED";check_in_at:string;check_out_at:string|null};
function responseData(response:BoAccessResponse):ResolveMissedCheckoutResult{return (response.body as {data:ResolveMissedCheckoutResult}).data;}
async function session(id:CanonicalId<"timekeeping_session">):Promise<SessionSnapshot|null>{return db.prepare(`SELECT status,check_in_at,check_out_at FROM workforce_timekeeping_sessions WHERE id=?`).bind(id).first<SessionSnapshot>();}