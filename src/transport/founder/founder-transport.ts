import type { FounderActorContext } from "../../app/request-context";
import { createFounderRequestContext } from "../../app/request-context";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";

export interface FounderRequest { method: string; path: string; body?: unknown; idempotencyKey?: string }
export interface FounderResponse { status: number; body: unknown; requestId: string }

export function executeFounderRequest(env: Env, request: FounderRequest, actor: FounderActorContext): Promise<FounderResponse> {
  const context = createFounderRequestContext(env.APP_ENV, validateActor(actor));
  void request;
  try {
    dispatch();
  } catch (error) {
    const failure = error instanceof DomainError ? error : new DomainError({ code: ErrorCode.Internal, message: "An unexpected error occurred", category: "internal", httpStatus: 500, cause: error });
    return Promise.resolve({ status: failure.httpStatus, body: { error: { code: failure.code, message: failure.message, requestId: context.requestId } }, requestId: context.requestId });
  }
}

function dispatch(): never {
  throw new DomainError({
    code: ErrorCode.LearnerDeliveryUnavailable,
    message: "Learner and delivery operations are unavailable during the greenfield rebase",
    category: "infrastructure",
    httpStatus: 503,
  });
}

function validateActor(actor:FounderActorContext):FounderActorContext { if(actor?.actorType!=="founder"||typeof actor.subject!=="string"||!actor.subject.trim())throw new DomainError({code:ErrorCode.Unauthorized,message:"Founder actor is required",category:"unauthorized",httpStatus:401});return actor; }
