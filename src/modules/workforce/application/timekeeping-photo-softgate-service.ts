import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import { WorkforceStaffMemberAccessProofProvider } from "./staff-member-access-proof-provider";

type EvidenceKind = "workforce_checkin_photo_evidence"|"workforce_checkout_photo_evidence";
type EvidenceId = CanonicalId<EvidenceKind>;
export type CameraEvidencePhase = "CHECK_IN"|"CHECK_OUT";
const PHOTO_STORAGE = {
 CHECK_IN:{evidence:"workforce_checkin_photo_evidence",missing:"workforce_checkin_photo_missing_events",prefix:"timekeeping-checkin/",protocol:"pap1430-v1",boundAction:"WORKFORCE_CHECKIN_PHOTO_BOUND",missingAction:"WORKFORCE_CHECKIN_PHOTO_MISSING"},
 CHECK_OUT:{evidence:"workforce_checkout_photo_evidence",missing:"workforce_checkout_photo_missing_events",prefix:"timekeeping-checkout/",protocol:"pap2495-checkout-v1",boundAction:"WORKFORCE_CHECKOUT_PHOTO_BOUND",missingAction:"WORKFORCE_CHECKOUT_PHOTO_MISSING"},
} as const;
type SessionId = CanonicalId<"timekeeping_session">;
type PhotoMime = "image/jpeg" | "image/webp";
type PhotoState = "BOUND" | "DELETE_PENDING" | "DELETED";

interface SessionRow {
  id: string; staff_member_id: string; center_id: string; assignment_id: string | null;
  work_date: string; check_in_at: string; check_out_at:string|null; close_mutation_id:string|null; status: "OPEN" | "CLOSED";
}
interface PhotoRow {
  id: string; timekeeping_session_id: string; staff_member_id: string; center_id: string;
  client_upload_key: string; object_key: string; mime_type: PhotoMime;
  byte_size: number; sha256: string; bound_at: string; delete_after: string | null;
  status: PhotoState;
}
const MAX_BYTES = 350 * 1024;
const KEY = /^[a-zA-Z0-9_-]{16,128}$/;
const DEADLINE_DAYS = 15;

export function validateCameraPhoto(bytes: ArrayBuffer, mimeType: string, clientUploadKey: string): asserts mimeType is PhotoMime {
  if (!KEY.test(clientUploadKey) || !(bytes instanceof ArrayBuffer) ||
    bytes.byteLength < 128 || bytes.byteLength > MAX_BYTES) invalid("Invalid camera photo size or retry key");
  const b = new Uint8Array(bytes);
  const jpeg = mimeType === "image/jpeg" && b[0] === 255 && b[1] === 216 &&
    b[2] === 255 && b.at(-2) === 255 && b.at(-1) === 217;
  const webp = mimeType === "image/webp" &&
    String.fromCharCode(...b.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...b.subarray(8, 12)) === "WEBP";
  if (!jpeg && !webp) invalid("Camera photo format or signature mismatch");
}
export async function cameraPhotoSha256(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map(v => v.toString(16).padStart(2, "0")).join("");
}

/** PAP-1430: optional photo binding AFTER canonical TimekeepingSession commit; never a clock writer. */
export class WorkforcePhotoSoftGateService {
  private readonly storage:(typeof PHOTO_STORAGE)[CameraEvidencePhase];
  constructor(
    private readonly db: D1Database,
    private readonly bucket: R2Bucket,
    private readonly access: AccessService,
    private readonly clock: () => Date = () => new Date(),
    private readonly phase:CameraEvidencePhase = "CHECK_IN",
  ) {
    if(phase!=="CHECK_IN"&&phase!=="CHECK_OUT")invalid("Unknown camera evidence phase");
    this.storage=PHOTO_STORAGE[phase];
  }

