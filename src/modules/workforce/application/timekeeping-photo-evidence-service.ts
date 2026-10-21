import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import { WorkforceStaffMemberAccessProofProvider } from "./staff-member-access-proof-provider";

export type PhotoEvidenceId = CanonicalId<"workforce_checkin_photo_evidence">;
type PhotoStatus = "STAGED"|"BOUND"|"DELETE_PENDING"|"DELETED";
interface PhotoRow {
  id:string;staff_member_id:string;center_id:string;assignment_id:string;
  timekeeping_session_id:string|null;client_upload_key:string;object_key:string;
  mime_type:string;byte_size:number;sha256:string;captured_at:string;
  expires_at:string;bound_at:string|null;delete_after:string|null;
  deleted_at:string|null;status:PhotoStatus;
}
interface SessionRow {
  id:string;work_date:string;check_in_at:string;check_out_at:string|null;
  status:string;photo_id:string|null;photo_status:PhotoStatus|null;
  photo_captured_at:string|null;photo_delete_after:string|null;photo_deleted_at:string|null;
}
const MAX_BYTES=350*1024;
const UPLOAD_TTL_MS=86400000;
const KEY=/^[A-Za-z0-9_-]{16,128}$/;

/** Private, disposable proof of a staff timekeeping check-in (not PAP-759 setup evidence). */
export class WorkforceTimekeepingPhotoEvidenceService {
  constructor(private readonly db:D1Database,private readonly bucket:R2Bucket,
    private readonly access:AccessService,private readonly clock:()=>Date=()=>new Date()) {}

