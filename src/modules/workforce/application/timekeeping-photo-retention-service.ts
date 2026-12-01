import type {CameraEvidencePhase} from "./timekeeping-photo-softgate-service";
import type {RequestContext} from "../../../app/request-context";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {parseCanonicalId} from "../../../platform/ids/canonical-id";

export type PhotoRetentionCursor={dueAt:string;id:string};
interface DuePhoto {id:string;object_key:string;status:"BOUND"|"DELETE_PENDING";settlement_id:string;finalized_at:string;due_at:string}
const dueSql=
`-- PAP-872: read-only retention eligibility, no deletion authority by itself.
-- Bind one canonical current UTC instant, a phase-local keyset cursor and a bounded row limit.
WITH candidates AS (
 SELECT p.id,p.object_key,p.status,p.delete_after,p.bound_at,
        s.staff_member_id,s.center_id,s.work_date,
        MIN(f.id) AS settlement_id,
        MIN(f.finalized_at) AS finalized_at,
        COUNT(f.id) AS settlement_count
 FROM workforce_checkin_photo_evidence p
 JOIN workforce_timekeeping_sessions s
   ON s.id=p.timekeeping_session_id
  AND s.staff_member_id=p.staff_member_id AND s.center_id=p.center_id
 JOIN payroll_staff_settlements f
   ON f.staff_member_id=s.staff_member_id AND f.center_id=s.center_id
  AND s.work_date BETWEEN f.period_start_date AND f.period_end_date
  AND f.status='FINALIZED'
 WHERE p.status IN ('BOUND','DELETE_PENDING')
 GROUP BY p.id
), deadlines AS (
 SELECT *,strftime('%Y-%m-%dT%H:%M:%fZ',finalized_at,'+15 days') AS due_at
 FROM candidates WHERE settlement_count=1
)
SELECT id,object_key,status,settlement_id,finalized_at,due_at
FROM deadlines
WHERE due_at IS NOT NULL AND due_at>=bound_at
  AND (delete_after IS NULL OR delete_after=due_at)
  AND due_at<=?
  AND (? IS NULL OR due_at>? OR (due_at=? AND id>?))
ORDER BY due_at,id LIMIT ?;
`;
export class WorkforcePhotoRetentionService {
 constructor(private readonly db:D1Database,private readonly bucket:R2Bucket,private readonly clock:()=>Date=()=>new Date(),private readonly phase:CameraEvidencePhase="CHECK_IN"){
  if(phase!=="CHECK_IN"&&phase!=="CHECK_OUT")throw new Error("Invalid camera evidence phase");
 }
 /** Internal-only bounded executor. No public transport, no scheduler registration. */
 async purgeDue(context:RequestContext,limit=25):Promise<{deleted:number;retry:number}> {
  const {deleted,retry}=await this.purgeDuePage(context,limit);
  return {deleted,retry};
 }
 /** Scan all due receipts before retrying an earlier permanently failing receipt. */
 async purgeDuePage(context:RequestContext,limit=25,after:PhotoRetentionCursor|null=null):Promise<{deleted:number;retry:number;next:PhotoRetentionCursor|null}>{
  if(!Number.isInteger(limit)||limit<1||limit>100)throw new Error("Invalid photo purge limit");
  if(after!==null){
   if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(after.dueAt)||!Number.isFinite(Date.parse(after.dueAt))||new Date(after.dueAt).toISOString()!==after.dueAt)throw new Error("Invalid photo retention cursor");
   parseCanonicalId(after.id);
  }
  const checkout=this.phase==="CHECK_OUT";
  const prepare=(sql:string)=>this.db.prepare(checkout?sql.replaceAll("workforce_checkin_photo_evidence","workforce_checkout_photo_evidence"):sql);
  const prefix=checkout?"timekeeping-checkout/":"timekeeping-checkin/";
  const now=this.clock().toISOString();
  const rows=(await prepare(dueSql).bind(now,after?.dueAt??null,after?.dueAt??null,after?.dueAt??null,after?.id??null,limit).all<DuePhoto>()).results;
  let deleted=0,retry=0;
  for(const row of rows){
   try {
    const receipt=await prepare("SELECT id,object_key,staff_member_id,center_id,timekeeping_session_id,mime_type,status,delete_after FROM workforce_checkin_photo_evidence WHERE id=?").bind(row.id).first<{id:string;object_key:string;staff_member_id:string;center_id:string;timekeeping_session_id:string;mime_type:string;status:string;delete_after:string|null}>();
    if(!receipt||receipt.status==="DELETED")continue;
    const expected=prefix+receipt.center_id+"/"+receipt.staff_member_id+"/"+receipt.timekeeping_session_id+"/"+receipt.id+(receipt.mime_type==="image/webp"?".webp":".jpg");
    if(receipt.object_key!==expected||row.object_key!==expected)throw new Error("Photo custody key mismatch");
    const identity=[row.id,row.object_key,row.due_at,row.settlement_id,row.finalized_at,now];
    // Settlement is immutable; reprove scope and deadline inside the CAS.
    const guard="EXISTS(SELECT 1 FROM workforce_timekeeping_sessions s JOIN payroll_staff_settlements f ON f.staff_member_id=s.staff_member_id AND f.center_id=s.center_id AND s.work_date BETWEEN f.period_start_date AND f.period_end_date AND f.status='FINALIZED' WHERE s.id=workforce_checkin_photo_evidence.timekeeping_session_id AND s.staff_member_id=workforce_checkin_photo_evidence.staff_member_id AND s.center_id=workforce_checkin_photo_evidence.center_id AND f.id=? AND f.finalized_at=? AND strftime('%Y-%m-%dT%H:%M:%fZ',f.finalized_at,'+15 days')<=? AND (SELECT COUNT(*) FROM payroll_staff_settlements x WHERE x.staff_member_id=s.staff_member_id AND x.center_id=s.center_id AND s.work_date BETWEEN x.period_start_date AND x.period_end_date AND x.status='FINALIZED')=1)";
    await prepare("UPDATE workforce_checkin_photo_evidence SET status='DELETE_PENDING',delete_after=? WHERE id=? AND object_key=? AND status='BOUND' AND (delete_after IS NULL OR delete_after=?) AND "+guard).bind(row.due_at,...identity).run();
    const claimed=await prepare("SELECT status,delete_after,object_key FROM workforce_checkin_photo_evidence WHERE id=?").bind(row.id).first<{status:string;delete_after:string;object_key:string}>();
    if(claimed?.status==="DELETED")continue;
    if(claimed?.status!=="DELETE_PENDING"||claimed.delete_after!==row.due_at||claimed.object_key!==expected)throw new Error("Photo purge claim unavailable");
    await this.bucket.delete(expected);
    if(await this.bucket.head(expected))throw new Error("Photo purge object remains");
    const event=createAuditEvent(context,checkout?"WORKFORCE_CHECKOUT_PHOTO_DELETED":"WORKFORCE_CHECKIN_PHOTO_DELETED",checkout?"workforce_checkout_photo_evidence":"workforce_checkin_photo_evidence",parseCanonicalId(row.id),{settlementId:row.settlement_id,finalizedAt:row.finalized_at,deleteAfter:row.due_at},{type:"system",id:null},now);
    const result=await this.db.batch([
     prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workforce_checkin_photo_evidence WHERE id=? AND status='DELETE_PENDING' AND object_key=? AND delete_after=?)").bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,row.id,expected,row.due_at),
     prepare("UPDATE workforce_checkin_photo_evidence SET status='DELETED',deleted_at=? WHERE id=? AND status='DELETE_PENDING' AND object_key=? AND delete_after=?").bind(now,row.id,expected,row.due_at)
    ]);
    deleted+=result[1]?.meta.changes??0;
   }catch{retry++}
  }
  const last=rows.at(-1);
  return {deleted,retry,next:rows.length===limit&&last?{dueAt:last.due_at,id:last.id}:null};
 }
}
