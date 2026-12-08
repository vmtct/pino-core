// PAP-1017 Production Preflight. Independently review the original held
// release and the separate Founder reopening request. Review only.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {parseGreenfieldReleaseRequest,CLEAN_CUTOVER_CONFIRM,GREENFIELD_RELEASE_TITLE,GREENFIELD_RELEASE_WORKFLOW} from './greenfield-release-request.mjs';
import {reviewGreenfieldReleaseManifest} from './greenfield-final-release-manifest.mjs';
import {prepareCutoverUpload} from './greenfield-cutover-upload.mjs';
import {buildCandidateVersionMarker} from './greenfield-cutover-version-readback.mjs';
import {readGreenfieldHeldCutoverZip} from './greenfield-release-artifact-review.mjs';

import {verifyRecoveryControl} from './greenfield-held-recovery-admission.mjs';
export const REOPEN_TITLE='[GPT] Core greenfield production reopen';
export const REOPEN_CONFIRM='REOPEN_GREENFIELD_HELD_CANDIDATE_ONLY';
export const OPEN_RECOVERY_CONFIRM='PROMOTE_EXISTING_GREENFIELD_OPEN_ONLY';
const repo='vmtct/pino-core',repoId=1332939115,founderId=56582243;
const sha=/^[a-f0-9]{40}$/,hex=/^[a-f0-9]{64}$/,uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/,positive=/^[1-9][0-9]{0,15}$/;
const h=b=>createHash('sha256').update(Buffer.isBuffer(b)||typeof b==='string'?b:JSON.stringify(b)).digest('hex');
const check=(ok,reason)=>{if(!ok)throw Error('REOPEN_'+reason);};
const n=v=>Number.isSafeInteger(v)&&v>0;
const actor=u=>u?.login==='vmtct'&&u.id===founderId;
const repository=r=>r?.full_name===repo&&r.id===repoId;
const bot=u=>u?.login==='github-actions[bot]'&&u.id===41898282&&u.type==='Bot';
const flags=Object.freeze({productionHold:true,releaseAuthorized:false,reopenAuthorized:false,rollbackAuthorized:false,deleteAuthorized:false,deployable:false});
const fields=Object.freeze({CONFIRM:null,CORE_SHA:sha,RELEASE_ISSUE_NUMBER:positive,RELEASE_RUN_ID:positive,RELEASE_BODY_SHA256:hex,RELEASE_MANIFEST_SHA256:hex,HELD_ARTIFACT_ID:positive,HELD_ARCHIVE_SHA256:hex,HELD_VERSION:uuid,HELD_DEPLOYMENT:uuid,OPEN_CONFIG_SHA256:hex});
const recoveryFields=Object.freeze({...fields,CONTROL_SHA:sha,RECOVERY_ISSUE_NUMBER:positive,RECOVERY_RUN_ID:positive});
// A later control-only commit must explicitly pin the failed recovery's own source.
const reconciliationFields=Object.freeze({...recoveryFields,RECOVERY_CONTROL_SHA:sha});
const openRecoveryFields=Object.freeze({...reconciliationFields,OPEN_CONTROL_SHA:sha,OPEN_ISSUE_NUMBER:positive,OPEN_RUN_ID:positive,OPEN_BODY_SHA256:hex,OPEN_ADMISSION_ARTIFACT_ID:positive,OPEN_ADMISSION_ARCHIVE_SHA256:hex,OPEN_EXECUTION_ARTIFACT_ID:positive,OPEN_EXECUTION_ARCHIVE_SHA256:hex,OPEN_VERSION:uuid,OPEN_PROMOTION_ARM_SHA256:hex});
const success=r=>r?.status==='completed'&&r.conclusion==='success';
const denied=v=>v?.releaseAuthorized===false&&v.reopenAuthorized===false&&v.rollbackAuthorized===false;
export function parseReopenRequest(title,body){
 check(title===REOPEN_TITLE&&typeof body==='string'&&body.length<=4096,'REQUEST_TITLE_OR_BODY');
 const normalized=body.replace(/\r\n/g,'\n').replace(/\n$/,'');
 const rows=normalized.split('\n'),result=Object.create(null);
 const shape=rows.length===Object.keys(openRecoveryFields).length?openRecoveryFields:rows.length===Object.keys(reconciliationFields).length?reconciliationFields:rows.length===Object.keys(recoveryFields).length?recoveryFields:fields;
 check(rows.length===Object.keys(shape).length,'REQUEST_FIELD_SET');
 for(const row of rows){
  const m=/^([A-Z_0-9]+): ([\x21-\x7e]+)$/.exec(row);
  check(m&&Object.hasOwn(shape,m[1])&&!Object.hasOwn(result,m[1]),'REQUEST_FIELD_INVALID');
  const pattern=shape[m[1]],v=m[2];
  check(pattern?pattern.test(v)&&(pattern!==positive||n(Number(v))):v===(shape===openRecoveryFields?OPEN_RECOVERY_CONFIRM:REOPEN_CONFIRM),'REQUEST_VALUE_INVALID');
  result[m[1]]=v;
 }
 check(result.HELD_VERSION!==result.HELD_DEPLOYMENT&&(!result.CONTROL_SHA||result.CONTROL_SHA!==result.CORE_SHA&&
  result.RECOVERY_RUN_ID!==result.RELEASE_RUN_ID&&result.RECOVERY_ISSUE_NUMBER!==result.RELEASE_ISSUE_NUMBER)&&
  (!result.RECOVERY_CONTROL_SHA||result.RECOVERY_CONTROL_SHA!==result.CORE_SHA&&result.RECOVERY_CONTROL_SHA!==result.CONTROL_SHA),'REQUEST_ID_ALIAS');
 check(!result.OPEN_CONTROL_SHA||new Set([result.CORE_SHA,result.RECOVERY_CONTROL_SHA,result.OPEN_CONTROL_SHA,result.CONTROL_SHA]).size===4&&
  new Set([result.RELEASE_RUN_ID,result.RECOVERY_RUN_ID,result.OPEN_RUN_ID]).size===3&&new Set([result.RELEASE_ISSUE_NUMBER,result.RECOVERY_ISSUE_NUMBER,result.OPEN_ISSUE_NUMBER]).size===3&&
  new Set([result.HELD_ARTIFACT_ID,result.OPEN_ADMISSION_ARTIFACT_ID,result.OPEN_EXECUTION_ARTIFACT_ID]).size===3&&result.OPEN_VERSION!==result.HELD_VERSION&&result.OPEN_VERSION!==result.HELD_DEPLOYMENT,'OPEN_RECOVERY_ID_ALIAS');
 return {kind:'PINO_GREENFIELD_REOPEN_REQUEST_V1',status:'REQUEST_SHAPE_ONLY',fields:{...result},bodySha256:h(body),...flags};
}
// Same independently verified bundle and config; only the immutable ingress
// value changes. The new config digest must be in the separate Founder issue.
export function prepareReopenConfig({manifest,manifestSha256,runId,review,configBytes,bundleBytes}={}){
 const held=prepareCutoverUpload({manifest,manifestSha256,runId,review,configBytes,bundleBytes});
 const old=JSON.parse(configBytes.toString('utf8')),next=structuredClone(old);
 check(old.env.production.vars.PINO_GREENFIELD_INGRESS_MODE==='HOLD','HELD_CONFIG_DRIFT');
 next.env.production.vars.PINO_GREENFIELD_INGRESS_MODE='OPEN';
 const bytes=Buffer.from(JSON.stringify(next,null,2)+'\n','utf8');
 const reverse=structuredClone(next);reverse.env.production.vars.PINO_GREENFIELD_INGRESS_MODE='HOLD';
 check(equal(old,reverse)&&h(bytes)!==held.configSha256,'OPEN_CONFIG_DIFF_DRIFT');
 return {configBytes:bytes,configSha256:h(bytes),heldConfigSha256:held.configSha256,bundleSha256:held.bundleSha256};
}
export function reviewReopenContext({event,env,api,git}={}){
 try{
  check(env?.GITHUB_ACTIONS==='true'&&env.GITHUB_REPOSITORY===repo&&env.GITHUB_REPOSITORY_ID===String(repoId)&&env.GITHUB_EVENT_NAME==='issues'&&
   env.GITHUB_ACTOR==='vmtct'&&env.GITHUB_ACTOR_ID===String(founderId)&&env.GITHUB_REF==='refs/heads/main'&&
   env.GITHUB_WORKFLOW_REF===repo+'/'+GREENFIELD_RELEASE_WORKFLOW+'@refs/heads/main'&&env.GITHUB_RUN_ATTEMPT==='1'&&
   positive.test(env.GITHUB_RUN_ID??'')&&n(Number(env.GITHUB_RUN_ID))&&typeof api==='function'&&typeof git==='function','PROTECTED_CONTEXT_REQUIRED');
  const issueNo=event?.issue?.number;
  check(event?.action==='opened'&&repository(event.repository)&&actor(event.sender)&&actor(event.issue?.user)&&n(issueNo)&&n(event.issue.id),'FOUNDER_EVENT_REQUIRED');
  const parsed=parseReopenRequest(event.issue.title,event.issue.body),f=parsed.fields,issue=api('issues/'+issueNo),runId=Number(env.GITHUB_RUN_ID);
  check(repository(api(''))&&issue?.id===event.issue.id&&issue.number===issueNo&&actor(issue.user)&&issue.state==='open'&&event.issue.state==='open'&&
   !issue.pull_request&&!event.issue.pull_request&&issue.title===REOPEN_TITLE&&issue.body===event.issue.body&&issueNo!==Number(f.RELEASE_ISSUE_NUMBER)&&runId!==Number(f.RELEASE_RUN_ID),'FOUNDER_ISSUE_DRIFT');
  const control=f.CONTROL_SHA??f.CORE_SHA;
  check(env.GITHUB_SHA===control&&env.GITHUB_WORKFLOW_SHA===control&&git(['rev-parse','HEAD']).toString('utf8').trim()===control&&
   git(['status','--porcelain']).length===0&&api('git/ref/heads/main')?.object?.sha===control,'MAIN_DRIFT');
  if(f.CONTROL_SHA){
   check(issueNo!==Number(f.RECOVERY_ISSUE_NUMBER)&&runId!==Number(f.RECOVERY_RUN_ID),'RECOVERY_CONTEXT_ALIAS');
   verifyRecoveryControl({api,git,coreSha:f.CORE_SHA,controlSha:control});
   if(f.RECOVERY_CONTROL_SHA)check(git(['merge-base',f.RECOVERY_CONTROL_SHA,control]).toString('utf8').trim()===f.RECOVERY_CONTROL_SHA&&
    git(['merge-base',f.CORE_SHA,f.RECOVERY_CONTROL_SHA]).toString('utf8').trim()===f.CORE_SHA,'RECOVERY_CONTROL_ANCESTRY_DRIFT');
   if(f.OPEN_CONTROL_SHA)check(issueNo!==Number(f.OPEN_ISSUE_NUMBER)&&runId!==Number(f.OPEN_RUN_ID)&&
    git(['merge-base',f.OPEN_CONTROL_SHA,control]).toString('utf8').trim()===f.OPEN_CONTROL_SHA&&
    git(['merge-base',f.RECOVERY_CONTROL_SHA,f.OPEN_CONTROL_SHA]).toString('utf8').trim()===f.RECOVERY_CONTROL_SHA,'OPEN_RECOVERY_ANCESTRY_DRIFT');
  }
  const workflow=api('actions/workflows/core-greenfield-production-release.yml'),run=api('actions/runs/'+runId);
  check(workflow?.path===GREENFIELD_RELEASE_WORKFLOW&&workflow.state==='active'&&n(workflow.id)&&run?.workflow_id===workflow.id&&
   run.id===runId&&run.path===GREENFIELD_RELEASE_WORKFLOW&&run.head_sha===control&&run.head_branch==='main'&&run.event==='issues'&&run.run_attempt===1&&
   run.status==='in_progress'&&actor(run.actor)&&actor(run.triggering_actor)&&repository(run.repository)&&repository(run.head_repository)&&
   run.display_title==='Core greenfield production release #'+issueNo+' @ '+control,'REOPEN_RUN_DRIFT');
  return {...parsed,kind:'PINO_GREENFIELD_REOPEN_CONTEXT_V1',status:'REVIEW_SEPARATE_REOPEN_REQUEST_ONLY',issueNumber:issueNo,issueId:issue.id,runId,...flags};
 }catch(e){return {kind:'PINO_GREENFIELD_REOPEN_CONTEXT_V1',status:'HOLD',reason:/^REOPEN_[A-Z0-9_]+$/.test(e?.message??'')?e.message:'REOPEN_CONTEXT_HOLD',...flags};}
}
// Verify original durable bot arms independently; failure may have no archive.
// This read-only result is also useful to the original recovery classifier.
export function readOriginalCutoverArms({api,issue,run,manifest,manifestSha256}={}){
 const runId=run.id,core=manifest.sourceManifest.source.core,marker=buildCandidateVersionMarker({manifest,manifestSha256,runId});
 const workflow=api('actions/workflows/core-greenfield-production-release.yml');
 check(workflow?.path===GREENFIELD_RELEASE_WORKFLOW&&workflow.state==='active'&&n(workflow.id)&&run.workflow_id===workflow.id&&run.head_branch==='main','ORIGINAL_ARM_WORKFLOW_DRIFT');
 check(issue?.number>0&&actor(issue.user)&&issue.title===GREENFIELD_RELEASE_TITLE&&run?.run_attempt===1&&run.status==='completed'&&
  run.head_sha===core&&run.display_title==='Core greenfield production release #'+issue.number+' @ '+core&&actor(run.actor)&&actor(run.triggering_actor)&&
  run.event==='issues'&&run.path===GREENFIELD_RELEASE_WORKFLOW&&repository(run.repository)&&repository(run.head_repository)&&n(runId)&&
  Number.isSafeInteger(issue.comments)&&issue.comments>=1&&issue.comments<100,'ORIGINAL_ARM_CONTEXT_DRIFT');
 const approval=parseGreenfieldReleaseRequest(issue.title,issue.body);
 check(approval.fields.CONFIRM===CLEAN_CUTOVER_CONFIRM&&approval.fields.CORE_SHA===core&&approval.fields.RELEASE_MANIFEST_SHA256===manifestSha256,'ORIGINAL_ARM_APPROVAL_DRIFT');
 const issueUrl='https://api.github.com/repos/'+repo+'/issues/'+issue.number,comments=api('issues/'+issue.number+'/comments?per_page=100');
 check(Array.isArray(comments)&&comments.length===issue.comments&&new Set(comments.map(c=>c.id)).size===comments.length,'ARM_CENSUS_HOLD');
 const parse=(header,required)=>{
  const rows=comments.filter(c=>typeof c.body==='string'&&c.body.startsWith(header));
  check(rows.length<=1&&(!required||rows.length===1),'ARM_COUNT_HOLD');
  if(rows.length===0)return null;
  const c=rows[0],fresh=api('issues/comments/'+c.id),start=Date.parse(run.created_at),end=Date.parse(run.updated_at),t=Date.parse(c.created_at);
  check(n(c.id)&&bot(c.user)&&c.issue_url===issueUrl&&c.created_at===c.updated_at&&[start,end,t].every(Number.isFinite)&&start<=t&&t<=end&&
   ['id','body','issue_url','created_at','updated_at'].every(k=>fresh?.[k]===c[k])&&bot(fresh.user),'ARM_PROVENANCE_HOLD');
  const match=/^Attempt SHA-256: ([a-f0-9]{64})\n\n(.+)$/.exec(c.body.slice(header.length+2));
  check(c.body.startsWith(header+'\n\n')&&match,'ARM_BODY_HOLD');
  const attempt=JSON.parse(match[2]);
  check(JSON.stringify(attempt)===match[2]&&h(attempt)===match[1]&&attempt.manifestSha256===manifestSha256&&attempt.coreSha===core&&
   attempt.runId===runId&&attempt.issueNumber===issue.number&&attempt.authorizationBodySha256===h(issue.body),'ARM_IDENTITY_DRIFT');
  return {attempt,receipt:{attemptSha256:match[1],issueNumber:issue.number,commentId:c.id,bodySha256:h(c.body)},createdAt:c.created_at};
 };
 const upload=parse('PINO_GREENFIELD_NON_SERVING_UPLOAD: **RECOVERY_ARMED**',true);
 const promotion=parse('PINO_GREENFIELD_HELD_PROMOTION: **RECOVERY_ARMED**',false);
 const producer=manifest.sourceManifest.artifacts.producer;
 check(equal(upload.attempt.marker,marker)&&upload.attempt.configSha256===producer.configDigest&&upload.attempt.bundleSha256===producer.bundleDigest&&
  hex.test(upload.attempt.sourceMapSha256??'')&&Number.isFinite(Date.parse(upload.attempt.armedAt)),'UPLOAD_ARM_DRIFT');
 if(promotion)check(promotion.attempt.kind==='PINO_GREENFIELD_HELD_PROMOTION_ATTEMPT_V1'&&promotion.attempt.ingressMode==='HOLD'&&
  equal(promotion.attempt.predecessor,manifest.sourceManifest.predecessor)&&uuid.test(promotion.attempt.candidateVersion??'')&&
  promotion.attempt.marker?.startsWith('PINO_GREENFIELD_HELD_PROMOTION:'+core+':'+manifestSha256+':'+runId+':')&&uuid.test(promotion.attempt.marker.split(':').at(-1))&&
  Date.parse(promotion.createdAt)>=Date.parse(upload.createdAt),'PROMOTION_ARM_DRIFT');
 return {upload,promotion};
}
export function reviewOriginalHeldCutover({context,api,git,fetchArchive,artifacts,configBytes,bundleBytes,now=Date.now()}={}){
 try{
  const f=context?.fields;
  check(!f?.CONTROL_SHA&&context?.status==='REVIEW_SEPARATE_REOPEN_REQUEST_ONLY'&&context.reopenAuthorized===false&&Number.isFinite(now)&&typeof api==='function'&&typeof git==='function'&&typeof fetchArchive==='function','ORIGINAL_INPUT_HOLD');
  const runId=Number(f.RELEASE_RUN_ID),issueNumber=Number(f.RELEASE_ISSUE_NUMBER),artifactId=Number(f.HELD_ARTIFACT_ID);
  const issue=api('issues/'+issueNumber),w=api('actions/workflows/core-greenfield-production-release.yml'),run=api('actions/runs/'+runId);
  check(issue?.number===issueNumber&&n(issue.id)&&actor(issue.user)&&!issue.pull_request&&issue.title===GREENFIELD_RELEASE_TITLE&&h(issue.body)===f.RELEASE_BODY_SHA256,'ORIGINAL_ISSUE_DRIFT');
  const parsed=parseGreenfieldReleaseRequest(issue.title,issue.body);
  check(parsed.fields.CONFIRM===CLEAN_CUTOVER_CONFIRM&&parsed.fields.CORE_SHA===f.CORE_SHA&&parsed.fields.RELEASE_MANIFEST_SHA256===f.RELEASE_MANIFEST_SHA256,'ORIGINAL_RELEASE_SCOPE_DRIFT');
  const original={kind:'PINO_GREENFIELD_REQUEST_CONTEXT_REVIEW_V1',status:'REQUEST_CONTEXT_REVIEW_ONLY',issueNumber,issueId:issue.id,runId:String(runId),
   bodySha256:parsed.bodySha256,authorizationBodySha256:h(issue.body),fields:parsed.fields,releaseAuthorized:false,deployable:false,providerEvidenceVerified:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false};
  const review=reviewGreenfieldReleaseManifest({context:original,artifacts});
  check(review.status==='REVIEW_IMMUTABLE_RELEASE_PLAN_ONLY'&&review.manifestSha256===f.RELEASE_MANIFEST_SHA256,'ORIGINAL_MANIFEST_DRIFT');
  const {manifest,manifestSha256}=review,prepared=prepareReopenConfig({manifest,manifestSha256,runId,review:artifacts,configBytes,bundleBytes});
  check(prepared.configSha256===f.OPEN_CONFIG_SHA256,'APPROVED_OPEN_CONFIG_DRIFT');
  check(w?.path===GREENFIELD_RELEASE_WORKFLOW&&w.state==='active'&&n(w.id)&&run?.id===runId&&run.workflow_id===w.id&&success(run)&&run.head_sha===f.CORE_SHA&&run.head_branch==='main','ORIGINAL_RUN_HOLD');
  const arms=readOriginalCutoverArms({api,issue,run,manifest,manifestSha256});
  check(arms.promotion&&arms.promotion.attempt.candidateVersion===f.HELD_VERSION,'ORIGINAL_PROMOTION_ARM_HOLD');
  const jobs=api('actions/runs/'+runId+'/attempts/1/jobs?per_page=100'),rows=jobs?.jobs;
  check(Array.isArray(rows)&&jobs?.total_count===rows.length&&rows.length>=2&&rows.length<=5&&new Set(rows.map(j=>j.name)).size===rows.length&&rows.every(j=>j.run_id===runId&&j.run_attempt===1&&j.head_sha===f.CORE_SHA&&
   (['admission','protected-cutover'].includes(j.name)||['candidate-bootstrap','protected-reopen','protected-recovery'].includes(j.name)&&j.status==='completed'&&j.conclusion==='skipped')),'ORIGINAL_JOB_SET_HOLD');
  for(const [name,required] of [['admission',['Review exact protected request and independently verify hosted archives','Verify cutover host and ingress contract without credentials']],['protected-cutover',['Install locked runtime dependencies','Execute exact held clean cutover','Preserve cutover and recovery receipts']]]){
   const j=rows.filter(x=>x.name===name);
   check(j.length===1&&success(j[0])&&Array.isArray(j[0].steps)&&required.every(s=>j[0].steps.filter(x=>x.name===s&&success(x)).length===1),'ORIGINAL_JOB_HOLD');
  }
  const list=api('actions/runs/'+runId+'/artifacts?per_page=100'),a=api('actions/artifacts/'+artifactId),listed=list?.artifacts?.find(x=>x.id===artifactId);
  const archive=fetchArchive(artifactId),archiveDigest='sha256:'+h(archive),start=Date.parse(run.created_at),end=Date.parse(run.updated_at),created=Date.parse(a?.created_at),expires=Date.parse(a?.expires_at);
  check(list?.total_count===2&&list.artifacts.length===2&&list.artifacts.filter(x=>x.name==='greenfield-protected-admission-review-'+runId+'-1').length===1&&listed&&
   archiveDigest==='sha256:'+f.HELD_ARCHIVE_SHA256&&[start,end,created,expires].every(Number.isFinite)&&start<=created&&created<=end&&end<=now&&now<expires,'ORIGINAL_ARTIFACT_TIME_OR_SET');
  for(const x of [a,listed])check(x?.id===artifactId&&x.name==='greenfield-protected-cutover-'+runId+'-1'&&x.expired===false&&x.size_in_bytes===archive.length&&x.digest===archiveDigest&&
   x.workflow_run?.id===runId&&x.workflow_run.repository_id===repoId&&x.workflow_run.head_repository_id===repoId&&x.workflow_run.head_sha===f.CORE_SHA&&x.workflow_run.head_branch==='main'&&x.created_at===a.created_at&&x.expires_at===a.expires_at,'ORIGINAL_ARCHIVE_DRIFT');
  const m=readGreenfieldHeldCutoverZip(archive,runId),read=k=>JSON.parse(m.get(k).toString('utf8')),receipt=read('greenfield-protected-cutover.json'),pre=read('greenfield-cutover-'+runId+'-preflight.json'),
   upload=read('greenfield-cutover-'+runId+'-upload.json'),arm=read('greenfield-cutover-'+runId+'-upload-arm.json'),promotion=read('greenfield-cutover-'+runId+'-promotion.json');
  check(receipt?.kind==='PINO_GREENFIELD_PROTECTED_CUTOVER_V1'&&receipt.status==='SERVING_HELD_AWAITING_SEPARATE_REOPEN_APPROVAL'&&receipt.productionHold===true&&denied(receipt)&&
   receipt.heldVersion===f.HELD_VERSION&&receipt.heldDeployment===f.HELD_DEPLOYMENT&&equal(receipt.preflight,pre)&&equal(receipt.upload,upload)&&equal(receipt.promotion,promotion),'ORIGINAL_HELD_RECEIPT_HOLD');
  check(pre.status==='CUTOVER_LIVE_PRE_UPLOAD_VERIFIED'&&pre.coreSha===f.CORE_SHA&&pre.manifestSha256===manifestSha256&&
   ['candidateDataSha256','routesSha256','dependencySha256'].every(k=>hex.test(pre[k])),'ORIGINAL_PREFLIGHT_HOLD');
  check(upload.status==='NON_SERVING_UPLOAD_VERIFIED'&&upload.outcomeUncertain===false&&denied(upload)&&upload.knownVersion===f.HELD_VERSION&&
   equal(upload.attempt,arms.upload.attempt)&&equal(arm.attempt,arms.upload.attempt)&&arm.receipt.status==='DURABLE_UPLOAD_ATTEMPT_VERIFIED'&&
   equal({...arm.receipt,status:undefined},{...arms.upload.receipt,status:undefined}),'ORIGINAL_UPLOAD_HOLD');
  check(promotion.status==='SERVING_HELD_CANDIDATE_VERIFIED'&&promotion.outcomeUncertain===false&&denied(promotion)&&promotion.knownDeployment===f.HELD_DEPLOYMENT&&
   equal(promotion.attempt,arms.promotion.attempt)&&promotion.armReceipt.status==='DURABLE_PROMOTION_ATTEMPT_VERIFIED'&&
   equal({...promotion.armReceipt,status:undefined},{...arms.promotion.receipt,status:undefined})&&
   promotion.attempt.uploadSha256===h(upload)&&promotion.attempt.uploadReceiptSha256===upload.receipt.receiptSha256&&
   promotion.readback?.candidateVersion===f.HELD_VERSION&&promotion.readback.deploymentId===f.HELD_DEPLOYMENT&&promotion.readback.ingressMode==='HOLD'&&promotion.readback.candidateTraffic===100&&promotion.readback.liveAndPreviewPerimeterObserved===true,'ORIGINAL_PROMOTION_HOLD');
  const lateIssue=api('issues/'+issueNumber);
  check(lateIssue?.id===issue.id&&lateIssue.body===issue.body&&equal(readOriginalCutoverArms({api,issue:lateIssue,run,manifest,manifestSha256}),arms)&&api('git/ref/heads/main')?.object?.sha===f.CORE_SHA,'ORIGINAL_LATE_DRIFT');
  return {kind:'PINO_GREENFIELD_ORIGINAL_HELD_REVIEW_V1',status:'REVIEW_EXACT_HELD_CUTOVER_ONLY',coreSha:f.CORE_SHA,original,manifest,manifestSha256,
   heldVersion:f.HELD_VERSION,heldDeployment:f.HELD_DEPLOYMENT,heldArtifactId:artifactId,heldArchiveDigest:archiveDigest,heldRunId:runId,
   openConfigSha256:prepared.configSha256,heldConfigSha256:prepared.heldConfigSha256,receipt,arms,...flags};
 }catch(e){return {kind:'PINO_GREENFIELD_ORIGINAL_HELD_REVIEW_V1',status:'HOLD',reason:/^REOPEN_[A-Z0-9_]+$/.test(e?.message??'')?e.message:'REOPEN_ORIGINAL_HELD_HOLD',...flags};}
}

