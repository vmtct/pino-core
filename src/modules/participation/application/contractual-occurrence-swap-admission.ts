import type {SettlementInput} from "../domain/settlement";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";

// Retain canonical booking and effective source Enrollment authority. The source
// must belong to the paid contract and immutable Center. Moving a session does
// not require a unit balance or infer new Enrollment, pricing or lifecycle.
export function contractualSwapSourceSql(binding:"QUERY"|"TRIGGER"):string{
  const [booking,source,target,subscription,student]=binding==="QUERY"
    ?["?","?","?","?","?"]
    :["NEW.booking_id","NEW.source_session_id","NEW.session_id","NEW.subscription_id","NEW.student_profile_id"];
  return `SELECT 1 FROM bookings b
    JOIN sessions source ON source.id=${source}
    JOIN sessions target ON target.id=${target}
    JOIN subscriptions sub ON sub.id=${subscription}
    JOIN enrollments e ON e.subscription_id=sub.id AND e.running_class_id=source.running_class_id
    JOIN running_classes rc ON rc.id=e.running_class_id
    WHERE b.id=${booking} AND b.student_profile_id=sub.student_profile_id
      AND sub.student_profile_id=${student} AND b.session_id=target.id
      AND b.source_session_id=source.id AND b.status='CONFIRMED' AND b.booking_basis='OCCURRENCE_SWAP'
      AND source.id<>target.id AND source.status<>'CANCELLED' AND target.status<>'CANCELLED'
      AND sub.lifecycle='ACTIVE' AND sub.center_id IS NOT NULL
      AND sub.center_id=source.center_id AND sub.center_id=target.center_id AND rc.center_id=sub.center_id
      AND sub.path_program_id=source.path_program_id AND sub.path_program_id=target.path_program_id
      AND rc.path_program_id=sub.path_program_id AND sub.service_starts_on IS NOT NULL
      AND sub.contractual_ends_on IS NOT NULL AND sub.service_starts_on<=source.local_date
      AND source.local_date<=sub.contractual_ends_on
      AND e.effective_from_local_date<=source.local_date
      AND (e.effective_until_exclusive_local_date IS NULL OR source.local_date<e.effective_until_exclusive_local_date)
      AND NOT EXISTS(SELECT 1 FROM session_participations p JOIN attendance_records a ON a.session_participation_id=p.id
        WHERE p.student_profile_id=sub.student_profile_id AND p.session_id=source.id)`;
}
export async function requireContractualSwapSource(db:D1Database,input:SettlementInput):Promise<void>{
  if(input.basis!=="OCCURRENCE_SWAP"||!input.subscriptionId||!input.bookingId||!input.sourceSessionId||
    input.enrollmentId!=null||input.registrationId!=null||input.renewalGraceAuthorizationId!=null||
    input.sourceAttendanceId!=null||input.authorizedByUserId!=null||input.authorizationReason!=null||input.authorizedConsequence!=null)
    throw new DomainError({code:ErrorCode.ParticipationInvalidBasis,message:"Contractual swap requires its exact confirmed Booking and source Session",category:"validation",httpStatus:400});
  const match=await db.prepare(contractualSwapSourceSql("QUERY"))
    .bind(input.sourceSessionId,input.sessionId,input.subscriptionId,input.bookingId,input.studentProfileId).first();
  if(!match)throw new DomainError({code:ErrorCode.ParticipationSourceConflict,message:"Contractual occurrence swap source is unavailable or incompatible",category:"conflict",httpStatus:409});
}
