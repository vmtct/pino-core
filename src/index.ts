import { handleRequest } from "./app/create-app";
import { GreenfieldGuardedEntrypoint, greenfieldIngressHeld, greenfieldIngressHoldResponse } from "./app/greenfield-ingress-hold";
export { WebsiteSyntheticIntakeControlPlane } from "./transport/acquisition/synthetic-website-control-plane";
import { executeFounderRequest, type FounderRequest, type FounderResponse } from "./transport/founder/founder-transport";
import { dispatchFounderPathDiaryRead } from "./transport/founder/founder-path-diary-read";
import { dispatchFounderPathDirectoryRead } from "./transport/founder/founder-path-directory-read";
import { dispatchFounderMissionAssignmentRead } from "./transport/founder/founder-mission-assignment-read";
import { dispatchFounderTvConfigRead } from "./transport/founder/founder-tv-config-read";
import { dispatchFounderTvPolicyDirectoryRead } from "./transport/founder/founder-tv-policy-directory-read";
import { dispatchHouseAds } from "./transport/tos/house-ads";
import { dispatchFounderTvLogicalVisibility } from "./transport/founder/founder-tv-logical-visibility";
import { dispatchFounderTvPublishedPolicyRead } from "./transport/founder/founder-tv-published-policy-read";
import { dispatchFounderTvHealthRead } from "./transport/founder/founder-tv-health-read";
import { asPublicAnonymousRequestContext, createRequestContext } from "./app/request-context";
import { StaffRegistrationService, type StaffRegistrationIntakeState, type StaffRegistrationSubmissionInput } from "./app/staff-registration-service";
import { readStaffCenterRegistrationPublicLink, type StaffCenterRegistrationPublicRead } from "./app/staff-registration-center-public-read";
import {executeWorkforceRequest,executeWorkforcePasswordRequest,executeWorkforceSupportRequest, type WorkforceRequest, type WorkforceResponse, type WorkforceTransportContext } from "./transport/workforce/workforce-transport";
import {executeWorkforcePlanningRequest,executeWorkforcePlanningPasswordRequest, type WorkforcePlanningRequest, type WorkforcePlanningResponse } from "./transport/workforce/workforce-planning-transport";
import {executeBoAccessRequest,executeBoAccessPasswordSession, type BoAccessRequest, type BoAccessResponse } from "./transport/bo/bo-transport";
import {executeHoPinoriaItemPasswordSession} from "./transport/ho/ho-pinoria-item-control-plane";
import {executeHoWorldPasswordSession} from "./transport/ho/ho-world-control-plane";
import {executeHoEditorialPasswordSession} from "./transport/ho/ho-editorial-control-plane";
import {executeHoChecklistPasswordSession} from "./transport/ho/ho-checklist-control-plane";
import {executeTosLearningRequest,executeTosLearningPasswordRequest,executeTosLearningSupportRequest,type TosLearningRequest,type TosLearningResponse} from "./transport/tos/tos-transport";
import {PinoriaHouseService} from "./modules/pinoria/application/pinoria-house-service";
import {PinoriaPresenceService} from "./modules/pinoria/application/pinoria-presence-service";
import {PinoriaWishTvRevealService} from "./modules/wish/application/pinoria-wish-tv-reveal-service";
import {PinoriaTvPresentationService} from "./modules/pinoria/application/pinoria-tv-presentation-service";
import {PinoriaTvReplayOutbox} from "./modules/pinoria/application/pinoria-tv-replay-outbox";
import {PinoriaTvSpatialConfigService} from "./modules/pinoria/application/pinoria-tv-spatial-config-service";
import {PinoriaTvSocialDialogueConfigService} from "./modules/pinoria/application/pinoria-tv-social-dialogue-config-service";
import {PinoriaTvProjectionPolicyService} from "./modules/pinoria/application/pinoria-tv-projection-policy-service";
import {PinoriaOnboardingService} from "./modules/pinoria/application/pinoria-onboarding-service";
import {parseCanonicalId} from "./platform/ids/canonical-id";
import { DomainError } from "./platform/errors/domain-error";
import { ErrorCode } from "./platform/errors/error-codes";
import { executeZaloOaOperatorRequest, type ZaloOaOperatorRequest, type ZaloOaOperatorResponse } from "./transport/operations/zalo-oa-operations";
import { executeParentMemberHttpRequest } from "./transport/member/member-http-transport";
import { executeAfterschoolPrivateAuthRequest } from "./transport/member/afterschool-private-auth-transport";
import { executePrivatePortfolioRequest } from "./transport/member/private-portfolio-transport";
import { executeFamilyProgramSummaryRead, type FamilyProgramSummaryReadRequest } from "./transport/integrations/family-program-summary-transport";
import type { FamilyProgramSummaryProjection } from "./modules/family-program-summary/domain/family-program-summary";
import { issueToppiParentHandoff, redeemPinerHandoff, type PinerHandoffIssueRequest, type PinerHandoffRedeemRequest } from "./transport/integrations/piner-handoff-transport";
import type { PinerHandoffIssuance, PinerHandoffRedemption } from "./modules/identity/domain/piner-handoff";
import { StaffPasswordService } from "./modules/access-control/application/staff-password-service";
import { SupportSessionService } from "./modules/access-control/application/support-session-service";
import { StaffPasswordRecoveryService } from "./modules/access-control/application/staff-password-recovery-service";
import { AccessService } from "./modules/access-control/application/access-service";
import type { AccessPrincipal, VerifiedAccessIdentity } from "./modules/access-control/domain/types";
import { ensureFounderLocalPasswordBootstrap, recoverFounderLocalPasswordIfRequested } from "./modules/access-control/application/bootstrap";
import { PinoriaPlsLedgerService } from "./modules/pinoria/application/pinoria-pls-ledger-service";
import { executeCenterNetworkHeartbeat, type CenterNetworkHeartbeatRequest, type CenterNetworkHeartbeatResponse } from "./transport/workforce/center-network-presence-transport";
import { executeWorkforceTrainingRequest, executeWorkforceTrainingPasswordRequest, type WorkforceTrainingRequest, type WorkforceTrainingResponse } from "./transport/workforce/workforce-training-transport";
import { StaffMemberService } from "./modules/workforce/application/staff-member-service";
import { WorkforceStaffMemberAccessProofProvider } from "./modules/workforce/application/staff-member-access-proof-provider";
import { prepareActiveStaffMemberCommitGuard, requireActiveStaffMember } from "./modules/workforce/application/staff-record-creation";
import { AiDataChangeSetService, type AiDataProposalInput } from "./modules/ai-data/application/ai-data-change-set-service";
import { AiDataSnapshotService, type AiDataSnapshotRequest } from "./modules/ai-data/application/ai-data-snapshot-service";
import { readDisplayAvatar } from "./transport/tos/tos-tv-presence-avatar";
import { DisplayPlatformService } from "./modules/display/application/display-platform-service";
import { bindTvRuntimeObservation, mayPersistTvRuntimeSource } from "./modules/display/domain/tv-runtime-observation";

