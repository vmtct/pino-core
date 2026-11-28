/** PAP-2400: unmounted HO history, immutable decisions only; no member visibility. */
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import type {HoEditorialAuthority} from "./ho-editorial-authority";
import {isCanonicalId} from "../../../platform/ids/canonical-id";
type Row={post_id:string;center_id:string;actor_id:string;action:string;submitted_version:number;decision_version:number;occurred_at:string;reason:string|null};
const sql=`WITH decisions AS (
 SELECT post_id,center_id,actor_id,action,submitted_version,editorial_version decision_version,occurred_at,NULL reason
 FROM piner_post_editorial_events WHERE post_id=? AND center_id=?
 UNION ALL
 SELECT post_id,center_id,actor_id,'RETURN',submitted_version,committed_version,returned_at,reason
 FROM piner_post_editorial_returns WHERE post_id=? AND center_id=?
 ) SELECT d.* FROM decisions d JOIN piner_post_drafts p ON p.id=d.post_id AND p.center_id=d.center_id
 ORDER BY decision_version DESC LIMIT ? OFFSET ?`;
function project(r:Row,postId:string,centerId:string){
 if(r.post_id!==postId||r.center_id!==centerId||!isCanonicalId(r.actor_id)||
 !Number.isSafeInteger(r.submitted_version)||r.submitted_version<2||!Number.isSafeInteger(r.decision_version)||
 r.decision_version<=r.submitted_version||!Number.isFinite(Date.parse(r.occurred_at)))return null;
 if(r.action==="RETURN"){
  if(r.decision_version!==r.submitted_version+1||typeof r.reason!=="string"||!r.reason.trim()||r.reason.length>2000)return null;
 }else if(!["PUBLISH","HIDE","REPUBLISH"].includes(r.action)||r.reason!==null)return null;
 return {postId,centerId,actorId:r.actor_id,action:r.action,submittedVersion:r.submitted_version,decisionVersion:r.decision_version,occurredAt:r.occurred_at,returnReason:r.reason};
}
export class HoEditorialHistoryReader{
 constructor(private readonly db:D1Database,private readonly authority:Pick<HoEditorialAuthority,"require">){}
 async list(ctx:RequestContext,principal:AccessPrincipal,surface:string,centerId:string,postId:string,limit:number,offset:number){
  await this.authority.require(ctx,principal,surface,"read");
  if(![postId,centerId].every(isCanonicalId)||!Number.isSafeInteger(limit)||limit<1||limit>50||!Number.isSafeInteger(offset)||offset<0||offset>10000)return null;
  const load=async()=> (await this.db.prepare(sql).bind(postId,centerId,postId,centerId,limit+1,offset).all<Row>()).results;
  const before=await load();
  if(before.length>limit+1||before.some((r,i)=>i>0&&before[i-1]!.decision_version<=r.decision_version))return null;
  const rows=before.map(r=>project(r,postId,centerId));
  if(rows.some(r=>r===null))return null;
  await this.authority.require(ctx,principal,surface,"read");
  const after=await load();
  if(JSON.stringify(before)!==JSON.stringify(after))return null;
  return {rows:rows.slice(0,limit).filter(r=>r!==null),hasMore:rows.length>limit};
 }
}