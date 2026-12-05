// PAP-1017: signed, phase-bound transport for a private native Center runner.
// The verification key must be pinned by the admitted deployment, never taken
// from an event or request. A signature authenticates an observer assertion;
// it does not establish actual binding identity, isolation, release authority,
// or one-time consumption. The protected caller must establish those facts.
import type {
  CleanCutoverCenterObservation,
  CleanCutoverCenterPlan,
} from "./greenfield-initial-center-bootstrap-plan";

type Phase = "PREPARE" | "COMMIT" | "READBACK";
export interface PrivateCenterGrantContext {
  readonly phase: Phase;
  readonly instanceId: string;
  readonly migrationDigest: string;
  readonly plan: CleanCutoverCenterPlan;
}
export interface SignedCenterGrant {
  readonly payload: string;
  readonly signature: string;
}

function need(value: unknown, reason: string): asserts value {
  if (!value) throw Error(reason);
}

function planIdentity(p: CleanCutoverCenterPlan) {
  return {
    mode: p.mode, sourceSha: p.sourceSha, manifestHash: p.manifestHash,
    authorizationHash: p.authorizationHash, issueNumber: p.issueNumber,
    runId: p.runId, runAttempt: p.runAttempt, candidateDb: p.candidateDb,
    oldDb: p.oldDb, oldVersion: p.oldVersion, oldDeployment: p.oldDeployment,
    windowId: p.windowId, isolationReceiptHash: p.isolationReceiptHash,
  };
}
function observationIdentity(o: CleanCutoverCenterObservation) {
  return {
    currentMain: o.currentMain, manifestHash: o.manifestHash, phase: o.phase,
    activeDb: o.activeDb, boundDb: o.boundDb, activeVersion: o.activeVersion,
    activeDeployment: o.activeDeployment, traffic: o.traffic,
    candidateTraffic: o.candidateTraffic, candidateServingBindings: o.candidateServingBindings,
    isolationReceiptHash: o.isolationReceiptHash, observedAt: o.observedAt,
  };
}

// Exact wire encoding. The protected observer signs these bytes with a
// per-window P-256 key. Private signing material stays outside the Worker.
export function encodePrivateCenterGrant(
  context: PrivateCenterGrantContext,
  observation: CleanCutoverCenterObservation,
  expiresAt: string,
) {
  return JSON.stringify({
    kind: "PINO_PRIVATE_CENTER_GRANT_V1",
    phase: context.phase, instanceId: context.instanceId,
    migrationDigest: context.migrationDigest, plan: planIdentity(context.plan),
    observation: observationIdentity(observation), expiresAt,
  });
}

function instant(value: string) {
  const ms = Date.parse(value);
  need(typeof value === "string" && Number.isFinite(ms) &&
    new Date(ms).toISOString() === value, "CENTER_GRANT_TIME_SHAPE");
  return ms;
}

function assertGrantContext(expected: PrivateCenterGrantContext) {
  const p = expected.plan;
  const hash = /^[a-f0-9]{64}$/;
  need(["PREPARE", "COMMIT", "READBACK"].includes(expected.phase) &&
    /^[A-Za-z0-9_-]{1,100}$/.test(expected.instanceId) &&
    hash.test(expected.migrationDigest) && p.mode === "GREENFIELD_CLEAN_CUTOVER" &&
    /^[a-f0-9]{40}$/.test(p.sourceSha) &&
    [p.manifestHash, p.authorizationHash, p.isolationReceiptHash].every(x => hash.test(x)) &&
    p.candidateDb === "b7c0f18c-afc2-4f2c-beed-949838d9bbfd" &&
    p.oldDb === "2f26900d-ffa0-40aa-9d4e-01b72eb4bd71",
    "CENTER_GRANT_CONTEXT_DRIFT");
}

export async function verifyPrivateCenterGrant(
  expected: PrivateCenterGrantContext,
  grant: SignedCenterGrant,
  pinnedPublicKey: CryptoKey,
  clock: () => Date = () => new Date(),
) {
  assertGrantContext(expected);
  // Freeze the exact trusted identity across asynchronous signature verification.
  const context = Object.freeze({
    phase: expected.phase, instanceId: expected.instanceId,
    migrationDigest: expected.migrationDigest,
    plan: Object.freeze(planIdentity(expected.plan)),
  });
  const { payload, signature } = grant;
  need(typeof payload === "string" && payload.length <= 8192 &&
    typeof signature === "string" && /^[A-Za-z0-9_-]{86}$/.test(signature),
    "CENTER_GRANT_WIRE_SHAPE");
  need(pinnedPublicKey.type === "public" && pinnedPublicKey.algorithm.name === "ECDSA" &&
    "namedCurve" in pinnedPublicKey.algorithm && pinnedPublicKey.algorithm.namedCurve === "P-256" &&
    pinnedPublicKey.usages.length === 1 && pinnedPublicKey.usages[0] === "verify",
    "CENTER_GRANT_KEY_DRIFT");
  const bytes = Uint8Array.from(atob(signature.replace(/-/g, "+").replace(/_/g, "/") + "=="),
    c => c.charCodeAt(0));
  need(bytes.length === 64 &&
    btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") === signature,
    "CENTER_GRANT_SIGNATURE_SHAPE");
  need(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pinnedPublicKey,
    bytes, new TextEncoder().encode(payload)), "CENTER_GRANT_SIGNATURE_INVALID");

  let parsed: { observation?: CleanCutoverCenterObservation; expiresAt?: string };
  try { parsed = JSON.parse(payload) as typeof parsed; } catch { throw Error("CENTER_GRANT_JSON_INVALID"); }
  need(parsed && typeof parsed === "object" && parsed.observation &&
    typeof parsed.observation === "object" && typeof parsed.expiresAt === "string",
    "CENTER_GRANT_JSON_INVALID");
  const observation = Object.freeze(observationIdentity(parsed.observation));
  const expiresAt = parsed.expiresAt;
  // Reject extra/duplicate/reordered fields and cross-context reuse, even when
  // the signature came from the correct key.
  need(payload === encodePrivateCenterGrant(context, observation, expiresAt),
    "CENTER_GRANT_CONTEXT_DRIFT");
  const p = context.plan;
  need(observation.currentMain === p.sourceSha && observation.manifestHash === p.manifestHash &&
    observation.phase === "ISOLATED_CANDIDATE_BOOTSTRAP" &&
    observation.activeDb === p.oldDb && observation.boundDb === p.candidateDb &&
    observation.activeVersion === p.oldVersion && observation.activeDeployment === p.oldDeployment &&
    observation.traffic === 100 && observation.candidateTraffic === 0 &&
    observation.candidateServingBindings === 0 &&
    observation.isolationReceiptHash === p.isolationReceiptHash,
    "CENTER_GRANT_OBSERVATION_DRIFT");
  const observed = instant(observation.observedAt), expires = instant(expiresAt), now = clock().getTime();
  need(Number.isFinite(now) && observed <= now && now < expires &&
    expires - observed <= 60_000, "CENTER_GRANT_STALE");
  return {
    status: "SIGNED_OBSERVATION_ONLY" as const,
    phase: context.phase, instanceId: context.instanceId,
    observation, expiresAt,
    releaseAuthorized: false, writeAuthorized: false,
    providerIdentityVerified: false, runtimeIsolationVerified: false,
    oneTimeConsumptionVerified: false,
  };
}
