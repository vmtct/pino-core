import type {RequestContext} from "../../../app/request-context";
import type {AccessService} from "../../access-control/application/access-service";
import type {AccessPrincipal} from "../../access-control/domain/types";
import type {CenterId} from "../../center/domain/center";
import type {CanonicalId} from "../../../platform/ids/canonical-id";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";

type PeriodId=CanonicalId<"payroll_period">;
type ReceiptRow={period_id:PeriodId;center_id:CenterId;previous_version:number;canceled_by_user_id:string;canceled_at:string};
export type PeriodCancellation={id:PeriodId;centerId:CenterId;status:"CANCELLED";version:number;canceledAt:string};

/** PAP-1956 / PAP-1990: source-only until the matching numbered migration is admitted.
 * Existing period manage permission is checked on EVERY command, including replay.
 * The DB trigger rechecks financial locks and applies the archived transition inside
 * the same atomic batch as the append-only receipt and audit event. */
export class PayrollPeriodCancellationService {
 constructor(private readonly db:D1Database,
  private readonly access:Pick<AccessService,"authorizeSurface"|"authorize">,
  private readonly clock:()=>Date=()=>new Date()){}
 async cancel(ctx:RequestContext,principal:AccessPrincipal,centerId:CenterId,id:PeriodId,
  expectedVersion:number,key:string):Promise<PeriodCancellation>{
  const scope={centerId};
  await this.access.authorizeSurface(principal,"BO",scope);
  await this.access.authorize(principal,"payroll.period.view",scope);
  await this.access.authorize(principal,"payroll.period.manage",scope);
  if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1||
   typeof key!=="string"||!/^[A-Za-z0-9._:-]{8,160}$/.test(key))
   throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid cancellation request",category:"validation",httpStatus:400});
  const existing=await this.byKey(centerId,key);
  if(existing)return this.replay(existing,principal,id,expectedVersion);
  const previous=await this.db.prepare("SELECT id FROM payroll_periods WHERE id=? AND center_id=?").bind(id,centerId).first<{id:string}>();
  if(!previous)throw new DomainError({code:ErrorCode.NotFound,message:"Payroll period not found",category:"not_found",httpStatus:404});
  const at=this.clock().toISOString();
  const event=createAuditEvent(ctx,"PAYROLL_PERIOD_CANCELLED","payroll_period",id,
   {centerId,oldVersion:expectedVersion,newVersion:expectedVersion+1},
   {type:"user",id:principal.userId},at);
  try{
   await new D1AtomicWriter(this.db).commit([
    this.db.prepare("INSERT INTO payroll_period_cancellations(period_id,center_id,previous_version,idempotency_key,canceled_by_user_id,canceled_at) VALUES(?,?,?,?,?,?)")
     .bind(id,centerId,expectedVersion,key,principal.userId,at),
    new AuditRepository(this.db).prepareAppend(event),
   ]);
  }catch(cause){
   const replay=await this.byKey(centerId,key);
   if(replay)return this.replay(replay,principal,id,expectedVersion);
   if(String(cause).includes("PAYROLL_PERIOD_CANCEL_CONFLICT")||String(cause).includes("UNIQUE constraint failed"))
    conflict("PAYROLL_PERIOD_CANCEL_CONFLICT");
   throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Payroll cancellation storage unavailable",category:"infrastructure",httpStatus:503});
  }
  const saved=await this.byKey(centerId,key);
  if(!saved)throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Payroll cancellation receipt unavailable",category:"infrastructure",httpStatus:503});
  return this.replay(saved,principal,id,expectedVersion);
 }
 private async byKey(centerId:CenterId,key:string):Promise<ReceiptRow|null>{
  return this.db.prepare("SELECT c.period_id,c.center_id,c.previous_version,c.canceled_by_user_id,c.canceled_at FROM payroll_period_cancellations c JOIN payroll_periods p ON p.id=c.period_id AND p.center_id=c.center_id AND p.status='ARCHIVED' AND p.version=c.previous_version+1 WHERE c.center_id=? AND c.idempotency_key=?")
   .bind(centerId,key).first<ReceiptRow>();
 }
 private replay(row:ReceiptRow,principal:AccessPrincipal,id:PeriodId,expectedVersion:number):PeriodCancellation{
  if(row.period_id!==id||row.previous_version!==expectedVersion||row.canceled_by_user_id!==principal.userId)
   conflict("PAYROLL_PERIOD_CANCEL_IDEMPOTENCY_MISMATCH");
  return {id:row.period_id,centerId:row.center_id,status:"CANCELLED",version:row.previous_version+1,canceledAt:row.canceled_at};
 }
}
function conflict(message:string):never{
 throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});
}
