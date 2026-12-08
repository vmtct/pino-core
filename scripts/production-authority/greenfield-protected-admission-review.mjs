// PAP-1017: protected entrypoint for read-only greenfield bootstrap and release admission.
// No provider credential, deployment, or write authority is granted here.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual as equal} from 'node:util';
import {CLEAN_CUTOVER_CONFIRM,GREENFIELD_BOOTSTRAP_TITLE,GREENFIELD_RELEASE_TITLE,GREENFIELD_RELEASE_WORKFLOW,parseGreenfieldReleaseRequest,reviewGreenfieldBootstrapRequestContext,reviewGreenfieldReleaseRequestContext} from './greenfield-release-request.mjs';
import {reviewGreenfieldReleaseArtifacts} from './greenfield-release-artifact-review.mjs';
import {collectGreenfieldSourceEvidence} from './greenfield-source-preflight.mjs';
import {readGreenfieldHostedUploadBytes} from './greenfield-hosted-artifact-review.mjs';
import {reviewGreenfieldReleaseManifest} from './greenfield-final-release-manifest.mjs';
import {reviewGreenfieldBootstrapPlan} from './greenfield-bootstrap-plan.mjs';
import {collectCleanCutoverTargetReview} from './greenfield-clean-cutover-target-review.mjs';
import {collectCandidateRehearsalReview} from './greenfield-candidate-release-evidence.mjs';
import {REOPEN_TITLE,reviewReopenContext,reviewOriginalHeldCutover,prepareReopenConfig} from './greenfield-reopen-admission.mjs';
import {RECOVERY_TITLE,collectHeldRecoverySource,reviewHeldRecoveryContext} from './greenfield-held-recovery-admission.mjs';
import {readOriginalCutoverArms} from './greenfield-reopen-admission.mjs';
import {readRecoveredHeldCutover} from './greenfield-held-recovery-evidence.mjs';
import {readFailedOpenReopen} from './greenfield-open-recovery-evidence.mjs';
const repo='vmtct/pino-core',repoId=1332939115;
const positive=x=>Number.isSafeInteger(x)&&x>0;
const check=(ok,reason)=>{if(!ok)throw Error(reason);};
const noAuthority={providerEvidenceVerified:false,releaseAuthorized:false,deployable:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false};
const hash=x=>createHash('sha256').update(x).digest('hex');
const safe=e=>/^[A-Z0-9_]+$/.test(e?.message??'')?e.message:'PROTECTED_REVIEW_FAILED';
const hold=reason=>({kind:'PINO_GREENFIELD_PROTECTED_ADMISSION_REVIEW_V1',status:'HOLD',reason,...noAuthority});
function reviewContext({event,env,api,git,reviewRequest}){
 const issueNumber=event?.issue?.number;
 check(positive(issueNumber),'ISSUE_NUMBER_INVALID');
 const repository=api(''),issue=api('issues/'+issueNumber);
 const ctx=reviewRequest({event,issue,repository,env,checkoutSha:git(['rev-parse','HEAD']).toString('utf8').trim(),currentMain:api('git/ref/heads/main')?.object?.sha,clean:git(['status','--porcelain']).length===0});
 check(ctx.status==='REQUEST_CONTEXT_REVIEW_ONLY','REQUEST_CONTEXT_HOLD');
 const id=Number(env.GITHUB_RUN_ID),workflow=api('actions/workflows/core-greenfield-production-release.yml'),run=api('actions/runs/'+id);
 check(positive(id)&&workflow?.path===GREENFIELD_RELEASE_WORKFLOW&&workflow.state==='active'&&positive(workflow.id),'PROTECTED_WORKFLOW_DRIFT');
 check(run?.id===id&&run.workflow_id===workflow.id&&run.path===GREENFIELD_RELEASE_WORKFLOW&&run.head_sha===ctx.fields.CORE_SHA&&run.head_branch==='main'&&run.event==='issues'&&run.repository?.id===repoId&&run.repository?.full_name===repo&&run.head_repository?.id===repoId&&run.head_repository?.full_name===repo&&run.actor?.login==='vmtct'&&run.run_attempt===1&&run.status==='in_progress','PROTECTED_RUN_DRIFT');
 return ctx;
}
export function collectProtectedAdmissionReview({event,env,api,git,fetchArchive,now=Date.now()}={}){
 try{
  // Refuse locally before API or archive access. Env validation is then bound
  // again to the independently read repository, event issue and actual run.
  check(env?.GITHUB_ACTIONS==='true'&&env.GITHUB_REPOSITORY===repo&&env.GITHUB_EVENT_NAME==='issues'&&env.GITHUB_ACTOR==='vmtct'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_WORKFLOW_REF===repo+'/'+GREENFIELD_RELEASE_WORKFLOW+'@refs/heads/main'&&env.GITHUB_RUN_ATTEMPT==='1','PROTECTED_CONTEXT_REQUIRED');
  check(typeof api==='function'&&typeof git==='function'&&typeof fetchArchive==='function'&&Number.isFinite(now),'INPUT_INVALID');
  const isBootstrap=event?.issue?.title===GREENFIELD_BOOTSTRAP_TITLE;
  const reviewRequest=isBootstrap?reviewGreenfieldBootstrapRequestContext:reviewGreenfieldReleaseRequestContext;
  const initial=reviewContext({event,env,api,git,reviewRequest});
  const artifacts=reviewGreenfieldReleaseArtifacts({context:initial,api,git,fetchArchive,now});
  check(artifacts.status==='REVIEW_CONSUMER_ARTIFACT_ONLY','HOSTED_ARTIFACT_ADMISSION_HOLD');
  if(isBootstrap){
   const bootstrapPlan=reviewGreenfieldBootstrapPlan({context:initial,artifacts});
   check(bootstrapPlan.status==='REVIEW_IMMUTABLE_BOOTSTRAP_PLAN_ONLY','BOOTSTRAP_PLAN_HOLD');
   const final=reviewContext({event,env,api,git,reviewRequest});
   check(equal(initial,final),'LATE_REQUEST_CONTEXT_DRIFT');
   const evidence={kind:'PINO_GREENFIELD_PROTECTED_ADMISSION_REVIEW_V1',status:'REVIEW_PROTECTED_BOOTSTRAP_CONTEXT_AND_ARTIFACTS_ONLY',request:final,artifacts,bootstrapPlan,bootstrapAuthorized:false,...noAuthority};
   return {...evidence,evidenceHash:hash(JSON.stringify(evidence))};
  }
  const manifest=reviewGreenfieldReleaseManifest({context:initial,artifacts});
  check(manifest.status==='REVIEW_IMMUTABLE_RELEASE_PLAN_ONLY','FULL_RELEASE_MANIFEST_HOLD');
  const targetSnapshot=initial.fields.CONFIRM===CLEAN_CUTOVER_CONFIRM
   ?collectCleanCutoverTargetReview({context:initial,artifacts,api,git,fetchArchive,now})
   :null;
  const candidateRehearsal=targetSnapshot?collectCandidateRehearsalReview({context:initial,targetSnapshot,api,fetchArchive,now}):null;
  if(targetSnapshot)check(candidateRehearsal?.status==='REVIEW_EXACT_CANDIDATE_REHEARSAL_ONLY','CANDIDATE_RELEASE_EVIDENCE_HOLD');
  const final=reviewContext({event,env,api,git,reviewRequest});
  check(equal(initial,final),'LATE_REQUEST_CONTEXT_DRIFT');
  const evidence={kind:'PINO_GREENFIELD_PROTECTED_ADMISSION_REVIEW_V1',status:'REVIEW_PROTECTED_CONTEXT_AND_ARTIFACTS_ONLY',request:final,artifacts,manifest,...(targetSnapshot?{targetSnapshot,candidateRehearsal}:{}),missingProofs:[...manifest.manifest.requiredProofs],...noAuthority};
  return {...evidence,evidenceHash:hash(JSON.stringify(evidence))};
 }catch(e){return hold(safe(e));}
}

