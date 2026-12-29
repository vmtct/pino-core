import {dispatchQuoteDraftCandidate,QUOTE_DRAFT_CANDIDATE_PREFIX} from "./quote-draft-transport-candidate";
import {QuoteLeaderAdmission} from "../../modules/workforce/application/quote-leader-admission";
import {QuoteRecipientAdmission} from "../../modules/identity/application/quote-recipient-admission";
import {QuoteDraftService} from "../../modules/acquisition/application/quote-draft-service";
import {D1QuoteDraftRepository} from "../../modules/acquisition/persistence/d1-quote-draft-repository";
import {IapQuoteDraftPolicy} from "../../integrations/iap-quote-policy/iap-quote-draft-policy";
import {D1IapQuoteIdentityBinding} from "../../integrations/iap-quote-policy/d1-iap-quote-identity-binding";
import {scheduleGardenVisit} from "./garden-arrival";
import {dispatchGardenPasswordRequest} from "./pinoria-garden-execution";
import {dispatchMissionLessonRuntime} from "../mission-lesson-runtime";
import {dispatchTosPlsWishRuntime} from "./pls-wish-runtime";
import {dispatchGuestHouseVisitCandidate,GUEST_HOUSE_VISIT_ROUTE_PREFIX} from "./guest-house-visit-transport-candidate";
import {guestHouseRuntimeMode} from "../../modules/pinoria/application/guest-house-visit-runtime-mode";
import {createGuestHouseVisitServiceCandidate} from "../../modules/pinoria/application/guest-house-visit-service-candidate";
import {createRequestContext} from "../../app/request-context";
import {AccessService} from "../../modules/access-control/application/access-service";
import {preflightAccessRuntime} from "../../modules/access-control/application/access-runtime-preflight";

import {ArrivalDeskService} from "../../modules/participation/application/arrival-desk-service";
import {ReceptionHandover,decodePickupProof} from "../../modules/pinoria/application/reception-handover";
import {PinoriaHouseService} from "../../modules/pinoria/application/pinoria-house-service";
import {PinoriaTvPresentationService} from "../../modules/pinoria/application/pinoria-tv-presentation-service";
import {PinoriaTvReplayOutbox} from "../../modules/pinoria/application/pinoria-tv-replay-outbox";
import {createAuditEvent} from "../../platform/audit/audit-factory";
import {AuditRepository} from "../../platform/audit/audit-repository";
import {PinoriaOnboardingService} from "../../modules/pinoria/application/pinoria-onboarding-service";
import {PinoriaActivityRuntimeService} from "../../modules/pinoria/application/pinoria-activity-runtime-service";
import {PinoriaCompanionHatchService} from "../../modules/pinoria/application/pinoria-companion-hatch-service";
import {PinoriaCompanionRitualService} from "../../modules/pinoria/application/pinoria-companion-ritual-service";
import {PinoriaCompanionReadinessService} from "../../modules/pinoria/application/pinoria-companion-readiness-service";
import {PinoriaLearningEvidenceProvider} from "../../modules/participation/application/pinoria-learning-evidence-provider";
import {PINORIA_WARDROBE_SLOTS,PinoriaWardrobeService,type PinoriaWardrobeSlot} from "../../modules/pinoria/application/pinoria-wardrobe-service";
import {PinoriaShopService} from "../../modules/pinoria/application/pinoria-shop-service";
import {PinoriaPlsLedgerService} from "../../modules/pinoria/application/pinoria-pls-ledger-service";
import {PinoriaWardSessionService} from "../../modules/pinoria/application/pinoria-ward-session-service";
import {PinoriaWishQueryService,projectWishDrawForStaff} from "../../modules/wish/application/pinoria-wish-query-service";
import {PinoriaWishService} from "../../modules/wish/application/pinoria-wish-service";
import {WorkforceStaffMemberAccessProofProvider} from "../../modules/workforce/application/staff-member-access-proof-provider";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId,parseCanonicalId} from "../../platform/ids/canonical-id";
import {dispatchDayOfLearningTransport,type DayOfLearningRequest} from "./day-of-learning-transport";
import {dispatchTosMissionRead} from "./learning-mission-transport";
import {dispatchTosStudentMissionAssignments} from "./student-mission-assignment-transport";
import {dispatchTosStudentMissionCompletion} from "./student-mission-completion-transport";
import {dispatchTosPathDiaryTransport} from "./path-diary-transport";
import {dispatchTosExtraTimeRequest} from "./payroll-extra-time-transport";
import {dispatchTosIncomeRequest} from "./payroll-income-transport";
import {dispatchToppiAttendanceTransport} from "./toppi-attendance-transport";
import {dispatchTosOpenStudioWalkin} from "./open-studio-walkin-transport";
import {dispatchTosTvLogicalVisibility} from "./tos-tv-logical-visibility";
import {dispatchHouseAds} from "./house-ads";
import {dispatchTosTvPublishedPolicyRead} from "./tos-tv-published-policy-read";
import {dispatchTosTvDressingRead} from "./tos-tv-dressing-read";
import {dispatchStudentHouseGiftStation} from "./tos-student-house-gift";
import {dispatchStudentHouseGiftTv} from "./tos-student-house-gift-tv";
import {dispatchTvPresenceAvatar} from "./tos-tv-presence-avatar";
import {runAcceptedStudentHouseGift} from "../../modules/pinoria/application/pinoria-student-house-gift-scheduled";
import {commandReplayEvidence} from "../command-replay-evidence";
import type {AccessPrincipal,VerifiedAccessIdentity} from "../../modules/access-control/domain/types";
import {staffPinService} from "./staff-pin-transport";
import {StaffPasswordService} from "../../modules/access-control/application/staff-password-service";
import {assertSupportRequestAllowed,SupportSessionService,supportRequestContext} from "../../modules/access-control/application/support-session-service";
import {DisplayPlatformService} from "../../modules/display/application/display-platform-service";

export type TosLearningRequest=DayOfLearningRequest;
export interface TosLearningResponse{status:number;body:unknown;requestId:string}
type GiftWaitUntil=(task:Promise<void>)=>void;

