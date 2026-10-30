import type { RequestContext } from "../../../app/request-context";
import type { StaffPrivateDataService } from "../../../app/staff-private-data-service";
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";

type StaffId = CanonicalId<"staff_member">;
type CompensationId = CanonicalId<"staff_compensation">;
interface Row {
  id: string; staff_member_id: string; effective_from: string; amount_minor: number;
  currency: "VND"; note: string | null; version: number; updated_at: string;
}
export interface StaffCompensationEntry {
  id: CompensationId; staffMemberId: StaffId; effectiveFrom: string;
  periodUntilExclusive: string | null; state: "CURRENT" | "HISTORICAL" | "SCHEDULED";
  amountMinor: number; currency: "VND"; note: string | null; version: number; updatedAt: string;
}
export interface CompensationInput { effectiveFrom: string; amountMinor: number; note?: string | null }

/** Private-only service. Ordinary Staff directory must never call this. */
export class StaffCompensationService {
  constructor(
    private readonly db: D1Database,
    private readonly privateData: Pick<StaffPrivateDataService,"authorize">,
    private readonly access: Pick<AccessService,"authorize">,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async list(context: RequestContext, principal: AccessPrincipal, staffId: StaffId, centerId?: CenterId) {
    if(!this.founderActorMatches(context,principal)) await this.privateData.authorize(principal,staffId,centerId);
    await this.requireStaff(staffId);
    const rows=await this.rows(staffId);
    await new AuditRepository(this.db).prepareAppend(createAuditEvent(context,
      "WORKFORCE_STAFF_COMPENSATION_VIEWED","staff_member",staffId,
      {recordCount:rows.length,scopeType:centerId?"CENTER":"GLOBAL",...(centerId?{centerId}:{})},
      {type:"user",id:principal.userId},this.clock().toISOString())).run();
    return projectCompensation(rows,vietnamDate(this.clock()));
  }

  async create(context: RequestContext, principal: AccessPrincipal, staffId: StaffId,
    input: CompensationInput, centerId?: CenterId): Promise<StaffCompensationEntry> {
    await this.authorizeWrite(context,principal,staffId,centerId);
    await this.requireStaff(staffId);
    const data=validateInput(input), now=this.clock().toISOString();
    const id=createCanonicalId<"staff_compensation">();
    const event=createAuditEvent(context,"WORKFORCE_STAFF_COMPENSATION_CREATED","staff_compensation",
      id,{staffMemberId:staffId,effectiveFrom:data.effectiveFrom},{type:"user",id:principal.userId},now);
    try {
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare("INSERT INTO workforce_staff_compensation_history (id,staff_member_id,effective_from,amount_minor,currency,note,version,last_mutation_id,created_by_user_id,created_at,updated_by_user_id,updated_at) VALUES(?,?,?,?,'VND',?,1,?,?,?,?,?)")
          .bind(id,staffId,data.effectiveFrom,data.amountMinor,data.note,id,principal.userId,now,principal.userId,now),
        new AuditRepository(this.db).prepareAppend(event),
      ]);
    } catch (cause) { writeFailure(cause); }
    return projectCompensation(await this.rows(staffId),vietnamDate(this.clock())).find((row)=>row.id===id)!;
  }

  async correct(context: RequestContext, principal: AccessPrincipal, staffId: StaffId,
    entryId: CompensationId, input: {amountMinor:number;note?:string|null;expectedVersion:number},
    centerId?: CenterId): Promise<StaffCompensationEntry> {
    await this.authorizeWrite(context,principal,staffId,centerId);
    await this.requireStaff(staffId);
    if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1) invalid();
    const prior=await this.db.prepare("SELECT effective_from,version,note FROM workforce_staff_compensation_history WHERE id=? AND staff_member_id=?")
      .bind(entryId,staffId).first<{effective_from:string;version:number;note:string|null}>();
    if(!prior) notFound();
    if(prior.version!==input.expectedVersion) conflict();
    const data=validateInput({effectiveFrom:prior.effective_from,amountMinor:input.amountMinor,note:input.note===undefined?prior.note:input.note});
    const now=this.clock().toISOString();
    const mutationId=createCanonicalId<"staff_compensation_mutation">();
    const event=createAuditEvent(context,"WORKFORCE_STAFF_COMPENSATION_CORRECTED","staff_compensation",
      entryId,{staffMemberId:staffId,effectiveFrom:prior.effective_from,fromVersion:prior.version,toVersion:prior.version+1},
      {type:"user",id:principal.userId},now);
    try {
      const result=await new D1AtomicWriter(this.db).commit([
        this.db.prepare("UPDATE workforce_staff_compensation_history SET amount_minor=?,note=?,version=version+1,last_mutation_id=?,updated_by_user_id=?,updated_at=? WHERE id=? AND staff_member_id=? AND version=?")
          .bind(data.amountMinor,data.note,mutationId,principal.userId,now,entryId,staffId,input.expectedVersion),
        this.db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM workforce_staff_compensation_history WHERE id=? AND staff_member_id=? AND last_mutation_id=?)")
          .bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,entryId,staffId,mutationId),
      ]);
      if(Number(result[0]?.meta.changes??0)!==1) conflict();
    } catch(cause) {
      if(cause instanceof DomainError) throw cause;
      writeFailure(cause);
    }
    return projectCompensation(await this.rows(staffId),vietnamDate(this.clock())).find((row)=>row.id===entryId)!;
  }

  private founderActorMatches(context:RequestContext,principal:AccessPrincipal):boolean {
    return context.actor?.actorType==="founder" && context.actor.subject===principal.userId;
  }
  private async authorizeWrite(context:RequestContext, principal: AccessPrincipal, staffId: StaffId, centerId?: CenterId) {
    // The FounderControlPlane verifies active GLOBAL founder role before creating this actor context.
    // Never infer HO authority from a generic BO permission or from a client-supplied header.
    if(this.founderActorMatches(context,principal))return;
    await this.privateData.authorize(principal,staffId,centerId);
    // HO-owned salary rates require explicit compensation-specific authorization.
    // General BO Staff update rights must not imply financial policy authority.
    await this.access.authorize(principal,"staff.compensation.manage",
      {targetStaffMemberId:staffId,...(centerId?{centerId}:{})});
    await this.access.authorize(principal,"staff.record.update",
      {targetStaffMemberId:staffId,...(centerId?{centerId}:{})});
  }
  private async requireStaff(staffId: StaffId) {
    const row=await this.db.prepare("SELECT 1 ok FROM workforce_staff_members WHERE id=?").bind(staffId).first<{ok:number}>();
    if(!row) throw new DomainError({code:ErrorCode.WorkforceStaffMemberNotFound,message:"StaffMember not found",category:"not_found",httpStatus:404});
  }
  private async rows(staffId: StaffId) {
    return (await this.db.prepare("SELECT id,staff_member_id,effective_from,amount_minor,currency,note,version,updated_at FROM workforce_staff_compensation_history WHERE staff_member_id=? ORDER BY effective_from DESC,id DESC")
      .bind(staffId).all<Row>()).results;
  }
}
function projectCompensation(rows: readonly Row[],today:string): StaffCompensationEntry[] {
  const current=rows.find((row)=>row.effective_from<=today)?.id;
  return rows.map((row,index)=>({
    id:parseCanonicalId<"staff_compensation">(row.id),
    staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),
    effectiveFrom:row.effective_from,periodUntilExclusive:index===0?null:rows[index-1]!.effective_from,
    state:row.effective_from>today?"SCHEDULED":row.id===current?"CURRENT":"HISTORICAL",
    amountMinor:row.amount_minor,currency:"VND",note:row.note,version:row.version,updatedAt:row.updated_at,
  }));
}
function vietnamDate(date:Date):string {
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Ho_Chi_Minh",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(date);
  const p=Object.fromEntries(parts.map((item)=>[item.type,item.value]));
  return [p.year,p.month,p.day].join("-");
}
function validateInput(input:CompensationInput) {
  const parsed=Date.parse(input.effectiveFrom+"T00:00:00.000Z");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveFrom)||!Number.isFinite(parsed)||new Date(parsed).toISOString().slice(0,10)!==input.effectiveFrom) invalid();
  if(!Number.isSafeInteger(input.amountMinor)||input.amountMinor<1||input.amountMinor>1_000_000_000_000) invalid();
  if(input.note!==undefined&&input.note!==null&&(typeof input.note!=="string"||input.note.length>500)) invalid();
  return {effectiveFrom:input.effectiveFrom,amountMinor:input.amountMinor,note:input.note?.trim()||null};
}
function invalid():never { throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid compensation entry",category:"validation",httpStatus:400}); }
function notFound():never { throw new DomainError({code:ErrorCode.NotFound,message:"Compensation entry not found",category:"not_found",httpStatus:404}); }
function conflict():never { throw new DomainError({code:ErrorCode.Conflict,message:"Compensation entry conflict",category:"conflict",httpStatus:409}); }
function writeFailure(cause:unknown):never {
  // Never leak raw SQL exceptions or private bind values through API error handling.
  if(String(cause).includes("UNIQUE constraint failed")) conflict();
  throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Compensation storage unavailable",category:"infrastructure",httpStatus:503});
}
