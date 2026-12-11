// PAP-2697 WP-04/05: protected CD admission/intent/readback contract.
// This module never sends a provider mutation, reads credentials, dispatches
// workflows, or treats a caller's proof object as authenticated authority.
import {check,sha,digest,uuid,positive,exactKeys,hashCanonical,same,noAuthority} from './core-cd-v2-canonical.mjs';
import {validateCandidate,compareCandidateObservations} from './core-cd-v2-manifest.mjs';
import {reviewWriterStateTransition} from './core-cd-v2-writer-state.mjs';
import {BASELINE} from './core-cd-v2-baseline.mjs';
const flags={...noAuthority,sendable:false,effectAuthorized:false,hostedAdmissionVerified:false};
const time=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))?Date.parse(x):NaN;
const fresh=(x,now)=>time(x)<=time(now)&&time(now)-time(x)<=120000;
const required=['artifact','baseline','dependencies','featureAcceptance','migrationQualification','security','writerClosure','window','protectedEnvironment'].sort();
function evidence(x){
 check(x&&same(Object.keys(x).sort(),required)&&Object.values(x).every(digest),'REQUIRED_EVIDENCE_DIGESTS');
 return hashCanonical(x);
}
function admission({manifest:m,independentlyReconstructedManifest,currentMainSha,currentControlSha,authority,machineRecord,proofDigests,now}={}){
 const c=compareCandidateObservations({manifest:m,independentlyReconstructedManifest,currentMainSha,currentControlSha,authority,now});
 check(c.status==='OFFLINE_COMPARISON_MATCH_ONLY','CANDIDATE_AUTHORITY_REVIEW:'+String(c.reason??'HOLD'));
 const p=evidence(proofDigests),a=hashCanonical(authority);
 exactKeys(machineRecord,['kind','repository','workflow','environment','runId','attempt','operationId','sourceSha','controlSha','candidateSha256','authoritySha256','proofSetSha256','effects','issuedAt','expiresAt','humanReviewDisposition'],'MACHINE_RECORD_SHAPE');
 const r=machineRecord;
 check(r.kind==='PINO_CORE_CD_V2_MACHINE_ADMISSION_V1'&&r.repository===m.source.repository&&r.workflow==='.github/workflows/core-production-cd.yml'&&r.environment==='core-production-cd-v2'&&positive(r.runId)&&r.attempt===1&&uuid(r.operationId),'MACHINE_RUN_IDENTITY');
 check(r.sourceSha===m.source.sha&&r.controlSha===m.source.controlSha&&r.candidateSha256===c.candidateSha256&&r.authoritySha256===a&&r.proofSetSha256===p&&same(r.effects,m.allowedActions),'MACHINE_SCOPE_DRIFT');
 // PAP-1054: N/A for duplicate human ceremony is not PASS and not runtime
 // authority. Native exact machine admission and mandatory security gates remain.
 check(r.humanReviewDisposition==='N/A_BY_SOLO_FOUNDER','HUMAN_REVIEW_DISPOSITION');
 check(time(authority.issuedAt)<=time(r.issuedAt)&&time(r.issuedAt)<=time(now)&&time(now)<time(r.expiresAt)&&time(r.expiresAt)<=time(authority.expiresAt),'MACHINE_ADMISSION_EXPIRED');
 const owner={operationId:r.operationId,sourceSha:m.source.sha,candidateSha256:c.candidateSha256,authoritySha256:a,closureProofSha256:proofDigests.writerClosure,predecessorVersionId:m.target.predecessorVersionId,predecessorDeploymentId:m.target.predecessorDeploymentId,actions:[...m.allowedActions],expiresAt:r.expiresAt};
 return {status:'PROTECTED_ADMISSION_SHAPE_REVIEW_ONLY',owner,machineRecordSha256:hashCanonical(r),proofSetSha256:p,...flags};
}
export function reviewProtectedAdmission(input){try{return admission(input)}catch(e){return {status:'HOLD',reason:e.message,...flags};}}
const upload='UPLOAD_NON_SERVING',promote='PROMOTE_EXACT',postflight='VERIFY_POSTFLIGHT',migrate='APPLY_EXACT_MIGRATIONS';
function targetPin(m){return {versionId:m.target.predecessorVersionId,deploymentId:m.target.predecessorDeploymentId,trafficPercent:100};}
function proofOfStep(state,kind,proof){
 const s=state.steps.find(x=>x.action===kind);
 check(s?.result==='APPLIED'&&proof&&hashCanonical(proof)===s.effectProofSha256&&proof.action===kind&&proof.requestSha256===s.requestSha256&&proof.result==='APPLIED','PRIOR_EFFECT_PROOF_DRIFT:'+kind);
 return proof;
}
function candidateProof(m,state,prior){
 const p=proofOfStep(state,upload,prior?.upload);
 check(uuid(p.versionId)&&p.versionId!==m.target.predecessorVersionId&&p.versionId!==m.staging.versionId&&p.trafficPercent===0&&p.bundleSha256===m.artifact.bundleSha256&&p.configSha256===m.artifact.productionConfigSha256&&same(p.serving,targetPin(m)),'CANDIDATE_EFFECT_UNQUALIFIED');
 return p;
}
function prepareIntent({manifest:m,state,admissionInput,observation,priorEffects,action,now}={}){
 const a=admission({...admissionInput,manifest:m,now});
 check(state?.phase==='OWNED'&&same(state.owner,a.owner)&&state.steps.every(x=>x.result==='APPLIED')&&state.owner.actions[state.steps.length]===action,'INTENT_OWNER_OR_ORDER_DRIFT');
 exactKeys(observation,['accountId','worker','databaseId','observedAt','serving','windowProofSha256','writerClosureSha256','bindingContractSha256','integritySha256','securitySha256','dependenciesSha256','providerRefusal'],'INTENT_OBSERVATION_SHAPE');
 const o=observation;
 check(o.accountId===m.target.accountId&&o.worker===m.target.worker&&o.databaseId===BASELINE.d1.id&&fresh(o.observedAt,now)&&o.providerRefusal===false,'INTENT_TARGET_FRESHNESS_OR_STOP');
 check(o.windowProofSha256===admissionInput.proofDigests.window&&o.writerClosureSha256===a.owner.closureProofSha256&&o.bindingContractSha256===m.target.bindingContractSha256&&o.securitySha256===admissionInput.proofDigests.security&&o.dependenciesSha256===admissionInput.proofDigests.dependencies&&digest(o.integritySha256),'INTENT_EVIDENCE_DRIFT');
 let expected=targetPin(m),scope;
 if(action===migrate){
  check(m.risk.tier==='R2'&&m.migrations.delta.length>0&&m.migrations.qualificationSha256===admissionInput.proofDigests.migrationQualification,'MIGRATION_ADMISSION_DRIFT');
  scope={databaseId:BASELINE.d1.id,deltaSha256:hashCanonical(m.migrations.delta),qualificationSha256:m.migrations.qualificationSha256};
 }else if(action===upload){
  if(m.risk.tier==='R2')proofOfStep(state,migrate,priorEffects?.migration);
  scope={bundleSha256:m.artifact.bundleSha256,configSha256:m.artifact.productionConfigSha256,trafficPercent:0};
 }else if(action===promote){
  const p=candidateProof(m,state,priorEffects);
  scope={versionId:p.versionId,expectedServing:expected,trafficPercent:100,uploadEffectSha256:hashCanonical(p)};
 }else if(action===postflight){
  const p=candidateProof(m,state,priorEffects),q=proofOfStep(state,promote,priorEffects?.promotion);
  check(q.versionId===p.versionId&&uuid(q.deploymentId)&&q.deploymentId!==m.target.predecessorDeploymentId&&q.trafficPercent===100,'PROMOTION_EFFECT_DRIFT');
  expected={versionId:q.versionId,deploymentId:q.deploymentId,trafficPercent:100};scope={serving:expected,acceptanceSha256:admissionInput.proofDigests.featureAcceptance,securitySha256:admissionInput.proofDigests.security};
 }else throw Error('ACTION_NOT_ALLOWED');
 check(same(o.serving,expected),'LATE_SERVING_DRIFT');
 const request={kind:'PINO_CORE_CD_V2_INTENT_V1',operationId:a.owner.operationId,candidateSha256:a.owner.candidateSha256,authoritySha256:a.owner.authoritySha256,action,accountId:m.target.accountId,worker:m.target.worker,scope,observationSha256:hashCanonical(o),machineRecordSha256:a.machineRecordSha256};
 const requestSha256=hashCanonical(request);
 // This is a proposed arm event; caller must persist/read it back atomically.
 const event={kind:'ARM',expectedRevision:state.revision,now,operationId:a.owner.operationId,authoritySha256:a.owner.authoritySha256,action,requestSha256,armJournalSha256:hashCanonical({requestSha256,revision:state.revision,operationId:a.owner.operationId}),freshPredecessorProofSha256:hashCanonical(o.serving)};
 const r=reviewWriterStateTransition(state,event);check(r.status==='WRITER_STATE_TRANSITION_MODEL_ONLY','ARM_STATE_HOLD');
 return {status:'PROTECTED_INTENT_PREPARED_ONLY',request,requestSha256,event,...flags};
}
export function prepareProtectedIntent(input){try{return prepareIntent(input)}catch(e){return {status:'HOLD',reason:e.message,...flags};}}
// These proof objects are normalized independent observations, not provider
// response claims. Unknown, incomplete or mismatched proof never allows retry.
function assess({manifest:m,state,request,observation,now}={}){
 const v=validateCandidate(m);
 check(['ARMED','RECONCILING'].includes(state?.phase)&&state.owner?.candidateSha256===v.candidateSha256&&request?.operationId===state.owner.operationId&&request.action===state.armed.action&&hashCanonical(request)===state.armed.requestSha256,'RECONCILE_ARM_DRIFT');
 const common=['action','requestSha256','result','observedAt','evidenceSha256','accountId','worker'];
 const o=observation;
 check(o?.action===request.action&&o.requestSha256===state.armed.requestSha256&&o.accountId===m.target.accountId&&o.worker===m.target.worker&&fresh(o.observedAt,now)&&digest(o.evidenceSha256),'READBACK_IDENTITY');
 const action=request.action;
 if(o.result==='NOT_APPLIED'){
  exactKeys(o,[...common,'unchangedServing','absenceProofSha256','auditCompletenessSha256'],'ABSENCE_PROOF_SHAPE');
  check(digest(o.absenceProofSha256)&&digest(o.auditCompletenessSha256)&&same(o.unchangedServing,action===postflight?request.scope.serving:targetPin(m)),'ABSENCE_NOT_INDEPENDENTLY_PROVEN');
 }else if(o.result==='APPLIED'){
  if(action===migrate){
   exactKeys(o,[...common,'databaseId','appliedIndexSha256','integritySha256','compatibilitySha256','serving'],'MIGRATION_EFFECT_SHAPE');
   check(o.databaseId===BASELINE.d1.id&&o.appliedIndexSha256===hashCanonical([...m.migrations.before,...m.migrations.delta])&&digest(o.integritySha256)&&digest(o.compatibilitySha256)&&same(o.serving,targetPin(m)),'MIGRATION_EFFECT_DRIFT');
  }else if(action===upload){
   exactKeys(o,[...common,'versionId','trafficPercent','bundleSha256','configSha256','perimeterSha256','serving'],'UPLOAD_EFFECT_SHAPE');
   check(uuid(o.versionId)&&![m.target.predecessorVersionId,m.target.predecessorDeploymentId,m.staging.versionId,m.staging.deploymentId].includes(o.versionId)&&o.trafficPercent===0&&o.bundleSha256===m.artifact.bundleSha256&&o.configSha256===m.artifact.productionConfigSha256&&digest(o.perimeterSha256)&&same(o.serving,targetPin(m)),'UPLOAD_EFFECT_DRIFT');
  }else if(action===promote){
   exactKeys(o,[...common,'versionId','deploymentId','trafficPercent','configSha256','perimeterSha256'],'PROMOTION_EFFECT_SHAPE');
   check(o.versionId===request.scope.versionId&&uuid(o.deploymentId)&&o.deploymentId!==m.target.predecessorDeploymentId&&o.trafficPercent===100&&o.configSha256===m.artifact.productionConfigSha256&&digest(o.perimeterSha256),'PROMOTION_EFFECT_DRIFT');
  }else if(action===postflight){
   exactKeys(o,[...common,'serving','integritySha256','dependencyReadbackSha256','authenticatedJourneySha256','negativeAclSha256','cleanupSha256','productAcceptanceSha256'],'POSTFLIGHT_EFFECT_SHAPE');
   check(same(o.serving,request.scope.serving)&&o.productAcceptanceSha256===request.scope.acceptanceSha256&&[o.integritySha256,o.dependencyReadbackSha256,o.authenticatedJourneySha256,o.negativeAclSha256,o.cleanupSha256].every(digest),'POSTFLIGHT_INCOMPLETE');
  }else throw Error('EFFECT_ACTION_UNKNOWN');
 }else throw Error('EFFECT_UNKNOWN');
 const ev={kind:'RECONCILE',expectedRevision:state.revision,now,operationId:state.owner.operationId,authoritySha256:state.owner.authoritySha256,requestSha256:state.armed.requestSha256,result:o.result,effectProofSha256:hashCanonical(o)};
 return {status:'EFFECT_SHAPE_RECONCILED_ONLY',event:ev,effectProof:o,...flags};
}
export function reviewEffectReadback(input){
 try{return assess(input)}catch(e){
  const s=input?.state;
  // Preserve uncertainty. No generated UNKNOWN event if owner/arm is missing.
  const event=s&&['ARMED','RECONCILING'].includes(s.phase)&&s.owner&&s.armed?{kind:'RECONCILE',expectedRevision:s.revision,now:input.now,operationId:s.owner.operationId,authoritySha256:s.owner.authoritySha256,requestSha256:s.armed.requestSha256,result:'UNKNOWN',effectProofSha256:hashCanonical({kind:'UNQUALIFIED_EFFECT',requestSha256:s.armed.requestSha256,reason:e.message})}:null;
  return {status:'HOLD',reason:e.message,event,...flags};
 }
}
// Rollback is intentionally not an ordinary allowed action.
export function reviewRollbackRequest(){return {status:'HOLD',reason:'SEPARATE_EXACT_ROLLBACK_AUTHORITY_AND_ACCEPTED_WRITE_COMPATIBILITY_REQUIRED',...flags};}

