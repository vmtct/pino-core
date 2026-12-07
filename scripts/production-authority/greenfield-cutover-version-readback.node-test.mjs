import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {observeNonServingCandidateVersion, buildCandidateVersionMarker} from './greenfield-cutover-version-readback.mjs';

const core='a'.repeat(40), old='11111111-1111-1111-1111-111111111111', candidate='22222222-2222-2222-2222-222222222222', deployment='33333333-3333-3333-3333-333333333333';
const target={oldDb:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',candidateDb:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',media:'pino-media',memberMedia:'pino-member-media-cutover-pap1017',staffDocuments:'pino-staff-documents-cutover-pap1017',retainAllR2:true,legacyIdentityTransfer:false};
const manifest={kind:'PINO_GREENFIELD_RELEASE_MANIFEST_V1',mode:'GREENFIELD_CLEAN_CUTOVER',status:'IMMUTABLE_RELEASE_PLAN_REVIEW_ONLY',sourceManifest:{source:{core},predecessor:{version:old,deployment},target},releaseAuthorized:false,deployable:false,reopenAuthorized:false,rollbackAuthorized:false,deleteAuthorized:false};
const digest=createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
const runId=123456;
const marker={tag:'pap1017-'+core.slice(0,12)+'-'+runId,message:'PINO_GREENFIELD_CANDIDATE:'+core+':'+digest+':'+runId};
const d1=(id)=>({type:'d1',name:'DB',id});
const r2=(name,bucket_name)=>({type:'r2_bucket',name,bucket_name});
const base=[d1(target.oldDb),r2('MEDIA',target.media),r2('STAFF_DOCUMENTS','pino-staff-documents-prod')];
const next=[d1(target.candidateDb),r2('MEDIA',target.media),r2('MEMBER_MEDIA',target.memberMedia),r2('STAFF_DOCUMENTS',target.staffDocuments),{type:'plain_text',name:'APP_ENV',text:'production'},{type:'plain_text',name:'MEMBER_MEDIA_BUCKET_IDENTITY',text:target.memberMedia},{type:'plain_text',name:'PINO_GREENFIELD_INGRESS_MODE',text:'HOLD'}];
function transport({alter=x=>x,late=false}={}){
 let calls=[],depReads=0;
 const request=async input=>{
   calls.push(input);
   assert.equal(input.method,'GET');assert.equal(input.body,undefined);
   const path=input.path.replace('/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c','');
   let result;
   if(path==='/workers/scripts')result=[{id:'pino-core'}];
   else if(path.endsWith('/deployments')){depReads++;result={deployments:[{id:deployment,versions:[{version_id:late&&depReads>=3?candidate:old,percentage:100}]}]};}
   else if(path.endsWith('/subdomain'))result={enabled:false,previews_enabled:false};
   else if(path.endsWith('/versions/'+old))result={id:old,resources:{bindings:base}};
   else if(path.endsWith('/versions/'+candidate))result={id:candidate,annotations:{'workers/tag':marker.tag,'workers/message':marker.message},resources:{bindings:next}};
   else throw Error('unexpected path '+path);
   return {success:true,result:alter(result,path)};
 };
 return {request,calls};
}
const run=(t,overrides={})=>observeNonServingCandidateVersion({request:t.request,manifest,manifestSha256:digest,runId,versionId:candidate,...overrides});
test('exact candidate version, zero traffic and full live/preview perimeter read back; no release authority',async()=>{
 const t=transport();assert.deepEqual(buildCandidateVersionMarker({manifest,manifestSha256:digest,runId}),marker);
 const r=await run(t);assert.equal(r.status,'NON_SERVING_CANDIDATE_VERSION_VERIFIED');assert.equal(r.candidateTraffic,0);assert.equal(r.releaseAuthorized,false);assert.equal(r.reopenAuthorized,false);assert.equal(r.rollbackAuthorized,false);assert.equal(r.candidateVersion,candidate);assert.ok(t.calls.length>=9);
});
for(const [name,alter] of [
 ['wrong source marker',(r,p)=>p.endsWith(candidate)?{...r,annotations:{...r.annotations,'workers/message':'wrong'}}:r],
 ['legacy D1 binding',(r,p)=>p.endsWith(candidate)?{...r,resources:{bindings:[d1(target.oldDb),...next.slice(1)]}}:r],
 ['extra storage alias',(r,p)=>p.endsWith(candidate)?{...r,resources:{bindings:[...next,r2('EXTRA','pino-media')]}}:r],
 ['open candidate',(r,p)=>p.endsWith(candidate)?{...r,resources:{bindings:next.map(b=>b.name==='PINO_GREENFIELD_INGRESS_MODE'?{...b,text:'OPEN'}:b)}}:r],
 ['missing HOLD',(r,p)=>p.endsWith(candidate)?{...r,resources:{bindings:next.filter(b=>b.name!=='PINO_GREENFIELD_INGRESS_MODE')}}:r],
 ['wrong bucket',(r,p)=>p.endsWith(candidate)?{...r,resources:{bindings:next.map(b=>b.name==='MEMBER_MEDIA'?r2('MEMBER_MEDIA','pino-member-media-prod'):b)}}:r],
 ['preview enabled',(r,p)=>p.endsWith('/subdomain')?{...r,previews_enabled:true}:r],
 ['old storage drift',(r,p)=>p.endsWith(old)?{...r,resources:{bindings:[...base,r2('UNEXPECTED','pino-media')]}}:r],
]){
 test('HOLD: '+name,async()=>{const r=await run(transport({alter}));assert.equal(r.status,'HOLD');assert.equal(r.releaseAuthorized,false);});
}
test('HOLD: late serving drift',async()=>{assert.equal((await run(transport({late:true}))).status,'HOLD');});
test('HOLD before provider reads on bad manifest digest or predecessor reuse',async()=>{
 for(const o of [{manifestSha256:'0'.repeat(64)},{versionId:old}]){const t=transport();assert.equal((await run(t,o)).status,'HOLD');assert.equal(t.calls.length,0);}
});
