import type {RequestContext} from "../../../app/request-context";
import {planClassEntryAuditFact,classEntryAuditIdentity} from "../domain/class-entry-audit-fact";
import {deliveryAudit,conditionalDeliveryAudit} from "./delivery-support";
import {createCanonicalId,isCanonicalId} from "../../../platform/ids/canonical-id";
import {canonicalLocalDate} from "../domain/calendar-exclusion";
import {canonicalInstant,type ProjectedOccurrence} from "../domain/occurrence";
import type {ClassFirstOpeningReceipt} from "../domain/opening-evidence-contract";
import {verifyPrivateOpeningPhoto,type OpeningPhotoStorageRecord} from "./private-opening-photo";
import {validateChecklistSubmission,type ChecklistSnapshot,type ChecklistAnswerInput,type VerifiedChecklistPhoto} from "../domain/opening-checklist-contract";

type Row={receipt_id:string;center_id:string;running_class_id:string;local_date:string;opened_by_staff_id:string;opened_at:string};
export type ClassOpeningResult=Readonly<{outcome:"CREATED"|"REPLAYED";receipt:ClassFirstOpeningReceipt}>;

// Recheck current responsibility and canonical class scope in the same D1 transaction.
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
      AND a.effective_start_local IS NOT NULL AND a.effective_end_local>a.effective_start_local))
   AND NOT EXISTS (SELECT 1 FROM calendar_exclusions e WHERE e.center_id=c.id
      AND e.status='ACTIVE' AND e.starts_on_local_date<=a.work_date AND e.ends_before_local_date>a.work_date
      AND (e.scope_type='HOUSE' OR (e.scope_type='PATH' AND e.path_program_id=rc.path_program_id)
        OR (e.scope_type='RUNNING_CLASS' AND e.running_class_id=rc.id)))
 LIMIT 1
`;
// PAP-2156: diagnostic only; eligible remains the sole admission gate.
export type ClassOpeningDenialReason="CLASS_OPENING_NOT_ASSIGNED"|"CLASS_OPENING_SHIFT_COVERAGE";
const denialSql=`WITH requested AS (SELECT ? class_id,? center_id,? version,? path_id,? zone,? day,? staff_id),
 scoped AS (
 SELECT rc.id,rc.center_id,rc.window_starts_local,rc.window_ends_local,q.day,q.staff_id
 FROM requested q JOIN running_classes rc ON rc.id=q.class_id AND rc.center_id=q.center_id
 AND rc.version=q.version AND rc.path_program_id=q.path_id
 JOIN centers c ON c.id=rc.center_id AND c.status='active' AND c.time_zone=q.zone
 JOIN learning_spaces ls ON ls.id=rc.learning_space_id AND ls.center_id=rc.center_id AND ls.status='ACTIVE'
 JOIN workforce_staff_members s ON s.id=q.staff_id AND s.status='active'
 WHERE rc.status='ACTIVE' AND rc.weekday_iso=((CAST(strftime('%w',q.day) AS INTEGER)+6)%7)+1
 AND NOT EXISTS (SELECT 1 FROM calendar_exclusions e WHERE e.center_id=c.id
 AND e.status='ACTIVE' AND e.starts_on_local_date<=q.day AND e.ends_before_local_date>q.day
 AND (e.scope_type='HOUSE' OR (e.scope_type='PATH' AND e.path_program_id=rc.path_program_id)
 OR (e.scope_type='RUNNING_CLASS' AND e.running_class_id=rc.id)))
 ), assigned AS (
 SELECT a.*,v.window_starts_local,v.window_ends_local FROM scoped v
 JOIN workforce_running_class_responsibilities r ON r.running_class_id=v.id AND r.status='ACTIVE'
 AND r.role_type IN ('TEACHER','TEACHING_ASSISTANT')
 JOIN workforce_shift_assignments a ON a.id=r.shift_assignment_id AND a.status='ACTIVE'
 AND a.staff_member_id=v.staff_id AND a.center_id=v.center_id AND a.work_date=v.day
 ), checked AS (
 SELECT a.id, CASE WHEN t.start_local_time<=a.window_starts_local AND t.end_local_time>=a.window_ends_local
 AND (a.coverage_mode='FULL_SHIFT' OR (a.coverage_mode='CUSTOM_RANGE'
 AND a.effective_start_local IS NOT NULL AND a.effective_end_local>a.effective_start_local)) THEN 1 ELSE 0 END covered
 FROM assigned a JOIN workforce_shift_templates t ON t.id=a.shift_template_id AND t.status='ACTIVE'
 AND (t.scope_type='GLOBAL' OR (t.scope_type='CENTER' AND t.center_id=a.center_id))
 WHERE a.coverage_mode='FULL_SHIFT' OR (a.coverage_mode='CUSTOM_RANGE'
 AND a.effective_start_local IS NOT NULL AND a.effective_end_local IS NOT NULL)
 )
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM assigned) THEN 'CLASS_OPENING_NOT_ASSIGNED'
 WHEN (SELECT COUNT(*) FROM checked)=(SELECT COUNT(*) FROM assigned)
 AND NOT EXISTS(SELECT 1 FROM checked WHERE covered=1) THEN 'CLASS_OPENING_SHIFT_COVERAGE'
 ELSE NULL END reason FROM scoped`;
const readSql=`
 SELECT o.receipt_id,o.center_id,o.running_class_id,o.local_date,o.opened_by_staff_id,o.opened_at
 FROM delivery_class_opening_receipts o JOIN (${eligible}) v
 ON o.running_class_id=v.id AND o.center_id=v.center_id AND o.local_date=v.work_date
 JOIN delivery_opening_evidence_events e ON e.subject_type='CLASS' AND e.opening_receipt_id=o.receipt_id
   AND e.center_id=o.center_id AND e.version=1 AND e.kind='SUBMISSION' AND e.actor_staff_id=o.opened_by_staff_id
