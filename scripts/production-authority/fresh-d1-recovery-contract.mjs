// PAP-1017: offline classification only. Independent evidence must be verified elsewhere.
// Never authorizes release, rollback, data changes, or traffic.
import {decideProductionRollback} from '../core-production-release-fence.mjs';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const sha=/^[0-9a-f]{40}$/;
const hash=/^[0-9a-f]{64}$/;
const valid=(re,x)=>typeof x==='string'&&re.test(x);
const same=(a,b)=>typeof a==='string'&&a===b;
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
export function classifyFreshD1Recovery(plan,observed){return classifyRecovery(plan,observed,false);}
export function classifyFullGreenfieldRecovery(plan,observed){return classifyRecovery(plan,observed,true);}
const bucket=/^[a-z0-9][a-z0-9-]{1,62}$/;
function sameBindings(a,b,keys){return obj(a)&&obj(b)&&Object.keys(a).length===keys.length&&Object.keys(b).length===keys.length&&keys.every(k=>valid(bucket,a[k])&&same(a[k],b[k]));}
function classifyRecovery(plan, observed, greenfield) {
  const result=(status,reason)=>({status,reason,rollbackAuthorized:false,releaseAuthorized:false});
  const hold=reason=>result('HOLD',reason);
  if(!obj(plan)||!obj(observed))return hold('INVALID_INPUT');
  const p=plan,o=observed;
  if(p.mode!==(greenfield?'FULL_GREENFIELD':'FRESH_D1')||o.mode!==p.mode)return hold('MODE_MISMATCH');
  if(greenfield){
    const old=p.oldVersionR2,next=p.candidateVersionR2;
    if(p.mediaBindingPolicy!=='RETAIN_PUBLIC_MEDIA'||o.mediaBindingPolicy!==p.mediaBindingPolicy||p.retainAllR2!==true||o.retainAllR2!==true||o.deletedBucketCount!==0||o.deletedObjectCount!==0)return hold('GREENFIELD_RETENTION_OR_POLICY_DRIFT');
    if(!sameBindings(old,o.oldVersionR2,['MEDIA','STAFF_DOCUMENTS'])||!sameBindings(next,o.candidateVersionR2,['MEDIA','MEMBER_MEDIA','STAFF_DOCUMENTS'])||next.MEDIA!==old.MEDIA||new Set([old.MEDIA,old.STAFF_DOCUMENTS,next.MEMBER_MEDIA,next.STAFF_DOCUMENTS]).size!==4)return hold('GREENFIELD_R2_BINDING_DRIFT');
  }
  if(!valid(sha,p.sourceSha)||!same(o.sourceSha,p.sourceSha))return hold('SOURCE_DRIFT');
  if(![p.oldDb,p.candidateDb,p.oldVersion,p.oldDeploymentId,p.candidateVersion,o.currentDeploymentId,o.currentVersion].every(x=>valid(uuid,x))||
     p.oldDb===p.candidateDb||p.oldVersion===p.candidateVersion||
     !same(o.oldVersionDb,p.oldDb)||!same(o.candidateVersionDb,p.candidateDb))return hold('BINDING_OR_BASELINE_DRIFT');
  if(typeof p.candidateMarker!=='string'||!p.candidateMarker.trim()||!same(o.candidateMarker,p.candidateMarker)||
     (o.candidateDeploymentId!=null&&!valid(uuid,o.candidateDeploymentId))||
     (o.previousDeploymentId!=null&&!valid(uuid,o.previousDeploymentId)))return hold('OWNERSHIP_METADATA_INVALID');
  const decision=decideProductionRollback({oldDeploymentId:p.oldDeploymentId,oldVersion:p.oldVersion,
    candidateVersion:p.candidateVersion,candidateDeploymentId:o.candidateDeploymentId,
    candidateMarker:p.candidateMarker,currentDeploymentId:o.currentDeploymentId,currentVersion:o.currentVersion,
    currentMarker:o.currentMarker,previousDeploymentId:o.previousDeploymentId});
  if(decision==='REFUSE'||o.activeTraffic!==100)return hold('TRAFFIC_OWNERSHIP_UNPROVEN');
  if(o.promotionAttempted===false&&decision==='NOOP'&&same(o.activeDb,p.oldDb)){
    if(greenfield&&!sameBindings(p.oldVersionR2,o.activeVersionR2,['MEDIA','STAFF_DOCUMENTS']))return hold('GREENFIELD_ACTIVE_R2_DRIFT');
    return result(greenfield?'REVIEW_FULL_GREENFIELD_BASELINE_ONLY':'BASELINE_OBSERVED_ONLY','NO_TRAFFIC_CHANGE_PROVEN');
  }
  if(o.promotionAttempted!==true||decision!=='RESTORE'||!same(o.activeDb,p.candidateDb)||!same(o.currentMarker,p.candidateMarker))return hold('POST_ATTEMPT_STATE_UNRESOLVED');
  const q=o.writeEvidence;
  // Unknown, incomplete, or changed data is never an automatic rollback case.
  if(!obj(q)||!valid(hash,p.writeFenceEvidenceHash)||!same(q.hash,p.writeFenceEvidenceHash)||
     !same(q.sourceSha,p.sourceSha)||!same(q.candidateDb,p.candidateDb)||
     !same(q.oldDb,p.oldDb)||!same(q.candidateDeploymentId,o.currentDeploymentId)||
     q.coversAllWriters!==true||q.continuouslyQuiesced!==true||q.fenceStillActive!==true||
     q.candidateAcceptedWrites!==0||q.oldAcceptedWrites!==0||q.laterWriteAuthorization!==false)
     return hold('WRITE_FREE_RECOVERY_UNPROVEN');
  if(greenfield&&(!sameBindings(p.candidateVersionR2,o.activeVersionR2,['MEDIA','MEMBER_MEDIA','STAFF_DOCUMENTS'])||q.mode!==p.mode||q.mediaBindingPolicy!==p.mediaBindingPolicy||q.acceptedMediaWrites!==0||q.unknownWriters!==0||q.acceptedExternalEffects!==0||q.deletedBucketCount!==0||q.deletedObjectCount!==0))return hold('GREENFIELD_MEDIA_OR_EFFECT_RECOVERY_UNPROVEN');
  return result(greenfield?'REVIEW_FULL_GREENFIELD_RESTORE_ONLY':'REVIEW_RESTORE_ONLY','OWNED_TRAFFIC_AND_WRITE_FREE_EVIDENCE_CONSISTENT');
}
