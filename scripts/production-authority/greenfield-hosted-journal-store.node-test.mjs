import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {sealGreenfieldJournalReceipt as seal,canonical} from './greenfield-journal-chain.mjs';
import {openHostedGreenfieldJournal as open,openHostedGreenfieldJournalReader} from './greenfield-hosted-journal-store.mjs';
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

test('read-only journal capability does not require or expose put',async()=>{
 const f=fixture(),writer=open(f.bucket,c);
 await append(writer,'PREPARED',t(9));
 const reader=openHostedGreenfieldJournalReader({get:f.bucket.get,list:f.bucket.list},c);
 assert.equal(typeof reader.appendIfHead,'undefined');
 const r=await reader.read();
 assert.equal(r.status,'HOSTED_JOURNAL_READBACK_REVIEW_ONLY');
 assert.equal(r.entries.length,1);assert.equal(f.calls.length,1);
 assert.equal(r.hostedDurabilityVerified,false);
 assert.throws(()=>open({get:f.bucket.get,list:f.bucket.list},c));
});
test('journal context rejects coercible array identities and hashes',()=>{
 const f=fixture();
 for(const k of ['windowId','oldVersion','candidateVersion','sourceSha','manifestHash','authorizationHash']){
  assert.throws(()=>openHostedGreenfieldJournalReader(f.bucket,{...c,[k]:[c[k]]}));
 }
 assert.throws(()=>openHostedGreenfieldJournalReader(f.bucket,Object.assign(Object.create({}),c)));
});
