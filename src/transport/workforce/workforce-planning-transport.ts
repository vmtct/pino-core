import { createRequestContext } from "../../app/request-context";
import { AccessService } from "../../modules/access-control/application/access-service";
import { preflightAccessRuntime } from "../../modules/access-control/application/access-runtime-preflight";
import type { AccessPrincipal, VerifiedAccessIdentity } from "../../modules/access-control/domain/types";
import { StaffPasswordService } from "../../modules/access-control/application/staff-password-service";
import { CenterService } from "../../modules/center/application/center-service";
import { D1CenterRepository } from "../../modules/center/infrastructure/d1/center-repository";
import { DeliveryStaffDutyBoardContextProvider } from "../../modules/delivery/application/staff-duty-board-context-provider";
import { DeliveryOperationalResponsibilitySessionProvider } from "../../modules/delivery/application/operational-session-context-provider";
import { OperatingCycleService } from "../../modules/operating-cycle/application/operating-cycle-service";
import { assertGlobalTermForHo } from "../../modules/operating-cycle/application/global-term-week-guard";
import type { Term, TermWeek } from "../../modules/operating-cycle/domain/operating-cycle";
import { D1OperatingCycleRepository } from "../../modules/operating-cycle/infrastructure/d1/operating-cycle-repository";
import { PolicyResolver } from "../../modules/policy-center/application/policy-resolver";
import { PolicyCenterAvailabilityGate } from "../../modules/workforce/application/policy-center-adapters";
import { CenterTimeContextAdapter } from "../../modules/workforce/application/center-time-context-adapter";
import { WorkforceUnscheduledCheckInExceptionService } from "../../modules/workforce/application/unscheduled-checkin-exception-service";
import { WorkforceShiftOperationsService } from "../../modules/workforce/application/shift-operations-service";
import { WorkforceOperationalShiftPlanningService } from "../../modules/workforce/application/operational-shift-planning-service";
import { WorkforceEffectiveWorkWindowService } from "../../modules/workforce/application/effective-work-window-service";
import { WorkforceDutyPlanningProjectionService } from "../../modules/workforce/application/workforce-duty-planning-projection";
import { WorkforceOperationalSpaceTargetResolver } from "../../modules/workforce/application/operational-space-target-resolver";
import { WorkforceWeekControlService } from "../../modules/workforce/application/workforce-week-control-service";
import { GlobalTermWeekRegistrationLockService } from "../../modules/workforce/application/global-termweek-registration-lock-service";
import type { OperationalRolePlan } from "../../modules/workforce/domain/shift-role-assignment";
import { WorkforceStaffMemberAccessProofProvider } from "../../modules/workforce/application/staff-member-access-proof-provider";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId } from "../../platform/ids/canonical-id";

export interface WorkforcePlanningRequest {
  method: string;
  path: string;
  body?: unknown;
  idempotencyKey?: string;
}

export interface WorkforcePlanningResponse {
  status: number;
  body: unknown;
  requestId: string;
}

export async function executeWorkforcePlanningRequest(env: Env, request: WorkforcePlanningRequest, identity: VerifiedAccessIdentity): Promise<WorkforcePlanningResponse> {
  return executePlanningWithPrincipal(env, request, access => access.resolvePrincipal(identity));
}

export async function executeWorkforcePlanningAsPrincipal(env: Env, request: WorkforcePlanningRequest, principal: AccessPrincipal): Promise<WorkforcePlanningResponse> {
  return executePlanningWithPrincipal(env, request, access => access.validatePrincipal(principal));
}

export async function executeWorkforcePlanningPasswordRequest(
  env: Env, request: WorkforcePlanningRequest, token: string,
): Promise<WorkforcePlanningResponse> {
  return executePlanningWithPrincipal(env, request, async () => new StaffPasswordService(env.DB, env.STAFF_PASSWORD_PEPPER ?? "").resolve(token));
}

