// PAP-1017: ephemeral fixture keys only; no provider calls.
import { expect, it } from "vitest";
import { encodePrivateCenterGrant, verifyPrivateCenterGrant,
  type PrivateCenterGrantContext } from "../ops/greenfield-private-center-grant";
import type { CleanCutoverCenterObservation } from "../ops/greenfield-initial-center-bootstrap-plan";

const context: PrivateCenterGrantContext = {
  phase: "COMMIT", instanceId: "pap1017-test-window", migrationDigest: "e".repeat(64),
  plan: {
    mode: "GREENFIELD_CLEAN_CUTOVER", sourceSha: "a".repeat(40),
    manifestHash: "b".repeat(64), authorizationHash: "c".repeat(64),
    issueNumber: 123, runId: "123456789", runAttempt: 1,
    candidateDb: "b7c0f18c-afc2-4f2c-beed-949838d9bbfd",
    oldDb: "2f26900d-ffa0-40aa-9d4e-01b72eb4bd71",
    oldVersion: "11111111-1111-1111-1111-111111111111",
    oldDeployment: "22222222-2222-2222-2222-222222222222",
    windowId: "33333333-3333-3333-3333-333333333333",
    isolationReceiptHash: "d".repeat(64),
  },
};
const p = context.plan;
const observation: CleanCutoverCenterObservation = {
  currentMain: p.sourceSha, manifestHash: p.manifestHash, phase: "ISOLATED_CANDIDATE_BOOTSTRAP",
  activeDb: p.oldDb, boundDb: p.candidateDb, activeVersion: p.oldVersion, activeDeployment: p.oldDeployment,
  traffic: 100, candidateTraffic: 0, candidateServingBindings: 0,
  isolationReceiptHash: p.isolationReceiptHash, observedAt: "2026-12-05T00:00:00.000Z",
};
const expires = "2026-12-05T00:01:00.000Z";
const clock = () => new Date("2026-12-05T00:00:30.000Z");
const generate = () => crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
async function sign(privateKey: CryptoKey, payload: string) {
  const bytes = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" },
    privateKey, new TextEncoder().encode(payload)));
  return {
    payload, signature: btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
  };
}

it("authenticates an exact short-lived signed observation without granting live authority", async () => {
  const key = await generate();
  const grant = await sign(key.privateKey, encodePrivateCenterGrant(context, observation, expires));
  expect(await verifyPrivateCenterGrant(context, grant, key.publicKey, clock)).toEqual({
    status: "SIGNED_OBSERVATION_ONLY", phase: "COMMIT", instanceId: context.instanceId,
    observation, expiresAt: expires, releaseAuthorized: false, writeAuthorized: false,
    providerIdentityVerified: false, runtimeIsolationVerified: false, oneTimeConsumptionVerified: false,
  });
  const other = await generate();
  await expect(verifyPrivateCenterGrant(context, grant, other.publicKey, clock)).rejects.toThrow("CENTER_GRANT_SIGNATURE_INVALID");
  const tampered = { ...grant, payload: grant.payload.replace(p.manifestHash, "9".repeat(64)) };
  await expect(verifyPrivateCenterGrant(context, tampered, key.publicKey, clock)).rejects.toThrow("CENTER_GRANT_SIGNATURE_INVALID");
  await expect(verifyPrivateCenterGrant(context, grant, key.privateKey, clock)).rejects.toThrow("CENTER_GRANT_KEY_DRIFT");
});

it("rejects cross-phase, instance, source, manifest, migration and signed observation drift", async () => {
  const key = await generate();
  const grant = await sign(key.privateKey, encodePrivateCenterGrant(context, observation, expires));
  for (const changed of [
    { ...context, phase: "READBACK" as const },
    { ...context, instanceId: "another-window" },
    { ...context, migrationDigest: "f".repeat(64) },
    { ...context, plan: { ...p, sourceSha: "f".repeat(40) } },
    { ...context, plan: { ...p, manifestHash: "f".repeat(64) } },
    { ...context, plan: { ...p, runId: "123456788" } },
  ]) {
    await expect(verifyPrivateCenterGrant(changed, grant, key.publicKey, clock)).rejects.toThrow("CENTER_GRANT_CONTEXT_DRIFT");
  }
  const bad = await sign(key.privateKey, encodePrivateCenterGrant(context, { ...observation, boundDb: p.oldDb }, expires));
  await expect(verifyPrivateCenterGrant(context, bad, key.publicKey, clock)).rejects.toThrow("CENTER_GRANT_OBSERVATION_DRIFT");
  const extra = await sign(key.privateKey, grant.payload.replace(/}$/, ',"extra":true}'));
  await expect(verifyPrivateCenterGrant(context, extra, key.publicKey, clock)).rejects.toThrow("CENTER_GRANT_CONTEXT_DRIFT");
});

it("rejects expired, future, and overlong signed observations", async () => {
  const key = await generate();
  const grant = await sign(key.privateKey, encodePrivateCenterGrant(context, observation, expires));
  for (const date of ["2026-12-04T23:59:59.999Z", expires, "2026-12-05T00:02:00.000Z"]) {
    await expect(verifyPrivateCenterGrant(context, grant, key.publicKey, () => new Date(date))).rejects.toThrow("CENTER_GRANT_STALE");
  }
  const tooLong = await sign(key.privateKey, encodePrivateCenterGrant(context, observation, "2026-12-05T00:01:00.001Z"));
  await expect(verifyPrivateCenterGrant(context, tooLong, key.publicKey, clock)).rejects.toThrow("CENTER_GRANT_STALE");
});
