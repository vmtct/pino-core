// PAP-2029: internal combined reception count, trusted authorized window caller only.
import {parseCanonicalId} from "../../../platform/ids/canonical-id";
type Window={startsAt:string;endsAt:string};
export class NativeWishReceptionCountCandidate {
 constructor(private readonly db:D1Database,private readonly environment:"staging"|"development"){}
 async countReceptionSupported(center:string,windows:readonly Window[]):Promise<number|null>{
  const centerId=parseCanonicalId<"center">(center);
  if(!windows.length)return null;
  const instant=(v:string)=>Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
  if(windows.length>100||!windows.every(w=>instant(w.startsAt)&&instant(w.endsAt)&&w.startsAt<w.endsAt))throw Error("WISH_INVALID_SHIFT_SCOPE");
  const row=await this.db.prepare(`WITH scope(center_id,environment,windows) AS (VALUES(?,?,?)),
  legacy AS (
   SELECT s.debit_id id FROM scope k JOIN pinoria_pls_wish_settlements s ON s.center_id=k.center_id
   JOIN pinoria_pls_wish_settlement_commits c ON c.debit_id=s.debit_id
   JOIN student_profile_identity_view st ON st.id=s.student_profile_id AND st.status='ACTIVE'
   JOIN centers ce ON ce.id=s.center_id AND ce.status='active'
   WHERE EXISTS(SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=st.id AND a.center_id=s.center_id)
   AND NOT EXISTS(SELECT 1 FROM pinoria_pls_wish_reversal_commits r WHERE r.debit_id=s.debit_id)
   AND EXISTS(SELECT 1 FROM json_each(k.windows) w WHERE s.created_at>=json_extract(w.value,'$.startsAt') AND s.created_at<json_extract(w.value,'$.endsAt'))
  ), native AS (
   SELECT e.id FROM scope k JOIN candidate_person_pls_events e ON e.center_id=k.center_id AND e.source_kind='WISH_DRAW' AND e.source_id=e.id
   JOIN candidate_person_wish_native_commits c ON c.event_id=e.id AND c.environment=k.environment
   JOIN candidate_person_wish_native_requests q ON q.event_id=e.id
   JOIN candidate_person_wish_native_settlements s ON s.event_id=e.id
   JOIN candidate_person_wish_draw_presence x ON x.event_id=e.id
   JOIN centers ce ON ce.id=e.center_id AND ce.status='active'
   WHERE NOT EXISTS(SELECT 1 FROM candidate_person_wish_native_reversal_commits r WHERE r.draw_id=e.id)
   AND EXISTS(SELECT 1 FROM json_each(k.windows) w WHERE s.created_at>=json_extract(w.value,'$.startsAt') AND s.created_at<json_extract(w.value,'$.endsAt'))
   AND ((x.source_type='STUDENT_VISIT' AND EXISTS(
    SELECT 1 FROM student_visits v JOIN student_profile_identity_view st ON st.id=v.student_profile_id AND st.person_id=e.person_id AND st.status='ACTIVE'
    JOIN student_center_affiliations a ON a.student_profile_id=st.id AND a.center_id=e.center_id
    WHERE v.id=x.source_id AND v.center_id=e.center_id AND (SELECT count(*) FROM student_profile_identity_view WHERE id=st.id)=1))
   OR (x.source_type='TIMEKEEPING_SESSION' AND EXISTS(
    SELECT 1 FROM workforce_timekeeping_sessions t JOIN person_staff_member_links l ON l.staff_member_id=t.staff_member_id AND l.person_id=e.person_id
    JOIN workforce_staff_members w ON w.id=t.staff_member_id AND w.status='active' WHERE t.id=x.source_id AND t.center_id=e.center_id)))
  ) SELECT (SELECT count(DISTINCT id) FROM legacy)+(SELECT count(DISTINCT id) FROM native) total,
    (SELECT count(*) FROM native n JOIN pinoria_wish_pls_debits d ON d.id=n.id) collisions`).bind(centerId,this.environment,JSON.stringify(windows)).first<{total:number;collisions:number}>();
  if(!row||row.collisions!==0||!Number.isSafeInteger(row.total)||row.total<0)throw Error("WISH_COUNT_UNAVAILABLE");
  return row.total;
 }
}