// The protected reopen operator must bind this sealed admission to its own
// distinct first-attempt job. No provider authority is returned here.
export function reopenAdmissionIdentity(admission){
 const {evidenceHash,...payload}=admission??{};
 const {context,held,artifacts}=payload,f=context?.fields;
 const pending=Boolean(f?.RECOVERY_CONTROL_SHA),receipt=held?.receipt,promotion=receipt?.promotion;
 const receiptMatch=pending?held?.reconciliationRequired===true&&receipt?.status==='HOLD'&&receipt.phase==='promotion'&&
  receipt.reason==='CUTOVER_PROMOTION_PROVIDER_RECEIPT_HOLD'&&promotion?.status==='HOLD'&&promotion.armed===true&&
  promotion.promotionAttempted===true&&promotion.outcomeUncertain===true&&promotion.knownDeployment===null&&promotion.readback===null&&
  promotion.attempt?.candidateVersion===held.heldVersion&&receipt.upload?.knownVersion===held.heldVersion:
  receipt?.status==='SERVING_HELD_AWAITING_SEPARATE_REOPEN_APPROVAL'&&receipt.heldVersion===held.heldVersion&&receipt.heldDeployment===held.heldDeployment;
 check(admission?.kind==='PINO_GREENFIELD_PROTECTED_REOPEN_ADMISSION_V1'&&admission.status==='REVIEW_PROTECTED_REOPEN_CONTEXT_AND_HELD_RECEIPT_ONLY'&&
  evidenceHash===h(payload)&&denied(admission)&&context?.status==='REVIEW_SEPARATE_REOPEN_REQUEST_ONLY'&&denied(context)&&
  held?.status===(pending?'REVIEW_EXACT_ARMED_HELD_PROMOTION_ONLY':'REVIEW_EXACT_HELD_CUTOVER_ONLY')&&denied(held)&&held.productionHold===true&&
  held.coreSha===f.CORE_SHA&&held.manifestSha256===f.RELEASE_MANIFEST_SHA256&&h(held.manifest)===held.manifestSha256&&
  held.heldRunId===Number(f.RELEASE_RUN_ID)&&held.original.issueNumber===Number(f.RELEASE_ISSUE_NUMBER)&&
  held.original.authorizationBodySha256===f.RELEASE_BODY_SHA256&&held.heldArtifactId===Number(f.HELD_ARTIFACT_ID)&&
  held.heldArchiveDigest==='sha256:'+f.HELD_ARCHIVE_SHA256&&held.heldVersion===f.HELD_VERSION&&held.heldDeployment===f.HELD_DEPLOYMENT&&
  (!f.CONTROL_SHA||held.recoveryRunId===Number(f.RECOVERY_RUN_ID)&&held.recoveryIssueNumber===Number(f.RECOVERY_ISSUE_NUMBER))&&
  held.openConfigSha256===f.OPEN_CONFIG_SHA256&&receiptMatch&&
  n(context.runId)&&context.runId!==held.heldRunId&&n(context.issueNumber)&&context.issueNumber!==held.original.issueNumber&&hex.test(context.bodySha256??'')&&
  equal(reviewGreenfieldReleaseManifest({context:held.original,artifacts}).manifest,held.manifest),'ADMISSION_DRIFT');
 return {coreSha:f.CORE_SHA,manifestSha256:held.manifestSha256,runId:context.runId,issueNumber:context.issueNumber,authorizationBodySha256:context.bodySha256};
}
export function buildReopenVersionMarker(admission){
 const i=reopenAdmissionIdentity(admission),held=admission.held;
 return {tag:'pap1017-open-'+i.coreSha.slice(0,12)+'-'+i.runId,message:'PINO_GREENFIELD_OPEN:'+i.coreSha+':'+i.manifestSha256+':'+held.heldVersion+':'+i.runId};
}
export function prepareReopenUpload({admission,heldConfigBytes,configBytes,bundleBytes}={}){
 const i=reopenAdmissionIdentity(admission),held=admission.held;
 const prepared=prepareReopenConfig({manifest:held.manifest,manifestSha256:i.manifestSha256,runId:held.heldRunId,review:admission.artifacts,configBytes:heldConfigBytes,bundleBytes});
 check(Buffer.isBuffer(configBytes)&&configBytes.equals(prepared.configBytes)&&prepared.configSha256===held.openConfigSha256,'OPEN_UPLOAD_BYTES_DRIFT');
 const marker=buildReopenVersionMarker(admission);
 const args=['versions','upload','bundle/index.js','--config','binding-config.json','--env','production','--no-bundle','--strict','--tag',marker.tag,'--message',marker.message];
 return {kind:'PINO_GREENFIELD_REOPEN_UPLOAD_INPUT_V1',status:'REOPEN_UPLOAD_INPUT_REVIEW_ONLY',manifestSha256:i.manifestSha256,coreSha:i.coreSha,runId:i.runId,
  configSha256:prepared.configSha256,bundleSha256:prepared.bundleSha256,marker,args,dryRunArgs:[...args,'--dry-run','--outdir','dryrun'],...flags};
}

