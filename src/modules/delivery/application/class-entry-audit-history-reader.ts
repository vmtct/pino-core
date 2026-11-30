/** PAP-761 / PAP-2439: read-only class entry audit projection.
 * Caller must already hold the actual BO evidence-view authority for the Center.
 * The audit record never creates or substitutes for a class opening receipt.
 */
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import {canonicalLocalDate} from "../domain/calendar-exclusion";
import {canonicalInstant} from "../domain/occurrence";
type Scope=Readonly<{centerId:string;runningClassId:string;localDate:string}>;
type AuditRow={id:string;actor_id:string;occurred_at:string;payload_json:string};
type OpeningRow={receipt_id:string;opened_at:string;opened_by_staff_id:string};
function ensure(v:unknown):asserts v{if(!v)throw new Error("CLASS_ENTRY_AUDIT_READ_CONFLICT");}
export class ClassEntryAuditHistoryReader{
 constructor(private readonly db:D1Database){}
 async readAdmitted(scope:Scope,limit=50,offset=0){
  ensure([scope.centerId,scope.runningClassId].every(isCanonicalId)&&Number.isSafeInteger(limit)&&limit>=1&&limit<=100&&Number.isSafeInteger(offset)&&offset>=0&&offset<=100000);
  canonicalLocalDate(scope.localDate);
  const filter="action='CLASS_ENTRY_WITHOUT_OPENING' AND subject_type='running_class' AND subject_id=? AND outcome='succeeded' AND json_extract(payload_json,'$.centerId')=? AND json_extract(payload_json,'$.localDate')=?";
  const args=[scope.runningClassId,scope.centerId,scope.localDate];
  const [subject,opening,count,events]=await this.db.batch([
   this.db.prepare("SELECT id FROM running_classes WHERE id=? AND center_id=?").bind(scope.runningClassId,scope.centerId),
   this.db.prepare("SELECT receipt_id,opened_at,opened_by_staff_id FROM delivery_class_opening_receipts WHERE running_class_id=? AND center_id=? AND local_date=?").bind(...args),
   this.db.prepare("SELECT count(*) n FROM audit_events WHERE "+filter).bind(...args),
   this.db.prepare("SELECT id,actor_id,occurred_at,payload_json FROM audit_events WHERE "+filter+" ORDER BY occurred_at,id LIMIT ? OFFSET ?").bind(...args,limit,offset)
  ]);
  ensure(subject?.success&&opening?.success&&count?.success&&events?.success);
  if(!subject.results.length)return null;
  ensure(subject.results.length===1&&opening.results.length<=1);
  const total=(count.results[0] as {n:number}|undefined)?.n;
  ensure(typeof total==="number"&&Number.isSafeInteger(total)&&total>=0&&events.results.length===Math.min(limit,Math.max(0,total-offset)));
  const opened=opening.results[0] as OpeningRow|undefined;
  if(opened){ensure(isCanonicalId(opened.receipt_id)&&isCanonicalId(opened.opened_by_staff_id));canonicalInstant(opened.opened_at);}
  const seen=new Set<string>();
  const history=(events.results as AuditRow[]).map(r=>{
   const p=JSON.parse(r.payload_json) as Record<string,unknown>;
   ensure(p&&p.kind==="CLASS_ENTRY_WITHOUT_OPENING"&&p.centerId===scope.centerId&&p.runningClassId===scope.runningClassId&&p.localDate===scope.localDate&&p.occurrenceKey===scope.runningClassId+":"+scope.localDate&&p.actorUserId===r.actor_id&&p.occurredAt===r.occurred_at&&typeof p.staffId==="string"&&isCanonicalId(p.staffId)&&typeof p.runningClassVersion==="number"&&Number.isSafeInteger(p.runningClassVersion)&&p.runningClassVersion>0&&isCanonicalId(r.id)&&isCanonicalId(r.actor_id)&&!seen.has(r.id));
   canonicalInstant(r.occurred_at);seen.add(r.id);
   return Object.freeze({eventId:r.id,staffId:p.staffId,actorUserId:r.actor_id,occurredAt:r.occurred_at,runningClassVersion:p.runningClassVersion});
  });
  if(!opened&&total===0)return null;
  return Object.freeze({subjectType:"CLASS" as const,...scope,occurrenceKey:scope.runningClassId+":"+scope.localDate,openingState:opened?"OPENED" as const:"NOT_OPENED" as const,openingReceiptId:opened?.receipt_id??null,openedAt:opened?.opened_at??null,openedByStaffId:opened?.opened_by_staff_id??null,bypassCount:total,history:Object.freeze(history),canReviewWithoutSubmission:false as const});
 }
}
