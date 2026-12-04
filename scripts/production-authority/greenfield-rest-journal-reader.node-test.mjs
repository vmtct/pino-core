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


import {openS3GreenfieldJournalWriter as openWriter} from './greenfield-s3-journal-writer.mjs';
import {createHmac} from 'node:crypto';
const s3Host='952c3c8a236f8e4cbcf6ee10b86ad70c.r2.cloudflarestorage.com';
const accessKeyId='a'.repeat(32),secretAccessKey='b'.repeat(64),writerNow=Date.parse(t(12));
function writerFixture({change,put,sequence=1}={}){
 const f=fixture(change),puts=[];
 const fetchImpl=async(url,options)=>{
  const v=new URL(url);
  if(v.hostname!==s3Host)return f.fetchImpl(url,options);
  assert.equal(v.origin,'https://'+s3Host);assert.equal(v.search,'');assert.equal(options.method,'PUT');assert.equal(options.redirect,'error');
  const k=v.pathname.slice('/pino-q1-journal-pap1017/'.length);
  assert.equal(v.pathname,'/pino-q1-journal-pap1017/'+key(sequence));assert.equal(options.headers['if-none-match'],'*');
  assert.equal(options.headers.host,s3Host);assert.equal(options.headers['content-type'],'application/json');
  assert.equal(options.headers['x-amz-date'],'20261204T001200Z');
  const body=options.body,bodyHash=createHash('sha256').update(body).digest('hex');
  assert.equal(options.headers['x-amz-content-sha256'],bodyHash);
  const signed='content-type;host;if-none-match;x-amz-content-sha256;x-amz-date';
  const canonicalRequest='PUT\n'+v.pathname+'\n\ncontent-type:application/json\nhost:'+s3Host+'\nif-none-match:*\nx-amz-content-sha256:'+bodyHash+'\nx-amz-date:20261204T001200Z\n\n'+signed+'\n'+bodyHash;
  const requestHash=createHash('sha256').update(canonicalRequest).digest('hex');
  let signingKey=Buffer.from('AWS4'+secretAccessKey);
  for(const item of ['20261204','auto','s3','aws4_request'])signingKey=createHmac('sha256',signingKey).update(item).digest();
  const sig=createHmac('sha256',signingKey).update('AWS4-HMAC-SHA256\n20261204T001200Z\n20261204/auto/s3/aws4_request\n'+requestHash).digest('hex');
  assert.equal(options.headers.authorization,'AWS4-HMAC-SHA256 Credential='+accessKeyId+'/20261204/auto/s3/aws4_request, SignedHeaders='+signed+', Signature='+sig);
  puts.push({key:k,body});
  if(put)return put(f,k,body);
  if(f.objects.has(k))return new Response(null,{status:412});
  f.objects.set(k,body);return new Response(null,{status:200,headers:{etag:'"'+meta(k,body).etag+'"'}});
 };
 return {...f,puts,fetchImpl};
}
const writerReceipt=()=>seal(context,[],'PREPARED',t(12));
async function writerInput(f){
 const initial=await open({...input(f),clock:()=>writerNow}).read();
 assert.equal(initial.status,'REVIEW_REST_JOURNAL_READBACK_ONLY',JSON.stringify(initial));
 return {context,restToken:token,accessKeyId,secretAccessKey,expectedPolicyDigest:initial.policyDigest,fetchImpl:f.fetchImpl,clock:()=>writerNow};
}
test('S3 conditional create signs exact bytes and scope, then independently reads full chain',async()=>{
 const f=writerFixture(),w=openWriter(await writerInput(f)),r=writerReceipt();
 assert.deepEqual(Object.keys(w),['appendIfHead']);
 const result=await w.appendIfHead(null,r);
 assert.equal(result.status,'REVIEW_S3_JOURNAL_APPENDED_ONLY',JSON.stringify(result));assert.equal(result.head,r.receiptHash);
 assert.equal(f.puts.length,1);assert.deepEqual(result.entries,[r]);for(const k of flags)assert.equal(result[k],false);
});
test('S3 conditional conflict never retries',async()=>{
 const f=writerFixture({put:()=>new Response(null,{status:412})}),w=openWriter(await writerInput(f));
 const result=await w.appendIfHead(null,writerReceipt());assertHold(result);assert.equal(result.reason,'JOURNAL_S3_CONDITIONAL_CREATE_CONFLICT');assert.equal(f.puts.length,1);
});
for(const [name,put] of [
 ['locked or ambiguous 409',()=>new Response(null,{status:409})],
 ['unknown timeout',()=>{throw Error(secretAccessKey);}],
 ['committed then connection lost',(f,k,body)=>{f.objects.set(k,body);throw Error('connection lost');}],
 ['missing persisted object',(f,k,body)=>new Response(null,{status:200,headers:{etag:'"'+meta(k,body).etag+'"'}})],
 ['unexpected ETag',(f,k,body)=>{f.objects.set(k,body);return new Response(null,{status:200,headers:{etag:'"'+h('f')+'"'}});}]
])test('S3 holds uncertain outcome without retry: '+name,async()=>{
 const f=writerFixture({put}),w=openWriter(await writerInput(f)),result=await w.appendIfHead(null,writerReceipt());
 assertHold(result);assert.equal(result.reason,'JOURNAL_S3_APPEND_OUTCOME_UNKNOWN');assert.equal(f.puts.length,1);assert.ok(!JSON.stringify(result).includes(secretAccessKey));
});
test('S3 refuses mismatched head, policy, invalid credentials, stale window and tampered receipt before PUT',async()=>{
 const f=writerFixture(),p=await writerInput(f);
 assert.throws(()=>openWriter({...p,accessKeyId:'invalid'}));
 assert.throws(()=>openWriter({...p,context:{...context,windowId:'../other'}}));
 assertHold(await openWriter(p).appendIfHead(h('a'),writerReceipt()));
 assertHold(await openWriter({...p,expectedPolicyDigest:h('f')}).appendIfHead(null,writerReceipt()));
 assertHold(await openWriter({...p,clock:()=>Date.parse(t(31))}).appendIfHead(null,writerReceipt()));
 assertHold(await openWriter(p).appendIfHead(null,{...writerReceipt(),receiptHash:h('c')}));
 assert.equal(f.puts.length,0);
});

