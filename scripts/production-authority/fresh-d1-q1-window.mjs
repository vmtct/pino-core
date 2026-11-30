import {classifyFreshD1Recovery,classifyFullGreenfieldRecovery} from './fresh-d1-recovery-contract.mjs';
// PAP-1017 / PLT-RELEASE. Offline Q1 evidence consistency only.
// This does not authenticate evidence producers, control any writer, or authorize release.
export const Q1_CATEGORIES = Object.freeze(['RPC','HTTP','SCHEDULED','QUEUE','DIRECT_D1','DDL','MEDIA','EXTERNAL']);
const mandatory = ['RPC','HTTP','SCHEDULED','DIRECT_D1','DDL','MEDIA','EXTERNAL'];
const retainedResources = ['old-db','candidate-db','legacy-media','staff-documents','candidate-member-media'];
const greenfieldResources = [...retainedResources,'candidate-staff-documents'];
const greenfieldMode='FULL_GREENFIELD';
const effectKinds = ['ACCESS_KV','ACCESS_POLICY','OUTBOUND_EMAIL','EXTERNAL_BOUNDARY'];
const sha=/^[a-f0-9]{40}$/;
const hash=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const bucket=/^[a-z0-9][a-z0-9-]{1,62}$/;
const id=/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/;
const valid=(re,x)=>typeof x==='string'&&re.test(x);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const distinct=x=>new Set(x).size===x.length;
const eqSet=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&distinct(a)&&distinct(b)&&a.length===b.length&&a.every(x=>b.includes(x));
const instant=x=>{
  if(typeof x!=='string')return NaN;
  const n=Date.parse(x);return Number.isFinite(n)&&new Date(n).toISOString()===x?n:NaN;
};
const list=x=>Array.isArray(x)?x:[];
const exact=(a,b)=>typeof a==='string'&&a===b;
const result=(reasons,phase)=>({status:reasons.length?'HOLD':phase==='BEFORE_PROMOTION'?'REVIEW_PROMOTION_ONLY':'REVIEW_REOPEN_ONLY',reasons,releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false});

