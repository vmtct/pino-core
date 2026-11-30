import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";

import {NativeToppiPlsCandidate} from "../../wish/application/person-pls-native-toppi-candidate";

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
    if(await this.cutoverMode()==="PERSON"){
      const receipt=await new NativeToppiPlsCandidate(this.db,this.clock).ingest(context,input);
      return {ledgerId:parseCanonicalId<"pinoria_pls_ledger">(receipt.receiptId),studentProfileId:input.studentProfileId,rewardCode:"PLS",amount:receipt.amount,balanceAfter:receipt.earnedAfter,sourceReceiptId:receipt.sourceReceiptId,replayed:receipt.replayed};
    }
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
      WHERE EXISTS(SELECT 1 FROM student_profile_identity_view WHERE id=? AND status='ACTIVE')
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

  async cutoverMode():Promise<"ABSENT"|"LEGACY"|"DRAIN"|"PERSON">{
    return (await this.cutoverState()).mode;
  }

  async cutoverState():Promise<{mode:"ABSENT"|"LEGACY"|"DRAIN"|"PERSON";epoch:number}>{
    const table=await this.db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name='candidate_person_pls_cutover_control'").first<{n:number}>();
    if(table?.n===0)return {mode:"ABSENT",epoch:0};
    if(table?.n!==1)throw Error("PLS_CUTOVER_CONTROL_UNAVAILABLE");
    const row=await this.db.prepare("SELECT mode,epoch FROM candidate_person_pls_cutover_control WHERE id=1").first<{mode:string;epoch:number}>();
    if(!row||!Number.isSafeInteger(row.epoch)||row.epoch<1)throw Error("PLS_CUTOVER_CONTROL_UNAVAILABLE");
    if(row.mode==="LEGACY"||row.mode==="DRAIN"||row.mode==="PERSON")return {mode:row.mode,epoch:row.epoch};
    throw Error("PLS_CUTOVER_CONTROL_UNAVAILABLE");
  }

  async balance(studentProfileId: CanonicalId<"student_profile">,environment?:string): Promise<PinoriaPlsBalanceProjection> {
    const mode=await this.cutoverMode();
    if(mode==="DRAIN")throw Error("PLS_CUTOVER_DRAIN");
    if(mode==="PERSON"){
      if(environment!=="development"&&environment!=="staging")throw Error("PLS_PERSON_READ_ENVIRONMENT_DENIED");
      const row=await this.db.prepare(`SELECT b.balance FROM student_profile_identity_view s JOIN candidate_person_pls_balances b ON b.person_id=s.person_id
       WHERE s.id=? AND s.status='ACTIVE' AND EXISTS(SELECT 1 FROM candidate_person_pls_cutover_control WHERE id=1 AND mode='PERSON')
       AND (SELECT COUNT(*) FROM (SELECT student_profile_id,person_id FROM person_student_profile_links UNION ALL SELECT student_profile_id,person_id FROM person_student_profile_explicit_links) l WHERE l.student_profile_id=s.id)=1
       AND EXISTS(SELECT 1 FROM (SELECT student_profile_id,person_id FROM person_student_profile_links UNION ALL SELECT student_profile_id,person_id FROM person_student_profile_explicit_links) l WHERE l.student_profile_id=s.id AND l.person_id=s.person_id)`).bind(studentProfileId).first<{balance:number}>();
      if(!row||!Number.isSafeInteger(row.balance))throw Error("PLS_PERSON_BALANCE_UNAVAILABLE");
      return {studentProfileId,rewardCode:"PLS",balance:row.balance};
    }
    await this.requireActiveStudent(studentProfileId);
    const row = await this.db.prepare(`
      SELECT balance FROM pinoria_pls_balances WHERE student_profile_id=?
    `).bind(studentProfileId).first<{ balance: number }>();
    if(await this.cutoverMode()!==mode)throw Error("PLS_CUTOVER_READ_CHANGED");
    return { studentProfileId, rewardCode: "PLS", balance: Number(row?.balance ?? 0) };
  }

  private async requireActiveStudent(studentProfileId: CanonicalId<"student_profile">): Promise<void> {
    const row = await this.db.prepare(`SELECT id FROM student_profile_identity_view WHERE id=? AND status='ACTIVE'`)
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