import {runScheduledPostCleanup} from "./modules/piner-post/application/post-attachment-cleanup-scheduled";
import {runScheduledPhotoLifecycle} from "./modules/workforce/application/timekeeping-photo-lifecycle-scheduled";
import {runScheduledMaintenance} from "./app/scheduled-maintenance";
import {runScheduledAvatarReadinessAudit} from "./modules/pinoria/application/pinoria-avatar-readiness-audit";
import {runScheduledStudentHouseGiftRecovery} from "./modules/pinoria/application/pinoria-student-house-gift-scheduled";

export default {
  async scheduled(controller, env): Promise<void> {
    if (greenfieldIngressHeld(env)) return;
    await runScheduledMaintenance(
      () => runScheduledPostCleanup(controller.cron, env),
      () => runScheduledPhotoLifecycle(controller.cron, env),
      () => runScheduledStudentHouseGiftRecovery(controller.cron, env),
      () => runScheduledAvatarReadinessAudit(controller.cron, env,controller.scheduledTime),
    );
  },
  async fetch(request, env): Promise<Response> {
    if (greenfieldIngressHeld(env)) return greenfieldIngressHoldResponse();
    return handleRequest(request, env);
  },
} satisfies ExportedHandler<Env>;

export class FounderControlPlane extends GreenfieldGuardedEntrypoint {
  async execute(request: FounderRequest, identity: VerifiedAccessIdentity): Promise<FounderResponse> {
    const principal = await new AccessService(this.env.DB).resolvePrincipal(identity);
    return this.executeAsFounder(request, principal);
  }

  async executeWithStaffPassword(request: FounderRequest, token: string): Promise<FounderResponse> {
    const principal = await new StaffPasswordService(this.env.DB, this.env.STAFF_PASSWORD_PEPPER ?? "").resolve(token);
    return this.executeAsFounder(request, principal);
  }

