import { handleRequest } from "./app/create-app";
import { WorkerEntrypoint } from "cloudflare:workers";
import { executeFounderRequest, type FounderRequest, type FounderResponse } from "./transport/founder/founder-transport";
import type { FounderActorContext } from "./app/request-context";
import { executeWorkforceRequest, type WorkforceRequest, type WorkforceResponse } from "./transport/workforce/workforce-transport";
import type { VerifiedAccessIdentity } from "./modules/access-control/domain/types";
import { executeBoAccessRequest, type BoAccessRequest, type BoAccessResponse } from "./transport/bo/bo-transport";
import {executeTosLearningRequest,type TosLearningRequest,type TosLearningResponse} from "./transport/tos/tos-transport";
import { executeZaloOaOperatorRequest, type ZaloOaOperatorRequest, type ZaloOaOperatorResponse } from "./transport/operations/zalo-oa-operations";
import { executeParentMemberHttpRequest } from "./transport/member/member-http-transport";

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

export class WorkforceControlPlane extends WorkerEntrypoint<Env> {
  async execute(request: WorkforceRequest, identity: VerifiedAccessIdentity): Promise<WorkforceResponse> {
    return executeWorkforceRequest(this.env, request, identity);
  }
}

export class BoAccessControlPlane extends WorkerEntrypoint<Env> {
  async execute(request: BoAccessRequest, identity: VerifiedAccessIdentity): Promise<BoAccessResponse> {
    return executeBoAccessRequest(this.env, request, identity);
  }
}

export class TosLearningControlPlane extends WorkerEntrypoint<Env>{
  async execute(request:TosLearningRequest,identity:VerifiedAccessIdentity):Promise<TosLearningResponse>{return executeTosLearningRequest(this.env,request,identity);}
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
