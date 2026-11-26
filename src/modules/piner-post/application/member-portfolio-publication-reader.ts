/** PAP-2388/PAP-2391: unmounted scoped publication reader.
 * The injected scope loader MUST validate the current real session and live eligibility
 * each time. This service does not establish member authority or deliver media bytes.
 */
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import type {AfterschoolScopeCandidate} from "./member-portfolio-scope-candidate";
import type {MyTimeSelfScopeCandidate} from "../../identity/application/mytime-post-self-scope-candidate";
import {stablePortfolioPublicationCandidate,type PublicationFacts} from "./member-portfolio-publication-candidate";
type Scope=AfterschoolScopeCandidate|MyTimeSelfScopeCandidate;
type ScopeLoader=()=>Promise<Scope|null>;
type Row={
 post_id:string;subject_person_id:string;student_id:string|null;center_id:string;program_key:string;
 submitted_version:number;editorial_version:number;caption:string;occurred_at:string;media_order_json:string;
 position:number;source_position:number;attachment_id:string;attachment_version:number;media_asset_id:string;
 source_attachment_id:string;source_attachment_version:number;source_asset_id:string;
};
const SQL=`SELECT p.*,e.media_order_json,m.position,m.source_position,m.attachment_id,m.attachment_version,m.media_asset_id,
 s.attachment_id source_attachment_id,s.attachment_version source_attachment_version,s.media_asset_id source_asset_id
 FROM piner_post_current_publication p
 JOIN piner_post_editorial_events e ON e.post_id=p.post_id AND e.editorial_version=p.editorial_version AND e.submitted_version=p.submitted_version
 JOIN piner_post_publication_media m ON m.post_id=p.post_id AND m.editorial_version=p.editorial_version AND m.submitted_version=p.submitted_version
 JOIN piner_post_submission_media s ON s.post_id=m.post_id AND s.submitted_version=m.submitted_version AND s.position=m.source_position
 JOIN piner_post_attachments a ON a.id=m.attachment_id AND a.post_id=p.post_id AND a.center_id=p.center_id
   AND a.student_id IS p.student_id AND a.version=m.attachment_version AND a.media_asset_id=m.media_asset_id AND a.state='READY'
 JOIN media_assets z ON z.id=a.media_asset_id AND z.status='ready' AND z.provider='r2' AND z.delivery_class='PROTECTED_MEMBER'
   AND z.bucket=a.bucket AND z.object_key=a.object_key AND z.mime_type=a.mime_type AND z.byte_size=a.byte_size AND z.checksum_sha256=a.checksum_sha256
 WHERE p.post_id=? AND p.subject_person_id=? AND p.center_id=? AND p.student_id IS ? AND p.program_key=?
 ORDER BY m.position LIMIT 6`;
function bindable(scope:Scope,postId:string){
 return [postId,scope.personId,scope.centerId].every(isCanonicalId)&&
 (scope.programKey==="AFTERSCHOOL"?isCanonicalId(scope.studentId):scope.programKey==="MYTIME"&&scope.postId===postId);
}
function snapshot(rows:Row[]):PublicationFacts|null{
 const r=rows[0];if(!r||rows.length>5)return null;
 let order:unknown;
 try{order=JSON.parse(r.media_order_json);}catch{return null;}
 if(!Array.isArray(order)||order.length!==rows.length||!rows.every((m,i)=>m.attachment_id===order[i]))return null;
 const header=(m:Row)=>JSON.stringify([m.post_id,m.subject_person_id,m.student_id,m.center_id,m.program_key,m.submitted_version,m.editorial_version,m.caption,m.occurred_at,m.media_order_json]);
 if(rows.some(m=>header(m)!==header(r)))return null;
 return {postId:r.post_id,personId:r.subject_person_id,studentId:r.student_id,centerId:r.center_id,programKey:r.program_key,
 submittedVersion:r.submitted_version,editorialVersion:r.editorial_version,caption:r.caption,occurredAt:r.occurred_at,
 media:rows.map(m=>({postId:m.post_id,editorialVersion:m.editorial_version,submittedVersion:m.submitted_version,
 position:m.position,sourcePosition:m.source_position,attachmentId:m.attachment_id,attachmentVersion:m.attachment_version,
 assetId:m.media_asset_id,sourceAttachmentId:m.source_attachment_id,sourceAttachmentVersion:m.source_attachment_version,sourceAssetId:m.source_asset_id}))};
}
export class MemberPortfolioPublicationReader{
 constructor(private readonly db:D1Database){}
 private async load(scope:Scope,postId:string){
  if(!bindable(scope,postId))return null;
  const rows=(await this.db.prepare(SQL).bind(postId,scope.personId,scope.centerId,scope.programKey==="AFTERSCHOOL"?scope.studentId:null,scope.programKey).all<Row>()).results;
  const result=snapshot(rows);return result?.postId===postId?result:null;
 }
 async read(postId:string,loadFreshScope:ScopeLoader){
  if(!isCanonicalId(postId))return null;
  const first=await loadFreshScope();if(!first)return null;
  const beforeScope=Object.freeze({...first});
  const before=await this.load(beforeScope,postId);if(!before)return null;
  const second=await loadFreshScope();if(!second)return null;
  const afterScope=Object.freeze({...second});
  if(beforeScope.programKey!==afterScope.programKey||beforeScope.personId!==afterScope.personId||beforeScope.centerId!==afterScope.centerId||
    (beforeScope.programKey==="AFTERSCHOOL"&&afterScope.programKey==="AFTERSCHOOL"&&beforeScope.studentId!==afterScope.studentId))return null;
  const after=await this.load(afterScope,postId);
  return stablePortfolioPublicationCandidate(beforeScope,before,afterScope,after);
 }
}