async function executePlanningWithPrincipal(
  env: Env, request: WorkforcePlanningRequest, resolve: (access: AccessService) => Promise<AccessPrincipal>,
): Promise<WorkforcePlanningResponse> {
  const context = createRequestContext(env.APP_ENV);
  try {
    preflightAccessRuntime(env.DB, context);
    const access = new AccessService(env.DB);
    const principal = await resolve(access);
    const shifts = shiftService(env, access);
    const operational = operationalShiftService(env, access);
    const checkInExceptions = exceptionService(env, access);
    const method = request.method.toUpperCase();
    const path = request.path.replace(/^\/+|\/+$/g, "");
    const input = objectBody(request.body);

    // PAP-1318 / PAP-1317: exact private HO contracts; never a BO/Center alias.
    const globalTermPath = path.match(/^global-terms\/ho(?:\/([0-9a-f-]{36})(?:\/(update|delete))?)?$/);
    if (globalTermPath && ((method === "GET" && !globalTermPath[2]) ||
      (method === "POST" && (!globalTermPath[1] || !!globalTermPath[2])))) {
      await access.authorizeFounderHo(principal);
      await access.authorizeSurface(principal, "BO", {});
      await access.authorize(principal, "operating_cycle.global_week.manage", {});
      const centers = new CenterService(new D1CenterRepository(env.DB));
      const cycles = new OperatingCycleService(new D1OperatingCycleRepository(env.DB), centers);
      const termId = globalTermPath[1] ? parseCanonicalId<"term">(globalTermPath[1]) : null;
      const operation = globalTermPath[2];
      // Reject caller-controlled ownership, including on reads. No Center picker.
      const allowed = method === "GET" ? [] : operation === "delete" ? ["expectedUpdatedAt"] :
        ["code", "displayName", "startDate", "endDate", ...(operation === "update" ? ["expectedUpdatedAt"] : [])];
      if (Object.keys(input).some(key => !allowed.includes(key))) invalid("Unsupported Global Term field");
      if (method === "GET") {
        if (termId) {
          const term = await cycles.getGlobalTerm(termId);
          return { status: 200, body: { data: { ...term, weeks: await cycles.listTermWeeks(termId), history: await cycles.getGlobalTermHistory(termId) } }, requestId: context.requestId };
        }
        const terms = await cycles.listGlobalTerms();
        const repo = new D1OperatingCycleRepository(env.DB);
        const data = await Promise.all(terms.map(async term => ({ ...term, weekCount: (await repo.listTermWeeks(term.id)).length })));
        return { status: 200, body: { data }, requestId: context.requestId };
      }
      const actorContext = { ...context, actor: { actorType: "user" as const, actorId: principal.userId, subject: principal.externalSubject, email: principal.email } };
      const replay = await replayEvidence(request, input);
      if (termId && operation === "delete") {
        const data = await cycles.deleteGlobalTermWithAudit(actorContext, termId, {
          ...replay, expectedUpdatedAt: stringField(input.expectedUpdatedAt),
        });
        return { status: 200, body: { data }, requestId: context.requestId };
      }
      if (termId && operation === "update") {
        const data = await cycles.updateGlobalTermWithAudit(actorContext, termId, {
          ...replay, expectedUpdatedAt: stringField(input.expectedUpdatedAt), displayName: stringField(input.displayName),
          ...(input.code === undefined ? {} : { code: stringField(input.code) }),
          ...(input.startDate === undefined ? {} : { startDate: stringField(input.startDate) }),
          ...(input.endDate === undefined ? {} : { endDate: stringField(input.endDate) }),
        });
        return { status: 200, body: { data }, requestId: context.requestId };
      }
      // Canonical active Center directory supplies a deterministic storage anchor only.
      const replayed = await new D1OperatingCycleRepository(env.DB).replayCreatedTerm("operating_cycle.term.create", replay);
      if (replayed) {
        if (replayed.scopeType !== "GLOBAL") throw new DomainError({ code: ErrorCode.TermNotFound, message: "Global Term was not found", category: "not_found", httpStatus: 404 });
        return { status: 201, body: { data: replayed }, requestId: context.requestId };
      }
      const anchor = (await centers.listActiveCenters()).sort((a, b) => a.id.localeCompare(b.id))[0];
      if (!anchor) throw new DomainError({ code: ErrorCode.CenterNotFound, message: "Global Term creation requires an active canonical Center", category: "conflict", httpStatus: 409 });
      const data = await cycles.createTermWithAudit(actorContext, {
        ...replay, scopeType: "GLOBAL", centerId: anchor.id,
        code: stringField(input.code), displayName: stringField(input.displayName),
        startDate: stringField(input.startDate), endDate: stringField(input.endDate),
      });
      if (data.scopeType !== "GLOBAL") throw new DomainError({ code: ErrorCode.TermNotFound, message: "Global Term was not found", category: "not_found", httpStatus: 404 });
      return { status: 201, body: { data }, requestId: context.requestId };
    }

    if (path === "bootstrap" && method === "GET") {
      return { status: 200, body: { data: await planningBootstrap(env, access, principal) }, requestId: context.requestId };
    }

    if (/^shift-templates\/ho(?:\/|$)/.test(path)) await access.authorizeFounderHo(principal);
    // PAP-1235: HO Founder-only read contract. Never reuse BO Manager template.manage.
    if (path === "shift-templates/ho" && method === "GET") {
      await access.authorizeSurface(principal, "BO", {});
      await access.authorize(principal, "workforce.shift_template.ho_manage", {});
      const centerId = input.scopeType === undefined && input.centerId === undefined ? undefined : templateCenter(input);
      if (centerId) await new CenterService(new D1CenterRepository(env.DB)).requireActiveCenter(centerId);
      return { status: 200, body: { data: await shifts.listShiftTemplatesForHo(principal, centerId) }, requestId: context.requestId };
    }
    if (path === "shift-templates/ho" && method === "POST") {
      await access.authorizeSurface(principal,"BO",{});
      await access.authorize(principal,"workforce.shift_template.ho_manage",{});
      const centerId = templateCenter(input);
      if (centerId) await new CenterService(new D1CenterRepository(env.DB)).requireActiveCenter(centerId);
      const replay=await replayEvidence(request,input);
      const template=await shifts.createShiftTemplateForHoCommand(context,principal,{
        ...replay,centerId,scopeType: input.scopeType === "GLOBAL" ? "GLOBAL" : "CENTER", status: input.status === undefined ? "ACTIVE" : shiftTemplateStatus(input.status),
        code:stringField(input.code),
        displayLabel:stringField(input.displayLabel),
        startLocalTime:stringField(input.startLocalTime),
        endLocalTime:stringField(input.endLocalTime),
      });
      return {status:201,body:{data:template},requestId:context.requestId};
    }

    // PAP-1197: Global TermWeek switch is HO-hosted by Team facade.
    // Core independently enforces the GLOBAL-only permission, never Center authority.
    if (path === "global-week-registration-lock" && method === "GET") {
      await access.authorizeSurface(principal, "BO", {});
      await access.authorize(principal, "operating_cycle.global_week.lock", {});
      const termWeekId = parseCanonicalId<"term-week">(stringField(input.termWeekId));
      const control = new GlobalTermWeekRegistrationLockService(env.DB, access);
      return { status: 200, body: { data: await control.read(termWeekId) }, requestId: context.requestId };
    }
    if (path === "global-week-registration-lock" && method === "POST") {
      const control = new GlobalTermWeekRegistrationLockService(env.DB, access);
      const data = await control.set(context, principal, {
        ...(await replayEvidence(request, input)),
        termWeekId: parseCanonicalId<"term-week">(stringField(input.termWeekId)),
        expectedVersion: nonNegativeIntegerField(input.expectedVersion),
        reason: stringField(input.reason),
        locked: booleanField(input.locked),
      });
      return { status: 200, body: { data }, requestId: context.requestId };
    }
    if (path === "shift-templates" && method === "GET") {
      const centerId = parseCanonicalId<"center">(stringField(input.centerId));
      return { status: 200, body: { data: await shifts.listShiftTemplates(principal, centerId) }, requestId: context.requestId };
    }

    if (path === "shift-templates" && method === "POST") {
      throw new DomainError({code:ErrorCode.AccessPermissionDenied, message:"BO ShiftTemplate mutations belong to HO", category:"forbidden", httpStatus:403});
    }

    const hoTemplateUpdate = path.match(/^shift-templates\/ho\/([0-9a-f-]{36})\/update$/);
    if (hoTemplateUpdate && method === "POST") {
      await access.authorizeSurface(principal, "BO", {});
      await access.authorize(principal, "workforce.shift_template.ho_manage", {});
      const centerId = templateCenter(input);
      if (centerId) await new CenterService(new D1CenterRepository(env.DB)).requireActiveCenter(centerId);
      const template = await shifts.updateShiftTemplateForHoCommand(context, principal, {
        ...await replayEvidence(request, input),centerId,scopeType: input.scopeType === "GLOBAL" ? "GLOBAL" : "CENTER",
        id: parseCanonicalId<"shift_template">(hoTemplateUpdate[1]!),
        expectedUpdatedAt: stringField(input.expectedUpdatedAt),
        code:stringField(input.code),displayLabel:stringField(input.displayLabel),
        startLocalTime:stringField(input.startLocalTime),endLocalTime:stringField(input.endLocalTime),
      });
      return { status: 200, body: { data: template }, requestId: context.requestId };
    }

    const hoTemplateStatus = path.match(/^shift-templates\/ho\/([0-9a-f-]{36})\/status$/);
    if (hoTemplateStatus && method === "POST") {
      await access.authorizeSurface(principal, "BO", {});
      await access.authorize(principal, "workforce.shift_template.ho_manage", {});
      const centerId = templateCenter(input);
      if (centerId) await new CenterService(new D1CenterRepository(env.DB)).requireActiveCenter(centerId);
      const replay = await replayEvidence(request, input);
      const template = await shifts.setShiftTemplateStatusForHoCommand(
        context, principal, centerId,
        parseCanonicalId<"shift_template">(hoTemplateStatus[1]!),
        shiftTemplateStatus(input.status),
        stringField(input.expectedUpdatedAt), replay,
      );
      return { status: 200, body: { data: template }, requestId: context.requestId };
    }

    const templateStatus = path.match(/^shift-templates\/([0-9a-f-]{36})\/status$/);
    if (templateStatus && method === "POST") {
      throw new DomainError({code:ErrorCode.AccessPermissionDenied, message:"BO ShiftTemplate mutations belong to HO", category:"forbidden", httpStatus:403});
    }

    const availabilityVoid = path.match(/^availability\/([0-9a-f-]{36})\/void$/);
    if (availabilityVoid && method === "POST") {
      const submission = await shifts.voidAvailabilitySubmission(
        context,
        principal,
        parseCanonicalId<"availability_submission">(availabilityVoid[1]!),
        stringField(input.reason),
        await replayEvidence(request, input),
      );
      return { status: 200, body: { data: submission }, requestId: context.requestId };
    }

    if (path === "weekly" && method === "GET") {
      const centerId = parseCanonicalId<"center">(stringField(input.centerId));
      if (input.termWeekIds !== undefined) {
        const ids = input.termWeekIds;
        if (env.APP_ENV !== "staging" || input.termWeekId !== undefined || !Array.isArray(ids) ||
            ids.length < 1 || ids.length > 3 || new Set(ids).size !== ids.length) invalid("Invalid weekly list");
        const weeks = ids.map(value => parseCanonicalId<"term-week">(stringField(value)));
        const data = await Promise.all(weeks.map(async termWeekId => {
          // Each week independently checks BO, plan.view and global/Center ownership.
          const { staff, templates, availability, assignments, windows } =
            await shifts.getWeeklyPlanningProjection(principal, { centerId, termWeekId });
          return { centerId, termWeekId, staff, templates, availability, assignments, windows };
        }));
        return { status: 200, body: { data }, requestId: context.requestId };
      }
      const base = await shifts.getWeeklyPlanningProjection(principal, {
        centerId,
        termWeekId: parseCanonicalId<"term-week">(stringField(input.termWeekId)),
      });
      const effectiveWorkService = new WorkforceEffectiveWorkWindowService(env.DB);
      const [roleAssignments, runningClassResponsibilities, sessions, assignments, dutyPlanning] = await Promise.all([
        operational.listRoles(centerId, base.startDate, base.endDate),
        operational.listRunningClassResponsibilities(centerId, base.startDate, base.endDate),
        operational.listTeachingSessions(principal, centerId, base.startDate, base.endDate),
        Promise.all(base.assignments.map(async assignment => ({
          ...assignment,
          effectiveWork: await effectiveWorkService.resolve(assignment.id),
        }))),
        new WorkforceDutyPlanningProjectionService(
          env.DB,
          new DeliveryStaffDutyBoardContextProvider(env.DB),
          new WorkforceOperationalSpaceTargetResolver(env.DB,new DeliveryOperationalResponsibilitySessionProvider(env.DB)),
        ).project({ centerId, startDate: base.startDate, endDate: base.endDate }),
      ]);
      return {
        status: 200,
        body: { data: { ...base, assignments, roleAssignments, runningClassResponsibilities, sessions, dutyPlanning } },
        requestId: context.requestId,
      };
    }

    // PAP-1197/PAP-1198: canonical cross-Center Global TermWeeks for Founder HO.
    // Unlike BO global-weeks, no arbitrary Center is used as a proxy for GLOBAL authority.
    if (path === "global-weeks/ho" && method === "GET") {
      await access.authorizeSurface(principal, "BO", {});
      await access.authorize(principal, "operating_cycle.global_week.lock", {});
      const repo = new D1OperatingCycleRepository(env.DB);
      const centers = new CenterService(new D1CenterRepository(env.DB));
      const cycles = new OperatingCycleService(repo, centers);
      const terms = await cycles.listGlobalTerms();
      const termWeeks = (await Promise.all(terms.map(term => repo.listTermWeeks(term.id)))).flat();
      return { status: 200, body: { data: { terms, termWeeks } }, requestId: context.requestId };
    }
    // HO-only global TermWeek creation via BFF; Core independently verifies GLOBAL ACL and parent ownership.
    if (path === "global-weeks/ho" && method === "POST") {
      await access.authorizeSurface(principal, "BO", {});
      await access.authorize(principal, "operating_cycle.global_week.manage", {});
      const termId = parseCanonicalId<"term">(stringField(input.termId));
      const centers = new CenterService(new D1CenterRepository(env.DB));
      const cycles = new OperatingCycleService(new D1OperatingCycleRepository(env.DB), centers);
      assertGlobalTermForHo(await cycles.listGlobalTerms(), termId);
      const week = await cycles.createTermWeekWithAudit(context, {
        ...(await replayEvidence(request,input)), termId,
        code: stringField(input.code), ordinal: integerField(input.ordinal),
        startDate: stringField(input.startDate), endDate: stringField(input.endDate),
        rhythmKey: stringField(input.rhythmKey),
      });
      return {status:201,body:{data:week},requestId:context.requestId};
    }
    const globalWeekUpdate = path.match(/^global-weeks\/ho\/([0-9a-f-]{36})\/update$/);
    if (globalWeekUpdate && method === "POST") {
      await access.authorizeSurface(principal, "BO", {});
      await access.authorize(principal, "operating_cycle.global_week.manage", {});
      const termWeekId = parseCanonicalId<"term-week">(globalWeekUpdate[1]!);
      const centers = new CenterService(new D1CenterRepository(env.DB));
      const cycles = new OperatingCycleService(new D1OperatingCycleRepository(env.DB), centers);
      const updated = await cycles.updateGlobalTermWeekWithAudit(context, termWeekId, {
        ...(await replayEvidence(request, input)),
        code: stringField(input.code), ordinal: integerField(input.ordinal),
        startDate: stringField(input.startDate), endDate: stringField(input.endDate),
        rhythmKey: stringField(input.rhythmKey), expectedUpdatedAt: stringField(input.expectedUpdatedAt),
      });
      return {status:200,body:{data:updated},requestId:context.requestId};
    }
    if (path === "global-weeks" && method === "GET") {
      const centerId=parseCanonicalId<"center">(stringField(input.centerId));
      await access.authorizeSurface(principal,"BO",{centerId});
      await access.authorize(principal,"workforce.plan.view",{centerId});
      const repo = new D1OperatingCycleRepository(env.DB);
      const centers=new CenterService(new D1CenterRepository(env.DB));
      await centers.requireActiveCenter(centerId);
      const cycles=new OperatingCycleService(repo,centers);
      const terms=await cycles.listGlobalTerms();
      return {status:200,body:{data:{terms,termWeeks:(await Promise.all(terms.map(t=>repo.listTermWeeks(t.id)))).flat()}},requestId:context.requestId};
    }
    if (path === "shift-plan" && method === "POST") {
      const control=new WorkforceWeekControlService(env.DB,access,new PolicyResolver(env.DB));
      const data=await control.createShiftPlan(context,principal,{
        ...(await replayEvidence(request,input)),centerId:parseCanonicalId<"center">(stringField(input.centerId)),
        termWeekId:parseCanonicalId<"term-week">(stringField(input.termWeekId)),expectedVersion:nonNegativeIntegerField(input.expectedVersion),reason:stringField(input.reason),open:booleanField(input.open),
      });
      return {status:201,body:{data},requestId:context.requestId};
    }
    if (path === "week-control" && method === "GET") {
      const centerId = parseCanonicalId<"center">(stringField(input.centerId));
      const termWeekId = parseCanonicalId<"term-week">(stringField(input.termWeekId));
      await access.authorizeSurface(principal, "BO", { centerId });
      await access.authorize(principal, "workforce.plan.view", { centerId });
      const control = new WorkforceWeekControlService(env.DB, access, new PolicyResolver(env.DB));
      const availability = await control.availability(centerId, termWeekId);
      return { status: 200, body: { data: {
        availability,
        planning: await control.planning(centerId, termWeekId),
        availabilityRegistrationOpen: availability.availabilityRegistrationOpen,
      } }, requestId: context.requestId };
    }

    if (path === "availability/registration" && method === "POST") {
      const control = new WorkforceWeekControlService(env.DB, access, new PolicyResolver(env.DB));
      const data = await control.setAvailabilityRegistration(context, principal, {
        ...(await replayEvidence(request, input)),
        centerId: parseCanonicalId<"center">(stringField(input.centerId)),
        termWeekId: parseCanonicalId<"term-week">(stringField(input.termWeekId)),
        expectedVersion: nonNegativeIntegerField(input.expectedVersion),
        reason: stringField(input.reason),
        open: booleanField(input.open),
      });
      return { status: 200, body: { data }, requestId: context.requestId };
    }

    if ((path === "availability/lock" || path === "availability/reopen" || path === "planning/publish" || path === "planning/reopen") && method === "POST") {
      const control = new WorkforceWeekControlService(env.DB, access, new PolicyResolver(env.DB));
      const command = {
        ...(await replayEvidence(request, input)),
        centerId: parseCanonicalId<"center">(stringField(input.centerId)),
        termWeekId: parseCanonicalId<"term-week">(stringField(input.termWeekId)),
        expectedVersion: nonNegativeIntegerField(input.expectedVersion),
        reason: stringField(input.reason),
      };
      const data = path === "availability/lock"
        ? await control.lockAvailability(context, principal, command)
        : path === "availability/reopen"
          ? await control.reopenAvailability(context, principal, { ...command, until: stringField(input.until) })
          : path === "planning/publish"
            ? await control.publishPlanning(context, principal, command)
            : await control.reopenPlanning(context, principal, { ...command, until: stringField(input.until) });
      return { status: 200, body: { data }, requestId: context.requestId };
    }

    if (path === "check-in-exceptions/centers" && method === "GET") return { status: 200, body: { data: await checkInExceptions.listManagerCenters(principal) }, requestId: context.requestId };

    if (path === "check-in-exceptions" && method === "GET") {
      const centerId = parseCanonicalId<"center">(stringField(input.centerId));
      const status = input.status === undefined ? undefined : exceptionStatus(input.status);
      return { status: 200, body: { data: await checkInExceptions.listForCenter(principal, { centerId, ...(status ? { status } : {}) }) }, requestId: context.requestId };
    }
    const exceptionDetail = path.match(/^check-in-exceptions\/([0-9a-f-]{36})$/);
    if (exceptionDetail && method === "GET") return { status: 200, body: { data: await checkInExceptions.getForManager(principal, parseCanonicalId<"unscheduled_checkin_request">(exceptionDetail[1]!)) }, requestId: context.requestId };
    const exceptionApprove = path.match(/^check-in-exceptions\/([0-9a-f-]{36})\/approve$/);
    if (exceptionApprove && method === "POST") return { status: 200, body: { data: await checkInExceptions.approve(context, principal, { requestId: parseCanonicalId<"unscheduled_checkin_request">(exceptionApprove[1]!), expectedVersion: integerField(input.expectedVersion), replay: await replayEvidence(request, input) }) }, requestId: context.requestId };
    const exceptionDecline = path.match(/^check-in-exceptions\/([0-9a-f-]{36})\/decline$/);
    if (exceptionDecline && method === "POST") return { status: 200, body: { data: await checkInExceptions.decline(context, principal, { requestId: parseCanonicalId<"unscheduled_checkin_request">(exceptionDecline[1]!), expectedVersion: integerField(input.expectedVersion), reason: optionalStringField(input.reason), replay: await replayEvidence(request, input) }) }, requestId: context.requestId };

    const legacyTeacherBridge = path.match(/^operational-assignment\/([0-9a-f-]{36})\/bridge-legacy-teacher$/);
    if (legacyTeacherBridge && method === "POST") {
      const result = await operational.bridgeLegacyTeacherResponsibilities(
        context, principal, parseCanonicalId<"shift_assignment">(legacyTeacherBridge[1]!), await replayEvidence(request, input),
      );
      return { status: 200, body: { data: result }, requestId: context.requestId };
    }


    if (path === "operational-assignment" && method === "POST") {
      const replay = await replayEvidence(request, input);
      const result = await operational.plan(context, principal, {
        ...replay,
        staffMemberId: parseCanonicalId<"staff_member">(stringField(input.staffMemberId)),
        centerId: parseCanonicalId<"center">(stringField(input.centerId)),
        workDate: stringField(input.workDate),
        shiftTemplateId: parseCanonicalId<"shift_template">(stringField(input.shiftTemplateId)),
        ...(input.note === undefined ? {} : { note: input.note === null ? null : (typeof input.note === "string" ? input.note : invalid("Note ca làm must be a string")) }),
        timeBasis: shiftTimeBasis(input.timeBasis),
        ...(input.coverageMode === undefined ? {} : { coverageMode: shiftCoverageMode(input.coverageMode) }),
        ...(input.customStartLocal === undefined ? {} : { customStartLocal: stringField(input.customStartLocal) }),
        ...(input.customEndLocal === undefined ? {} : { customEndLocal: stringField(input.customEndLocal) }),
        ...(input.termWeekId === undefined || input.termWeekId === null
          ? {}
          : { termWeekId: parseCanonicalId<"term-week">(stringField(input.termWeekId)) }),
        ...(input.replacesAssignmentId === undefined || input.replacesAssignmentId === null
          ? {}
          : { replacesAssignmentId: parseCanonicalId<"shift_assignment">(stringField(input.replacesAssignmentId)) }),
        roles: operationalRoles(input.roles),
      });
      return { status: 201, body: { data: result }, requestId: context.requestId };
    }

    if (path === "assignment" && method === "POST") {
      const replay = await replayEvidence(request, input);
      const assignment = await shifts.createAssignment(context, principal, {
        ...replay,
        staffMemberId: parseCanonicalId<"staff_member">(stringField(input.staffMemberId)),
        centerId: parseCanonicalId<"center">(stringField(input.centerId)),
        workDate: stringField(input.workDate),
        shiftTemplateId: parseCanonicalId<"shift_template">(stringField(input.shiftTemplateId)),
        ...(input.termWeekId === undefined || input.termWeekId === null
          ? {}
          : { termWeekId: parseCanonicalId<"term-week">(stringField(input.termWeekId)) }),
        ...(input.replacesAssignmentId === undefined || input.replacesAssignmentId === null
          ? {}
          : { replacesAssignmentId: parseCanonicalId<"shift_assignment">(stringField(input.replacesAssignmentId)) }),
      });
      return { status: 201, body: { data: assignment }, requestId: context.requestId };
    }

    if (path === "assignment/note" && method === "POST") {
      if (input.note !== null && typeof input.note !== "string") invalid("Note ca làm must be a string or null");
      const assignment = await shifts.updateAssignmentNote(
        context, principal,
        parseCanonicalId<"shift_assignment">(stringField(input.assignmentId)),
        stringField(input.expectedUpdatedAt),
        input.note, await replayEvidence(request, input),
      );
      return {status:200, body:{data:assignment}, requestId:context.requestId};
    }

    if (path === "assignment/cancel" && method === "POST") {
      const replay = await replayEvidence(request, input);
      const assignment = await shifts.cancelAssignment(
        context,
        principal,
        parseCanonicalId<"shift_assignment">(stringField(input.assignmentId)),
        stringField(input.reason),
        replay,
      );
      return { status: 200, body: { data: assignment }, requestId: context.requestId };
    }

    throw new DomainError({
      code: ErrorCode.NotFound,
      message: "Workforce planning operation not found",
      category: "not_found",
      httpStatus: 404,
    });
  } catch (error) {
    const failure = error instanceof DomainError
      ? error
      : new DomainError({
          code: ErrorCode.Internal,
          message: "Workforce planning operation failed",
          category: "internal",
          httpStatus: 500,
          cause: error,
        });
    return {
      status: failure.httpStatus,
      body: {
        error: {
          code: failure.code,
          message: failure.message,
          details: failure.details,
          requestId: context.requestId,
        },
      },
      requestId: context.requestId,
    };
  }
}