`;
function result(row:Row,outcome:ClassOpeningResult["outcome"]):ClassOpeningResult {
  return Object.freeze({outcome,receipt:Object.freeze({kind:"CLASS_FIRST_OPENED",source:"DELIVERY_COMMITTED_OPEN",
    receiptId:row.receipt_id,centerId:row.center_id,runningClassId:row.running_class_id,
    localDate:row.local_date,occurrenceKey:row.running_class_id+":"+row.local_date,
    openedByStaffId:row.opened_by_staff_id,openedAt:row.opened_at})});
}
export class ClassFirstOpeningStore{
  constructor(private readonly db:D1Database,private readonly bucket:Pick<R2Bucket,"head">|null=null,
    private readonly bucketIdentity:string|null=null){}
  private args(occurrence:ProjectedOccurrence,staffId:string,openedAt:string):(string|number)[]|null{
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
    return today===localDate?[runningClassId,centerId,runningClassVersion,pathProgramId,timeZone,localDate,staffId]:null;
  }
  /** Unmounted audit-only candidate. Caller must have admitted actual operational
   * entry and verified the actor. Reuse the existing occurrence eligibility at
   * commit; never create an OPEN, submission, photo, attendance or timekeeping. */
  async recordConfirmedEntryAdmitted(context:RequestContext,occurrence:ProjectedOccurrence,staffId:string,requestKey:string,at:string){
    const args=this.args(occurrence,staffId,at);
    if(!args||context.actor?.actorType!=="user"||context.actor.support)return null;
    const userId=context.actor.actorId;
    const fact=planClassEntryAuditFact(occurrence,{staffId,userId,centerId:occurrence.centerId},{action:"CONFIRMED_ENTRY",requestKey},at,false);
    if(!fact)return null;
    const hash=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,"0")).join("");
    const keyHash=await hash(JSON.stringify([userId,requestKey])),fingerprint=await hash(classEntryAuditIdentity(fact));
    const commandScope="delivery.class_entry_without_opening";
    const {requestKey:discard,...payload}=fact;void discard;
    const event=deliveryAudit(context,fact.kind,"running_class",occurrence.runningClassId,payload,at);
    const result=JSON.stringify({eventId:event.id,centerId:fact.centerId,runningClassId:fact.runningClassId,localDate:fact.localDate,staffId,actorUserId:userId,occurredAt:at});
    const identity="EXISTS(SELECT 1 FROM access_users WHERE id=? AND staff_member_id=? AND status='active')";
    const noOpen="NOT EXISTS(SELECT 1 FROM delivery_class_opening_receipts WHERE running_class_id=? AND center_id=? AND local_date=?)";
    const insert=conditionalDeliveryAudit(this.db,event,"EXISTS(SELECT 1 FROM ("+eligible+")) AND "+identity+" AND "+noOpen+" AND NOT EXISTS(SELECT 1 FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?)",[...args,userId,staffId,fact.runningClassId,fact.centerId,fact.localDate,commandScope,keyHash]);
    const receipt=this.db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM audit_events WHERE id=?)").bind(createCanonicalId(),commandScope,keyHash,fingerprint,event.id,result,at,event.id);
    const read=this.db.prepare("SELECT c.request_fingerprint,c.result_json,a.id,a.actor_id,a.occurred_at,a.payload_json FROM command_receipts c JOIN audit_events a ON a.id=c.subject_id WHERE c.command_scope=? AND c.idempotency_key_hash=? AND a.action=? AND a.subject_type='running_class' AND a.outcome='succeeded' AND a.actor_type='user' AND a.environment=? AND "+identity+" AND EXISTS(SELECT 1 FROM ("+eligible+"))").bind(commandScope,keyHash,fact.kind,context.environment,userId,staffId,...args);
    const rows=await this.db.batch<{request_fingerprint:string;result_json:string;id:string;actor_id:string;occurred_at:string;payload_json:string}>([insert,receipt,read]);
    const [w,r,q]=rows;
    if(!w?.success||!r?.success||!q?.success||w.meta.changes!==r.meta.changes||![0,1].includes(w.meta.changes))throw new Error("CLASS_ENTRY_AUDIT_WRITE_UNCONFIRMED");
    if(q.results.length===0){if(w.meta.changes)throw new Error("CLASS_ENTRY_AUDIT_READBACK_MISSING");return null;}
    const row=q.results[0]!,p=JSON.parse(row.payload_json) as Record<string,unknown>;
    if(q.results.length!==1||row.request_fingerprint!==fingerprint||row.actor_id!==userId||p.actorUserId!==userId||p.staffId!==staffId||p.centerId!==fact.centerId||p.runningClassId!==fact.runningClassId||p.localDate!==fact.localDate||p.kind!==fact.kind||p.occurredAt!==row.occurred_at)throw new Error("CLASS_ENTRY_AUDIT_REPLAY_CONFLICT");
    canonicalInstant(row.occurred_at);
    const committed={eventId:row.id,centerId:fact.centerId,runningClassId:fact.runningClassId,localDate:fact.localDate,staffId,actorUserId:userId,occurredAt:row.occurred_at};
    if(!isCanonicalId(row.id)||JSON.stringify(JSON.parse(row.result_json))!==JSON.stringify(committed))throw new Error("CLASS_ENTRY_AUDIT_RECEIPT_INVALID");
    return Object.freeze({outcome:w.meta.changes===1?"CREATED" as const:"REPLAYED" as const,event:Object.freeze(committed)});
  }
  /** Closing-only lookup after active Center authorization. Never returns opening evidence. */
  async openingForClosing(occurrence:ProjectedOccurrence,staffId:string,at:string){
    if(!this.args(occurrence,staffId,at))return null;
    const row=await this.db.prepare(
      "SELECT o.receipt_id FROM delivery_class_opening_receipts o "+
      "JOIN delivery_opening_evidence_events e ON e.subject_type='CLASS' AND e.opening_receipt_id=o.receipt_id "+
      "AND e.center_id=o.center_id AND e.version=1 AND e.kind='SUBMISSION' AND e.actor_staff_id=o.opened_by_staff_id "+
      "WHERE o.center_id=? AND o.running_class_id=? AND o.local_date=?"
    ).bind(occurrence.centerId,occurrence.runningClassId,occurrence.localDate).first<{receipt_id:string}>();
    return row?.receipt_id??null;
  }
  async canPersistAdmitted(occurrence:ProjectedOccurrence,staffId:string,at:string):Promise<boolean>{
    const args=this.args(occurrence,staffId,at);
    return Boolean(args&&await this.db.prepare("SELECT 1 eligible FROM ("+eligible+")").bind(...args).first());
  }
  async denialReason(occurrence:ProjectedOccurrence,staffId:string,at:string):Promise<ClassOpeningDenialReason|null>{
    const args=this.args(occurrence,staffId,at);
    if(!args)return null;
    const row=await this.db.prepare(denialSql).bind(...args).first<{reason:string|null}>();
    return row?.reason==="CLASS_OPENING_NOT_ASSIGNED"||row?.reason==="CLASS_OPENING_SHIFT_COVERAGE"?row.reason:null;
  }
  async readAdmitted(occurrence:ProjectedOccurrence,staffId:string,at:string):Promise<ClassOpeningResult|null>{
    const args=this.args(occurrence,staffId,at);
    if(!args)return null;
    const row=await this.db.prepare(readSql).bind(...args).first<Row>();
    return row?result(row,"REPLAYED"):null;
  }
  /** New OPEN requires a verified photo. D1 batch creates both facts or neither.
   * A race losing the unique occurrence returns the original receipt and leaves
   * an unreferenced private object for later reference-aware reconciliation.
   */
  async persistAdmitted(occurrence:ProjectedOccurrence,staffId:string,openedAt:string,
    firstPhoto?:OpeningPhotoStorageRecord):Promise<ClassOpeningResult|null>{
    const args=this.args(occurrence,staffId,openedAt);
    if(!args)return null;
    if(!firstPhoto)return this.readAdmitted(occurrence,staffId,openedAt);
    const p=firstPhoto,r=p.receipt,id=r.firstOpeningReceiptId;
    if(!isCanonicalId(id)||!isCanonicalId(r.receiptId)||!isCanonicalId(r.privateAssetId)||
      Date.parse(r.submittedAt)>Date.parse(openedAt)||
      !await verifyPrivateOpeningPhoto(p,{centerId:occurrence.centerId,openingReceiptId:id,staffId},this.bucket,this.bucketIdentity))return null;
    const roundId=createCanonicalId();
    const requestKey=createCanonicalId();
    const insert=this.db.prepare(`
     INSERT INTO delivery_class_opening_receipts(receipt_id,center_id,running_class_id,local_date,opened_by_staff_id,opened_at,running_class_version)
     SELECT ?,v.center_id,v.id,v.work_date,v.staff_member_id,?,v.version FROM (${eligible}) v WHERE 1
     ON CONFLICT(running_class_id,local_date) DO NOTHING
    `).bind(id,openedAt,...args);
    const evidence=this.db.prepare(`
     INSERT INTO delivery_opening_evidence_events(event_id,subject_type,opening_receipt_id,class_receipt_id,reception_receipt_id,
      center_id,version,request_key,kind,round_id,actor_staff_id,occurred_at,
      photo_receipt_id,private_asset_id,bucket_identity,object_key,mime_type,byte_size,etag,object_version,sha256,verdict,reason)
     SELECT ?,'CLASS',p.receipt_id,p.receipt_id,NULL,p.center_id,1,?,'SUBMISSION',?,p.opened_by_staff_id,p.opened_at,
      ?,?,?,?,?,?,?,?,?,NULL,NULL FROM delivery_class_opening_receipts p
      WHERE p.receipt_id=? AND p.center_id=? AND p.running_class_id=? AND p.local_date=?
       AND NOT EXISTS(SELECT 1 FROM delivery_opening_evidence_events e WHERE e.class_receipt_id=p.receipt_id)
    `).bind(roundId,requestKey,roundId,r.receiptId,r.privateAssetId,p.bucketIdentity,p.objectKey,p.mimeType,p.byteSize,p.etag,
      p.version,p.checksumSha256,id,occurrence.centerId,occurrence.runningClassId,occurrence.localDate);
    const select=this.db.prepare(readSql).bind(...args);
    const [write,proof,read]=await this.db.batch<Row>([insert,evidence,select]);
    if(!write?.success||!proof?.success||!read?.success||![0,1].includes(write.meta.changes)||
      proof.meta.changes!==write.meta.changes)throw new Error("CLASS_OPEN_PERSISTENCE_FAILED");
    if(write.meta.changes===0&&read.results.length===0)return null;
    if(read.results.length!==1)throw new Error("CLASS_OPEN_RECEIPT_INVARIANT");
    const row=read.results[0]!;
    if(write.meta.changes===1&&row.receipt_id!==id)throw new Error("CLASS_OPEN_RECEIPT_MISMATCH");
    return result(row,write.meta.changes===1?"CREATED":"REPLAYED");
  }

  /** M2 checklist path, not exposed by transport yet. The same receipt and
   * review timeline are used. DB triggers compare current config inside the batch. */
  async persistChecklistAdmitted(occurrence:ProjectedOccurrence,staffId:string,openedAt:string,
    request:Readonly<{openingReceiptId:string;snapshot:ChecklistSnapshot;fingerprint:string;
      answers:readonly ChecklistAnswerInput[];photos:readonly Readonly<{itemId:string;record:OpeningPhotoStorageRecord}>[]}>):Promise<ClassOpeningResult|null>{
    const args=this.args(occurrence,staffId,openedAt);
    if(!args)return null;
    const prior=await this.readAdmitted(occurrence,staffId,openedAt);
    if(prior)return prior;
    const {openingReceiptId:id,snapshot}=request;
    if(!isCanonicalId(id)||snapshot.centerId!==occurrence.centerId||snapshot.runningClassId!==occurrence.runningClassId||
      snapshot.localDate!==occurrence.localDate||snapshot.occurrenceKey!==occurrence.occurrenceKey||
      snapshot.runningClassVersion!==occurrence.runningClassVersion)return null;
    // An ID is issued by the command, never chosen by a browser. Refuse any
    // existing orphan with that ID instead of repairing it via an opening write.
    if(await this.db.prepare("SELECT 1 present FROM delivery_class_opening_receipts WHERE receipt_id=?").bind(id).first())return null;
    if(request.photos.length>10||request.photos.some(p=>!Number.isSafeInteger(p.record.byteSize)||p.record.byteSize<=0||p.record.byteSize>2097152)||
      request.photos.reduce((n,p)=>n+p.record.byteSize,0)>10485760)return null;
    const verified:VerifiedChecklistPhoto[]=[];
    for(const p of request.photos){
      const item=snapshot.requirements.find(r=>r.itemId===p.itemId);
      if(item?.mode!=="CHECK_PHOTO")return null;
      const receipt=await verifyPrivateOpeningPhoto(p.record,{centerId:occurrence.centerId,openingReceiptId:id,staffId,
        checklistBinding:{occurrenceKey:occurrence.occurrenceKey,itemId:item.itemId,itemVersion:item.itemVersion}},this.bucket,this.bucketIdentity);
      if(!receipt)return null;
      verified.push({itemId:p.itemId,receipt});
    }
    const submission=validateChecklistSubmission(snapshot,{openingReceiptId:id,staffId,openedAt},
      {fingerprint:request.fingerprint,answers:request.answers},verified);
    const items=submission.answers.map((answer,index)=>({...snapshot.requirements[index]!,
      checked:answer.checked,photoReceiptId:answer.photo?.receiptId??null,privateAssetId:answer.photo?.privateAssetId??null}));
    const records=submission.answers.flatMap(a=>a.photo?[request.photos.find(p=>p.itemId===a.itemId)!.record]:[]);
    const [first,...additional]=records.map(p=>({photo_receipt_id:p.receipt.receiptId,private_asset_id:p.receipt.privateAssetId,
      bucket_identity:p.bucketIdentity,object_key:p.objectKey,mime_type:p.mimeType,byte_size:p.byteSize,
      etag:p.etag,object_version:p.version,sha256:p.checksumSha256}));
    const roundId=createCanonicalId(),requestKey=createCanonicalId();
    const insert=this.db.prepare(
      "INSERT INTO delivery_class_opening_receipts(receipt_id,center_id,running_class_id,local_date,opened_by_staff_id,opened_at,running_class_version) "+
      "SELECT ?,v.center_id,v.id,v.work_date,v.staff_member_id,?,v.version FROM ("+eligible+") v WHERE 1 "+
      "ON CONFLICT(running_class_id,local_date) DO NOTHING").bind(id,openedAt,...args);
    const snapshotInsert=this.db.prepare(
      "INSERT INTO delivery_class_checklist_snapshots(opening_receipt_id,center_id,running_class_id,local_date,running_class_version,assignment_version,items_json) "+
      "SELECT p.receipt_id,p.center_id,p.running_class_id,p.local_date,p.running_class_version,?,? FROM delivery_class_opening_receipts p "+
      "WHERE p.receipt_id=? AND p.center_id=? AND p.running_class_id=? AND p.local_date=? AND p.opened_by_staff_id=? AND p.opened_at=? "+
      "AND NOT EXISTS(SELECT 1 FROM delivery_class_checklist_snapshots s WHERE s.opening_receipt_id=p.receipt_id) "+
      "AND NOT EXISTS(SELECT 1 FROM delivery_opening_evidence_events e WHERE e.class_receipt_id=p.receipt_id)").bind(
      snapshot.assignmentVersion,JSON.stringify(items),id,occurrence.centerId,occurrence.runningClassId,occurrence.localDate,staffId,openedAt);
    const evidence=this.db.prepare(
      "INSERT INTO delivery_opening_evidence_events(event_id,subject_type,opening_receipt_id,class_receipt_id,reception_receipt_id,center_id,version,request_key,kind,round_id,actor_staff_id,occurred_at,"+
      "photo_receipt_id,private_asset_id,bucket_identity,object_key,mime_type,byte_size,etag,object_version,sha256,additional_photos_json,verdict,reason) "+
      "SELECT ?,'CLASS',p.receipt_id,p.receipt_id,NULL,p.center_id,1,?,'SUBMISSION',?,p.opened_by_staff_id,p.opened_at,?,?,?,?,?,?,?,?,?,?,NULL,NULL "+
      "FROM delivery_class_opening_receipts p JOIN delivery_class_checklist_snapshots s ON s.opening_receipt_id=p.receipt_id "+
      "WHERE p.receipt_id=? AND p.center_id=? AND p.running_class_id=? AND p.local_date=? AND p.opened_by_staff_id=? AND p.opened_at=? "+
      "AND NOT EXISTS(SELECT 1 FROM delivery_opening_evidence_events e WHERE e.class_receipt_id=p.receipt_id)").bind(
      roundId,requestKey,roundId,first?.photo_receipt_id??null,first?.private_asset_id??null,first?.bucket_identity??null,
      first?.object_key??null,first?.mime_type??null,first?.byte_size??null,first?.etag??null,first?.object_version??null,
      first?.sha256??null,JSON.stringify(additional),id,occurrence.centerId,occurrence.runningClassId,occurrence.localDate,staffId,openedAt);
    const [write,saved,proof,read]=await this.db.batch<Row>([insert,snapshotInsert,evidence,this.db.prepare(readSql).bind(...args)]);
    if(!write?.success||!saved?.success||!proof?.success||!read?.success||![0,1].includes(write.meta.changes)||
      saved.meta.changes!==write.meta.changes||proof.meta.changes!==write.meta.changes)throw new Error("CLASS_CHECKLIST_OPEN_PERSISTENCE_FAILED");
    if(write.meta.changes===0&&read.results.length===0)return null;
    if(read.results.length!==1)throw new Error("CLASS_OPEN_RECEIPT_INVARIANT");
    const row=read.results[0]!;
    if(write.meta.changes===1&&row.receipt_id!==id)throw new Error("CLASS_OPEN_RECEIPT_MISMATCH");
    return result(row,write.meta.changes===1?"CREATED":"REPLAYED");
  }
}
