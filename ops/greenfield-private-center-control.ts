// PAP-1017: host-side phase control for the native private Center Workflow.
// Internal to the protected operator; no CLI, credentials, deployment or
// release admission. The caller MUST independently prove the exact authorized
// window, deployment/perimeter and operational exclusivity before
// providing the observation function or invoking these operations.
import { encodePrivateCenterGrant, verifyPrivateCenterGrant, type PrivateCenterGrantContext } from "./greenfield-private-center-grant";
import type { PrivateCenterWindow } from "./greenfield-private-center-workflow";
import type { CleanCutoverCenterObservation } from "./greenfield-initial-center-bootstrap-plan";

type Phase = PrivateCenterGrantContext["phase"];

export interface PrivateCenterAttemptStore {
  // Atomically reserve the key and retain it across controller restarts.
  // Return false for an existing reservation; throw if durability is uncertain.
  claim(key: string): Promise<boolean>;
}
type Reply = { success?: boolean; result?: unknown; result_info?: { cursor?: string | null } };
type Request = (input: { method: "GET" | "POST"; path: string; body?: unknown }) => Promise<Reply>;
type LogStep = {
  type?: string; name?: string; event_type?: string; finished?: boolean;
  error?: unknown; success?: boolean; output?: string | null;
  attempts?: { success?: boolean; error?: unknown }[];
  config?: { retries?: { limit?: number } };
};
type InstanceLog = { status?: string; params?: unknown; steps?: LogStep[]; output?: unknown; error?: unknown };
type InstanceRow = { id?: string; workflow_id?: string; version_id?: string; status?: string; trigger_source?: string };
const name = "pino-core-pap1017-private-center";
const path = "/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c/workflows/" + name;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const phases = ["PREPARE", "COMMIT", "READBACK"] as const;
const noAuthority = { releaseAuthorized: false, providerIdentityVerified: false,
  runtimeIsolationVerified: false, reopenAuthorized: false, closureVerified: false } as const;
function need(value: unknown, reason: string): asserts value {
  if (!value) throw Error(reason);
}
function safe(error: unknown) {
  return error instanceof Error && /^[A-Z0-9_]+$/.test(error.message)
    ? error.message : "PRIVATE_CENTER_CONTROL_FAILED";
}
function stepOutput(step: LogStep | undefined, stepName: string, expectedStatus: string) {
  need(step?.name === stepName && step.type === "step" && step.success === true &&
    step.config?.retries?.limit === 0 && step.attempts?.length === 1 &&
    step.attempts[0]?.success === true && step.attempts[0].error == null &&
    typeof step.output === "string", "PRIVATE_CENTER_STEP_RECEIPT_DRIFT");
  const result = JSON.parse(step.output) as { status?: string; at?: string; centerId?: string; batchAttempted?: boolean };
  need(result?.status === expectedStatus, "PRIVATE_CENTER_STEP_RECEIPT_DRIFT");
  return result;
}
function expectedWait(log: InstanceLog, phase: Phase, windowId: string) {
  need(log.status === "waiting" && log.error == null &&
    JSON.stringify(log.params) === JSON.stringify({ windowId }) &&
    Array.isArray(log.steps), "PRIVATE_CENTER_INSTANCE_NOT_WAITING");
  const steps = log.steps;
  const i = phases.indexOf(phase);
  need(i >= 0 && steps.length === i * 2 + 1, "PRIVATE_CENTER_PHASE_DRIFT");
  for (let n = 0; n <= i; n++) {
    const p = phases[n]!;
    const wait = steps[n * 2];
    need(wait?.type === "waitForEvent" && wait.name === "await-" + p.toLowerCase() &&
      wait.event_type === "PAP1017_" + p && wait.finished === (n < i) &&
      wait.error == null, "PRIVATE_CENTER_PHASE_DRIFT");
  }
  let priorAt: string | undefined;
  if (i >= 1) priorAt = stepOutput(steps[1], "prepare-center-readonly", "PREPARED_READONLY").at;
  if (i >= 2) {
    const receipt = stepOutput(steps[3], "commit-center-once", "BATCH_ATTEMPT_OBSERVED");
    need(receipt.batchAttempted === true && typeof receipt.centerId === "string" &&
      receipt.centerId.length > 0, "PRIVATE_CENTER_BATCH_RECEIPT_DRIFT");
    priorAt = receipt.at;
  }
  if (i > 0) need(typeof priorAt === "string" && Number.isFinite(Date.parse(priorAt)),
    "PRIVATE_CENTER_PHASE_TIME_DRIFT");
  return { priorAt, fingerprint: JSON.stringify(steps) };
}

