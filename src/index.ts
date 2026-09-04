import { handleRequest } from "./app/create-app";
import { WorkerEntrypoint } from "cloudflare:workers";
import { executeFounderRequest, type FounderRequest, type FounderResponse } from "./transport/founder/founder-transport";
import { asPublicAnonymousRequestContext, createRequestContext, type FounderActorContext } from "./app/request-context";
import { StaffRegistrationService, type StaffRegistrationPublicIntakeState, type StaffRegistrationSubmissionInput } from "./app/staff-registration-service";
import { executeWorkforceRequest,executeWorkforceStaffPinRequest, type WorkforceRequest, type WorkforceResponse, type WorkforceTransportContext } from "./transport/workforce/workforce-transport";
import { executeWorkforcePlanningRequest, type WorkforcePlanningRequest, type WorkforcePlanningResponse } from "./transport/workforce/workforce-planning-transport";
import { executeWorkforceTrainingRequest, type WorkforceTrainingRequest, type WorkforceTrainingResponse } from "./transport/workforce/workforce-training-transport";
import type { VerifiedAccessIdentity } from "./modules/access-control/domain/types";
import { executeBoAccessRequest, type BoAccessRequest, type BoAccessResponse } from "./transport/bo/bo-transport";
import {executeTosLearningRequest,executeTosLearningStaffPinRequest,type TosLearningRequest,type TosLearningResponse} from "./transport/tos/tos-transport";
import {getStaffPinStatus,loginStaffPin,logoutStaffPin,rotateStaffPin,type StaffPinResponse} from "./transport/tos/staff-pin-transport";
import {PinoriaHouseService} from "./modules/pinoria/application/pinoria-house-service";
import {PinoriaWishTvRevealService} from "./modules/wish/application/pinoria-wish-tv-reveal-service";
import {PinoriaTvPresentationService} from "./modules/pinoria/application/pinoria-tv-presentation-service";
import {parseCanonicalId} from "./platform/ids/canonical-id";
import { executeZaloOaOperatorRequest, type ZaloOaOperatorRequest, type ZaloOaOperatorResponse } from "./transport/operations/zalo-oa-operations";
import { executeParentMemberHttpRequest } from "./transport/member/member-http-transport";
import { executeFamilyProgramSummaryRead, type FamilyProgramSummaryReadRequest } from "./transport/integrations/family-program-summary-transport";
import type { FamilyProgramSummaryProjection } from "./modules/family-program-summary/domain/family-program-summary";
import { issueToppiParentHandoff, redeemPinerHandoff, type PinerHandoffIssueRequest, type PinerHandoffRedeemRequest } from "./transport/integrations/piner-handoff-transport";
import type { PinerHandoffIssuance, PinerHandoffRedemption } from "./modules/identity/domain/piner-handoff";
import { PinoriaPlsLedgerService } from "./modules/pinoria/application/pinoria-pls-ledger-service";
import { executeCenterNetworkHeartbeat, type CenterNetworkHeartbeatRequest, type CenterNetworkHeartbeatResponse } from "./transport/workforce/center-network-presence-transport";

export default {
  async fetch(request, env): Promise<Response> {
    return handleRequest(request, env);
  },
} satisfies ExportedHandler<Env>;

export class FounderControlPlane extends WorkerEntrypoint<Env> {
  async execute(request: FounderRequest, actor: FounderActorContext): Promise<FounderResponse> {
    return executeFounderRequest(this.env, request, actor);
  }
}

export class WorkforceNetworkPresenceControlPlane extends WorkerEntrypoint<Env> {
  async heartbeat(request: CenterNetworkHeartbeatRequest): Promise<CenterNetworkHeartbeatResponse> {
    return executeCenterNetworkHeartbeat(this.env, request);
  }
}

export class WorkforceControlPlane extends WorkerEntrypoint<Env> {
  async execute(request: WorkforceRequest, identity: VerifiedAccessIdentity, transport: WorkforceTransportContext = {}): Promise<WorkforceResponse> {
    return executeWorkforceRequest(this.env, request, identity, transport);
  }
  async executeWithStaffPin(request:WorkforceRequest,token:string,transport:WorkforceTransportContext={}):Promise<WorkforceResponse>{return executeWorkforceStaffPinRequest(this.env,request,token,transport);}
  async executePlanning(request: WorkforcePlanningRequest, identity: VerifiedAccessIdentity): Promise<WorkforcePlanningResponse> {
    return executeWorkforcePlanningRequest(this.env, request, identity);
  }
  async executeTraining(request: WorkforceTrainingRequest, identity: VerifiedAccessIdentity): Promise<WorkforceTrainingResponse> {
    return executeWorkforceTrainingRequest(this.env, request, identity);
  }
}

