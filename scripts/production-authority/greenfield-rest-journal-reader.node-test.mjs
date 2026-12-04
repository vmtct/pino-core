import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {canonical,sealGreenfieldJournalReceipt as seal} from './greenfield-journal-chain.mjs';
import {openRestGreenfieldJournalReader as open} from './greenfield-rest-journal-reader.mjs';
const u=n=>n+'1111111-1111-4111-8111-111111111111',h=c=>c.repeat(64),t=n=>'2026-12-04T00:'+String(n).padStart(2,'0')+':00.000Z';
const context={mode:'FULL_GREENFIELD',mediaBindingPolicy:'RETAIN_PUBLIC_MEDIA',sourceSha:'a'.repeat(40),manifestHash:h('a'),windowId:u(1),oldDb:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',candidateDb:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',oldVersion:u(2),oldDeployment:u(3),candidateVersion:u(4),authorizationHash:h('b'),runId:123,runAttempt:1,windowStart:t(10),windowEnd:t(30)};
const prefix='pap1017-q1-journal/v1/'+context.windowId+'/',key=n=>prefix+String(n).padStart(2,'0')+'.json';
const base='/client/v4/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c/r2/buckets/pino-q1-journal-pap1017';
const now=Date.parse('2026-12-04T09:42:00.000Z'),token='synthetic-test-token';
const meta=(key,raw)=>({key,etag:createHash('md5').update(raw).digest('hex'),size:Buffer.byteLength(raw)});
const flags=['releaseAuthorized','rollbackAuthorized','reopenAuthorized','deployable','providerMutationAuthorized','providerEvidenceVerified','hostedDurabilityVerified','runtimeAdmitted','writerClosureVerified','producerAuthenticated','bindingIdentityVerified'];
function fixture(change=()=>{}){
 const calls=[],objects=new Map();let lists=0,locks=0;
 const fetchImpl=async (url,options)=>{
  const v=new URL(url),suffix=v.pathname.slice(base.length);
  assert.equal(v.origin,'https://api.cloudflare.com');assert.ok(v.pathname.startsWith(base));
  assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer '+token);
  calls.push({suffix,query:v.search});let result,info,body,headers;
  switch(suffix){
   case '':result={name:'pino-q1-journal-pap1017',creation_date:'2026-12-04T09:21:42.305Z',jurisdiction:'default',storage_class:'Standard'};break;
   case '/domains/managed':result={enabled:false,bucketId:'6bc282b12f3145238ce619d9bc35656d'};break;
   case '/domains/custom':result={domains:[]};break;
   case '/lifecycle':result={rules:[]};break;
   case '/lock':locks++;result={rules:[{id:'test-lock',enabled:true,prefix:'pap1017-q1-journal/v1/',condition:{type:'Indefinite'}}]};break;
   case '/objects':lists++;assert.deepEqual([...v.searchParams],[['prefix',prefix],['per_page','10']]);result=[...objects].map(([k,raw])=>meta(k,raw));info={is_truncated:false};break;
   default:{
    assert.ok(suffix.startsWith('/objects/'+prefix));assert.equal(v.search,'');
    const k=suffix.slice('/objects/'.length);body=objects.get(k);if(body===undefined)return new Response(null,{status:404});
    const m=meta(k,body);headers={'etag':'"'+m.etag+'"','content-length':String(m.size)};break;
   }
  }
  const data={success:true,errors:[],result,...(info?{result_info:info}:{})};
  const q={suffix,data,body,headers,lists,locks,objects};
  const replacement=change(q);
  if(replacement instanceof Response)return replacement;
  return q.body!==undefined?new Response(q.body,{headers:q.headers}):Response.json(q.data);
 };
 return {calls,objects,fetchImpl};
}
const input=f=>({context,token,fetchImpl:f.fetchImpl,clock:()=>now});
function assertHold(r){assert.equal(r.status,'HOLD',JSON.stringify(r));for(const k of flags)assert.equal(r[k],false);assert.ok(!JSON.stringify(r).includes(token));}
function prepared(f){const a=seal(context,[],'PREPARED',t(9));f.objects.set(key(1),canonical(a));return a;}
test('empty exact-window inventory is review only, with two complete perimeter brackets',async()=>{
 const f=fixture(),reader=open(input(f)),r=await reader.read();
 assert.deepEqual(Object.keys(reader),['read']);assert.equal(r.status,'REVIEW_REST_JOURNAL_READBACK_ONLY',JSON.stringify(r));
 assert.equal(r.head,null);assert.equal(r.entries.length,0);assert.equal(f.calls.length,22);
 for(const k of flags)assert.equal(r[k],false);
});
test('canonical persisted receipt is read with exact raw ETag and byte parity',async()=>{
 const f=fixture(),a=prepared(f),r=await open(input(f)).read();
 assert.equal(r.status,'REVIEW_REST_JOURNAL_READBACK_ONLY',JSON.stringify(r));assert.equal(r.head,a.receiptHash);assert.equal(r.phase,'PREPARED');assert.deepEqual(r.entries,[a]);assert.equal(f.calls.length,23);
});
test('attempt without confirmed outcome remains visible and nonauthorizing',async()=>{
 const f=fixture(),entries=[prepared(f)];
 for(const [phase,at,fields] of [['FROZEN',10,{fenceEvidenceHash:h('c'),zeroWrites:true}],['ARMED',11,{fenceEvidenceHash:h('c')}],['PROMOTION_ATTEMPTED',12,{}]]){const r=seal(context,entries,phase,t(at),fields);entries.push(r);f.objects.set(key(entries.length),canonical(r));}
 const r=await open(input(f)).read();assert.equal(r.status,'REVIEW_REST_JOURNAL_READBACK_ONLY',JSON.stringify(r));assert.equal(r.attemptOutcomeUnknown,true);for(const k of flags)assert.equal(r[k],false);
});
for(const [name,edit] of [
 ['truncated list',q=>{if(q.suffix==='/objects')q.data.result_info.is_truncated=true;}],
 ['missing explicit truncation flag',q=>{if(q.suffix==='/objects')delete q.data.result_info;}],
 ['cursor',q=>{if(q.suffix==='/objects')q.data.result_info.cursor='next';}],
 ['invalid cursor metadata',q=>{if(q.suffix==='/objects')q.data.result_info.cursor=false;}],
 ['partial list response',q=>{if(q.suffix==='/objects')return Response.json(q.data,{status:206});}],
 ['partial object response',q=>{if(q.body!==undefined)return new Response(q.body,{status:206,headers:q.headers});}],
 ['foreign key',q=>{if(q.suffix==='/objects')q.data.result[0].key='elsewhere/01.json';}],
 ['gap',q=>{if(q.suffix==='/objects')q.data.result[0].key=key(2);}],
 ['bad listed ETag',q=>{if(q.suffix==='/objects')q.data.result[0].etag='wrong';}],
 ['oversize listed object',q=>{if(q.suffix==='/objects')q.data.result[0].size=32769;}],
 ['duplicate slot',q=>{if(q.suffix==='/objects')q.data.result.push({...q.data.result[0]});}],
 ['HTTP denial',q=>{if(q.suffix==='/objects')return new Response('private error',{status:403});}],
 ['oversize list body',q=>{if(q.suffix==='/objects')return new Response('x'.repeat(65537));}],
 ['unquoted object ETag',q=>{if(q.body!==undefined)q.headers.etag=q.headers.etag.slice(1,-1);}],
 ['different object ETag',q=>{if(q.body!==undefined)q.headers.etag='"'+'f'.repeat(32)+'"';}],
 ['length mismatch',q=>{if(q.body!==undefined)q.headers['content-length']='1';}],
 ['oversize object body',q=>{if(q.body!==undefined)q.body='x'.repeat(32769);}],
 ['malformed UTF-8',q=>{if(q.body!==undefined)return new Response(new Uint8Array([0xc0,0x80]),{headers:{etag:q.headers.etag,'content-length':'2'}});}],
 ['late inventory drift',q=>{if(q.suffix==='/objects'&&q.lists===2)q.data.result[0].etag='e'.repeat(32);}],
 ['public perimeter',q=>{if(q.suffix==='/domains/managed')q.data.result.enabled=true;}],
 ['unlocked perimeter',q=>{if(q.suffix==='/lock')q.data.result.rules=[];}],
 ['late perimeter change',q=>{if(q.suffix==='/lock'&&q.locks>2)q.data.result.rules[0].id='different-lock';}]
])test('REST reader fails closed: '+name,async()=>{const f=fixture(edit);prepared(f);assertHold(await open(input(f)).read());});
test('noncanonical receipt bytes and mismatched original context hold',async()=>{
 const f=fixture();const a=prepared(f);f.objects.set(key(1),canonical(a)+'\n');assertHold(await open(input(f)).read());
 const g=fixture();prepared(g);assertHold(await open({...input(g),context:{...context,manifestHash:h('f')}}).read());
});
test('invalid context and credential are rejected before network; stale total read holds',async()=>{
 const f=fixture();assert.throws(()=>open({...input(f),context:{...context,windowId:'../x'}}));assert.throws(()=>open({...input(f),token:'bad token'}));assert.equal(f.calls.length,0);
 let n=0;assertHold(await open({...input(f),clock:()=>now+(n++>=4?121000:0)}).read());
});