  async uploadSelf(context:RequestContext,principal:AccessPrincipal,input:{
    centerId:CenterId;assignmentId:CanonicalId<"shift_assignment">;
    mimeType:"image/jpeg"|"image/webp";bytes:ArrayBuffer;clientUploadKey:string;
  }):Promise<{photoId:PhotoEvidenceId;capturedAt:string;expiresAt:string}> {
    const staffId=await this.self(principal,input.centerId);
    const {bytes,mimeType,clientUploadKey,assignmentId,centerId}=input;
    if(!KEY.test(clientUploadKey)||!(bytes instanceof ArrayBuffer)||
      bytes.byteLength<128||bytes.byteLength>MAX_BYTES||!validImage(bytes,mimeType))
      invalid("Check-in proof must be a bounded JPEG/WebP camera image");
    const assigned=await this.db.prepare("SELECT 1 ok FROM workforce_shift_assignments "+
      "WHERE id=? AND staff_member_id=? AND center_id=? AND status='ACTIVE'")
      .bind(assignmentId,staffId,centerId).first<{ok:number}>();
    if(!assigned) invalid("Active shift assignment is required");
    const sha256=await digest(bytes);
    const prior=await this.db.prepare("SELECT * FROM workforce_checkin_photo_evidence "+
      "WHERE staff_member_id=? AND client_upload_key=?")
      .bind(staffId,clientUploadKey).first<PhotoRow>();
    if(prior){
      if(prior.sha256!==sha256||prior.assignment_id!==assignmentId||prior.center_id!==centerId||
        prior.mime_type!==mimeType||prior.byte_size!==bytes.byteLength||
        prior.status==="DELETE_PENDING"||prior.status==="DELETED") conflict("Photo upload replay mismatch");
      const stored=await this.bucket.head(prior.object_key).catch(cause=>unavailable("R2 unavailable",cause));
      if(!stored||stored.size!==prior.byte_size||stored.customMetadata?.sha256!==prior.sha256)
        unavailable("Uploaded proof is missing");
      return {photoId:parseCanonicalId<"workforce_checkin_photo_evidence">(prior.id),
        capturedAt:prior.captured_at,expiresAt:prior.expires_at};
    }
    const id=createCanonicalId<"workforce_checkin_photo_evidence">();
    const capturedAt=this.clock().toISOString();
    const expiresAt=new Date(Date.parse(capturedAt)+UPLOAD_TTL_MS).toISOString();
    const objectKey="timekeeping-checkin/"+centerId+"/"+staffId+"/"+id+
      (mimeType==="image/webp"?".webp":".jpg");
    try{
      const stored=await this.bucket.put(objectKey,bytes,{
        httpMetadata:{contentType:mimeType,cacheControl:"private, no-store"},customMetadata:{sha256},
      });
      if(!stored||stored.size!==bytes.byteLength) unavailable("R2 photo size mismatch");
    }catch(cause){unavailable("Private photo upload failed",cause);}
    const event=createAuditEvent(context,"WORKFORCE_CHECKIN_PHOTO_STAGED","workforce_checkin_photo_evidence",id,
      {centerId,staffMemberId:staffId,assignmentId,sha256,byteSize:bytes.byteLength},
      {type:"user",id:principal.userId},capturedAt);
    try{
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare("INSERT INTO workforce_checkin_photo_evidence "+
          "(id,staff_member_id,center_id,assignment_id,client_upload_key,object_key,mime_type,byte_size,sha256,captured_at,expires_at,status) "+
          "VALUES(?,?,?,?,?,?,?,?,?,?,?,'STAGED')")
          .bind(id,staffId,centerId,assignmentId,clientUploadKey,objectKey,mimeType,bytes.byteLength,sha256,capturedAt,expiresAt),
        new AuditRepository(this.db).prepareAppend(event),
      ]);
    }catch(cause){
      await this.bucket.delete(objectKey).catch(()=>{});
      const raced=await this.db.prepare("SELECT * FROM workforce_checkin_photo_evidence "+
        "WHERE staff_member_id=? AND client_upload_key=?")
        .bind(staffId,clientUploadKey).first<PhotoRow>();
      if(raced&&raced.sha256===sha256&&raced.assignment_id===assignmentId&&raced.center_id===centerId)
        return {photoId:parseCanonicalId<"workforce_checkin_photo_evidence">(raced.id),
          capturedAt:raced.captured_at,expiresAt:raced.expires_at};
      conflict("Concurrent check-in photo upload conflicted");
    }
    return {photoId:id,capturedAt,expiresAt};
  }

  async verifyForCheckIn(principal:AccessPrincipal,input:{
    centerId:CenterId;assignmentId:CanonicalId<"shift_assignment">;photoId:PhotoEvidenceId;
  }):Promise<void>{
    const staffId=await this.self(principal,input.centerId);
    const row=await this.db.prepare("SELECT * FROM workforce_checkin_photo_evidence "+
      "WHERE id=? AND staff_member_id=? AND center_id=? AND assignment_id=?")
      .bind(input.photoId,staffId,input.centerId,input.assignmentId).first<PhotoRow>();
    if(!row||row.status!=="STAGED"||row.timekeeping_session_id||
       row.expires_at<=this.clock().toISOString()) conflict("Photo is missing, expired or already used");
    const stored=await this.bucket.head(row.object_key).catch(cause=>unavailable("R2 unavailable",cause));
    if(!stored||stored.size!==row.byte_size||
      stored.httpMetadata?.contentType!==row.mime_type||
      stored.customMetadata?.sha256!==row.sha256) unavailable("Private photo integrity verification failed");
  }

  async listForPayroll(principal:AccessPrincipal,centerId:CenterId,
    periodId:CanonicalId<"payroll_period">,staffId:CanonicalId<"staff_member">,offset=0){
    await this.manager(principal,centerId);
    if(!Number.isInteger(offset)||offset<0||offset>100000) invalid("Invalid evidence pagination");
    const period=await this.db.prepare("SELECT start_date,end_date FROM payroll_periods "+
      "WHERE id=? AND center_id=?").bind(periodId,centerId)
      .first<{start_date:string;end_date:string}>();
    if(!period)notFound("Pay Period not found in center");
    const rows=await this.db.prepare(
      "SELECT s.id,s.work_date,s.check_in_at,s.check_out_at,s.status,"+
      "e.id photo_id,e.status photo_status,e.captured_at photo_captured_at,"+
      "e.delete_after photo_delete_after,e.deleted_at photo_deleted_at "+
      "FROM workforce_timekeeping_sessions s "+
      "LEFT JOIN workforce_checkin_photo_evidence e ON e.id=s.checkin_photo_id "+
      "WHERE s.center_id=? AND s.staff_member_id=? AND s.work_date BETWEEN ? AND ? "+
      "ORDER BY s.work_date DESC,s.check_in_at DESC,s.id DESC LIMIT 101 OFFSET ?")
      .bind(centerId,staffId,period.start_date,period.end_date,offset).all<SessionRow>();
    return {centerId,periodId,staffMemberId:staffId,
      data:rows.results.slice(0,100).map(x=>({
        sessionId:x.id,workDate:x.work_date,checkInAt:x.check_in_at,checkOutAt:x.check_out_at,
        status:x.status,photoId:x.photo_id,photoStatus:x.photo_status,
        capturedAt:x.photo_captured_at,deleteAfter:x.photo_delete_after,deletedAt:x.photo_deleted_at,
      })),nextOffset:rows.results.length>100?offset+100:null};
  }

  async imageForManager(principal:AccessPrincipal,centerId:CenterId,photoId:PhotoEvidenceId):
    Promise<{mimeType:string;byteSize:number;bytes:ArrayBuffer}>{
    await this.manager(principal,centerId);
    const row=await this.db.prepare("SELECT * FROM workforce_checkin_photo_evidence "+
      "WHERE id=? AND center_id=? AND timekeeping_session_id IS NOT NULL")
      .bind(photoId,centerId).first<PhotoRow>();
    if(!row||row.status!=="BOUND")notFound("Private check-in photo unavailable");
    const stored=await this.bucket.get(row.object_key).catch(cause=>unavailable("R2 unavailable",cause));
    if(!stored||stored.size!==row.byte_size||
      stored.httpMetadata?.contentType!==row.mime_type||
      stored.customMetadata?.sha256!==row.sha256) unavailable("Private photo object integrity failed");
    const bytes=await stored.arrayBuffer();
    if(await digest(bytes)!==row.sha256)unavailable("Private photo SHA-256 mismatch");
    return {mimeType:row.mime_type,byteSize:bytes.byteLength,bytes};
  }

  // Scheduler is separately release-authorized. No deletion from Payroll UI.
  async purgeDue(context:RequestContext,limit=50):Promise<{processed:number;deleted:number;failed:number}>{
    if(!Number.isInteger(limit)||limit<1||limit>100)invalid("Invalid retention batch");
    const now=this.clock().toISOString();
    const rows=await this.db.prepare("SELECT * FROM workforce_checkin_photo_evidence WHERE "+
      "(status='STAGED' AND expires_at<=?) OR "+
      "(status='BOUND' AND delete_after IS NOT NULL AND delete_after<=?) OR "+
      "(status='DELETE_PENDING' AND (delete_after<=? OR (timekeeping_session_id IS NULL AND expires_at<=?))) "+
      "ORDER BY COALESCE(delete_after,expires_at),id LIMIT ?")
      .bind(now,now,now,now,limit).all<PhotoRow>();
    let deleted=0,failed=0;
    for(const row of rows.results){
      if(row.timekeeping_session_id){
        const settled=await this.db.prepare("SELECT 1 ok FROM payroll_staff_settlements p "+
          "JOIN workforce_timekeeping_sessions t ON t.id=? AND t.center_id=p.center_id "+
          "AND t.staff_member_id=p.staff_member_id "+
          "AND t.work_date BETWEEN p.period_start_date AND p.period_end_date "+
          "WHERE p.center_id=? AND p.staff_member_id=? AND "+
          "strftime('%Y-%m-%dT%H:%M:%fZ',p.finalized_at,'+15 days')<=? LIMIT 1")
          .bind(row.timekeeping_session_id,row.center_id,row.staff_member_id,now).first<{ok:number}>();
        if(!settled){failed++;continue;}
      }
      try{
        if(row.status!=="DELETE_PENDING"){
          const result=await this.db.prepare("UPDATE workforce_checkin_photo_evidence "+
            "SET status='DELETE_PENDING' WHERE id=? AND status=?").bind(row.id,row.status).run();
          if(Number(result.meta.changes??0)!==1)continue;
        }
        await this.bucket.delete(row.object_key);
        if(await this.bucket.head(row.object_key))throw new Error("R2 deletion unconfirmed");
        const event=createAuditEvent(context,"WORKFORCE_CHECKIN_PHOTO_DELETED",
          "workforce_checkin_photo_evidence",parseCanonicalId<"workforce_checkin_photo_evidence">(row.id),
          {centerId:row.center_id,staffMemberId:row.staff_member_id,sessionId:row.timekeeping_session_id,
            source:"PAP-872_RETENTION",sha256:row.sha256}, {type:"system",id:null},now);
        await new D1AtomicWriter(this.db).commit([
          this.db.prepare("UPDATE workforce_checkin_photo_evidence "+
            "SET status='DELETED',deleted_at=? WHERE id=? AND status='DELETE_PENDING'").bind(now,row.id),
          new AuditRepository(this.db).prepareAppend(event),
        ]);
        deleted++;
      }catch{failed++;/* Retry DELETE_PENDING on the next scheduled batch. */}
    }
    return {processed:rows.results.length,deleted,failed};
  }

  private async self(principal:AccessPrincipal,centerId:CenterId){
    const staffId=principal.staffMemberId;
    if(!staffId)forbidden();
    const proof=await new WorkforceStaffMemberAccessProofProvider(this.db).getProof(staffId);
    if(!proof?.active)forbidden();
    await this.access.authorizeSurface(principal,"TOS",{centerId,targetStaffMemberId:staffId},proof);
    await this.access.authorize(principal,"staff.timekeeping.record_self",{centerId,targetStaffMemberId:staffId});
    return staffId;
  }
  private async manager(principal:AccessPrincipal,centerId:CenterId){
    await this.access.authorizeSurface(principal,"BO",{centerId});
    await this.access.authorize(principal,"payroll.period.view",{centerId});
    await this.access.authorize(principal,"payroll.settlement.view",{centerId});
    await this.access.authorize(principal,"staff.timekeeping.view",{centerId});
  }
}
function validImage(buf:ArrayBuffer,mimeType:string):boolean{
  const x=new Uint8Array(buf);
  return mimeType==="image/jpeg"?(x[0]===255&&x[1]===216&&x[2]===255&&x[x.length-2]===255&&x[x.length-1]===217):
    mimeType==="image/webp"?(String.fromCharCode(...x.slice(0,4))==="RIFF"&&String.fromCharCode(...x.slice(8,12))==="WEBP"):false;
}
async function digest(buf:ArrayBuffer):Promise<string>{
  const hash=await crypto.subtle.digest("SHA-256",buf);
  return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.WorkforceTimekeepingInvalidInput,message,category:"validation",httpStatus:400});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.WorkforceTimekeepingConflict,message,category:"conflict",httpStatus:409});}
function forbidden():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Photo evidence access denied",category:"forbidden",httpStatus:403});}
function notFound(message:string):never{throw new DomainError({code:ErrorCode.NotFound,message,category:"not_found",httpStatus:404});}
function unavailable(message:string,cause?:unknown):never{throw new DomainError({code:ErrorCode.WorkforceTimekeepingPolicyUnavailable,message,category:"infrastructure",httpStatus:503,retryable:true,...(cause===undefined?{}:{cause})});}
