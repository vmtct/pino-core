import { createRequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { Center, CenterId } from "../domain/center";
import type { CenterRepository } from "../domain/center-repository";
import { D1CenterRepository } from "../infrastructure/d1/center-repository";
import {
  INITIAL_CENTER_MEANING,
  ensureInitialCenter,
  matchesInitialCenterMeaning,
} from "./bootstrap";

export const STAGING_INITIAL_CENTER_COMMAND_SCOPE = "platform.staging.center.bootstrap.v1";
export const STAGING_INITIAL_CENTER_AUDIT_ACTION = "PLT_STAGING_INITIAL_CENTER_BOOTSTRAPPED";

const AUTHORIZATION_REPOSITORY = "vmtct/pino-core";
const AUTHORIZATION_ACTOR = "vmtct";
const AUTHORIZATION_TITLE = "[GPT] Staging initial Center bootstrap";
const AUTHORIZATION_TOKEN = "CONFIRM: BOOTSTRAP_STAGING_INITIAL_CENTER";

// PAP-2760: fixed one-shot target; no arbitrary Center CRUD or rename authority.
export const STAGING_THN_CENTER_COMMAND_SCOPE = "platform.staging.center.bootstrap.thn.v1";
export const STAGING_THN_CENTER_AUDIT_ACTION = "PLT_STAGING_THN_CENTER_BOOTSTRAPPED";
const THN_CENTER_MEANING = { key: "thn", displayName: "THN", timeZone: "Asia/Ho_Chi_Minh", status: "active" } as const;
const THN_AUTHORIZATION_TITLE = "[GPT] Staging THN Center bootstrap";
const THN_AUTHORIZATION_TOKEN = "CONFIRM: BOOTSTRAP_STAGING_THN_CENTER";
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type BootstrapOperation = {
  meaning: Pick<Center, "key" | "displayName" | "timeZone" | "status">;
  commandScope: string;
  auditAction: string;
  expectedCurrentCenterId?: string;
};
const INITIAL_OPERATION: BootstrapOperation = {
  meaning: INITIAL_CENTER_MEANING, commandScope: STAGING_INITIAL_CENTER_COMMAND_SCOPE, auditAction: STAGING_INITIAL_CENTER_AUDIT_ACTION,
};
const THN_OPERATION: BootstrapOperation = {
  meaning: THN_CENTER_MEANING, commandScope: STAGING_THN_CENTER_COMMAND_SCOPE, auditAction: STAGING_THN_CENTER_AUDIT_ACTION,
};

export interface GovernedStagingThnCenterBootstrapInput extends GovernedStagingInitialCenterBootstrapInput {
  expectedCurrentCenterId: string;
}
export interface GovernedStagingThnCenterBootstrapResult extends GovernedStagingInitialCenterBootstrapResult {
  expectedCurrentCenterId: string;
}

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

type NormalizedInput = Required<GovernedStagingInitialCenterBootstrapInput>;
type BootstrapIdentity = { idempotencyKeyHash: string; requestFingerprint: string };
type Transition = GovernedStagingInitialCenterBootstrapResult["transition"];

export async function bootstrapGovernedStagingInitialCenter(
  db: D1Database,
  input: GovernedStagingInitialCenterBootstrapInput,
): Promise<GovernedStagingInitialCenterBootstrapResult> {
  const normalized = validateInput(input);
  const identity = await stagingInitialCenterBootstrapIdentity(normalized.coreSha, normalized.founderIssueNumber);
  const governedCenters = new GovernedStagingCenterRepository(db, normalized, identity);

  // Center owns the initial-Center application entry point. The governed repository
  // adapter supplies only the protected persistence semantics needed by PLT-RELEASE.
  const center = await ensureInitialCenter(governedCenters, normalized.now);
  const transition = governedCenters.requireTransition();
  return resultFromCenter(
    center,
    normalized,
    transition,
    transition === "EXISTING" ? null : identity.idempotencyKeyHash,
  );
}

/**
 * Create/replay exactly THN. Verify the old Center by immutable ID and original
 * meaning; never rename, transfer data, widen ACL or attach devices in this step.
 * The caller must supply independently authorized Staging storage and writer custody.
 */
export async function bootstrapGovernedStagingThnCenter(
  db: D1Database,
  input: GovernedStagingThnCenterBootstrapInput,
): Promise<GovernedStagingThnCenterBootstrapResult> {
  const normalized = validateInput(input);
  const oldId = String(input.expectedCurrentCenterId).trim().toLowerCase();
  if (!UUID_V7.test(oldId)) invalidInput("expectedCurrentCenterId");
  const centers = new D1CenterRepository(db);
  const assertBaseline = async () => {
    const old = await centers.findByKey(INITIAL_CENTER_MEANING.key);
    if (!old || old.id !== oldId || !matchesInitialCenterMeaning(old)) {
      stateConflict("THN bootstrap requires the exact unchanged original Center");
    }
    const duplicate = await db.prepare("SELECT id FROM centers WHERE lower(trim(display_name)) = 'thn' AND center_key <> 'thn' LIMIT 1").first();
    if (duplicate) stateConflict("THN display name already belongs to another Center key");
  };
  await assertBaseline();
  const identity = await stagingThnCenterBootstrapIdentity(normalized.coreSha, normalized.founderIssueNumber, oldId);
  const governedCenters = new GovernedStagingCenterRepository(db, normalized, identity, { ...THN_OPERATION, expectedCurrentCenterId: oldId });
  const at = normalized.now.toISOString();
  const candidate: Center = {
    id: createCanonicalId<"center">(normalized.now.getTime()), ...THN_CENTER_MEANING, createdAt: at, updatedAt: at,
  };
  await governedCenters.insertIfMissing(candidate);
  const center = await governedCenters.findByKey(THN_CENTER_MEANING.key);
  if (!center || center.id === oldId) stateConflict("THN identity was not independently established");
  await assertBaseline();
  const transition = governedCenters.requireTransition();
  return { ...resultFromCenter(center, normalized, transition, transition === "EXISTING" ? null : identity.idempotencyKeyHash), expectedCurrentCenterId: oldId };
}

class GovernedStagingCenterRepository implements CenterRepository {
  private readonly centers: D1CenterRepository;
  private transition: Transition | null = null;

  constructor(
    private readonly db: D1Database,
    private readonly input: NormalizedInput,
    private readonly identity: BootstrapIdentity,
    private readonly operation: BootstrapOperation = INITIAL_OPERATION,
  ) {
    this.centers = new D1CenterRepository(db);
  }

  async findById(id: CenterId): Promise<Center | null> {
    return this.centers.findById(id);
  }

  async findByKey(key: string): Promise<Center | null> {
    return this.centers.findByKey(key);
  }

  async listActive(): Promise<Center[]> {
    return this.centers.listActive();
  }

  async insertIfMissing(candidate: Center): Promise<void> {
    if (!matchesOperationMeaning(candidate, this.operation)) {
      stateConflict("Center owner supplied a non-canonical initial Center candidate");
    }

    const existingReceipt = await readReceipt(this.db, this.identity.idempotencyKeyHash, this.operation.commandScope);
    if (existingReceipt) {
      await this.acceptReceiptReplay(existingReceipt);
      return;
    }

    const existingCenter = await this.centers.findByKey(this.operation.meaning.key);
    if (existingCenter) {
      this.assertOperationMeaning(existingCenter);
      this.transition = "EXISTING";
      return;
    }

    const receiptResult = receiptResultFromCenter(candidate, this.input);
    const context = createRequestContext("staging");
    const audit = createAuditEvent(
      context,
      this.operation.auditAction,
      "center",
      candidate.id,
      {
        authorizationRepository: AUTHORIZATION_REPOSITORY,
        authorizationActor: AUTHORIZATION_ACTOR,
        authorizationIssueNumber: this.input.founderIssueNumber,
        coreSha: this.input.coreSha,
        workflowRunId: this.input.workflowRunId,
        beforeState: "ABSENT",
        ...(this.operation.expectedCurrentCenterId ? { expectedCurrentCenterId: this.operation.expectedCurrentCenterId } : {}),
        centerKey: candidate.key,
        displayName: candidate.displayName,
        timeZone: candidate.timeZone,
        status: candidate.status,
        commandScope: this.operation.commandScope,
        idempotencyKeyHash: this.identity.idempotencyKeyHash,
        requestFingerprint: this.identity.requestFingerprint,
      },
      { type: "system", id: null },
      candidate.createdAt,
    );
    const receipt = this.db.prepare(`
      INSERT INTO command_receipts(
        id, command_scope, idempotency_key_hash, request_fingerprint,
        subject_id, result_json, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(
      createCanonicalId<"command_receipt">(this.input.now.getTime()),
      this.operation.commandScope,
      this.identity.idempotencyKeyHash,
      this.identity.requestFingerprint,
      candidate.id,
      JSON.stringify(receiptResult),
      candidate.createdAt,
    );

    try {
      await new D1AtomicWriter(this.db).commit([
        this.centers.prepareInsert(candidate),
        receipt,
        new AuditRepository(this.db).prepareAppend(audit),
      ]);
    } catch (cause) {
      await this.reconcileAfterFailedWinner(cause);
      return;
    }

    const committedCenter = await this.centers.findByKey(this.operation.meaning.key);
    const committedReceipt = await readReceipt(this.db, this.identity.idempotencyKeyHash, this.operation.commandScope);
    if (!committedCenter || !committedReceipt) {
      stateConflict("Bootstrap winner did not persist its complete atomic state");
    }
    this.assertOperationMeaning(committedCenter);
    assertReceipt(committedReceipt, this.identity.requestFingerprint, this.input, committedCenter);
    this.transition = "CREATED";
  }

  private assertOperationMeaning(center: Center): void {
    if (this.operation === INITIAL_OPERATION) {
      assertInitialMeaning(center);
    } else if (!matchesOperationMeaning(center, this.operation)) {
      stateConflict("THN Center conflicts with exact approved meaning");
    }
  }

  requireTransition(): Transition {
    if (!this.transition) stateConflict("Governed Center repository completed without a bootstrap transition");
    return this.transition;
  }

  private async reconcileAfterFailedWinner(cause: unknown): Promise<void> {
    const racedReceipt = await readReceipt(this.db, this.identity.idempotencyKeyHash, this.operation.commandScope);
    if (racedReceipt) {
      await this.acceptReceiptReplay(racedReceipt);
      return;
    }

    const racedCenter = await this.centers.findByKey(this.operation.meaning.key);
    if (racedCenter) {
      this.assertOperationMeaning(racedCenter);
      this.transition = "EXISTING";
      return;
    }
    throw cause;
  }

  private async acceptReceiptReplay(receipt: ReceiptRow): Promise<void> {
    if (receipt.request_fingerprint !== this.identity.requestFingerprint) {
      stateConflict("Staging Center bootstrap receipt was reused with a different request fingerprint");
    }
    const center = await this.centers.findByKey(this.operation.meaning.key);
    if (!center) stateConflict("Staging Center bootstrap receipt exists without its canonical Center");
    this.assertOperationMeaning(center);
    assertReceipt(receipt, this.identity.requestFingerprint, this.input, center);
    this.transition = "REPLAYED";
  }
}

export async function stagingInitialCenterBootstrapIdentity(coreSha: string, founderIssueNumber: number): Promise<BootstrapIdentity> {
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

export async function stagingThnCenterBootstrapIdentity(coreSha: string, founderIssueNumber: number, expectedCurrentCenterId: string): Promise<BootstrapIdentity> {
  const normalizedSha = normalizeCoreSha(coreSha);
  const issue = positiveInteger(founderIssueNumber, "founderIssueNumber");
  const oldId = String(expectedCurrentCenterId).trim().toLowerCase();
  if (!UUID_V7.test(oldId)) invalidInput("expectedCurrentCenterId");
  const idempotencyKeyHash = await sha256Hex(["v1-thn", normalizedSha, String(issue)].join("\n"));
  const requestFingerprint = await sha256Hex(JSON.stringify({
    schemaVersion: 1, repository: AUTHORIZATION_REPOSITORY, actor: AUTHORIZATION_ACTOR,
    title: THN_AUTHORIZATION_TITLE, confirmationToken: THN_AUTHORIZATION_TOKEN,
    coreSha: normalizedSha, founderIssueNumber: issue, environment: "staging",
    expectedCurrentCenterId: oldId, center: THN_CENTER_MEANING,
  }));
  return { idempotencyKeyHash, requestFingerprint };
}

function matchesOperationMeaning(center: Center, operation: BootstrapOperation): boolean {
  const meaning = operation.meaning;
  return center.key === meaning.key && center.displayName === meaning.displayName
    && center.timeZone === meaning.timeZone && center.status === meaning.status;
}

function receiptResultFromCenter(center: Center, input: NormalizedInput): ReceiptResult {
  return {
    centerId: center.id,
    centerKey: center.key,
    displayName: center.displayName,
    timeZone: center.timeZone,
    centerStatus: center.status,
    coreSha: input.coreSha,
    founderIssueNumber: input.founderIssueNumber,
  };
}

function assertReceipt(
  receipt: ReceiptRow,
  requestFingerprint: string,
  input: NormalizedInput,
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

async function readReceipt(db: D1Database, idempotencyKeyHash: string, commandScope = STAGING_INITIAL_CENTER_COMMAND_SCOPE): Promise<ReceiptRow | null> {
  return db.prepare(`
    SELECT request_fingerprint, subject_id, result_json
    FROM command_receipts
    WHERE command_scope = ? AND idempotency_key_hash = ?
  `).bind(commandScope, idempotencyKeyHash).first<ReceiptRow>();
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
  input: NormalizedInput,
  transition: Transition,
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

function validateInput(input: GovernedStagingInitialCenterBootstrapInput): NormalizedInput {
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
