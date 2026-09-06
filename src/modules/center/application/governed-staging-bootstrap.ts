import { createRequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { Center } from "../domain/center";
import { D1CenterRepository } from "../infrastructure/d1/center-repository";
import {
  INITIAL_CENTER_MEANING,
  createInitialCenterCandidate,
  matchesInitialCenterMeaning,
} from "./bootstrap";

export const STAGING_INITIAL_CENTER_COMMAND_SCOPE = "platform.staging.center.bootstrap.v1";
export const STAGING_INITIAL_CENTER_AUDIT_ACTION = "PLT_STAGING_INITIAL_CENTER_BOOTSTRAPPED";

const AUTHORIZATION_REPOSITORY = "vmtct/pino-core";
const AUTHORIZATION_ACTOR = "vmtct";
const AUTHORIZATION_TITLE = "[GPT] Staging initial Center bootstrap";
const AUTHORIZATION_TOKEN = "CONFIRM: BOOTSTRAP_STAGING_INITIAL_CENTER";

export interface GovernedStagingInitialCenterBootstrapInput {
  coreSha: string;
  founderIssueNumber: number;
  workflowRunId: string;
  now?: Date;
}

export interface GovernedStagingInitialCenterBootstrapResult {
  status: "PASS";
  transition: "CREATED" | "REPLAYED" | "EXISTING";
  centerId: string;
  centerKey: string;
  displayName: string;
  timeZone: string;
  centerStatus: string;
  coreSha: string;
  founderIssueNumber: number;
  idempotencyKeyHash: string | null;
}

interface ReceiptRow {
  request_fingerprint: string;
  subject_id: string;
  result_json: string;
}

interface ReceiptResult {
  centerId: string;
  centerKey: string;
  displayName: string;
  timeZone: string;
  centerStatus: string;
  coreSha: string;
  founderIssueNumber: number;
}

export async function bootstrapGovernedStagingInitialCenter(
  db: D1Database,
  input: GovernedStagingInitialCenterBootstrapInput,
): Promise<GovernedStagingInitialCenterBootstrapResult> {
  const normalized = validateInput(input);
  const identity = await stagingInitialCenterBootstrapIdentity(normalized.coreSha, normalized.founderIssueNumber);
  const centers = new D1CenterRepository(db);

  const existingReceipt = await readReceipt(db, identity.idempotencyKeyHash);
  if (existingReceipt) {
    return replayReceipt(centers, existingReceipt, identity.requestFingerprint, normalized);
  }

  const existingCenter = await centers.findByKey(INITIAL_CENTER_MEANING.key);
  if (existingCenter) {
    assertInitialMeaning(existingCenter);
    return resultFromCenter(existingCenter, normalized, "EXISTING", null);
  }

  const candidate = createInitialCenterCandidate(normalized.now);
  const receiptResult: ReceiptResult = {
    centerId: candidate.id,
    centerKey: candidate.key,
    displayName: candidate.displayName,
    timeZone: candidate.timeZone,
    centerStatus: candidate.status,
    coreSha: normalized.coreSha,
    founderIssueNumber: normalized.founderIssueNumber,
  };
  const context = createRequestContext("staging");
  const audit = createAuditEvent(
    context,
    STAGING_INITIAL_CENTER_AUDIT_ACTION,
    "center",
    candidate.id,
    {
      authorizationRepository: AUTHORIZATION_REPOSITORY,
      authorizationActor: AUTHORIZATION_ACTOR,
      authorizationIssueNumber: normalized.founderIssueNumber,
      coreSha: normalized.coreSha,
      workflowRunId: normalized.workflowRunId,
      beforeState: "ABSENT",
      centerKey: candidate.key,
      displayName: candidate.displayName,
      timeZone: candidate.timeZone,
      status: candidate.status,
      commandScope: STAGING_INITIAL_CENTER_COMMAND_SCOPE,
      idempotencyKeyHash: identity.idempotencyKeyHash,
      requestFingerprint: identity.requestFingerprint,
    },
    { type: "system", id: null },
    candidate.createdAt,
  );
  const receipt = db.prepare(`
    INSERT INTO command_receipts(
      id, command_scope, idempotency_key_hash, request_fingerprint,
      subject_id, result_json, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(
    createCanonicalId<"command_receipt">(normalized.now.getTime()),
    STAGING_INITIAL_CENTER_COMMAND_SCOPE,
    identity.idempotencyKeyHash,
    identity.requestFingerprint,
    candidate.id,
    JSON.stringify(receiptResult),
    candidate.createdAt,
  );

  try {
    await new D1AtomicWriter(db).commit([
      centers.prepareInsert(candidate),
      receipt,
      new AuditRepository(db).prepareAppend(audit),
    ]);
  } catch (cause) {
    return reconcileAfterFailedWinner(db, centers, identity, normalized, cause);
  }

  const committedCenter = await centers.findByKey(INITIAL_CENTER_MEANING.key);
  const committedReceipt = await readReceipt(db, identity.idempotencyKeyHash);
  if (!committedCenter || !committedReceipt) stateConflict("Bootstrap winner did not persist its complete atomic state");
  assertInitialMeaning(committedCenter);
  assertReceipt(committedReceipt, identity.requestFingerprint, normalized, committedCenter);
  return resultFromCenter(committedCenter, normalized, "CREATED", identity.idempotencyKeyHash);
}

export async function stagingInitialCenterBootstrapIdentity(coreSha: string, founderIssueNumber: number): Promise<{
  idempotencyKeyHash: string;
  requestFingerprint: string;
}> {
  const normalizedSha = normalizeCoreSha(coreSha);
  const issue = positiveInteger(founderIssueNumber, "founderIssueNumber");
  const idempotencyKeyHash = await sha256Hex(`v1\n${normalizedSha}\n${issue}`);
  const requestFingerprint = await sha256Hex(JSON.stringify({
    schemaVersion: 1,
    repository: AUTHORIZATION_REPOSITORY,
    actor: AUTHORIZATION_ACTOR,
    title: AUTHORIZATION_TITLE,
    confirmationToken: AUTHORIZATION_TOKEN,
    coreSha: normalizedSha,
    founderIssueNumber: issue,
    environment: "staging",
    center: INITIAL_CENTER_MEANING,
  }));
  return { idempotencyKeyHash, requestFingerprint };
}

async function reconcileAfterFailedWinner(
  db: D1Database,
  centers: D1CenterRepository,
  identity: { idempotencyKeyHash: string; requestFingerprint: string },
  input: Required<GovernedStagingInitialCenterBootstrapInput>,
  cause: unknown,
): Promise<GovernedStagingInitialCenterBootstrapResult> {
  const racedReceipt = await readReceipt(db, identity.idempotencyKeyHash);
  if (racedReceipt) return replayReceipt(centers, racedReceipt, identity.requestFingerprint, input);

  const racedCenter = await centers.findByKey(INITIAL_CENTER_MEANING.key);
  if (racedCenter) {
    assertInitialMeaning(racedCenter);
    return resultFromCenter(racedCenter, input, "EXISTING", null);
  }
  throw cause;
}

async function replayReceipt(
  centers: D1CenterRepository,
  receipt: ReceiptRow,
  requestFingerprint: string,
  input: Required<GovernedStagingInitialCenterBootstrapInput>,
): Promise<GovernedStagingInitialCenterBootstrapResult> {
  if (receipt.request_fingerprint !== requestFingerprint) {
    stateConflict("Staging Center bootstrap receipt was reused with a different request fingerprint");
  }
  const center = await centers.findByKey(INITIAL_CENTER_MEANING.key);
  if (!center) stateConflict("Staging Center bootstrap receipt exists without its canonical Center");
  assertInitialMeaning(center);
  assertReceipt(receipt, requestFingerprint, input, center);
  return resultFromCenter(center, input, "REPLAYED", (await stagingInitialCenterBootstrapIdentity(input.coreSha, input.founderIssueNumber)).idempotencyKeyHash);
}

function assertReceipt(
  receipt: ReceiptRow,
  requestFingerprint: string,
  input: Required<GovernedStagingInitialCenterBootstrapInput>,
  center: Center,
): void {
  if (receipt.request_fingerprint !== requestFingerprint || receipt.subject_id !== center.id) {
    stateConflict("Staging Center bootstrap receipt does not match canonical Center state");
  }
  let parsed: ReceiptResult;
  try {
    parsed = JSON.parse(receipt.result_json) as ReceiptResult;
  } catch {
    stateConflict("Staging Center bootstrap receipt result is invalid");
  }
  if (
    parsed.centerId !== center.id
    || parsed.centerKey !== center.key
    || parsed.displayName !== center.displayName
    || parsed.timeZone !== center.timeZone
    || parsed.centerStatus !== center.status
    || parsed.coreSha !== input.coreSha
    || parsed.founderIssueNumber !== input.founderIssueNumber
  ) {
    stateConflict("Staging Center bootstrap receipt result conflicts with canonical state");
  }
}

async function readReceipt(db: D1Database, idempotencyKeyHash: string): Promise<ReceiptRow | null> {
  return db.prepare(`
    SELECT request_fingerprint, subject_id, result_json
    FROM command_receipts
    WHERE command_scope = ? AND idempotency_key_hash = ?
  `).bind(STAGING_INITIAL_CENTER_COMMAND_SCOPE, idempotencyKeyHash).first<ReceiptRow>();
}

function assertInitialMeaning(center: Center): void {
  if (!matchesInitialCenterMeaning(center)) {
    throw new DomainError({
      code: ErrorCode.CenterBootstrapConflict,
      message: "Initial Center conflicts with canonical Center state",
      category: "conflict",
      httpStatus: 409,
    });
  }
}

function resultFromCenter(
  center: Center,
  input: Required<GovernedStagingInitialCenterBootstrapInput>,
  transition: GovernedStagingInitialCenterBootstrapResult["transition"],
  idempotencyKeyHash: string | null,
): GovernedStagingInitialCenterBootstrapResult {
  return {
    status: "PASS",
    transition,
    centerId: center.id,
    centerKey: center.key,
    displayName: center.displayName,
    timeZone: center.timeZone,
    centerStatus: center.status,
    coreSha: input.coreSha,
    founderIssueNumber: input.founderIssueNumber,
    idempotencyKeyHash,
  };
}

function validateInput(input: GovernedStagingInitialCenterBootstrapInput): Required<GovernedStagingInitialCenterBootstrapInput> {
  const now = input.now ?? new Date();
  if (Number.isNaN(now.getTime())) invalidInput("now");
  const workflowRunId = String(input.workflowRunId).trim();
  if (!/^[1-9][0-9]*$/.test(workflowRunId)) invalidInput("workflowRunId");
  return {
    coreSha: normalizeCoreSha(input.coreSha),
    founderIssueNumber: positiveInteger(input.founderIssueNumber, "founderIssueNumber"),
    workflowRunId,
    now,
  };
}

function normalizeCoreSha(value: string): string {
  const candidate = String(value).trim().toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(candidate)) invalidInput("coreSha");
  return candidate;
}

function positiveInteger(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) invalidInput(field);
  return value;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function invalidInput(field: string): never {
  throw new DomainError({
    code: ErrorCode.InvalidInput,
    message: `Invalid governed staging Center bootstrap ${field}`,
    category: "validation",
    httpStatus: 400,
  });
}

function stateConflict(message: string): never {
  throw new DomainError({
    code: ErrorCode.Conflict,
    message,
    category: "conflict",
    httpStatus: 409,
  });
}
