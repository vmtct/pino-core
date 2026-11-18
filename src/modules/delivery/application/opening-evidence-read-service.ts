import {isCanonicalId} from "../../../platform/ids/canonical-id";
import {resolvePayrollVerifiedNames} from "../../workforce/application/payroll-verified-name";
import type {EvidenceScope} from "./opening-evidence-event-store";
import {openingReviewAccountRecorded} from "./opening-review-attribution";

type Status="PENDING"|"APPROVED"|"REJECTED";
type Row={
 subject_type:"CLASS"|"RECEPTION";opening_receipt_id:string;center_id:string;work_date:string;subject_label:string;
 opened_at:string;submitter_name:string|null;latest_actor_staff_id:string|null;latest_actor_name:string|null;latest_actor_user_id:string|null;latest_kind:"SUBMISSION"|"REVIEW";
 latest_round_id:string;version:number;review_status:Status;modified_at:string;
};
type HistoryRow={event_id:string;round_id:string;version:number;kind:"SUBMISSION"|"REVIEW";
 actor_staff_id:string|null;actor_user_id:string|null;occurred_at:string;private_asset_id:string|null;additional_photos_json:string;submission_note:string;verdict:"APPROVED"|"REJECTED"|null;reason:string|null};
export type OpeningEvidenceList=Readonly<{centerId:string;offset:number;limit:number;status?:Status;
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
  return {subjectType:r.subject_type,openingReceiptId:r.opening_receipt_id,centerId:r.center_id,workDate:r.work_date,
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
  if(input.status){predicates.push("review_status=?");args.push(input.status);}
  if(input.subjectType){predicates.push("subject_type=?");args.push(input.subjectType);}
  if(input.startDate){predicates.push("work_date>=?");args.push(input.startDate);}
  if(input.endDate){predicates.push("work_date<=?");args.push(input.endDate);}
  if(input.search){predicates.push("(instr(lower(subject_label),lower(?))>0 OR instr(lower(COALESCE(submitter_name,'')),lower(?))>0)");args.push(input.search,input.search);}
  const q=this.base(centerId)+" SELECT * FROM scoped WHERE "+predicates.join(" AND ");
  const [count,rows]=await this.db.batch([
    this.db.prepare("SELECT count(*) total FROM ("+q+")").bind(...args),
    this.db.prepare(q+" ORDER BY opened_at DESC,subject_type,opening_receipt_id LIMIT ? OFFSET ?").bind(...args,limit,offset),
  ]);
  if(!count?.success||!rows?.success)throw new Error("EVIDENCE_READ_FAILED");
  const total=(count.results[0] as {total:number}|undefined)?.total;
  if(typeof total!=="number")throw new Error("EVIDENCE_COUNT_FAILED");
  return {rows:(rows.results as unknown as Row[]).map(r=>this.project(r,reviewerStaffId,founderWithoutStaff)),total};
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
