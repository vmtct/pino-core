import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {collectHostedJournalPerimeter as collect,requireHostedJournalPerimeterContext,makeJournalPerimeterGetTransport,probeHostedJournalRest} from './greenfield-hosted-journal-perimeter.mjs';
const base='/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c/r2/buckets/pino-q1-journal-pap1017';
const token='fixture-secret-not-a-real-token';
const env={GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'vmtct/pino-core',GITHUB_REPOSITORY_ID:'1332939115',GITHUB_ACTOR:'vmtct',GITHUB_ACTOR_ID:'56582243',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',GITHUB_WORKFLOW_REF:'vmtct/pino-core/.github/workflows/core-greenfield-journal-perimeter.yml@refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:'a'.repeat(40),GITHUB_WORKFLOW_SHA:'a'.repeat(40),EXPECTED_SHA:'a'.repeat(40),PERIMETER_CONFIRM:'REVIEW_JOURNAL_BUCKET_PERIMETER_ONLY',GITHUB_RUN_ID:'1234',CF_PROD_TRAIN_TOKEN:token};
const flags=['releaseAuthorized','rollbackAuthorized','reopenAuthorized','deployable','providerMutationAuthorized','providerEvidenceVerified','hostedDurabilityVerified','runtimeAdmitted','writerClosureVerified'];
const now=()=>Date.UTC(2026,11,4,10,42);
function fixture(edit=()=>{}){
 const calls=[];
 const fetchImpl=async(url,init)=>{
  calls.push({url,init});
  assert.ok(url.startsWith('https://api.cloudflare.com/client/v4'+base));
  const suffix=url.slice(('https://api.cloudflare.com/client/v4'+base).length);let result;
  switch(suffix){
   case '':result={name:'pino-q1-journal-pap1017',creation_date:'2026-12-04T09:21:42.305Z',jurisdiction:'default',storage_class:'Standard'};break;
   case '/domains/managed':result={bucketId:'6bc282b12f3145238ce619d9bc35656d',enabled:false,domain:'not-emitted.invalid'};break;
   case '/domains/custom':result={domains:[]};break;
   case '/lifecycle':result={rules:[{id:'Default Multipart Abort Rule',enabled:true,conditions:{},abortMultipartUploadsTransition:{condition:{type:'Age',maxAge:604800}}}]};break;
   case '/lock':result={rules:[{id:'pap1017-q1-receipts-indefinite',enabled:true,prefix:'pap1017-q1-journal/v1/',condition:{type:'Indefinite'}}]};break;
   default:throw Error('unexpected request');
  }
  const r={success:true,errors:[],result};edit({suffix,r,calls});return new Response(JSON.stringify(r));
 };return {fetchImpl,calls};
}
test('hosted perimeter binds exact context and uses ten fixed GET-only requests, all authority false',async()=>{
 const f=fixture(),r=await collect({env,fetchImpl:f.fetchImpl,clock:now});
 assert.equal(r.status,'REVIEW_HOSTED_JOURNAL_PERIMETER_ONLY',JSON.stringify(r));assert.equal(r.context.sourceSha,env.GITHUB_SHA);assert.equal(r.context.runId,'1234');assert.equal(r.context.runAttempt,1);assert.equal(r.observation.status,'REVIEW_JOURNAL_BUCKET_PERIMETER_ONLY');
 assert.equal(f.calls.length,10);for(const {init} of f.calls){assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.headers.Authorization,'Bearer '+token);assert.equal(init.body,undefined);}
 for(const k of flags)assert.equal(r[k],false);assert.equal(r.observation.bindingIdentityVerified,false);assert.equal(r.observation.producerAuthenticated,false);assert.equal(r.observation.lockPolicyApprovalVerified,false);assert.ok(!JSON.stringify(r).includes(token));assert.ok(!JSON.stringify(r).includes('not-emitted.invalid'));
 const {evidenceHash,...body}=r;assert.equal(evidenceHash,createHash('sha256').update(JSON.stringify(body)).digest('hex'));
});
test('invalid actor, source, workflow, event, attempt and confirmation refuse before secret or transport',async()=>{
 assert.doesNotThrow(()=>requireHostedJournalPerimeterContext(env));
 for(const patch of [{GITHUB_ACTOR_ID:'1'},{GITHUB_REF:'refs/heads/dev'},{GITHUB_RUN_ATTEMPT:'2'},{GITHUB_WORKFLOW_SHA:'b'.repeat(40)},{EXPECTED_SHA:'b'.repeat(40)},{PERIMETER_CONFIRM:'RELEASE'},{GITHUB_REPOSITORY_ID:'1'},{GITHUB_EVENT_NAME:'pull_request'},{GITHUB_RUN_ID:'9999999999999999'},{GITHUB_WORKFLOW_REF:'other'}]){
  const f=fixture();const e={...env,...patch};Object.defineProperty(e,'CF_PROD_TRAIN_TOKEN',{get(){throw Error('secret should not be read');}});const r=await collect({env:e,fetchImpl:f.fetchImpl,clock:now});assert.equal(r.reason,'PROTECTED_JOURNAL_PERIMETER_CONTEXT_REQUIRED');assert.equal(f.calls.length,0);
 }
});
test('transport refuses any other path, query, credential-bearing body or mutation method before fetch',async()=>{
 const f=fixture(),request=makeJournalPerimeterGetTransport(token,f.fetchImpl);
 for(const x of [{method:'PUT',path:base+'/lock'},{method:'GET',path:base+'/objects'},{method:'GET',path:base+'/lock?x=1'},{method:'GET',path:base+'/../other/lock'},{method:'GET',path:base+'/lock',body:{}},{method:'POST',path:base}])await assert.rejects(()=>request(x),/JOURNAL_PERIMETER_PATH_FORBIDDEN/);
 assert.equal(f.calls.length,0);
});
for(const [name,edit] of [['missing lock',x=>{if(x.suffix==='/lock')x.r.result.rules=[];}],['privacy drift',x=>{if(x.suffix==='/domains/managed'&&x.calls.length>5)x.r.result.enabled=true;}],['wrong bucket identity',x=>{if(x.suffix==='')x.r.result.creation_date='different';}]])test('hosted metadata HOLD: '+name,async()=>{const f=fixture(edit),r=await collect({env,fetchImpl:f.fetchImpl,clock:now});assert.equal(r.status,'HOLD');for(const k of flags)assert.equal(r[k],false);});
test('provider denial, malformed and oversized response fail closed without outputting response or secret',async()=>{
 for(const fetchImpl of [async()=>new Response(token,{status:403}),async()=>new Response('invalid '+token),async()=>new Response('x'.repeat(256*1024+1)),async()=>{throw Error(token);}]){
  const r=await collect({env,fetchImpl,clock:now});assert.equal(r.status,'HOLD');assert.ok(!JSON.stringify(r).includes(token));for(const k of flags)assert.equal(r[k],false);
 }
});
test('secret projection and missing credential fail closed',async()=>{
 const f=fixture();const r=await collect({env:{...env,CF_PROD_TRAIN_TOKEN:'pino-q1-journal-pap1017'},fetchImpl:f.fetchImpl,clock:now});assert.equal(r.reason,'JOURNAL_PERIMETER_SECRET_PROJECTION');
 const n=await collect({env:{...env,CF_PROD_TRAIN_TOKEN:''},fetchImpl:f.fetchImpl,clock:now});assert.equal(n.reason,'JOURNAL_PERIMETER_SECRET_OR_TRANSPORT_INVALID');
});
test('separate main-only workflow uses existing protected environment, exact source brackets and no write path',()=>{
 const w=readFileSync('.github/workflows/core-greenfield-journal-perimeter.yml','utf8');
 assert.match(w,/^on:\s*\n  workflow_dispatch:/m);assert.doesNotMatch(w,/^\s+(push|pull_request|issues|schedule|workflow_run):|:\s*write\b|\bwrangler\b|\bcurl\b|npm ci/m);
 for(const s of ["github.repository_id == '1332939115'","github.actor_id == '56582243'","github.ref == 'refs/heads/main'","inputs.source_sha == github.sha","inputs.confirm == 'REVIEW_JOURNAL_BUCKET_PERIMETER_ONLY'","github.run_attempt == 1","persist-credentials: false","environment: production-train-pap1017","cancel-in-progress: false"])assert.ok(w.includes(s),s);
 assert.equal((w.match(/secrets\.CF_PROD_TRAIN_TOKEN/g)??[]).length,1);
 assert.equal((w.match(/gh api repos\/vmtct\/pino-core\/git\/ref\/heads\/main/g)??[]).length,2);
 assert.match(w,/node scripts\/production-authority\/greenfield-hosted-journal-perimeter\.mjs/);
});


