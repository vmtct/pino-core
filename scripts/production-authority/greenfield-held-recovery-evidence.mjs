// PAP-1017 Production Preflight. Recover evidence from the original hosted
// attempt before evaluating a separate request to promote its existing version.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {readGreenfieldFailedCutoverZip,readGreenfieldRecoveredCutoverZip,readGreenfieldSingleReviewZip} from './greenfield-release-artifact-review.mjs';
import {readOriginalCutoverArms} from './greenfield-reopen-admission.mjs';
import {reviewGreenfieldReleaseManifest} from './greenfield-final-release-manifest.mjs';

import {parseHeldRecoveryRequest} from './greenfield-held-recovery-admission.mjs';
import {GREENFIELD_RELEASE_WORKFLOW} from './greenfield-release-request.mjs';
export const RECOVERY_PROMOTION_ARM_HEADER='PINO_GREENFIELD_RECOVERED_HELD_PROMOTION: **RECOVERY_ARMED**';
const repoId=1332939115;
const positive=v=>Number.isSafeInteger(v)&&v>0;
const hex=/^[a-f0-9]{64}$/;
const hash=v=>createHash('sha256').update(Buffer.isBuffer(v)||typeof v==='string'?v:JSON.stringify(v)).digest('hex');
const check=(ok,reason)=>{if(!ok)throw new Error('CUTOVER_RECOVERY_'+reason);};
const successful=v=>v?.status==='completed'&&v.conclusion==='success';

