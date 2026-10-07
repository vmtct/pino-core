import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCoreProductionReleaseRequest,CORE_PRODUCTION_RELEASE_TITLE,CORE_PRODUCTION_MIGRATION_WORKFLOWS} from './release-request.mjs';
import {simulatePreProductionRelease,verifyRuntimeCompatibility} from './pre-production-release-simulation.mjs';

const sha='a'.repeat(40), oldSha='b'.repeat(40), hash='c'.repeat(64);
function bundle(workflows=CORE_PRODUCTION_MIGRATION_WORKFLOWS){return {schemaVersion:1,candidateSha:sha,readinessEvidenceHash:hash,authorities:workflows.map((workflow,i)=>({workflow,runId:i+1}))}}
function request(workflows){return buildCoreProductionReleaseRequest({candidateSha:sha,bootstrapIssue:'1599',readinessEvidenceHash:hash,migrationAuthorityBundle:bundle(workflows)})}
function predecessor({receiptDeployment='dep-old',servingDeployment='dep-old',workerVersion='ver-1'}={}){
  return {expectedSha:oldSha,expectedWorkflowId:42,receiptBody:`CORE_PRODUCTION_RELEASE: **PASS**\n- Core source: ${oldSha}\n- Workflow run: 77\n- Worker version: ${workerVersion}\n- Deployment ID: ${receiptDeployment}\n- Traffic: 100%`,currentServing:{deploymentId:servingDeployment,versionId:workerVersion,message:`Core production ${oldSha}`},releaseRun:{id:77,workflow_id:42,repository:{full_name:'vmtct/pino-core'},event:'issues',head_sha:oldSha,status:'completed',conclusion:'success',actor:{login:'vmtct'}}};
}
function input(overrides={}){
  const r=request();
  return {candidateSha:sha,title:r.title,body:r.body,bootstrap:{candidateSha:sha,issue:1599,runId:88,workflowId:43,status:'completed',conclusion:'success',actor:'vmtct',custodyHash:'d'.repeat(64),startHash:'e'.repeat(64),finalVersionId:'bootstrap-ver-1'},predecessor:predecessor(),repoRoot:process.cwd(),runAuthenticatedSmoke:true,smokeEnv:{},...overrides};
}
function okExec(calls=[]){return (cmd,args)=>{calls.push([cmd,...args]);if(cmd==='timeout'&&args.includes('dev'))return {status:124,stdout:'[wrangler:info] Ready on http://127.0.0.1:54321',stderr:''};return {status:0,stdout:'ok',stderr:''}}}

