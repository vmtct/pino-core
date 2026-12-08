import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildGreenfieldReleaseManifest,reviewGreenfieldReleaseManifest} from './greenfield-final-release-manifest.mjs';
import {buildCandidateVersionMarker} from './greenfield-cutover-version-readback.mjs';
import {buildHeldPromotionAttempt,buildHeldPromotionProviderRequest,executeHeldCandidatePromotion} from './greenfield-held-promotion.mjs';
const h=x=>createHash('sha256').update(typeof x==='string'?x:JSON.stringify(x)).digest('hex');
const d='d'.repeat(64),u=n=>n+'1111111-1111-4111-8111-111111111111',core='a'.repeat(40),runId=123;
const old=u(1),oldDeployment=u(2),candidate=u(9),newDeployment='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',nonce='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const target={oldDb:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',candidateDb:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',media:'pino-media',memberMedia:'pino-member-media-cutover-pap1017',staffDocuments:'pino-staff-documents-cutover-pap1017'};
const flags={releaseAuthorized:false,deployable:false,providerEvidenceVerified:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false};
function fixture(){
 const fields={CONFIRM:'RELEASE_GREENFIELD_CLEAN_CUTOVER_OPTION_A',CANDIDATE_REHEARSAL_ISSUE_NUMBER:'25',CANDIDATE_REHEARSAL_RUN_ID:'28',CANDIDATE_REHEARSAL_ARTIFACT_ID:'29',CANDIDATE_REHEARSAL_ARCHIVE_SHA256:d,CANDIDATE_REHEARSAL_PLAN_SHA256:d,TARGET_SNAPSHOT_RUN_ID:'30',TARGET_SNAPSHOT_ARTIFACT_ID:'31',TARGET_SNAPSHOT_ARCHIVE_SHA256:d,CANDIDATE_DB:target.candidateDb,OLD_DB:target.oldDb,MEDIA:target.media,MEMBER_MEDIA:target.memberMedia,STAFF_DOCUMENTS:target.staffDocuments,RETAIN_ALL_R2:'YES',LEGACY_IDENTITY_TRANSFER:'NO',CORE_SHA:core,TEAM_SHA:'b'.repeat(40),EVALUATOR_SHA:'c'.repeat(40),PREDECESSOR_VERSION:old,PREDECESSOR_DEPLOYMENT:oldDeployment,SOURCE_RUN_ID:'100',SOURCE_ARTIFACT_ID:'101',REVIEW_RUN_ID:'102',REVIEW_ARTIFACT_ID:'103',TEAM_CI_RUN_ID:'201',TEAM_BUILD_RUN_ID:'202',TEAM_STAGING_CD_RUN_ID:'203',EVALUATOR_AUTHORITY_RUN_ID:'204',EVALUATOR_AUTHORITY_ISSUE_NUMBER:'205',EVALUATOR_CI_RUN_ID:'206',TEAM_PREDECESSOR_VERSION:u(3),TEAM_PREDECESSOR_DEPLOYMENT:u(4),TEAM_STAGING_VERSION:u(5),TEAM_STAGING_DEPLOYMENT:u(6),EVALUATOR_VERSION:u(7),EVALUATOR_DEPLOYMENT:u(8),RELEASE_MANIFEST_SHA256:d};
 const context={kind:'PINO_GREENFIELD_REQUEST_CONTEXT_REVIEW_V1',status:'REQUEST_CONTEXT_REVIEW_ONLY',fields,issueNumber:7,runId:String(runId),authorizationBodySha256:d,...flags};
 const artifacts={kind:'PINO_GREENFIELD_RELEASE_ARTIFACT_REVIEW_V1',status:'REVIEW_CONSUMER_ARTIFACT_ONLY',sourceSha:core,apiProvenanceAttested:false,sourceEvidence:{runId:100,artifactId:101,attempt:1,archiveDigest:'sha256:'+d,sourceEvidenceHash:d,bundleEvidenceHash:d,schemaDigest:d,migrationCount:219,configDigest:d,bundleDigest:d},reviewRunId:102,reviewArtifactId:103,reviewAttempt:1,reviewArchiveDigest:'sha256:'+d,reviewReceiptHash:d,...flags};
 fields.RELEASE_MANIFEST_SHA256=h(buildGreenfieldReleaseManifest({context,artifacts}));
 const review=reviewGreenfieldReleaseManifest({context,artifacts}),{manifest,manifestSha256}=review;
 const payload={kind:'PINO_GREENFIELD_PROTECTED_ADMISSION_REVIEW_V1',status:'REVIEW_PROTECTED_CONTEXT_AND_ARTIFACTS_ONLY',request:context,artifacts,manifest:review,...flags};
 const admission={...payload,evidenceHash:h(payload)},marker=buildCandidateVersionMarker({manifest,manifestSha256,runId}),predecessor={version:old,deployment:oldDeployment};
 const upload={kind:'PINO_GREENFIELD_NON_SERVING_UPLOAD_V1',status:'NON_SERVING_UPLOAD_VERIFIED',uploadAttempted:true,outcomeUncertain:false,knownVersion:candidate,receipt:{versionId:candidate,receiptSha256:d},attempt:{manifestSha256,runId,coreSha:core,issueNumber:7,authorizationBodySha256:d,marker},readback:{status:'NON_SERVING_CANDIDATE_VERSION_VERIFIED',coreSha:core,manifestSha256,runId,candidateVersion:candidate,candidateTraffic:0,ingressMode:'HOLD',predecessor,marker,liveAndPreviewPerimeterObserved:true},...flags};
 let deployment={id:oldDeployment,versions:[{version_id:old,percentage:100}]},submitted=0,armed=false;
 const events=[];
 const db=id=>({type:'d1',name:'DB',id}),r2=(name,bucket_name)=>({type:'r2_bucket',name,bucket_name}),v=(name,text)=>({type:'plain_text',name,text});
 const oldBindings=[db(target.oldDb),r2('MEDIA',target.media),r2('STAFF_DOCUMENTS','pino-staff-documents-prod')];
 const nextBindings=[db(target.candidateDb),r2('MEDIA',target.media),r2('MEMBER_MEDIA',target.memberMedia),r2('STAFF_DOCUMENTS',target.staffDocuments),v('APP_ENV','production'),v('MEMBER_MEDIA_BUCKET_IDENTITY',target.memberMedia),v('PINO_GREENFIELD_INGRESS_MODE','HOLD')];
 const request=async input=>{
  assert.equal(input.method,'GET');
  const p=input.path.split('/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c')[1];let result;
  if(p==='/workers/scripts')result=[{id:'pino-core'}];
  else if(p.endsWith('/deployments'))result={deployments:[deployment]};
  else if(p.endsWith('/subdomain'))result={enabled:false,previews_enabled:false};
  else if(p.endsWith('/versions/'+old))result={id:old,resources:{bindings:oldBindings}};
  else if(p.endsWith('/versions/'+candidate))result={id:candidate,resources:{bindings:nextBindings},annotations:{'workers/tag':marker.tag,'workers/message':marker.message}};
  else throw Error('unexpected path '+p);
  return {success:true,result:structuredClone(result)};
 };
 const live=()=>({kind:'PINO_GREENFIELD_CUTOVER_LIVE_PROOF_V1',status:'CUTOVER_LIVE_PROOF_VERIFIED',manifestSha256,coreSha:core,candidateVersion:candidate,predecessor,ingressMode:'HOLD',candidateState:'POST_REHEARSAL_V2',operationalExclusivityAssurance:'FOUNDER',providerPerimeterVerified:true,dependencyEvidenceVerified:true,sharedEffectsBlocked:true,candidateDataVerified:true,routesVerified:true,candidateDataSha256:d,routesSha256:d,dependencySha256:d});
 const persist=async (attempt,sha)=>{assert.equal(h(attempt),sha);events.push('persist');if(armed)throw Error('CUTOVER_PROMOTION_ALREADY_ARMED');armed=true;return {status:'DURABLE_PROMOTION_ATTEMPT_VERIFIED',attemptSha256:sha,issueNumber:7,commentId:99,bodySha256:d};};
 const submit=async (req,attempt,receipt)=>{events.push('submit');assert.ok(armed);assert.equal(receipt.attemptSha256,h(attempt));assert.deepEqual(req,buildHeldPromotionProviderRequest(attempt));submitted++;deployment={id:newDeployment,...req.body};return {success:true,result:structuredClone(deployment)};};
 return {admission,upload,nonce,request,recheckAdmission:async()=>admission,collectLiveProof:async()=>live(),readPostProof:async()=>live(),persist,submit,events,submitted:()=>submitted,live};
}
test('one-shot held promotion requires durable arm and late proof, exact traffic and marker readback',async()=>{
 const f=fixture(),r=await executeHeldCandidatePromotion(f);assert.equal(r.status,'SERVING_HELD_CANDIDATE_VERIFIED',r.reason);assert.equal(r.knownDeployment,newDeployment);assert.equal(r.readback.candidateTraffic,100);assert.equal(r.productionHold,true);assert.equal(r.reopenAuthorized,false);assert.equal(r.rollbackAuthorized,false);assert.deepEqual(f.events,['persist','submit']);assert.equal(f.submitted(),1);
});
test('promotion refuses an unverified, open or wrong manifest upload before arm',async()=>{
 for(const mutate of [f=>{f.upload.readback.ingressMode='OPEN';},f=>{f.upload.receipt.versionId=old;},f=>{f.upload.attempt.manifestSha256=d;},f=>{f.upload.outcomeUncertain=true;}]){const f=fixture();mutate(f);const r=await executeHeldCandidatePromotion(f);assert.equal(r.status,'HOLD');assert.equal(r.promotionAttempted,false);assert.equal(f.submitted(),0);assert.deepEqual(f.events,[]);}
});
test('missing durable arm and late proof drift never submit',async()=>{
 for(const mutate of [f=>{f.persist=async()=>({status:'HOLD'});},f=>{let calls=0;f.collectLiveProof=async()=>({...f.live(),routesSha256:++calls===1?d:'e'.repeat(64)});},f=>{f.collectLiveProof=async()=>({...f.live(),sharedEffectsBlocked:false});}]){const f=fixture();mutate(f);const r=await executeHeldCandidatePromotion(f);assert.equal(r.status,'HOLD');assert.equal(r.promotionAttempted,false);assert.equal(f.submitted(),0);}
});
test('lost response after actual promotion holds and never blindly retries or rolls back',async()=>{
 const f=fixture(),submit=f.submit;f.submit=async(...a)=>{await submit(...a);throw Error('network');};
 const first=await executeHeldCandidatePromotion(f);assert.equal(first.status,'HOLD');assert.equal(first.promotionAttempted,true);assert.equal(first.outcomeUncertain,true);assert.equal(first.rollbackAuthorized,false);
 const second=await executeHeldCandidatePromotion(f);assert.equal(second.status,'HOLD');assert.equal(second.promotionAttempted,false);assert.equal(f.submitted(),1);
});
test('post-promotion data drift or unrelated candidate exposure cannot assert release readiness',async()=>{
 for(const mutate of [f=>{f.readPostProof=async()=>({...f.live(),candidateDataSha256:'e'.repeat(64)});},f=>{const read=f.request;f.request=async x=>{const r=await read(x);if(f.submitted()&&x.path.endsWith('/subdomain'))r.result.previews_enabled=true;return r;};}]){const f=fixture();mutate(f);const r=await executeHeldCandidatePromotion(f);assert.equal(r.status,'HOLD');assert.equal(r.promotionAttempted,true);assert.equal(r.outcomeUncertain,true);assert.equal(r.rollbackAuthorized,false);assert.equal(f.submitted(),1);}
});