export async function executeTosLearningRequest(env:Env,request:TosLearningRequest,identity:VerifiedAccessIdentity,waitUntil?:GiftWaitUntil):Promise<TosLearningResponse>{
  return executeWithPrincipal(env,request,access=>access.resolvePrincipal(identity),undefined,waitUntil);
}
export async function executeTosLearningAsPrincipal(env:Env,request:TosLearningRequest,principal:AccessPrincipal,waitUntil?:GiftWaitUntil):Promise<TosLearningResponse>{
  return executeWithPrincipal(env,request,access=>access.validatePrincipal(principal),undefined,waitUntil);
}
export async function executeTosLearningStaffPinRequest(env:Env,request:TosLearningRequest,token:string):Promise<TosLearningResponse>{
  return executeWithPrincipal(env,request,async()=>staffPinService(env).resolve(token));
}
export async function executeTosLearningPasswordRequest(env:Env,request:TosLearningRequest,token:string,waitUntil?:GiftWaitUntil):Promise<TosLearningResponse>{
  return executeWithPrincipal(env,request,async()=>new StaffPasswordService(env.DB,env.STAFF_PASSWORD_PEPPER??"").resolve(token),undefined,waitUntil,true);
}
export async function executeTosLearningSupportRequest(env:Env,request:TosLearningRequest,token:string):Promise<TosLearningResponse>{
  return executeWithPrincipal(env,request,null,token);
}