test('good exact candidate passes with structured no-mutation evidence and toolchain before smoke',()=>{
  const calls=[];const out=simulatePreProductionRelease(input(),{exec:okExec(calls)});
  assert.equal(out.status,'PASS');assert.equal(out.candidateSha,sha);assert.equal(out.mutationAuthority,'NONE');assert.match(out.evidenceHash,/^[0-9a-f]{64}$/);
  assert.equal(calls[0][0],'npx');assert.deepEqual(calls[0].slice(1,3),['--no-install','wrangler']);assert.ok(calls[0].includes('--dry-run'));assert.ok(calls[0].includes('production'));assert.equal(out.toolchain.wrangler,'LOCKFILE_INSTALLED');assert.deepEqual(calls[2].slice(0,2),['bash','scripts/core-production-authenticated-bo-smoke.sh']);
  assert.equal(out.authenticatedServicePath.target,'CURRENT_SERVING_PREDECESSOR');
});
test('#1555 rejects canonical migration workflow set skew 13 vs 14 including missing latest authority',()=>{
  const r=request(CORE_PRODUCTION_MIGRATION_WORKFLOWS.slice(0,-1));
  assert.throws(()=>simulatePreProductionRelease(input({title:r.title,body:r.body}),{exec:okExec()}),/CORE_RELEASE_REQUEST_WORKFLOW_SET_INVALID/);
});
test('#1559 rejects shared release request that omits 0102',()=>{
  const bad=CORE_PRODUCTION_MIGRATION_WORKFLOWS.filter(x=>!x.includes('0102'));const r=request(bad);
  assert.throws(()=>simulatePreProductionRelease(input({title:r.title,body:r.body}),{exec:okExec()}),/CORE_RELEASE_REQUEST_WORKFLOW_SET_INVALID/);
});
test('rejects shared release request that omits 0103',()=>{
  const bad=CORE_PRODUCTION_MIGRATION_WORKFLOWS.filter(x=>!x.includes('0103'));const r=request(bad);
  assert.throws(()=>simulatePreProductionRelease(input({title:r.title,body:r.body}),{exec:okExec()}),/CORE_RELEASE_REQUEST_WORKFLOW_SET_INVALID/);
});
test('#1562 rejects canonical release title contract mismatch',()=>{
  assert.throws(()=>simulatePreProductionRelease(input({title:'[GPT] Production release authority'}),{exec:okExec()}),/CORE_RELEASE_REQUEST_TITLE_INVALID/);
});
test('#1590 accepts deployment re-anchor when immutable worker version and serving marker still match',()=>{
  const out=simulatePreProductionRelease(input({predecessor:predecessor({receiptDeployment:'dep-a',servingDeployment:'dep-b'})}),{exec:okExec()});
  assert.equal(out.predecessor.deploymentReanchored,true);assert.equal(out.predecessor.workerVersion,'ver-1');
});
test('#1590 still rejects immutable worker-version mismatch',()=>{
  const p=predecessor();p.currentServing.versionId='ver-2';
  assert.throws(()=>simulatePreProductionRelease(input({predecessor:p}),{exec:okExec()}),/CORE_RELEASE_PREDECESSOR_WORKER_VERSION_MISMATCH/);
});
test('#1594 fails closed when configured compatibility date exceeds installed Wrangler workerd build',()=>{
  assert.throws(()=>verifyRuntimeCompatibility({compatibilityDate:'2026-08-13',workerdVersion:'1.20260811.1'}),/2026-08-13 > 2026-08-11/);
  assert.deepEqual(verifyRuntimeCompatibility({compatibilityDate:'2026-08-13',workerdVersion:'1.20260815.1'}),{requestedDate:'2026-08-13',supportedThrough:'2026-08-15',workerdVersion:'1.20260815.1'});
});
test('#1594 rejects Wrangler/workerd compatibility before authenticated smoke',()=>{
  const calls=[];const exec=(cmd,args)=>{calls.push([cmd,...args]);if(calls.length===1)return {status:0,stdout:'dry-run ok',stderr:''};return {status:1,stdout:'',stderr:'workerd compatibility date unsupported'}};
  assert.throws(()=>simulatePreProductionRelease(input(),{exec}),/workerd compatibility date unsupported/);assert.equal(calls.length,2);assert.equal(calls[1][0],'timeout');assert.deepEqual(calls[1].slice(1,5),['--signal=TERM','--kill-after=5s','20s','npx']);assert.ok(calls[1].includes('dev'));assert.deepEqual(calls[1].slice(calls[1].indexOf('--ip'),calls[1].indexOf('--ip')+2),['--ip','127.0.0.1']);
});
test('installed Wrangler boots the candidate in local workerd before mutation',{skip:process.platform==='win32'},()=>{
  const out=simulatePreProductionRelease(input({runAuthenticatedSmoke:false}));
  assert.equal(out.runtimeStart.status,'PASS');assert.equal(out.runtimeStart.mode,'wrangler dev --local');
});
test('bootstrap provenance is exact-candidate bound',()=>{
  const bad=input();bad.bootstrap.candidateSha='f'.repeat(40);
  assert.throws(()=>simulatePreProductionRelease(bad,{exec:okExec()}),/PREPROD_BOOTSTRAP_SHA_MISMATCH/);
});
test('simulator source has no Production mutation primitive',async()=>{
  const fs=await import('node:fs');const src=fs.readFileSync(new URL('./pre-production-release-simulation.mjs',import.meta.url),'utf8');
  for(const forbidden of [/d1 migrations apply/i,/versions (?:deploy|upload)/i,/secret (?:put|delete|bulk)/i,/wrangler deploy(?!.*--dry-run)/i])assert.doesNotMatch(src,forbidden);
  assert.equal(CORE_PRODUCTION_RELEASE_TITLE,'[GPT] Core production release');
});

test('Production workflow requires simulation before first registry/version/traffic mutation',async()=>{
  const fs=await import('node:fs');const workflow=fs.readFileSync(new URL('../../.github/workflows/core-production-release.yml',import.meta.url),'utf8');
  const sim=workflow.indexOf('node "$RUNNER_TEMP/preprod-release-simulation/pre-production-release-simulation.mjs" --input-file');
  const registry=workflow.indexOf('identity_write_response=');
  const upload=workflow.indexOf('npx wrangler versions upload');
  const promote=workflow.indexOf('npx wrangler versions deploy',sim);
  assert.ok(sim>0&&registry>sim&&upload>sim&&promote>sim);
  assert.match(workflow,/mutationAuthority==\"NONE\"/);
  assert.match(workflow,/cp scripts\/production-authority\/pre-production-release-simulation\.mjs/);
  assert.match(workflow,/node \"\$RUNNER_TEMP\/preprod-release-simulation\/pre-production-release-simulation\.mjs\"/);
  assert.match(workflow,/kind:\"BOOTSTRAP\"/);
});

test('bootstrap predecessor path is rollback-ready without a prior release receipt',()=>{
  const p={kind:'BOOTSTRAP',currentServing:{deploymentId:'bootstrap-dep',versionId:'bootstrap-ver-1'}};
  const out=simulatePreProductionRelease(input({predecessor:p}),{exec:okExec()});
  assert.equal(out.predecessor.authorityKind,'BOOTSTRAP_FINAL_VERSION');assert.equal(out.rollback.workerVersion,'bootstrap-ver-1');
});
