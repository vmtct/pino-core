// PAP-1017: read-only hosted journal composition. The protected caller must
// authenticate the dedicated bucket capability, original context and evidence
// producer. No provider mutation, journal append, replay or authority here.
import {openHostedGreenfieldJournalReader} from './greenfield-hosted-journal-store.mjs';
import {validateContext} from './greenfield-journal-chain.mjs';
import {reviewFullGreenfieldFrozenTransition,reviewFullGreenfieldJournalRecovery} from './fresh-d1-operator-journal.mjs';

const noAuthority=Object.freeze({releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false,deployable:false,downstreamPass:false,clearRecoveryHold:false,providerEvidenceVerified:false,hostedDurabilityVerified:false});
const hold=reason=>({status:'HOLD',reason,...noAuthority});
const frozenKeys=['readback','plan','observation'];
const transitions=Object.freeze({
 PROMOTION:Object.freeze({phase:'ARMED',expected:'REVIEW_FULL_GREENFIELD_PROMOTION_ONLY',status:'REVIEW_HOSTED_FULL_GREENFIELD_PROMOTION_ONLY'}),
 REOPEN_REVIEW:Object.freeze({phase:'PROMOTED_FROZEN',expected:'REVIEW_FULL_GREENFIELD_REOPEN_ONLY',status:'REVIEW_HOSTED_FULL_GREENFIELD_REOPEN_ONLY'}),
 REOPEN_EXECUTION:Object.freeze({phase:'REOPEN_AUTHORIZED',expected:'REVIEW_FULL_GREENFIELD_REOPEN_EXECUTION_ONLY',status:'REVIEW_HOSTED_FULL_GREENFIELD_REOPEN_EXECUTION_ONLY'})
});

async function reviewPersisted(input,spec){
 try{
  const {bucket,context,observe,clock=()=>new Date().toISOString()}=input;
  validateContext(context);
  if(typeof observe!=='function'||typeof clock!=='function')return hold(spec.prefix+'_OBSERVER_REQUIRED');
  const c=Object.freeze({...context});
  const reader=openHostedGreenfieldJournalReader(bucket,c);
  const before=await reader.read();
  if(before.status!=='HOSTED_JOURNAL_READBACK_REVIEW_ONLY')return hold('HOSTED_JOURNAL_READ_FAILED');
  // An attempt without a confirmed outcome is never replayed or re-admitted.
  if(before.attemptOutcomeUnknown)return hold('ATTEMPT_OUTCOME_REQUIRES_INDEPENDENT_RECONCILIATION');
  if(before.phase!==spec.phase)return hold(spec.phaseFailure);
  const evidence=await observe(Object.freeze({context:c,head:before.head,phase:before.phase}));
  if(!evidence||Object.getPrototypeOf(evidence)!==Object.prototype||
     Object.keys(evidence).length!==spec.keys.length||!spec.keys.every(k=>Object.hasOwn(evidence,k)))return hold(spec.prefix+'_OBSERVATION_SHAPE');
  // Snapshot separately supplied evidence before asynchronous readback. The
  // observer cannot substitute persisted entries, context, head or phase.
  const snapshot=structuredClone(evidence);
  const after=await reader.read();
  if(after.status!=='HOSTED_JOURNAL_READBACK_REVIEW_ONLY'||after.head!==before.head||
     after.phase!==before.phase||JSON.stringify(after.entries)!==JSON.stringify(before.entries))return hold(spec.prefix+'_JOURNAL_CHANGED_DURING_OBSERVATION');
  const {readback,plan,observation,recovery}=snapshot;
  const frozen={context:c,entries:after.entries,readback,plan,observation};
  const verdict=spec.recovery?reviewFullGreenfieldJournalRecovery({frozen,recovery},clock()):reviewFullGreenfieldFrozenTransition(frozen,clock());
  if(verdict.status!==spec.expected)return hold(spec.evidenceFailure);
  return {status:spec.status,reason:spec.reason,head:after.head,phase:after.phase,...noAuthority};
 }catch{return hold('HOSTED_'+spec.prefix+'_OBSERVATION_FAILED');}
}

export async function reviewHostedGreenfieldRecovery(input={}){
 return reviewPersisted(input,{
  prefix:'RECOVERY',phase:'PROMOTED_FROZEN',phaseFailure:'RECOVERY_JOURNAL_NOT_FROZEN',
  keys:[...frozenKeys,'recovery'],recovery:true,expected:'REVIEW_FULL_GREENFIELD_JOURNALED_RECOVERY_ONLY',
  evidenceFailure:'FULL_GREENFIELD_RECOVERY_EVIDENCE_HOLD',status:'REVIEW_HOSTED_FULL_GREENFIELD_RECOVERY_ONLY',
  reason:'PERSISTED_JOURNAL_AND_FULL_RECOVERY_EVIDENCE_MATCH'
 });
}

/** Explicit action selects exactly one persisted phase; no implicit fallback. */
export async function reviewHostedGreenfieldFrozenTransition(input={}){
 const transition=input?.transition;
 if(typeof transition!=='string'||!Object.hasOwn(transitions,transition))return hold('HOSTED_TRANSITION_INVALID');
 return reviewPersisted(input,{
  ...transitions[transition],prefix:'TRANSITION',phaseFailure:'TRANSITION_JOURNAL_PHASE_DRIFT',
  keys:frozenKeys,recovery:false,evidenceFailure:'FULL_GREENFIELD_TRANSITION_EVIDENCE_HOLD',
  reason:'PERSISTED_JOURNAL_AND_FULL_Q1_EVIDENCE_MATCH'
 });
}
