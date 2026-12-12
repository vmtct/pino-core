// PAP-2697: pure writer exclusion state-machine contract.
// Does not acquire a real lock, persist a journal, authenticate proof, or mutate.
import {check,sha,digest,uuid,positive,exactKeys,same,noAuthority} from './core-cd-v2-canonical.mjs';
import {WRITER_LOCK_DOMAIN} from './core-cd-v2-writers.mjs';
const time=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))?Date.parse(x):NaN;
const actionSet=['APPLY_EXACT_MIGRATIONS','UPLOAD_NON_SERVING','PROMOTE_EXACT','VERIFY_POSTFLIGHT'];
const flags={...noAuthority,globalLockAcquired:false,effectAuthorized:false,persisted:false};
export function initialWriterState(){return {domain:WRITER_LOCK_DOMAIN,revision:0,phase:'IDLE',owner:null,armed:null,steps:[],retired:[]};}
function validateOwner(o){
 exactKeys(o,['operationId','sourceSha','candidateSha256','authoritySha256','closureProofSha256','predecessorVersionId','predecessorDeploymentId','actions','expiresAt'],'WRITER_OWNER_SHAPE');
 check(uuid(o.operationId)&&sha(o.sourceSha)&&[o.candidateSha256,o.authoritySha256,o.closureProofSha256].every(digest)&&uuid(o.predecessorVersionId)&&uuid(o.predecessorDeploymentId)&&o.predecessorVersionId!==o.predecessorDeploymentId,'WRITER_OWNER_IDENTITY');
 check(same(o.actions,actionSet)||same(o.actions,actionSet.slice(1)),'WRITER_ACTION_SEQUENCE');
 check(Number.isFinite(time(o.expiresAt)),'WRITER_EXPIRY_INVALID');
}
function validateState(s){
 exactKeys(s,['domain','revision','phase','owner','armed','steps','retired'],'WRITER_STATE_SHAPE');
 check(s.domain===WRITER_LOCK_DOMAIN&&Number.isSafeInteger(s.revision)&&s.revision>=0&&s.revision<Number.MAX_SAFE_INTEGER&&Array.isArray(s.steps)&&Array.isArray(s.retired)&&s.retired.length<=1024&&new Set(s.retired).size===s.retired.length&&s.retired.every(uuid),'WRITER_STATE_INVALID');
 check(['IDLE','OWNED','ARMED','RECONCILING','STOPPED'].includes(s.phase),'WRITER_PHASE_INVALID');
 if(s.phase==='IDLE')check(s.owner===null&&s.armed===null&&s.steps.length===0,'WRITER_IDLE_DRIFT');
 else{
  validateOwner(s.owner);
  check(!s.retired.includes(s.owner.operationId),'WRITER_OPERATION_REPLAY');
  check(s.steps.length<=s.owner.actions.length,'WRITER_STEP_COUNT');
  for(let i=0;i<s.steps.length;i++){
   const p=s.steps[i];
   exactKeys(p,['action','requestSha256','result','effectProofSha256'],'WRITER_STEP_SHAPE');
   check(p.action===s.owner.actions[i]&&digest(p.requestSha256)&&digest(p.effectProofSha256)&&['APPLIED','NOT_APPLIED'].includes(p.result),'WRITER_STEP_INVALID');
   if(p.result==='NOT_APPLIED')check(i===s.steps.length-1,'WRITER_ABORTED_SEQUENCE');
  }
  if(['ARMED','RECONCILING'].includes(s.phase)){
   const exact=Object.hasOwn(s.armed,'nativeRequestSha256');
   exactKeys(s.armed,exact?['action','requestSha256','armJournalSha256','nativeRequestSha256','effectiveBindingSha256','scriptSettingsSha256','claim']:['action','requestSha256','armJournalSha256'],'WRITER_ARM_SHAPE');
   if(exact){
    check(s.armed.action==='UPLOAD_NON_SERVING'&&[s.armed.nativeRequestSha256,s.armed.effectiveBindingSha256,s.armed.scriptSettingsSha256].every(digest),'WRITER_EXACT_ARM_DIGESTS');
    if(s.armed.claim!==null){
     const response=Object.hasOwn(s.armed.claim,'responseReceiptSha256');
     exactKeys(s.armed.claim,['claimId','claimedAt','authorityReadbackSha256',...(response?['responseReceiptSha256']:[])],'WRITER_CLAIM_SHAPE');
     if(response)check(digest(s.armed.claim.responseReceiptSha256),'WRITER_RESPONSE_RECEIPT_DIGEST');
     check(uuid(s.armed.claim.claimId)&&Number.isFinite(time(s.armed.claim.claimedAt))&&time(s.armed.claim.claimedAt)<time(s.owner.expiresAt)&&digest(s.armed.claim.authorityReadbackSha256),'WRITER_CLAIM_INVALID');
    }
   }
   check(s.armed.action===s.owner.actions[s.steps.length]&&digest(s.armed.requestSha256)&&digest(s.armed.armJournalSha256)&&!s.steps.some(p=>p.result==='NOT_APPLIED'),'WRITER_ARMED_STATE_INVALID');
  }else check(s.armed===null,'WRITER_UNEXPECTED_ARM');
 }
}
function transition(s,e){
 validateState(s);
 check(e?.expectedRevision===s.revision&&typeof e.kind==='string'&&Number.isFinite(time(e.now)),'WRITER_CAS_OR_CLOCK_DRIFT');
 const n=structuredClone(s);n.revision++;
 if(e.kind==='ACQUIRE'){
  exactKeys(e,['kind','expectedRevision','now','owner','independentIdleProofSha256'],'WRITER_ACQUIRE_SHAPE');
  validateOwner(e.owner);
  check(s.phase==='IDLE'&&digest(e.independentIdleProofSha256),'WRITER_NOT_IDLE');
  check(s.retired.length<1024&&!s.retired.includes(e.owner.operationId),'WRITER_TOMBSTONE_LIMIT_OR_REPLAY');
  check(time(e.now)<time(e.owner.expiresAt),'WRITER_AUTHORITY_EXPIRED');
  n.phase='OWNED';n.owner=structuredClone(e.owner);
 }else{
  check(s.owner!==null&&e.operationId===s.owner.operationId&&e.authoritySha256===s.owner.authoritySha256,'WRITER_OWNER_MISMATCH');
  if(e.kind==='ARM'||e.kind==='ARM_EXACT_UPLOAD'){
   const exact=e.kind==='ARM_EXACT_UPLOAD';
   exactKeys(e,['kind','expectedRevision','now','operationId','authoritySha256','action','requestSha256','armJournalSha256','freshPredecessorProofSha256',...(exact?['nativeRequestSha256','effectiveBindingSha256','scriptSettingsSha256']:[])],'WRITER_ARM_EVENT');
   if(exact)check(e.action==='UPLOAD_NON_SERVING'&&[e.nativeRequestSha256,e.effectiveBindingSha256,e.scriptSettingsSha256].every(digest),'WRITER_EXACT_ARM_REQUIRED');
   check(s.phase==='OWNED'&&s.steps.every(p=>p.result==='APPLIED')&&e.action===s.owner.actions[s.steps.length]&&[e.requestSha256,e.armJournalSha256,e.freshPredecessorProofSha256].every(digest),'WRITER_ARM_ORDER_OR_PROOF');
   check(time(e.now)<time(s.owner.expiresAt),'WRITER_AUTHORITY_EXPIRED');
   n.phase='ARMED';n.armed={action:e.action,requestSha256:e.requestSha256,armJournalSha256:e.armJournalSha256,...(exact?{nativeRequestSha256:e.nativeRequestSha256,effectiveBindingSha256:e.effectiveBindingSha256,scriptSettingsSha256:e.scriptSettingsSha256,claim:null}:{})};
  }else if(e.kind==='CLAIM_EXACT_UPLOAD'){
   exactKeys(e,['kind','expectedRevision','now','operationId','authoritySha256','requestSha256','nativeRequestSha256','claimId','authorityReadbackSha256'],'WRITER_CLAIM_EVENT');
   check(s.phase==='ARMED'&&s.armed?.action==='UPLOAD_NON_SERVING'&&s.armed.claim===null&&e.requestSha256===s.armed.requestSha256&&e.nativeRequestSha256===s.armed.nativeRequestSha256&&uuid(e.claimId)&&digest(e.authorityReadbackSha256),'WRITER_CLAIM_CAS_OR_USED');
   check(time(e.now)<time(s.owner.expiresAt),'WRITER_AUTHORITY_EXPIRED');
   n.armed.claim={claimId:e.claimId,claimedAt:e.now,authorityReadbackSha256:e.authorityReadbackSha256};
  }else if(e.kind==='RECORD_EXACT_UPLOAD_RESPONSE'){
   exactKeys(e,['kind','expectedRevision','now','operationId','authoritySha256','requestSha256','nativeRequestSha256','claimId','responseReceiptSha256'],'WRITER_RESPONSE_EVENT');
   const c=s.armed?.claim;
   check(['ARMED','RECONCILING'].includes(s.phase)&&s.armed?.action==='UPLOAD_NON_SERVING'&&c&&c.claimId===e.claimId&&!Object.hasOwn(c,'responseReceiptSha256')&&e.requestSha256===s.armed.requestSha256&&e.nativeRequestSha256===s.armed.nativeRequestSha256&&digest(e.responseReceiptSha256)&&time(e.now)>=time(c.claimedAt),'WRITER_RESPONSE_CAS_OR_USED');
   n.armed.claim.responseReceiptSha256=e.responseReceiptSha256;
  }else if(e.kind==='STOP_BEFORE_ARM'){
   exactKeys(e,['kind','expectedRevision','now','operationId','authoritySha256','reason'],'WRITER_PRE_ARM_STOP_EVENT');
   check(s.phase==='OWNED'&&s.armed===null&&e.reason==='PROVIDER_STOP','WRITER_PRE_ARM_STOP_SCOPE');
   n.phase='STOPPED';
  }else if(e.kind==='RECONCILE'){
   exactKeys(e,['kind','expectedRevision','now','operationId','authoritySha256','requestSha256','result','effectProofSha256'],'WRITER_RECONCILE_EVENT');
   check(['ARMED','RECONCILING'].includes(s.phase)&&e.requestSha256===s.armed.requestSha256&&['APPLIED','NOT_APPLIED','UNKNOWN'].includes(e.result)&&digest(e.effectProofSha256),'WRITER_RECONCILE_SCOPE');
   // An ambiguous or expired operation remains occupied; never retry or unlock
   // on elapsed time, cancellation, or a missing response.
   if(Object.hasOwn(s.armed,'nativeRequestSha256')&&e.result==='APPLIED')check(s.armed.claim!==null,'WRITER_UNCLAIMED_EXACT_EFFECT');
   if(e.result==='UNKNOWN')n.phase='RECONCILING';
   else{n.steps.push({action:s.armed.action,requestSha256:s.armed.requestSha256,result:e.result,effectProofSha256:e.effectProofSha256});n.armed=null;n.phase='OWNED';}
  }else if(e.kind==='RELEASE'){
   exactKeys(e,['kind','expectedRevision','now','operationId','authoritySha256','terminal','terminalProofSha256','cleanupProofSha256'],'WRITER_RELEASE_EVENT');
   check(s.phase==='OWNED'&&['COMPLETE','ABORTED'].includes(e.terminal)&&digest(e.terminalProofSha256)&&digest(e.cleanupProofSha256),'WRITER_RELEASE_NOT_RECONCILED');
   if(e.terminal==='COMPLETE')check(s.steps.length===s.owner.actions.length&&s.steps.every(p=>p.result==='APPLIED'),'WRITER_COMPLETE_SEQUENCE_MISSING');
   // Abort after effects requires a verified terminal disposition; this model
   // checks shape only. A protected executor must independently establish safety.
   n.retired.push(s.owner.operationId);n.phase='IDLE';n.owner=null;n.armed=null;n.steps=[];
  }else throw Error('WRITER_EVENT_UNKNOWN');
 }
 validateState(n);
 return {status:'WRITER_STATE_TRANSITION_MODEL_ONLY',next:n,...flags};
}
export function reviewWriterStateTransition(state,event){
 try{return transition(state,event)}catch(e){return {status:'HOLD',reason:e.message,...flags};}
}