// Project the exact hosted review into the existing native Center plan. The
// protected caller verifies the live isolation receipt and execution authority.
// The receipt hash identifies that same window across readback and restart.
export function buildGreenfieldBootstrapCenterPlan({admission,isolation}={}){
 const {evidenceHash,...evidence}=admission??{};
 check(evidence.kind==='PINO_GREENFIELD_PROTECTED_ADMISSION_REVIEW_V1'&&
   evidence.status==='REVIEW_PROTECTED_BOOTSTRAP_CONTEXT_AND_ARTIFACTS_ONLY'&&
   evidence.bootstrapAuthorized===false&&Object.keys(noAuthority).every(k=>evidence[k]===false)&&
   evidenceHash===hash(JSON.stringify(evidence)),'BOOTSTRAP_ADMISSION_EVIDENCE_INVALID');
 const request=evidence.request;
 const review=reviewGreenfieldBootstrapPlan({context:request,artifacts:evidence.artifacts});
 check(review.status==='REVIEW_IMMUTABLE_BOOTSTRAP_PLAN_ONLY'&&equal(review,evidence.bootstrapPlan),'BOOTSTRAP_ADMISSION_PLAN_DRIFT');
 const {plan,planSha256}=review;
 check(positive(request.issueNumber)&&typeof request.runId==='string'&&/^[1-9][0-9]{0,15}$/.test(request.runId)&&
   positive(Number(request.runId))&&/^[a-f0-9]{64}$/.test(request.authorizationBodySha256??''),'BOOTSTRAP_ADMISSION_REQUEST_DRIFT');
 check(isolation?.planSha256===planSha256&&isolation.windowId===plan.windowId&&
   isolation.recoveryEvidenceSha256===plan.recoveryEvidenceSha256&&
   typeof isolation.receiptSha256==='string'&&/^[a-f0-9]{64}$/.test(isolation.receiptSha256)&&
   isolation.receiptSha256!==request.authorizationBodySha256,'BOOTSTRAP_ISOLATION_RECEIPT_DRIFT');
 return Object.freeze({
  mode:plan.mode,sourceSha:plan.coreSha,manifestHash:planSha256,authorizationHash:request.authorizationBodySha256,
  issueNumber:request.issueNumber,runId:request.runId,runAttempt:1,
  candidateDb:plan.target.candidateDb,oldDb:plan.target.oldDb,
  oldVersion:plan.predecessor.version,oldDeployment:plan.predecessor.deployment,
  windowId:plan.windowId,isolationReceiptHash:isolation.receiptSha256,
 });
}
function readHostedReviewInput(env,{isolatedRead=false}={}){
 check(env.GITHUB_ACTIONS==='true'&&env.GITHUB_REPOSITORY===repo&&env.GITHUB_EVENT_NAME==='issues'&&env.GITHUB_ACTOR==='vmtct'&&env.GITHUB_REF==='refs/heads/main'&&env.GITHUB_WORKFLOW_REF===repo+'/'+GREENFIELD_RELEASE_WORKFLOW+'@refs/heads/main'&&env.GITHUB_RUN_ATTEMPT==='1'&&typeof env.GITHUB_EVENT_PATH==='string'&&env.GITHUB_EVENT_PATH.length>0,'PROTECTED_CONTEXT_REQUIRED');
 check(process.argv.length===2,'CLI_ARGUMENTS_FORBIDDEN');
 const event=JSON.parse(readFileSync(env.GITHUB_EVENT_PATH,'utf8'));
 const readEnv=isolatedRead?Object.fromEntries(['PATH','HOME','USERPROFILE','SystemRoot','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR','LANG','LC_ALL','GH_TOKEN','GH_CONFIG_DIR','XDG_CONFIG_HOME'].filter(k=>typeof env[k]==='string').map(k=>[k,env[k]])):undefined;
 if(isolatedRead)check(typeof readEnv.GH_TOKEN==='string'&&readEnv.GH_TOKEN.length>0,'HOSTED_READ_CREDENTIAL_REQUIRED');
 const childOptions=readEnv?{env:readEnv}:{};
 const git=args=>execFileSync('git',args,{...childOptions,maxBuffer:32*1024*1024,timeout:30000,stdio:['ignore','pipe','pipe']});
 const gh=(path,maxBuffer=32*1024*1024)=>execFileSync('gh',['api','--method','GET','repos/'+repo+(path?'/'+path:'')],{...childOptions,maxBuffer,timeout:60000,stdio:['ignore','pipe','pipe']});
 const api=path=>JSON.parse(gh(path).toString('utf8'));
 const dependencyApi=(target,path)=>{
  check(isolatedRead&&['vmtct/pino-team-os','vmtct/pino-access-evaluator'].includes(target)&&typeof path==='string'&&
   /^(?:|git\/ref\/heads\/main|actions\/workflows\/[a-z0-9-]+\.yml(?:\/runs\?head_sha=[a-f0-9]{40}&branch=main&per_page=100)?|actions\/runs\/[1-9]\d*(?:\/attempts\/1\/jobs\?per_page=100)?|commits\/[a-f0-9]{40}\/pulls\?per_page=100|issues\/[1-9]\d*(?:\/comments\?per_page=100)?)$/.test(path),'CUTOVER_DEPENDENCY_API_PATH_FORBIDDEN');
  return JSON.parse(execFileSync('gh',['api','--method','GET','repos/'+target+(path?'/'+path:'')],{...childOptions,maxBuffer:4*1024*1024,timeout:30000,stdio:['ignore','pipe','pipe']}).toString('utf8'));
 };
 const fetchArchive=id=>{check(positive(id),'ARTIFACT_ID_INVALID');return gh('actions/artifacts/'+id+'/zip');};
 return {event,env,api,git,fetchArchive,dependencyApi};
}

