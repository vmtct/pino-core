import type {RequestContext} from "../../../app/request-context";
import type {CenterId} from "../../center/domain/center";
import {ReceptionBypassFactReaderCandidate,type ReceptionOccurrenceKey,type ReceptionOccurrenceFacts} from "../../workforce/infrastructure/reception-bypass-fact-reader-candidate";
import {canonicalInstant} from "../domain/occurrence";
import {isCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import {resolvePayrollVerifiedNames} from "../../workforce/application/payroll-verified-name";
import type {EvidenceScope} from "./opening-evidence-event-store";
import {openingReviewAccountRecorded} from "./opening-review-attribution";
import {classOccurrenceLedgerCtes,projectClassOccurrenceRow,type ClassOccurrenceLedgerRow} from "./class-occurrence-evidence-list-reader";
import {canonicalLocalDate} from "../domain/calendar-exclusion";
import {ClassEntryAuditHistoryReader} from "./class-entry-audit-history-reader";
import {ClassChecklistHistoryReader} from "./class-checklist-history-reader";

type Status="PENDING"|"APPROVED"|"REJECTED";
type Row={closed_at?:string|null;closer?:string|null;close_status?:string|null;
 subject_type:"CLASS"|"RECEPTION";opening_receipt_id:string;center_id:string;work_date:string;subject_label:string;
 opened_at:string;submitter_name:string|null;latest_actor_staff_id:string|null;latest_actor_name:string|null;latest_actor_user_id:string|null;latest_kind:"SUBMISSION"|"REVIEW";
 latest_round_id:string;version:number;review_status:Status;modified_at:string;
};
type HistoryRow={event_id:string;round_id:string;version:number;kind:"SUBMISSION"|"REVIEW";
 actor_staff_id:string|null;actor_user_id:string|null;occurred_at:string;private_asset_id:string|null;additional_photos_json:string;submission_note:string;verdict:"APPROVED"|"REJECTED"|null;reason:string|null};
export type OpeningEvidenceList=Readonly<{phase?:'BOTH'|'OPENING'|'CLOSING';unclosed?:'UNCLOSED'|'OVERDUE';centerId:string;offset:number;limit:number;status?:Status;
 subjectType?:"CLASS"|"RECEPTION";search?:string;startDate?:string;endDate?:string}>;
/** Only an already authorized BO Center can enter this projection. Runtime
 * permission checks belong at transport, never in client labels.
 */
export class OpeningEvidenceReadService{
 constructor(private readonly db:D1Database){}
 private base(centerId:string){
  if(!isCanonicalId(centerId))throw new TypeError("INVALID_CENTER");
  return `
   WITH subjects AS (
    SELECT 'CLASS' subject_type,o.receipt_id opening_receipt_id,o.center_id,o.local_date work_date,
      rc.operational_name subject_label,o.opened_at
    FROM delivery_class_opening_receipts o JOIN running_classes rc ON rc.id=o.running_class_id
    WHERE o.center_id=? AND rc.center_id=o.center_id
    UNION ALL
    SELECT 'RECEPTION',r.receipt_id,r.center_id,r.work_date,t.display_label,r.opened_at
    FROM workforce_reception_ready_receipts r JOIN workforce_shift_templates t ON t.id=r.shift_template_id
    WHERE r.center_id=?
   ), verified_names AS (
     SELECT w.id staff_id,trim(w.display_label) legal_name
     FROM workforce_staff_members w JOIN access_users u ON u.staff_member_id=w.id AND u.status='active'
     JOIN workforce_staff_registration_requests r ON r.approved_staff_member_id=w.id AND r.approved_access_user_id=u.id
     WHERE w.status='active' AND r.status='APPROVED' AND r.reviewed_at IS NOT NULL AND r.reviewed_by_user_id IS NOT NULL
       AND r.government_id_last4 IS NOT NULL AND length(trim(w.display_label)) BETWEEN 1 AND 160
       AND (SELECT count(*) FROM access_users a WHERE a.staff_member_id=w.id AND a.status='active')=1
       AND EXISTS(SELECT 1 FROM workforce_staff_registration_documents d WHERE d.registration_request_id=r.id AND d.document_kind='government_id' AND d.side='front')
       AND EXISTS(SELECT 1 FROM workforce_staff_registration_documents d WHERE d.registration_request_id=r.id AND d.document_kind='government_id' AND d.side='back')
     GROUP BY w.id,w.display_label
     HAVING count(DISTINCT trim(r.display_label))=1 AND min(trim(r.display_label))=trim(w.display_label)
   ), scoped AS (
    SELECT s.*,first_name.legal_name submitter_name,latest.actor_staff_id latest_actor_staff_id,latest.actor_user_id latest_actor_user_id,latest.kind latest_kind,
      latest_name.legal_name latest_actor_name,latest.round_id latest_round_id,latest.version,
      CASE WHEN latest.kind='SUBMISSION' THEN 'PENDING' ELSE latest.verdict END review_status,
      latest.occurred_at modified_at
    FROM subjects s JOIN delivery_opening_evidence_timeline first
      ON first.subject_type=s.subject_type AND first.opening_receipt_id=s.opening_receipt_id AND first.center_id=s.center_id
      AND first.version=1 AND first.kind='SUBMISSION'
    JOIN delivery_opening_evidence_timeline latest
      ON latest.subject_type=s.subject_type AND latest.opening_receipt_id=s.opening_receipt_id AND latest.center_id=s.center_id
      AND latest.version=(SELECT MAX(e.version) FROM delivery_opening_evidence_timeline e
        WHERE e.subject_type=s.subject_type AND e.opening_receipt_id=s.opening_receipt_id AND e.center_id=s.center_id)
    LEFT JOIN verified_names first_name ON first_name.staff_id=first.actor_staff_id
    LEFT JOIN verified_names latest_name ON latest_name.staff_id=latest.actor_staff_id
   )
  `;
 }
 private project(r:Row,reviewerStaffId:string|null,founderWithoutStaff=false){
  return {...(r.close_status?{closing:{status:r.close_status,closedAt:r.closed_at??null,closedBy:r.closer??null}}:{}),subjectType:r.subject_type,openingReceiptId:r.opening_receipt_id,centerId:r.center_id,workDate:r.work_date,
    subjectLabel:r.subject_label,openedAt:r.opened_at,submittedByLegalFullName:r.submitter_name,status:r.review_status,
    latestRoundId:r.latest_round_id,version:r.version,lastModifiedAt:r.version===1?r.opened_at:r.modified_at,
    lastModifiedByLegalFullName:r.version===1?null:r.latest_actor_name,
    ...(r.version>1&&openingReviewAccountRecorded({kind:r.latest_kind,actor_staff_id:r.latest_actor_staff_id,actor_user_id:r.latest_actor_user_id}).reviewAccountRecorded?{lastModifiedReviewAccountRecorded:true as const}:{}),
    canReview:Boolean((reviewerStaffId||founderWithoutStaff)&&r.review_status==="PENDING"&&reviewerStaffId!==r.latest_actor_staff_id)};
 }
 async list(input:OpeningEvidenceList,reviewerStaffId:string|null,founderWithoutStaff=false){
  const {centerId,offset,limit}=input;
  if(!Number.isSafeInteger(offset)||offset<0||offset>100000||!Number.isSafeInteger(limit)||limit<1||limit>50||
    (input.status&&!["PENDING","APPROVED","REJECTED"].includes(input.status))||
    (input.subjectType&&!["CLASS","RECEPTION"].includes(input.subjectType))||(input.search?.length??0)>120)
    throw new TypeError("INVALID_EVIDENCE_PAGE");
  const predicates=["1=1"],args:(string|number)[]=[centerId,centerId];
      let source="scoped";
    if(input.phase){
      const zone=await this.db.prepare("SELECT time_zone FROM centers WHERE id=? AND status='active'").bind(centerId).first<{time_zone:string}>();
      if(!zone?.time_zone)throw Error("CLOSING_CENTER_REQUIRED");
      const parts=new Intl.DateTimeFormat("en-CA",{timeZone:zone.time_zone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(new Date());
      const part=(k:string)=>parts.find(p=>p.type===k)?.value;
      const now=part("year")+"-"+part("month")+"-"+part("day")+"T"+part("hour")+":"+part("minute")+":"+part("second");
      source=`(SELECT s.*,initial.occurred_at closed_at,n.legal_name closer,
       CASE WHEN s.subject_type!='CLASS' THEN NULL WHEN last.kind IS NULL THEN
         CASE WHEN s.work_date||'T'||rc.window_ends_local<? THEN 'OVERDUE' ELSE 'UNCLOSED' END
        WHEN last.kind IN ('CLOSED','RESUBMITTED') THEN 'PENDING' ELSE last.kind END close_status
       FROM scoped s LEFT JOIN delivery_class_opening_receipts o ON s.subject_type='CLASS' AND o.receipt_id=s.opening_receipt_id AND o.center_id=s.center_id
       LEFT JOIN running_classes rc ON rc.id=o.running_class_id AND rc.center_id=s.center_id
       LEFT JOIN delivery_class_closing_events initial ON initial.opening_receipt_id=o.receipt_id AND initial.center_id=s.center_id AND initial.version=1
       LEFT JOIN verified_names n ON n.staff_id=initial.actor_staff_id
       LEFT JOIN delivery_class_closing_events last ON last.opening_receipt_id=o.receipt_id AND last.center_id=s.center_id AND last.version=(SELECT MAX(version) FROM delivery_class_closing_events WHERE opening_receipt_id=o.receipt_id))`;
      args.push(now);
      if(input.phase==="CLOSING")predicates.push("subject_type='CLASS'");
      if(input.unclosed)predicates.push(input.unclosed==="OVERDUE"?"close_status='OVERDUE'":"close_status IN ('UNCLOSED','OVERDUE')");
    }
    if(input.status){
      if(input.phase==="BOTH"){predicates.push("(review_status=? OR close_status=?)");args.push(input.status,input.status)}
      else{predicates.push(input.phase==="CLOSING"?"close_status=?":"review_status=?");args.push(input.status)}
    }
  if(input.subjectType){predicates.push("subject_type=?");args.push(input.subjectType);}
  if(input.startDate){predicates.push("work_date>=?");args.push(input.startDate);}
  if(input.endDate){predicates.push("work_date<=?");args.push(input.endDate);}
  if(input.search){predicates.push("(instr(lower(subject_label),lower(?))>0 OR instr(lower(COALESCE(submitter_name,'')),lower(?))>0)");args.push(input.search,input.search);}
  const q=this.base(centerId)+" SELECT * FROM "+source+" WHERE "+predicates.join(" AND ");
  const [count,rows]=await this.db.batch([
    this.db.prepare("SELECT count(*) total FROM ("+q+")").bind(...args),
    this.db.prepare(q+" ORDER BY opened_at DESC,subject_type,opening_receipt_id LIMIT ? OFFSET ?").bind(...args,limit,offset),
  ]);
  if(!count?.success||!rows?.success)throw new Error("EVIDENCE_READ_FAILED");
  const total=(count.results[0] as {total:number}|undefined)?.total;
  if(typeof total!=="number")throw new Error("EVIDENCE_COUNT_FAILED");
  return {rows:(rows.results as unknown as Row[]).map(r=>this.project(r,reviewerStaffId,founderWithoutStaff)),total};
 }
 /** Independent candidate for the unified occurrence ledger; existing receipt-only
  * list/detail remain unchanged until the consuming BO contract is admitted.
  * A null review is not PENDING and never grants review or photo access. */
 async listOccurrenceLedger(input:OpeningEvidenceList,reviewerStaffId:string|null,founderWithoutStaff=false){
  return this.projectOccurrenceLedger(input,reviewerStaffId,founderWithoutStaff);
 }
 /** Unmounted authenticated candidate. Every Reception fact contributing to
  * the count is verified, including facts outside the requested result page. */
 async listVerifiedOccurrenceLedger(context:RequestContext,input:OpeningEvidenceList,authorizeCenterRead:(context:RequestContext,centerId:CenterId)=>Promise<void>,reviewerStaffId:string|null,founderWithoutStaff=false){
  const filter=Object.freeze({...input}),centerId=parseCanonicalId<"center">(filter.centerId);
  this.validateOccurrencePage(filter);
  const reader=new ReceptionBypassFactReaderCandidate(this.db,authorizeCenterRead);
  const readFacts=()=>filter.subjectType==="CLASS"?reader.listMany(context,centerId,[]):reader.listRange(context,centerId,filter.startDate,filter.endDate);
  const facts=await readFacts();
  const page=await this.projectOccurrenceLedger(filter,reviewerStaffId,founderWithoutStaff,facts);
  const fresh=await readFacts();
  if(JSON.stringify(fresh)!==JSON.stringify(facts))throw Error("OCCURRENCE_LEDGER_CONFLICT");
  await authorizeCenterRead(context,centerId);
  return page;
 }
 private validateOccurrencePage(input:OpeningEvidenceList){
  const {offset,limit}=input;
  if(!Number.isSafeInteger(offset)||offset<0||offset>100000||!Number.isSafeInteger(limit)||limit<1||limit>50||
    (input.status&&!["PENDING","APPROVED","REJECTED"].includes(input.status))||
    (input.subjectType&&!["CLASS","RECEPTION"].includes(input.subjectType))||(input.search?.length??0)>120)
    throw new TypeError("INVALID_EVIDENCE_PAGE");
  if(input.startDate)canonicalLocalDate(input.startDate);
  if(input.endDate)canonicalLocalDate(input.endDate);
  if(input.startDate&&input.endDate&&input.startDate>input.endDate)throw new TypeError("INVALID_EVIDENCE_DATE_RANGE");
 }
 private async projectOccurrenceLedger(input:OpeningEvidenceList,reviewerStaffId:string|null,founderWithoutStaff:boolean,verifiedFacts?:readonly ReceptionOccurrenceFacts[]){
  this.validateOccurrencePage(input);
  const {centerId,offset,limit}=input;
  const summaries=verifiedFacts?.map(g=>{
   const last=g.facts.at(-1)?.receipt;
   if(!last||g.key.centerId!==centerId)throw Error("RECEPTION_FACT_UNVERIFIED");
   return {workDate:g.key.workDate,shiftTemplateId:g.key.shiftTemplateId,count:g.facts.length,eventId:last.eventId,actorId:last.actorId,staffId:last.staffId,occurredAt:last.occurredAt};
  });
  const args:(string|number)[]=[centerId,centerId,centerId,centerId,centerId];
  if(summaries)args.push(JSON.stringify(summaries),centerId,centerId,centerId,centerId);else args.push(centerId);
  const predicates=["1=1"];
  if(input.status){predicates.push("review_status=?");args.push(input.status);}
  if(input.subjectType){predicates.push("subject_type=?");args.push(input.subjectType);}
  if(input.startDate){predicates.push("work_date>=?");args.push(input.startDate);}
  if(input.endDate){predicates.push("work_date<=?");args.push(input.endDate);}
  if(input.search){predicates.push("(instr(lower(subject_label),lower(?))>0 OR instr(lower(COALESCE(submitter_name,'')),lower(?))>0)");args.push(input.search,input.search);}
  const reviewFields="s.submitter_name,s.latest_actor_staff_id,s.latest_actor_name,s.latest_actor_user_id,s.latest_kind,s.latest_round_id,s.version,s.review_status,s.modified_at";
  const receptionCtes=summaries?
   ", reception_facts AS (SELECT json_extract(value,'$.workDate') work_date,json_extract(value,'$.shiftTemplateId') shift_template_id,json_extract(value,'$.count') bypass_count,json_extract(value,'$.eventId') latest_event_id,json_extract(value,'$.actorId') latest_actor_id,json_extract(value,'$.staffId') latest_staff_id,json_extract(value,'$.occurredAt') latest_at FROM json_each(?)), "+
   "reception_keys AS (SELECT work_date,shift_template_id FROM reception_facts UNION SELECT work_date,shift_template_id FROM workforce_reception_ready_receipts WHERE center_id=?), "+
   "reception_ledger AS (SELECT k.work_date,k.shift_template_id,t.display_label label,r.receipt_id,r.opened_at,COALESCE(f.bypass_count,0) bypass_count,f.latest_event_id,f.latest_actor_id,f.latest_staff_id,f.latest_at,COALESCE(r.opened_at,f.latest_at) sort_at FROM reception_keys k LEFT JOIN workforce_shift_templates t ON t.id=k.shift_template_id LEFT JOIN workforce_reception_ready_receipts r ON r.center_id=? AND r.work_date=k.work_date AND r.shift_template_id=k.shift_template_id LEFT JOIN reception_facts f ON f.work_date=k.work_date AND f.shift_template_id=k.shift_template_id)":"";
  const receptionSelect=summaries?
   "SELECT 'RECEPTION' subject_type,r.receipt_id opening_receipt_id,? center_id,r.work_date,r.label subject_label,r.opened_at,"+reviewFields+
   ",NULL,NULL,NULL,NULL,r.bypass_count,r.latest_event_id,r.latest_actor_id,r.latest_staff_id,r.latest_at,r.sort_at,r.shift_template_id FROM reception_ledger r LEFT JOIN scoped s ON s.subject_type='RECEPTION' AND s.opening_receipt_id=r.receipt_id":
   "SELECT s.subject_type,s.opening_receipt_id,s.center_id,s.work_date,s.subject_label,s.opened_at,"+reviewFields+
   ",NULL,NULL,NULL,NULL,0,NULL,NULL,NULL,NULL,s.opened_at,r.shift_template_id FROM scoped s JOIN workforce_reception_ready_receipts r ON r.receipt_id=s.opening_receipt_id AND r.center_id=s.center_id WHERE s.subject_type='RECEPTION'";
  const q=this.base(centerId)+", "+classOccurrenceLedgerCtes+receptionCtes+", unified AS ("+
   "SELECT 'CLASS' subject_type,l.receipt_id opening_receipt_id,? center_id,l.work_date,l.label subject_label,l.opened_at,"+reviewFields+
   ",l.class_id,l.label,l.receipt_id,l.opened_by_staff_id,l.bypass_count,l.latest_event_id,l.latest_actor_id,l.latest_staff_id,l.latest_at,l.sort_at,NULL shift_template_id FROM ledger l LEFT JOIN scoped s ON s.subject_type='CLASS' AND s.opening_receipt_id=l.receipt_id UNION ALL "+receptionSelect+") SELECT * FROM unified WHERE "+predicates.join(" AND ");
  const [count,rows]=await this.db.batch([this.db.prepare("SELECT count(*) total FROM ("+q+")").bind(...args),
   this.db.prepare(q+" ORDER BY sort_at DESC,subject_type,COALESCE(class_id,shift_template_id),work_date LIMIT ? OFFSET ?").bind(...args,limit,offset)]);
  if(!count?.success||!rows?.success)throw new Error("EVIDENCE_READ_FAILED");
  const total=(count.results[0] as {total:number}|undefined)?.total;
  if(typeof total!=="number"||!Number.isSafeInteger(total)||total<0||rows.results.length!==Math.min(limit,Math.max(0,total-offset)))throw new Error("EVIDENCE_COUNT_FAILED");
  const seen=new Set<string>();
  type UnifiedRow=Omit<Row,"opening_receipt_id"|"opened_at"|"latest_kind"|"latest_round_id"|"version"|"review_status"|"modified_at">&
   Omit<ClassOccurrenceLedgerRow,"class_id"|"label">&{class_id:string|null;label:string|null;shift_template_id:string|null;opening_receipt_id:string|null;latest_kind:Row["latest_kind"]|null;latest_round_id:string|null;version:number|null;review_status:Status|null;modified_at:string|null};
  return {total,rows:(rows.results as unknown as UnifiedRow[]).map(r=>{
   if(r.center_id!==centerId)throw new Error("EVIDENCE_SCOPE_CONFLICT");
   let review:null|ReturnType<OpeningEvidenceReadService["project"]>=null;
   if(r.latest_round_id!==null){
    if(!r.opening_receipt_id||!r.opened_at||!r.latest_kind||r.version===null||!r.review_status||!r.modified_at||!isCanonicalId(r.opening_receipt_id)||!isCanonicalId(r.latest_round_id)||!Number.isSafeInteger(r.version)||r.version<1)throw Error("EVIDENCE_HISTORY_CONFLICT");
    review=this.project({...r,opening_receipt_id:r.opening_receipt_id,opened_at:r.opened_at,latest_kind:r.latest_kind,latest_round_id:r.latest_round_id,version:r.version,review_status:r.review_status,modified_at:r.modified_at},reviewerStaffId,founderWithoutStaff);
   }
   if(r.subject_type==="RECEPTION"){
    if(!r.shift_template_id||!isCanonicalId(r.shift_template_id)||typeof r.subject_label!=="string"||!r.subject_label.trim()||!Number.isSafeInteger(r.bypass_count)||r.bypass_count<0)throw Error("RECEPTION_OCCURRENCE_LEDGER_CONFLICT");
    canonicalLocalDate(r.work_date);canonicalInstant(r.sort_at);
    const occurrenceKey=centerId+":"+r.work_date+":"+r.shift_template_id;
    if(seen.has(occurrenceKey))throw Error("RECEPTION_OCCURRENCE_LEDGER_CONFLICT");seen.add(occurrenceKey);
    if(r.opening_receipt_id){if(!isCanonicalId(r.opening_receipt_id)||!r.opened_at||!review)throw Error("EVIDENCE_HISTORY_CONFLICT");canonicalInstant(r.opened_at);}
    else if(r.opened_at!==null||review||r.bypass_count===0)throw Error("RECEPTION_OCCURRENCE_LEDGER_CONFLICT");
    if(r.bypass_count){
     if(!r.latest_event_id||!r.latest_actor_id||!r.latest_staff_id||!r.latest_at||![r.latest_event_id,r.latest_actor_id,r.latest_staff_id].every(isCanonicalId)||r.opened_at&&r.latest_at>r.opened_at)throw Error("RECEPTION_OCCURRENCE_LEDGER_CONFLICT");
     canonicalInstant(r.latest_at);
    }else if(r.latest_event_id!==null||r.latest_actor_id!==null||r.latest_staff_id!==null||r.latest_at!==null)throw Error("RECEPTION_OCCURRENCE_LEDGER_CONFLICT");
    return {subjectType:"RECEPTION" as const,centerId,workDate:r.work_date,shiftTemplateId:r.shift_template_id,occurrenceKey,subjectLabel:r.subject_label,readyState:r.opening_receipt_id?"READY" as const:"NOT_READY" as const,openingReceiptId:r.opening_receipt_id,openedAt:r.opened_at,review,bypassCount:r.bypass_count,latestBypass:r.bypass_count?{eventId:r.latest_event_id,actorUserId:r.latest_actor_id,staffId:r.latest_staff_id,occurredAt:r.latest_at}:null};
   }
   if(r.subject_type!=="CLASS"||!r.class_id||!r.label)throw new Error("EVIDENCE_SCOPE_CONFLICT");
   const occurrence=projectClassOccurrenceRow(centerId,{...r,class_id:r.class_id,label:r.label},seen);
   if(review&&(!occurrence.openingReceiptId||review.openingReceiptId!==occurrence.openingReceiptId))throw new Error("EVIDENCE_HISTORY_CONFLICT");
   return {...occurrence,workDate:occurrence.localDate,review};
  })};
 }
 /** Candidate occurrence detail; caller already has actual Center evidence-view
  * admission. Preserve audit history independently of review and never infer OPEN. */
 async detailClassOccurrence(scope:Readonly<{centerId:string;runningClassId:string;localDate:string}>,reviewerStaffId:string|null,founderWithoutStaff=false,auditLimit=50,auditOffset=0){
  const auditReader=new ClassEntryAuditHistoryReader(this.db);
  const audit=await auditReader.readAdmitted(scope,auditLimit,auditOffset);
  if(!audit)return null;
  const openingReceiptId=audit.openingReceiptId;
  if(!openingReceiptId)return {audit,evidence:null,checklist:null};
  const evidence=await this.detail({subjectType:"CLASS",openingReceiptId,centerId:scope.centerId},reviewerStaffId,founderWithoutStaff);
  const conflict=()=>new Error("OCCURRENCE_DETAIL_CONFLICT");
  if(evidence&&(evidence.row.subjectType!=="CLASS"||evidence.row.centerId!==scope.centerId||evidence.row.openingReceiptId!==openingReceiptId||evidence.row.workDate!==scope.localDate||evidence.row.openedAt!==audit.openedAt))throw conflict();
  const checklist=evidence?await new ClassChecklistHistoryReader(this.db).readAdmitted(scope.centerId,openingReceiptId):null;
  if(evidence&&!checklist)throw conflict();
  if(checklist?.kind==="CHECKLIST"){
   const original=checklist.original;
   if(!evidence||checklist.version!==evidence.row.version||checklist.history.at(-1)?.roundId!==evidence.row.latestRoundId||original.openingReceiptId!==openingReceiptId||original.centerId!==scope.centerId||original.runningClassId!==scope.runningClassId||original.localDate!==scope.localDate||original.openedAt!==audit.openedAt)throw conflict();
  }
  if(checklist?.kind==="LEGACY"&&(checklist.openingReceiptId!==openingReceiptId||checklist.roundId!==evidence?.history[0]?.roundId))throw conflict();
  // Cross-read fence for monotone, immutable histories: fail closed on observed
  // append/opening drift rather than combining incompatible snapshots.
  const head=await this.db.prepare("SELECT version,round_id FROM delivery_opening_evidence_timeline WHERE subject_type='CLASS' AND opening_receipt_id=? AND center_id=? ORDER BY version DESC LIMIT 1").bind(openingReceiptId,scope.centerId).first<{version:number;round_id:string}>();
  if(evidence?(!head||head.version!==evidence.row.version||head.round_id!==evidence.row.latestRoundId):head!==null)throw conflict();
  const fresh=await auditReader.readAdmitted(scope,auditLimit,auditOffset);
  if(!fresh||JSON.stringify(fresh)!==JSON.stringify(audit))throw conflict();
  return {audit,evidence,checklist:checklist?.kind==="CHECKLIST"?checklist:null};
 }
 /** Unmounted Reception occurrence detail. The caller supplies real BO Center
  * read admission and derives reviewer authority independently of audit facts. */
 async detailReceptionOccurrence(context:RequestContext,scope:ReceptionOccurrenceKey,authorizeCenterRead:(context:RequestContext,centerId:CenterId)=>Promise<void>,reviewerStaffId:string|null,founderWithoutStaff=false){
  const key=Object.freeze({...scope}),reader=new ReceptionBypassFactReaderCandidate(this.db,authorizeCenterRead);
  const conflict=()=>new Error("RECEPTION_OCCURRENCE_DETAIL_CONFLICT");
  type ReadyRow={receipt_id:string;center_id:string;work_date:string;shift_template_id:string;opened_at:string};
  const readReady=async()=>{
   const result=await this.db.prepare("SELECT receipt_id,center_id,work_date,shift_template_id,opened_at FROM workforce_reception_ready_receipts WHERE center_id=? AND work_date=? AND shift_template_id=? LIMIT 2").bind(key.centerId,key.workDate,key.shiftTemplateId).all<ReadyRow>();
   if(!result.success||result.results.length>1)throw conflict();
   const row=result.results[0]??null;
   if(row){if(!isCanonicalId(row.receipt_id)||row.center_id!==key.centerId||row.work_date!==key.workDate||row.shift_template_id!==key.shiftTemplateId)throw conflict();canonicalInstant(row.opened_at);}
   return row;
  };
  const facts=await reader.list(context,key),ready=await readReady();
  if(ready&&facts.some(f=>f.receipt.occurredAt>ready.opened_at))throw conflict();
  const evidence=ready?await this.detail({subjectType:"RECEPTION",openingReceiptId:ready.receipt_id,centerId:key.centerId},reviewerStaffId,founderWithoutStaff):null;
  if(ready&&(!evidence||evidence.row.subjectType!=="RECEPTION"||evidence.row.openingReceiptId!==ready.receipt_id||evidence.row.centerId!==key.centerId||evidence.row.workDate!==key.workDate||evidence.row.openedAt!==ready.opened_at))throw conflict();
  const freshFacts=await reader.list(context,key),freshReady=await readReady();
  if(JSON.stringify(freshFacts)!==JSON.stringify(facts)||JSON.stringify(freshReady)!==JSON.stringify(ready))throw conflict();
  if(ready&&evidence){
   const head=await this.db.prepare("SELECT version,round_id FROM delivery_opening_evidence_timeline WHERE subject_type='RECEPTION' AND opening_receipt_id=? AND center_id=? ORDER BY version DESC LIMIT 1").bind(ready.receipt_id,key.centerId).first<{version:number;round_id:string}>();
   if(!head||head.version!==evidence.row.version||head.round_id!==evidence.row.latestRoundId)throw conflict();
  }
  await authorizeCenterRead(context,key.centerId);
  if(!ready&&!facts.length)return null;
  return {subjectType:"RECEPTION" as const,...key,occurrenceKey:key.centerId+":"+key.workDate+":"+key.shiftTemplateId,
   readyState:ready?"READY" as const:"NOT_READY" as const,openingReceiptId:ready?.receipt_id??null,openedAt:ready?.opened_at??null,
   bypassCount:facts.length,facts,evidence,checklist:null,canReviewWithoutSubmission:false as const};
 }
 async detail(scope:EvidenceScope,reviewerStaffId:string|null,founderWithoutStaff=false){
  if(!isCanonicalId(scope.openingReceiptId))throw new TypeError("INVALID_EVIDENCE_SUBJECT");
  const args=[scope.centerId,scope.centerId,scope.subjectType,scope.openingReceiptId];
  const [head,events]=await this.db.batch([
    this.db.prepare(this.base(scope.centerId)+" SELECT * FROM scoped WHERE subject_type=? AND opening_receipt_id=?").bind(...args),
    this.db.prepare("SELECT event_id,round_id,version,kind,actor_staff_id,actor_user_id,occurred_at,private_asset_id,additional_photos_json,submission_note,verdict,reason FROM delivery_opening_evidence_timeline WHERE subject_type=? AND opening_receipt_id=? AND center_id=? ORDER BY version").bind(scope.subjectType,scope.openingReceiptId,scope.centerId),
  ]);
  if(!head?.success||!events?.success)throw new Error("EVIDENCE_READ_FAILED");
  if(head.results.length===0)return null;
  const r=head.results[0] as Row,history=events.results as unknown as HistoryRow[];
  if(head.results.length!==1||history.length!==r.version||history.at(-1)?.round_id!==r.latest_round_id)
    throw new Error("EVIDENCE_HISTORY_CONFLICT");
  const names=await resolvePayrollVerifiedNames(this.db,[...new Set(history.flatMap(e=>e.actor_staff_id?[e.actor_staff_id]:[]))],[]);
  return {row:this.project(r,reviewerStaffId,founderWithoutStaff),history:history.map(e=>({
    eventId:e.event_id,roundId:e.round_id,version:e.version,kind:e.kind,actorLegalFullName:e.actor_staff_id?names.staff.get(e.actor_staff_id)??null:null,...openingReviewAccountRecorded(e),
    occurredAt:e.occurred_at,privateAssetId:e.private_asset_id,privateAssetIds:e.private_asset_id?[e.private_asset_id,...(JSON.parse(e.additional_photos_json) as {private_asset_id:string}[]).map(a=>a.private_asset_id)]:[],note:e.submission_note,verdict:e.verdict,reason:e.reason,
  }))};
 }
}