async function executeWithPrincipal(env:Env,request:TosLearningRequest,resolve:((access:AccessService)=>Promise<AccessPrincipal>)|null,supportToken?:string,waitUntil?:GiftWaitUntil,passwordSession=false):Promise<TosLearningResponse>{
  let context=createRequestContext(env.APP_ENV);
  try{
    preflightAccessRuntime(env.DB,context);
    const access=new AccessService(env.DB),support=supportToken?await new SupportSessionService(env.DB,env.STAFF_PASSWORD_PEPPER??"",new WorkforceStaffMemberAccessProofProvider(env.DB)).resolve(supportToken):null;
    const principal=support?await access.validatePrincipal(support.subject):resolve?await resolve(access):null;
    if(!principal)throw new Error("ACCESS_PRINCIPAL_RESOLVER_REQUIRED");
    if(support){
      assertSupportRequestAllowed(support.mode,request.method,request.path,"TOS_LEARNING");
      context=supportRequestContext(context,support);
    }
    const proof=principal.staffMemberId?await new WorkforceStaffMemberAccessProofProvider(env.DB).getProof(principal.staffMemberId):null;
    await access.authorizeSurface(principal,"TOS",principal.staffMemberId?{targetStaffMemberId:principal.staffMemberId}:{},proof);
    const dressing=await dispatchTosTvDressingRead(env,access,principal,request,proof,!!support);
    if(dressing)return{status:dressing.status,body:dressing.body,requestId:context.requestId};
    const ads=await dispatchHouseAds(env,request,principal,access,{surface:"TOS",proof,support:!!support});
    if(ads)return ads;
    const publishedPolicy=await dispatchTosTvPublishedPolicyRead(env,access,principal,request,proof);
    if(publishedPolicy)return{status:publishedPolicy.status,body:publishedPolicy.body,requestId:context.requestId};
    const tvVisibility=await dispatchTosTvLogicalVisibility(env,access,principal,request,proof);
    if(tvVisibility)return{status:tvVisibility.status,body:tvVisibility.body,requestId:context.requestId};
    const operatorContext=support?context:{...context,actor:{actorType:"user" as const,actorId:principal.userId,subject:principal.externalSubject,email:principal.email}};
    if(passwordSession && !support && context.environment==="staging"){
      const garden=await dispatchGardenPasswordRequest(env.DB,operatorContext,access,principal,proof,request);
      if(garden)return {status:garden.status,body:garden.body,requestId:context.requestId};
    }
    const tvAvatar=await dispatchTvPresenceAvatar(env,operatorContext,access,principal,request);
    if(tvAvatar)return{status:tvAvatar.status,body:tvAvatar.body,requestId:context.requestId};
    // PAP-2768: exact Station command and TV read routes. Never dispatch a worker from a client route.
    const giftStation=await dispatchStudentHouseGiftStation(env,operatorContext,access,principal,request,waitUntil?visitId=>waitUntil(runAcceptedStudentHouseGift(env,visitId)):undefined);
    if(giftStation)return{status:giftStation.status,body:giftStation.body,requestId:context.requestId};
    const giftTv=await dispatchStudentHouseGiftTv(env,operatorContext,access,principal,request);
    if(giftTv)return{status:giftTv.status,body:giftTv.body,requestId:context.requestId};
    // PAP-1574: exact Guest namespace; provider-only mode, default Staging OFF.
    const quotePath=request.path.replace(/^\/+|\/+$/g,"");
    if(!support && (context.environment==="staging"||context.environment==="development") &&
       (quotePath===QUOTE_DRAFT_CANDIDATE_PREFIX||quotePath.startsWith(QUOTE_DRAFT_CANDIDATE_PREFIX+"/"))){
      const leader=new QuoteLeaderAdmission(env.DB,access);
      const service=new QuoteDraftService(leader,new QuoteRecipientAdmission(env.DB,leader),
        new IapQuoteDraftPolicy(new D1IapQuoteIdentityBinding(env.DB)),new D1QuoteDraftRepository(env.DB));
      const result=await dispatchQuoteDraftCandidate(service,operatorContext,principal,
        {surface:"TOS",mode:context.environment,leader},request);
      if(result)return {...result,requestId:context.requestId};
    }
    const guestPath=request.path.replace(/^\/+|\/+$/g,"");
    if(guestPath===GUEST_HOUSE_VISIT_ROUTE_PREFIX||guestPath.startsWith(GUEST_HOUSE_VISIT_ROUTE_PREFIX+"/")){
      const mode=guestHouseRuntimeMode(env);
      const guest=await dispatchGuestHouseVisitCandidate(createGuestHouseVisitServiceCandidate(env.DB,mode),operatorContext,principal,request,mode);
      if(guest)return{status:guest.status,body:guest.body,requestId:context.requestId};
    }
    const plsWish=await dispatchTosPlsWishRuntime(env,operatorContext,access,principal,proof,request);
    if(plsWish)return{status:plsWish.status,body:plsWish.body,requestId:context.requestId};
    const pathDiary=await dispatchTosPathDiaryTransport(env,operatorContext,access,principal,request);
    if(pathDiary)return{status:pathDiary.status,body:pathDiary.body,requestId:context.requestId};
    if(support && request.path.includes("open-studio/walkin/"))
      throw new DomainError({code:ErrorCode.AccessSupportSessionActionNotAllowed,message:"Support sessions cannot consume walk-in Passes",category:"forbidden",httpStatus:403});
    const walkin=await dispatchTosOpenStudioWalkin(env,access,principal,request);
    if(walkin)return{status:walkin.status,body:walkin.body,requestId:context.requestId};
    const ownIncome=await dispatchTosIncomeRequest(env,access,principal,request);
    if(ownIncome)return{status:ownIncome.status,body:ownIncome.body,requestId:context.requestId};
    const extraTime=await dispatchTosExtraTimeRequest(env,operatorContext,access,principal,request);
    if(extraTime)return{status:extraTime.status,body:extraTime.body,requestId:context.requestId};
    const completion=await dispatchTosStudentMissionCompletion(env,operatorContext,access,principal,request,proof);
    if(completion)return{status:completion.status,body:completion.body,requestId:context.requestId};
    const lesson=await dispatchMissionLessonRuntime("TOS",env,operatorContext,access,principal,request);
    if(lesson)return lesson;
    const assignments=await dispatchTosStudentMissionAssignments(env,operatorContext,access,principal,request,proof);
    if(assignments)return{status:assignments.status,body:assignments.body,requestId:context.requestId};
    const missionRead=await dispatchTosMissionRead(env,operatorContext,access,principal,request,proof);
    if(missionRead)return{status:missionRead.status,body:missionRead.body,requestId:context.requestId};
    const path=request.path.replace(/^\/+|\/+$/g,"");
    if(request.method.toUpperCase()==="GET"&&path==="arrival-desk"){
      const body=objectBody(request.body),centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      await access.authorize(principal,"student.arrival.manage",{centerId});
      return{status:200,body:{data:await new ArrivalDeskService(env.DB).project(centerId,requiredString(body.localDate))},requestId:context.requestId};
    }
    const body=request.body===undefined?{}:objectBody(request.body),method=request.method.toUpperCase();
    const displays=new DisplayPlatformService(env.DB);
    if(method==="GET"&&path==="tv/displays"){
      return{status:200,body:{data:await displays.listAuthorized(access,principal,"tv.launch")},requestId:context.requestId};
    }
    const tvLaunch=/^tv\/displays\/([0-9a-f-]{36})\/launch$/.exec(path);
    if(method==="POST"&&tvLaunch){
      const deviceId=body.deviceId===undefined||body.deviceId===null?null:parseCanonicalId<"display_device">(requiredString(body.deviceId));
      return{status:201,body:{data:await displays.launch(access,principal,parseCanonicalId<"display_definition">(tvLaunch[1]!),deviceId,operatorContext)},requestId:context.requestId};
    }
    if(method==="POST"&&(path==="pinoria/presentations/close"||path==="pinoria/presentations/return-to-ambient")){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      const presentationId=parseCanonicalId<"pinoria_tv_presentation_event">(requiredString(body.presentationId));
      await access.authorize(principal,"pinoria.presentation.control",{centerId});
      const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
      const closed=await new PinoriaTvPresentationService(env.DB).closeWithReceipt(
        operatorContext,centerId,presentationId,requiredString(body.expectedClaimedAt),
        evidence.idempotencyKeyHash,evidence.requestFingerprint,
      );
      return{status:200,body:{data:closed},requestId:context.requestId};
    }
    if(method==="POST"&&path==="pinoria/presentations/replay-dispatch"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      const displayId=parseCanonicalId<"display_definition">(requiredString(body.displayId));
      const presentationId=parseCanonicalId<"pinoria_tv_presentation_event">(requiredString(body.presentationId));
      await access.authorize(principal,"pinoria.presentation.control",{centerId});
      // A replay MUST be bound to the TV session explicitly inspected by the operator.
      // Never silently use whichever physical device happens to be active at dispatch time.
      const expectedDeviceId=parseCanonicalId<"display_device">(requiredString(body.expectedDeviceId));
      const expectedSessionId=parseCanonicalId<"display_runtime_session">(requiredString(body.expectedSessionId));
      const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
      const outbox=new PinoriaTvReplayOutbox(env.DB);
      const prior=await outbox.readDispatchReceipt(evidence.idempotencyKeyHash,evidence.requestFingerprint,centerId,displayId,presentationId);
      if(prior)return{status:200,body:{data:prior},requestId:context.requestId};
      await new PinoriaTvPresentationService(env.DB).snapshotForReplay(centerId,presentationId);
      const target=await displays.resolveUniqueActiveRuntimeTarget(centerId,displayId);
      if(!target?.deviceId)throw new DomainError({code:ErrorCode.Conflict,message:"Replay target TV is not uniquely active",category:"conflict",httpStatus:409});
      if(expectedDeviceId!==target.deviceId)
        throw new DomainError({code:ErrorCode.Conflict,message:"Replay target TV changed",category:"conflict",httpStatus:409});
      if(expectedSessionId!==target.sessionId)
        throw new DomainError({code:ErrorCode.Conflict,message:"Replay target TV session changed",category:"conflict",httpStatus:409});
      const saved=await outbox.dispatchWithReceipt(operatorContext,centerId,displayId,target.sessionId,presentationId,
        evidence.idempotencyKeyHash,evidence.requestFingerprint);
      return{status:201,body:{data:saved},requestId:context.requestId};
    }
    if(method==="GET"&&path==="pinoria/presentations/replay-target"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      const displayId=parseCanonicalId<"display_definition">(requiredString(body.displayId));
      const presentationId=parseCanonicalId<"pinoria_tv_presentation_event">(requiredString(body.presentationId));
      await access.authorize(principal,"pinoria.presentation.control",{centerId});
      // The target is only meaningful for this Center's *currently active* immutable
      // presentation. A closed or queued event must never be advertised as replayable.
      await new PinoriaTvPresentationService(env.DB).snapshotForReplay(centerId,presentationId);
      const target=await displays.resolveUniqueActiveRuntimeTarget(centerId,displayId);
      // An anonymous display session is not an addressable physical TV.
      // Keep session IDs and opaque tokens server-side; readiness is not a renderer ACK.
      const deviceTarget=target?.deviceId?{displayId,deviceId:target.deviceId,sessionId:target.sessionId}:null;
      await new AuditRepository(env.DB).prepareAppend(createAuditEvent(
        operatorContext,"PINORIA_PRESENTATION_REPLAY_TARGET_INSPECTED","center",centerId,
        {displayId,presentationId,targetAvailable:deviceTarget!==null},
      )).run();
      return{status:200,body:{data:{available:deviceTarget!==null,target:deviceTarget}},requestId:context.requestId};
    }
    if(method==="POST"&&path==="pinoria/presentations/replay-snapshot"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      const presentationId=parseCanonicalId<"pinoria_tv_presentation_event">(requiredString(body.presentationId));
      await access.authorize(principal,"pinoria.presentation.control",{centerId});
      const snapshot=await new PinoriaTvPresentationService(env.DB).snapshotForReplay(centerId,presentationId);
      await new AuditRepository(env.DB).prepareAppend(createAuditEvent(
        operatorContext,"PINORIA_PRESENTATION_OPERATOR_REPLAY_SNAPSHOT_INSPECTED","center",centerId,
        {presentationId:snapshot.id,kind:snapshot.kind},
      )).run();
      // Pure immutable projection. No TV/device dispatch or domain replay occurs.
      return{status:200,body:{data:snapshot},requestId:context.requestId};
    }
    if(method==="GET"&&path==="pinoria/presentations/snapshot"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      const presentationId=requiredString(body.presentationId);
      await access.authorize(principal,"pinoria.presentation.view",{centerId});
      const snapshot=await new PinoriaTvPresentationService(env.DB).snapshotForReplay(centerId,presentationId);
      await new AuditRepository(env.DB).prepareAppend(createAuditEvent(
        operatorContext,"PINORIA_PRESENTATION_SNAPSHOT_INSPECTED","center",centerId,
        {presentationId:snapshot.id,kind:snapshot.kind},
      )).run();
      return{status:200,body:{data:snapshot},requestId:context.requestId};
    }
    if(method==="GET"&&path==="pinoria/presentations/operator-health"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      await access.authorize(principal,"pinoria.presentation.view",{centerId});
      const queue=await new PinoriaTvPresentationService(env.DB).inspect(centerId);
      const now=new Date();
      const liveSince=new Date(now.getTime()-30_000).toISOString();
      const sessions=await env.DB.prepare(`
        SELECT s.id sessionId,s.device_id deviceId,s.display_id displayId,
          s.last_seen_at lastSeenAt,s.expires_at expiresAt,
          d.definition_version definitionVersion,d.runtime_type runtimeType,
          replay.id latestReplayCommandId,replay.resolution latestReplayResolution,
          replay.created_at latestReplayDispatchedAt,replay.resolved_at latestReplayResolvedAt,
          observation.build_digest buildDigest,observation.config_source configSource,observation.applied_config_revision appliedConfigRevision,
          observation.asset_status assetStatus,observation.received_at observationReceivedAt
        FROM display_runtime_sessions s
        JOIN display_definitions d ON d.id=s.display_id
        JOIN display_devices dv ON dv.id=s.device_id
        LEFT JOIN pinoria_tv_runtime_observations observation ON observation.session_id=s.id
          AND observation.center_id=? AND observation.display_id=s.display_id AND observation.device_id=s.device_id
        LEFT JOIN pinoria_tv_replay_commands replay ON replay.id=(
          SELECT r.id FROM pinoria_tv_replay_commands r
          WHERE r.center_id=? AND r.session_id=s.id
          ORDER BY r.created_at DESC,r.command_revision DESC LIMIT 1
        )
        WHERE s.effective_scope_type='CENTER' AND s.effective_scope_id=?
          AND d.scope_type='CENTER' AND d.scope_id=? AND d.runtime_type='PINORIA_HOUSE'
          AND s.status='ACTIVE' AND s.expires_at>? AND dv.status='ACTIVE' AND dv.center_id=?
        ORDER BY s.last_seen_at DESC,s.id DESC LIMIT 20
      `).bind(centerId,centerId,centerId,centerId,now.toISOString(),centerId).all<{
        sessionId:string;deviceId:string;displayId:string;lastSeenAt:string;expiresAt:string;
        definitionVersion:number;runtimeType:string;latestReplayCommandId:string|null;latestReplayResolution:"PENDING"|"ACKED"|"CANCELED"|null;latestReplayDispatchedAt:string|null;latestReplayResolvedAt:string|null;buildDigest:string|null;configSource:"PUBLISHED"|"FALLBACK"|null;appliedConfigRevision:number|null;assetStatus:"READY"|"DEGRADED"|"UNKNOWN"|null;observationReceivedAt:string|null;
      }>();
      const deviceSessions=sessions.results.map(session=>{
        const heartbeatFresh=session.lastSeenAt>=liveSince&&session.lastSeenAt<=now.toISOString();
        const observationFresh=!!session.observationReceivedAt&&session.observationReceivedAt>=liveSince&&session.observationReceivedAt<=now.toISOString()&&session.observationReceivedAt<session.expiresAt;
        const {buildDigest,configSource,appliedConfigRevision,assetStatus,observationReceivedAt,...identity}=session;
        return {...identity,heartbeatFresh,runtimeConnectivity:heartbeatFresh?"ONLINE":"STALE",
          buildIdentity:observationFresh?buildDigest:null,
          configSource:observationFresh?configSource:null,
          appliedConfigVersion:observationFresh?appliedConfigRevision:null,
          assetHealth:observationFresh?assetStatus:null,
          observationReceivedAt:observationFresh?observationReceivedAt:null,
          rendererAcknowledged:false};
      });
      await new AuditRepository(env.DB).prepareAppend(createAuditEvent(
        operatorContext,"PINORIA_PRESENTATION_OPERATOR_HEALTH_INSPECTED","center",centerId,
        {active:queue.current!==null,queuedCount:queue.queued.length},
      )).run();
      // Replay receipt is a server-side command observation, NOT physical renderer proof.
      return{status:200,body:{data:{centerId,queueRevision:queue.revision,
        activePresentation:queue.current?{id:queue.current.id,kind:queue.current.kind,claimedAt:queue.current.claimedAt}:null,
        queuedCount:queue.queued.length,hasMore:queue.hasMore,
        deviceSessions,
        runtimeConnectivity:null,buildIdentity:null,appliedConfigVersion:null,assetHealth:null,
        rendererAcknowledged:false}},requestId:context.requestId};
    }
    if(method==="GET"&&path==="pinoria/presentations/queue"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      await access.authorize(principal,"pinoria.presentation.view",{centerId});
      const queue=await new PinoriaTvPresentationService(env.DB).inspect(centerId);
      await new AuditRepository(env.DB).prepareAppend(createAuditEvent(
        operatorContext,"PINORIA_PRESENTATION_QUEUE_INSPECTED","center",centerId,
        {queuedCount:queue.queued.length,hasMore:queue.hasMore,currentPresentationPresent:queue.current!==null},
      )).run();
      return{status:200,body:{data:queue},requestId:context.requestId};
    }
    const pinoria=new PinoriaHouseService(env.DB);
    const wishQuery=new PinoriaWishQueryService(env.DB);
    const activities=new PinoriaActivityRuntimeService(env.DB);
    const readinessEvidence=new PinoriaLearningEvidenceProvider(env.DB);
    const readiness=new PinoriaCompanionReadinessService(env.DB,readinessEvidence);
    const wardrobe=new PinoriaWardrobeService(env.DB),wardSession=new PinoriaWardSessionService(env.DB);
    const onboarding=new PinoriaOnboardingService(env.DB);
    if(method==="GET"&&path==="pinoria/onboarding/recipients"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      await access.authorize(principal,"pinoria.onboarding.run",{centerId});
      return{status:200,body:{data:await onboarding.eligible(centerId)},requestId:context.requestId};
    }
    if(method==="GET"&&path==="pinoria/onboarding/sets"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      await access.authorize(principal,"pinoria.onboarding.run",{centerId});
      return{status:200,body:{data:await onboarding.starterSets()},requestId:context.requestId};
    }
    if(method==="POST"&&path==="pinoria/onboarding/sessions"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId)),pinoriaSelfId=parseCanonicalId<"pinoria_self">(requiredString(body.pinoriaSelfId));
      await access.authorize(principal,"pinoria.onboarding.run",{centerId});
      const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
      return{status:201,body:{data:await onboarding.open(operatorContext,{...evidence,pinoriaSelfId,centerId,openedByUserId:principal.userId})},requestId:context.requestId};
    }
    const onboardingSession=/^pinoria\/onboarding\/sessions\/([0-9a-f-]{36})$/.exec(path);
    if(method==="GET"&&onboardingSession){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      await access.authorize(principal,"pinoria.onboarding.run",{centerId});
      const session=await onboarding.session(parseCanonicalId<"pinoria_onboarding_session">(onboardingSession[1]!));
      if(session.centerId!==centerId)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Onboarding session belongs to another Center",category:"forbidden",httpStatus:403});
      return{status:200,body:{data:session},requestId:context.requestId};
    }
    const onboardingSelect=/^pinoria\/onboarding\/sessions\/([0-9a-f-]{36})\/select$/.exec(path);
    if(method==="POST"&&onboardingSelect){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId)),sessionId=parseCanonicalId<"pinoria_onboarding_session">(onboardingSelect[1]!);
      await access.authorize(principal,"pinoria.onboarding.run",{centerId});
      const current=await onboarding.session(sessionId);if(current.centerId!==centerId)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Onboarding session belongs to another Center",category:"forbidden",httpStatus:403});
      const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
      return{status:200,body:{data:await onboarding.selectSet({...evidence,sessionId,setId:parseCanonicalId<"pinoria_ward_set">(requiredString(body.setId)),expectedVersion:requiredInteger(body.expectedVersion)})},requestId:context.requestId};
    }
    const onboardingCommit=/^pinoria\/onboarding\/sessions\/([0-9a-f-]{36})\/commit$/.exec(path);
    if(method==="POST"&&onboardingCommit){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId)),sessionId=parseCanonicalId<"pinoria_onboarding_session">(onboardingCommit[1]!);
      await access.authorize(principal,"pinoria.onboarding.run",{centerId});
      const current=await onboarding.session(sessionId);if(current.centerId!==centerId)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Onboarding session belongs to another Center",category:"forbidden",httpStatus:403});
      const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
      return{status:200,body:{data:await onboarding.commit(operatorContext,{...evidence,sessionId,expectedVersion:requiredInteger(body.expectedVersion),committedByUserId:principal.userId})},requestId:context.requestId};
    }

    if(method==="GET"&&path==="pinoria/companion/readiness"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId)),studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId));
      await access.authorize(principal,"pinoria.activity.view",{centerId});
      await requirePinoriaLearnerCenterContext(env.DB,studentProfileId,centerId,true);
      return{status:200,body:{data:await readiness.state(studentProfileId)},requestId:context.requestId};
    }
    if(method==="POST"&&path==="pinoria/rewards/fruit/grant"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId)),studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId)),classroomDiaryId=parseCanonicalId<"classroom_diary">(requiredString(body.classroomDiaryId));
      await access.authorize(principal,"pinoria.reward.grant",{centerId});
      await requireReadinessEvidence(readinessEvidence,classroomDiaryId,studentProfileId,centerId);
      const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
      return{status:201,body:{data:await readiness.grantFruit(operatorContext,{...evidence,studentProfileId,classroomDiaryId})},requestId:context.requestId};
    }
    if(method==="POST"&&path==="pinoria/competencies/water-sigil/award"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId)),studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId)),classroomDiaryId=parseCanonicalId<"classroom_diary">(requiredString(body.classroomDiaryId)),assessedByStaffId=requiredPrincipalStaff(principal);
      await access.authorize(principal,"pinoria.competency.award",{centerId});
      await requireReadinessEvidence(readinessEvidence,classroomDiaryId,studentProfileId,centerId);
      const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
      return{status:201,body:{data:await readiness.awardWaterSigil(operatorContext,{...evidence,studentProfileId,classroomDiaryId,assessedByStaffId,assessmentNote:optionalString(body.assessmentNote)})},requestId:context.requestId};
    }
    if(method==="POST"&&path==="pinoria/companions/feed"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId)),studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId)),companionId=parseCanonicalId<"pinoria_companion">(requiredString(body.companionId));
      await access.authorize(principal,"pinoria.companion.feed",{centerId});
      const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
      return{status:201,body:{data:await readiness.feedCompanion(operatorContext,{...evidence,studentProfileId,centerId,companionId})},requestId:context.requestId};
    }
    if(method==="GET"&&path==="pinoria/shop/offers"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId)),studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId));
      await access.authorize(principal,"pinoria.shop.view",{centerId});
      await requirePinoriaLearnerCenterContext(env.DB,studentProfileId,centerId,true);
      return{status:200,body:{data:{offers:await new PinoriaShopService(env.DB).activeOffers(studentProfileId),plsBalance:await new PinoriaPlsLedgerService(env.DB).balance(studentProfileId)}},requestId:context.requestId};
    }
    if(method==="POST"&&path==="pinoria/shop/purchases"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId)),studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId));
      await access.authorize(principal,"pinoria.shop.purchase",{centerId});
      await requirePinoriaLearnerCenterContext(env.DB,studentProfileId,centerId,true);
      const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
      const shop=new PinoriaShopService(env.DB,async(_ctx,learnerId)=>{
        if(learnerId!==studentProfileId)return false;
        await access.authorize(principal,"pinoria.shop.purchase",{centerId});
        await requirePinoriaLearnerCenterContext(env.DB,learnerId,centerId,true);
        return true;
      });
      return{status:201,body:{data:await shop.purchase(operatorContext,{...evidence,studentProfileId,offerId:requiredString(body.offerId),expectedOfferVersion:requiredInteger(body.expectedOfferVersion),expectedPricePls:requiredInteger(body.expectedPricePls),...(body.equip===undefined?{}:{equip:{expectedVersion:requiredNonNegativeInteger(objectBody(body.equip).expectedVersion),slots:wardrobeLoadoutSlots(objectBody(body.equip).slots)}})})},requestId:context.requestId};
    }
    if(method==="GET"&&path==="pinoria/wardrobe"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId)),studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId));
      await access.authorize(principal,"pinoria.wardrobe.view",{centerId});
      await requirePinoriaLearnerCenterContext(env.DB,studentProfileId,centerId,false);
      return{status:200,body:{data:await wardrobe.inventory(studentProfileId)},requestId:context.requestId};
    }
    if(method==="POST"&&path==="pinoria/wardrobe/grants"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId)),studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId));
      await access.authorize(principal,"pinoria.wardrobe.grant",{centerId});
      await requirePinoriaLearnerCenterContext(env.DB,studentProfileId,centerId,false);
      const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
      return{status:201,body:{data:await wardrobe.grant(operatorContext,{...evidence,studentProfileId,variantId:parseCanonicalId<"pinoria_wearable_variant">(requiredString(body.variantId)),provenance:wardrobeGrantProvenance(body.provenance),sourceReference:requiredString(body.sourceReference),grantedByUserId:principal.userId})},requestId:context.requestId};
    }
    if(method==="POST"&&path==="pinoria/wardrobe/loadout"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId)),studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId));
      await access.authorize(principal,"pinoria.wardrobe.manage",{centerId});
      await requirePinoriaLearnerCenterContext(env.DB,studentProfileId,centerId,false);
      const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
      return{status:200,body:{data:await wardrobe.apply(operatorContext,{...evidence,studentProfileId,expectedVersion:requiredNonNegativeInteger(body.expectedVersion),slots:wardrobeLoadoutSlots(body.slots),appliedByUserId:principal.userId})},requestId:context.requestId};
    }
    if(method==="POST"&&path==="pinoria/wardrobe/session/open"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId)),studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId));
      await access.authorize(principal,"pinoria.wardrobe.manage",{centerId});await requirePinoriaLearnerCenterContext(env.DB,studentProfileId,centerId,true);
      const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
      return{status:201,body:{data:await wardSession.open(operatorContext,{...evidence,studentProfileId,centerId,createdByUserId:principal.userId})},requestId:context.requestId};
    }
    if(method==="GET"&&path==="pinoria/wardrobe/session"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId)),studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId));
      await access.authorize(principal,"pinoria.wardrobe.view",{centerId});await requirePinoriaLearnerCenterContext(env.DB,studentProfileId,centerId,true);
      return{status:200,body:{data:await wardSession.current(studentProfileId,centerId)},requestId:context.requestId};
    }
    if(method==="POST"&&path==="pinoria/wardrobe/session/select"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId)),studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId));
      await access.authorize(principal,"pinoria.wardrobe.manage",{centerId});await requirePinoriaLearnerCenterContext(env.DB,studentProfileId,centerId,true);
      const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
      return{status:200,body:{data:await wardSession.select(operatorContext,{...evidence,candidateSetId:parseCanonicalId<"pinoria_ward_session_candidate_set">(requiredString(body.candidateSetId)),studentProfileId,centerId,variantId:parseCanonicalId<"pinoria_wearable_variant">(requiredString(body.variantId)),selectedByUserId:principal.userId})},requestId:context.requestId};
    }
    if(method==="GET"&&path==="pinoria/activities/available"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId)),studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId));
      await access.authorize(principal,"pinoria.activity.view",{centerId});
      return{status:200,body:{data:await activities.available(centerId,studentProfileId)},requestId:context.requestId};
    }
    if(method==="POST"&&path==="pinoria/activities/execute"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId)),studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId)),activityId=parseCanonicalId<"pinoria_activity_definition">(requiredString(body.activityId)),actionKey=activityAction(body.actionKey),selectionKey=optionalString(body.selectionKey);
      const handler=await activities.handler(activityId,centerId);
      const permission=handler==="WISH_DRAW"?"pinoria.wish.draw":handler==="EGG_HATCH"?"pinoria.companion.hatch":"pinoria.companion.ritual";
      await access.authorize(principal,permission,{centerId});
      const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
      if(handler==="WISH_DRAW"){
        const wishService=new PinoriaWishService(env.DB),prior=await wishService.replay(evidence);
        if(prior)return{status:201,body:{data:{activityId,actionKey,...projectWishDrawForStaff(prior)}},requestId:context.requestId};
        const execution=await activities.resolveExecution(activityId,centerId,studentProfileId,actionKey,selectionKey);if(execution.handlerKey!=="WISH_DRAW")invalid("Pinoria activity handler changed");
        const result=await wishService.draw(operatorContext,{...evidence,studentProfileId,centerId,visitId:execution.visitId,bannerId:execution.bannerId,count:execution.count});
        return{status:201,body:{data:{activityId:execution.activityId,actionKey,...projectWishDrawForStaff(result)}},requestId:context.requestId};
      }
      if(handler==="EGG_HATCH"){
        const hatchService=new PinoriaCompanionHatchService(env.DB),prior=await hatchService.replayHatch(evidence);
        if(prior)return{status:201,body:{data:{activityId,actionKey,...prior}},requestId:context.requestId};
        const execution=await activities.resolveExecution(activityId,centerId,studentProfileId,actionKey,selectionKey);if(execution.handlerKey!=="EGG_HATCH")invalid("Pinoria activity handler changed");
        const result=await hatchService.hatch(operatorContext,{...evidence,studentProfileId,centerId,speciesId:execution.speciesId});
        return{status:201,body:{data:{activityId:execution.activityId,actionKey,...result}},requestId:context.requestId};
      }
      const ritualService=new PinoriaCompanionRitualService(env.DB),prior=await ritualService.replayAdvance(evidence);
      if(prior)return{status:201,body:{data:{activityId,actionKey,...prior}},requestId:context.requestId};
      const execution=await activities.resolveExecution(activityId,centerId,studentProfileId,actionKey,selectionKey);if(execution.handlerKey!=="COMPANION_RITUAL")invalid("Pinoria activity handler changed");
      const result=await ritualService.advance(operatorContext,{...evidence,studentProfileId,centerId,speciesId:execution.speciesId,presentationProfileKey:execution.presentationProfileKey});
      return{status:201,body:{data:{activityId:execution.activityId,actionKey,...result}},requestId:context.requestId};
    }
    if(method==="GET"&&path==="pinoria/wish/banners/active"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      await access.authorize(principal,"pinoria.wish.view",{centerId});
      const familyKey=optionalString(body.familyKey)??"LIMITED_WARDROBE";
      return{status:200,body:{data:await wishQuery.listActiveBanners(familyKey)},requestId:context.requestId};
    }
    const wishBanner=/^pinoria\/wish\/banners\/([0-9a-f-]{36})$/.exec(path);
    if(method==="GET"&&wishBanner){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      await access.authorize(principal,"pinoria.wish.view",{centerId});
      return{status:200,body:{data:await wishQuery.getActiveBanner(parseCanonicalId<"pinoria_wish_banner">(wishBanner[1]!))},requestId:context.requestId};
    }
    if(method==="GET"&&path==="pinoria/wish/state"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      await access.authorize(principal,"pinoria.wish.view",{centerId});
      const studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId));
      const bannerId=parseCanonicalId<"pinoria_wish_banner">(requiredString(body.bannerId));
      await requirePinoriaLearnerCenterContext(env.DB,studentProfileId,centerId,false);
      return{status:200,body:{data:await wishQuery.getState(studentProfileId,bannerId)},requestId:context.requestId};
    }
    if(method==="GET"&&path==="pinoria/wish/history"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      await access.authorize(principal,"pinoria.wish.view",{centerId});
      const studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId));
      await requirePinoriaLearnerCenterContext(env.DB,studentProfileId,centerId,false);
      return{status:200,body:{data:await wishQuery.getHistory(studentProfileId,optionalInteger(body.limit)??20)},requestId:context.requestId};
    }
    if(method==="POST"&&path==="pinoria/wish/draw"){
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      await access.authorize(principal,"pinoria.wish.draw",{centerId});
      const studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId));
      const visitId=await requirePinoriaLearnerCenterContext(env.DB,studentProfileId,centerId,true);
      const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
      const result=await new PinoriaWishService(env.DB).draw(operatorContext,{
        ...evidence,
        studentProfileId,centerId,visitId,
        bannerId:parseCanonicalId<"pinoria_wish_banner">(requiredString(body.bannerId)),
        count:wishDrawCount(body.count),
      });
      return{status:201,body:{data:projectWishDrawForStaff(result)},requestId:context.requestId};
    }
    if(method==="GET"&&path==="pinoria/presets"){const centerId=parseCanonicalId<"center">(requiredString(body.centerId));await access.authorize(principal,"student.arrival.manage",{centerId});return{status:200,body:{data:await pinoria.listPresets()},requestId:context.requestId};}
    if(method==="GET"&&path==="pinoria/learners/recent"){const rawCenterId=requiredString(body.centerId);let centerId:ReturnType<typeof parseCanonicalId<"center">>;try{centerId=parseCanonicalId<"center">(rawCenterId);}catch{invalid("Invalid Center ID");}await access.authorize(principal,"student.arrival.manage",{centerId});return{status:200,body:{data:await pinoria.recentLearners(centerId)},requestId:context.requestId};}
    if(method==="GET"&&path==="pinoria/learners/search"){const centerId=parseCanonicalId<"center">(requiredString(body.centerId));await access.authorize(principal,"student.arrival.manage",{centerId});return{status:200,body:{data:await pinoria.search(centerId,requiredString(body.query),optionalInteger(body.limit)??30)},requestId:context.requestId};}
    if(method==="POST"&&path==="pinoria/house/check-in"){const centerId=parseCanonicalId<"center">(requiredString(body.centerId));await access.authorize(principal,"student.arrival.manage",{centerId});const evidence=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});const accepted=await pinoria.checkIn(context,{...evidence,studentProfileId:parseCanonicalId<"student_profile">(requiredString(body.studentProfileId)),centerId,presetId:body.presetId==null?null:parseCanonicalId<"pinoria_character_preset">(requiredString(body.presetId)),checkedInAt:requiredString(body.checkedInAt),actorUserId:principal.userId});scheduleGardenVisit(env.DB,operatorContext,accepted.visit.id,centerId,waitUntil);return{status:201,body:{data:accepted},requestId:context.requestId};}
    // PAP-2431: the served Reception client uses verified checkout only.
    // Keep the historical receipt scope on the verified command below.
    if(method==="POST"&&path==="pinoria/house/check-out")invalid("Use verified-check-out for guardian handover");
    if((method==="GET"&&path==="pinoria/house/pickup-options")||(method==="POST"&&path==="pinoria/house/verified-check-out")){
      if(support||principal.externalProvider==="support"||!principal.staffMemberId||!proof?.active||proof.staffMemberId!==principal.staffMemberId)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Handover requires an active verified Staff session",category:"forbidden",httpStatus:403});
      if(!["centerId","studentProfileId","expectedVisitId"].every(k=>typeof body[k]==="string"&&isCanonicalId(body[k])))invalid("Invalid handover scope IDs");
      const centerId=parseCanonicalId<"center">(requiredString(body.centerId));
      await access.authorizeSurface(principal,"TOS",{centerId,targetStaffMemberId:principal.staffMemberId},proof);
      await access.authorize(principal,"student.arrival.manage",{centerId});
      const studentProfileId=parseCanonicalId<"student_profile">(requiredString(body.studentProfileId)),expectedVisitId=parseCanonicalId<"student_visit">(requiredString(body.expectedVisitId));
      if(method==="GET"){
        if(Object.keys(body).length!==4)invalid("Invalid pickup option scope");
        const raw=body.expectedVersion,version=requiredInteger(typeof raw==="string"&&/^[1-9][0-9]*$/.test(raw)?Number(raw):raw);
        const options=await new ReceptionHandover(env.DB).options({centerId,studentProfileId,visitId:expectedVisitId,visitVersion:version},new Date().toISOString());
        return{status:200,body:{data:{centerId,studentProfileId,visitId:expectedVisitId,visitVersion:version,options}},requestId:context.requestId};
      }
      if(Object.keys(body).length!==7)invalid("Invalid handover checkout scope");
      const pickupProof=decodePickupProof(body.pickupProof);
      const evidence=await commandReplayEvidence({method,path:"pinoria/house/check-out",idempotencyKey:request.idempotencyKey,body});
      return{status:200,body:{data:await pinoria.checkOut(operatorContext,{...evidence,studentProfileId,centerId,expectedVisitId,expectedVersion:requiredInteger(body.expectedVersion),checkedOutAt:requiredString(body.checkedOutAt),actorUserId:principal.userId,reason:requiredString(body.reason),pickupProof})},requestId:context.requestId};
    }
    const toppiResult=await dispatchToppiAttendanceTransport(env,operatorContext,access,principal,request);
    if(toppiResult)return{status:toppiResult.status,body:toppiResult.body,requestId:context.requestId};
    const result=await dispatchDayOfLearningTransport(env,operatorContext,access,principal,request,"TOS",(visit,center)=>scheduleGardenVisit(env.DB,operatorContext,visit,center,waitUntil));
    if(!result)notFound();
    return{status:result.status,body:result.body,requestId:context.requestId};
  }catch(error){
    const failure=error instanceof DomainError?error:new DomainError({code:ErrorCode.Internal,message:"TOS day-of learning operation failed",category:"internal",httpStatus:500,cause:error});
    return{status:failure.httpStatus,body:{error:{code:failure.code,message:failure.message,details:failure.details,requestId:context.requestId}},requestId:context.requestId};
  }
}
async function requirePinoriaLearnerCenterContext(
  db:D1Database,
  studentProfileId:ReturnType<typeof parseCanonicalId<"student_profile">>,
  centerId:ReturnType<typeof parseCanonicalId<"center">>,
  requireOpen:boolean,
):Promise<ReturnType<typeof parseCanonicalId<"student_visit">>>{
  const row=await db.prepare(`
    SELECT v.id FROM student_visits v
    JOIN student_profile_identity_view s ON s.id=v.student_profile_id
    WHERE v.student_profile_id=? AND v.center_id=? AND s.status='ACTIVE'
      AND (?=0 OR v.checked_out_at IS NULL)
    ORDER BY v.checked_in_at DESC,v.id DESC LIMIT 1
  `).bind(studentProfileId,centerId,requireOpen?1:0).first<{id:string}>();
  if(!row)throw new DomainError({code:ErrorCode.NotFound,message:"Learner is unavailable in the requested Center context",category:"not_found",httpStatus:404});
  return parseCanonicalId<"student_visit">(row.id);
}
async function requireReadinessEvidence(provider:PinoriaLearningEvidenceProvider,classroomDiaryId:ReturnType<typeof parseCanonicalId<"classroom_diary">>,studentProfileId:ReturnType<typeof parseCanonicalId<"student_profile">>,centerId:ReturnType<typeof parseCanonicalId<"center">>){const fact=await provider.activeDiary(classroomDiaryId);if(!fact||fact.studentProfileId!==studentProfileId||fact.centerId!==centerId)throw new DomainError({code:ErrorCode.PinoriaReadinessEvidenceInvalid,message:"Active learning evidence is unavailable in this learner and Center context",category:"conflict",httpStatus:409});return fact;}
function requiredPrincipalStaff(principal:AccessPrincipal){if(!principal.staffMemberId)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"A canonical StaffMember is required for this action",category:"forbidden",httpStatus:403});return principal.staffMemberId;}
function objectBody(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function requiredString(value:unknown):string{if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}
function requiredInteger(value:unknown):number{if(!Number.isSafeInteger(value)||Number(value)<1)invalid("Required integer is invalid");return Number(value);}
function optionalInteger(value:unknown):number|null{return value===undefined||value===null?null:requiredInteger(value);}
function optionalString(value:unknown):string|null{return value===undefined||value===null?null:requiredString(value);}
function activityAction(value:unknown):"DRAW_ONE"|"DRAW_FIVE"|"HATCH"|"ADVANCE_COMPANION_MATERIALIZATION"{const action=requiredString(value);if(action!=="DRAW_ONE"&&action!=="DRAW_FIVE"&&action!=="HATCH"&&action!=="ADVANCE_COMPANION_MATERIALIZATION")invalid("Unsupported Pinoria activity action");return action;}
function requiredNonNegativeInteger(value:unknown):number{if(!Number.isSafeInteger(value)||Number(value)<0)invalid("Required non-negative integer is invalid");return Number(value);}
function wardrobeLoadoutSlots(value:unknown):Record<PinoriaWardrobeSlot,ReturnType<typeof optionalVariantId>>{
  const slots=objectBody(value),keys=Object.keys(slots).sort(),expected=[...PINORIA_WARDROBE_SLOTS].sort();
  if(keys.length!==expected.length||keys.some((key,index)=>key!==expected[index]))invalid("Wardrobe loadout must contain the canonical eight slots");
  return Object.fromEntries(PINORIA_WARDROBE_SLOTS.map(slot=>[slot,optionalVariantId(slots[slot])])) as Record<PinoriaWardrobeSlot,ReturnType<typeof optionalVariantId>>;
}
function optionalVariantId(value:unknown){return value===undefined||value===null?null:parseCanonicalId<"pinoria_wearable_variant">(requiredString(value));}
function wardrobeGrantProvenance(value:unknown):"MVP_SEED"|"STAFF_GRANT"{const provenance=requiredString(value);if(provenance!=="MVP_SEED"&&provenance!=="STAFF_GRANT")invalid("Unsupported Wardrobe grant provenance");return provenance;}
function wishDrawCount(value:unknown):1|5{const count=requiredInteger(value);if(count!==1&&count!==5)invalid("Wish draw count must be 1 or 5");return count;}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function notFound():never{throw new DomainError({code:ErrorCode.NotFound,message:"TOS day-of learning operation not found",category:"not_found",httpStatus:404});}
