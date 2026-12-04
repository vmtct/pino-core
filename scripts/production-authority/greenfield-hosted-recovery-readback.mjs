// PAP-1017: read-only hosted recovery composition. The protected caller must
// authenticate the dedicated bucket capability, original context and evidence
// producer. No provider mutation, journal append, replay or authority here.
import {openHostedGreenfieldJournalReader} from './greenfield-hosted-journal-store.mjs';
import {validateContext} from './greenfield-journal-chain.mjs';
import {reviewFullGreenfieldJournalRecovery} from './fresh-d1-operator-journal.mjs';

const noAuthority=Object.freeze({releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false,deployable:false,downstreamPass:false,clearRecoveryHold:false,providerEvidenceVerified:false,hostedDurabilityVerified:false});
const hold=reason=>({status:'HOLD',reason,...noAuthority});
const keys=['readback','plan','observation','recovery'];
export async function reviewHostedGreenfieldRecovery({bucket,context,observe,clock=()=>new Date().toISOString()}={}){
 try{
  validateContext(context);
  if(typeof observe!=='function'||typeof clock!=='function')return hold('RECOVERY_OBSERVER_REQUIRED');
  const c=Object.freeze({...context});
  const reader=openHostedGreenfieldJournalReader(bucket,c);
  const before=await reader.read();
  if(before.status!=='HOSTED_JOURNAL_READBACK_REVIEW_ONLY')return hold('HOSTED_JOURNAL_READ_FAILED');
  // An attempted operation without a confirmed outcome must never be replayed
  // or classified as a proven frozen promotion.
  if(before.attemptOutcomeUnknown)return hold('ATTEMPT_OUTCOME_REQUIRES_INDEPENDENT_RECONCILIATION');
  if(before.phase!=='PROMOTED_FROZEN')return hold('RECOVERY_JOURNAL_NOT_FROZEN');
  const evidence=await observe(Object.freeze({context:c,head:before.head,phase:before.phase}));
  if(!evidence||Object.getPrototypeOf(evidence)!==Object.prototype||
     Object.keys(evidence).length!==keys.length||!keys.every(k=>Object.hasOwn(evidence,k)))return hold('RECOVERY_OBSERVATION_SHAPE');
  // Snapshot provider evidence before any later asynchronous reads. A caller
  // cannot supply or substitute persisted entries, journal context or head.
  const snapshot=structuredClone(evidence);
  const after=await reader.read();
  if(after.status!=='HOSTED_JOURNAL_READBACK_REVIEW_ONLY'||after.head!==before.head||
     after.phase!==before.phase||JSON.stringify(after.entries)!==JSON.stringify(before.entries))return hold('RECOVERY_JOURNAL_CHANGED_DURING_OBSERVATION');
  const {readback,plan,observation,recovery}=snapshot;
  const verdict=reviewFullGreenfieldJournalRecovery({frozen:{context:c,entries:after.entries,readback,plan,observation},recovery},clock());
  if(verdict.status!=='REVIEW_FULL_GREENFIELD_JOURNALED_RECOVERY_ONLY')return hold('FULL_GREENFIELD_RECOVERY_EVIDENCE_HOLD');
  return {status:'REVIEW_HOSTED_FULL_GREENFIELD_RECOVERY_ONLY',reason:'PERSISTED_JOURNAL_AND_FULL_RECOVERY_EVIDENCE_MATCH',head:after.head,phase:after.phase,...noAuthority};
 }catch{return hold('HOSTED_RECOVERY_OBSERVATION_FAILED');}
}
