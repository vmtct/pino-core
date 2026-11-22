import type { RequestContext } from "../../../app/request-context";
import { OccurrenceResolver } from "../../delivery/application/occurrence-resolver";
import { canonicalLocalDate } from "../../delivery/domain/calendar-exclusion";
import type { RunningClassId } from "../../delivery/domain/topology";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { conditionalDeliveryAudit } from "../../delivery/application/delivery-support";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";

export type SessionFreeBookingBasis =
  "MAKE_UP"|"PAID_EXTRA"|"OCCURRENCE_SWAP"|"AUTHORIZED_EXCEPTION";
export interface SessionFreeBookingRequest {
  id: CanonicalId<"classroom_booking_request">;
  centerId: CanonicalId<"center">;
  studentProfileId: CanonicalId<"student_profile">;
  targetRunningClassId: RunningClassId;
  targetLocalDate: string;
  targetTeachingContextKey: string;
  sourceRunningClassId: RunningClassId|null;
  sourceLocalDate: string|null;
  sourceTeachingContextKey: string|null;
  basis: SessionFreeBookingBasis;
  reason: string;
  status: "REQUESTED";
  requestedByUserId: CanonicalId<"access_user">;
  requestedAt: string;
}
export interface RequestClassroomBookingInput {
  centerId: CanonicalId<"center">;
  studentProfileId: CanonicalId<"student_profile">;
  targetRunningClassId: RunningClassId;
  targetLocalDate: string;
  sourceRunningClassId?: RunningClassId|null;
  sourceLocalDate?: string|null;
  basis: SessionFreeBookingBasis;
  reason: string;
  requestedByUserId: CanonicalId<"access_user">;
  idempotencyKeyHash: string;
  requestFingerprint: string;
}
interface DbRow {
 id:string;center_id:string;student_profile_id:string;
 target_running_class_id:string;target_local_date:string;
 source_running_class_id:string|null;source_local_date:string|null;
 booking_basis:SessionFreeBookingBasis;reason:string;status:"REQUESTED";
 requested_by_user_id:string;requested_at:string;
 idempotency_key_hash:string;request_fingerprint:string;
}
interface ClassRow{center_id:string;path_program_id:string}
const sqlColumns=[
 "id,center_id,student_profile_id,target_running_class_id,target_local_date,",
 "source_running_class_id,source_local_date,booking_basis,reason,status,",
 "requested_by_user_id,requested_at,idempotency_key_hash,request_fingerprint",
].join(" ");
function error(message:string,status=400):never{
 throw new DomainError({
  code:status===409?ErrorCode.Conflict:ErrorCode.InvalidInput,
  message,category:status===409?"conflict":"validation",httpStatus:status,
 });
}
function map(row:DbRow):SessionFreeBookingRequest{
 return {
  id:parseCanonicalId<"classroom_booking_request">(row.id),
  centerId:parseCanonicalId<"center">(row.center_id),
  studentProfileId:parseCanonicalId<"student_profile">(row.student_profile_id),
  targetRunningClassId:parseCanonicalId<"running_class">(row.target_running_class_id),
  targetLocalDate:row.target_local_date,
  targetTeachingContextKey:row.target_running_class_id+":"+row.target_local_date,
  sourceRunningClassId:row.source_running_class_id
    ?parseCanonicalId<"running_class">(row.source_running_class_id):null,
  sourceLocalDate:row.source_local_date,
  sourceTeachingContextKey:row.source_running_class_id
    ?row.source_running_class_id+":"+row.source_local_date:null,
  basis:row.booking_basis,reason:row.reason,status:row.status,
  requestedByUserId:parseCanonicalId<"access_user">(row.requested_by_user_id),
  requestedAt:row.requested_at,
 };
}

/**
 * Only REQUESTED booking intent, never a confirmed seat, Attendance,
 * financial debit or an alternative materialized Session.
 * Booking confirmation/capacity remains a separate, explicitly gated contract.
 */
export class SessionFreeBookingRequestService{
 constructor(
  private readonly db:D1Database,
  private readonly resolver:OccurrenceResolver=new OccurrenceResolver(db),
  private readonly clock:()=>Date=()=>new Date(),
 ){}

 async list(centerId:CanonicalId<"center">,runningClassId:RunningClassId,localDateInput:string){
  const localDate=canonicalLocalDate(localDateInput);
  const rows=(await this.db.prepare(
   "SELECT "+sqlColumns+" FROM classroom_booking_requests WHERE center_id=? AND target_running_class_id=? AND target_local_date=? AND status='REQUESTED' ORDER BY requested_at,id LIMIT 200",
  ).bind(centerId,runningClassId,localDate).all<DbRow>()).results;
  return rows.map(map);
 }

 async request(context:RequestContext,input:RequestClassroomBookingInput):Promise<SessionFreeBookingRequest>{
  const targetDate=canonicalLocalDate(input.targetLocalDate);
  const sourceClass=input.sourceRunningClassId??null;
  const sourceDate=input.sourceLocalDate?canonicalLocalDate(input.sourceLocalDate):null;
  const reason=input.reason.trim();
  if(!/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash)
   || !/^[0-9a-f]{64}$/.test(input.requestFingerprint))error("Invalid idempotency evidence");
  if(!["MAKE_UP","PAID_EXTRA","OCCURRENCE_SWAP","AUTHORIZED_EXCEPTION"].includes(input.basis))
   error("Unsupported classroom booking basis");
  if(reason.length<3||reason.length>500)error("Booking reason must contain 3–500 characters");
  if((input.basis==="OCCURRENCE_SWAP")!==(!!sourceClass&&!!sourceDate))
   error("An occurrence swap requires one complete source occurrence");
  if(input.basis!=="OCCURRENCE_SWAP"&&(sourceClass||sourceDate))
   error("Non-swap booking cannot reference an original class");
  if(sourceClass===input.targetRunningClassId&&sourceDate===targetDate)
   error("Source and target must be different teaching occasions");

