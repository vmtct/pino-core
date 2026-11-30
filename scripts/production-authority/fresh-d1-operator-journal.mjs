import {verifyFreshSchema} from './fresh-d1-preflight.mjs';
import {checkQ1Window,reviewQ1Recovery,reviewFullGreenfieldQ1Window,reviewFullGreenfieldQ1Recovery} from './fresh-d1-q1-window.mjs';
// PAP-1017 / PLT-RELEASE. Offline journal consistency review only.
// Inputs must be independently authenticated elsewhere. Never executes a transition.
import {createHash} from 'node:crypto';
const sha=/^[0-9a-f]{40}$/;
const hash=/^[0-9a-f]{64}$/;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const valid=(r,x)=>typeof x==='string'&&r.test(x);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const time=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(Date.parse(x)).toISOString()===x?Date.parse(x):NaN;
const phases=['PREPARED','FROZEN','ARMED','PROMOTION_ATTEMPTED','PROMOTED_FROZEN','REOPEN_AUTHORIZED','REOPEN_ATTEMPTED','REOPENED','POST_REOPEN_VERIFIED'];
const status=['REVIEW_FREEZE_ONLY','REVIEW_ARM_ONLY','REVIEW_PROMOTION_ONLY','HOLD','REVIEW_REOPEN_ONLY','REVIEW_REOPEN_EXECUTION_ONLY','HOLD','REVIEW_POST_REOPEN_ONLY','REVIEW_TERMINAL_RECEIPT_ONLY'];
const fields=['sourceSha','manifestHash','windowId','oldDb','candidateDb','oldVersion','oldDeployment','candidateVersion','authorizationHash','runId','runAttempt','windowStart','windowEnd'];
const fullMode='FULL_GREENFIELD';
const receiptFields=new Set([...fields,'mode','mediaBindingPolicy','phase','sequence','at','previousReceiptHash','receiptHash','fenceEvidenceHash','zeroWrites','candidateDeployment','previousDeployment','frozenReadbackHash','reopenAuthorizationHash','acknowledgedForwardOnly','reopenReadbackHash','smokeEvidenceHash','authenticatedSmoke','negativeAcl','integrity']);
/** Canonical flat receipt content digest; not a signature or proof of origin. */
export function q1JournalReceiptDigest(entry){
  if(!obj(entry)||Object.getPrototypeOf(entry)!==Object.prototype)return null;
  const keys=Object.keys(entry).filter(k=>k!=='receiptHash').sort();
  if(keys.some(k=>!receiptFields.has(k)||!(entry[k]===null||typeof entry[k]==='string'||typeof entry[k]==='boolean'||Number.isSafeInteger(entry[k]))))return null;
  if(entry.mode===fullMode?entry.mediaBindingPolicy!=='RETAIN_PUBLIC_MEDIA':entry.mode!==undefined||entry.mediaBindingPolicy!==undefined)return null;
  const domain=entry.mode===fullMode?'PINO-Q1-FULL-GREENFIELD-JOURNAL-V1\n':'PINO-Q1-JOURNAL-V1\n';
  return createHash('sha256').update(domain+JSON.stringify(keys.map(k=>[k,entry[k]])),'utf8').digest('hex');
}
export function reviewQ1Journal(context,entries,readback,now){return reviewJournal(context,entries,readback,now,false);}
function reviewJournal(context, entries, readback, now, greenfield){
  const result=(state,reason,phase=null)=>({status:state,reason,phase,releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false,downstreamPass:false});
  const hold=(reason,phase)=>result('HOLD',reason,phase);
  if(!obj(context)||!obj(readback)||!Array.isArray(entries)||!entries.length||entries.length>phases.length)return hold('JOURNAL_SHAPE');
  const c=context;
  if(greenfield?(c.mode!==fullMode||readback.mode!==fullMode||c.mediaBindingPolicy!=='RETAIN_PUBLIC_MEDIA'||readback.mediaBindingPolicy!==c.mediaBindingPolicy):(c.mode!==undefined||readback.mode!==undefined||c.mediaBindingPolicy!==undefined||readback.mediaBindingPolicy!==undefined))return hold('JOURNAL_MODE_DRIFT');
  if(!valid(sha,c.sourceSha)||!valid(hash,c.manifestHash)||!valid(hash,c.authorizationHash)||
    ![c.windowId,c.oldDb,c.candidateDb,c.oldVersion,c.oldDeployment,c.candidateVersion].every(x=>valid(uuid,x))||
    c.oldDb===c.candidateDb||c.oldVersion===c.candidateVersion||
    !Number.isSafeInteger(c.runId)||c.runId<1||!Number.isSafeInteger(c.runAttempt)||c.runAttempt<1||
    !(time(c.windowStart)<time(c.windowEnd)))return hold('CONTEXT_INVALID');
  const n=time(now), observed=time(readback.observedAt);
  if(!Number.isFinite(n)||!(observed<=n&&n-observed<=60000)||!fields.every(k=>readback[k]===c[k])||readback.currentMain!==c.sourceSha)
    return hold('READBACK_DRIFT_OR_STALE');
  let previous=null;const seen=new Set();let deployment=null;
  for(let i=0;i<entries.length;i++){
    const e=entries[i];
    if(!obj(e)||e.mode!==c.mode||e.mediaBindingPolicy!==c.mediaBindingPolicy||e.sequence!==i+1||e.phase!==phases[i]||!fields.every(k=>e[k]===c[k])||
      !valid(hash,e.receiptHash)||q1JournalReceiptDigest(e)!==e.receiptHash||seen.has(e.receiptHash)||e.previousReceiptHash!==(previous?.receiptHash??null)||
      !(time(e.at)<=observed)||previous&&!(time(previous.at)<=time(e.at)))return hold('JOURNAL_CHAIN_INVALID');
    // Content integrity is necessary but origin and latest head must still be independently authenticated.
    seen.add(e.receiptHash);
    if(i>=1&&i<=7&&!(time(c.windowStart)<=time(e.at)&&time(e.at)<time(c.windowEnd)))return hold('WINDOW_DRIFT',e.phase);
    if(i===1&&(!valid(hash,e.fenceEvidenceHash)||e.zeroWrites!==true))return hold('FREEZE_PROOF_MISSING',e.phase);
    if(i===2&&e.fenceEvidenceHash!==entries[1].fenceEvidenceHash)return hold('ARM_FENCE_DRIFT',e.phase);
    if(i===4){
      if(!valid(uuid,e.candidateDeployment)||e.candidateDeployment===c.oldDeployment||e.previousDeployment!==c.oldDeployment||
        !valid(hash,e.frozenReadbackHash)||e.zeroWrites!==true)return hold('PROMOTION_READBACK_MISSING',e.phase);
      deployment=e.candidateDeployment;
    }
    if(i>=4&&e.candidateDeployment!==deployment)return hold('CANDIDATE_DEPLOYMENT_DRIFT',e.phase);
    if(i===5&&(!valid(hash,e.reopenAuthorizationHash)||e.reopenAuthorizationHash===c.authorizationHash||e.frozenReadbackHash!==entries[4].frozenReadbackHash||
      e.acknowledgedForwardOnly!==true))return hold('REOPEN_AUTHORITY_UNPROVEN',e.phase);
    if(i===6&&e.reopenAuthorizationHash!==entries[5].reopenAuthorizationHash)return hold('REOPEN_ATTEMPT_DRIFT',e.phase);
    if(i===7&&(!valid(hash,e.reopenReadbackHash)||e.reopenAuthorizationHash!==entries[5].reopenAuthorizationHash))return hold('REOPEN_READBACK_MISSING',e.phase);
    if(i===8&&(!valid(hash,e.smokeEvidenceHash)||e.reopenReadbackHash!==entries[7].reopenReadbackHash||
      e.authenticatedSmoke!=='PASS'||e.negativeAcl!=='PASS'||e.integrity!=='PASS'))return hold('TERMINAL_SMOKE_UNPROVEN',e.phase);
    previous=e;
  }
  const i=entries.length-1, phase=phases[i];
  if(readback.latestReceiptHash!==previous.receiptHash)return hold('LATEST_RECEIPT_DRIFT',phase);
  // An attempted but unconfirmed provider operation is never safe to replay.
  if(i===3||i===6)return hold('ATTEMPT_OUTCOME_REQUIRES_READBACK',phase);
  if(i<=2&&(readback.activeDb!==c.oldDb||readback.activeVersion!==c.oldVersion||readback.activeDeployment!==c.oldDeployment||readback.traffic!==100))
    return hold('OLD_BASELINE_DRIFT',phase);
  if(i>=4&&(readback.activeDb!==c.candidateDb||readback.activeVersion!==c.candidateVersion||readback.activeDeployment!==deployment||readback.traffic!==100))
    return hold('CANDIDATE_READBACK_DRIFT',phase);
  if(i>=1&&i<=5){
    if(!(time(c.windowStart)<=observed&&n<time(c.windowEnd))||readback.fenceActive!==true||
      readback.continuousFence!==true||readback.oldWrites!==0||readback.candidateWrites!==0||readback.externalEffects!==0||
      readback.fenceEvidenceHash!==entries[1].fenceEvidenceHash)return hold('CURRENT_FROZEN_PROOF_UNPROVEN',phase);
  }
  if(i===0&&n>=time(c.windowEnd))return hold('WINDOW_EXPIRED',phase);
  if(i>=7&&(readback.fenceActive!==false||readback.reopenReadbackHash!==entries[7].reopenReadbackHash))
    return hold('REOPEN_STATE_UNPROVEN',phase);
  if(i===8&&readback.smokeEvidenceHash!==entries[8].smokeEvidenceHash)return hold('SMOKE_READBACK_DRIFT',phase);
  return result(status[i],'JOURNAL_CONSISTENT_REVIEW_ONLY',phase);
}
/** Full Q1 proof must accompany journal review; neither alone is sufficient.
 * The readback and its evidence digest must come from an independently trusted producer.
 */