export function readFailedHeldCutover({api,fetchArchive,runId,issueNumber,admissionArtifactId,cutoverArtifactId,cutoverArchiveSha256,now=Date.now()}={}){
 check([runId,issueNumber,admissionArtifactId,cutoverArtifactId].every(positive)&&admissionArtifactId!==cutoverArtifactId&&
  hex.test(cutoverArchiveSha256??'')&&typeof api==='function'&&typeof fetchArchive==='function','INPUT_INVALID');
 const run=api('actions/runs/'+runId),issue=api('issues/'+issueNumber);
 check(run?.id===runId&&run.status==='completed'&&run.conclusion==='failure'&&run.run_attempt===1&&issue?.number===issueNumber&&
  issue.state==='open'&&!issue.pull_request,'ORIGINAL_CONTEXT_DRIFT');
 const start=Date.parse(run.created_at),end=Date.parse(run.updated_at);
 check(Number.isFinite(start)&&Number.isFinite(end)&&start<=end&&end<=now,'ORIGINAL_TIME_DRIFT');
 const listing=api('actions/runs/'+runId+'/artifacts?per_page=100');
 check(listing?.total_count===2&&listing.artifacts?.length===2,'ARTIFACT_CENSUS_DRIFT');
 const readArtifact=(id,name)=>{
  const meta=api('actions/artifacts/'+id),listed=listing.artifacts.filter(a=>a.id===id);
  const archive=fetchArchive(id),digest='sha256:'+hash(archive),created=Date.parse(meta?.created_at),expires=Date.parse(meta?.expires_at);
  check(listed.length===1&&Buffer.isBuffer(archive)&&meta?.id===id&&meta.name===name&&meta.size_in_bytes===archive.length&&
   meta.expired===false&&meta.digest===digest&&start<=created&&created<=end&&now<expires&&
   meta.workflow_run?.id===runId&&meta.workflow_run.repository_id===repoId&&meta.workflow_run.head_repository_id===repoId&&
   meta.workflow_run.head_sha===run.head_sha&&meta.workflow_run.head_branch==='main'&&
   ['id','name','size_in_bytes','expired','digest','created_at','expires_at','workflow_run'].every(k=>equal(meta[k],listed[0][k])),
  'ARTIFACT_PROVENANCE_DRIFT');
  return archive;
 };
 const jobs=api('actions/runs/'+runId+'/attempts/1/jobs?per_page=100'),rows=jobs?.jobs;
 check(Array.isArray(rows)&&jobs.total_count===rows.length&&rows.length===4&&new Set(rows.map(j=>j.name)).size===4&&
  rows.every(j=>j.run_id===runId&&j.run_attempt===1&&j.head_sha===run.head_sha&&j.status==='completed'),'JOB_CENSUS_DRIFT');
 const job=name=>rows.find(j=>j.name===name);
 const step=(j,name,conclusion)=>j?.steps?.filter(s=>s.name===name&&s.status==='completed'&&s.conclusion===conclusion).length===1;
 const reviewed=job('admission'),held=job('protected-cutover');
 check(successful(reviewed)&&step(reviewed,'Review exact protected request and independently verify hosted archives','success')&&
  step(reviewed,'Verify cutover host and ingress contract without credentials','success')&&held?.conclusion==='failure'&&
  step(held,'Install locked runtime dependencies','success')&&step(held,'Execute exact held clean cutover','failure')&&
  step(held,'Preserve cutover and recovery receipts','success')&&job('candidate-bootstrap')?.conclusion==='skipped'&&
  job('protected-reopen')?.conclusion==='skipped','JOB_PROVENANCE_DRIFT');
 const admissionArchive=readArtifact(admissionArtifactId,'greenfield-protected-admission-review-'+runId+'-1');
 const admission=JSON.parse(readGreenfieldSingleReviewZip(admissionArchive,'greenfield-protected-admission-review.json'));
 const {evidenceHash,...payload}=admission;
 const {request:context,artifacts,manifest:review}=payload;
 check(admission.kind==='PINO_GREENFIELD_PROTECTED_ADMISSION_REVIEW_V1'&&admission.status==='REVIEW_PROTECTED_CONTEXT_AND_ARTIFACTS_ONLY'&&
  hash(payload)===evidenceHash&&context?.issueNumber===issueNumber&&context.issueId===issue.id&&Number(context.runId)===runId&&
  context.authorizationBodySha256===hash(issue.body)&&context.fields?.CORE_SHA===run.head_sha&&
  admission.targetSnapshot?.status==='REVIEW_POST_REHEARSAL_V2_SNAPSHOT_ONLY'&&
  admission.candidateRehearsal?.status==='REVIEW_EXACT_CANDIDATE_REHEARSAL_ONLY'&&
  equal(reviewGreenfieldReleaseManifest({context,artifacts}),review)&&review?.status==='REVIEW_IMMUTABLE_RELEASE_PLAN_ONLY'&&
  review.manifest.mode==='GREENFIELD_CLEAN_CUTOVER','ADMISSION_DRIFT');
 const {manifest,manifestSha256}=review;
 const arms=readOriginalCutoverArms({api,issue,run,manifest,manifestSha256});
 check(!arms.promotion,'ORIGINAL_PROMOTION_ALREADY_ARMED');
 const archive=readArtifact(cutoverArtifactId,'greenfield-protected-cutover-'+runId+'-1');
 check(hash(archive)===cutoverArchiveSha256,'APPROVED_ARCHIVE_DRIFT');
 const entries=readGreenfieldFailedCutoverZip(archive,runId);
 const read=name=>JSON.parse(entries.get(name).toString('utf8'));
 const receipt=read('greenfield-protected-cutover.json'),prefix='greenfield-cutover-'+runId+'-';
 const preflight=read(prefix+'preflight.json'),upload=read(prefix+'upload.json'),arm=read(prefix+'upload-arm.json');
 check(receipt.kind==='PINO_GREENFIELD_PROTECTED_CUTOVER_V1'&&receipt.status==='HOLD'&&receipt.phase==='upload'&&
  receipt.reason==='CUTOVER_UPLOAD_OUTPUT_AMBIGUOUS'&&receipt.productionHold===true&&receipt.promotion===null&&
  equal(receipt.preflight,preflight)&&equal(receipt.upload,upload)&&
  preflight.status==='CUTOVER_LIVE_PRE_UPLOAD_VERIFIED'&&preflight.coreSha===run.head_sha&&preflight.manifestSha256===manifestSha256&&
  ['candidateDataSha256','routesSha256','dependencySha256'].every(k=>hex.test(preflight[k]))&&
  upload.kind==='PINO_GREENFIELD_NON_SERVING_UPLOAD_V1'&&upload.status==='HOLD'&&upload.uploadAttempted===true&&
  upload.outcomeUncertain===true&&upload.knownVersion===null&&upload.receipt===null&&upload.readback===null&&upload.reason===receipt.reason&&
  [receipt,upload].every(x=>['releaseAuthorized','reopenAuthorized','rollbackAuthorized','deleteAuthorized','deployable'].every(k=>x[k]===false))&&
  equal(upload.attempt,arms.upload.attempt)&&equal(arm.attempt,arms.upload.attempt)&&
  equal(arm.receipt,{status:'DURABLE_UPLOAD_ATTEMPT_VERIFIED',...arms.upload.receipt}),'FAILURE_RECEIPT_DRIFT');
 return {admission,preflight,uploadArm:arms.upload,cutoverArchiveSha256};
}