// Both hosted jobs use the same registered Git/GitHub reader. The execution
// job gets the candidate review and a recheck, never a general command runner.
export function readHostedBootstrapSource(env){
 check(env?.GITHUB_JOB==='candidate-bootstrap'&&env.GITHUB_ACTOR_ID==='56582243','PROTECTED_BOOTSTRAP_JOB_REQUIRED');
 const inputs=readHostedReviewInput(env);
 check(inputs.event.issue?.title===GREENFIELD_BOOTSTRAP_TITLE,'BOOTSTRAP_TITLE_REQUIRED');
 const admission=collectProtectedAdmissionReview(inputs);
 check(admission.status==='REVIEW_PROTECTED_BOOTSTRAP_CONTEXT_AND_ARTIFACTS_ONLY','BOOTSTRAP_ADMISSION_HOLD');
 const migrationTree=inputs.git(['ls-tree','-r','--name-only',admission.request.fields.CORE_SHA,'--','migrations']).toString('utf8')
   .split('\n').filter(path=>/^migrations\/\d{4}_[A-Za-z0-9_]+\.sql$/.test(path)).join('\n');
 const recheckRequest=()=>{
  const current=reviewContext({...inputs,reviewRequest:reviewGreenfieldBootstrapRequestContext});
  check(equal(current,admission.request),'BOOTSTRAP_REQUEST_OR_MAIN_DRIFT');
 };
 return {admission,migrationTree,recheckRequest};
}

