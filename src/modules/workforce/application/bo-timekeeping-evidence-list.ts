import type {AccessPrincipal} from "../../access-control/domain/types";
import type {CenterId} from "../../center/domain/center";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {ManagerTimekeepingPage,ManagerTimekeepingQuery,WorkforceTimekeepingManagerReadService} from "./timekeeping-manager-read-service";

import type {CameraEvidencePhase} from "./timekeeping-photo-softgate-service";

type CenterAuthority=(principal:AccessPrincipal,centerId:CenterId)=>Promise<void>;
type Row={id:string;center_id:string;staff_member_id:string;created_at:string;updated_at:string;created_by:string|null;updated_by:string|null;receipt_status:"BOUND"|"DELETE_PENDING"|"DELETED"|null;bound_at:string|null;delete_after:string|null;settlements:number;finalized_at:string|null;missing_reason:string|null};
type EvidenceReceiptState="BOUND_RECEIPT"|"MISSING_EVIDENCE"|"DELETED"|"RETENTION_EXPIRED"|"DELETE_PENDING";
function unavailable():never{throw new DomainError({code:ErrorCode.WorkforceTimekeepingPolicyUnavailable,message:"Evidence list unavailable",category:"infrastructure",httpStatus:503,retryable:true});}
function invalid():never{throw new DomainError({code:ErrorCode.WorkforceTimekeepingInvalidInput,message:"Evidence page limit must be 1 to 25",category:"validation",httpStatus:400});}
const projection=`SELECT s.id,s.center_id,s.staff_member_id,s.created_at,s.updated_at,
 (SELECT CASE WHEN COUNT(*)=COUNT(a.actor_id) AND COUNT(DISTINCT a.actor_id)=1 THEN MIN(a.actor_id) ELSE NULL END FROM audit_events a WHERE a.subject_type='timekeeping_session' AND a.subject_id=s.id AND a.outcome='succeeded' AND a.actor_type='user' AND json_extract(a.payload_json,'$.centerId')=s.center_id AND json_extract(a.payload_json,'$.staffMemberId')=s.staff_member_id AND json_extract(a.payload_json,'$.workDate')=s.work_date AND json_extract(a.payload_json,'$.assignmentId') IS s.assignment_id AND json_extract(a.payload_json,'$.checkInAt')=s.check_in_at AND a.action='WORKFORCE_TIMEKEEPING_CHECKED_IN' AND a.occurred_at=s.created_at) AS created_by,
 (SELECT CASE WHEN COUNT(*)=COUNT(a.actor_id) AND COUNT(DISTINCT a.actor_id)=1 THEN MIN(a.actor_id) ELSE NULL END FROM audit_events a WHERE a.subject_type='timekeeping_session' AND a.subject_id=s.id AND a.outcome='succeeded' AND a.actor_type='user' AND json_extract(a.payload_json,'$.centerId')=s.center_id AND json_extract(a.payload_json,'$.staffMemberId')=s.staff_member_id AND json_extract(a.payload_json,'$.workDate')=s.work_date AND json_extract(a.payload_json,'$.assignmentId') IS s.assignment_id AND json_extract(a.payload_json,'$.checkInAt')=s.check_in_at AND a.occurred_at=s.updated_at AND ((s.status='OPEN' AND a.action='WORKFORCE_TIMEKEEPING_CHECKED_IN') OR (s.status='CLOSED' AND a.action IN ('WORKFORCE_TIMEKEEPING_CHECKED_OUT','WORKFORCE_TIMEKEEPING_MISSED_CHECKOUT_RESOLVED') AND json_extract(a.payload_json,'$.checkOutAt')=s.check_out_at))) AS updated_by,
 p.status AS receipt_status,p.bound_at,p.delete_after,
 (SELECT COUNT(*) FROM payroll_staff_settlements f WHERE f.staff_member_id=s.staff_member_id AND f.center_id=s.center_id AND s.work_date BETWEEN f.period_start_date AND f.period_end_date AND f.status='FINALIZED') AS settlements,
 (SELECT MIN(f.finalized_at) FROM payroll_staff_settlements f WHERE f.staff_member_id=s.staff_member_id AND f.center_id=s.center_id AND s.work_date BETWEEN f.period_start_date AND f.period_end_date AND f.status='FINALIZED') AS finalized_at,
 (SELECT m.reason FROM workforce_checkin_photo_missing_events m WHERE m.session_id=s.id AND m.staff_member_id=s.staff_member_id AND m.center_id=s.center_id ORDER BY m.recorded_at DESC,m.id DESC LIMIT 1) AS missing_reason
 FROM workforce_timekeeping_sessions s LEFT JOIN workforce_checkin_photo_evidence p ON p.timekeeping_session_id=s.id AND p.center_id=s.center_id AND p.staff_member_id=s.staff_member_id
 WHERE s.center_id=? AND s.id IN (`;
