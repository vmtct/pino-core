import type {BoPayPeriodRead,PayrollPeriodPage} from "./payroll-period-service";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";

/** PAP-1990: call ONLY on already-authorized selected-Center BO reads,
 * after numbered schema admission. Recheck identity/version in the same
 * statement as all financial evidence; reject a stale projection. */
export async function cancellationMetadata(db:D1Database,row:BoPayPeriodRead){
 const result=await db.prepare(
  "SELECT p.status,p.version,c.canceled_at,"+
  "CASE WHEN p.status='ACTIVE' AND center.status='active'"+
  " AND NOT EXISTS(SELECT 1 FROM payroll_period_date_locks l WHERE l.period_id=p.id)"+
  " AND NOT EXISTS(SELECT 1 FROM payroll_staff_settlements s WHERE s.period_id=p.id)"+
  " AND NOT EXISTS(SELECT 1 FROM payroll_period_staff_adjustments a WHERE a.period_id=p.id)"+
  " THEN 1 ELSE 0 END eligible"+
  " FROM payroll_periods p JOIN centers center ON center.id=p.center_id"+
  " LEFT JOIN payroll_period_cancellations c ON c.period_id=p.id AND c.center_id=p.center_id"+
  " AND p.status='ARCHIVED' AND p.version=c.previous_version+1"+
  " WHERE p.id=? AND p.center_id=? AND p.version=? AND p.status=?"
 ).bind(row.id,row.centerId,row.version,row.status).first<{status:string;version:number;canceled_at:string|null;eligible:number}>();
 if(!result)throw new DomainError({code:ErrorCode.Conflict,message:"PAYROLL_PERIOD_READ_STALE",category:"conflict",httpStatus:409});
 return {...row,canceledAt:result.canceled_at??null,
  canCancel:row.canEdit===true&&!row.dateLocked&&result.eligible===1&&result.canceled_at===null};
}
export async function enrichCancellationPage(db:D1Database,page:PayrollPeriodPage){
 if(page.data.some(row=>row.centerId!==page.centerId))
  throw new DomainError({code:ErrorCode.Conflict,message:"PAYROLL_PERIOD_SCOPE_MISMATCH",category:"conflict",httpStatus:409});
 // Sequential reads avoid a burst of 100 D1 calls; next integration can batch.
 const data=[];
 for(const row of page.data)data.push(await cancellationMetadata(db,row));
 return {...page,data};
}