export function checkQ1Window(plan, observation, now) {
  return checkWindow(plan,observation,now,false);
}
/** Separate review profile: no legacy journal/watchdog or operator admission. */
export function reviewFullGreenfieldQ1Window(plan,observation,now){
  const r=checkWindow(plan,observation,now,true);
  return {...r,status:r.status==='HOLD'?'HOLD':r.status==='REVIEW_PROMOTION_ONLY'?'REVIEW_FULL_GREENFIELD_PROMOTION_ONLY':'REVIEW_FULL_GREENFIELD_REOPEN_ONLY'};
}
function checkWindow(plan, observation, now, greenfield) {
  if(!obj(plan)||!obj(observation))return result(['INVALID_INPUT']);
  const resources=greenfield?greenfieldResources:retainedResources;
  const p=plan,o=observation,reasons=[];
  const need=(ok,reason)=>{if(!ok)reasons.push(reason)};
  const before=p.phase==='BEFORE_PROMOTION',after=p.phase==='AFTER_PROMOTION_FROZEN';
  need(p.policy==='Q1'&&o.policy===p.policy&&(before||after)&&o.phase===p.phase,'POLICY_OR_PHASE_MISMATCH');
  need(greenfield?p.mode===greenfieldMode&&o.mode===greenfieldMode:(p.mode===undefined||p.mode==='FRESH_D1')&&o.mode===p.mode,'REVIEW_MODE_MISMATCH');
  need(valid(sha,p.coreSha)&&exact(o.coreSha,p.coreSha)&&exact(o.currentMain,p.coreSha),'SOURCE_DRIFT');
  need(valid(hash,p.runtimeManifestDigest)&&exact(o.runtimeManifestDigest,p.runtimeManifestDigest),'RUNTIME_MANIFEST_DRIFT');
  need(valid(hash,p.inventoryHash)&&exact(o.inventoryHash,p.inventoryHash)&&o.inventoryComplete===true,'INVENTORY_UNPROVEN');
  need(valid(hash,p.schemaDigest)&&exact(o.schemaDigest,p.schemaDigest)&&valid(hash,p.identityManifestDigest)&&exact(o.identityManifestDigest,p.identityManifestDigest),'MANIFEST_DRIFT');
  need(valid(uuid,p.windowId)&&exact(o.windowId,p.windowId),'WINDOW_ID_MISMATCH');
  const start=instant(p.windowStart),end=instant(p.windowEnd),at=instant(o.observedAt),n=instant(now);
  const fence=instant(o.fencedAt),drain=instant(o.drainedAt),promoted=instant(o.promotedAt),preflightStart=instant(p.preflightNotBefore);
  need(Number.isFinite(preflightStart)&&preflightStart<=start,'PREFLIGHT_BOUNDARY_INVALID');
  need(before?(p.promotedAt===null&&o.promotedAt===null):(after&&exact(o.promotedAt,p.promotedAt)&&drain<=promoted&&promoted<=at),'PROMOTION_ORDER_UNPROVEN');
  need(Number.isFinite(start)&&Number.isFinite(end)&&end>start&&start<=fence&&fence<=drain&&drain<=at&&at<=n&&n<end&&n-at<=60000,'WINDOW_EXPIRED_OR_OBSERVATION_STALE');
  need(o.fenceStillActive===true&&o.maintainedContinuously===true&&o.laterWriteAuthorization===false,'FENCE_NOT_CONTINUOUS');
  const b=p.bindings,actual=o.bindings;
  const bindsOk=obj(b)&&obj(actual)&&eqSet(Object.keys(b),resources)&&eqSet(Object.keys(actual),resources)&&
    valid(uuid,b['old-db'])&&valid(uuid,b['candidate-db'])&&b['old-db']!==b['candidate-db']&&
    resources.slice(2).every(k=>valid(bucket,b[k]))&&distinct(resources.slice(2).map(k=>b[k]))&&
    resources.every(k=>exact(actual[k],b[k]));
  need(bindsOk,'RESOURCE_BINDING_DRIFT');
  if(greenfield){
    const old=o.oldVersionR2,candidate=o.candidateVersionR2;
    need(obj(old)&&eqSet(Object.keys(old),['MEDIA','STAFF_DOCUMENTS'])&&old.MEDIA===b?.['legacy-media']&&old.STAFF_DOCUMENTS===b?.['staff-documents']&&obj(candidate)&&eqSet(Object.keys(candidate),['MEDIA','MEMBER_MEDIA','STAFF_DOCUMENTS'])&&candidate.MEDIA===b?.['legacy-media']&&candidate.MEMBER_MEDIA===b?.['candidate-member-media']&&candidate.STAFF_DOCUMENTS===b?.['candidate-staff-documents'],'VERSION_R2_BINDING_DRIFT');
    need(p.noLegacyIdentityTransfer===true&&o.noLegacyIdentityTransfer===true,'GREENFIELD_IDENTITY_SCOPE_UNPROVEN');
    need(p.mediaBindingPolicy==='RETAIN_PUBLIC_MEDIA'&&o.mediaBindingPolicy===p.mediaBindingPolicy,'MEDIA_BINDING_POLICY_DRIFT');
    need(p.retainAllR2===true&&o.retainAllR2===true&&o.deletedBucketCount===0&&o.deletedObjectCount===0,'R2_RETENTION_UNPROVEN');
  }
  need(exact(o.frozenOldVersionDb,b?.['old-db'])&&exact(o.candidateVersionDb,b?.['candidate-db']),'VERSION_DB_BINDING_DRIFT');
  need(valid(uuid,p.frozenOldVersion)&&valid(uuid,p.frozenOldDeployment)&&valid(uuid,p.candidateVersion)&&
    p.frozenOldVersion!==p.candidateVersion&&o.activeTraffic===100&&
    (before?p.candidateDeployment===null&&exact(o.activeVersion,p.frozenOldVersion)&&exact(o.activeDeployment,p.frozenOldDeployment)&&exact(o.activeDb,b?.['old-db'])&&o.candidateTraffic===0:
      valid(uuid,p.candidateDeployment)&&p.candidateDeployment!==p.frozenOldDeployment&&exact(o.activeVersion,p.candidateVersion)&&exact(o.activeDeployment,p.candidateDeployment)&&exact(o.activeDb,b?.['candidate-db'])&&o.candidateTraffic===100),'TRAFFIC_OR_BINDING_DRIFT');
  need(o.oldAcceptedBusinessWrites===0&&o.candidateAcceptedBusinessWrites===0&&o.acceptedMediaWrites===0&&o.unknownWriters===0&&o.directPrivilegeFenceActive===true,'WRITE_FREE_STATE_UNPROVEN');

  const writers=list(p.writers),seen=list(o.writers),absent=list(p.absentCategories),actualAbsent=list(o.absentCategories);
  const validWriter=w=>obj(w)&&valid(id,w.id)&&Q1_CATEGORIES.includes(w.category)&&Array.isArray(w.targets)&&w.targets.length>0&&distinct(w.targets)&&w.targets.every(t=>resources.includes(t))&&valid(hash,w.proofHash);
  const validAbsent=w=>obj(w)&&Q1_CATEGORIES.includes(w.category)&&valid(hash,w.proofHash);
  const inventoryWellFormed=Array.isArray(p.writers)&&Array.isArray(o.writers)&&Array.isArray(p.absentCategories)&&Array.isArray(o.absentCategories)&&writers.length>0&&writers.every(validWriter)&&seen.every(validWriter)&&absent.every(validAbsent)&&actualAbsent.every(validAbsent)&&
    distinct(writers.map(w=>w.id))&&distinct(seen.map(w=>w.id))&&distinct(absent.map(w=>w.category))&&distinct(actualAbsent.map(w=>w.category));
  need(inventoryWellFormed,'INVALID_WRITER_INVENTORY');
  const receiptFresh=r=>exact(r?.windowId,p.windowId)&&exact(r?.coreSha,p.coreSha)&&drain<=instant(r?.observedAt)&&instant(r?.observedAt)<=at&&n-instant(r?.observedAt)<=60000;
  if(inventoryWellFormed){
    need(eqSet(writers.map(w=>w.id),seen.map(w=>w.id))&&eqSet(absent.map(w=>w.category),actualAbsent.map(w=>w.category)),'WRITER_INVENTORY_DRIFT');
    for(const category of Q1_CATEGORIES){
      const ws=writers.filter(w=>w.category===category),a=absent.find(w=>w.category===category);
      need((ws.length>0)!==Boolean(a),'CATEGORY_NOT_ACCOUNTED:'+category);
      if(mandatory.includes(category))need(ws.length>0,'MANDATORY_WRITER_MISSING:'+category);
      if(a){const aa=actualAbsent.find(w=>w.category===category);need(exact(aa?.proofHash,a.proofHash)&&aa?.status==='ABSENT_VERIFIED'&&receiptFresh(aa),'ABSENCE_UNPROVEN:'+category);}
    }
    for(const w of writers){
      const r=seen.find(x=>x.id===w.id);
      need(r?.category===w.category&&eqSet(r?.targets,w.targets)&&exact(r?.proofHash,w.proofHash)&&r?.status==='FENCED_DRAINED'&&r?.inFlight===0&&r?.acceptedBusinessWrites===0&&r?.continuous===true&&receiptFresh(r)&&start<=instant(r?.fencedAt)&&instant(r?.fencedAt)<=instant(r?.drainedAt)&&instant(r?.drainedAt)<=drain,'WRITER_UNPROVEN:'+w.id);
    }
    for(const category of ['DIRECT_D1','DDL']){
      const targets=writers.filter(w=>w.category===category).flatMap(w=>w.targets);
      need(['old-db','candidate-db'].every(x=>targets.includes(x)),'DB_OPERATOR_COVERAGE:'+category);
    }
    const media=writers.filter(w=>w.category==='MEDIA').flatMap(w=>w.targets);
    need(resources.slice(2).every(x=>media.includes(x)),'MEDIA_COVERAGE');
  }

  // Scoped side effects are distinct from D1/R2 writes. External systems are not mutated here.
  const effects=list(p.externalEffects),effectReadback=list(o.externalEffects);
  const validEffect=e=>obj(e)&&effectKinds.includes(e.kind)&&valid(id,e.scope)&&valid(sha,e.sourceSha)&&valid(hash,e.proofHash);
  const effectKey=e=>e.kind+':'+e.scope;
  const effectShape=Array.isArray(p.externalEffects)&&Array.isArray(o.externalEffects)&&effects.every(validEffect)&&effectReadback.every(validEffect)&&
    eqSet(effects.map(effectKey),effectReadback.map(effectKey));
  need(effectShape,'EXTERNAL_EFFECT_INVENTORY_DRIFT');
  if(effectShape){
    for(const kind of effectKinds)need(effects.some(e=>e.kind===kind),'EXTERNAL_EFFECT_MISSING:'+kind);
    for(const e of effects){
      const r=effectReadback.find(x=>effectKey(x)===effectKey(e));
      need(exact(r?.sourceSha,e.sourceSha)&&exact(r?.proofHash,e.proofHash)&&exact(r?.runtimeManifestDigest,p.runtimeManifestDigest)&&
        receiptFresh(r)&&r?.status==='FENCED_DRAINED'&&r?.inFlight===0&&r?.acceptedEffects===0&&r?.continuous===true,
        'EXTERNAL_EFFECT_UNPROVEN:'+effectKey(e));
    }
  }
  const preFreeze=greenfield?['founderBootstrap','staffRegistration','negativeAcl','recovery','mediaDelivery','providerContracts']:['loginContinuity','negativeAcl','recovery'];
  const keys=greenfield?['schema','bindingPerimeter',...preFreeze]:['schema','loginContinuity','negativeAcl','recovery','bindingPerimeter'];
  if(after)keys.push('servingReadback','readOnlySmoke','promotionReceipt');
  for(const key of keys){
    const e=o.evidence?.[key],expected=p.evidenceHashes?.[key];
    need(obj(e)&&valid(hash,expected)&&exact(e.hash,expected)&&exact(e.coreSha,p.coreSha)&&exact(e.windowId,p.windowId)&&exact(e.schemaDigest,p.schemaDigest)&&exact(e.identityManifestDigest,p.identityManifestDigest)&&exact(e.candidateDb,b?.['candidate-db'])&&e.status==='PASS'&&exact(e.candidateVersion,p.candidateVersion)&&exact(e.runtimeManifestDigest,p.runtimeManifestDigest)&&preflightStart<=instant(e.completedAt)&&instant(e.completedAt)<=at,'EVIDENCE_UNPROVEN:'+key);
    if(greenfield)need(e?.mode===greenfieldMode&&e?.mediaBindingPolicy===p.mediaBindingPolicy,'EVIDENCE_MODE_DRIFT:'+key);
    if(preFreeze.includes(key))need(e?.scope==='ISOLATED_PRE_FREEZE'&&instant(e?.completedAt)<=fence,'EVIDENCE_NOT_PRE_FREEZE:'+key);
    if(['servingReadback','readOnlySmoke','promotionReceipt'].includes(key))need(e?.scope==='FROZEN_POST_PROMOTION'&&instant(e?.completedAt)>=promoted&&instant(e?.completedAt)<=at&&exact(e?.deploymentId,p.candidateDeployment),'POST_PROMOTION_EVIDENCE_DRIFT:'+key);
  }
  return result(reasons,p.phase);
}
/** Offline composition. Caller must independently establish marker/receipt authenticity.
 * Never a rollback executor or authority; do not use a legacy marker for fresh D1.
 */
