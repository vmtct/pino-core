import { resolvePublicMediaUrl } from "../../../media/application/media-storage";
import { parseCanonicalId, type CanonicalId } from "../../../../platform/ids/canonical-id";
import type { SqlExecutor } from "../../../../platform/persistence/sql-executor";
import type { OpenStudioSession, RegistrationResult } from "../../domain/models";

interface SessionRow {id:string;path_id:string;path_code:string;path_display_name:string;starts_at:string;ends_at:string;booking_closes_at:string;effective_capacity:number;allocated:number;trial_premium:number;syllabus_id:string;syllabus_title:string;short_description:string|null;public_description:string|null;skill_summary:string|null;age_min:number|null;age_max:number|null;thumbnail_key:string|null;cover_key:string|null}
interface RegistrationRow {id:string;session_id:string;registration_status:RegistrationResult["status"];expires_at:string}
const SELECT_PUBLIC=`SELECT s.id,p.id path_id,p.code path_code,p.display_name path_display_name,s.starts_at,s.ends_at,s.booking_closes_at,
  COALESCE(s.capacity_override,rc.default_capacity,s.capacity) effective_capacity,
  COALESCE(SUM(CASE WHEN h.status='confirmed' OR (h.status='active' AND unixepoch(h.expires_at)>unixepoch(?)) THEN h.quantity ELSE 0 END),0) allocated,
  EXISTS(SELECT 1 FROM session_access_offers trial WHERE trial.session_id=s.id AND trial.offer_type='trial_premium') trial_premium,
  sy.id syllabus_id,sy.title syllabus_title,sy.short_description,sy.public_description,sy.skill_summary,sy.age_min,sy.age_max,
  thumb.object_key thumbnail_key,cover.object_key cover_key
  FROM sessions s
  JOIN path_programs p ON p.id=s.path_program_id AND p.status='active'
  LEFT JOIN running_classes rc ON rc.id=s.running_class_id
  JOIN syllabi sy ON sy.id=s.syllabus_id AND sy.publication_status='published'
  LEFT JOIN media_assets thumb ON thumb.id=sy.thumbnail_media_asset_id AND thumb.status='ready'
  LEFT JOIN media_assets cover ON cover.id=sy.cover_media_asset_id AND cover.status='ready'
  LEFT JOIN capacity_holds h ON h.session_id=s.id`;

export class DeliveryRepository {
  constructor(readonly executor:SqlExecutor){}
  async listPublic(now:string,until:string):Promise<OpenStudioSession[]>{const result=await this.executor.prepare(`${SELECT_PUBLIC}
    WHERE s.status='open' AND EXISTS(SELECT 1 FROM session_access_offers o WHERE o.session_id=s.id AND o.offer_type='explore')
      AND unixepoch(?) BETWEEN unixepoch(s.booking_opens_at) AND unixepoch(s.booking_closes_at) AND unixepoch(s.starts_at)<=unixepoch(?)
    GROUP BY s.id,p.id,sy.id ORDER BY s.starts_at,s.id`).bind(now,now,until).all<SessionRow>();return result.results.map(mapSession);}
  async getPublic(id:string,now:string):Promise<OpenStudioSession|null>{const row=await this.executor.prepare(`${SELECT_PUBLIC}
    WHERE s.id=? AND s.status='open' AND EXISTS(SELECT 1 FROM session_access_offers o WHERE o.session_id=s.id AND o.offer_type='explore')
      AND unixepoch(?) BETWEEN unixepoch(s.booking_opens_at) AND unixepoch(s.booking_closes_at)
    GROUP BY s.id,p.id,sy.id`).bind(now,id,now).first<SessionRow>();return row?mapSession(row):null;}
  async getRegistrationByKey(hash:string):Promise<{result:RegistrationResult;fingerprint:string}|null>{const row=await this.executor.prepare(`SELECT r.id,r.session_id,r.registration_status,h.expires_at,r.submission_fingerprint FROM lead_public_registrations r JOIN capacity_holds h ON h.source_id=r.id WHERE r.submission_key_hash=?`).bind(hash).first<RegistrationRow&{submission_fingerprint:string}>();return row?{result:mapRegistration(row),fingerprint:row.submission_fingerprint}:null;}
  async getRegistration(id:CanonicalId<"public_registration">):Promise<(RegistrationRow&{contact_name:string;contact_phone:string;contact_phone_normalized:string;contact_email:string|null;contact_email_normalized:string|null;child_name:string;child_date_of_birth:string|null;canonical_student_id:string|null})|null>{return this.executor.prepare(`SELECT r.id,r.session_id,r.registration_status,r.contact_name,r.contact_phone,r.contact_phone_normalized,r.contact_email,r.contact_email_normalized,r.child_name,r.child_date_of_birth,r.canonical_student_id,h.expires_at FROM lead_public_registrations r JOIN capacity_holds h ON h.source_id=r.id WHERE r.id=?`).bind(id).first();}
}
function mapSession(row:SessionRow):OpenStudioSession{const remainingSeats=Math.max(0,row.effective_capacity-row.allocated);return{id:parseCanonicalId<"session">(row.id),path:{id:parseCanonicalId<"path_program">(row.path_id),code:row.path_code,displayName:row.path_display_name},startsAt:row.starts_at,endsAt:row.ends_at,bookingClosesAt:row.booking_closes_at,timezone:"Asia/Ho_Chi_Minh",availability:{remainingSeats,isFull:remainingSeats===0},access:{kind:"explore",trialPremium:row.trial_premium===1},syllabus:{id:parseCanonicalId<"syllabus">(row.syllabus_id),title:row.syllabus_title,shortDescription:row.short_description,publicDescription:row.public_description,skillSummary:row.skill_summary,ageMin:row.age_min,ageMax:row.age_max,thumbnailUrl:row.thumbnail_key?resolvePublicMediaUrl(row.thumbnail_key):null,coverUrl:row.cover_key?resolvePublicMediaUrl(row.cover_key):null}};}
function mapRegistration(row:RegistrationRow):RegistrationResult{return{id:parseCanonicalId<"public_registration">(row.id),sessionId:parseCanonicalId<"session">(row.session_id),status:row.registration_status,holdExpiresAt:row.expires_at};}
