/**
 * PAP-2033 — one scoped, audited Center bootstrap on isolated Core Staging.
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
  key: "pap2033-wish-qa",
  displayName: "[QA] PAP2033 Wish",
  timeZone: "Asia/Ho_Chi_Minh",
  status: "active" as const,
});
export const COMPARATOR_CONFIRM = "PAP2033_STAGING_WISH_QA_CENTER_ONLY";
export const COMPARATOR_SCOPE = "platform.staging.pap2033.wish-center.v1";
const STAGING_D1_ID = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const SHA_PATTERN = /^[0-9a-f]{40}$/;

export interface ComparatorExecution {
  coreSha: string;
  workflowRunId: string;
  issueKey: "PAP-2033";
}
export interface ComparatorResult {
  status: "PASS";
  transition: "CREATED" | "EXISTING";
  centerId: string;
  centerKey: string;
  coreSha: string;
  workflowRunId: string;
  auditAction: string;
}
const AUDIT_ACTION = "PLT_PAP2033_CENTER_STAGING_WISH_QA_CENTER_BOOTSTRAPPED";

export function assertPap2033WishExecution(env: Record<string,string|undefined>): ComparatorExecution {
  const expected: Record<string,string> = {
    GITHUB_ACTIONS: "true",
    GITHUB_REPOSITORY: "vmtct/pino-core",
    GITHUB_ACTOR: "vmtct",
    GITHUB_REF: "refs/heads/main",
    PINO_APP_ENV: "staging",
    PAP2033_CENTER_ISSUE: "PAP-2033",
    PAP2033_CENTER_CONFIRM: COMPARATOR_CONFIRM,
    CLOUDFLARE_ACCOUNT_ID: "952c3c8a236f8e4cbcf6ee10b86ad70c",
    PAP2033_CENTER_STAGING_D1_ID: STAGING_D1_ID,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (env[key] !== value) throw new Error("PAP2033_CENTER_EXECUTION_REJECTED_" + key);
  }
  const coreSha = (env.CORE_SHA ?? "").toLowerCase();
  if (!SHA_PATTERN.test(coreSha) || env.GITHUB_SHA?.toLowerCase() !== coreSha) {
    throw new Error("PAP2033_CENTER_EXACT_MAIN_SHA_REQUIRED");
  }
  if (!/^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID ?? "")) throw new Error("PAP2033_CENTER_WORKFLOW_ID_REQUIRED");
  if (!env.CLOUDFLARE_API_TOKEN) throw new Error("PAP2033_CENTER_STAGING_TOKEN_REQUIRED");
  return { coreSha, workflowRunId: env.GITHUB_RUN_ID!, issueKey: "PAP-2033" };
}

function assertCanonicalCenter(center: { key:string; displayName:string; timeZone:string; status:string }) {
  for (const key of ["key", "displayName", "timeZone", "status"] as const) {
    if (center[key] !== COMPARATOR_CENTER[key]) throw new Error("PAP2033_CENTER_CENTER_MEANING_CONFLICT_" + key);
  }
}
const sha256 = (input: string) => createHash("sha256").update(input).digest("hex");

async function verifyFixtureReceipt(db: D1Database, centerId: string): Promise<void> {
  const proof = await db.prepare(`
    SELECT r.idempotency_key_hash AS idem, r.request_fingerprint AS fingerprint,
           json_extract(a.payload_json,'$.coreSha') AS coreSha,
           json_extract(a.payload_json,'$.workflowRunId') AS workflowRunId
    FROM command_receipts r JOIN audit_events a ON a.subject_id=r.subject_id
    WHERE r.command_scope=? AND r.subject_id=?
      AND a.action=? AND a.subject_type='center' AND a.environment='staging'
      AND a.actor_type='system' AND a.actor_id IS NULL AND a.outcome='succeeded'
      AND json_extract(r.result_json,'$.centerId')=r.subject_id
      AND json_extract(r.result_json,'$.centerKey')=?
      AND json_extract(r.result_json,'$.status')='active'
      AND json_extract(a.payload_json,'$.commandScope')=r.command_scope
      AND json_extract(a.payload_json,'$.centerKey')=?
      AND json_extract(a.payload_json,'$.issueKey')='PAP-2033'
      AND json_extract(a.payload_json,'$.beforeState')='ABSENT'
      AND json_extract(a.payload_json,'$.afterState')='active'
      AND json_extract(a.payload_json,'$.idempotencyKeyHash')=r.idempotency_key_hash
      AND json_extract(a.payload_json,'$.requestFingerprint')=r.request_fingerprint
      AND a.occurred_at=r.completed_at
      AND (SELECT COUNT(*) FROM audit_events x WHERE x.subject_id=r.subject_id AND x.action=a.action)=1
  `).bind(COMPARATOR_SCOPE, centerId, AUDIT_ACTION, COMPARATOR_CENTER.key, COMPARATOR_CENTER.key)
    .first<{idem:string;fingerprint:string;coreSha:string;workflowRunId:string}>();
  if (!proof || !SHA_PATTERN.test(proof.coreSha) || !/^[1-9][0-9]*$/.test(proof.workflowRunId)
      || proof.idem !== sha256("PAP2033_CENTER\n"+proof.coreSha+"\n"+proof.workflowRunId)
      || proof.fingerprint !== sha256(JSON.stringify({scope:COMPARATOR_SCOPE,center:COMPARATOR_CENTER,issueKey:"PAP-2033",
        coreSha:proof.coreSha,workflowRunId:proof.workflowRunId,stagingD1:STAGING_D1_ID}))) {
    throw new Error("PAP2033_CENTER_RECEIPT_UNVERIFIED");
  }
}

/** Idempotent Center domain command; Center + receipt + audit commit together. */
export async function provisionPap2033WishComparatorCenter(db: D1Database, execution: ComparatorExecution, now = new Date()): Promise<ComparatorResult> {
  if (!SHA_PATTERN.test(execution.coreSha) || execution.issueKey !== "PAP-2033" || !/^[1-9][0-9]*$/.test(execution.workflowRunId)) {
    throw new Error("PAP2033_CENTER_UNAUTHORIZED_COMMAND_IDENTITY");
  }
  if (Number.isNaN(now.getTime())) throw new Error("PAP2033_CENTER_INVALID_CLOCK");
  const centerRepo = new D1CenterRepository(db);
  const existing = await centerRepo.findByKey(COMPARATOR_CENTER.key);
  if (existing) {
    assertCanonicalCenter(existing);
    await verifyFixtureReceipt(db, existing.id);
    return { status:"PASS", transition:"EXISTING", centerId:existing.id, centerKey:existing.key,
      coreSha:execution.coreSha, workflowRunId:execution.workflowRunId, auditAction:AUDIT_ACTION };
  }
  const at = now.toISOString();
  const center = { ...COMPARATOR_CENTER, id:createCanonicalId<"center">(now.getTime()), createdAt:at, updatedAt:at };
  const idempotencyKeyHash = sha256("PAP2033_CENTER\n" + execution.coreSha + "\n" + execution.workflowRunId);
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
  // Fail closed on any failed atomic batch. A concurrent Center alone is not
  // evidence of this command's receipt and audit. A subsequent authorized run
  // may inspect the canonical Center through the non-mutating EXISTING path.
  await new D1AtomicWriter(db).commit([centerRepo.prepareInsert(center), receipt, new AuditRepository(db).prepareAppend(event)]);
  const actual = await centerRepo.findByKey(COMPARATOR_CENTER.key);
  if (!actual || actual.id !== center.id) throw new Error("PAP2033_CENTER_POSTCOMMIT_CENTER_DRIFT");
  assertCanonicalCenter(actual);
  await verifyFixtureReceipt(db, actual.id);
  return { status:"PASS",transition:"CREATED",centerId:actual.id,centerKey:actual.key,
    coreSha:execution.coreSha,workflowRunId:execution.workflowRunId,auditAction:AUDIT_ACTION };
}

export async function runPap2033WishStagingComparator(env: Record<string,string|undefined> = process.env) {
  const execution = assertPap2033WishExecution(env);
  const proxy = await getPlatformProxy<{DB:D1Database}>({
    configPath: "ops/wrangler.workforce-onboarding-staging.jsonc",
    remoteBindings: true, persist: false, envFiles: [],
  });
  try {
    if (!proxy.env.DB) throw new Error("PAP2033_CENTER_STAGING_DB_MISSING");
    return await provisionPap2033WishComparatorCenter(proxy.env.DB, execution);
  } finally {
    await proxy.dispose();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runPap2033WishStagingComparator().then(result => process.stdout.write(JSON.stringify(result) + "\n"))
    .catch(error => { process.stderr.write(error instanceof Error ? error.message : "PAP2033_CENTER_UNKNOWN_FAILURE"); process.exitCode = 1; });
}
