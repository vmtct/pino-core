// PAP-1017 Production Preflight. Review the exact timed-out OPEN attempt.
// This module is read-only. It grants neither deployment nor retry authority.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {REOPEN_TITLE,REOPEN_CONFIRM,parseReopenRequest,reopenAdmissionIdentity,prepareReopenUpload,buildReopenPromotionProviderRequest} from './greenfield-reopen-admission.mjs';
import {GREENFIELD_RELEASE_WORKFLOW} from './greenfield-release-request.mjs';
import {readGreenfieldSingleReviewZip,readGreenfieldInterruptedReopenZip} from './greenfield-release-artifact-review.mjs';
const repo='vmtct/pino-core',repoId=1332939115;
const hash=x=>createHash('sha256').update(Buffer.isBuffer(x)||typeof x==='string'?x:JSON.stringify(x)).digest('hex');
const check=(ok,reason)=>{if(!ok)throw Error('REOPEN_RECOVERY_'+reason);};
const n=x=>Number.isSafeInteger(x)&&x>0;
const actor=u=>u?.id===56582243&&u.login==='vmtct';
const repository=r=>r?.id===repoId&&r.full_name===repo;
const bot=u=>u?.id===41898282&&u.login==='github-actions[bot]'&&u.type==='Bot';
const hex=/^[a-f0-9]{64}$/;
const denied=v=>['releaseAuthorized','reopenAuthorized','rollbackAuthorized','deleteAuthorized','deployable'].every(k=>v?.[k]===false);
const complete=(j,c)=>j?.status==='completed'&&j.conclusion===c;