export function reviewQ1Recovery(input,now){return reviewRecovery(input,now,false);}
export function reviewFullGreenfieldQ1Recovery(input,now){return reviewRecovery(input,now,true);}
function reviewRecovery({plan,observation,run,armed,recoveryPlan,recoveryObservation}={},now,greenfield){
  const out=(status,reason)=>({status,reason,releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false});
  const hold=reason=>out('HOLD',reason);
  if(!obj(plan)||!obj(observation)||!obj(run)||!obj(armed)||!obj(recoveryPlan)||!obj(recoveryObservation))return hold('INCOMPLETE_CONTEXT');
  const window=greenfield?reviewFullGreenfieldQ1Window(plan,observation,now):checkQ1Window(plan,observation,now);
  if(plan.phase!=='AFTER_PROMOTION_FROZEN'||window.status!==(greenfield?'REVIEW_FULL_GREENFIELD_REOPEN_ONLY':'REVIEW_REOPEN_ONLY'))return hold('Q1_FROZEN_PROOF_UNPROVEN');
  if(greenfield&&(armed.mode!==greenfieldMode||armed.mediaBindingPolicy!==plan.mediaBindingPolicy||run.mode!==greenfieldMode||run.mediaBindingPolicy!==plan.mediaBindingPolicy))return hold('RECOVERY_MODE_DRIFT');
  if(!Number.isSafeInteger(run.id)||run.id<1||!Number.isSafeInteger(run.attempt)||run.attempt<1||!valid(hash,run.authorizationHash)||
    armed.kind!==(greenfield?'FULL_GREENFIELD_RECOVERY_ARMED':'FRESH_D1_RECOVERY_ARMED')||armed.policy!=='Q1'||armed.runId!==run.id||armed.runAttempt!==run.attempt||
    !exact(armed.authorizationHash,run.authorizationHash)||!exact(armed.sourceSha,plan.coreSha)||
    !exact(armed.windowId,plan.windowId)||!exact(armed.runtimeManifestDigest,plan.runtimeManifestDigest)||
    !exact(armed.inventoryHash,plan.inventoryHash)||!exact(armed.oldDb,plan.bindings?.['old-db'])||
    !exact(armed.candidateDb,plan.bindings?.['candidate-db'])||!exact(armed.oldVersion,plan.frozenOldVersion)||
    !exact(armed.oldDeploymentId,plan.frozenOldDeployment)||!exact(armed.candidateVersion,plan.candidateVersion)||
    !valid(hash,armed.prePromotionEvidenceHash)||!exact(armed.prePromotionEvidenceHash,run.prePromotionEvidenceHash)||
    !(instant(observation.drainedAt)<=instant(armed.armedAt)&&instant(armed.armedAt)<=instant(plan.promotedAt)))
    return hold('ARMED_MARKER_DRIFT');
  const markerPrefix=(greenfield?'PINO_CORE_FULL_GREENFIELD_RELEASE:':'PINO_CORE_PRODUCTION_RELEASE:')+plan.coreSha+':'+run.id+':'+run.attempt+':';
  if(typeof armed.candidateMarker!=='string'||!armed.candidateMarker.startsWith(markerPrefix)||!valid(uuid,armed.candidateMarker.slice(markerPrefix.length)))
    return hold('RUN_MARKER_INVALID');
  const p=recoveryPlan,o=recoveryObservation;
  if(!exact(p.mode,greenfield?greenfieldMode:'FRESH_D1')||!exact(p.sourceSha,plan.coreSha)||!exact(p.oldDb,armed.oldDb)||!exact(p.candidateDb,armed.candidateDb)||
    !exact(p.oldVersion,armed.oldVersion)||!exact(p.oldDeploymentId,armed.oldDeploymentId)||!exact(p.candidateVersion,armed.candidateVersion)||
    !exact(p.candidateMarker,armed.candidateMarker)||!exact(o.currentMarker,armed.candidateMarker)||
    !exact(o.previousDeploymentId,armed.oldDeploymentId)||!exact(o.candidateDeploymentId,plan.candidateDeployment)||
    !exact(o.currentDeploymentId,observation.activeDeployment)||!exact(o.currentVersion,observation.activeVersion)||
    !exact(o.activeDb,observation.activeDb)||o.activeTraffic!==observation.activeTraffic||
    !valid(hash,run.postPromotionFenceEvidenceHash)||!exact(p.writeFenceEvidenceHash,run.postPromotionFenceEvidenceHash)||
    !exact(o.writeEvidence?.hash,run.postPromotionFenceEvidenceHash)||
    !exact(o.writeEvidence?.windowId,plan.windowId)||!exact(o.writeEvidence?.runtimeManifestDigest,plan.runtimeManifestDigest)||
    !exact(o.writeEvidence?.observedAt,observation.observedAt))return hold('RECOVERY_COMPOSITION_DRIFT');
  if(greenfield){
    const match=(a,b)=>obj(a)&&obj(b)&&eqSet(Object.keys(a),Object.keys(b))&&Object.keys(a).every(k=>exact(a[k],b[k]));
    if(!match(p.oldVersionR2,observation.oldVersionR2)||!match(p.candidateVersionR2,observation.candidateVersionR2)||!match(armed.oldVersionR2,p.oldVersionR2)||!match(armed.candidateVersionR2,p.candidateVersionR2)||p.mediaBindingPolicy!==plan.mediaBindingPolicy||o.writeEvidence?.acceptedMediaWrites!==observation.acceptedMediaWrites||o.writeEvidence?.unknownWriters!==observation.unknownWriters)return hold('RECOVERY_R2_COMPOSITION_DRIFT');
  }
  const r=greenfield?classifyFullGreenfieldRecovery(p,o):classifyFreshD1Recovery(p,o);
  const status=greenfield?'REVIEW_FULL_GREENFIELD_RESTORE_ONLY':'REVIEW_RESTORE_ONLY';
  return r.status===status?out(status,'FROZEN_Q1_AND_OWNED_RECOVERY_CONSISTENT'):hold('RECOVERY_CLASSIFIER_HOLD');
}
/** Shape-only fresh request review. No issue creation, authorization, or execution. */
export function reviewFreshQ1Request(request, expected){
  const out=(status,reason)=>({status,reason,releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false});
  const hold=reason=>out('HOLD',reason);
  const fields=['schemaVersion','mode','policy','confirm','coreSha','runtimeManifestDigest','schemaDigest','identityManifestDigest','inventoryHash','readinessEvidenceHash','oldDb','candidateDb','bootstrapIssue'];
  if(!obj(request)||!obj(expected)||!eqSet(Object.keys(request),fields))return hold('REQUEST_SHAPE_INVALID');
  if(request.schemaVersion!==2||request.mode!=='FRESH_D1'||request.policy!=='Q1'||request.confirm!=='REVIEW_FRESH_D1_Q1_ONLY')return hold('FRESH_MODE_REQUIRED');
  if(!valid(sha,request.coreSha)||!exact(expected.currentMain,request.coreSha))return hold('SOURCE_DRIFT');
  const digests=['runtimeManifestDigest','schemaDigest','identityManifestDigest','inventoryHash','readinessEvidenceHash'];
  if(!digests.every(k=>valid(hash,request[k])&&exact(expected[k],request[k])))return hold('MANIFEST_DRIFT');
  if(!valid(uuid,request.oldDb)||!valid(uuid,request.candidateDb)||request.oldDb===request.candidateDb||
    !exact(expected.oldDb,request.oldDb)||!exact(expected.candidateDb,request.candidateDb))return hold('DATABASE_DRIFT');
  if(!Number.isSafeInteger(request.bootstrapIssue)||request.bootstrapIssue<1||expected.bootstrapIssue!==request.bootstrapIssue)return hold('BOOTSTRAP_REFERENCE_DRIFT');
  return out('REVIEW_REQUEST_ONLY','FRESH_REQUEST_SHAPE_CONSISTENT');
}

