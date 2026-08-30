import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";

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

type LedgerRow = {
  id: string;
  student_profile_id: string;
  delta: number;
  source_receipt_id: string;
  source_learner_ref: string;
  earned_at: string;
  balance_after: number;
};

export class PinoriaPlsLedgerService {
  constructor(
    private readonly db: D1Database,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async ingest(context: RequestContext, input: IngestToppiPlsRewardInput): Promise<PinoriaPlsReceiptProjection> {
    validateInput(input);
    const existing = await this.findSource(input.sourceReceiptId);
    if (existing) return this.replay(existing, input);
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

    try {
      await this.db.batch([
        this.db.prepare(`
          INSERT INTO pinoria_pls_wallets(student_profile_id,balance,version,created_at,updated_at)
          VALUES(?,?,1,?,?)
          ON CONFLICT(student_profile_id) DO UPDATE SET
            balance=pinoria_pls_wallets.balance+excluded.balance,
            version=pinoria_pls_wallets.version+1,
            updated_at=excluded.updated_at
        `).bind(input.studentProfileId, input.amount, at, at),
        this.db.prepare(`
          INSERT INTO pinoria_pls_ledger(
            id,student_profile_id,delta,reason,source_system,source_receipt_id,source_learner_ref,
            balance_after,earned_at,created_at
          ) SELECT ?,?,?,'TOPPI_PRACTICE','TOPPI',?,?,balance,?,?
            FROM pinoria_pls_wallets WHERE student_profile_id=?
        `).bind(
          ledgerId, input.studentProfileId, input.amount, input.sourceReceiptId, input.sourceLearnerRef,
          input.earnedAt, at, input.studentProfileId,
        ),
        new AuditRepository(this.db).prepareAppend(audit),
      ]);
    } catch (error) {
      if (String(error).includes("UNIQUE constraint failed")) {
        const raced = await this.findSource(input.sourceReceiptId);
        if (raced) return this.replay(raced, input);
      }
      throw error;
    }

    const committed = await this.findSource(input.sourceReceiptId);
    if (!committed) throw new Error("PINORIA_PLS_RECEIPT_MISSING_AFTER_COMMIT");
    return projection(committed, false);
  }

  async balance(studentProfileId: CanonicalId<"student_profile">): Promise<PinoriaPlsBalanceProjection> {
    await this.requireActiveStudent(studentProfileId);
    const row = await this.db.prepare(`SELECT balance FROM pinoria_pls_wallets WHERE student_profile_id=?`)
      .bind(studentProfileId).first<{ balance: number }>();
    return { studentProfileId, rewardCode: "PLS", balance: Number(row?.balance ?? 0) };
  }

  private async requireActiveStudent(studentProfileId: CanonicalId<"student_profile">): Promise<void> {
    const row = await this.db.prepare(`SELECT id FROM student_profiles WHERE id=? AND status='ACTIVE'`)
      .bind(studentProfileId).first<{ id: string }>();
    if (!row) throw new DomainError({ code: ErrorCode.NotFound, message: "Active StudentProfile not found", category: "not_found", httpStatus: 404 });
  }

  private async findSource(sourceReceiptId: string): Promise<LedgerRow | null> {
    return this.db.prepare(`
      SELECT id,student_profile_id,delta,source_receipt_id,source_learner_ref,earned_at,balance_after
      FROM pinoria_pls_ledger WHERE source_system='TOPPI' AND source_receipt_id=?
    `).bind(sourceReceiptId).first<LedgerRow>();
  }

  private replay(row: LedgerRow, input: IngestToppiPlsRewardInput): PinoriaPlsReceiptProjection {
    if (
      row.student_profile_id !== input.studentProfileId || row.delta !== input.amount ||
      row.source_learner_ref !== input.sourceLearnerRef || row.earned_at !== input.earnedAt
    ) {
      throw new DomainError({
        code: ErrorCode.Conflict,
        message: "Toppi PLS source receipt was reused with different canonical content",
        category: "conflict",
        httpStatus: 409,
      });
    }
    return projection(row, true);
  }
}

function projection(row: LedgerRow, replayed: boolean): PinoriaPlsReceiptProjection {
  return {
    ledgerId: row.id as CanonicalId<"pinoria_pls_ledger">,
    studentProfileId: row.student_profile_id as CanonicalId<"student_profile">,
    rewardCode: "PLS",
    amount: row.delta,
    balanceAfter: row.balance_after,
    sourceReceiptId: row.source_receipt_id,
    replayed,
  };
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