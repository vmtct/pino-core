import type { RequestContext } from "../../../app/request-context";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { CommandReplayEvidence } from "../../../transport/command-replay-evidence";
import type {
  ToppiDeliverySlot,
  ToppiDeliverySlotId,
  ToppiEnrollmentId,
  ToppiEnrollmentLifecycle,
  ToppiEnrollmentPlacementId,
  ToppiLevel,
  ToppiLevelPackageId,
  ToppiPackageStatus,
  ToppiProgramCode,
} from "../domain/toppi-enrollment";

export type ToppiEnrollmentReplayCommand = "CREATE"|"ACTIVATE"|"PLACE"|"TRANSFER"|"RENEW";
export interface ToppiReplayProbe extends CommandReplayEvidence { actorUserId: CanonicalId<"access_user">; }

export interface ToppiEnrollmentRecord {
  id: ToppiEnrollmentId;
  studentProfileId: CanonicalId<"student_profile">;
  centerId: CanonicalId<"center">;
  program: ToppiProgramCode;
  level: ToppiLevel;
  lifecycle: ToppiEnrollmentLifecycle;
  predecessorEnrollmentId: ToppiEnrollmentId|null;
  successorEnrollmentId: ToppiEnrollmentId|null;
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
  createdAt: string;
  updatedAt: string;
}

interface CommandBase extends CommandReplayEvidence {
  context: RequestContext;
  actorUserId: CanonicalId<"access_user">;
}

export interface CreateToppiSlotRecord extends CommandBase {
  centerId: CanonicalId<"center">;
  displayName: string;
  weekdayIso: number;
  startsLocal: string;
  endsLocal: string;
  capacity: number;
}

export interface CreateToppiEnrollmentRecord extends CommandBase {
  studentProfileId: CanonicalId<"student_profile">;
  centerId: CanonicalId<"center">;
  program: ToppiProgramCode;
  level: ToppiLevel;
  eligibilityCheckedAt: string;
  commercialReference: string|null;
  placement: null|{ deliverySlotId: ToppiDeliverySlotId; effectiveFromLocalDate: string };
}

export interface ActivateToppiEnrollmentRecord extends CommandBase {
  centerId: CanonicalId<"center">;
  studentProfileId: CanonicalId<"student_profile">;
  program: ToppiProgramCode;
  level: ToppiLevel;
  enrollmentId: ToppiEnrollmentId;
  packageId: ToppiLevelPackageId;
  expectedRevision: number;
  serviceStartsOnLocalDate: string;
}

export interface PlaceToppiEnrollmentRecord extends CommandBase {
  centerId: CanonicalId<"center">;
  studentProfileId: CanonicalId<"student_profile">;
  program: ToppiProgramCode;
  level: ToppiLevel;
  enrollmentId: ToppiEnrollmentId;
  enrollmentExpectedRevision: number;
  deliverySlotId: ToppiDeliverySlotId;
  effectiveFromLocalDate: string;
}

export interface TransferToppiEnrollmentRecord extends CommandBase {
  centerId: CanonicalId<"center">;
  studentProfileId: CanonicalId<"student_profile">;
  program: ToppiProgramCode;
  level: ToppiLevel;
  enrollmentId: ToppiEnrollmentId;
  sourcePlacementId: ToppiEnrollmentPlacementId;
  sourceExpectedRevision: number;
  destinationSlotId: ToppiDeliverySlotId;
  transferLocalDate: string;
  reason: string;
}

export interface PrepareToppiRenewalRecord extends CommandBase {
  predecessorEnrollmentId: ToppiEnrollmentId;
  predecessorExpectedRevision: number;
  studentProfileId: CanonicalId<"student_profile">;
  centerId: CanonicalId<"center">;
  program: ToppiProgramCode;
  successorLevel: ToppiLevel;
  predecessorPackageId: ToppiLevelPackageId;
  eligibilityCheckedAt: string;
  commercialReference: string|null;
}

export interface ToppiEnrollmentRepository {
  replaySlotCreate(input: ToppiReplayProbe, onLocalDate: string): Promise<ToppiDeliverySlot|null>;
  replayEnrollmentCommand(command: ToppiEnrollmentReplayCommand, input: ToppiReplayProbe, onLocalDate: string): Promise<ToppiEnrollmentRecord|null>;
  getSlot(id: ToppiDeliverySlotId, onLocalDate: string): Promise<ToppiDeliverySlot|null>;
  listSlots(centerId: CanonicalId<"center">, onLocalDate: string): Promise<ToppiDeliverySlot[]>;
  getEnrollment(id: ToppiEnrollmentId, onLocalDate: string): Promise<ToppiEnrollmentRecord|null>;
  listEnrollments(centerId: CanonicalId<"center">, onLocalDate: string): Promise<ToppiEnrollmentRecord[]>;
  createSlot(input: CreateToppiSlotRecord, onLocalDate: string): Promise<ToppiDeliverySlot>;
  createEnrollment(input: CreateToppiEnrollmentRecord, onLocalDate: string): Promise<ToppiEnrollmentRecord>;
  activateEnrollment(input: ActivateToppiEnrollmentRecord, onLocalDate: string): Promise<ToppiEnrollmentRecord>;
  placeEnrollment(input: PlaceToppiEnrollmentRecord, onLocalDate: string): Promise<ToppiEnrollmentRecord>;
  transferPlacement(input: TransferToppiEnrollmentRecord, onLocalDate: string): Promise<ToppiEnrollmentRecord>;
  prepareRenewal(input: PrepareToppiRenewalRecord, onLocalDate: string): Promise<ToppiEnrollmentRecord>;
}