  const sameKey=await this.byKey(input.idempotencyKeyHash);
  if(sameKey){
   if(sameKey.request_fingerprint!==input.requestFingerprint)
    error("Idempotency-Key reused for another Booking request",409);
   return map(sameKey);
  }
  const target=await this.lookupClass(input.targetRunningClassId);
  if(!target||target.center_id!==input.centerId)error("Target Running Class does not belong to Center");
  const asOf=this.clock().toISOString();
  const targetOccurrence=await this.resolver.resolve({
   runningClassId:input.targetRunningClassId,localDate:targetDate,asOfEffectiveInstant:asOf,
  });
  if(targetOccurrence.status!=="PROJECTED")error("Target classroom day is not available",409);
  if(sourceClass&&sourceDate){
   const original=await this.lookupClass(sourceClass);
   if(!original||original.center_id!==input.centerId
    ||original.path_program_id!==target.path_program_id)
    error("Swap source must be in the same Center and Path");
   const sourceOccurrence=await this.resolver.resolve({
    runningClassId:sourceClass,localDate:sourceDate,asOfEffectiveInstant:asOf,
   });
   if(sourceOccurrence.status!=="PROJECTED")error("Swap source classroom day is not available",409);
  }
  const student=await this.db.prepare(
   "SELECT id FROM student_profile_identity_view WHERE id=? AND status='ACTIVE'",
  ).bind(input.studentProfileId).first();
  if(!student)error("An ACTIVE Student Profile is required");

  const natural=await this.byNatural(input.studentProfileId,input.targetRunningClassId,targetDate);
  if(natural){
   if(natural.request_fingerprint!==input.requestFingerprint)
    error("This Student already has another pending Booking request for that class",409);
   return map(natural);
  }
  const id=createCanonicalId<"classroom_booking_request">();
  const event=createAuditEvent(context,"classroom.booking_requested",
   "classroom_booking_request",id,{
    studentProfileId:input.studentProfileId,centerId:input.centerId,
    basis:input.basis,targetTeachingContextKey:targetOccurrence.occurrenceKey,
    sourceTeachingContextKey:sourceClass&&sourceDate?sourceClass+":"+sourceDate:null,
    reason,
   },{type:"user",id:input.requestedByUserId},asOf);
  try{
   await new D1AtomicWriter(this.db).commit([
    this.db.prepare(
     "INSERT OR IGNORE INTO classroom_booking_requests("
      +"id,center_id,student_profile_id,target_running_class_id,target_local_date,"
      +"source_running_class_id,source_local_date,booking_basis,reason,status,"
      +"requested_by_user_id,requested_at,idempotency_key_hash,request_fingerprint)"
      +" VALUES(?,?,?,?,?,?,?,?,?,'REQUESTED',?,?,?,?)",
    ).bind(id,input.centerId,input.studentProfileId,input.targetRunningClassId,targetDate,
     sourceClass,sourceDate,input.basis,reason,input.requestedByUserId,asOf,
     input.idempotencyKeyHash,input.requestFingerprint),
    conditionalDeliveryAudit(this.db,event,"changes()=1",[]),
   ]);
  }catch(cause){
   if(String(cause).includes("CLASSROOM_BOOKING_REQUEST_INVALID_CONTEXT"))
    error("Booking context was changed or excluded before committing",409);
   throw cause;
  }
  const replay=await this.byKey(input.idempotencyKeyHash);
  if(replay&&replay.request_fingerprint!==input.requestFingerprint)
   error("Idempotency-Key reused for another Booking request",409);
  const committed=replay??await this.byNatural(input.studentProfileId,input.targetRunningClassId,targetDate);
  if(!committed)error("Booking request was not confirmed by Core",409);
  if(committed.request_fingerprint!==input.requestFingerprint)
   error("Concurrent incompatible Booking requests",409);
  return map(committed);
 }

 private async lookupClass(id:RunningClassId):Promise<ClassRow|null>{
  return this.db.prepare("SELECT center_id,path_program_id FROM running_classes WHERE id=?").bind(id).first<ClassRow>();
 }
 private async byKey(key:string):Promise<DbRow|null>{
  return this.db.prepare("SELECT "+sqlColumns+" FROM classroom_booking_requests WHERE idempotency_key_hash=?")
   .bind(key).first<DbRow>();
 }
 private async byNatural(studentId:CanonicalId<"student_profile">,classId:RunningClassId,date:string):Promise<DbRow|null>{
  return this.db.prepare(
   "SELECT "+sqlColumns+" FROM classroom_booking_requests WHERE student_profile_id=? AND target_running_class_id=? AND target_local_date=? AND status='REQUESTED'",
  ).bind(studentId,classId,date).first<DbRow>();
 }
}