  private async executeAsFounder(request: FounderRequest, principal: AccessPrincipal): Promise<FounderResponse> {
    const now = new Date().toISOString();
    const founder = await this.env.DB.prepare(`SELECT 1 present FROM access_role_assignments a
      JOIN access_roles r ON r.id=a.role_id
      WHERE a.user_id=? AND a.status='active' AND r.role_key='founder' AND r.status='active'
      AND a.scope_type='GLOBAL' AND a.scope_id IS NULL
      AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?) LIMIT 1`)
      .bind(principal.userId, now, now).first<{ present: number }>();
    if (!founder) throw new Error("FOUNDER_AUTH_REQUIRED");
    // PAP-1219 / PAP-1371: HO reads enter only after the active GLOBAL Founder gate.
    // Keep HO read errors on the typed FounderResponse contract; never leak a raw
    // service exception or partially disclose private evidence to HO callers.
    try {
      const ads = await dispatchHouseAds(this.env, request, principal, new AccessService(this.env.DB), {surface:"HO"});
      if (ads) return ads;
      const publishedPolicy = await dispatchFounderTvPublishedPolicyRead(this.env, request, principal, new AccessService(this.env.DB));
      if (publishedPolicy) return publishedPolicy;
      const logicalVisibility = await dispatchFounderTvLogicalVisibility(this.env, request, principal, new AccessService(this.env.DB));
      if (logicalVisibility) return logicalVisibility;
      const policyDirectory = await dispatchFounderTvPolicyDirectoryRead(this.env, request, principal, new AccessService(this.env.DB));
      if (policyDirectory) return policyDirectory;
      const tvConfig = await dispatchFounderTvConfigRead(this.env, request, principal, new AccessService(this.env.DB));
      if (tvConfig) return tvConfig;
      const tvHealth = await dispatchFounderTvHealthRead(this.env, request, principal, new AccessService(this.env.DB));
      if (tvHealth) return tvHealth;
      const diary = await dispatchFounderPathDiaryRead(this.env, request, principal, new AccessService(this.env.DB));
      if (diary) return diary;
      const assignment = await dispatchFounderMissionAssignmentRead(this.env, request, principal, new AccessService(this.env.DB));
      if (assignment) return assignment;
      const paths = await dispatchFounderPathDirectoryRead(this.env, request, principal, new AccessService(this.env.DB));
      if (paths) return paths;
    } catch (error) {
      const failure = error instanceof DomainError ? error : new DomainError({
        code: ErrorCode.Internal, message: "An unexpected error occurred",
        category: "internal", httpStatus: 500, cause: error,
      });
      const { requestId } = createRequestContext(this.env.APP_ENV);
      return {
        status: failure.httpStatus,
        body: { error: { code: failure.code, message: failure.message, details: failure.details, requestId } },
        requestId,
      };
    }
    return executeFounderRequest(this.env, request, { actorType: "founder", subject: principal.userId, email: principal.email });
  }
}

export class AiDataProposalControlPlane extends GreenfieldGuardedEntrypoint {
  async snapshot(input: AiDataSnapshotRequest) {
    return new AiDataSnapshotService(this.env.DB).capture(input);
  }

  async submit(input: AiDataProposalInput) {
    return new AiDataChangeSetService(this.env.DB).submitFromGpt(input);
  }
}

export class WorkforceNetworkPresenceControlPlane extends GreenfieldGuardedEntrypoint {
  async heartbeat(request: CenterNetworkHeartbeatRequest): Promise<CenterNetworkHeartbeatResponse> { return executeCenterNetworkHeartbeat(this.env, request); }
}

/** PAP-1887 / Epic PAP-1832: private service-binding-only BFF PIN boundary.
 * Not dispatched by the default public Worker fetch or Core HTTP router. */
export class AfterschoolPinBffControlPlane extends GreenfieldGuardedEntrypoint {
  async executePrivate(request: Request, capability: string): Promise<Response> {
    return executeAfterschoolPrivateAuthRequest(this.env, request, capability);
  }
}

export class PrivatePortfolioReaderControlPlane extends GreenfieldGuardedEntrypoint {
  execute(request: Request, capability: string): Promise<Response> {
    return executePrivatePortfolioRequest(this.env, request, capability);
  }
}

export class PublicOpenStudioControlPlane extends GreenfieldGuardedEntrypoint {
  override async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (!((request.method === "GET" && path === "/v1/open-studio/listings") || (request.method === "POST" && path === "/v1/open-studio/public-acquisitions"))) {
      return new Response("Not found", { status: 404 });
    }
    const metadata = (this.env as Env & { CF_VERSION_METADATA?: WorkerVersionMetadata }).CF_VERSION_METADATA;
    if (this.env.APP_ENV === "production" && !metadata?.id) return new Response("Core version metadata unavailable", { status: 503 });
    const response = await handleRequest(request, this.env);
    const headers = new Headers(response.headers);
    if (metadata?.id) headers.set("X-PINO-Core-Version", metadata.id);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
}

export class PublicWebCmsControlPlane extends GreenfieldGuardedEntrypoint {
  override async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (request.method !== "GET" || !/^\/v1\/web-cms\/bundles\/(PINOHOUSE|TOPPI|AFTERWORK)$/.test(path)) {
      return new Response("Not found", { status: 404 });
    }
    const metadata = (this.env as Env & { CF_VERSION_METADATA?: WorkerVersionMetadata }).CF_VERSION_METADATA;
    if (this.env.APP_ENV === "production" && !metadata?.id) return new Response("Core version metadata unavailable", { status: 503 });
    const response = await handleRequest(request, this.env);
    const headers = new Headers(response.headers);
    if (metadata?.id) headers.set("X-PINO-Core-Version", metadata.id);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
}


