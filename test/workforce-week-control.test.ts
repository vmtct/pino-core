import { assignStaffCenter } from "./helpers/workforce-center-fixture";
import { env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPolicyDefinitionRegistry } from "../src/app/policy-definition-registry";
import { createRequestContext } from "../src/app/request-context";
import type { AccessPrincipal, AccessResourceContext } from "../src/modules/access-control/domain/types";
import { getPermissionDefinition } from "../src/modules/access-control/domain/permission-registry";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { CenterService } from "../src/modules/center/application/center-service";
import { OperatingCycleService } from "../src/modules/operating-cycle/application/operating-cycle-service";
import { D1OperatingCycleRepository } from "../src/modules/operating-cycle/infrastructure/d1/operating-cycle-repository";
import { PolicyResolver } from "../src/modules/policy-center/application/policy-resolver";
import { PolicyService } from "../src/modules/policy-center/application/policy-service";
import type { PolicyAuthorizer } from "../src/modules/policy-center/domain/policy";
import { WorkforceShiftOperationsService, type AvailabilityPolicyGate, type WorkforceShiftAuthorizer } from "../src/modules/workforce/application/shift-operations-service";
import { StaffMemberService } from "../src/modules/workforce/application/staff-member-service";
import { WorkforceWeekControlService } from "../src/modules/workforce/application/workforce-week-control-service";
import { WORKFORCE_AVAILABILITY_WINDOW_POLICY, WORKFORCE_PLANNING_WINDOW_POLICY } from "../src/modules/workforce/domain/policy";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db=env.DB;
const centers=new CenterService(new D1CenterRepository(db));
const cycles=new OperatingCycleService(new D1OperatingCycleRepository(db),centers);
const resolver=new PolicyResolver(db);
let centerId:CanonicalId<"center">,otherCenterId:CanonicalId<"center">,userId:CanonicalId<"access_user">,staffId:CanonicalId<"staff_member">;
let weekId:CanonicalId<"term-week">,registrationWeekId:CanonicalId<"term-week">,principal:AccessPrincipal;
let granted=new Set<string>();
let seq=100;
const policyAuthorizer:PolicyAuthorizer={
  authorizeSurface:()=>Promise.resolve(),
  authorize:(_p,permission,resource)=>granted.has(permission)&&scopeOk(resource)?Promise.resolve():Promise.reject(denied()),
};
const authorizer:WorkforceShiftAuthorizer={
  authorizeSurface:()=>Promise.resolve(),
  authorize:(_p,permission,resource)=>granted.has(permission)&&scopeOk(resource)?Promise.resolve():Promise.reject(denied()),
};
const legacyPolicy:AvailabilityPolicyGate={decide:()=>Promise.resolve({allowed:true})};

