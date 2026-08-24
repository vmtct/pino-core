import type { CapacityDecision, CapacityState } from "../../delivery/domain/capacity";
import type { SessionId } from "../../delivery/domain/session";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { BirthPrecision, StudentProfileId } from "../../identity/domain/student-profile";
import type { ParentContactIdentifierType } from "../../identity/domain/parent-user";

export type RegistrationId=CanonicalId<"registration">;
export type BookingId=CanonicalId<"booking">;
export type RegistrationStatus="SUBMITTED"|"CONFIRMED"|"REJECTED"|"CANCELLED"|"EXPIRED";
export type BookingStatus="REQUESTED"|"CONFIRMED"|"REJECTED"|"CANCELLED"|"EXPIRED";
export type RegistrationSource="PUBLIC_ACQUISITION"|"BRING_A_FRIEND"|"SIBLING"|"STAFF_INTAKE"|"CAMPAIGN";
export type BookingBasis="EXPLORE"|"MAKE_UP"|"PAID_EXTRA"|"CAMPAIGN_EVENT"|"AUTHORIZED_EXCEPTION"|"OCCURRENCE_SWAP"|"ADVANCE_UNIT";
export interface ParticipationInterval{startsAt:string;endsAt:string}
export interface AdmissionEvidence{status:Exclude<CapacityState,"HARD_BLOCKED">;decision:CapacityDecision;policyVersionId:CanonicalId<"policy_version">|null}
export interface Registration{
  id:RegistrationId;sessionId:SessionId;displayName:string;birthYear:number;birthMonth:number;birthDay:number|null;birthPrecision:BirthPrecision;
  guardianDisplayName:string|null;contactType:ParentContactIdentifierType;normalizedContactValue:string;sourceType:RegistrationSource;sponsorHouseMembershipId:CanonicalId<"house_membership">|null;
  status:RegistrationStatus;interval:ParticipationInterval;expiresAt:string|null;arrivedAt:string|null;resolvedStudentProfileId:StudentProfileId|null;resolvedAt:string|null;
  noShowRecordedAt:string|null;noShowRecordedByUserId:CanonicalId<"access_user">|null;noShowReason:string|null;noShowVoidedAt:string|null;noShowVoidedByUserId:CanonicalId<"access_user">|null;noShowVoidReason:string|null;
  admission:AdmissionEvidence|null;confirmedAt:string|null;confirmedByUserId:CanonicalId<"access_user">|null;rejectedAt:string|null;rejectedByUserId:CanonicalId<"access_user">|null;rejectionReason:string|null;
  cancelledAt:string|null;cancelledByUserId:CanonicalId<"access_user">|null;cancellationReason:string|null;expiredAt:string|null;createdAt:string;updatedAt:string;version:number;
}
export interface Booking{
  id:BookingId;studentProfileId:StudentProfileId;sessionId:SessionId;bookingBasis:BookingBasis;status:BookingStatus;interval:ParticipationInterval;expiresAt:string|null;
  sourceReference:string|null;sourceSessionId:SessionId|null;authorizedByUserId:CanonicalId<"access_user">|null;authorizationReason:string|null;admission:AdmissionEvidence|null;
  confirmedAt:string|null;confirmedByUserId:CanonicalId<"access_user">|null;rejectedAt:string|null;rejectedByUserId:CanonicalId<"access_user">|null;rejectionReason:string|null;
  cancelledAt:string|null;cancelledByUserId:CanonicalId<"access_user">|null;cancellationReason:string|null;expiredAt:string|null;createdAt:string;updatedAt:string;version:number;
}
export interface ReplayInput{idempotencyKeyHash:string;requestFingerprint:string}
