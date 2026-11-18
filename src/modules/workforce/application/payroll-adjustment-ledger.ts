import type { AccessPrincipal } from "../../access-control/domain/types";
import type { AccessService } from "../../access-control/application/access-service";
import type { CenterId } from "../../center/domain/center";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { observedAll, type PayrollSourceReadSet } from "./payroll-adjustment-source-read-set";

type StaffId=CanonicalId<"staff_member">;
type PeriodId=CanonicalId<"payroll_period">;
type AdjustmentId=CanonicalId<"payroll_adjustment">;
export interface AdjustmentRow {id:string;period_id:string;center_id:string;staff_member_id:string;amount_minor:number;
 reason:string;category:string|null;reverses_adjustment_id:string|null;idempotency_key:string;
 created_by_user_id:string;created_at:string;}
export interface PayrollAdjustment {
 id:AdjustmentId;periodId:PeriodId;centerId:CenterId;staffMemberId:StaffId;
 amountMinor:number;reason:string;category:string|null;reversesAdjustmentId:AdjustmentId|null;
 createdByUserId:string;createdAt:string;
}
export function projectAdjustment(r:AdjustmentRow):PayrollAdjustment{
 return {id:r.id as AdjustmentId,periodId:r.period_id as PeriodId,centerId:r.center_id as CenterId,
  staffMemberId:r.staff_member_id as StaffId,amountMinor:r.amount_minor,reason:r.reason,
  category:r.category,reversesAdjustmentId:r.reverses_adjustment_id as AdjustmentId|null,
  createdByUserId:r.created_by_user_id,createdAt:r.created_at};
}
export async function readBoAdjustmentLedger(db:D1Database,access:Pick<AccessService,"authorizeSurface"|"authorize">,
 principal:AccessPrincipal,centerId:CenterId,periodId:PeriodId,staffId:StaffId,readSet?:PayrollSourceReadSet){
 const scope={centerId};
 await access.authorizeSurface(principal,"BO",scope);
 await access.authorize(principal,"payroll.period.view",scope);
 await access.authorize(principal,"payroll.settlement.view",scope);
 const rows=await observedAll<AdjustmentRow>(db,readSet,{sql:"SELECT * FROM payroll_period_staff_adjustments"+
   " WHERE center_id=? AND period_id=? AND staff_member_id=? ORDER BY created_at,id",columns:["id","period_id","center_id","staff_member_id","amount_minor","reason","category","reverses_adjustment_id","idempotency_key","created_by_user_id","created_at"]},[centerId,periodId,staffId]);
 const adjustments=rows.results.map(projectAdjustment);
 const totalMinor=adjustments.reduce((sum,row)=>sum+row.amountMinor,0);
 if(!Number.isSafeInteger(totalMinor))throw new DomainError({code:ErrorCode.Conflict,message:"PAYROLL_ADJUSTMENT_OVERFLOW",category:"conflict",httpStatus:409});
 return {adjustments,totalMinor};
}