export function q1FrozenEvidenceDigest(plan,observation){
  const canonical=x=>{
    if(x===null||typeof x==='string'||typeof x==='boolean'||Number.isSafeInteger(x))return x;
    if(Array.isArray(x))return x.map(canonical);
    if(obj(x)&&Object.getPrototypeOf(x)===Object.prototype)
      return Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])]));
    throw new Error('Unsupported evidence value');
  };
  try{return createHash('sha256').update('PINO-Q1-FROZEN-EVIDENCE-V1\n'+JSON.stringify(canonical({plan,observation})),'utf8').digest('hex');}
  catch{return null;}
}
export function reviewQ1FrozenTransition(input,now){return reviewFrozen(input,now,false);}
/** Distinct profile, never consumed by legacy recovery/watchdog. */
export function reviewFullGreenfieldFrozenTransition(input,now){return reviewFrozen(input,now,true);}
function reviewFrozen({context,entries,readback,plan,observation}={},now,greenfield){
  const out=(status,reason)=>({status,reason,releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false,downstreamPass:false});
  const hold=reason=>out('HOLD',reason);
  const journal=reviewJournal(context,entries,readback,now,greenfield);
  const before=journal.phase==='ARMED'&&journal.status==='REVIEW_PROMOTION_ONLY';
  const authorized=journal.phase==='REOPEN_AUTHORIZED'&&journal.status==='REVIEW_REOPEN_EXECUTION_ONLY';
  const after=authorized||(journal.phase==='PROMOTED_FROZEN'&&journal.status==='REVIEW_REOPEN_ONLY');
  if(!before&&!after)return hold('JOURNAL_STAGE_NOT_ELIGIBLE');
  if(!obj(plan)||!obj(observation))return hold('Q1_EVIDENCE_MISSING');
  const c=context,r=readback,p=plan,o=observation;
  if(p.phase!==(before?'BEFORE_PROMOTION':'AFTER_PROMOTION_FROZEN')||
    p.coreSha!==c.sourceSha||p.runtimeManifestDigest!==c.manifestHash||p.windowId!==c.windowId||
    p.windowStart!==c.windowStart||p.windowEnd!==c.windowEnd||p.bindings?.['old-db']!==c.oldDb||
    p.bindings?.['candidate-db']!==c.candidateDb||p.frozenOldVersion!==c.oldVersion||
    p.frozenOldDeployment!==c.oldDeployment||p.candidateVersion!==c.candidateVersion||
    o.observedAt!==r.observedAt||o.activeDb!==r.activeDb||o.activeVersion!==r.activeVersion||
    o.activeDeployment!==r.activeDeployment||o.activeTraffic!==r.traffic||
    (after&&p.candidateDeployment!==entries[4]?.candidateDeployment))return hold('Q1_JOURNAL_CONTEXT_DRIFT');
  // The historical drain/arm/promotion receipts cannot be later than the live evidence they describe.
  if(!(time(o.drainedAt)<=time(entries[1]?.at)&&time(entries[1]?.at)<=time(entries[2]?.at))||
    (after&&!(time(entries[3]?.at)<=time(p.promotedAt)&&time(p.promotedAt)<=time(entries[4]?.at))))
    return hold('Q1_JOURNAL_TIME_DRIFT');
  const q1=greenfield?reviewFullGreenfieldQ1Window(p,o,now):checkQ1Window(p,o,now);
  const expected=greenfield?(before?'REVIEW_FULL_GREENFIELD_PROMOTION_ONLY':'REVIEW_FULL_GREENFIELD_REOPEN_ONLY'):(before?'REVIEW_PROMOTION_ONLY':'REVIEW_REOPEN_ONLY');
  if(q1.status!==expected)return hold('Q1_FULL_EVIDENCE_UNPROVEN');
  const digest=q1FrozenEvidenceDigest(p,o);
  if(!valid(hash,digest)||digest!==r.currentQ1EvidenceHash)return hold('Q1_EVIDENCE_DIGEST_DRIFT');
  if(authorized&&(r.reopenAuthorizationHash!==entries[5].reopenAuthorizationHash||r.reopenAuthorizationReceiptHash!==entries[5].receiptHash))return hold('REOPEN_AUTHORITY_READBACK_DRIFT');
  return out(authorized?(greenfield?'REVIEW_FULL_GREENFIELD_REOPEN_EXECUTION_ONLY':'REVIEW_REOPEN_EXECUTION_ONLY'):q1.status,'JOURNAL_AND_FULL_Q1_CONSISTENT_REVIEW_ONLY');
}
/** Review dispatch only: caller must authenticate original run intent and immutable marker.
 * No legacy fallback for missing mode, even when a legacy-looking receipt exists.
 */
