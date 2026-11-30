/** PAP-763: private server orchestration candidate. No transport or ACL grant.
 * The persistence port must atomically recheck current slot/role/coverage and
 * NOT_READY for new writes, and bind canonical command_receipts to audit_events.
 * An exact historical receipt alone never constitutes current authorization.
 */
import type { RequestContext } from "../../../app/request-context";
import { isCanonicalId } from "../../../platform/ids/canonical-id";
import type { AccessPrincipal } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import { validateIsoDate } from "../../operating-cycle/domain/operating-cycle";
import type { ShiftTemplateId } from "../domain/shift-operations";
import type { ReceptionScheduledSlot, ReceptionScheduledSlotReader } from "./reception-scheduled-slot-reader";

export type BypassCandidateInput = Readonly<{
  centerId:CenterId; workDate:string; shiftTemplateId:ShiftTemplateId;
  intent:"ENTER_WITHOUT_OPENING"; expectedAssignmentId:string; expectedActorId:string; expectedStaffId:string; requestKey:string;
}>;
export type BypassCandidateReceipt = Readonly<{
  eventId:string; occurredAt:string; actorId:string; staffId:string; assignmentId:string;
  centerId:string; workDate:string; shiftTemplateId:string; readyStateAtEntry:"NOT_READY";
}>;
export type BypassPersistenceRequest = Readonly<{
  context:RequestContext; actorId:string; staffId:string; assignmentId:string;
  slot:ReceptionScheduledSlot; occurredAt:string; idempotencyKeyHash:string; requestFingerprint:string;
}>;
export interface BypassAtomicPersistencePort {
  // No implementation is implied by this interface. Require a current own
  // slot fence even on replay, and exact committed audit+receipt readback.
  recordAdmitted(input:BypassPersistenceRequest):Promise<BypassCandidateReceipt|null>;
}
async function hash(value:string):Promise<string>{
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
}
function validTime(value:string):boolean{
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString()===value;
}
export class ReceptionBypassCommandCandidate {
  constructor(
    private readonly authorize:(principal:AccessPrincipal,centerId:CenterId)=>Promise<void>,
    private readonly reader:Pick<ReceptionScheduledSlotReader,"resolveOwnFrontDeskAssignment">,
    private readonly store:BypassAtomicPersistencePort,
    private readonly clock:()=>Date=()=>new Date(),
  ){}
  async enter(context:RequestContext,principal:AccessPrincipal,input:BypassCandidateInput):Promise<BypassCandidateReceipt|null>{
    if(context.environment!=="development"&&context.environment!=="staging")return null;
    if(context.actor?.actorType!=="user"||context.actor.support||principal.externalProvider==="support"||
      context.actor.actorId!==principal.userId||context.actor.subject!==principal.externalSubject||
      !principal.staffMemberId||!isCanonicalId(principal.userId)||!isCanonicalId(principal.staffMemberId)||
      !isCanonicalId(context.requestId)||input.expectedActorId!==principal.userId||input.expectedStaffId!==principal.staffMemberId)return null;
    if(input.intent!=="ENTER_WITHOUT_OPENING"||!isCanonicalId(input.centerId)||!isCanonicalId(input.shiftTemplateId)||!isCanonicalId(input.expectedAssignmentId)||
      typeof input.requestKey!=="string"||!input.requestKey.trim()||input.requestKey.trim()!==input.requestKey||
      input.requestKey.length>256)return null;
    validateIsoDate(input.workDate,"workDate");
    await this.authorize(principal,input.centerId);
    const resolved=await this.reader.resolveOwnFrontDeskAssignment(principal,input.centerId,input.workDate,input.shiftTemplateId);
    if(!resolved||!isCanonicalId(resolved.assignmentId)||resolved.assignmentId!==input.expectedAssignmentId||resolved.slot.kind!=="WFM_SCHEDULED_RECEPTION_SLOT"||
      resolved.slot.key.centerId!==input.centerId||resolved.slot.key.workDate!==input.workDate||
      resolved.slot.key.shiftTemplateId!==input.shiftTemplateId)return null;
    const staffId=principal.staffMemberId,actorId=principal.userId;
    const idempotencyKeyHash=await hash(JSON.stringify(["reception-bypass",actorId,input.requestKey]));
    const requestFingerprint=await hash(JSON.stringify([input.intent,actorId,staffId,input.centerId,input.workDate,input.shiftTemplateId,resolved.assignmentId]));
    // No authority inferred from the reader or from a READY permission.
    await this.authorize(principal,input.centerId);
    const occurredAt=this.clock().toISOString();
    const receipt=await this.store.recordAdmitted({context,actorId,staffId,assignmentId:resolved.assignmentId,
      slot:resolved.slot,occurredAt,idempotencyKeyHash,requestFingerprint});
    if(!receipt)return null;
    await this.authorize(principal,input.centerId);
    if(!isCanonicalId(receipt.eventId)||!validTime(receipt.occurredAt)||receipt.occurredAt>occurredAt||
      receipt.actorId!==actorId||receipt.staffId!==staffId||receipt.assignmentId!==resolved.assignmentId||
      receipt.centerId!==input.centerId||receipt.workDate!==input.workDate||
      receipt.shiftTemplateId!==input.shiftTemplateId||receipt.readyStateAtEntry!=="NOT_READY")
      throw new Error("RECEPTION_BYPASS_RECEIPT_MISMATCH");
    return Object.freeze({...receipt});
  }
}