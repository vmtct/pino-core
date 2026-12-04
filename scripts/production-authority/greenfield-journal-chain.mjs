// PAP-1017: shared exact-context journal receipt validation, no authority.
import {q1JournalReceiptDigest} from './fresh-d1-operator-journal.mjs';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/,sha=/^[a-f0-9]{40}$/,hash=/^[a-f0-9]{64}$/;
const phases=['PREPARED','FROZEN','ARMED','PROMOTION_ATTEMPTED','PROMOTED_FROZEN','REOPEN_AUTHORIZED','REOPEN_ATTEMPTED','REOPENED','POST_REOPEN_VERIFIED'];
export const JOURNAL_PHASE_COUNT=phases.length;
const contextKeys=['mode','mediaBindingPolicy','sourceSha','manifestHash','windowId','oldDb','candidateDb','oldVersion','oldDeployment','candidateVersion','authorizationHash','runId','runAttempt','windowStart','windowEnd'];
const extra=[
 [],['fenceEvidenceHash','zeroWrites'],['fenceEvidenceHash'],[],
 ['candidateDeployment','previousDeployment','frozenReadbackHash','zeroWrites'],
 ['candidateDeployment','reopenAuthorizationHash','frozenReadbackHash','acknowledgedForwardOnly'],
 ['candidateDeployment','reopenAuthorizationHash'],
 ['candidateDeployment','reopenAuthorizationHash','reopenReadbackHash'],
 ['candidateDeployment','reopenReadbackHash','smokeEvidenceHash','authenticatedSmoke','negativeAcl','integrity']
];
const need=(x,r)=>{if(!x)throw Error(r);};
const time=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(Date.parse(x)).toISOString()===x?Date.parse(x):NaN;
export const canonical=x=>JSON.stringify(Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])));
export function validateContext(c){
 need(c&&Object.getPrototypeOf(c)===Object.prototype,'JOURNAL_CONTEXT_INVALID');
 need(c.mode==='FULL_GREENFIELD'&&c.mediaBindingPolicy==='RETAIN_PUBLIC_MEDIA'&&c.oldDb==='2f26900d-ffa0-40aa-9d4e-01b72eb4bd71'&&c.candidateDb==='b7c0f18c-afc2-4f2c-beed-949838d9bbfd','JOURNAL_TARGET_DRIFT');
 need(Object.keys(c).length===contextKeys.length&&contextKeys.every(k=>Object.hasOwn(c,k))&&typeof c.sourceSha==='string'&&sha.test(c.sourceSha)&&typeof c.manifestHash==='string'&&hash.test(c.manifestHash)&&typeof c.authorizationHash==='string'&&hash.test(c.authorizationHash)&&Number.isSafeInteger(c.runId)&&c.runId>0&&c.runAttempt===1&&time(c.windowStart)<time(c.windowEnd),'JOURNAL_CONTEXT_INVALID');
 const ids=[c.windowId,c.oldVersion,c.oldDeployment,c.candidateVersion,c.oldDb,c.candidateDb];
 need(ids.every(v=>typeof v==='string'&&uuid.test(v))&&new Set(ids).size===ids.length,'JOURNAL_IDENTITY_ALIAS');
}
export function validateChain(c,entries){
 validateContext(c);
 need(Array.isArray(entries)&&entries.length<=phases.length,'JOURNAL_OVERFLOW');
 let previous=null;
 for(const [i,e] of entries.entries()){
  const keys=[...contextKeys,'phase','sequence','at','previousReceiptHash','receiptHash',...extra[i]];
  need(e&&Object.keys(e).length===keys.length&&keys.every(k=>Object.hasOwn(e,k))&&contextKeys.every(k=>e[k]===c[k])&&e.sequence===i+1&&e.phase===phases[i]&&e.previousReceiptHash===(previous?.receiptHash??null)&&q1JournalReceiptDigest(e)===e.receiptHash&&hash.test(e.receiptHash)&&Number.isFinite(time(e.at))&&(!previous||time(previous.at)<=time(e.at)),'JOURNAL_CHAIN_DRIFT');
  if(i===0)need(time(e.at)<time(c.windowEnd),'JOURNAL_PREPARE_TIME_DRIFT');
  if(i>=1&&i<=7)need(time(c.windowStart)<=time(e.at)&&time(e.at)<time(c.windowEnd),'JOURNAL_WINDOW_DRIFT');
  if(i===1)need(hash.test(e.fenceEvidenceHash)&&e.zeroWrites===true,'JOURNAL_FREEZE_PROOF_MISSING');
  if(i===2)need(e.fenceEvidenceHash===entries[1].fenceEvidenceHash,'JOURNAL_ARM_DRIFT');
  if(i===4)need(uuid.test(e.candidateDeployment)&&![c.windowId,c.oldVersion,c.oldDeployment,c.candidateVersion,c.oldDb,c.candidateDb].includes(e.candidateDeployment)&&e.previousDeployment===c.oldDeployment&&hash.test(e.frozenReadbackHash)&&e.zeroWrites===true,'JOURNAL_PROMOTION_PROOF_MISSING');
  if(i>=5)need(e.candidateDeployment===entries[4].candidateDeployment,'JOURNAL_CANDIDATE_DEPLOYMENT_DRIFT');
  if(i===5)need(hash.test(e.reopenAuthorizationHash)&&e.reopenAuthorizationHash!==c.authorizationHash&&e.frozenReadbackHash===entries[4].frozenReadbackHash&&e.acknowledgedForwardOnly===true,'JOURNAL_REOPEN_AUTHORITY_DRIFT');
  if(i===6||i===7)need(e.reopenAuthorizationHash===entries[5].reopenAuthorizationHash,'JOURNAL_REOPEN_ATTEMPT_DRIFT');
  if(i===7)need(hash.test(e.reopenReadbackHash),'JOURNAL_REOPEN_READBACK_MISSING');
  if(i===8)need(e.reopenReadbackHash===entries[7].reopenReadbackHash&&hash.test(e.smokeEvidenceHash)&&e.authenticatedSmoke==='PASS'&&e.negativeAcl==='PASS'&&e.integrity==='PASS','JOURNAL_TERMINAL_PROOF_MISSING');
  previous=e;
 }
 return previous?.receiptHash??null;
}
export function sealGreenfieldJournalReceipt(context,entries,phase,at,fields={}){
 validateContext(context);
 const previousReceiptHash=validateChain(context,entries),sequence=entries.length+1;
 need(phases[sequence-1]===phase&&fields&&Object.keys(fields).length===extra[sequence-1].length&&extra[sequence-1].every(k=>Object.hasOwn(fields,k)),'JOURNAL_NEXT_PHASE_DRIFT');
 const receipt={...context,phase,sequence,at,previousReceiptHash,...fields};
 receipt.receiptHash=q1JournalReceiptDigest(receipt);
 validateChain(context,[...entries,receipt]);return receipt;
}