async function planningBootstrap(env: Env, access: AccessService, principal: AccessPrincipal) {
  const centers = new CenterService(new D1CenterRepository(env.DB));
  const cycles = new OperatingCycleService(new D1OperatingCycleRepository(env.DB), centers);
  const visibleCenters: Array<Record<string, unknown>> = [];
  const terms: Term[] = [];
  const termWeeks: TermWeek[] = [];
  for (const center of await centers.listActiveCenters()) {
    const resource = { centerId: center.id };
    try {
      await access.authorizeSurface(principal, "BO", resource);
      await access.authorize(principal, "workforce.plan.view", resource);
    } catch (error) {
      if (error instanceof DomainError && error.httpStatus === 403) continue;
      throw error;
    }
    // PAP-1235: BO is read-only for templates, including Founder or cached BO screens.
    const canManageShiftTemplates = false;
    let canEditPlanning = true;
    try { await access.authorize(principal, "workforce.plan.edit", resource); }
    catch (error) {
      if (error instanceof DomainError && error.httpStatus === 403) canEditPlanning = false;
      else throw error;
    }
    const capability = async (permission: string) => {
      try { await access.authorize(principal, permission, resource); return true; }
      catch (error) { if (error instanceof DomainError && error.httpStatus === 403) return false; throw error; }
    };
    const [canManageRegistration,canLockAvailability,canReopenAvailability,canPublishPlanning,canReopenPlanning,canManageCenterPolicy] = await Promise.all([
       capability("workforce.availability.registration.manage"),
      capability("workforce.availability.lock"),
      capability("workforce.availability.reopen"),
      capability("workforce.plan.publish"),
      capability("workforce.plan.reopen"),
      capability("workforce.policy.manage_center"),
    ]);
    visibleCenters.push({
      id: center.id, key: center.key, displayName: center.displayName, timeZone: center.timeZone, status: center.status,
      canManageShiftTemplates, canEditPlanning, canManageRegistration, canLockAvailability, canReopenAvailability, canPublishPlanning, canReopenPlanning, canManageCenterPolicy,
    });
    for (const term of await cycles.listTermsForCenter(center.id)) {
      terms.push(term);
      termWeeks.push(...await cycles.listTermWeeks(term.id));
    }
  }
  if(visibleCenters.length){
    for(const term of await cycles.listGlobalTerms()){
      terms.push(term);termWeeks.push(...await cycles.listTermWeeks(term.id));
    }
  }
  let canManageGlobalPolicy = false;
  try { await access.authorizeSurface(principal, "BO", {}); await access.authorize(principal, "workforce.policy.manage", {}); canManageGlobalPolicy = true; }
  catch (error) { if (!(error instanceof DomainError && error.httpStatus === 403)) throw error; }
  return { centers: visibleCenters, terms, termWeeks, canManageGlobalPolicy };
}

