// PAP-1017 Production Preflight. Exact non-serving upload phase only.
// Protected host must independently obtain the approved request and all live
// admission evidence. This module never promotes, reopens or rolls back.
import {isDeepStrictEqual as equal} from 'node:util';
import {createHash} from 'node:crypto';
import {reviewGreenfieldReleaseManifest} from './greenfield-final-release-manifest.mjs';
import {prepareCutoverUpload} from './greenfield-cutover-upload.mjs';
import {observeNonServingCandidateVersion} from './greenfield-cutover-version-readback.mjs';
import {observeBootstrapPerimeter} from './greenfield-protected-bootstrap.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const flags=Object.freeze({releaseAuthorized:false,reopenAuthorized:false,rollbackAuthorized:false,deleteAuthorized:false,deployable:false});
const check=(ok,reason)=>{if(!ok)throw Error('CUTOVER_'+reason);};
const hash=b=>createHash('sha256').update(b).digest('hex');

export function parseCandidateUploadReceipt(bytes,{predecessorVersion,startedAt,completedAt}={}){
 check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=64*1024,'UPLOAD_OUTPUT_INVALID');
 let rows;
 try{rows=bytes.toString('utf8').trimEnd().split(/\r?\n/).map(line=>JSON.parse(line));}
 catch{throw Error('CUTOVER_UPLOAD_OUTPUT_INVALID');}
 const row=rows.at(-1),session=rows.length===2?rows[0]:null;
 check(row?.type==='version-upload'&&(rows.length===1||(rows.length===2&&session?.type==='wrangler-session')),'UPLOAD_OUTPUT_AMBIGUOUS');
 const timestamp=Date.parse(row.timestamp);
 if(session){
  const sessionTime=Date.parse(session.timestamp);
  check(session.version===1&&typeof session.wrangler_version==='string'&&/^\d+\.\d+\.\d+$/.test(session.wrangler_version)&&
   Array.isArray(session.command_line_args)&&session.command_line_args[0]==='versions'&&session.command_line_args[1]==='upload'&&
   Number.isFinite(sessionTime)&&startedAt<=sessionTime&&sessionTime<=timestamp,'UPLOAD_SESSION_DRIFT');
 }
 check(row.version===1&&row.worker_name==='pino-core'&&row.wrangler_environment==='production'&&
   row.worker_name_overridden===false&&uuid.test(row.version_id??'')&&row.version_id!==predecessorVersion&&
   row.preview_url==null&&row.preview_alias_url==null&&Number.isFinite(timestamp)&&
   Number.isFinite(startedAt)&&Number.isFinite(completedAt)&&startedAt<=timestamp&&timestamp<=completedAt,'UPLOAD_OUTPUT_IDENTITY_DRIFT');
 return {versionId:row.version_id,receiptSha256:hash(bytes),timestamp:row.timestamp};
}

