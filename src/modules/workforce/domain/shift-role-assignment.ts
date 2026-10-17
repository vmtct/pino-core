import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { CenterId } from "../../center/domain/center";
import type { ShiftAssignmentId } from "./shift-operations";
import type { SessionLearningOwner } from "../../participation/domain/session-learning-owner";

export type ShiftRoleAssignmentId = CanonicalId<"shift_role_assignment">;
export type RunningClassResponsibilityId = CanonicalId<"running_class_responsibility">;
export type ShiftOperationalRole = "FRONT_DESK" | "SHIFT_LEADER" | "TEACHER";
export type ShiftRoleTargetType = "CENTER" | "SESSION";

export interface ShiftRoleAssignment {
  id: ShiftRoleAssignmentId;
  shiftAssignmentId: ShiftAssignmentId;
  roleType: ShiftOperationalRole;
  targetType: ShiftRoleTargetType;
  targetId: CanonicalId;
  status: "ACTIVE" | "CANCELLED";
  version: number;
  assignedByUserId: CanonicalId<"access_user">;
  assignedAt: string;
  cancelledByUserId: CanonicalId<"access_user"> | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RunningClassOperationalResponsibility {
  id: RunningClassResponsibilityId;
  shiftAssignmentId: ShiftAssignmentId;
  roleType: "TEACHER" | "TEACHING_ASSISTANT";
  runningClassId: CanonicalId<"running_class">;
  status: "ACTIVE" | "CANCELLED";
  version: number;
  assignedByUserId: CanonicalId<"access_user">;
  assignedAt: string;
  cancelledByUserId: CanonicalId<"access_user"> | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkforceTeachingSessionOption {
  id: CanonicalId<"session">;
  centerId: CenterId;
  runningClassId: CanonicalId<"running_class"> | null;
  runningClassDisplayName: string | null;
  localDate: string;
  scheduledStartsLocal: string;
  scheduledEndsLocal: string;
  status: string;
  learningOwner: SessionLearningOwner | null;
  canAssignLearningOwner: boolean;
}

export type LegacyTeacherSessionRolePlan = {
  roleType: "TEACHER";
  sessionId: CanonicalId<"session">;
  makeLearningOwner: boolean;
  expectedLearningOwnerVersion?: number;
  learningOwnerHandoffReason?: string | null;
};

export type RunningClassOperationalRolePlan = {
  roleType: "TEACHER" | "TEACHING_ASSISTANT";
  runningClassId: CanonicalId<"running_class">;
};

export type OperationalRolePlan =
  | { roleType: "FRONT_DESK" | "SHIFT_LEADER" }
  | LegacyTeacherSessionRolePlan
  | RunningClassOperationalRolePlan;
