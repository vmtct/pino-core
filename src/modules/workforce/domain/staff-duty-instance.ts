import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { CenterId } from "../../center/domain/center";
import type { LearningSpaceId, RunningClassId } from "../../delivery/domain/topology";
import type { ShiftAssignmentId } from "./shift-operations";
import type { RunningClassResponsibilityId } from "./shift-role-assignment";

export type StaffDutyInstanceId = CanonicalId<"staff_duty_instance">;
export type StaffDutyInstanceSourceId = CanonicalId<"staff_duty_instance_source">;
export type StaffDutyInstanceTargetType = "SPACE";
export type StaffDutyInstanceDedupeScope = "SHIFT_SPACE";

export interface StaffDutyInstanceSource {
  id: StaffDutyInstanceSourceId;
  dutyInstanceId: StaffDutyInstanceId;
  responsibilityId: RunningClassResponsibilityId;
  runningClassId: RunningClassId;
  rootSessionId: CanonicalId<"session">;
  sessionId: CanonicalId<"session">;
  learningSpaceId: LearningSpaceId;
  createdAt: string;
}

export interface StaffDutyInstance {
  id: StaffDutyInstanceId;
  shiftAssignmentId: ShiftAssignmentId;
  staffMemberId: CanonicalId<"staff_member">;
  centerId: CenterId;
  workDate: string;
  definitionRef: string;
  targetType: StaffDutyInstanceTargetType;
  targetId: LearningSpaceId;
  dedupeScope: StaffDutyInstanceDedupeScope;
  createdByUserId: CanonicalId<"access_user">;
  createdAt: string;
  sources: readonly StaffDutyInstanceSource[];
}
