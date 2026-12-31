import {canonicalInstant,isoWeekday} from "../domain/occurrence";

/** PAP-3177. Prefilter only classes provably out of scope at this instant.
 * Use the same effective version ordering as RunningClassRevisionReader.
 * Keep missing and cross-Center history for the canonical resolver to reject.
 * This entire selection is also checked in the transition transaction.
 */
export function stationClassCandidates(db:D1Database,centerId:string,workDate:string,now:string):D1PreparedStatement{
 return db.prepare(`SELECT rc.id FROM running_classes rc
  LEFT JOIN running_class_revisions r ON r.running_class_id=rc.id AND r.version=(
   SELECT h.version FROM running_class_revisions h WHERE h.running_class_id=rc.id AND h.effective_at<=?
   ORDER BY h.effective_at DESC,h.version DESC LIMIT 1)
  WHERE rc.center_id=? AND rc.status IN ('ACTIVE','INACTIVE')
   AND (r.version IS NULL OR r.center_id<>rc.center_id OR (r.status='ACTIVE' AND r.weekday_iso=?))
  ORDER BY rc.id LIMIT 251`).bind(canonicalInstant(now),centerId,isoWeekday(workDate));
}
