import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

export interface AttendanceEvidence {
  reference: string;
  type: string;
  provenance: string;
  studentId: CanonicalId<"student">;
  occurredAt: string;
  attended: boolean;
  onPremise: boolean;
  trialEligible: boolean;
}

export interface AttendanceEvidencePort {
  get(reference: string, studentId: CanonicalId<"student">): Promise<AttendanceEvidence | null>;
}

export function requireEligibleAttendance(evidence: AttendanceEvidence | null, studentId: CanonicalId<"student">): AttendanceEvidence {
  if (evidence === null || evidence.studentId !== studentId || !evidence.attended || !evidence.onPremise || !evidence.trialEligible) {
    throw new DomainError({ code: ErrorCode.AttendanceNotEligible, message: "Eligible on-premise attendance evidence is required", category: "forbidden", httpStatus: 403 });
  }
  return evidence;
}
