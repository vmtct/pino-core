// WP06 integrated protected-host prototype. Synthetic control state only.
// No mutation transport or real provider/identity authority is connected.
import {check,digest,exactKeys,hashCanonical,same,noAuthority} from './core-cd-v2-canonical.mjs';
import {reviewProtectedAdmission,prepareProtectedIntent,reviewEffectReadback,prepareProtectedTerminal} from './core-cd-v2-protected.mjs';
import {createDisposableWriterJournal} from './core-cd-v2-local-journal.mjs';
const flags={...noAuthority,sendable:false,effectAuthorized:false,hostedAdmissionVerified:false,globalLockAcquired:false};
const time=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?Date.parse(v):NaN;
const proofKinds={APPLY_EXACT_MIGRATIONS:'migration',UPLOAD_NON_SERVING:'upload',PROMOTE_EXACT:'promotion',VERIFY_POSTFLIGHT:'postflight'};
function activeAuthority(admission,observation,now){
 exactKeys(observation,['candidateSha256','authoritySha256','currentMainSha','currentControlSha','observedAt','status','providerStop','nativeAuthorityReadbackSha256'],'AUTHORITY_STATUS_SHAPE');
 const a=reviewProtectedAdmission(admission);
 check(a.status==='PROTECTED_ADMISSION_SHAPE_REVIEW_ONLY','ADMISSION_HOLD');
 check(observation.candidateSha256===a.owner.candidateSha256&&observation.authoritySha256===a.owner.authoritySha256&&observation.currentMainSha===admission.currentMainSha&&observation.currentControlSha===admission.currentControlSha&&observation.status==='ACTIVE'&&observation.providerStop===false&&digest(observation.nativeAuthorityReadbackSha256)&&time(observation.observedAt)<=time(now)&&time(now)-time(observation.observedAt)<=120000,'AUTHORITY_REVOKED_SUPERSEDED_STALE_OR_STOP');
 check(admission.now===now,'ADMISSION_CLOCK_DRIFT');
 return a;
}
function operationHistory(history,operationId){
 return history.filter(h=>(h.event.owner?.operationId??h.event.operationId)===operationId);
}
function prior(history,state){
 const h=operationHistory(history,state.owner.operationId);
 const admission=h.find(x=>x.event.kind==='ACQUIRE')?.details?.admission;
 check(admission,'HOST_ADMISSION_EVIDENCE_MISSING');
 const effects={};
 for(const row of h)if(row.event.kind==='RECONCILE'&&row.event.result==='APPLIED'){
  check(hashCanonical(row.details.observation)===row.event.effectProofSha256,'HOST_EFFECT_EVIDENCE_DRIFT');
  const key=proofKinds[row.details.observation.action];check(key&&!Object.hasOwn(effects,key),'HOST_EFFECT_ALIAS');
  effects[key]=row.details.observation;
 }
 const lastArm=h.filter(x=>x.event.kind==='ARM').at(-1);
 return {admission,effects,lastArm};
}
function compute(state,details,history,now){
 check(details&&typeof details.kind==='string','HOST_EVIDENCE_REQUIRED');
 if(details.kind==='ACQUIRE'){
  exactKeys(details,['kind','admission','authorityStatus','idleProofSha256'],'HOST_ACQUIRE_SHAPE');
  check(state.phase==='IDLE'&&digest(details.idleProofSha256),'HOST_IDLE_PROOF_REQUIRED');
  const a=activeAuthority(details.admission,details.authorityStatus,now);
  return {event:{kind:'ACQUIRE',expectedRevision:state.revision,now,owner:a.owner,independentIdleProofSha256:details.idleProofSha256}};
 }
 check(state.owner,'HOST_OWNER_REQUIRED');
 const p=prior(history,state);
 if(details.kind==='ARM'){
  exactKeys(details,['kind','admission','authorityStatus','observation','action','request'],'HOST_ARM_SHAPE');
  const a=activeAuthority(details.admission,details.authorityStatus,now);
  check(same(a.owner,state.owner)&&same(details.admission.machineRecord,p.admission.machineRecord)&&same(details.admission.authority,p.admission.authority)&&same(details.admission.manifest,p.admission.manifest)&&same(details.admission.proofDigests,p.admission.proofDigests),'HOST_ADMISSION_DRIFT');
  const r=prepareProtectedIntent({manifest:p.admission.manifest,state,admissionInput:details.admission,observation:details.observation,priorEffects:p.effects,action:details.action,now});
  check(r.status==='PROTECTED_INTENT_PREPARED_ONLY','HOST_INTENT:'+String(r.reason??'HOLD'));
  check(same(r.request,details.request),'HOST_INTENT_BYTES_DRIFT');
  return {event:r.event,request:r.request};
 }
 if(details.kind==='RECONCILE'){
  exactKeys(details,['kind','request','observation','observer'],'HOST_RECONCILE_SHAPE');
  check(details.observer==='SYNTHETIC_INDEPENDENT_READBACK'&&p.lastArm&&same(details.request,p.lastArm.details.request),'HOST_READBACK_ARM_OR_OBSERVER_DRIFT');
  const r=reviewEffectReadback({manifest:p.admission.manifest,state,request:details.request,observation:details.observation,now});
  check(r.event&&r.event.kind==='RECONCILE','HOST_RECONCILE_UNAVAILABLE');
  return {event:r.event,effectStatus:r.status};
 }
 if(details.kind==='RELEASE'){
  exactKeys(details,['kind','terminal','observation'],'HOST_RELEASE_SHAPE');
  const r=prepareProtectedTerminal({manifest:p.admission.manifest,state,terminal:details.terminal,observation:details.observation,postflightProof:p.effects.postflight,now});
  check(r.status==='TERMINAL_EVENT_PREPARED_ONLY','HOST_TERMINAL:'+String(r.reason??'HOLD'));
  return {event:r.event};
 }
 throw Error('HOST_EVENT_UNKNOWN');
}
function verifyEvidence(state,event,details,history){
 return same(compute(state,details,history,event.now).event,event);
}
function phase(state,history){
 if(state.phase==='IDLE'){
  const e=history.at(-1)?.event;
  return e?.kind==='RELEASE'?(e.terminal==='COMPLETE'?'RELEASED_SYNTHETIC_ONLY':'ABORTED_SYNTHETIC_ONLY'):'AWAITING_FOUNDER';
 }
 if(state.phase==='RECONCILING')return 'RECONCILING';
 if(state.steps.some(x=>x.result==='NOT_APPLIED'))return 'HOLD';
 const action=state.armed?.action??state.owner.actions[state.steps.length];
 if(action==='VERIFY_POSTFLIGHT'||!action)return 'VERIFYING';
 if(state.phase==='ARMED'||state.steps.length)return 'PROMOTING';
 return 'ADMITTED_SYNTHETIC_ONLY';
}
export function createSyntheticProtectedHost(){
 const store=createDisposableWriterJournal({verifyEventEvidence:verifyEvidence});
 function open(){
  const j=store.open();
  function read(){
   const r=j.read();if(r.status!=='LOCAL_DURABLE_STATE_VERIFIED')return {...r,...flags};
   return {...r,releasePhase:phase(r.state,r.history),...flags};
  }
  function submit(details,now,expectedRevision){
   try{
    const before=read();check(before.status==='LOCAL_DURABLE_STATE_VERIFIED'&&before.state.revision===expectedRevision,'HOST_CAS_STALE');
    const p=compute(before.state,details,before.history,now);
    const r=j.apply(p.event,details);
    check(r.status==='LOCAL_ATOMIC_CAS_COMMITTED','HOST_JOURNAL:'+String(r.reason??'HOLD'));
    const after=read();check(after.status==='LOCAL_DURABLE_STATE_VERIFIED'&&after.state.revision===expectedRevision+1&&after.chainSha256===r.chainSha256&&same(after.history.at(-1),{event:p.event,details}),'HOST_PERSISTED_READBACK_DRIFT');
    return {status:p.event.result==='UNKNOWN'?'SYNTHETIC_EFFECT_UNKNOWN_HOLD':'SYNTHETIC_CONTROL_COMMITTED',state:after.state,chainSha256:after.chainSha256,releasePhase:after.releasePhase,request:p.request??null,...flags};
   }catch(e){return {status:'HOLD',reason:e.message,...flags};}
  }
  function prepareArm({admission,authorityStatus,observation,action,now,expectedRevision}={}){
   try{
    const r=read();check(r.status==='LOCAL_DURABLE_STATE_VERIFIED'&&r.state.revision===expectedRevision,'HOST_CAS_STALE');
    activeAuthority(admission,authorityStatus,now);
    const p=prior(r.history,r.state);
    const a=prepareProtectedIntent({manifest:p.admission.manifest,state:r.state,admissionInput:admission,observation,priorEffects:p.effects,action,now});
    check(a.status==='PROTECTED_INTENT_PREPARED_ONLY','HOST_INTENT:'+String(a.reason??'HOLD'));
    return submit({kind:'ARM',admission,authorityStatus,observation,action,request:a.request},now,expectedRevision);
   }catch(e){return {status:'HOLD',reason:e.message,...flags};}
  }
  return Object.freeze({read,submit,prepareArm,close:j.close});
 }
 return Object.freeze({open,cleanup:store.cleanup});
}