// Injection boundary: the registered protected job supplies trusted admission,
// the bounded provider read transport, and its one-shot upload driver. This
// function's local/synthetic result is never authority to release traffic.
export async function executeNonServingCandidateUpload({admission,configBytes,bundleBytes,sourceMapBytes,request,recheckAdmission,driver,now=Date.now}={}){
 let attempted=false,priorAttemptUncertain=false,knownVersion=null,attempt=null,receipt=null,readback=null;
 const hold=reason=>({kind:'PINO_GREENFIELD_NON_SERVING_UPLOAD_V1',status:'HOLD',reason,
   uploadAttempted:attempted,outcomeUncertain:attempted||priorAttemptUncertain,knownVersion,attempt,receipt,readback,...flags});
 try{
   const {evidenceHash,...payload}=admission??{};
   check(admission?.kind==='PINO_GREENFIELD_PROTECTED_ADMISSION_REVIEW_V1'&&evidenceHash===hash(JSON.stringify(payload))&&
     admission.status==='REVIEW_PROTECTED_CONTEXT_AND_ARTIFACTS_ONLY'&&
     admission.releaseAuthorized===false&&admission.deployable===false&&admission.providerEvidenceVerified===false&&
     admission.targetSnapshot?.status==='REVIEW_POST_REHEARSAL_V2_SNAPSHOT_ONLY'&&
     admission.targetSnapshot.releaseAuthorized===false&&admission.targetSnapshot.deployable===false&&admission.targetSnapshot.providerMutationAuthorized===false,'PROTECTED_ADMISSION_INVALID');
   const {request:context,artifacts,manifest:review,targetSnapshot,candidateRehearsal}=admission;
   check(candidateRehearsal?.kind==='PINO_GREENFIELD_CANDIDATE_RELEASE_EVIDENCE_V1'&&candidateRehearsal.status==='REVIEW_EXACT_CANDIDATE_REHEARSAL_ONLY'&&
     candidateRehearsal.fixtureGeneration==='retained-v2'&&candidateRehearsal.coreSha===context.fields.CORE_SHA&&
     candidateRehearsal.teamSha===context.fields.TEAM_SHA&&candidateRehearsal.evaluatorSha===context.fields.EVALUATOR_SHA&&
     candidateRehearsal.snapshotRunId===targetSnapshot.runId&&candidateRehearsal.snapshotArtifactId===targetSnapshot.artifactId&&
     candidateRehearsal.releaseAuthorized===false&&candidateRehearsal.providerEvidenceVerified===false&&
     Number.isSafeInteger(candidateRehearsal.runId)&&candidateRehearsal.runId>0&&Number.isSafeInteger(candidateRehearsal.artifactId)&&candidateRehearsal.artifactId>0&&
     /^[a-f0-9]{64}$/.test(candidateRehearsal.planSha256??'')&&/^sha256:[a-f0-9]{64}$/.test(candidateRehearsal.archiveDigest??''),'CANDIDATE_QA_EVIDENCE_HOLD');
   const recomputed=reviewGreenfieldReleaseManifest({context,artifacts});
   check(recomputed.status==='REVIEW_IMMUTABLE_RELEASE_PLAN_ONLY'&&equal(recomputed,review),'IMMUTABLE_MANIFEST_DRIFT');
   const {manifest,manifestSha256}=review,runId=Number(context.runId);
   const pins=manifest.candidateAcceptance;
   check(pins?.rehearsal.issueNumber===candidateRehearsal.issueNumber&&pins.rehearsal.runId===candidateRehearsal.runId&&
     pins.rehearsal.artifactId===candidateRehearsal.artifactId&&pins.rehearsal.planSha256===candidateRehearsal.planSha256&&
     'sha256:'+pins.rehearsal.archiveSha256===candidateRehearsal.archiveDigest&&pins.targetSnapshot.runId===targetSnapshot.runId&&
     pins.targetSnapshot.artifactId===targetSnapshot.artifactId&&pins.targetSnapshot.archiveSha256===targetSnapshot.archiveSha256,'APPROVED_CANDIDATE_ACCEPTANCE_DRIFT');
   check(targetSnapshot.sourceSha===manifest.sourceManifest.source.core&&targetSnapshot.candidateDbId===manifest.sourceManifest.target.candidateDb&&
     context.authorizationBodySha256?.match(/^[a-f0-9]{64}$/)&&Number.isSafeInteger(context.issueNumber)&&context.issueNumber>0,'APPROVAL_OR_SNAPSHOT_DRIFT');
   check(typeof recheckAdmission==='function'&&typeof request==='function'&&typeof now==='function'&&
     typeof driver?.prepare==='function'&&typeof driver?.arm==='function'&&typeof driver?.submit==='function','UPLOAD_DRIVER_INVALID');
   const prepared=prepareCutoverUpload({manifest,manifestSha256,runId,review:artifacts,configBytes,bundleBytes});
   check(Buffer.isBuffer(sourceMapBytes)&&sourceMapBytes.length>0&&sourceMapBytes.length<=32*1024*1024,'SOURCE_MAP_INVALID');
   const exact={issueNumber:context.issueNumber,authorizationBodySha256:context.authorizationBodySha256,
     manifestSha256,runId,coreSha:prepared.coreSha,marker:prepared.marker,bundleSha256:prepared.bundleSha256,configSha256:prepared.configSha256,sourceMapSha256:hash(sourceMapBytes)};
   const original=structuredClone(admission);
   const recheck=async()=>{check(equal(admission,original)&&equal(await recheckAdmission(),original),'LATE_PROTECTED_ADMISSION_DRIFT');};
   await recheck();
   // Prepare invokes locked Wrangler dry-run without a provider credential.
   const dry=await driver.prepare({prepared,configBytes,bundleBytes,sourceMapBytes});
   check(dry?.bundleSha256===prepared.bundleSha256&&dry.configSha256===prepared.configSha256&&dry.sourceMapSha256===exact.sourceMapSha256,'DRY_RUN_BYTES_DRIFT');
   await observeBootstrapPerimeter({request,plan:manifest.sourceManifest});
   await recheck();
   // No automatic retry. An armed record, even with no output, requires
   // independent readback/recovery rather than submitting again.
   const armedAt=now();check(Number.isFinite(armedAt),'UPLOAD_CLOCK_INVALID');
   attempt={...exact,armedAt:new Date(armedAt).toISOString()};
   try{await driver.arm(attempt);}catch(e){priorAttemptUncertain=true;throw e;}
   attempted=true;
   const startedAt=now();
   const output=await driver.submit(prepared);
   const completedAt=now();
   receipt=parseCandidateUploadReceipt(output,{predecessorVersion:manifest.sourceManifest.predecessor.version,startedAt,completedAt});
   knownVersion=receipt.versionId;
   readback=await observeNonServingCandidateVersion({request,manifest,manifestSha256,runId,versionId:knownVersion});
   check(readback.status==='NON_SERVING_CANDIDATE_VERSION_VERIFIED','UPLOAD_INDEPENDENT_READBACK_HOLD');
   await recheck();
   return {kind:'PINO_GREENFIELD_NON_SERVING_UPLOAD_V1',status:'NON_SERVING_UPLOAD_VERIFIED',uploadAttempted:true,outcomeUncertain:false,
     knownVersion,attempt,receipt,readback,...flags};
 }catch(e){return hold(typeof e?.message==='string'&&/^(CUTOVER|BOOTSTRAP)_[A-Z0-9_]+$/.test(e.message)?e.message:'CUTOVER_UPLOAD_HOLD');}
}