test('S3 compare-head appends the next slot and never overwrites a previous receipt',async()=>{
 const f=writerFixture({sequence:2}),a=seal(context,[],'PREPARED',t(11));
 f.objects.set(key(1),canonical(a));
 const w=openWriter(await writerInput(f)),b=seal(context,[a],'FROZEN',t(12),{fenceEvidenceHash:h('c'),zeroWrites:true});
 const result=await w.appendIfHead(a.receiptHash,b);
 assert.equal(result.status,'REVIEW_S3_JOURNAL_APPENDED_ONLY',JSON.stringify(result));
 assert.deepEqual(result.entries,[a,b]);assert.equal(f.objects.get(key(1)),canonical(a));
 assert.equal(f.puts.length,1);assert.equal(f.puts[0].key,key(2));
 assertHold(await w.appendIfHead(a.receiptHash,b));assert.equal(f.puts.length,1);
});
test('two competing S3 create-only appends cannot both succeed or replace the first',async()=>{
 const f=writerFixture(),p=await writerInput(f),a=writerReceipt();
 const b=seal(context,[],'PREPARED',new Date(writerNow-1000).toISOString());
 const results=await Promise.all([openWriter(p).appendIfHead(null,a),openWriter(p).appendIfHead(null,b)]);
 assert.equal(results.filter(r=>r.status==='REVIEW_S3_JOURNAL_APPENDED_ONLY').length,1);
 assert.equal(results.filter(r=>r.status==='HOLD').length,1);
 assert.equal(f.objects.size,1);assert.equal(JSON.parse(f.objects.get(key(1))).receiptHash,results.find(r=>r.status==='REVIEW_S3_JOURNAL_APPENDED_ONLY').head);
});
test('S3 post-write policy drift remains unknown without replay',async()=>{
 let drift=false;
 const f=writerFixture({change:q=>{if(drift&&q.suffix==='/lock')q.data.result.rules[0].id='other-lock';},put:(f,k,body)=>{f.objects.set(k,body);drift=true;return new Response(null,{status:200,headers:{etag:'"'+meta(k,body).etag+'"'}});}});
 const result=await openWriter(await writerInput(f)).appendIfHead(null,writerReceipt());
 assertHold(result);assert.equal(result.reason,'JOURNAL_S3_APPEND_OUTCOME_UNKNOWN');assert.equal(f.puts.length,1);
});
