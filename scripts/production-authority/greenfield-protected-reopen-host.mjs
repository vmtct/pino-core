// PAP-1017 Production Preflight. Separate Founder-approved reopening host.
// Upload the exact verified bundle with HOLD -> OPEN only, verify it while
// non-serving, persist recovery identities, then change traffic once.
// After OPEN, no automatic retry/rollback and no assumption of zero writes.
import {createHash,randomUUID} from 'node:crypto';
import {writeFileSync,readdirSync,existsSync} from 'node:fs';
import {join,resolve,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual as equal} from 'node:util';
import {readHostedReopenSource} from './greenfield-protected-admission-review.mjs';
import {parseExactMigrationTree} from './greenfield-hosted-clean-target.mjs';
import {makeExecutionReadTransport,observeBootstrapPerimeter} from './greenfield-protected-bootstrap.mjs';
import {makeProtectedWranglerReopenDriver,requireProtectedReopenUploadContext} from './greenfield-cutover-wrangler-driver.mjs';
import {makeProtectedReopenPromotionDriver} from './greenfield-held-promotion-driver.mjs';
import {parseCandidateUploadReceipt} from './greenfield-cutover-upload-execution.mjs';
import {observeServingHeldCandidateVersion} from './greenfield-cutover-version-readback.mjs';
import {reviewHeldCutoverRecovery} from './greenfield-held-cutover-recovery.mjs';
import {collectCutoverLiveProof,observeCutoverRoutes} from './greenfield-cutover-live-proof.mjs';
import {collectGreenfieldDependencyReview} from './greenfield-dependency-review.mjs';
import {verifyLiveCutoverStage,verifyCutoverSecretNames} from './greenfield-protected-cutover-host.mjs';
import {GREENFIELD_CANDIDATE_BLANK_TABLES,GREENFIELD_POST_REHEARSAL_V2_READ_SQL} from './greenfield-provider-observer.mjs';
import {reopenAdmissionIdentity,prepareReopenUpload,buildReopenPromotionProviderRequest} from './greenfield-reopen-admission.mjs';
import {reviewInterruptedOpenProvider} from './greenfield-open-recovery-evidence.mjs';

