import type {CanonicalId} from "../../../platform/ids/canonical-id";

export type SessionLearningOwnerAssignmentSource="OPERATOR"|"MIGRATION";

export interface SessionLearningOwner {
  sessionId:CanonicalId<"session">;
  staffMemberId:CanonicalId<"staff_member">;
  assignedAt:string;
  assignedByUserId:CanonicalId<"access_user">|null;
  assignmentSource:SessionLearningOwnerAssignmentSource;
  changeReason:string|null;
  updatedAt:string;
  version:number;
}

export interface SessionLearningOwnerCommand {
  staffMemberId:CanonicalId<"staff_member">;
  actorUserId:CanonicalId<"access_user">;
  expectedVersion?:number;
  reason?:string|null;
  idempotencyKeyHash:string;
  requestFingerprint:string;
}