describe("Workforce Week Control",()=>{
  beforeAll(async()=>{
    centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
    otherCenterId=createCanonicalId<"center">();
    const at="2026-09-20T00:00:00.000Z";
    await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(otherCenterId,`wwc-${otherCenterId.slice(-6)}`,"WWC Other",at,at).run();
    staffId=createCanonicalId<"staff_member">();
    await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(staffId,"Week Staff",at,at).run();
    userId=createCanonicalId<"access_user">();
    await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId,staffId,at,at).run();
    await assignStaffCenter(db,staffId,centerId);
    principal={userId,staffMemberId:staffId,externalProvider:"local_password",externalSubject:"wwc",email:"wwc@example.com"};
    const term=await cycles.createTerm({centerId,code:`WWC-${centerId.slice(-6)}`,displayName:"WWC Term",startDate:"2026-10-01",endDate:"2026-10-31"});
    weekId=(await cycles.createTermWeek({termId:term.id,code:"WWC-W01",ordinal:1,startDate:"2026-10-05",endDate:"2026-10-11",rhythmKey:"BUILD"})).id;
    registrationWeekId=(await cycles.createTermWeek({termId:term.id,code:"WWC-W02",ordinal:2,startDate:"2026-10-12",endDate:"2026-10-18",rhythmKey:"BUILD"})).id;
    granted=new Set(["workforce.policy.manage","workforce.availability.reopen","workforce.plan.edit"]);
    await publishGlobal(WORKFORCE_AVAILABILITY_WINDOW_POLICY,{autoLock:{enabled:true,timeLocal:"20:00",daysBeforeWeekStart:2}});
    await publishGlobal(WORKFORCE_PLANNING_WINDOW_POLICY,{autoLock:{enabled:true,timeLocal:"20:00",daysBeforeWeekStart:1}});
    await weekControl("2026-09-20T01:00:00.000Z").createShiftPlan(context(),principal,{...replay(),centerId,termWeekId:weekId,expectedVersion:0,reason:"Open canonical test week",open:true});
  });

  beforeEach(()=>{granted=new Set(["workforce.plan.view","workforce.plan.edit","workforce.plan.publish","workforce.plan.reopen","workforce.assignment.assign","workforce.shift_template.manage","workforce.availability.submit","workforce.availability.lock","workforce.availability.reopen","workforce.policy.manage","workforce.policy.manage_center","staff.schedule.view_self"]);});
  it("WWC-001..005 resolves GLOBAL fallback, CENTER override and exact Center-local cutoffs",async()=>{
    const control=weekControl("2026-10-03T12:59:59.000Z");
    const before=await control.availability(centerId,weekId);
    expect(before).toMatchObject({state:"OPEN",reason:"POLICY",cutoffAt:"2026-10-03T13:00:00.000Z"});
    const atCutoff=await weekControl("2026-10-03T13:00:00.000Z").availability(centerId,weekId);
    expect(atCutoff.state).toBe("LOCKED");
    expect((await weekControl("2026-10-04T12:59:59.000Z").planning(centerId,weekId)).state).toBe("OPEN");
    expect((await weekControl("2026-10-04T13:00:00.000Z").planning(centerId,weekId)).state).toBe("LOCKED");

    granted=new Set(["workforce.policy.manage_center"]);
    const service=policyService("2026-09-21T00:00:00.000Z");
    const draft=await service.createDraft(context(),principal,WORKFORCE_AVAILABILITY_WINDOW_POLICY,{type:"CENTER",id:centerId},{...replay(),value:{autoLock:{enabled:true,timeLocal:"18:00",daysBeforeWeekStart:3}},changeReason:"Center override"});
    await service.publish(context(),principal,WORKFORCE_AVAILABILITY_WINDOW_POLICY,draft.versionId,{...replay(),effectiveFrom:"2026-09-21T00:00:00.000Z",expectedRevision:draft.revision});
    const overridden=await weekControl("2026-10-02T11:00:00.000Z").availability(centerId,weekId);
    expect(overridden).toMatchObject({state:"LOCKED",cutoffAt:"2026-10-02T11:00:00.000Z"});
  });

  it("WWC-006..010 manual lock/reopen is ACL, CAS, idempotency and expiry governed",async()=>{
    const control=weekControl("2026-10-01T03:00:00.000Z");
    const locked=await control.lockAvailability(context(),principal,{...replay(),centerId,termWeekId:weekId,expectedVersion:1,reason:"Roster review"});
    expect(locked).toMatchObject({state:"LOCKED",reason:"MANUAL_LOCK",controlVersion:2});
    const key=replay();
    const reopened=await control.reopenAvailability(context(),principal,{...key,centerId,termWeekId:weekId,expectedVersion:2,reason:"Late staff update",until:"2026-10-02T03:00:00.000Z"});
    expect(reopened).toMatchObject({state:"OPEN",reason:"MANUAL_REOPEN",controlVersion:3});
    await expect(control.reopenAvailability(context(),principal,{...replay(),centerId,termWeekId:weekId,expectedVersion:2,reason:"stale",until:"2026-10-02T04:00:00.000Z"})).rejects.toMatchObject({code:"WORKFORCE_AVAILABILITY_STALE_VERSION"});
    expect((await weekControl("2026-10-02T03:00:00.000Z").availability(centerId,weekId)).reason).toBe("POLICY");
    granted.delete("workforce.availability.reopen");
    await expect(control.reopenAvailability(context(),principal,{...replay(),centerId,termWeekId:weekId,expectedVersion:3,reason:"denied",until:"2026-10-02T05:00:00.000Z"})).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});
  });
  it("WWC-021A rejects temporary availability reopen while TermWeek registration is explicitly closed",async()=>{
    const control=weekControl("2026-10-01T03:00:00.000Z");
    await expect(control.reopenAvailability(context(),principal,{...replay(),centerId,termWeekId:registrationWeekId,expectedVersion:0,reason:"Invalid temporary reopen",until:"2026-10-02T03:00:00.000Z"})).rejects.toMatchObject({code:"WORKFORCE_STAFF_REGISTRATION_CLOSED"});
    expect(await control.availability(centerId,registrationWeekId)).toMatchObject({state:"LOCKED",reason:"REGISTRATION_CLOSED",availabilityRegistrationOpen:false,controlVersion:0});
  });

  it("WWC-022..026 keeps TermWeek registration explicit, discoverable and race-safe",async()=>{
    const control=weekControl("2026-10-01T03:00:00.000Z");
    expect(await control.availability(centerId,registrationWeekId)).toMatchObject({
      state:"LOCKED",reason:"REGISTRATION_CLOSED",availabilityRegistrationOpen:false,controlVersion:0,
    });
    expect(await control.openAvailabilityTermWeekIds(centerId)).not.toContain(registrationWeekId);

    const openReplay=replay();
    const opened=await control.createShiftPlan(context(),principal,{...openReplay,centerId,termWeekId:registrationWeekId,expectedVersion:0,reason:"Open W2 registration",open:true});
    expect(opened).toMatchObject({state:"OPEN",availabilityRegistrationOpen:true,controlVersion:1});
    expect(await control.openAvailabilityTermWeekIds(centerId)).toContain(registrationWeekId);
    expect(await control.createShiftPlan(context(),principal,{...openReplay,centerId,termWeekId:registrationWeekId,expectedVersion:0,reason:"Open W2 registration",open:true})).toMatchObject({controlVersion:1,availabilityRegistrationOpen:true});

    const staleDecision=opened;
    const closed=await control.setAvailabilityRegistration(context(),principal,{...replay(),centerId,termWeekId:registrationWeekId,expectedVersion:1,reason:"Close W2 registration",open:false});
    expect(closed).toMatchObject({state:"LOCKED",reason:"REGISTRATION_CLOSED",availabilityRegistrationOpen:false,controlVersion:2});
    expect(await control.openAvailabilityTermWeekIds(centerId)).not.toContain(registrationWeekId);

    const raceStaff=await makeStaff("Race Staff");
    const racePrincipal={...principal,userId:await makeUser(raceStaff),staffMemberId:raceStaff};
    await assignStaffCenter(db,raceStaff,centerId);
    const staleWeekControl={
      availability:()=>Promise.resolve(staleDecision),
      openAvailabilityTermWeekIds:()=>Promise.resolve([registrationWeekId]),
    } as unknown as WorkforceWeekControlService;
    const shifts=new WorkforceShiftOperationsService(db,authorizer,cycles,legacyPolicy,new StaffMemberService(db),()=>new Date("2026-10-01T03:00:00.000Z"),staleWeekControl);
    await expect(shifts.getOrCreateOwnAvailabilityDraft(racePrincipal,registrationWeekId)).rejects.toMatchObject({code:"WORKFORCE_AVAILABILITY_POLICY_DENIED"});
  });

  it("WWC-019..020 reauthorizes policy publish against the exact current target scope",async()=>{
    granted=new Set(["workforce.policy.manage_center"]);
    const service=policyService("2026-09-22T00:00:00.000Z");
    const draft=await service.createDraft(context(),principal,WORKFORCE_PLANNING_WINDOW_POLICY,{type:"CENTER",id:centerId},{...replay(),value:{autoLock:{enabled:true,timeLocal:"19:00",daysBeforeWeekStart:1}},changeReason:"Scoped draft"});
    granted.delete("workforce.policy.manage_center");
    await expect(service.publish(context(),principal,WORKFORCE_PLANNING_WINDOW_POLICY,draft.versionId,{...replay(),effectiveFrom:"2026-09-22T00:00:00.000Z",expectedRevision:draft.revision})).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});
  });

  it("WWC-011..016 gates availability writes on the window while VOID remains terminal",async()=>{
    const clock=()=>new Date("2026-10-01T03:00:00.000Z");
    const control=new WorkforceWeekControlService(db,authorizer,resolver,clock);
    const shifts=new WorkforceShiftOperationsService(db,authorizer,cycles,legacyPolicy,new StaffMemberService(db),clock,control);
    const template=await shifts.createShiftTemplate(principal,{centerId,code:`WWC-${createCanonicalId().slice(-6)}`,displayLabel:"Evening",startLocalTime:"17:30",endLocalTime:"21:00"});
    let submission=await shifts.getOrCreateOwnAvailabilityDraft(principal,weekId);
    submission=await shifts.replaceOwnAvailabilityItems(principal,submission.id,submission.version,[{workDate:"2026-10-06",shiftTemplateId:template.id}]);
    submission=await shifts.submitOwnAvailability(context(),principal,submission.id,submission.version);
    const amended=await shifts.replaceOwnAvailabilityItems(principal,submission.id,submission.version,[{workDate:"2026-10-07",shiftTemplateId:template.id}]);
    expect(amended.status).toBe("SUBMITTED");
    expect(amended.items[0]?.workDate).toBe("2026-10-07");

    const voided=await shifts.voidAvailabilitySubmission(context(),principal,submission.id,"Operator correction",replay());
    expect(voided.status).toBe("VOIDED");
    await expect(shifts.replaceOwnAvailabilityItems(principal,submission.id,amended.version,[])).rejects.toMatchObject({code:"WORKFORCE_AVAILABILITY_IMMUTABLE"});

    const lateClock=()=>new Date("2026-10-03T13:00:00.000Z");
    const late=new WorkforceShiftOperationsService(db,authorizer,cycles,legacyPolicy,new StaffMemberService(db),lateClock,new WorkforceWeekControlService(db,authorizer,resolver,lateClock));
    const otherStaff=await makeStaff("Locked Staff");
    const otherPrincipal={...principal,userId:await makeUser(otherStaff),staffMemberId:otherStaff};
    await assignStaffCenter(db,otherStaff,centerId);
    await expect(late.getOrCreateOwnAvailabilityDraft(otherPrincipal,weekId)).rejects.toMatchObject({code:"WORKFORCE_AVAILABILITY_POLICY_DENIED"});
  });
  it("WWC-014..021 gates weekly planning and preserves distinct publish/reopen authorities",async()=>{
    const clock=()=>new Date("2026-10-01T03:00:00.000Z");
    const control=new WorkforceWeekControlService(db,authorizer,resolver,clock);
    const shifts=new WorkforceShiftOperationsService(db,authorizer,cycles,legacyPolicy,new StaffMemberService(db),clock,control);
    const template=await shifts.createShiftTemplate(principal,{centerId,code:`PLAN-${createCanonicalId().slice(-6)}`,displayLabel:"Plan",startLocalTime:"17:30",endLocalTime:"21:00"});
    const assignment=await shifts.createAssignment(context(),principal,{...replay(),staffMemberId:staffId,centerId,workDate:"2026-10-06",shiftTemplateId:template.id,termWeekId:weekId});
    expect(assignment.status).toBe("ACTIVE");
    const published=await control.publishPlanning(context(),principal,{...replay(),centerId,termWeekId:weekId,expectedVersion:3,reason:"Schedule ready"});
    expect(published.state).toBe("LOCKED");
    await expect(shifts.cancelAssignment(context(),principal,assignment.id,"change",replay())).rejects.toMatchObject({code:"WORKFORCE_SHIFT_CONFLICT"});
    await expect(shifts.createAssignment(context(),principal,{...replay(),staffMemberId:staffId,centerId,workDate:"2026-10-07",shiftTemplateId:template.id})).rejects.toMatchObject({code:"WORKFORCE_SHIFT_CONFLICT"});
    granted.delete("workforce.plan.reopen");
    await expect(control.reopenPlanning(context(),principal,{...replay(),centerId,termWeekId:weekId,expectedVersion:4,reason:"Need correction",until:"2026-10-02T03:00:00.000Z"})).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});
    granted.add("workforce.plan.reopen");
    const opened=await control.reopenPlanning(context(),principal,{...replay(),centerId,termWeekId:weekId,expectedVersion:4,reason:"Need correction",until:"2026-10-02T03:00:00.000Z"});
    expect(opened.state).toBe("OPEN");
    expect(await shifts.listOwnAssignments(principal,{centerId,startDate:"2026-10-05",endDate:"2026-10-11",termWeekId:weekId})).toHaveLength(1);
    expect(getPermissionDefinition("workforce.policy.manage")?.allowedScopes).toEqual(["GLOBAL"]);
    expect(getPermissionDefinition("workforce.policy.manage_center")?.allowedScopes).toContain("CENTER");
  });
});
function context(){return createRequestContext("development");}
function denied(){return new (class extends Error{code="ACCESS_PERMISSION_DENIED";httpStatus=403})("denied");}
function scopeOk(resource:AccessResourceContext){return !resource.centerId||resource.centerId===centerId;}
function replay(){seq++;return{idempotencyKeyHash:seq.toString(16).padStart(64,"0"),requestFingerprint:(seq+10000).toString(16).padStart(64,"0")};}
function policyService(at:string){return new PolicyService(db,policyAuthorizer,createPolicyDefinitionRegistry(),()=>new Date(at));}
function weekControl(at:string){return new WorkforceWeekControlService(db,authorizer,resolver,()=>new Date(at));}
async function publishGlobal(definition:typeof WORKFORCE_AVAILABILITY_WINDOW_POLICY,value:unknown){
  const service=policyService("2026-09-20T00:00:00.000Z"),draft=await service.createDraft(context(),principal,definition,{type:"GLOBAL",id:null},{...replay(),value,changeReason:"WWC global default"});
  await service.publish(context(),principal,definition,draft.versionId,{...replay(),effectiveFrom:"2026-09-20T00:00:00.000Z",expectedRevision:draft.revision});
}
async function makeStaff(label:string){const id=createCanonicalId<"staff_member">(),at="2026-09-20T00:00:00.000Z";await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(id,label,at,at).run();return id}
async function makeUser(staff:CanonicalId<"staff_member">){const id=createCanonicalId<"access_user">(),at="2026-09-20T00:00:00.000Z";await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(id,staff,at,at).run();return id}
