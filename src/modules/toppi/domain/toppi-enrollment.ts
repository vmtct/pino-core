import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

export const TOPPI_PROGRAMS = ["CONFIDENT_COMMUNICATION", "LANGUAGE_FOUNDATION"] as const;
export type ToppiProgramCode = (typeof TOPPI_PROGRAMS)[number];
export type ToppiProgramId = CanonicalId<"toppi_program">;

export interface ToppiProgramDefinition {
  id: ToppiProgramId;
  code: ToppiProgramCode;
}

export const TOPPI_PROGRAM_DEFINITIONS: readonly [ToppiProgramDefinition, ToppiProgramDefinition] = [
  { id: parseCanonicalId<"toppi_program">("01991a2b-3c4d-7e5f-8a6b-1029384756ab"), code: "CONFIDENT_COMMUNICATION" },
  { id: parseCanonicalId<"toppi_program">("01991a2b-3c4e-7d5c-9b8a-badc0ffee123"), code: "LANGUAGE_FOUNDATION" },
];

export function findToppiProgramById(id: ToppiProgramId): ToppiProgramDefinition|undefined {
  return TOPPI_PROGRAM_DEFINITIONS.find((definition) => definition.id === id);
}

export function findToppiProgramByCode(code: ToppiProgramCode): ToppiProgramDefinition|undefined {
  return TOPPI_PROGRAM_DEFINITIONS.find((definition) => definition.code === code);
}

export type ToppiLevel = 1|2|3|4|5|6|7|8|9|10;
export type ToppiProgramStage = "SPARK"|"CONNECT"|"PRESENT"|"CORE"|"EXPAND"|"MASTER";
export type ToppiInstructionalBand = "FOUNDATION"|"DEVELOPMENT";
export type ToppiEnrollmentLifecycle = "DRAFT"|"ACTIVE"|"COMPLETED"|"CANCELLED";
export type ToppiPackageStatus = "DRAFT"|"ACTIVE"|"COMPLETED"|"CANCELLED"|"SUPERSEDED";
export type ToppiSlotStatus = "ACTIVE"|"INACTIVE"|"ARCHIVED";

export type ToppiDeliverySlotId = CanonicalId<"toppi_delivery_slot">;
export type ToppiEnrollmentId = CanonicalId<"toppi_enrollment">;
export type ToppiLevelPackageId = CanonicalId<"toppi_level_package">;
export type ToppiEnrollmentPlacementId = CanonicalId<"toppi_enrollment_placement">;

export interface ToppiDeliverySlot {
  id: ToppiDeliverySlotId;
  centerId: CanonicalId<"center">;
  displayName: string;
  weekdayIso: number;
  startsLocal: string;
  endsLocal: string;
  capacity: number;
  status: ToppiSlotStatus;
  occupied: number;
  available: number;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface ToppiEnrollmentProjection {
  id: ToppiEnrollmentId;
  student: {
    id: CanonicalId<"student_profile">;
    displayName: string;
    birthYear: number|null;
    birthMonth: number|null;
    birthPrecision: string;
    guardianSummary: { activeCount: number; primaryDisplayName: string|null };
  };
  centerId: CanonicalId<"center">;
  program: ToppiProgramCode;
  stage: ToppiProgramStage;
  instructionalBand: ToppiInstructionalBand;
  level: ToppiLevel;
  lifecycle: ToppiEnrollmentLifecycle;
  serviceStartsOnLocalDate: string|null;
  revision: number;
  package: {
    id: ToppiLevelPackageId;
    status: ToppiPackageStatus;
    standardUnits: 12;
    weeklyCommitment: 1;
    purchasedUnits: number;
    consumedUnits: number;
    remainingUnits: number;
    unitProgress: number;
    commercialReference: string|null;
    revision: number;
  };
  currentPlacement: null|{
    id: ToppiEnrollmentPlacementId;
    slot: ToppiDeliverySlot;
    effectiveFromLocalDate: string;
    effectiveUntilExclusiveLocalDate: string|null;
    revision: number;
  };
  predecessorEnrollmentId: ToppiEnrollmentId|null;
  successorEnrollmentId: ToppiEnrollmentId|null;
  nextEligibleLevel: ToppiLevel|null;
  renewalState: "NOT_ELIGIBLE"|"ELIGIBLE"|"DRAFT_PREPARED"|"PROGRAM_COMPLETE";
  projectedCompletionLocalDate: string|null;
  createdAt: string;
  updatedAt: string;
}

export function parseToppiProgram(value: unknown): ToppiProgramCode {
  if (value === "CONFIDENT_COMMUNICATION" || value === "LANGUAGE_FOUNDATION") return value;
  throw new DomainError({ code: ErrorCode.ToppiProgramInvalid, message: "Toppi Program is invalid", category: "validation", httpStatus: 400 });
}

export function parseToppiLevel(value: unknown): ToppiLevel {
  if (Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 10) return Number(value) as ToppiLevel;
  throw new DomainError({ code: ErrorCode.ToppiLevelInvalid, message: "Toppi Level must be between 1 and 10", category: "validation", httpStatus: 400 });
}

export function deriveToppiProgramStage(program: ToppiProgramCode, level: ToppiLevel): ToppiProgramStage {
  if (program === "CONFIDENT_COMMUNICATION") return level <= 3 ? "SPARK" : level <= 6 ? "CONNECT" : "PRESENT";
  return level <= 3 ? "CORE" : level <= 6 ? "EXPAND" : "MASTER";
}

export function deriveToppiInstructionalBand(level: ToppiLevel): ToppiInstructionalBand {
  return level <= 5 ? "FOUNDATION" : "DEVELOPMENT";
}

export function successorToppiLevel(level: ToppiLevel): ToppiLevel|null {
  return level === 10 ? null : (level + 1) as ToppiLevel;
}

export function canonicalToppiLocalDate(value: string, field: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw new DomainError({ code: ErrorCode.ToppiPlacementIntervalInvalid, message: "Toppi effective date is invalid", category: "validation", httpStatus: 400, details: { field } });
  }
  return value;
}

export function canonicalToppiInstant(value: string, field: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) {
    throw new DomainError({ code: ErrorCode.InvalidInput, message: "Toppi effective time is invalid", category: "validation", httpStatus: 400, details: { field } });
  }
  return value;
}
