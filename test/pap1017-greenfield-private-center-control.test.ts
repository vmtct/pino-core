// PAP-1017: local cryptographic and mocked provider control tests.
import { expect, it } from "vitest";
import { createPrivateCenterControl } from "../ops/greenfield-private-center-control";
import { drivePrivateCenterWindow } from "../ops/greenfield-private-center-hosted-control";
import type { PrivateCenterWindow } from "../ops/greenfield-private-center-workflow";
import type { CleanCutoverCenterObservation } from "../ops/greenfield-initial-center-bootstrap-plan";

const name = "pino-core-pap1017-private-center";
const workflowId = "11111111-2222-3333-4444-555555555555";
const workflowVersionId = "22222222-3333-4444-5555-666666666666";
const clock = () => new Date("2026-12-05T00:00:30.000Z");
async function setup(options: { drift?: boolean; lose?: boolean; loseCreate?: boolean; wrongPhase?: boolean;
  wrongKey?: boolean; failClaim?: boolean; closeWindowAfterClaim?: number; observedCenterId?: string; drive?: boolean } = {}) {
  const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const window: PrivateCenterWindow = {
    instanceId: "pap1017-test-window", migrationDigest: "e".repeat(64),
    migrations: ["0001_fixture.sql"], publicKey: await crypto.subtle.exportKey("jwk", k.publicKey),
    plan: {
      mode: "GREENFIELD_CLEAN_CUTOVER", sourceSha: "a".repeat(40), manifestHash: "b".repeat(64),
      authorizationHash: "c".repeat(64), issueNumber: 123, runId: "123456789", runAttempt: 1,
      candidateDb: "b7c0f18c-afc2-4f2c-beed-949838d9bbfd", oldDb: "2f26900d-ffa0-40aa-9d4e-01b72eb4bd71",
      oldVersion: "11111111-1111-1111-1111-111111111111", oldDeployment: "22222222-2222-2222-2222-222222222222",
      windowId: "33333333-3333-3333-3333-333333333333", isolationReceiptHash: "d".repeat(64),
    },
  };
  const p = window.plan;
  const observation: CleanCutoverCenterObservation = {
    currentMain: p.sourceSha, manifestHash: p.manifestHash, phase: "ISOLATED_CANDIDATE_BOOTSTRAP",
    activeDb: p.oldDb, boundDb: p.candidateDb, activeVersion: p.oldVersion, activeDeployment: p.oldDeployment,
    traffic: 100, candidateTraffic: 0, candidateServingBindings: 0,
    isolationReceiptHash: p.isolationReceiptHash, observedAt: clock().toISOString(),
  };
  let created = false, prepared = false, committed = false, complete = false, logs = 0, posts = 0;
  const request: Parameters<typeof createPrivateCenterControl>[0]["request"] = async a => {
    // Model an asynchronous transport boundary, including overlapping calls.
    await Promise.resolve();
    const row = { id: window.instanceId, workflow_id: workflowId, version_id: workflowVersionId,
      status: complete ? "complete" : "waiting", trigger_source: "api" };
    if (a.method === "GET") {
      if (a.path.endsWith("/" + name)) return { success: true, result: {
        id: workflowId, name, script_name: name, class_name: "PrivateCenterWorkflow", schedules: [],
      } };
      if (a.path.endsWith("/instances?per_page=100")) return { success: true, result: created ? [row] : [] };
      if (a.path.endsWith("/instances/" + window.instanceId)) {
        logs++;
        if (complete) return { success: true, result: {
          status: "complete", params: { windowId: p.windowId },
          output: JSON.stringify({ status: "EXACT_CENTER_COMMIT_OBSERVED", phase: "READBACK",
            centerId: "center-fixture", batchAttempted: true, outcomeUncertain: true }),
        } };
        if (prepared) return { success: true, result: { status: "waiting", params: { windowId: p.windowId }, steps: [
          { type: "waitForEvent", name: "await-prepare", event_type: "PAP1017_PREPARE", finished: true },
          { type: "step", name: "prepare-center-readonly", success: true, config: { retries: { limit: 0 } },
            attempts: [{ success: true }], output: JSON.stringify({ status: "PREPARED_READONLY", at: clock().toISOString() }) },
          { type: "waitForEvent", name: "await-commit", event_type: "PAP1017_COMMIT", finished: committed },
          ...(committed ? [
            { type: "step", name: "commit-center-once", success: true, config: { retries: { limit: 0 } },
              attempts: [{ success: true }], output: JSON.stringify({ status: "BATCH_ATTEMPT_OBSERVED",
                at: clock().toISOString(), centerId: "center-fixture", batchAttempted: true }) },
            { type: "waitForEvent", name: "await-readback", event_type: "PAP1017_READBACK", finished: false },
          ] : []),
        ] } };
        return { success: true, result: { status: "waiting", params: { windowId: p.windowId }, steps: [{
          type: "waitForEvent", name: "await-prepare",
          event_type: options.wrongPhase || (options.drift && logs > 1) ? "PAP1017_COMMIT" : "PAP1017_PREPARE",
          finished: false, error: null,
        }] } };
      }
    } else {
      posts++;
      if (a.path.endsWith("/instances")) {
        expect(a.body).toEqual({ instance_id: window.instanceId, params: JSON.stringify({ windowId: p.windowId }) });
        if (options.loseCreate) throw Error("lost response");
        created = true;
        return { success: true, result: row };
      }
      if (a.path.endsWith("/events/PAP1017_PREPARE")) {
        if (options.lose) throw Error("lost response");
        if (options.drive) prepared = true;
        return { success: true, result: { instanceId: window.instanceId, timestamp: clock().toISOString() } };
      }
      if (a.path.endsWith("/events/PAP1017_COMMIT")) {
        if (options.drive) committed = true;
        return { success: true, result: { instanceId: window.instanceId, timestamp: clock().toISOString() } };
      }
      if (options.drive && a.path.endsWith("/events/PAP1017_READBACK")) {
        complete = true;
        return { success: true, result: { instanceId: window.instanceId, timestamp: clock().toISOString() } };
      }
    }
    throw Error("unexpected provider request");
  };
  const other = options.wrongKey ? await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]) : k;
  // Shared test storage represents one durable store across controller lifetimes.
  const claims = new Set<string>();
  const restart = () => createPrivateCenterControl({ window, workflowId, workflowVersionId,
    request, observe: phase => Promise.resolve(phase === "READBACK"
      ? { ...observation, centerId: options.observedCenterId ?? "center-fixture" }
      : observation), signingKey: other.privateKey, clock,
    assertWindow: () => claims.size === options.closeWindowAfterClaim
      ? Promise.reject(Error("FIXTURE_WINDOW_CLOSED"))
      : Promise.resolve(),
    attemptStore: { claim(key) {
      if (options.failClaim) return Promise.reject(Error("FIXTURE_ATTEMPT_STORE_UNAVAILABLE"));
      if (claims.has(key)) return Promise.resolve(false);
      claims.add(key);
      return Promise.resolve(true);
    } },
  });
  return { control: restart(), restart, posts: () => posts, observePrepared: () => { prepared = true; },
    observeComplete: () => { complete = true; } };
}

