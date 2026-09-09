import type { RequestContext } from "../../../app/request-context";
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { CommandReplayEvidence } from "../../../transport/command-replay-evidence";
import type { TimekeepingCorrection, TimekeepingCorrectionId, TimekeepingCorrectionType } from "../domain/timekeeping-correction";
import type { TimekeepingSessionId } from "../domain/timekeeping";

const SCOPE = "workforce.timekeeping.correct";

type SessionRow = { id:string;staff_member_id:string;center_id:string;assignment_id:string|null;work_date:string;status:"OPEN"|"CLOSED";check_in_at:string;check_out_at:string|null };
type CorrectionRow = { id:string;timekeeping_session_id:string;correction_type:TimekeepingCorrectionType;reason:string;original_facts_json:string;corrected_check_in_at:string;corrected_check_out_at:string;created_by_user_id:string;supersedes_correction_id:string|null;created_at:string };

export interface CreateTimekeepingCorrectionInput extends CommandReplayEvidence {
  sessionId: TimekeepingSessionId;
  correctionType: "CHECK_IN_AT" | "CHECK_OUT_AT";
  correctedAt: string;
  reason: string;
  expectedLatestCorrectionId: TimekeepingCorrectionId | null;
}

export interface TimekeepingCorrectionResult {
  correction: TimekeepingCorrection;
  effective: { checkInAt: string; checkOutAt: string; durationSeconds: number };
}

export class TimekeepingCorrectionService {
  constructor(private readonly db:D1Database,private readonly access:Pick<AccessService,"authorizeSurface"|"authorize">,private readonly clock:()=>Date=()=>new Date()){}

  async create(context:RequestContext,principal:AccessPrincipal,input:CreateTimekeepingCorrectionInput):Promise<TimekeepingCorrectionResult>{
    const session=await this.session(input.sessionId);if(!session)notFound();
    const resource={centerId:parseCanonicalId<"center">(session.center_id)};
    await this.access.authorizeSurface(principal,"BO",resource);await this.access.authorize(principal,"staff.timekeeping.correct",resource);
    if(session.status!=="CLOSED"||!session.check_out_at)conflict("Only CLOSED TimekeepingSession rows can be corrected in F2; missing checkout is owned by F4");
    const reason=requiredReason(input.reason),correctedAt=instant(input.correctedAt);
    const replay=await this.replay(input);if(replay)return replay;
    const latest=await this.latest(input.sessionId);
    if((latest?.id??null)!==input.expectedLatestCorrectionId)conflict("Timekeeping correction lineage is stale");
    const currentIn=latest?.correctedCheckInAt??session.check_in_at,currentOut=latest?.correctedCheckOutAt??session.check_out_at;
    const correctedCheckInAt=input.correctionType==="CHECK_IN_AT"?correctedAt:currentIn;
    const correctedCheckOutAt=input.correctionType==="CHECK_OUT_AT"?correctedAt:currentOut;
    if(correctedCheckOutAt<=correctedCheckInAt)invalid("Corrected checkout must be after corrected check-in");
    await this.requireWorkDate(resource.centerId,session.work_date,correctedCheckInAt);
    const id=createCanonicalId<"timekeeping_correction">(),at=this.clock().toISOString();
    const originalFacts={checkInAt:session.check_in_at,checkOutAt:session.check_out_at,assignmentId:session.assignment_id,workDate:session.work_date};
    const correction:TimekeepingCorrection={id,timekeepingSessionId:input.sessionId,correctionType:input.correctionType,reason,originalFacts,correctedCheckInAt,correctedCheckOutAt,createdByUserId:principal.userId,supersedesCorrectionId:latest?.id??null,createdAt:at};
    const result:TimekeepingCorrectionResult={correction,effective:{checkInAt:correctedCheckInAt,checkOutAt:correctedCheckOutAt,durationSeconds:duration(correctedCheckInAt,correctedCheckOutAt)}};
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"WORKFORCE_TIMEKEEPING_CORRECTION_CREATED","timekeeping_correction",id,{timekeepingSessionId:input.sessionId,correctionType:input.correctionType,reason,recorded:originalFacts,effectiveBefore:{checkInAt:currentIn,checkOutAt:currentOut},effectiveAfter:result.effective,supersedesCorrectionId:latest?.id??null},{type:"user",id:principal.userId},at));
    const insert=this.db.prepare(`INSERT INTO workforce_timekeeping_corrections(id,timekeeping_session_id,correction_type,reason,original_facts_json,corrected_check_in_at,corrected_check_out_at,created_by_user_id,supersedes_correction_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(id,input.sessionId,input.correctionType,reason,JSON.stringify(originalFacts),correctedCheckInAt,correctedCheckOutAt,principal.userId,latest?.id??null,at);
    const receipt=this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`).bind(createCanonicalId<"command_receipt">(),SCOPE,input.idempotencyKeyHash,input.requestFingerprint,id,JSON.stringify(result),at);
    try{await new D1AtomicWriter(this.db).commit([insert,audit,receipt]);}catch(cause){const raced=await this.replay(input);if(raced)return raced;mapWrite(cause);}
    return result;
  }

  private async session(id:TimekeepingSessionId){return this.db.prepare(`SELECT id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at FROM workforce_timekeeping_sessions WHERE id=?`).bind(id).first<SessionRow>();}
  private async latest(sessionId:TimekeepingSessionId):Promise<TimekeepingCorrection|null>{const row=await this.db.prepare(`SELECT c.* FROM workforce_timekeeping_corrections c WHERE c.timekeeping_session_id=? AND NOT EXISTS(SELECT 1 FROM workforce_timekeeping_corrections n WHERE n.supersedes_correction_id=c.id) LIMIT 1`).bind(sessionId).first<CorrectionRow>();return row?mapCorrection(row):null;}
  private async replay(input:CommandReplayEvidence):Promise<TimekeepingCorrectionResult|null>{const row=await this.db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(SCOPE,input.idempotencyKeyHash).first<{request_fingerprint:string;result_json:string}>();if(!row)return null;if(row.request_fingerprint!==input.requestFingerprint)conflict("Idempotency key was reused with a different timekeeping correction command");return JSON.parse(row.result_json) as TimekeepingCorrectionResult;}
  private async requireWorkDate(centerId:CanonicalId<"center">,workDate:string,checkInAt:string){const row=await this.db.prepare(`SELECT time_zone FROM centers WHERE id=?`).bind(centerId).first<{time_zone:string}>();if(!row)invalid("Correction Center is unavailable");if(localDate(checkInAt,row.time_zone)!==workDate)invalid("Corrected check-in must remain on the TimekeepingSession Center-local workDate");}
}

