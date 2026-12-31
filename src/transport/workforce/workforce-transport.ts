import { stationOperation, stationWorkspaceAdmission } from "./station-shift-transport";
import { academy } from "./academy";
import { dispatchReceptionSubmit } from "./reception-submit-transport";
import { dispatchReceptionLookup } from "./reception-lookup-transport";
import { StaffCenterAssignmentReader } from "../../modules/access-control/application/staff-center-assignment";
import { BoStudentVisitReadService } from "../../modules/participation/application/bo-student-visit-read-service";
import { createRequestContext } from "../../app/request-context";
import { AccessService } from "../../modules/access-control/application/access-service";
import { preflightAccessRuntime } from "../../modules/access-control/application/access-runtime-preflight";
import type { AccessPrincipal, VerifiedAccessIdentity } from "../../modules/access-control/domain/types";
import { StaffPasswordService } from "../../modules/access-control/application/staff-password-service";
import { assertSupportRequestAllowed, SupportSessionService, supportRequestContext } from "../../modules/access-control/application/support-session-service";
import { CenterService } from "../../modules/center/application/center-service";
import { D1CenterRepository } from "../../modules/center/infrastructure/d1/center-repository";
import { OperatingCycleService } from "../../modules/operating-cycle/application/operating-cycle-service";
import { D1OperatingCycleRepository } from "../../modules/operating-cycle/infrastructure/d1/operating-cycle-repository";
import { PolicyResolver } from "../../modules/policy-center/application/policy-resolver";
import { CenterTimeContextAdapter } from "../../modules/workforce/application/center-time-context-adapter";
import { PolicyCenterAvailabilityGate } from "../../modules/workforce/application/policy-center-adapters";
import { StaffRecordsService } from "../../modules/workforce/application/staff-records-service";
import { R2PrivateStaffDocumentStorage } from "../../modules/workforce/infrastructure/r2/r2-private-staff-document-storage";
import { WorkforceShiftOperationsService } from "../../modules/workforce/application/shift-operations-service";
import { WorkforceEffectiveWorkWindowService } from "../../modules/workforce/application/effective-work-window-service";
import { WorkforceWeekControlService } from "../../modules/workforce/application/workforce-week-control-service";
import { WorkforceStaffMemberAccessProofProvider } from "../../modules/workforce/application/staff-member-access-proof-provider";
import { WorkforcePhotoSoftGateService, type CameraEvidencePhase } from "../../modules/workforce/application/timekeeping-photo-softgate-service";
import { WorkforceTimekeepingService } from "../../modules/workforce/application/timekeeping-service";
import { WorkforceUnscheduledCheckInExceptionService } from "../../modules/workforce/application/unscheduled-checkin-exception-service";
import { scheduleAvatarBootstrap } from "../../modules/pinoria/application/pinoria-avatar-bootstrap";
import { PinoriaStaffTimekeepingPresenceBridge } from "../../modules/pinoria/application/pinoria-staff-timekeeping-presence-bridge";
import { WorkforceInternalTrainingService } from "../../modules/workforce/application/internal-training-service";
import { FounderCenterOperationalReadService } from "../../modules/workforce/application/founder-center-operational-read-service";
import { D1StaffDutyRepository } from "../../modules/workforce/infrastructure/d1/staff-duty-repository";
import { WorkforceStaffDutyGateService } from "../../modules/workforce/application/staff-duty-gate-service";
import { StaffDutyAcknowledgementObligationSource, LearningStaffDutyObligationSource, WorkforceShiftBriefingSource } from "../../modules/workforce/application/staff-duty-source-adapters";
import { WorkforceStaffDutyService } from "../../modules/workforce/application/staff-duty-orchestration-service";
import { StaffDutyLearningProjectionService } from "../../modules/participation/application/staff-duty-learning-projection-service";
import { DeliveryStaffDutyBoardContextProvider } from "../../modules/delivery/application/staff-duty-board-context-provider";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import { dispatchClassOpening } from "./class-opening-transport";
import { dispatchReceptionReady } from "./reception-ready-transport";
import { staffPinService } from "../tos/staff-pin-transport";
import { appendTosActionIntents } from "./tos-action-intent-transport";

type AvatarWaitUntil=(task:Promise<void>)=>void;
export interface WorkforceRequest { method: string; path: string; body?: unknown; idempotencyKey?: string }
export interface WorkforceTransportContext { serverObservedIp?: string; expectedCoreVersionId?: string }
export interface WorkforceResponse { status: number; body: unknown; requestId: string }

export async function executeWorkforceRequest(env:Env,request:WorkforceRequest,identity:VerifiedAccessIdentity,transport:WorkforceTransportContext={},waitUntil?:AvatarWaitUntil):Promise<WorkforceResponse>{
  return executeWorkforceWithPrincipal(env,request,access=>access.resolvePrincipal(identity),transport,undefined,waitUntil);
}

export async function executeWorkforceAsPrincipal(env:Env,request:WorkforceRequest,principal:AccessPrincipal,transport:WorkforceTransportContext={}):Promise<WorkforceResponse>{
  return executeWorkforceWithPrincipal(env,request,access=>access.validatePrincipal(principal),transport);
}