for(const recovering of [false,true])test('protected transport persists exactly one narrow deployment POST, recovery='+recovering,async()=>{
 const {makeProtectedHeldPromotionDriver,makeProtectedRecoveredPromotionDriver}=await import('./greenfield-held-promotion-driver.mjs');
 const f=fixture(),issueBody='synthetic exact founder request';
 f.admission.request.issueId=700;
 f.admission.request.authorizationBodySha256=h(issueBody);
 f.upload.attempt.authorizationBodySha256=h(issueBody);
 const {evidenceHash,...payload}=f.admission;f.admission.evidenceHash=h(payload);
 const env={GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'vmtct/pino-core',GITHUB_REPOSITORY_ID:'1332939115',GITHUB_ACTOR:'vmtct',GITHUB_ACTOR_ID:'56582243',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'issues',GITHUB_WORKFLOW_REF:'vmtct/pino-core/.github/workflows/core-greenfield-production-release.yml@refs/heads/main',GITHUB_JOB:'protected-cutover',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:core,GITHUB_WORKFLOW_SHA:core,GITHUB_RUN_ID:String(runId),RUNNER_TEMP:process.cwd(),GITHUB_WORKSPACE:process.cwd(),CLOUDFLARE_API_TOKEN:'SYNTHETIC_CF',GH_TOKEN:'SYNTHETIC_GH'};
 const issueUrl='https://api.github.com/repos/vmtct/pino-core/issues/7',commentUrl=issueUrl+'/comments',cfUrl='https://api.cloudflare.com/client/v4/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c/workers/scripts/pino-core/deployments';
 const comments=[],calls=[];
 const fetchImpl=async (url,options)=>{
  calls.push([url,options.method]);assert.equal(options.redirect,'error');
  const body=options.body?JSON.parse(options.body):null;
  if(url===cfUrl){assert.equal(options.headers.Authorization,'Bearer SYNTHETIC_CF');assert.equal(options.method,'POST');assert.equal(comments.length,2);assert.equal(body.strategy,'percentage');assert.deepEqual(body.versions,[{version_id:candidate,percentage:100}]);assert.equal(Object.keys(body).length,3);return Response.json({success:true,result:{id:newDeployment,...body}});}
  assert.equal(options.headers.Authorization,'Bearer SYNTHETIC_GH');
  if(url===issueUrl){assert.equal(options.method,'GET');return Response.json({id:700,number:7,state:'open',user:{id:56582243,login:'vmtct'},title:'[GPT] Core greenfield production release',body:issueBody,comments:comments.length});}
  if(url===commentUrl+'?per_page=100')return Response.json(comments);
  if(url===commentUrl){assert.equal(options.method,'POST');const c={id:98+comments.length,body:body.body,user:{id:41898282,login:'github-actions[bot]',type:'Bot'},issue_url:issueUrl,created_at:'2026-12-07T12:00:00Z',updated_at:'2026-12-07T12:00:00Z'};comments.push(c);return Response.json(c,{status:201});}
  if(url==='https://api.github.com/repos/vmtct/pino-core/issues/comments/98')return Response.json(comments[0]);
  if(url==='https://api.github.com/repos/vmtct/pino-core/issues/comments/99')return Response.json(comments[1]);
  throw Error('unexpected '+url);
 };
 const normalDriver=makeProtectedHeldPromotionDriver({env,admission:f.admission,request:f.request,fetchImpl});
 const uploadAttempt={...f.upload.attempt,bundleSha256:d,configSha256:d,sourceMapSha256:d,armedAt:'2026-12-07T12:00:00Z'};
 const arm=await normalDriver.persistUploadAttempt(uploadAttempt,h(uploadAttempt));
 assert.equal(arm.commentId,98);assert.equal(arm.status,'DURABLE_UPLOAD_ATTEMPT_VERIFIED');
 await normalDriver.verifyUploadAttempt(uploadAttempt,arm);
 await assert.rejects(normalDriver.verifyUploadAttempt({...uploadAttempt,configSha256:'e'.repeat(64)},arm),/UPLOAD_ARM_CONTEXT_DRIFT/);
 await assert.rejects(normalDriver.persistUploadAttempt(uploadAttempt,h(uploadAttempt)),/UPLOAD_ALREADY_ARMED/);
 const recoveryAuthority={issueNumber:17,runId:124,bodySha256:d};
 const recoveryContext={...recoveryAuthority,fields:{HELD_VERSION:candidate,CONTROL_SHA:core}};
 const recoveryEnv={...env,GITHUB_JOB:'protected-recovery',GITHUB_RUN_ID:'124'};
 const options={env:recoveryEnv,admission:f.admission,request:f.request,fetchImpl,recoveryContext,
  recheckContext:async()=>recoveryContext,originalUploadArm:{attempt:uploadAttempt,receipt:arm}};
 const driver=recovering?makeProtectedRecoveredPromotionDriver(options):normalDriver;
 if(recovering){
  f.upload={...f.upload,kind:'PINO_GREENFIELD_RECONCILED_UPLOAD_V1',status:'NON_SERVING_RECOVERED_UPLOAD_VERIFIED',
   receipt:{...f.upload.receipt,kind:'PINO_GREENFIELD_READ_ONLY_RECOVERY_RECEIPT_V1',originalArchiveSha256:d}};
  await assert.rejects(driver.persistUploadAttempt(uploadAttempt,h(uploadAttempt)),/RECOVERY_CANNOT_ARM_UPLOAD/);
 }
 const attempt={...buildHeldPromotionAttempt({...f,...(recovering?{recoveryAuthority}:{})}),liveProof:{candidateDataSha256:d,routesSha256:d,dependencySha256:d}},sha=h(attempt);
 const receipt=await driver.persist(attempt,sha);
 assert.equal(receipt.commentId,99);assert.equal(receipt.issueNumber,7);assert.equal(calls.filter(x=>x[0]===cfUrl).length,0);
 await assert.rejects(driver.submit({...buildHeldPromotionProviderRequest(attempt),path:'/accounts/wrong'},attempt,receipt),/SUBMISSION_REFUSED/);
 const out=await driver.submit(buildHeldPromotionProviderRequest(attempt),attempt,receipt);assert.equal(out.result.id,newDeployment);
 await assert.rejects(driver.submit(buildHeldPromotionProviderRequest(attempt),attempt,receipt),/SUBMISSION_REFUSED/);
 const restarted=recovering?makeProtectedRecoveredPromotionDriver(options):makeProtectedHeldPromotionDriver({env,admission:f.admission,request:f.request,fetchImpl});
 await assert.rejects(restarted.persist(attempt,sha),/ALREADY_ARMED/);
 await assert.rejects(restarted.persistUploadAttempt(uploadAttempt,h(uploadAttempt)),recovering?/RECOVERY_CANNOT_ARM_UPLOAD/:/ALREADY_ARMED/);
 assert.equal(calls.filter(x=>x[0]===cfUrl).length,1);
 assert.equal(calls.filter(x=>x[0]===commentUrl&&x[1]==='POST').length,2);
});
