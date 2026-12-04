// PAP-1017: read-only hosted journal composition. The protected caller must
// authenticate the dedicated bucket capability, original context and evidence
// producer. No provider mutation, journal append, replay or authority here.
import {openHostedGreenfieldJournalReader} from './greenfield-hosted-journal-store.mjs';
import {openRestGreenfieldJournalReader} from './greenfield-rest-journal-reader.mjs';
import {validateContext} from './greenfield-journal-chain.mjs';
import {reviewFullGreenfieldFrozenTransition,reviewFullGreenfieldJournalRecovery} from './fresh-d1-operator-journal.mjs';

const noAuthority=Object.freeze({releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false,deployable:false,downstreamPass:false,clearRecoveryHold:false,providerEvidenceVerified:false,hostedDurabilityVerified:false});
const restNoAuthority=Object.freeze({...noAuthority,providerMutationAuthorized:false,runtimeAdmitted:false,writerClosureVerified:false,producerAuthenticated:false,bindingIdentityVerified:false});
const hold=(reason,rest=false)=>({status:'HOLD',reason,...(rest?restNoAuthority:noAuthority)});
const frozenKeys=['readback','plan','observation'];
const transitions=Object.freeze({
 PROMOTION:Object.freeze({phase:'ARMED',expected:'REVIEW_FULL_GREENFIELD_PROMOTION_ONLY',status:'REVIEW_HOSTED_FULL_GREENFIELD_PROMOTION_ONLY'}),
 REOPEN_REVIEW:Object.freeze({phase:'PROMOTED_FROZEN',expected:'REVIEW_FULL_GREENFIELD_REOPEN_ONLY',status:'REVIEW_HOSTED_FULL_GREENFIELD_REOPEN_ONLY'}),
 REOPEN_EXECUTION:Object.freeze({phase:'REOPEN_AUTHORIZED',expected:'REVIEW_FULL_GREENFIELD_REOPEN_EXECUTION_ONLY',status:'REVIEW_HOSTED_FULL_GREENFIELD_REOPEN_EXECUTION_ONLY'})
});
const recoverySpec=Object.freeze({
 prefix:'RECOVERY',phase:'PROMOTED_FROZEN',phaseFailure:'RECOVERY_JOURNAL_NOT_FROZEN',
 keys:[...frozenKeys,'recovery'],recovery:true,expected:'REVIEW_FULL_GREENFIELD_JOURNALED_RECOVERY_ONLY',
 evidenceFailure:'FULL_GREENFIELD_RECOVERY_EVIDENCE_HOLD',status:'REVIEW_HOSTED_FULL_GREENFIELD_RECOVERY_ONLY',
 reason:'PERSISTED_JOURNAL_AND_FULL_RECOVERY_EVIDENCE_MATCH'
});
function transitionSpec(input){
 const transition=input?.transition;
 if(typeof transition!=='string'||!Object.hasOwn(transitions,transition))return null;
 return {...transitions[transition],prefix:'TRANSITION',phaseFailure:'TRANSITION_JOURNAL_PHASE_DRIFT',
  keys:frozenKeys,recovery:false,evidenceFailure:'FULL_GREENFIELD_TRANSITION_EVIDENCE_HOLD',
  reason:'PERSISTED_JOURNAL_AND_FULL_Q1_EVIDENCE_MATCH'};
}

async function reviewPersisted(input,spec,rest=false){
 const reject=reason=>hold(reason,rest);
 try{
  const {bucket,context,observe,clock=()=>new Date().toISOString()}=input;
  validateContext(context);
  if(typeof observe!=='function'||typeof clock!=='function')return reject(spec.prefix+'_OBSERVER_REQUIRED');
  const c=Object.freeze({...context});
  let start=null,previous=null;
  const checkedClock=()=>{
   const value=clock(),ms=Date.parse(value);
   if(typeof value!=='string'||!Number.isFinite(ms)||new Date(ms).toISOString()!==value||
      (previous!==null&&ms<previous)||(start!==null&&ms-start>120000))throw Error('REST_REVIEW_CLOCK_DRIFT');
   if(start===null)start=ms;previous=ms;return value;
  };
  // The adapter is chosen internally, never supplied as an untrusted read result.
  // Production callers still must independently authenticate the original context.
  const reader=rest?openRestGreenfieldJournalReader({context:c,token:input.token,fetchImpl:input.fetchImpl,clock:()=>Date.parse(checkedClock())}):openHostedGreenfieldJournalReader(bucket,c);
  const readStatus=rest?'REVIEW_REST_JOURNAL_READBACK_ONLY':'HOSTED_JOURNAL_READBACK_REVIEW_ONLY';
  if(rest)checkedClock();
  const before=await reader.read();
  if(before.status!==readStatus)return reject('HOSTED_JOURNAL_READ_FAILED');
  if(before.attemptOutcomeUnknown)return reject('ATTEMPT_OUTCOME_REQUIRES_INDEPENDENT_RECONCILIATION');
  if(before.phase!==spec.phase)return reject(spec.phaseFailure);
  const evidence=await observe(Object.freeze({context:c,head:before.head,phase:before.phase}));
  if(!evidence||Object.getPrototypeOf(evidence)!==Object.prototype||
     Object.keys(evidence).length!==spec.keys.length||!spec.keys.every(k=>Object.hasOwn(evidence,k)))return reject(spec.prefix+'_OBSERVATION_SHAPE');
  const snapshot=structuredClone(evidence);
  if(rest)checkedClock();
  const after=await reader.read();
  if(after.status!==readStatus||after.attemptOutcomeUnknown||after.head!==before.head||
     after.phase!==before.phase||JSON.stringify(after.entries)!==JSON.stringify(before.entries))return reject(spec.prefix+'_JOURNAL_CHANGED_DURING_OBSERVATION');
  if(rest&&(!/^[a-f0-9]{64}$/.test(before.policyDigest??'')||before.policyDigest!==after.policyDigest))return reject('REST_JOURNAL_PERIMETER_CHANGED_DURING_OBSERVATION');
  const {readback,plan,observation,recovery}=snapshot;
  const frozen={context:c,entries:after.entries,readback,plan,observation};
  const now=rest?checkedClock():clock();
  const verdict=spec.recovery?reviewFullGreenfieldJournalRecovery({frozen,recovery},now):reviewFullGreenfieldFrozenTransition(frozen,now);
  if(verdict.status!==spec.expected)return reject(spec.evidenceFailure);
  return {status:rest?spec.status.replace('REVIEW_HOSTED_','REVIEW_REST_'):spec.status,reason:spec.reason,head:after.head,phase:after.phase,...(rest?{policyDigest:after.policyDigest,...restNoAuthority}:noAuthority)};
 }catch{return reject('HOSTED_'+spec.prefix+'_OBSERVATION_FAILED');}
}

export async function reviewHostedGreenfieldRecovery(input={}){
 return reviewPersisted(input,recoverySpec);
}
/** Explicit action selects exactly one persisted phase; no implicit fallback. */
export async function reviewHostedGreenfieldFrozenTransition(input={}){
 const spec=transitionSpec(input);
 return spec?reviewPersisted(input,spec):hold('HOSTED_TRANSITION_INVALID');
}
/** REST variants compose the actual bounded transport; no write capability. */
export async function reviewRestGreenfieldRecovery(input={}){
 return reviewPersisted(input,recoverySpec,true);
}
export async function reviewRestGreenfieldFrozenTransition(input={}){
 const spec=transitionSpec(input);
 return spec?reviewPersisted(input,spec,true):hold('HOSTED_TRANSITION_INVALID',true);
}