// Dedicated protected source loader. No provider mutation or process launcher
// authority beyond the existing Git/GitHub read transport. The caller must
// still satisfy the protected live dependency, ingress and recovery gates.
export function readHostedCutoverSource(env){
 check(env?.GITHUB_JOB==='protected-cutover'&&env.GITHUB_ACTOR_ID==='56582243'&&
  env.GITHUB_REPOSITORY_ID===String(repoId)&&env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA&&
  typeof env.GITHUB_WORKSPACE==='string'&&resolve(env.GITHUB_WORKSPACE)===resolve(process.cwd()),'PROTECTED_CUTOVER_JOB_REQUIRED');
 const inputs=readHostedReviewInput(env,{isolatedRead:true});
 check(inputs.event.issue?.title===GREENFIELD_RELEASE_TITLE,'CUTOVER_TITLE_REQUIRED');
 const archiveCache=new Map();
 const fetchArchive=id=>{if(!archiveCache.has(id))archiveCache.set(id,inputs.fetchArchive(id));return Buffer.from(archiveCache.get(id));};
 const collect=()=>collectProtectedAdmissionReview({...inputs,fetchArchive,now:Date.now()});
 const admission=collect();
 check(admission.status==='REVIEW_PROTECTED_CONTEXT_AND_ARTIFACTS_ONLY'&&
  admission.request.fields.CONFIRM===CLEAN_CUTOVER_CONFIRM&&
  admission.candidateRehearsal?.status==='REVIEW_EXACT_CANDIDATE_REHEARSAL_ONLY'&&
  admission.targetSnapshot?.status==='REVIEW_POST_REHEARSAL_V2_SNAPSHOT_ONLY','CUTOVER_ADMISSION_HOLD');
 const {request:context,artifacts}=admission;
 const bytes=readGreenfieldHostedUploadBytes({context,artifacts,api:inputs.api,git:inputs.git,archive:fetchArchive(artifacts.sourceEvidence.artifactId)});
 const p=artifacts.sourceEvidence;
 const exactSource=collectGreenfieldSourceEvidence({sourceSha:context.fields.CORE_SHA,api:inputs.api,git:inputs.git,producer:{kind:'HOSTED_WORKFLOW_OBSERVATION',runId:String(p.runId),attempt:String(p.attempt),workflowRef:repo+'/.github/workflows/core-greenfield-source-preflight.yml@refs/heads/main'}});
 check(exactSource.evidenceHash===p.sourceEvidenceHash,'CUTOVER_SOURCE_EVIDENCE_DRIFT');
 const migrationTree=inputs.git(['ls-tree','-r','--name-only',context.fields.CORE_SHA,'--','migrations']).toString('utf8').split('\n').filter(path=>/^migrations\/\d{4}_[A-Za-z0-9_]+\.sql$/.test(path)).join('\n');
 const original=structuredClone(admission);
 const recheckAdmission=()=>{const next=collect();check(equal(admission,original)&&equal(next,original),'CUTOVER_PROTECTED_EVIDENCE_DRIFT');return next;};
 recheckAdmission();
 return {admission,...bytes,recheckAdmission,dependencyApi:inputs.dependencyApi,migrationTree,stagingRunId:exactSource.cd.runId};
}

