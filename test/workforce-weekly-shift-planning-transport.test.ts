import { assignStaffCenter, openShiftPlan } from "./helpers/workforce-center-fixture";
import { env, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createPolicyDefinitionRegistry } from "../src/app/policy-definition-registry";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { CenterService } from "../src/modules/center/application/center-service";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { OperatingCycleService } from "../src/modules/operating-cycle/application/operating-cycle-service";
import { SessionService } from "../src/modules/delivery/application/session-service";
import { DeliveryOperationalResponsibilitySessionProvider } from "../src/modules/delivery/application/operational-session-context-provider";
import { SessionLearningOwnerService } from "../src/modules/participation/application/session-learning-owner-service";
import { PolicyService } from "../src/modules/policy-center/application/policy-service";
import { PolicyResolver } from "../src/modules/policy-center/application/policy-resolver";
import type { PolicyAuthorizer } from "../src/modules/policy-center/domain/policy";
import { WORKFORCE_AVAILABILITY_WINDOW_POLICY, WORKFORCE_PLANNING_WINDOW_POLICY } from "../src/modules/workforce/domain/policy";
import { WorkforceEffectiveWorkWindowService } from "../src/modules/workforce/application/effective-work-window-service";
import { WorkforceOperationalShiftPlanningService } from "../src/modules/workforce/application/operational-shift-planning-service";
import { WorkforceOperationalSpaceTargetResolver } from "../src/modules/workforce/application/operational-space-target-resolver";
import { WorkforceWeekControlService } from "../src/modules/workforce/application/workforce-week-control-service";
import { D1OperatingCycleRepository } from "../src/modules/operating-cycle/infrastructure/d1/operating-cycle-repository";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeWorkforcePlanningAsPrincipal } from "../src/transport/workforce/workforce-planning-transport";

const db = env.DB;
let principal: AccessPrincipal;
let scopedPrincipal: AccessPrincipal;
let pathOwnerPrincipal: AccessPrincipal;
let runningClassOwnerPrincipal: AccessPrincipal;
let centerId: CanonicalId<"center">;
let termWeekId: CanonicalId<"term-week">;
let templateId: CanonicalId<"shift_template">;
let availableStaffId: CanonicalId<"staff_member">;
let availableSubmissionId: CanonicalId<"availability_submission">;
let draftStaffId: CanonicalId<"staff_member">;
let timeBasisStaffId: CanonicalId<"staff_member">;
let teachingTimeAssignmentId: CanonicalId<"shift_assignment">;
let teachingSessionId: CanonicalId<"session">;
let teachingPathId: CanonicalId<"path_program">;
let teachingRunningClassId: CanonicalId<"running_class">;

