// PAP-2098 — bounded release-window recovery decision. Pure, offline, no deploy or D1 writer.
// Inputs must be independently observed and sealed by the existing protected CD lane.
// A changed deployment, uncertain transaction or stale observation is never a rollback receipt.
const hex=(v,n)=>typeof v==="string"&&new RegExp("^[0-9a-f]{"+n+"}$").test(v);
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const stamp=v=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const hold=reason=>({action:"HOLD_RECONCILE",reason});
export function decideWindowRecovery(plan,observed,now){
 if(!plan||!observed||plan.environment!=="staging"||observed.environment!=="staging")return hold("STAGING_ONLY");
 if(!hex(plan.sourceSha,40)||!hex(plan.previousSourceSha,40)||plan.sourceSha===plan.previousSourceSha||
 !uuid(plan.previousVersion)||!uuid(plan.cleanVersion)||!uuid(plan.admittedVersion)||
 new Set([plan.previousVersion,plan.cleanVersion,plan.admittedVersion]).size!==3||
 !hex(plan.preSnapshotDigest,64)||!hex(plan.postSnapshotDigest,64)||plan.preSnapshotDigest===plan.postSnapshotDigest||
 !/^PAP-2098#[0-9]+$/.test(plan.approvalReceipt)||!hex(plan.approvedDigest,64)||
 !stamp(plan.startedAt)||!stamp(plan.deadline)||!stamp(now)||
 Date.parse(plan.deadline)<=Date.parse(plan.startedAt)||Date.parse(plan.deadline)-Date.parse(plan.startedAt)>900000)
 return hold("INVALID_WINDOW_PLAN");
 if(!stamp(observed.observedAt)||Date.parse(observed.observedAt)>Date.parse(now)||
 Date.parse(now)-Date.parse(observed.observedAt)>30000||observed.independentReadback!==true||
 observed.mainSha!==plan.sourceSha||observed.trafficPercent!==100||
 observed.activeSourceSha!==plan.sourceSha||
 ![plan.cleanVersion,plan.admittedVersion].includes(observed.activeVersion))
 return hold("SOURCE_SERVING_OR_OBSERVATION_DRIFT");
 if(observed.snapshotDigest===plan.postSnapshotDigest&&observed.auditCount===2&&observed.registryRevisionCount===1&&
 observed.auditApprovalReceipt===plan.approvalReceipt&&observed.auditSnapshotDigest===plan.approvedDigest&&
 observed.founderRevision===1&&observed.revision2Rows===0){
  if(observed.activeVersion===plan.cleanVersion&&observed.admissionBindingAbsent===true)return {action:"TERMINAL_COMMITTED_CLEAN"};
  return {action:"RESTORE_SAME_SOURCE_CLEAN_VERSION",version:plan.cleanVersion};
 }
 if(observed.snapshotDigest!==plan.preSnapshotDigest||observed.auditCount!==0||observed.registryRevisionCount!==0||
 observed.founderRevision!==1||observed.revision2Rows!==0||observed.commitInFlight!==false)
 return hold("TRANSACTION_STATE_UNCERTAIN");
 if(Date.parse(now)<Date.parse(plan.startedAt))return hold("WINDOW_NOT_STARTED");
 if(Date.parse(now)<Date.parse(plan.deadline)&&observed.abortRequested!==true)return {action:"WAIT_WITHIN_WINDOW"};
 // Disarm first, then independently prove the admission-free version is serving,
 // the prior request is drained, and exact predecessor ACL/audit remain unchanged.
 if(observed.activeVersion!==plan.cleanVersion||observed.admissionBindingAbsent!==true)
  return {action:"DISARM_SAME_SOURCE_CLEAN_VERSION_AND_RECONCILE",version:plan.cleanVersion};
 if(observed.admissionDrainVerified!==true)return hold("ADMISSION_DRAIN_UNPROVEN");
 return {action:"RESTORE_PRE_CUTOVER_VERSION",version:plan.previousVersion};
}

// Compatibility fence for ordinary protected CD, not cutover authorization.
export function ordinaryReleaseCompatible(rows){
 if(!Array.isArray(rows)||rows.length!==1)return false;
 const r=rows[0];
 return r?.success===true&&r.meta?.served_by_primary===true&&r.meta?.changed_db===false&&r.meta?.changes===0&&r.meta?.rows_written===0&&
  Array.isArray(r.results)&&r.results.length===1&&
  r.results[0]?.shared_identity===1&&r.results[0]?.legacy_grants===0;
}
