/**
 * PAP-2468 — post recipe recovery decisions over normalized source-owner evidence.
 * This is an offline classifier, not an event writer, scheduler, lease or auth system.
 */
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const CID=/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA=/^[0-9a-f]{40}$/;
const HASH=/^[0-9a-f]{64}$/;
const REF=/^PAP-[1-9]\d*#[1-9]\d*$/;
const MAX_AGE=900000;
const valid=(v,p)=>typeof v==='string'&&p.test(v);
function check(ok,code){if(!ok)throw Error(code);}
function exact(o,fields){check(o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===fields.length&&fields.every(k=>Object.hasOwn(o,k)),'INVALID_FIELDS');}
function instant(s){check(typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s,'INVALID_INSTANT');return Date.parse(s);}
const scopeKeys=['environment','cell','centerId','postId','personId','studentId','program'];
function scope(s){
 exact(s,scopeKeys);
 check(s.environment==='staging'&&valid(s.cell,/^[a-z][a-z0-9-]{1,63}$/)&&[s.centerId,s.postId,s.personId].every(v=>valid(v,CID))&&
 ((s.program==='AFTERSCHOOL'&&valid(s.studentId,CID))||(s.program==='MYTIME'&&s.studentId===null)),'INVALID_SCOPE');
}
function scopeMatches(a,b){return scopeKeys.every(k=>a[k]===b[k]);}
const attemptKeys=['scope','coreSha','actorId','action','expectedVersion','keyHash','fingerprint','intentRef','intentAt','phase'];
function attempt(a){
 exact(a,attemptKeys);scope(a.scope);
 check(valid(a.coreSha,SHA)&&valid(a.actorId,CID)&&['SUBMIT','PUBLISH'].includes(a.action)&&Number.isSafeInteger(a.expectedVersion)&&a.expectedVersion>=(a.action==='PUBLISH'?2:1)&&a.expectedVersion<Number.MAX_SAFE_INTEGER&&valid(a.keyHash,HASH)&&valid(a.fingerprint,HASH)&&valid(a.intentRef,REF)&&['INTENT_RECORDED','DISPATCH_UNCERTAIN','ACK_WITHOUT_READBACK'].includes(a.phase),'INVALID_ATTEMPT');
 return instant(a.intentAt);
}
const receiptKeys=['actorId','centerId','postId','action','keyHash','fingerprint','committedVersion','submittedVersion','auditMatched','snapshotMatched','ref'];
/**
 * Recovery operates only on an already-recorded intent; hashes are opaque, not credentials.
 * "Absent" is never proof that an in-flight request cannot commit later.
 * No output authorizes replay or creates a fresh key, including a domain-confirmed absence.
 */