/** Review-only request binds the approved storage policy and exact artifact identities.
 * Never creates a release issue, execution authority or deployable configuration. */
export function reviewFullGreenfieldQ1Request(request,expected){
  const out=(status,reason)=>({status,reason,releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false});
  const hold=reason=>out('HOLD',reason);
  const digests=['runtimeManifestDigest','schemaDigest','identityManifestDigest','inventoryHash','readinessEvidenceHash','bindingConfigDigest','bundleDigest','storageEvidenceHash'];
  const fields=['schemaVersion','mode','policy','confirm','coreSha','mediaBindingPolicy','retainAllR2','noLegacyIdentityTransfer','bindings','unusedMedia','bootstrapIssue',...digests];
  if(!obj(request)||!obj(expected)||!eqSet(Object.keys(request),fields))return hold('REQUEST_SHAPE_INVALID');
  const p=request,e=expected;
  if(p.schemaVersion!==3||p.mode!==greenfieldMode||p.policy!=='Q1'||p.confirm!=='REVIEW_FULL_GREENFIELD_Q1_ONLY'||p.mediaBindingPolicy!=='RETAIN_PUBLIC_MEDIA'||e.mediaBindingPolicy!==p.mediaBindingPolicy||p.retainAllR2!==true||e.retainAllR2!==true||p.noLegacyIdentityTransfer!==true||e.noLegacyIdentityTransfer!==true)return hold('GREENFIELD_POLICY_DRIFT');
  if(!valid(sha,p.coreSha)||!exact(e.currentMain,p.coreSha))return hold('SOURCE_DRIFT');
  if(!digests.every(k=>valid(hash,p[k])&&exact(e[k],p[k])))return hold('MANIFEST_DRIFT');
  const b=p.bindings,actual=e.bindings;
  if(!obj(b)||!obj(actual)||!eqSet(Object.keys(b),greenfieldResources)||!eqSet(Object.keys(actual),greenfieldResources)||!greenfieldResources.every(k=>exact(actual[k],b[k]))||!valid(uuid,b['old-db'])||!valid(uuid,b['candidate-db'])||b['old-db']===b['candidate-db']||!greenfieldResources.slice(2).every(k=>valid(bucket,b[k]))||!distinct(greenfieldResources.slice(2).map(k=>b[k]))||!valid(bucket,p.unusedMedia)||!exact(e.unusedMedia,p.unusedMedia)||Object.values(b).includes(p.unusedMedia))return hold('STORAGE_BINDING_DRIFT');
  if(!Number.isSafeInteger(p.bootstrapIssue)||p.bootstrapIssue<1||e.bootstrapIssue!==p.bootstrapIssue)return hold('BOOTSTRAP_REFERENCE_DRIFT');
  return out('REVIEW_FULL_GREENFIELD_REQUEST_ONLY','EXACT_APPROVED_PROFILE_REVIEW_NO_AUTHORITY');
}