describe("private Workforce weekly planning transport", () => {
  beforeAll(async () => {
    // Synthetic planning clock follows actual D1 revision creation; weekdays and policy intervals unchanged.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2037-10-04T11:00:00.000Z"));
    const context = createRequestContext("development");
    const bootstrap = await ensureFounderBootstrap(db, context, "weekly-planning-founder@pino.invalid");
    await ensurePermissionRegistry(db, context);
    principal = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${bootstrap.founderUserId}`, email: bootstrap.normalizedEmail };
    centerId = (await ensureInitialCenter(new D1CenterRepository(db))).id;

    const access = new AccessService(db);
    const founderPrincipal = principal;
    const scopedUserId = createCanonicalId<"access_user">();
    const scopedEmail = `weekly-center-manager-${scopedUserId.slice(-8)}@pino.invalid`;
    const scopedAt = "2037-08-30T00:00:00.000Z";
    await db.batch([
      db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(scopedUserId, scopedAt, scopedAt),
    ]);
    const scopedRoleId = await access.createRole(context, founderPrincipal, {
      roleKey: `weekly-center-manager-${scopedUserId.slice(-8)}`,
      displayName: "Weekly Center Manager",
      permissionKeys: ["team.bo.access", "workforce.plan.view", "workforce.assignment.assign"],
    });
    await access.assignRole(context, founderPrincipal, { userId: scopedUserId, roleId: scopedRoleId, scopeType: "CENTER", scopeId: centerId });
    scopedPrincipal = { userId: scopedUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${scopedUserId}`, email: scopedEmail };
    const cycles = new OperatingCycleService(
      new D1OperatingCycleRepository(db),
      new CenterService(new D1CenterRepository(db)),
    );
    const term = await cycles.createTerm({
      centerId,
      code: `WEEKLY-${createCanonicalId().slice(-8)}`,
      displayName: "Weekly Planning",
      startDate: "2037-10-01",
      endDate: "2037-10-31",
    });
    termWeekId = (await cycles.createTermWeek({
      termId: term.id,
      code: "W01",
      ordinal: 1,
      startDate: "2037-10-05",
      endDate: "2037-10-11",
      rhythmKey: "BUILD",
    })).id;

    const policyAuthorizer: PolicyAuthorizer = { authorizeSurface: () => Promise.resolve(), authorize: () => Promise.resolve() };
    const policyService = new PolicyService(db, policyAuthorizer, createPolicyDefinitionRegistry(), () => new Date("2037-08-30T00:00:00.000Z"));
    for (const [definition, value] of [
      [WORKFORCE_AVAILABILITY_WINDOW_POLICY, { autoLock: { enabled: true, timeLocal: "20:00", daysBeforeWeekStart: 2 } }],
      [WORKFORCE_PLANNING_WINDOW_POLICY, { autoLock: { enabled: true, timeLocal: "20:00", daysBeforeWeekStart: 1 } }],
    ] as const) {
      const draft = await policyService.createDraft(context, principal, definition, { type: "GLOBAL", id: null }, { ...policyReplay(), value, changeReason: "Planning transport fixture" });
      await policyService.publish(context, principal, definition, draft.versionId, { ...policyReplay(), effectiveFrom: "2037-08-30T00:00:00.000Z", expectedRevision: draft.revision });
    }

    availableStaffId = await insertStaff("Available Staff", "active");
    draftStaffId = await insertStaff("Draft Staff", "active");
    timeBasisStaffId = await insertStaff("Teaching Time Staff", "active");
    await insertStaff("Inactive Staff", "inactive");

    templateId = createCanonicalId<"shift_template">();
    const at = "2037-08-30T00:00:00.000Z";
    await db.prepare(`
      INSERT INTO workforce_shift_templates(
        id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at
      ) VALUES(?,?,?,'Evening','17:30','21:00','ACTIVE',?,?)
    `).bind(templateId, centerId, `ev-${templateId.slice(-8)}`, at, at).run();

    await openShiftPlan(db,centerId,termWeekId,principal.userId);
    availableSubmissionId = await insertAvailability(availableStaffId, "SUBMITTED", "2037-10-06");
    await insertAvailability(draftStaffId, "DRAFT", "2037-10-07");

    const spaceId = createCanonicalId<"learning_space">();
    teachingRunningClassId = createCanonicalId<"running_class">();
    teachingPathId = createCanonicalId<"path_program">();
    teachingSessionId = createCanonicalId<"session">();
    await db.batch([
      db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)`).bind(teachingPathId, `wsra-${teachingPathId.slice(-6)}`, "WSRA Piano", at, at),
      db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,'WSRA Room',6,8,'ACTIVE',1,?,?)`).bind(spaceId, centerId, `room-${spaceId.slice(-6)}`, at, at),
      db.prepare(`INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,2,'18:00','19:30','FIXED_COHORT',90,6,8,'ACTIVE',1,?,?)`).bind(teachingRunningClassId, centerId, teachingPathId, spaceId, "Piano Cổ điển A", at, at),
      db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,learning_space_id,running_class_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,delivery_topology,running_class_version,resolver_version,calendar_provenance_json,optimal_concurrent_capacity,hard_concurrent_capacity,learning_space_optimal_concurrent_capacity,learning_space_hard_concurrent_capacity,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,'2037-10-06','2037-10-06T18:00','2037-10-06T19:30','2037-10-06T11:00:00.000Z','2037-10-06T12:30:00.000Z','Asia/Ho_Chi_Minh','FIXED_COHORT',1,'WSRA_TEST_V1','[]',6,8,6,8,'SCHEDULED',1,?,?,?)`).bind(teachingSessionId, centerId, teachingPathId, spaceId, teachingRunningClassId, principal.userId, at, at),
    ]);

    const createScopedOwnerPrincipal = async (label:string, scopeType:"PATH"|"RUNNING_CLASS", scopeId:CanonicalId) => {
      const userId=createCanonicalId<"access_user">();
      await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId,at,at).run();
      const managerRole=await access.createRole(context, founderPrincipal, {
        roleKey:`wsra-manager-${label}-${userId.slice(-6)}`,
        displayName:`WSRA ${label} manager`,
        permissionKeys:["team.bo.access","workforce.plan.view","workforce.assignment.assign"],
      });
      const ownerRole=await access.createRole(context, founderPrincipal, {
        roleKey:`wsra-owner-${label}-${userId.slice(-6)}`,
        displayName:`WSRA ${label} owner`,
        permissionKeys:["session.learning_owner.manage"],
      });
      await access.assignRole(context, founderPrincipal, {userId,roleId:managerRole,scopeType:"CENTER",scopeId:centerId});
      await access.assignRole(context, founderPrincipal, {userId,roleId:ownerRole,scopeType,scopeId});
      return {userId,staffMemberId:null,externalProvider:"local_password" as const,externalSubject:`local-password:${userId}`,email:`wsra-${label}-${userId.slice(-6)}@pino.invalid`};
    };
    pathOwnerPrincipal=await createScopedOwnerPrincipal("path","PATH",teachingPathId);
    runningClassOwnerPrincipal=await createScopedOwnerPrincipal("rc","RUNNING_CLASS",teachingRunningClassId);
  });

  // PAP-2273 · Core migration verification and M3 handoff: allow this D1-heavy command path under parallel shard load.
  it("PAP-1744 admits a canonical projected occurrence without materializing Session", async () => {
    const stamp="2037-10-04T09:00:00.000Z";
    const date="2037-10-06";
    const row=await db.prepare("SELECT path_program_id,learning_space_id FROM running_classes WHERE id=?")
      .bind(teachingRunningClassId).first<{path_program_id:string;learning_space_id:string}>();
    expect(row).toBeTruthy();
    const runningClassId=createCanonicalId<"running_class">();
    const staffId=await insertStaff("PAP1744 Session-free Teacher","active");
    await db.prepare("INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,2,'18:15','19:15','FIXED_COHORT',60,6,8,'ACTIVE',1,?,?)")
      .bind(runningClassId,centerId,row!.path_program_id,row!.learning_space_id,"PAP1744 projected-only Tuesday",stamp,stamp).run();
    const absent=await db.prepare("SELECT count(*) count FROM sessions WHERE running_class_id=? AND local_date=?").bind(runningClassId,date).first<{count:number}>();
    expect(Number(absent?.count??0)).toBe(0);
    const body={staffMemberId:staffId,centerId,workDate:date,shiftTemplateId:templateId,termWeekId,
      coverageMode:"CUSTOM_RANGE",customStartLocal:"18:15",customEndLocal:"19:15",roles:[{roleType:"TEACHER",runningClassId}]};
    const request={method:"POST",path:"operational-assignment",idempotencyKey:"pap1744-projected-"+runningClassId,body};
    const created=await executeWorkforcePlanningAsPrincipal(env,request,principal);
    if(created.status!==201)throw new Error("PAP1744_CREATE_RECEIPT "+JSON.stringify(created.body));
    expect(created.status).toBe(201);
    const data=(created.body as {data:{assignment:{id:string;effectiveStartLocal:string;effectiveEndLocal:string;coverageSource:Record<string,unknown>};
      runningClassResponsibilities:Array<{id:string;roleType:string;status:string;runningClassId:string}>}}).data;
    expect(data.assignment).toMatchObject({
      effectiveStartLocal:"2037-10-06T18:15",effectiveEndLocal:"2037-10-06T19:15",
      coverageSource:{sourceType:"MANAGER_CUSTOM",sessionIds:[],occurrenceKeys:[runningClassId+":2037-10-06"]},
    });
    expect(data.runningClassResponsibilities).toEqual([
      expect.objectContaining({runningClassId,roleType:"TEACHER",status:"ACTIVE"}),
    ]);
    const stillNoSessions=await db.prepare("SELECT count(*) count FROM sessions WHERE running_class_id=?").bind(runningClassId).first<{count:number}>();
    expect(Number(stillNoSessions?.count??0)).toBe(0);
    const audit=await db.prepare("SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='WORKFORCE_RUNNING_CLASS_RESPONSIBILITY_ASSIGNED'")
      .bind(data.runningClassResponsibilities[0]!.id).first<{count:number}>();
    expect(Number(audit?.count??0)).toBe(1);
    const replay=await executeWorkforcePlanningAsPrincipal(env,request,principal);
    expect(replay.status).toBe(201);
    expect((replay.body as {data:{assignment:{id:string}}}).data.assignment.id).toBe(data.assignment.id);
    const otherStaff=await insertStaff("PAP1744 competing Teacher","active");
    const overlap=await executeWorkforcePlanningAsPrincipal(env,{...request,idempotencyKey:"pap1744-overlap-"+runningClassId,
      body:{...body,staffMemberId:otherStaff}},principal);
    expect(overlap.status).toBe(201);
    const second=(overlap.body as {data:{assignment:{id:string}}}).data.assignment;
    expect(second.id).not.toBe(data.assignment.id);
    const duplicate=await executeWorkforcePlanningAsPrincipal(env,{...request,idempotencyKey:"pap2910-same-staff-"+runningClassId},principal);
    expect(duplicate.status).toBe(409);
    const cancelled=await executeWorkforcePlanningAsPrincipal(env,{method:"POST",path:"assignment/cancel",
      idempotencyKey:"pap1744-cancel-"+runningClassId,
      body:{assignmentId:data.assignment.id,reason:"PAP1744 test cleanup"}},principal);
    expect(cancelled.status).toBe(200);
    expect(await db.prepare("SELECT status FROM workforce_shift_assignments WHERE id=?").bind(second.id).first()).toEqual({status:"ACTIVE"});
    expect(await db.prepare("SELECT count(*) n FROM workforce_running_class_responsibilities WHERE shift_assignment_id=? AND running_class_id=? AND status='ACTIVE'").bind(second.id,runningClassId).first()).toEqual({n:1});
    const cancelledSecond=await executeWorkforcePlanningAsPrincipal(env,{method:"POST",path:"assignment/cancel",
      idempotencyKey:"pap2910-cancel-second-"+runningClassId,body:{assignmentId:second.id,reason:"PAP2910 test cleanup"}},principal);
    expect(cancelledSecond.status).toBe(200);
    const unsupportedClassroom=await executeWorkforcePlanningAsPrincipal(env,{...request,idempotencyKey:"pap1744-session-free-classroom-mode-"+runningClassId,
      body:{...body,coverageMode:"CLASSROOM_TIME",customStartLocal:undefined,customEndLocal:undefined}},principal);
    expect(unsupportedClassroom.status).toBe(409);
    const deniedDay=await executeWorkforcePlanningAsPrincipal(env,{...request,idempotencyKey:"pap1744-wrong-weekday-"+runningClassId,
      body:{...body,workDate:"2037-10-07"}},principal);
    expect(deniedDay.status).toBe(409);
    await db.prepare("UPDATE running_classes SET status='INACTIVE',version=version+1,updated_at=? WHERE id=?").bind(stamp,runningClassId).run();
    const deniedInactive=await executeWorkforcePlanningAsPrincipal(env,{...request,idempotencyKey:"pap1744-inactive-"+runningClassId,
      body:{...body,staffMemberId:otherStaff}},principal);
    expect(deniedInactive.status).toBe(409);
    const failed=await db.prepare("SELECT count(*) count FROM workforce_shift_assignments WHERE staff_member_id=? AND work_date=? AND status='ACTIVE'")
      .bind(otherStaff,date).first<{count:number}>();
    expect(Number(failed?.count??0)).toBe(0);
  }, 15_000);

  it("scopes Staging weekly summaries and rejects incomplete or duplicated groups", async () => {
    const staging = {...env, APP_ENV:"staging" as const, DB:db};
    const read = (termWeekIds:string[], center = centerId) => executeWorkforcePlanningAsPrincipal(staging,
      {method:"GET",path:"weekly",body:{centerId:center,termWeekIds}}, scopedPrincipal);
    const result = await read([termWeekId]);
    expect(result.body).toMatchObject({data:[{centerId,termWeekId,availability:[{staffMemberId:availableStaffId}]}]});
    expect(JSON.stringify(result.body)).not.toMatch(/availabilityHistory|dutyPlanning|effectiveWork/);
    expect((await read([termWeekId,termWeekId])).status).toBe(400);
    expect((await read([termWeekId],createCanonicalId<"center">())).status).toBe(403);
    const partial = await read([termWeekId, createCanonicalId<"term-week">()]);
    expect(partial.status).not.toBe(200);
    expect(partial.body).not.toHaveProperty("data");
  });

  it("returns the bounded weekly projection and excludes DRAFT availability/PII", async () => {
    const response = await executeWorkforcePlanningAsPrincipal(env, {
      method: "GET",
      path: "weekly",
      body: { centerId, termWeekId },
    }, principal);

    expect(response.status).toBe(200);
    const data = (response.body as { data: {
      staff: Array<Record<string, unknown>>;
      templates: Array<{ id: string }>;
      availability: Array<{ staffMemberId: string; status: string }>;
    } }).data;
    expect(data.templates.some((item) => item.id === templateId)).toBe(true);
    expect(data.availability).toEqual([
      expect.objectContaining({ staffMemberId: availableStaffId, status: "SUBMITTED" }),
    ]);
    expect(data.availability.some((item) => item.staffMemberId === draftStaffId)).toBe(false);
    expect(data.staff.some((item) => item.id === availableStaffId)).toBe(true);
    expect(data.staff.every((item) => Object.keys(item).sort().join(",") === "displayLabel,id")).toBe(true);
  });

  it("bootstraps only manager-visible planning context without bo.operations.view", async () => {
    const response = await executeWorkforcePlanningAsPrincipal(env, { method: "GET", path: "bootstrap" }, scopedPrincipal);
    expect(response.status).toBe(200);
    const data = (response.body as { data: {
      centers: Array<{ id: string; canManageShiftTemplates: boolean; canEditPlanning: boolean }>;
      terms: Array<{ id: string; centerId: string }>;
      termWeeks: Array<{ id: string; termId: string }>;
    } }).data;
    expect(data.centers).toEqual([expect.objectContaining({ id: centerId, canManageShiftTemplates: false, canEditPlanning: false })]);
    expect(data.terms.some((item) => item.centerId === centerId)).toBe(true);
    expect(data.termWeeks.some((item) => item.id === termWeekId)).toBe(true);
  });

  it("exposes explicit TermWeek availability-registration control through BO transport", async () => {
    const initial = await executeWorkforcePlanningAsPrincipal(env, { method: "GET", path: "week-control", body: { centerId, termWeekId } }, principal);
    expect(initial.status).toBe(200);
    expect(initial.body).toMatchObject({ data: { availabilityRegistrationOpen: true, availability: { reason: "MANUAL_OPEN", controlVersion: 1 } } });

    const opened = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "availability/registration", idempotencyKey: "registration-open-" + termWeekId,
      body: { centerId, termWeekId, expectedVersion: 1, reason: "Open staff registration", open: true },
    }, principal);
    expect(opened.status).toBe(200);
    expect(opened.body).toMatchObject({ data: { availabilityRegistrationOpen: true, state: "OPEN", reason: "MANUAL_OPEN", controlVersion: 2 } });

    const closed = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "availability/registration", idempotencyKey: "registration-close-" + termWeekId,
      body: { centerId, termWeekId, expectedVersion: 2, reason: "Close staff registration", open: false },
    }, principal);
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({ data: { availabilityRegistrationOpen: false, state: "LOCKED", reason: "REGISTRATION_CLOSED", controlVersion: 3 } });
  });

  it("resolves Learning Owner permission from canonical PATH and RUNNING_CLASS Session context", async () => {
    for (const actor of [pathOwnerPrincipal, runningClassOwnerPrincipal]) {
      const response = await executeWorkforcePlanningAsPrincipal(env, {
        method: "GET",
        path: "weekly",
        body: { centerId, termWeekId },
      }, actor);
      expect(response.status).toBe(200);
      const data = (response.body as { data: { sessions: Array<{ id:string; canAssignLearningOwner:boolean }> } }).data;
      expect(data.sessions.find((session) => session.id === teachingSessionId)).toMatchObject({
        id: teachingSessionId,
        canAssignLearningOwner: true,
      });
    }
  });

  it("JCS04 exposes audited operator void and excludes voided availability from active planning", async () => {
    const request = {
      method: "POST",
      path: `availability/${availableSubmissionId}/void`,
      idempotencyKey: "jcs04-availability-void",
      body: { reason: "Synthetic journey cleanup" },
    };
    const first = await executeWorkforcePlanningAsPrincipal(env, request, principal);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ data: { id: availableSubmissionId, status: "VOIDED", voidReason: "Synthetic journey cleanup" } });
    const retry = await executeWorkforcePlanningAsPrincipal(env, request, principal);
    expect(retry.status).toBe(200);

    const projection = await executeWorkforcePlanningAsPrincipal(env, { method: "GET", path: "weekly", body: { centerId, termWeekId } }, principal);
    expect(projection.status).toBe(200);
    const data = (projection.body as { data: { availability: Array<{ id: string }>; availabilityHistory: Array<{ id: string; status: string; voidReason: string | null }> } }).data;
    expect(data.availability.some((item) => item.id === availableSubmissionId)).toBe(false);
    expect(data.availabilityHistory).toEqual(expect.arrayContaining([expect.objectContaining({ id: availableSubmissionId, status: "VOIDED", voidReason: "Synthetic journey cleanup" })]));

    const denied = await executeWorkforcePlanningAsPrincipal(env, { ...request, idempotencyKey: "jcs04-denied" }, scopedPrincipal);
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ error: { code: "ACCESS_PERMISSION_DENIED" } });
    const audit = await db.prepare(`SELECT actor_id,count(*) count FROM audit_events WHERE action='WORKFORCE_AVAILABILITY_VOIDED' AND subject_id=? GROUP BY actor_id`).bind(availableSubmissionId).first<{ actor_id: string; count: number }>();
    expect(audit).toEqual({ actor_id: principal.userId, count: 1 });
  });

  // PAP-2273 · Core migration verification and M3 handoff: allow the multi-command D1 workflow under parallel shard load.
  it("PAP-1235 exposes HO template catalog only to GLOBAL authority, not Center Manager", async () => {
    const allowed = await executeWorkforcePlanningAsPrincipal(env, {
      method: "GET", path: "shift-templates/ho", body: { centerId },
    }, principal);
    expect(allowed.status).toBe(200);
    expect((allowed.body as { data: Array<{id:string,centerId:string}> }).data)
      .toEqual(expect.arrayContaining([expect.objectContaining({id: templateId, centerId})]));
    const denied = await executeWorkforcePlanningAsPrincipal(env, {
      method: "GET", path: "shift-templates/ho", body: { centerId },
    }, scopedPrincipal);
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({error:{code:"ACCESS_PERMISSION_DENIED"}});
    const malformed = await executeWorkforcePlanningAsPrincipal(env, {
      method: "GET", path: "shift-templates/ho", body: {centerId:"invalid-id"},
    }, principal);
    expect(malformed.status).toBe(400);
    const missing = await executeWorkforcePlanningAsPrincipal(env, {
      method: "GET", path: "shift-templates/ho", body: {centerId:createCanonicalId<"center">()},
    }, principal);
    expect(missing.status).toBe(404);
    const suffix=createCanonicalId().slice(-8);
    const create={method:"POST",path:"shift-templates/ho",idempotencyKey:"pap1235-ho-"+suffix,
      body:{centerId,code:"HO-"+suffix,displayLabel:"Ca HO",startLocalTime:"09:00",endLocalTime:"12:00"}};
    const deniedWrite=await executeWorkforcePlanningAsPrincipal(env,create,scopedPrincipal);
    expect(deniedWrite.status).toBe(403);
    const [created,retried]=await Promise.all([
      executeWorkforcePlanningAsPrincipal(env,create,principal),
      executeWorkforcePlanningAsPrincipal(env,create,principal),
    ]);
    expect(created.status).toBe(201);
    expect(retried.status).toBe(201);
    const first=(created.body as {data:{id:string,centerId:string}}).data;
    expect((retried.body as {data:{id:string}}).data.id).toBe(first.id);
    expect(first.centerId).toBe(centerId);
    const replayConflict=await executeWorkforcePlanningAsPrincipal(env,{
      ...create,body:{...create.body,displayLabel:"Changed under same key"}
    },principal);
    expect(replayConflict.status).toBe(409);
    const audited=await db.prepare("SELECT count(*) count FROM audit_events WHERE action='WORKFORCE_SHIFT_TEMPLATE_CREATED' AND subject_id=?")
      .bind(first.id).first<{count:number}>();
    expect(audited?.count).toBe(1);
    const receipt=await db.prepare("SELECT command_scope FROM command_receipts WHERE subject_id=?")
      .bind(first.id).first<{command_scope:string}>();
    expect(receipt?.command_scope).toBe("workforce.shift_template.ho_create");
    const statusRequest = {
      method:"POST",path:"shift-templates/ho/"+first.id+"/status",
      idempotencyKey:"pap1235-ho-status-"+suffix,
      body:{centerId,status:"INACTIVE",expectedUpdatedAt:(created.body as {data:{updatedAt:string}}).data.updatedAt},
    };
    const statusDenied=await executeWorkforcePlanningAsPrincipal(env,statusRequest,scopedPrincipal);
    expect(statusDenied.status).toBe(403);
    const [inactive,replayedInactive]=await Promise.all([
      executeWorkforcePlanningAsPrincipal(env,statusRequest,principal),
      executeWorkforcePlanningAsPrincipal(env,statusRequest,principal),
    ]);
    expect(inactive.status).toBe(200);
    expect(replayedInactive.status).toBe(200);
    expect((inactive.body as {data:{status:string,updatedAt:string}}).data.status).toBe("INACTIVE");
    expect((replayedInactive.body as {data:{id:string}}).data.id).toBe(first.id);
    const staleStatus=await executeWorkforcePlanningAsPrincipal(env,{
      ...statusRequest,idempotencyKey:"pap1235-stale-"+suffix,
      body:{...statusRequest.body,status:"ACTIVE"}
    },principal);
    expect(staleStatus.status).toBe(409);
    const statusAudit=await db.prepare("SELECT count(*) count FROM audit_events WHERE action='WORKFORCE_SHIFT_TEMPLATE_STATUS_CHANGED' AND subject_id=?")
      .bind(first.id).first<{count:number}>();
    expect(statusAudit?.count).toBe(1);
    const updateRequest={
      method:"POST",path:"shift-templates/ho/"+first.id+"/update",
      idempotencyKey:"pap1235-ho-update-"+suffix,
      body:{
        centerId,code:"HO-UPDATED-"+suffix,displayLabel:"Ca HO mới",
        startLocalTime:"09:30",endLocalTime:"12:30",
        expectedUpdatedAt:(inactive.body as {data:{updatedAt:string}}).data.updatedAt,
      },
    };
    const updateDenied=await executeWorkforcePlanningAsPrincipal(env,updateRequest,scopedPrincipal);
    expect(updateDenied.status).toBe(403);
    const [updated,replayedUpdate]=await Promise.all([
      executeWorkforcePlanningAsPrincipal(env,updateRequest,principal),
      executeWorkforcePlanningAsPrincipal(env,updateRequest,principal),
    ]);
    expect(updated.status).toBe(200);
    expect(replayedUpdate.status).toBe(200);
    expect((updated.body as {data:{id:string,startLocalTime:string}}).data)
      .toMatchObject({id:first.id,startLocalTime:"09:30"});
    const changedUpdateReplay=await executeWorkforcePlanningAsPrincipal(env,{
      ...updateRequest,body:{...updateRequest.body,displayLabel:"other"},
    },principal);
    expect(changedUpdateReplay.status).toBe(409);
    const staleUpdate=await executeWorkforcePlanningAsPrincipal(env,{
      ...updateRequest,idempotencyKey:"pap1235-stale-update-"+suffix,
      body:{...updateRequest.body,displayLabel:"stale change"},
    },principal);
    expect(staleUpdate.status).toBe(409);
    const referenced=await db.prepare("SELECT updated_at,code,display_label,start_local_time,end_local_time FROM workforce_shift_templates WHERE id=?")
      .bind(templateId).first<{updated_at:string,code:string,display_label:string,start_local_time:string,end_local_time:string}>();
    expect(referenced).not.toBeNull();
    const referencedUpdate={
      method:"POST",path:"shift-templates/ho/"+templateId+"/update",
      idempotencyKey:"pap1235-reference-"+suffix,
      body:{centerId,code:referenced!.code,displayLabel:"Referencing time",
        startLocalTime:"13:00",endLocalTime:"15:00",expectedUpdatedAt:referenced!.updated_at},
    };
    const deniedWindow=await executeWorkforcePlanningAsPrincipal(env,referencedUpdate,principal);
    expect(deniedWindow.status).toBe(409);
    const retained=await db.prepare("SELECT start_local_time,end_local_time FROM workforce_shift_templates WHERE id=?")
      .bind(templateId).first<{start_local_time:string,end_local_time:string}>();
    expect(retained).toEqual({start_local_time:referenced!.start_local_time,end_local_time:referenced!.end_local_time});
    const updatedAudit=await db.prepare("SELECT count(*) count FROM audit_events WHERE action='WORKFORCE_SHIFT_TEMPLATE_UPDATED' AND subject_id=?")
      .bind(first.id).first<{count:number}>();
    expect(updatedAudit?.count).toBe(1);
  }, 15_000);

  it("PAP-1235 denies time edits when only an availability item references a template", async () => {
    const suffix=createCanonicalId().slice(-8);
    const created=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"shift-templates/ho",idempotencyKey:"pap1235-avonly-create-"+suffix,
      body:{centerId,code:"AVONLY-"+suffix,displayLabel:"Availability-only fixture",startLocalTime:"08:00",endLocalTime:"10:00"},
    },principal);
    expect(created.status).toBe(201);
    const item=(created.body as {data:{id:string,updatedAt:string}}).data;
    const control=new WorkforceWeekControlService(db,new AccessService(db),new PolicyResolver(db));
    const registration=await control.availability(centerId,termWeekId);
    if(!registration.availabilityRegistrationOpen) {
      await control.setAvailabilityRegistration(createRequestContext("development"),principal,{
        ...policyReplay(),centerId,termWeekId,expectedVersion:registration.controlVersion,
        reason:"Open isolated PAP-1235 availability regression fixture",open:true,
      });
    }
    const submissionId=createCanonicalId<"availability_submission">();
    const at="2037-08-30T00:00:00.000Z";
    await db.prepare(`INSERT INTO workforce_availability_submissions(
      id,staff_member_id,center_id,term_week_id,status,version,last_mutation_id,submitted_at,created_at,updated_at
    ) VALUES(?,?,?,?,'DRAFT',1,?,NULL,?,?)`).bind(
      submissionId,await insertStaff("Availability-only "+suffix,"active"),centerId,termWeekId,createCanonicalId<"workforce_mutation">(),at,at
    ).run();
    await db.prepare(`INSERT INTO workforce_availability_items(submission_id,work_date,shift_template_id,created_at)
      VALUES(?,?,?,?)`).bind(submissionId,"2037-10-08",item.id,at).run();
    const assignmentCount=await db.prepare("SELECT count(*) count FROM workforce_shift_assignments WHERE shift_template_id=?")
      .bind(item.id).first<{count:number}>();
    expect(assignmentCount?.count).toBe(0);
    const denied=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"shift-templates/ho/"+item.id+"/update",
      idempotencyKey:"pap1235-avonly-edit-"+suffix,
      body:{centerId,code:"AVONLY-"+suffix,displayLabel:"Availability-only fixture",startLocalTime:"09:00",endLocalTime:"11:00",expectedUpdatedAt:item.updatedAt},
    },principal);
    expect(denied.status).toBe(409);
    const unchanged=await db.prepare("SELECT start_local_time,end_local_time FROM workforce_shift_templates WHERE id=?")
      .bind(item.id).first<{start_local_time:string,end_local_time:string}>();
    expect(unchanged).toEqual({start_local_time:"08:00",end_local_time:"10:00"});
  });
  it("PAP-1235 denies time edits for a template referenced only by cancelled assignments", async () => {
    const suffix=createCanonicalId().slice(-8);
    const made=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"shift-templates/ho",idempotencyKey:"pap1235-cancel-create-"+suffix,
      body:{centerId,code:"CANONLY-"+suffix,displayLabel:"Cancelled-only fixture",startLocalTime:"17:30",endLocalTime:"21:00"},
    },principal);
    expect(made.status).toBe(201);
    const template=(made.body as {data:{id:string,updatedAt:string}}).data;
    const staffMemberId=await insertStaff("Cancelled-only "+suffix,"active");
    const assigned=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"assignment",idempotencyKey:"pap1235-cancel-assign-"+suffix,
      body:{staffMemberId,centerId,workDate:"2037-10-08",shiftTemplateId:template.id,termWeekId},
    },principal);
    expect(assigned.status).toBe(201);
    const assignment=(assigned.body as {data:{id:string}}).data;
    const cancelled=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"assignment/cancel",idempotencyKey:"pap1235-cancel-only-"+suffix,
      body:{assignmentId:assignment.id,reason:"Historical reference regression"},
    },principal);
    expect(cancelled.status).toBe(200);
    const counts=await db.prepare(`SELECT
      (SELECT count(*) FROM workforce_shift_assignments WHERE shift_template_id=? AND status='ACTIVE') active,
      (SELECT count(*) FROM workforce_shift_assignments WHERE shift_template_id=? AND status='CANCELLED') cancelled,
      (SELECT count(*) FROM workforce_availability_items WHERE shift_template_id=?) availability`)
      .bind(template.id,template.id,template.id).first<{active:number,cancelled:number,availability:number}>();
    expect(counts).toEqual({active:0,cancelled:1,availability:0});
    const denied=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"shift-templates/ho/"+template.id+"/update",
      idempotencyKey:"pap1235-cancel-edit-"+suffix,
      body:{centerId,code:"CANONLY-"+suffix,displayLabel:"Cancelled-only fixture",startLocalTime:"18:00",endLocalTime:"20:00",expectedUpdatedAt:template.updatedAt},
    },principal);
    expect(denied.status).toBe(409);
    const retained=await db.prepare("SELECT start_local_time,end_local_time FROM workforce_shift_templates WHERE id=?")
      .bind(template.id).first<{start_local_time:string,end_local_time:string}>();
    expect(retained).toEqual({start_local_time:"17:30",end_local_time:"21:00"});
  });
  it("PAP-1235 BO reads ACTIVE with plan.view and denies every BO template mutation", async () => {
    const suffix = createCanonicalId().slice(-8);
    const founderBootstrap = await executeWorkforcePlanningAsPrincipal(env, {method:"GET",path:"bootstrap",body:{}},principal);
    expect(founderBootstrap.status).toBe(200);
    expect((founderBootstrap.body as {data:{centers:Array<{canManageShiftTemplates:boolean}>}}).data.centers.every(c=>c.canManageShiftTemplates===false)).toBe(true);
    const read = await executeWorkforcePlanningAsPrincipal(env, {
      method: "GET", path: "shift-templates", body: { centerId },
    }, scopedPrincipal);
    expect(read.status).toBe(200);
    expect((read.body as { data: Array<{ id: string; status: string }> }).data)
      .toEqual(expect.arrayContaining([expect.objectContaining({ id: templateId, status: "ACTIVE" })]));
    const created = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "shift-templates/ho", idempotencyKey: "bo-cutover-ho-create-" + suffix,
      body: { centerId, code: "BOCUT-" + suffix, displayLabel: "HO only", startLocalTime: "08:00", endLocalTime: "09:00" },
    }, principal);
    expect(created.status).toBe(201);
    const made = (created.body as { data: { id: string; updatedAt: string } }).data;
    const inactive = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "shift-templates/ho/" + made.id + "/status",
      idempotencyKey: "bo-cutover-ho-status-" + suffix,
      body: { centerId, status: "INACTIVE", expectedUpdatedAt: made.updatedAt },
    }, principal);
    expect(inactive.status).toBe(200);
    const boRead = await executeWorkforcePlanningAsPrincipal(env, {
      method: "GET", path: "shift-templates", body: { centerId },
    }, scopedPrincipal);
    expect(boRead.status).toBe(200);
    const items = (boRead.body as { data: Array<{ id: string; status: string }> }).data;
    expect(items.every(item => item.status === "ACTIVE")).toBe(true);
    expect(items.some(item => item.id === made.id)).toBe(false);
    const hoRead = await executeWorkforcePlanningAsPrincipal(env, {
      method: "GET", path: "shift-templates/ho", body: { centerId },
    }, principal);
    expect((hoRead.body as { data: Array<{ id: string; status: string }> }).data)
      .toEqual(expect.arrayContaining([expect.objectContaining({ id: made.id, status: "INACTIVE" })]));
    for (const actor of [principal, scopedPrincipal]) {
      const deniedCreate = await executeWorkforcePlanningAsPrincipal(env, {
        method: "POST", path: "shift-templates", idempotencyKey: "bo-cutover-create-" + actor.userId + suffix,
        body: { centerId, code: "DENIED-" + suffix, displayLabel: "Denied", startLocalTime: "10:00", endLocalTime: "11:00" },
      }, actor);
      expect(deniedCreate.status).toBe(403);
      expect(deniedCreate.body).toMatchObject({ error: { code: "ACCESS_PERMISSION_DENIED" } });
      const deniedStatus = await executeWorkforcePlanningAsPrincipal(env, {
        method: "POST", path: "shift-templates/" + made.id + "/status",
        idempotencyKey: "bo-cutover-status-" + actor.userId + suffix,
        body: { centerId, status: "ACTIVE" },
      }, actor);
      expect(deniedStatus.status).toBe(403);
      expect(deniedStatus.body).toMatchObject({ error: { code: "ACCESS_PERMISSION_DENIED" } });
    }
    const unchanged = await db.prepare("SELECT count(*) count FROM workforce_shift_templates WHERE code=? AND center_id=?")
      .bind("DENIED-" + suffix, centerId).first<{count:number}>();
    expect(unchanged?.count).toBe(0);
  });

  it("PAP-1235 HO rejects invalid windows and duplicate codes", async () => {
    const suffix = createCanonicalId().slice(-8);
    const bad = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "shift-templates/ho", idempotencyKey: "ho-bad-" + suffix,
      body: { centerId, code: "BAD-" + suffix, displayLabel: "Bad", startLocalTime: "21:00", endLocalTime: "17:00" },
    }, principal);
    expect(bad.status).toBe(400);
    const good = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "shift-templates/ho", idempotencyKey: "ho-good-" + suffix,
      body: { centerId, code: "DUP-" + suffix, displayLabel: "First", startLocalTime: "11:00", endLocalTime: "12:00" },
    }, principal);
    expect(good.status).toBe(201);
    const duplicate = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "shift-templates/ho", idempotencyKey: "ho-duplicate-" + suffix,
      body: { centerId, code: "DUP-" + suffix, displayLabel: "Second", startLocalTime: "12:00", endLocalTime: "13:00" },
    }, principal);
    expect(duplicate.status).toBe(409);
  });

  it("creates and cancels canonical assignments through the private BO contract", async () => {
    const created = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST",
      path: "assignment",
      idempotencyKey: "weekly-create-existing-flow",
      body: {
        staffMemberId: availableStaffId,
        centerId,
        workDate: "2037-10-06",
        shiftTemplateId: templateId,
        termWeekId,
      },
    }, principal);
    expect(created.status).toBe(201);
    const assignment = (created.body as { data: { id: CanonicalId<"shift_assignment">; status: string } }).data;
    expect(assignment.status).toBe("ACTIVE");

    const cancelled = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST",
      path: "assignment/cancel",
      idempotencyKey: "weekly-cancel-existing-flow",
      body: { assignmentId: assignment.id, reason: "Planning correction" },
    }, principal);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({
      data: { id: assignment.id, status: "CANCELLED", cancellationReason: "Planning correction" },
    });
  });

  it("PAP621 accepts Shift Leader as a standalone operational role", async () => {
    const result = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "operational-assignment",
      idempotencyKey: `pap621-shift-leader-${createCanonicalId()}`,
      body: { staffMemberId: timeBasisStaffId, centerId, workDate: "2037-10-07", shiftTemplateId: templateId, termWeekId, roles: [{ roleType: "SHIFT_LEADER" }] },
    }, principal);
    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({ data: { roleAssignments: [{ roleType: "SHIFT_LEADER" }] } });
  });
  it("PAP1112 rejects second active Shift Leader per Center/date/Template; replacement works after cancel", async () => {
    const first = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "operational-assignment",
      idempotencyKey: `pap621-leader-a-${createCanonicalId()}`,
      body: { staffMemberId: timeBasisStaffId, centerId, workDate: "2037-10-08", shiftTemplateId: templateId, termWeekId, roles: [{ roleType: "SHIFT_LEADER" }] },
    }, principal);
    expect(first.status).toBe(201);
    const second = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "operational-assignment",
      idempotencyKey: `pap621-leader-b-${createCanonicalId()}`,
      body: { staffMemberId: availableStaffId, centerId, workDate: "2037-10-08", shiftTemplateId: templateId, termWeekId, roles: [{ roleType: "SHIFT_LEADER" }] },
    }, principal);
    expect(second.status).toBe(409);
    const firstId = (first.body as { data: { assignment: { id: string } } }).data.assignment.id;
    const weekly = await executeWorkforcePlanningAsPrincipal(env, { method: "GET", path: "weekly", body: { centerId, termWeekId } }, principal);
    expect(weekly.status).toBe(200);
    const roles = (weekly.body as { data: { roleAssignments: Array<{ shiftAssignmentId: string; roleType: string }> } }).data.roleAssignments;
    expect(roles.filter((role) => role.roleType === "SHIFT_LEADER" && role.shiftAssignmentId === firstId)).toHaveLength(1);
    const cancelled = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "assignment/cancel", idempotencyKey: `pap621-leader-cancel-${createCanonicalId()}`,
      body: { assignmentId: firstId, reason: "Leader coverage adjustment" },
    }, principal);
    expect(cancelled.status).toBe(200);
    const after = await executeWorkforcePlanningAsPrincipal(env, { method: "GET", path: "weekly", body: { centerId, termWeekId } }, principal);
    expect(after.status).toBe(200);
    const remaining = (after.body as { data: { roleAssignments: Array<{ shiftAssignmentId: string; roleType: string; status: string }> } }).data.roleAssignments;
    expect(remaining.some(role => role.roleType === "SHIFT_LEADER" && role.shiftAssignmentId === firstId && role.status === "ACTIVE")).toBe(false);
    const replacement = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "operational-assignment",
      idempotencyKey: `pap1112-leader-replacement-${createCanonicalId()}`,
      body: { staffMemberId: availableStaffId, centerId, workDate: "2037-10-08", shiftTemplateId: templateId, termWeekId, roles: [{ roleType: "SHIFT_LEADER" }] },
    }, principal);
    expect(replacement.status).toBe(201);
    const replacementId = (replacement.body as { data: { assignment: { id: string } } }).data.assignment.id;
    expect(replacementId).not.toBe(firstId);
    const replaced = await executeWorkforcePlanningAsPrincipal(env, { method: "GET", path: "weekly", body: { centerId, termWeekId } }, principal);
    expect(replaced.status).toBe(200);
    const newest = (replaced.body as { data: { roleAssignments: Array<{ shiftAssignmentId: string; roleType: string; status: string }> } }).data.roleAssignments;
    expect(newest.filter(role => role.roleType === "SHIFT_LEADER" && role.shiftAssignmentId === replacementId && role.status === "ACTIVE")).toHaveLength(1);
    expect(newest.filter(role => role.roleType === "SHIFT_LEADER" && role.shiftAssignmentId === firstId && role.status === "ACTIVE")).toHaveLength(0);
  });
  it("PAP1111 persists optional shift note, normalizes blank, replays and rejects >500", async () => {
    const base = { staffMemberId: timeBasisStaffId, centerId, workDate: "2037-10-11", shiftTemplateId: templateId, termWeekId, roles: [{ roleType: "FRONT_DESK" }] };
    const blankKey = "pap1111-note-blank-" + createCanonicalId();
    const blank = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "operational-assignment", idempotencyKey: blankKey, body: { ...base, note: "   " },
    }, principal);
    expect(blank.status).toBe(201);
    const blankAssignment = (blank.body as { data: { assignment: { id: string; note: string | null } } }).data.assignment;
    expect(blankAssignment.note).toBeNull();
    const voidBlank = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "assignment/cancel", idempotencyKey: "pap1111-blank-cancel-" + createCanonicalId(),
      body: { assignmentId: blankAssignment.id, reason: "PAP1111 note fixture replacement" },
    }, principal);
    expect(voidBlank.status).toBe(200);

    const content = "Chuẩn bị bảng màu cho lớp tối";
    const key = "pap1111-note-content-" + createCanonicalId();
    const command = { method: "POST", path: "operational-assignment", idempotencyKey: key, body: { ...base, note: content } };
    const created = await executeWorkforcePlanningAsPrincipal(env, command, principal);
    expect(created.status).toBe(201);
    const current = (created.body as { data: { assignment: { id: string; note: string | null } } }).data.assignment;
    expect(current.note).toBe(content);
    const replay = await executeWorkforcePlanningAsPrincipal(env, command, principal);
    expect(replay.status).toBe(201);
    expect(replay.body).toMatchObject({ data: { assignment: { id: current.id, note: content } } });

    const weekly = await executeWorkforcePlanningAsPrincipal(env, { method: "GET", path: "weekly", body: { centerId, termWeekId } }, principal);
    expect(weekly.status).toBe(200);
    const readback = (weekly.body as { data: { assignments: Array<{ id: string; note: string | null }> } }).data.assignments;
    expect(readback.find(item => item.id === current.id)?.note).toBe(content);
    const invalid = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "operational-assignment", idempotencyKey: "pap1111-note-too-long-" + createCanonicalId(),
      body: { ...base, note: "x".repeat(501) },
    }, principal);
    expect(invalid.status).toBe(400);
    const invalidType = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "operational-assignment", idempotencyKey: "pap1111-note-invalid-type-" + createCanonicalId(),
      body: { ...base, note: 25 },
    }, principal);
    expect(invalidType.status).toBe(400);
    const cancelled = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "assignment/cancel", idempotencyKey: "pap1111-note-cancel-" + createCanonicalId(),
      body: { assignmentId: current.id, reason: "PAP1111 note test complete" },
    }, principal);
    expect(cancelled.status).toBe(200);
  });

  it("plans Teacher-only time from exact Session windows and reprojects reschedules", async () => {
    const planned = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST",
      path: "operational-assignment",
      idempotencyKey: `wftb-plan-${createCanonicalId()}`,
      body: {
        staffMemberId: timeBasisStaffId,
        centerId,
        workDate: "2037-10-06",
        shiftTemplateId: templateId,
        timeBasis: "TEACHING_SESSIONS",
        termWeekId,
        roles: [{ roleType: "TEACHER", sessionId: teachingSessionId, makeLearningOwner: false }],
      },
    }, principal);
    expect(planned.status).toBe(201);
    const assignment = (planned.body as { data: { assignment: { id: CanonicalId<"shift_assignment">; timeBasis: string; coverageMode:string; coverageSource:Record<string,unknown> } } }).data.assignment;
    teachingTimeAssignmentId = assignment.id;
    expect(assignment).toMatchObject({timeBasis:"TEACHING_SESSIONS",coverageMode:"CLASSROOM_TIME",coverageSource:{sourceType:"LEGACY_TEACHING_SESSIONS",sessionIds:[teachingSessionId]}});

    const weekly = await executeWorkforcePlanningAsPrincipal(env, { method: "GET", path: "weekly", body: { centerId, termWeekId } }, principal);
    const projected = (weekly.body as { data: { assignments: Array<{ id:string; timeBasis:string; effectiveWork:{ windows:Array<{startsLocal:string;endsLocal:string}>; reconciliationRequired:boolean } }> } }).data.assignments.find((item)=>item.id===assignment.id);
    expect(projected).toMatchObject({
      timeBasis: "TEACHING_SESSIONS",
      effectiveWork: {
        windows: [{ startsLocal: "2037-10-06T18:00", endsLocal: "2037-10-06T19:30" }],
        reconciliationRequired: false,
      },
    });

    await expect(db.prepare(`UPDATE sessions SET scheduled_starts_local='2037-10-06T18:15',scheduled_ends_local='2037-10-06T19:45' WHERE id=?`).bind(teachingSessionId).run())
      .rejects.toThrow(/SESSION_IDENTITY_IMMUTABLE/);
    const unchanged = await executeWorkforcePlanningAsPrincipal(env, { method: "GET", path: "weekly", body: { centerId, termWeekId } }, principal);
    const unchangedAssignment = (unchanged.body as { data: { assignments: Array<{ id:string; effectiveWork:{ windows:Array<{startsLocal:string;endsLocal:string}> } }> } }).data.assignments.find((item)=>item.id===assignment.id);
    expect(unchangedAssignment?.effectiveWork.windows).toEqual([{ startsLocal:"2037-10-06T18:00", endsLocal:"2037-10-06T19:30", sourceType:"SESSION", sourceIds:[teachingSessionId] }]);

    const invalid = await executeWorkforcePlanningAsPrincipal(env, {
      method:"POST", path:"operational-assignment", idempotencyKey:`wftb-fd-invalid-${createCanonicalId()}`,
      body:{ staffMemberId:draftStaffId,centerId,workDate:"2037-10-06",shiftTemplateId:templateId,timeBasis:"TEACHING_SESSIONS",termWeekId,roles:[{roleType:"FRONT_DESK"},{roleType:"TEACHER",sessionId:teachingSessionId,makeLearningOwner:false}] },
    }, principal);
    expect(invalid.status).toBe(409);
    expect(invalid.body).toMatchObject({error:{code:"PLATFORM_CONFLICT"}});
  });

  it("PAP485 operational coverage respects a locked Planning Window and resolves an omitted TermWeek", async () => {
    const controlBefore=await executeWorkforcePlanningAsPrincipal(env,{method:"GET",path:"week-control",body:{centerId,termWeekId}},principal);
    const version=(controlBefore.body as {data:{planning:{controlVersion:number}}}).data.planning.controlVersion;
    const locked=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"planning/publish",idempotencyKey:`pap485-lock-${createCanonicalId()}`,
      body:{centerId,termWeekId,expectedVersion:version,reason:"PAP485 lock regression"},
    },principal);
    expect(locked.status).toBe(200);
    expect(locked.body).toMatchObject({data:{state:"LOCKED",reason:"MANUAL_LOCK"}});

    const staffId=await insertStaff("PAP485 Locked Staff","active");
    const denied=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"operational-assignment",idempotencyKey:`pap485-locked-plan-${createCanonicalId()}`,
      body:{staffMemberId:staffId,centerId,workDate:"2037-10-06",shiftTemplateId:templateId,coverageMode:"FULL_SHIFT",roles:[{roleType:"FRONT_DESK"}]},
    },principal);
    expect(denied.status).toBe(409);
    expect(denied.body).toMatchObject({error:{details:{reason:"MANUAL_LOCK"}}});
    const leaked=await db.prepare(`SELECT count(*) count FROM workforce_shift_assignments WHERE staff_member_id=?`).bind(staffId).first<{count:number}>();
    expect(Number(leaked?.count??0)).toBe(0);

    const lockedVersion=(locked.body as {data:{controlVersion:number}}).data.controlVersion;
    const reopened=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"planning/reopen",idempotencyKey:`pap485-reopen-${createCanonicalId()}`,
      body:{centerId,termWeekId,expectedVersion:lockedVersion,reason:"Restore planning after PAP485 regression",until:"2037-10-05T00:00:00.000Z"},
    },principal);
    expect(reopened.status).toBe(200);
    expect(reopened.body).toMatchObject({data:{state:"OPEN",reason:"MANUAL_REOPEN"}});
  });

  it("PAP485 operational coverage fails closed when Planning policy is unavailable after omitted-TermWeek resolution", async () => {
    const staffId=await insertStaff("PAP485 Config Staff","active");
    let observedWeek:string|null=null;
    const service=new WorkforceOperationalShiftPlanningService(
      db,new AccessService(db),
      new OperatingCycleService(new D1OperatingCycleRepository(db),new CenterService(new D1CenterRepository(db))),
      {getAccessProof:(id)=>Promise.resolve({staffMemberId:id,active:true})},
      {planning:(_center,week)=>{observedWeek=week;return Promise.resolve({kind:"PLANNING" as const,state:"LOCKED" as const,reason:"CONFIGURATION_UNAVAILABLE" as const,cutoffAt:null,overrideUntil:null,policyVersionId:null,controlVersion:0,availabilityRegistrationOpen:false});}},
      new DeliveryOperationalResponsibilitySessionProvider(db),
      ()=>new Date("2037-10-04T11:00:00.000Z"),
    );
    await expect(service.plan(createRequestContext("development"),principal,{
      ...policyReplay(),staffMemberId:staffId,centerId,workDate:"2037-10-06",shiftTemplateId:templateId,coverageMode:"FULL_SHIFT",roles:[{roleType:"FRONT_DESK"}],
    })).rejects.toMatchObject({httpStatus:409,details:{reason:"CONFIGURATION_UNAVAILABLE"}});
    expect(observedWeek).toBe(termWeekId);
    const leaked=await db.prepare(`SELECT count(*) count FROM workforce_shift_assignments WHERE staff_member_id=?`).bind(staffId).first<{count:number}>();
    expect(Number(leaked?.count??0)).toBe(0);
  });

  it("PAP485 operational coverage atomically rejects a concurrent Planning lock", async () => {
    const staffId=await insertStaff("PAP485 Race Staff","active");
    const access=new AccessService(db);
    const actual=new WorkforceWeekControlService(db,access,new PolicyResolver(db),()=>new Date("2037-10-04T11:00:00.000Z"));
    let injected=false;
    const racingGate={planning:async(center:typeof centerId,week:typeof termWeekId,now?:string)=>{
      const decision=await actual.planning(center,week,now);
      if(!injected){
        injected=true;
        await db.prepare(`UPDATE workforce_week_controls SET planning_override='FORCE_LOCKED',planning_override_until=NULL,version=version+1,updated_at=?,updated_by_user_id=?,last_mutation_id=? WHERE center_id=? AND term_week_id=?`)
          .bind("2037-10-04T11:00:00.000Z",principal.userId,createCanonicalId<"workforce_mutation">(),centerId,termWeekId).run();
      }
      return decision;
    }};
    const service=new WorkforceOperationalShiftPlanningService(
      db,access,new OperatingCycleService(new D1OperatingCycleRepository(db),new CenterService(new D1CenterRepository(db))),
      {getAccessProof:(id)=>Promise.resolve({staffMemberId:id,active:true})},racingGate,new DeliveryOperationalResponsibilitySessionProvider(db),()=>new Date("2037-10-04T11:00:00.000Z"),
    );
    await expect(service.plan(createRequestContext("development"),principal,{
      ...policyReplay(),staffMemberId:staffId,centerId,workDate:"2037-10-06",shiftTemplateId:templateId,coverageMode:"FULL_SHIFT",roles:[{roleType:"FRONT_DESK"}],
    })).rejects.toMatchObject({httpStatus:409,details:{reason:"MANUAL_LOCK"}});
    const leaked=await db.prepare(`SELECT count(*) count FROM workforce_shift_assignments WHERE staff_member_id=?`).bind(staffId).first<{count:number}>();
    expect(Number(leaked?.count??0)).toBe(0);

    const row=await db.prepare(`SELECT version FROM workforce_week_controls WHERE center_id=? AND term_week_id=?`).bind(centerId,termWeekId).first<{version:number}>();
    const reopened=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"planning/reopen",idempotencyKey:`pap485-race-reopen-${createCanonicalId()}`,
      body:{centerId,termWeekId,expectedVersion:Number(row?.version??0),reason:"Restore after concurrent-lock regression",until:"2037-10-05T00:00:00.000Z"},
    },principal);
    expect(reopened.status).toBe(200);
  });

  it("PAP485 finalizes Full / Classroom / Custom coverage while availability remains whole-shift", async () => {
    const fullStaff=await insertStaff("PAP485 Full Staff","active");
    const fullAvailability=await insertAvailability(fullStaff,"SUBMITTED","2037-10-06");
    const full=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"operational-assignment",idempotencyKey:`pap485-full-${createCanonicalId()}`,
      body:{staffMemberId:fullStaff,centerId,workDate:"2037-10-06",shiftTemplateId:templateId,coverageMode:"FULL_SHIFT",termWeekId,roles:[{roleType:"FRONT_DESK"}]},
    },principal);
    expect(full.status).toBe(201);
    const fullAssignment=(full.body as {data:{assignment:{id:CanonicalId<"shift_assignment">;timeBasis:string;coverageMode:string;effectiveStartLocal:string;effectiveEndLocal:string;coverageDecidedByUserId:string;coverageDecidedAt:string}}}).data.assignment;
    expect(fullAssignment).toMatchObject({timeBasis:"SHIFT_TEMPLATE",coverageMode:"FULL_SHIFT",effectiveStartLocal:"2037-10-06T17:30",effectiveEndLocal:"2037-10-06T21:00",coverageDecidedByUserId:principal.userId});
    expect(fullAssignment.coverageDecidedAt).toBeTruthy();
    const availabilityItem=await db.prepare(`SELECT work_date,shift_template_id FROM workforce_availability_items WHERE submission_id=?`).bind(fullAvailability).first<{work_date:string;shift_template_id:string}>();
    expect(availabilityItem).toEqual({work_date:"2037-10-06",shift_template_id:templateId});
    await executeWorkforcePlanningAsPrincipal(env,{method:"POST",path:"assignment/cancel",idempotencyKey:`pap485-full-cancel-${createCanonicalId()}`,body:{assignmentId:fullAssignment.id,reason:"PAP485 cleanup"}},principal);

    const classStaff=await insertStaff("PAP485 Classroom Staff","active");
    const classroom=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"operational-assignment",idempotencyKey:`pap485-class-${createCanonicalId()}`,
      body:{staffMemberId:classStaff,centerId,workDate:"2037-10-06",shiftTemplateId:templateId,coverageMode:"CLASSROOM_TIME",termWeekId,roles:[{roleType:"TEACHER",sessionId:teachingSessionId,makeLearningOwner:false}]},
    },principal);
    expect(classroom.status).toBe(201);
    const classroomAssignment=(classroom.body as {data:{assignment:{id:CanonicalId<"shift_assignment">;timeBasis:string;coverageMode:string;effectiveStartLocal:string;effectiveEndLocal:string;coverageSource:Record<string,unknown>}}}).data.assignment;
    expect(classroomAssignment).toMatchObject({timeBasis:"SHIFT_TEMPLATE",coverageMode:"CLASSROOM_TIME",effectiveStartLocal:"2037-10-06T18:00",effectiveEndLocal:"2037-10-06T19:30"});
    expect(classroomAssignment.coverageSource).toMatchObject({sourceType:"SESSION_SET",sessionIds:[teachingSessionId]});
    const classProjection=await new WorkforceEffectiveWorkWindowService(db).resolve(classroomAssignment.id);
    expect(classProjection).toMatchObject({coverageMode:"CLASSROOM_TIME",windows:[{startsLocal:"2037-10-06T18:00",endsLocal:"2037-10-06T19:30",sourceType:"SESSION"}],reconciliationRequired:false});
    await executeWorkforcePlanningAsPrincipal(env,{method:"POST",path:"assignment/cancel",idempotencyKey:`pap485-class-cancel-${createCanonicalId()}`,body:{assignmentId:classroomAssignment.id,reason:"PAP485 cleanup"}},principal);

    const customStaff=await insertStaff("PAP485 Custom Staff","active");
    const custom=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"operational-assignment",idempotencyKey:`pap485-custom-${createCanonicalId()}`,
      body:{staffMemberId:customStaff,centerId,workDate:"2037-10-06",shiftTemplateId:templateId,coverageMode:"CUSTOM_RANGE",customStartLocal:"18:10",customEndLocal:"20:40",termWeekId,roles:[{roleType:"FRONT_DESK"}]},
    },principal);
    expect(custom.status).toBe(201);
    const customAssignment=(custom.body as {data:{assignment:{id:CanonicalId<"shift_assignment">;coverageMode:string;effectiveStartLocal:string;effectiveEndLocal:string;coverageSource:Record<string,unknown>}}}).data.assignment;
    expect(customAssignment).toMatchObject({coverageMode:"CUSTOM_RANGE",effectiveStartLocal:"2037-10-06T18:10",effectiveEndLocal:"2037-10-06T20:40",coverageSource:{sourceType:"MANAGER_CUSTOM"}});
    expect(await new WorkforceEffectiveWorkWindowService(db).resolve(customAssignment.id)).toMatchObject({coverageMode:"CUSTOM_RANGE",windows:[{startsLocal:"2037-10-06T18:10",endsLocal:"2037-10-06T20:40",sourceType:"CUSTOM_RANGE"}]});
    await executeWorkforcePlanningAsPrincipal(env,{method:"POST",path:"assignment/cancel",idempotencyKey:`pap485-custom-cancel-${createCanonicalId()}`,body:{assignmentId:customAssignment.id,reason:"PAP485 cleanup"}},principal);

    const invalidStaff=await insertStaff("PAP485 Invalid Staff","active");
    const outside=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"operational-assignment",idempotencyKey:`pap485-outside-${createCanonicalId()}`,
      body:{staffMemberId:invalidStaff,centerId,workDate:"2037-10-06",shiftTemplateId:templateId,coverageMode:"CUSTOM_RANGE",customStartLocal:"17:00",customEndLocal:"20:00",termWeekId,roles:[{roleType:"FRONT_DESK"}]},
    },principal);
    expect(outside.status).toBe(201);
    const outsideId=(outside.body as {data:{assignment:{id:CanonicalId<"shift_assignment">}}}).data.assignment.id;
    expect(await new WorkforceEffectiveWorkWindowService(db).resolve(outsideId)).toMatchObject({windows:[{startsLocal:"2037-10-06T17:00",endsLocal:"2037-10-06T20:00",sourceType:"CUSTOM_RANGE"}]});
    const outsideCancel=await executeWorkforcePlanningAsPrincipal(env,{method:"POST",path:"assignment/cancel",idempotencyKey:`pap2913-outside-cancel-${createCanonicalId()}`,body:{assignmentId:outsideId,reason:"PAP2913 cleanup"}},principal);
    expect(outsideCancel.status).toBeLessThan(300);
    const clipped=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"operational-assignment",idempotencyKey:`pap485-clipped-${createCanonicalId()}`,
      body:{staffMemberId:invalidStaff,centerId,workDate:"2037-10-06",shiftTemplateId:templateId,coverageMode:"CUSTOM_RANGE",customStartLocal:"18:15",customEndLocal:"19:00",termWeekId,roles:[{roleType:"TEACHER",sessionId:teachingSessionId,makeLearningOwner:false}]},
    },principal);
    expect(clipped.status).toBe(201);
    const clippedId=(clipped.body as {data:{assignment:{id:CanonicalId<"shift_assignment">}}}).data.assignment.id;
    expect(await new WorkforceEffectiveWorkWindowService(db).resolve(clippedId)).toMatchObject({windows:[{startsLocal:"2037-10-06T18:15",endsLocal:"2037-10-06T19:00",sourceType:"CUSTOM_RANGE"}]});
    const clippedCancel=await executeWorkforcePlanningAsPrincipal(env,{method:"POST",path:"assignment/cancel",idempotencyKey:`pap2913-clipped-cancel-${createCanonicalId()}`,body:{assignmentId:clippedId,reason:"PAP2913 cleanup"}},principal);
    expect(clippedCancel.status).toBeLessThan(300);
    const reversed=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"operational-assignment",idempotencyKey:`pap485-reversed-${createCanonicalId()}`,
      body:{staffMemberId:invalidStaff,centerId,workDate:"2037-10-06",shiftTemplateId:templateId,coverageMode:"CUSTOM_RANGE",customStartLocal:"20:00",customEndLocal:"19:00",termWeekId,roles:[{roleType:"FRONT_DESK"}]},
    },principal);
    expect(reversed.status).toBe(400);
    const leaked=await db.prepare(`SELECT count(*) count FROM workforce_shift_assignments WHERE staff_member_id=? AND work_date='2037-10-06' AND status='ACTIVE'`).bind(invalidStaff).first<{count:number}>();
    expect(Number(leaked?.count??0)).toBe(0);
  });

  it("PAP485 D1 rejects semantically invalid finalized coverage rows", async () => {
    const at="2037-10-04T11:00:00.000Z";
    const insertRaw=async (input:{staffMemberId:CanonicalId<"staff_member">;timeBasis:"SHIFT_TEMPLATE"|"TEACHING_SESSIONS";coverageMode:"FULL_SHIFT"|"CLASSROOM_TIME";start:string|null;end:string|null;source:Record<string,unknown>|null})=>{
      const id=createCanonicalId<"shift_assignment">();
      return db.prepare(`INSERT INTO workforce_shift_assignments(
        id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)`)
        .bind(id,input.staffMemberId,centerId,"2037-10-06",templateId,input.timeBasis,input.coverageMode,input.start,input.end,input.source?JSON.stringify(input.source):null,principal.userId,at,termWeekId,principal.userId,at,at,at).run();
    };
    const badFullStaff=await insertStaff("PAP485 Raw Full Invalid","active");
    await expect(insertRaw({staffMemberId:badFullStaff,timeBasis:"SHIFT_TEMPLATE",coverageMode:"FULL_SHIFT",start:"2037-10-06T18:00",end:"2037-10-06T20:00",source:{sourceType:"SHIFT_TEMPLATE",shiftTemplateId:templateId}}))
      .rejects.toThrow(/WORKFORCE_FULL_SHIFT_COVERAGE_INVALID/);
    const badLegacyStaff=await insertStaff("PAP485 Raw Legacy Invalid","active");
    await expect(insertRaw({staffMemberId:badLegacyStaff,timeBasis:"TEACHING_SESSIONS",coverageMode:"CLASSROOM_TIME",start:null,end:null,source:null}))
      .rejects.toThrow(/WORKFORCE_CLASSROOM_COVERAGE_INVALID/);
  });

  it("plans Front Desk + exact-Session Teacher responsibility and reuses canonical Learning Owner", async () => {
    const idempotencyKey = `wsra-plan-${createCanonicalId()}`;
    const request = {
      method: "POST",
      path: "operational-assignment",
      idempotencyKey,
      body: {
        staffMemberId: availableStaffId,
        centerId,
        workDate: "2037-10-06",
        shiftTemplateId: templateId,
        termWeekId,
        roles: [
          { roleType: "FRONT_DESK" },
          { roleType: "TEACHER", sessionId: teachingSessionId, makeLearningOwner: true },
        ],
      },
    };
    const first = await executeWorkforcePlanningAsPrincipal(env, request, principal);
    expect(first.status).toBe(201);
    const planned = (first.body as { data: { assignment: { id: CanonicalId<"shift_assignment"> }; roleAssignments: Array<{ roleType: string; targetId: string }>; learningOwners: Array<{ sessionId: string; staffMemberId: string; version: number }> } }).data;
    expect(planned.roleAssignments).toEqual(expect.arrayContaining([
      expect.objectContaining({ roleType: "FRONT_DESK", targetId: centerId }),
      expect.objectContaining({ roleType: "TEACHER", targetId: teachingSessionId }),
    ]));
    expect(planned.learningOwners).toEqual([expect.objectContaining({ sessionId: teachingSessionId, staffMemberId: availableStaffId, version: 1 })]);

    const retry = await executeWorkforcePlanningAsPrincipal(env, request, principal);
    expect(retry.status).toBe(201);
    expect((retry.body as { data: { assignment: { id: string } } }).data.assignment.id).toBe(planned.assignment.id);

    const weekly = await executeWorkforcePlanningAsPrincipal(env, { method: "GET", path: "weekly", body: { centerId, termWeekId } }, principal);
    expect(weekly.status).toBe(200);
    const projection = (weekly.body as { data: { roleAssignments: Array<{ shiftAssignmentId: string; roleType: string }>; sessions: Array<{ id: string; runningClassDisplayName: string | null; learningOwner: { staffMemberId: string } | null }> } }).data;
    expect(projection.roleAssignments.filter((role) => role.shiftAssignmentId === planned.assignment.id)).toHaveLength(2);
    const projectedSession = projection.sessions.find((session) => session.id === teachingSessionId);
    expect(projectedSession).toMatchObject({
      id: teachingSessionId,
      runningClassDisplayName: "Piano Cổ điển A",
      learningOwner: { staffMemberId: availableStaffId },
    });

    const denied = await executeWorkforcePlanningAsPrincipal(env, {
      ...request,
      idempotencyKey: `wsra-denied-${createCanonicalId()}`,
      body: { ...request.body, staffMemberId: draftStaffId },
    }, scopedPrincipal);
    expect(denied.status).toBe(403);

    const blockedCancel = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "assignment/cancel", idempotencyKey: `wsra-cancel-blocked-${createCanonicalId()}`,
      body: { assignmentId: planned.assignment.id, reason: "Attempt while owner" },
    }, principal);
    expect(blockedCancel.status).toBe(409);

    const owners = new SessionLearningOwnerService(db, () => new Date("2037-10-06T12:00:00.000Z"));
    await owners.assign(createRequestContext("development"), teachingSessionId, {
      staffMemberId: draftStaffId,
      actorUserId: principal.userId,
      expectedVersion: 1,
      reason: "WSRA test handoff before shift cancellation",
      idempotencyKeyHash: "a".repeat(64),
      requestFingerprint: "b".repeat(64),
    });

    const cancelled = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "assignment/cancel", idempotencyKey: `wsra-cancel-${createCanonicalId()}`,
      body: { assignmentId: planned.assignment.id, reason: "Role-safe cancellation" },
    }, principal);
    expect(cancelled.status).toBe(200);
    const activeRoles = await db.prepare(`SELECT count(*) count FROM workforce_shift_role_assignments WHERE shift_assignment_id=? AND status='ACTIVE'`).bind(planned.assignment.id).first<{ count:number }>();
    expect(Number(activeRoles?.count ?? 0)).toBe(0);
  });

  it("assigns Teacher/TA by RunningClass without becoming a Session learning-owner writer", async () => {
    const isolated=await insertBridgeSession("RunningClass responsibility isolated", "2037-10-06");
    const beforeOwner = await new SessionLearningOwnerService(db).get(isolated.sessionId);
    const request = {
      method: "POST",
      path: "operational-assignment",
      idempotencyKey: `wsra-running-class-${createCanonicalId()}`,
      body: {
        staffMemberId: availableStaffId, centerId, workDate: "2037-10-06", shiftTemplateId: templateId, termWeekId,
        roles: [
          { roleType: "TEACHER", runningClassId: isolated.runningClassId },
          { roleType: "TEACHING_ASSISTANT", runningClassId: isolated.runningClassId },
        ],
      },
    };
    const first = await executeWorkforcePlanningAsPrincipal(env, request, principal);
    expect(first.status).toBe(201);
    const planned = (first.body as { data: { assignment: { id: CanonicalId<"shift_assignment"> }; roleAssignments: unknown[]; runningClassResponsibilities: Array<{ id:CanonicalId<"running_class_responsibility">; roleType:string; runningClassId:string; status:string }>; learningOwners: unknown[] } }).data;
    expect(planned.roleAssignments).toEqual([]);
    expect(planned.runningClassResponsibilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ roleType:"TEACHER", runningClassId:isolated.runningClassId, status:"ACTIVE" }),
      expect.objectContaining({ roleType:"TEACHING_ASSISTANT", runningClassId:isolated.runningClassId, status:"ACTIVE" }),
    ]));
    expect(planned.learningOwners).toEqual([]);
    expect(await new SessionLearningOwnerService(db).get(isolated.sessionId)).toEqual(beforeOwner);

    const retry = await executeWorkforcePlanningAsPrincipal(env, request, principal);
    expect(retry.status).toBe(201);
    expect((retry.body as { data:{ assignment:{id:string}; runningClassResponsibilities:unknown[] } }).data.assignment.id).toBe(planned.assignment.id);
    expect((retry.body as { data:{ runningClassResponsibilities:unknown[] } }).data.runningClassResponsibilities).toHaveLength(2);

    const space = await db.prepare(`SELECT learning_space_id FROM sessions WHERE id=?`).bind(isolated.sessionId).first<{learning_space_id:string}>();
    expect(space?.learning_space_id).toBeTruthy();
    const dutyInstanceId=createCanonicalId<"staff_duty_instance">();
    const materializedAt="2037-10-06T10:00:00.000Z";
    await db.batch([
      db.prepare(`INSERT INTO workforce_staff_duty_instances(id,shift_assignment_id,staff_member_id,center_id,work_date,definition_ref,target_type,target_id,dedupe_scope,created_by_user_id,created_at) VALUES(?,?,?,?,?,'SPACE_SETUP','SPACE',?,'SHIFT_SPACE',?,?)`)
        .bind(dutyInstanceId,planned.assignment.id,availableStaffId,centerId,"2037-10-06",space!.learning_space_id,principal.userId,materializedAt),
      ...planned.runningClassResponsibilities.map((responsibility,index)=>db.prepare(`INSERT INTO workforce_staff_duty_instance_sources(id,duty_instance_id,responsibility_id,running_class_id,root_session_id,session_id,learning_space_id,created_at) VALUES(?,?,?,?,?,?,?,?)`)
        .bind(createCanonicalId<"staff_duty_instance_source">(Date.parse(materializedAt)+index+1),dutyInstanceId,responsibility.id,isolated.runningClassId,isolated.sessionId,isolated.sessionId,space!.learning_space_id,materializedAt)),
    ]);

    const weekly = await executeWorkforcePlanningAsPrincipal(env, { method:"GET", path:"weekly", body:{centerId,termWeekId} }, principal);
    expect(weekly.status).toBe(200);
    const projection = (weekly.body as { data:{
      runningClassResponsibilities:Array<{shiftAssignmentId:string;roleType:string;runningClassId:string}>;
      dutyPlanning:{
        responsibilities:Array<{id:string;shiftAssignmentId:string;roleType:string;runningClass:{id:string};sessions:Array<{id:string;rootSessionId:string;learningSpaceId:string}>}>;
        spaceGroups:Array<{shiftAssignmentId:string;space:{id:string;displayName:string};duties:Array<{dutyInstanceId:string;definitionRef:string;sources:Array<{responsibilityId:string;sessionId:string}>}>}>;
        warnings:Array<{code:string}>;
      };
    } }).data;
    const plannedRoles=projection.runningClassResponsibilities.filter((role)=>role.shiftAssignmentId===planned.assignment.id);
    expect(plannedRoles.some((role)=>role.roleType==="TEACHER"&&role.runningClassId===isolated.runningClassId)).toBe(true);
    expect(plannedRoles.some((role)=>role.roleType==="TEACHING_ASSISTANT"&&role.runningClassId===isolated.runningClassId)).toBe(true);

    const dutyResponsibilities=projection.dutyPlanning.responsibilities.filter((item)=>item.shiftAssignmentId===planned.assignment.id);
    for(const roleType of ["TEACHER","TEACHING_ASSISTANT"] as const){
      const responsibility=dutyResponsibilities.find((item)=>item.roleType===roleType);
      expect(responsibility?.runningClass.id).toBe(isolated.runningClassId);
      expect(responsibility?.sessions.some((session)=>session.id===isolated.sessionId&&session.rootSessionId===isolated.sessionId&&session.learningSpaceId===space!.learning_space_id)).toBe(true);
    }

    const spaceGroup=projection.dutyPlanning.spaceGroups.find((group)=>group.shiftAssignmentId===planned.assignment.id&&group.space.id===space!.learning_space_id);
    const projectedDuty=spaceGroup?.duties.find((duty)=>duty.dutyInstanceId===dutyInstanceId&&duty.definitionRef==="SPACE_SETUP");
    expect(projectedDuty).toBeDefined();
    expect(new Set(projectedDuty?.sources.map((source)=>`${source.responsibilityId}:${source.sessionId}`))).toEqual(new Set(planned.runningClassResponsibilities.map((responsibility)=>`${responsibility.id}:${isolated.sessionId}`)));
    expect(projection.dutyPlanning.warnings.filter((warning)=>warning.code==="LEGACY_TEACHER_AUTHORITY_MISMATCH")).toEqual([]);

    const overlappingTeacher = await executeWorkforcePlanningAsPrincipal(env, { ...request, idempotencyKey:`wsra-running-class-overlap-${createCanonicalId()}`, body:{...request.body,staffMemberId:availableStaffId,roles:[{roleType:"TEACHER",runningClassId:isolated.runningClassId}]} }, principal);
    expect(overlappingTeacher.status).toBe(409);
    const learningOwnerEscalation = await executeWorkforcePlanningAsPrincipal(env, { ...request, idempotencyKey:`wsra-running-class-owner-${createCanonicalId()}`, body:{...request.body,roles:[{roleType:"TEACHER",runningClassId:isolated.runningClassId,makeLearningOwner:true}]} }, principal);
    expect(learningOwnerEscalation.status).toBe(400);
    const wrongDate = await executeWorkforcePlanningAsPrincipal(env, { ...request, idempotencyKey:`wsra-running-class-date-${createCanonicalId()}`, body:{...request.body,workDate:"2037-10-07"} }, principal);
    expect(wrongDate.status).toBe(409);

    const cancelled = await executeWorkforcePlanningAsPrincipal(env, { method:"POST",path:"assignment/cancel",idempotencyKey:`wsra-running-class-cancel-${createCanonicalId()}`, body:{assignmentId:planned.assignment.id,reason:"RunningClass responsibility cleanup"} }, principal);
    expect(cancelled.status).toBe(200);
    const active = await db.prepare(`SELECT count(*) count FROM workforce_running_class_responsibilities WHERE shift_assignment_id=? AND status='ACTIVE'`).bind(planned.assignment.id).first<{count:number}>();
    expect(Number(active?.count??0)).toBe(0);
  });

  it("projects standalone and multi-hop replacement lineage for RunningClass responsibilities", async () => {
    const suffix=createCanonicalId().slice(-8);
    const at="2037-10-05T00:00:00.000Z";
    const workDate="2037-10-08";
    const pathId=createCanonicalId<"path_program">();
    const spaceA=createCanonicalId<"learning_space">();
    const spaceB=createCanonicalId<"learning_space">();
    const runningClassId=createCanonicalId<"running_class">();
    const rootSessionId=createCanonicalId<"session">();
    const staffId=await insertStaff(`Replacement Staff ${suffix}`,"active");
    await db.batch([
      db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)`).bind(pathId,`repl-${suffix}`,`Replacement Path ${suffix}`,at,at),
      db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?, ?,6,8,'ACTIVE',1,?,?)`).bind(spaceA,centerId,`repl-a-${suffix}`,`Replacement A ${suffix}`,at,at),
      db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?, ?,6,8,'ACTIVE',1,?,?)`).bind(spaceB,centerId,`repl-b-${suffix}`,`Replacement B ${suffix}`,at,at),
      db.prepare(`INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,4,'18:00','19:30','FIXED_COHORT',90,6,8,'ACTIVE',1,?,?)`).bind(runningClassId,centerId,pathId,spaceA,`Replacement Class ${suffix}`,at,at),
      db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,learning_space_id,running_class_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,delivery_topology,running_class_version,resolver_version,calendar_provenance_json,optimal_concurrent_capacity,hard_concurrent_capacity,learning_space_optimal_concurrent_capacity,learning_space_hard_concurrent_capacity,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,? ,?,'Asia/Ho_Chi_Minh','FIXED_COHORT',1,'PAP466_REPLACEMENT_TEST_V1','[]',6,8,6,8,'SCHEDULED',1,?,?,?)`)
        .bind(rootSessionId,centerId,pathId,spaceA,runningClassId,workDate,`${workDate}T18:00`,`${workDate}T19:30`,`${workDate}T11:00:00.000Z`,`${workDate}T12:30:00.000Z`,principal.userId,at,at),
    ]);

    const planned=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"operational-assignment",idempotencyKey:`pap466-replacement-${suffix}`,
      body:{staffMemberId:staffId,centerId,workDate,shiftTemplateId:templateId,termWeekId,roles:[{roleType:"TEACHER",runningClassId}]},
    },principal);
    expect(planned.status).toBe(201);
    const plannedData=(planned.body as {data:{assignment:{id:CanonicalId<"shift_assignment">};runningClassResponsibilities:Array<{id:CanonicalId<"running_class_responsibility">}>}}).data;
    const responsibilityId=plannedData.runningClassResponsibilities[0]!.id;

    const sessions=new SessionService(db,undefined,()=>new Date("2037-10-08T10:00:00.000Z"));
    await sessions.cancel(createRequestContext("development"),rootSessionId,{expectedVersion:1,cancelledByUserId:principal.userId,reason:"PAP-466 single-hop replacement proof"});
    const replacementA=await sessions.createStandalone(createRequestContext("development"),{
      centerId,pathProgramId:pathId,learningSpaceId:spaceA,localDate:workDate,windowStartsLocal:"18:15",windowEndsLocal:"19:15",replacementForSessionId:rootSessionId,createdByUserId:principal.userId,
    });

    const projectResponsibility=async()=>{
      const weekly=await executeWorkforcePlanningAsPrincipal(env,{method:"GET",path:"weekly",body:{centerId,termWeekId}},principal);
      expect(weekly.status).toBe(200);
      return (weekly.body as {data:{dutyPlanning:{responsibilities:Array<{id:string;sessions:Array<{id:string;rootSessionId:string;learningSpaceId:string;learningSpaceDisplayName:string}>}>}}}).data.dutyPlanning.responsibilities.find((item)=>item.id===responsibilityId);
    };

    expect((await projectResponsibility())?.sessions).toEqual([expect.objectContaining({
      id:replacementA.id,rootSessionId,learningSpaceId:spaceA,learningSpaceDisplayName:`Replacement A ${suffix}`,
    })]);

    await sessions.cancel(createRequestContext("development"),replacementA.id,{expectedVersion:1,cancelledByUserId:principal.userId,reason:"PAP-466 multi-hop replacement proof"});
    const replacementB=await new SessionService(db,undefined,()=>new Date("2037-10-08T10:01:00.000Z")).createStandalone(createRequestContext("development"),{
      centerId,pathProgramId:pathId,learningSpaceId:spaceB,localDate:workDate,windowStartsLocal:"18:30",windowEndsLocal:"20:00",replacementForSessionId:replacementA.id,createdByUserId:principal.userId,
    });

    expect((await projectResponsibility())?.sessions).toEqual([expect.objectContaining({
      id:replacementB.id,rootSessionId,learningSpaceId:spaceB,learningSpaceDisplayName:`Replacement B ${suffix}`,
    })]);

    const cancelled=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"assignment/cancel",idempotencyKey:`pap466-replacement-cleanup-${suffix}`,
      body:{assignmentId:plannedData.assignment.id,reason:"PAP-466 replacement fixture cleanup"},
    },principal);
    expect(cancelled.status).toBe(200);
  });

  it("fails atomically when Learning Owner version is stale", async () => {
    const before = await db.prepare(`SELECT count(*) count FROM workforce_shift_assignments WHERE staff_member_id=? AND work_date='2037-10-06' AND status='ACTIVE'`)
      .bind(availableStaffId).first<{ count:number }>();
    expect(Number(before?.count ?? 0)).toBe(0);

    const response = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST",
      path: "operational-assignment",
      idempotencyKey: `wsra-stale-owner-${createCanonicalId()}`,
      body: {
        staffMemberId: availableStaffId,
        centerId,
        workDate: "2037-10-06",
        shiftTemplateId: templateId,
        termWeekId,
        roles: [{
          roleType: "TEACHER",
          sessionId: teachingSessionId,
          makeLearningOwner: true,
          expectedLearningOwnerVersion: 1,
          learningOwnerHandoffReason: "Stale handoff must not partially save",
        }],
      },
    }, principal);
    expect(response.status).toBe(409);

    const [afterAssignment, afterRoles, owner] = await Promise.all([
      db.prepare(`SELECT count(*) count FROM workforce_shift_assignments WHERE staff_member_id=? AND work_date='2037-10-06' AND status='ACTIVE'`)
        .bind(availableStaffId).first<{ count:number }>(),
      db.prepare(`SELECT count(*) count FROM workforce_shift_role_assignments r JOIN workforce_shift_assignments a ON a.id=r.shift_assignment_id WHERE a.staff_member_id=? AND a.work_date='2037-10-06' AND r.status='ACTIVE'`)
        .bind(availableStaffId).first<{ count:number }>(),
      new SessionLearningOwnerService(db).get(teachingSessionId),
    ]);
    expect(Number(afterAssignment?.count ?? 0)).toBe(0);
    expect(Number(afterRoles?.count ?? 0)).toBe(0);
    expect(owner).toEqual(expect.objectContaining({ staffMemberId: draftStaffId, version: 2 }));
  });

  it("binds the operational plan owner assertion to the exact owner command receipt", async () => {
    const owner = await new SessionLearningOwnerService(db).get(teachingSessionId);
    expect(owner).toMatchObject({ staffMemberId: draftStaffId, version: 2 });
    const planKey="c".repeat(64), planFingerprint="d".repeat(64);
    const resultJson=JSON.stringify({
      assignmentId:createCanonicalId<"shift_assignment">(),
      ownerAssertions:[{
        sessionId:teachingSessionId,
        staffMemberId:draftStaffId,
        version:2,
        commandIdempotencyKeyHash:"e".repeat(64),
        requestFingerprint:"f".repeat(64),
      }],
    });
    await expect(db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`)
      .bind(createCanonicalId<"command_receipt">(),"workforce.operational_shift.plan",planKey,planFingerprint,createCanonicalId<"shift_assignment">(),resultJson,"2037-10-06T12:30:00.000Z").run())
      .rejects.toThrow(/WORKFORCE_SHIFT_OWNER_RECONCILIATION_FAILED/);
  });

  it("keeps cancelled Session ownership visible and allows governed shift cleanup", async () => {
    const planned = await executeWorkforcePlanningAsPrincipal(env, {
      method:"POST",
      path:"operational-assignment",
      idempotencyKey:`wsra-cancelled-session-${createCanonicalId()}`,
      body:{
        staffMemberId:draftStaffId,
        centerId,
        workDate:"2037-10-06",
        shiftTemplateId:templateId,
        termWeekId,
        roles:[{
          roleType:"TEACHER",
          sessionId:teachingSessionId,
          makeLearningOwner:true,
          expectedLearningOwnerVersion:2,
        }],
      },
    }, principal);
    expect(planned.status).toBe(201);
    const assignmentId=(planned.body as {data:{assignment:{id:CanonicalId<"shift_assignment">}}}).data.assignment.id;

    const sessions=new SessionService(db);
    const survivingSession=await sessions.createStandalone(createRequestContext("development"),{
      centerId,
      pathProgramId:teachingPathId,
      localDate:"2037-10-06",
      windowStartsLocal:"19:45",
      windowEndsLocal:"20:30",
      createdByUserId:principal.userId,
    });
    const roleAt="2037-10-06T12:15:00.000Z";
    await db.prepare(`INSERT INTO workforce_shift_role_assignments(id,shift_assignment_id,role_type,target_type,target_id,status,version,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,created_at,updated_at)
      VALUES(?,?,'TEACHER','SESSION',?,'ACTIVE',1,?,?,NULL,NULL,NULL,?,?)`)
      .bind(createCanonicalId<"shift_role_assignment">(),teachingTimeAssignmentId,survivingSession.id,principal.userId,roleAt,roleAt,roleAt).run();

    const cancelledSession=await sessions.cancel(createRequestContext("development"),teachingSessionId,{
      expectedVersion:1,
      cancelledByUserId:principal.userId,
      reason:"WSRA cancelled Session cleanup proof",
    });
    expect(cancelledSession.status).toBe("CANCELLED");

    const weekly=await executeWorkforcePlanningAsPrincipal(env,{method:"GET",path:"weekly",body:{centerId,termWeekId}},principal);
    expect(weekly.status).toBe(200);
    const weeklyData=(weekly.body as {data:{
      sessions:Array<{id:string;status:string;learningOwner:{staffMemberId:string}|null}>;
      assignments:Array<{id:string;effectiveWork:{windows:unknown[];reconciliationRequired:boolean}}>
    }}).data;
    const projected=weeklyData.sessions.find((session)=>session.id===teachingSessionId);
    expect(projected).toMatchObject({id:teachingSessionId,status:"CANCELLED",learningOwner:{staffMemberId:draftStaffId}});
    expect(weeklyData.assignments.find((item)=>item.id===teachingTimeAssignmentId)?.effectiveWork).toEqual({
      assignmentId:teachingTimeAssignmentId,
      timeBasis:"TEACHING_SESSIONS",
      coverageMode:"CLASSROOM_TIME",
      windows:[{
        startsLocal:"2037-10-06T19:45",
        endsLocal:"2037-10-06T20:30",
        sourceType:"SESSION",
        sourceIds:[survivingSession.id],
      }],
      reconciliationRequired:true,
    });

    const cancelledShift=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",
      path:"assignment/cancel",
      idempotencyKey:`wsra-cancel-after-session-${createCanonicalId()}`,
      body:{assignmentId,reason:"Cancelled Session releases Teacher responsibility"},
    },principal);
    expect(cancelledShift.status).toBe(200);
    const activeRoles=await db.prepare(`SELECT count(*) count FROM workforce_shift_role_assignments WHERE shift_assignment_id=? AND status='ACTIVE'`).bind(assignmentId).first<{count:number}>();
    expect(Number(activeRoles?.count??0)).toBe(0);
  });

  it("PAP467 bridges legacy Teacher Session authority into canonical RunningClass responsibility with immutable provenance and replay", async () => {
    const fixture=await insertBridgeSession("PAP467 bridge", "2037-10-08");
    const sessionService=new SessionService(db);
    await sessionService.cancel(createRequestContext("development"),fixture.sessionId,{expectedVersion:1,cancelledByUserId:principal.userId,reason:"PAP467 replacement-lineage regression"});
    const replacement=await sessionService.createStandalone(createRequestContext("development"),{
      centerId,pathProgramId:fixture.pathId,learningSpaceId:fixture.spaceId,localDate:"2037-10-08",windowStartsLocal:"18:00",windowEndsLocal:"19:30",replacementForSessionId:fixture.sessionId,createdByUserId:principal.userId,
    });
    expect(replacement.runningClassId).toBeNull();
    const staffId=await insertStaff("PAP467 Bridge Staff","active");
    const planned=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"operational-assignment",idempotencyKey:`pap467-legacy-plan-${createCanonicalId()}`,
      body:{staffMemberId:staffId,centerId,workDate:"2037-10-08",shiftTemplateId:templateId,termWeekId,timeBasis:"TEACHING_SESSIONS",roles:[{roleType:"TEACHER",sessionId:replacement.id,makeLearningOwner:false}]},
    },principal);
    expect(planned.status).toBe(201);
    const plannedData=(planned.body as {data:{assignment:{id:CanonicalId<"shift_assignment">};roleAssignments:Array<{id:string;roleType:string;targetId:string}>;runningClassResponsibilities:unknown[]}}).data;
    expect(plannedData.runningClassResponsibilities).toEqual([]);
    const legacyRole=plannedData.roleAssignments.find(role=>role.roleType==="TEACHER");
    expect(legacyRole).toMatchObject({targetId:replacement.id});

    const idempotencyKey=`pap467-bridge-${createCanonicalId()}`;
    const request={method:"POST",path:`operational-assignment/${plannedData.assignment.id}/bridge-legacy-teacher`,idempotencyKey,body:{}};
    await db.prepare(`UPDATE workforce_shift_templates SET status='INACTIVE',updated_at=? WHERE id=?`).bind("2037-10-08T10:00:00.000Z",templateId).run();
    const first=await executeWorkforcePlanningAsPrincipal(env,request,principal);
    await db.prepare(`UPDATE workforce_shift_templates SET status='ACTIVE',updated_at=? WHERE id=?`).bind("2037-10-08T10:01:00.000Z",templateId).run();
    expect(first.status).toBe(200);
    const bridged=(first.body as {data:{assignment:{id:string};responsibilities:Array<{id:CanonicalId<"running_class_responsibility">;roleType:string;runningClassId:string}>;legacyRoleAssignmentIds:string[]}}).data;
    expect(bridged.assignment.id).toBe(plannedData.assignment.id);
    expect(bridged.responsibilities).toEqual([expect.objectContaining({roleType:"TEACHER",runningClassId:fixture.runningClassId})]);
    expect(bridged.legacyRoleAssignmentIds).toEqual([legacyRole!.id]);

    const retry=await executeWorkforcePlanningAsPrincipal(env,request,principal);
    expect(retry.status).toBe(200);
    expect((retry.body as {data:{responsibilities:Array<{id:string}>}}).data.responsibilities[0]!.id).toBe(bridged.responsibilities[0]!.id);
    const changedReplay=await executeWorkforcePlanningAsPrincipal(env,{...request,body:{unexpected:"changes fingerprint"}},principal);
    expect(changedReplay.status).toBe(409);

    const [legacyAfter,mappings,responsibilities,receipts]=await Promise.all([
      db.prepare(`SELECT status,target_id FROM workforce_shift_role_assignments WHERE id=?`).bind(legacyRole!.id).first<{status:string;target_id:string}>(),
      db.prepare(`SELECT legacy_role_assignment_id,responsibility_id FROM workforce_running_class_responsibility_legacy_sources WHERE legacy_role_assignment_id=?`).bind(legacyRole!.id).all<{legacy_role_assignment_id:string;responsibility_id:string}>(),
      db.prepare(`SELECT id,running_class_id FROM workforce_running_class_responsibilities WHERE shift_assignment_id=? AND status='ACTIVE'`).bind(plannedData.assignment.id).all<{id:string;running_class_id:string}>(),
      db.prepare(`SELECT count(*) count FROM command_receipts WHERE command_scope='workforce.operational_shift.bridge_legacy_teacher' AND subject_id=?`).bind(plannedData.assignment.id).first<{count:number}>(),
    ]);
    expect(legacyAfter).toEqual({status:"ACTIVE",target_id:replacement.id});
    expect(mappings.results).toEqual([{legacy_role_assignment_id:legacyRole!.id,responsibility_id:bridged.responsibilities[0]!.id}]);
    expect(responsibilities.results).toEqual([{id:bridged.responsibilities[0]!.id,running_class_id:fixture.runningClassId}]);
    expect(Number(receipts?.count??0)).toBe(1);

    const resolver=new WorkforceOperationalSpaceTargetResolver(db,new DeliveryOperationalResponsibilitySessionProvider(db));
    const resolution=await resolver.resolve(bridged.responsibilities[0]!.id);
    expect(resolution.targets).toEqual([expect.objectContaining({runningClassId:fixture.runningClassId,rootSessionId:fixture.sessionId,sessionId:replacement.id,learningSpaceId:fixture.spaceId})]);
  });

  it("PAP467 fails closed when legacy Teacher Session has no RunningClass", async () => {
    const staffId=await insertStaff("PAP467 Standalone Legacy","active");
    const session=await new SessionService(db).createStandalone(createRequestContext("development"),{
      centerId,pathProgramId:teachingPathId,localDate:"2037-10-09",windowStartsLocal:"18:00",windowEndsLocal:"19:00",createdByUserId:principal.userId,
    });
    const planned=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"operational-assignment",idempotencyKey:`pap467-standalone-plan-${createCanonicalId()}`,
      body:{staffMemberId:staffId,centerId,workDate:"2037-10-09",shiftTemplateId:templateId,termWeekId,coverageMode:"FULL_SHIFT",roles:[{roleType:"TEACHER",sessionId:session.id,makeLearningOwner:false}]},
    },principal);
    expect(planned.status).toBe(201);
    const assignmentId=(planned.body as {data:{assignment:{id:CanonicalId<"shift_assignment">}}}).data.assignment.id;
    const bridge=await executeWorkforcePlanningAsPrincipal(env,{method:"POST",path:`operational-assignment/${assignmentId}/bridge-legacy-teacher`,idempotencyKey:`pap467-standalone-bridge-${createCanonicalId()}`,body:{}},principal);
    expect(bridge.status).toBe(409);
    const count=await db.prepare(`SELECT count(*) count FROM workforce_running_class_responsibilities WHERE shift_assignment_id=?`).bind(assignmentId).first<{count:number}>();
    expect(Number(count?.count??0)).toBe(0);
  });

  it("PAP467 rejects replacement ancestry that crosses the assignment work date", async () => {
    const fixture=await insertBridgeSession("PAP467 cross-date", "2037-10-08");
    const sessions=new SessionService(db);
    await sessions.cancel(createRequestContext("development"),fixture.sessionId,{expectedVersion:1,cancelledByUserId:principal.userId,reason:"PAP467 cross-date ancestry regression"});
    const replacement=await sessions.createStandalone(createRequestContext("development"),{
      centerId,pathProgramId:fixture.pathId,learningSpaceId:fixture.spaceId,localDate:"2037-10-09",windowStartsLocal:"18:00",windowEndsLocal:"19:30",replacementForSessionId:fixture.sessionId,createdByUserId:principal.userId,
    });
    expect(replacement.runningClassId).toBeNull();
    expect(await new DeliveryOperationalResponsibilitySessionProvider(db).resolveRootContextForSession(replacement.id)).toBeNull();

    const staffId=await insertStaff("PAP467 Cross Date","active");
    const planned=await executeWorkforcePlanningAsPrincipal(env,{
      method:"POST",path:"operational-assignment",idempotencyKey:`pap467-cross-date-plan-${createCanonicalId()}`,
      body:{staffMemberId:staffId,centerId,workDate:"2037-10-09",shiftTemplateId:templateId,termWeekId,coverageMode:"FULL_SHIFT",roles:[{roleType:"TEACHER",sessionId:replacement.id,makeLearningOwner:false}]},
    },principal);
    expect(planned.status).toBe(409);
    const roleCount=await db.prepare(`SELECT count(*) count FROM workforce_shift_role_assignments r JOIN workforce_shift_assignments a ON a.id=r.shift_assignment_id WHERE a.staff_member_id=? AND r.status='ACTIVE'`).bind(staffId).first<{count:number}>();
    expect(Number(roleCount?.count??0)).toBe(0);
  });

  it("PAP2910 admits concurrent distinct Teachers, independently bridges legacy Teachers, and preserves cancellation and provenance", async () => {
    const fixture=await insertBridgeSession("PAP2910 multi-teacher", "2037-10-10");
    const staffA=await insertStaff("PAP2910 Teacher A","active");
    const staffB=await insertStaff("PAP2910 Teacher B","active");
    const staffC=await insertStaff("PAP2910 Teacher C","active");
    const makeRequest=(staffMemberId:string,legacy=false)=>({
      method:"POST",path:"operational-assignment",idempotencyKey:"pap2910-"+createCanonicalId(),
      body:{staffMemberId,centerId,workDate:"2037-10-10",shiftTemplateId:templateId,termWeekId,coverageMode:"FULL_SHIFT",
        roles:legacy?[{roleType:"TEACHER",sessionId:fixture.sessionId,makeLearningOwner:false}]:[{roleType:"TEACHER",runningClassId:fixture.runningClassId}]},
    });
    const aRequest=makeRequest(staffA), bRequest=makeRequest(staffB);
    const [a,b]=await Promise.all([executeWorkforcePlanningAsPrincipal(env,aRequest,principal),executeWorkforcePlanningAsPrincipal(env,bRequest,principal)]);
    expect([a.status,b.status]).toEqual([201,201]);
    type Assigned={assignment:{id:CanonicalId<"shift_assignment">};runningClassResponsibilities:Array<{id:string}>;roleAssignments:Array<{id:string}>};
    const ad=(a.body as {data:Assigned}).data, bd=(b.body as {data:Assigned}).data;
    expect(ad.assignment.id).not.toBe(bd.assignment.id);
    expect(ad.runningClassResponsibilities[0]!.id).not.toBe(bd.runningClassResponsibilities[0]!.id);
    const replay=await executeWorkforcePlanningAsPrincipal(env,aRequest,principal);
    expect((replay.body as {data:Assigned}).data.assignment.id).toBe(ad.assignment.id);
    const duplicate=await executeWorkforcePlanningAsPrincipal(env,makeRequest(staffA),principal);
    expect(duplicate.status).toBe(409);

    // Reverse boundary: legacy Session Teacher may coexist with canonical Teachers.
    const c=await executeWorkforcePlanningAsPrincipal(env,makeRequest(staffC,true),principal);
    expect(c.status).toBe(201);
    const cd=(c.body as {data:Assigned}).data;
    // A different Teacher's canonical responsibility is never valid provenance.
    await expect(db.prepare("INSERT INTO workforce_running_class_responsibility_legacy_sources(legacy_role_assignment_id,responsibility_id,migrated_by_user_id,migrated_at) VALUES(?,?,?,?)")
      .bind(cd.roleAssignments[0]!.id,ad.runningClassResponsibilities[0]!.id,principal.userId,"2037-10-10T12:05:00.000Z").run()).rejects.toThrow(/WORKFORCE_LEGACY_TEACHER_BRIDGE_CONTEXT_INVALID/);
    // DB uniqueness still protects role duplication even outside API validation.
    await expect(db.prepare("INSERT INTO workforce_running_class_responsibilities(id,shift_assignment_id,role_type,running_class_id,status,version,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,created_at,updated_at) VALUES(?,?,'TEACHER',?,'ACTIVE',1,?,?,NULL,NULL,NULL,?,?)")
      .bind(createCanonicalId(),bd.assignment.id,fixture.runningClassId,principal.userId,"2037-10-10T12:00:00.000Z","2037-10-10T12:00:00.000Z","2037-10-10T12:00:00.000Z").run()).rejects.toThrow(/UNIQUE constraint failed/);
    const bridgeRequest={method:"POST",path:"operational-assignment/"+cd.assignment.id+"/bridge-legacy-teacher",idempotencyKey:"pap2910-bridge-"+createCanonicalId(),body:{}};
    const bridge=await executeWorkforcePlanningAsPrincipal(env,bridgeRequest,principal);
    expect(bridge.status).toBe(200);
    const bridged=(bridge.body as {data:{responsibilities:Array<{id:string}>}}).data.responsibilities[0]!;
    expect(bridged.id).not.toBe(ad.runningClassResponsibilities[0]!.id);
    expect(bridged.id).not.toBe(bd.runningClassResponsibilities[0]!.id);
    const raw=await db.prepare("SELECT responsibility_id FROM workforce_running_class_responsibility_legacy_sources WHERE legacy_role_assignment_id=?").bind(cd.roleAssignments[0]!.id).first<{responsibility_id:string}>();
    expect(raw?.responsibility_id).toBe(bridged.id);
    const weekly=await executeWorkforcePlanningAsPrincipal(env,{method:"GET",path:"weekly",body:{centerId,termWeekId}},principal);
    expect(weekly.status).toBe(200);
    const projected=(weekly.body as {data:{runningClassResponsibilities:Array<{shiftAssignmentId:string;runningClassId:string;roleType:string}>}}).data.runningClassResponsibilities;
    expect(new Set(projected.filter(row=>row.runningClassId===fixture.runningClassId&&row.roleType==="TEACHER").map(row=>row.shiftAssignmentId))).toEqual(new Set([ad.assignment.id,bd.assignment.id,cd.assignment.id]));
    const cancel=await executeWorkforcePlanningAsPrincipal(env,{method:"POST",path:"assignment/cancel",idempotencyKey:"pap2910-cancel-"+createCanonicalId(),body:{assignmentId:ad.assignment.id,reason:"Independent Teacher cancellation"}},principal);
    expect(cancel.status).toBe(200);
    const active=await db.prepare("SELECT shift_assignment_id FROM workforce_running_class_responsibilities WHERE running_class_id=? AND role_type='TEACHER' AND status='ACTIVE'").bind(fixture.runningClassId).all<{shift_assignment_id:string}>();
    expect(new Set(active.results.map(row=>row.shift_assignment_id))).toEqual(new Set([bd.assignment.id,cd.assignment.id]));
    const duplicateRole=await db.prepare("SELECT id FROM workforce_running_class_responsibilities WHERE shift_assignment_id=? AND status='ACTIVE'").bind(bd.assignment.id).first<{id:string}>();
    expect(duplicateRole?.id).toBe(bd.runningClassResponsibilities[0]!.id);
  });

  it("requires Idempotency-Key for every assignment mutation", async () => {
    const denied = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST",
      path: "assignment",
      body: { staffMemberId: draftStaffId, centerId, workDate: "2037-10-10", shiftTemplateId: templateId, termWeekId },
    }, principal);
    expect(denied.status).toBe(400);
    expect(denied.body).toMatchObject({ error: { code: "PLATFORM_INVALID_INPUT" } });
  });

  it("converges retried assignment mutations through canonical command receipts", async () => {
    const createRequest = {
      method: "POST",
      path: "assignment",
      idempotencyKey: `weekly-create-replay-${createCanonicalId()}`,
      body: { staffMemberId: draftStaffId, centerId, workDate: "2037-10-08", shiftTemplateId: templateId, termWeekId },
    };
    const [firstCreate, secondCreate] = await Promise.all([
      executeWorkforcePlanningAsPrincipal(env, createRequest, principal),
      executeWorkforcePlanningAsPrincipal(env, createRequest, principal),
    ]);
    expect(firstCreate.status).toBe(201);
    expect(secondCreate.status).toBe(201);
    const firstAssignment = (firstCreate.body as { data: { id: CanonicalId<"shift_assignment"> } }).data;
    const secondAssignment = (secondCreate.body as { data: { id: CanonicalId<"shift_assignment"> } }).data;
    expect(secondAssignment.id).toBe(firstAssignment.id);

    const changedCreate = await executeWorkforcePlanningAsPrincipal(env, {
      ...createRequest,
      body: { ...createRequest.body, workDate: "2037-10-09" },
    }, principal);
    expect(changedCreate.status).toBe(409);
    expect(changedCreate.body).toMatchObject({ error: { code: "WORKFORCE_SHIFT_CONFLICT" } });

    const cancelRequest = {
      method: "POST",
      path: "assignment/cancel",
      idempotencyKey: `weekly-cancel-replay-${createCanonicalId()}`,
      body: { assignmentId: firstAssignment.id, reason: "Replay-safe cancellation" },
    };
    const [firstCancel, secondCancel] = await Promise.all([
      executeWorkforcePlanningAsPrincipal(env, cancelRequest, principal),
      executeWorkforcePlanningAsPrincipal(env, cancelRequest, principal),
    ]);
    expect(firstCancel.status).toBe(200);
    expect(secondCancel.status).toBe(200);
    expect((secondCancel.body as { data: { id: string } }).data.id).toBe(firstAssignment.id);

    const changedCancel = await executeWorkforcePlanningAsPrincipal(env, {
      ...cancelRequest,
      body: { assignmentId: firstAssignment.id, reason: "Different reason" },
    }, principal);
    expect(changedCancel.status).toBe(409);

    const receipts = await db.prepare(`SELECT command_scope,count(*) count FROM command_receipts WHERE subject_id=? AND command_scope LIKE 'workforce.assignment.%' GROUP BY command_scope ORDER BY command_scope`).bind(firstAssignment.id).all<{ command_scope: string; count: number }>();
    expect(receipts.results).toEqual([
      { command_scope: "workforce.assignment.cancel", count: 1 },
      { command_scope: "workforce.assignment.create", count: 1 },
    ]);
    const audits = await db.prepare(`SELECT action,count(*) count FROM audit_events WHERE subject_id=? AND action LIKE 'WORKFORCE_SHIFT_ASSIGNMENT_%' GROUP BY action ORDER BY action`).bind(firstAssignment.id).all<{ action: string; count: number }>();
    expect(audits.results).toEqual([
      { action: "WORKFORCE_SHIFT_ASSIGNMENT_CANCELLED", count: 1 },
      { action: "WORKFORCE_SHIFT_ASSIGNMENT_CREATED", count: 1 },
    ]);
  });

  it("enforces real CENTER-scoped planner authority", async () => {
    const allowed = await executeWorkforcePlanningAsPrincipal(env, { method: "GET", path: "weekly", body: { centerId, termWeekId } }, scopedPrincipal);
    expect(allowed.status).toBe(200);

    const otherCenterId = createCanonicalId<"center">();
    const denied = await executeWorkforcePlanningAsPrincipal(env, { method: "GET", path: "weekly", body: { centerId: otherCenterId, termWeekId } }, scopedPrincipal);
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ error: { code: "ACCESS_SURFACE_DENIED" } });
  });

  it("fails closed for unknown Access identity and is not exposed by public fetch", async () => {
    const unknown: AccessPrincipal = { userId: createCanonicalId<"access_user">(), staffMemberId: null, externalProvider: "local_password", externalSubject: "local-password:unknown-weekly-planning", email: "unknown-weekly-planning@pino.invalid" };
    const denied = await executeWorkforcePlanningAsPrincipal(env, {
      method: "GET",
      path: "weekly",
      body: { centerId, termWeekId },
    }, unknown);
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ error: { code: "ACCESS_PRINCIPAL_UNKNOWN" } });

    const publicResponse = await SELF.fetch("https://core.test/internal/workforce/planning/weekly");
    expect(publicResponse.status).toBe(404);
  });

  afterAll(() => {
    vi.useRealTimers();
  });
});