function exceptionService(env: Env, access: AccessService) {
  const centers = new CenterService(new D1CenterRepository(env.DB));
  return new WorkforceUnscheduledCheckInExceptionService(env.DB, access, activeStaff(env.DB), new CenterTimeContextAdapter(centers), () => new Date(), new WorkforceWeekControlService(env.DB, access, new PolicyResolver(env.DB)));
}

function shiftService(env: Env, access: AccessService) {
  const centers = new CenterService(new D1CenterRepository(env.DB));
  const cycles = new OperatingCycleService(new D1OperatingCycleRepository(env.DB), centers);
  return new WorkforceShiftOperationsService(
    env.DB,
    access,
    cycles,
    new PolicyCenterAvailabilityGate(new PolicyResolver(env.DB)),
    activeStaff(env.DB),
    () => new Date(),
    new WorkforceWeekControlService(env.DB, access, new PolicyResolver(env.DB)),
  );
}

function operationalShiftService(env: Env, access: AccessService) {
  const centers = new CenterService(new D1CenterRepository(env.DB));
  const cycles = new OperatingCycleService(new D1OperatingCycleRepository(env.DB), centers);
  return new WorkforceOperationalShiftPlanningService(env.DB, access, cycles, activeStaff(env.DB), new WorkforceWeekControlService(env.DB, access, new PolicyResolver(env.DB)), new DeliveryOperationalResponsibilitySessionProvider(env.DB));
}

