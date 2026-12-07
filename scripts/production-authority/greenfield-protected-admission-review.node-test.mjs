import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {buildGreenfieldBootstrapCenterPlan,readHostedCutoverSource,readHostedReopenSource,collectProtectedAdmissionReview as review} from './greenfield-protected-admission-review.mjs';
import {GREENFIELD_BOOTSTRAP_CONFIRM,GREENFIELD_BOOTSTRAP_TITLE,GREENFIELD_RELEASE_TITLE as title,GREENFIELD_RELEASE_WORKFLOW as workflow,reviewGreenfieldBootstrapRequestContext} from './greenfield-release-request.mjs';
import {buildGreenfieldBootstrapPlan,reviewGreenfieldBootstrapPlan} from './greenfield-bootstrap-plan.mjs';
import {buildBootstrapRecoveryEvidence,executeProtectedBootstrap} from './greenfield-protected-bootstrap.mjs';
const core='a'.repeat(40),repo='vmtct/pino-core',repoId=1332939115;

test('protected cutover source loader refuses wrong job and local execution before reading event or credentials',()=>{
 for(const env of [{},{GITHUB_JOB:'candidate-bootstrap',GITHUB_ACTOR_ID:'56582243'},{GITHUB_JOB:'protected-cutover',GITHUB_ACTOR_ID:'56582243',GITHUB_REPOSITORY_ID:String(repoId),GITHUB_WORKFLOW_SHA:core,GITHUB_SHA:core,GITHUB_WORKSPACE:process.cwd()}])assert.throws(()=>readHostedCutoverSource(env),/PROTECTED_(?:CUTOVER_JOB|CONTEXT)_REQUIRED/);
});
test('protected reopen loader refuses local execution and original cutover job before I/O',()=>{
 for(const env of [{},{GITHUB_JOB:'protected-cutover',GITHUB_ACTOR_ID:'56582243'},{GITHUB_JOB:'protected-reopen',GITHUB_ACTOR_ID:'56582243',GITHUB_REPOSITORY_ID:String(repoId),GITHUB_WORKFLOW_SHA:core,GITHUB_SHA:core,GITHUB_WORKSPACE:process.cwd()}])assert.throws(()=>readHostedReopenSource(env),/PROTECTED_(?:REOPEN_JOB|CONTEXT)_REQUIRED/);
});
const fields={CONFIRM:'RELEASE_FULL_GREENFIELD_OPTION_A',CANDIDATE_DB:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',OLD_DB:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',MEDIA:'pino-media',MEMBER_MEDIA:'pino-member-media-cutover-pap1017',STAFF_DOCUMENTS:'pino-staff-documents-cutover-pap1017',RETAIN_ALL_R2:'YES',LEGACY_IDENTITY_TRANSFER:'NO',CORE_SHA:core,TEAM_SHA:'b'.repeat(40),EVALUATOR_SHA:'c'.repeat(40),PREDECESSOR_VERSION:'11111111-1111-1111-1111-111111111111',PREDECESSOR_DEPLOYMENT:'22222222-2222-2222-2222-222222222222',SOURCE_RUN_ID:'100',SOURCE_ARTIFACT_ID:'101',REVIEW_RUN_ID:'102',REVIEW_ARTIFACT_ID:'103',TEAM_CI_RUN_ID:'201',TEAM_BUILD_RUN_ID:'202',TEAM_STAGING_CD_RUN_ID:'203',EVALUATOR_AUTHORITY_RUN_ID:'204',EVALUATOR_AUTHORITY_ISSUE_NUMBER:'205',EVALUATOR_CI_RUN_ID:'206',TEAM_PREDECESSOR_VERSION:'31111111-1111-4111-8111-111111111111',TEAM_PREDECESSOR_DEPLOYMENT:'41111111-1111-4111-8111-111111111111',TEAM_STAGING_VERSION:'51111111-1111-4111-8111-111111111111',TEAM_STAGING_DEPLOYMENT:'61111111-1111-4111-8111-111111111111',EVALUATOR_VERSION:'71111111-1111-4111-8111-111111111111',EVALUATOR_DEPLOYMENT:'81111111-1111-4111-8111-111111111111',RELEASE_MANIFEST_SHA256:'d'.repeat(64)};
const bootstrapFields={
 ...Object.fromEntries(['CANDIDATE_DB','OLD_DB','MEDIA','MEMBER_MEDIA','STAFF_DOCUMENTS','RETAIN_ALL_R2','LEGACY_IDENTITY_TRANSFER','CORE_SHA','PREDECESSOR_VERSION','PREDECESSOR_DEPLOYMENT','SOURCE_RUN_ID','SOURCE_ARTIFACT_ID','REVIEW_RUN_ID','REVIEW_ARTIFACT_ID'].map(k=>[k,fields[k]])),
 CONFIRM:GREENFIELD_BOOTSTRAP_CONFIRM,OPERATIONAL_EXCLUSIVITY_ASSURANCE:'FOUNDER',
 WINDOW_ID:'91111111-1111-4111-8111-111111111111',BOOTSTRAP_PLAN_SHA256:'e'.repeat(64),RECOVERY_EVIDENCE_SHA256:'f'.repeat(64),RECOVERY_POINT_TIMESTAMP:'2026-12-06T04:00:00.000Z',
};
function fixture(requestTitle=title,requestFields=fields){
 const repository={id:repoId,full_name:repo},issue={id:11,number:12,title:requestTitle,state:'open',user:{login:'vmtct',id:56582243},body:Object.entries(requestFields).map(([k,v])=>k+': '+v).join('\n')};
 const env={GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:repo,GITHUB_ACTOR:'vmtct',GITHUB_EVENT_NAME:'issues',GITHUB_REF:'refs/heads/main',GITHUB_WORKFLOW_REF:repo+'/'+workflow+'@refs/heads/main',GITHUB_WORKFLOW_SHA:core,GITHUB_SHA:core,GITHUB_RUN_ID:'500',GITHUB_RUN_ATTEMPT:'1'};
 const run={id:500,workflow_id:10,path:workflow,head_sha:core,head_branch:'main',event:'issues',repository:{...repository},head_repository:{...repository},actor:{login:'vmtct'},run_attempt:1,status:'in_progress'};
 const data={'':repository,'issues/12':issue,'git/ref/heads/main':{object:{sha:core}},'actions/workflows/core-greenfield-production-release.yml':{path:workflow,state:'active',id:10},'actions/runs/500':run};
 const f={event:{action:'opened',sender:{login:'vmtct',id:56582243},repository:{...repository},issue:structuredClone(issue)},env,data,run,calls:[],archives:[],git:args=>Buffer.from(args[0]==='rev-parse'?core+'\n':'')};
 f.api=p=>{f.calls.push(p);return data[p];};f.fetchArchive=id=>{f.archives.push(id);return Buffer.from('invalid archive');};
 return f;
}
const noAuthority=r=>{for(const k of ['providerEvidenceVerified','releaseAuthorized','deployable','rollbackAuthorized','reopenAuthorized','deleteAuthorized'])assert.equal(r[k],false,k);};
test('PAP-1017 local caller denied before API read or archive access',()=>{const f=fixture();delete f.env.GITHUB_ACTIONS;const r=review(f);assert.equal(r.reason,'PROTECTED_CONTEXT_REQUIRED');assert.deepEqual(f.calls,[]);assert.deepEqual(f.archives,[]);noAuthority(r);});
for(const [name,mutate] of [['edited issue',f=>{f.data['issues/12'].body=f.data['issues/12'].body.replace(fields.TEAM_SHA,'e'.repeat(40));}],['wrong repo',f=>{f.data[''].id=0;}],['stale main',f=>{f.data['git/ref/heads/main'].object.sha='e'.repeat(40);}],['wrong actual workflow',f=>{f.run.workflow_id=999;}],['wrong run actor',f=>{f.run.actor.login='other';}],['prior run',f=>{f.run.status='completed';}],['actual retry',f=>{f.run.run_attempt=2;}],['wrong event',f=>{f.run.event='workflow_dispatch';}]]){
 test('PAP-1017 protected caller HOLD: '+name,()=>{const f=fixture();mutate(f);const r=review(f);assert.equal(r.status,'HOLD');assert.deepEqual(f.archives,[]);noAuthority(r);});
}
test('PAP-1017 exact protected context still cannot skip hosted archive admission',()=>{const f=fixture(),r=review(f);assert.equal(r.reason,'HOSTED_ARTIFACT_ADMISSION_HOLD');assert.deepEqual(f.archives,[101]);noAuthority(r);});
test('PAP-1017 exact bootstrap context requires the same independently read hosted archives',()=>{
 const f=fixture(GREENFIELD_BOOTSTRAP_TITLE,bootstrapFields),r=review(f);
 assert.equal(r.status,'HOLD');assert.equal(r.reason,'HOSTED_ARTIFACT_ADMISSION_HOLD');assert.deepEqual(f.archives,[101]);noAuthority(r);
});
test('PAP-1017 bootstrap title and exact live issue cannot be substituted for release or an edited issue',()=>{
 const wrongBody=fixture(GREENFIELD_BOOTSTRAP_TITLE,fields);
 const changedTitle=fixture(GREENFIELD_BOOTSTRAP_TITLE,bootstrapFields);
 changedTitle.data['issues/12'].title=title;
 for(const f of [wrongBody,changedTitle]){
  const r=review(f);assert.equal(r.status,'HOLD');assert.equal(r.reason,'REQUEST_CONTEXT_HOLD');assert.deepEqual(f.archives,[]);noAuthority(r);
 }
});
function bootstrapPlanFixture(){
 const {BOOTSTRAP_PLAN_SHA256: _oldDigest,...pins}=bootstrapFields;
 const hash='d'.repeat(64);
 const artifacts={
  kind:'PINO_GREENFIELD_RELEASE_ARTIFACT_REVIEW_V1',status:'REVIEW_CONSUMER_ARTIFACT_ONLY',sourceSha:core,apiProvenanceAttested:false,
  sourceEvidence:{runId:100,artifactId:101,attempt:1,archiveDigest:'sha256:'+hash,sourceEvidenceHash:hash,bundleEvidenceHash:hash,schemaDigest:hash,migrationCount:216,configDigest:hash,bundleDigest:hash},
  reviewRunId:102,reviewArtifactId:103,reviewAttempt:1,reviewArchiveDigest:'sha256:'+hash,reviewReceiptHash:hash,
  providerEvidenceVerified:false,releaseAuthorized:false,deployable:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false,
 };
 const {planSha256}=buildGreenfieldBootstrapPlan({fields:pins,artifacts});
 const f=fixture(GREENFIELD_BOOTSTRAP_TITLE,{...pins,BOOTSTRAP_PLAN_SHA256:planSha256});
 const context=reviewGreenfieldBootstrapRequestContext({event:f.event,issue:f.data['issues/12'],repository:f.data[''],env:f.env,checkoutSha:core,currentMain:core,clean:true});
 return {pins,artifacts,context,planSha256};
}

