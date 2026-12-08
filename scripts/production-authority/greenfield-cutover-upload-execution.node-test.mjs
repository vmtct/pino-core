import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildGreenfieldReleaseManifest,reviewGreenfieldReleaseManifest} from './greenfield-final-release-manifest.mjs';
import {CLEAN_CUTOVER_CONFIRM} from './greenfield-release-request.mjs';
import {buildCandidateVersionMarker} from './greenfield-cutover-version-readback.mjs';
import {executeNonServingCandidateUpload,parseCandidateUploadReceipt} from './greenfield-cutover-upload-execution.mjs';
const h=b=>createHash('sha256').update(b).digest('hex'),d='d'.repeat(64),u=n=>n+'1111111-1111-4111-8111-111111111111';
const old=u(1),deployment=u(2),candidate=u(9),core='a'.repeat(40),runId=123;
const target={oldDb:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',candidateDb:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',media:'pino-media',memberMedia:'pino-member-media-cutover-pap1017',staffDocuments:'pino-staff-documents-cutover-pap1017'};
const flags={releaseAuthorized:false,deployable:false,providerEvidenceVerified:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false};
const configBytes=Buffer.from(JSON.stringify({main:'src/index.ts',keep_vars:true,env:{production:{name:'pino-core',workers_dev:false,preview_urls:false,vars:{APP_ENV:'production',MEMBER_MEDIA_BUCKET_IDENTITY:target.memberMedia,PINO_GREENFIELD_INGRESS_MODE:'HOLD'},d1_databases:[{binding:'DB',database_id:target.candidateDb}],r2_buckets:[{binding:'MEDIA',bucket_name:target.media},{binding:'MEMBER_MEDIA',bucket_name:target.memberMedia},{binding:'STAFF_DOCUMENTS',bucket_name:target.staffDocuments}],secrets:{required:['STAFF_PASSWORD_PEPPER']}}}}));
const bundleBytes=Buffer.from('export default {fetch(){return new Response("fixture")}}');
const sourceMapBytes=Buffer.from('{}');
const startedAt=Date.parse('2026-12-07T11:00:00Z');
const output=change=>Buffer.from(JSON.stringify({type:'version-upload',version:1,worker_name:'pino-core',worker_tag:u(0),version_id:candidate,preview_url:null,preview_alias_url:null,wrangler_environment:'production',worker_name_overridden:false,timestamp:new Date(startedAt).toISOString(),...change})+'\n');
function fixture(){
 const fields={CONFIRM:CLEAN_CUTOVER_CONFIRM,CANDIDATE_REHEARSAL_ISSUE_NUMBER:'25',CANDIDATE_REHEARSAL_RUN_ID:'28',CANDIDATE_REHEARSAL_ARTIFACT_ID:'29',CANDIDATE_REHEARSAL_ARCHIVE_SHA256:'d'.repeat(64),CANDIDATE_REHEARSAL_PLAN_SHA256:'d'.repeat(64),TARGET_SNAPSHOT_RUN_ID:'30',TARGET_SNAPSHOT_ARTIFACT_ID:'31',TARGET_SNAPSHOT_ARCHIVE_SHA256:'d'.repeat(64),CANDIDATE_DB:target.candidateDb,OLD_DB:target.oldDb,MEDIA:target.media,MEMBER_MEDIA:target.memberMedia,STAFF_DOCUMENTS:target.staffDocuments,RETAIN_ALL_R2:'YES',LEGACY_IDENTITY_TRANSFER:'NO',CORE_SHA:core,TEAM_SHA:'b'.repeat(40),EVALUATOR_SHA:'c'.repeat(40),PREDECESSOR_VERSION:old,PREDECESSOR_DEPLOYMENT:deployment,SOURCE_RUN_ID:'100',SOURCE_ARTIFACT_ID:'101',REVIEW_RUN_ID:'102',REVIEW_ARTIFACT_ID:'103',TEAM_CI_RUN_ID:'201',TEAM_BUILD_RUN_ID:'202',TEAM_STAGING_CD_RUN_ID:'203',EVALUATOR_AUTHORITY_RUN_ID:'204',EVALUATOR_AUTHORITY_ISSUE_NUMBER:'205',EVALUATOR_CI_RUN_ID:'206',TEAM_PREDECESSOR_VERSION:u(3),TEAM_PREDECESSOR_DEPLOYMENT:u(4),TEAM_STAGING_VERSION:u(5),TEAM_STAGING_DEPLOYMENT:u(6),EVALUATOR_VERSION:u(7),EVALUATOR_DEPLOYMENT:u(8),RELEASE_MANIFEST_SHA256:d};
 const context={kind:'PINO_GREENFIELD_REQUEST_CONTEXT_REVIEW_V1',status:'REQUEST_CONTEXT_REVIEW_ONLY',fields,issueNumber:7,runId:String(runId),authorizationBodySha256:d,...flags};
 const artifacts={kind:'PINO_GREENFIELD_RELEASE_ARTIFACT_REVIEW_V1',status:'REVIEW_CONSUMER_ARTIFACT_ONLY',sourceSha:core,apiProvenanceAttested:false,sourceEvidence:{runId:100,artifactId:101,attempt:1,archiveDigest:'sha256:'+d,sourceEvidenceHash:d,bundleEvidenceHash:d,schemaDigest:d,migrationCount:219,configDigest:h(configBytes),bundleDigest:h(bundleBytes)},reviewRunId:102,reviewArtifactId:103,reviewAttempt:1,reviewArchiveDigest:'sha256:'+d,reviewReceiptHash:d,...flags};
 fields.RELEASE_MANIFEST_SHA256=h(JSON.stringify(buildGreenfieldReleaseManifest({context,artifacts})));
 const manifest=reviewGreenfieldReleaseManifest({context,artifacts});
 const payload={kind:'PINO_GREENFIELD_PROTECTED_ADMISSION_REVIEW_V1',status:'REVIEW_PROTECTED_CONTEXT_AND_ARTIFACTS_ONLY',request:context,artifacts,manifest,targetSnapshot:{status:'REVIEW_POST_REHEARSAL_V2_SNAPSHOT_ONLY',sourceSha:core,candidateDbId:target.candidateDb,runId:30,artifactId:31,archiveSha256:d,providerMutationAuthorized:false,...flags},candidateRehearsal:{kind:'PINO_GREENFIELD_CANDIDATE_RELEASE_EVIDENCE_V1',status:'REVIEW_EXACT_CANDIDATE_REHEARSAL_ONLY',fixtureGeneration:'retained-v2',coreSha:core,teamSha:fields.TEAM_SHA,evaluatorSha:fields.EVALUATOR_SHA,snapshotRunId:30,snapshotArtifactId:31,runId:28,artifactId:29,issueNumber:25,planSha256:d,archiveDigest:'sha256:'+d,...flags},...flags};
 const admission={...payload,evidenceHash:h(JSON.stringify(payload))};
 const marker=buildCandidateVersionMarker({manifest:manifest.manifest,manifestSha256:manifest.manifestSha256,runId});
 const db=id=>({type:'d1',name:'DB',id});
 const r2=(name,bucket_name)=>({type:'r2_bucket',name,bucket_name});
 let armed=false,submitted=0;
 const events=[];
 const driver={prepare:async ({prepared})=>{events.push('prepare');return {bundleSha256:prepared.bundleSha256,configSha256:prepared.configSha256,sourceMapSha256:h(sourceMapBytes)};},arm:async a=>{events.push('arm');assert.ok(a.manifestSha256);if(armed)throw Error('CUTOVER_UPLOAD_ALREADY_ARMED');armed=true;},submit:async()=>{events.push('submit');assert.ok(armed);submitted++;return output();}};
 const request=async input=>{
  assert.equal(input.method,'GET');
  const p=input.path.replace('/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c','');
  let result;
  if(p==='/workers/scripts')result=[{id:'pino-core'}];
  else if(p.endsWith('/deployments'))result={deployments:[{id:deployment,versions:[{version_id:old,percentage:100}]}]};
  else if(p.endsWith('/subdomain'))result={enabled:false,previews_enabled:false};
  else if(p.endsWith('/versions/'+old))result={id:old,resources:{bindings:[db(target.oldDb),r2('MEDIA',target.media),r2('STAFF_DOCUMENTS','pino-staff-documents-prod')]}};
  else if(p.endsWith('/versions/'+candidate)){assert.equal(submitted,1);result={id:candidate,annotations:{'workers/tag':marker.tag,'workers/message':marker.message},resources:{bindings:[db(target.candidateDb),r2('MEDIA',target.media),r2('MEMBER_MEDIA',target.memberMedia),r2('STAFF_DOCUMENTS',target.staffDocuments),{type:'plain_text',name:'APP_ENV',text:'production'},{type:'plain_text',name:'MEMBER_MEDIA_BUCKET_IDENTITY',text:target.memberMedia},{type:'plain_text',name:'PINO_GREENFIELD_INGRESS_MODE',text:'HOLD'}]}};}
  else throw Error('unexpected path '+p);
  return {success:true,result};
 };
 return {admission,configBytes,bundleBytes,sourceMapBytes,request,recheckAdmission:async()=>admission,driver,now:()=>startedAt,events,submitted:()=>submitted};
}
test('real canonical manifest binds upload and independent non-serving readback; no promotion authority',async()=>{
 const f=fixture(),r=await executeNonServingCandidateUpload(f);
 assert.equal(r.status,'NON_SERVING_UPLOAD_VERIFIED',r.reason);assert.equal(r.knownVersion,candidate);assert.equal(r.readback.candidateTraffic,0);assert.equal(r.releaseAuthorized,false);
 assert.deepEqual(f.events,['prepare','arm','submit']);assert.equal(f.submitted(),1);
});
test('old snapshot, mutated manifest and admission drift fail before upload',async()=>{
 for(const mutate of [f=>{f.admission.targetSnapshot.status='REVIEW_POST_BOOTSTRAP_SNAPSHOT_ONLY';},f=>{f.admission.manifest.manifest.cutover.reopenRequiresSeparateAuthority=false;const {evidenceHash,...p}=f.admission;f.admission.evidenceHash=h(JSON.stringify(p));},f=>{f.recheckAdmission=async()=>({...f.admission,status:'HOLD'});}]){const f=fixture();mutate(f);const r=await executeNonServingCandidateUpload(f);assert.equal(r.status,'HOLD');assert.equal(r.uploadAttempted,false);assert.equal(f.submitted(),0);}
});
test('late in-place admission mutation cannot change the original proof',async()=>{const f=fixture(),prepare=f.driver.prepare;f.driver.prepare=async input=>{const result=await prepare(input);f.admission.targetSnapshot.sourceSha='c'.repeat(40);return result;};const r=await executeNonServingCandidateUpload(f);assert.equal(r.status,'HOLD');assert.equal(r.reason,'CUTOVER_LATE_PROTECTED_ADMISSION_DRIFT');assert.equal(f.submitted(),0);});
test('a valid snapshot alone cannot substitute for candidate QA evidence',async()=>{for(const change of [a=>delete a.candidateRehearsal,a=>{a.candidateRehearsal.status='HOLD';},a=>{a.candidateRehearsal.snapshotRunId=99;}]){const f=fixture();change(f.admission);const {evidenceHash,...p}=f.admission;f.admission.evidenceHash=h(JSON.stringify(p));const r=await executeNonServingCandidateUpload(f);assert.equal(r.status,'HOLD');assert.equal(r.reason,'CUTOVER_CANDIDATE_QA_EVIDENCE_HOLD');assert.equal(f.submitted(),0);}});
test('approved receipt identity cannot be replaced even by resealing admission',async()=>{for(const change of [a=>{a.candidateRehearsal.archiveDigest='sha256:'+'e'.repeat(64);},a=>{a.targetSnapshot.archiveSha256='e'.repeat(64);},a=>{a.candidateRehearsal.issueNumber=999;}]){const f=fixture();change(f.admission);const {evidenceHash,...p}=f.admission;f.admission.evidenceHash=h(JSON.stringify(p));const r=await executeNonServingCandidateUpload(f);assert.equal(r.status,'HOLD');assert.equal(r.reason,'CUTOVER_APPROVED_CANDIDATE_ACCEPTANCE_DRIFT');assert.equal(f.submitted(),0);}});
test('changed dry-run bytes fail before arming',async()=>{const f=fixture();f.driver.prepare=async()=>({bundleSha256:d,configSha256:d});const r=await executeNonServingCandidateUpload(f);assert.equal(r.status,'HOLD');assert.equal(r.uploadAttempted,false);assert.equal(f.submitted(),0);});
test('uncertain upload never retries an armed attempt',async()=>{
 const f=fixture();let calls=0;f.driver.submit=async()=>{calls++;throw Error('network');};
 const first=await executeNonServingCandidateUpload(f);assert.equal(first.status,'HOLD');assert.equal(first.uploadAttempted,true);assert.equal(first.outcomeUncertain,true);
 const second=await executeNonServingCandidateUpload(f);assert.equal(second.status,'HOLD');assert.equal(second.reason,'CUTOVER_UPLOAD_ALREADY_ARMED');assert.equal(second.outcomeUncertain,true);assert.equal(calls,1);
});
test('provider readback failure after upload is HOLD with known version, no blind retry',async()=>{
 const f=fixture(),read=f.request;f.request=async a=>a.path.endsWith(candidate)?{success:false}:read(a);
 const r=await executeNonServingCandidateUpload(f);assert.equal(r.status,'HOLD');assert.equal(r.knownVersion,candidate);assert.equal(r.outcomeUncertain,true);assert.equal(f.submitted(),1);assert.equal(r.rollbackAuthorized,false);
});
test('strict Wrangler output requires exact production worker, one record, bounded timestamp and no preview',()=>{
 const parse=b=>parseCandidateUploadReceipt(b,{predecessorVersion:old,startedAt,completedAt:startedAt});
 assert.equal(parse(output()).versionId,candidate);
 const session=Buffer.from(JSON.stringify({type:'wrangler-session',version:1,wrangler_version:'4.124.0',
  command_line_args:['versions','upload','bundle/index.js'],timestamp:new Date(startedAt).toISOString()})+'\n');
 const realShape=Buffer.concat([session,output()]);
 assert.equal(parse(realShape).receiptSha256,h(realShape));
 for(const bytes of [Buffer.concat([output(),session]),Buffer.concat([session,session,output()]),
  Buffer.concat([session,output(),output()]),Buffer.concat([Buffer.from('{"type":"wrangler-session"}\n'),output()])])
  assert.throws(()=>parse(bytes),/^Error: CUTOVER_/);
 for(const bytes of [output({version_id:old}),output({worker_name:'pino-core-staging'}),output({preview_url:'https://fixture.invalid'}),output({worker_name_overridden:true}),output({timestamp:'2026-12-06T00:00:00Z'}),Buffer.concat([output(),output()]),Buffer.from('not-json')])assert.throws(()=>parse(bytes),/^Error: CUTOVER_/);
});