function assertExpectedCoreVersion(env: Env, transport: WorkforceTransportContext = {}): void {
  const expected = transport.expectedCoreVersionId?.trim();
  if (!expected) return;
  if (env.APP_ENV !== "staging") throw new Error("CORE_VERSION_GUARD_STAGING_ONLY");
  const metadata = (env as Env & { CF_VERSION_METADATA?: WorkerVersionMetadata }).CF_VERSION_METADATA;
  if (!metadata?.id || metadata.id !== expected) throw new Error("CORE_STAGING_VERSION_MISMATCH");
}

export class WorkforceControlPlane extends GreenfieldGuardedEntrypoint {
  async execute(request: WorkforceRequest, identity: VerifiedAccessIdentity, transport: WorkforceTransportContext = {}): Promise<WorkforceResponse> { assertExpectedCoreVersion(this.env, transport); return executeWorkforceRequest(this.env, request, identity, transport,task=>this.ctx.waitUntil(task)); }
  async executeWithStaffPassword(request:WorkforceRequest,token:string,transport:WorkforceTransportContext={}):Promise<WorkforceResponse>{assertExpectedCoreVersion(this.env,transport);return executeWorkforcePasswordRequest(this.env,request,token,transport,task=>this.ctx.waitUntil(task));}
  async executeWithSupportSession(request:WorkforceRequest,token:string,transport:WorkforceTransportContext={}):Promise<WorkforceResponse>{assertExpectedCoreVersion(this.env,transport);return executeWorkforceSupportRequest(this.env,request,token,transport);}
  async executePlanning(request: WorkforcePlanningRequest, identity: VerifiedAccessIdentity, transport: WorkforceTransportContext = {}): Promise<WorkforcePlanningResponse> {
    assertExpectedCoreVersion(this.env, transport);
    return executeWorkforcePlanningRequest(this.env, request, identity);
  }
  async executePlanningWithStaffPassword(request: WorkforcePlanningRequest, token: string, transport: WorkforceTransportContext = {}): Promise<WorkforcePlanningResponse> {
    assertExpectedCoreVersion(this.env, transport);
    return executeWorkforcePlanningPasswordRequest(this.env, request, token);
  }
  async executeTraining(request: WorkforceTrainingRequest, identity: VerifiedAccessIdentity): Promise<WorkforceTrainingResponse> {
    return executeWorkforceTrainingRequest(this.env, request, identity);
  }
  async executeTrainingWithStaffPassword(request: WorkforceTrainingRequest, token: string): Promise<WorkforceTrainingResponse> {
    return executeWorkforceTrainingPasswordRequest(this.env, request, token);
  }
}

export class StaffRegistrationControlPlane extends GreenfieldGuardedEntrypoint {
  async listCenters(): Promise<Array<{id:string;displayName:string}>> {
    return new StaffRegistrationService(this.env.DB).listPublicRegistrationCenters();
  }

  async status(): Promise<StaffRegistrationIntakeState> {
    return new StaffRegistrationService(this.env.DB, this.env.STAFF_PASSWORD_PEPPER).intakeState();
  }

  /**
   * PAP-1406 / PAP-220: new Center-bound public link preflight, read-only.
   * Never silently fall back to the legacy GLOBAL status/submit methods.
   */
  async resolveCenterLink(bearer: string): Promise<StaffCenterRegistrationPublicRead> {
    return readStaffCenterRegistrationPublicLink(this.env.DB, bearer);
  }

  async submit(input: StaffRegistrationSubmissionInput): Promise<{ status: "PENDING" }> {
    const context = asPublicAnonymousRequestContext(createRequestContext(this.env.APP_ENV));
    const env = this.env as Env & { STAFF_REGISTRATION_PII_KEY?: string };
    return new StaffRegistrationService(this.env.DB, this.env.STAFF_PASSWORD_PEPPER, env.STAFF_REGISTRATION_PII_KEY, this.env.STAFF_DOCUMENTS).submitPublic(context, input);
  }
}

export class BoAccessControlPlane extends GreenfieldGuardedEntrypoint {
  async execute(request: BoAccessRequest, identity: VerifiedAccessIdentity): Promise<BoAccessResponse> {
    return executeBoAccessRequest(this.env, request, identity);
  }
  async executeWithStaffPassword(request: BoAccessRequest, token: string): Promise<BoAccessResponse> {
    return executeBoAccessPasswordSession(this.env, request, token);
  }
}

/** Private HO Item service binding, inaccessible via Core HTTP or BO RPC. */
export class HoPinoriaItemControlPlane extends GreenfieldGuardedEntrypoint{
  async executeWithStaffPassword(request:BoAccessRequest,token:string):Promise<BoAccessResponse>{
    return executeHoPinoriaItemPasswordSession(this.env,request,token);
  }
}

/** PAP-2097 World Definition private HO binding, never public HTTP. */
export class HoWorldControlPlane extends GreenfieldGuardedEntrypoint{
  async executeWithStaffPassword(request:BoAccessRequest,token:string):Promise<BoAccessResponse>{
    return executeHoWorldPasswordSession(this.env,request,token);
  }
}

