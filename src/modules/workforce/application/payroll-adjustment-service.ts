import type { RequestContext } from "../../../app/request-context";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { AccessService } from "../../access-control/application/access-service";
import type { CenterId } from "../../center/domain/center";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { observedAll, type PayrollSourceReadSet } from "./payroll-adjustment-source-read-set";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";

type StaffId=CanonicalId<"staff_member">;
type PeriodId=CanonicalId<"payroll_period">;
type AdjustmentId=CanonicalId<"payroll_adjustment">;
interface Row {id:string;period_id:string;center_id:string;staff_member_id:string;amount_minor:number;
 reason:string;category:string|null;reverses_adjustment_id:string|null;idempotency_key:string;
 created_by_user_id:string;created_at:string;}
export interface PayrollAdjustment {
 id:AdjustmentId;periodId:PeriodId;centerId:CenterId;staffMemberId:StaffId;
 amountMinor:number;reason:string;category:string|null;reversesAdjustmentId:string|null;
 createdByUserId:string;createdAt:string;
}
export class PayrollAdjustmentService {
 constructor(private readonly db:D1Database,
  private readonly access:Pick<AccessService,"authorizeSurface"|"authorize"|"hasFounderCenterAuthority">,
  private readonly clock:()=>Date=()=>new Date(),private readonly readSet?:PayrollSourceReadSet){}
 async list(principal:AccessPrincipal,centerId:CenterId,periodId:PeriodId,staffId:StaffId){
  await this.guard(principal,centerId,false);
  const rows=await observedAll<Row>(this.db,this.readSet,{sql:"SELECT * FROM payroll_period_staff_adjustments"+
    " WHERE center_id=? AND period_id=? AND staff_member_id=? ORDER BY created_at,id",columns:["id","period_id","center_id","staff_member_id","amount_minor","reason","category","reverses_adjustment_id","idempotency_key","created_by_user_id","created_at"]},[centerId,periodId,staffId]);
  const adjustments=rows.results.map(project);
  const total=adjustments.reduce((sum,row)=>sum+row.amountMinor,0);
  if(!Number.isSafeInteger(total))conflict("PAYROLL_ADJUSTMENT_OVERFLOW");
  return {adjustments,totalMinor:total};
 }
 /** Read-only staff-self ledger. Staff identity is never caller-selected. */
 async listForOwnIncome(principal:AccessPrincipal,centerId:CenterId,periodId:PeriodId){
  const staffId=principal.staffMemberId;
  if(!staffId)throw new DomainError({code:ErrorCode.AccessPermissionDenied,
   message:"Linked StaffMember required",category:"forbidden",httpStatus:403});
  await this.access.authorize(principal,"payroll.income.view_own",
   {centerId,targetStaffMemberId:staffId});
  const rows=await this.db.prepare("SELECT * FROM payroll_period_staff_adjustments"+
   " WHERE center_id=? AND period_id=? AND staff_member_id=? ORDER BY created_at,id")
   .bind(centerId,periodId,staffId).all<Row>();
  const adjustments=rows.results.map(project);
  const totalMinor=adjustments.reduce((sum,row)=>sum+row.amountMinor,0);
  if(!Number.isSafeInteger(totalMinor))conflict("PAYROLL_ADJUSTMENT_OVERFLOW");
  return {adjustments,totalMinor};
 }
 async add(context:RequestContext,principal:AccessPrincipal,centerId:CenterId,periodId:PeriodId,
  staffId:StaffId,amountMinor:number,reason:string,category:string|null,
  idempotencyKey:string,reversesAdjustmentId:AdjustmentId|null=null):Promise<PayrollAdjustment>{
  await this.guard(principal,centerId,true);
  if(!Number.isSafeInteger(amountMinor)||!amountMinor||Math.abs(amountMinor)>1_000_000_000_000||
    typeof reason!=="string"||reason.trim().length<3||reason.trim().length>500||
    (category!==null&&(typeof category!=="string"||!category.trim()||category.trim().length>80))||
    typeof idempotencyKey!=="string"||!/^[A-Za-z0-9._:-]{8,160}$/.test(idempotencyKey))invalid();
  const normalized=reason.trim(),tag=category?.trim()??null;
  const replay=await this.byKey(centerId,idempotencyKey);
  if(replay)return same(replay,periodId,staffId,amountMinor,normalized,tag,reversesAdjustmentId);
  const id=createCanonicalId<"payroll_adjustment">(),now=this.clock().toISOString();
  const event=createAuditEvent(context,reversesAdjustmentId?"PAYROLL_ADJUSTMENT_REVERSED":"PAYROLL_ADJUSTMENT_ADDED",
   "payroll_adjustment",id,{centerId,periodId,staffMemberId:staffId,amountMinor,
    reversalOf:reversesAdjustmentId}, {type:"user",id:principal.userId},now);
  try {
   await new D1AtomicWriter(this.db).commit([
    this.db.prepare("INSERT INTO payroll_period_staff_adjustments"+
      "(id,period_id,center_id,staff_member_id,amount_minor,reason,category,"+
      "reverses_adjustment_id,idempotency_key,created_by_user_id,created_at)"+
      " VALUES(?,?,?,?,?,?,?,?,?,?,?)")
     .bind(id,periodId,centerId,staffId,amountMinor,normalized,tag,reversesAdjustmentId,
      idempotencyKey,principal.userId,now),
    new AuditRepository(this.db).prepareAppend(event),
   ]);
  }catch(cause){
   const after=await this.byKey(centerId,idempotencyKey);
   if(after)return same(after,periodId,staffId,amountMinor,normalized,tag,reversesAdjustmentId);
   const msg=String(cause);
   if(msg.includes("PAYROLL_ADJUSTMENT")||msg.includes("UNIQUE constraint")||
      msg.includes("FOREIGN KEY"))conflict("PAYROLL_ADJUSTMENT_LOCKED_OR_CONFLICT");
   if(msg.includes("CHECK constraint"))invalid();
   throw new DomainError({code:ErrorCode.DatabaseUnavailable,
    message:"Payroll adjustment storage unavailable",category:"infrastructure",httpStatus:503});
  }
  return project((await this.byKey(centerId,idempotencyKey))!);
 }
 private async byKey(centerId:CenterId,key:string){
  return this.db.prepare("SELECT * FROM payroll_period_staff_adjustments"+
   " WHERE center_id=? AND idempotency_key=?").bind(centerId,key).first<Row>();
 }
 private async guard(principal:AccessPrincipal,centerId:CenterId,write:boolean){
  const scope={centerId};
  await this.access.authorizeSurface(principal,"BO",scope);
  await this.access.authorize(principal,"payroll.period.view",scope);
  await this.access.authorize(principal,"payroll.settlement.view",scope);
  if(write){
      await this.access.authorize(principal,"payroll.settlement.manage",scope);
      if(!(await this.access.hasFounderCenterAuthority(principal,centerId)))
        throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Payroll financial writes require an active Founder and Center",category:"forbidden",httpStatus:403});
    }
 }
}
function project(r:Row):PayrollAdjustment{
 return {id:r.id as AdjustmentId,periodId:r.period_id as PeriodId,centerId:r.center_id as CenterId,
  staffMemberId:r.staff_member_id as StaffId,amountMinor:r.amount_minor,reason:r.reason,
  category:r.category,reversesAdjustmentId:r.reverses_adjustment_id,
  createdByUserId:r.created_by_user_id,createdAt:r.created_at};
}
function same(r:Row,period:PeriodId,staff:StaffId,amount:number,reason:string,
 category:string|null,reversal:AdjustmentId|null):PayrollAdjustment{
 if(r.period_id!==period||r.staff_member_id!==staff||r.amount_minor!==amount||
  r.reason!==reason||r.category!==category||r.reverses_adjustment_id!==reversal)
  conflict("PAYROLL_ADJUSTMENT_IDEMPOTENCY_MISMATCH");
 return project(r);
}
function invalid():never{
 throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid payroll adjustment",
 category:"validation",httpStatus:400});
}
function conflict(message:string):never{
 throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});
}