export function readFailedOpenReopen({source,api,fetchArchive,now=Date.now()}={}){
 const current=source?.admission,context=current?.context,f=context?.fields;
 const id=reopenAdmissionIdentity(current);
 check(f?.OPEN_CONTROL_SHA&&f.OPEN_VERSION&&typeof api==='function'&&typeof fetchArchive==='function','INPUT_HOLD');
 const runId=Number(f.OPEN_RUN_ID),issueNumber=Number(f.OPEN_ISSUE_NUMBER),control=f.OPEN_CONTROL_SHA;
 const issue=api('issues/'+issueNumber),run=api('actions/runs/'+runId),workflow=api('actions/workflows/core-greenfield-production-release.yml');
 check(issue?.number===issueNumber&&n(issue.id)&&issue.state==='open'&&!issue.pull_request&&actor(issue.user)&&issue.title===REOPEN_TITLE&&
  hash(issue.body)===f.OPEN_BODY_SHA256&&issueNumber!==id.issueNumber&&runId!==id.runId&&
  workflow?.path===GREENFIELD_RELEASE_WORKFLOW&&workflow.state==='active'&&n(workflow.id)&&run?.id===runId&&run.workflow_id===workflow.id&&
  complete(run,'cancelled')&&run.run_attempt===1&&run.path===workflow.path&&run.event==='issues'&&run.head_sha===control&&run.head_branch==='main'&&
  actor(run.actor)&&actor(run.triggering_actor)&&repository(run.repository)&&repository(run.head_repository)&&
  run.display_title==='Core greenfield production release #'+issueNumber+' @ '+control,'ORIGINAL_CONTEXT_DRIFT');
 const oldRequest=parseReopenRequest(issue.title,issue.body),old=oldRequest.fields;
 check(old.CONFIRM===REOPEN_CONFIRM&&old.CONTROL_SHA===control&&old.RECOVERY_CONTROL_SHA&&
  !old.OPEN_CONTROL_SHA&&Object.entries(old).every(([k,v])=>k==='CONFIRM'||k==='CONTROL_SHA'||f[k]===v),'ORIGINAL_REQUEST_DRIFT');
 const start=Date.parse(run.created_at),end=Date.parse(run.updated_at);
 check(Number.isFinite(start)&&Number.isFinite(end)&&start<=end&&end<=now,'ORIGINAL_TIME_DRIFT');
 const jobs=api('actions/runs/'+runId+'/attempts/1/jobs?per_page=100'),rows=jobs?.jobs;
 check(Array.isArray(rows)&&jobs.total_count===5&&rows.length===5&&new Set(rows.map(j=>j.name)).size===5&&
  rows.every(j=>j.run_id===runId&&j.run_attempt===1&&j.head_sha===control&&j.status==='completed')&&
  ['candidate-bootstrap','protected-cutover','protected-recovery'].every(k=>complete(rows.find(j=>j.name===k),'skipped')),'JOB_CENSUS_DRIFT');
 const job=k=>rows.find(j=>j.name===k),step=(j,k,c)=>j?.steps?.filter(s=>s.name===k&&complete(s,c)).length===1;
 check(complete(job('admission'),'success')&&step(job('admission'),'Review exact protected request and independently verify hosted archives','success')&&
  step(job('admission'),'Verify cutover host and ingress contract without credentials','success')&&complete(job('protected-reopen'),'cancelled')&&
  step(job('protected-reopen'),'Install locked runtime dependencies','success')&&step(job('protected-reopen'),'Execute separately authorized reopening','cancelled')&&
  step(job('protected-reopen'),'Preserve reopening and postflight receipts','success'),'JOB_PROVENANCE_DRIFT');
 const list=api('actions/runs/'+runId+'/artifacts?per_page=100');
 check(list?.total_count===2&&list.artifacts?.length===2,'ARTIFACT_CENSUS_DRIFT');
 const readArtifact=(artifactId,name,pin)=>{
  const meta=api('actions/artifacts/'+artifactId),listed=list.artifacts.filter(a=>a.id===artifactId);
  const archive=fetchArchive(artifactId),digest='sha256:'+hash(archive),created=Date.parse(meta?.created_at);
  check(n(artifactId)&&listed.length===1&&Buffer.isBuffer(archive)&&hex.test(pin)&&digest==='sha256:'+pin&&
   meta?.id===artifactId&&meta.name===name&&meta.size_in_bytes===archive.length&&meta.expired===false&&meta.digest===digest&&
   start<=created&&created<=end&&now<Date.parse(meta.expires_at)&&meta.workflow_run?.id===runId&&
   meta.workflow_run.repository_id===repoId&&meta.workflow_run.head_repository_id===repoId&&meta.workflow_run.head_sha===control&&meta.workflow_run.head_branch==='main'&&
   ['id','name','size_in_bytes','expired','digest','created_at','expires_at','workflow_run'].every(k=>equal(meta[k],listed[0][k])),'ARTIFACT_PROVENANCE_DRIFT');
  return archive;
 };
 const original=JSON.parse(readGreenfieldSingleReviewZip(readArtifact(Number(f.OPEN_ADMISSION_ARTIFACT_ID),
  'greenfield-protected-admission-review-'+runId+'-1',f.OPEN_ADMISSION_ARCHIVE_SHA256),'greenfield-protected-admission-review.json'));
 const originalId=reopenAdmissionIdentity(original);
 check(originalId.runId===runId&&originalId.issueNumber===issueNumber&&original.context.issueId===issue.id&&
  originalId.authorizationBodySha256===hash(issue.body)&&equal(original.context.fields,old)&&originalId.coreSha===id.coreSha&&
  originalId.manifestSha256===id.manifestSha256&&equal(original.held,current.held)&&equal(original.artifacts,current.artifacts),'ORIGINAL_ADMISSION_DRIFT');
 const prepared=prepareReopenUpload({...source,admission:original});
 const files=readGreenfieldInterruptedReopenZip(readArtifact(Number(f.OPEN_EXECUTION_ARTIFACT_ID),
  'greenfield-protected-reopen-'+runId+'-1',f.OPEN_EXECUTION_ARCHIVE_SHA256),runId);
 const read=k=>JSON.parse(files.get('greenfield-reopen-'+runId+'-'+k+'.json').toString('utf8'));
 const preflight=read('preflight'),arm=read('upload-arm'),upload=read('upload');
 const comments=api('issues/'+issueNumber+'/comments?per_page=100'),issueUrl='https://api.github.com/repos/'+repo+'/issues/'+issueNumber;
 check(issue.comments===2&&Array.isArray(comments)&&comments.length===2&&new Set(comments.map(c=>c.id)).size===2,'ARM_CENSUS_DRIFT');
 const readArm=(header,status)=>{
  const matches=comments.filter(c=>c.body?.startsWith(header));
  check(matches.length===1,'ARM_COUNT_DRIFT');
  const c=matches[0],fresh=api('issues/comments/'+c.id),t=Date.parse(c.created_at);
  check(n(c.id)&&bot(c.user)&&bot(fresh?.user)&&c.issue_url===issueUrl&&c.created_at===c.updated_at&&start<=t&&t<=end&&
   ['id','body','issue_url','created_at','updated_at'].every(k=>fresh[k]===c[k]),'ARM_PROVENANCE_DRIFT');
  const m=/^Attempt SHA-256: ([a-f0-9]{64})\n\n(.+)$/.exec(c.body.slice(header.length+2));
  check(c.body.startsWith(header+'\n\n')&&m,'ARM_BODY_DRIFT');
  const attempt=JSON.parse(m[2]);
  check(JSON.stringify(attempt)===m[2]&&hash(attempt)===m[1]&&Object.entries(originalId).every(([k,v])=>attempt[k]===v),'ARM_IDENTITY_DRIFT');
  return {attempt,receipt:{status,attemptSha256:m[1],issueNumber,commentId:c.id,bodySha256:hash(c.body)},createdAt:c.created_at};
 };
 const uploadArm=readArm('PINO_GREENFIELD_OPEN_UPLOAD: **RECOVERY_ARMED**','DURABLE_UPLOAD_ATTEMPT_VERIFIED');
 const promotionArm=readArm('PINO_GREENFIELD_OPEN_PROMOTION: **RECOVERY_ARMED**','DURABLE_PROMOTION_ATTEMPT_VERIFIED');
 const prior=current.held.receipt.preflight,p=preflight?.proof,r=upload?.readback;
 check(preflight.stage?.sourceSha===control&&preflight.stage?.traffic===100&&n(preflight.stage.runId),'ORIGINAL_STAGE_DRIFT');
 check(
  preflight.heldPromotionReconciliation?.status==='EXACT_HELD_SERVING_CANDIDATE_OBSERVED'&&
  preflight.heldPromotionReconciliation?.versionId===f.HELD_VERSION&&preflight.heldPromotionReconciliation?.observedDeployment===f.HELD_DEPLOYMENT,'ORIGINAL_HELD_RECONCILIATION_DRIFT');
 check(
  p?.status==='CUTOVER_LIVE_PROOF_VERIFIED'&&p.coreSha===id.coreSha&&p.manifestSha256===id.manifestSha256&&p.candidateVersion===f.HELD_VERSION,'ORIGINAL_LIVE_PROOF_ID_DRIFT');
 check(
  ['candidateDataSha256','routesSha256','dependencySha256'].every(k=>hex.test(p[k])&&p[k]===prior[k]),'ORIGINAL_LIVE_PROOF_HASH_DRIFT');
 check(
  equal(preflight.secrets,prior.runtimeSecretNames),'ORIGINAL_PREFLIGHT_DRIFT');
 check(equal(arm.attempt,uploadArm.attempt)&&equal(arm.receipt,uploadArm.receipt)&&equal(upload.attempt,uploadArm.attempt)&&
  equal(upload.attempt.marker,prepared.marker)&&upload.attempt.bundleSha256===prepared.bundleSha256&&upload.attempt.configSha256===prepared.configSha256&&
  upload.attempt.sourceMapSha256===hash(source.sourceMapBytes)&&
  upload.status==='NON_SERVING_OPEN_VERSION_VERIFIED'&&upload.receipt?.versionId===f.OPEN_VERSION&&hex.test(upload.receipt.receiptSha256)&&
  r?.status==='NON_SERVING_OPEN_VERSION_VERIFIED'&&r.versionId===f.OPEN_VERSION&&r.heldVersion===f.HELD_VERSION&&r.heldDeployment===f.HELD_DEPLOYMENT&&
  r.coreSha===id.coreSha&&r.manifestSha256===id.manifestSha256&&r.runId===runId&&r.candidateTraffic===0&&r.ingressMode==='OPEN'&&
  r.bindingsMatchHeldExceptIngress===true&&r.liveAndPreviewPerimeterObserved===true&&equal(r.marker,prepared.marker)&&denied(r),'ORIGINAL_UPLOAD_DRIFT');
 const a=promotionArm.attempt;
 buildReopenPromotionProviderRequest(a);
 check(promotionArm.receipt.attemptSha256===f.OPEN_PROMOTION_ARM_SHA256&&a.candidateVersion===f.OPEN_VERSION&&
  equal(a.predecessor,{version:f.HELD_VERSION,deployment:f.HELD_DEPLOYMENT})&&a.uploadSha256===hash(upload)&&
  a.uploadReceiptSha256===upload.receipt.receiptSha256&&Date.parse(uploadArm.createdAt)<=Date.parse(upload.receipt.timestamp)&&
  Date.parse(upload.receipt.timestamp)<=Date.parse(promotionArm.createdAt)&&Date.parse(promotionArm.createdAt)<=end,'ORIGINAL_PROMOTION_ARM_DRIFT');
 const late=api('issues/'+issueNumber);
 check(late?.id===issue.id&&late.body===issue.body&&late.comments===issue.comments&&
  equal(api('issues/'+issueNumber+'/comments?per_page=100'),comments)&&equal(api('actions/runs/'+runId),run),'ORIGINAL_LATE_DRIFT');
 return {kind:'PINO_GREENFIELD_INTERRUPTED_OPEN_EVIDENCE_V1',status:'REVIEW_EXACT_ARMED_OPEN_ONLY',original,preflight,upload,uploadArm,promotionArm,
  productionHold:true,releaseAuthorized:false,reopenAuthorized:false,rollbackAuthorized:false,deleteAuthorized:false,deployable:false,retryAuthorized:false};
}

