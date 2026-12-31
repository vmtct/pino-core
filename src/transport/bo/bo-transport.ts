import {dispatchMissionLessonRuntime} from "../mission-lesson-runtime";
import {dispatchBoPlsWishEvent} from "./pls-wish-event-transport";
import { dispatchBoPostDraft } from "./piner-post-draft-transport";
import { dispatchBoMyTimeGuest } from "./mytime-guest-transport";
import { dispatchBoWorkshop } from "../ho/mytime-workshop-transport";
import { dispatchPinoriaSelfSetTransport } from "./pinoria-self-set-transport";
import { createRequestContext } from "../../app/request-context";
import { PublicBoViewsService } from "../../modules/bo-shared-views/application/public-view-service";
import { publicViewModulePolicy } from "../../modules/bo-shared-views/domain/public-view-policy";
import { AccessService } from "../../modules/access-control/application/access-service";
import { preflightAccessRuntime } from "../../modules/access-control/application/access-runtime-preflight";
import type { AccessPrincipal, AccessResourceContext, VerifiedAccessIdentity } from "../../modules/access-control/domain/types";
import { StaffPasswordService } from "../../modules/access-control/application/staff-password-service";
import { SupportSessionService } from "../../modules/access-control/application/support-session-service";
import { WorkforceStaffMemberAccessProofProvider } from "../../modules/workforce/application/staff-member-access-proof-provider";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import { dispatchBoAccessAdminControlPlane } from "./access-admin-control-plane";
import { dispatchNativeHoRoleLifecycle } from "./native-ho-role-lifecycle-transport";
import { dispatchHoManualStaffCreate, createHoManualStaffCommand } from "./ho-manual-staff-create-transport";
import { dispatchHoManualStaffReceipt, createHoManualStaffReceiptReader } from "./ho-manual-staff-receipt-transport";
import { dispatchHoManualStaffDirectory, createHoManualStaffDirectoryReader } from "./ho-manual-staff-directory-transport";
import { dispatchAcquisitionTransport } from "./acquisition-transport";
import { dispatchAfterschoolPinIssueTransport } from "./afterschool-pin-issue-transport";
import { dispatchDeliveryBootstrapRead } from "./delivery-bootstrap-read";
import { dispatchLearnerDeliveryControlPlane } from "./learner-delivery-control-plane";
import { dispatchLearningSyllabusTransport } from "./learning-syllabus-transport";
import { dispatchLearningMissionTransport } from "./learning-mission-transport";
import { dispatchBoPathDiaryRead } from "./path-diary-read-transport";
import { dispatchStudentMissionAssignmentTransport } from "./student-mission-assignment-transport";
import { dispatchBoMissionCompletion } from "./student-mission-completion-transport";
import { dispatchStaffOnboardingTransport } from "./staff-onboarding-transport";
import { dispatchStaffCenterRegistrationReadTransport } from "./staff-center-registration-read-transport";
import { dispatchStaffCompensationTransport } from "./staff-compensation-transport";
import { dispatchPianoPracticeTransport } from "./piano-practice-transport";
import { dispatchPinoriaEffectCatalogTransport } from "./pinoria-effect-catalog-transport";
import { dispatchPinoriaTvConfigTransport } from "./pinoria-tv-config-transport";
import { dispatchPinoriaTvDialogueTransport } from "./pinoria-tv-dialogue-transport";
import { dispatchPinoriaTvPolicyTransport } from "./pinoria-tv-policy-transport";
import { dispatchPinoriaWardCatalogTransport } from "./pinoria-ward-catalog-transport";
import { dispatchPinoriaWardSetTransport } from "./pinoria-ward-set-transport";
import { dispatchPinoriaOnboardingTransport } from "./pinoria-onboarding-transport";
import { dispatchPinoriaWardLearnerTransport } from "./pinoria-ward-learner-transport";
import { dispatchPinoriaWorldTransport } from "./pinoria-world-transport";
import { dispatchGardenOperations } from "./pinoria-garden-operations";
import { dispatchAvatarWorldScoped } from "./world-avatar-scoped-transport";
import { dispatchToppiEnrollmentTransport } from "./toppi-enrollment-transport";
import { dispatchWebCmsTransport } from "./web-cms-transport";
import { dispatchBoWorkforceDutyExceptionTransport } from "./workforce-duty-exception-transport";
import { dispatchWorkforceTimekeepingTransport } from "./workforce-timekeeping-transport";
import { dispatchPayrollPeriodTransport } from "./payroll-period-transport";
import { dispatchPayrollSettlementTransport } from "./payroll-settlement-transport";
import { dispatchPayrollPeriodRollupTransport } from "./payroll-period-rollup-transport";
import { dispatchPayrollAdjustmentTransport } from "./payroll-adjustment-transport";
import { dispatchDailyPayrollTransport } from "./daily-payroll-transport";
import {dispatchBoOpeningEvidence} from "./opening-evidence-transport";
import {dispatchBoNews} from "./bo-news-transport";
import { dispatchChecklistConfiguration } from "./checklist-configuration-transport";
import { dispatchBoExtraTimeReview } from "./payroll-extra-time-review-transport";
import { dispatchBoStudentVisitTransport } from "./student-visit-transport";
import { dispatchDisplayPlatformTransport } from "./display-platform-transport";
import { dispatchPap21LegacyImportTransport } from "./pap21-legacy-import-transport";
import { dispatchSubjectAudit } from "./subject-audit-transport";
import { dispatchPinoriaAvatarDirectoryTransport } from "./pinoria-avatar-directory-transport";
import { dispatchPinoriaSelfItemReadTransport } from "./pinoria-self-item-read-transport";
import { dispatchPinoriaSelfItemCommandTransport } from "./pinoria-self-item-command-transport";
import { dispatchPinoriaSelfLoadoutTransport } from "./pinoria-self-loadout-transport";
import { dispatchBoOpenStudioWalkin } from "./open-studio-walkin-transport";
import { dispatchStagingCenterAffiliationFixture } from "./staging-center-affiliation-fixture-transport";
import { dispatchSubscriptionSpecialtyGrantTransport } from "./subscription-specialty-grant-transport";