test('protected REST probe uses same runner credential and two empty scoped lists without object access',async()=>{
 const f=fixture(),perimeter=await collect({env,fetchImpl:f.fetchImpl,clock:now});
 const calls=[];
 const fetchImpl=async(url,init)=>{
  calls.push({url,init});
  if(new URL(url).pathname.endsWith('/objects'))return Response.json({success:true,errors:[],result:[]});
  return f.fetchImpl(url,init);
 };
 const r=await probeHostedJournalRest({env,fetchImpl,clock:now,expectedPolicyDigest:perimeter.observation.policyDigest});
 assert.equal(r.status,'REVIEW_PROTECTED_REST_EMPTY_WINDOW_ONLY',JSON.stringify(r));assert.equal(r.syntheticExpiredContext,true);
 assert.equal(r.listReads,2);assert.equal(r.objectReads,0);assert.equal(calls.length,22);
 const lists=calls.filter(x=>new URL(x.url).pathname.endsWith('/objects'));
 assert.equal(lists[0].url,lists[1].url);assert.match(new URL(lists[0].url).searchParams.get('prefix'),/^pap1017-q1-journal\/v1\/[a-f0-9-]{36}\/$/);
 for(const {init} of calls){assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.headers.Authorization,'Bearer '+token);assert.equal(init.body,undefined);}
 for(const k of [...flags,'producerAuthenticated','bindingIdentityVerified'])assert.equal(r[k],false);
 assert.ok(!JSON.stringify(r).includes(token));
});
test('protected probe denies collision before any raw object GET and refuses bad policy/context',async()=>{
 const f=fixture(),perimeter=await collect({env,fetchImpl:f.fetchImpl,clock:now});
 const calls=[];
 const fetchImpl=async(url,init)=>{
  const u=new URL(url);calls.push(url);
  if(u.pathname.endsWith('/objects'))return Response.json({success:true,errors:[],result:[{key:u.searchParams.get('prefix')+'01.json',etag:'a'.repeat(32),size:10}],result_info:{is_truncated:false}});
  return f.fetchImpl(url,init);
 };
 const r=await probeHostedJournalRest({env,fetchImpl,clock:now,expectedPolicyDigest:perimeter.observation.policyDigest});
 assert.equal(r.status,'HOLD');assert.ok(!calls.some(x=>new URL(x).pathname.includes('/objects/')));
 for(const k of [...flags,'producerAuthenticated','bindingIdentityVerified'])assert.equal(r[k],false);
 const count=calls.length;const e={...env,GITHUB_ACTOR_ID:'1'};Object.defineProperty(e,'CF_PROD_TRAIN_TOKEN',{get(){throw Error('secret must not be read');}});
 assert.equal((await probeHostedJournalRest({env:e,fetchImpl,clock:now,expectedPolicyDigest:perimeter.observation.policyDigest})).reason,'PROTECTED_JOURNAL_PERIMETER_CONTEXT_REQUIRED');
 assert.equal((await probeHostedJournalRest({env,fetchImpl,clock:now,expectedPolicyDigest:'not-a-digest'})).reason,'REST_PROBE_POLICY_REQUIRED');
 assert.equal(calls.length,count);
 const empty=async(url,init)=>new URL(url).pathname.endsWith('/objects')?Response.json({success:true,errors:[],result:[]}):f.fetchImpl(url,init);
 assert.equal((await probeHostedJournalRest({env,fetchImpl:empty,clock:now,expectedPolicyDigest:'f'.repeat(64)})).reason,'REST_PROBE_POLICY_DRIFT');
});
