import test from "node:test";
import assert from "node:assert/strict";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry.ts";
import { permissionRegistryRevision } from "../src/modules/access-control/application/permission-registry-revision.ts";
import { CAMERA_IDENTITY, cameraIdentityEvidence, verifyCameraKeySet, verifyCameraIdentityReceipt } from "./pap1432-camera-registry-evidence.ts";

const source = PERMISSION_REGISTRY;
const diary = "piner.post.diary.compose";
const all = source.map(p => p.key);
const before = all.filter(k => k !== CAMERA_IDENTITY && k !== diary);
test("exact-one hypothetical camera delta preserves absent diary and uses subset revision", async () => {
  const p = await cameraIdentityEvidence(source, before);
  assert.equal(p.outcome, "CAMERA_ABSENT_EXACT_ONE_PLAN");
  assert.deepEqual(p.otherMissing, [diary]);
  assert.equal(p.expectedAfter.length, before.length + 1);
  assert.equal(p.expectedAfter.includes(diary), false);
  assert.equal(p.expectedAfterSubsetRevision, await permissionRegistryRevision(source.filter(x => x.key !== diary)));
  assert.notEqual(p.expectedAfterSubsetRevision, p.sourceRevision);
  assert.equal(p.writes, 0);
  assert.equal(p.authorization, false);
  verifyCameraKeySet(p, [...before, CAMERA_IDENTITY]);
});
test("both missing and extra sibling materialization fail exact key delta", async () => {
  const p = await cameraIdentityEvidence(source, before);
  assert.throws(() => verifyCameraKeySet(p, before), /KEY_DELTA/);
  assert.throws(() => verifyCameraKeySet(p, all), /KEY_DELTA/);
  assert.throws(() => verifyCameraKeySet(p, [...p.expectedAfter, p.expectedAfter[0]]), /DUPLICATE/);
});
test("unknown historical identity remains inert and preserved", async () => {
  const p = await cameraIdentityEvidence(source, [...before, "legacy.synthetic"]);
  assert.deepEqual(p.inertUnknown, ["legacy.synthetic"]);
  assert.equal(p.expectedAfter.includes("legacy.synthetic"), true);
  assert.throws(() => verifyCameraKeySet(p, p.expectedAfter.filter(k => k !== "legacy.synthetic")), /KEY_DELTA/);
});
test("already-present requires readback only and no addition", async () => {
  const p = await cameraIdentityEvidence(source, [...before, CAMERA_IDENTITY]);
  assert.equal(p.outcome, "CAMERA_PRESENT_READBACK_ONLY");
  assert.deepEqual(p.before, p.expectedAfter);
  assert.equal(p.beforeSubsetRevision, p.expectedAfterSubsetRevision);
});
test("wrong camera definition, duplicate source and missing baseline rejected", async () => {
  await assert.rejects(cameraIdentityEvidence(source.map(p => p.key === CAMERA_IDENTITY ? {...p, allowedScopes:["GLOBAL","CENTER"]} : p), before), /DEFINITION_DRIFT/);
  await assert.rejects(cameraIdentityEvidence(source.filter(p => p.key !== CAMERA_IDENTITY), before), /DEFINITION_DRIFT/);
  await assert.rejects(cameraIdentityEvidence([...source, source[0]], before), /DUPLICATE/);
  await assert.rejects(cameraIdentityEvidence(source, before.filter(k => k !== "staff.timekeeping.view")), /ATTENDANCE_IDENTITY/);
});
test("all keys materialized is readback only and full source revision", async () => {
  const p = await cameraIdentityEvidence(source, all);
  assert.equal(p.outcome, "CAMERA_PRESENT_READBACK_ONLY");
  assert.deepEqual(p.otherMissing, []);
  assert.equal(p.expectedAfterSubsetRevision, p.sourceRevision);
});


const receiptSha = "a".repeat(40);
async function sampleReceipt() {
  const plan = await cameraIdentityEvidence(source, before);
  const digest = {oldIdentities:"1".repeat(64),roles:"2".repeat(64),grants:"3".repeat(64),assignments:"4".repeat(64)};
  const requestId = "00000000-0000-4000-8000-000000000001", at = "2026-01-01T00:00:00.000Z";
  const receipt = {sourceSha:receiptSha,observedKeys:plan.expectedAfter,inserted:source.find(p=>p.key===CAMERA_IDENTITY),
    before:digest,after:{...digest},revision:{hash:plan.expectedAfterSubsetRevision,sourceCount:plan.sourceCount,previousCount:plan.before.length,newCount:plan.expectedAfter.length,addedKeys:[CAMERA_IDENTITY],requestId,at},
    audit:{requestId,at,environment:"staging",action:"ACCESS_PERMISSION_REGISTRY_CHANGED",actorType:"system",sourceSha:receiptSha,registryRevision:plan.expectedAfterSubsetRevision,addedKeys:[CAMERA_IDENTITY],roleGrantsPerformed:false}};
  return {plan,receipt};
}
test("full synthetic receipt binds exact key, subset revision and unchanged ACL snapshots", async () => {
  const {plan,receipt}=await sampleReceipt();
  assert.deepEqual(verifyCameraIdentityReceipt(plan,receiptSha,receipt),{outcome:"EXACT_CAMERA_IDENTITY_RECEIPT_CONSISTENT",authorization:false});
});
test("wrong source, target metadata or key delta rejected",async()=>{
  const {plan,receipt}=await sampleReceipt();
  assert.throws(()=>verifyCameraIdentityReceipt(plan,"b".repeat(40),receipt),/SOURCE_MISMATCH/);
  assert.throws(()=>verifyCameraIdentityReceipt(plan,receiptSha,{...receipt,inserted:{...receipt.inserted,allowedScopes:["GLOBAL"]}}),/DEFINITION_MISMATCH/);
  assert.throws(()=>verifyCameraIdentityReceipt(plan,receiptSha,{...receipt,observedKeys:[...receipt.observedKeys,diary]}),/KEY_DELTA/);
});
test("old identity, role, grant or assignment digest drift rejected",async()=>{
  const {plan,receipt}=await sampleReceipt();
  for(const k of Object.keys(receipt.after)) assert.throws(()=>verifyCameraIdentityReceipt(plan,receiptSha,{...receipt,after:{...receipt.after,[k]:"f".repeat(64)}}),/INVARIANCE_MISMATCH/);
});
test("full-source revision, wrong counts or sibling audit fail closed",async()=>{
  const {plan,receipt}=await sampleReceipt();
  for(const revision of [{...receipt.revision,hash:plan.sourceRevision},{...receipt.revision,newCount:plan.expectedAfter.length+1},{...receipt.revision,addedKeys:[CAMERA_IDENTITY,diary]}]) assert.throws(()=>verifyCameraIdentityReceipt(plan,receiptSha,{...receipt,revision}),/REVISION_MISMATCH/);
  for(const audit of [{...receipt.audit,requestId:"foreign"},{...receipt.audit,environment:"production"},{...receipt.audit,addedKeys:[diary]},{...receipt.audit,roleGrantsPerformed:true},{...receipt.audit,sourceSha:"b".repeat(40)}]) assert.throws(()=>verifyCameraIdentityReceipt(plan,receiptSha,{...receipt,audit}),/AUDIT_MISMATCH/);
});
test("already-present plan cannot be treated as newly inserted",async()=>{
  const {receipt}=await sampleReceipt();
  const present=await cameraIdentityEvidence(source,receipt.observedKeys);
  assert.throws(()=>verifyCameraIdentityReceipt(present,receiptSha,receipt),/READBACK_ONLY/);
});