const account='952c3c8a236f8e4cbcf6ee10b86ad70c',prefix='/accounts/'+account,worker=prefix+'/workers/scripts/pino-core';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/,hex=/^[a-f0-9]{64}$/;
const hash=b=>createHash('sha256').update(Buffer.isBuffer(b)?b:JSON.stringify(b)).digest('hex');
const check=(ok,reason)=>{if(!ok)throw Error('REOPEN_'+reason);};
const flags=Object.freeze({releaseAuthorized:false,reopenAuthorized:false,rollbackAuthorized:false,deleteAuthorized:false,deployable:false,releaseComplete:false});
const safe=e=>/^(REOPEN|CUTOVER|BOOTSTRAP)_[A-Z0-9_]+$/.test(e?.message??'')?e.message:'REOPEN_EXECUTION_HOLD';
const read=async(request,path,query)=>{const r=await request({method:'GET',path,...(query?{query}:{})});check(r?.success===true,'PROVIDER_READ_HOLD');return r;};
const sortBindings=rows=>rows.map(x=>structuredClone(x)).sort((a,b)=>a.name.localeCompare(b.name));
function bindingSet(version,id){
 const rows=version?.resources?.bindings;
 check(version?.id===id&&Array.isArray(rows)&&rows.every(b=>typeof b.name==='string'&&b.name.length>0&&typeof b.type==='string')&&new Set(rows.map(b=>b.name)).size===rows.length,'VERSION_BINDINGS_HOLD');
 return sortBindings(rows);
}
export async function observeOpenCandidateVersion({admission,prepared,request,versionId,deploymentId=null,deploymentMarker=null,promotionAdmission=admission}={}){
 const i=reopenAdmissionIdentity(admission),p=reopenAdmissionIdentity(promotionAdmission),held=admission.held,manifest=held.manifest,target=manifest.sourceManifest.target;
 check(p.coreSha===i.coreSha&&p.manifestSha256===i.manifestSha256&&equal(promotionAdmission.held,held)&&
  (p.runId===i.runId||promotionAdmission.context.fields.OPEN_RUN_ID===String(i.runId)&&promotionAdmission.context.fields.OPEN_VERSION===versionId),'OPEN_PROMOTION_ADMISSION_DRIFT');
 check(uuid.test(versionId??'')&&versionId!==held.heldVersion&&versionId!==manifest.sourceManifest.predecessor.version&&
  prepared?.runId===i.runId&&prepared.manifestSha256===i.manifestSha256&&prepared.configSha256===held.openConfigSha256&&
  prepared.marker?.message==='PINO_GREENFIELD_OPEN:'+i.coreSha+':'+i.manifestSha256+':'+held.heldVersion+':'+i.runId&&
  prepared.marker?.tag==='pap1017-open-'+i.coreSha.slice(0,12)+'-'+i.runId,'OPEN_VERSION_PIN_HOLD');
 const serving=deploymentId!==null;
 check(serving?uuid.test(deploymentId)&&deploymentId!==held.heldDeployment&&typeof deploymentMarker==='string'&&deploymentMarker.startsWith('PINO_GREENFIELD_OPEN_PROMOTION:'+p.coreSha+':'+p.manifestSha256+':'+p.runId+':')&&uuid.test(deploymentMarker.split(':').at(-1)):deploymentMarker===null,'OPEN_DEPLOYMENT_PIN_HOLD');
 const expected={version:serving?versionId:held.heldVersion,deployment:serving?deploymentId:held.heldDeployment};
 const heldMarker=held.receipt.promotion.attempt.marker;
 const verify=async()=>{
  const [d,s,oldV,newV]=await Promise.all([read(request,worker+'/deployments'),read(request,worker+'/subdomain'),read(request,worker+'/versions/'+held.heldVersion),read(request,worker+'/versions/'+versionId)]);
  const current=d.result?.deployments?.[0],previous=d.result?.deployments?.[1];
  check(current?.id===expected.deployment&&equal(current.versions,[{version_id:expected.version,percentage:100}])&&
   current.annotations?.['workers/message']===(serving?deploymentMarker:heldMarker)&&s.result?.enabled===false&&s.result?.previews_enabled===false,'OPEN_TRAFFIC_OR_PREVIEW_DRIFT');
  if(serving)check(previous?.id===held.heldDeployment&&equal(previous.versions,[{version_id:held.heldVersion,percentage:100}])&&previous.annotations?.['workers/message']===heldMarker,'OPEN_PREDECESSOR_DRIFT');
  const a=oldV.result,b=newV.result,oldBindings=bindingSet(a,held.heldVersion),newBindings=bindingSet(b,versionId);
  const expectedHeldMarker=held.receipt.upload.attempt.marker;
  check(a.annotations?.['workers/tag']===expectedHeldMarker.tag&&a.annotations?.['workers/message']===expectedHeldMarker.message&&
   b.annotations?.['workers/tag']===prepared.marker.tag&&b.annotations?.['workers/message']===prepared.marker.message,'OPEN_VERSION_MARKER_DRIFT');
  const oldMode=oldBindings.find(x=>x.name==='PINO_GREENFIELD_INGRESS_MODE'),newMode=newBindings.find(x=>x.name==='PINO_GREENFIELD_INGRESS_MODE');
  check(oldMode?.type==='plain_text'&&oldMode.text==='HOLD'&&newMode?.type==='plain_text'&&newMode.text==='OPEN','OPEN_MODE_DRIFT');
  oldMode.text='OPEN';check(equal(oldBindings,newBindings),'OPEN_BINDING_DIFF_DRIFT');
  const storage=newBindings.filter(x=>x.type==='d1'||x.type==='r2_bucket');
  const expectedStorage={DB:target.candidateDb,MEDIA:target.media,MEMBER_MEDIA:target.memberMedia,STAFF_DOCUMENTS:target.staffDocuments};
  check(storage.length===4&&storage.every(x=>Object.hasOwn(expectedStorage,x.name)&&x.type===(x.name==='DB'?'d1':'r2_bucket')&&(x.type==='d1'?(x.id??x.database_id):x.bucket_name)===expectedStorage[x.name]),'OPEN_STORAGE_DRIFT');
  check(newBindings.some(x=>x.name==='APP_ENV'&&x.type==='plain_text'&&x.text==='production')&&
   newBindings.some(x=>x.name==='MEMBER_MEDIA_BUCKET_IDENTITY'&&x.type==='plain_text'&&x.text===target.memberMedia),'OPEN_CANDIDATE_IDENTITY_DRIFT');
 };
 await verify();
 await observeBootstrapPerimeter({request,plan:manifest.sourceManifest,heldServing:expected});
 await verify();
 return {kind:'PINO_GREENFIELD_OPEN_VERSION_READBACK_V1',status:serving?'SERVING_OPEN_VERSION_VERIFIED':'NON_SERVING_OPEN_VERSION_VERIFIED',
  coreSha:i.coreSha,manifestSha256:i.manifestSha256,runId:i.runId,versionId,candidateTraffic:serving?100:0,ingressMode:'OPEN',heldVersion:held.heldVersion,heldDeployment:held.heldDeployment,
  ...(serving?{deploymentId,deploymentMarker}:{}),marker:prepared.marker,bindingsMatchHeldExceptIngress:true,liveAndPreviewPerimeterObserved:true,...flags};
}
export async function verifyOpenIntegrity({request,migrationNames,manifest}={}){
 // Once OPEN, legitimate new records may exist. The same fixed, candidate-
 // only read query proves ledger, integrity and no schema rebuild residue.
 const target=manifest.sourceManifest.target;
 const q=await request({method:'POST',path:prefix+'/d1/database/'+target.candidateDb+'/query',body:{sql:GREENFIELD_POST_REHEARSAL_V2_READ_SQL}});
 const rows=q?.result,tableCount=GREENFIELD_CANDIDATE_BLANK_TABLES.length;
 check(q?.success===true&&Array.isArray(rows)&&rows.length===tableCount+5&&rows.every(x=>x.success===true&&Array.isArray(x.results)&&x.meta?.changes===0&&x.meta?.changed_db===false),'OPEN_INTEGRITY_READ_HOLD');
 check(equal(rows[0].results.map(x=>x.name),migrationNames)&&equal(rows[1].results,[{quick_check:'ok'}])&&rows[2].results.length===0&&equal(rows[tableCount+3].results,[{n:0}]),'OPEN_INTEGRITY_DRIFT');
 const [dbs,buckets,media,routes]=await Promise.all([read(request,prefix+'/d1/database',{page:1,per_page:100}),read(request,prefix+'/r2/buckets',{per_page:100}),
  read(request,prefix+'/r2/buckets/pino-media/domains/custom'),observeCutoverRoutes({request})]);
 const names=buckets.result?.buckets?.map(x=>x.name);
 check(Array.isArray(dbs.result)&&dbs.result_info?.total_count===dbs.result.length&&dbs.result.some(x=>x.uuid===target.oldDb&&x.name==='pino-core-prod')&&dbs.result.some(x=>x.uuid===target.candidateDb)&&
  Array.isArray(names)&&buckets.result_info?.total_count===names.length&&!buckets.result_info.cursor&&
  new Set(names).size===names.length&&'app-piner mytime pino-asset-publisher-assets pino-asset-publisher-state pino-media pino-media-cutover-pap1017 pino-media-staging pino-member-media-cutover-pap1017 pino-member-media-prod pino-member-media-staging pino-staff-documents-cutover-pap1017 pino-staff-documents-prod pino-staff-documents-staging pino-tos toppi toppi-staging'.split(' ').every(x=>names.includes(x))&&
  media.result?.domains?.filter(x=>x.domain==='assets.pinohouse.art'&&x.enabled===true&&x.status?.ssl==='active'&&x.status?.ownership==='active').length===1,'OPEN_RETAINED_STORAGE_HOLD');
 for(const name of [target.memberMedia,target.staffDocuments,'pino-media-cutover-pap1017']){
  const [domains,managed]=await Promise.all([read(request,prefix+'/r2/buckets/'+name+'/domains/custom'),read(request,prefix+'/r2/buckets/'+name+'/domains/managed')]);
  check(Array.isArray(domains.result?.domains)&&domains.result.domains.length===0&&managed.result?.enabled===false,'OPEN_PRIVATE_BUCKET_EXPOSURE');
 }
 return {status:'OPEN_PROVIDER_INTEGRITY_VERIFIED',migrationCount:migrationNames.length,quickCheck:'ok',foreignKeyViolations:0,temporaryRebuildTables:0,bucketNames:names.sort(),routesSha256:hash(routes),
  authenticatedPostflightVerified:false};
}
export async function executeProtectedReopen({source,request,uploadDriver,promotionDriver,record,nonce=randomUUID(),now=Date.now}={}){
 let phase='preflight',upload=null,promotion=null,postflight=null,knownVersion=null,knownDeployment=null,arm=null,uploadAttempted=false,promotionAttempted=false,ingress='HOLD_EXPECTED_NOT_VERIFIED';
 const out=(status,extra={})=>({kind:'PINO_GREENFIELD_PROTECTED_REOPEN_V1',status,phase,upload,promotion,postflight,knownVersion,knownDeployment,uploadAttempted,promotionAttempted,
  ingressState:ingress,productionHold:status!=='OPEN_SERVING_AWAITING_AUTHENTICATED_POSTFLIGHT',authenticatedPostflightRequired:true,...extra,...flags});
 try{
  const {admission,heldConfigBytes,configBytes,bundleBytes,sourceMapBytes,recheckAdmission,dependencyApi,migrationNames,stagingRunId}=source??{};
  const i=reopenAdmissionIdentity(admission),held=admission.held,manifest=held.manifest;
  check(typeof request==='function'&&typeof recheckAdmission==='function'&&typeof dependencyApi==='function'&&typeof record==='function'&&
   Array.isArray(migrationNames)&&migrationNames.length===manifest.sourceManifest.artifacts.producer.migrationCount&&Buffer.isBuffer(sourceMapBytes)&&sourceMapBytes.length>0&&uuid.test(nonce),'OPEN_HOST_INPUT_HOLD');
  const recovery=source.openRecovery, recovering=Boolean(admission.context.fields.OPEN_CONTROL_SHA);
  check(recovering===Boolean(recovery)&&(!recovering||uploadDriver===undefined),'OPEN_RECOVERY_UPLOAD_BOUNDARY');
  const uploadAdmission=recovering?recovery.original:admission;
  if(recovering){
   const old=reopenAdmissionIdentity(uploadAdmission),f=admission.context.fields;
   check(recovery.status==='REVIEW_EXACT_ARMED_OPEN_ONLY'&&old.coreSha===i.coreSha&&old.manifestSha256===i.manifestSha256&&old.runId===Number(f.OPEN_RUN_ID)&&
    old.issueNumber===Number(f.OPEN_ISSUE_NUMBER)&&old.authorizationBodySha256===f.OPEN_BODY_SHA256&&equal(uploadAdmission.held,held)&&equal(uploadAdmission.artifacts,admission.artifacts)&&
    recovery.promotionArm?.receipt?.attemptSha256===f.OPEN_PROMOTION_ARM_SHA256&&hash(recovery.promotionArm.attempt)===f.OPEN_PROMOTION_ARM_SHA256&&
    recovery.promotionArm.attempt.candidateVersion===f.OPEN_VERSION&&recovery.upload.receipt.versionId===f.OPEN_VERSION&&
    recovery.promotionArm.attempt.uploadSha256===hash(recovery.upload)&&recovery.promotionArm.attempt.uploadReceiptSha256===recovery.upload.receipt.receiptSha256,'OPEN_RECOVERY_EVIDENCE_DRIFT');
  }
  const prepared=prepareReopenUpload({admission:uploadAdmission,heldConfigBytes,configBytes,bundleBytes}),snapshot=structuredClone(admission);
  const recheck=async()=>check(equal(admission,snapshot)&&equal(await recheckAdmission(),snapshot),'OPEN_ADMISSION_LATE_DRIFT');
  const prior=held.receipt.preflight,priorPromotion=held.receipt.promotion.attempt;
  const reconciliationRequired=held.reconciliationRequired===true;
  let heldPromotionReconciliation=null;
  const before=async()=>{
   await recheck();
   let readback;
   if(reconciliationRequired&&!heldPromotionReconciliation){
    const observed=await reviewHeldCutoverRecovery({request,manifest,manifestSha256:i.manifestSha256,runId:held.heldRunId,
     uploadAttempt:held.receipt.upload.attempt,promotionAttempt:priorPromotion});
    check(observed.status==='EXACT_HELD_SERVING_CANDIDATE_OBSERVED'&&observed.versionId===held.heldVersion&&observed.observedDeployment===held.heldDeployment&&
     observed.uploadAttemptSha256===held.arms.upload.receipt.attemptSha256&&observed.promotionAttemptSha256===held.arms.promotion.receipt.attemptSha256&&
     observed.productionHold===true&&observed.releaseAuthorized===false&&observed.reopenAuthorized===false&&observed.retryAuthorized===false,'HELD_PROMOTION_RECONCILIATION_HOLD');
    heldPromotionReconciliation=observed;readback=observed.readback;
   }else readback=await observeServingHeldCandidateVersion({request,manifest,manifestSha256:i.manifestSha256,runId:held.heldRunId,versionId:held.heldVersion,deploymentId:held.heldDeployment,deploymentMarker:priorPromotion.marker});
   if(heldPromotionReconciliation)check(equal(readback,heldPromotionReconciliation.readback),'HELD_RECONCILED_READBACK_DRIFT');
   check(readback.status==='SERVING_HELD_CANDIDATE_VERIFIED','HELD_SERVING_READBACK_HOLD');
   ingress='HOLD_VERIFIED';
   const stage=await verifyLiveCutoverStage({request,sourceSha:source.stagingSourceSha??i.coreSha,stagingRunId});
   const secrets=await verifyCutoverSecretNames({request,versionId:held.heldVersion,configBytes:heldConfigBytes});
   const p=await collectCutoverLiveProof({attempt:priorPromotion,manifest,request,api:dependencyApi,migrationNames,readback,now});
   const stageMatch=reconciliationRequired?stage.sourceSha===admission.context.fields.CONTROL_SHA&&stage.runId===stagingRunId&&stage.traffic===100:equal(stage,prior.staging);
   check(stageMatch&&equal(secrets.requiredNames,prior.runtimeSecretNames)&&p.candidateDataSha256===prior.candidateDataSha256&&p.routesSha256===prior.routesSha256&&p.dependencySha256===prior.dependencySha256,'HELD_LIVE_EVIDENCE_DRIFT');
   await recheck();return {stage,proof:p,secrets:secrets.requiredNames,...(heldPromotionReconciliation?{heldPromotionReconciliation}:{})};
  };
  const preflight=await before();await record('preflight',preflight);
  let recoveryReadback=null,readback,receipt;
  if(recovering){
   phase='reconcile-existing-open';
   check(equal(preflight.proof,recovery.preflight.proof)&&equal(preflight.secrets,recovery.preflight.secrets)&&
    equal(preflight.heldPromotionReconciliation,recovery.preflight.heldPromotionReconciliation),'OPEN_RECOVERY_LIVE_PROOF_DRIFT');
   recoveryReadback=await reviewInterruptedOpenProvider({recovery,request});
   knownVersion=recoveryReadback.versionId;
   readback=await observeOpenCandidateVersion({admission:uploadAdmission,prepared,request,versionId:knownVersion});
   check(equal(readback,recovery.upload.readback),'OPEN_RECOVERY_UPLOAD_READBACK_DRIFT');
   upload=recovery.upload;receipt=upload.receipt;
   await record('recovery',recoveryReadback);await record('upload',upload);
  }else{
  phase='upload';
  const dry=await uploadDriver.prepare({prepared,configBytes,bundleBytes,sourceMapBytes});
  check(dry?.bundleSha256===prepared.bundleSha256&&dry.configSha256===prepared.configSha256&&dry.sourceMapSha256===hash(sourceMapBytes),'OPEN_DRY_RUN_DRIFT');
  check(equal(await before(),preflight),'OPEN_PRE_UPLOAD_DRIFT');
  const attempt={...i,marker:prepared.marker,bundleSha256:prepared.bundleSha256,configSha256:prepared.configSha256,sourceMapSha256:hash(sourceMapBytes),armedAt:new Date(now()).toISOString()};
  arm=await uploadDriver.arm(attempt);check(arm?.status==='DURABLE_UPLOAD_ATTEMPT_VERIFIED'&&arm.attemptSha256===hash(attempt)&&arm.issueNumber===i.issueNumber&&Number.isSafeInteger(arm.commentId)&&arm.commentId>0&&hex.test(arm.bodySha256??''),'OPEN_DURABLE_UPLOAD_HOLD');
  check(equal(await before(),preflight),'OPEN_ARM_LATE_DRIFT');
  uploadAttempted=true;const start=now(),bytes=await uploadDriver.submit(prepared),end=now();
  receipt=parseCandidateUploadReceipt(bytes,{predecessorVersion:held.heldVersion,startedAt:start,completedAt:end});
  knownVersion=receipt.versionId;
  readback=await observeOpenCandidateVersion({admission,prepared,request,versionId:knownVersion});
  upload={status:'NON_SERVING_OPEN_VERSION_VERIFIED',attempt,receipt,readback};await record('upload',upload);
  }
  phase='promotion';if(!recovering)check(equal(await before(),preflight),'OPEN_PRE_PROMOTION_DRIFT');
  const pAttempt={kind:'PINO_GREENFIELD_OPEN_PROMOTION_ATTEMPT_V1',...i,predecessor:{version:held.heldVersion,deployment:held.heldDeployment},
   candidateVersion:knownVersion,ingressMode:'OPEN',uploadSha256:hash(upload),uploadReceiptSha256:receipt.receiptSha256,
   ...(recovering?{recoveryOf:{issueNumber:Number(admission.context.fields.OPEN_ISSUE_NUMBER),runId:Number(admission.context.fields.OPEN_RUN_ID),promotionArmSha256:admission.context.fields.OPEN_PROMOTION_ARM_SHA256}}:{}),
   marker:'PINO_GREENFIELD_OPEN_PROMOTION:'+i.coreSha+':'+i.manifestSha256+':'+i.runId+':'+nonce,...flags};
  const digest=hash(pAttempt),durable=await promotionDriver.persist(structuredClone(pAttempt),digest);
  check(durable?.status==='DURABLE_PROMOTION_ATTEMPT_VERIFIED'&&durable.attemptSha256===digest&&durable.issueNumber===i.issueNumber&&Number.isSafeInteger(durable.commentId)&&durable.commentId>0&&hex.test(durable.bodySha256??''),'OPEN_DURABLE_PROMOTION_HOLD');
  check(equal(await before(),preflight)&&(!recovering||equal(await reviewInterruptedOpenProvider({recovery,request}),recoveryReadback))&&
   equal(await observeOpenCandidateVersion({admission:uploadAdmission,prepared,request,versionId:knownVersion}),readback),'OPEN_LAST_READBACK_DRIFT');
  promotionAttempted=true;ingress='UNKNOWN_AFTER_PROMOTION_ATTEMPT';
  const r=await promotionDriver.submit(buildReopenPromotionProviderRequest(pAttempt),pAttempt,durable);
  // A provider POST can return an incomplete success representation. Never
  // infer traffic from it: require the exact marker and version in a new GET.
  check(r?.success===true,'OPEN_PROMOTION_RECEIPT_HOLD');
  const observed=(await read(request,worker+'/deployments')).result?.deployments?.[0];
  check(uuid.test(observed?.id??'')&&observed.id!==held.heldDeployment&&equal(observed.versions,[{version_id:knownVersion,percentage:100}])&&
   observed.annotations?.['workers/message']===pAttempt.marker&&(!r.result?.id||r.result.id===observed.id)&&
   (!r.result?.versions||equal(r.result.versions,observed.versions))&&(!r.result?.annotations?.['workers/message']||r.result.annotations['workers/message']===pAttempt.marker),'OPEN_PROMOTION_RECEIPT_HOLD');
  knownDeployment=observed.id;
  const serving=await observeOpenCandidateVersion({admission:uploadAdmission,promotionAdmission:admission,prepared,request,versionId:knownVersion,deploymentId:knownDeployment,deploymentMarker:pAttempt.marker});
  ingress='OPEN_VERIFIED';promotion={status:'SERVING_OPEN_VERSION_VERIFIED',attempt:pAttempt,armReceipt:durable,readback:serving};await record('promotion',promotion);
  phase='postflight';
  postflight=await verifyOpenIntegrity({request,migrationNames,manifest});
  const dep=await collectGreenfieldDependencyReview({manifest,api:dependencyApi,request,accountId:account,now});
  const {observedAt,evidenceHash,...stable}=dep;
  check(dep.status==='REVIEW_DEPENDENCY_OBSERVATIONS_ONLY'&&hash(stable)===prior.dependencySha256&&postflight.routesSha256===prior.routesSha256&&
   equal(await verifyLiveCutoverStage({request,sourceSha:source.stagingSourceSha??i.coreSha,stagingRunId}),preflight.stage),'OPEN_POSTFLIGHT_DRIFT');
  check(equal(await observeOpenCandidateVersion({admission:uploadAdmission,promotionAdmission:admission,prepared,request,versionId:knownVersion,deploymentId:knownDeployment,deploymentMarker:pAttempt.marker}),serving),'OPEN_POSTFLIGHT_SERVING_DRIFT');
  await recheck();await record('postflight',postflight);
  return out('OPEN_SERVING_AWAITING_AUTHENTICATED_POSTFLIGHT');
 }catch(e){return out('HOLD',{reason:safe(e),outcomeUncertain:phase!=='preflight',recoverForwardRequired:promotionAttempted,automaticRetryForbidden:true,automaticRollbackForbidden:true});}
}
async function main(env){
 check(env.GITHUB_JOB==='protected-reopen'&&env.GITHUB_ACTIONS==='true'&&process.argv.length===2,'HOST_CONTEXT_REQUIRED');
 const source=readHostedReopenSource(env),i=requireProtectedReopenUploadContext(env,source.admission);
 source.migrationNames=parseExactMigrationTree(source.migrationTree,readdirSync('migrations'));
 const request=makeExecutionReadTransport(env.CLOUDFLARE_API_TOKEN,null,fetch,{candidateState:'POST_REHEARSAL_V2',cutoverRoutes:true});
 const promotion=makeProtectedReopenPromotionDriver({env,admission:source.admission,request,openRecovery:source.openRecovery,
  recheckOpenRecovery:source.openRecovery?()=>{source.recheckAdmission();return source.openRecovery;}:undefined});
 const record=async(name,value)=>{
  check(['preflight','upload-arm','upload','recovery','promotion','postflight'].includes(name),'CHECKPOINT_NAME_HOLD');
  writeFileSync(join(env.RUNNER_TEMP,'greenfield-reopen-'+i.runId+'-'+name+'.json'),JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});
 };
 check(!existsSync(join(env.RUNNER_TEMP,'greenfield-protected-reopen.json')),'RECEIPT_ALREADY_EXISTS');
 if(source.openRecovery)return executeProtectedReopen({source,request,promotionDriver:promotion,record});
 const driver=makeProtectedWranglerReopenDriver({env,admission:source.admission,heldConfigBytes:source.heldConfigBytes});
 let attempt,receipt;
 const uploadDriver={prepare:x=>driver.prepare(x),async arm(a){await driver.arm(a);attempt=structuredClone(a);receipt=await promotion.persistUploadAttempt(attempt,hash(attempt));await record('upload-arm',{attempt,receipt});return receipt;},async submit(p){check(attempt&&receipt,'UPLOAD_ARM_REQUIRED');await promotion.verifyUploadAttempt(attempt,receipt);return driver.submit(p);}};
 const promotionDriver={async persist(a,h){await promotion.verifyUploadAttempt(attempt,receipt);return promotion.persist(a,h);},submit:(...args)=>promotion.submit(...args)};
 return executeProtectedReopen({source,request,uploadDriver,promotionDriver,record});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const env=process.env;let report;
 try{report=await main(env);}catch(e){report={kind:'PINO_GREENFIELD_PROTECTED_REOPEN_V1',status:'HOLD',reason:safe(e),productionHold:true,...flags};}
 if(env.GITHUB_ACTIONS==='true'&&env.GITHUB_JOB==='protected-reopen'&&isAbsolute(env.RUNNER_TEMP??'')){
  try{writeFileSync(join(env.RUNNER_TEMP,'greenfield-protected-reopen.json'),JSON.stringify(report)+'\n',{flag:'wx',mode:0o600});}catch{report={status:'HOLD',reason:'REOPEN_RECEIPT_WRITE_HOLD',...flags};}
 }
 process.stdout.write(JSON.stringify(report)+'\n');if(report.status!=='OPEN_SERVING_AWAITING_AUTHENTICATED_POSTFLIGHT')process.exitCode=1;
}
