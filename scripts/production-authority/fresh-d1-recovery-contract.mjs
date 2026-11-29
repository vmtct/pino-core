// PAP-1017: offline classification only. Independent evidence must be verified elsewhere.
// Never authorizes release, rollback, data changes, or traffic.
import {decideProductionRollback} from '../core-production-release-fence.mjs';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const sha=/^[0-9a-f]{40}$/;
const hash=/^[0-9a-f]{64}$/;
const valid=(re,x)=>typeof x==='string'&&re.test(x);
const same=(a,b)=>typeof a==='string'&&a===b;
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
export function classifyFreshD1Recovery(plan, observed) {
  const result=(status,reason)=>({status,reason,rollbackAuthorized:false,releaseAuthorized:false});
  const hold=reason=>result('HOLD',reason);
  if(!obj(plan)||!obj(observed))return hold('INVALID_INPUT');
  const p=plan,o=observed;
  if(p.mode!=='FRESH_D1'||o.mode!==p.mode)return hold('MODE_MISMATCH');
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
  if(o.promotionAttempted===false&&decision==='NOOP'&&same(o.activeDb,p.oldDb))return result('BASELINE_OBSERVED_ONLY','NO_TRAFFIC_CHANGE_PROVEN');
  if(o.promotionAttempted!==true||decision!=='RESTORE'||!same(o.activeDb,p.candidateDb)||!same(o.currentMarker,p.candidateMarker))return hold('POST_ATTEMPT_STATE_UNRESOLVED');
  const q=o.writeEvidence;
  // Unknown, incomplete, or changed data is never an automatic rollback case.
  if(!obj(q)||!valid(hash,p.writeFenceEvidenceHash)||!same(q.hash,p.writeFenceEvidenceHash)||
     !same(q.sourceSha,p.sourceSha)||!same(q.candidateDb,p.candidateDb)||
     !same(q.oldDb,p.oldDb)||!same(q.candidateDeploymentId,o.currentDeploymentId)||
     q.coversAllWriters!==true||q.continuouslyQuiesced!==true||q.fenceStillActive!==true||
     q.candidateAcceptedWrites!==0||q.oldAcceptedWrites!==0||q.laterWriteAuthorization!==false)
     return hold('WRITE_FREE_RECOVERY_UNPROVEN');
  return result('REVIEW_RESTORE_ONLY','OWNED_TRAFFIC_AND_WRITE_FREE_EVIDENCE_CONSISTENT');
}