function activeStaff(db: D1Database) {
  const provider = new WorkforceStaffMemberAccessProofProvider(db);
  return {
    getAccessProof: async (id: Parameters<typeof provider.getProof>[0]) => {
      const proof = await provider.getProof(id);
      if (!proof) {
        throw new DomainError({
          code: ErrorCode.WorkforceStaffMemberNotFound,
          message: "StaffMember was not found",
          category: "not_found",
          httpStatus: 404,
        });
      }
      return proof;
    },
  };
}

function objectBody(value: unknown): Record<string, unknown> {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Request body must be an object");
  return value as Record<string, unknown>;
}

function booleanField(value: unknown): boolean { if (typeof value !== "boolean") invalid("Expected a boolean"); return value; }
function integerField(value: unknown): number { if (!Number.isSafeInteger(value) || Number(value) < 1) invalid("Expected a positive integer"); return Number(value); }
function nonNegativeIntegerField(value: unknown): number { if (!Number.isSafeInteger(value) || Number(value) < 0) invalid("Expected a non-negative integer"); return Number(value); }
function optionalStringField(value: unknown): string | null { if (value == null) return null; if (typeof value !== "string") invalid("Optional string must be a string"); return value.trim() || null; }
function operationalRoles(value: unknown): OperationalRolePlan[] {
  if (!Array.isArray(value)) invalid("roles must be an array");
  return value.map((raw) => {
    const item = objectBody(raw);
    if (item.roleType === "FRONT_DESK") return { roleType: "FRONT_DESK" };
    if (item.roleType === "SHIFT_LEADER") return { roleType: "SHIFT_LEADER" };
    if (item.roleType === "TEACHING_ASSISTANT") {
      return { roleType: "TEACHING_ASSISTANT", runningClassId: parseCanonicalId<"running_class">(stringField(item.runningClassId)) };
    }
    if (item.roleType !== "TEACHER") invalid("Invalid operational role");
    if (item.runningClassId !== undefined) {
      if (item.sessionId !== undefined || item.makeLearningOwner === true) invalid("RunningClass Teacher responsibility cannot mutate Session learning ownership");
      return { roleType: "TEACHER", runningClassId: parseCanonicalId<"running_class">(stringField(item.runningClassId)) };
    }
    const makeLearningOwner = item.makeLearningOwner === true;
    return {
      roleType: "TEACHER",
      sessionId: parseCanonicalId<"session">(stringField(item.sessionId)),
      makeLearningOwner,
      ...(item.expectedLearningOwnerVersion === undefined || item.expectedLearningOwnerVersion === null
        ? {}
        : { expectedLearningOwnerVersion: integerField(item.expectedLearningOwnerVersion) }),
      learningOwnerHandoffReason: optionalStringField(item.learningOwnerHandoffReason),
    };
  });
}

