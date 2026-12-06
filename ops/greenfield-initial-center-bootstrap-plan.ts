// PAP-1017. Prepared atomic Center bootstrap batch for the future protected
// greenfield operator. This module has no CLI, route, provider transport or
// credential. Supplied observations are consistency checks, NOT authentication
// or authorization. The protected caller must independently establish them,
// hold the exclusive release lane and recheck the actual D1 binding before use.
import {createInitialCenterCandidate,matchesInitialCenterMeaning} from "../src/modules/center/application/bootstrap";
import {D1CenterRepository} from "../src/modules/center/infrastructure/d1/center-repository";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createAuditEvent} from "../src/platform/audit/audit-factory";
import {AuditRepository} from "../src/platform/audit/audit-repository";

export const GREENFIELD_CENTER_SCOPE="platform.greenfield.center.bootstrap.v1";
export const GREENFIELD_CENTER_AUDIT="PLT_GREENFIELD_INITIAL_CENTER_BOOTSTRAPPED";
const candidateDb="b7c0f18c-afc2-4f2c-beed-949838d9bbfd";
const oldDb="2f26900d-ffa0-40aa-9d4e-01b72eb4bd71";
const sha=/^[a-f0-9]{40}$/;
const hash=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const decimal=/^[1-9][0-9]{0,15}$/;
function need(value:unknown,reason:string):asserts value {if(!value)throw Error(reason);}
export interface GreenfieldCenterPlan {
 readonly mode:"FULL_GREENFIELD";
 readonly sourceSha:string;
 readonly manifestHash:string;
 readonly authorizationHash:string;
 readonly issueNumber:number;
 readonly runId:string;
 readonly runAttempt:1;
 readonly candidateDb:string;
 readonly oldDb:string;
 readonly candidateVersion:string;
 readonly candidateDeployment:string;
 readonly oldVersion:string;
 readonly oldDeployment:string;
 readonly windowId:string;
 readonly reopenAuthorizationHash:string;
 readonly reopenReceiptHash:string;
}
export interface GreenfieldCenterObservation {
 readonly currentMain:string;
 readonly manifestHash:string;
 readonly phase:"REOPENED";
 readonly activeDb:string;
 readonly boundDb:string;
 readonly activeVersion:string;
 readonly activeDeployment:string;
 readonly traffic:number;
 readonly reopenReceiptHash:string;
 readonly observedAt:string;
}
// Clean Cutover prepares the Center while the fresh database is still detached
// from serving Workers. The same canonical batch and receipt are reused.
// Only a protected caller may establish the exact manifest, Founder authority,
// exclusive window and isolation evidence; these value checks do not grant it.
export interface CleanCutoverCenterPlan {
 readonly mode:"GREENFIELD_CLEAN_CUTOVER";
 readonly sourceSha:string;
 readonly manifestHash:string;
 readonly authorizationHash:string;
 readonly issueNumber:number;
 readonly runId:string;
 readonly runAttempt:1;
 readonly candidateDb:string;
 readonly oldDb:string;
 readonly oldVersion:string;
 readonly oldDeployment:string;
 readonly windowId:string;
 readonly isolationReceiptHash:string;
}
export interface CleanCutoverCenterObservation {
 readonly currentMain:string;
 readonly manifestHash:string;
 readonly phase:"ISOLATED_CANDIDATE_BOOTSTRAP";
 readonly activeDb:string;
 readonly boundDb:string;
 readonly activeVersion:string;
 readonly activeDeployment:string;
 readonly traffic:number;
 readonly candidateTraffic:0;
 readonly candidateServingBindings:0;
 readonly isolationReceiptHash:string;
 readonly observedAt:string;
}
export function pinCleanCutoverCenterPlan(p:CleanCutoverCenterPlan){
 need(p.mode==="GREENFIELD_CLEAN_CUTOVER"&&p.candidateDb===candidateDb&&p.oldDb===oldDb,"CENTER_TARGET_DRIFT");
 need(typeof p.sourceSha==="string"&&sha.test(p.sourceSha)&&[p.manifestHash,p.authorizationHash,p.isolationReceiptHash].every(x=>typeof x==="string"&&hash.test(x))&&p.authorizationHash!==p.isolationReceiptHash,"CENTER_AUTHORITY_SHAPE");
 need(Number.isSafeInteger(p.issueNumber)&&p.issueNumber>0&&typeof p.runId==="string"&&decimal.test(p.runId)&&Number.isSafeInteger(Number(p.runId))&&p.runAttempt===1,"CENTER_RUN_IDENTITY");
 need([p.oldVersion,p.oldDeployment,p.windowId].every(x=>typeof x==="string"&&uuid.test(x))&&new Set([p.oldVersion,p.oldDeployment,p.windowId]).size===3,"CENTER_DEPLOYMENT_IDENTITY");
 return {mode:p.mode,sourceSha:p.sourceSha,manifestHash:p.manifestHash,authorizationHash:p.authorizationHash,issueNumber:p.issueNumber,runId:p.runId,runAttempt:p.runAttempt,candidateDb:p.candidateDb,oldDb:p.oldDb,oldVersion:p.oldVersion,oldDeployment:p.oldDeployment,windowId:p.windowId,isolationReceiptHash:p.isolationReceiptHash};
}
function validateClean(p:CleanCutoverCenterPlan,o:CleanCutoverCenterObservation,now:Date){
 const identity=pinCleanCutoverCenterPlan(p);
 const at=Date.parse(o.observedAt),n=now.getTime();
 need(Number.isFinite(at)&&Number.isFinite(n)&&new Date(at).toISOString()===o.observedAt&&at<=n&&n-at<=60000,"CENTER_OBSERVATION_STALE");
 need(o.currentMain===p.sourceSha&&o.manifestHash===p.manifestHash&&o.phase==="ISOLATED_CANDIDATE_BOOTSTRAP"&&o.activeDb===oldDb&&o.boundDb===candidateDb&&o.activeVersion===p.oldVersion&&o.activeDeployment===p.oldDeployment&&o.traffic===100&&o.candidateTraffic===0&&o.candidateServingBindings===0&&o.isolationReceiptHash===p.isolationReceiptHash,"CENTER_CLEAN_ISOLATION_DRIFT");
 return identity;
}
const digest=async(v:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v))),b=>b.toString(16).padStart(2,"0")).join("");
function validate(p:GreenfieldCenterPlan,o:GreenfieldCenterObservation,now:Date) {
 need(p.mode==="FULL_GREENFIELD"&&p.candidateDb===candidateDb&&p.oldDb===oldDb,"CENTER_TARGET_DRIFT");
 need(sha.test(p.sourceSha)&&[p.manifestHash,p.authorizationHash,p.reopenAuthorizationHash,p.reopenReceiptHash].every(x=>hash.test(x))&&p.authorizationHash!==p.reopenAuthorizationHash,"CENTER_AUTHORITY_SHAPE");
 need(Number.isSafeInteger(p.issueNumber)&&p.issueNumber>0&&decimal.test(p.runId)&&Number.isSafeInteger(Number(p.runId))&&p.runAttempt===1,"CENTER_RUN_IDENTITY");
 need([p.candidateVersion,p.candidateDeployment,p.oldVersion,p.oldDeployment,p.windowId].every(x=>uuid.test(x))&&new Set([p.candidateVersion,p.candidateDeployment,p.oldVersion,p.oldDeployment,p.windowId]).size===5,"CENTER_DEPLOYMENT_IDENTITY");
 const at=Date.parse(o.observedAt),n=now.getTime();
 need(Number.isFinite(at)&&Number.isFinite(n)&&new Date(at).toISOString()===o.observedAt&&at<=n&&n-at<=60000,"CENTER_OBSERVATION_STALE");
 need(o.currentMain===p.sourceSha&&o.manifestHash===p.manifestHash&&o.phase==="REOPENED"&&o.activeDb===candidateDb&&o.boundDb===candidateDb&&o.activeVersion===p.candidateVersion&&o.activeDeployment===p.candidateDeployment&&o.traffic===100&&o.reopenReceiptHash===p.reopenReceiptHash,"CENTER_LIVE_STATE_DRIFT");
 // Exact ordered fields: do not hash arbitrary caller object ordering.
 return {mode:p.mode,sourceSha:p.sourceSha,manifestHash:p.manifestHash,authorizationHash:p.authorizationHash,issueNumber:p.issueNumber,runId:p.runId,runAttempt:p.runAttempt,candidateDb:p.candidateDb,oldDb:p.oldDb,candidateVersion:p.candidateVersion,candidateDeployment:p.candidateDeployment,oldVersion:p.oldVersion,oldDeployment:p.oldDeployment,windowId:p.windowId,reopenAuthorizationHash:p.reopenAuthorizationHash,reopenReceiptHash:p.reopenReceiptHash};
}
interface ReceiptRow {request_fingerprint:string;subject_id:string;result_json:string}
interface AuditRow {payload_json:string;environment:string;actor_type:string;actor_id:string|null;outcome:string}
export function prepareGreenfieldInitialCenter(db:D1Database,p:GreenfieldCenterPlan,o:GreenfieldCenterObservation,now?:Date):ReturnType<typeof prepareCenterBatch>;
export function prepareGreenfieldInitialCenter(db:D1Database,p:CleanCutoverCenterPlan,o:CleanCutoverCenterObservation,now?:Date):ReturnType<typeof prepareCenterBatch>;
export async function prepareGreenfieldInitialCenter(db:D1Database,p:GreenfieldCenterPlan|CleanCutoverCenterPlan,o:GreenfieldCenterObservation|CleanCutoverCenterObservation,now=new Date()){
 if(p.mode==="GREENFIELD_CLEAN_CUTOVER"){
  need(o.phase==="ISOLATED_CANDIDATE_BOOTSTRAP","CENTER_CLEAN_ISOLATION_DRIFT");
  return prepareCenterBatch(db,p,validateClean(p,o,now),now);
 }
 need(o.phase==="REOPENED","CENTER_LIVE_STATE_DRIFT");
 return prepareCenterBatch(db,p,validate(p,o,now),now);
}
async function prepareCenterBatch(db:D1Database,p:GreenfieldCenterPlan|CleanCutoverCenterPlan,identity:ReturnType<typeof validate>|ReturnType<typeof validateClean>,now:Date,mode:"prepare"|"readback"="prepare"){
 const idempotencyKeyHash=await digest(GREENFIELD_CENTER_SCOPE+"\n"+p.candidateDb+"\n"+p.manifestHash+"\n"+p.issueNumber);
 const fingerprint=await digest(JSON.stringify(identity));
 const repository=new D1CenterRepository(db);
 const receipt=await db.prepare("SELECT request_fingerprint,subject_id,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?").bind(GREENFIELD_CENTER_SCOPE,idempotencyKeyHash).first<ReceiptRow>();
 const center=await repository.findByKey("can-tho");
 const result=(c:ReturnType<typeof createInitialCenterCandidate>)=>({centerId:c.id,centerKey:c.key,displayName:c.displayName,timeZone:c.timeZone,status:c.status,...identity});
 const auditPayload=(c:ReturnType<typeof createInitialCenterCandidate>)=>({...result(c),idempotencyKeyHash,requestFingerprint:fingerprint});
 const noAuthority={releaseAuthorized:false,writeAuthorized:false,providerEvidenceVerified:false} as const;
 if(receipt){
  need(center&&matchesInitialCenterMeaning(center)&&receipt.subject_id===center.id&&receipt.request_fingerprint===fingerprint&&receipt.result_json===JSON.stringify(result(center)),"CENTER_RECEIPT_DRIFT");
  const audits=await db.prepare("SELECT payload_json,environment,actor_type,actor_id,outcome FROM audit_events WHERE action=? AND subject_id=?").bind(GREENFIELD_CENTER_AUDIT,center.id).all<AuditRow>();
  need(audits.results.length===1&&audits.results[0]?.payload_json===JSON.stringify(auditPayload(center))&&audits.results[0]?.environment==="production"&&audits.results[0]?.actor_type==="system"&&audits.results[0]?.actor_id===null&&audits.results[0]?.outcome==="succeeded","CENTER_AUDIT_DRIFT");
  return {status:"REVIEW_REPLAY_ONLY" as const,centerId:center.id,statements:[],...noAuthority};
 }
 need(mode==="prepare","CENTER_RECEIPT_MISSING");
 need(!center,"CENTER_EXISTING_WITHOUT_EXACT_RECEIPT");
 const count=await db.prepare("SELECT count(*) n FROM centers").first<{n:number}>();
 need(count?.n===0,"CENTER_DATABASE_NOT_EMPTY");
 const candidate=createInitialCenterCandidate(now);
 const at=now.toISOString();
 // Guard also runs inside the caller's single atomic batch. A stale/racing
 // attempt violates JSON CHECK and aborts rather than creating an orphan receipt.
 const guard=db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
  VALUES(?,?,?,?,?,CASE WHEN NOT EXISTS(SELECT 1 FROM centers) AND NOT EXISTS(SELECT 1 FROM command_receipts WHERE command_scope=?) THEN ? ELSE '!' END,?)`)
  .bind(createCanonicalId<"command_receipt">(now.getTime()),GREENFIELD_CENTER_SCOPE,idempotencyKeyHash,fingerprint,candidate.id,GREENFIELD_CENTER_SCOPE,JSON.stringify(result(candidate)),at);
 const event=createAuditEvent(createRequestContext("production"),GREENFIELD_CENTER_AUDIT,"center",candidate.id,auditPayload(candidate),{type:"system",id:null},at);
 return {status:"PREPARED_BATCH_ONLY" as const,centerId:candidate.id,statements:[guard,repository.prepareInsert(candidate),new AuditRepository(db).prepareAppend(event)],...noAuthority};
}

function bootstrapHoldReason(error:unknown){
 const reason=error instanceof Error?error.message:"";
 if(/^(?:CENTER|BOOTSTRAP|TARGET|PROTECTED)_[A-Z0-9_]{1,64}$/.test(reason))return reason;
 return "CENTER_OPERATION_FAILED";
}

// Internal execution component only. The admitted protected operator must
// establish the real Founder request, exact manifest, exclusive window,
// candidate isolation and actual D1 binding before invoking this function.
// readObservation is the protected caller's live, independent readback,
// not user input. No route, CLI, provider connection or authority is here.
export async function executeCleanCutoverCenterBatch(
 db:D1Database,plan:CleanCutoverCenterPlan,
 readObservation:()=>Promise<CleanCutoverCenterObservation>,
 clock:()=>Date=()=>new Date(),
){
 const p=Object.freeze({...plan});
 const noAuthority={releaseAuthorized:false,providerEvidenceVerified:false,reopenAuthorized:false,rollbackAuthorized:false} as const;
 let attempted=false;
 let phase="initial-observation";
 const hold=(reason:string)=>({status:attempted?"HOLD_BATCH_OUTCOME_REQUIRES_READBACK" as const:"HOLD_BEFORE_BATCH" as const,batchAttempted:attempted,outcomeUncertain:attempted,phase,reason,...noAuthority});
 try{
  const initial=await readObservation();
  phase="prepare";
  const prepared=await prepareGreenfieldInitialCenter(db,p,initial,clock());
  // Revalidate exact live state immediately before execution, including
  // the actual candidate binding and exclusive isolation receipt.
  phase="prewrite-observation";
  validateClean(p,await readObservation(),clock());
  if(prepared.status==="REVIEW_REPLAY_ONLY"){
   phase="replay-integrity";
   const fk=await db.prepare("PRAGMA foreign_key_check").all();
   need(fk.success===true&&fk.results.length===0,"CENTER_FOREIGN_KEY_DRIFT");
   return {status:"EXACT_CENTER_ALREADY_COMMITTED" as const,centerId:prepared.centerId,batchAttempted:false,outcomeUncertain:false,...noAuthority};
  }
  phase="prepare";
  need(prepared.statements.length===3,"CENTER_BATCH_SHAPE");
  attempted=true;
  let uncertain:boolean;
  try{
   const result=await db.batch(prepared.statements);
   uncertain=result.length!==3||result.some(r=>r.success!==true);
  }catch{uncertain=true;}
  // A failed or lost provider response may have committed. Never retry,
  // generate new statements, or promote/reopen on a transport response.
  phase="commit-observation";
  const observed=await readObservation();
  phase="commit-readback";
  const at=clock();
  const readback=await prepareCenterBatch(db,p,validateClean(p,observed,at),at,"readback");
  need(readback.status==="REVIEW_REPLAY_ONLY"&&readback.centerId===prepared.centerId,"CENTER_READBACK_DRIFT");
  phase="commit-integrity";
  const fk=await db.prepare("PRAGMA foreign_key_check").all();
  need(fk.success===true&&fk.results.length===0,"CENTER_FOREIGN_KEY_DRIFT");
  return {status:"EXACT_CENTER_COMMIT_OBSERVED" as const,centerId:prepared.centerId,batchAttempted:true,outcomeUncertain:uncertain,...noAuthority};
 }catch(error){return hold(bootstrapHoldReason(error));}
}

// An interrupted run may have committed even if no response arrived. A fresh
// session can reconcile the original plan without preparing another batch.
export async function recoverCleanCutoverCenterBatch(
 db:D1Database,plan:CleanCutoverCenterPlan,
 readObservation:()=>Promise<CleanCutoverCenterObservation>,
 clock:()=>Date=()=>new Date(),
){
 const p=Object.freeze({...plan});
 const evidence={batchAttempted:false,releaseAuthorized:false,providerEvidenceVerified:false,reopenAuthorized:false,rollbackAuthorized:false} as const;
 let phase="initial-observation";
 try{
  const initial=await readObservation();
  phase="commit-readback";
  const at=clock();
  const receipt=await prepareCenterBatch(db,p,validateClean(p,initial,at),at,"readback");
  need(receipt.status==="REVIEW_REPLAY_ONLY","CENTER_RECEIPT_MISSING");
  phase="commit-integrity";
  const fk=await db.prepare("PRAGMA foreign_key_check").all();
  need(fk.success===true&&fk.results.length===0,"CENTER_FOREIGN_KEY_DRIFT");
  phase="commit-observation";
  validateClean(p,await readObservation(),clock());
  return {status:"EXACT_CENTER_ALREADY_COMMITTED" as const,centerId:receipt.centerId,outcomeUncertain:false,...evidence};
 }catch(error){
  return {status:"HOLD_BATCH_OUTCOME_REQUIRES_READBACK" as const,outcomeUncertain:true,phase,reason:bootstrapHoldReason(error),...evidence};
 }
}
