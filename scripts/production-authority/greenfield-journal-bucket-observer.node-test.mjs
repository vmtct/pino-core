import test from 'node:test';
import assert from 'node:assert/strict';
import {collectGreenfieldJournalBucketObservation as collect} from './greenfield-journal-bucket-observer.mjs';
const accountId='952c3c8a236f8e4cbcf6ee10b86ad70c',expectedSourceSha='a'.repeat(40);
const base='/accounts/'+accountId+'/r2/buckets/pino-q1-journal-pap1017';
const now=Date.parse('2026-12-04T09:42:00.000Z');
const fixture=(change=()=>{})=>{
 const calls=[];
 const request=async arg=>{
  calls.push(arg);const suffix=arg.path.slice(base.length);let result;
  switch(suffix){
   case '':result={name:'pino-q1-journal-pap1017',creation_date:'2026-12-04T09:21:42.305Z',jurisdiction:'default',storage_class:'Standard',location:'OC'};break;
   case '/domains/managed':result={enabled:false,bucketId:'6bc282b12f3145238ce619d9bc35656d',domain:'not-emitted.example'};break;
   case '/domains/custom':result={domains:[]};break;
   case '/lifecycle':result={rules:[{id:'Default Multipart Abort Rule',enabled:true,conditions:{},abortMultipartUploadsTransition:{condition:{type:'Age',maxAge:604800}}}]};break;
   case '/lock':result={rules:[{id:'Q1 receipt lock',enabled:true,prefix:'pap1017-q1-journal/v1/',condition:{type:'Indefinite'}}]};break;
   default:throw Error('unexpected path');
  }
  const r={success:true,errors:[],result};change({arg,suffix,r,calls});return r;
 };
 return {calls,request};
};
const input=f=>({accountId,expectedSourceSha,request:f.request,clock:()=>now});
const flags=['releaseAuthorized','rollbackAuthorized','reopenAuthorized','deployable','providerEvidenceVerified','hostedDurabilityVerified','runtimeAdmitted','writerClosureVerified'];
test('fixed stable journal bucket metadata is review only even with observed prefix lock',async()=>{
 const f=fixture(),r=await collect(input(f));assert.equal(r.status,'REVIEW_JOURNAL_BUCKET_PERIMETER_ONLY',JSON.stringify(r));
 assert.equal(r.proposedPrefixLockObserved,true);assert.equal(r.lockPolicyApprovalVerified,false);assert.equal(r.bindingIdentityVerified,false);assert.equal(r.producerAuthenticated,false);
 assert.equal(f.calls.length,10);assert.ok(f.calls.every(x=>x.method==='GET'&&x.path.startsWith(base)&&Object.keys(x).length===2));
 assert.match(r.evidenceHash,/^[a-f0-9]{64}$/);assert.ok(!JSON.stringify(r).includes('not-emitted.example'));for(const k of flags)assert.equal(r[k],false);
});
for(const [name,edit] of [
 ['actual unlocked bucket',x=>{if(x.suffix==='/lock')x.r.result.rules=[];}],
 ['short-lived lock',x=>{if(x.suffix==='/lock')x.r.result.rules[0].condition={type:'Age',maxAgeSeconds:60};}],
 ['wrong prefix',x=>{if(x.suffix==='/lock')x.r.result.rules[0].prefix='other/';}],
 ['disabled lock',x=>{if(x.suffix==='/lock')x.r.result.rules[0].enabled=false;}],
 ['extra lock rule',x=>{if(x.suffix==='/lock')x.r.result.rules.push({...x.r.result.rules[0],id:'other'});}],
 ['managed public',x=>{if(x.suffix==='/domains/managed')x.r.result.enabled=true;}],
 ['custom domain',x=>{if(x.suffix==='/domains/custom')x.r.result.domains=[{domain:'example.invalid'}];}],
 ['object expiration rule',x=>{if(x.suffix==='/lifecycle')x.r.result.rules[0].deleteObjectsTransition={condition:{type:'Age',maxAge:60}};}],
 ['bucket recreated',x=>{if(x.suffix==='')x.r.result.creation_date='2026-12-04T09:22:00.000Z';}],
 ['wrong bucket ID',x=>{if(x.suffix==='/domains/managed')x.r.result.bucketId='0'.repeat(32);}],
 ['provider permission failure',x=>{if(x.suffix==='/lock')x.r.success=false;}],
 ['missing lock inventory',x=>{if(x.suffix==='/lock')delete x.r.result.rules;}],
 ['provider error',x=>{if(x.suffix==='/lock')x.r.errors=[{code:10000}];}],
 ['late policy drift',x=>{if(x.suffix==='/lock'&&x.calls.length>5)x.r.result.rules=[];}],
 ['late domain drift',x=>{if(x.suffix==='/domains/managed'&&x.calls.length>5)x.r.result.enabled=true;}]
])test('journal bucket perimeter holds: '+name,async()=>{const f=fixture(edit),r=await collect(input(f));assert.equal(r.status,'HOLD',JSON.stringify(r));for(const k of flags)assert.equal(r[k],false);});
test('invalid context rejected before transport and elapsed observation holds',async()=>{
 const f=fixture();for(const patch of [{accountId:'b'.repeat(32)},{expectedSourceSha:[expectedSourceSha]},{expectedSourceSha:'bad'}])assert.equal((await collect({...input(f),...patch})).status,'HOLD');
 assert.equal(f.calls.length,0);
 let calls=0;assert.equal((await collect({...input(f),clock:()=>now+121000*calls++})).reason,'JOURNAL_BUCKET_OBSERVATION_EXPIRED');
});
test('transport failure never exposes exception body or credential-like text',async()=>{
 const f=fixture();const r=await collect({...input(f),request:async()=>{throw Error('private transport details');}});
 assert.equal(r.status,'HOLD');assert.equal(r.reason,'JOURNAL_BUCKET_OBSERVATION_FAILED');assert.ok(!JSON.stringify(r).includes('private transport details'));
});