export function reviewQ1Watchdog({intent,marker,readback,terminalReceipt,frozen}={},now){
 const result=(status,reason)=>({status,reason,releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false,downstreamPass:false,clearRecoveryHold:false});
 const hold=reason=>result('HOLD',reason);
 if(!obj(intent)||!obj(marker)||!obj(readback))return hold('MODE_EVIDENCE_MISSING');
 if(!['LEGACY_SAME_D1','FRESH_D1'].includes(intent.mode)||marker.mode!==intent.mode||readback.mode!==intent.mode)return hold('MODE_DRIFT');
 const keys=['sourceSha','runId','runAttempt','authorizationHash','oldDb','candidateDb','oldVersion','oldDeployment','candidateVersion'];
 if(!valid(sha,intent.sourceSha)||!valid(hash,intent.authorizationHash)||!Number.isSafeInteger(intent.runId)||intent.runId<1||
    !Number.isSafeInteger(intent.runAttempt)||intent.runAttempt<1||
    ![intent.oldDb,intent.candidateDb,intent.oldVersion,intent.oldDeployment,intent.candidateVersion].every(x=>valid(uuid,x))||
    intent.oldVersion===intent.candidateVersion||!keys.every(k=>marker[k]===intent[k]&&readback[k]===intent[k]))return hold('RUN_CONTEXT_DRIFT');
 if(!valid(hash,marker.markerHash)||readback.markerHash!==marker.markerHash||!(time(readback.observedAt)<=time(now)&&time(now)-time(readback.observedAt)<=60000))return hold('MARKER_READBACK_DRIFT');
 if(intent.mode==='LEGACY_SAME_D1'){
    if(intent.oldDb!==intent.candidateDb||readback.oldVersionDb!==intent.oldDb||readback.candidateVersionDb!==intent.oldDb)return hold('LEGACY_DB_DRIFT');
    return result('REVIEW_LEGACY_PATH_ONLY','EXPLICIT_SAME_D1_CONTEXT');
 }
 if(intent.oldDb===intent.candidateDb||readback.oldVersionDb!==intent.oldDb||readback.candidateVersionDb!==intent.candidateDb)return hold('FRESH_DB_DRIFT');
 if(terminalReceipt!=null)return hold('FRESH_TERMINAL_REQUIRES_SEPARATE_RECONCILIATION');
 if(!obj(frozen)||!obj(frozen.context)||!obj(frozen.readback)||!keys.every(k=>frozen.context[k]===intent[k])||
    frozen.readback.observedAt!==readback.observedAt||frozen.readback.activeDb!==readback.activeDb||
    frozen.readback.activeDeployment!==readback.activeDeployment||frozen.readback.activeVersion!==readback.activeVersion||
    frozen.readback.traffic!==readback.traffic)return hold('FRESH_JOURNAL_CONTEXT_DRIFT');
 const r=reviewQ1FrozenTransition(frozen,now);
 if(r.status==='REVIEW_PROMOTION_ONLY')return result('REVIEW_BASELINE_ONLY','FROZEN_PRE_PROMOTION_REVIEW');
 if(r.status==='REVIEW_REOPEN_ONLY')return result('REVIEW_FROZEN_RECOVERY_EVIDENCE_ONLY','FROZEN_POST_PROMOTION_REVIEW');
 return hold('FRESH_RECOVERY_REQUIRES_RECONCILIATION');
}
/** Review-only schema evidence extension for a current exact source manifest.
 * Expected inventory is independently generated from the current canonical source.
 * No data access, migration or release authority.
 */
