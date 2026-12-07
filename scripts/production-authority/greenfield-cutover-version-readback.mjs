// PAP-1017 Production Preflight. Independent readback of an uploaded,
// non-serving Core version. Never uploads, promotes, reopens or restores.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { observeBootstrapPerimeter } from './greenfield-protected-bootstrap.mjs';

const prefix='/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c/workers/scripts/pino-core';
const sha=/^[a-f0-9]{40}$/, hash=/^[a-f0-9]{64}$/, uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const fixedTarget=Object.freeze({oldDb:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',candidateDb:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',media:'pino-media',memberMedia:'pino-member-media-cutover-pap1017',staffDocuments:'pino-staff-documents-cutover-pap1017',retainAllR2:true,legacyIdentityTransfer:false});
const noAuthority=Object.freeze({releaseAuthorized:false,reopenAuthorized:false,rollbackAuthorized:false,deleteAuthorized:false,deployable:false});
const check=(ok,reason)=>{if(!ok)throw Error(reason);};
const valid=(re,x)=>typeof x==='string'&&re.test(x);
function manifestContext({manifest,manifestSha256,runId}){
 check(manifest?.kind==='PINO_GREENFIELD_RELEASE_MANIFEST_V1'&&manifest.mode==='GREENFIELD_CLEAN_CUTOVER'&&manifest.status==='IMMUTABLE_RELEASE_PLAN_REVIEW_ONLY'&&Object.keys(noAuthority).every(k=>manifest[k]===false),'CUTOVER_MANIFEST_INVALID');
 check(valid(hash,manifestSha256)&&createHash('sha256').update(JSON.stringify(manifest)).digest('hex')===manifestSha256,'CUTOVER_MANIFEST_DIGEST_DRIFT');
 const {source,predecessor,target}=manifest.sourceManifest??{};
 check(valid(sha,source?.core)&&valid(uuid,predecessor?.version)&&valid(uuid,predecessor?.deployment)&&equal(target,fixedTarget)&&Number.isSafeInteger(runId)&&runId>0,'CUTOVER_TARGET_OR_RUN_INVALID');
 return {source,predecessor,target};
}
export function buildCandidateVersionMarker(input){
 const {source}=manifestContext(input);
 return {tag:'pap1017-'+source.core.slice(0,12)+'-'+input.runId,message:'PINO_GREENFIELD_CANDIDATE:'+source.core+':'+input.manifestSha256+':'+input.runId};
}
function checkStorage(detail,id,expected){
 check(detail?.id===id&&Array.isArray(detail.resources?.bindings),'CUTOVER_VERSION_IDENTITY_UNPROVEN');
 const all=detail.resources.bindings;
 check(all.every(b=>typeof b?.name==='string'&&b.name.length>0&&typeof b.type==='string')&&new Set(all.map(b=>b.name)).size===all.length,'CUTOVER_BINDING_NAMES_INVALID');
 const rows=all.filter(b=>b.type==='d1'||b.type==='r2_bucket');
 check(rows.length===Object.keys(expected).length&&rows.every(b=>Object.hasOwn(expected,b.name)&&b.type===(b.name==='DB'?'d1':'r2_bucket')&&(b.type==='d1'?(b.id??b.database_id):b.bucket_name)===expected[b.name]),'CUTOVER_VERSION_STORAGE_DRIFT');
}
async function observeCandidateVersion({request,manifest,manifestSha256,runId,versionId,deploymentId=null,deploymentMarker=null}={}){
 try{
   const {source,predecessor,target}=manifestContext({manifest,manifestSha256,runId});
   const marker=buildCandidateVersionMarker({manifest,manifestSha256,runId});
   check(typeof request==='function'&&valid(uuid,versionId)&&versionId!==predecessor.version,'CUTOVER_VERSION_INVALID');
   const serving=deploymentId!==null;
   check(serving?(valid(uuid,deploymentId)&&deploymentId!==predecessor.deployment&&typeof deploymentMarker==='string'&&deploymentMarker.startsWith('PINO_GREENFIELD_HELD_PROMOTION:'+source.core+':'+manifestSha256+':'+runId+':')&&valid(uuid,deploymentMarker.split(':').at(-1))):deploymentMarker===null,'CUTOVER_DEPLOYMENT_ID_INVALID');
   const expected=serving?{deployment:deploymentId,version:versionId}:predecessor;
   const get=async suffix=>{const r=await request({method:'GET',path:prefix+suffix});check(r?.success===true,'CUTOVER_PROVIDER_READ_FAILED');return r.result;};
   const verifyCore=async()=>{
     const [deployments,subdomain,oldVersion,newVersion]=await Promise.all([get('/deployments'),get('/subdomain'),get('/versions/'+predecessor.version),get('/versions/'+versionId)]);
     const current=deployments?.deployments?.[0];
     check(current?.id===expected.deployment&&Array.isArray(current.versions)&&current.versions.length===1&&current.versions[0].version_id===expected.version&&current.versions[0].percentage===100&&(!serving||current.annotations?.['workers/message']===deploymentMarker),'CUTOVER_SERVING_DEPLOYMENT_DRIFT');
     check(subdomain?.enabled===false&&subdomain.previews_enabled===false,'CUTOVER_PREVIEW_PERIMETER_DRIFT');
     checkStorage(oldVersion,predecessor.version,{DB:target.oldDb,MEDIA:target.media,STAFF_DOCUMENTS:'pino-staff-documents-prod'});
     checkStorage(newVersion,versionId,{DB:target.candidateDb,MEDIA:target.media,MEMBER_MEDIA:target.memberMedia,STAFF_DOCUMENTS:target.staffDocuments});
     const bindings=newVersion.resources.bindings;
     const variable=(name,text)=>bindings.some(b=>b.name===name&&b.type==='plain_text'&&b.text===text);
     check(variable('APP_ENV','production')&&variable('MEMBER_MEDIA_BUCKET_IDENTITY',target.memberMedia)&&variable('PINO_GREENFIELD_INGRESS_MODE','HOLD'),'CUTOVER_VERSION_INGRESS_HOLD_DRIFT');
     check(newVersion.annotations?.['workers/tag']===marker.tag&&newVersion.annotations?.['workers/message']===marker.message,'CUTOVER_VERSION_MARKER_DRIFT');
   };
   await verifyCore();
   // Use the existing bounded, independently read live/preview census. A
   // candidate exposed through another active Worker also invalidates readback.
   await observeBootstrapPerimeter({request,plan:{predecessor,target},...(serving?{heldServing:expected}:{})});
   await verifyCore();
   return {kind:'PINO_GREENFIELD_CUTOVER_VERSION_READBACK_V1',status:serving?'SERVING_HELD_CANDIDATE_VERIFIED':'NON_SERVING_CANDIDATE_VERSION_VERIFIED',coreSha:source.core,manifestSha256,runId,predecessor,candidateVersion:versionId,candidateTraffic:serving?100:0,...(serving?{deploymentId,deploymentMarker}:{}),ingressMode:'HOLD',marker,storage:{DB:target.candidateDb,MEDIA:target.media,MEMBER_MEDIA:target.memberMedia,STAFF_DOCUMENTS:target.staffDocuments},liveAndPreviewPerimeterObserved:true,...noAuthority};
 }catch(e){
   return {kind:'PINO_GREENFIELD_CUTOVER_VERSION_READBACK_V1',status:'HOLD',reason:typeof e?.message==='string'&&/^(CUTOVER|BOOTSTRAP)_[A-Z0-9_]+$/.test(e.message)?e.message:'CUTOVER_VERSION_READBACK_FAILED',...noAuthority};
 }
}

export async function observeNonServingCandidateVersion(input){return observeCandidateVersion({...input,deploymentId:null,deploymentMarker:null});}
export async function observeServingHeldCandidateVersion(input){
 if(!valid(uuid,input?.deploymentId)||typeof input?.deploymentMarker!=='string')return {status:'HOLD',reason:'CUTOVER_DEPLOYMENT_ID_INVALID',...noAuthority};
 return observeCandidateVersion(input);
}
