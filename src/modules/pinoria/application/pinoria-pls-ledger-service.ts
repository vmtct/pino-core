import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";

const PLS_SCOPE = "pinoria.pls.toppi_practice.v1";

export interface IngestToppiPlsRewardInput {
  studentProfileId: CanonicalId<"student_profile">;
  sourceReceiptId: string;
  sourceLearnerRef: string;
  rewardCode: "PLS";
  amount: number;
  earnedAt: string;
}

export interface PinoriaPlsReceiptProjection {
  ledgerId: CanonicalId<"pinoria_pls_ledger">;
  studentProfileId: CanonicalId<"student_profile">;
  rewardCode: "PLS";
  amount: number;
  balanceAfter: number;
  sourceReceiptId: string;
  replayed: boolean;
}

export interface PinoriaPlsBalanceProjection {
  studentProfileId: CanonicalId<"student_profile">;
  rewardCode: "PLS";
  balance: number;
}

type ReceiptRow = { id: string; request_fingerprint: string; result_json: string };
type StoredResult = {
  ledgerId: string;
  studentProfileId: string;
  rewardCode: "PLS";
  amount: number;
  balanceAfter: number;
  sourceReceiptId: string;
  sourceLearnerRef: string;
  earnedAt: string;
};

export class PinoriaPlsLedgerService {
  constructor(
    private readonly db: D1Database,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async ingest(context: RequestContext, input: IngestToppiPlsRewardInput): Promise<PinoriaPlsReceiptProjection> {
    validateInput(input);
    const replayEvidence = await evidence(input);
    const existing = await this.findReceipt(replayEvidence.idempotencyKeyHash);
    if (existing) return this.replay(existing, replayEvidence.requestFingerprint, input);
    await this.requireActiveStudent(input.studentProfileId);

    const at = this.clock().toISOString();
    const ledgerId = createCanonicalId<"pinoria_pls_ledger">();
    const audit = createAuditEvent(context, "PINORIA_PLS_EARNED", "student_profile", input.studentProfileId, {
      amount: input.amount,
      sourceSystem: "TOPPI",
      sourceReceiptId: input.sourceReceiptId,
      sourceLearnerRef: input.sourceLearnerRef,
      earnedAt: input.earnedAt,
    }, undefined, at);

    const receipt = this.db.prepare(`
      INSERT INTO command_receipts(
        id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at
      )
      SELECT ?,?,?,?,?,json_object(
        'ledgerId',?,
        'studentProfileId',?,
        'rewardCode','PLS',
        'amount',?,
        'balanceAfter',? + COALESCE((
          SELECT SUM(CAST(json_extract(result_json,'$.amount') AS INTEGER))
          FROM command_receipts
          WHERE command_scope=? AND subject_id=?
        ),0),
        'sourceReceiptId',?,
        'sourceLearnerRef',?,
        'earnedAt',?
      ),?
      WHERE EXISTS(SELECT 1 FROM student_profiles WHERE id=? AND status='ACTIVE')
    `).bind(
      ledgerId, PLS_SCOPE, replayEvidence.idempotencyKeyHash, replayEvidence.requestFingerprint, input.studentProfileId,
      ledgerId, input.studentProfileId, input.amount, input.amount, PLS_SCOPE, input.studentProfileId,
      input.sourceReceiptId, input.sourceLearnerRef, input.earnedAt, at, input.studentProfileId,
    );
    const auditAfterReceipt = this.db.prepare(`
      INSERT INTO audit_events(
        id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,
        outcome,environment,payload_json,schema_version
      )
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?
      WHERE EXISTS(
        SELECT 1 FROM command_receipts
        WHERE id=? AND command_scope=? AND idempotency_key_hash=?
      )
    `).bind(
      audit.id, audit.occurredAt, audit.requestId, audit.actorType, audit.actorId, audit.action,
      audit.subjectType, audit.subjectId, audit.outcome, audit.environment, JSON.stringify(audit.payload), audit.schemaVersion,
      ledgerId, PLS_SCOPE, replayEvidence.idempotencyKeyHash,
    );

    try {
      await new D1AtomicWriter(this.db).commit([receipt, auditAfterReceipt]);
    } catch (error) {
      if (String(error).includes("UNIQUE constraint failed")) {
        const raced = await this.findReceipt(replayEvidence.idempotencyKeyHash);
        if (raced) return this.replay(raced, replayEvidence.requestFingerprint, input);
      }
      throw error;
    }

    const committed = await this.findReceipt(replayEvidence.idempotencyKeyHash);
    if (!committed) {
      throw new DomainError({ code: ErrorCode.NotFound, message: "Active StudentProfile not found", category: "not_found", httpStatus: 404 });
    }
    return projection(parseStored(committed), false);
  }

  async balance(studentProfileId: CanonicalId<"student_profile">): Promise<PinoriaPlsBalanceProjection> {
    await this.requireActiveStudent(studentProfileId);
    const row = await this.db.prepare(`
      SELECT COALESCE(SUM(CAST(json_extract(result_json,'$.amount') AS INTEGER)),0) - COALESCE((SELECT SUM(price_pls) FROM pinoria_shop_purchases WHERE student_profile_id=?),0) balance
      FROM command_receipts WHERE command_scope=? AND subject_id=?
    `).bind(studentProfileId, PLS_SCOPE, studentProfileId).first<{ balance: number }>();
    return { studentProfileId, rewardCode: "PLS", balance: Number(row?.balance ?? 0) };
  }

  private async requireActiveStudent(studentProfileId: CanonicalId<"student_profile">): Promise<void> {
    const row = await this.db.prepare(`SELECT id FROM student_profiles WHERE id=? AND status='ACTIVE'`)
      .bind(studentProfileId).first<{ id: string }>();
    if (!row) throw new DomainError({ code: ErrorCode.NotFound, message: "Active StudentProfile not found", category: "not_found", httpStatus: 404 });
  }

  private findReceipt(idempotencyKeyHash: string): Promise<ReceiptRow | null> {
    return this.db.prepare(`
      SELECT id,request_fingerprint,result_json FROM command_receipts
      WHERE command_scope=? AND idempotency_key_hash=?
    `).bind(PLS_SCOPE, idempotencyKeyHash).first<ReceiptRow>();
  }

  private replay(row: ReceiptRow, requestFingerprint: string, input: IngestToppiPlsRewardInput): PinoriaPlsReceiptProjection {
    if (row.request_fingerprint !== requestFingerprint) conflict();
    const stored = parseStored(row);
    if (
      stored.studentProfileId !== input.studentProfileId || stored.amount !== input.amount ||
      stored.sourceReceiptId !== input.sourceReceiptId || stored.sourceLearnerRef !== input.sourceLearnerRef ||
      stored.earnedAt !== input.earnedAt || stored.rewardCode !== "PLS"
    ) conflict();
    return projection(stored, true);
  }
}

function projection(row: StoredResult, replayed: boolean): PinoriaPlsReceiptProjection {
  return {
    ledgerId: row.ledgerId as CanonicalId<"pinoria_pls_ledger">,
    studentProfileId: row.studentProfileId as CanonicalId<"student_profile">,
    rewardCode: "PLS",
    amount: row.amount,
    balanceAfter: row.balanceAfter,
    sourceReceiptId: row.sourceReceiptId,
    replayed,
  };
}

function parseStored(row: ReceiptRow): StoredResult {
  let value: StoredResult;
  try { value = JSON.parse(row.result_json) as StoredResult; }
  catch { throw new Error("PINORIA_PLS_RECEIPT_CORRUPT"); }
  if (
    value.ledgerId !== row.id || value.rewardCode !== "PLS" || !Number.isSafeInteger(value.amount) || value.amount <= 0 ||
    !Number.isSafeInteger(value.balanceAfter) || value.balanceAfter < value.amount
  ) throw new Error("PINORIA_PLS_RECEIPT_CORRUPT");
  return value;
}

async function evidence(input: IngestToppiPlsRewardInput): Promise<{ idempotencyKeyHash: string; requestFingerprint: string }> {
  return {
    idempotencyKeyHash: await sha256(`TOPPI_PLS:${input.sourceReceiptId}`),
    requestFingerprint: await sha256(JSON.stringify({
      studentProfileId: input.studentProfileId,
      sourceReceiptId: input.sourceReceiptId,
      sourceLearnerRef: input.sourceLearnerRef,
      rewardCode: input.rewardCode,
      amount: input.amount,
      earnedAt: input.earnedAt,
    })),
  };
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function conflict(): never {
  throw new DomainError({
    code: ErrorCode.Conflict,
    message: "Toppi PLS source receipt was reused with different canonical content",
    category: "conflict",
    httpStatus: 409,
  });
}

function validateInput(input: IngestToppiPlsRewardInput): void {
  if (input.rewardCode !== "PLS" || !Number.isSafeInteger(input.amount) || input.amount <= 0 || input.amount > 1000) {
    throw new DomainError({ code: ErrorCode.InvalidInput, message: "Toppi PLS reward is invalid", category: "validation", httpStatus: 400 });
  }
  if (!bounded(input.sourceReceiptId, 120) || !bounded(input.sourceLearnerRef, 120)) {
    throw new DomainError({ code: ErrorCode.InvalidInput, message: "Toppi PLS source reference is invalid", category: "validation", httpStatus: 400 });
  }
  const parsed = Date.parse(input.earnedAt);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== input.earnedAt) {
    throw new DomainError({ code: ErrorCode.InvalidInput, message: "Toppi PLS earnedAt must be canonical ISO time", category: "validation", httpStatus: 400 });
  }
}

function bounded(value: string, max: number): boolean {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}