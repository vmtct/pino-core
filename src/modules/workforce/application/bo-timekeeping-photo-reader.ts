import type {RequestContext} from "../../../app/request-context";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import type {AccessService} from "../../access-control/application/access-service";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {cameraPhotoSha256,validateCameraPhoto,type CameraEvidencePhase} from "./timekeeping-photo-softgate-service";

export type BoPhotoScope=Readonly<{centerId:CanonicalId<"center">;staffMemberId:CanonicalId<"staff_member">;sessionId:CanonicalId<"timekeeping_session">}>;
/** Must be supplied by the eventual dedicated BO photo-read authority. No permissive default. */
type PhotoAuthority=(principal:AccessPrincipal,scope:BoPhotoScope)=>Promise<void>;
type Receipt={session_id:string;staff_member_id:string;center_id:string;photo_id:string|null;object_key:string|null;mime_type:string|null;byte_size:number|null;sha256:string|null;status:"BOUND"|"DELETE_PENDING"|"DELETED"|null;delete_after:string|null;settlements:number;finalized_at:string|null;missing_reason:string|null};
type Metadata={sessionId:string;photoEvidenceStatus:"BOUND"|"MISSING_EVIDENCE"|"DELETED";missingReason:string|null};
const select=`SELECT s.id AS session_id,s.staff_member_id,s.center_id,p.id AS photo_id,p.object_key,p.mime_type,p.byte_size,p.sha256,p.status,p.delete_after,
 (SELECT COUNT(*) FROM payroll_staff_settlements f WHERE f.staff_member_id=s.staff_member_id AND f.center_id=s.center_id AND s.work_date BETWEEN f.period_start_date AND f.period_end_date AND f.status='FINALIZED') AS settlements,
 (SELECT MIN(f.finalized_at) FROM payroll_staff_settlements f WHERE f.staff_member_id=s.staff_member_id AND f.center_id=s.center_id AND s.work_date BETWEEN f.period_start_date AND f.period_end_date AND f.status='FINALIZED') AS finalized_at,
 (SELECT m.reason FROM workforce_checkin_photo_missing_events m WHERE m.session_id=s.id AND m.staff_member_id=s.staff_member_id AND m.center_id=s.center_id ORDER BY m.recorded_at DESC,m.id DESC LIMIT 1) AS missing_reason
 FROM workforce_timekeeping_sessions s LEFT JOIN workforce_checkin_photo_evidence p ON p.timekeeping_session_id=s.id AND p.staff_member_id=s.staff_member_id AND p.center_id=s.center_id
 WHERE s.id=? AND s.staff_member_id=? AND s.center_id=?`;
