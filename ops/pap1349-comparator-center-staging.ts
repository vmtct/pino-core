/**
 * PAP-1349 — one scoped, audited Center bootstrap on isolated Core Staging.
 * Never use for Production, user-provided center keys or generic Center CRUD.
 */
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { getPlatformProxy } from "wrangler";
import { createRequestContext } from "../src/app/request-context";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { createAuditEvent } from "../src/platform/audit/audit-factory";
import { AuditRepository } from "../src/platform/audit/audit-repository";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { D1AtomicWriter } from "../src/platform/persistence/atomic-writer";

export const COMPARATOR_CENTER = Object.freeze({
  key: "e2e-comparator",
  displayName: "[E2E] Comparator",
  timeZone: "Asia/Ho_Chi_Minh",
  status: "active" as const,
});
export const COMPARATOR_CONFIRM = "PAP1349_STAGING_E2E_COMPARATOR_ONLY";
export const COMPARATOR_SCOPE = "platform.staging.pap1349.comparator-center.v1";
const STAGING_D1_ID = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const SHA_PATTERN = /^[0-9a-f]{40}$/;

export interface ComparatorExecution {
  coreSha: string;
  workflowRunId: string;
  issueKey: "PAP-1349";
}
export interface ComparatorResult {
  status: "PASS";
  transition: "CREATED" | "EXISTING" | "REPLAYED";
  centerId: string;
  centerKey: string;
  coreSha: string;
  workflowRunId: string;
  auditAction: string;
}
const AUDIT_ACTION = "PLT_PAP1349_STAGING_COMPARATOR_CENTER_BOOTSTRAPPED";

export function assertPap1349Execution(env: Record<string,string|undefined>): ComparatorExecution {
  const expected: Record<string,string> = {
    GITHUB_ACTIONS: "true",
    GITHUB_REPOSITORY: "vmtct/pino-core",
    GITHUB_ACTOR: "vmtct",
    GITHUB_REF: "refs/heads/main",
    PINO_APP_ENV: "staging",
    PAP1349_ISSUE: "PAP-1349",
    PAP1349_CONFIRM: COMPARATOR_CONFIRM,
    CLOUDFLARE_ACCOUNT_ID: "952c3c8a236f8e4cbcf6ee10b86ad70c",
    PAP1349_STAGING_D1_ID: STAGING_D1_ID,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (env[key] !== value) throw new Error("PAP1349_EXECUTION_REJECTED_" + key);
  }
  const coreSha = (env.CORE_SHA ?? "").toLowerCase();
  if (!SHA_PATTERN.test(coreSha) || env.GITHUB_SHA?.toLowerCase() !== coreSha) {
    throw new Error("PAP1349_EXACT_MAIN_SHA_REQUIRED");
  }
  if (!/^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID ?? "")) throw new Error("PAP1349_WORKFLOW_ID_REQUIRED");
  if (!env.CLOUDFLARE_API_TOKEN) throw new Error("PAP1349_STAGING_TOKEN_REQUIRED");
  return { coreSha, workflowRunId: env.GITHUB_RUN_ID!, issueKey: "PAP-1349" };
}

function assertCanonicalCenter(center: { key:string; displayName:string; timeZone:string; status:string }) {
  for (const key of ["key", "displayName", "timeZone", "status"] as const) {
    if (center[key] !== COMPARATOR_CENTER[key]) throw new Error("PAP1349_CENTER_MEANING_CONFLICT_" + key);
  }
}
const sha256 = (input: string) => createHash("sha256").update(input).digest("hex");

