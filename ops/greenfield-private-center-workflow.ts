// PAP-1017: private, native D1 Center Workflow. No public application route.
// Deployment pins are supplied by the separately admitted protected runner.
// This code cannot establish provider binding identity, non-access, release
// authority, or remote runtime closure. Never deploy from this source alone.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import {
  prepareGreenfieldInitialCenter,
  type CleanCutoverCenterPlan,
} from "./greenfield-initial-center-bootstrap-plan";
import {
  readCleanCandidateBinding,
  verifyCleanCandidateSchema,
} from "./greenfield-clean-candidate-runtime";
import {
  verifyPrivateCenterGrant,
  type SignedCenterGrant,
  type PrivateCenterGrantContext,
} from "./greenfield-private-center-grant";

const workflowName = "pino-core-pap1017-private-center";
type Phase = PrivateCenterGrantContext["phase"];
type Trigger = { windowId: string };
export interface PrivateCenterWindow {
  readonly instanceId: string;
  readonly plan: CleanCutoverCenterPlan;
  readonly migrationDigest: string;
  readonly migrations: readonly string[];
  readonly publicKey: JsonWebKey;
}
type PhaseReceipt = {
  status: string;
  at?: string;
  centerId?: string;
  batchAttempted?: boolean;
  outcomeUncertain?: boolean;
};
export interface CenterPhaseDriver {
  wait: (phase: Phase) => Promise<SignedCenterGrant>;
  step: (name: string, callback: (attempt: number, count: number, retryLimit: number | undefined) => Promise<PhaseReceipt>) => Promise<PhaseReceipt>;
}
type PrivateCenterEnv = { DB: D1Database; PINO_PRIVATE_CENTER_WINDOW: string; CENTER_WORKFLOW?: Workflow };

function need(value: unknown, reason: string): asserts value {
  if (!value) throw Error(reason);
}
const authority = {
  releaseAuthorized: false,
  writeAuthorized: false,
  providerIdentityVerified: false,
  runtimeIsolationVerified: false,
  reopenAuthorized: false,
  closureVerified: false,
} as const;
function firstAttempt(attempt: number, count: number, limit: number | undefined) {
  need(attempt === 1 && count === 1 && limit === 0, "PRIVATE_CENTER_STEP_REEXECUTION");
}

// Only the immutable deployment window, not instance parameters or events,
// identifies the release plan, target, migration set, or verifier key.
function parseWindow(raw: string): PrivateCenterWindow {
  need(typeof raw === "string" && raw.length > 0 && raw.length <= 32768, "PRIVATE_CENTER_WINDOW_MISSING");
  const pin = JSON.parse(raw) as PrivateCenterWindow;
  need(pin && typeof pin === "object" && pin.plan && typeof pin.plan === "object" &&
    /^[A-Za-z0-9_-]{1,100}$/.test(pin.instanceId) &&
    /^[a-f0-9]{64}$/.test(pin.migrationDigest) &&
    Array.isArray(pin.migrations) && pin.migrations.length > 0 &&
    pin.migrations.every(n => typeof n === "string" && /^\d{4}_[A-Za-z0-9_]+\.sql$/.test(n)) &&
    new Set(pin.migrations).size === pin.migrations.length &&
    pin.publicKey?.kty === "EC" && pin.publicKey.crv === "P-256" &&
    typeof pin.publicKey.x === "string" && typeof pin.publicKey.y === "string" &&
    pin.publicKey.d === undefined, "PRIVATE_CENTER_WINDOW_DRIFT");
  return Object.freeze({
    ...pin, plan: Object.freeze({ ...pin.plan }),
    migrations: Object.freeze(pin.migrations.map((name: unknown) => { need(typeof name === "string", "PRIVATE_CENTER_MIGRATION_SHAPE"); return name; })),
    publicKey: Object.freeze({ ...pin.publicKey }),
  });
}

