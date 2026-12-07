import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildGreenfieldReleaseManifest,reviewGreenfieldReleaseManifest} from './greenfield-final-release-manifest.mjs';
import {CLEAN_CUTOVER_CONFIRM} from './greenfield-release-request.mjs';
import {buildCandidateVersionMarker} from './greenfield-cutover-version-readback.mjs';
import {executeProtectedCutoverHost,requireHostedCutoverEnv,verifyCutoverSecretNames} from './greenfield-protected-cutover-host.mjs';
import {dependencyFixture} from './greenfield-dependency-review.fixture.mjs';
import {GREENFIELD_CANDIDATE_BLANK_TABLES,GREENFIELD_POST_REHEARSAL_V2_READ_SQL} from './greenfield-provider-observer.mjs';
const h=b=>createHash('sha256').update(Buffer.isBuffer(b)?b:JSON.stringify(b)).digest('hex'),d='d'.repeat(64);
const core='f'.repeat(40),runId=123,stageRun=510,old='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',oldDeployment='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',candidate='cccccccc-cccc-4ccc-8ccc-cccccccccccc',candidateDeployment='dddddddd-dddd-4ddd-8ddd-dddddddddddd',stageVersion='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',stageDeployment='ffffffff-ffff-4fff-8fff-ffffffffffff',nonce='99999999-9999-4999-8999-999999999999';
const account='952c3c8a236f8e4cbcf6ee10b86ad70c',prefix='/accounts/'+account,zone='48b2809afabf3d65d30f80f346126213';
const target={oldDb:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',candidateDb:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',media:'pino-media',memberMedia:'pino-member-media-cutover-pap1017',staffDocuments:'pino-staff-documents-cutover-pap1017'};
const flags={releaseAuthorized:false,deployable:false,providerEvidenceVerified:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false};
const buckets='app-piner mytime pino-asset-publisher-assets pino-asset-publisher-state pino-media pino-media-cutover-pap1017 pino-media-staging pino-member-media-cutover-pap1017 pino-member-media-prod pino-member-media-staging pino-staff-documents-cutover-pap1017 pino-staff-documents-prod pino-staff-documents-staging pino-tos toppi toppi-staging'.split(' ');
function fixture(){
 const dep=dependencyFixture(),t=dep.manifest.dependencies.team,e=dep.manifest.dependencies.evaluator;
 const migrationNames=['0001_a.sql'],now=dep.now;
 const configBytes=Buffer.from(JSON.stringify({main:'src/index.ts',keep_vars:true,env:{production:{name:'pino-core',workers_dev:false,preview_urls:false,vars:{APP_ENV:'production',MEMBER_MEDIA_BUCKET_IDENTITY:target.memberMedia,PINO_GREENFIELD_INGRESS_MODE:'HOLD'},d1_databases:[{binding:'DB',database_id:target.candidateDb}],r2_buckets:[{binding:'MEDIA',bucket_name:target.media},{binding:'MEMBER_MEDIA',bucket_name:target.memberMedia},{binding:'STAFF_DOCUMENTS',bucket_name:target.staffDocuments}],secrets:{required:['STAFF_PASSWORD_PEPPER']}}}}));
 const bundleBytes=Buffer.from('export default {fetch(){return new Response("fixture")}}'),sourceMapBytes=Buffer.from('{}');
 const fields={CONFIRM:CLEAN_CUTOVER_CONFIRM,CANDIDATE_REHEARSAL_ISSUE_NUMBER:'25',CANDIDATE_REHEARSAL_RUN_ID:'28',CANDIDATE_REHEARSAL_ARTIFACT_ID:'29',CANDIDATE_REHEARSAL_ARCHIVE_SHA256:d,CANDIDATE_REHEARSAL_PLAN_SHA256:d,TARGET_SNAPSHOT_RUN_ID:'30',TARGET_SNAPSHOT_ARTIFACT_ID:'31',TARGET_SNAPSHOT_ARCHIVE_SHA256:d,CANDIDATE_DB:target.candidateDb,OLD_DB:target.oldDb,MEDIA:target.media,MEMBER_MEDIA:target.memberMedia,STAFF_DOCUMENTS:target.staffDocuments,RETAIN_ALL_R2:'YES',LEGACY_IDENTITY_TRANSFER:'NO',CORE_SHA:core,TEAM_SHA:t.sha,EVALUATOR_SHA:e.sha,PREDECESSOR_VERSION:old,PREDECESSOR_DEPLOYMENT:oldDeployment,SOURCE_RUN_ID:'500',SOURCE_ARTIFACT_ID:'501',REVIEW_RUN_ID:'502',REVIEW_ARTIFACT_ID:'503',TEAM_CI_RUN_ID:t.ciRunId,TEAM_BUILD_RUN_ID:t.buildRunId,TEAM_STAGING_CD_RUN_ID:t.stagingCdRunId,EVALUATOR_AUTHORITY_RUN_ID:e.authorityRunId,EVALUATOR_AUTHORITY_ISSUE_NUMBER:e.authorityIssueNumber,EVALUATOR_CI_RUN_ID:e.ciRunId,TEAM_PREDECESSOR_VERSION:t.predecessorVersion,TEAM_PREDECESSOR_DEPLOYMENT:t.predecessorDeployment,TEAM_STAGING_VERSION:t.stagingVersion,TEAM_STAGING_DEPLOYMENT:t.stagingDeployment,EVALUATOR_VERSION:e.version,EVALUATOR_DEPLOYMENT:e.deployment,RELEASE_MANIFEST_SHA256:d};
 const context={kind:'PINO_GREENFIELD_REQUEST_CONTEXT_REVIEW_V1',status:'REQUEST_CONTEXT_REVIEW_ONLY',fields,issueNumber:7,issueId:700,runId:String(runId),authorizationBodySha256:d,...flags};
 const artifacts={kind:'PINO_GREENFIELD_RELEASE_ARTIFACT_REVIEW_V1',status:'REVIEW_CONSUMER_ARTIFACT_ONLY',sourceSha:core,apiProvenanceAttested:false,sourceEvidence:{runId:500,artifactId:501,attempt:1,archiveDigest:'sha256:'+d,sourceEvidenceHash:d,bundleEvidenceHash:d,schemaDigest:d,migrationCount:1,configDigest:h(configBytes),bundleDigest:h(bundleBytes)},reviewRunId:502,reviewArtifactId:503,reviewAttempt:1,reviewArchiveDigest:'sha256:'+d,reviewReceiptHash:d,...flags};
 fields.RELEASE_MANIFEST_SHA256=h(buildGreenfieldReleaseManifest({context,artifacts}));
 const manifest=reviewGreenfieldReleaseManifest({context,artifacts}),marker=buildCandidateVersionMarker({manifest:manifest.manifest,manifestSha256:manifest.manifestSha256,runId});
 const payload={kind:'PINO_GREENFIELD_PROTECTED_ADMISSION_REVIEW_V1',status:'REVIEW_PROTECTED_CONTEXT_AND_ARTIFACTS_ONLY',request:context,artifacts,manifest,targetSnapshot:{status:'REVIEW_POST_REHEARSAL_V2_SNAPSHOT_ONLY',sourceSha:core,candidateDbId:target.candidateDb,runId:30,artifactId:31,archiveSha256:d,providerMutationAuthorized:false,...flags},candidateRehearsal:{kind:'PINO_GREENFIELD_CANDIDATE_RELEASE_EVIDENCE_V1',status:'REVIEW_EXACT_CANDIDATE_REHEARSAL_ONLY',fixtureGeneration:'retained-v2',coreSha:core,teamSha:t.sha,evaluatorSha:e.sha,snapshotRunId:30,snapshotArtifactId:31,runId:28,artifactId:29,issueNumber:25,planSha256:d,archiveDigest:'sha256:'+d,...flags},...flags};
 const admission={...payload,evidenceHash:h(payload)},events=[],state={upload:0,promotion:0,secretMissing:false,privateDrift:false,stageDrift:false};
 const db=id=>({type:'d1',name:'DB',id}),r2=(name,bucket_name)=>({type:'r2_bucket',name,bucket_name}),variable=(name,text)=>({type:'plain_text',name,text}),secret={type:'secret_text',name:'STAFF_PASSWORD_PEPPER'};
 const oldBindings=[db(target.oldDb),r2('MEDIA',target.media),r2('STAFF_DOCUMENTS','pino-staff-documents-prod'),secret],nextBindings=[db(target.candidateDb),r2('MEDIA',target.media),r2('MEMBER_MEDIA',target.memberMedia),r2('STAFF_DOCUMENTS',target.staffDocuments),variable('APP_ENV','production'),variable('MEMBER_MEDIA_BUCKET_IDENTITY',target.memberMedia),variable('PINO_GREENFIELD_INGRESS_MODE','HOLD'),secret];
 const stageBindings=[db('a1eb92f1-66b8-4f03-a01b-73dfec1480f4'),r2('MEDIA','pino-media-staging'),r2('MEMBER_MEDIA','pino-member-media-staging'),r2('STAFF_DOCUMENTS','pino-staff-documents-staging')];
 let active={id:oldDeployment,versions:[{version_id:old,percentage:100}]};
 const request=async a=>{
  let result,info;
  if(dep.provider[a.path]){const r=structuredClone(dep.provider[a.path]);if(a.path.includes('/versions/'))r.result.resources={bindings:[]};return r;}
  if(a.path==='/zones'){result=[{id:zone,account:{id:account}}];info={page:1,total_count:1};}
  else if(a.path===prefix+'/workers/domains')result=[{service:'pino-team-os',hostname:'team.invalid'}];
  else if(a.path==='/zones/'+zone+'/workers/routes')result=[];
  else if(a.path===prefix+'/workers/scripts')result=['pino-core','pino-core-staging','pino-team-os','pino-team-os-staging','pino-access-evaluator'].map(id=>({id}));
  else if(a.path===prefix+'/workers/scripts/pino-core/deployments')result={deployments:[active]};
  else if(a.path===prefix+'/workers/scripts/pino-core-staging/deployments')result={deployments:[{id:stageDeployment,versions:[{version_id:stageVersion,percentage:100}],annotations:{'workers/message':'staging sha='+core+' run='+(state.stageDrift?511:stageRun)}}]};
  else if(a.path.endsWith('/subdomain'))result={enabled:false,previews_enabled:false};
  else if(a.path.endsWith('/versions/'+old))result={id:old,resources:{bindings:oldBindings}};
  else if(a.path.endsWith('/versions/'+candidate)){assert.equal(state.upload,1);result={id:candidate,resources:{bindings:state.secretMissing?nextBindings.filter(b=>b.type!=='secret_text'):nextBindings},annotations:{'workers/tag':marker.tag,'workers/message':marker.message}};}
  else if(a.path.endsWith('/versions/'+stageVersion))result={id:stageVersion,resources:{bindings:stageBindings},annotations:{'workers/message':'staging sha='+core+' run='+stageRun}};
  else if(a.path===prefix+'/d1/database'){result=[{uuid:target.candidateDb,name:'pino-core-cutover-20261127-pap1017'},{uuid:target.oldDb,name:'pino-core-prod'}];info={page:1,total_count:2};}
  else if(a.path===prefix+'/r2/buckets'){result={buckets:buckets.map(name=>({name}))};info={total_count:buckets.length};}
  else if(a.path.endsWith('/pino-media/domains/custom'))result={domains:[{domain:'assets.pinohouse.art',enabled:true,status:{ssl:'active',ownership:'active'}}]};
  else if(a.path.endsWith('/objects'))result=state.privateDrift?[{key:'x'}]:[];
  else if(a.path.endsWith('/domains/custom'))result={domains:[]};
  else if(a.path.endsWith('/domains/managed'))result={enabled:false};
  else if(a.path.endsWith('/query')){
   assert.equal(a.method,'POST');assert.deepEqual(a.body,{sql:GREENFIELD_POST_REHEARSAL_V2_READ_SQL});
   const row=results=>({success:true,results,meta:{changes:0,changed_db:false}}),counts={access_users:7,access_roles:7,access_role_assignments:7,access_staff_password_credentials:7,persons:6,centers:1,workforce_staff_members:6,workforce_staff_registration_requests:6,access_bootstrap_state:1};
   result=[row(migrationNames.map(name=>({name}))),row([{quick_check:'ok'}]),row([]),...GREENFIELD_CANDIDATE_BLANK_TABLES.map(n=>row([{n:counts[n]??0}])),row([{n:0}]),row([{approved_center:1,active_founder:1,retired_fixtures:6,active_grants:1,active_staff:0,open_sessions:0,external_identities:0}])];
  }else throw Error('unexpected '+a.path);
  return {success:true,result:structuredClone(result),...(info?{result_info:info}:{})};
 };
 const uploadDriver={prepare:async({prepared})=>{events.push('prepare');return {bundleSha256:prepared.bundleSha256,configSha256:prepared.configSha256,sourceMapSha256:h(sourceMapBytes)};},arm:async()=>events.push('upload-arm'),submit:async()=>{events.push('upload');state.upload++;return Buffer.from(JSON.stringify({type:'version-upload',version:1,worker_name:'pino-core',version_id:candidate,preview_url:null,preview_alias_url:null,wrangler_environment:'production',worker_name_overridden:false,timestamp:new Date(now()).toISOString()})+'\n');}};
 const promotionDriver={persist:async(a,sha)=>{events.push('promotion-arm');return {status:'DURABLE_PROMOTION_ATTEMPT_VERIFIED',attemptSha256:sha,issueNumber:7,commentId:99,bodySha256:d};},submit:async(a)=>{events.push('promotion');state.promotion++;active={id:candidateDeployment,...a.body};return {success:true,result:structuredClone(active)};}};
 return {source:{admission,configBytes,bundleBytes,sourceMapBytes,recheckAdmission:async()=>admission,dependencyApi:dep.api,migrationNames,stagingRunId:stageRun},request,uploadDriver,promotionDriver,record:async name=>events.push('record-'+name),nonce,now,events,state};
}
test('whole protected host sequence verifies real contracts and ends only held, never reopens',async()=>{const f=fixture(),r=await executeProtectedCutoverHost(f);assert.equal(r.status,'SERVING_HELD_AWAITING_SEPARATE_REOPEN_APPROVAL',r.reason);assert.equal(r.heldVersion,candidate);assert.equal(r.heldDeployment,candidateDeployment);assert.equal(r.reopenAuthorized,false);assert.deepEqual(f.events,['record-preflight','prepare','upload-arm','upload','record-upload','promotion-arm','promotion','record-promotion']);});
test('untrusted host env refuses before I/O; local call cannot execute protected job',()=>{assert.throws(()=>requireHostedCutoverEnv({GITHUB_ACTIONS:'false'}),/HOST_CONTEXT_REQUIRED/);});
test('stage and private data drift stop before any upload or promotion',async()=>{for(const key of ['privateDrift','stageDrift']){const f=fixture();f.state[key]=true;const r=await executeProtectedCutoverHost(f);assert.equal(r.status,'HOLD');assert.equal(f.state.upload,0);assert.equal(f.state.promotion,0);}});
test('missing candidate runtime secret name prevents promotion after non-serving upload',async()=>{const f=fixture();f.state.secretMissing=true;const r=await executeProtectedCutoverHost(f);assert.equal(r.reason,'CUTOVER_REQUIRED_RUNTIME_SECRET_MISSING');assert.equal(f.state.upload,1);assert.equal(f.state.promotion,0);});
test('lost upload or missing checkpoint cannot advance promotion',async()=>{for(const mutate of [f=>{f.uploadDriver.submit=async()=>{throw Error('lost');};},f=>{f.record=async name=>{if(name==='upload')throw Error('checkpoint lost');};}]){const f=fixture();mutate(f);const r=await executeProtectedCutoverHost(f);assert.equal(r.status,'HOLD');assert.equal(f.state.promotion,0);}});