/** PAP-2404: private HO Editorial service binding; never public HTTP or generic BO RPC. */
export class HoEditorialControlPlane extends GreenfieldGuardedEntrypoint{
  async executeWithStaffPassword(request:BoAccessRequest,token:string):Promise<BoAccessResponse>{
    return executeHoEditorialPasswordSession(this.env,request,token);
  }
}

/** PAP-2439: dedicated private HO Checklist service binding; never public HTTP or generic BO RPC. */
export class HoChecklistControlPlane extends GreenfieldGuardedEntrypoint{
  async executeWithStaffPassword(request:BoAccessRequest,token:string):Promise<BoAccessResponse>{
    return executeHoChecklistPasswordSession(this.env,request,token);
  }
}

export class TosLearningControlPlane extends GreenfieldGuardedEntrypoint{
  async execute(request:TosLearningRequest,identity:VerifiedAccessIdentity):Promise<TosLearningResponse>{return executeTosLearningRequest(this.env,request,identity,task=>this.ctx.waitUntil(task));}
  async executeWithStaffPassword(request:TosLearningRequest,token:string):Promise<TosLearningResponse>{return executeTosLearningPasswordRequest(this.env,request,token,task=>this.ctx.waitUntil(task));}
  async executeWithSupportSession(request:TosLearningRequest,token:string):Promise<TosLearningResponse>{return executeTosLearningSupportRequest(this.env,request,token);}
}

// PAP-2831: private, Staging-only Core IAP application admission.
export { IapApplicationControlPlane } from "./transport/integrations/iap-admission-rpc";

export class StaffPasswordControlPlane extends GreenfieldGuardedEntrypoint{
  async establishFromCloudflare(identity:VerifiedAccessIdentity,input:{password:string}){
    const context=createRequestContext(this.env.APP_ENV);
    const principal=await new AccessService(this.env.DB).resolvePrincipal(identity);
    if (!principal.staffMemberId) throw new DomainError({ code: ErrorCode.AccessSurfaceDenied, message: "Only an active Staff identity can establish a transition password", category: "forbidden", httpStatus: 403 });
    const staffProof=await new StaffMemberService(this.env.DB).getAccessProof(principal.staffMemberId);
    return new StaffPasswordService(this.env.DB,this.env.STAFF_PASSWORD_PEPPER??"").establishFromExternalIdentity(context,principal,input.password,staffProof);
  }
  async login(input:{email:string;password:string}){
    const context=createRequestContext(this.env.APP_ENV);
    const config=this.env as Env & {PINO_BOOTSTRAP_FOUNDER_EMAIL?:string;PINO_BOOTSTRAP_FOUNDER_PASSWORD?:string;PINO_FOUNDER_RECOVERY_PASSWORD?:string;PINO_FOUNDER_RECOVERY_REF?:string};
    const bootstrap=await ensureFounderLocalPasswordBootstrap(this.env.DB,context,config.PINO_BOOTSTRAP_FOUNDER_EMAIL,config.PINO_BOOTSTRAP_FOUNDER_PASSWORD,this.env.STAFF_PASSWORD_PEPPER);
    const loginInput={loginIdentifier:input.email,password:input.password};
    await recoverFounderLocalPasswordIfRequested(this.env.DB,context,loginInput,config.PINO_FOUNDER_RECOVERY_PASSWORD,config.PINO_FOUNDER_RECOVERY_REF,this.env.STAFF_PASSWORD_PEPPER);
    const result=await new StaffPasswordService(this.env.DB,this.env.STAFF_PASSWORD_PEPPER??"").login(context,loginInput);
    return {token:result.token,expiresAt:result.expiresAt,userId:result.principal.userId,staffMemberId:result.principal.staffMemberId,email:result.principal.email,passwordChangeRequired:result.passwordChangeRequired,founderBootstrapCreated:bootstrap.created,founderPasswordCredentialCreated:bootstrap.passwordCredentialCreated};
  }
  async status(token:string){const status=await new StaffPasswordService(this.env.DB,this.env.STAFF_PASSWORD_PEPPER??"").status(token);return {userId:status.principal.userId,staffMemberId:status.principal.staffMemberId,email:status.principal.email,passwordChangeRequired:status.passwordChangeRequired};}
  async changePassword(token:string,input:{password:string}){const result=await new StaffPasswordService(this.env.DB,this.env.STAFF_PASSWORD_PEPPER??"").changePassword(createRequestContext(this.env.APP_ENV),token,input.password);return {token:result.token,expiresAt:result.expiresAt,userId:result.principal.userId,staffMemberId:result.principal.staffMemberId,email:result.principal.email,passwordChangeRequired:false};}

