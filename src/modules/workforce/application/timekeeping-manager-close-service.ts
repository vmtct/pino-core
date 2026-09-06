import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { CommandReplayEvidence } from "../../../transport/command-replay-evidence";
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { TimekeepingSession, TimekeepingSessionId } from "../domain/timekeeping";

const SCOPE = "workforce.timekeeping.missed_checkout.resolve";
type SessionRow = { id:string;staff_member_id:string;center_id:string;assignment_id:string|null;work_date:string;status:"OPEN"|"CLOSED";check_in_at:string;check_out_at:string|null;close_mutation_id:string|null;created_at:string;updated_at:string };
export interface ResolveMissedCheckoutInput extends CommandReplayEvidence { sessionId:TimekeepingSessionId;checkOutAt:string;reason:string }
export interface ResolveMissedCheckoutResult { session:TimekeepingSession;resolution:{reason:string;resolvedByUserId:CanonicalId<"access_user">;resolvedAt:string} }

export class TimekeepingManagerCloseService {
  constructor(private readonly db:D1Database,private readonly access:Pick<AccessService,"authorizeSurface"|"authorize">,private readonly clock:()=>Date=()=>new Date()){}
  async resolve(context:RequestContext,principal:AccessPrincipal,input:ResolveMissedCheckoutInput):Promise<ResolveMissedCheckoutResult>{
    const replay=await this.replay(input);if(replay)return replay;
    const row=await this.db.prepare(`SELECT * FROM workforce_timekeeping_sessions WHERE id=?`).bind(input.sessionId).first<SessionRow>();
    if(!row)notFound();
    const resource={centerId:parseCanonicalId<"center">(row.center_id),targetStaffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id)};
    await this.access.authorizeSurface(principal,"BO",resource);await this.access.authorize(principal,"staff.timekeeping.correct",resource);
    if(row.status!=="OPEN"||row.check_out_at!==null||row.close_mutation_id!==null)conflict("TimekeepingSession is no longer OPEN");
    const reason=requiredReason(input.reason),checkOutAt=instant(input.checkOutAt);if(checkOutAt<=row.check_in_at)invalid("Resolved checkout must be after recorded check-in");
    const mutationId=createCanonicalId<"workforce_mutation">(),resolvedAt=this.clock().toISOString();
    const session=mapClosed(row,checkOutAt,resolvedAt),result:ResolveMissedCheckoutResult={session,resolution:{reason,resolvedByUserId:principal.userId,resolvedAt}};
    const event=createAuditEvent(context,"WORKFORCE_TIMEKEEPING_MISSED_CHECKOUT_RESOLVED","timekeeping_session",input.sessionId,{staffMemberId:row.staff_member_id,centerId:row.center_id,assignmentId:row.assignment_id,workDate:row.work_date,checkInAt:row.check_in_at,checkOutAt,reason,resolutionType:"MANAGER_MISSED_CHECKOUT"},{type:"user",id:principal.userId},resolvedAt);
    const update=this.db.prepare(`UPDATE workforce_timekeeping_sessions SET status='CLOSED',check_out_at=?,close_mutation_id=?,updated_at=? WHERE id=? AND status='OPEN' AND check_out_at IS NULL AND close_mutation_id IS NULL`).bind(checkOutAt,mutationId,resolvedAt,input.sessionId);
    const audit=conditionalAudit(this.db,event,`EXISTS(SELECT 1 FROM workforce_timekeeping_sessions WHERE id=? AND status='CLOSED' AND close_mutation_id=?)`,[input.sessionId,mutationId]);
    const receipt=this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workforce_timekeeping_sessions WHERE id=? AND status='CLOSED' AND close_mutation_id=?)`).bind(createCanonicalId<"command_receipt">(),SCOPE,input.idempotencyKeyHash,input.requestFingerprint,input.sessionId,JSON.stringify(result),resolvedAt,input.sessionId,mutationId);
    try{const committed=await new D1AtomicWriter(this.db).commit([update,audit,receipt]);if(Number(committed[0]?.meta.changes??0)!==1)conflict("TimekeepingSession was closed concurrently");}
    catch(cause){const raced=await this.replay(input);if(raced)return raced;const text=String(cause);if(text.includes("UNIQUE constraint failed: command_receipts"))conflict("Missed-checkout command conflicts with an existing resolution");throw cause;}
    return result;
  }
  private async replay(input:CommandReplayEvidence):Promise<ResolveMissedCheckoutResult|null>{const row=await this.db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(SCOPE,input.idempotencyKeyHash).first<{request_fingerprint:string;result_json:string}>();if(!row)return null;if(row.request_fingerprint!==input.requestFingerprint)conflict("Idempotency key was reused with a different missed-checkout command");return JSON.parse(row.result_json) as ResolveMissedCheckoutResult;}
}
function mapClosed(row:SessionRow,checkOutAt:string,updatedAt:string):TimekeepingSession{return{id:parseCanonicalId<"timekeeping_session">(row.id),staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),centerId:parseCanonicalId<"center">(row.center_id),assignmentId:row.assignment_id?parseCanonicalId<"shift_assignment">(row.assignment_id):null,workDate:row.work_date,status:"CLOSED",checkInAt:row.check_in_at,checkOutAt,createdAt:row.created_at,updatedAt};}
function conditionalAudit(db:D1Database,event:ReturnType<typeof createAuditEvent>,predicate:string,args:unknown[]):D1PreparedStatement{return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${predicate}`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,...args);}
function instant(value:string){const parsed=Date.parse(value);if(!Number.isFinite(parsed)||new Date(parsed).toISOString()!==value)invalid("Resolved checkout must be a canonical UTC instant");return value;}
function requiredReason(value:string){const reason=value.trim();if(reason.length<3||reason.length>500)invalid("Resolution reason must be between 3 and 500 characters");return reason;}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.WorkforceTimekeepingInvalidInput,message,category:"validation",httpStatus:400});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.WorkforceTimekeepingConflict,message,category:"conflict",httpStatus:409});}
function notFound():never{throw new DomainError({code:ErrorCode.WorkforceTimekeepingOpenSessionNotFound,message:"TimekeepingSession was not found",category:"not_found",httpStatus:404});}