/** A receipt is not proof of object availability. Only the exact media reader proves storage. */
function evidence(row:Row,now:number):EvidenceReceiptState{
 if(row.receipt_status===null)return "MISSING_EVIDENCE";
 if(row.receipt_status==="DELETED"||row.receipt_status==="DELETE_PENDING")return row.receipt_status;
 if(row.receipt_status!=="BOUND"||!Number.isFinite(now)||!Number.isInteger(row.settlements)||row.settlements<0||row.settlements>1)unavailable();
 const deadline=row.delete_after===null?null:Date.parse(row.delete_after);
 const finalized=row.finalized_at===null?null:Date.parse(row.finalized_at);
 if(row.settlements===0&&(deadline!==null||finalized!==null))unavailable();
 if(row.settlements===1&&(finalized===null||!Number.isFinite(finalized)))unavailable();
 if(deadline!==null&&(!Number.isFinite(deadline)||deadline!==finalized!+15*86400000))unavailable();
 return (deadline!==null&&deadline<=now)||(finalized!==null&&finalized+15*86400000<=now)?"RETENTION_EXPIRED":"BOUND_RECEIPT";
}
export class BoTimekeepingEvidenceList{
 constructor(private readonly db:D1Database,private readonly attendance:Pick<WorkforceTimekeepingManagerReadService,"list">,private readonly authorizeCenter:CenterAuthority,private readonly clock:()=>Date=()=>new Date()){}
 private async rows(page:ManagerTimekeepingPage,centerId:CenterId,phase:CameraEvidencePhase){
  const ids=page.data.map(row=>row.id);
  if(ids.length>25||new Set(ids).size!==ids.length||page.data.some(row=>row.centerId!==centerId))unavailable();
  if(!ids.length)return [];
  const q=await this.db.prepare((phase==="CHECK_OUT"?projection.replaceAll("workforce_checkin_photo_","workforce_checkout_photo_"):projection)+ids.map(()=>"?").join(",")+")").bind(centerId,...ids).all<Row>();
  const byId=new Map(q.results.map(row=>[row.id,row]));
  if(q.results.length!==ids.length||byId.size!==ids.length)unavailable();
  return page.data.map(session=>{const row=byId.get(session.id);if(!row||row.center_id!==centerId||row.staff_member_id!==session.staff.id)unavailable();return row;});
 }
 async list(principal:AccessPrincipal,input:ManagerTimekeepingQuery){
  const limit=input.limit??25;if(!Number.isInteger(limit)||limit<1||limit>25)invalid();
  const query={...input,limit};
  await this.authorizeCenter(principal,input.centerId);
  const page=await this.attendance.list(principal,query),rows=await this.rows(page,input.centerId,"CHECK_IN"),checkoutRows=await this.rows(page,input.centerId,"CHECK_OUT");
  await this.authorizeCenter(principal,input.centerId);
  const fresh=await this.attendance.list(principal,query),latest=await this.rows(fresh,input.centerId,"CHECK_IN"),latestCheckout=await this.rows(fresh,input.centerId,"CHECK_OUT");
  if(JSON.stringify(page)!==JSON.stringify(fresh)||JSON.stringify(rows)!==JSON.stringify(latest)||JSON.stringify(checkoutRows)!==JSON.stringify(latestCheckout))unavailable();
  await this.authorizeCenter(principal,input.centerId);
  const now=this.clock().getTime();
  return {...page,data:page.data.map((session,i)=>{const row=rows[i]!,out=checkoutRows[i]!;const state=evidence(row,now);if(session.status==="OPEN"&&(out.receipt_status!==null||out.missing_reason!==null))unavailable();const outState=session.status==="CLOSED"?evidence(out,now):null;return {session,evidenceReceiptState:state,missingReason:state==="MISSING_EVIDENCE"?row.missing_reason??"CAPTURE_PENDING":null,checkInBoundAt:row.bound_at,checkoutEvidence:outState===null?null:{evidenceReceiptState:outState,missingReason:outState==="MISSING_EVIDENCE"?out.missing_reason??"CAPTURE_PENDING":null,boundAt:out.bound_at},createdAt:row.created_at,createdBy:row.created_by,updatedAt:row.updated_at,updatedBy:row.updated_by};})};
 }
}