/** Idempotent Center domain command; Center + receipt + audit commit together. */
export async function provisionPap1349ComparatorCenter(db: D1Database, execution: ComparatorExecution, now = new Date()): Promise<ComparatorResult> {
  if (!SHA_PATTERN.test(execution.coreSha) || execution.issueKey !== "PAP-1349" || !/^[1-9][0-9]*$/.test(execution.workflowRunId)) {
    throw new Error("PAP1349_UNAUTHORIZED_COMMAND_IDENTITY");
  }
  if (Number.isNaN(now.getTime())) throw new Error("PAP1349_INVALID_CLOCK");
  const centerRepo = new D1CenterRepository(db);
  const existing = await centerRepo.findByKey(COMPARATOR_CENTER.key);
  if (existing) {
    assertCanonicalCenter(existing);
    return { status:"PASS", transition:"EXISTING", centerId:existing.id, centerKey:existing.key,
      coreSha:execution.coreSha, workflowRunId:execution.workflowRunId, auditAction:AUDIT_ACTION };
  }
  const at = now.toISOString();
  const center = { ...COMPARATOR_CENTER, id:createCanonicalId<"center">(now.getTime()), createdAt:at, updatedAt:at };
  const idempotencyKeyHash = sha256("PAP1349\n" + execution.coreSha + "\n" + execution.workflowRunId);
  const requestFingerprint = sha256(JSON.stringify({ scope:COMPARATOR_SCOPE, center:COMPARATOR_CENTER, issueKey:execution.issueKey,
    coreSha:execution.coreSha, workflowRunId:execution.workflowRunId, stagingD1:STAGING_D1_ID }));
  const event = createAuditEvent(createRequestContext("staging"), AUDIT_ACTION, "center", center.id, {
    commandScope:COMPARATOR_SCOPE, issueKey:execution.issueKey, coreSha:execution.coreSha,
    workflowRunId:execution.workflowRunId, beforeState:"ABSENT", afterState:"active", centerKey:center.key,
    idempotencyKeyHash, requestFingerprint,
  }, {type:"system",id:null}, at);
  const receipt = db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
    VALUES(?,?,?,?,?,?,?)`).bind(createCanonicalId<"command_receipt">(now.getTime()), COMPARATOR_SCOPE, idempotencyKeyHash,
    requestFingerprint, center.id, JSON.stringify({centerId:center.id,centerKey:center.key,status:center.status}), at);
  try {
    await new D1AtomicWriter(db).commit([centerRepo.prepareInsert(center), receipt, new AuditRepository(db).prepareAppend(event)]);
  } catch (error) {
    // A concurrent winner is acceptable only after exact canonical readback.
    const raced = await centerRepo.findByKey(COMPARATOR_CENTER.key);
    if (!raced) throw error;
    assertCanonicalCenter(raced);
    return { status:"PASS",transition:"REPLAYED",centerId:raced.id,centerKey:raced.key,
      coreSha:execution.coreSha,workflowRunId:execution.workflowRunId,auditAction:AUDIT_ACTION };
  }
  const actual = await centerRepo.findByKey(COMPARATOR_CENTER.key);
  if (!actual || actual.id !== center.id) throw new Error("PAP1349_POSTCOMMIT_CENTER_DRIFT");
  assertCanonicalCenter(actual);
  return { status:"PASS",transition:"CREATED",centerId:actual.id,centerKey:actual.key,
    coreSha:execution.coreSha,workflowRunId:execution.workflowRunId,auditAction:AUDIT_ACTION };
}

export async function runPap1349StagingComparator(env: Record<string,string|undefined> = process.env) {
  const execution = assertPap1349Execution(env);
  const proxy = await getPlatformProxy<{DB:D1Database}>({
    configPath: "ops/wrangler.workforce-onboarding-staging.jsonc",
    remoteBindings: true, persist: false, envFiles: [],
  });
  try {
    if (!proxy.env.DB) throw new Error("PAP1349_STAGING_DB_MISSING");
    return await provisionPap1349ComparatorCenter(proxy.env.DB, execution);
  } finally {
    await proxy.dispose();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runPap1349StagingComparator().then(result => process.stdout.write(JSON.stringify(result) + "\n"))
    .catch(error => { process.stderr.write(error instanceof Error ? error.message : "PAP1349_UNKNOWN_FAILURE"); process.exitCode = 1; });
}