export async function executeWorkforceStaffPinRequest(env:Env,request:WorkforceRequest,token:string,transport:WorkforceTransportContext={}):Promise<WorkforceResponse>{
  return executeWorkforceWithPrincipal(env,request,async()=>staffPinService(env).resolve(token),transport);
}

export async function executeWorkforcePasswordRequest(env:Env,request:WorkforceRequest,token:string,transport:WorkforceTransportContext={},waitUntil?:AvatarWaitUntil):Promise<WorkforceResponse>{
  return executeWorkforceWithPrincipal(env,request,async()=>new StaffPasswordService(env.DB,env.STAFF_PASSWORD_PEPPER??"").resolve(token),transport,undefined,waitUntil);
}

export async function executeWorkforceSupportRequest(env:Env,request:WorkforceRequest,token:string,transport:WorkforceTransportContext={}):Promise<WorkforceResponse>{
  return executeWorkforceWithPrincipal(env,request,null,transport,token);
}

async function executeWorkforceWithPrincipal(env:Env,request:WorkforceRequest,resolve:((access:AccessService)=>Promise<AccessPrincipal>)|null,transport:WorkforceTransportContext,supportToken?:string,waitUntil?:AvatarWaitUntil):Promise<WorkforceResponse>{
  let context = createRequestContext(env.APP_ENV);
  try {
    preflightAccessRuntime(env.DB, context);
    const access = new AccessService(env.DB);
    const support=supportToken?await new SupportSessionService(env.DB,env.STAFF_PASSWORD_PEPPER??"",new WorkforceStaffMemberAccessProofProvider(env.DB)).resolve(supportToken):null;
    const principal=support?await access.validatePrincipal(support.subject):resolve?await resolve(access):null;
    if(!principal)throw new Error("ACCESS_PRINCIPAL_RESOLVER_REQUIRED");
    if(support){
      const photoPath=request.path.replace(/^\/+|\/+$/g,"");
      if(photoPath==="action-intents") throw new DomainError({code:ErrorCode.AccessSupportSessionReadOnly,message:"TOS action observation requires Staff access",category:"forbidden",httpStatus:403});
      if(photoPath==="training/academy") throw new DomainError({code:ErrorCode.AccessSupportSessionReadOnly,message:"Academy requires Staff access",category:"forbidden",httpStatus:403});
      if(photoPath==="reception/intake/lookup" || photoPath==="reception/intake/submit") throw new DomainError({code:ErrorCode.AccessSupportSessionReadOnly,message:"Reception intake unavailable in support sessions",category:"forbidden",httpStatus:403});
      if(photoPath.startsWith("timekeeping/photo/"))
        throw new DomainError({code:ErrorCode.AccessSupportSessionReadOnly,message:"Staff camera evidence is unavailable in support sessions",category:"forbidden",httpStatus:403});
      assertSupportRequestAllowed(support.mode,request.method,request.path,"WORKFORCE");
      context=supportRequestContext(context,support);
    }
    const proof = principal.staffMemberId ? await new WorkforceStaffMemberAccessProofProvider(env.DB).getProof(principal.staffMemberId) : null;
    await access.authorizeSurface(principal, "TOS", principal.staffMemberId ? { targetStaffMemberId: principal.staffMemberId } : {}, proof);
    const body = await dispatch(env, context, access, principal, request, transport, waitUntil);
    return { status: request.method.toUpperCase() === "POST" ? 201 : 200, body, requestId: context.requestId };
  } catch (error) {
    const failure = error instanceof DomainError ? error : new DomainError({ code: ErrorCode.Internal, message: "Workforce operation failed", category: "internal", httpStatus: 500, cause: error });
    return { status: failure.httpStatus, body: { error: { code: failure.code, message: failure.message, details: failure.details, requestId: context.requestId } }, requestId: context.requestId };
  }
}

