// PAP-1017 Production Preflight. Exact held-candidate promotion contract.
// No authority to reopen or restore. The protected host is responsible for
// live dependency/data/route evidence and a durable pre-mutation receipt.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {buildCandidateVersionMarker,observeNonServingCandidateVersion,observeServingHeldCandidateVersion} from './greenfield-cutover-version-readback.mjs';
import {reviewGreenfieldReleaseManifest} from './greenfield-final-release-manifest.mjs';
const digest=b=>createHash('sha256').update(typeof b==='string'?b:JSON.stringify(b)).digest('hex');
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{64}$/;
const account='952c3c8a236f8e4cbcf6ee10b86ad70c';
const path='/accounts/'+account+'/workers/scripts/pino-core/deployments';
const flags=Object.freeze({reopenAuthorized:false,rollbackAuthorized:false,deleteAuthorized:false,deployable:false,releaseAuthorized:false});
const check=(ok,reason)=>{if(!ok)throw Error('CUTOVER_'+reason);};
const validUuid=v=>typeof v==='string'&&uuid.test(v);
export function buildHeldPromotionAttempt({admission,upload,nonce,recoveryAuthority}={}){
 const {request:context,artifacts,manifest:review}=admission??{};
 const {evidenceHash,...payload}=admission??{};
 check(admission?.status==='REVIEW_PROTECTED_CONTEXT_AND_ARTIFACTS_ONLY'&&evidenceHash===digest(payload)&&
  admission.releaseAuthorized===false&&equal(reviewGreenfieldReleaseManifest({context,artifacts}),review)&&
  review.status==='REVIEW_IMMUTABLE_RELEASE_PLAN_ONLY'&&review.manifest.mode==='GREENFIELD_CLEAN_CUTOVER','PROMOTION_ADMISSION_DRIFT');
 const {manifest,manifestSha256}=review,runId=Number(context.runId),predecessor=manifest.sourceManifest.predecessor;
 const versionId=upload?.knownVersion,rb=upload?.readback,marker=buildCandidateVersionMarker({manifest,manifestSha256,runId});
 const initial=recoveryAuthority===undefined&&upload?.kind==='PINO_GREENFIELD_NON_SERVING_UPLOAD_V1'&&upload.status==='NON_SERVING_UPLOAD_VERIFIED';
 const recovered=Number.isSafeInteger(recoveryAuthority?.issueNumber)&&recoveryAuthority.issueNumber>0&&recoveryAuthority.issueNumber!==context.issueNumber&&
  Number.isSafeInteger(recoveryAuthority?.runId)&&recoveryAuthority.runId>0&&recoveryAuthority.runId!==runId&&hex.test(recoveryAuthority?.bodySha256??'')&&
  upload?.kind==='PINO_GREENFIELD_RECONCILED_UPLOAD_V1'&&upload.status==='NON_SERVING_RECOVERED_UPLOAD_VERIFIED'&&
  upload.receipt?.kind==='PINO_GREENFIELD_READ_ONLY_RECOVERY_RECEIPT_V1'&&hex.test(upload.receipt.originalArchiveSha256??'');
 check((initial||recovered)&&
  upload.uploadAttempted===true&&upload.outcomeUncertain===false&&upload.releaseAuthorized===false&&upload.reopenAuthorized===false&&
  validUuid(versionId)&&versionId!==predecessor.version&&upload.receipt?.versionId===versionId&&hex.test(upload.receipt?.receiptSha256??'')&&
  upload.attempt?.manifestSha256===manifestSha256&&upload.attempt.runId===runId&&upload.attempt.coreSha===context.fields.CORE_SHA&&
  upload.attempt.issueNumber===context.issueNumber&&upload.attempt.authorizationBodySha256===context.authorizationBodySha256&&equal(upload.attempt.marker,marker)&&
  rb?.status==='NON_SERVING_CANDIDATE_VERSION_VERIFIED'&&rb.coreSha===context.fields.CORE_SHA&&rb.manifestSha256===manifestSha256&&
  rb.runId===runId&&rb.candidateVersion===versionId&&rb.candidateTraffic===0&&rb.ingressMode==='HOLD'&&
  equal(rb.marker,marker)&&equal(rb.predecessor,predecessor)&&rb.liveAndPreviewPerimeterObserved===true&&validUuid(nonce),'PROMOTION_UPLOAD_DRIFT');
 return {kind:'PINO_GREENFIELD_HELD_PROMOTION_ATTEMPT_V1',coreSha:context.fields.CORE_SHA,manifestSha256,
  issueNumber:context.issueNumber,authorizationBodySha256:context.authorizationBodySha256,runId,predecessor,
  candidateVersion:versionId,ingressMode:'HOLD',uploadReceiptSha256:upload.receipt.receiptSha256,uploadSha256:digest(upload),
  ...(recovered?{recoveryAuthority}:{}),marker:'PINO_GREENFIELD_HELD_PROMOTION:'+context.fields.CORE_SHA+':'+manifestSha256+':'+runId+':'+nonce,...flags};
}
export function buildHeldPromotionProviderRequest(attempt){
 check(attempt?.kind==='PINO_GREENFIELD_HELD_PROMOTION_ATTEMPT_V1'&&validUuid(attempt.candidateVersion)&&attempt.ingressMode==='HOLD'&&
  Object.keys(flags).every(k=>attempt[k]===false)&&typeof attempt.marker==='string'&&
  attempt.marker.startsWith('PINO_GREENFIELD_HELD_PROMOTION:'+attempt.coreSha+':'+attempt.manifestSha256+':'+attempt.runId+':')&&
  validUuid(attempt.marker.split(':').at(-1)),'PROMOTION_ATTEMPT_INVALID');
 return {method:'POST',path,body:{strategy:'percentage',versions:[{version_id:attempt.candidateVersion,percentage:100}],annotations:{'workers/message':attempt.marker}}};
}
function checkLive(proof,attempt){
 check(proof?.kind==='PINO_GREENFIELD_CUTOVER_LIVE_PROOF_V1'&&proof.status==='CUTOVER_LIVE_PROOF_VERIFIED'&&
  proof.manifestSha256===attempt.manifestSha256&&proof.coreSha===attempt.coreSha&&proof.candidateVersion===attempt.candidateVersion&&
  equal(proof.predecessor,attempt.predecessor)&&proof.ingressMode==='HOLD'&&proof.candidateState==='POST_REHEARSAL_V2'&&
  proof.operationalExclusivityAssurance==='FOUNDER'&&proof.providerPerimeterVerified===true&&
  proof.dependencyEvidenceVerified===true&&proof.sharedEffectsBlocked===true&&proof.candidateDataVerified===true&&
  proof.routesVerified===true&&hex.test(proof.candidateDataSha256??'')&&hex.test(proof.routesSha256??'')&&hex.test(proof.dependencySha256??''),
 'PROMOTION_LIVE_PROOF_HOLD');
 return {candidateDataSha256:proof.candidateDataSha256,routesSha256:proof.routesSha256,dependencySha256:proof.dependencySha256};
}
// Local/fake transport is exercised by tests. In the hosted implementation the
// persist callback must write/independently verify a durable GitHub receipt BEFORE the
// driver may submit. No retries or automatic rollback, even after lost response.
export async function executeHeldCandidatePromotion({admission,upload,nonce,request,recheckAdmission,collectLiveProof,readPostProof,persist,submit,recoveryAuthority}={}){
 let attempted=false,armed=false,attempt=null,armReceipt=null,knownDeployment=null,readback=null;
 const hold=reason=>({kind:'PINO_GREENFIELD_HELD_PROMOTION_V1',status:'HOLD',reason,attempt,armReceipt,promotionAttempted:attempted,armed,
  outcomeUncertain:armed||attempted,knownDeployment,readback,productionHold:true,...flags});
 try{
  attempt=buildHeldPromotionAttempt({admission,upload,nonce,recoveryAuthority});
  check([request,recheckAdmission,collectLiveProof,readPostProof,persist,submit].every(v=>typeof v==='function'),'PROMOTION_DRIVER_INVALID');
  const manifest=admission.manifest.manifest,manifestSha256=attempt.manifestSha256,runId=attempt.runId,versionId=attempt.candidateVersion;
  const initial=structuredClone(admission),sameAdmission=async()=>check(equal(initial,admission)&&equal(await recheckAdmission(),initial),'PROMOTION_ADMISSION_LATE_DRIFT');
  const before=async()=>{
   await sameAdmission();
   const rb=await observeNonServingCandidateVersion({request,manifest,manifestSha256,runId,versionId});
   check(rb.status==='NON_SERVING_CANDIDATE_VERSION_VERIFIED'&&rb.ingressMode==='HOLD','PROMOTION_ZERO_TRAFFIC_HOLD');
   const live=checkLive(await collectLiveProof(attempt,rb),attempt);
   await sameAdmission();return live;
  };
  const first=await before();
  attempt={...attempt,liveProof:first};
  const attemptSha256=digest(attempt);
  // Even persistence failure may have left an armed record. Refuse retry.
  armed=true;
  armReceipt=await persist(structuredClone(attempt),attemptSha256);
  check(armReceipt?.status==='DURABLE_PROMOTION_ATTEMPT_VERIFIED'&&armReceipt.attemptSha256===attemptSha256&&
   armReceipt.issueNumber===attempt.issueNumber&&Number.isSafeInteger(armReceipt.commentId)&&armReceipt.commentId>0&&hex.test(armReceipt.bodySha256??''),'PROMOTION_DURABLE_ATTEMPT_HOLD');
  check(equal(await before(),first)&&digest(attempt)===attemptSha256,'PROMOTION_LATE_LIVE_DRIFT');
  attempted=true;
  const response=await submit(buildHeldPromotionProviderRequest(attempt),structuredClone(attempt),armReceipt);
  check(response?.success===true&&validUuid(response.result?.id)&&response.result.id!==attempt.predecessor.deployment&&
   equal(response.result.versions,[{version_id:versionId,percentage:100}])&&
   response.result.annotations?.['workers/message']===attempt.marker,'PROMOTION_PROVIDER_RECEIPT_HOLD');
  knownDeployment=response.result.id;
  readback=await observeServingHeldCandidateVersion({request,manifest,manifestSha256,runId,versionId,deploymentId:knownDeployment,deploymentMarker:attempt.marker});
  check(readback.status==='SERVING_HELD_CANDIDATE_VERIFIED'&&readback.ingressMode==='HOLD','PROMOTION_SERVING_READBACK_HOLD');
  const after=await readPostProof(attempt,readback);
  check(equal(checkLive(after,attempt),first),'PROMOTION_POST_DATA_OR_ROUTE_DRIFT');
  await sameAdmission();
  return {kind:'PINO_GREENFIELD_HELD_PROMOTION_V1',status:'SERVING_HELD_CANDIDATE_VERIFIED',promotionAttempted:true,armed:true,
   outcomeUncertain:false,attempt,armReceipt,knownDeployment,readback,productionHold:true,...flags};
 }catch(e){return hold(/^(CUTOVER|BOOTSTRAP)_[A-Z0-9_]+$/.test(e?.message??'')?e.message:'CUTOVER_PROMOTION_HOLD');}
}
