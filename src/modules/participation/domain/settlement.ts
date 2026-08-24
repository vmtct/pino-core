import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { SessionId } from "../../delivery/domain/session";
import type { StudentProfileId } from "../../identity/domain/student-profile";
import type { SubscriptionId } from "../../membership/domain/commercial";
import type { EnrollmentId } from "../../membership/domain/enrollment";
import type { BookingId, RegistrationId, ReplayInput } from "./dated-reservation";

export type SessionParticipationId=CanonicalId<"session_participation">;
export type AttendanceId=CanonicalId<"attendance">;
export type ParticipationBasis="RECURRING"|"EXPLORE"|"MAKE_UP"|"PAID_EXTRA"|"CAMPAIGN_EVENT"|"AUTHORIZED_EXCEPTION"|"OCCURRENCE_SWAP"|"ADVANCE_UNIT"|"RENEWAL_GRACE";
export type CommercialConsequence="CONSUME_SERVICE_UNIT"|"NO_SERVICE_UNIT"|"DEFERRED_RENEWAL_GRACE";
export type AttendanceStatus="PRESENT"|"ABSENT";
export interface SettlementInput extends ReplayInput{studentProfileId:StudentProfileId;sessionId:SessionId;basis:ParticipationBasis;attendanceStatus:AttendanceStatus;recordedAt:string;recordedByUserId?:CanonicalId<"access_user">|null;subscriptionId?:SubscriptionId|null;enrollmentId?:EnrollmentId|null;bookingId?:BookingId|null;registrationId?:RegistrationId|null;renewalGraceAuthorizationId?:CanonicalId<"renewal_grace_authorization">|null;sourceAttendanceId?:AttendanceId|null;sourceSessionId?:SessionId|null;authorizedByUserId?:CanonicalId<"access_user">|null;authorizationReason?:string|null;authorizedConsequence?:Exclude<CommercialConsequence,"DEFERRED_RENEWAL_GRACE">;late?:boolean;lateDetail?:string|null;leftEarly?:boolean;leftEarlyDetail?:string|null;note?:string|null}
export interface SessionParticipation{id:SessionParticipationId;studentProfileId:StudentProfileId;sessionId:SessionId;basis:ParticipationBasis;commercialConsequence:CommercialConsequence;subscriptionId:SubscriptionId|null;enrollmentId:EnrollmentId|null;bookingId:BookingId|null;registrationId:RegistrationId|null;renewalGraceAuthorizationId:CanonicalId<"renewal_grace_authorization">|null;sourceAttendanceId:AttendanceId|null;sourceSessionId:SessionId|null;authorizedByUserId:CanonicalId<"access_user">|null;authorizationReason:string|null;settledAt:string;createdAt:string}
export interface Attendance{id:AttendanceId;sessionParticipationId:SessionParticipationId;status:AttendanceStatus;late:boolean;lateDetail:string|null;leftEarly:boolean;leftEarlyDetail:string|null;note:string|null;recordedAt:string;recordedByUserId:CanonicalId<"access_user">|null;correctedAt:string|null;correctedByUserId:CanonicalId<"access_user">|null;correctionReason:string|null;createdAt:string;updatedAt:string;version:number}
