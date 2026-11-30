/** PAP-763 canonical historical Reception fact contract for the BO occurrence ledger.
 * Unmounted; caller must supply actual Center-scoped BO read authorization.
 * Only verified committed entry audits count. Cancellation markers and absence are not opening facts.
 */
import type {RequestContext} from "../../../app/request-context";
import type {CenterId} from "../../center/domain/center";
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import {validateIsoDate} from "../../operating-cycle/domain/operating-cycle";
import type {BypassCandidateReceipt} from "../application/reception-bypass-command-candidate";
const action="workforce.reception.enter_without_opening";
export type ReceptionOccurrenceKey={centerId:CenterId;workDate:string;shiftTemplateId:string};
export type ReceptionBypassFact={kind:"ENTRY_AUDIT";receipt:BypassCandidateReceipt};
interface Row{work_date:string;shift_template_id:string;event_id:string;occurred_at:string;actor_id:string;actor_type:string;subject_type:string;assignment_id:string;staff_id:string;outcome:string;environment:string;payload_json:string;receipt_id:string|null;receipt_subject_id:string|null;result_json:string|null;completed_at:string|null;request_fingerprint:string|null}
async function digest(value:unknown){
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
export type ReceptionOccurrenceFacts=Readonly<{key:ReceptionOccurrenceKey;facts:readonly ReceptionBypassFact[]}>;
type Group={key:ReceptionOccurrenceKey;facts:ReceptionBypassFact[]};
const isArray=(value:unknown):boolean=>Array.isArray(value);
const occurrenceId=(key:Pick<ReceptionOccurrenceKey,"workDate"|"shiftTemplateId">)=>key.workDate+":"+key.shiftTemplateId;
export class ReceptionBypassFactReaderCandidate{
 constructor(private readonly db:D1Database,private readonly authorizeCenterRead:(context:RequestContext,centerId:CenterId)=>Promise<void>){}
 async list(context:RequestContext,key:ReceptionOccurrenceKey):Promise<readonly ReceptionBypassFact[]>{
  const result=await this.listMany(context,key.centerId,[key]);
  return result[0]!.facts;
 }
 /** One Center, one bounded query for the selected occurrence page. No
  * current assignment/READY state is inferred from historical entry facts. */
 async listMany(context:RequestContext,centerId:CenterId,keys:readonly ReceptionOccurrenceKey[]):Promise<readonly ReceptionOccurrenceFacts[]>{
  this.assertScope(context,centerId);
  if(!isArray(keys)||keys.length>50)throw Error("RECEPTION_FACT_INVALID_KEYS");
  const groups=new Map<string,Group>();
  for(const key of keys){
   if(!key||key.centerId!==centerId||typeof key.shiftTemplateId!=="string"||typeof key.workDate!=="string"||!isCanonicalId(key.shiftTemplateId)||groups.has(occurrenceId(key)))throw Error("RECEPTION_FACT_INVALID_KEYS");
   validateIsoDate(key.workDate,"workDate");
   groups.set(occurrenceId(key),{key:Object.freeze({...key}),facts:[]});
  }
  await this.authorizeCenterRead(context,centerId);
  const result=await this.db.prepare(
   "WITH selected AS (SELECT json_extract(value,'$.workDate') work_date,json_extract(value,'$.shiftTemplateId') shift_template_id FROM json_each(?)) "+
   "SELECT a.work_date,a.shift_template_id,e.id event_id,e.occurred_at,e.actor_id,e.actor_type,e.subject_type,a.id assignment_id,a.staff_member_id staff_id,"+
   "e.outcome,e.environment,e.payload_json,cr.id receipt_id,cr.subject_id receipt_subject_id,cr.result_json,cr.completed_at,cr.request_fingerprint "+
   "FROM selected k JOIN workforce_shift_assignments a ON a.center_id=? AND a.work_date=k.work_date AND a.shift_template_id=k.shift_template_id "+
   "JOIN audit_events e ON e.subject_id=a.id AND e.action=? "+
   "LEFT JOIN command_receipts cr ON cr.command_scope=? AND json_extract(cr.result_json,'$.eventId')=e.id "+
   "ORDER BY a.work_date,a.shift_template_id,e.occurred_at,e.id LIMIT 10001"
  ).bind(JSON.stringify(Array.from(groups.values(),g=>g.key)),centerId,action,action).all<Row>();
  if(!result.success||result.results.length>keys.length*200)throw Error("RECEPTION_FACT_UNVERIFIED_OR_OVERFLOW");
  return this.verify(context,centerId,groups,result.results,false);
 }
 /** Verified whole date range for the unified list count. An explicit bound is
  * never a truncated success: narrow the range if historical facts exceed it. */
 async listRange(context:RequestContext,centerId:CenterId,startDate?:string,endDate?:string):Promise<readonly ReceptionOccurrenceFacts[]>{
  this.assertScope(context,centerId);
  if(startDate!==undefined)validateIsoDate(startDate,"startDate");
  if(endDate!==undefined)validateIsoDate(endDate,"endDate");
  if(startDate&&endDate&&startDate>endDate)throw Error("RECEPTION_FACT_INVALID_KEYS");
  await this.authorizeCenterRead(context,centerId);
  const result=await this.db.prepare(
   "SELECT a.work_date,a.shift_template_id,e.id event_id,e.occurred_at,e.actor_id,e.actor_type,e.subject_type,a.id assignment_id,a.staff_member_id staff_id,"+
   "e.outcome,e.environment,e.payload_json,cr.id receipt_id,cr.subject_id receipt_subject_id,cr.result_json,cr.completed_at,cr.request_fingerprint "+
   "FROM workforce_shift_assignments a JOIN audit_events e ON e.subject_id=a.id AND e.action=? "+
   "LEFT JOIN command_receipts cr ON cr.command_scope=? AND json_extract(cr.result_json,'$.eventId')=e.id "+
   "WHERE a.center_id=? AND (? IS NULL OR a.work_date>=?) AND (? IS NULL OR a.work_date<=?) "+
   "ORDER BY a.work_date,a.shift_template_id,e.occurred_at,e.id LIMIT 2001"
  ).bind(action,action,centerId,startDate??null,startDate??null,endDate??null,endDate??null).all<Row>();
  if(!result.success||result.results.length>2000)throw Error("RECEPTION_FACT_UNVERIFIED_OR_OVERFLOW");
  return this.verify(context,centerId,new Map<string,Group>(),result.results,true);
 }
 private assertScope(context:RequestContext,centerId:CenterId){
  if((context.environment!=="development"&&context.environment!=="staging")||context.actor?.actorType!=="user"||context.actor.support||!isCanonicalId(context.actor.actorId)||!isCanonicalId(context.requestId)||!isCanonicalId(centerId))throw Error("RECEPTION_FACT_DENIED");
 }
 private async verify(context:RequestContext,centerId:CenterId,groups:Map<string,Group>,rows:readonly Row[],discover:boolean):Promise<readonly ReceptionOccurrenceFacts[]>{
  const ids=new Set<string>();
  for(const row of rows){
   const keyId=occurrenceId({workDate:row.work_date,shiftTemplateId:row.shift_template_id});
   let group=groups.get(keyId);
   if(!group&&discover){
    if(typeof row.shift_template_id!=="string"||!isCanonicalId(row.shift_template_id)||typeof row.work_date!=="string")throw Error("RECEPTION_FACT_UNVERIFIED");
    validateIsoDate(row.work_date,"workDate");
    group={key:Object.freeze({centerId,workDate:row.work_date,shiftTemplateId:row.shift_template_id}),facts:[]};
    groups.set(keyId,group);
   }
   if(!group||group.facts.length>=200)throw Error("RECEPTION_FACT_UNVERIFIED_OR_OVERFLOW");
   const {key,facts}=group;
   const {event_id:eventId,occurred_at:occurredAt,actor_id:actorId,assignment_id:assignmentId,staff_id:staffId}=row;
   if(![eventId,actorId,assignmentId,staffId,row.receipt_id].every(v=>typeof v==="string"&&isCanonicalId(v))||ids.has(eventId)||row.actor_type!=="user"||
    row.subject_type!=="workforce_shift_assignment"||row.outcome!=="succeeded"||row.environment!==context.environment||
    row.receipt_subject_id!==assignmentId||row.completed_at!==occurredAt||!Number.isFinite(Date.parse(occurredAt))||new Date(occurredAt).toISOString()!==occurredAt)throw Error("RECEPTION_FACT_UNVERIFIED");
   const payload={centerId:key.centerId,workDate:key.workDate,shiftTemplateId:key.shiftTemplateId,staffId,assignmentId,readyStateAtEntry:"NOT_READY"} as const;
   const receipt:BypassCandidateReceipt={eventId,occurredAt,actorId,...payload};
   const fingerprint=await digest(["ENTER_WITHOUT_OPENING",actorId,staffId,key.centerId,key.workDate,key.shiftTemplateId,assignmentId]);
   if(row.payload_json!==JSON.stringify(payload)||row.result_json!==JSON.stringify(receipt)||row.request_fingerprint!==fingerprint)throw Error("RECEPTION_FACT_UNVERIFIED");
   ids.add(eventId);facts.push(Object.freeze({kind:"ENTRY_AUDIT",receipt:Object.freeze(receipt)}));
  }
  await this.authorizeCenterRead(context,centerId);
  return Object.freeze(Array.from(groups.values(),g=>Object.freeze({key:g.key,facts:Object.freeze(g.facts)})));
 }
}
