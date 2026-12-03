import test from 'node:test';
import assert from 'node:assert/strict';
import {collectGreenfieldProviderObservation as collect} from './greenfield-provider-observer.mjs';
const accountId='952c3c8a236f8e4cbcf6ee10b86ad70c',expectedSourceSha='a'.repeat(40);
const live='2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',candidate='b7c0f18c-afc2-4f2c-beed-949838d9bbfd',stage='a1eb92f1-66b8-4f03-a01b-73dfec1480f4';
const ver='1'.repeat(8)+'-1111-1111-1111-'+'1'.repeat(12),dep=ver;
const liveBindings=[{name:'DB',type:'d1',id:live},{name:'MEDIA',type:'r2_bucket',bucket_name:'pino-media'},{name:'STAFF_DOCUMENTS',type:'r2_bucket',bucket_name:'pino-staff-documents-prod'}];
const buckets='app-piner mytime pino-asset-publisher-assets pino-asset-publisher-state pino-media pino-media-cutover-pap1017 pino-media-staging pino-member-media-cutover-pap1017 pino-member-media-prod pino-member-media-staging pino-staff-documents-cutover-pap1017 pino-staff-documents-prod pino-staff-documents-staging pino-tos toppi toppi-staging'.split(' ');
function fixture(change=x=>x){
 const calls=[],ok=(result,extra={})=>({success:true,result,...extra});
 const request=async arg=>{
  calls.push(arg);const p=arg.path.replace('/accounts/'+accountId,'');
  let r;
  if(p==='/workers/scripts')r=ok(['pino-core','pino-core-dev','pino-core-staging'].map(id=>({id})));
  else if(p==='/d1/database')r=ok([{uuid:live,name:'pino-core-prod'},{uuid:candidate,name:'pino-core-cutover-20261127-pap1017'},{uuid:stage,name:'pino-core-staging'}],{result_info:{page:1,total_count:3}});
  else if(p==='/r2/buckets')r=ok({buckets:buckets.map(name=>({name}))},{result_info:{total_count:buckets.length}});
  else if(p.endsWith('/deployments'))r=ok({deployments:[{id:dep,versions:[{version_id:ver,percentage:100}]}]});
  else if(p==='/workers/scripts/pino-core/versions/'+ver)r=ok({id:ver,resources:{bindings:liveBindings}});
  else if(p==='/workers/scripts/pino-core-staging/versions/'+ver)r=ok({id:ver,resources:{bindings:[{name:'DB',type:'d1',id:stage}]},annotations:{'workers/message':'staging sha='+expectedSourceSha+' run=1'}});
  else if(p==='/workers/scripts/pino-core/settings')r=ok({bindings:liveBindings});
  else if(p==='/workers/scripts/pino-core-dev/settings')r=ok({bindings:[{name:'MEDIA',type:'r2_bucket',bucket_name:'pino-media'}]});
  else if(p==='/workers/scripts/pino-core-staging/settings')r=ok({bindings:[{name:'DB',type:'d1',id:stage}]});
  else if(p==='/workers/scripts/pino-core/subdomain')r=ok({enabled:false,previews_enabled:false});
  else if(p==='/r2/buckets/pino-media/domains/custom')r=ok({domains:[{domain:'assets.pinohouse.art',enabled:true,status:{ssl:'active',ownership:'active'}}]});
  else if(p.endsWith('/objects'))r=ok([]);
  else if(p.endsWith('/domains/custom'))r=ok({domains:[]});
  else if(p.endsWith('/domains/managed'))r=ok({enabled:false});
  else if(p.endsWith('/time_travel/bookmark'))r=ok({bookmark:'fixture-bookmark'});
  else if(p.endsWith('/query')){const row=results=>({success:true,results,meta:{changes:0,changed_db:false}});r=ok([row([{name:'0001_a.sql'}]),row([{quick_check:'ok'}]),row([]),...Array.from({length:21},()=>row([{n:0}]))]);}
  else throw Error('unexpected path');
  return change({arg,p,r:structuredClone(r)}).r;
 };
 return {request,calls};
}
test('fixed provider reads only; outputs observation and no authority or historical-retention claim',async()=>{
 const f=fixture(),r=await collect({accountId,expectedSourceSha,request:f.request});
 assert.equal(r.status,'PROVIDER_SNAPSHOT_ONLY',JSON.stringify(r.reasons));assert.equal(r.stagingServing.sourceMatches,true);
 assert.equal(r.workerSettingsCount,3);assert.equal(r.workerSettingsTargetRefs.length,0);assert.equal(Object.keys(r.counts).length,20);
 assert.ok(f.calls.every(c=>c.method==='GET'||(c.method==='POST'&&c.path.endsWith('/'+candidate+'/query')&&c.body.sql.split(';').every(s=>/^\s*(SELECT |PRAGMA |$)/.test(s)))));
 for(const k of ['releaseAuthorized','deployable','rollbackAuthorized','deleteAuthorized','activeVersionsOfAllWorkersVerified','historicalObjectRetentionVerified','writerFenceVerified'])assert.equal(r[k],false);
});
for(const [name,mutate] of [
 ['candidate reference',x=>{if(x.p.endsWith('/pino-core-dev/settings'))x.r.result.bindings.push({name:'DB',type:'d1',id:candidate});}],
 ['missing retained bucket',x=>{if(x.p==='/r2/buckets'){x.r.result.buckets.pop();x.r.result_info.total_count--;}}],
 ['incomplete D1 inventory',x=>{if(x.p==='/d1/database')x.r.result_info.total_count++;}],
 ['serving version drift',x=>{if(x.p==='/workers/scripts/pino-core/versions/'+ver)x.r.result.resources.bindings[0].id=candidate;}],
 ['private exposure',x=>{if(x.p.endsWith('/domains/managed'))x.r.result.enabled=true;}],
 ['private nonempty',x=>{if(x.p.endsWith('/objects'))x.r.result.push({key:'fixture'});}],
 ['nonblank',x=>{if(x.p.endsWith('/query'))x.r.result[3].results[0].n=1;}],
 ['query writes',x=>{if(x.p.endsWith('/query'))x.r.result[3].meta.changed_db=true;}],
 ['permission failure',x=>{if(x.p==='/workers/scripts')x.r.success=false;}],
 ['missing settings',x=>{if(x.p.endsWith('/pino-core-dev/settings'))delete x.r.result.bindings;}],
 ['late traffic split',x=>{if(x.p==='/workers/scripts/pino-core/deployments')x.r.result.deployments[0].versions[0].percentage=50;}]
])test('provider observer fails closed: '+name,async()=>{const f=fixture(x=>{mutate(x);return x;});const r=await collect({accountId,expectedSourceSha,request:f.request});assert.equal(r.status,'HOLD');assert.equal(r.releaseAuthorized,false);});
test('stale staging serving identity stays explicit, no claim exact source',async()=>{const f=fixture(x=>{if(x.p.includes('pino-core-staging/versions/'))x.r.result.annotations['workers/message']='staging sha='+'b'.repeat(40)+' run=1';return x;});const r=await collect({accountId,expectedSourceSha,request:f.request});assert.equal(r.status,'PROVIDER_SNAPSHOT_ONLY');assert.equal(r.stagingServing.sourceMatches,false);assert.equal(r.releaseAuthorized,false);});
