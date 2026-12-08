// PAP-1017 Production Preflight. Recover evidence from the original hosted
// attempt before evaluating a separate request to promote its existing version.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {readGreenfieldFailedCutoverZip,readGreenfieldSingleReviewZip} from './greenfield-release-artifact-review.mjs';
import {readOriginalCutoverArms} from './greenfield-reopen-admission.mjs';
import {reviewGreenfieldReleaseManifest} from './greenfield-final-release-manifest.mjs';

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