test('locked driver executes fixed argv, credential-free dry-run and exclusive armed record in disposable fake CLI',async()=>{
 const {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,readdirSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const {makeProtectedWranglerUploadDriver}=await import('./greenfield-cutover-wrangler-driver.mjs');
 const root=mkdtempSync(join(tmpdir(),'pap1017-upload-driver-fixture-')),cwd=process.cwd();
 const ws=join(root,'workspace'),temp=join(root,'runner'),pkg=join(ws,'node_modules','wrangler');
 mkdirSync(join(pkg,'bin'),{recursive:true});mkdirSync(temp);
 writeFileSync(join(pkg,'package.json'),JSON.stringify({name:'wrangler',version:'4.124.0'}));
 // A fake local command: no network imports or external provider operations.
 const fakeCli=[
  "const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');",
  "const args=process.argv.slice(2);assert.deepEqual(args.slice(0,9),['versions','upload','bundle/index.js','--config','binding-config.json','--env','production','--no-bundle','--strict']);",
  "assert.equal(process.env.GH_TOKEN,undefined);assert.equal(process.env.UNRELATED_SECRET,undefined);",
  "if(args.includes('--dry-run')){assert.equal(process.env.CLOUDFLARE_API_TOKEN,undefined);assert.equal(process.env.WRANGLER_OUTPUT_FILE_PATH,undefined);fs.mkdirSync('dryrun');fs.copyFileSync('bundle/index.js','dryrun/index.js');}",
  "else {assert.equal(process.env.CLOUDFLARE_API_TOKEN,'SYNTHETIC_LOCAL_FAKE_ONLY');assert.ok(fs.existsSync(path.join('..','greenfield-cutover-upload-attempt-123.json')));assert.equal(args.length,13);fs.writeFileSync(process.env.WRANGLER_OUTPUT_FILE_PATH,JSON.stringify({type:'version-upload',version:1,worker_name:'pino-core',version_id:'"+candidate+"',preview_url:null,preview_alias_url:null,wrangler_environment:'production',worker_name_overridden:false,timestamp:new Date().toISOString()})+'\\n',{flag:'wx'});}"
 ].join('\n');
 writeFileSync(join(pkg,'bin','wrangler.js'),fakeCli);
 const f=fixture();
 const env={...process.env,GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'vmtct/pino-core',GITHUB_REPOSITORY_ID:'1332939115',GITHUB_ACTOR:'vmtct',GITHUB_ACTOR_ID:'56582243',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'issues',GITHUB_WORKFLOW_REF:'vmtct/pino-core/.github/workflows/core-greenfield-production-release.yml@refs/heads/main',GITHUB_JOB:'protected-cutover',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:core,GITHUB_WORKFLOW_SHA:core,GITHUB_RUN_ID:String(runId),RUNNER_TEMP:temp,GITHUB_WORKSPACE:ws,CLOUDFLARE_API_TOKEN:'SYNTHETIC_LOCAL_FAKE_ONLY',GH_TOKEN:'SYNTHETIC_GH',UNRELATED_SECRET:'SYNTHETIC_OTHER'};
 try{
  process.chdir(ws);
  const driver=makeProtectedWranglerUploadDriver({env,admission:f.admission});
  // The original fixture provider demands a counted submission; route its
  // independent candidate readback through a proxy that records only this fake.
  const original=f.driver.submit;
  const arm=driver.arm;driver.arm=async a=>{await arm(a);await f.driver.arm(a);};
  const submit=driver.submit;
  driver.submit=async p=>{const result=await submit(p);await original(p);return result;};
  const result=await executeNonServingCandidateUpload({...f,driver,now:Date.now});
  assert.equal(result.status,'NON_SERVING_UPLOAD_VERIFIED',result.reason);
  assert.equal(result.knownVersion,candidate);
  const attempt=JSON.parse(readFileSync(join(temp,'greenfield-cutover-upload-attempt-123.json'),'utf8'));
  assert.equal(attempt.sourceMapSha256,h(sourceMapBytes));
  assert.equal(attempt.manifestSha256,f.admission.manifest.manifestSha256);
  assert.equal(JSON.stringify(attempt).includes(env.CLOUDFLARE_API_TOKEN),false);
  assert.throws(()=>makeProtectedWranglerUploadDriver({env,admission:f.admission}),/UPLOAD_ALREADY_ARMED/);
  assert.equal(readdirSync(temp).filter(n=>n.startsWith('greenfield-cutover-upload-')&&n.endsWith('.json')).length,1);
 }finally{process.chdir(cwd);rmSync(root,{recursive:true,force:true});}
});