// Verify the durable bot arm from the recovery run and its immutable completed
// hosted archive before a separate OPEN request can consume the held version.
export function readRecoveredHeldCutover({context,api,fetchArchive,now=Date.now()}){
 const f=context.fields,runId=Number(f.RECOVERY_RUN_ID),issueNumber=Number(f.RECOVERY_ISSUE_NUMBER);
 const reconciliationRequired=Boolean(f.RECOVERY_CONTROL_SHA),recoveryControl=f.RECOVERY_CONTROL_SHA??f.CONTROL_SHA;
 const issue=api('issues/'+issueNumber),run=api('actions/runs/'+runId),workflow=api('actions/workflows/core-greenfield-production-release.yml');
 const founder=v=>v?.login==='vmtct'&&v.id===56582243;
 const repository=v=>v?.full_name==='vmtct/pino-core'&&v.id===repoId;
 const recovery=parseHeldRecoveryRequest(issue?.title,issue?.body);
 check(issue?.number===issueNumber&&positive(issue.id)&&issue.state==='open'&&!issue.pull_request&&founder(issue.user)&&
  recovery.CONTROL_SHA===recoveryControl&&recovery.CORE_SHA===f.CORE_SHA&&recovery.RELEASE_RUN_ID===f.RELEASE_RUN_ID&&
  recovery.RELEASE_ISSUE_NUMBER===f.RELEASE_ISSUE_NUMBER&&recovery.RELEASE_MANIFEST_SHA256===f.RELEASE_MANIFEST_SHA256&&
  recovery.HELD_VERSION===f.HELD_VERSION&&
  workflow?.path===GREENFIELD_RELEASE_WORKFLOW&&workflow.state==='active'&&positive(workflow.id)&&run?.workflow_id===workflow.id&&
  run.id===runId&&run.status==='completed'&&run.conclusion===(reconciliationRequired?'failure':'success')&&run.run_attempt===1&&run.path===workflow.path&&run.event==='issues'&&
  run.head_sha===recoveryControl&&run.head_branch==='main'&&founder(run.actor)&&founder(run.triggering_actor)&&
  repository(run.repository)&&repository(run.head_repository)&&run.display_title==='Core greenfield production release #'+issueNumber+' @ '+recoveryControl,
  'HELD_RUN_CONTEXT_DRIFT');
 const original=readFailedHeldCutover({api,fetchArchive,now,runId:Number(f.RELEASE_RUN_ID),issueNumber:Number(f.RELEASE_ISSUE_NUMBER),
  admissionArtifactId:Number(recovery.ADMISSION_ARTIFACT_ID),cutoverArtifactId:Number(recovery.CUTOVER_ARTIFACT_ID),cutoverArchiveSha256:recovery.CUTOVER_ARCHIVE_SHA256});
 check(original.admission.manifest.manifestSha256===f.RELEASE_MANIFEST_SHA256&&original.admission.request.authorizationBodySha256===f.RELEASE_BODY_SHA256&&
  original.admission.request.fields.CORE_SHA===f.CORE_SHA,'HELD_ORIGINAL_SCOPE_DRIFT');
 const jobs=api('actions/runs/'+runId+'/attempts/1/jobs?per_page=100'),rows=jobs?.jobs;
 check(Array.isArray(rows)&&jobs.total_count===5&&rows.length===5&&new Set(rows.map(j=>j.name)).size===5&&
  rows.every(j=>j.run_id===runId&&j.run_attempt===1&&j.head_sha===recoveryControl&&j.status==='completed')&&
  ['candidate-bootstrap','protected-cutover','protected-reopen'].every(n=>rows.find(j=>j.name===n)?.conclusion==='skipped'),
  'HELD_JOB_CENSUS_DRIFT');
 for(const [name,steps] of [['admission',['Review exact protected request and independently verify hosted archives','Verify cutover host and ingress contract without credentials']],
  ['protected-recovery',['Promote exact recovered held candidate','Preserve recovered held receipts']]]){
  const job=rows.find(j=>j.name===name);
  const failed=reconciliationRequired&&name==='protected-recovery';
  check(job?.status==='completed'&&job.conclusion===(failed?'failure':'success')&&steps.every(n=>job.steps?.filter(s=>s.name===n&&s.status==='completed'&&s.conclusion===(failed&&n==='Promote exact recovered held candidate'?'failure':'success')).length===1),'HELD_JOB_PROVENANCE_DRIFT');
 }
 const artifactId=Number(f.HELD_ARTIFACT_ID),archive=fetchArchive(artifactId),digest='sha256:'+hash(archive);
 const listing=api('actions/runs/'+runId+'/artifacts?per_page=100'),meta=api('actions/artifacts/'+artifactId),listed=listing?.artifacts?.find(x=>x.id===artifactId);
 const start=Date.parse(run.created_at),end=Date.parse(run.updated_at),created=Date.parse(meta?.created_at);
 check(listing?.total_count===2&&listing.artifacts?.length===2&&listing.artifacts.filter(x=>x.name==='greenfield-protected-admission-review-'+runId+'-1').length===1&&
  digest==='sha256:'+f.HELD_ARCHIVE_SHA256&&meta?.name==='greenfield-protected-recovery-'+runId+'-1'&&meta.id===artifactId&&
  meta.expired===false&&meta.size_in_bytes===archive.length&&meta.digest===digest&&start<=created&&created<=end&&end<=now&&now<Date.parse(meta.expires_at)&&
  meta.workflow_run?.id===runId&&meta.workflow_run.repository_id===repoId&&meta.workflow_run.head_repository_id===repoId&&meta.workflow_run.head_sha===recoveryControl&&
  meta.workflow_run.head_branch==='main'&&['id','name','size_in_bytes','expired','digest','created_at','expires_at','workflow_run'].every(k=>equal(meta[k],listed?.[k])),
  'HELD_ARTIFACT_DRIFT');
 const files=readGreenfieldRecoveredCutoverZip(archive,runId);
 const read=name=>JSON.parse(files.get(name).toString('utf8'));
 const receipt=read('greenfield-protected-recovery.json'),prefix='greenfield-recovery-'+runId+'-';
 const preflight=read(prefix+'preflight.json'),upload=read(prefix+'upload.json'),promotion=read(prefix+'promotion.json');
 const {receiptSha256,...uploadProof}=upload.receipt??{},observation=uploadProof.observation;
 const expectedReceipt=reconciliationRequired?receipt.status==='HOLD'&&receipt.phase==='promotion'&&
  receipt.reason==='CUTOVER_PROMOTION_PROVIDER_RECEIPT_HOLD'&&receipt.heldVersion===undefined&&receipt.heldDeployment===undefined:
  receipt.status==='SERVING_HELD_AWAITING_SEPARATE_REOPEN_APPROVAL'&&receipt.heldVersion===f.HELD_VERSION&&receipt.heldDeployment===f.HELD_DEPLOYMENT;
 check(receipt.kind==='PINO_GREENFIELD_PROTECTED_CUTOVER_V1'&&expectedReceipt&&receipt.productionHold===true&&
  equal(receipt.preflight,preflight)&&preflight.staging?.sourceSha===recoveryControl&&positive(preflight.staging.runId)&&
  preflight.staging.traffic===100&&equal({...preflight,staging:original.preflight.staging},original.preflight)&&equal(receipt.upload,upload)&&equal(receipt.promotion,promotion)&&
  [receipt,upload,promotion].every(x=>['releaseAuthorized','reopenAuthorized','rollbackAuthorized','deleteAuthorized','deployable'].every(k=>x[k]===false))&&
  upload.kind==='PINO_GREENFIELD_RECONCILED_UPLOAD_V1'&&upload.status==='NON_SERVING_RECOVERED_UPLOAD_VERIFIED'&&upload.outcomeUncertain===false&&
  upload.knownVersion===f.HELD_VERSION&&equal(upload.attempt,original.uploadArm.attempt)&&uploadProof.versionId===f.HELD_VERSION&&
  uploadProof.kind==='PINO_GREENFIELD_READ_ONLY_RECOVERY_RECEIPT_V1'&&uploadProof.originalArchiveSha256===original.cutoverArchiveSha256&&
  equal(uploadProof.originalArm,original.uploadArm.receipt)&&receiptSha256===hash(uploadProof)&&
  observation?.status==='EXACT_NON_SERVING_CANDIDATE_OBSERVED'&&observation.versionId===f.HELD_VERSION&&
  observation.uploadAttemptSha256===original.uploadArm.receipt.attemptSha256&&equal(observation.readback,upload.readback)&&
  upload.readback?.ingressMode==='HOLD'&&upload.readback.candidateTraffic===0,'HELD_UPLOAD_RECEIPT_DRIFT');
 const attempt=promotion.attempt,arm=promotion.armReceipt,authority={issueNumber,runId,bodySha256:hash(issue.body)};
 const originalIssue=api('issues/'+f.RELEASE_ISSUE_NUMBER),comments=api('issues/'+f.RELEASE_ISSUE_NUMBER+'/comments?per_page=100');
 const candidates=comments?.filter(c=>c.body?.startsWith(RECOVERY_PROMOTION_ARM_HEADER));
 check(Array.isArray(comments)&&comments.length===originalIssue.comments&&comments.length<100&&new Set(comments.map(c=>c.id)).size===comments.length&&
  candidates.length===1,'HELD_ARM_CENSUS_DRIFT');
 const comment=candidates[0],fresh=api('issues/comments/'+comment.id),armTime=Date.parse(comment.created_at);
 const bot=u=>u?.id===41898282&&u.login==='github-actions[bot]'&&u.type==='Bot';
 const expectedBody=RECOVERY_PROMOTION_ARM_HEADER+'\n\nAttempt SHA-256: '+hash(attempt)+'\n\n'+JSON.stringify(attempt);
 const expectedPromotion=reconciliationRequired?promotion.status==='HOLD'&&promotion.reason==='CUTOVER_PROMOTION_PROVIDER_RECEIPT_HOLD'&&
  promotion.armed===true&&promotion.promotionAttempted===true&&promotion.outcomeUncertain===true&&promotion.knownDeployment===null&&promotion.readback===null:
  promotion.status==='SERVING_HELD_CANDIDATE_VERIFIED'&&promotion.outcomeUncertain===false&&promotion.knownDeployment===f.HELD_DEPLOYMENT&&
  promotion.readback?.status==='SERVING_HELD_CANDIDATE_VERIFIED'&&promotion.readback.candidateVersion===f.HELD_VERSION&&
  promotion.readback.deploymentId===f.HELD_DEPLOYMENT&&promotion.readback.ingressMode==='HOLD'&&promotion.readback.candidateTraffic===100&&
  promotion.readback.liveAndPreviewPerimeterObserved===true;
 check(positive(comment.id)&&start<=armTime&&armTime<=end&&comment.created_at===comment.updated_at&&bot(comment.user)&&bot(fresh?.user)&&
  comment.issue_url==='https://api.github.com/repos/vmtct/pino-core/issues/'+f.RELEASE_ISSUE_NUMBER&&comment.body===expectedBody&&
  ['id','body','issue_url','created_at','updated_at'].every(k=>fresh[k]===comment[k])&&
  equal(arm,{status:'DURABLE_PROMOTION_ATTEMPT_VERIFIED',attemptSha256:hash(attempt),issueNumber:Number(f.RELEASE_ISSUE_NUMBER),commentId:comment.id,bodySha256:hash(comment.body)})&&
  promotion.kind==='PINO_GREENFIELD_HELD_PROMOTION_V1'&&expectedPromotion&&equal(attempt.recoveryAuthority,authority)&&attempt.candidateVersion===f.HELD_VERSION&&
  attempt.issueNumber===Number(f.RELEASE_ISSUE_NUMBER)&&attempt.runId===Number(f.RELEASE_RUN_ID)&&attempt.coreSha===f.CORE_SHA&&
  attempt.authorizationBodySha256===f.RELEASE_BODY_SHA256&&attempt.manifestSha256===f.RELEASE_MANIFEST_SHA256&&
  equal(attempt.predecessor,original.admission.manifest.manifest.sourceManifest.predecessor)&&
  attempt.ingressMode==='HOLD'&&attempt.uploadSha256===hash(upload)&&attempt.uploadReceiptSha256===receiptSha256&&
  ['candidateDataSha256','routesSha256','dependencySha256'].every(k=>hex.test(attempt.liveProof?.[k]??'')&&attempt.liveProof[k]===preflight[k]),'HELD_PROMOTION_RECEIPT_DRIFT');
 return {receipt,artifactId,digest,recovery,original,reconciliationRequired,arms:{upload:original.uploadArm,promotion:{attempt,receipt:arm}}};
}