  private recovery(){return new StaffPasswordRecoveryService(this.env.DB,this.env.STAFF_PASSWORD_PEPPER??"",{
    assertActive:(staffMemberId,email)=>requireActiveStaffMember(this.env.DB,staffMemberId,email),
    prepareCommitGuard:(staffMemberId,email)=>prepareActiveStaffMemberCommitGuard(this.env.DB,staffMemberId,email),
  });}
  async requestPasswordReset(input:{email:string}){return this.recovery().request(createRequestContext(this.env.APP_ENV),input.email);}
  async cancelPasswordReset(input:{token:string}){return this.recovery().cancelDelivery(createRequestContext(this.env.APP_ENV),input.token);}
  async resetPassword(input:{token:string;password:string}){return this.recovery().reset(createRequestContext(this.env.APP_ENV),input.token,input.password);}

  async supportStatus(token:string){
    const support=await new SupportSessionService(this.env.DB,this.env.STAFF_PASSWORD_PEPPER??"",new WorkforceStaffMemberAccessProofProvider(this.env.DB)).resolve(token);
    return {
      sessionId:support.sessionId,mode:support.mode,reason:support.reason,expiresAt:support.expiresAt,
      actorUserId:support.actor.userId,actorEmail:support.actor.email,
      subjectUserId:support.subject.userId,subjectStaffMemberId:support.subject.staffMemberId,subjectEmail:support.subject.email,
    };
  }
  async supportLogout(token:string){
    return new SupportSessionService(this.env.DB,this.env.STAFF_PASSWORD_PEPPER??"",new WorkforceStaffMemberAccessProofProvider(this.env.DB)).revoke(createRequestContext(this.env.APP_ENV),token);
  }
  async logout(token:string){await new StaffPasswordService(this.env.DB,this.env.STAFF_PASSWORD_PEPPER??"").revoke(token);return {revoked:true};}
}