// Original release and current reopening event are independently read from
// GitHub. The source bytes are never accepted from a caller or issue body.
export function collectReopenAdmission({event,env,api,git,fetchArchive,now=Date.now()}={}){
 const context=reviewReopenContext({event,env,api,git});
 check(context.status==='REVIEW_SEPARATE_REOPEN_REQUEST_ONLY','REOPEN_REQUEST_CONTEXT_HOLD');
 if(context.fields.CONTROL_SHA){
  const source=collectRecoveredReopenSource({context,event,env,api,git,fetchArchive,now});
  if(context.fields.OPEN_CONTROL_SHA)source.openRecovery=readFailedOpenReopen({source,api,fetchArchive,now});
  return source;
 }
 const f=context.fields,issue=api('issues/'+f.RELEASE_ISSUE_NUMBER),parsed=parseGreenfieldReleaseRequest(issue.title,issue.body);
 check(positive(issue.id)&&issue.number===Number(f.RELEASE_ISSUE_NUMBER)&&parsed.fields.CONFIRM===CLEAN_CUTOVER_CONFIRM&&parsed.fields.CORE_SHA===f.CORE_SHA&&
  parsed.fields.RELEASE_MANIFEST_SHA256===f.RELEASE_MANIFEST_SHA256&&hash(issue.body)===f.RELEASE_BODY_SHA256,'REOPEN_ORIGINAL_REQUEST_DRIFT');
 const original={kind:'PINO_GREENFIELD_REQUEST_CONTEXT_REVIEW_V1',status:'REQUEST_CONTEXT_REVIEW_ONLY',issueNumber:issue.number,issueId:issue.id,runId:f.RELEASE_RUN_ID,
  bodySha256:parsed.bodySha256,authorizationBodySha256:hash(issue.body),fields:parsed.fields,...noAuthority};
 const artifacts=reviewGreenfieldReleaseArtifacts({context:original,api,git,fetchArchive,now});
 check(artifacts.status==='REVIEW_CONSUMER_ARTIFACT_ONLY','REOPEN_SOURCE_ARTIFACT_HOLD');
 const bytes=readGreenfieldHostedUploadBytes({context:original,artifacts,api,git,archive:fetchArchive(artifacts.sourceEvidence.artifactId),now});
 const held=reviewOriginalHeldCutover({context,api,git,fetchArchive,artifacts,...bytes,now});
 check(held.status==='REVIEW_EXACT_HELD_CUTOVER_ONLY'&&equal(held.original,original),'REOPEN_HELD_RECEIPT_HOLD');
 const prepared=prepareReopenConfig({manifest:held.manifest,manifestSha256:held.manifestSha256,runId:held.heldRunId,review:artifacts,...bytes});
 check(prepared.configSha256===context.fields.OPEN_CONFIG_SHA256,'REOPEN_OPEN_CONFIG_DRIFT');
 const final=reviewReopenContext({event,env,api,git});check(equal(final,context),'REOPEN_LATE_CONTEXT_DRIFT');
 const p=artifacts.sourceEvidence;
 const exactSource=collectGreenfieldSourceEvidence({sourceSha:f.CORE_SHA,api,git,producer:{kind:'HOSTED_WORKFLOW_OBSERVATION',runId:String(p.runId),attempt:String(p.attempt),workflowRef:repo+'/.github/workflows/core-greenfield-source-preflight.yml@refs/heads/main'}});
 check(exactSource.evidenceHash===p.sourceEvidenceHash,'REOPEN_EXACT_SOURCE_DRIFT');
 const migrationTree=git(['ls-tree','-r','--name-only',f.CORE_SHA,'--','migrations']).toString('utf8').split(/\r?\n/).filter(path=>/^migrations\/\d{4}_[A-Za-z0-9_]+\.sql$/.test(path)).join('\n');
 const payload={kind:'PINO_GREENFIELD_PROTECTED_REOPEN_ADMISSION_V1',status:'REVIEW_PROTECTED_REOPEN_CONTEXT_AND_HELD_RECEIPT_ONLY',context,held,artifacts,...noAuthority};
 return {admission:{...payload,evidenceHash:hash(JSON.stringify(payload))},heldConfigBytes:bytes.configBytes,configBytes:prepared.configBytes,bundleBytes:bytes.bundleBytes,sourceMapBytes:bytes.sourceMapBytes,migrationTree,stagingRunId:exactSource.cd.runId};
}
function collectRecoveredReopenSource({context,event,env,api,git,fetchArchive,now}){
 const f=context.fields,{receipt,artifactId,digest,original,arms,reconciliationRequired}=readRecoveredHeldCutover({context,api,fetchArchive,now});
 const {artifacts,request,manifest:review}=original.admission;
 const control=collectGreenfieldSourceEvidence({sourceSha:f.CONTROL_SHA,api,git});
 check(reconciliationRequired?receipt.preflight.staging.sourceSha===f.RECOVERY_CONTROL_SHA&&receipt.preflight.staging.runId!==control.cd.runId:
  receipt.preflight.staging.runId===control.cd.runId,'REOPEN_CONTROL_STAGING_DRIFT');
 const bytes=readGreenfieldHostedUploadBytes({context:request,artifacts,api,git,archive:fetchArchive(artifacts.sourceEvidence.artifactId),now,currentMainSha:f.CONTROL_SHA});
 check(hash(bytes.sourceMapBytes)===original.uploadArm.attempt.sourceMapSha256,'REOPEN_ORIGINAL_SOURCE_MAP_DRIFT');
 const runId=Number(f.RELEASE_RUN_ID),prepared=prepareReopenConfig({...review,runId,review:artifacts,...bytes});
 check(prepared.configSha256===f.OPEN_CONFIG_SHA256,'REOPEN_OPEN_CONFIG_DRIFT');
 const held={kind:'PINO_GREENFIELD_ORIGINAL_HELD_REVIEW_V1',status:reconciliationRequired?'REVIEW_EXACT_ARMED_HELD_PROMOTION_ONLY':'REVIEW_EXACT_HELD_CUTOVER_ONLY',
  ...(reconciliationRequired?{reconciliationRequired:true}:{}),coreSha:f.CORE_SHA,original:request,
  manifest:review.manifest,manifestSha256:review.manifestSha256,heldVersion:f.HELD_VERSION,heldDeployment:f.HELD_DEPLOYMENT,
  heldArtifactId:artifactId,heldArchiveDigest:digest,heldRunId:runId,recoveryRunId:Number(f.RECOVERY_RUN_ID),recoveryIssueNumber:Number(f.RECOVERY_ISSUE_NUMBER),
  openConfigSha256:prepared.configSha256,heldConfigSha256:prepared.heldConfigSha256,receipt,arms,productionHold:true,...noAuthority};
 check(equal(context,reviewReopenContext({event,env,api,git})),'REOPEN_LATE_CONTEXT_DRIFT');
 const migrationTree=git(['ls-tree','-r','--name-only',f.CORE_SHA,'--','migrations']).toString('utf8').split(/\r?\n/)
  .filter(path=>/^migrations\/\d{4}_[A-Za-z0-9_]+\.sql$/.test(path)).join('\n');
 const payload={kind:'PINO_GREENFIELD_PROTECTED_REOPEN_ADMISSION_V1',status:'REVIEW_PROTECTED_REOPEN_CONTEXT_AND_HELD_RECEIPT_ONLY',context,held,artifacts,...noAuthority};
 return {admission:{...payload,evidenceHash:hash(JSON.stringify(payload))},heldConfigBytes:bytes.configBytes,configBytes:prepared.configBytes,
  bundleBytes:bytes.bundleBytes,sourceMapBytes:bytes.sourceMapBytes,migrationTree,stagingSourceSha:f.CONTROL_SHA,stagingRunId:control.cd.runId};
}

