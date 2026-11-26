/** PAP-2400 — additive BO editorial metadata; not a member visibility decision.
 * Existing producer status/version and immutable submit receipts are unchanged.
 * Mount only after the revision and editorial migrations have been applied.
 */
import type {RequestContext} from "../../../app/request-context";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import type {DraftPost,PostDraftService} from "./post-draft-service";
type Row={producer_status:string;producer_version:number;event_version:number|null;event_action:string|null;submitted_version:number|null;returned_version:number|null;return_reason:string|null};
export type BoEditorialProjection=Readonly<{status:"DRAFT"|"PENDING_APPROVAL"|"PUBLISHED"|"HIDDEN";editorialVersion:number;submittedVersion:number|null;returnReason:string|null}>;
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"Editorial projection changed",category:"conflict",httpStatus:409});}
const scope=(p:DraftPost)=>[p.id,p.centerId,p.personId,p.studentId,p.programKey,p.status,p.version];
const query=`SELECT p.status producer_status,p.version producer_version,e.editorial_version event_version,e.action event_action,
 e.submitted_version,r.committed_version returned_version,r.reason return_reason
 FROM piner_post_drafts p
 LEFT JOIN piner_post_editorial_events e ON e.post_id=p.id AND e.center_id=p.center_id AND e.submitted_version=p.version
 AND e.editorial_version=(SELECT MAX(x.editorial_version) FROM piner_post_editorial_events x WHERE x.post_id=p.id)
 LEFT JOIN piner_post_editorial_returns r ON p.status='DRAFT' AND r.post_id=p.id AND r.center_id=p.center_id
 AND r.committed_version<=p.version AND r.committed_version=(SELECT MAX(x.committed_version) FROM piner_post_editorial_returns x WHERE x.post_id=p.id)
 WHERE p.id=? AND p.center_id=? AND p.subject_person_id IS ? AND p.student_id IS ? AND p.program_key=? AND p.status=? AND p.version=?`;
function project(p:DraftPost,r:Row):BoEditorialProjection{
 if(r.producer_version!==p.version||r.producer_status!==p.status||!Number.isSafeInteger(p.version)||p.version<1)conflict();
 if(p.status==="DRAFT"){
  if(r.event_version!==null||r.submitted_version!==null||r.event_action!==null)conflict();
  if(r.returned_version!==null&&(!Number.isSafeInteger(r.returned_version)||r.returned_version<3||r.returned_version>p.version||!r.return_reason?.trim()))conflict();
  return Object.freeze({status:"DRAFT",editorialVersion:p.version,submittedVersion:null,returnReason:r.return_reason});
 }
 if(p.status!=="PENDING_APPROVAL"||p.version<2||r.returned_version!==null||r.return_reason!==null)conflict();
 if(r.event_version===null){
  if(r.event_action!==null||r.submitted_version!==null)conflict();
  return Object.freeze({status:"PENDING_APPROVAL",editorialVersion:p.version,submittedVersion:p.version,returnReason:null});
 }
 if(!Number.isSafeInteger(r.event_version)||r.event_version<=p.version||r.submitted_version!==p.version||
 !["PUBLISH","REPUBLISH","HIDE"].includes(r.event_action??""))conflict();
 return Object.freeze({status:r.event_action==="HIDE"?"HIDDEN":"PUBLISHED",editorialVersion:r.event_version,submittedVersion:p.version,returnReason:null});
}
export class BoEditorialProjectionService{
 constructor(private readonly db:D1Database,private readonly posts:Pick<PostDraftService,"detail">){}
 async read(ctx:RequestContext,principal:AccessPrincipal,centerId:string,postId:string):Promise<BoEditorialProjection>{
  if(!isCanonicalId(centerId)||!isCanonicalId(postId))conflict();
  const p=await this.posts.detail(ctx,principal,centerId,postId);
  if(p.id!==postId||p.centerId!==centerId)conflict();
  const load=async(post:DraftPost)=>{const r=await this.db.prepare(query).bind(...scope(post)).first<Row>();if(!r)conflict();return r;};
  const first=await load(p);
  const fresh=await this.posts.detail(ctx,principal,centerId,postId);
  if(JSON.stringify(scope(p))!==JSON.stringify(scope(fresh)))conflict();
  const last=await load(fresh);
  if(JSON.stringify(first)!==JSON.stringify(last))conflict();
  return project(fresh,last);
 }
}