export interface BoAccessRequest {
  method: string;
  path: string;
  resource?: {
    centerId?: string;
    pathId?: string;
    runningClassId?: string;
  };
  body?: unknown;
  idempotencyKey?: string;
}
export interface BoAccessResponse {
  status: number;
  body: unknown;
  requestId: string;
}

export async function executeBoAccessRequest(env: Env, request: BoAccessRequest, identity: VerifiedAccessIdentity): Promise<BoAccessResponse> {
  return executeBoWithPrincipal(env, request, access => access.resolvePrincipal(identity));
}

export async function executeBoAccessAsPrincipal(env: Env, request: BoAccessRequest, principal: AccessPrincipal): Promise<BoAccessResponse> {
  return executeBoWithPrincipal(env, request, access => access.validatePrincipal(principal));
}

export async function executeBoAccessPasswordSession(env: Env, request: BoAccessRequest, token: string): Promise<BoAccessResponse> {
  return executeBoWithPrincipal(env, request, async () => new StaffPasswordService(env.DB, env.STAFF_PASSWORD_PEPPER ?? "").resolve(token), true);
}

async function executeBoWithPrincipal(
  env: Env, request: BoAccessRequest, resolve: (access: AccessService) => Promise<AccessPrincipal>,
  passwordSession = false,
): Promise<BoAccessResponse> {
  const context = createRequestContext(env.APP_ENV);
  try {
    preflightAccessRuntime(env.DB, context);
    const path = request.path.replace(/^\/+|\/+$/g, "");
    // Enable request-scoped ACL memoization only on paths that do not rely on
    // mid-request post-query revocation re-reads (other transports keep fresh reads).
    const memoizeReads = path === "context"
      || /^running-classes\/[^/]+\/(?:closing-)?checklist(?:\/capabilities)?$/.test(path)
      || path === "ho/checklist"
      || path.startsWith("ho/checklist/");
    const access = new AccessService(env.DB, { memoizeReads });
    const principal = await resolve(access);
    if (path === "context") {
      if (request.resource) await access.authorizeSurface(principal, "BO", boResourceContext(request.resource));
      else await access.authorizeSurfaceEntry(principal, "BO");
      // PAP-1913: a selected Center is not an existence grant, even for Founder.
      // Authorize first so a Manager's forbidden Center remains 403.
      const selectedCenter = request.resource?.centerId ? parseCanonicalId<"center">(request.resource.centerId) : null;
      const resourceCtx = request.resource ? boResourceContext(request.resource) : null;
      const [activeCenter, staffProfile, entitlement, scopedBirthEditAllowed, scopedStudentEditAllowed] = await Promise.all([
        selectedCenter
          ? env.DB.prepare("SELECT 1 AS present FROM centers WHERE id=? AND status='active' LIMIT 1").bind(selectedCenter).first<{ present: number }>()
          : Promise.resolve({ present: 1 }),
        principal.staffMemberId
          ? env.DB.prepare(`SELECT display_label displayName,status,department,role_label roleLabel,employment_type employmentType FROM workforce_staff_members WHERE id=?`)
              .bind(principal.staffMemberId)
              .first<{ displayName: string; status: string; department: string | null; roleLabel: string | null; employmentType: string | null }>()
          : Promise.resolve(null),
        access.getEntitlementProjection(principal, {}, null, undefined,
          env.APP_ENV==="staging" && resourceCtx?.centerId ? resourceCtx : undefined),
        // PAP-1404: only an explicitly requested Center receives a Center-specific Student edit capability.
        // The legacy unscoped permissionKeys projection remains unchanged for other BO consumers.
        resourceCtx?.centerId
          ? access.evaluateAnyFeatureResources(principal, "BO", ["student.birth_profile.edit"], [resourceCtx]).then(r => r[0] === true)
          : Promise.resolve(null),
        resourceCtx?.centerId
          ? Promise.all([
              access.evaluateAnyFeatureResources(principal, "BO", ["student.profile.edit"], [resourceCtx]).then(r => r[0] === true),
              access.hasFounderCenterAuthority(principal, resourceCtx.centerId),
            ]).then(([a, b]) => a || b)
          : Promise.resolve(null),
      ]);
      if (selectedCenter && !activeCenter) throw new DomainError({
        code: ErrorCode.NotFound,
        message: "Selected BO Center does not exist or is inactive",
        category: "not_found",
        httpStatus: 404,
      });
      return {
        status: 200,
        body: {
          data: {
            userId: principal.userId,
            email: principal.email,
            staffMemberId: principal.staffMemberId,
            displayName: staffProfile?.displayName ?? null,
            staffProfile: staffProfile ?? null,
            surface: "BO",
            entitled: true,
            permissionKeys: entitlement.permissionKeys,
            ...(entitlement.boMenu?{boMenu:entitlement.boMenu}:{}),
            ...(scopedBirthEditAllowed === null ? {} : { studentBirthProfileEditAllowed: scopedBirthEditAllowed }),
            ...(scopedStudentEditAllowed === null ? {} : { studentProfileEditAllowed: scopedStudentEditAllowed }),
          },
        },
        requestId: context.requestId,
      };
    }

    // PAP-1337: HO admission is a live Founder-role check, never a static user-ID allowlist grant.
    if (path === "ho/admission" && request.method.toUpperCase() === "GET") {
      await access.authorizeSurfaceEntry(principal, "BO");
      await access.authorizeFounderHo(principal);
      return { status: 200, body: { data: { admitted: true } }, requestId: context.requestId };
    }

    const actorContext={...context,actor:{actorType:"user" as const,actorId:principal.userId,subject:principal.externalSubject,email:principal.email}};
    const checklist = await dispatchChecklistConfiguration(env, actorContext, access, principal, request, "BO", passwordSession);
    if (checklist) return { ...checklist, requestId: context.requestId };
    const news = await dispatchBoNews(env, access, principal, request);
    if (news) return { ...news, requestId: context.requestId };
    const nativeHoRole = await dispatchNativeHoRoleLifecycle(actorContext, access, principal, request, passwordSession);
    if (nativeHoRole) return { ...nativeHoRole, requestId: context.requestId };
    // PAP-2358: record-only admission; optional account policy must be explicitly configured before activation.
    if (path === "ho/workforce/manual-staff/directory" || path.startsWith("ho/workforce/manual-staff/directory/")) {
      const directory = await dispatchHoManualStaffDirectory(actorContext, access, principal, request, passwordSession, createHoManualStaffDirectoryReader(env.DB), env);
      if (directory) return { ...directory, requestId: context.requestId };
    }
    if (path === "ho/workforce/manual-staff/create/receipt") {
      const receipt = await dispatchHoManualStaffReceipt(actorContext, access, principal, request, passwordSession, createHoManualStaffReceiptReader(env.DB), env);
      if (receipt) return { ...receipt, requestId: context.requestId };
    }
    if(path === "ho/workforce/manual-staff/create") {
      const staff = await dispatchHoManualStaffCreate(actorContext, access, principal, request, passwordSession, createHoManualStaffCommand(env.DB), env);
      if(staff) return {...staff,requestId:context.requestId};
    }
    if(path==="access/support-sessions"&&request.method.toUpperCase()==="POST"){
      await access.authorizeSurfaceEntry(principal,"BO");
      const input=request.body&&typeof request.body==="object"&&!Array.isArray(request.body)?request.body as Record<string,unknown>:{};
      const mode=input.mode==="VIEW"||input.mode==="ACT"?input.mode:"";
      const reason=typeof input.reason==="string"?input.reason:"";
      const subjectUserId=typeof input.subjectUserId==="string"?parseCanonicalId<"access_user">(input.subjectUserId):null;
      if(!subjectUserId||!mode)throw new DomainError({code:ErrorCode.InvalidInput,message:"subjectUserId and mode are required",category:"validation",httpStatus:400});
      const support=await new SupportSessionService(env.DB,env.STAFF_PASSWORD_PEPPER??"",new WorkforceStaffMemberAccessProofProvider(env.DB)).issue(actorContext,principal,{subjectUserId,mode,reason});
      return{status:201,body:{data:{
        token:support.token,
        sessionId:support.sessionId,
        mode:support.mode,
        reason:support.reason,
        expiresAt:support.expiresAt,
        actor:{userId:support.actor.userId,email:support.actor.email},
        subject:{userId:support.subject.userId,staffMemberId:support.subject.staffMemberId,email:support.subject.email},
      }},requestId:context.requestId};
    }
    // PAP-924: BO service binding enforces the same module and global manage ACLs as HTTP.
    if (path.startsWith("views/")) {
      const pieces=path.split("/");
      const moduleKey=pieces[1];
      if(!moduleKey || pieces.length>4)throw new DomainError({code:ErrorCode.NotFound,message:"Shared View operation not found",category:"not_found",httpStatus:404});
      const policy=publicViewModulePolicy(moduleKey);
      await access.authorizeSurfaceEntry(principal,"BO");
      await access.authorize(principal,policy.readPermission,{});
      const views=new PublicBoViewsService(env.DB);
      const method=request.method.toUpperCase();
      if(pieces.length===2&&method==="GET")return {status:200,body:{data:await views.list(moduleKey)},requestId:context.requestId};
      await access.authorize(principal,"bo.shared_view.manage",{});
      const actorId=principal.userId;
      const input=request.body;
      if(!input||typeof input!=="object"||Array.isArray(input)||JSON.stringify(input).length>35000)
        throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid shared view body",category:"validation",httpStatus:400});
      const body=input as Record<string,unknown>;
      const exact=(keys:string[])=>{
        if(Object.keys(body).some(k=>!keys.includes(k))||keys.some(k=>!(k in body)))
          throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid shared view fields",category:"validation",httpStatus:400});
      };
      let data:unknown;
      let status=200;
      if(pieces.length===2&&method==="POST") {exact(["name","config"]);data=await views.create(moduleKey,actorId,{name:body.name,config:body.config});status=201;}
      else if(pieces.length===3&&pieces[2]==="reorder"&&method==="PUT") {exact(["positions"]);data=await views.reorder(moduleKey,actorId,body.positions);}
      else if(pieces.length===3&&method==="PATCH") {exact(["config","expectedVersion"]);data=await views.update(moduleKey,pieces[2]!,actorId,{config:body.config,expectedVersion:body.expectedVersion});}
      else if(pieces.length===3&&method==="DELETE") {exact(["expectedVersion"]);await views.remove(moduleKey,pieces[2]!,actorId,body.expectedVersion);data={id:pieces[2],deleted:true};}
      else if(pieces.length===4&&pieces[3]==="rename"&&method==="PATCH") {exact(["name","expectedVersion"]);data=await views.rename(moduleKey,pieces[2]!,actorId,{name:body.name,expectedVersion:body.expectedVersion});}
      else throw new DomainError({code:ErrorCode.NotFound,message:"Shared View operation not found",category:"not_found",httpStatus:404});
      return {status,body:{data},requestId:context.requestId};
    }
    const workshop = await dispatchBoWorkshop(env,actorContext,principal,request);
    if(workshop)return {status:workshop.status,body:workshop.body,requestId:context.requestId};
    const mytimeGuest = await dispatchBoMyTimeGuest(env,actorContext,access,principal,request);
    if (mytimeGuest) return {status:mytimeGuest.status,body:mytimeGuest.body,requestId:context.requestId};
    const postDraft = await dispatchBoPostDraft(env,actorContext,access,principal,request);
    if (postDraft) return {status:postDraft.status,body:postDraft.body,requestId:context.requestId};
    const plsWishEvent=await dispatchBoPlsWishEvent(env,actorContext,access,principal,request);
    if(plsWishEvent)return{status:plsWishEvent.status,body:plsWishEvent.body,requestId:context.requestId};
    const afterschoolPin = await dispatchAfterschoolPinIssueTransport(env,actorContext,access,principal,request);
    if (afterschoolPin) return { status: afterschoolPin.status, body: afterschoolPin.body, requestId: context.requestId };
    const subscriptionSpecialty=await dispatchSubscriptionSpecialtyGrantTransport(env,actorContext,access,principal,request);
    if(subscriptionSpecialty)return{status:subscriptionSpecialty.status,body:subscriptionSpecialty.body,requestId:context.requestId};
    const stagingFixture=await dispatchStagingCenterAffiliationFixture(env,actorContext,access,principal,request);
    if(stagingFixture)return{status:stagingFixture.status,body:stagingFixture.body,requestId:context.requestId};
    const walkin=await dispatchBoOpenStudioWalkin(env,access,principal,request);
    if(walkin)return{status:walkin.status,body:walkin.body,requestId:context.requestId};
    if (passwordSession && context.environment === "staging" && path.startsWith("pinoria/garden/")) {
      const garden = await dispatchGardenOperations(env.DB, actorContext, principal, {...request, path},
        async (user, centerId, action) => {
          const keys = {read:"view", INIT:"initialize", GRANT:"grant", UNLOCK:"unlock", window:"window"} as const;
          const role = await access.authorizeGardenOperation(user, centerId, keys[action]);
          return {role, centerId, actorId:user.userId, surface:"BO" as const};
        }, true);
      if (garden) return {status:garden.status, body:garden.body, requestId:context.requestId};
    }
    // PAP-2153 / PNR-WORLD: exact selected-Center routes use only the real password session and canonical ACL.
    // Production remains unadmitted; compatibility principals cannot fall through to the legacy global route.
    const avatarWorld = await dispatchAvatarWorldScoped(env,actorContext,access,principal,request,
      passwordSession && (context.environment === "staging" || context.environment === "development")
        ? (p,key,scope)=>access.authorize(p,key,scope) : undefined);
    if(avatarWorld)return {status:avatarWorld.status,body:avatarWorld.body,requestId:context.requestId};
    const selfItemCommand=await dispatchPinoriaSelfItemCommandTransport(env,context,access,principal,request);
    if(selfItemCommand)return{status:selfItemCommand.status,body:selfItemCommand.body,requestId:context.requestId};
    const selfSet=await dispatchPinoriaSelfSetTransport(env,context,access,principal,request);
    if(selfSet)return{status:selfSet.status,body:selfSet.body,requestId:context.requestId};
    const selfLoadout=await dispatchPinoriaSelfLoadoutTransport(env,context,access,principal,request);
    if(selfLoadout)return{status:selfLoadout.status,body:selfLoadout.body,requestId:context.requestId};
    const selfItems=await dispatchPinoriaSelfItemReadTransport(env,access,principal,request);
    if(selfItems)return{status:selfItems.status,body:selfItems.body,requestId:context.requestId};
    const avatars=await dispatchPinoriaAvatarDirectoryTransport(env,context,access,principal,request);
    if(avatars)return{status:avatars.status,body:avatars.body,requestId:context.requestId};
    const subjectAudit=await dispatchSubjectAudit(env,access,principal,request);
    if(subjectAudit)return{status:subjectAudit.status,body:subjectAudit.body,requestId:context.requestId};
    const bootstrap=await dispatchDeliveryBootstrapRead(env,access,principal,request);
    if(bootstrap)return{status:bootstrap.status,body:bootstrap.body,requestId:context.requestId};
    const compensation=await dispatchStaffCompensationTransport(env,actorContext,access,principal,request);
    if(compensation)return{status:compensation.status,body:compensation.body,requestId:context.requestId};
    const centerStaffRead=await dispatchStaffCenterRegistrationReadTransport(env,access,principal,request);
    if(centerStaffRead)return{status:centerStaffRead.status,body:centerStaffRead.body,requestId:context.requestId};
    const onboarding=await dispatchStaffOnboardingTransport(env,actorContext,principal,request);
    if(onboarding)return{status:onboarding.status,body:onboarding.body,requestId:context.requestId};
    const acquisition=await dispatchAcquisitionTransport(env,actorContext,access,principal,request);
    if(acquisition)return{status:acquisition.status,body:acquisition.body,requestId:context.requestId};
    const displayPlatform=await dispatchDisplayPlatformTransport(env,actorContext,access,principal,request);
    if(displayPlatform)return{status:displayPlatform.status,body:displayPlatform.body,requestId:context.requestId};
    const accessAdmin=await dispatchBoAccessAdminControlPlane(actorContext,access,principal,request,env.DB);
    if(accessAdmin)return{status:accessAdmin.status,body:accessAdmin.body,requestId:context.requestId};
    const pathDiary=await dispatchBoPathDiaryRead(env,actorContext,access,principal,request);
    if(pathDiary)return{status:pathDiary.status,body:pathDiary.body,requestId:context.requestId};
    const lesson=await dispatchMissionLessonRuntime("BO",env,actorContext,access,principal,request);
    if(lesson)return lesson;
    const mission=await dispatchLearningMissionTransport(env,actorContext,access,principal,request);
    if(mission)return{status:mission.status,body:mission.body,requestId:context.requestId};
    const missionCompletion=await dispatchBoMissionCompletion(env,actorContext,access,principal,request);
    if(missionCompletion)return{status:missionCompletion.status,body:missionCompletion.body,requestId:context.requestId};
    const missionAssignment=await dispatchStudentMissionAssignmentTransport(env,actorContext,access,principal,request);
    if(missionAssignment)return{status:missionAssignment.status,body:missionAssignment.body,requestId:context.requestId};
    const syllabus=await dispatchLearningSyllabusTransport(env,actorContext,access,principal,request);
    if(syllabus)return{status:syllabus.status,body:syllabus.body,requestId:context.requestId};
    const practice=await dispatchPianoPracticeTransport(env,actorContext,access,principal,request);
    if(practice)return{status:practice.status,body:practice.body,requestId:context.requestId};
    const tvConfig=await dispatchPinoriaTvConfigTransport(env,actorContext,access,principal,request);
    if(tvConfig)return{status:tvConfig.status,body:tvConfig.body,requestId:context.requestId};
    const tvDialogue=await dispatchPinoriaTvDialogueTransport(env,actorContext,access,principal,request);
    if(tvDialogue)return{status:tvDialogue.status,body:tvDialogue.body,requestId:context.requestId};
    const tvPolicy=await dispatchPinoriaTvPolicyTransport(env,actorContext,access,principal,request);
    if(tvPolicy)return{status:tvPolicy.status,body:tvPolicy.body,requestId:context.requestId};
    const effectCatalog=await dispatchPinoriaEffectCatalogTransport(access,principal,request);
    if(effectCatalog)return{status:effectCatalog.status,body:effectCatalog.body,requestId:context.requestId};
    const wardCatalog=await dispatchPinoriaWardCatalogTransport(env,actorContext,access,principal,request);
    if(wardCatalog)return{status:wardCatalog.status,body:wardCatalog.body,requestId:context.requestId};
    const webCms=await dispatchWebCmsTransport(env,actorContext,access,principal,request);
    if(webCms)return{status:webCms.status,body:webCms.body,requestId:context.requestId};
    const wardSet=await dispatchPinoriaWardSetTransport(env,actorContext,access,principal,request);
    if(wardSet)return{status:wardSet.status,body:wardSet.body,requestId:context.requestId};
    const pinoriaOnboarding=await dispatchPinoriaOnboardingTransport(env,actorContext,access,principal,request);
    if(pinoriaOnboarding)return{status:pinoriaOnboarding.status,body:pinoriaOnboarding.body,requestId:context.requestId};
    const wardLearner=await dispatchPinoriaWardLearnerTransport(env,actorContext,access,principal,request);
    if(wardLearner)return{status:wardLearner.status,body:wardLearner.body,requestId:context.requestId};
    const pinoriaWorld=await dispatchPinoriaWorldTransport(env,actorContext,access,principal,request);
    if(pinoriaWorld)return{status:pinoriaWorld.status,body:pinoriaWorld.body,requestId:context.requestId};
    const toppi=await dispatchToppiEnrollmentTransport(env,actorContext,access,principal,request);
    if(toppi)return{status:toppi.status,body:toppi.body,requestId:context.requestId};
    const studentVisits=await dispatchBoStudentVisitTransport(env,actorContext,access,principal,request);
    if(studentVisits)return{status:studentVisits.status,body:studentVisits.body,requestId:context.requestId};
    const dutyException=await dispatchBoWorkforceDutyExceptionTransport(env,actorContext,access,principal,request);
    if(dutyException)return{status:dutyException.status,body:dutyException.body,requestId:context.requestId};
    const evidence=await dispatchBoOpeningEvidence(env,access,principal,request);
    if(evidence)return{status:evidence.status,body:evidence.body,requestId:context.requestId};
    const extraTimeReview=await dispatchBoExtraTimeReview(env,actorContext,access,principal,request);
    if(extraTimeReview)return{status:extraTimeReview.status,body:extraTimeReview.body,requestId:context.requestId};
    const dailyPayroll=await dispatchDailyPayrollTransport(env,actorContext,access,principal,request);
    if(dailyPayroll)return{status:dailyPayroll.status,body:dailyPayroll.body,requestId:context.requestId};
    const payrollAdjustment=await dispatchPayrollAdjustmentTransport(env,actorContext,access,principal,request);
    if(payrollAdjustment)return{status:payrollAdjustment.status,body:payrollAdjustment.body,requestId:context.requestId};
    const payrollRollup=await dispatchPayrollPeriodRollupTransport(env,actorContext,access,principal,request);
    if(payrollRollup)return{status:payrollRollup.status,body:payrollRollup.body,requestId:context.requestId};
    const payrollSettlement=await dispatchPayrollSettlementTransport(env,actorContext,access,principal,request);
    if(payrollSettlement)return{status:payrollSettlement.status,body:payrollSettlement.body,requestId:context.requestId};
    const payrollPeriod=await dispatchPayrollPeriodTransport(env,actorContext,access,principal,request);
    if(payrollPeriod)return{status:payrollPeriod.status,body:payrollPeriod.body,requestId:context.requestId};
    const workforceTimekeeping=await dispatchWorkforceTimekeepingTransport(env,actorContext,access,principal,request);
    if(workforceTimekeeping)return{status:workforceTimekeeping.status,body:workforceTimekeeping.body,requestId:context.requestId};
    const pap21LegacyImport=await dispatchPap21LegacyImportTransport(env,actorContext,access,principal,request);
    if(pap21LegacyImport)return{status:pap21LegacyImport.status,body:pap21LegacyImport.body,requestId:context.requestId};
    const result=await dispatchLearnerDeliveryControlPlane(env,actorContext,access,principal,request);
    return{status:result.status,body:result.body,requestId:context.requestId};
  } catch (error) {
    // PAP-1752 / Epic PAP-1384 SCH-PARENTS-GUARDIANS:
    // Canonical ID parse rejects invalid UUIDv7 input with this exact TypeError.
    // Other unexpected TypeErrors remain internal (500); ACL/CAS are unchanged.
    const invalidCanonicalId = error instanceof TypeError
      && error.message === "Canonical IDs must be lowercase UUIDv7 strings";
    const failure = error instanceof DomainError
      ? error
      : invalidCanonicalId
        ? new DomainError({
            code: ErrorCode.InvalidInput,
            message: "Invalid canonical identifier",
            category: "validation",
            httpStatus: 400,
          })
        : new DomainError({
        code: ErrorCode.Internal,
        message: "BO entitlement lookup failed",
        category: "internal",
        httpStatus: 500,
        cause: error,
      });
    return {
      status: failure.httpStatus,
      body: { error: { code: failure.code, message: failure.message, requestId: context.requestId } },
      requestId: context.requestId,
    };
  }
}

function boResourceContext(resource: BoAccessRequest["resource"]): AccessResourceContext {
  if (!resource) return {};
  return {
    ...(resource.centerId === undefined ? {} : { centerId: parseCanonicalId<"center">(resource.centerId) }),
    ...(resource.pathId === undefined ? {} : { pathId: parseCanonicalId<"path_program">(resource.pathId) }),
    ...(resource.runningClassId === undefined
      ? {}
      : { runningClassId: parseCanonicalId<"running_class">(resource.runningClassId) }),
  };
}
