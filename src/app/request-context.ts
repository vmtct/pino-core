import type { CanonicalId } from "../platform/ids/canonical-id";
import { createCanonicalId } from "../platform/ids/canonical-id";
import type { AppEnvironment } from "../platform/audit/audit-event";

export interface RequestContext {
  requestId: CanonicalId<"request">;
  environment: AppEnvironment;
  actor?: FounderActorContext | AccessActorContext | PublicAnonymousActorContext | ParentActorContext;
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
  support?: {
    sessionId: CanonicalId<"support_session">;
    mode: "VIEW" | "ACT";
    subjectUserId: CanonicalId<"access_user">;
    subjectStaffMemberId: CanonicalId<"staff_member"> | null;
  };
}

export interface PublicAnonymousActorContext {
  actorType: "public_anonymous";
}

export interface ParentActorContext {
  actorType: "parent_user";
  actorId: CanonicalId<"parent_user">;
  sessionId: CanonicalId<"parent_auth_session">;
}

export function createRequestContext(environment: string): RequestContext {
  if (!isEnvironment(environment)) throw new Error(`Unsupported APP_ENV: ${environment}`);
  return { requestId: createCanonicalId<"request">(), environment };
}

export function createFounderRequestContext(environment: string, actor: FounderActorContext): RequestContext {
  return { ...createRequestContext(environment), actor };
}

export function asPublicAnonymousRequestContext(context: RequestContext): RequestContext {
  return { requestId: context.requestId, environment: context.environment, actor: { actorType: "public_anonymous" } };
}

export function asParentRequestContext(
  context: RequestContext,
  actor: Omit<ParentActorContext, "actorType">,
): RequestContext {
  return { requestId: context.requestId, environment: context.environment, actor: { actorType: "parent_user", ...actor } };
}

function isEnvironment(value: string): value is AppEnvironment {
  return value === "development" || value === "staging" || value === "production";
}