test('PAP-1017 protected bootstrap executes one candidate session only after live request, target and recovery checks',async()=>{
 const {pins,artifacts,context}=bootstrapPlanFixture();
 const bookmark='00000085-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683';
 const provisional=buildGreenfieldBootstrapPlan({fields:pins,artifacts});
 pins.RECOVERY_EVIDENCE_SHA256=buildBootstrapRecoveryEvidence(provisional.plan,bookmark).sha256;
 const {planSha256}=buildGreenfieldBootstrapPlan({fields:pins,artifacts});
 context.fields={...pins,BOOTSTRAP_PLAN_SHA256:planSha256};
 const bootstrapPlan=reviewGreenfieldBootstrapPlan({context,artifacts});
 const evidence={kind:'PINO_GREENFIELD_PROTECTED_ADMISSION_REVIEW_V1',status:'REVIEW_PROTECTED_BOOTSTRAP_CONTEXT_AND_ARTIFACTS_ONLY',request:context,artifacts,bootstrapPlan,
  bootstrapAuthorized:false,providerEvidenceVerified:false,releaseAuthorized:false,deployable:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false};
 const admission={...evidence,evidenceHash:createHash('sha256').update(JSON.stringify(evidence)).digest('hex')};
 const {plan}=bootstrapPlan;
 const migrations=['0001_fixture.sql'];
 let executions=0,opens=0,reads=0,invalidRecovery=false,exposed=false,latePreview=false;
 const newVersion='00000000-0000-0000-0000-000000000099';
 const versionReads=new Map();
 let previewReads=0;
 const request=async ({method,path,query})=>{
  assert.equal(method,'GET');
  reads++;
  let result;
  if(path.endsWith('/time_travel/bookmark')) {
   assert.equal(query.timestamp,plan.recoveryPointTimestamp);
   result={bookmark:invalidRecovery?'00-00':bookmark};
  } else if(path.endsWith('/workers/scripts')) result=[{id:'pino-core'},{id:'preview-worker'}];
  else if(path.endsWith('/deployments')) result={deployments:[{id:plan.predecessor.deployment,versions:[{version_id:plan.predecessor.version,percentage:100}]}]};
  else if(path.endsWith('/subdomain')) result={enabled:false,previews_enabled:path.includes('/preview-worker/')};
  else if(path.endsWith('/versions')) {
   previewReads++;
   result={items:[{id:plan.windowId,metadata:{hasPreview:true}}]};
   if(latePreview&&opens>1)result.items.push({id:newVersion,metadata:{hasPreview:true}});
  }
  else if(path.includes('/versions/')) {
   versionReads.set(path,(versionReads.get(path)??0)+1);
   const id=path.split('/').at(-1);
   const bindings=[{type:'d1',id:(exposed&&id===plan.windowId)||id===newVersion?plan.target.candidateDb:plan.target.oldDb},{type:'r2_bucket',bucket_name:plan.target.media}];
   result={id,resources:{bindings}};
  } else assert.fail('Unexpected provider request');
  return {success:true,result};
 };
 const args={admission,config:{},migrations,request,recheckRequest:()=>{},open:async()=>{opens++;},
  observeTarget:async()=>({status:'PROVIDER_SNAPSHOT_ONLY',stagingServing:{sourceMatches:true},
   baselineServing:{deploymentId:plan.predecessor.deployment,versionId:plan.predecessor.version},ledger:migrations}),
  executeCenter:async (_config,_migrations,centerPlan,open,observe)=>{
   executions++;
   assert.equal(centerPlan.candidateDb,plan.target.candidateDb);
   await open();
   assert.equal((await observe()).candidateServingBindings,0);
   return {status:'EXACT_CENTER_COMMIT_OBSERVED',sessionClosed:true};
  },now:()=>Date.parse('2026-12-06T04:15:00.000Z')};
 const result=await executeProtectedBootstrap(args);
 assert.equal(result.status,'CANDIDATE_CENTER_BOOTSTRAP_VERIFIED');
 assert.equal(result.releaseAuthorized,false);
 assert.equal(result.reopenAuthorized,false);
 assert.equal(executions,1);
 assert.equal(opens,1);
 assert.deepEqual([...versionReads.values()],[1,1,1]);
 assert.equal(previewReads,4);
 const before=reads;
 await assert.rejects(executeProtectedBootstrap({...args,recheckRequest:()=>{throw Error('REQUEST_DRIFT');}}),/REQUEST_DRIFT/);
 assert.equal(reads,before);
 invalidRecovery=true;
 await assert.rejects(executeProtectedBootstrap(args),/BOOTSTRAP_RECOVERY_EVIDENCE_DRIFT/);
 invalidRecovery=false;
 exposed=true;
 await assert.rejects(executeProtectedBootstrap(args),/BOOTSTRAP_CANDIDATE_EXPOSED/);
 assert.equal(opens,1);
 assert.equal(executions,1);
 exposed=false;
 latePreview=true;
 await assert.rejects(executeProtectedBootstrap(args),/BOOTSTRAP_CANDIDATE_EXPOSED/);
 assert.equal(opens,2);
 assert.equal(executions,2);
 assert.equal([...versionReads.entries()].find(([path])=>path.endsWith(newVersion))?.[1],1);
});
test('PAP-1017 recomputes the exact bootstrap plan independently of issue ordering',()=>{
 const f=bootstrapPlanFixture();
 const unordered=Object.fromEntries(Object.entries(f.pins).reverse());
 assert.equal(buildGreenfieldBootstrapPlan({fields:unordered,artifacts:f.artifacts}).planSha256,f.planSha256);
 const report=reviewGreenfieldBootstrapPlan(f);
 assert.equal(report.status,'REVIEW_IMMUTABLE_BOOTSTRAP_PLAN_ONLY',report.reason);
 assert.equal(report.plan.windowId,f.pins.WINDOW_ID);
 assert.equal(report.plan.recoveryEvidenceSha256,f.pins.RECOVERY_EVIDENCE_SHA256);
 assert.equal(report.plan.artifacts.producer.artifactId,101);
 assert.equal(report.bootstrapAuthorized,false);noAuthority(report);
});
test('PAP-1017 bootstrap plan holds on changed archive bytes, recovery digest or review context',()=>{
 for(const [mutate,reason] of [
  [f=>{f.artifacts.sourceEvidence.bundleDigest='1'.repeat(64);},'BOOTSTRAP_PLAN_DIGEST_DRIFT'],
  [f=>{f.context.fields.RECOVERY_EVIDENCE_SHA256='1'.repeat(64);},'BOOTSTRAP_PLAN_DIGEST_DRIFT'],
  [f=>{f.artifacts.reviewArtifactId=104;},'ARTIFACT_ID_DRIFT'],
  [f=>{f.context.kind='PINO_GREENFIELD_REQUEST_CONTEXT_REVIEW_V1';},'BOOTSTRAP_REQUEST_CONTEXT_INVALID'],
  [f=>{f.context.fields.WINDOW_ID=f.context.fields.PREDECESSOR_VERSION;},'BOOTSTRAP_WINDOW_ID_ALIAS'],
 ]){
  const f=bootstrapPlanFixture();mutate(f);
  const report=reviewGreenfieldBootstrapPlan(f);
  assert.equal(report.status,'HOLD');assert.equal(report.reason,reason);
  assert.equal(report.bootstrapAuthorized,false);noAuthority(report);
 }
});
test('PAP-1017 projects the exact hosted review and original isolation receipt into the native Center plan',()=>{
 const {context,artifacts}=bootstrapPlanFixture();
 const bootstrapPlan=reviewGreenfieldBootstrapPlan({context,artifacts});
 const seal=evidence=>({...evidence,evidenceHash:createHash('sha256').update(JSON.stringify(evidence)).digest('hex')});
 const evidence={kind:'PINO_GREENFIELD_PROTECTED_ADMISSION_REVIEW_V1',status:'REVIEW_PROTECTED_BOOTSTRAP_CONTEXT_AND_ARTIFACTS_ONLY',request:context,artifacts,bootstrapPlan,
  bootstrapAuthorized:false,providerEvidenceVerified:false,releaseAuthorized:false,deployable:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false};
 const admission=seal(evidence);
 const isolation={planSha256:bootstrapPlan.planSha256,windowId:bootstrapPlan.plan.windowId,recoveryEvidenceSha256:bootstrapPlan.plan.recoveryEvidenceSha256,receiptSha256:'8'.repeat(64)};
 const plan=buildGreenfieldBootstrapCenterPlan({admission,isolation});
 assert.deepEqual(plan,{
  mode:'GREENFIELD_CLEAN_CUTOVER',sourceSha:core,manifestHash:bootstrapPlan.planSha256,authorizationHash:context.authorizationBodySha256,
  issueNumber:context.issueNumber,runId:context.runId,runAttempt:1,
  candidateDb:context.fields.CANDIDATE_DB,oldDb:context.fields.OLD_DB,
  oldVersion:context.fields.PREDECESSOR_VERSION,oldDeployment:context.fields.PREDECESSOR_DEPLOYMENT,
  windowId:context.fields.WINDOW_ID,isolationReceiptHash:isolation.receiptSha256,
 });
 assert.throws(()=>buildGreenfieldBootstrapCenterPlan({admission:{...admission,evidenceHash:'1'.repeat(64)},isolation}),/BOOTSTRAP_ADMISSION_EVIDENCE_INVALID/);
 assert.throws(()=>buildGreenfieldBootstrapCenterPlan({admission:seal({...evidence,bootstrapPlan:{...bootstrapPlan,planSha256:'1'.repeat(64)}}),isolation}),/BOOTSTRAP_ADMISSION_PLAN_DRIFT/);
 assert.throws(()=>buildGreenfieldBootstrapCenterPlan({admission,isolation:{...isolation,recoveryEvidenceSha256:'1'.repeat(64)}}),/BOOTSTRAP_ISOLATION_RECEIPT_DRIFT/);
 assert.throws(()=>buildGreenfieldBootstrapCenterPlan({admission,isolation:{...isolation,windowId:context.fields.PREDECESSOR_VERSION}}),/BOOTSTRAP_ISOLATION_RECEIPT_DRIFT/);
});
test('PAP-1017 CLI locally refuses without invoking gh or reading event',()=>{let error;try{execFileSync(process.execPath,['scripts/production-authority/greenfield-protected-admission-review.mjs'],{env:{...process.env,GITHUB_ACTIONS:'false'},stdio:['ignore','pipe','pipe']});}catch(e){error=e;}assert.equal(error?.status,1);const r=JSON.parse(error.stdout.toString());assert.equal(r.reason,'PROTECTED_CONTEXT_REQUIRED');noAuthority(r);});