// Terminal cleanup/release is a technical journal event, not another release.
// Expiry never clears armed ownership. Abort with an applied effect requires
// separately reviewed forward recovery or rollback disposition, not this path.
export function prepareProtectedTerminal({manifest:m,state,terminal,observation,postflightProof,now}={}){
 try{
  const v=validateCandidate(m);
  check(state?.phase==='OWNED'&&state.owner?.candidateSha256===v.candidateSha256&&state.armed===null,'TERMINAL_OWNER_UNRECONCILED');
  exactKeys(observation,['operationId','candidateSha256','observedAt','serving','cleanupSha256','terminalAuditSha256','noFurtherEffectsSha256'],'TERMINAL_OBSERVATION_SHAPE');
  const o=observation;
  check(o.operationId===state.owner.operationId&&o.candidateSha256===v.candidateSha256&&fresh(o.observedAt,now)&&[o.cleanupSha256,o.terminalAuditSha256,o.noFurtherEffectsSha256].every(digest),'TERMINAL_OBSERVATION_DRIFT');
  if(terminal==='COMPLETE'){
   const p=proofOfStep(state,postflight,postflightProof);
   check(same(o.serving,p.serving)&&o.cleanupSha256===p.cleanupSha256&&state.steps.length===state.owner.actions.length&&state.steps.every(x=>x.result==='APPLIED'),'TERMINAL_POSTFLIGHT_INCOMPLETE');
  }else if(terminal==='ABORTED'){
   check(!state.steps.some(x=>x.result==='APPLIED')&&same(o.serving,targetPin(m)),'ABORT_AFTER_EFFECT_REQUIRES_RECOVERY_AUTHORITY');
  }else throw Error('TERMINAL_DISPOSITION_UNKNOWN');
  const event={kind:'RELEASE',expectedRevision:state.revision,now,operationId:state.owner.operationId,authoritySha256:state.owner.authoritySha256,terminal,terminalProofSha256:hashCanonical(o),cleanupProofSha256:o.cleanupSha256};
  check(reviewWriterStateTransition(state,event).status==='WRITER_STATE_TRANSITION_MODEL_ONLY','TERMINAL_STATE_HOLD');
  return {status:'TERMINAL_EVENT_PREPARED_ONLY',event,...flags};
 }catch(e){return {status:'HOLD',reason:e.message,...flags};}
}
