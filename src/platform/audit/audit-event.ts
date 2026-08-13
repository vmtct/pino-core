import type { CanonicalId } from "../ids/canonical-id";

export type AuditOutcome = "succeeded" | "failed" | "denied";
export type AppEnvironment = "development" | "staging" | "production";

export interface AuditEvent {
  id: CanonicalId<"audit_event">;
  occurredAt: string;
  requestId: CanonicalId<"request">;
  actorType: string;
  actorId: CanonicalId | null;
  action: string;
  subjectType: string;
  subjectId: CanonicalId | null;
  outcome: AuditOutcome;
  environment: AppEnvironment;
  payload: Readonly<Record<string, unknown>>;
  schemaVersion: number;
}

