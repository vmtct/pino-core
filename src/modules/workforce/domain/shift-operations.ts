import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { CenterId } from "../../center/domain/center";
import type { TermWeekId } from "../../operating-cycle/domain/operating-cycle";

export type ShiftTemplateId = CanonicalId<"shift_template">;
export type AvailabilitySubmissionId = CanonicalId<"availability_submission">;
export type ShiftAssignmentId = CanonicalId<"shift_assignment">;
export type ShiftTimeBasis = "SHIFT_TEMPLATE" | "TEACHING_SESSIONS";
export type ShiftCoverageMode = "FULL_SHIFT" | "CLASSROOM_TIME" | "CUSTOM_RANGE";

export function parseShiftCoverageSource(value: string | null): Readonly<Record<string, unknown>> | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface ShiftTemplate {
  id: ShiftTemplateId;
  scopeType: "GLOBAL" | "CENTER";
  centerId: CenterId | null;
  code: string;
  displayLabel: string;
  startLocalTime: string;
  endLocalTime: string;
  status: "ACTIVE" | "INACTIVE";
  createdAt: string;
  updatedAt: string;
}

export interface AvailabilityItem {
  workDate: string;
  shiftTemplateId: ShiftTemplateId;
}

export interface AvailabilitySubmission {
  id: AvailabilitySubmissionId;
  staffMemberId: CanonicalId<"staff_member">;
  centerId: CenterId;
  termWeekId: TermWeekId;
  status: "DRAFT" | "SUBMITTED" | "VOIDED";
  version: number;
  submittedAt: string | null;
  voidedAt: string | null;
  voidedByUserId: CanonicalId<"access_user"> | null;
  voidReason: string | null;
  createdAt: string;
  updatedAt: string;
  items: AvailabilityItem[];
}

export interface StaffShiftAssignment {
  id: ShiftAssignmentId;
  staffMemberId: CanonicalId<"staff_member">;
  centerId: CenterId;
  workDate: string;
  shiftTemplateId: ShiftTemplateId;
  note?: string | null;
  timeBasis: ShiftTimeBasis;
  coverageMode: ShiftCoverageMode;
  effectiveStartLocal: string | null;
  effectiveEndLocal: string | null;
  coverageSource: Readonly<Record<string, unknown>> | null;
  coverageDecidedByUserId: CanonicalId<"access_user"> | null;
  coverageDecidedAt: string | null;
  termWeekId: TermWeekId | null;
  status: "ACTIVE" | "CANCELLED";
  assignedByUserId: CanonicalId<"access_user">;
  assignedAt: string;
  cancelledByUserId: CanonicalId<"access_user"> | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  replacesAssignmentId: ShiftAssignmentId | null;
  sourceKind?: "UNSCHEDULED_CHECKIN_EXCEPTION" | null;
  sourceId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TermWeekContext {
  scopeType?: "CENTER" | "GLOBAL";
  id: TermWeekId;
  centerId: CenterId;
  startDate: string;
  endDate: string;
}

export interface TermWeekContextProvider {
  getTermWeekContext(termWeekId: TermWeekId): Promise<TermWeekContext | null>;
}