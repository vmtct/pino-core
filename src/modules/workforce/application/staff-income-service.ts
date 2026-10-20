import type {AccessService} from "../../access-control/application/access-service";
import type {AccessPrincipal} from "../../access-control/domain/types";
import type {CenterId} from "../../center/domain/center";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";

type Guard=Pick<AccessService,"authorize">;
type PeriodRow={id:string;name:string;start_date:string;end_date:string;status:"ACTIVE"|"ARCHIVED"};
type SettlementRow={id:string;amount_minor:number;snapshot_json:string;finalized_at:string;
 payment_date:string|null;paid_at:string|null};
export interface OwnIncomePeriod {
 periodId:string;name:string;startDate:string;endDate:string;
 status:"DRAFT"|"FINALIZED"|"PAID"|"ARCHIVED_UNAVAILABLE";
 amountMinor:number|null;standardMinor:number|null;extraTimeMinor:number|null;
 adjustmentsMinor:number|null;paidMinutes:number|null;
 warnings:string[];finalizedAt:string|null;paidAt:string|null;paymentDate:string|null;
 estimateAvailable:boolean;
}
export interface OwnIncomePage {data:OwnIncomePeriod[];total:number;nextOffset:number|null}
/** PAP-809: no caller-supplied staff identity, no BO aggregate, no financial mutations. */
export class StaffIncomeService {
 constructor(private readonly db:D1Database,private readonly access:Guard){}
 async list(principal:AccessPrincipal,centerId:CenterId,limit=20,offset=0):Promise<OwnIncomePage>{
  const staff=principal.staffMemberId;
  if(!staff)throw new DomainError({code:ErrorCode.AccessPermissionDenied,
   message:"Linked StaffMember required",category:"forbidden",httpStatus:403});
  await this.access.authorize(principal,"payroll.income.view_own",
   {centerId,targetStaffMemberId:staff});
  if(!Number.isSafeInteger(limit)||limit<1||limit>50||
   !Number.isSafeInteger(offset)||offset<0||offset>10000)
   throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid income pagination",
    category:"validation",httpStatus:400});
  const [periods,count]=await Promise.all([
   this.db.prepare("SELECT id,name,start_date,end_date,status FROM payroll_periods"+
    " WHERE center_id=? ORDER BY start_date DESC,id DESC LIMIT ? OFFSET ?")
    .bind(centerId,limit,offset).all<PeriodRow>(),
   this.db.prepare("SELECT count(*) total FROM payroll_periods WHERE center_id=?")
    .bind(centerId).first<{total:number}>(),
  ]);
  const data:OwnIncomePeriod[]=[];
  for(const period of periods.results){
   const settlement=await this.db.prepare(
    "SELECT s.id,s.amount_minor,s.snapshot_json,s.finalized_at,"+
    "p.payment_date,p.paid_at FROM payroll_staff_settlements s"+
    " LEFT JOIN payroll_staff_payment_events p ON p.settlement_id=s.id"+
    " WHERE s.center_id=? AND s.period_id=? AND s.staff_member_id=?")
    .bind(centerId,period.id,staff).first<SettlementRow>();
   if(!settlement){
    data.push({periodId:period.id,name:period.name,startDate:period.start_date,
     endDate:period.end_date,status:period.status==="ARCHIVED"?"ARCHIVED_UNAVAILABLE":"DRAFT",
     amountMinor:null,standardMinor:null,extraTimeMinor:null,adjustmentsMinor:null,
     paidMinutes:null,warnings:[],finalizedAt:null,paidAt:null,paymentDate:null,
     estimateAvailable:false});
    continue;
   }
   // Immutable snapshot is the sole source for FINALIZED/PAID; never recompute historical money.
   const snapshot=JSON.parse(settlement.snapshot_json) as {
    days?:{amountMinor:number|null;paidMinutes:number|null}[];
    adjustmentsMinor?:number;extraTimeMinor?:number;warnings?:string[];
   };
   const days=snapshot.days??[];
   const standardMinor=days.reduce((n,row)=>n+(row.amountMinor??0),0);
   const paidMinutes=days.reduce((n,row)=>n+(row.paidMinutes??0),0);
   data.push({periodId:period.id,name:period.name,startDate:period.start_date,
    endDate:period.end_date,status:settlement.paid_at?"PAID":"FINALIZED",
    amountMinor:settlement.amount_minor,standardMinor,extraTimeMinor:snapshot.extraTimeMinor??0,
    adjustmentsMinor:snapshot.adjustmentsMinor??0,paidMinutes,
    warnings:snapshot.warnings??[],finalizedAt:settlement.finalized_at,
    paidAt:settlement.paid_at,paymentDate:settlement.payment_date,estimateAvailable:false});
  }
  const total=count?.total??0;
  return {data,total,nextOffset:offset+limit<total?offset+limit:null};
 }
}
