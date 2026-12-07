// PAP-1017 Production Preflight. Real local service-binding dispatch against
// the actual Core module. No provider credentials, proxy or public listener.
import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

const calls={
 AfterschoolPinBffControlPlane:'executePrivate',AiDataProposalControlPlane:'snapshot',BoAccessControlPlane:'execute',
 DisplayRuntimeControlPlane:'context',FamilyProgramSummaryControlPlane:'readStudentProgramSummary',FounderControlPlane:'execute',
 HoChecklistControlPlane:'executeWithStaffPassword',HoEditorialControlPlane:'executeWithStaffPassword',
 HoPinoriaItemControlPlane:'executeWithStaffPassword',HoWorldControlPlane:'executeWithStaffPassword',
 ParentMemberControlPlane:'fetch',PinerHandoffControlPlane:'issueToppiParentHandoff',PinoriaTvControlPlane:'snapshot',
 PrivatePortfolioReaderControlPlane:'execute',PublicOpenStudioControlPlane:'fetch',PublicWebCmsControlPlane:'fetch',
 StaffPasswordControlPlane:'login',StaffRegistrationControlPlane:'listCenters',ToppiRewardControlPlane:'readPlsBalance',
 TosLearningControlPlane:'execute',WebsiteSyntheticIntakeControlPlane:'fetch',WorkforceControlPlane:'execute',
 WorkforceNetworkPresenceControlPlane:'heartbeat',ZaloOaOperationsControlPlane:'execute',
};
test('actual Workerd named service binding dispatch denies held Core before handler; OPEN and legacy dispatch normally',async()=>{
 const bundle=(await build({entryPoints:['src/index.ts'],bundle:true,write:false,format:'esm',platform:'node',target:'es2022',external:['cloudflare:*','workerd:*']})).outputFiles[0].text;
 const base={modules:true,compatibilityDate:'2026-08-13',compatibilityFlags:['nodejs_compat'],outboundService:'deny-network'};
 const candidate='pino-member-media-cutover-pap1017';
 const bindings=Object.fromEntries(Object.keys(calls).map((entrypoint,i)=>['B'+i,{name:'held-core',entrypoint}]));
 bindings.OPEN={name:'open-core',entrypoint:'WebsiteSyntheticIntakeControlPlane'};
 bindings.LEGACY={name:'legacy-core',entrypoint:'WebsiteSyntheticIntakeControlPlane'};
 bindings.HELD_HTTP='held-core';
 const caller=String.raw`export default {async fetch(req,env) {
  const cases=JSON.parse(`+JSON.stringify(JSON.stringify(Object.entries(calls)))+`);
  const results=[];
  for(let i=0;i<cases.length;i++){
   const [name,method]=cases[i];
   try {
    const b=env['B'+i];
    const value=method==='fetch'?await b.fetch('https://local.invalid/'):await b[method]();
    results.push({name,unexpected:typeof value});
   } catch(e){results.push({name,error:String(e?.message??e)});}
  }
  const http=await env.HELD_HTTP.fetch('https://local.invalid/',{method:'POST'});
  return Response.json({results,http:{status:http.status,body:await http.json()},
   open:(await env.OPEN.fetch('https://local.invalid/')).status,
   legacy:(await env.LEGACY.fetch('https://local.invalid/')).status});
 }};`;
 const runtime=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:0,workers:[
  {...base,name:'caller',script:caller,serviceBindings:bindings},
  {...base,name:'held-core',script:bundle,bindings:{APP_ENV:'production',MEMBER_MEDIA_BUCKET_IDENTITY:candidate,PINO_GREENFIELD_INGRESS_MODE:'HOLD'}},
  {...base,name:'open-core',script:bundle,bindings:{APP_ENV:'production',MEMBER_MEDIA_BUCKET_IDENTITY:candidate,PINO_GREENFIELD_INGRESS_MODE:'OPEN'}},
  {...base,name:'legacy-core',script:bundle,bindings:{APP_ENV:'production'}},
  {...base,name:'deny-network',outboundService:undefined,script:'export default {fetch(){return new Response(null,{status:502})}};'}
 ]}));
 try{
  const response=await runtime.dispatchFetch('http://127.0.0.1/');
  assert.equal(response.status,200);
  const out=await response.json();
  assert.equal(out.results.length,Object.keys(calls).length);
  for(const row of out.results)assert.match(row.error??'',/PINO_GREENFIELD_INGRESS_HOLD/,row.name+': '+JSON.stringify(row));
  assert.deepEqual(out.http,{status:503,body:{error:{code:'PINO_GREENFIELD_INGRESS_HOLD'}}});
  assert.equal(out.open,404);assert.equal(out.legacy,404);
 }finally{await runtime.dispose();}
});
