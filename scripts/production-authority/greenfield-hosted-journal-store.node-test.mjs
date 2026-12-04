import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {sealGreenfieldJournalReceipt as seal,canonical} from './greenfield-journal-chain.mjs';
import {openHostedGreenfieldJournal as open} from './greenfield-hosted-journal-store.mjs';
const u=n=>n+'1111111-1111-4111-8111-111111111111',h=c=>c.repeat(64),t=n=>'2026-12-04T00:'+String(n).padStart(2,'0')+':00.000Z';
const c={mode:'FULL_GREENFIELD',mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA',sourceSha:'a'.repeat(40),manifestHash:h('a'),windowId:u(1),oldDb:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',candidateDb:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',oldVersion:u(2),oldDeployment:u(3),candidateVersion:u(4),authorizationHash:h('b'),runId:123,runAttempt:1,windowStart:t(10),windowEnd:t(30)};
const prefix='pap1017-q1-journal/v1/'+c.windowId+'/',key=n=>prefix+String(n).padStart(2,'0')+'.json';
const meta=(key,raw)=>({key,etag:createHash('sha256').update(raw).digest('hex'),size:Buffer.byteLength(raw)});
function fixture(){
 const objects=new Map(),calls=[];let failAfterPut=false,truncate=false,drift=false;
 const bucket={
  async list({prefix,limit}){assert.equal(limit,10);return {truncated:truncate,objects:[...objects].filter(([k])=>k.startsWith(prefix)).map(([k,v])=>meta(k,v))};},
  async get(k){const raw=objects.get(k);if(raw===undefined)return null;return {...meta(k,raw),...(drift?{etag:'changed'}:{}),async text(){return raw;}};},
  async put(k,raw,options){calls.push(k);assert.equal(options.onlyIf.get('if-none-match'),'*');if(objects.has(k))return null;objects.set(k,raw);if(failAfterPut)throw Error('ambiguous response');return meta(k,raw);}
 };
 return {bucket,objects,calls,failAfterPut:()=>{failAfterPut=true;},truncate:()=>{truncate=true;},drift:()=>{drift=true;}};
}
async function append(s,phase,at,fields={}){
 const before=await s.read();assert.equal(before.status,'HOSTED_JOURNAL_READBACK_REVIEW_ONLY',before.reason);
 const r=await s.appendIfHead(before.head,seal(c,before.entries,phase,at,fields));
 assert.equal(r.status,'HOSTED_JOURNAL_APPENDED_REVIEW_ONLY',r.reason);
 for(const k of ['releaseAuthorized','rollbackAuthorized','reopenAuthorized','providerEvidenceVerified','hostedDurabilityVerified'])assert.equal(r[k],false);
 return r;
}
test('conditional journal persists nine exact phases across independent adapter reads',async()=>{
 const f=fixture();let s=open(f.bucket,c);
 await append(s,'PREPARED',t(9));await append(s,'FROZEN',t(10),{fenceEvidenceHash:h('c'),zeroWrites:true});await append(s,'ARMED',t(11),{fenceEvidenceHash:h('c')});
 const a=await append(s,'PROMOTION_ATTEMPTED',t(12));s=open(f.bucket,c);assert.deepEqual((await s.read()).entries,a.entries);assert.equal((await s.read()).attemptOutcomeUnknown,true);
 await append(s,'PROMOTED_FROZEN',t(13),{candidateDeployment:u(5),previousDeployment:c.oldDeployment,frozenReadbackHash:h('d'),zeroWrites:true});
 await append(s,'REOPEN_AUTHORIZED',t(14),{candidateDeployment:u(5),reopenAuthorizationHash:h('e'),frozenReadbackHash:h('d'),acknowledgedForwardOnly:true});
 await append(s,'REOPEN_ATTEMPTED',t(15),{candidateDeployment:u(5),reopenAuthorizationHash:h('e')});assert.equal((await open(f.bucket,c).read()).attemptOutcomeUnknown,true);
 await append(s,'REOPENED',t(16),{candidateDeployment:u(5),reopenAuthorizationHash:h('e'),reopenReadbackHash:h('f')});
 await append(s,'POST_REOPEN_VERIFIED',t(17),{candidateDeployment:u(5),reopenReadbackHash:h('f'),smokeEvidenceHash:h('0'),authenticatedSmoke:'PASS',negativeAcl:'PASS',integrity:'PASS'});
 assert.equal((await open(f.bucket,c).read()).entries.length,9);assert.equal(f.calls.length,9);
});
test('two concurrent writers cannot replace winning next slot',async()=>{
 const f=fixture(),a=open(f.bucket,c),b=open(f.bucket,c),x=seal(c,[],'PREPARED',t(8)),y=seal(c,[],'PREPARED',t(9));
 const results=await Promise.all([a.appendIfHead(null,x),b.appendIfHead(null,y)]);
 assert.equal(results.filter(r=>r.status==='HOSTED_JOURNAL_APPENDED_REVIEW_ONLY').length,1);assert.equal(results.filter(r=>r.status==='HOLD').length,1);
 assert.equal(f.objects.size,1);assert.ok([x.receiptHash,y.receiptHash].includes((await a.read()).head));
});
test('ambiguous committed publication holds; independent read reconciles without retry',async()=>{
 const f=fixture(),a=open(f.bucket,c),x=seal(c,[],'PREPARED',t(9));f.failAfterPut();
 assert.equal((await a.appendIfHead(null,x)).reason,'JOURNAL_APPEND_OUTCOME_UNKNOWN');assert.equal(f.calls.length,1);
 assert.equal((await open(f.bucket,c).read()).head,x.receiptHash);
 assert.equal((await a.appendIfHead(null,x)).reason,'JOURNAL_COMPARE_HEAD_FAILED');assert.equal(f.calls.length,1);
});
test('gap, foreign key, truncation and noncanonical bytes fail closed',async()=>{
 for(const mutate of [
  f=>f.objects.set(key(2),canonical(seal(c,[],'PREPARED',t(9)))),
  f=>f.objects.set(prefix+'unexpected.json','{}'),
  f=>f.truncate(),
  f=>f.objects.set(key(1),canonical(seal(c,[],'PREPARED',t(9)))+'\n')
 ]){const f=fixture();mutate(f);assert.equal((await open(f.bucket,c).read()).status,'HOLD');assert.equal(f.calls.length,0);}
});
test('tampered object metadata and wrong context fail closed',async()=>{
 const f=fixture(),s=open(f.bucket,c);await append(s,'PREPARED',t(9));assert.equal((await open(f.bucket,{...c,manifestHash:h('f')}).read()).status,'HOLD');
 f.drift();assert.equal((await s.read()).status,'HOLD');assert.equal(f.calls.length,1);assert.throws(()=>open(f.bucket,{...c,candidateDb:c.oldDb}));assert.throws(()=>open({},c));
});
test('bad receipt and stale head never call put',async()=>{
 const f=fixture(),s=open(f.bucket,c),x=seal(c,[],'PREPARED',t(9));
 assert.equal((await s.appendIfHead(null,{...x,sequence:2})).status,'HOLD');assert.equal(f.calls.length,0);
 await append(s,'PREPARED',t(9));assert.equal((await s.appendIfHead(null,x)).status,'HOLD');assert.equal(f.calls.length,1);
});


test('Linux pinned Miniflare R2 conditional-create and independent readback', {
 skip: process.platform==='win32'?'Windows workerd startup hangs; Linux CI required for emulator proof':false,
 timeout:70000,
},()=>{
 // The child is bounded; no provider credentials, network binding or remote resources.
 const fixture=String.raw`
import {Miniflare,convertV4MiniflareOptions,MiniflareOptionsSchema} from 'miniflare';
import assert from 'node:assert/strict';
import {openHostedGreenfieldJournal as open} from './scripts/production-authority/greenfield-hosted-journal-store.mjs';
import {sealGreenfieldJournalReceipt as seal} from './scripts/production-authority/greenfield-journal-chain.mjs';
const u=n=>n+'1111111-1111-4111-8111-111111111111',h=c=>c.repeat(64),t=n=>'2026-12-04T00:'+String(n).padStart(2,'0')+':00.000Z';
const c={mode:'FULL_GREENFIELD',mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA',sourceSha:'a'.repeat(40),manifestHash:h('a'),windowId:u(1),oldDb:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',candidateDb:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',oldVersion:u(2),oldDeployment:u(3),candidateVersion:u(4),authorizationHash:h('b'),runId:123,runAttempt:1,windowStart:t(10),windowEnd:t(30)};
const config=convertV4MiniflareOptions({modules:true,script:'export default {fetch(){return new Response("synthetic-only")}}',r2Buckets:['JOURNAL'],r2Persist:false,host:'127.0.0.1',port:0,compatibilityDate:'2026-08-01'});
config.telemetry={enabled:false};
assert.equal(MiniflareOptionsSchema.safeParse(config).success,true);
const mf=new Miniflare(config);
try{
 const bucket=await mf.getR2Bucket('JOURNAL');
 const a=open(bucket,c),b=open(bucket,c),x=seal(c,[],'PREPARED',t(8)),y=seal(c,[],'PREPARED',t(9));
 const r=await Promise.all([a.appendIfHead(null,x),b.appendIfHead(null,y)]);
 assert.equal(r.filter(v=>v.status==='HOSTED_JOURNAL_APPENDED_REVIEW_ONLY').length,1,JSON.stringify(r));
 assert.equal(r.filter(v=>v.status==='HOLD').length,1);
 const observed=await open(bucket,c).read();
 assert.equal(observed.entries.length,1);
 assert.ok([x.receiptHash,y.receiptHash].includes(observed.head));
 assert.equal(observed.hostedDurabilityVerified,false);
 const next=seal(c,observed.entries,'FROZEN',t(10),{fenceEvidenceHash:h('c'),zeroWrites:true});
 assert.equal((await a.appendIfHead(observed.head,next)).status,'HOSTED_JOURNAL_APPENDED_REVIEW_ONLY');
 const after=await b.read();assert.equal(after.head,next.receiptHash);assert.equal(after.entries.length,2);
 console.log('LOCAL_R2_EMULATOR_CONDITIONAL_CREATE_PASS');
}finally{await mf.dispose();}
`;
 const result=spawnSync(process.execPath,['--input-type=module','--eval',fixture],{
  cwd:fileURLToPath(new URL('../../',import.meta.url)),
  timeout:60000,encoding:'utf8',maxBuffer:256*1024,
  env:Object.fromEntries(['PATH','HOME','TMPDIR','TEMP','TMP','SystemRoot'].filter(k=>process.env[k]!==undefined).map(k=>[k,process.env[k]])),
 });
 assert.equal(result.error,undefined,String(result.error??''));
 assert.equal(result.status,0,String(result.stderr??'').slice(-4000));
 assert.match(result.stdout,/LOCAL_R2_EMULATOR_CONDITIONAL_CREATE_PASS/);
});
