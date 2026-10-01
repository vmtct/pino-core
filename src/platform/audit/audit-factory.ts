import type { RequestContext } from "../../app/request-context";
import { createCanonicalId, type CanonicalId } from "../ids/canonical-id";
import type { AuditEvent } from "./audit-event";

export function createAuditEvent(
  context: RequestContext,
  action: string,
  subjectType: string,
  subjectId: CanonicalId | null,
  payload: Readonly<Record<string, unknown>> = {},
  actor: { type: string; id: CanonicalId | null } = context.actor
    ? { type: context.actor.actorType, id: context.actor.actorType === "user" || context.actor.actorType === "parent_user" ? context.actor.actorId : null }
    : { type: "system", id: null },
  occurredAt = new Date().toISOString(),
): AuditEvent {
  const support = context.actor?.actorType === "user" ? context.actor.support : undefined;
  const effectiveActor = support && context.actor?.actorType === "user"
    ? { type: "user", id: context.actor.actorId }
    : actor;
  return {
    id: createCanonicalId<"audit_event">(),
    occurredAt,
    requestId: context.requestId,
    actorType: effectiveActor.type,
    actorId: effectiveActor.id,
    action,
    subjectType,
    subjectId,
    outcome: "succeeded",
    environment: context.environment,
    payload: context.actor && (context.actor.actorType === "founder" || context.actor.actorType === "user")
      ? {
          ...payload,
          actorSubject: context.actor.subject,
          ...(context.actor.email ? { actorEmail: context.actor.email } : {}),
          ...(support ? {
            supportSessionId: support.sessionId,
            supportMode: support.mode,
            supportSubjectUserId: support.subjectUserId,
            supportSubjectStaffMemberId: support.subjectStaffMemberId,
          } : {}),
        }
      : payload,
    schemaVersion: 1,
  };
}

