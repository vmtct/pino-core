import test from "node:test";
import assert from "node:assert/strict";
import {decideWindowRecovery as decide} from "./pap2098-release-window.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const plan={environment:"staging",sourceSha:"a".repeat(40),previousSourceSha:"b".repeat(40),previousVersion:id(1),cleanVersion:id(2),admittedVersion:id(3),preSnapshotDigest:"1".repeat(64),postSnapshotDigest:"2".repeat(64),approvalReceipt:"PAP-2098#1",approvedDigest:"3".repeat(64),startedAt:"2026-11-17T00:00:00.000Z",deadline:"2026-11-17T00:15:00.000Z"};
const now="2026-11-17T00:15:00.000Z";
const pre={environment:"staging",observedAt:now,independentReadback:true,mainSha:plan.sourceSha,activeSourceSha:plan.sourceSha,trafficPercent:100,activeVersion:plan.admittedVersion,snapshotDigest:plan.preSnapshotDigest,auditCount:0,registryRevisionCount:0,founderRevision:1,revision2Rows:0,commitInFlight:false};
const post={...pre,snapshotDigest:plan.postSnapshotDigest,auditCount:2,registryRevisionCount:1,auditApprovalReceipt:plan.approvalReceipt,auditSnapshotDigest:plan.approvedDigest};
const drained={...pre,activeVersion:plan.cleanVersion,admissionBindingAbsent:true,admissionDrainVerified:true};
test("expired exact prestate abort disarms before predecessor restore",()=>{
 assert.deepEqual(decide(plan,pre,now),{action:"DISARM_SAME_SOURCE_CLEAN_VERSION_AND_RECONCILE",version:plan.cleanVersion});
 assert.equal(decide(plan,{...drained,admissionDrainVerified:false},now).action,"HOLD_RECONCILE");
 assert.deepEqual(decide(plan,drained,now),{action:"RESTORE_PRE_CUTOVER_VERSION",version:plan.previousVersion});
});
test("confirmed commit always cleans same-source version, never old",()=>assert.deepEqual(decide(plan,post,now),{action:"RESTORE_SAME_SOURCE_CLEAN_VERSION",version:plan.cleanVersion}));
test("same-source cleanup only terminal with absent binding",()=>{
 assert.equal(decide(plan,{...post,activeVersion:plan.cleanVersion,admissionBindingAbsent:true},now).action,"TERMINAL_COMMITTED_CLEAN");
 assert.equal(decide(plan,{...post,activeVersion:plan.cleanVersion,admissionBindingAbsent:false},now).action,"RESTORE_SAME_SOURCE_CLEAN_VERSION");
});
test("active window does not implicitly authorize a transaction",()=>{
 const at="2026-11-17T00:02:00.000Z",facts={...pre,observedAt:at};
 assert.equal(decide(plan,facts,at).action,"WAIT_WITHIN_WINDOW");
 assert.equal(decide(plan,{...facts,abortRequested:true},at).action,"DISARM_SAME_SOURCE_CLEAN_VERSION_AND_RECONCILE");
});
test("ambiguous receipt/inflight/partial changes never restore legacy",()=>{
 for(const x of [{auditCount:1},{registryRevisionCount:1},{commitInFlight:true},{commitInFlight:undefined},{snapshotDigest:"4".repeat(64)},{founderRevision:2},{revision2Rows:1}])assert.equal(decide(plan,{...pre,...x},now).action,"HOLD_RECONCILE");
 for(const x of [{auditCount:1},{auditApprovalReceipt:"PAP-2098#2"},{auditSnapshotDigest:"4".repeat(64)},{registryRevisionCount:0},{revision2Rows:1}])assert.equal(decide(plan,{...post,...x},now).action,"HOLD_RECONCILE");
});
test("drift, wrong environment, stale and split traffic fail closed",()=>{
 for(const x of [{environment:"production"},{mainSha:plan.previousSourceSha},{activeSourceSha:plan.previousSourceSha},{activeVersion:id(4)},{trafficPercent:50},{independentReadback:false},{observedAt:"2026-11-17T00:14:29.000Z"}])assert.equal(decide(plan,{...pre,...x},now).action,"HOLD_RECONCILE");
});
test("unreviewed, overlong or malformed plan fails closed",()=>{
 for(const x of [{environment:"production"},{approvalReceipt:"unreviewed"},{deadline:"2026-11-17T00:15:01.000Z"},{previousVersion:plan.cleanVersion},{postSnapshotDigest:plan.preSnapshotDigest}])assert.equal(decide({...plan,...x},pre,now).action,"HOLD_RECONCILE");
});

test("ordinary CD accepts compatible ACL, not predecessor or unknown state",async()=>{
 const {ordinaryReleaseCompatible:compatible}=await import("./pap2098-release-window.mjs");
 const row={success:true,meta:{served_by_primary:true,changed_db:false,changes:0,rows_written:0},results:[{shared_identity:1,legacy_grants:0}]};
 assert.equal(compatible([row]),true);
 for(const result of [{shared_identity:0,legacy_grants:2},{shared_identity:1,legacy_grants:2},{shared_identity:0,legacy_grants:0},{shared_identity:2,legacy_grants:0}])
  assert.equal(compatible([{...row,results:[result]}]),false);
 for(const invalid of [null,[],[row,row],[{...row,success:false}],[{...row,meta:{changes:1,rows_written:0}}],[{...row,meta:{changes:0}}],[{...row,results:[]}]])
  assert.equal(compatible(invalid),false);
});