export function readHostedReopenSource(env){
 check(['admission','protected-reopen'].includes(env?.GITHUB_JOB)&&env.GITHUB_ACTOR_ID==='56582243'&&env.GITHUB_REPOSITORY_ID===String(repoId)&&env.GITHUB_SHA===env.GITHUB_WORKFLOW_SHA&&
  typeof env.GITHUB_WORKSPACE==='string'&&resolve(env.GITHUB_WORKSPACE)===resolve(process.cwd()),'PROTECTED_REOPEN_JOB_REQUIRED');
 const inputs=readHostedReviewInput(env,{isolatedRead:true});
 check(inputs.event.issue?.title===REOPEN_TITLE,'REOPEN_TITLE_REQUIRED');
 const archiveCache=new Map(),fetchArchive=id=>{if(!archiveCache.has(id))archiveCache.set(id,inputs.fetchArchive(id));return Buffer.from(archiveCache.get(id));};
 const collect=()=>collectReopenAdmission({...inputs,fetchArchive,now:Date.now()});
 const source=collect(),initial=structuredClone(source.admission);
 const initialRecovery=structuredClone(source.openRecovery??null),pins=[source.heldConfigBytes,source.configBytes,source.bundleBytes,source.sourceMapBytes].map(hash);
 const recheckAdmission=()=>{
  if(initialRecovery){
   // The immutable original archives were independently verified at admission.
   // Revalidate the current main/Founder context, both interrupted-run archives
   // and bot arms, and byte pins. Do not repeatedly rebuild the historical
   // source/CI evidence on every live readback.
   check(equal(source.admission,initial)&&equal(source.openRecovery,initialRecovery)&&
    equal([source.heldConfigBytes,source.configBytes,source.bundleBytes,source.sourceMapBytes].map(hash),pins)&&
    equal(reviewReopenContext(inputs),initial.context)&&
    equal(readFailedOpenReopen({source,api:inputs.api,fetchArchive,now:Date.now()}),initialRecovery),'REOPEN_PROTECTED_EVIDENCE_DRIFT');
   return source.admission;
  }
  const next=collect();
  check(equal(source.admission,initial)&&equal(next.admission,initial)&&next.configBytes.equals(source.configBytes)&&next.bundleBytes.equals(source.bundleBytes)&&next.sourceMapBytes.equals(source.sourceMapBytes),'REOPEN_PROTECTED_EVIDENCE_DRIFT');
  return next.admission;
 };
 recheckAdmission();return {...source,dependencyApi:inputs.dependencyApi,recheckAdmission};
}