export function createPrivateCenterControl(input: {
  window: PrivateCenterWindow;
  workflowId: string;
  workflowVersionId: string;
  signingKey: CryptoKey;
  attemptStore: PrivateCenterAttemptStore;
  request: Request;
  // Not a user-supplied receipt. Implemented by the trusted protected observer.
  observe: (phase: Phase) => Promise<CleanCutoverCenterObservation & { centerId?: string }>;
  assertWindow: (phase: Phase) => Promise<void>;
  clock?: () => Date;
}) {
  const window = JSON.parse(JSON.stringify(input.window)) as PrivateCenterWindow;
  const { request, observe, assertWindow, signingKey, workflowId, workflowVersionId, attemptStore } = input;
  const clock = input.clock ?? (() => new Date());
  need(uuid.test(workflowId) && uuid.test(workflowVersionId) &&
    /^[A-Za-z0-9_-]{1,100}$/.test(window.instanceId) &&
    uuid.test(window.plan.windowId) &&
    signingKey.type === "private" && signingKey.algorithm.name === "ECDSA" &&
    signingKey.usages.length === 1 && signingKey.usages[0] === "sign" &&
    typeof attemptStore?.claim === "function" && typeof assertWindow === "function",
    "PRIVATE_CENTER_CONTROL_PIN_DRIFT");
  const exact = path + "/instances/" + window.instanceId;
  const get = async (p: string) => {
    const reply = await request({ method: "GET", path: p });
    need(reply?.success === true, "PRIVATE_CENTER_PROVIDER_READ_FAILED");
    return reply;
  };
  const inspect = async () => {
    const wf = (await get(path)).result as { id?: string; name?: string; script_name?: string;
      class_name?: string; schedules?: unknown[]; script_deleted?: boolean };
    need(wf?.id === workflowId && wf.name === name && wf.script_name === name &&
      wf.class_name === "PrivateCenterWorkflow" && wf.script_deleted !== true &&
      Array.isArray(wf.schedules) && wf.schedules.length === 0,
      "PRIVATE_CENTER_WORKFLOW_DRIFT");
    const list = await get(path + "/instances?per_page=100");
    const rows = list.result as InstanceRow[];
    need(Array.isArray(rows) && rows.length <= 1 && !list.result_info?.cursor,
      "PRIVATE_CENTER_OTHER_INSTANCE");
    if (rows.length === 1) {
      const row = rows[0];
      need(row?.id === window.instanceId && row.workflow_id === workflowId &&
        row.version_id === workflowVersionId && row.trigger_source === "api",
        "PRIVATE_CENTER_INSTANCE_IDENTITY_DRIFT");
    }
    return rows;
  };
  const publicKey = () => crypto.subtle.importKey("jwk", window.publicKey,
    { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const claimAttempt = async (operation: "CREATE" | Phase) => {
    const key = JSON.stringify([window.plan.manifestHash, window.plan.windowId, window.instanceId, operation]);
    const claimed = await attemptStore.claim(key);
    need(typeof claimed === "boolean", "PRIVATE_CENTER_ATTEMPT_STORE_UNPROVEN");
    return claimed;
  };
  // Refuse local repeated calls even after an ambiguous provider response.
  // Durable instance identity, provider readback and external admission are
  // additionally required for crash recovery; never restart an old instance.
  let createAttempted = false;
  let inFlight = false;
  const sent = new Set<Phase>();
  return {
    async readWorkflowState() {
      try {
        const rows = await inspect();
        const row = rows[0];
        if (!row || row.status === "queued" || row.status === "running") return { state: "PENDING" as const };
        if (row.status === "complete") return { state: "COMPLETE" as const };
        need(row.status === "waiting", "PRIVATE_CENTER_WORKFLOW_STATE_UNEXPECTED");
        const log = (await get(exact)).result as InstanceLog;
        const phase = Array.isArray(log?.steps) ? phases[(log.steps.length - 1) / 2] : undefined;
        need(phase, "PRIVATE_CENTER_PHASE_DRIFT");
        expectedWait(log, phase, window.plan.windowId);
        return { state: "WAITING" as const, phase };
      } catch (e) {
        return { state: "HOLD" as const, reason: safe(e) };
      }
    },
    async readCompletedCenter() {
      try {
        const rows = await inspect();
        need(rows.length === 1 && rows[0]?.status === "complete", "PRIVATE_CENTER_READBACK_NOT_COMPLETE");
        const log = (await get(exact)).result as InstanceLog;
        need(log?.status === "complete" && log.error == null &&
          JSON.stringify(log.params) === JSON.stringify({ windowId: window.plan.windowId }) &&
          typeof log.output === "string" && log.output.length <= 8192,
          "PRIVATE_CENTER_COMPLETION_DRIFT");
        const output = JSON.parse(log.output) as {
          status?: string; phase?: string; centerId?: string; batchAttempted?: boolean; outcomeUncertain?: boolean;
        };
        need(output?.status === "EXACT_CENTER_COMMIT_OBSERVED" && output.phase === "READBACK" &&
          output.batchAttempted === true && typeof output.outcomeUncertain === "boolean" &&
          typeof output.centerId === "string" && output.centerId.length > 0,
          "PRIVATE_CENTER_COMPLETION_DRIFT");
        const observation = await observe("READBACK");
        need(observation.centerId === output.centerId, "PRIVATE_CENTER_COMPLETION_RECEIPT_DRIFT");
        return { status: "EXACT_CENTER_COMMIT_READBACK_ONLY" as const,
          centerId: output.centerId, outcomeUncertain: output.outcomeUncertain, ...noAuthority };
      } catch (e) {
        return { status: "HOLD_COMPLETION_READBACK" as const, reason: safe(e), ...noAuthority };
      }
    },
    async start() {
      let attempted = false;
      let ownsFlight = false;
      try {
        need(!inFlight, "PRIVATE_CENTER_CONTROL_BUSY");
        inFlight = true;
        ownsFlight = true;
        need(!createAttempted && (await inspect()).length === 0,
          "PRIVATE_CENTER_START_ALREADY_EXISTS");
        // Read real provider isolation just before an instance is created.
        // The bootstrap itself still requires a separate signed COMMIT.
        const observation = await observe("PREPARE");
        const context = { phase: "PREPARE" as const, instanceId: window.instanceId,
          migrationDigest: window.migrationDigest, plan: window.plan };
        const now = clock();
        const payload = encodePrivateCenterGrant(context, observation, new Date(now.getTime() + 15_000).toISOString());
        const bytes = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" },
          signingKey, new TextEncoder().encode(payload)));
        const signature = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        await verifyPrivateCenterGrant(context, { payload, signature }, await publicKey(), clock);
        if (!await claimAttempt("CREATE")) {
          return { status: "HOLD_CREATE_READBACK", reason: "PRIVATE_CENTER_ATTEMPT_REQUIRES_READBACK", attempted, ...noAuthority };
        }
        need((await inspect()).length === 0, "PRIVATE_CENTER_START_ALREADY_EXISTS");
        await assertWindow("PREPARE");
        await verifyPrivateCenterGrant(context, { payload, signature }, await publicKey(), clock);
        createAttempted = true;
        attempted = true;
        const result = await request({ method: "POST", path: path + "/instances", body: {
          instance_id: window.instanceId, params: JSON.stringify({ windowId: window.plan.windowId }),
        } });
        const row = result.result as InstanceRow;
        need(result.success === true && row?.id === window.instanceId &&
          row.workflow_id === workflowId && row.version_id === workflowVersionId,
          "PRIVATE_CENTER_CREATE_UNCERTAIN");
        return { status: "INSTANCE_CREATE_RESPONSE_ONLY", attempted, ...noAuthority };
      } catch (e) {
        return { status: attempted ? "HOLD_CREATE_READBACK" : "HOLD_BEFORE_CREATE", reason: safe(e), attempted, ...noAuthority };
      } finally {
        if (ownsFlight) inFlight = false;
      }
    },
    async advance(phase: Phase) {
      let attempted = false;
      let ownsFlight = false;
      try {
        need(!inFlight, "PRIVATE_CENTER_CONTROL_BUSY");
        inFlight = true;
        ownsFlight = true;
        need(phases.includes(phase) && !sent.has(phase), "PRIVATE_CENTER_PHASE_ALREADY_ATTEMPTED");
        const rows = await inspect();
        need(rows.length === 1 && rows[0]?.status === "waiting", "PRIVATE_CENTER_INSTANCE_NOT_WAITING");
        const before = expectedWait((await get(exact)).result as InstanceLog, phase, window.plan.windowId);
        const observation = await observe(phase);
        if (before.priorAt) need(Date.parse(observation.observedAt) >= Date.parse(before.priorAt),
          "PRIVATE_CENTER_PHASE_TIME_DRIFT");
        const context = { phase, instanceId: window.instanceId, migrationDigest: window.migrationDigest, plan: window.plan };
        const payload = encodePrivateCenterGrant(context, observation, new Date(clock().getTime() + 15_000).toISOString());
        const bytes = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" },
          signingKey, new TextEncoder().encode(payload)));
        const signature = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        const grant = { payload, signature };
        const key = await publicKey();
        await verifyPrivateCenterGrant(context, grant, key, clock);
        if (!await claimAttempt(phase)) {
          return { status: "HOLD_EVENT_READBACK", reason: "PRIVATE_CENTER_ATTEMPT_REQUIRES_READBACK", phase, attempted, ...noAuthority };
        }
        const lateRows = await inspect();
        need(lateRows.length === 1 && lateRows[0]?.status === "waiting", "PRIVATE_CENTER_INSTANCE_NOT_WAITING");
        const late = expectedWait((await get(exact)).result as InstanceLog, phase, window.plan.windowId);
        need(late.fingerprint === before.fingerprint, "PRIVATE_CENTER_LATE_PHASE_DRIFT");
        await assertWindow(phase);
        await verifyPrivateCenterGrant(context, grant, key, clock);
        sent.add(phase);
        attempted = true;
        const response = await request({ method: "POST", path: exact + "/events/PAP1017_" + phase, body: grant });
        const result = response.result as { instanceId?: string; timestamp?: string };
        need(response.success === true && result?.instanceId === window.instanceId &&
          typeof result.timestamp === "string" && Number.isFinite(Date.parse(result.timestamp)),
          "PRIVATE_CENTER_EVENT_UNCERTAIN");
        return { status: "PHASE_EVENT_RESPONSE_ONLY", phase, attempted, ...noAuthority };
      } catch (e) {
        return { status: attempted ? "HOLD_EVENT_READBACK" : "HOLD_BEFORE_EVENT", phase, reason: safe(e), attempted, ...noAuthority };
      } finally {
        if (ownsFlight) inFlight = false;
      }
    },
  };
}
