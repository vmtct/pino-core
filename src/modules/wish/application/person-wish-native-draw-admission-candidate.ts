// PAP-2029: internal Person draw/replay admission. No route or new ACL.
import type {RequestContext} from "../../../app/request-context";
import type {AccessService} from "../../access-control/application/access-service";
import type {AccessPrincipal,StaffMemberAccessProof} from "../../access-control/domain/types";
import type {NativeWishDrawKey,NativeWishDrawRepositoryCandidate} from "./person-wish-native-draw-repository-candidate";
import type {NativeWishSnapshotCandidate} from "./person-wish-native-snapshot-candidate";
import {parseCanonicalId} from "../../../platform/ids/canonical-id";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
const denied=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Wish requires an authorized Staff session",category:"forbidden",httpStatus:403});
const absent=()=>new DomainError({code:ErrorCode.NotFound,message:"Wish source unavailable",category:"not_found",httpStatus:404});
export class NativeWishDrawAdmissionCandidate {
 constructor(private readonly db:D1Database,private readonly access:Pick<AccessService,"authorizeSurface"|"authorize">,private readonly repository:Pick<NativeWishDrawRepositoryCandidate,"draw">,private readonly loader:Pick<NativeWishSnapshotCandidate,"load">){}
 async draw(context:RequestContext,principal:AccessPrincipal,proof:StaffMemberAccessProof|null,key:NativeWishDrawKey){
  if((context.environment!=="staging"&&context.environment!=="development")||context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId||context.actor.support||principal.externalProvider==="support"||!principal.staffMemberId||!proof?.active||proof.staffMemberId!==principal.staffMemberId)throw denied();
  const personId=parseCanonicalId<"person">(key.personId),centerId=parseCanonicalId<"center">(key.centerId);
  if(key.sourceType!=="STUDENT_VISIT"&&key.sourceType!=="TIMEKEEPING_SESSION")throw absent();
  const sourceId=parseCanonicalId<"wish_presence_source">(key.sourceId);
  await this.access.authorizeSurface(principal,"TOS",{centerId,targetStaffMemberId:principal.staffMemberId},proof);
  await this.access.authorize(principal,"pinoria.wish.draw",{centerId});
  // Historical source relationship may survive checkout. New draws still require an
  // open source via the authoritative loader and exact atomic presence commit fence.
  const rows=(await this.db.prepare(`WITH k(person_id,center_id,source_type,source_id) AS (VALUES (?,?,?,?))
   SELECT v.id FROM k JOIN centers c ON c.id=k.center_id AND c.status='active'
   JOIN student_visits v ON k.source_type='STUDENT_VISIT' AND v.id=k.source_id AND v.center_id=k.center_id
   JOIN student_profile_identity_view s ON s.id=v.student_profile_id AND s.person_id=k.person_id AND s.status='ACTIVE'
   JOIN student_center_affiliations a ON a.student_profile_id=s.id AND a.center_id=k.center_id
   WHERE (SELECT COUNT(*) FROM student_profile_identity_view WHERE id=s.id)=1
   UNION ALL
   SELECT t.id FROM k JOIN centers c ON c.id=k.center_id AND c.status='active'
   JOIN workforce_timekeeping_sessions t ON k.source_type='TIMEKEEPING_SESSION' AND t.id=k.source_id AND t.center_id=k.center_id
   JOIN person_staff_member_links l ON l.staff_member_id=t.staff_member_id AND l.person_id=k.person_id
   JOIN workforce_staff_members w ON w.id=t.staff_member_id AND w.status='active' LIMIT 2`).bind(personId,centerId,key.sourceType,sourceId).all<{id:string}>()).results;
  if(rows.length!==1||rows[0]?.id!==sourceId)throw absent();
  return this.repository.draw(context,key,()=>this.loader.load(key));
 }
}