it("drives only verified phases and ends with independent Center readback", async () => {
  const f = await setup({ drive: true });
  expect(await drivePrivateCenterWindow(f.control, () => Promise.resolve())).toMatchObject({
    status: "EXACT_CENTER_COMMIT_READBACK_ONLY", centerId: "center-fixture", releaseAuthorized: false,
  });
  expect(f.posts()).toBe(4);
});

it("halts the hosted run when a phase send outcome is ambiguous", async () => {
  const f = await setup({ drive: true, lose: true });
  expect(await drivePrivateCenterWindow(f.control, () => Promise.resolve())).toMatchObject({
    status: "HOLD_EVENT_READBACK", phase: "PREPARE", attempted: true,
  });
  expect(await drivePrivateCenterWindow(f.restart(), () => Promise.resolve())).toMatchObject({
    status: "HOLD_BEFORE_CREATE",
  });
  expect(f.posts()).toBe(2);
});

it("reads a completed Center commit after restart without sending another request to write", async () => {
  const f = await setup();
  expect(await f.control.start()).toMatchObject({ status: "INSTANCE_CREATE_RESPONSE_ONLY" });
  expect(await f.restart().readCompletedCenter()).toMatchObject({ status: "HOLD_COMPLETION_READBACK",
    reason: "PRIVATE_CENTER_READBACK_NOT_COMPLETE" });
  f.observeComplete();
  expect(await f.restart().readCompletedCenter()).toMatchObject({ status: "EXACT_CENTER_COMMIT_READBACK_ONLY",
    centerId: "center-fixture", outcomeUncertain: true, releaseAuthorized: false, closureVerified: false });
  expect(f.posts()).toBe(1);
});

