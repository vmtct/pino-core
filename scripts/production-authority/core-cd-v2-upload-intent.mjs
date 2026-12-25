// PAP-2700 / PAP-2702: two-phase staging and exact-version upload review.
// Pure, offline, no credential access or network. An authenticated broker must
// independently reconstruct every observation, approve and claim the request.
import {check,sha,digest,uuid,positive,exactKeys,hashBytes,hashCanonical,canonicalJson,same,unique,noAuthority} from './core-cd-v2-canonical.mjs';
import {BASELINE,assertCanonicalTarget} from './core-cd-v2-baseline.mjs';
import {parseRuntimePack} from './core-cd-v2-artifact.mjs';
import {validateCandidate} from './core-cd-v2-manifest.mjs';
import {readStagingMode} from '../pap2484-checklist-cutover-preflight.mjs';
const flags={...noAuthority,sendable:false,providerMetadataQualified:false,transportAuthenticated:false};
const repo='vmtct/pino-core',ciPath='.github/workflows/ci.yml',cdPath='.github/workflows/candidate-staging-deploy.yml';
const stageWorker='pino-core-staging',stageDb='a1eb92f1-66b8-4f03-a01b-73dfec1480f4';
const stageBuckets={MEDIA:'pino-media-staging',STAFF_DOCUMENTS:'pino-staff-documents-staging',LESSON_CONTENT:'pino-lesson-content-staging',MEMBER_MEDIA:'pino-member-media-staging'};
const extraStage=['AFTERSCHOOL_PIN_BFF_SERVICE_KEY','PINER_AUTH_CORE_SERVICE_KEY','PINER_ZBS_AUTH_TEST_PHONE','PRIVATE_PORTFOLIO_READER_SERVICE_KEY','STAFF_CENTER_REGISTRATION_SIGNING_KEY'];
const stageSecrets=['ZALO_APP_SECRET','ZALO_TOKEN_ENCRYPTION_KEY','SPEEDSMS_ACCESS_TOKEN','PARENT_PIN_PEPPER','STAFF_PIN_PEPPER','STAFF_PASSWORD_PEPPER','PINO_BOOTSTRAP_FOUNDER_EMAIL','PINO_BOOTSTRAP_FOUNDER_PASSWORD','STAFF_REGISTRATION_PII_KEY','PRACTICE_PUBLICATION_HMAC_KEY_V1','CENTER_NETWORK_AGENT_TOKEN'];
const lessonQA={
  "LESSON_M2_QA_CENTER": "01a2724a-8c36-7c8f-ad95-d9e3521fff6d",
  "LESSON_M2_QA_MISSION": "01a27008-94ea-760b-a781-02caee54fc9c",
  "LESSON_M2_QA_ASSIGNMENT": "01a27886-4c5d-7df2-9585-11cdfbc6d930",
  "LESSON_M2_QA_STAFF": "01a21b6c-af68-774c-9007-3f9b964ca440",
  "LESSON_M2_QA_MANAGER": "01a21b74-8bb2-7e6e-b9e7-80f5adb8c2b8",
  "LESSON_M2_ROOT": "4398156e-326f-818f-b5fd-ee8985581e43",
  "LESSON_M2_NOTION_VERSION": "2022-06-28",
  "LESSON_M2_MEDIA_HOSTS": "prod-files-secure.s3.us-west-2.amazonaws.com,prod-files-secure.s3.amazonaws.com"
};
const stageVars=[...Object.keys(lessonQA),'APP_ENV','WEBSITE_SYNTHETIC_ENABLED','AFTERSCHOOL_PIN_BFF_ENABLED','AFTERSCHOOL_PINORIA_READ_ENABLED','PRIVATE_PORTFOLIO_READER_ENABLED','PINER_HANDOFF_BASE_URL','PARENT_OTP_PROVIDER','MEMBER_MEDIA_BUCKET_IDENTITY','ZALO_APP_ID','ZALO_PARENT_OTP_TEMPLATE_ID','CENTER_NETWORK_AGENT_CENTER_KEY'];
const iso=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const t=x=>Date.parse(x);
const keys=(o,s,c)=>exactKeys(o,s.split(' '),c);
const sorted=xs=>[...xs].sort();
const ordered=rows=>[...rows].sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
const fresh=(at,now)=>iso(at)&&iso(now)&&t(at)<=t(now)&&t(now)-t(at)<=120000;
const pin=x=>({versionId:x.predecessorVersionId,deploymentId:x.predecessorDeploymentId,trafficPercent:100});
function window(x,now){check(iso(x.issuedAt)&&iso(x.expiresAt)&&iso(now)&&t(x.issuedAt)<=t(now)&&t(now)<t(x.expiresAt)&&t(x.expiresAt)-t(x.issuedAt)<=86400000,'BUILD_INTENT_WINDOW');}
function toolchain(x){keys(x,'node wrangler','BUILD_TOOLCHAIN_SHAPE');check([x.node,x.wrangler].every(v=>typeof v==='string'&&/^\d+\.\d+\.\d+$/.test(v)),'BUILD_TOOLCHAIN_VERSION');}
function buildIntent(b,now){
 keys(b,'kind source ci cd target inputs guards issuedAt expiresAt','PRE_STAGING_BUILD_INTENT_SHAPE');
 check(b.kind==='PINO_PRE_STAGING_BUILD_INTENT_V1','PRE_STAGING_BUILD_INTENT_KIND');window(b,now);
 const s=b.source;keys(s,'repository ref sha mergePr mergeCommit controlSha','BUILD_SOURCE_SHAPE');
 check(s.repository===repo&&s.ref==='refs/heads/main'&&sha(s.sha)&&s.mergeCommit===s.sha&&sha(s.controlSha)&&positive(s.mergePr),'BUILD_SOURCE_IDENTITY');
 const c=b.ci;keys(c,'workflow workflowId runId attempt sourceSha jobIds receiptSha256','BUILD_CI_SHAPE');
 check(c.workflow===ciPath&&positive(c.workflowId)&&positive(c.runId)&&c.attempt===1&&c.sourceSha===s.sha&&digest(c.receiptSha256)&&Array.isArray(c.jobIds)&&c.jobIds.length===7&&unique(c.jobIds)&&c.jobIds.every((v,i)=>positive(v)&&(i===0||v>c.jobIds[i-1])),'BUILD_CI_IDENTITY');
 const d=b.cd;keys(d,'workflow workflowId runId attempt sourceSha event triggeringCiRunId','BUILD_CD_SHAPE');
 check(d.workflow===cdPath&&positive(d.workflowId)&&positive(d.runId)&&d.workflowId!==c.workflowId&&d.runId!==c.runId&&d.attempt===1&&d.sourceSha===s.sha&&d.event==='workflow_run'&&d.triggeringCiRunId===c.runId,'BUILD_CD_IDENTITY');
 const a=b.target;keys(a,'accountId worker environment predecessorVersionId predecessorDeploymentId','BUILD_TARGET_SHAPE');
 check(a.accountId===BASELINE.accountId&&a.worker===stageWorker&&a.environment==='staging'&&uuid(a.predecessorVersionId)&&uuid(a.predecessorDeploymentId)&&a.predecessorVersionId!==a.predecessorDeploymentId,'BUILD_TARGET_IDENTITY');
 keys(b.inputs,'configSha256 lockfileSha256 toolchain','BUILD_INPUT_SHAPE');check(digest(b.inputs.configSha256)&&digest(b.inputs.lockfileSha256),'BUILD_INPUT_DIGEST');toolchain(b.inputs.toolchain);
 keys(b.guards,'migrationAdmissionSha256 guardAdmissionSha256','BUILD_GUARD_SHAPE');check(Object.values(b.guards).every(digest),'BUILD_GUARD_DIGEST');
 return hashCanonical(b);
}
export function reviewPreStagingBuildIntent({intent,observation,now}={}){
 try{
  const buildIntentSha256=buildIntent(intent,now),o=observation;
  keys(o,'currentMainSha currentControlSha mergedPr ci cd serving migrationAdmissionSha256 guardAdmissionSha256 observedAt','BUILD_OBSERVATION_SHAPE');
  check(fresh(o.observedAt,now)&&o.currentMainSha===intent.source.sha&&o.currentControlSha===intent.source.controlSha&&o.mergedPr===intent.source.mergePr,'BUILD_SOURCE_OR_CLOCK_DRIFT');
  keys(o.ci,'identity status conclusion','BUILD_CI_OBSERVATION_SHAPE');keys(o.cd,'identity status','BUILD_CD_OBSERVATION_SHAPE');
  check(same(o.ci.identity,intent.ci)&&o.ci.status==='completed'&&o.ci.conclusion==='success'&&same(o.cd.identity,intent.cd)&&o.cd.status==='in_progress','BUILD_RUN_OBSERVATION_DRIFT');
  check(same(o.serving,pin(intent.target))&&o.migrationAdmissionSha256===intent.guards.migrationAdmissionSha256&&o.guardAdmissionSha256===intent.guards.guardAdmissionSha256,'BUILD_PREDECESSOR_OR_GUARD_DRIFT');
  return {status:'PRE_STAGING_BUILD_INTENT_REVIEW_ONLY',buildIntentSha256,...flags};
 }catch(e){return {status:'HOLD',reason:e.message,...flags};}
}
function targetMetadata({environment,configBytes,target,observation,now}){
 check(Buffer.isBuffer(configBytes)&&configBytes.length>0&&configBytes.length<=1048576,'UPLOAD_CONFIG_BYTES');
 const c=JSON.parse(configBytes.toString('utf8')),s=c.env?.[environment];
 const stage=environment==='staging';
 check(stage||environment==='production','UPLOAD_ENVIRONMENT');if(!stage)assertCanonicalTarget(c);
 keys(s,stage?'name ratelimits triggers workers_dev preview_urls version_metadata vars secrets observability d1_databases r2_buckets':'name workers_dev preview_urls version_metadata vars secrets observability d1_databases r2_buckets','UPLOAD_ENV_CONFIG_SHAPE');
 check(s.name===(stage?stageWorker:BASELINE.worker)&&s.name===target.worker&&target.accountId===BASELINE.accountId&&s.vars.APP_ENV===environment&&s.workers_dev===false&&s.preview_urls===false&&c.keep_vars===true,'UPLOAD_CONFIG_TARGET');
 check(typeof c.compatibility_date==='string'&&/^\d{4}-\d\d-\d\d$/.test(c.compatibility_date)&&Array.isArray(c.compatibility_flags)&&unique(c.compatibility_flags)&&c.compatibility_flags.every(x=>typeof x==='string'),'UPLOAD_COMPATIBILITY');
 const o=observation;keys(o,'accountId worker serving observedAt complete versionBindings settingsBindings compatibilityDate compatibilityFlags usageModel workersDev previewUrls cronSchedules scriptSettingsSha256','UPLOAD_OBSERVATION_SHAPE');
 check(o.accountId===target.accountId&&o.worker===target.worker&&same(o.serving,pin(target))&&fresh(o.observedAt,now)&&o.complete===true&&o.workersDev===false&&o.previewUrls===false&&digest(o.scriptSettingsSha256),'UPLOAD_PREDECESSOR_OR_PERIMETER_DRIFT');
 check(o.compatibilityDate===c.compatibility_date&&same(sorted(o.compatibilityFlags),sorted(c.compatibility_flags))&&o.usageModel==='standard','UPLOAD_COMPATIBILITY_DRIFT');
 const crons=stage?s.triggers?.crons:[];check(Array.isArray(crons)&&Array.isArray(o.cronSchedules)&&same(sorted(o.cronSchedules),sorted(crons))&&crons.length===(stage?1:0),'UPLOAD_SCHEDULE_DRIFT');
 const db=stage?stageDb:BASELINE.d1.id,buckets=stage?stageBuckets:BASELINE.r2;
 check(Array.isArray(s.d1_databases)&&s.d1_databases.length===1&&s.d1_databases[0].binding==='DB'&&s.d1_databases[0].database_id===db,'UPLOAD_D1_DRIFT');
 check(Array.isArray(s.r2_buckets)&&s.r2_buckets.length===Object.keys(buckets).length&&unique(s.r2_buckets.map(x=>x.binding))&&s.r2_buckets.every(x=>buckets[x.binding]===x.bucket_name&&Object.hasOwn(buckets,x.binding)),'UPLOAD_R2_DRIFT');
 check(same(s.version_metadata,{binding:'CF_VERSION_METADATA'}),'UPLOAD_VERSION_METADATA');
 // PAP-2484 / PAP-2702: admit only the canonical optional Staging mode.
 // Initial mode transitions remain subject to their own native CD guard.
 // The exact predecessor observation below must still match every binding.
 if(stage){readStagingMode(c);check([c.vars,c.env.production.vars].every(vars=>!Object.keys(vars).some(k=>k.startsWith('LESSON_M2_'))),'LESSON_OUTSIDE_STAGING');check(Object.entries(lessonQA).every(([k,v])=>s.vars[k]===v),'UPLOAD_QA_LESSON_DRIFT');}
 const hasChecklistMode=stage&&Object.hasOwn(s.vars,'CLASS_OPENING_CHECKLIST_MODE');
 const vs=stage?(hasChecklistMode?[...stageVars,'CLASS_OPENING_CHECKLIST_MODE']:stageVars):Object.keys(BASELINE.vars),ss=stage?stageSecrets:BASELINE.requiredSecretNames;
 check(same(sorted(Object.keys(s.vars)),sorted(vs))&&Object.values(s.vars).every(x=>typeof x==='string')&&same(sorted(s.secrets.required),sorted(ss)),'UPLOAD_CONFIG_BINDING_NAMES');
 if(stage)check(s.vars.MEMBER_MEDIA_BUCKET_IDENTITY===stageBuckets.MEMBER_MEDIA,'UPLOAD_STAGE_MEMBER_MEDIA');
 const direct=[{name:'DB',type:'d1',database_id:db},...Object.entries(buckets).map(([name,bucket_name])=>({name,type:'r2_bucket',bucket_name})),{name:'CF_VERSION_METADATA',type:'version_metadata'},...Object.entries(s.vars).map(([name,text])=>({name,type:'plain_text',text}))];
 if(stage){
  check(Array.isArray(s.ratelimits)&&s.ratelimits.length===1&&same(s.ratelimits[0],{name:'WEBSITE_SYNTHETIC_RATE_LIMIT',namespace_id:'2424',simple:{limit:10,period:60}}),'UPLOAD_RATE_LIMIT_DRIFT');
  direct.push({...s.ratelimits[0],type:'ratelimit'});
 }
 // Secret observations contain names and types only; never accept or serialize secret values.
 const inherited=[...ss,...(stage?extraStage:[])].map(name=>({name,type:'secret_text'}));
 if(!stage)inherited.push({name:'ZALO_APP_ID',type:'plain_text'});
 const expected=ordered([...direct,...inherited]);
 check(unique(expected.map(x=>x.name))&&expected.length===(stage?(hasChecklistMode?43:42):19),'UPLOAD_BINDING_CONTRACT');
 for(const rows of [o.versionBindings,o.settingsBindings]){
  check(Array.isArray(rows)&&rows.length===expected.length&&same(ordered(rows),expected),'UPLOAD_EFFECTIVE_BINDING_DRIFT');
 }
 const bindings=ordered([...direct,...inherited.map(({name})=>({name,type:'inherit',version_id:target.predecessorVersionId}))]);
 return {bindings,effectiveBindingSha256:hashCanonical(expected),scriptSettingsSha256:o.scriptSettingsSha256,compatibilityDate:o.compatibilityDate,compatibilityFlags:sorted(o.compatibilityFlags),usageModel:o.usageModel};
}
function matchPack(p,source,inputs){
 check(p.sourceSha===source.sha&&p.lockfileSha256===inputs.lockfileSha256&&same(p.toolchain,inputs.toolchain),'UPLOAD_PACK_SOURCE_DRIFT');
 check(!p.modules.some(x=>['metadata','_headers','_redirects'].includes(x.name.toLowerCase())),'UPLOAD_RESERVED_MODULE');
}
function stageIntent(input){
 const {build,buildObservation,packBytes,lockfileBytes,configBytes,observation,now}=input;
 const r=reviewPreStagingBuildIntent({intent:build,observation:buildObservation,now});
 check(r.status==='PRE_STAGING_BUILD_INTENT_REVIEW_ONLY','UPLOAD_BUILD_ADMISSION:'+String(r.reason??'HOLD'));
 check(Buffer.isBuffer(lockfileBytes)&&hashBytes(lockfileBytes)===build.inputs.lockfileSha256&&Buffer.isBuffer(configBytes)&&hashBytes(configBytes)===build.inputs.configSha256,'UPLOAD_INPUT_BYTES_DRIFT');
 const p=parseRuntimePack(packBytes);matchPack(p,build.source,build.inputs);
 const md=targetMetadata({environment:'staging',configBytes,target:build.target,observation,now});
 const intent={kind:'PINO_STAGING_UPLOAD_INTENT_V1',buildIntentSha256:r.buildIntentSha256,sourceSha:build.source.sha,packSha256:p.archiveSha256,bundleSha256:p.bundleSha256,moduleIndexSha256:hashCanonical(p.index),configSha256:build.inputs.configSha256,effectiveBindingSha256:md.effectiveBindingSha256,scriptSettingsSha256:md.scriptSettingsSha256,predecessor:pin(build.target)};
 return {intent,p,md,target:build.target};
}
export function prepareStagingUploadIntent(input){
 try{const {intent}=stageIntent(input);return {status:'STAGING_UPLOAD_INTENT_REVIEW_ONLY',intent,intentSha256:hashCanonical(intent),...flags};}
 catch(e){return {status:'HOLD',reason:e.message,...flags};}
}
// A unique operation-bound tag is part of the exact serialized body, never
// a label attached after the claim. It is correlation, not an authorization
// credential or sufficient evidence that a provider actually applied a write.
export function nativeUploadOperationTag({target,candidateSha256,operationId,authoritySha256}={}){
 check(target?.accountId===BASELINE.accountId&&target.worker===BASELINE.worker&&uuid(target.predecessorVersionId)&&uuid(target.predecessorDeploymentId)&&uuid(operationId)&&digest(candidateSha256)&&digest(authoritySha256),'UPLOAD_ATTRIBUTION_IDENTITY');
 return 'pino-cdv2-'+hashCanonical({kind:'PINO_CORE_CDV2_UPLOAD_TAG_V1',target,candidateSha256,operationId,authoritySha256});
}
export function prepareExactVersionUpload(input={}){
 try{
  const {environment,manifest,uploadIntent,packBytes,configBytes,observation,now}=input;let p,md,target,admissionSha256;
  if(environment==='staging'){
   check(manifest===undefined,'FINAL_MANIFEST_NOT_STAGING_AUTHORITY');
   const s=stageIntent(input);check(same(uploadIntent,s.intent),'STAGING_UPLOAD_INTENT_DRIFT');
   ({p,md,target}=s);admissionSha256=hashCanonical(s.intent);
  }else{
   check(environment==='production'&&input.build===undefined&&uploadIntent===undefined,'UPLOAD_TARGET_MODE');
   const m=manifest,v=validateCandidate(m);window(m,now);
   check(Buffer.isBuffer(configBytes)&&hashBytes(configBytes)===m.artifact.productionConfigSha256,'UPLOAD_PROD_CONFIG_DIGEST');
   p=parseRuntimePack(packBytes);matchPack(p,m.source,m.artifact);
   check(p.bundleSha256===m.artifact.bundleSha256&&same(p.index.modules.map(({name,sha256})=>({name,sha256})),m.artifact.modules),'UPLOAD_PROD_MODULE_DRIFT');
   target=m.target;md=targetMetadata({environment,configBytes,target,observation,now});admissionSha256=v.candidateSha256;
  }
  const body={main_module:p.mainModule,modules:p.modules.map(x=>({name:x.name,content_type:x.contentType,content_base64:x.bytes.toString('base64')})),bindings:md.bindings,compatibility_date:md.compatibilityDate,compatibility_flags:md.compatibilityFlags,usage_model:md.usageModel};
  if(input.attribution!==undefined){
   check(environment==='production','UPLOAD_ATTRIBUTION_PRODUCTION_ONLY');
   keys(input.attribution,'operationId authoritySha256','UPLOAD_ATTRIBUTION_SHAPE');
   body.annotations={'workers/tag':nativeUploadOperationTag({target,candidateSha256:admissionSha256,...input.attribution})};
  }
  const bodyBytes=Buffer.from(canonicalJson(body)),bodySha256=hashBytes(bodyBytes);
  const request={method:'POST',path:'/accounts/'+target.accountId+'/workers/workers/'+target.worker+'/versions',query:{deploy:false},bodySha256};
  return {status:'EXACT_VERSION_UPLOAD_REVIEW_ONLY',request,requestSha256:hashCanonical(request),bodyBytes,admissionSha256,packSha256:p.archiveSha256,bundleSha256:p.bundleSha256,effectiveBindingSha256:md.effectiveBindingSha256,scriptSettingsSha256:md.scriptSettingsSha256,...flags};
 }catch(e){return {status:'HOLD',reason:e.message,...flags};}
}
// The final manifest remains independently validated by the trusted consumer.
// This check links it to the earlier Staging intent without inventing a receipt.
export function reviewStagingFinalLink({build,uploadIntent,manifest,receipt,packBytes}={}){
 try{
  const v=validateCandidate(manifest),p=parseRuntimePack(packBytes),u=uploadIntent,m=manifest;
  keys(u,'kind buildIntentSha256 sourceSha packSha256 bundleSha256 moduleIndexSha256 configSha256 effectiveBindingSha256 scriptSettingsSha256 predecessor','FINAL_UPLOAD_LINK_SHAPE');
  check(u.kind==='PINO_STAGING_UPLOAD_INTENT_V1'&&u.buildIntentSha256===buildIntent(build,build.issuedAt)&&t(m.issuedAt)>=t(build.issuedAt)&&same(m.source,build.source)&&same(m.ci,build.ci)&&u.sourceSha===build.source.sha&&same(u.predecessor,pin(build.target)),'FINAL_BUILD_LINK_DRIFT');
  check(m.staging.run.workflow===build.cd.workflow&&m.staging.run.workflowId===build.cd.workflowId&&m.staging.run.runId===build.cd.runId&&m.staging.run.attempt===build.cd.attempt&&m.staging.run.sourceSha===build.cd.sourceSha,'FINAL_CD_LINK_DRIFT');
  matchPack(p,build.source,build.inputs);
  check(u.packSha256===p.archiveSha256&&u.bundleSha256===p.bundleSha256&&u.moduleIndexSha256===hashCanonical(p.index)&&m.artifact.bundleSha256===p.bundleSha256&&same(p.index.modules.map(({name,sha256})=>({name,sha256})),m.artifact.modules)&&same(m.artifact.toolchain,build.inputs.toolchain)&&m.artifact.lockfileSha256===build.inputs.lockfileSha256&&u.configSha256===build.inputs.configSha256&&m.staging.configSha256===u.configSha256&&digest(u.effectiveBindingSha256)&&digest(u.scriptSettingsSha256),'FINAL_ARTIFACT_LINK_DRIFT');
  check(![u.predecessor.versionId,u.predecessor.deploymentId].includes(m.staging.versionId)&&![u.predecessor.versionId,u.predecessor.deploymentId].includes(m.staging.deploymentId),'FINAL_STAGING_PREDECESSOR_ALIAS');
  keys(receipt,'kind sourceSha workflowId runId attempt artifactId archiveSha256 bundleSha256 versionId deploymentId stagingConfigSha256','FINAL_RECEIPT_SHAPE');
  check(receipt.kind==='PINO_CORE_STAGING_RUNTIME_ARTIFACT_V1'&&receipt.sourceSha===m.source.sha&&receipt.workflowId===m.staging.run.workflowId&&receipt.runId===m.staging.run.runId&&receipt.attempt===m.staging.run.attempt&&positive(receipt.artifactId)&&receipt.archiveSha256===u.packSha256&&receipt.bundleSha256===u.bundleSha256&&receipt.versionId===m.staging.versionId&&receipt.deploymentId===m.staging.deploymentId&&receipt.stagingConfigSha256===u.configSha256&&hashCanonical(receipt)===m.staging.run.receiptSha256,'FINAL_RECEIPT_LINK_DRIFT');
  return {status:'STAGING_FINAL_LINK_REVIEW_ONLY',candidateSha256:v.candidateSha256,...flags};
 }catch(e){return {status:'HOLD',reason:e.message,...flags};}
}

export function reviewProductionUploadMetadata({manifest,configBytes,observation,now}={}){
 try{
  validateCandidate(manifest);
  check(Buffer.isBuffer(configBytes)&&hashBytes(configBytes)===manifest.artifact.productionConfigSha256,'READBACK_PROD_CONFIG_DIGEST');
  const r=targetMetadata({environment:'production',configBytes,target:manifest.target,observation,now});
  return {status:'PRODUCTION_UPLOAD_METADATA_REVIEW_ONLY',effectiveBindingSha256:r.effectiveBindingSha256,scriptSettingsSha256:r.scriptSettingsSha256,...flags};
 }catch(e){return {status:'HOLD',reason:e.message,...flags};}
}

export function reviewNativeTargetMetadata({environment,target,configBytes,observation,now}={}){
 try{
  const r=targetMetadata({environment,target,configBytes,observation,now});
  return {status:'NATIVE_TARGET_METADATA_REVIEW_ONLY',effectiveBindingSha256:r.effectiveBindingSha256,scriptSettingsSha256:r.scriptSettingsSha256,...flags};
 }catch(e){return {status:'HOLD',reason:e.message,...flags};}
}