export function buildReopenPromotionProviderRequest(attempt){
 check(attempt?.kind==='PINO_GREENFIELD_OPEN_PROMOTION_ATTEMPT_V1'&&uuid.test(attempt.candidateVersion??'')&&attempt.ingressMode==='OPEN'&&
  uuid.test(attempt.predecessor?.version??'')&&uuid.test(attempt.predecessor?.deployment??'')&&attempt.candidateVersion!==attempt.predecessor.version&&
  sha.test(attempt.coreSha??'')&&hex.test(attempt.manifestSha256??'')&&n(attempt.runId)&&n(attempt.issueNumber)&&hex.test(attempt.authorizationBodySha256??'')&&
  denied(attempt)&&attempt.deleteAuthorized===false&&attempt.deployable===false&&
  attempt.marker?.startsWith('PINO_GREENFIELD_OPEN_PROMOTION:'+attempt.coreSha+':'+attempt.manifestSha256+':'+attempt.runId+':')&&
  uuid.test(attempt.marker.split(':').at(-1)),'OPEN_PROMOTION_ATTEMPT_INVALID');
 return {method:'POST',path:'/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c/workers/scripts/pino-core/deployments',body:{strategy:'percentage',versions:[{version_id:attempt.candidateVersion,percentage:100}],annotations:{'workers/message':attempt.marker}}};
}