/** A scoped TV status read. Reuses the session/device authorization of every runtime action. */
export async function readTvRuntimePresentationStatus(db:D1Database,token:string,displayId:string){
  const ctx=await new DisplayPlatformService(db).runtimeContext(token,displayId);
  if(ctx.display.runtimeType!=="PINORIA_HOUSE"||ctx.display.scopeType!=="CENTER"||!ctx.display.scopeId){
    throw new DomainError({code:ErrorCode.InvalidInput,message:"TV runtime is not a Center Pinoria House",category:"validation",httpStatus:400});
  }
  const centerId=parseCanonicalId<"center">(ctx.display.scopeId);
  const activePresentationId=await new PinoriaTvPresentationService(db).activePresentationId(centerId);
  return{data:{activePresentationId}};
}
export class DisplayRuntimeControlPlane extends GreenfieldGuardedEntrypoint{
  async context(token:string,displayId:string){return this.guard(async()=>({data:await new DisplayPlatformService(this.env.DB).runtimeContext(token,displayId)}));}
  /** PAP-659 authenticated session-bound diagnostic intake; never claim playback ACK. */
  async validateRuntimeObservation(token:string,displayId:string,report:unknown){return this.guard(async()=>{
    const ctx=await new DisplayPlatformService(this.env.DB).runtimeContext(token,displayId);
    const valid=bindTvRuntimeObservation(report,{sessionId:ctx.sessionId,displayId,deviceId:ctx.deviceId});
    if(!valid) throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid TV runtime observation",category:"validation",httpStatus:400});
    const centerId=this.pinoriaCenter(ctx);
    // A client cannot claim fallback if Core has a published Center/default config.
    if(!await mayPersistTvRuntimeSource(valid,()=>new PinoriaTvSpatialConfigService(this.env.DB).active(centerId)))
      throw new DomainError({code:ErrorCode.InvalidInput,message:"Fallback observation conflicts with published spatial config",category:"validation",httpStatus:400});
    const receivedAt=new Date().toISOString();
    await this.env.DB.prepare(`
      INSERT INTO pinoria_tv_runtime_observations
        (session_id,center_id,display_id,device_id,build_digest,config_source,applied_config_revision,asset_status,received_at)
      VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(session_id) DO UPDATE SET
        build_digest=excluded.build_digest,
        config_source=excluded.config_source,
        applied_config_revision=excluded.applied_config_revision,
        asset_status=excluded.asset_status,
        received_at=excluded.received_at
    `).bind(ctx.sessionId,centerId,displayId,ctx.deviceId,valid.buildDigest,valid.version===2?"FALLBACK":"PUBLISHED",valid.appliedConfigRevision,valid.assetStatus,receivedAt).run();
    return {data:{valid:true,persisted:true,receivedAt,rendererAcknowledged:false}};
  });}  async projectionPolicy(token:string,displayId:string){return this.guard(async()=>{
    const ctx=await new DisplayPlatformService(this.env.DB).runtimeContext(token,displayId);
    return {data:await new PinoriaTvProjectionPolicyService(this.env.DB).active(this.pinoriaCenter(ctx))};
  });}
  async spatialConfig(token:string,displayId:string){return this.guard(async()=>{
    const ctx=await new DisplayPlatformService(this.env.DB).runtimeContext(token,displayId);
    return {data:await new PinoriaTvSpatialConfigService(this.env.DB).active(this.pinoriaCenter(ctx))};
  });}
  async socialDialogueConfig(token:string,displayId:string){return this.guard(async()=>{
    const ctx=await new DisplayPlatformService(this.env.DB).runtimeContext(token,displayId);
    return {data:await new PinoriaTvSocialDialogueConfigService(this.env.DB).active(this.pinoriaCenter(ctx))};
  });}
  async avatarFrame(token:string,displayId:string,sessionId:string,query:unknown,media:boolean){
    return this.guard(()=>readDisplayAvatar(this.env,query,media,async()=>{
      const ctx=await new DisplayPlatformService(this.env.DB).runtimeContext(token,displayId,false);
      if(!sessionId||ctx.sessionId!==sessionId||ctx.display.id!==displayId){
        throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"TV session mismatch",category:"forbidden",httpStatus:403});
      }
      return this.pinoriaCenter(ctx);
    }));
  }
  async snapshot(token:string,displayId:string){return this.guard(async()=>{
    const ctx=await new DisplayPlatformService(this.env.DB).runtimeContext(token,displayId);
    const centerId=this.pinoriaCenter(ctx);
    const [presence,house]=await Promise.all([
      new PinoriaPresenceService(this.env.DB).snapshot(centerId),
      new PinoriaHouseService(this.env.DB).snapshot(centerId),
    ]);
    return{data:{presence,house}};
  });}
  async events(token:string,displayId:string,after:number,limit?:number){return this.guard(async()=>{
    const ctx=await new DisplayPlatformService(this.env.DB).runtimeContext(token,displayId);
    return{data:await new PinoriaPresenceService(this.env.DB).events(this.pinoriaCenter(ctx),after,limit)};
  });}
  async onboardingPreview(token:string,displayId:string){return this.guard(async()=>{
    const ctx=await new DisplayPlatformService(this.env.DB).runtimeContext(token,displayId);
    return{data:await new PinoriaOnboardingService(this.env.DB).preview(this.pinoriaCenter(ctx))};
  });}
  async claimPresentation(token:string,displayId:string){return this.guard(async()=>{
    const ctx=await new DisplayPlatformService(this.env.DB).runtimeContext(token,displayId);
    return{data:await new PinoriaTvPresentationService(this.env.DB).claim(this.pinoriaCenter(ctx))};
  });}
  /** Session-scoped read: never claims, completes or exposes projections/queue. */
  async presentationStatus(token:string,displayId:string){return this.guard(
    ()=>readTvRuntimePresentationStatus(this.env.DB,token,displayId),
  );}
  /** Session-authenticated replay command read: metadata only, never mutates the queue. */
  async pendingReplay(token:string,displayId:string){return this.guard(async()=>{
    const ctx=await new DisplayPlatformService(this.env.DB).runtimeContext(token,displayId);
    const centerId=this.pinoriaCenter(ctx);
    const pending=await new PinoriaTvReplayOutbox(this.env.DB).pendingForRuntime(centerId,displayId,ctx.sessionId);
    return{data:{pending}};
  });}
  /** Replay projection read for the exact authenticated TV session and pending command.
   * Never claims, republishes, completes or mutates the domain event.
   */
  async replayProjection(token:string,displayId:string,commandId:string){return this.guard(async()=>{
    const ctx=await new DisplayPlatformService(this.env.DB).runtimeContext(token,displayId);
    const centerId=this.pinoriaCenter(ctx);
    const command=await new PinoriaTvReplayOutbox(this.env.DB).pendingForRuntime(centerId,displayId,ctx.sessionId);
    if(!command||command.id!==commandId){
      throw new DomainError({code:ErrorCode.Conflict,message:"No replay instruction for this runtime session",category:"conflict",httpStatus:409});
    }
    const projection=await new PinoriaTvPresentationService(this.env.DB).snapshotForReplay(centerId,command.presentationId);
    return{data:{commandId:command.id,revision:command.revision,presentation:projection}};
  });}
  /** Authenticated TV replay ACK. Only the matching active runtime may resolve its pending command. */
  async acknowledgeReplay(token:string,displayId:string,commandId:string,revision:number){return this.guard(async()=>{
    const ctx=await new DisplayPlatformService(this.env.DB).runtimeContext(token,displayId);
    const centerId=this.pinoriaCenter(ctx);
    const acknowledged=await new PinoriaTvReplayOutbox(this.env.DB).acknowledgeForRuntime(
      centerId,displayId,ctx.sessionId,commandId,revision,
    );
    if(!acknowledged){
      throw new DomainError({code:ErrorCode.Conflict,message:"Replay command was not pending for this runtime session",category:"conflict",httpStatus:409});
    }
    return{data:{acknowledged:true,commandId,revision}};
  });}
  async completePresentation(token:string,displayId:string,presentationId:string){return this.guard(async()=>{
    const ctx=await new DisplayPlatformService(this.env.DB).runtimeContext(token,displayId);
    return{data:await new PinoriaTvPresentationService(this.env.DB).complete(this.pinoriaCenter(ctx),presentationId)};
  });}
  private pinoriaCenter(ctx:Awaited<ReturnType<DisplayPlatformService["runtimeContext"]>>){
    if(ctx.display.runtimeType!=="PINORIA_HOUSE"||ctx.display.scopeType!=="CENTER"||!ctx.display.scopeId){
      throw new DomainError({code:ErrorCode.InvalidInput,message:"TV runtime is not a Center Pinoria House",category:"validation",httpStatus:400});
    }
    return parseCanonicalId<"center">(ctx.display.scopeId);
  }
  private async guard(fn:()=>Promise<unknown>){
    const context=createRequestContext(this.env.APP_ENV);
    try{return{status:200,body:await fn(),requestId:context.requestId};}
    catch(error){
      const failure=error instanceof DomainError?error:new DomainError({code:ErrorCode.Internal,message:"TV runtime operation failed",category:"internal",httpStatus:500,cause:error});
      return{status:failure.httpStatus,body:{error:{code:failure.code,message:failure.message,requestId:context.requestId}},requestId:context.requestId};
    }
  }
}

