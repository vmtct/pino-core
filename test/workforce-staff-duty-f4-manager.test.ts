import "./helpers/enable-legacy-person-actor-fixture-views";
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderLocalPasswordBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { prepareNewStaffPasswordCredential, prepareStaffPasswordMaterial } from "../src/modules/access-control/application/staff-password-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { StaffDutyLearningProjectionService } from "../src/modules/participation/application/staff-duty-learning-projection-service";
import { WorkforceStaffDutyGateService } from "../src/modules/workforce/application/staff-duty-gate-service";
import { WorkforceStaffDutyService } from "../src/modules/workforce/application/staff-duty-orchestration-service";
import { LearningStaffDutyObligationSource, StaffDutyAcknowledgementObligationSource, WorkforceShiftBriefingSource } from "../src/modules/workforce/application/staff-duty-source-adapters";
import { D1StaffDutyRepository } from "../src/modules/workforce/infrastructure/d1/staff-duty-repository";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

const db=env.DB, at="2026-09-05T12:00:00.000Z", pepper="f4-manager-pepper-at-least-thirty-two-characters";
let founder:AccessPrincipal;

beforeAll(async()=>{
  const boot=await ensureFounderLocalPasswordBootstrap(db,createRequestContext("development"),"f4-founder@pino.invalid","f4-founder-password",pepper);
  founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:`local-password:${boot.founderUserId}`,email:boot.normalizedEmail};
  await ensurePermissionRegistry(db,createRequestContext("development"));
});
async function fixture(seed:string){
  const access=new AccessService(db);
  const center=createCanonicalId<"center">(),staff=createCanonicalId<"staff_member">(),staffUser=createCanonicalId<"access_user">(),manager=createCanonicalId<"access_user">();
  const timekeeping=createCanonicalId<"timekeeping_session">(),path=createCanonicalId<"path_program">(),session=createCanonicalId<"session">(),student=createCanonicalId<"student_profile">();
  const participation=createCanonicalId<"session_participation">(),attendance=createCanonicalId<"attendance">();
  const managerEmail=`${seed}-${manager.slice(-8)}@pino.invalid`, managerPassword=`${seed}-manager-password`;
  await db.batch([
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(center,`${seed}-${center.slice(-6)}`,`${seed} Center`,at,at),
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(staff,`${seed} Staff`,at,at),
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(staffUser,staff,at,at),
    db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(manager,at,at),
    db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)`).bind(path,`${seed}-${path.slice(-6)}`,seed,at,at),
    db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,6,'YEAR_MONTH','ACTIVE',?,?,1)`).bind(student,`${seed} Learner`,at,at),
  ]);
  await db.batch([
    db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,calendar_provenance_json,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,'2026-09-05','2026-09-05T09:00','2026-09-05T10:00','2026-09-05T02:00:00.000Z','2026-09-05T03:00:00.000Z','Asia/Ho_Chi_Minh','[]','SCHEDULED',1,?,?,?)`).bind(session,center,path,founder.userId,at,at),
    db.prepare(`INSERT INTO session_learning_owners(session_id,staff_member_id,assigned_at,assigned_by_user_id,assignment_source,updated_at,version) VALUES(?,?,?,?,'OPERATOR',?,1)`).bind(session,staff,at,founder.userId,at),
    db.prepare(`INSERT INTO session_participations(id,student_profile_id,session_id,participation_basis,commercial_consequence,authorized_by_user_id,authorization_reason,settled_at,created_at) VALUES(?,?,?,'AUTHORIZED_EXCEPTION','NO_SERVICE_UNIT',?,'F4 fixture',?,?)`).bind(participation,student,session,founder.userId,at,at),
    db.prepare(`INSERT INTO attendance_records(id,session_participation_id,status,recorded_at,recorded_by_user_id,created_at,updated_at,version) VALUES(?,?,'PRESENT',?,?,?,?,1)`).bind(attendance,participation,at,founder.userId,at,at),
    db.prepare(`INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at) VALUES(?,?,?,NULL,'2026-09-05','OPEN',?,NULL,NULL,?,?)`).bind(timekeeping,staff,center,at,at,at),
  ]);
  const boRole=await access.createRole(createRequestContext("development"),founder,{roleKey:`${seed}-bo-${manager.slice(-6)}`,displayName:"F4 BO access",permissionKeys:["team.bo.access"]});
  const dutyRole=await access.createRole(createRequestContext("development"),founder,{roleKey:`${seed}-duty-${manager.slice(-6)}`,displayName:"F4 duty manager",permissionKeys:["workforce.duty_exception.view","workforce.duty_exception.approve"]});
  await access.assignRole(createRequestContext("development"),founder,{userId:manager,roleId:boRole,scopeType:"GLOBAL",scopeId:null});
  await access.assignRole(createRequestContext("development"),founder,{userId:manager,roleId:dutyRole,scopeType:"CENTER",scopeId:center});
  const material=await prepareStaffPasswordMaterial(managerEmail,managerPassword,pepper);
  await prepareNewStaffPasswordCredential(db,manager,material,at).run();
  const managerPrincipal:AccessPrincipal={userId:manager,staffMemberId:null,externalProvider:"local_password",externalSubject:`local-password:${manager}`,email:managerEmail};
  const staffPrincipal:AccessPrincipal={userId:staffUser,staffMemberId:staff,externalProvider:"local_password",externalSubject:`local-password:${staffUser}`,email:`${seed}-staff@pino.invalid`};
  const repository=new D1StaffDutyRepository(db),briefings=new WorkforceShiftBriefingSource(db);
  const learning=new LearningStaffDutyObligationSource(new StaffDutyLearningProjectionService(db));
  const acknowledgements=new StaffDutyAcknowledgementObligationSource(briefings,repository);
  const gate=new WorkforceStaffDutyGateService([acknowledgements,learning],["WORKFORCE","LEARNING"]);
  const duty=new WorkforceStaffDutyService(db,{authorize:()=>Promise.resolve()},briefings,gate,{authorize:()=>Promise.resolve()},()=>new Date(at));
  const exception=await duty.requestCheckoutException(createRequestContext("development"),staffPrincipal,{reason:"Diary chưa kịp hoàn tất trước lúc bàn giao"});
  return{center,staff,timekeeping,session,manager,managerPassword,managerPrincipal,exception,gate};
}

describe("WFM-DUTY F4 manager checkout exception BO transport",()=>{
  it("lists and approves the exact request with fresh manager password proof without resolving Diary",async()=>{
    const f=await fixture("f4-approve");
    const testEnv={DB:db,APP_ENV:"development",STAFF_PASSWORD_PEPPER:pepper} as unknown as Env;
    const beforeSessions=await db.prepare(`SELECT count(*) count FROM access_staff_sessions WHERE user_id=?`).bind(f.manager).first<{count:number}>();
    const list=await executeBoAccessAsPrincipal(testEnv,{method:"GET",path:"workforce/duty/checkout-exceptions",resource:{centerId:f.center}},f.managerPrincipal);
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({data:[{exception:{id:f.exception.id,status:"REQUESTED",reason:"Diary chưa kịp hoàn tất trước lúc bàn giao"},staff:{id:f.staff},center:{id:f.center},session:{id:f.timekeeping,status:"OPEN"}}]});
    const approve=await executeBoAccessAsPrincipal(testEnv,{method:"POST",path:`workforce/duty/checkout-exceptions/${f.exception.id}/approve`,resource:{centerId:f.center},body:{expectedVersion:f.exception.version,password:f.managerPassword}},f.managerPrincipal);
    expect(approve.status).toBe(200);
    expect(approve.body).toMatchObject({data:{id:f.exception.id,status:"APPROVED",approvedByUserId:f.manager}});
    const approved=(approve.body as {data:{approvalProofRef:string}}).data;
    expect(approved.approvalProofRef).toMatch(/^staff-password-verification:/);
    const afterSessions=await db.prepare(`SELECT count(*) count FROM access_staff_sessions WHERE user_id=?`).bind(f.manager).first<{count:number}>();
    expect(afterSessions?.count).toBe(beforeSessions?.count);
    const evaluated=await f.gate.evaluate({action:"CHECK_OUT",staffMemberId:f.staff,centerId:f.center,workDate:"2026-09-05",now:at,timekeepingSessionId:f.timekeeping,mode:"ADVISORY"});
    expect(evaluated.obligations.some(item=>item.type==="CLASSROOM_DIARY_COMPLETION"&&item.status==="PENDING")).toBe(true);
    const audits=(await db.prepare(`SELECT action,payload_json FROM audit_events WHERE subject_id IN (?,?) ORDER BY occurred_at,id`).bind(f.manager,f.exception.id).all<{action:string;payload_json:string}>()).results;
    expect(audits.some(row=>row.action==="ACCESS_STAFF_PASSWORD_REVERIFIED")).toBe(true);
    expect(audits.some(row=>row.action==="WORKFORCE_STAFF_DUTY_CHECKOUT_EXCEPTION_APPROVED")).toBe(true);
    expect(JSON.stringify(audits)).not.toContain(f.managerPassword);
  });

  it("paginates the manager queue without hiding older requested exceptions",async()=>{
    const f=await fixture("f4-pagination");
    const olderId=createCanonicalId<"staff_duty_checkout_exception">();
    await db.prepare(`INSERT INTO workforce_staff_duty_checkout_exceptions(id,timekeeping_session_id,staff_member_id,center_id,reason,obligation_refs_json,obligation_set_hash,status,requested_at,requested_by_user_id,approved_at,approved_by_user_id,approval_proof_ref,version,created_at,updated_at) VALUES(?,?,?,?,?,'[]','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','REQUESTED','2026-09-05T11:00:00.000Z',?,NULL,NULL,NULL,1,'2026-09-05T11:00:00.000Z','2026-09-05T11:00:00.000Z')`).bind(olderId,f.timekeeping,f.staff,f.center,'Older pending request',f.manager).run();
    const testEnv={DB:db,APP_ENV:"development",STAFF_PASSWORD_PEPPER:pepper} as unknown as Env;
    const first=await executeBoAccessAsPrincipal(testEnv,{method:"GET",path:"workforce/duty/checkout-exceptions",resource:{centerId:f.center},body:{limit:1}},f.managerPrincipal);
    expect(first.status).toBe(200);
    const firstBody=first.body as {data:Array<{exception:{id:string}}>;page:{nextCursor:string|null}};
    expect(firstBody.data).toHaveLength(1);
    expect(firstBody.page.nextCursor).toEqual(expect.any(String));
    const second=await executeBoAccessAsPrincipal(testEnv,{method:"GET",path:"workforce/duty/checkout-exceptions",resource:{centerId:f.center},body:{limit:1,cursor:firstBody.page.nextCursor}},f.managerPrincipal);
    expect(second.status).toBe(200);
    expect((second.body as {data:Array<{exception:{id:string}}>}).data.map(item=>item.exception.id)).toContain(olderId);
  });

  it("denies approval outside the Manager Center scope before fresh credential verification",async()=>{
    const f=await fixture("f4-center-scope");
    const otherCenter=createCanonicalId<"center">();
    const testEnv={DB:db,APP_ENV:"development",STAFF_PASSWORD_PEPPER:pepper} as unknown as Env;
    const before=(await db.prepare(`SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='ACCESS_STAFF_PASSWORD_REVERIFIED'`).bind(f.manager).first<{count:number}>())?.count??0;
    const response=await executeBoAccessAsPrincipal(testEnv,{method:"POST",path:`workforce/duty/checkout-exceptions/${f.exception.id}/approve`,resource:{centerId:otherCenter},body:{expectedVersion:f.exception.version,password:f.managerPassword}},f.managerPrincipal);
    expect(response.status).toBe(403);
    const after=(await db.prepare(`SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='ACCESS_STAFF_PASSWORD_REVERIFIED'`).bind(f.manager).first<{count:number}>())?.count??0;
    expect(after).toBe(before);
    expect((await new D1StaffDutyRepository(db).findById(f.exception.id))?.status).toBe("REQUESTED");
  });

  it("rejects a wrong fresh password without approving the request",async()=>{
    const f=await fixture("f4-wrong-password");
    const testEnv={DB:db,APP_ENV:"development",STAFF_PASSWORD_PEPPER:pepper} as unknown as Env;
    const response=await executeBoAccessAsPrincipal(testEnv,{method:"POST",path:`workforce/duty/checkout-exceptions/${f.exception.id}/approve`,resource:{centerId:f.center},body:{expectedVersion:f.exception.version,password:"definitely-wrong-password"}},f.managerPrincipal);
    expect(response.status).toBe(401);
    const persisted=await new D1StaffDutyRepository(db).findById(f.exception.id);
    expect(persisted?.status).toBe("REQUESTED");
    expect(persisted?.approvedByUserId).toBeNull();
  });
});