export function readHostedRecoverySource(env){
 check(['admission','protected-recovery'].includes(env?.GITHUB_JOB)&&env.GITHUB_ACTOR_ID==='56582243'&&env.GITHUB_REPOSITORY_ID===String(repoId)&&
  typeof env.GITHUB_WORKSPACE==='string'&&resolve(env.GITHUB_WORKSPACE)===resolve(process.cwd()),'PROTECTED_RECOVERY_JOB_REQUIRED');
 const inputs=readHostedReviewInput(env,{isolatedRead:true});
 const source=collectHeldRecoverySource(inputs),initial=structuredClone(source.admission),context=structuredClone(source.context);
 const {original}=source.recovery,originalIssue=initial.request.issueNumber,originalRun=Number(initial.request.runId);
 const recheckContext=()=>reviewHeldRecoveryContext(inputs);
 const recheckAdmission=()=>{
  check(equal(recheckContext(),context)&&equal(initial,source.admission),'RECOVERY_PROTECTED_EVIDENCE_DRIFT');
  const issue=inputs.api('issues/'+originalIssue),run=inputs.api('actions/runs/'+originalRun);
  const arms=readOriginalCutoverArms({api:inputs.api,issue,run,...initial.manifest});
  check(!arms.promotion&&equal(arms.upload,original.uploadArm)&&run.conclusion==='failure','RECOVERY_ORIGINAL_ARM_DRIFT');
  return source.admission;
 };
 recheckAdmission();
 return {...source,dependencyApi:inputs.dependencyApi,recheckContext,recheckAdmission};
}

function main(){
 const env=process.env;
 const inputs=readHostedReviewInput(env,{isolatedRead:true});
 const title=inputs.event.issue?.title;
 const r=title===RECOVERY_TITLE?{kind:'PINO_GREENFIELD_HOSTED_RECOVERY_ADMISSION_V1',status:'RECOVERY_CONTEXT_VERIFIED_ONLY',
  context:readHostedRecoverySource(env).context,releaseAuthorized:false,reopenAuthorized:false}:
  title===REOPEN_TITLE?(()=>{const source=readHostedReopenSource(env);return source.openRecovery?{kind:'PINO_GREENFIELD_OPEN_RECOVERY_ADMISSION_V1',status:'REVIEW_INTERRUPTED_OPEN_RECOVERY_ONLY',admission:source.admission,interruptedOpenEvidence:source.openRecovery,...noAuthority}:source.admission;})():collectProtectedAdmissionReview(inputs);
 process.stdout.write(JSON.stringify(r)+'\n');
 if(r.status==='HOLD')process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){try{main();}catch(e){process.stdout.write(JSON.stringify(hold(safe(e)))+'\n');process.exitCode=1;}}