export class PinoriaTvControlPlane extends GreenfieldGuardedEntrypoint{
  async snapshot(centerId:string){return new PinoriaHouseService(this.env.DB).snapshot(parseCanonicalId<"center">(centerId));}
  async events(centerId:string,after:number,limit?:number){return new PinoriaHouseService(this.env.DB).events(parseCanonicalId<"center">(centerId),after,limit);}
  async presenceSnapshot(centerId:string){return new PinoriaPresenceService(this.env.DB).snapshot(parseCanonicalId<"center">(centerId));}
  async presenceEvents(centerId:string,after:number,limit?:number){return new PinoriaPresenceService(this.env.DB).events(parseCanonicalId<"center">(centerId),after,limit);}
  /** Internal RPC only; callers must independently enforce operator ACL/audit before exposing inspection. */
  async inspectPresentation(centerId:string){return new PinoriaTvPresentationService(this.env.DB).inspect(parseCanonicalId<"center">(centerId));}
  async claimPresentation(centerId:string){return new PinoriaTvPresentationService(this.env.DB).claim(parseCanonicalId<"center">(centerId));}
  async completePresentation(centerId:string,presentationId:string){return new PinoriaTvPresentationService(this.env.DB).complete(parseCanonicalId<"center">(centerId),presentationId);}
  async claimWishReveal(centerId:string){return new PinoriaWishTvRevealService(this.env.DB).claim(parseCanonicalId<"center">(centerId));}
  async completeWishReveal(centerId:string,revealId:string){return new PinoriaWishTvRevealService(this.env.DB).complete(parseCanonicalId<"center">(centerId),parseCanonicalId<"pinoria_wish_outbox_event">(revealId));}
}

export class ZaloOaOperationsControlPlane extends GreenfieldGuardedEntrypoint {
  async execute(request: ZaloOaOperatorRequest): Promise<ZaloOaOperatorResponse> {
    return executeZaloOaOperatorRequest(this.env, request);
  }
}

export class ParentMemberControlPlane extends GreenfieldGuardedEntrypoint {
  override async fetch(request: Request): Promise<Response> {
    return executeParentMemberHttpRequest(this.env, request);
  }
}

export class PinerHandoffControlPlane extends GreenfieldGuardedEntrypoint {
  async issueToppiParentHandoff(request: PinerHandoffIssueRequest): Promise<PinerHandoffIssuance> { return issueToppiParentHandoff(this.env, request); }
  async redeemPinerHandoff(request: PinerHandoffRedeemRequest): Promise<PinerHandoffRedemption> { return redeemPinerHandoff(this.env, request); }
}

export class FamilyProgramSummaryControlPlane extends GreenfieldGuardedEntrypoint {
  async readStudentProgramSummary(request: FamilyProgramSummaryReadRequest): Promise<FamilyProgramSummaryProjection> {
    return executeFamilyProgramSummaryRead(this.env, request);
  }
}

export class ToppiRewardControlPlane extends GreenfieldGuardedEntrypoint {
  async ingestPracticePlsReward(input: {
    studentProfileId: string;
    sourceReceiptId: string;
    sourceLearnerRef: string;
    rewardCode: "PLS";
    amount: number;
    earnedAt: string;
  }) {
    return new PinoriaPlsLedgerService(this.env.DB).ingest(createRequestContext(this.env.APP_ENV), {
      ...input,
      studentProfileId: parseCanonicalId<"student_profile">(input.studentProfileId),
    });
  }

  async readPlsBalance(studentProfileId: string) {
    return new PinoriaPlsLedgerService(this.env.DB).balance(parseCanonicalId<"student_profile">(studentProfileId));
  }
}