function mapCorrection(row:CorrectionRow):TimekeepingCorrection{return{id:parseCanonicalId<"timekeeping_correction">(row.id),timekeepingSessionId:parseCanonicalId<"timekeeping_session">(row.timekeeping_session_id),correctionType:row.correction_type,reason:row.reason,originalFacts:parseOriginalFacts(row.original_facts_json),correctedCheckInAt:row.corrected_check_in_at,correctedCheckOutAt:row.corrected_check_out_at,createdByUserId:parseCanonicalId<"access_user">(row.created_by_user_id),supersedesCorrectionId:row.supersedes_correction_id?parseCanonicalId<"timekeeping_correction">(row.supersedes_correction_id):null,createdAt:row.created_at};}
function parseOriginalFacts(value:string):TimekeepingCorrection["originalFacts"]{let parsed:unknown;try{parsed=JSON.parse(value) as unknown;}catch{throw new Error("Stored timekeeping correction facts are invalid JSON");}if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw new Error("Stored timekeeping correction facts are invalid");const row=parsed as Record<string,unknown>;if(typeof row.checkInAt!=="string"||typeof row.checkOutAt!=="string"||typeof row.workDate!=="string"||(row.assignmentId!==null&&typeof row.assignmentId!=="string"))throw new Error("Stored timekeeping correction facts are incomplete");return{checkInAt:row.checkInAt,checkOutAt:row.checkOutAt,assignmentId:row.assignmentId,workDate:row.workDate};}
function instant(value:string){const parsed=Date.parse(value);if(!Number.isFinite(parsed)||new Date(parsed).toISOString()!==value)invalid("Corrected timestamp must be a canonical UTC instant");return value;}
function requiredReason(value:string){const v=value.trim();if(v.length<3||v.length>500)invalid("Correction reason must be between 3 and 500 characters");return v;}
function duration(a:string,b:string){const seconds=(Date.parse(b)-Date.parse(a))/1000;if(!Number.isSafeInteger(seconds)||seconds<=0)invalid("Corrected duration is invalid");return seconds;}
function localDate(value:string,timeZone:string){try{const parts=new Intl.DateTimeFormat("en-US",{timeZone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(value));const map=Object.fromEntries(parts.map(p=>[p.type,p.value]));return`${map.year}-${map.month}-${map.day}`;}catch{invalid("Center timezone is invalid");}}
function mapWrite(cause:unknown):never{const v=String(cause);if(v.includes("CORRECTION_LINEAGE_INVALID")||v.includes("idx_workforce_timekeeping_correction_root")||v.includes("idx_workforce_timekeeping_correction_successor"))conflict("Timekeeping correction lineage changed concurrently");if(v.includes("CORRECTION_SESSION_INVALID"))conflict("TimekeepingSession is no longer eligible for correction");throw cause;}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.WorkforceTimekeepingInvalidInput,message,category:"validation",httpStatus:400});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.WorkforceTimekeepingConflict,message,category:"conflict",httpStatus:409});}
function notFound():never{throw new DomainError({code:ErrorCode.NotFound,message:"TimekeepingSession was not found",category:"not_found",httpStatus:404});}
