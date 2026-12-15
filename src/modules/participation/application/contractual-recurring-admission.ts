import type {SettlementInput} from "../domain/settlement";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";

// PAP-2794 candidate: a recurring attendance is admitted by its actual session,
// immutable Subscription Center, Path, contract dates and effective Enrollment.
// No service-unit table or balance is used. Diary attribution remains separate.
// The same predicate must be repeated inside the future numbered D1 migration.
export function contractualRecurringSourceSql(binding:"QUERY"|"TRIGGER"):string{
  const [session,enrollment,subscription,student]=binding==="QUERY"
    ?["?","?","?","?"]
    :["NEW.session_id","NEW.enrollment_id","NEW.subscription_id","NEW.student_profile_id"];
  return `SELECT 1 FROM sessions s
    JOIN enrollments e ON e.id=${enrollment}
    JOIN subscriptions sub ON sub.id=${subscription}
    JOIN running_classes rc ON rc.id=e.running_class_id
    WHERE s.id=${session} AND s.status<>'CANCELLED'
      AND e.subscription_id=sub.id AND s.running_class_id=rc.id
      AND sub.student_profile_id=${student} AND sub.lifecycle='ACTIVE'
      AND sub.center_id IS NOT NULL AND sub.center_id=s.center_id AND rc.center_id=s.center_id
      AND sub.path_program_id=s.path_program_id AND rc.path_program_id=s.path_program_id
      AND sub.service_starts_on IS NOT NULL AND sub.contractual_ends_on IS NOT NULL
      AND sub.service_starts_on<=s.local_date AND s.local_date<=sub.contractual_ends_on
      AND e.effective_from_local_date<=s.local_date
      AND (e.effective_until_exclusive_local_date IS NULL OR s.local_date<e.effective_until_exclusive_local_date)
      AND NOT EXISTS(SELECT 1 FROM subscription_pauses p WHERE p.subscription_id=sub.id AND p.cancelled_at IS NULL
        AND p.starts_on_local_date<=s.local_date AND (p.ends_before_local_date IS NULL OR s.local_date<p.ends_before_local_date))
      AND NOT EXISTS(SELECT 1 FROM bookings swap WHERE swap.student_profile_id=sub.student_profile_id
        AND swap.booking_basis='OCCURRENCE_SWAP' AND swap.status='CONFIRMED' AND swap.source_session_id=s.id)`;
}
export async function requireContractualRecurringSource(db:D1Database,input:SettlementInput):Promise<void>{
  if(input.basis!=="RECURRING"||!input.subscriptionId||!input.enrollmentId||
    input.bookingId!=null||input.registrationId!=null||input.renewalGraceAuthorizationId!=null||
    input.sourceAttendanceId!=null||input.sourceSessionId!=null||input.authorizedByUserId!=null||
    input.authorizationReason!=null||input.authorizedConsequence!=null)
    throw new DomainError({code:ErrorCode.ParticipationInvalidBasis,message:"Contractual recurring participation requires its exact Enrollment and Subscription",category:"validation",httpStatus:400});
  const match=await db.prepare(contractualRecurringSourceSql("QUERY"))
    .bind(input.enrollmentId,input.subscriptionId,input.sessionId,input.studentProfileId).first();
  if(!match)throw new DomainError({code:ErrorCode.ParticipationSourceConflict,message:"Contractual recurring source is unavailable or incompatible",category:"conflict",httpStatus:409});
}
