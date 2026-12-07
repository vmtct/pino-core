// PAP-1017 Production Preflight. Fresh candidate data, routes and dependency
// evidence shared by pre/post held promotion. Read-only; no live mutation.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {reviewGreenfieldV2CandidateRows,GREENFIELD_POST_REHEARSAL_V2_READ_SQL} from './greenfield-provider-observer.mjs';
import {collectGreenfieldDependencyReview} from './greenfield-dependency-review.mjs';
const account='952c3c8a236f8e4cbcf6ee10b86ad70c',prefix='/accounts/'+account;
const knownZone='48b2809afabf3d65d30f80f346126213';
const targetDb='b7c0f18c-afc2-4f2c-beed-949838d9bbfd';
const privateBuckets=['pino-member-media-cutover-pap1017','pino-staff-documents-cutover-pap1017','pino-media-cutover-pap1017'];
const retained='app-piner mytime pino-asset-publisher-assets pino-asset-publisher-state pino-media pino-media-cutover-pap1017 pino-media-staging pino-member-media-cutover-pap1017 pino-member-media-prod pino-member-media-staging pino-staff-documents-cutover-pap1017 pino-staff-documents-prod pino-staff-documents-staging pino-tos toppi toppi-staging'.split(' ');
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const id=/^[a-f0-9]{32}$/;
const hex=/^[a-f0-9]{64}$/;
const check=(ok,reason)=>{if(!ok)throw Error('CUTOVER_'+reason);};
const get=async(request,path,query)=>{const r=await request({method:'GET',path,...(query?{query}:{})});check(r?.success===true,'LIVE_PROVIDER_READ_HOLD');return r;};
const unique=rows=>new Set(rows).size===rows.length;
export async function observeCutoverRoutes({request}={}){
 const allZones=async()=>{
  const r=await get(request,'/zones',{'account.id':account,page:1,per_page:50});
  check(Array.isArray(r.result)&&r.result.length>0&&r.result.length<=50&&r.result_info?.total_count===r.result.length&&
   r.result_info?.page===1&&r.result.every(z=>id.test(z.id)&&z.account?.id===account)&&unique(r.result.map(z=>z.id))&&
   r.result.some(z=>z.id===knownZone),'ROUTE_ZONE_INVENTORY_HOLD');
  return r.result.map(z=>z.id).sort();
 };
 const zones=await allZones(),d=await get(request,prefix+'/workers/domains');
 check(Array.isArray(d.result)&&d.result.length<=100&&d.result.every(x=>typeof x.service==='string'&&typeof x.hostname==='string')&&
  (!d.result_info||(d.result_info.total_count===d.result.length&&!d.result_info.cursor))&&d.result.every(x=>x.service!=='pino-core'),'PUBLIC_CORE_DOMAIN_HOLD');
 const routes=await Promise.all(zones.map(async zone=>{
  const r=await get(request,'/zones/'+zone+'/workers/routes');
  check(Array.isArray(r.result)&&r.result.length<=1000&&r.result.every(x=>typeof x.id==='string'&&typeof x.pattern==='string'&&(x.script===null||x.script===undefined||typeof x.script==='string'))&&
   unique(r.result.map(x=>x.id))&&(!r.result_info||(r.result_info.total_count===r.result.length&&!r.result_info.cursor))&&r.result.every(x=>x.script!=='pino-core'),'PUBLIC_CORE_ROUTE_HOLD');
  return {zone,routes:r.result.map(x=>({id:x.id,pattern:x.pattern,script:x.script??null})).sort((a,b)=>a.id.localeCompare(b.id))};
 }));
 const sub=(await get(request,prefix+'/workers/scripts/pino-core/subdomain')).result;
 check(sub?.enabled===false&&sub.previews_enabled===false&&equal(zones,await allZones()),'ROUTE_PERIMETER_DRIFT');
 return {zones,domains:d.result.map(x=>({service:x.service,hostname:x.hostname,environment:x.environment??null})).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))),routes,workersDev:false,previews:false};
}
export async function observeCutoverCandidateData({request,migrationNames}={}){
 const [dbs,buckets,media]=await Promise.all([
  get(request,prefix+'/d1/database',{page:1,per_page:100}),
  get(request,prefix+'/r2/buckets',{per_page:100}),
  get(request,prefix+'/r2/buckets/pino-media/domains/custom')
 ]);
 check(Array.isArray(dbs.result)&&dbs.result_info?.page===1&&dbs.result_info.total_count===dbs.result.length&&
  unique(dbs.result.map(x=>x.uuid))&&dbs.result.some(x=>x.uuid===targetDb&&x.name==='pino-core-cutover-20261127-pap1017')&&
  dbs.result.some(x=>x.uuid==='2f26900d-ffa0-40aa-9d4e-01b72eb4bd71'&&x.name==='pino-core-prod'),'LIVE_DATABASE_IDENTITY_HOLD');
 const names=buckets.result?.buckets?.map(x=>x.name);
 check(Array.isArray(names)&&unique(names)&&buckets.result_info?.total_count===names.length&&!buckets.result_info.cursor&&retained.every(n=>names.includes(n)),'LIVE_RETAINED_BUCKET_HOLD');
 check(media.result?.domains?.filter(x=>x.domain==='assets.pinohouse.art'&&x.enabled===true&&x.status?.ssl==='active'&&x.status?.ownership==='active').length===1,'LIVE_PUBLIC_MEDIA_HOLD');
 const privateState=await Promise.all(privateBuckets.map(async name=>{
  const [objects,domains,managed]=await Promise.all([
   get(request,prefix+'/r2/buckets/'+name+'/objects',{per_page:1}),get(request,prefix+'/r2/buckets/'+name+'/domains/custom'),get(request,prefix+'/r2/buckets/'+name+'/domains/managed')]);
  check(Array.isArray(objects.result)&&objects.result.length===0&&!objects.result_info?.cursor&&!objects.result_info?.is_truncated&&
   Array.isArray(domains.result?.domains)&&domains.result.domains.length===0&&managed.result?.enabled===false,'LIVE_PRIVATE_BUCKET_HOLD');
  return {name,empty:true,private:true};
 }));
 const q=await request({method:'POST',path:prefix+'/d1/database/'+targetDb+'/query',body:{sql:GREENFIELD_POST_REHEARSAL_V2_READ_SQL}});
 const data=reviewGreenfieldV2CandidateRows(q,migrationNames);
 return {candidateDb:targetDb,...data,privateState,bucketNames:[...names].sort(),publicMediaDomainActive:true};
}
export async function collectCutoverLiveProof({attempt,manifest,request,api,migrationNames,readback,now=Date.now}={}){
 check(attempt?.manifestSha256===hash(manifest)&&attempt.coreSha===manifest.sourceManifest.source.core&&attempt.ingressMode==='HOLD'&&
  manifest.cutover.operationalExclusivityAssurance==='FOUNDER'&&manifest.cutover.sharedEffectSafetyRequired===true&&
  readback?.manifestSha256===attempt.manifestSha256&&readback.candidateVersion===attempt.candidateVersion&&
  readback.ingressMode==='HOLD'&&readback.liveAndPreviewPerimeterObserved===true&&
  (readback.status==='NON_SERVING_CANDIDATE_VERSION_VERIFIED'&&readback.candidateTraffic===0||
   readback.status==='SERVING_HELD_CANDIDATE_VERIFIED'&&readback.candidateTraffic===100),'LIVE_HELD_VERSION_HOLD');
 const [data,routes]=await Promise.all([observeCutoverCandidateData({request,migrationNames}),observeCutoverRoutes({request})]);
 const dependency=await collectGreenfieldDependencyReview({manifest,api,request,accountId:account,now});
 const {evidenceHash,observedAt,...dependencyStable}=dependency;
 // The producer hashes insertion-ordered JSON before adding evidenceHash.
 const {evidenceHash:reported,...original}=dependency;
 check(dependency.status==='REVIEW_DEPENDENCY_OBSERVATIONS_ONLY'&&dependency.manifestSha256===attempt.manifestSha256&&reported===hash(original),'LIVE_DEPENDENCY_HOLD');
 return {kind:'PINO_GREENFIELD_CUTOVER_LIVE_PROOF_V1',status:'CUTOVER_LIVE_PROOF_VERIFIED',manifestSha256:attempt.manifestSha256,
  coreSha:attempt.coreSha,candidateVersion:attempt.candidateVersion,predecessor:attempt.predecessor,ingressMode:'HOLD',
  candidateState:'POST_REHEARSAL_V2',operationalExclusivityAssurance:'FOUNDER',providerPerimeterVerified:true,dependencyEvidenceVerified:true,
  // Runtime guard verified for exact source, held mode independently read back;
  // no claim of exhaustive historical object retention or legacy nonaccess.
  sharedEffectsBlocked:true,candidateDataVerified:true,routesVerified:true,candidateDataSha256:hash(data),routesSha256:hash(routes),dependencySha256:hash(dependencyStable)};
}