it("holds when the completed Workflow Center differs from the independent D1 receipt", async () => {
  const f = await setup({ observedCenterId: "different-center" });
  expect(await f.control.start()).toMatchObject({ status: "INSTANCE_CREATE_RESPONSE_ONLY" });
  f.observeComplete();
  expect(await f.restart().readCompletedCenter()).toMatchObject({ status: "HOLD_COMPLETION_READBACK",
    reason: "PRIVATE_CENTER_COMPLETION_RECEIPT_DRIFT" });
  expect(f.posts()).toBe(1);
});

it("starts exactly one pinned instance and sends a single signed phase event", async () => {
  const f = await setup();
  expect(await f.control.start()).toMatchObject({ status: "INSTANCE_CREATE_RESPONSE_ONLY", releaseAuthorized: false });
  expect(await f.control.start()).toMatchObject({ status: "HOLD_BEFORE_CREATE" });
  expect(await f.control.advance("PREPARE")).toMatchObject({ status: "PHASE_EVENT_RESPONSE_ONLY", phase: "PREPARE" });
  expect(await f.control.advance("PREPARE")).toMatchObject({ status: "HOLD_BEFORE_EVENT" });
  expect(f.posts()).toBe(2);
});

it("denies wrong signing key, wrong wait phase and late log drift without sending events", async () => {
  const wrong = await setup({ wrongKey: true });
  expect(await wrong.control.start()).toMatchObject({ status: "HOLD_BEFORE_CREATE" });
  expect(wrong.posts()).toBe(0);
  for (const options of [{ wrongPhase: true }, { drift: true }]) {
    const f = await setup(options);
    expect(await f.control.start()).toMatchObject({ status: "INSTANCE_CREATE_RESPONSE_ONLY" });
    expect(await f.control.advance("PREPARE")).toMatchObject({ status: "HOLD_BEFORE_EVENT" });
    expect(f.posts()).toBe(1);
  }
});

it("holds an unknown event outcome and never retries from the same protected control", async () => {
  const f = await setup({ lose: true });
  expect(await f.control.start()).toMatchObject({ status: "INSTANCE_CREATE_RESPONSE_ONLY" });
  expect(await f.control.advance("PREPARE")).toMatchObject({ status: "HOLD_EVENT_READBACK", attempted: true });
  expect(await f.control.advance("PREPARE")).toMatchObject({ status: "HOLD_BEFORE_EVENT" });
  expect(f.posts()).toBe(2);
});

it("holds an ambiguous create result after restart even when instance readback is still empty", async () => {
  const f = await setup({ loseCreate: true });
  expect(await f.control.start()).toMatchObject({ status: "HOLD_CREATE_READBACK", attempted: true });
  expect(await f.restart().start()).toMatchObject({ status: "HOLD_CREATE_READBACK",
    reason: "PRIVATE_CENTER_ATTEMPT_REQUIRES_READBACK", attempted: false });
  expect(f.posts()).toBe(1);
});

