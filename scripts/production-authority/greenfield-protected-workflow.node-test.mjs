import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import { makeExecutionReadTransport } from './greenfield-protected-bootstrap.mjs';
import {GREENFIELD_RELEASE_WORKFLOW as path,GREENFIELD_RELEASE_TITLE as title,GREENFIELD_BOOTSTRAP_TITLE as bootstrapTitle} from './greenfield-release-request.mjs';
import {REOPEN_TITLE as reopenTitle} from './greenfield-reopen-admission.mjs';
import {RECOVERY_TITLE as recoveryTitle} from './greenfield-held-recovery-admission.mjs';
const workflow=readFileSync(path,'utf8');
test('greenfield protected workflow has only the exact opened issue/main/actor first-attempt route',()=>{
 assert.match(workflow,/^on:\s*\n\s*issues:\s*\n\s*types: \[opened\]$/m);
 assert.doesNotMatch(workflow,/^\s+(workflow_dispatch|workflow_run|push|pull_request|schedule):/m);
 for(const gate of ["github.repository == 'vmtct/pino-core'","github.repository_id == '1332939115'","github.actor == 'vmtct'","github.event.sender.login == 'vmtct'","github.event.issue.user.login == 'vmtct'","(github.event.issue.title == '"+title+"' || github.event.issue.title == '"+bootstrapTitle+"' || github.event.issue.title == '"+reopenTitle+"' || github.event.issue.title == '"+recoveryTitle+"') &&","github.ref == 'refs/heads/main'","github.run_attempt == 1"])assert.ok(workflow.includes(gate),gate);
 assert.match(workflow,/ref: \$\{\{ github\.sha \}\}/);
 assert.match(workflow,/persist-credentials: false/);
 assert.match(workflow,/cancel-in-progress: false/);
});
test('greenfield admission job has read permissions and no provider credential path',()=>{
 assert.match(workflow,/^permissions:\n  contents: read\n  actions: read\n  pull-requests: read\n  issues: read$/m);
 const admission = workflow.slice(0,workflow.indexOf('\n  candidate-bootstrap:'));
 assert.doesNotMatch(admission,/secrets\.|write-all|:\s*write\b|\bwrangler\b|\bcurl\b|\bgh (api|issue|workflow)\b|\bdeploy\b|\brollback\b/);
 assert.match(workflow,/node scripts\/production-authority\/greenfield-protected-admission-review\.mjs > "\$RUNNER_TEMP\/greenfield-protected-admission-review\.json"/);
 assert.match(workflow,/GH_TOKEN: \$\{\{ github\.token \}\}/);
 assert.match(workflow,/run: npm ci --ignore-scripts/);
 const review = workflow.indexOf('Review exact protected request');
 const rehearsal = workflow.indexOf('Rehearse private Center restart safety with local fixtures');
 const verify = workflow.indexOf('Verify cutover host and ingress contract without credentials');
 assert.ok(review >= 0 && review < rehearsal && rehearsal < verify);
 const step = workflow.slice(rehearsal, verify);
 for (const file of ['greenfield-private-center-s3-host.node-test.mjs','pap1017-greenfield-private-center-control.test.ts','pap1017-greenfield-private-center-attempt-store.test.ts','pap1017-greenfield-private-center-workflow.test.ts']) assert.ok(step.includes(file), file);
 assert.doesNotMatch(step,/if:|env:|environment:|secrets\.|GH_TOKEN/);
 assert.match(admission,/greenfield-protected-cutover-host\.node-test\.mjs/);
 assert.match(admission,/greenfield-ingress-service-binding\.node-test\.mjs/);
 assert.match(admission,/greenfield-reopen-admission\.node-test\.mjs/);
});
test('only exact protected bootstrap, held-cutover and distinct reopen jobs can acquire Cloudflare credentials',()=>{
 const bootstrap=workflow.slice(workflow.indexOf('\n  candidate-bootstrap:'),workflow.indexOf('\n  protected-cutover:'));
 const cutover=workflow.slice(workflow.indexOf('\n  protected-cutover:'),workflow.indexOf('\n  protected-recovery:'));
 const recovery=workflow.slice(workflow.indexOf('\n  protected-recovery:'),workflow.indexOf('\n  protected-reopen:'));
 assert.ok(recovery.includes("if: github.event.issue.title == '"+recoveryTitle+"' && github.run_attempt == 1"));
 assert.match(recovery,/needs: admission/);
 assert.match(recovery,/environment: production-train-pap1017/);
 assert.match(recovery,/name: Promote exact recovered held candidate/);
 assert.doesNotMatch(recovery,/versions upload|wrangler|rollback/);
 const reopen=workflow.slice(workflow.indexOf('\n  protected-reopen:'));
 assert.match(bootstrap,/needs: admission\n\s+if: github\.event\.issue\.title == '\[GPT\] Core greenfield isolated bootstrap' && github\.run_attempt == 1\n\s+environment: production-train-pap1017/);
 assert.ok(bootstrap.includes('CLOUDFLARE_API_TOKEN: ${{ secrets.CF_PROD_TRAIN_TOKEN }}'));
 assert.match(bootstrap,/node --import tsx scripts\/production-authority\/greenfield-protected-bootstrap\.mjs/);
 assert.ok(bootstrap.includes('name: greenfield-candidate-bootstrap-${{ github.run_id }}-${{ github.run_attempt }}'));
 assert.doesNotMatch(bootstrap,/write-all|:\s*write\b|\bwrangler deploy\b|\brollback\b|\bd1 .*restore\b/);
 assert.match(cutover,/needs: admission\n\s+if: github\.event\.issue\.title == '\[GPT\] Core greenfield production release' && github\.run_attempt == 1/);
 assert.match(cutover,/permissions:\n\s+contents: read\n\s+actions: read\n\s+pull-requests: read\n\s+issues: write\n\s+environment: production-train-pap1017/);
 assert.ok(cutover.includes('CLOUDFLARE_API_TOKEN: ${{ secrets.CF_PROD_TRAIN_TOKEN }}'));
 assert.match(cutover,/node scripts\/production-authority\/greenfield-protected-cutover-host\.mjs/);
 assert.ok(cutover.includes('name: greenfield-protected-cutover-${{ github.run_id }}-${{ github.run_attempt }}'));
 assert.doesNotMatch(cutover,/write-all|contents: write|actions: write|\bwrangler deploy\b|\brollback\b|\bd1 .*restore\b/);
 assert.match(reopen,/needs: admission\n\s+if: github\.event\.issue\.title == '\[GPT\] Core greenfield production reopen' && github\.run_attempt == 1/);
 assert.match(reopen,/permissions:\n\s+contents: read\n\s+actions: read\n\s+pull-requests: read\n\s+issues: write\n\s+environment: production-train-pap1017/);
 assert.ok(reopen.includes('CLOUDFLARE_API_TOKEN: ${{ secrets.CF_PROD_TRAIN_TOKEN }}'));
 assert.match(reopen,/node scripts\/production-authority\/greenfield-protected-reopen-host\.mjs/);
 assert.ok(reopen.includes('name: greenfield-protected-reopen-${{ github.run_id }}-${{ github.run_attempt }}'));
 assert.doesNotMatch(reopen,/write-all|contents: write|actions: write|\bwrangler deploy\b|\brollback\b|\bd1 .*restore\b/);
 assert.equal((workflow.match(/secrets\.CF_PROD_TRAIN_TOKEN/g)||[]).length,4);
});
test('greenfield review receipts are separate from existing production recovery writer',()=>{
 assert.match(workflow,/name: greenfield-protected-admission-review-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
 const watchdog=readFileSync('.github/workflows/production-release-recovery-watchdog.yml','utf8');
 assert.match(watchdog,/workflows: \["Core Production Release"\]/);
 assert.doesNotMatch(watchdog,/Core Greenfield Production Release/);
});

const providerAccount = '/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c';
const providerReads = [
  { method: 'GET', path: providerAccount + '/workers/scripts' },
  { method: 'GET', path: providerAccount + '/workers/scripts/pino-core/versions', query: { page: 1 } },
  { method: 'GET', path: providerAccount + '/workers/scripts/pino-core/deployments' },
];

test('protected execution paces concurrent reads across both provider routes', async () => {
  let time = 0;
  const starts = [];
  const request = makeExecutionReadTransport('synthetic-token', null, async (_url, options) => {
    assert.equal(options.signal.aborted, false);
    starts.push(time);
    return Response.json({ success: true });
  }, { now: () => time, wait: async ms => { time += ms; } });

  await Promise.all(providerReads.map(read => request(read)));
  assert.deepEqual(starts, [0, 325, 650]);
});

test('protected execution stops queued and subsequent requests on HTTP 429', async () => {
  let time = 0;
  let sends = 0;
  const request = makeExecutionReadTransport('synthetic-token', null, async () => {
    sends++;
    return new Response(null, { status: 429, headers: { 'Retry-After': '300' } });
  }, { now: () => time, wait: async ms => { time += ms; } });

  const results = await Promise.allSettled(providerReads.map(read => request(read)));
  for (const result of results) {
    assert.equal(result.status, 'rejected');
    assert.equal(result.reason.message, 'BOOTSTRAP_PROVIDER_HTTP_429');
  }
  await assert.rejects(request(providerReads[0]), /BOOTSTRAP_PROVIDER_HTTP_429/);
  assert.equal(sends, 1);
});

test('cutover transport adds only exact v2 read query and bounded all-zone route reads; no provider mutation',async()=>{
 let time=0;const calls=[];
 const {GREENFIELD_POST_REHEARSAL_V2_READ_SQL}=await import('./greenfield-provider-observer.mjs');
 const request=makeExecutionReadTransport('synthetic-token',null,async(url,options)=>{calls.push({url:String(url),method:options.method,body:options.body});return Response.json({success:true});},{now:()=>time,wait:async ms=>{time+=ms;},candidateState:'POST_REHEARSAL_V2',cutoverRoutes:true});
 const zones={method:'GET',path:'/zones',query:{'account.id':'952c3c8a236f8e4cbcf6ee10b86ad70c',page:1,per_page:50}};
 const domains={method:'GET',path:providerAccount+'/workers/domains'};
 const route={method:'GET',path:'/zones/48b2809afabf3d65d30f80f346126213/workers/routes'};
 const read={method:'POST',path:providerAccount+'/d1/database/b7c0f18c-afc2-4f2c-beed-949838d9bbfd/query',body:{sql:GREENFIELD_POST_REHEARSAL_V2_READ_SQL}};
 await Promise.all([request(zones),request(domains),request(route),request(read)]);
 assert.equal(calls.length,4);assert.ok(calls[0].url.includes('account.id=952c3c8a236f8e4cbcf6ee10b86ad70c'));assert.equal(calls.filter(x=>x.method==='POST').length,1);
 for(const denied of [{...zones,query:{...zones.query,page:2}},{...route,method:'POST'},{...read,body:{sql:'DELETE FROM access_users'}},{method:'POST',path:providerAccount+'/workers/scripts/pino-core/deployments',body:{}},{...domains,path:providerAccount+'/workers/domains/unknown'}])await assert.rejects(request(denied));
 assert.equal(calls.length,4);
 const old=makeExecutionReadTransport('synthetic-token',null,async()=>{throw Error('unexpected network');});
 await assert.rejects(old(zones));await assert.rejects(old(domains));await assert.rejects(old(read));
});