// Readback only: a new protected attempt is eligible only while the exact
// held deployment remains current and the exact uploaded OPEN is unique.
// Seeing the old promotion effect is not permission to retry it.
export async function reviewInterruptedOpenProvider({recovery,request}={}){
 const old=recovery?.original,i=reopenAdmissionIdentity(old),held=old.held,arm=recovery.promotionArm.attempt;
 const worker='/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c/workers/scripts/pino-core',id=arm.candidateVersion,marker=recovery.upload.attempt.marker;
 const get=async(path,query)=>{const r=await request({method:'GET',path:worker+path,...(query?{query}:{})});check(r?.success===true,'PROVIDER_READ_HOLD');return r;};
 const deploy=async()=>{
  const list=(await get('/deployments')).result?.deployments;
  check(Array.isArray(list)&&list.length>=2&&new Set(list.map(x=>x.id)).size===list.length,'DEPLOYMENT_CENSUS_DRIFT');
  check(list[0].id===held.heldDeployment&&equal(list[0].versions,[{version_id:held.heldVersion,percentage:100}])&&
   list[0].annotations?.['workers/message']===held.receipt.promotion.attempt.marker&&
   list[1].id===held.manifest.sourceManifest.predecessor.deployment&&equal(list[1].versions,[{version_id:held.manifest.sourceManifest.predecessor.version,percentage:100}])&&
   list.every(x=>x.annotations?.['workers/message']!==arm.marker&&!x.versions?.some(v=>v.version_id===id)),'PRIOR_PROMOTION_OR_TRAFFIC_DRIFT');
  return list;
 };
 const first=await deploy(),ids=new Set(),matches=[];
 let done=false;
 for(let page=1;page<=100;page++){
  const r=await get('/versions',{page}),rows=r.result?.items,info=r.result_info;
  check(Array.isArray(rows)&&rows.length<=50&&rows.every(x=>typeof x.id==='string'&&!ids.has(x.id))&&new Set(rows.map(x=>x.id)).size===rows.length&&!info?.cursor,'VERSION_CENSUS_DRIFT');
  for(const x of rows){ids.add(x.id);if(x.annotations?.['workers/tag']===marker.tag||x.annotations?.['workers/message']===marker.message)matches.push(x);}
  if(info?.total_count!==undefined){check(Number.isSafeInteger(info.total_count)&&info.total_count>=ids.size,'VERSION_CENSUS_DRIFT');if(info.total_count===ids.size){done=true;break;}}
  else if(rows.length<50){done=true;break;}
  check(rows.length>0,'VERSION_CENSUS_DRIFT');
 }
 check(done&&matches.length===1&&matches[0].id===id&&matches[0].annotations?.['workers/tag']===marker.tag&&matches[0].annotations?.['workers/message']===marker.message&&
  equal(await deploy(),first),'OPEN_VERSION_OR_DEPLOYMENT_DRIFT');
 return {status:'EXACT_INTERRUPTED_OPEN_NON_SERVING_OBSERVED',coreSha:i.coreSha,manifestSha256:i.manifestSha256,originalRunId:i.runId,
  versionId:id,heldVersion:held.heldVersion,heldDeployment:held.heldDeployment,promotionArmSha256:recovery.promotionArm.receipt.attemptSha256,
  productionHold:true,retryAuthorized:false,reopenAuthorized:false};
}