async function insertBridgeSession(label:string,workDate:string):Promise<{pathId:CanonicalId<"path_program">;spaceId:CanonicalId<"learning_space">;runningClassId:CanonicalId<"running_class">;sessionId:CanonicalId<"session">}>{
  const pathId=createCanonicalId<"path_program">(),spaceId=createCanonicalId<"learning_space">(),runningClassId=createCanonicalId<"running_class">(),sessionId=createCanonicalId<"session">();
  const at="2037-08-30T00:00:00.000Z",suffix=runningClassId.slice(-6);
  await db.batch([
    db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)`).bind(pathId,`p467-${suffix}`,label,at,at),
    db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?, ?,6,8,'ACTIVE',1,?,?)`).bind(spaceId,centerId,`p467-room-${suffix}`,`${label} Room`,at,at),
    db.prepare(`INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,4,'18:00','19:30','FIXED_COHORT',90,6,8,'ACTIVE',1,?,?)`).bind(runningClassId,centerId,pathId,spaceId,label,at,at),
    db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,learning_space_id,running_class_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,delivery_topology,running_class_version,resolver_version,calendar_provenance_json,optimal_concurrent_capacity,hard_concurrent_capacity,learning_space_optimal_concurrent_capacity,learning_space_hard_concurrent_capacity,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?, 'Asia/Ho_Chi_Minh','FIXED_COHORT',1,'PAP467_TEST_V1','[]',6,8,6,8,'SCHEDULED',1,?,?,?)`).bind(sessionId,centerId,pathId,spaceId,runningClassId,workDate,`${workDate}T18:00`,`${workDate}T19:30`,`${workDate}T11:00:00.000Z`,`${workDate}T12:30:00.000Z`,principal.userId,at,at),
  ]);
  return{pathId,spaceId,runningClassId,sessionId};
}

async function insertStaff(label: string, status: "active" | "inactive"): Promise<CanonicalId<"staff_member">> {
  const id = createCanonicalId<"staff_member">();
  const at = "2037-08-30T00:00:00.000Z";
  await db.prepare(`
    INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at)
    VALUES(?,?,?,?,?)
  `).bind(id, label, status, at, at).run();
  await assignStaffCenter(db,id,centerId);
  return id;
}

async function insertAvailability(
  staffMemberId: CanonicalId<"staff_member">,
  status: "DRAFT" | "SUBMITTED",
  workDate: string,
): Promise<CanonicalId<"availability_submission">> {
  const control=new WorkforceWeekControlService(db,new AccessService(db),new PolicyResolver(db));
  const decision=await control.availability(centerId,termWeekId);
  if(!decision.availabilityRegistrationOpen)await control.setAvailabilityRegistration(createRequestContext("development"),principal,{...policyReplay(),centerId,termWeekId,expectedVersion:decision.controlVersion,reason:"Open explicit fixture plan for availability",open:true});
  const id = createCanonicalId<"availability_submission">();
  const at = "2037-08-30T00:00:00.000Z";
  await db.prepare(`
    INSERT INTO workforce_availability_submissions(
      id,staff_member_id,center_id,term_week_id,status,version,last_mutation_id,
      submitted_at,created_at,updated_at
    ) VALUES(?,?,?,?,'DRAFT',1,?,NULL,?,?)
  `).bind(
    id,
    staffMemberId,
    centerId,
    termWeekId,
    createCanonicalId<"workforce_mutation">(),
    at,
    at,
  ).run();
  await db.prepare(`
    INSERT INTO workforce_availability_items(submission_id,work_date,shift_template_id,created_at)
    VALUES(?,?,?,?)
  `).bind(id, workDate, templateId, at).run();
  if (status === "SUBMITTED") {
    await db.prepare(`
      UPDATE workforce_availability_submissions
      SET status='SUBMITTED', version=2, last_mutation_id=?, submitted_at=?, updated_at=?
      WHERE id=? AND status='DRAFT' AND version=1
    `).bind(createCanonicalId<"workforce_mutation">(), at, at, id).run();
  }
  return id;
}

let policyReplaySequence = 9000;
function policyReplay() {
  policyReplaySequence += 1;
  return {
    idempotencyKeyHash: policyReplaySequence.toString(16).padStart(64, "0"),
    requestFingerprint: (policyReplaySequence + 100000).toString(16).padStart(64, "0"),
  };
}