  async uploadSelf(context: RequestContext, principal: AccessPrincipal, input: {
    sessionId: SessionId; clientUploadKey: string; mimeType: string; bytes: ArrayBuffer;
  }): Promise<{photoId: EvidenceId; sessionId: SessionId; status: "BOUND"}> {
    validateCameraPhoto(input.bytes, input.mimeType, input.clientUploadKey);
    const session = await this.requireOwnedSession(principal, input.sessionId);
    const sha256 = await cameraPhotoSha256(input.bytes);
    const priorKey = await this.db.prepare(
      "SELECT * FROM "+this.storage.evidence+" WHERE staff_member_id=? AND client_upload_key=?",
    ).bind(session.staff_member_id, input.clientUploadKey).first<PhotoRow>();
    if (priorKey) return this.verifyReplay(priorKey, session, sha256, input);
    const bound = await this.db.prepare(
      "SELECT id FROM "+this.storage.evidence+" WHERE timekeeping_session_id=? LIMIT 1",
    ).bind(session.id).first<{id:string}>();
    if (bound) conflict("This TimekeepingSession already has photo evidence; retry with the original key");

    const retention = async () => {
      const finalized = (await this.db.prepare(
        "SELECT finalized_at FROM payroll_staff_settlements " +
        "WHERE staff_member_id=? AND center_id=? AND ? BETWEEN period_start_date AND period_end_date AND status='FINALIZED' LIMIT 2",
      ).bind(session.staff_member_id, session.center_id, session.work_date).all<{finalized_at:string}>()).results;
      const now=this.clock().toISOString();
      if(finalized.length>1) unavailable("Ambiguous photo retention settlement");
      const timestamp=finalized[0]?Date.parse(finalized[0].finalized_at):null;
      if(timestamp!==null&&!Number.isFinite(timestamp))unavailable("Invalid photo retention settlement");
      const deleteAfter=timestamp===null?null:new Date(timestamp+DEADLINE_DAYS*86400000).toISOString();
      if(deleteAfter!==null&&deleteAfter<=now)conflict("Photo retention expired for this finalized Staff payroll period");
      return {now,deleteAfter};
    };
    await retention();
    const photoId = createCanonicalId<EvidenceKind>();
    const objectKey = this.storage.prefix + session.center_id + "/" +
      session.staff_member_id + "/" + session.id + "/" + photoId +
      (input.mimeType === "image/webp" ? ".webp" : ".jpg");

    try {
      const stored = await this.bucket.put(objectKey, input.bytes, {
        httpMetadata: { contentType: input.mimeType, cacheControl: "private, no-store" },
        customMetadata: { sha256, photoProtocol: this.storage.protocol },
      });
      if (!stored || stored.size !== input.bytes.byteLength) unavailable("R2 failed to confirm photo size");
    } catch (cause) {
      unavailable("Private photo storage unavailable", cause);
    }
    const {now,deleteAfter}=await retention();
    try {
      const event = createAuditEvent(context, this.storage.boundAction,
        this.storage.evidence, photoId,
        { sessionId:session.id, centerId:session.center_id, staffMemberId:session.staff_member_id,
          byteSize:input.bytes.byteLength, sha256 }, {type:"user",id:principal.userId},now);
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare(
          "INSERT INTO "+this.storage.evidence+" " +
          "(id,timekeeping_session_id,staff_member_id,center_id,client_upload_key,object_key," +
          "mime_type,byte_size,sha256,bound_at,delete_after,status) " +
          "VALUES(?,?,?,?,?,?,?,?,?,?,?,'BOUND')",
        ).bind(photoId, session.id, session.staff_member_id, session.center_id,
          input.clientUploadKey, objectKey, input.mimeType, input.bytes.byteLength, sha256, now, deleteAfter),
        new AuditRepository(this.db).prepareAppend(event),
      ]);
    } catch (cause) {
      // A thrown batch can be a lost acknowledgement of a committed receipt.
      // Never delete the candidate until a different winning receipt is proven.
      const raced = await this.db.prepare(
        "SELECT * FROM "+this.storage.evidence+" WHERE staff_member_id=? AND client_upload_key=?",
      ).bind(session.staff_member_id,input.clientUploadKey).first<PhotoRow>()
        .catch(error => unavailable("Photo receipt reconciliation unavailable",error));
      if (raced) {
        if (raced.object_key !== objectKey) await this.bucket.delete(objectKey).catch(() => {});
        return this.verifyReplay(raced, session, sha256, input);
      }
      // Uncertain outcome: leave the private orphan for bounded retention reconciliation.
      unavailable("Photo receipt not yet confirmed; retry with the original key",cause);
    }
    return { photoId, sessionId:input.sessionId, status:"BOUND" };
  }

  /** Persist the latest failure/decline reason without touching canonical clock/payroll. */
  async recordMissingSelf(context: RequestContext, principal: AccessPrincipal, input: {
    sessionId: SessionId; reason: string; clientEventKey: string;
  }): Promise<{sessionId:SessionId;status:"MISSING_EVIDENCE"|"BOUND"}> {
    const allowed = ["CAMERA_DENIED","CAMERA_UNAVAILABLE","CAPTURE_CANCELLED","UPLOAD_FAILED"];
    if (!allowed.includes(input.reason) || !KEY.test(input.clientEventKey))
      invalid("Unknown photo evidence missing reason or event key");
    const session=await this.requireOwnedSession(principal,input.sessionId);
    const bound=await this.db.prepare(
      "SELECT * FROM "+this.storage.evidence+" WHERE timekeeping_session_id=?",
    ).bind(session.id).first<PhotoRow>();
    if (bound?.status==="BOUND") {
      await this.requireStoredPhoto(bound);
      return {sessionId:input.sessionId,status:"BOUND"};
    }
    const query="SELECT session_id,reason FROM "+this.storage.missing+" " +
      "WHERE staff_member_id=? AND client_event_key=?";
    const prior=await this.db.prepare(query).bind(session.staff_member_id,input.clientEventKey)
      .first<{session_id:string;reason:string}>();
    if(prior) {
      if(prior.session_id!==session.id||prior.reason!==input.reason)
        conflict("Missing-evidence event replay mismatch");
      return {sessionId:input.sessionId,status:"MISSING_EVIDENCE"};
    }
    const now=this.clock().toISOString();
    const event=createAuditEvent(context,this.storage.missingAction,
      "timekeeping_session",input.sessionId,
      {staffMemberId:session.staff_member_id,centerId:session.center_id,
        sessionId:session.id,reason:input.reason}, {type:"user",id:principal.userId},now);
    try {
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare(
          "INSERT INTO "+this.storage.missing+" " +
          "(id,session_id,staff_member_id,center_id,client_event_key,reason,recorded_at) " +
          "VALUES(?,?,?,?,?,?,?)",
        ).bind(createCanonicalId<"workforce_checkin_photo_missing_event"|"workforce_checkout_photo_missing_event">(),session.id,
          session.staff_member_id,session.center_id,input.clientEventKey,input.reason,now),
        new AuditRepository(this.db).prepareAppend(event),
      ]);
    } catch(cause) {
      const raced=await this.db.prepare(query).bind(session.staff_member_id,input.clientEventKey)
        .first<{session_id:string;reason:string}>().catch(()=>null);
      if(raced?.session_id===session.id&&raced?.reason===input.reason)
        return {sessionId:input.sessionId,status:"MISSING_EVIDENCE"};
      if(raced)conflict("Concurrent missing-evidence audit replay mismatch");
      unavailable("Missing-evidence audit unavailable",cause);
    }
    return {sessionId:input.sessionId,status:"MISSING_EVIDENCE"};
  }

  /** A missing or deleted photo NEVER rewrites/invalidates the TimekeepingSession. */
  async evidenceStateSelf(principal: AccessPrincipal, sessionId: SessionId): Promise<{
    sessionId: SessionId; photoEvidenceStatus: "MISSING_EVIDENCE"|"BOUND"|"DELETED"; missingReason:string|null;
  }> {
    await this.requireOwnedSession(principal, sessionId);
    const row = await this.db.prepare(
      "SELECT * FROM "+this.storage.evidence+" WHERE timekeeping_session_id=?",
    ).bind(sessionId).first<PhotoRow>();
    if (row?.status==="BOUND") await this.requireStoredPhoto(row);
    const photoEvidenceStatus=row?.status==="BOUND"?"BOUND":
      row?.status==="DELETED"?"DELETED":"MISSING_EVIDENCE";
    const latestReason=photoEvidenceStatus==="MISSING_EVIDENCE" ? await this.db.prepare(
      "SELECT reason FROM "+this.storage.missing+" " +
      "WHERE session_id=? ORDER BY recorded_at DESC,id DESC LIMIT 1",
    ).bind(sessionId).first<{reason:string}>() : null;
    return {sessionId,photoEvidenceStatus,missingReason:
      photoEvidenceStatus==="MISSING_EVIDENCE"?(latestReason?.reason??"CAPTURE_PENDING"):null};
  }

  private async verifyReplay(
    prior: PhotoRow, session: SessionRow, sha256: string,
    input: {sessionId:SessionId;clientUploadKey:string;mimeType:string;bytes:ArrayBuffer},
  ): Promise<{photoId:EvidenceId;sessionId:SessionId;status:"BOUND"}> {
    if (prior.timekeeping_session_id !== session.id || prior.center_id !== session.center_id ||
      prior.mime_type !== input.mimeType || prior.byte_size !== input.bytes.byteLength ||
      prior.sha256 !== sha256 || prior.status !== "BOUND") conflict("Photo evidence replay mismatch");
    await this.requireStoredPhoto(prior);
    return {photoId:parseCanonicalId<EvidenceKind>(prior.id),
      sessionId:input.sessionId,status:"BOUND"};
  }

  private async requireStoredPhoto(receipt: PhotoRow): Promise<void> {
    if(this.phase==="CHECK_OUT"){
      const id=parseCanonicalId<EvidenceKind>(receipt.id);
      const expected=this.storage.prefix+receipt.center_id+"/"+receipt.staff_member_id+"/"+receipt.timekeeping_session_id+"/"+id+(receipt.mime_type==="image/webp"?".webp":".jpg");
      if(receipt.object_key!==expected||!(receipt.mime_type==="image/jpeg"||receipt.mime_type==="image/webp"))unavailable("Checkout photo custody mismatch");
    }
    const object = await this.bucket.head(receipt.object_key).catch(cause => unavailable("R2 unavailable",cause));
    if(this.phase==="CHECK_OUT"&&object&&(object.customMetadata?.photoProtocol!==this.storage.protocol||object.httpMetadata?.contentType!==receipt.mime_type))unavailable("Checkout photo metadata mismatch");
    if (!object || object.size !== receipt.byte_size || object.customMetadata?.sha256 !== receipt.sha256)
      unavailable("Previously uploaded photo proof is not available");
  }

  private async requireOwnedSession(principal:AccessPrincipal, sessionId:SessionId):Promise<SessionRow> {
    const staffId = principal.staffMemberId;
    if (!staffId) forbidden();
    const row = await this.db.prepare(
      "SELECT id,staff_member_id,center_id,assignment_id,work_date,check_in_at,check_out_at,close_mutation_id,status " +
      "FROM workforce_timekeeping_sessions WHERE id=? AND staff_member_id=?",
    ).bind(sessionId,staffId).first<SessionRow>();
    if (!row) forbidden();
    const proof = await new WorkforceStaffMemberAccessProofProvider(this.db).getProof(staffId);
    if (!proof?.active) forbidden();
    const centerId = parseCanonicalId<"center">(row.center_id);
    await this.access.authorizeSurface(principal,"TOS",{centerId,targetStaffMemberId:staffId},proof);
    await this.access.authorize(principal,"staff.timekeeping.record_self",{centerId,targetStaffMemberId:staffId});
    if(this.phase==="CHECK_OUT"){
      if(row.status!=="CLOSED"||!row.check_out_at||!row.close_mutation_id||row.check_out_at<=row.check_in_at)conflict("Checkout evidence requires a committed self checkout");
      // The canonical self-checkout writer appends this proof atomically with its clock CAS.
      const checkout=await this.db.prepare("SELECT COUNT(*) n FROM audit_events WHERE subject_type='timekeeping_session' AND subject_id=? AND action='WORKFORCE_TIMEKEEPING_CHECKED_OUT' AND actor_type='user' AND actor_id=? AND outcome='succeeded' AND occurred_at=? AND json_extract(payload_json,'$.staffMemberId')=? AND json_extract(payload_json,'$.centerId')=? AND json_extract(payload_json,'$.assignmentId') IS ? AND json_extract(payload_json,'$.workDate')=? AND json_extract(payload_json,'$.checkInAt')=? AND json_extract(payload_json,'$.checkOutAt')=?").bind(row.id,principal.userId,row.check_out_at,row.staff_member_id,row.center_id,row.assignment_id,row.work_date,row.check_in_at,row.check_out_at).first<{n:number}>();
      if(checkout?.n!==1)forbidden();
    }
    return row;
  }
}
function invalid(message:string):never {throw new DomainError({
  code:ErrorCode.WorkforceTimekeepingInvalidInput,message,category:"validation",httpStatus:400,
});}
function conflict(message:string):never {throw new DomainError({
  code:ErrorCode.WorkforceTimekeepingConflict,message,category:"conflict",httpStatus:409,
});}
function forbidden():never {throw new DomainError({
  code:ErrorCode.AccessPermissionDenied,message:"Photo evidence access denied",category:"forbidden",httpStatus:403,
});}
function unavailable(message:string,cause?:unknown):never {throw new DomainError({
  code:ErrorCode.WorkforceTimekeepingPolicyUnavailable,message,
  category:"infrastructure",httpStatus:503,retryable:true,...(cause===undefined?{}:{cause}),
});}
