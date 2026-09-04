import type { CanonicalId } from "../../../platform/ids/canonical-id";

export type TrainingModuleId = CanonicalId<"workforce_training_module">;
export type TrainingModuleVersionId = CanonicalId<"workforce_training_module_version">;
export type TrainingAssignmentId = CanonicalId<"workforce_training_assignment">;
export type TrainingAssessmentResultId = CanonicalId<"workforce_training_assessment_result">;
export type TrainingSignOffId = CanonicalId<"workforce_training_signoff">;
export type StaffQualificationId = CanonicalId<"workforce_staff_qualification">;

export type TrainingModuleStatus = "DRAFT" | "PUBLISHED" | "RETIRED";
export type TrainingVersionStatus = "DRAFT" | "PUBLISHED";
export type TrainingAssignmentStatus = "ASSIGNED" | "IN_PROGRESS" | "COMPLETION_PENDING" | "COMPLETED";
export type QualificationStatus = "ACTIVE" | "EXPIRED" | "REVOKED";

export interface TrainingLesson {
  key: string;
  title: string;
  kind: "READ" | "CHECKLIST" | "QUIZ";
  estimatedMinutes: number | null;
}

export interface TrainingModuleVersion {
  id: TrainingModuleVersionId;
  moduleId: TrainingModuleId;
  versionNumber: number;
  status: TrainingVersionStatus;
  title: string;
  summary: string | null;
  track: string | null;
  lessons: TrainingLesson[];
  assessmentThreshold: number | null;
  requiresSignoff: boolean;
  qualificationCode: string | null;
  policyReference: string | null;
  revision: number;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TrainingModule {
  id: TrainingModuleId;
  moduleKey: string;
  status: TrainingModuleStatus;
  createdAt: string;
  updatedAt: string;
  versions: TrainingModuleVersion[];
}

export interface TrainingAssignment {
  id: TrainingAssignmentId;
  staffMemberId: CanonicalId<"staff_member">;
  moduleVersionId: TrainingModuleVersionId;
  status: TrainingAssignmentStatus;
  dueDate: string | null;
  assignmentReason: string;
  assignedAt: string;
  completedAt: string | null;
  updatedAt: string;
}

export interface StaffQualification {
  id: StaffQualificationId;
  staffMemberId: CanonicalId<"staff_member">;
  qualificationCode: string;
  sourceAssignmentId: TrainingAssignmentId;
  status: QualificationStatus;
  grantedAt: string;
  expiresAt: string | null;
}

export interface TrainingAssignmentDetail {
  assignment: TrainingAssignment;
  version: TrainingModuleVersion;
  completedLessonKeys: string[];
  latestAssessment: { score: number; passed: boolean; attemptedAt: string } | null;
  signOff: { signedOffByUserId: CanonicalId<"access_user">; note: string | null; signedOffAt: string } | null;
  qualification: StaffQualification | null;
}

export interface TrainingReplayEvidence {
  idempotencyKeyHash: string;
  requestFingerprint: string;
}