export function reviewQ1BlankSchema({source,expected,observed,current}={}){
 const hold=reason=>({status:'HOLD',reason,releaseAuthorized:false});
 if(!obj(source)||!obj(expected)||!obj(observed)||!obj(current))return hold('SCHEMA_INPUT_MISSING');
 if(!valid(sha,current.sha)||!valid(sha,current.migrationTree)||!valid(hash,current.digest)||
    !Number.isSafeInteger(current.schemaEpoch)||current.schemaEpoch<1||
    !Number.isSafeInteger(current.authEpoch)||current.authEpoch<1)return hold('CURRENT_SOURCE_INVALID');
 const keys=['sha','migrationTree','digest','schemaEpoch','authEpoch'];
 if(!keys.every(k=>source[k]===current[k]&&expected[k]===current[k]&&observed[k]===current[k]))
   return hold('SCHEMA_SOURCE_OR_EPOCH_DRIFT');
 if(!Array.isArray(current.names)||!Array.isArray(source.names)||
    JSON.stringify(source.names)!==JSON.stringify(current.names))return hold('SCHEMA_INVENTORY_DRIFT');
 const base=verifyFreshSchema(source,expected,observed);
 if(base.status!=='PASS_SCHEMA_ONLY')return hold('BASE_SCHEMA_UNPROVEN');
 // MIG-0214 creates temporary support-session persistence, not retained login identity.
 if(current.names.includes('0214_person_view_support_sessions.sql')&&
   (observed.counts?.access_person_view_sessions!==0||observed.carriedSupportSessionCount!==0))
    return hold('SUPPORT_SESSION_NOT_BLANK_OR_UNPROVEN');
 return {status:'REVIEW_SCHEMA_ONLY',reason:'SCHEMA_EVIDENCE_CONSISTENT',releaseAuthorized:false};
}
/** Offline terminal consistency review, not a receipt emitter or release authority. */
export function reviewQ1Terminal(input,now){return reviewTerminal(input,now,false);}
export function reviewFullGreenfieldTerminal(input,now){return reviewTerminal(input,now,true);}
function reviewTerminal({context,entries,readback,terminal}={},now,greenfield){
 const result=(status,reason)=>({status,reason,releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false,downstreamPass:false,clearRecoveryHold:false});
 const hold=reason=>result('HOLD',reason);
 const j=reviewJournal(context,entries,readback,now,greenfield);
 if(j.status!=='REVIEW_TERMINAL_RECEIPT_ONLY'||j.phase!=='POST_REOPEN_VERIFIED')return hold('TERMINAL_JOURNAL_UNPROVEN');
 const c=context,r=readback,e=entries[8],reopen=entries[7],a=entries[5];
 if(!obj(terminal)||terminal.kind!==(greenfield?'FULL_GREENFIELD_TERMINAL_REVIEW_V1':'FRESH_D1_TERMINAL_REVIEW_V1')||terminal.mode!==(greenfield?fullMode:'FRESH_D1')||
    !fields.every(k=>terminal[k]===c[k])||terminal.journalHead!==e.receiptHash||
    terminal.candidateDeployment!==r.activeDeployment||terminal.reopenAuthorizationHash!==a.reopenAuthorizationHash||
    terminal.reopenReadbackHash!==reopen.reopenReadbackHash||terminal.smokeEvidenceHash!==e.smokeEvidenceHash||
    terminal.unresolvedRecoveryCount!==0||r.unresolvedRecoveryCount!==0)return hold('TERMINAL_CONTEXT_DRIFT');
 if(terminal.servingDb!==c.candidateDb||terminal.servingVersion!==c.candidateVersion||
    terminal.traffic!==100||terminal.observedAt!==r.observedAt||terminal.fenceActive!==false)
   return hold('TERMINAL_SERVING_DRIFT');
 const kinds=greenfield?['authenticatedSmoke','negativeAcl','integrity','bindingPerimeter','founderBootstrap','staffRegistration','mediaDelivery','r2Retention']:['authenticatedSmoke','negativeAcl','integrity','bindingPerimeter','loginContinuity'];
 if(!obj(terminal.evidence)||Object.keys(terminal.evidence).length!==kinds.length)return hold('TERMINAL_EVIDENCE_MISSING');
 for(const kind of kinds){
   const proof=terminal.evidence[kind];
   if(!obj(proof)||(greenfield&&(proof.mode!==fullMode||proof.mediaBindingPolicy!==c.mediaBindingPolicy))||proof.status!=='PASS'||proof.sourceSha!==c.sourceSha||proof.manifestHash!==c.manifestHash||
      proof.windowId!==c.windowId||proof.runId!==c.runId||proof.runAttempt!==c.runAttempt||
      proof.candidateDb!==c.candidateDb||proof.candidateVersion!==c.candidateVersion||
      proof.candidateDeployment!==r.activeDeployment||!valid(hash,proof.hash)||
      !(time(reopen.at)<=time(proof.completedAt)&&time(proof.completedAt)<=time(e.at)))
     return hold('POST_REOPEN_EVIDENCE_UNPROVEN:'+kind);
 }
 if(greenfield&&(terminal.mediaBindingPolicy!==c.mediaBindingPolicy||terminal.retainAllR2!==true||readback.retainAllR2!==true||readback.deletedBucketCount!==0||readback.deletedObjectCount!==0))return hold('R2_RETENTION_UNPROVEN');
 const digest=q1FrozenEvidenceDigest(terminal.evidence,{kind:greenfield?'FULL_GREENFIELD_POST_REOPEN_EVIDENCE_V1':'POST_REOPEN_EVIDENCE_V1'});
 if(!valid(hash,digest)||digest!==terminal.smokeEvidenceHash||digest!==r.smokeEvidenceHash)
   return hold('TERMINAL_EVIDENCE_DIGEST_DRIFT');
 return result(greenfield?'REVIEW_FULL_GREENFIELD_TERMINAL_ONLY':'REVIEW_TERMINAL_CONSISTENCY_ONLY','TERMINAL_EVIDENCE_MATCHED_NO_AUTHORITY');
}
/** B1 aggregate-only consistency review. Independently authenticated inventory and proof
 * producers remain required. No eligibility inference, credentials, or account operations.
 * Each scope counts distinct principals locally; never sum overlapping scopes globally.
 */
