// PAP-2029: internal native Person reveal. No route, write or new grant.
import type {RequestContext} from "../../../app/request-context";
import type {AccessService} from "../../access-control/application/access-service";
import type {AccessPrincipal,StaffMemberAccessProof} from "../../access-control/domain/types";
import type {NativeWishScopeKey} from "./person-wish-native-scope-candidate";
import {parseCanonicalId} from "../../../platform/ids/canonical-id";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {policyRevealMedia,parseWishRevealMedia} from "../domain/pls-wish-reveal-media";
import {resolvePublicMediaUrl,type MediaStorage} from "../../media/application/media-storage";
type Row={definition_json:string;policy_revision_id:string;rarity:3|4|5;draw_count:number;outcome_count:number};
const denied=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Wish requires an authorized Staff session",category:"forbidden",httpStatus:403});
export class NativeWishRevealCandidate {
 constructor(private readonly db:D1Database,private readonly access:Pick<AccessService,"authorizeSurface"|"authorize">,private readonly storage:Pick<MediaStorage,"head"|"getPublicUrl">){}
 async reveal(context:RequestContext,principal:AccessPrincipal,proof:StaffMemberAccessProof|null,key:NativeWishScopeKey&{eventId:string}){
  if((context.environment!=="staging"&&context.environment!=="development")||context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId||context.actor.support||principal.externalProvider==="support"||!principal.staffMemberId||!proof?.active||proof.staffMemberId!==principal.staffMemberId)throw denied();
  const personId=parseCanonicalId<"person">(key.personId),centerId=parseCanonicalId<"center">(key.centerId),eventId=parseCanonicalId<"person_pls_event">(key.eventId),sourceId=parseCanonicalId<"wish_presence_source">(key.sourceId);
  await this.access.authorizeSurface(principal,"TOS",{centerId,targetStaffMemberId:principal.staffMemberId},proof);
  await this.access.authorize(principal,"pinoria.wish.view",{centerId});
  const row=await this.db.prepare(`SELECT p.definition_json,p.id policy_revision_id,s.draw_count,
   (SELECT max(o.rarity) FROM candidate_person_wish_native_outcomes o WHERE o.event_id=e.id) rarity,
   (SELECT count(*) FROM candidate_person_wish_native_outcomes o WHERE o.event_id=e.id) outcome_count
   FROM candidate_person_pls_events e JOIN candidate_person_wish_native_commits c ON c.event_id=e.id
   JOIN candidate_person_wish_native_requests q ON q.event_id=e.id
   JOIN candidate_person_wish_native_settlements s ON s.event_id=e.id
   JOIN candidate_person_wish_draw_presence x ON x.event_id=e.id
   JOIN pinoria_pls_wish_policy_revisions p ON p.id=s.policy_revision_id
   JOIN centers ce ON ce.id=e.center_id AND ce.status='active'
   WHERE e.id=? AND e.person_id=? AND e.center_id=? AND x.source_type=? AND x.source_id=?
   AND c.environment=? AND e.source_kind='WISH_DRAW' AND e.source_id=e.id
   AND NOT EXISTS(SELECT 1 FROM candidate_person_wish_native_reversal_commits r WHERE r.draw_id=e.id)
   AND ((x.source_type='STUDENT_VISIT' AND EXISTS(
    SELECT 1 FROM student_visits v JOIN student_profile_identity_view st ON st.id=v.student_profile_id AND st.person_id=e.person_id AND st.status='ACTIVE'
    JOIN student_center_affiliations a ON a.student_profile_id=st.id AND a.center_id=e.center_id
    WHERE v.id=x.source_id AND v.center_id=e.center_id AND (SELECT count(*) FROM student_profile_identity_view WHERE id=st.id)=1))
   OR (x.source_type='TIMEKEEPING_SESSION' AND EXISTS(
    SELECT 1 FROM workforce_timekeeping_sessions t JOIN person_staff_member_links l ON l.staff_member_id=t.staff_member_id AND l.person_id=e.person_id
    JOIN workforce_staff_members w ON w.id=t.staff_member_id AND w.status='active' WHERE t.id=x.source_id AND t.center_id=e.center_id)))`).bind(eventId,personId,centerId,key.sourceType,sourceId,context.environment).first<Row>();
  if(!row)return null;
  if(![3,4,5].includes(row.rarity)||!Number.isSafeInteger(row.draw_count)||row.draw_count<1||row.draw_count>10||row.outcome_count!==row.draw_count)throw Error("WISH_RECEIPT_CORRUPT");
  const result={eventId,personId,centerId,sourceType:key.sourceType,sourceId,policyRevisionId:row.policy_revision_id,highestRarity:row.rarity,mediaUrl:null as string|null};
  try{
   const url=policyRevealMedia(JSON.parse(row.definition_json) as unknown)[row.rarity];
   if(!url)return result;
   const bucket=context.environment==="staging"?"pino-media-staging":"pino-media";
   const objectKey=new URL(url).pathname.slice(1),mimeType=objectKey.toLowerCase().endsWith(".mp4")?"video/mp4":"video/webm";
   if(resolvePublicMediaUrl(objectKey)!==url||this.storage.getPublicUrl(objectKey)!==url)return result;
   const approved=(await this.db.prepare("SELECT id,byte_size FROM media_assets WHERE provider='r2' AND bucket=? AND object_key=? AND status='ready' AND delivery_class='PUBLIC' AND mime_type=? AND archived_at IS NULL LIMIT 2").bind(bucket,objectKey,mimeType).all<{id:string;byte_size:number|null}>()).results;
   if(approved.length!==1)return result;
   const stored=await this.storage.head(objectKey);
   if(!stored||stored.objectKey!==objectKey||stored.mimeType!==mimeType||stored.byteSize<=0||stored.byteSize!==approved[0]?.byte_size)return result;
   return {...result,mediaUrl:parseWishRevealMedia({"3":url,"4":null,"5":null})["3"]};
  }catch{return result;}
 }
}