async function dispatch(env: Env, context: ReturnType<typeof createRequestContext>, access: AccessService, principal: AccessPrincipal, request: WorkforceRequest, transport: WorkforceTransportContext, waitUntil?:AvatarWaitUntil): Promise<unknown> {
  const method = request.method.toUpperCase();
  const path = request.path.replace(/^\/+|\/+$/g, "");
  const input = objectBody(request.body);
  if(path==="action-intents"&&method==="POST"&&env.APP_ENV==="staging")return appendTosActionIntents(env.DB,principal,input,context.requestId);
  const staff = new StaffRecordsService(env.DB, { authorize: access.authorize.bind(access), authorizeSelfProfileMutation: access.authorizeSelfProfileMutation.bind(access), authorizeInternalDirectoryRead: () => Promise.reject(new Error("Directory reads are outside the self-service transport")) }, new R2PrivateStaffDocumentStorage(env.STAFF_DOCUMENTS));
  const shifts = shiftService(env, access);
  const timekeeping = timekeepingService(env, access);
  if(path==="reception/intake/submit") return dispatchReceptionSubmit(env,access,principal,shifts,method,input,context);
  if(path==="reception/intake/lookup") return dispatchReceptionLookup(env,access,principal,shifts,method,input);
  const receptionReady=await dispatchReceptionReady(env,access,principal,shifts,method,path,input);
  if(receptionReady) return receptionReady;
  const classOpening=await dispatchClassOpening(env,access,principal,method,path,input);
  if(classOpening)return classOpening;
  const training = new WorkforceInternalTrainingService(env.DB, access);
  const duty = staffDutyService(env, access);
  const checkInExceptions = unscheduledCheckInService(env, access);

  if (path === "training/academy" && env.APP_ENV === "staging" && principal.externalProvider !== "support") return academy(env.DB,access,principal,method,input,request.idempotencyKey);
  if (path === "training/self" && method === "GET") return { data: await training.listSelf(principal) };
  const trainingLesson = path.match(/^training\/assignments\/([0-9a-f-]{36})\/lessons\/complete$/);
  if (trainingLesson && method === "POST") return { data: await training.completeLesson(context, principal, parseCanonicalId<"workforce_training_assignment">(trainingLesson[1]!), { lessonKey: stringField(input.lessonKey), replay: await trainingReplay(request, input) }) };
  const trainingAssessment = path.match(/^training\/assignments\/([0-9a-f-]{36})\/assessment$/);
  if (trainingAssessment && method === "POST") return { data: await training.submitAssessment(context, principal, parseCanonicalId<"workforce_training_assignment">(trainingAssessment[1]!), { score: boundedIntegerField(input.score, 0, 100), replay: await trainingReplay(request, input) }) };
  if (path === "context" && method === "GET") return contextProjection(env.DB, principal);
  // PAP-1059: Center-wide Founder reads are separate from Staff self APIs.
  // PAP-1059 S2: reuse the vetted BO read projection, but require a protected
  // Founder and an active Center for every invocation. No TOS Staff-self reads.
  if (path === "founder/center-visits" && method === "GET") {
    const founder = (await contextProjection(env.DB, principal)).data;
    const centerId = parseCanonicalId<"center">(stringField(input.centerId));
    if (!founder.founderMode || !founder.centers.some(center => center.id === centerId))
      throw new DomainError({code: ErrorCode.AccessPermissionDenied, message: "Founder Center read is not permitted", category: "forbidden", httpStatus: 403});
    await access.authorize(principal, "student.arrival.manage", {centerId});
    const status = input.status === undefined ? "OPEN" : stringField(input.status);
    if (status !== "OPEN" && status !== "CLOSED" && status !== "ALL") invalid("Invalid Center visit status");
    const offsetText = input.offset === undefined ? "0" : stringField(input.offset);
    if (!/^(0|[1-9][0-9]{0,5})$/.test(offsetText) || Number(offsetText) > 100000) invalid("Invalid Center visit offset");
    const offset = Number(offsetText);
    const visits = await new BoStudentVisitReadService(env.DB).list({
      centerId, ...(status === "ALL" ? {} : {status}), offset, limit: 50,
    });
    return {data: {centerId, ...visits}};
  }
  if (method === "GET" && (
    path === "founder/center-timekeeping" || path === "founder/center-duty" ||
    path === "founder/center-training" || path === "founder/center-station"
  )) {
    const founder = (await contextProjection(env.DB, principal)).data;
    const centerId = parseCanonicalId<"center">(stringField(input.centerId));
    if (!founder.founderMode || !founder.centers.some(center => center.id === centerId))
      throw new DomainError({code: ErrorCode.AccessPermissionDenied, message: "Founder Center read is not permitted", category: "forbidden", httpStatus: 403});
    const ops = new FounderCenterOperationalReadService(env.DB, access);
    if (path === "founder/center-training") return {data: await ops.training(principal, centerId)};
    if (path === "founder/center-station") return {data: await ops.station(principal, centerId)};
    const workDate = stringField(input.workDate);
    if (path === "founder/center-timekeeping") return {data: await ops.timekeeping(principal, centerId, workDate)};
    return {data: await ops.duty(principal, centerId, workDate)};
  }
  if (path === "founder/center-schedule" && method === "GET") {
    const founder = (await contextProjection(env.DB, principal)).data;
    const centerId = parseCanonicalId<"center">(stringField(input.centerId));
    if (!founder.founderMode || !founder.centers.some(center => center.id === centerId))
      throw new DomainError({code: ErrorCode.AccessPermissionDenied, message: "Founder Center read is not permitted", category: "forbidden", httpStatus: 403});
    const all = await shifts.listAssignmentsForCenterPreview(principal, {
      centerId, startDate: stringField(input.startDate), endDate: stringField(input.endDate),
    });
    const page = all.slice(0, 100);
    const projected = await assignmentProjection(env.DB, page);
    const ids = [...new Set(page.map(item => item.staffMemberId))];
    const labels = ids.length
      ? (await env.DB.prepare(`SELECT id,display_label FROM workforce_staff_members WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all<{id:string;display_label:string}>()).results
      : [];
    const byId = new Map(labels.map(item => [item.id, item.display_label]));
    return {data: {centerId, assignments: projected.map(item => ({...item,staffLabel:byId.get(item.staffMemberId) ?? "Nhân sự không còn hoạt động"})), truncated: all.length > page.length}};
  }
  if (path === "profile" && method === "GET") return { data: selfProfileProjection(await staff.getSelfProfile(principal)) };
  if (path === "profile" && method === "PATCH") {
    await staff.updateSelfProfile(context, principal, pickProfile(input));
    return { data: selfProfileProjection(await staff.getSelfProfile(principal)) };
  }
  if (path === "profile/documents" && method === "GET") return { data: await staff.listSelfDocuments(principal) };
  if (path === "profile/documents" && method === "POST") return { data: await staff.uploadSelfDocument(principal, documentUpload(input)) };
  const documentMatch = path.match(/^profile\/documents\/([0-9a-f-]{36})$/);
  if (documentMatch && method === "GET") {
    const delivery = await staff.getSelfDocument(principal, parseCanonicalId<"staff_document">(documentMatch[1]!));
    return { data: { metadata: delivery.metadata, body: await delivery.body.arrayBuffer(), headers: delivery.headers } };
  }
  if (path === "availability/weeks" && method === "GET") {
    const centerId = parseCanonicalId<"center">(stringField(input.centerId));
    return { data: await shifts.listOwnOpenAvailabilityWeeks(principal, centerId) };
  }
  if (path === "schedule" && method === "GET") {
    const assignments = await shifts.listOwnAssignments(principal, {
      centerId: parseCanonicalId<"center">(stringField(input.centerId)), startDate: stringField(input.startDate), endDate: stringField(input.endDate),
      ...(input.termWeekId === undefined ? {} : { termWeekId: parseCanonicalId<"term-week">(stringField(input.termWeekId)) }),
    });
    return { data: await assignmentProjection(env.DB, assignments) };
  }
  if (path === "availability" && method === "GET") {
    return {data: await shifts.getOwnAvailability(principal,parseCanonicalId<"term-week">(stringField(input.termWeekId)),parseCanonicalId<"center">(stringField(input.centerId)))};
  }
  if (path === "availability/draft" && method === "POST") {
    const termWeekId = parseCanonicalId<"term-week">(stringField(input.termWeekId));
    const submission = await shifts.getOrCreateOwnAvailabilityDraft(principal, termWeekId, parseCanonicalId<"center">(stringField(input.centerId)));
    const [templates, window] = await Promise.all([
      shifts.listOwnAvailableShiftTemplates(principal, termWeekId, parseCanonicalId<"center">(stringField(input.centerId))),
      new WorkforceWeekControlService(env.DB, access, new PolicyResolver(env.DB)).availability(submission.centerId, termWeekId),
    ]);
    return { data: { submission, templates, window } };
  }
  if (path === "availability/window" && method === "GET") {
    const termWeekId = parseCanonicalId<"term-week">(stringField(input.termWeekId));
    await shifts.getOwnAvailability(principal, termWeekId, parseCanonicalId<"center">(stringField(input.centerId)));
    const week = await cyclesFor(env).getTermWeekContext(termWeekId);
    if (!week) throw new DomainError({ code: ErrorCode.NotFound, message: "TermWeek was not found", category: "not_found", httpStatus: 404 });
    return { data: await new WorkforceWeekControlService(env.DB, access, new PolicyResolver(env.DB)).availability(parseCanonicalId<"center">(stringField(input.centerId)), termWeekId) };
  }
  if((path==="availability/items"&&method==="PUT")||(path==="availability/submit"&&method==="POST")) {
    const current=await shifts.getOwnAvailability(principal,parseCanonicalId<"term-week">(stringField(input.termWeekId)),parseCanonicalId<"center">(stringField(input.centerId)));
    if(!current||current.id!==stringField(input.submissionId))throw new DomainError({code:ErrorCode.NotFound,message:"Availability submission was not found in this Center and TermWeek",category:"not_found",httpStatus:404});
  }
  if (path === "availability/items" && method === "PUT") return { data: await shifts.replaceOwnAvailabilityItems(principal, parseCanonicalId<"availability_submission">(stringField(input.submissionId)), integerField(input.expectedVersion), availabilityItems(input.items)) };
  if (path === "availability/submit" && method === "POST") return { data: await shifts.submitOwnAvailability(context, principal, parseCanonicalId<"availability_submission">(stringField(input.submissionId)), integerField(input.expectedVersion)) };
  if(path==="duty/station-shift/admission") return stationWorkspaceAdmission(env,context,principal,method,input,request.idempotencyKey);
  if(path==="duty/station-shift" && env.APP_ENV==="staging" && principal.externalProvider!=="support" &&
     (method==="GET" || method==="POST")){
    return stationOperation(env,context,principal,method,input,request.idempotencyKey);
  }
  if(path==="duty/leader-handoff"&&env.APP_ENV==="staging"&&principal.externalProvider!=="support"&&(method==="GET"||method==="POST")){
    if(Object.keys(input).some(k=>!["centerId","workDate","sessionId"].includes(k)&&!(method==="POST"&&k==="note")))invalid("Unexpected handoff field");
    return {data:await duty.leaderHandoff(principal,{centerId:parseCanonicalId<"center">(stringField(input.centerId)),
      workDate:stringField(input.workDate),sessionId:parseCanonicalId<"timekeeping_session">(stringField(input.sessionId))},
      method==="POST"?stringField(input.note):undefined)};
  }
  if (path === "duty/board" && method === "GET") return { data: await duty.getSelfBoard(principal, { centerId: parseCanonicalId<"center">(stringField(input.centerId)), workDate: stringField(input.workDate), ...(input.action === undefined ? {} : { action: dutyAction(input.action) }), ...(input.milestoneRef === undefined ? {} : { milestoneRef: optionalStringField(input.milestoneRef) }) }) };
  if (path === "duty/briefing/acknowledge" && method === "POST") return { data: await duty.acknowledgeSelf(context, principal, { centerId: parseCanonicalId<"center">(stringField(input.centerId)), workDate: stringField(input.workDate), briefingRef: stringField(input.briefingRef), briefingRevision: stringField(input.briefingRevision) }) };
  if (path === "duty/checkout-exceptions" && method === "POST") return { data: await duty.requestCheckoutException(context, principal, { reason: stringField(input.reason) }) };
  if (path === "check-in-exceptions/status" && method === "GET") return { data: await checkInExceptions.getSelfState(principal, parseCanonicalId<"center">(stringField(input.centerId))) };
  if (path === "check-in-exceptions" && method === "POST") return { data: await checkInExceptions.requestSelf(context, principal, { centerId: parseCanonicalId<"center">(stringField(input.centerId)), reason: stringField(input.reason), replay: await trainingReplay(request, input) }) };
  if (path === "timekeeping/photo/upload" && method === "POST") {
    const phase=requirePhotoFields(input,["sessionId","clientUploadKey","mimeType","bytes"]);
    if(!(input.bytes instanceof ArrayBuffer))invalid("Photo body must be binary");
    return {data:await new WorkforcePhotoSoftGateService(env.DB,env.STAFF_DOCUMENTS,access,undefined,phase).uploadSelf(context,principal,{
      sessionId:parseCanonicalId<"timekeeping_session">(stringField(input.sessionId)),clientUploadKey:stringField(input.clientUploadKey),
      mimeType:stringField(input.mimeType),bytes:input.bytes
    })};
  }
  if (path === "timekeeping/photo/missing" && method === "POST") {
    const phase=requirePhotoFields(input,["sessionId","clientEventKey","reason"]);
    return {data:await new WorkforcePhotoSoftGateService(env.DB,env.STAFF_DOCUMENTS,access,undefined,phase).recordMissingSelf(context,principal,{
      sessionId:parseCanonicalId<"timekeeping_session">(stringField(input.sessionId)),clientEventKey:stringField(input.clientEventKey),reason:stringField(input.reason)
    })};
  }
  if (path === "timekeeping/photo/status" && method === "GET") {
    const phase=requirePhotoFields(input,["sessionId"]);
    return {data:await new WorkforcePhotoSoftGateService(env.DB,env.STAFF_DOCUMENTS,access,undefined,phase).evidenceStateSelf(principal,parseCanonicalId<"timekeeping_session">(stringField(input.sessionId)))};
  }
  if(path==="timekeeping/review-requests" && env.APP_ENV==="staging" && principal.externalProvider!=="support" && (method==="GET"||method==="POST")){
    if(Object.keys(input).some(k=>k!=="centerId"&&k!=="sessionId"&&!(method==="POST"&&k==="reason")))invalid("Unexpected review field");
    return {data:await timekeeping.selfTimeReview(principal,parseCanonicalId<"center">(stringField(input.centerId)),
      parseCanonicalId<"timekeeping_session">(stringField(input.sessionId)),method==="POST"?stringField(input.reason):undefined)};
  }
  if (path === "timekeeping/current" && method === "GET") return { data: await timekeeping.getCurrentSelfSession(principal, input.centerId === undefined ? undefined : parseCanonicalId<"center">(stringField(input.centerId))) };
  if (path === "timekeeping/history" && method === "GET") return { data: await timekeeping.listSelfSessions(principal, { centerId: parseCanonicalId<"center">(stringField(input.centerId)), startDate: stringField(input.startDate), endDate: stringField(input.endDate) }) };
  if (path === "timekeeping/check-in" && method === "POST") {
    if (!request.idempotencyKey?.trim()) invalid("Idempotency-Key is required for timekeeping check-in");
    const session=await timekeeping.checkInSelf({ ...context, ...(transport.serverObservedIp ? { serverObservedIp: transport.serverObservedIp } : {}) }, principal, parseCanonicalId<"center">(stringField(input.centerId)), parseCanonicalId<"shift_assignment">(stringField(input.assignmentId)), await optionalTimekeepingReplay(request,input));
    if(!context.actor || context.actor.actorType!=="user" || !context.actor.support){
      scheduleAvatarBootstrap(env.DB,{...context,actor:{actorType:"user",actorId:principal.userId,subject:principal.externalSubject,email:principal.email}},{kind:"STAFF",id:session.staffMemberId},session.centerId,waitUntil);
    }
    return { data:session };
  }
  if (path === "timekeeping/check-out" && method === "POST") {
    if (!request.idempotencyKey?.trim()) invalid("Idempotency-Key is required for timekeeping checkout");
    const expectedSessionId = input.expectedSessionId === undefined ? undefined : parseCanonicalId<"timekeeping_session">(stringField(input.expectedSessionId));
    return { data: await timekeeping.checkOutSelf({ ...context, ...(transport.serverObservedIp ? { serverObservedIp: transport.serverObservedIp } : {}) }, principal, await optionalTimekeepingReplay(request,input), false, expectedSessionId) };
  }
  throw new DomainError({ code: ErrorCode.NotFound, message: "Workforce operation not found", category: "not_found", httpStatus: 404 });
}

function cyclesFor(env: Env) {
  const centers = new CenterService(new D1CenterRepository(env.DB));
  return new OperatingCycleService(new D1OperatingCycleRepository(env.DB), centers);
}

function shiftService(env: Env, access: AccessService) {
  const centers = new CenterService(new D1CenterRepository(env.DB));
  const cycles = new OperatingCycleService(new D1OperatingCycleRepository(env.DB), centers);
  return new WorkforceShiftOperationsService(
    env.DB, access, cycles, new PolicyCenterAvailabilityGate(new PolicyResolver(env.DB)), activeStaff(env.DB), () => new Date(),
    new WorkforceWeekControlService(env.DB, access, new PolicyResolver(env.DB)),
  );
}

function unscheduledCheckInService(env: Env, access: AccessService) {
  const centers = new CenterService(new D1CenterRepository(env.DB));
  return new WorkforceUnscheduledCheckInExceptionService(env.DB, access, activeStaff(env.DB), new CenterTimeContextAdapter(centers), () => new Date(), new WorkforceWeekControlService(env.DB, access, new PolicyResolver(env.DB)));
}

function timekeepingService(env: Env, access: AccessService) {
  const centers = new CenterService(new D1CenterRepository(env.DB));
  return new WorkforceTimekeepingService(
    env.DB,
    access,
    activeStaff(env.DB),
    new CenterTimeContextAdapter(centers),
    () => new Date(),
    new PinoriaStaffTimekeepingPresenceBridge(env.DB),
  );
}

function staffDutyService(env: Env, access: AccessService) {
  const repository = new D1StaffDutyRepository(env.DB);
  const briefings = new WorkforceShiftBriefingSource(env.DB);
  const learning = new LearningStaffDutyObligationSource(new StaffDutyLearningProjectionService(env.DB));
  const acknowledgements = new StaffDutyAcknowledgementObligationSource(briefings, repository);
  const gate = new WorkforceStaffDutyGateService([acknowledgements, learning], ["WORKFORCE", "LEARNING"]);
  const managerApproval = { authorize: () => Promise.reject(new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "Fresh manager approval proof is unavailable on this staff transport", category: "forbidden", httpStatus: 403 })) };
  return new WorkforceStaffDutyService(env.DB, access, briefings, gate, managerApproval, undefined, undefined, new DeliveryStaffDutyBoardContextProvider(env.DB));
}
function activeStaff(db: D1Database) {
  const provider = new WorkforceStaffMemberAccessProofProvider(db);
  return { getAccessProof: async (id: Parameters<typeof provider.getProof>[0]) => {
    const proof = await provider.getProof(id);
    if (!proof) throw new DomainError({ code: ErrorCode.WorkforceStaffMemberNotFound, message: "StaffMember was not found", category: "not_found", httpStatus: 404 });
    return proof;
  } };
}

async function contextProjection(db: D1Database, principal: AccessPrincipal) {
  const at = new Date().toISOString();
  // Founder authority is derived from the canonical, current protected role,
  // not from a cookie, email, client parameter or synthetic StaffMember link.
  const founderAssignment=await db.prepare(`SELECT 1 present
    FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id
    WHERE a.user_id=? AND a.status='active' AND r.status='active'
      AND r.role_key='founder' AND r.role_type='system'
      AND a.scope_type='GLOBAL' AND a.scope_id IS NULL
      AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?)
    LIMIT 1`).bind(principal.userId,at,at).first();
  const founderMode=founderAssignment!==null;
  const centerIds=principal.staffMemberId ? await new StaffCenterAssignmentReader(db).listCenterIds(principal.staffMemberId,at) : [];
  // A GLOBAL TOS grant keeps legacy context discovery across Centers; it does not
  // confer operational Staff-Center eligibility for submissions or assignments.
  const globalContextGrant=await db.prepare(`SELECT 1 FROM access_users u
    JOIN access_role_assignments a ON a.user_id=u.id
    JOIN access_roles r ON r.id=a.role_id
    JOIN access_role_permissions rp ON rp.role_id=r.id
    JOIN access_permissions p ON p.id=rp.permission_id
    WHERE u.id=? AND u.status='active' AND a.scope_type='GLOBAL'
      AND a.status='active' AND r.status='active'
      AND p.permission_key='workforce.availability.submit'
      AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?)
    LIMIT 1`).bind(principal.userId,at,at).first();
  const globalContextVisible=founderMode||globalContextGrant!==null;
  if (!globalContextVisible && !centerIds.length) return {data:{userId:principal.userId,staffMemberId:principal.staffMemberId,email:principal.email,founderMode,centers:[],termWeeks:[]}};
  const centerFilter=globalContextVisible ? "" : ` AND c.id IN (${centerIds.map(()=>"?").join(",")})`;
  const centerArgs=globalContextVisible ? [] : centerIds;
  const centers = await db.prepare(`
    SELECT c.id,c.center_key key,c.display_name displayName,c.time_zone timeZone
    FROM centers c
    WHERE c.status='active'${centerFilter}
    ORDER BY c.display_name,c.id
  `).bind(...centerArgs).all();
  const weeks = await db.prepare(`
    SELECT tw.id,tw.term_id termId,c.id centerId,t.scope_type scopeType,tw.code,tw.ordinal,tw.start_date startDate,tw.end_date endDate
    FROM term_weeks tw
    JOIN terms t ON t.id=tw.term_id
    JOIN centers c ON (t.scope_type='GLOBAL' OR c.id=t.center_id) AND c.status='active'
    WHERE 1=1${centerFilter}
    ORDER BY tw.start_date DESC,tw.ordinal DESC,tw.id
  `).bind(...centerArgs).all();
  return { data: { userId: principal.userId, staffMemberId: principal.staffMemberId, email: principal.email, founderMode, centers: centers.results, termWeeks: weeks.results } };
}

async function assignmentProjection(db: D1Database, assignments: Awaited<ReturnType<WorkforceShiftOperationsService["listOwnAssignments"]>>) {
  const templates = await db.prepare(`SELECT id,code,display_label,start_local_time,end_local_time FROM workforce_shift_templates`).all<{ id:string;code:string;display_label:string;start_local_time:string;end_local_time:string }>();
  const byId = new Map(templates.results.map((row) => [row.id, row]));
  // Only expose the authenticated Staff's already-authorized assignment IDs.
  // Query all roles in two bounded batches; never infer app authority from profile.roleLabel.
  const assignmentIds = assignments.map((row) => row.id);
  const roleMap = await loadOwnAssignmentRoleFacts(db, assignmentIds);
  return Promise.all(assignments.map(async (assignment) => { const template=byId.get(assignment.shiftTemplateId); return { ...assignment, roleAssignments:roleMap.get(assignment.id) ?? [], effectiveWork: await new WorkforceEffectiveWorkWindowService(db).resolve(assignment.id), shift: template ? { code:template.code, displayLabel:template.display_label, startLocalTime:template.start_local_time, endLocalTime:template.end_local_time } : null }; }));
}

export async function loadOwnAssignmentRoleFacts(db: D1Database, assignmentIds: readonly string[]) {
  const roleMap = new Map<string, Array<{ roleType: "FRONT_DESK" | "TEACHER" | "TEACHING_ASSISTANT" | "SHIFT_LEADER"; targetType: "CENTER" | "SESSION" | "RUNNING_CLASS"; targetId: string }>>();
  if (assignmentIds.length) {
    const placeholders = assignmentIds.map(() => "?").join(",");
    const roles = await db.prepare(`SELECT shift_assignment_id assignmentId,role_type roleType,target_type targetType,target_id targetId FROM workforce_shift_role_assignments WHERE status='ACTIVE' AND shift_assignment_id IN (${placeholders})`).bind(...assignmentIds).all<{assignmentId:string;roleType:"FRONT_DESK"|"TEACHER";targetType:"CENTER"|"SESSION";targetId:string}>();
    const leaders = await db.prepare(`SELECT shift_assignment_id assignmentId,center_id targetId FROM workforce_shift_leader_responsibilities WHERE status='ACTIVE' AND shift_assignment_id IN (${placeholders})`).bind(...assignmentIds).all<{assignmentId:string;targetId:string}>();
    const classResponsibilities = await db.prepare(`SELECT shift_assignment_id assignmentId,role_type roleType,running_class_id targetId FROM workforce_running_class_responsibilities WHERE status='ACTIVE' AND shift_assignment_id IN (${placeholders})`).bind(...assignmentIds).all<{assignmentId:string;roleType:"TEACHER"|"TEACHING_ASSISTANT";targetId:string}>();
    for (const role of roles.results) roleMap.set(role.assignmentId,[...(roleMap.get(role.assignmentId) ?? []),{roleType:role.roleType,targetType:role.targetType,targetId:role.targetId}]);
    for (const leader of leaders.results) roleMap.set(leader.assignmentId,[...(roleMap.get(leader.assignmentId) ?? []),{roleType:"SHIFT_LEADER",targetType:"CENTER",targetId:leader.targetId}]);
    for (const role of classResponsibilities.results) roleMap.set(role.assignmentId,[...(roleMap.get(role.assignmentId) ?? []),{roleType:role.roleType,targetType:"RUNNING_CLASS",targetId:role.targetId}]);
  }
  return roleMap;
}

function documentUpload(input: Record<string, unknown>): { body: ArrayBuffer; mimeType: string; side: "front" | "back" | "unspecified"; extension: string } {
  const body = input.body;
  if (!(body instanceof ArrayBuffer) || body.byteLength < 1) invalid("Document body must be a non-empty ArrayBuffer");
  const mimeType = stringField(input.mimeType).toLowerCase();
  if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mimeType)) invalid("Document MIME type is invalid");
  const side = stringField(input.side);
  if (side !== "front" && side !== "back" && side !== "unspecified") invalid("Document side is invalid");
  const extension = stringField(input.extension).toLowerCase();
  if (!/^[a-z0-9]+$/.test(extension)) invalid("Document extension is invalid");
  return { body, mimeType, side, extension };
}
function pickProfile(input: Record<string, unknown>): { email?: string | null; mobile?: string | null; legalAddress?: string | null } {
  const result: { email?: string | null; mobile?: string | null; legalAddress?: string | null } = {};
  for (const key of ["email", "mobile", "legalAddress"] as const) if (input[key] !== undefined) result[key] = optionalStringField(input[key]);
  return result;
}
function selfProfileProjection(profile: Awaited<ReturnType<StaffRecordsService["getSelfProfile"]>>) {
  return {
    id: profile.id,
    displayLabel: profile.displayLabel,
    status: profile.status,
    department: profile.department,
    roleLabel: profile.roleLabel,
    employmentType: profile.employmentType,
    email: profile.email,
    mobile: profile.mobile,
    legalAddress: profile.legalAddress,
  };
}
function availabilityItems(value: unknown): Array<{ workDate: string; shiftTemplateId: ReturnType<typeof parseCanonicalId<"shift_template">> }> {
  if (!Array.isArray(value)) invalid("items must be an array");
  return value.map((item) => { const row = objectBody(item); return { workDate: stringField(row.workDate), shiftTemplateId: parseCanonicalId<"shift_template">(stringField(row.shiftTemplateId)) }; });
}
function requirePhotoFields(input:Record<string,unknown>,fields:readonly string[]):CameraEvidencePhase {
  const actual=Object.keys(input),hasPhase=actual.includes("phase");
  if(actual.length!==fields.length+(hasPhase?1:0)||fields.some(field=>!actual.includes(field))||actual.some(field=>field!=="phase"&&!fields.includes(field)))invalid("Invalid camera evidence request fields");
  if(!hasPhase)return "CHECK_IN";
  if(input.phase!=="CHECK_IN"&&input.phase!=="CHECK_OUT")invalid("Invalid camera evidence phase");
  return input.phase;
}
function objectBody(value: unknown): Record<string, unknown> { if (value === undefined) return {}; if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Request body must be an object"); return value as Record<string, unknown>; }
function stringField(value: unknown): string { if (typeof value !== "string" || !value.trim()) invalid("Required string is missing"); return value.trim(); }
function optionalStringField(value: unknown): string | null { if (value === null) return null; if (typeof value !== "string") invalid("Optional string must be a string or null"); return value.trim() || null; }
function integerField(value: unknown): number { if (!Number.isSafeInteger(value) || Number(value) < 1) invalid("Expected a positive integer"); return Number(value); }
function dutyAction(value: unknown): "CHECK_IN" | "TIMED_MILESTONE" | "CHECK_OUT" { if (value !== "CHECK_IN" && value !== "TIMED_MILESTONE" && value !== "CHECK_OUT") invalid("Duty action is invalid"); return value; }
async function optionalTimekeepingReplay(request:WorkforceRequest,body:Record<string,unknown>){
  if(request.idempotencyKey===undefined)return undefined;
  const key=request.idempotencyKey;
  if(typeof key!=="string"||!key.trim())invalid("Idempotency-Key must be non-empty when provided");
  const path=request.path.replace(/^\/+|\/+$/g,"");
  return {idempotencyKeyHash:await trainingSha256(key.trim()),requestFingerprint:await trainingSha256(JSON.stringify({method:request.method.toUpperCase(),path,body}))};
}
async function trainingReplay(request:WorkforceRequest,body:Record<string,unknown>){
  const key=request.idempotencyKey; if(typeof key!=="string"||!key.trim())invalid("Idempotency-Key is required");
  const path=request.path.replace(/^\/+|\/+$/g,"");
  return {idempotencyKeyHash:await trainingSha256(key.trim()),requestFingerprint:await trainingSha256(JSON.stringify({method:request.method.toUpperCase(),path,body}))};
}
async function trainingSha256(value:string){const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return Array.from(new Uint8Array(digest),(byte)=>byte.toString(16).padStart(2,"0")).join("");}
function boundedIntegerField(value:unknown,min:number,max:number):number{if(!Number.isSafeInteger(value)||Number(value)<min||Number(value)>max)invalid("Expected bounded integer");return Number(value);}
function invalid(message: string): never { throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 }); }