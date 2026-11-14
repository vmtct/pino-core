import type {BoPayPeriodRead,PayrollPeriodPage} from "./payroll-period-service";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";

type Metadata = {id:string;status:string;version:number;canceled_at:string|null;eligible:number};
const projectionSql =
 "SELECT p.id,p.status,p.version,c.canceled_at,"+
 "CASE WHEN p.status='ACTIVE' AND center.status='active'"+
 " AND NOT EXISTS(SELECT 1 FROM payroll_period_date_locks l WHERE l.period_id=p.id)"+
 " AND NOT EXISTS(SELECT 1 FROM payroll_staff_settlements s WHERE s.period_id=p.id)"+
 " AND NOT EXISTS(SELECT 1 FROM payroll_period_staff_adjustments a WHERE a.period_id=p.id)"+
 " THEN 1 ELSE 0 END eligible"+
 " FROM payroll_periods p JOIN centers center ON center.id=p.center_id"+
 " LEFT JOIN payroll_period_cancellations c ON c.period_id=p.id AND c.center_id=p.center_id"+
 " AND p.status='ARCHIVED' AND p.version=c.previous_version+1";
function conflict(message:string):never{
 throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});
}
function project(row:BoPayPeriodRead,result:Metadata|undefined|null){
 if(!result||result.id!==row.id||result.version!==row.version||result.status!==row.status)
  conflict("PAYROLL_PERIOD_READ_STALE");
 return {...row,canceledAt:result.canceled_at??null,
  canCancel:row.canEdit===true&&!row.dateLocked&&result.eligible===1&&result.canceled_at===null};
}
/** PAP-1990: only after selected-Center BO authorization and numbered schema admission. */
export async function cancellationMetadata(db:D1Database,row:BoPayPeriodRead){
 const result=await db.prepare(projectionSql+" WHERE p.id=? AND p.center_id=? AND p.version=? AND p.status=?")
  .bind(row.id,row.centerId,row.version,row.status).first<Metadata>();
 return project(row,result);
}
export async function enrichCancellationPage(db:D1Database,page:PayrollPeriodPage){
 const rows=page.data;
 if(rows.some(row=>row.centerId!==page.centerId))conflict("PAYROLL_PERIOD_SCOPE_MISMATCH");
 if(rows.length>100||new Set(rows.map(r=>r.id)).size!==rows.length)
  conflict("PAYROLL_PERIOD_PAGE_INVALID");
 if(!rows.length)return {...page,data:[]};
 // Two parameters regardless of page size; exact center + row identity/version/status
 // are checked against one D1 read snapshot, without N+1 queries or IN bind-limit overflow.
 const input=JSON.stringify(rows.map(r=>[r.id,r.version,r.status]));
 const result=await db.prepare(projectionSql+
  " JOIN json_each(?) j ON p.id=json_extract(j.value,'$[0]')"+
  " AND p.version=json_extract(j.value,'$[1]') AND p.status=json_extract(j.value,'$[2]')"+
  " WHERE p.center_id=?").bind(input,page.centerId).all<Metadata>();
 if(!result.success||result.results.length!==rows.length)conflict("PAYROLL_PERIOD_READ_STALE");
 const byId=new Map(result.results.map(r=>[r.id,r]));
 return {...page,data:rows.map(row=>project(row,byId.get(row.id)))};
}