function deny():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Photo evidence access denied",category:"forbidden",httpStatus:403});}
function unavailable():never{throw new DomainError({code:ErrorCode.WorkforceTimekeepingPolicyUnavailable,message:"Photo evidence unavailable",category:"infrastructure",httpStatus:503,retryable:true});}
/** Unmounted M2 candidate. Callers must supply independent, dedicated sensitive-media authority. */
export class BoTimekeepingPhotoReader{
 constructor(private readonly db:D1Database,private readonly bucket:R2Bucket,private readonly access:Pick<AccessService,"authorizeSurface"|"authorize">,private readonly authorizePhoto:PhotoAuthority,private readonly clock:()=>Date=()=>new Date(),private readonly phase:CameraEvidencePhase="CHECK_IN"){if(phase!=="CHECK_IN"&&phase!=="CHECK_OUT")throw new Error("Invalid camera evidence phase");}
 private async authorize(principal:AccessPrincipal,scope:BoPhotoScope){
  const resource={centerId:parseCanonicalId<"center">(scope.centerId),targetStaffMemberId:parseCanonicalId<"staff_member">(scope.staffMemberId)};
  parseCanonicalId<"timekeeping_session">(scope.sessionId);
  await this.access.authorizeSurface(principal,"BO",resource);
  await this.access.authorize(principal,"staff.timekeeping.view",resource);
  await this.authorizePhoto(principal,scope);
 }
 private async read(scope:BoPhotoScope){
  const row=await this.db.prepare(this.phase==="CHECK_OUT"?select.replaceAll("workforce_checkin_photo_","workforce_checkout_photo_"):select).bind(scope.sessionId,scope.staffMemberId,scope.centerId).first<Receipt>();
  if(!row||row.session_id!==scope.sessionId||row.staff_member_id!==scope.staffMemberId||row.center_id!==scope.centerId)deny();
  return row;
 }
 private validBound(row:Receipt){
  if(row.status!=="BOUND"||!row.photo_id||!row.object_key||!row.mime_type||!row.sha256||row.byte_size===null||!Number.isInteger(row.byte_size)||row.byte_size<128||row.byte_size>358400||!/^[0-9a-f]{64}$/.test(row.sha256)||!(row.mime_type==="image/jpeg"||row.mime_type==="image/webp"))unavailable();
  const photoId=parseCanonicalId<"workforce_checkin_photo_evidence">(row.photo_id);
  if(row.object_key!==(this.phase==="CHECK_OUT"?"timekeeping-checkout/":"timekeeping-checkin/")+row.center_id+"/"+row.staff_member_id+"/"+row.session_id+"/"+photoId+(row.mime_type==="image/webp"?".webp":".jpg"))unavailable();
  const now=this.clock().getTime();if(!Number.isFinite(now)||!Number.isInteger(row.settlements)||row.settlements<0||row.settlements>1)unavailable();
  const deadline=row.delete_after===null?null:Date.parse(row.delete_after);
  const finalized=row.finalized_at===null?null:Date.parse(row.finalized_at);
  if(deadline!==null&&(!Number.isFinite(deadline)||deadline<=now))deny();
  if(row.settlements===1&&(finalized===null||!Number.isFinite(finalized)||finalized+15*86400000<=now))deny();
  if(row.settlements===0&&(row.finalized_at!==null||deadline!==null))unavailable();
  if(row.settlements===1&&deadline!==null&&deadline!==finalized!+15*86400000)unavailable();
  return {key:row.object_key,mime:row.mime_type,size:row.byte_size,sha:row.sha256};
 }
 private async stable(principal:AccessPrincipal,scope:BoPhotoScope,row:Receipt){
  await this.authorize(principal,scope);
  const fresh=await this.read(scope);
  if(JSON.stringify(fresh)!==JSON.stringify(row))unavailable();
  if(fresh.status==="BOUND")this.validBound(fresh);
 }
 async metadata(principal:AccessPrincipal,scope:BoPhotoScope):Promise<Metadata>{
  await this.authorize(principal,scope);const row=await this.read(scope);
  if(row.status==="DELETE_PENDING")unavailable();
  if(row.status==="BOUND"){const r=this.validBound(row);const object=await this.bucket.head(r.key).catch(()=>unavailable());if(!object||object.size!==r.size||object.customMetadata?.sha256!==r.sha||object.httpMetadata?.contentType!==r.mime|| (this.phase==="CHECK_OUT"&&object.customMetadata?.photoProtocol!=="pap2495-checkout-v1"))unavailable();}
  const result:Metadata={sessionId:scope.sessionId,photoEvidenceStatus:row.status==="BOUND"?"BOUND":row.status==="DELETED"?"DELETED":"MISSING_EVIDENCE",missingReason:row.status===null?row.missing_reason??"CAPTURE_PENDING":null};
  await this.stable(principal,scope,row);return result;
 }
 async media(context:RequestContext,principal:AccessPrincipal,scope:BoPhotoScope):Promise<{sessionId:string;mimeType:"image/jpeg"|"image/webp";bytes:ArrayBuffer}>{
  await this.authorize(principal,scope);const row=await this.read(scope);const r=this.validBound(row);
  const object=await this.bucket.get(r.key).catch(()=>unavailable());
  if(!object||object.size!==r.size||object.customMetadata?.sha256!==r.sha||object.httpMetadata?.contentType!==r.mime|| (this.phase==="CHECK_OUT"&&object.customMetadata?.photoProtocol!=="pap2495-checkout-v1"))unavailable();
  const bytes=await object.arrayBuffer().catch(()=>unavailable());
  if(bytes.byteLength!==r.size||await cameraPhotoSha256(bytes)!==r.sha)unavailable();
  validateCameraPhoto(bytes,r.mime,"bo-photo-read-proof");
  await this.stable(principal,scope,row);
  const event=createAuditEvent(context,this.phase==="CHECK_OUT"?"WORKFORCE_CHECKOUT_PHOTO_READ_AUTHORIZED":"WORKFORCE_CHECKIN_PHOTO_READ_AUTHORIZED","timekeeping_session",scope.sessionId,{centerId:scope.centerId,staffMemberId:scope.staffMemberId,photoId:row.photo_id,...(this.phase==="CHECK_OUT"?{phase:this.phase}:{})},{type:"user",id:principal.userId},this.clock().toISOString());
  const receipt=await new AuditRepository(this.db).prepareAppend(event).run().catch(()=>unavailable());
  if(!receipt.success||receipt.meta.changes!==1)unavailable();
  await this.stable(principal,scope,row);
  return {sessionId:scope.sessionId,mimeType:r.mime,bytes};
 }
}
