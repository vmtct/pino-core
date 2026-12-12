// PAP-2703: exact native upload arm and one-use submission claim contract.
// Pure review only: no transport, no real capability, no credential access.
import {check,digest,uuid,exactKeys,hashCanonical,hashBytes,same,noAuthority} from './core-cd-v2-canonical.mjs';
import {prepareExactVersionUpload} from './core-cd-v2-upload-intent.mjs';
import {prepareProtectedIntent,reviewProtectedAdmission} from './core-cd-v2-protected.mjs';
import {reviewWriterStateTransition} from './core-cd-v2-writer-state.mjs';
const flags={...noAuthority,sendable:false,effectAuthorized:false,hostedAdmissionVerified:false,globalLockAcquired:false};
const time=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?Date.parse(v):NaN;
function authority(input,state,now,authorityStatus){
 const a=reviewProtectedAdmission({...input,now});
 check(a.status==='PROTECTED_ADMISSION_SHAPE_REVIEW_ONLY'&&same(state.owner,a.owner),'SUBMISSION_ADMISSION_DRIFT');
 const o=authorityStatus;
 exactKeys(o,['candidateSha256','authoritySha256','currentMainSha','currentControlSha','observedAt','status','providerStop','nativeAuthorityReadbackSha256'],'SUBMISSION_AUTHORITY_SHAPE');
 check(o.candidateSha256===a.owner.candidateSha256&&o.authoritySha256===a.owner.authoritySha256&&o.currentMainSha===input.currentMainSha&&o.currentControlSha===input.currentControlSha&&o.status==='ACTIVE'&&o.providerStop===false&&digest(o.nativeAuthorityReadbackSha256)&&time(o.observedAt)<=time(now)&&time(now)-time(o.observedAt)<=120000,'SUBMISSION_AUTHORITY_STALE_REVOKED_OR_STOP');
 return a;
}
function exactUpload(input){
 const r=prepareExactVersionUpload({environment:'production',manifest:input.admissionInput.manifest,packBytes:input.packBytes,configBytes:input.configBytes,observation:input.metadataObservation,now:input.now,attribution:{operationId:input.state.owner.operationId,authoritySha256:input.state.owner.authoritySha256}});
 check(r.status==='EXACT_VERSION_UPLOAD_REVIEW_ONLY'&&r.request.query.deploy===false&&hashBytes(r.bodyBytes)===r.request.bodySha256&&hashCanonical(r.request)===r.requestSha256,'SUBMISSION_NATIVE_REQUEST:'+String(r.reason??'HOLD'));
 return r;
}
export function prepareExactUploadArm(input={}){
 try{
  const {admissionInput,state,observation,priorEffects,now,authorityStatus}=input,a=authority(admissionInput,state,now,authorityStatus);
  const p=prepareProtectedIntent({manifest:admissionInput.manifest,state,admissionInput,observation,priorEffects,action:'UPLOAD_NON_SERVING',now});
  check(p.status==='PROTECTED_INTENT_PREPARED_ONLY','SUBMISSION_INTENT:'+String(p.reason??'HOLD'));
  const native=exactUpload(input);check(native.admissionSha256===a.owner.candidateSha256&&native.bundleSha256===p.request.scope.bundleSha256,'SUBMISSION_NATIVE_CANDIDATE_DRIFT');
  const event={...p.event,kind:'ARM_EXACT_UPLOAD',nativeRequestSha256:native.requestSha256,effectiveBindingSha256:native.effectiveBindingSha256,scriptSettingsSha256:native.scriptSettingsSha256};
  const r=reviewWriterStateTransition(state,event);check(r.status==='WRITER_STATE_TRANSITION_MODEL_ONLY','SUBMISSION_ARM_STATE:'+String(r.reason??'HOLD'));
  return {status:'EXACT_UPLOAD_ARM_PREPARED_ONLY',event,request:p.request,requestSha256:p.requestSha256,nativeRequest:native.request,nativeRequestSha256:native.requestSha256,...flags};
 }catch(e){return {status:'HOLD',reason:e.message,...flags};}
}
export function prepareExactUploadClaim(input={}){
 try{
  const {admissionInput,state,request,now,authorityStatus,claimId,expectedRevision}=input,a=authority(admissionInput,state,now,authorityStatus);
  check(uuid(claimId)&&state.phase==='ARMED'&&state.revision===expectedRevision&&state.armed?.action==='UPLOAD_NON_SERVING'&&state.armed.claim===null,'SUBMISSION_CLAIM_CAS_OR_USED');
  check(request?.action==='UPLOAD_NON_SERVING'&&request.operationId===a.owner.operationId&&request.candidateSha256===a.owner.candidateSha256&&request.authoritySha256===a.owner.authoritySha256&&request.scope?.trafficPercent===0&&hashCanonical(request)===state.armed.requestSha256,'SUBMISSION_SEMANTIC_INTENT_DRIFT');
  // Re-evaluate the semantic guard against fresh evidence; the projection is
  // validation-only and is never persisted or used to arm a second request.
  const recheck=prepareProtectedIntent({manifest:admissionInput.manifest,state:{...state,phase:'OWNED',armed:null},admissionInput,observation:input.observation,priorEffects:input.priorEffects,action:'UPLOAD_NON_SERVING',now});
  check(recheck.status==='PROTECTED_INTENT_PREPARED_ONLY'&&same(recheck.request.scope,request.scope)&&request.machineRecordSha256===a.machineRecordSha256,'SUBMISSION_LATE_GUARD_DRIFT:'+String(recheck.reason??'HOLD'));
  const native=exactUpload(input);
  check(native.admissionSha256===a.owner.candidateSha256&&native.bundleSha256===request.scope.bundleSha256&&native.requestSha256===state.armed.nativeRequestSha256&&native.effectiveBindingSha256===state.armed.effectiveBindingSha256&&native.scriptSettingsSha256===state.armed.scriptSettingsSha256,'SUBMISSION_NATIVE_BYTES_OR_SETTINGS_DRIFT');
  const event={kind:'CLAIM_EXACT_UPLOAD',expectedRevision,now,operationId:a.owner.operationId,authoritySha256:a.owner.authoritySha256,requestSha256:state.armed.requestSha256,nativeRequestSha256:native.requestSha256,claimId,authorityReadbackSha256:authorityStatus.nativeAuthorityReadbackSha256};
  const r=reviewWriterStateTransition(state,event);check(r.status==='WRITER_STATE_TRANSITION_MODEL_ONLY','SUBMISSION_CLAIM_STATE:'+String(r.reason??'HOLD'));
  // Even a committed fixture claim is not a send capability. Actual transport
  // must live inside the protected broker with independent authority/clock.
  return {status:'EXACT_UPLOAD_CLAIM_PREPARED_ONLY',event,nativeRequestSha256:native.requestSha256,...flags};
 }catch(e){return {status:'HOLD',reason:e.message,...flags};}
}
