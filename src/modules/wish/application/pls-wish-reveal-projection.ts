/** PAP-2031 / PNR-WISH. Read only after authenticated admission, never an authorization boundary. */
import {policyRevealMedia,parseWishRevealMedia} from "../domain/pls-wish-reveal-media";
import {resolvePublicMediaUrl,type MediaStorage} from "../../media/application/media-storage";
import {parseCanonicalId} from "../../../platform/ids/canonical-id";
export class PlsWishRevealProjection {
 constructor(private readonly db:D1Database,private readonly storage:Pick<MediaStorage,"head"|"getPublicUrl">,private readonly publicBucket:string){}
 async forCommittedEvent(scope:{eventId:string;centerId:string;learnerId:string}){
  const eventId=parseCanonicalId<"pinoria_wish_debit">(scope.eventId),centerId=parseCanonicalId<"center">(scope.centerId),learnerId=parseCanonicalId<"student_profile">(scope.learnerId);
  const row=await this.db.prepare(`SELECT p.definition_json,p.id policy_revision_id,
   (SELECT max(o.rarity) FROM pinoria_pls_wish_outcomes o WHERE o.debit_id=s.debit_id) rarity
   FROM pinoria_pls_wish_settlements s JOIN pinoria_pls_wish_settlement_commits c ON c.debit_id=s.debit_id
   JOIN pinoria_pls_wish_policy_revisions p ON p.id=s.policy_revision_id
   LEFT JOIN pinoria_pls_wish_reversal_commits r ON r.debit_id=s.debit_id
   WHERE s.debit_id=? AND s.center_id=? AND s.student_profile_id=? AND r.debit_id IS NULL`).bind(eventId,centerId,learnerId).first<{definition_json:string;policy_revision_id:string;rarity:3|4|5}>();
  if(!row)return null;
  if(row.rarity!==3&&row.rarity!==4&&row.rarity!==5)throw Error("WISH_RECEIPT_CORRUPT");
  const result={eventId,policyRevisionId:row.policy_revision_id,highestRarity:row.rarity,mediaUrl:null as string|null};
  try{
   const media=policyRevealMedia(JSON.parse(row.definition_json) as unknown);
   const url=media[row.rarity];
   if(!url||!this.publicBucket.trim())return result;
   const key=new URL(url).pathname.slice(1),mimeType=key.toLowerCase().endsWith(".mp4")?"video/mp4":"video/webm";
   if(resolvePublicMediaUrl(key)!==url||this.storage.getPublicUrl(key)!==url)return result;
   const approved=await this.db.prepare("SELECT id,byte_size FROM media_assets WHERE provider='r2' AND bucket=? AND object_key=? AND status='ready' AND delivery_class='PUBLIC' AND mime_type=? AND archived_at IS NULL LIMIT 2").bind(this.publicBucket,key,mimeType).all<{id:string;byte_size:number|null}>();
   if(approved.results.length!==1)return result;
   const stored=await this.storage.head(key);
   if(!stored||stored.objectKey!==key||stored.mimeType!==mimeType||stored.byteSize<=0||stored.byteSize!==approved.results[0]?.byte_size)return result;
   // Recheck the canonical URL syntax before exposing the single selected reference.
   return {...result,mediaUrl:parseWishRevealMedia({"3":url,"4":null,"5":null})["3"]};
  }catch{return result;} // Presentation failure must not trigger another debit.
 }
}
