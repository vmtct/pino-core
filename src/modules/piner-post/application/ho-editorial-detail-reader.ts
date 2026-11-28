/** PAP-2400/PAP-2404: unmounted HO editorial detail, not a member visibility grant. */
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import type {HoEditorialAuthority} from "./ho-editorial-authority";
import {isCanonicalId} from "../../../platform/ids/canonical-id";
type Row={post_id:string;center_id:string;person_id:string;student_id:string|null;program_key:string;
 submitted_version:number;submitted_at:string;submission_caption:string;event_version:number|null;event_action:string|null;
 review_version:number|null;review_caption:string|null;review_order:string|null;position:number;attachment_id:string;attachment_version:number;media_asset_id:string};
const sql=`SELECT p.id post_id,p.center_id,p.subject_person_id person_id,p.student_id,p.program_key,
 s.submitted_version,s.submitted_at,s.caption submission_caption,e.editorial_version event_version,e.action event_action,
 r.editorial_version review_version,r.caption review_caption,r.media_order_json review_order,m.position,m.attachment_id,m.attachment_version,m.media_asset_id
 FROM piner_post_drafts p JOIN piner_post_submissions s ON s.post_id=p.id AND s.submitted_version=p.version
 JOIN piner_post_submission_media m ON m.post_id=s.post_id AND m.submitted_version=s.submitted_version
 LEFT JOIN piner_post_editorial_events e ON e.post_id=p.id AND e.center_id=p.center_id AND e.submitted_version=p.version
 AND e.editorial_version=(SELECT MAX(x.editorial_version) FROM piner_post_editorial_events x WHERE x.post_id=p.id)
 LEFT JOIN piner_post_editorial_events r ON r.post_id=p.id AND r.center_id=p.center_id AND r.submitted_version=p.version
 AND r.editorial_version=(SELECT MAX(x.editorial_version) FROM piner_post_editorial_events x WHERE x.post_id=p.id AND x.submitted_version=p.version AND x.action IN ('PUBLISH','REPUBLISH'))
 WHERE p.id=? AND p.center_id=? AND p.status='PENDING_APPROVAL' ORDER BY m.position LIMIT 6`;
function project(rows:Row[],postId:string,centerId:string){
 const r=rows[0];if(!r||rows.length>5||r.post_id!==postId||r.center_id!==centerId||!isCanonicalId(r.person_id)||
 !((r.program_key==="AFTERSCHOOL"&&r.student_id!==null&&isCanonicalId(r.student_id))||(r.program_key==="MYTIME"&&r.student_id===null))||
 !Number.isSafeInteger(r.submitted_version)||r.submitted_version<2||!r.submission_caption?.trim()||r.submission_caption.length>2000||
 !Number.isFinite(Date.parse(r.submitted_at)))return null;
 const header=(m:Row)=>JSON.stringify([m.post_id,m.center_id,m.person_id,m.student_id,m.program_key,m.submitted_version,m.submitted_at,m.submission_caption,m.event_version,m.event_action,m.review_version,m.review_caption,m.review_order]);
 if(rows.some((m,i)=>header(m)!==header(r)||m.position!==i+1||!isCanonicalId(m.attachment_id)||!isCanonicalId(m.media_asset_id)||!Number.isSafeInteger(m.attachment_version)||m.attachment_version<2)||
 new Set(rows.map(m=>m.attachment_id)).size!==rows.length||new Set(rows.map(m=>m.media_asset_id)).size!==rows.length)return null;
 let status:"PENDING_APPROVAL"|"PUBLISHED"|"HIDDEN"="PENDING_APPROVAL",caption=r.submission_caption,selected=rows.map(m=>m.attachment_id);
 if(r.event_version===null){if(r.event_action!==null||r.review_version!==null||r.review_caption!==null||r.review_order!==null)return null;}
 else{
  if(!Number.isSafeInteger(r.event_version)||r.event_version<=r.submitted_version||!["PUBLISH","REPUBLISH","HIDE"].includes(r.event_action??"")||
   !Number.isSafeInteger(r.review_version)||r.review_version===null||r.review_version<=r.submitted_version||
   r.review_version!==(r.event_action==="HIDE"?r.event_version-1:r.event_version)||!r.review_caption?.trim()||r.review_caption.length>2000)return null;
  let order:unknown;try{order=JSON.parse(r.review_order??"");}catch{return null;}
  if(!Array.isArray(order)||order.length<1||order.length>rows.length||new Set(order).size!==order.length||!order.every(x=>typeof x==="string"&&selected.includes(x)))return null;
  const typedOrder:unknown[]=order; const selectedOrder=typedOrder.filter((x):x is string=>typeof x==="string"); if(selectedOrder.length!==typedOrder.length)return null; status=r.event_action==="HIDE"?"HIDDEN":"PUBLISHED";caption=r.review_caption;selected=selectedOrder;
 }
 return {postId,centerId,personId:r.person_id,studentId:r.student_id,programKey:r.program_key,status,editorialVersion:r.event_version??r.submitted_version,
  submittedVersion:r.submitted_version,submittedAt:r.submitted_at,submissionCaption:r.submission_caption,caption,
  submissionMedia:rows.map(m=>({attachmentId:m.attachment_id,position:m.position})),selectedAttachmentIds:selected};
}
export class HoEditorialDetailReader{
 constructor(private readonly db:D1Database,private readonly authority:Pick<HoEditorialAuthority,"require">){}
 async read(ctx:RequestContext,principal:AccessPrincipal,surface:string,centerId:string,postId:string){
  await this.authority.require(ctx,principal,surface,"read");
  if(![centerId,postId].every(isCanonicalId))return null;
  const load=async()=> (await this.db.prepare(sql).bind(postId,centerId).all<Row>()).results;
  const before=await load(),first=project(before,postId,centerId);if(!first)return null;
  await this.authority.require(ctx,principal,surface,"read");
  const after=await load(),last=project(after,postId,centerId);
  return last&&JSON.stringify(before)===JSON.stringify(after)?last:null;
 }
}