import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";

interface ListingRow {
  id:string; session_id:string; syllabus_id:string; experience_type:string; status:string; version:number;
  booking_opens_at:string|null; booking_closes_at:string|null; center_id:string; local_date:string;
  scheduled_starts_local:string; scheduled_ends_local:string; path_program_id:string; path_display_name:string;
  syllabus_title:string; claim_count:number;
}
interface ClaimRow {
  id:string; open_studio_pass_id:string; open_studio_listing_id:string; participant_mode:string; status:string;
  booking_id:string|null; registration_id:string|null; student_profile_id:string|null; display_name:string|null;
  pass_class:string; session_id:string; center_id:string; local_date:string; scheduled_starts_local:string;
  scheduled_ends_local:string; experience_type:string; reservation_status:string|null; attendance_status:string|null;
  no_show_recorded_at:string|null; no_show_voided_at:string|null;
}

export class OpenStudioOperationsReadService {
  constructor(private readonly db:D1Database){}

  async overview(centerId?:CanonicalId<"center">){
    const [listings,claims]=await Promise.all([this.listings(centerId),this.claims(centerId)]);
    return{listings,claims};
  }
  async day(centerId:CanonicalId<"center">,localDate:string){
    const claims=await this.claims(centerId,localDate);
    return{centerId,localDate,claims};
  }

  private async listings(centerId?:CanonicalId<"center">){
    const rows=(await this.db.prepare(`
      SELECT l.id,l.session_id,l.syllabus_id,l.experience_type,l.status,l.version,l.booking_opens_at,l.booking_closes_at,
             s.center_id,s.local_date,s.scheduled_starts_local,s.scheduled_ends_local,s.path_program_id,
             p.display_name path_display_name,sy.title syllabus_title,
             (SELECT COUNT(*) FROM open_studio_pass_claims c WHERE c.open_studio_listing_id=l.id) claim_count
      FROM open_studio_listings l
      JOIN sessions s ON s.id=l.session_id
      JOIN path_programs p ON p.id=s.path_program_id
      JOIN syllabi sy ON sy.id=l.syllabus_id
      WHERE (? IS NULL OR s.center_id=?)
      ORDER BY s.local_date DESC,s.scheduled_starts_at DESC,l.id DESC LIMIT 200
    `).bind(centerId??null,centerId??null).all<ListingRow>()).results;
    return rows.map(row=>({id:parseCanonicalId<"open_studio_listing">(row.id),sessionId:parseCanonicalId<"session">(row.session_id),syllabusId:parseCanonicalId<"syllabus">(row.syllabus_id),experienceType:row.experience_type,status:row.status,version:row.version,bookingOpensAt:row.booking_opens_at,bookingClosesAt:row.booking_closes_at,centerId:parseCanonicalId<"center">(row.center_id),localDate:row.local_date,scheduledStartsLocal:row.scheduled_starts_local,scheduledEndsLocal:row.scheduled_ends_local,pathProgramId:parseCanonicalId<"path_program">(row.path_program_id),pathDisplayName:row.path_display_name,syllabusTitle:row.syllabus_title,claimCount:Number(row.claim_count)}));
  }
  private async claims(centerId?:CanonicalId<"center">,localDate?:string){
    const rows=(await this.db.prepare(`
      SELECT c.id,c.open_studio_pass_id,c.open_studio_listing_id,c.participant_mode,c.status,c.booking_id,c.registration_id,
             c.student_profile_id,sp.display_name,p.pass_class,l.session_id,s.center_id,s.local_date,s.scheduled_starts_local,
             s.scheduled_ends_local,l.experience_type,COALESCE(b.status,r.status) reservation_status,a.status attendance_status,
             r.no_show_recorded_at,r.no_show_voided_at
      FROM open_studio_pass_claims c
      JOIN open_studio_passes p ON p.id=c.open_studio_pass_id
      JOIN open_studio_listings l ON l.id=c.open_studio_listing_id
      JOIN sessions s ON s.id=l.session_id
      LEFT JOIN student_profile_identity_view sp ON sp.id=c.student_profile_id
      LEFT JOIN bookings b ON b.id=c.booking_id
      LEFT JOIN registrations r ON r.id=c.registration_id
      LEFT JOIN session_participations part ON (part.booking_id=c.booking_id AND c.booking_id IS NOT NULL) OR (part.registration_id=c.registration_id AND c.registration_id IS NOT NULL)
      LEFT JOIN attendance_records a ON a.session_participation_id=part.id
      WHERE (? IS NULL OR s.center_id=?) AND (? IS NULL OR s.local_date=?)
      ORDER BY s.local_date DESC,s.scheduled_starts_at DESC,c.created_at DESC LIMIT 300
    `).bind(centerId??null,centerId??null,localDate??null,localDate??null).all<ClaimRow>()).results;
    return rows.map(mapClaim);
  }
}

function mapClaim(row:ClaimRow){
  const outcome=row.attendance_status??(row.no_show_recorded_at&&!row.no_show_voided_at?"REGISTRATION_NO_SHOW":null);
  const settlementState=row.status==="RESERVED"?"RESERVED_PENDING_OUTCOME"
    :row.status==="RELEASED"?"RELEASED_CANCELLED"
    :outcome==="PRESENT"?"CONSUMED_PRESENT"
    :outcome==="ABSENT"?"CONSUMED_ABSENT"
    :outcome==="REGISTRATION_NO_SHOW"?"CONSUMED_REGISTRATION_NO_SHOW":"CONSUMED_OUTCOME_PENDING";
  return{
    id:parseCanonicalId<"open_studio_pass_claim">(row.id),passId:parseCanonicalId<"open_studio_pass">(row.open_studio_pass_id),
    listingId:parseCanonicalId<"open_studio_listing">(row.open_studio_listing_id),participantMode:row.participant_mode,status:row.status,
    bookingId:row.booking_id?parseCanonicalId<"booking">(row.booking_id):null,registrationId:row.registration_id?parseCanonicalId<"registration">(row.registration_id):null,
    studentProfileId:row.student_profile_id?parseCanonicalId<"student_profile">(row.student_profile_id):null,studentDisplayName:row.display_name,
    passClass:row.pass_class,sessionId:parseCanonicalId<"session">(row.session_id),centerId:parseCanonicalId<"center">(row.center_id),
    localDate:row.local_date,scheduledStartsLocal:row.scheduled_starts_local,scheduledEndsLocal:row.scheduled_ends_local,
    experienceType:row.experience_type,reservationStatus:row.reservation_status,participantOutcome:outcome,settlementState,
  };
}