export function evaluateEventRecovery({attempt:a,asOf,observation:o}){
 const at=attempt(a),now=instant(asOf);check(at<=now,'FUTURE_INTENT');
 let disposition='READBACK_REQUIRED',next='QUERY_ORIGINAL_INTENT',recorded=null;
 const result=()=>({contract:'PAP2468_EVENT_RECOVERY_V1',action:a.action,postId:a.scope.postId,intentRef:a.intentRef,disposition,next,recorded,
   fixtureDisposition:'RETAIN',mutationAuthorized:false,executionAuthorized:false,automaticRetry:false,resourceLease:'NOT_ACQUIRED',e2e:'NOT_RUN'});
 if(o===null)return result();
 exact(o,['scope','coreSha','observedAt','lookupStatus','lookupKeyHash','lookupActorId','lookupAction','ref','receipt']);
 scope(o.scope);
 check(valid(o.coreSha,SHA)&&valid(o.lookupKeyHash,HASH)&&valid(o.lookupActorId,CID)&&['SUBMIT','PUBLISH'].includes(o.lookupAction)&&valid(o.ref,REF)&&['COMMITTED','ABSENT','AMBIGUOUS','UNAVAILABLE'].includes(o.lookupStatus),'INVALID_READBACK');
 const seen=instant(o.observedAt);
 check(seen>=at&&seen<=now,'READBACK_TIME_MISMATCH');
 if(!scopeMatches(a.scope,o.scope)||a.keyHash!==o.lookupKeyHash||a.actorId!==o.lookupActorId||a.action!==o.lookupAction){disposition='SCOPE_OR_LOOKUP_MISMATCH';next='HOLD_AND_RECONCILE';return result();}
 if(a.coreSha!==o.coreSha){disposition='SERVING_CHANGED_REVALIDATE';next='SOURCE_OWNER_RECONCILE_ORIGINAL_INTENT';return result();}
 if(now-seen>MAX_AGE){disposition='STALE_READBACK';return result();}
 if(o.lookupStatus!=='COMMITTED'){
  check(o.receipt===null,'CONTRADICTORY_READBACK');
  if(o.lookupStatus==='ABSENT'){disposition='NO_COMMIT_FENCE_REQUIRED';next='SOURCE_OWNER_PROVE_TERMINAL_NO_COMMIT';}
  else if(o.lookupStatus==='AMBIGUOUS'){disposition='AMBIGUOUS_RECEIPT_HOLD';next='HOLD_AND_RECONCILE';}
  return result();
 }
 const r=o.receipt;exact(r,receiptKeys);
 check(valid(r.actorId,CID)&&valid(r.centerId,CID)&&valid(r.postId,CID)&&['SUBMIT','PUBLISH'].includes(r.action)&&valid(r.keyHash,HASH)&&valid(r.fingerprint,HASH)&&Number.isSafeInteger(r.committedVersion)&&Number.isSafeInteger(r.submittedVersion)&&valid(r.ref,REF),'INVALID_RECEIPT');
 if(r.actorId!==a.actorId||r.centerId!==a.scope.centerId||r.postId!==a.scope.postId||r.action!==a.action||r.keyHash!==a.keyHash||r.fingerprint!==a.fingerprint||r.committedVersion!==a.expectedVersion+1||r.submittedVersion!==(a.action==='SUBMIT'?a.expectedVersion+1:a.expectedVersion)){
  disposition='RECEIPT_CONFLICT';next='HOLD_AND_RECONCILE';return result();
 }
 if(r.auditMatched!==true||r.snapshotMatched!==true){disposition='COMMIT_PROOF_INCOMPLETE';next='SOURCE_OWNER_RECONCILE_ORIGINAL_INTENT';return result();}
 disposition='COMMITTED_RETAIN';next='REVALIDATE_NEXT_STEP';
 recorded={ref:r.ref,committedVersion:r.committedVersion,submittedVersion:r.submittedVersion};
 return result();
}
const ROW_FIELDS=['post_id','center_id','subject_person_id','student_id','program_key','draft_status','draft_version','submitted_version','editorial_version','editorial_action','submit_receipt_version','submit_receipt_match','publish_receipt_match','submit_audit_match','publish_audit_match','current_publication_match'];
const FLAGS=ROW_FIELDS.slice(-5);
const DB='a1eb92f1-66b8-4f03-a01b-73dfec1480f4';
/** Historical known synthetic post only; unlike intent recovery, no original request hash equality claimed. */
export function evaluateRetainedPostChain({fixture:f,target:t,asOf,proof:p}){
 exact(f,['scope','sourceReceipt','submittedVersion','editorialVersion']);
 scope(f.scope);
 check(f.scope.cell==='official-staging'&&valid(f.sourceReceipt,REF)&&Number.isSafeInteger(f.submittedVersion)&&f.submittedVersion>=2&&f.submittedVersion<Number.MAX_SAFE_INTEGER&&f.editorialVersion===f.submittedVersion+1,'INVALID_FIXTURE');
 exact(t,['environment','cell','databaseId','coreSha']);
 check(t.environment==='staging'&&t.cell==='official-staging'&&t.databaseId===DB&&valid(t.coreSha,SHA),'INVALID_TARGET');
 exact(p,['deployment','version','annotation','databaseId','rows','meta','checkedAt']);
 const now=instant(asOf),seen=instant(p.checkedAt);
 check(p.databaseId===t.databaseId&&valid(p.deployment,UUID)&&valid(p.version,UUID)&&typeof p.annotation==='string'&&p.annotation.split(/\s+/).filter(x=>x.startsWith('sha=')).length===1&&p.annotation.split(/\s+/).includes('sha='+t.coreSha),'TARGET_MISMATCH');
 check(seen<=now&&now-seen<=MAX_AGE,'STALE_OR_FUTURE_READBACK');
 exact(p.meta,['changed_db','rows_written','changes']);
 check(p.meta.changed_db===false&&p.meta.rows_written===0&&p.meta.changes===0,'NOT_READ_ONLY');
 check(Array.isArray(p.rows)&&p.rows.length===1,'CHAIN_MISSING_OR_AMBIGUOUS');
 const r=p.rows[0];exact(r,ROW_FIELDS);
 const s=f.scope;
 check(r.post_id===s.postId&&r.center_id===s.centerId&&r.subject_person_id===s.personId&&r.student_id===s.studentId&&r.program_key===s.program&&r.draft_status==='PENDING_APPROVAL'&&r.draft_version===f.submittedVersion&&r.submitted_version===f.submittedVersion&&r.submit_receipt_version===f.submittedVersion&&r.editorial_version===f.editorialVersion&&r.editorial_action==='PUBLISH'&&FLAGS.every(k=>r[k]===1),'CHAIN_PROOF_MISMATCH');
 return {contract:'PAP2468_POST_CHAIN_V1',disposition:'RETAIN_COMMITTED_HISTORY',sourceReceipt:f.sourceReceipt,postId:s.postId,
  steps:[{action:'SUBMIT',version:f.submittedVersion,disposition:'RECORDED'},{action:'PUBLISH',version:f.editorialVersion,disposition:'RECORDED'}],
  observedAt:p.checkedAt,evidenceDigest:createHash('sha256').update(JSON.stringify({fixture:f,target:t,proof:p})).digest('hex'),
  originalIntentHashEquality:'NOT_VERIFIED',readerEntitlement:'NOT_VERIFIED',fixtureDisposition:'RETAIN',automaticRetry:false,mutationAuthorized:false,executionAuthorized:false,e2e:'NOT_RUN'};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{check(process.argv.length===4&&['--intent','--retained-chain'].includes(process.argv[2]),'USAGE');const x=JSON.parse(readFileSync(resolve(process.argv[3]),'utf8'));const i=process.argv[2]==='--intent';exact(x,i?['attempt','asOf','observation']:['fixture','target','asOf','proof']);process.stdout.write(JSON.stringify(i?evaluateEventRecovery(x):evaluateRetainedPostChain(x),null,2)+'\n');}
 catch(e){process.stderr.write('PAP2468_EVENT_RECOVERY_REJECTED:'+e.message+'\n');process.exitCode=1;}
}
