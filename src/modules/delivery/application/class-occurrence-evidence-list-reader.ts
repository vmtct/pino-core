/** Unmounted class occurrence list component for BO Opening Evidence.
 * Caller must already have Center evidence-view admission. No review authority
 * is inferred from audit history or from the existence of an OPEN receipt. */
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import {canonicalLocalDate} from "../domain/calendar-exclusion";
import {canonicalInstant} from "../domain/occurrence";
type Input=Readonly<{centerId:string;offset:number;limit:number;startDate?:string;endDate?:string}>;
export type ClassOccurrenceLedgerRow={class_id:string;work_date:string;label:string;receipt_id:string|null;opened_at:string|null;opened_by_staff_id:string|null;bypass_count:number;latest_event_id:string|null;latest_actor_id:string|null;latest_staff_id:string|null;latest_at:string|null;sort_at:string};
function check(v:unknown):asserts v{if(!v)throw new Error("CLASS_OCCURRENCE_LEDGER_CONFLICT");}
export const classOccurrenceLedgerCtes="audit AS (SELECT a.id,a.subject_id class_id,json_extract(a.payload_json,'$.localDate') work_date,a.actor_id,json_extract(a.payload_json,'$.staffId') staff_id,a.occurred_at FROM audit_events a JOIN running_classes rc ON rc.id=a.subject_id AND rc.center_id=? WHERE a.action='CLASS_ENTRY_WITHOUT_OPENING' AND a.subject_type='running_class' AND a.outcome='succeeded' AND a.actor_type='user' AND json_extract(a.payload_json,'$.kind')=a.action AND json_extract(a.payload_json,'$.centerId')=rc.center_id AND json_extract(a.payload_json,'$.runningClassId')=rc.id AND json_extract(a.payload_json,'$.occurrenceKey')=rc.id||':'||json_extract(a.payload_json,'$.localDate') AND json_extract(a.payload_json,'$.actorUserId')=a.actor_id AND json_extract(a.payload_json,'$.occurredAt')=a.occurred_at), grouped AS (SELECT class_id,work_date,count(*) bypass_count FROM audit GROUP BY class_id,work_date), keys AS (SELECT class_id,work_date FROM grouped UNION SELECT running_class_id,local_date FROM delivery_class_opening_receipts WHERE center_id=?), ledger AS (SELECT k.class_id,k.work_date,rc.operational_name label,o.receipt_id,o.opened_at,o.opened_by_staff_id,COALESCE(g.bypass_count,0) bypass_count,a.id latest_event_id,a.actor_id latest_actor_id,a.staff_id latest_staff_id,a.occurred_at latest_at,COALESCE(o.opened_at,a.occurred_at) sort_at FROM keys k JOIN running_classes rc ON rc.id=k.class_id AND rc.center_id=? LEFT JOIN delivery_class_opening_receipts o ON o.running_class_id=k.class_id AND o.local_date=k.work_date AND o.center_id=rc.center_id LEFT JOIN grouped g ON g.class_id=k.class_id AND g.work_date=k.work_date LEFT JOIN audit a ON a.id=(SELECT aa.id FROM audit aa WHERE aa.class_id=k.class_id AND aa.work_date=k.work_date ORDER BY aa.occurred_at DESC,aa.id DESC LIMIT 1))";
export class ClassOccurrenceEvidenceListReader{
 constructor(private readonly db:D1Database){}
 async listAdmitted(input:Input){
  const {centerId,offset,limit}=input;
  check(isCanonicalId(centerId)&&Number.isSafeInteger(limit)&&limit>=1&&limit<=50&&Number.isSafeInteger(offset)&&offset>=0&&offset<=100000);
  if(input.startDate)canonicalLocalDate(input.startDate);
  if(input.endDate)canonicalLocalDate(input.endDate);
  check(!input.startDate||!input.endDate||input.startDate<=input.endDate);
  const base="WITH "+classOccurrenceLedgerCtes+" ";
  const args:(string|number)[]=[centerId,centerId,centerId],filters=["1=1"];
  if(input.startDate){filters.push("work_date>=?");args.push(input.startDate);}
  if(input.endDate){filters.push("work_date<=?");args.push(input.endDate);}
  const query=base+"SELECT * FROM ledger WHERE "+filters.join(" AND ");
  const [count,rows]=await this.db.batch([this.db.prepare("SELECT count(*) n FROM ("+query+")").bind(...args),this.db.prepare(query+" ORDER BY sort_at DESC,class_id,work_date LIMIT ? OFFSET ?").bind(...args,limit,offset)]);
  check(count?.success&&rows?.success);
  const total=(count.results[0] as {n:number}|undefined)?.n;
  check(typeof total==="number"&&Number.isSafeInteger(total)&&total>=0&&rows.results.length===Math.min(limit,Math.max(0,total-offset)));
  const seen=new Set<string>();
  return {total,rows:(rows.results as ClassOccurrenceLedgerRow[]).map(r=>projectClassOccurrenceRow(centerId,r,seen))};
 }
}
export function projectClassOccurrenceRow(centerId:string,r:ClassOccurrenceLedgerRow,seen:Set<string>){
   check(isCanonicalId(r.class_id)&&typeof r.label==="string"&&r.label.trim()&&Number.isSafeInteger(r.bypass_count)&&r.bypass_count>=0);
   canonicalLocalDate(r.work_date);canonicalInstant(r.sort_at);
   const key=r.class_id+":"+r.work_date;check(!seen.has(key));seen.add(key);
   if(r.receipt_id){check(isCanonicalId(r.receipt_id)&&r.opened_at&&r.opened_by_staff_id&&isCanonicalId(r.opened_by_staff_id));canonicalInstant(r.opened_at);}
   else check(r.opened_at===null&&r.opened_by_staff_id===null&&r.bypass_count>0);
   if(r.bypass_count){check(r.latest_event_id&&r.latest_actor_id&&r.latest_staff_id&&r.latest_at&&[r.latest_event_id,r.latest_actor_id,r.latest_staff_id].every(isCanonicalId));canonicalInstant(r.latest_at);}
   else check(r.latest_event_id===null&&r.latest_actor_id===null&&r.latest_staff_id===null&&r.latest_at===null);
   return Object.freeze({subjectType:"CLASS" as const,centerId,runningClassId:r.class_id,localDate:r.work_date,occurrenceKey:key,subjectLabel:r.label,openingState:r.receipt_id?"OPENED" as const:"NOT_OPENED" as const,openingReceiptId:r.receipt_id,openedAt:r.opened_at,openedByStaffId:r.opened_by_staff_id,bypassCount:r.bypass_count,latestBypass:r.bypass_count?{eventId:r.latest_event_id,actorUserId:r.latest_actor_id,staffId:r.latest_staff_id,occurredAt:r.latest_at}:null});
}