export function reviewB1Aggregate({expected,observed}={},now){
 const hold=reason=>({status:'HOLD',reason,releaseAuthorized:false});
 const scopes=['FOUNDER','STAFF_MANAGER','PINER'];
 const count=x=>Number.isSafeInteger(x)&&x>=0;
 if(!obj(expected)||!obj(observed)||!Array.isArray(expected.scopes)||!Array.isArray(observed.scopes)||
    !valid(hash,expected.inventoryHash)||observed.inventoryHash!==expected.inventoryHash||
    expected.scopes.length!==scopes.length||observed.scopes.length!==scopes.length||
    new Set(expected.scopes.map(s=>s?.scope)).size!==scopes.length||
    new Set(observed.scopes.map(s=>s?.scope)).size!==scopes.length)return hold('B1_INVENTORY_UNPROVEN');
 const n=time(now), start=time(expected.notBefore);
 if(!Number.isFinite(n)||!(start<=n))return hold('B1_TIME_INVALID');
 for(const scope of scopes){
   const p=expected.scopes.find(s=>s?.scope===scope),o=observed.scopes.find(s=>s?.scope===scope);
   if(!obj(p)||!obj(o)||!valid(sha,p.sourceSha)||!valid(uuid,p.deploymentId)||
      !valid(hash,p.principalSetDigest)||!valid(hash,p.entitlementDigest)||
      !['sourceSha','deploymentId','principalSetDigest','entitlementDigest'].every(k=>o[k]===p[k])||
      !valid(hash,o.proofHash)||!(start<=time(o.observedAt)&&time(o.observedAt)<=n))
     return hold('B1_SCOPE_EVIDENCE_DRIFT:'+scope);
   if(!count(p.total)||!count(o.total)||o.total!==p.total||!count(o.verified)||o.verified!==o.total||
      o.unresolved!==0||o.ambiguous!==0||o.missing!==0||o.duplicate!==0||
      o.entitlementMismatch!==0||o.newVerificationRequired!==0||
      (scope==='FOUNDER'&&o.total<1))return hold('B1_COVERAGE_UNPROVEN:'+scope);
   if(!Array.isArray(p.methods)||!Array.isArray(o.methods)||
      p.methods.some(m=>typeof m!=='string'||!m||m.length>64)||
      new Set(p.methods).size!==p.methods.length||o.methods.length!==p.methods.length||
      new Set(o.methods.map(m=>m?.method)).size!==p.methods.length)return hold('B1_METHOD_INVENTORY_DRIFT:'+scope);
   let total=0;
   for(const method of p.methods){
     const m=o.methods.find(v=>v?.method===method);
     if(!obj(m)||!count(m.count)||!count(m.verified)||m.count!==m.verified||
        m.unsupported!==0||!valid(hash,m.proofHash))return hold('B1_METHOD_UNPROVEN:'+scope);
     total+=m.count;
     if(!count(total))return hold('B1_COUNT_OVERFLOW:'+scope);
   }
   if(total!==o.total)return hold('B1_METHOD_COUNT_DRIFT:'+scope);
 }
 return {status:'REVIEW_B1_AGGREGATE_ONLY',reason:'B1_COUNTS_CONSISTENT_NO_AUTHORITY',releaseAuthorized:false};
}
/** Recovery review must refer to the same journaled attempt and full frozen evidence.
 * A matching classifier result is not rollback authority. */