// Each phase consumes an independently signed observation within its own
// durable step. Never wait for an event inside a step.do callback. The D1
// command receipt and atomic guard remain the durable duplicate-write fence.
export async function runPrivateCenterWindow(
  db: D1Database,
  rawWindow: string,
  instance: { instanceId: string; workflowName: string; payload: Trigger },
  driver: CenterPhaseDriver,
  clock: () => Date = () => new Date(),
) {
  let batchAttempted: boolean | null = false;
  let outcomeUncertain = false;
  let phase: Phase | "ADMISSION" = "ADMISSION";
  try {
    const pin = parseWindow(rawWindow);
    const p = pin.plan;
    need(instance.instanceId === pin.instanceId && instance.workflowName === workflowName &&
      instance.payload && JSON.stringify(instance.payload) === JSON.stringify({ windowId: p.windowId }),
      "PRIVATE_CENTER_INSTANCE_DRIFT");
    const key = await crypto.subtle.importKey("jwk", pin.publicKey,
      { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const verify = (targetPhase: Phase, grant: SignedCenterGrant) =>
      verifyPrivateCenterGrant({ phase: targetPhase, instanceId: pin.instanceId,
        migrationDigest: pin.migrationDigest, plan: p }, grant, key, clock);
    phase = "PREPARE";
    const prepGrant = await driver.wait(phase);
    const preparation = await driver.step("prepare-center-readonly", async (attempt, count, limit) => {
      firstAttempt(attempt, count, limit);
      const signed = await verify("PREPARE", prepGrant);
      await readCleanCandidateBinding(db, pin.migrations);
      const prepared = await prepareGreenfieldInitialCenter(db, p, signed.observation, clock());
      need(prepared.status === "PREPARED_BATCH_ONLY", "PRIVATE_CENTER_NOT_BLANK");
      await verify("PREPARE", prepGrant);
      return { status: "PREPARED_READONLY", at: clock().toISOString() };
    });
    need(preparation.status === "PREPARED_READONLY" && preparation.at, "PRIVATE_CENTER_PREPARE_HOLD");
    phase = "COMMIT";
    const commitGrant = await driver.wait(phase);
    // From this point a step exception can mean the write committed but its
    // durable step result was lost. Do not assume zero writes on exception.
    batchAttempted = null;
    outcomeUncertain = true;
    const commit = await driver.step("commit-center-once", async (attempt, count, limit) => {
      if (attempt !== 1 || count !== 1 || limit !== 0)
        return { status: "HOLD_STEP_REEXECUTION", outcomeUncertain: true };
      const signed = await verify("COMMIT", commitGrant);
      need(Date.parse(signed.observation.observedAt) >= Date.parse(preparation.at!),
        "PRIVATE_CENTER_COMMIT_OBSERVATION_ORDER");
      await verifyCleanCandidateSchema(db, pin.migrations);
      const prepared = await prepareGreenfieldInitialCenter(db, p, signed.observation, clock());
      if (prepared.status !== "PREPARED_BATCH_ONLY")
        return { status: "HOLD_EXISTING_RECEIPT", batchAttempted: false, outcomeUncertain: true };
      need(prepared.statements.length === 3, "PRIVATE_CENTER_BATCH_SHAPE");
      await verify("COMMIT", commitGrant);
      let uncertain: boolean;
      try {
        const result = await db.batch(prepared.statements);
        uncertain = result.length !== 3 || result.some(r => r.success !== true);
      } catch {
        uncertain = true;
      }
      return { status: "BATCH_ATTEMPT_OBSERVED", at: clock().toISOString(),
        centerId: prepared.centerId, batchAttempted: true, outcomeUncertain: uncertain };
    });
    batchAttempted = commit.batchAttempted ?? null;
    outcomeUncertain = commit.outcomeUncertain ?? true;
    need(commit.status === "BATCH_ATTEMPT_OBSERVED" && commit.at && commit.centerId,
      "PRIVATE_CENTER_COMMIT_HOLD");
    phase = "READBACK";
    const readGrant = await driver.wait(phase);
    const readback = await driver.step("readback-exact-center", async (attempt, count, limit) => {
      firstAttempt(attempt, count, limit);
      const signed = await verify("READBACK", readGrant);
      need(Date.parse(signed.observation.observedAt) >= Date.parse(commit.at!),
        "PRIVATE_CENTER_READBACK_OBSERVATION_ORDER");
      await verifyCleanCandidateSchema(db, pin.migrations);
      const exact = await prepareGreenfieldInitialCenter(db, p, signed.observation, clock());
      need(exact.status === "REVIEW_REPLAY_ONLY" && exact.centerId === commit.centerId,
        "PRIVATE_CENTER_RECEIPT_DRIFT");
      await verify("READBACK", readGrant);
      return { status: "EXACT_CENTER_COMMIT_OBSERVED", centerId: exact.centerId };
    });
    need(readback.status === "EXACT_CENTER_COMMIT_OBSERVED" && readback.centerId === commit.centerId,
      "PRIVATE_CENTER_READBACK_HOLD");
    return { status: "EXACT_CENTER_COMMIT_OBSERVED" as const, phase,
      centerId: readback.centerId, batchAttempted: true, outcomeUncertain,
      ...authority };
  } catch {
    return { status: batchAttempted === false && !outcomeUncertain
      ? "HOLD_BEFORE_BATCH" as const : "HOLD_REQUIRES_INDEPENDENT_READBACK" as const,
      phase, batchAttempted, outcomeUncertain, ...authority };
  }
}

export class PrivateCenterWorkflow extends WorkflowEntrypoint<PrivateCenterEnv, Trigger> {
  override async run(event: Readonly<WorkflowEvent<Trigger>>, step: WorkflowStep) {
    if (!this.env.DB || Object.keys(this.env).some(k =>
      !["DB", "PINO_PRIVATE_CENTER_WINDOW", "CENTER_WORKFLOW"].includes(k))) {
      return { status: "HOLD_BEFORE_BATCH", ...authority };
    }
    const driver: CenterPhaseDriver = {
      wait: async phase => (await step.waitForEvent<SignedCenterGrant>(
        "await-" + phase.toLowerCase(), { type: "PAP1017_" + phase, timeout: "5 minutes" })).payload,
      step: (name, callback) => step.do(name, {
        retries: { limit: 0, delay: 1000 }, timeout: "30 seconds",
      }, ctx => callback(ctx.attempt, ctx.step.count, ctx.config.retries?.limit)),
    };
    return runPrivateCenterWindow(this.env.DB, this.env.PINO_PRIVATE_CENTER_WINDOW,
      { instanceId: event.instanceId, workflowName: event.workflowName, payload: event.payload }, driver);
  }
}

// Deny all HTTP requests even if a route is accidentally attached.
export default {
  fetch() { return new Response(null, { status: 404 }); },
};
