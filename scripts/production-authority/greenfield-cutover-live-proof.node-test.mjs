import test from 'node:test';
import assert from 'node:assert/strict';
import {observeCutoverCandidateData,observeCutoverRoutes} from './greenfield-cutover-live-proof.mjs';
import {GREENFIELD_CANDIDATE_BLANK_TABLES,GREENFIELD_POST_REHEARSAL_V2_READ_SQL} from './greenfield-provider-observer.mjs';
const account='952c3c8a236f8e4cbcf6ee10b86ad70c',prefix='/accounts/'+account,zone='48b2809afabf3d65d30f80f346126213';
const names='app-piner mytime pino-asset-publisher-assets pino-asset-publisher-state pino-media pino-media-cutover-pap1017 pino-media-staging pino-member-media-cutover-pap1017 pino-member-media-prod pino-member-media-staging pino-staff-documents-cutover-pap1017 pino-staff-documents-prod pino-staff-documents-staging pino-tos toppi toppi-staging'.split(' ');
const migrations=['0001_a.sql','0002_b.sql'];
function fixture(change=()=>{}){
 const request=async a=>{
  let result,info;
  if(a.path==='/zones'){assert.deepEqual(a.query,{'account.id':account,page:1,per_page:50});result=[{id:zone,account:{id:account}}];info={page:1,total_count:1};}
  else if(a.path===prefix+'/workers/domains')result=[{service:'pino-team-os',hostname:'team.invalid'}];
  else if(a.path==='/zones/'+zone+'/workers/routes')result=[{id:'fixture',pattern:'team.invalid/*',script:'pino-team-os'}];
  else if(a.path.endsWith('/subdomain'))result={enabled:false,previews_enabled:false};
  else if(a.path===prefix+'/d1/database'){result=[{uuid:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',name:'pino-core-cutover-20261127-pap1017'},{uuid:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',name:'pino-core-prod'}];info={page:1,total_count:2};}
  else if(a.path===prefix+'/r2/buckets'){result={buckets:names.map(name=>({name}))};info={total_count:names.length};}
  else if(a.path.endsWith('/pino-media/domains/custom'))result={domains:[{domain:'assets.pinohouse.art',enabled:true,status:{ssl:'active',ownership:'active'}}]};
  else if(a.path.endsWith('/objects'))result=[];
  else if(a.path.endsWith('/domains/custom'))result={domains:[]};
  else if(a.path.endsWith('/domains/managed'))result={enabled:false};
  else if(a.path.endsWith('/query')){
   assert.equal(a.method,'POST');assert.deepEqual(a.body,{sql:GREENFIELD_POST_REHEARSAL_V2_READ_SQL});
   const row=results=>({success:true,results,meta:{changes:0,changed_db:false}});
   const counts={access_users:7,access_roles:7,access_role_assignments:7,access_staff_password_credentials:7,persons:6,centers:1,workforce_staff_members:6,workforce_staff_registration_requests:6,access_bootstrap_state:1};
   result=[row(migrations.map(name=>({name}))),row([{quick_check:'ok'}]),row([]),...GREENFIELD_CANDIDATE_BLANK_TABLES.map(n=>row([{n:counts[n]??0}])),row([{n:0}]),row([{approved_center:1,active_founder:1,retired_fixtures:6,active_grants:1,active_staff:0,open_sessions:0,external_identities:0}])];
  }else throw Error('unexpected '+a.path);
  const r={success:true,result,...(info?{result_info:info}:{})};change(a,r);return r;
 };
 return {request,migrationNames:migrations};
}
test('candidate v2 data and private buckets verified independently from serving deployment',async()=>{const r=await observeCutoverCandidateData(fixture());assert.equal(r.checks.retired_fixtures,6);assert.equal(r.privateState.length,3);assert.deepEqual(r.ledger,migrations);});
for(const [name,change] of [['count drift',(a,r)=>{if(a.path.endsWith('/query'))r.result[3].results[0].n=8;}],['write',(a,r)=>{if(a.path.endsWith('/query'))r.result[3].meta.changed_db=true;}],['objects',(a,r)=>{if(a.path.endsWith('/objects'))r.result.push({key:'x'});}],['public media',(a,r)=>{if(a.path.endsWith('/pino-media/domains/custom'))r.result.domains=[];}]])test('candidate HOLD '+name,async()=>assert.rejects(observeCutoverCandidateData(fixture(change))));
test('all account zones and zero direct Core routes/domains, preview disabled',async()=>{const r=await observeCutoverRoutes(fixture());assert.deepEqual(r.zones,[zone]);assert.equal(r.routes.length,1);assert.equal(r.workersDev,false);});
for(const [name,change] of [['zone incomplete',(a,r)=>{if(a.path==='/zones')r.result_info.total_count=2;}],['Core route',(a,r)=>{if(a.path.endsWith('/workers/routes'))r.result[0].script='pino-core';}],['Core domain',(a,r)=>{if(a.path.endsWith('/workers/domains'))r.result[0].service='pino-core';}],['preview',(a,r)=>{if(a.path.endsWith('/subdomain'))r.result.previews_enabled=true;}]])test('route HOLD '+name,async()=>assert.rejects(observeCutoverRoutes(fixture(change))));