export function reviewQ1JournalRecovery(input,now){return reviewJournalRecovery(input,now,false);}
export function reviewFullGreenfieldJournalRecovery(input,now){return reviewJournalRecovery(input,now,true);}
function reviewJournalRecovery({frozen,recovery}={},now,greenfield){
 const out=(status,reason)=>({status,reason,releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false,downstreamPass:false,clearRecoveryHold:false});
 const hold=reason=>out('HOLD',reason);
 if(!obj(frozen)||!obj(recovery))return hold('RECOVERY_INPUT_MISSING');
  const f=greenfield?reviewFullGreenfieldFrozenTransition(frozen,now):reviewQ1FrozenTransition(frozen,now);
  if(f.status!==(greenfield?'REVIEW_FULL_GREENFIELD_REOPEN_ONLY':'REVIEW_REOPEN_ONLY'))return hold('RECOVERY_JOURNAL_NOT_FROZEN');
 const {context:c,entries,readback:r}=frozen;
 const run=recovery.run,arm=recovery.armed;
 if(!obj(run)||!obj(arm)||run.id!==c.runId||run.attempt!==c.runAttempt||run.authorizationHash!==c.authorizationHash||
    arm.armedAt!==entries[2].at||run.prePromotionEvidenceHash!==entries[2].fenceEvidenceHash||
    run.postPromotionFenceEvidenceHash!==entries[4].frozenReadbackHash)return hold('RECOVERY_ATTEMPT_DRIFT');
 if(q1FrozenEvidenceDigest(recovery.plan,recovery.observation)!==r.currentQ1EvidenceHash)
    return hold('RECOVERY_FROZEN_EVIDENCE_DRIFT');
 const digest=q1FrozenEvidenceDigest(recovery,{kind:greenfield?'FULL_GREENFIELD_Q1_JOURNALED_RECOVERY_V1':'Q1_JOURNALED_RECOVERY_V1',journalHead:r.latestReceiptHash});
 if(!valid(hash,digest)||digest!==r.currentRecoveryEvidenceHash)return hold('RECOVERY_READBACK_DIGEST_DRIFT');
  const verdict=greenfield?reviewFullGreenfieldQ1Recovery(recovery,now):reviewQ1Recovery(recovery,now);
  if(verdict.status!==(greenfield?'REVIEW_FULL_GREENFIELD_RESTORE_ONLY':'REVIEW_RESTORE_ONLY'))return hold('RECOVERY_CLASSIFIER_HOLD');
  return out(greenfield?'REVIEW_FULL_GREENFIELD_JOURNALED_RECOVERY_ONLY':'REVIEW_JOURNALED_RECOVERY_ONLY','SAME_ATTEMPT_FROZEN_RECOVERY_CONSISTENT_NO_AUTHORITY');
}
