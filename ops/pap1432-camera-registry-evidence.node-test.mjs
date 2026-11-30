import test from "node:test";
import assert from "node:assert/strict";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry.ts";
import { permissionRegistryRevision } from "../src/modules/access-control/application/permission-registry-revision.ts";
import { CAMERA_IDENTITY, cameraIdentityEvidence, verifyCameraKeySet } from "./pap1432-camera-registry-evidence.ts";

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
