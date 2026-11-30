// PAP-2029: private, unmounted native Toppi producer; not an RPC or activation authority.
import type {RequestContext} from "../../../app/request-context";
import {createCanonicalId,isCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import type {IngestToppiPlsRewardInput} from "../../pinoria/application/pinoria-pls-ledger-service";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
const scope="pinoria.pls.toppi_person.v1",legacy="pinoria.pls.toppi_practice.v1";
const sha=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),v=>v.toString(16).padStart(2,"0")).join("");
type Receipt={id:string;request_fingerprint:string;result_json:string};
type Result={receiptId:string;eventId:string;personId:string;studentProfileId:string;amount:number;netBalanceAfter:number;earnedAfter:number;sourceReceiptId:string;sourceLearnerRef:string;earnedAt:string;rewardCode:"PLS";auditId:string};
export class NativeToppiPlsCandidate {
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
 async ingest(ctx:RequestContext,input:IngestToppiPlsRewardInput){
  if((ctx.environment!=="staging"&&ctx.environment!=="development")||ctx.actor!==undefined||!isCanonicalId(ctx.requestId))throw Error("PLS_TOPPI_AUTH_DENIED");
  const student=parseCanonicalId<"student_profile">(input.studentProfileId);
  if(input.rewardCode!=="PLS"||!Number.isSafeInteger(input.amount)||input.amount<1||input.amount>1000||![input.sourceReceiptId,input.sourceLearnerRef].every(s=>typeof s==="string"&&s.trim().length>0&&s.length<=120)||!Number.isFinite(Date.parse(input.earnedAt))||new Date(input.earnedAt).toISOString()!==input.earnedAt)throw Error("PLS_TOPPI_INVALID");
  const key=await sha("TOPPI_PLS:"+input.sourceReceiptId),fingerprint=await sha(JSON.stringify({studentProfileId:student,sourceReceiptId:input.sourceReceiptId,sourceLearnerRef:input.sourceLearnerRef,rewardCode:input.rewardCode,amount:input.amount,earnedAt:input.earnedAt}));
  const read=(s:string)=>this.db.prepare("SELECT id,request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?").bind(s,key).first<Receipt>();
  const replay=async(r:Receipt,replayed:boolean)=>{
   if(r.request_fingerprint!==fingerprint)throw Error("PLS_TOPPI_REPLAY_CONFLICT");
   const v=JSON.parse(r.result_json) as Result;
   if(v.receiptId!==r.id||v.studentProfileId!==student||v.sourceReceiptId!==input.sourceReceiptId||v.sourceLearnerRef!==input.sourceLearnerRef||v.earnedAt!==input.earnedAt||v.amount!==input.amount||v.rewardCode!=="PLS"||![v.receiptId,v.eventId,v.personId,v.auditId].every(isCanonicalId)||!Number.isSafeInteger(v.netBalanceAfter)||!Number.isSafeInteger(v.earnedAfter)||v.earnedAfter<v.amount)throw Error("PLS_TOPPI_RECEIPT_CORRUPT");
   const proof=await this.db.prepare(`SELECT COUNT(*) n FROM candidate_person_pls_events e JOIN audit_events a ON a.id=? AND a.action='PINORIA_PERSON_PLS_EARNED' AND a.environment=? AND a.actor_type='system' AND a.actor_id IS NULL AND a.outcome='succeeded' AND a.subject_type='person_pls_event' AND a.subject_id=e.id AND a.occurred_at=e.occurred_at
     WHERE e.id=? AND e.person_id=? AND e.source_kind='TOPPI_PRACTICE' AND e.source_id=? AND e.delta=? AND e.actor_ref='system' AND e.center_id IS NULL AND e.reversal_of IS NULL
     AND json_extract(a.payload_json,'$.receiptId')=? AND json_extract(a.payload_json,'$.sourceReceiptId')=? AND json_extract(a.payload_json,'$.studentProfileId')=?
     AND json_extract(a.payload_json,'$.sourceLearnerRef')=? AND json_extract(a.payload_json,'$.earnedAt')=? AND json_extract(a.payload_json,'$.amount')=?`).bind(v.auditId,ctx.environment,v.eventId,v.personId,v.receiptId,v.amount,v.receiptId,v.sourceReceiptId,student,v.sourceLearnerRef,v.earnedAt,v.amount).first<{n:number}>();
   if(proof?.n!==1)throw Error("PLS_TOPPI_RECEIPT_CORRUPT");
   return {...v,replayed};
  };
  if(await read(legacy))throw Error("PLS_TOPPI_LEGACY_RECEIPT");
  const existing=await read(scope);if(existing)return replay(existing,true);
  const person=await this.db.prepare(`SELECT l.person_id FROM (SELECT person_id FROM person_student_profile_links WHERE student_profile_id=? UNION ALL SELECT person_id FROM person_student_profile_explicit_links WHERE student_profile_id=?) l JOIN persons p ON p.id=l.person_id JOIN student_profile_identity_view s ON s.id=? AND s.person_id=l.person_id AND s.status='ACTIVE' LIMIT 2`).bind(student,student,student).all<{person_id:string}>();
  const linkedPerson=person.results[0]?.person_id;
  if(person.results.length!==1||typeof linkedPerson!=="string"||!isCanonicalId(linkedPerson))throw Error("PLS_TOPPI_PERSON_UNAVAILABLE");
  const personId=parseCanonicalId<"person">(linkedPerson),receiptId=createCanonicalId<"command_receipt">(),eventId=createCanonicalId<"person_pls_event">(),at=this.clock().toISOString();
  const audit=createAuditEvent(ctx,"PINORIA_PERSON_PLS_EARNED","person_pls_event",eventId,{receiptId,studentProfileId:student,sourceReceiptId:input.sourceReceiptId,sourceLearnerRef:input.sourceLearnerRef,amount:input.amount,earnedAt:input.earnedAt},undefined,at);
  const receipt=this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
   SELECT ?,?,?,?,?,json_object('receiptId',?,'eventId',?,'personId',?,'studentProfileId',?,'amount',CAST(? AS INTEGER),'netBalanceAfter',b.balance+CAST(? AS INTEGER),'earnedAfter',CAST(? AS INTEGER)+COALESCE((SELECT SUM(CAST(json_extract(result_json,'$.amount') AS INTEGER)) FROM command_receipts WHERE command_scope='pinoria.pls.toppi_person.v1' AND subject_id=?),0),'sourceReceiptId',?,'sourceLearnerRef',?,'earnedAt',?,'rewardCode','PLS','auditId',?),?
   FROM candidate_person_pls_balances b WHERE b.person_id=? AND EXISTS(SELECT 1 FROM candidate_person_pls_cutover_control WHERE id=1 AND mode='PERSON')
   AND typeof(b.balance)='integer' AND b.balance BETWEEN -9007199254740991 AND 9007199254740991 - CAST(? AS INTEGER)
   AND EXISTS(SELECT 1 FROM student_profile_identity_view WHERE id=? AND person_id=? AND status='ACTIVE')
   AND (SELECT COUNT(*) FROM (SELECT person_id FROM person_student_profile_links WHERE student_profile_id=? UNION ALL SELECT person_id FROM person_student_profile_explicit_links WHERE student_profile_id=?))=1
   AND CAST(? AS INTEGER)+COALESCE((SELECT SUM(CAST(json_extract(result_json,'$.amount') AS INTEGER)) FROM command_receipts WHERE command_scope='pinoria.pls.toppi_person.v1' AND subject_id=?),0) BETWEEN 1 AND 9007199254740991
   AND NOT EXISTS(SELECT 1 FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?)`).bind(receiptId,scope,key,fingerprint,student,receiptId,eventId,personId,student,input.amount,input.amount,input.amount,student,input.sourceReceiptId,input.sourceLearnerRef,input.earnedAt,audit.id,at,personId,input.amount,student,personId,student,student,input.amount,student,legacy,key);
  const append=this.db.prepare(`INSERT INTO candidate_person_pls_events(id,person_id,center_id,actor_ref,source_kind,source_id,delta,reversal_of,occurred_at)
   VALUES(?,(SELECT json_extract(result_json,'$.personId') FROM command_receipts WHERE id=? AND command_scope=? AND idempotency_key_hash=?),NULL,'system','TOPPI_PRACTICE',?, ?,NULL,?)`).bind(eventId,receiptId,scope,key,receiptId,input.amount,at);
  try{await new D1AtomicWriter(this.db).commit([receipt,new AuditRepository(this.db).prepareAppend(audit),append]);}catch(error){const raced=await read(scope);if(raced)return replay(raced,true);throw error;}
  const committed=await read(scope);if(!committed)throw Error("PLS_TOPPI_COMMIT_UNCONFIRMED");
  return replay(committed,false);
 }
}
