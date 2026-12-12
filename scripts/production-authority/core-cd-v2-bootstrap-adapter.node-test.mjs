import test from 'node:test';
import assert from 'node:assert/strict';
import {hashCanonical} from './core-cd-v2-canonical.mjs';
import {m4BootstrapScope} from './core-cd-v2-m4-bootstrap.mjs';
import {collectM4BootstrapNativeInventory,qualifyM4BootstrapBroker} from './core-cd-v2-bootstrap-adapter.mjs';
const scope=m4BootstrapScope();
const now='2026-12-12T06:00:00.000Z', expiry='2026-12-12T06:20:00.000Z';
const h='a'.repeat(64), sha='b'.repeat(40), id='11111111-1111-4111-8111-111111111111';
const worker={name:scope.name,id:'a'.repeat(32),deployed_on:null,subdomain:{enabled:false,previews_enabled:false}};
const d1={name:scope.name,uuid:'22222222-2222-4222-8222-222222222222'};
const r2={name:scope.name,creation_date:now,jurisdiction:null};
const encode=(result,info,status=200)=>({status,rayId:'abcdef0123456789-HKG',bytes:Buffer.from(JSON.stringify({success:true,errors:[],messages:[],result,...(info?{result_info:info}:{})}))});
const page=(a,per)=>encode(a,{page:1,per_page:per,count:a.length,total_count:a.length});
function fixture(){
 const observed={worker:null,d1:null,r2:null},calls=[],claims=new Map(),receipts=new Map();
 const read=async q=>{
  calls.push(q);
  const row=observed[q.resource]?[observed[q.resource]]:[];
  if(q.resource==='worker') return page(row,100);
  if(q.resource==='d1') return page(row,1000);
  return encode({buckets:row},{total_count:row.length});
 };
 const broker={
  claim:async (k,c)=>{if(claims.has(k))throw Error('BOOTSTRAP_DUPLICATE_CLAIM');claims.set(k,c);},
  readClaim:async k=>claims.get(k),
  send:async(e,k)=>{assert.ok(claims.has(k));calls.push(e);observed[e.resource]={worker,d1,r2}[e.resource];return encode(observed[e.resource]);},
  persistReceipt:async (k,r)=>receipts.set(k,r),
  readReceipt:async k=>receipts.get(k)
 };
 return {observed,read,broker,calls};
}
async function inputs(f){
 const {inventory}=await collectM4BootstrapNativeInventory(f.read,h,now);
 const proofDigests={nativeInventory:hashCanonical(inventory),bootstrapIdentity:h,cleanupIdentity:h,protectedEnvironment:h,window:h,writerClosure:h,servingPins:h};
 const custody={bootstrapIdentitySha256:h,cleanupIdentitySha256:h,writerClosureSha256:h,protectedEnvironmentSha256:h,windowSha256:h,runtimeWriterProvisioned:false,providerStop:false,existingCredentialsChanged:false};
 const decision={kind:'PINO_CORE_CD_V2_M4_BOOTSTRAP_DECISION_V1',operationId:id,sourceSha:sha,controlSha:sha,scopeSha256:hashCanonical(scope),issuedAt:now,expiresAt:expiry};
 const machine={kind:'PINO_CORE_CD_V2_M4_BOOTSTRAP_MACHINE_V1',repository:scope.repository,environment:scope.environment,runId:1,attempt:1,operationId:id,sourceSha:sha,controlSha:sha,decisionSha256:hashCanonical(decision),scopeSha256:hashCanonical(scope),proofSetSha256:hashCanonical(proofDigests),custodySha256:hashCanonical(custody),issuedAt:now,expiresAt:expiry,humanReviewDisposition:'N/A_BY_SOLO_FOUNDER'};
 f.calls.length=0;
 return {planInput:{decision,machine,inventory,custody,proofDigests,now},read:f.read,readServingPins:async()=>h,broker:f.broker,clock:()=>now};
}
const posts=f=>f.calls.filter(x=>x.method==='POST');
test('native census exact fixed GETs and zero matches',async()=>{const f=fixture(),r=await collectM4BootstrapNativeInventory(f.read,h,now);assert.deepEqual(r.identities,{worker:null,d1:null,r2:null});assert.deepEqual(f.calls.map(x=>[x.resource,x.method]),[['worker','GET'],['d1','GET'],['r2','GET']]);assert.equal(f.calls[1].query.name,scope.name);});
test('exact one-attempt three-effect choreography with native IDs, no hosted authority',async()=>{const f=fixture(),r=await qualifyM4BootstrapBroker(await inputs(f));assert.equal(r.status,'BOOTSTRAP_BROKER_OFFLINE_SEQUENCE_ONLY');assert.equal(r.receiptCount,3);assert.equal(r.sendable,false);assert.equal(r.hostedAdmissionVerified,false);assert.deepEqual(posts(f),scope.effects);assert.equal(r.identities.worker.id,worker.id);assert.equal(r.identities.d1.id,d1.uuid);assert.equal(r.identities.r2.createdAt,now);});
for(const [name,mutate,reason,count,armed] of [
 ['partial worker inventory',(f,i)=>{i.read=async q=>q.resource==='worker'?encode([],{page:1,per_page:100,count:0,total_count:1}):f.read(q)},'NATIVE_INCOMPLETE_PAGE',0,null],
 ['partial D1 inventory',(f,i)=>{i.read=async q=>q.resource==='d1'?encode([],{page:1,per_page:1000,count:0,total_count:1}):f.read(q)},'NATIVE_INCOMPLETE_PAGE',0,null],
 ['R2 cursor',(f,i)=>{i.read=async q=>q.resource==='r2'?encode({buckets:[]},{total_count:0,cursor:'more'}):f.read(q)},'NATIVE_INCOMPLETE_BUCKETS',0,null],
 ['preexisting worker',(f)=>{f.observed.worker=worker},'BOOTSTRAP_TARGET_DRIFT',0,null],
 ['public worker',(f)=>{f.observed.worker={...worker,subdomain:{enabled:true,previews_enabled:false}}},'NATIVE_WORKER_NOT_PRIVATE_EMPTY',0,null],
 ['claim missing',(f)=>{f.broker.readClaim=async()=>({})},'BOOTSTRAP_CLAIM_READBACK',0,'worker'],
 ['provider refusal',(f)=>{f.broker.send=async(e)=>{f.calls.push(e);return encode({},null,403)}},'PROVIDER_STOP',1,'worker'],
 ['unknown transport',(f)=>{f.broker.send=async(e)=>{f.calls.push(e);throw Error('network detail')}},'BROKER_UNKNOWN',1,'worker'],
 ['missing Ray',(f)=>{const original=f.broker.send;f.broker.send=async(e,k)=>({...await original(e,k),rayId:null})},'NATIVE_CREATE_RAY',1,'worker'],
 ['wrong create identity',(f)=>{f.broker.send=async e=>{f.calls.push(e);return encode({...worker,name:'other'})}},'NATIVE_CREATE_NAME',1,'worker'],
 ['receipt missing',(f)=>{f.broker.readReceipt=async()=>({})},'BOOTSTRAP_RECEIPT_READBACK',1,'worker'],
 ['readback ID drift',(f)=>{const original=f.broker.send;f.broker.send=async(e,k)=>{const raw=await original(e,k);f.observed.worker={...worker,id:'b'.repeat(32)};return raw}},'BOOTSTRAP_NATIVE_IDENTITY_DRIFT',1,'worker'],
 ['expired admission',(f,i)=>{i.clock=()=>expiry},'BOOTSTRAP_RUNTIME_EXPIRY',0,null],
 ['bad plan',(f,i)=>{i.planInput.machine.attempt=2},'BOOTSTRAP_PLAN_HOLD',0,null]
]){
 test(name+' holds without another send',async()=>{const f=fixture(),i=await inputs(f);mutate(f,i);const r=await qualifyM4BootstrapBroker(i);assert.equal(r.status,'HOLD');assert.equal(r.reason,reason);assert.equal(r.armedResource,armed);assert.equal(posts(f).length,count);assert.equal(r.effectAuthorized,false);});
}
test('serving drift blocks before claim',async()=>{const f=fixture(),i=await inputs(f);i.readServingPins=async()=> 'c'.repeat(64);const r=await qualifyM4BootstrapBroker(i);assert.equal(r.reason,'BOOTSTRAP_SERVING_DRIFT');assert.equal(posts(f).length,0);});
test('stable effect claim rejects retry after uncertain response',async()=>{const f=fixture(),i=await inputs(f);f.broker.send=async e=>{f.calls.push(e);throw Error('timeout');};const r=await qualifyM4BootstrapBroker(i);assert.equal(r.armedResource,'worker');assert.equal(posts(f).length,1);i.clock=()=> '2026-12-12T06:01:00.000Z';const second=await qualifyM4BootstrapBroker(i);assert.equal(second.reason,'BOOTSTRAP_DUPLICATE_CLAIM');assert.equal(posts(f).length,1);});
