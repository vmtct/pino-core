import type { CanonicalId } from "../platform/ids/canonical-id";
import { createCanonicalId } from "../platform/ids/canonical-id";
import type { AppEnvironment } from "../platform/audit/audit-event";

export interface RequestContext {
  requestId: CanonicalId<"request">;
  environment: AppEnvironment;
  actor?: FounderActorContext | AccessActorContext;
}

export interface FounderActorContext {
  actorType: "founder";
  subject: string;
  email?: string;
}

export interface AccessActorContext {
  actorType:"user";
  actorId:CanonicalId<"access_user">;
  subject:string;
  email?:string;
}

export function createRequestContext(environment: string): RequestContext {
  if (!isEnvironment(environment)) throw new Error(`Unsupported APP_ENV: ${environment}`);
  return { requestId: createCanonicalId<"request">(), environment };
}

export function createFounderRequestContext(environment: string, actor: FounderActorContext): RequestContext {
  return { ...createRequestContext(environment), actor };
}

function isEnvironment(value: string): value is AppEnvironment {
  return value === "development" || value === "staging" || value === "production";
}

