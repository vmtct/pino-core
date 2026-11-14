import { createCanonicalId,isCanonicalId } from "../../../platform/ids/canonical-id";
import { canonicalLocalDate } from "../domain/calendar-exclusion";
import { canonicalInstant,type ProjectedOccurrence } from "../domain/occurrence";
import type { ClassFirstOpeningReceipt } from "../domain/opening-evidence-contract";

type Row={receipt_id:string;center_id:string;running_class_id:string;local_date:string;opened_by_staff_id:string;opened_at:string};
export type ClassOpeningResult=Readonly<{outcome:"CREATED"|"REPLAYED";receipt:ClassFirstOpeningReceipt}>;

// Current responsibility, canonical class and active scope are rechecked inside
// the write and readback transaction. Neither roster nor Session implies OPEN.
const eligible=`
 SELECT rc.id,rc.center_id,a.work_date,a.staff_member_id,rc.version
 FROM running_classes rc
 JOIN centers c ON c.id=rc.center_id AND c.status='active'
 JOIN learning_spaces ls ON ls.id=rc.learning_space_id AND ls.center_id=rc.center_id AND ls.status='ACTIVE'
 JOIN workforce_running_class_responsibilities r ON r.running_class_id=rc.id AND r.status='ACTIVE'
 JOIN workforce_shift_assignments a ON a.id=r.shift_assignment_id AND a.status='ACTIVE'
 JOIN workforce_staff_members s ON s.id=a.staff_member_id AND s.status='active'
 JOIN workforce_shift_templates t ON t.id=a.shift_template_id AND t.status='ACTIVE'
 WHERE rc.id=? AND rc.center_id=? AND rc.version=? AND rc.path_program_id=?
   AND rc.status='ACTIVE' AND c.time_zone=? AND rc.weekday_iso=((CAST(strftime('%w',a.work_date) AS INTEGER)+6)%7)+1
   AND a.center_id=rc.center_id AND a.work_date=? AND a.staff_member_id=?
   AND r.role_type IN ('TEACHER','TEACHING_ASSISTANT')
   AND (t.scope_type='GLOBAL' OR (t.scope_type='CENTER' AND t.center_id=c.id))
   AND rc.window_starts_local>=t.start_local_time AND rc.window_ends_local<=t.end_local_time
   AND (a.coverage_mode='FULL_SHIFT' OR (a.coverage_mode='CUSTOM_RANGE'
      AND a.effective_start_local<=a.work_date||'T'||rc.window_starts_local
      AND a.effective_end_local>=a.work_date||'T'||rc.window_ends_local))
   AND NOT EXISTS (SELECT 1 FROM calendar_exclusions e WHERE e.center_id=c.id
      AND e.status='ACTIVE' AND e.starts_on_local_date<=a.work_date AND e.ends_before_local_date>a.work_date
      AND (e.scope_type='HOUSE' OR (e.scope_type='PATH' AND e.path_program_id=rc.path_program_id)
        OR (e.scope_type='RUNNING_CLASS' AND e.running_class_id=rc.id)))
 LIMIT 1
`;
export class ClassFirstOpeningStore{
  constructor(private readonly db:D1Database){}
  /** Internal persistence after independent write admission. */
  async persistAdmitted(occurrence:ProjectedOccurrence,staffId:string,openedAt:string):Promise<ClassOpeningResult|null>{
    const {runningClassId,centerId,localDate,pathProgramId,timeZone,runningClassVersion}=occurrence;
    canonicalLocalDate(localDate);canonicalInstant(openedAt);
    if(![runningClassId,centerId,pathProgramId,staffId].every(isCanonicalId)||
      occurrence.status!=="PROJECTED"||occurrence.occurrenceKey!==runningClassId+":"+localDate||
      !occurrence.utcInterval||!occurrence.localInterval)return null;
    let today:string;
    try{
      const parts=new Intl.DateTimeFormat("en-CA",{timeZone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(openedAt));
      const part=(kind:Intl.DateTimeFormatPartTypes)=>parts.find(p=>p.type===kind)?.value;
      today=part("year")+"-"+part("month")+"-"+part("day");
    }catch{return null;}
    if(today!==localDate)return null;
    const args=[runningClassId,centerId,runningClassVersion,pathProgramId,timeZone,localDate,staffId];
    const id=createCanonicalId<"class_opening_receipt">();
    const insert=this.db.prepare(`
     INSERT INTO delivery_class_opening_receipts(receipt_id,center_id,running_class_id,local_date,opened_by_staff_id,opened_at,running_class_version)
     SELECT ?,v.center_id,v.id,v.work_date,v.staff_member_id,?,v.version FROM (${eligible}) v WHERE 1
     ON CONFLICT(running_class_id,local_date) DO NOTHING
    `).bind(id,openedAt,...args);
    const select=this.db.prepare(`
      SELECT o.receipt_id,o.center_id,o.running_class_id,o.local_date,o.opened_by_staff_id,o.opened_at
      FROM delivery_class_opening_receipts o JOIN (${eligible}) v
      ON o.running_class_id=v.id AND o.center_id=v.center_id AND o.local_date=v.work_date
    `).bind(...args);
    const [write,read]=await this.db.batch<Row>([insert,select]);
    if(!write?.success||!read?.success||![0,1].includes(write.meta.changes))throw new Error("CLASS_OPEN_PERSISTENCE_FAILED");
    if(write.meta.changes===0&&read.results.length===0)return null;
    if(read.results.length!==1)throw new Error("CLASS_OPEN_RECEIPT_INVARIANT");
    const row=read.results[0]!;
    if(write.meta.changes===1&&row.receipt_id!==id)throw new Error("CLASS_OPEN_RECEIPT_MISMATCH");
    return Object.freeze({outcome:write.meta.changes===1?"CREATED":"REPLAYED",
      receipt:Object.freeze({kind:"CLASS_FIRST_OPENED",source:"DELIVERY_COMMITTED_OPEN",
      receiptId:row.receipt_id,centerId:row.center_id,runningClassId:row.running_class_id,
      localDate:row.local_date,occurrenceKey:row.running_class_id+":"+row.local_date,
      openedByStaffId:row.opened_by_staff_id,openedAt:row.opened_at})});
  }
}
