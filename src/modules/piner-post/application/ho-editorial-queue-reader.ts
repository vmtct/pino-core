/** PAP-2400/PAP-2404: unmounted bounded HO editorial queue; not member visibility. */
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import type {HoEditorialAuthority} from "./ho-editorial-authority";
import {isCanonicalId} from "../../../platform/ids/canonical-id";
type Status="PENDING_APPROVAL"|"PUBLISHED"|"HIDDEN";
type Row={post_id:string;center_id:string;person_id:string;student_id:string|null;program_key:string;submitted_version:number;submitted_at:string;event_version:number|null;event_action:string|null};
const sql=`WITH current_rows AS (
 SELECT p.id post_id,p.center_id,p.subject_person_id person_id,p.student_id,p.program_key,s.submitted_version,s.submitted_at,e.editorial_version event_version,e.action event_action
 FROM piner_post_drafts p JOIN piner_post_submissions s ON s.post_id=p.id AND s.submitted_version=p.version
 LEFT JOIN piner_post_editorial_events e ON e.post_id=p.id AND e.center_id=p.center_id AND e.submitted_version=p.version
 AND e.editorial_version=(SELECT MAX(x.editorial_version) FROM piner_post_editorial_events x WHERE x.post_id=p.id)
 WHERE p.center_id=? AND p.status='PENDING_APPROVAL'
 ) SELECT * FROM current_rows WHERE
 ((?='PENDING_APPROVAL' AND event_version IS NULL AND event_action IS NULL) OR
 (?='PUBLISHED' AND event_action IN ('PUBLISH','REPUBLISH')) OR (?='HIDDEN' AND event_action='HIDE'))
 ORDER BY submitted_at DESC,post_id DESC LIMIT ? OFFSET ?`;
function project(r:Row,centerId:string,status:Status){
 if(r.center_id!==centerId||![r.post_id,r.person_id].every(isCanonicalId)||
 !((r.program_key==="AFTERSCHOOL"&&r.student_id!==null&&isCanonicalId(r.student_id))||(r.program_key==="MYTIME"&&r.student_id===null))||
 !Number.isSafeInteger(r.submitted_version)||r.submitted_version<2||!Number.isFinite(Date.parse(r.submitted_at)))return null;
 if(status==="PENDING_APPROVAL"){
  if(r.event_version!==null||r.event_action!==null)return null;
 }else if(r.event_version===null||!Number.isSafeInteger(r.event_version)||r.event_version<=r.submitted_version||
 (status==="HIDDEN"?r.event_action!=="HIDE":!(r.event_action==="PUBLISH"||r.event_action==="REPUBLISH")))return null;
 return {postId:r.post_id,centerId,personId:r.person_id,studentId:r.student_id,programKey:r.program_key,status,
  submittedVersion:r.submitted_version,editorialVersion:r.event_version??r.submitted_version,submittedAt:r.submitted_at};
}
export class HoEditorialQueueReader{
 constructor(private readonly db:D1Database,private readonly authority:Pick<HoEditorialAuthority,"require">){}
 async list(ctx:RequestContext,principal:AccessPrincipal,surface:string,centerId:string,status:Status,limit:number,offset:number){
  await this.authority.require(ctx,principal,surface,"read");
  if(!isCanonicalId(centerId)||!["PENDING_APPROVAL","PUBLISHED","HIDDEN"].includes(status)||!Number.isSafeInteger(limit)||limit<1||limit>50||!Number.isSafeInteger(offset)||offset<0||offset>10000)return null;
  const load=async()=> (await this.db.prepare(sql).bind(centerId,status,status,status,limit+1,offset).all<Row>()).results;
  const before=await load();
  if(before.length>limit+1||new Set(before.map(r=>r.post_id)).size!==before.length)return null;
  const rows=before.map(r=>project(r,centerId,status));
  if(rows.some(r=>r===null))return null;
  await this.authority.require(ctx,principal,surface,"read");
  const after=await load();
  if(JSON.stringify(before)!==JSON.stringify(after))return null;
  return {rows:rows.slice(0,limit).filter(r=>r!==null),hasMore:rows.length>limit};
 }
}