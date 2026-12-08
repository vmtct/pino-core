// PAP-1017 Production Preflight: protected clean-cutover execution host.
// Exact Founder issue/first hosted attempt only. Never reopens, restores,
// deletes data or modifies routes/non-versioned settings.
import {createHash,randomUUID} from 'node:crypto';
import {writeFileSync,readdirSync,existsSync} from 'node:fs';
import {join,resolve,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual as equal} from 'node:util';
import {readHostedCutoverSource,readHostedRecoverySource} from './greenfield-protected-admission-review.mjs';
import {parseExactMigrationTree} from './greenfield-hosted-clean-target.mjs';
import {makeExecutionReadTransport,observeBootstrapPerimeter} from './greenfield-protected-bootstrap.mjs';
import {makeProtectedWranglerUploadDriver,requireProtectedUploadContext} from './greenfield-cutover-wrangler-driver.mjs';
import {executeNonServingCandidateUpload} from './greenfield-cutover-upload-execution.mjs';
import {executeHeldCandidatePromotion} from './greenfield-held-promotion.mjs';
import {reviewHeldCutoverRecovery} from './greenfield-held-cutover-recovery.mjs';
import {makeProtectedHeldPromotionDriver,makeProtectedRecoveredPromotionDriver} from './greenfield-held-promotion-driver.mjs';
import {observeCutoverCandidateData,observeCutoverRoutes,collectCutoverLiveProof} from './greenfield-cutover-live-proof.mjs';
import {collectGreenfieldDependencyReview} from './greenfield-dependency-review.mjs';
const account='952c3c8a236f8e4cbcf6ee10b86ad70c',prefix='/accounts/'+account+'/workers/scripts/';
const sha=/^[a-f0-9]{40}$/,hex=/^[a-f0-9]{64}$/,uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const h=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const flags=Object.freeze({productionHold:true,releaseAuthorized:false,deployable:false,reopenAuthorized:false,rollbackAuthorized:false,deleteAuthorized:false});
const check=(ok,reason)=>{if(!ok)throw Error('CUTOVER_'+reason);};
const reason=e=>/^[A-Z][A-Z0-9_]+$/.test(e?.message??'')?e.message:'CUTOVER_EXECUTION_HOLD';
const stages=['preflight','upload-arm','upload','promotion'];
export function requireHostedCutoverEnv(env){
 check(env?.GITHUB_ACTIONS==='true'&&env.GITHUB_REPOSITORY==='vmtct/pino-core'&&env.GITHUB_REPOSITORY_ID==='1332939115'&&
  env.GITHUB_ACTOR==='vmtct'&&env.GITHUB_ACTOR_ID==='56582243'&&env.GITHUB_REF==='refs/heads/main'&&
  env.GITHUB_EVENT_NAME==='issues'&&env.GITHUB_WORKFLOW_REF==='vmtct/pino-core/.github/workflows/core-greenfield-production-release.yml@refs/heads/main'&&
  env.GITHUB_JOB==='protected-cutover'&&env.GITHUB_RUN_ATTEMPT==='1'&&sha.test(env.GITHUB_SHA??'')&&env.GITHUB_SHA===env.GITHUB_WORKFLOW_SHA&&
  /^[1-9]\d{0,15}$/.test(env.GITHUB_RUN_ID??'')&&Number.isSafeInteger(Number(env.GITHUB_RUN_ID))&&
  isAbsolute(env.RUNNER_TEMP??'')&&isAbsolute(env.GITHUB_WORKSPACE??'')&&resolve(env.GITHUB_WORKSPACE)===resolve(process.cwd()),'HOST_CONTEXT_REQUIRED');
}
export async function verifyLiveCutoverStage({request,sourceSha,stagingRunId}){
 const path=prefix+'pino-core-staging';
 const read=async suffix=>{const r=await request({method:'GET',path:path+suffix});check(r?.success===true,'STAGING_PROVIDER_HOLD');return r.result;};
 const first=(await read('/deployments'))?.deployments?.[0],id=first?.versions?.[0]?.version_id;
 const message='staging sha='+sourceSha+' run='+stagingRunId;
 check(sha.test(sourceSha)&&Number.isSafeInteger(stagingRunId)&&stagingRunId>0&&uuid.test(first?.id??'')&&uuid.test(id??'')&&
  equal(first.versions,[{version_id:id,percentage:100}])&&first.annotations?.['workers/message']===message,'STAGING_SERVING_DRIFT');
 const v=await read('/versions/'+id),b=v?.resources?.bindings;
 const expected={DB:'a1eb92f1-66b8-4f03-a01b-73dfec1480f4',MEDIA:'pino-media-staging',MEMBER_MEDIA:'pino-member-media-staging',STAFF_DOCUMENTS:'pino-staff-documents-staging'};
 check(v?.id===id&&v.annotations?.['workers/message']===message&&Array.isArray(b),'STAGING_VERSION_DRIFT');
 const storage=b.filter(x=>['d1','r2_bucket'].includes(x.type));
 check(storage.length===4&&new Set(storage.map(x=>x.name)).size===4&&storage.every(x=>Object.hasOwn(expected,x.name)&&x.type===(x.name==='DB'?'d1':'r2_bucket')&&(x.type==='d1'?(x.id??x.database_id):x.bucket_name)===expected[x.name]),'STAGING_STORAGE_DRIFT');
 check(equal(first,(await read('/deployments'))?.deployments?.[0]),'STAGING_LATE_DRIFT');
 return {deployment:first.id,version:id,runId:stagingRunId,sourceSha,traffic:100};
}
export async function verifyCutoverSecretNames({request,versionId,configBytes}){
 const cfg=JSON.parse(configBytes.toString('utf8')),required=cfg.env.production.secrets.required;
 const r=await request({method:'GET',path:prefix+'pino-core/versions/'+versionId}),v=r?.result,b=v?.resources?.bindings;
 check(r?.success===true&&v?.id===versionId&&Array.isArray(b)&&Array.isArray(required)&&required.length>0,'SECRET_NAME_INVENTORY_HOLD');
 const names=b.filter(x=>x.type==='secret_text').map(x=>x.name).sort();
 check(new Set(names).size===names.length&&required.every(n=>names.includes(n)),'REQUIRED_RUNTIME_SECRET_MISSING');
 return {requiredNames:[...required].sort(),presentNames:names};
}
export async function executeProtectedCutoverHost({source,request,uploadDriver,promotionDriver,record,recovery,nonce=randomUUID(),now=Date.now}={}){
 let phase='preflight',preflight=null,upload=null,promotion=null;
 const result=(status,extra={})=>({kind:'PINO_GREENFIELD_PROTECTED_CUTOVER_V1',status,phase,preflight,upload,promotion,...extra,...flags});
 try{
  const {admission,configBytes,bundleBytes,sourceMapBytes,recheckAdmission,dependencyApi,migrationNames,stagingRunId,stagingSourceSha}=source??{};
  const manifest=admission?.manifest?.manifest,manifestSha256=admission?.manifest?.manifestSha256,coreSha=manifest?.sourceManifest?.source?.core;
  check(admission?.status==='REVIEW_PROTECTED_CONTEXT_AND_ARTIFACTS_ONLY'&&hex.test(manifestSha256??'')&&h(manifest)===manifestSha256&&
   admission.candidateRehearsal?.status==='REVIEW_EXACT_CANDIDATE_REHEARSAL_ONLY'&&admission.targetSnapshot?.status==='REVIEW_POST_REHEARSAL_V2_SNAPSHOT_ONLY'&&
   manifest?.mode==='GREENFIELD_CLEAN_CUTOVER'&&manifest.cutover.reopenRequiresSeparateAuthority===true&&
   Array.isArray(migrationNames)&&migrationNames.length===manifest.sourceManifest.artifacts.producer.migrationCount&&
   Buffer.isBuffer(configBytes)&&Buffer.isBuffer(bundleBytes)&&Buffer.isBuffer(sourceMapBytes)&&
   [request,recheckAdmission,dependencyApi,record].every(fn=>typeof fn==='function'),'HOST_INPUT_HOLD');
  const snapshot=structuredClone(admission);
  const recheck=async()=>{const next=await recheckAdmission();check(equal(snapshot,admission)&&equal(next,snapshot),'HOST_ADMISSION_DRIFT');return next;};
  const stage=()=>verifyLiveCutoverStage({request,sourceSha:recovery?(stagingSourceSha??coreSha):coreSha,stagingRunId});
  const dependencies=async()=>{
   const dep=await collectGreenfieldDependencyReview({manifest,api:dependencyApi,request,accountId:account,now});
   const {evidenceHash,observedAt,...stable}=dep;
   check(dep.status==='REVIEW_DEPENDENCY_OBSERVATIONS_ONLY'&&dep.manifestSha256===manifestSha256,'HOST_DEPENDENCY_HOLD');
   return h(stable);
  };
  await recheck();
  const stageBefore=await stage();
  const data=await observeCutoverCandidateData({request,migrationNames});
  const routes=await observeCutoverRoutes({request});
  const dependencySha256=await dependencies();
  const secrets=await verifyCutoverSecretNames({request,versionId:manifest.sourceManifest.predecessor.version,configBytes});
  await observeBootstrapPerimeter({request,plan:manifest.sourceManifest});
  check(equal(stageBefore,await stage()),'HOST_STAGE_DRIFT');
  await recheck();
  preflight={status:'CUTOVER_LIVE_PRE_UPLOAD_VERIFIED',coreSha,manifestSha256,staging:stageBefore,candidateDataSha256:h(data),routesSha256:h(routes),dependencySha256,runtimeSecretNames:secrets.requiredNames};
  await record('preflight',preflight);
  phase='upload';
  if(recovery){
   const {original,versionId}=recovery;
   check(!uploadDriver&&equal(original.admission,admission)&&equal(original.preflight,{...preflight,staging:original.preflight.staging})&&
    hex.test(original.cutoverArchiveSha256??'')&&uuid.test(versionId??''),'RECOVERY_ORIGINAL_PREFLIGHT_DRIFT');
   const attempt=original.uploadArm.attempt,runId=Number(admission.request.runId);
   const observation=await reviewHeldCutoverRecovery({manifest,manifestSha256,runId,uploadAttempt:attempt,request});
   check(observation.status==='EXACT_NON_SERVING_CANDIDATE_OBSERVED'&&observation.versionId===versionId&&
    observation.uploadAttemptSha256===original.uploadArm.receipt.attemptSha256,'RECOVERY_CANDIDATE_HOLD');
   const evidence={kind:'PINO_GREENFIELD_READ_ONLY_RECOVERY_RECEIPT_V1',versionId,originalArchiveSha256:original.cutoverArchiveSha256,
    originalArm:original.uploadArm.receipt,observation};
   upload={kind:'PINO_GREENFIELD_RECONCILED_UPLOAD_V1',status:'NON_SERVING_RECOVERED_UPLOAD_VERIFIED',uploadAttempted:true,
    outcomeUncertain:false,knownVersion:versionId,attempt,receipt:{...evidence,receiptSha256:h(evidence)},readback:observation.readback,...flags};
  }else{
   upload=await executeNonServingCandidateUpload({admission,configBytes,bundleBytes,sourceMapBytes,request,recheckAdmission:recheck,driver:uploadDriver,now});
  }
  await record('upload',upload);
  if(!['NON_SERVING_UPLOAD_VERIFIED','NON_SERVING_RECOVERED_UPLOAD_VERIFIED'].includes(upload.status))return result('HOLD',{reason:upload.reason??'CUTOVER_UPLOAD_HOLD'});
  check(equal(secrets,await verifyCutoverSecretNames({request,versionId:upload.knownVersion,configBytes})),'HOST_CANDIDATE_SECRET_NAME_DRIFT');
  phase='promotion';
  const proof=async(attempt,readback)=>{
   check(equal(stageBefore,await stage()),'HOST_STAGE_DRIFT');
   check(equal(secrets,await verifyCutoverSecretNames({request,versionId:attempt.candidateVersion,configBytes})),'HOST_CANDIDATE_SECRET_NAME_DRIFT');
   const p=await collectCutoverLiveProof({attempt,manifest,request,api:dependencyApi,migrationNames,readback,now});
   check(p.candidateDataSha256===preflight.candidateDataSha256&&p.routesSha256===preflight.routesSha256&&p.dependencySha256===preflight.dependencySha256,'HOST_LIVE_PRE_UPLOAD_DRIFT');
   return p;
  };
  promotion=await executeHeldCandidatePromotion({admission,upload,nonce,request,recheckAdmission:recheck,collectLiveProof:proof,readPostProof:proof,
   persist:promotionDriver.persist,submit:promotionDriver.submit,recoveryAuthority:recovery?.authority});
  await record('promotion',promotion);
  if(promotion.status!=='SERVING_HELD_CANDIDATE_VERIFIED')return result('HOLD',{reason:promotion.reason??'CUTOVER_PROMOTION_HOLD'});
  return result('SERVING_HELD_AWAITING_SEPARATE_REOPEN_APPROVAL',{heldDeployment:promotion.knownDeployment,heldVersion:upload.knownVersion});
 }catch(e){return result('HOLD',{reason:reason(e),mutationOutcomeUncertain:phase!=='preflight'});}
}
async function main(env){
 if(env.GITHUB_JOB==='protected-recovery')return mainRecovery(env);
 requireHostedCutoverEnv(env);
 check(process.argv.length===2,'HOST_ARGUMENTS_FORBIDDEN');
 const source=readHostedCutoverSource(env),identity=requireProtectedUploadContext(env,source.admission);
 source.migrationNames=parseExactMigrationTree(source.migrationTree,readdirSync('migrations'));
 const request=makeExecutionReadTransport(env.CLOUDFLARE_API_TOKEN,null,fetch,{candidateState:'POST_REHEARSAL_V2',cutoverRoutes:true});
 const upload=makeProtectedWranglerUploadDriver({env,admission:source.admission});
 const promotion=makeProtectedHeldPromotionDriver({env,admission:source.admission,request});
 const record=async(name,value)=>{
  check(stages.includes(name),'HOST_CHECKPOINT_NAME_INVALID');
  writeFileSync(join(env.RUNNER_TEMP,'greenfield-cutover-'+identity.runId+'-'+name+'.json'),JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});
 };
 const output=join(env.RUNNER_TEMP,'greenfield-protected-cutover.json');
 check(!existsSync(output),'HOST_RECEIPT_ALREADY_EXISTS');
 let uploadArm=null,attempt=null;
 const uploadDriver={
  prepare:input=>upload.prepare(input),
  async arm(input){await upload.arm(input);attempt=structuredClone(input);uploadArm=await promotion.persistUploadAttempt(attempt,h(attempt));await record('upload-arm',{attempt,receipt:uploadArm});},
  async submit(prepared){check(attempt&&uploadArm,'HOST_UPLOAD_ARM_REQUIRED');await promotion.verifyUploadAttempt(attempt,uploadArm);return upload.submit(prepared);},
 };
 const promotionDriver={
  async persist(input,digest){await promotion.verifyUploadAttempt(attempt,uploadArm);return promotion.persist(input,digest);},
  submit:(...args)=>promotion.submit(...args),
 };
 return executeProtectedCutoverHost({source,request,uploadDriver,promotionDriver,record});
}
async function mainRecovery(env){
 check(process.argv.length===2&&isAbsolute(env.RUNNER_TEMP??''),'RECOVERY_HOST_ENV_REQUIRED');
 const source=readHostedRecoverySource(env),{context,admission}=source;
 source.migrationNames=parseExactMigrationTree(source.migrationTree,readdirSync('migrations'));
 const request=makeExecutionReadTransport(env.CLOUDFLARE_API_TOKEN,null,fetch,{candidateState:'POST_REHEARSAL_V2',cutoverRoutes:true});
 const {recheckContext}=source,
  promotionDriver=makeProtectedRecoveredPromotionDriver({env,admission,request,recoveryContext:context,recheckContext,
   originalUploadArm:source.recovery.original.uploadArm});
 const record=async(name,value)=>{
  check(['preflight','upload','promotion'].includes(name),'RECOVERY_CHECKPOINT_NAME_INVALID');
  writeFileSync(join(env.RUNNER_TEMP,'greenfield-recovery-'+context.runId+'-'+name+'.json'),JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});
 };
 check(!existsSync(join(env.RUNNER_TEMP,'greenfield-protected-recovery.json')),'HOST_RECEIPT_ALREADY_EXISTS');
 const {issueNumber,runId,bodySha256}=context;
 return executeProtectedCutoverHost({source,request,promotionDriver,record,recovery:{...source.recovery,authority:{issueNumber,runId,bodySha256}}});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const env=process.env;let report;
 try{report=await main(env);}catch(e){report={kind:'PINO_GREENFIELD_PROTECTED_CUTOVER_V1',status:'HOLD',reason:reason(e),...flags};}
 // Never print raw transport errors, provider bodies, headers or secrets.
 if(env.GITHUB_ACTIONS==='true'&&['protected-cutover','protected-recovery'].includes(env.GITHUB_JOB)&&isAbsolute(env.RUNNER_TEMP??'')){
  const name=env.GITHUB_JOB==='protected-recovery'?'greenfield-protected-recovery.json':'greenfield-protected-cutover.json';
  try{writeFileSync(join(env.RUNNER_TEMP,name),JSON.stringify(report)+'\n',{flag:'wx',mode:0o600});}catch{report={status:'HOLD',reason:'CUTOVER_RECEIPT_WRITE_HOLD',...flags};}
 }
 process.stdout.write(JSON.stringify(report)+'\n');if(report.status!=='SERVING_HELD_AWAITING_SEPARATE_REOPEN_APPROVAL')process.exitCode=1;
}