it("holds an ambiguous event result across restart while phase readback is unchanged", async () => {
  const f = await setup({ lose: true });
  expect(await f.control.start()).toMatchObject({ status: "INSTANCE_CREATE_RESPONSE_ONLY" });
  expect(await f.control.advance("PREPARE")).toMatchObject({ status: "HOLD_EVENT_READBACK", attempted: true });
  expect(await f.restart().advance("PREPARE")).toMatchObject({ status: "HOLD_EVENT_READBACK",
    reason: "PRIVATE_CENTER_ATTEMPT_REQUIRES_READBACK", attempted: false });
  expect(f.posts()).toBe(2);
  f.observePrepared();
  expect(await f.restart().advance("COMMIT")).toMatchObject({ status: "PHASE_EVENT_RESPONSE_ONLY", phase: "COMMIT" });
  expect(f.posts()).toBe(3);
});

it("refuses provider writes when the durable reservation cannot be established", async () => {
  const f = await setup({ failClaim: true });
  expect(await f.control.start()).toMatchObject({ status: "HOLD_BEFORE_CREATE",
    reason: "FIXTURE_ATTEMPT_STORE_UNAVAILABLE", attempted: false });
  expect(f.posts()).toBe(0);
});

it("holds if the protected window closes after reserving creation", async () => {
  const f = await setup({ closeWindowAfterClaim: 1 });
  expect(await f.control.start()).toMatchObject({ status: "HOLD_BEFORE_CREATE",
    reason: "FIXTURE_WINDOW_CLOSED", attempted: false });
  expect(await f.restart().start()).toMatchObject({ status: "HOLD_CREATE_READBACK",
    reason: "PRIVATE_CENTER_ATTEMPT_REQUIRES_READBACK", attempted: false });
  expect(f.posts()).toBe(0);
});

it("holds if the protected window closes after reserving the COMMIT event", async () => {
  const f = await setup({ closeWindowAfterClaim: 2 });
  expect(await f.control.start()).toMatchObject({ status: "INSTANCE_CREATE_RESPONSE_ONLY" });
  f.observePrepared();
  expect(await f.control.advance("COMMIT")).toMatchObject({ status: "HOLD_BEFORE_EVENT",
    reason: "FIXTURE_WINDOW_CLOSED", attempted: false });
  expect(await f.restart().advance("COMMIT")).toMatchObject({ status: "HOLD_EVENT_READBACK",
    reason: "PRIVATE_CENTER_ATTEMPT_REQUIRES_READBACK", attempted: false });
  expect(f.posts()).toBe(1);
});

it("shares the exact phase reservation between distinct controller instances", async () => {
  const f = await setup();
  expect(await f.control.start()).toMatchObject({ status: "INSTANCE_CREATE_RESPONSE_ONLY" });
  const results = await Promise.all([f.control.advance("PREPARE"), f.restart().advance("PREPARE")]);
  expect(results.map(result => result.status).sort()).toEqual(["HOLD_EVENT_READBACK", "PHASE_EVENT_RESPONSE_ONLY"]);
  expect(f.posts()).toBe(2);
});

it("serializes overlapping create and phase calls without duplicate provider writes", async () => {
  const f = await setup();
  const [first, overlap] = await Promise.all([f.control.start(), f.control.start()]);
  expect(first).toMatchObject({ status: "INSTANCE_CREATE_RESPONSE_ONLY" });
  expect(overlap).toMatchObject({ status: "HOLD_BEFORE_CREATE", reason: "PRIVATE_CENTER_CONTROL_BUSY" });
  const [event, duplicate] = await Promise.all([f.control.advance("PREPARE"), f.control.advance("PREPARE")]);
  expect(event).toMatchObject({ status: "PHASE_EVENT_RESPONSE_ONLY" });
  expect(duplicate).toMatchObject({ status: "HOLD_BEFORE_EVENT", reason: "PRIVATE_CENTER_CONTROL_BUSY" });
  expect(f.posts()).toBe(2);
});
