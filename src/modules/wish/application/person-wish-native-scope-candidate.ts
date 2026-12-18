// PAP-2029: internal native Person scope candidate, not mounted or authorization.
import {parseCanonicalId} from "../../../platform/ids/canonical-id";
export type NativeWishSourceType="STUDENT_VISIT"|"TIMEKEEPING_SESSION";
export interface NativeWishScopeKey {
 readonly personId:string;
 readonly centerId:string;
 readonly sourceType:NativeWishSourceType;
 readonly sourceId:string;
}
export interface NativeWishScope extends NativeWishScopeKey {
 readonly selfId:string;
 readonly selfVersion:number;
 readonly balance:number;
 readonly sourceOpenedAt:string;
 readonly studentVisitVersion:number|null;
}
type Row={self_id:string;self_version:number;balance:number;opened_at:string;visit_version:number|null};
// Only for a coordinated candidate database. The caller must authenticate and authorize
// the actual actor/Center/beneficiary before reading, including on replay. No live fallback.
export async function loadNativeWishScopeCandidate(db:D1Database,key:NativeWishScopeKey):Promise<NativeWishScope>{
 const personId=parseCanonicalId<"person">(key.personId),centerId=parseCanonicalId<"center">(key.centerId);
 if(key.sourceType!=="STUDENT_VISIT"&&key.sourceType!=="TIMEKEEPING_SESSION")throw new Error("WISH_NATIVE_SOURCE_UNAVAILABLE");
 const sourceId=parseCanonicalId<"student_visit">(key.sourceId);
 const rows=(await db.prepare(`WITH scope(person_id,center_id,source_type,source_id) AS (VALUES (?,?,?,?)), presence AS (
 SELECT v.checked_in_at opened_at,v.version visit_version FROM scope k
 JOIN student_visits v ON k.source_type='STUDENT_VISIT' AND v.id=k.source_id AND v.center_id=k.center_id AND v.checked_out_at IS NULL
 JOIN student_profile_identity_view s ON s.id=v.student_profile_id AND s.person_id=k.person_id AND s.status='ACTIVE'
 JOIN student_center_affiliations a ON a.student_profile_id=s.id AND a.center_id=k.center_id
 WHERE (SELECT COUNT(*) FROM student_profile_identity_view WHERE id=s.id)=1
 UNION ALL
 SELECT t.check_in_at,NULL FROM scope k
 JOIN workforce_timekeeping_sessions t ON k.source_type='TIMEKEEPING_SESSION' AND t.id=k.source_id AND t.center_id=k.center_id AND t.status='OPEN' AND t.check_out_at IS NULL
 JOIN person_staff_member_links l ON l.staff_member_id=t.staff_member_id AND l.person_id=k.person_id
 JOIN workforce_staff_members w ON w.id=t.staff_member_id AND w.status='active'
 )
 SELECT a.id self_id,a.version self_version,b.balance,p.opened_at,p.visit_version
 FROM scope k JOIN centers c ON c.id=k.center_id AND c.status='active'
 JOIN pinoria_selfs a ON a.person_id=k.person_id AND a.status='ACTIVE'
 JOIN candidate_person_pls_balances b ON b.person_id=k.person_id CROSS JOIN presence p`)
 .bind(personId,centerId,key.sourceType,sourceId).all<Row>()).results;
 const r=rows[0];
 if(rows.length!==1||!r)throw new Error("WISH_NATIVE_SCOPE_UNAVAILABLE");
 if(!Number.isSafeInteger(r.balance)||!Number.isSafeInteger(r.self_version)||r.self_version<=0||!r.opened_at)throw new Error("WISH_NATIVE_SCOPE_INVALID");
 if(key.sourceType==="STUDENT_VISIT"?(!Number.isSafeInteger(r.visit_version)||(r.visit_version??0)<=0):r.visit_version!==null)throw new Error("WISH_NATIVE_SCOPE_INVALID");
 return {personId,centerId,sourceType:key.sourceType,sourceId,selfId:parseCanonicalId<"pinoria_self">(r.self_id),selfVersion:r.self_version,balance:r.balance,sourceOpenedAt:r.opened_at,studentVisitVersion:r.visit_version};
}
// Must follow the exact debit in the same caller transaction, before settlement commit.
// Does not prove configuration, ownership, Self CAS, outcome/grant or pity completeness.
export function prepareNativeWishPresenceCandidate(db:D1Database,scope:NativeWishScope,eventId:string):D1PreparedStatement{
 if(!Number.isSafeInteger(scope.balance)||scope.balance<0)throw new Error("WISH_NATIVE_BALANCE_UNAVAILABLE");
 return db.prepare("INSERT INTO candidate_person_wish_draw_presence(event_id,source_type,source_id,source_opened_at,student_visit_version,expected_balance_before) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM candidate_person_pls_events WHERE id=? AND person_id=? AND center_id=?) UNION ALL SELECT ?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM candidate_person_pls_events WHERE id=? AND person_id=? AND center_id=?)")
 // Do not allow INSERT SELECT no-op or trust a mismatched snapshot's balance. A mismatch
 // produces an invalid source type and is rejected by the receipt CHECK/trigger.
 .bind(eventId,scope.sourceType,scope.sourceId,scope.sourceOpenedAt,scope.studentVisitVersion,scope.balance,eventId,scope.personId,scope.centerId,eventId,"INVALID_SCOPE",scope.sourceId,scope.sourceOpenedAt,scope.studentVisitVersion,scope.balance,eventId,scope.personId,scope.centerId);
}