test('observed provider empty envelope without result_info stays review only',async()=>{
 const f=fixture(q=>{if(q.suffix==='/objects')delete q.data.result_info;});
 const r=await open(input(f)).read();assert.equal(r.status,'REVIEW_REST_JOURNAL_READBACK_ONLY',JSON.stringify(r));assert.equal(r.head,null);assert.equal(r.entries.length,0);assert.equal(f.calls.filter(x=>x.suffix==='/objects').length,2);for(const k of flags)assert.equal(r[k],false);
});
for(const [name,info] of [['null',null],['empty object',{}],['truncated',{is_truncated:true}],['cursor',{is_truncated:false,cursor:'next'}],['delimited',{is_truncated:false,delimited:['other/']}],['array',[]]])
test('empty inventory rejects explicit incomplete metadata: '+name,async()=>{
 const f=fixture(q=>{if(q.suffix==='/objects')q.data.result_info=info;});assertHold(await open(input(f)).read());
});
test('missing pagination cannot hide late nonempty inventory',async()=>{
 const f=fixture(q=>{if(q.suffix==='/objects'){delete q.data.result_info;if(q.lists===2)q.data.result=[meta(key(1),canonical(seal(context,[],'PREPARED',t(9))))];}});
 assertHold(await open(input(f)).read());
});