export class StaffRegistrationControlPlane extends WorkerEntrypoint<Env> {
  async status(): Promise<StaffRegistrationPublicIntakeState> {
    return new StaffRegistrationService(this.env.DB, this.env.STAFF_PIN_PEPPER).publicIntakeState();
  }
  async submit(input: StaffRegistrationSubmissionInput): Promise<{ status: "PENDING" }> {
    const context = asPublicAnonymousRequestContext(createRequestContext(this.env.APP_ENV));
    const env = this.env as Env & { STAFF_REGISTRATION_PII_KEY?: string };
    return new StaffRegistrationService(this.env.DB, this.env.STAFF_PIN_PEPPER, env.STAFF_REGISTRATION_PII_KEY, this.env.STAFF_DOCUMENTS).submitPublic(context, input);
  }
}

export class BoAccessControlPlane extends WorkerEntrypoint<Env> {
  async execute(request: BoAccessRequest, identity: VerifiedAccessIdentity): Promise<BoAccessResponse> {
    return executeBoAccessRequest(this.env, request, identity);
  }
}

export class TosLearningControlPlane extends WorkerEntrypoint<Env>{
  async execute(request:TosLearningRequest,identity:VerifiedAccessIdentity):Promise<TosLearningResponse>{return executeTosLearningRequest(this.env,request,identity);}
  async executeWithStaffPin(request:TosLearningRequest,token:string):Promise<TosLearningResponse>{return executeTosLearningStaffPinRequest(this.env,request,token);}
}

export class StaffPinControlPlane extends WorkerEntrypoint<Env>{
  async login(input:{loginIdentifier:string;pin:string}):Promise<StaffPinResponse>{return loginStaffPin(this.env,input);}
  async status(identity:VerifiedAccessIdentity):Promise<StaffPinResponse>{return getStaffPinStatus(this.env,identity);}
  async rotate(identity:VerifiedAccessIdentity,input:{currentPin:string;pin:string}):Promise<StaffPinResponse>{return rotateStaffPin(this.env,identity,input);}
  async logout(token:string):Promise<StaffPinResponse>{return logoutStaffPin(this.env,token);}
}

export class PinoriaTvControlPlane extends WorkerEntrypoint<Env>{
  async snapshot(centerId:string){return new PinoriaHouseService(this.env.DB).snapshot(parseCanonicalId<"center">(centerId));}
  async events(centerId:string,after:number,limit?:number){return new PinoriaHouseService(this.env.DB).events(parseCanonicalId<"center">(centerId),after,limit);}
  async claimPresentation(centerId:string){return new PinoriaTvPresentationService(this.env.DB).claim(parseCanonicalId<"center">(centerId));}
  async completePresentation(centerId:string,presentationId:string){return new PinoriaTvPresentationService(this.env.DB).complete(parseCanonicalId<"center">(centerId),presentationId);}
  async claimWishReveal(centerId:string){return new PinoriaWishTvRevealService(this.env.DB).claim(parseCanonicalId<"center">(centerId));}
  async completeWishReveal(centerId:string,revealId:string){return new PinoriaWishTvRevealService(this.env.DB).complete(parseCanonicalId<"center">(centerId),parseCanonicalId<"pinoria_wish_outbox_event">(revealId));}
}

export class ZaloOaOperationsControlPlane extends WorkerEntrypoint<Env> {
  async execute(request: ZaloOaOperatorRequest): Promise<ZaloOaOperatorResponse> {
    return executeZaloOaOperatorRequest(this.env, request);
  }
}

export class ParentMemberControlPlane extends WorkerEntrypoint<Env> {
  override async fetch(request: Request): Promise<Response> {
    return executeParentMemberHttpRequest(this.env, request);
  }
}

export class PinerHandoffControlPlane extends WorkerEntrypoint<Env> {
  async issueToppiParentHandoff(request: PinerHandoffIssueRequest): Promise<PinerHandoffIssuance> { return issueToppiParentHandoff(this.env, request); }
  async redeemPinerHandoff(request: PinerHandoffRedeemRequest): Promise<PinerHandoffRedemption> { return redeemPinerHandoff(this.env, request); }
}

export class FamilyProgramSummaryControlPlane extends WorkerEntrypoint<Env> {
  async readStudentProgramSummary(request: FamilyProgramSummaryReadRequest): Promise<FamilyProgramSummaryProjection> {
    return executeFamilyProgramSummaryRead(this.env, request);
  }
}

export class ToppiRewardControlPlane extends WorkerEntrypoint<Env> {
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