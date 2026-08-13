import type { RequestContext } from "../../app/request-context";
import { createCanonicalId, type CanonicalId } from "../ids/canonical-id";
import type { AuditEvent } from "./audit-event";

export function createAuditEvent(
  context: RequestContext,
  action: string,
  subjectType: string,
  subjectId: CanonicalId | null,
  payload: Readonly<Record<string, unknown>> = {},
  actor: { type: string; id: CanonicalId | null } = { type: "system", id: null },
  occurredAt = new Date().toISOString(),
): AuditEvent {
  return {
    id: createCanonicalId<"audit_event">(),
    occurredAt,
    requestId: context.requestId,
    actorType: actor.type,
    actorId: actor.id,
    action,
    subjectType,
    subjectId,
    outcome: "succeeded",
    environment: context.environment,
    payload,
    schemaVersion: 1,
  };
}

