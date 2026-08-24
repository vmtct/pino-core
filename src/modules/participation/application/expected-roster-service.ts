import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { SessionId } from "../../delivery/domain/session";
import type { StudentProfileId } from "../../identity/domain/student-profile";
import type { ParticipationBasis } from "../domain/settlement";

export interface RosterSource{basis:ParticipationBasis;sourceId:CanonicalId;sourceType:"ENROLLMENT"|"BOOKING"|"RENEWAL_GRACE"}
export type RosterEntry={status:"CANDIDATE";studentProfileId:StudentProfileId;sources:[RosterSource]}|{status:"CONFLICT";studentProfileId:StudentProfileId;sources:RosterSource[]};
export interface UnresolvedRegistrationCandidate{registrationId:CanonicalId<"registration">;sessionId:SessionId}
interface Row{student_profile_id:string;basis:ParticipationBasis;source_id:string;source_type:RosterSource["sourceType"]}
export class ExpectedRosterService{
  constructor(private readonly db:D1Database){}
  async project(sessionId:SessionId):Promise<{entries:RosterEntry[];unresolvedRegistrations:UnresolvedRegistrationCandidate[]}>{const rows=(await this.db.prepare(`
    SELECT sub.student_profile_id,'RECURRING' basis,min(e.id) source_id,'ENROLLMENT' source_type FROM sessions s JOIN enrollments e ON e.running_class_id=s.running_class_id JOIN subscriptions sub ON sub.id=e.subscription_id
    WHERE s.id=? AND sub.lifecycle='ACTIVE' AND e.effective_from_local_date<=s.local_date AND (e.effective_until_exclusive_local_date IS NULL OR s.local_date<e.effective_until_exclusive_local_date)
      AND NOT EXISTS(SELECT 1 FROM subscription_pauses p WHERE p.subscription_id=e.subscription_id AND p.cancelled_at IS NULL AND p.starts_on_local_date<=s.local_date AND (p.ends_before_local_date IS NULL OR s.local_date<p.ends_before_local_date))
      AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.student_profile_id=sub.student_profile_id AND b.booking_basis='OCCURRENCE_SWAP' AND b.status='CONFIRMED' AND b.source_session_id=s.id)
    GROUP BY sub.student_profile_id,e.seat_continuity_key
    UNION ALL SELECT b.student_profile_id,b.booking_basis,b.id,'BOOKING' FROM bookings b WHERE b.session_id=? AND b.status='CONFIRMED'
    UNION ALL SELECT g.student_profile_id,'RENEWAL_GRACE',g.id,'RENEWAL_GRACE' FROM sessions s JOIN renewal_grace_authorizations g ON g.path_program_id=s.path_program_id AND g.revoked_at IS NULL JOIN subscriptions sub ON sub.id=g.predecessor_subscription_id JOIN enrollments e ON e.subscription_id=sub.id AND e.running_class_id=s.running_class_id
      WHERE s.id=? AND g.valid_from_local_date<=s.local_date AND s.local_date<g.valid_until_exclusive_local_date AND e.effective_from_local_date<=s.local_date AND (e.effective_until_exclusive_local_date IS NULL OR s.local_date<e.effective_until_exclusive_local_date)
  `).bind(sessionId,sessionId,sessionId).all<Row>()).results,grouped=new Map<string,RosterSource[]>();for(const row of rows){const source:{basis:ParticipationBasis;sourceId:CanonicalId;sourceType:RosterSource["sourceType"]}={basis:row.basis,sourceId:row.source_id as CanonicalId,sourceType:row.source_type};grouped.set(row.student_profile_id,[...(grouped.get(row.student_profile_id)??[]),source]);}const entries:RosterEntry[]=[...grouped].map(([student,sources])=>sources.length===1?{status:"CANDIDATE",studentProfileId:parseCanonicalId<"student_profile">(student),sources:[sources[0]!]}:{status:"CONFLICT",studentProfileId:parseCanonicalId<"student_profile">(student),sources}),unresolved=(await this.db.prepare(`SELECT id,session_id FROM registrations WHERE session_id=? AND status='CONFIRMED' AND resolved_student_profile_id IS NULL ORDER BY id`).bind(sessionId).all<{id:string;session_id:string}>()).results;return{entries,unresolvedRegistrations:unresolved.map(row=>({registrationId:parseCanonicalId<"registration">(row.id),sessionId:parseCanonicalId<"session">(row.session_id) }))};}
}
