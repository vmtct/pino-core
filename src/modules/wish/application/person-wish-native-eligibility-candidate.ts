// PAP-2029: internal exact-Person eligibility projection; not mounted or a new grant.
import type {RequestContext} from "../../../app/request-context";
import type {AccessService} from "../../access-control/application/access-service";
import type {AccessPrincipal,StaffMemberAccessProof} from "../../access-control/domain/types";
import {parseCanonicalId} from "../../../platform/ids/canonical-id";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {loadNativeWishScopeCandidate,type NativeWishSourceType} from "./person-wish-native-scope-candidate";

type SourceRow={source_type:NativeWishSourceType;source_id:string};
const denied=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Wish requires an authorized Staff session",category:"forbidden",httpStatus:403});
export class NativeWishEligibilityCandidate {
 constructor(private readonly db:D1Database,private readonly access:Pick<AccessService,"authorizeSurface"|"authorize">){}
 async lookup(context:RequestContext,principal:AccessPrincipal,proof:StaffMemberAccessProof|null,key:{personId:string;centerId:string}){
  if((context.environment!=="staging"&&context.environment!=="development")||context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId||context.actor.support||principal.externalProvider==="support"||!principal.staffMemberId||!proof?.active||proof.staffMemberId!==principal.staffMemberId)throw denied();
  const personId=parseCanonicalId<"person">(key.personId),centerId=parseCanonicalId<"center">(key.centerId);
  await this.access.authorizeSurface(principal,"TOS",{centerId,targetStaffMemberId:principal.staffMemberId},proof);
  await this.access.authorize(principal,"pinoria.wish.view",{centerId});
  const rows=(await this.db.prepare(`WITH scope(person_id,center_id) AS (VALUES (?,?)), sources AS (
   SELECT 'STUDENT_VISIT' source_type,v.id source_id FROM scope k
   JOIN centers c ON c.id=k.center_id AND c.status='active'
   JOIN student_profile_identity_view s ON s.person_id=k.person_id AND s.status='ACTIVE'
   JOIN student_center_affiliations a ON a.student_profile_id=s.id AND a.center_id=k.center_id
   JOIN student_visits v ON v.student_profile_id=s.id AND v.center_id=k.center_id AND v.checked_out_at IS NULL
   WHERE (SELECT COUNT(*) FROM student_profile_identity_view WHERE id=s.id)=1
   UNION
   SELECT 'TIMEKEEPING_SESSION',t.id FROM scope k
   JOIN centers c ON c.id=k.center_id AND c.status='active'
   JOIN person_staff_member_links l ON l.person_id=k.person_id
   JOIN workforce_staff_members w ON w.id=l.staff_member_id AND w.status='active'
   JOIN workforce_timekeeping_sessions t ON t.staff_member_id=w.id AND t.center_id=k.center_id AND t.status='OPEN' AND t.check_out_at IS NULL
  ) SELECT source_type,source_id FROM sources ORDER BY source_type,source_id LIMIT 101`).bind(personId,centerId).all<SourceRow>()).results;
  if(rows.length>100)throw Error("WISH_NATIVE_SOURCE_LIMIT");
  const scopes=[];
  for(const row of rows)scopes.push(await loadNativeWishScopeCandidate(this.db,{personId,centerId,sourceType:row.source_type,sourceId:row.source_id}));
  const first=scopes[0];
  if(!first)return null;
  if(scopes.some(s=>s.selfId!==first.selfId||s.selfVersion!==first.selfVersion||s.balance!==first.balance))throw Error("WISH_NATIVE_SCOPE_STALE");
  return {personId,centerId,balance:first.balance,selfVersion:first.selfVersion,sources:scopes.map(s=>({sourceType:s.sourceType,sourceId:s.sourceId,sourceOpenedAt:s.sourceOpenedAt,studentVisitVersion:s.studentVisitVersion})),guestAvailable:false as const};
 }
}