function exceptionStatus(value: unknown): "REQUESTED"|"APPROVED"|"DECLINED"|"CANCELLED" { if(value!=="REQUESTED"&&value!=="APPROVED"&&value!=="DECLINED"&&value!=="CANCELLED") invalid("Invalid exception status"); return value; }
function shiftTemplateStatus(value: unknown): "ACTIVE"|"INACTIVE" { if(value!=="ACTIVE"&&value!=="INACTIVE") invalid("Invalid ShiftTemplate status"); return value; }
function shiftCoverageMode(value:unknown):"FULL_SHIFT"|"CLASSROOM_TIME"|"CUSTOM_RANGE"{if(value!=="FULL_SHIFT"&&value!=="CLASSROOM_TIME"&&value!=="CUSTOM_RANGE")invalid("Invalid Shift coverage mode");return value;}
function shiftTimeBasis(value: unknown): "SHIFT_TEMPLATE"|"TEACHING_SESSIONS" {
  if (value === undefined || value === null) return "SHIFT_TEMPLATE";
  if (value !== "SHIFT_TEMPLATE" && value !== "TEACHING_SESSIONS") invalid("Invalid Shift time basis");
  return value;
}

function stringField(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) invalid("Required string is missing");
  return value.trim();
}

async function replayEvidence(request: WorkforcePlanningRequest, body: Record<string, unknown>) {
  const key = request.idempotencyKey;
  if (typeof key !== "string" || !key.trim()) invalid("Idempotency-Key is required");
  const normalizedPath = request.path.replace(/^\/+|\/+$/g, "");
  return {
    idempotencyKeyHash: await sha256(key.trim()),
    requestFingerprint: await sha256(JSON.stringify({ method: request.method.toUpperCase(), path: normalizedPath, body })),
  };
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function invalid(message: string): never {
  throw new DomainError({
    code: ErrorCode.InvalidInput,
    message,
    category: "validation",
    httpStatus: 400,
  });
}

function templateCenter(input: Record<string, unknown>) {
  const scope = input.scopeType === undefined ? "CENTER" : input.scopeType;
  if (scope !== "GLOBAL" && scope !== "CENTER") invalid("Invalid ShiftTemplate scope");
  if (scope === "GLOBAL") {
    if (input.centerId !== null) invalid("GLOBAL template centerId must be null");
    return null;
  }
  if (typeof input.centerId !== "string" || !isCanonicalId(input.centerId)) invalid("CENTER template requires a canonical Center");
  return parseCanonicalId<"center">(input.centerId);
}
