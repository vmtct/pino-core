// PAP-1017 Production Preflight: read-only uncertain-outcome reconciliation.
// Receipts must first be independently obtained from the original protected
// issue/run; this module never creates a version, deployment or rollback.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {buildCandidateVersionMarker,observeNonServingCandidateVersion,observeServingHeldCandidateVersion} from './greenfield-cutover-version-readback.mjs';
const prefix='/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c/workers/scripts/pino-core';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{64}$/;
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const flags=Object.freeze({productionHold:true,releaseAuthorized:false,reopenAuthorized:false,rollbackAuthorized:false,retryAuthorized:false,deleteAuthorized:false});
const check=(ok,reason)=>{if(!ok)throw Error('RECOVERY_'+reason);};
export async function reviewHeldCutoverRecovery({manifest,manifestSha256,runId,uploadAttempt,promotionAttempt,request}={}){
 let versionId=null,observedDeployment=null;
 const result=(status,reason,extra={})=>({kind:'PINO_GREENFIELD_HELD_RECOVERY_V1',status,reason,versionId,observedDeployment,...extra,...flags});
 try{
  const marker=buildCandidateVersionMarker({manifest,manifestSha256,runId}),p=manifest.sourceManifest.predecessor,coreSha=manifest.sourceManifest.source.core;
  check(typeof request==='function'&&uploadAttempt?.manifestSha256===manifestSha256&&uploadAttempt.coreSha===coreSha&&uploadAttempt.runId===runId&&
   equal(uploadAttempt.marker,marker)&&hex.test(uploadAttempt.authorizationBodySha256??'')&&Number.isSafeInteger(uploadAttempt.issueNumber)&&uploadAttempt.issueNumber>0&&
   uploadAttempt.bundleSha256===manifest.sourceManifest.artifacts.producer.bundleDigest&&uploadAttempt.configSha256===manifest.sourceManifest.artifacts.producer.configDigest,'UPLOAD_ARM_DRIFT');
  if(promotionAttempt!==undefined){
   check(promotionAttempt?.kind==='PINO_GREENFIELD_HELD_PROMOTION_ATTEMPT_V1'&&promotionAttempt.manifestSha256===manifestSha256&&promotionAttempt.coreSha===coreSha&&
    promotionAttempt.runId===runId&&promotionAttempt.issueNumber===uploadAttempt.issueNumber&&promotionAttempt.authorizationBodySha256===uploadAttempt.authorizationBodySha256&&
    equal(promotionAttempt.predecessor,p)&&uuid.test(promotionAttempt.candidateVersion??'')&&promotionAttempt.ingressMode==='HOLD'&&
    promotionAttempt.marker?.startsWith('PINO_GREENFIELD_HELD_PROMOTION:'+coreSha+':'+manifestSha256+':'+runId+':')&&uuid.test(promotionAttempt.marker.split(':').at(-1)),
   'PROMOTION_ARM_DRIFT');
  }
  const get=async(suffix,query)=>{const r=await request({method:'GET',path:prefix+suffix,...(query?{query}:{})});check(r?.success===true,'PROVIDER_READ_HOLD');return r;};
  const deployment=async()=>{
   const rows=(await get('/deployments')).result?.deployments,active=rows?.[0];
   check(Array.isArray(rows)&&rows.length>0&&uuid.test(active?.id??'')&&active.versions?.length===1&&active.versions[0].percentage===100&&uuid.test(active.versions[0].version_id),'TRAFFIC_UNPROVEN');
   return {active,previous:rows[1]??null};
  };
  const first=await deployment();observedDeployment=first.active.id;
  // Enumerate every bounded version page, not just the newest successful entry.
  const ids=new Set(),matches=[];
  for(let page=1;page<=100;page++){
   const r=await get('/versions',{page}),rows=r.result?.items,info=r.result_info;
   check(Array.isArray(rows)&&rows.length<=50&&rows.every(x=>uuid.test(x.id)&&!ids.has(x.id))&&new Set(rows.map(x=>x.id)).size===rows.length,'VERSION_INVENTORY_HOLD');
   for(const x of rows){ids.add(x.id);if(x.annotations?.['workers/tag']===marker.tag||x.annotations?.['workers/message']===marker.message)matches.push(x);}
   if(info?.total_count!==undefined){
    check(Number.isSafeInteger(info.total_count)&&info.total_count>=ids.size,'VERSION_INVENTORY_HOLD');
    if(ids.size===info.total_count)break;
   }else if(rows.length<50)break;
   check(page<100&&rows.length>0,'VERSION_INVENTORY_HOLD');
  }
  check(matches.length<=1,'DUPLICATE_CANDIDATE_MARKER');
  if(matches.length===0)return result('HOLD','UPLOAD_OUTCOME_UNRESOLVED');
  const match=matches[0];versionId=match.id;
  check(match.annotations?.['workers/tag']===marker.tag&&match.annotations?.['workers/message']===marker.message&&versionId!==p.version&&
   (!promotionAttempt||promotionAttempt.candidateVersion===versionId),'CANDIDATE_MARKER_DRIFT');
  const active=first.active,activeVersion=active.versions[0].version_id;
  let readback,status;
  if(active.id===p.deployment&&activeVersion===p.version){
   readback=await observeNonServingCandidateVersion({request,manifest,manifestSha256,runId,versionId});
   check(readback.status==='NON_SERVING_CANDIDATE_VERSION_VERIFIED','NON_SERVING_READBACK_HOLD');
   status='EXACT_NON_SERVING_CANDIDATE_OBSERVED';
  }else{
   check(promotionAttempt&&activeVersion===versionId&&active.annotations?.['workers/message']===promotionAttempt.marker&&
    first.previous?.id===p.deployment&&equal(first.previous.versions,[{version_id:p.version,percentage:100}]),'PROMOTION_OWNERSHIP_UNPROVEN');
   readback=await observeServingHeldCandidateVersion({request,manifest,manifestSha256,runId,versionId,deploymentId:active.id,deploymentMarker:promotionAttempt.marker});
   check(readback.status==='SERVING_HELD_CANDIDATE_VERIFIED','HELD_SERVING_READBACK_HOLD');
   status='EXACT_HELD_SERVING_CANDIDATE_OBSERVED';
  }
  check(equal(first,await deployment()),'LATE_DEPLOYMENT_DRIFT');
  return result(status,'INDEPENDENT_READBACK_ONLY',{manifestSha256,runId,readback,uploadAttemptSha256:hash(uploadAttempt),promotionAttemptSha256:promotionAttempt?hash(promotionAttempt):null,
   next:'RECONCILE_ORIGINAL_ATTEMPT_AND_PROVE_NO_OPERATIONAL_WRITES_BEFORE_ANY_RESTORE; SEPARATE_AUTHORITY_REQUIRED'});
 }catch(e){return result('HOLD',/^RECOVERY_[A-Z0-9_]+$/.test(e?.message??'')?e.message:'RECOVERY_UNCERTAIN_HOLD');}
}
