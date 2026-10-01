import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter, type AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { commandReplayEvidence } from "../../../transport/command-replay-evidence";
import type { AccessPrincipal } from "../domain/types";
import { AccessService } from "./access-service";
import { prepareStaffPasswordResetCredential } from "./staff-password-service";

const RECEIPT_SCOPE = "access.staff-password.reset";

export interface StaffPasswordResetResult {
  userId: CanonicalId<"access_user">;
  staffMemberId: CanonicalId<"staff_member">;
  state: "PASSWORD_RESET_REQUIRED";
  credentialVersion: number;
  temporaryPassword?: string;
}

interface ReceiptRow {
  request_fingerprint: string;
  result_json: string;
}

interface TargetRow {
  userStatus: string;
  staffMemberId: string | null;
  loginIdentifier: string;
  credentialVersion: number;
  passwordHash: string;
}

export interface StaffPasswordTargetGuard {
  assertActive(staffMemberId: CanonicalId<"staff_member">): Promise<void>;
  prepareCommitGuard(staffMemberId: CanonicalId<"staff_member">): D1PreparedStatement;
}

export class StaffPasswordAdminService {
  private readonly access: AccessService;

  constructor(
    private readonly db: D1Database,
    private readonly pepper: string,
    private readonly targetGuard: StaffPasswordTargetGuard,
    private readonly writer: AtomicWriter = new D1AtomicWriter(db),
    private readonly clock: () => Date = () => new Date(),
  ) {
    this.access = new AccessService(db);
  }

  async reset(
    context: RequestContext,
    principal: AccessPrincipal,
    userId: CanonicalId<"access_user">,
    idempotencyKey: string,
  ): Promise<StaffPasswordResetResult> {
    await this.access.authorizeSurface(principal, "BO", {});
    await this.access.authorize(principal, "access.staff_password.reset", {});

    if (principal.userId === userId) protectedTarget("BO password reset cannot target the current actor");
    if (!idempotencyKey.trim()) invalid("Idempotency-Key is required");

    const evidence = await commandReplayEvidence({
      method: "POST",
      path: `access/users/${userId}/staff-password/reset`,
      idempotencyKey,
      body: { actorUserId: principal.userId, targetUserId: userId },
    });
    const existing = await this.findReceipt(evidence.idempotencyKeyHash);
    if (existing) return this.replay(existing, evidence.requestFingerprint, userId);

    const target = await this.db.prepare(`SELECT
      u.status userStatus,u.staff_member_id staffMemberId,
      c.login_identifier loginIdentifier,
      c.version credentialVersion,c.password_hash passwordHash
      FROM access_users u
      JOIN access_staff_password_credentials c ON c.user_id=u.id
      WHERE u.id=?`).bind(userId).first<TargetRow>();
    if (!target || target.userStatus !== "active" || !target.staffMemberId) invalidTarget();

    const staffMemberId = parseCanonicalId<"staff_member">(target.staffMemberId);
    try { await this.targetGuard.assertActive(staffMemberId); } catch { invalidTarget(); }

    const actorIsFounder = await this.isFounder(principal.userId);
    if (await this.isFounder(userId) && !actorIsFounder) {
      protectedTarget("Founder password reset requires Founder authority");
    }

    const at = this.clock().toISOString();
    const reset = await prepareStaffPasswordResetCredential(
      this.db,
      userId,
      target.loginIdentifier,
      this.pepper,
      at,
      target.credentialVersion,
      target.passwordHash,
      {
        staffMemberId,
        protectFounder: !actorIsFounder,
      },
    );
    const stored: StaffPasswordResetResult = {
      userId,
      staffMemberId,
      state: "PASSWORD_RESET_REQUIRED",
      credentialVersion: reset.credentialVersion,
    };
    const receiptSubjectId = createCanonicalId();
    const statements = [
      this.targetGuard.prepareCommitGuard(staffMemberId),
      ...reset.statements,
      new AuditRepository(this.db).prepareAppend(createAuditEvent(
        context,
        "ACCESS_STAFF_PASSWORD_RESET",
        "access_user",
        userId,
        {
          loginIdentifierHash: reset.loginIdentifierHash,
          credentialVersion: reset.credentialVersion,
          revokedExistingSessions: true,
        },

        { type: "user", id: principal.userId },
        at,
      )),
      this.db.prepare(`INSERT INTO command_receipts(
        id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at
      ) VALUES(?,?,?,?,?,?,?)`).bind(
        createCanonicalId(),
        RECEIPT_SCOPE,
        evidence.idempotencyKeyHash,
        evidence.requestFingerprint,
        receiptSubjectId,
        JSON.stringify(stored),
        at,
      ),
    ];

    try {
      await this.writer.commit(statements);
      return { ...stored, temporaryPassword: reset.temporaryPassword };
    } catch (cause) {
      const raced = await this.findReceipt(evidence.idempotencyKeyHash);
      if (raced) return this.replay(raced, evidence.requestFingerprint, userId);
      const message = String(cause).toLowerCase();
      if (message.includes("pepper_version") || message.includes("active staff member")) {
        if (!actorIsFounder && await this.isFounder(userId)) {
          protectedTarget("Founder password reset requires Founder authority");
        }
        conflict("Password reset target changed during the request");
      }
      throw cause;
    }
  }

  private async findReceipt(idempotencyKeyHash: string): Promise<ReceiptRow | null> {
    return this.db.prepare(`SELECT request_fingerprint,result_json
      FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`)
      .bind(RECEIPT_SCOPE, idempotencyKeyHash).first<ReceiptRow>();
  }

  private replay(
    receipt: ReceiptRow,
    fingerprint: string,
    userId: CanonicalId<"access_user">,
  ): StaffPasswordResetResult {
    if (receipt.request_fingerprint !== fingerprint) idempotencyConflict();
    let result: StaffPasswordResetResult;
    try { result = JSON.parse(receipt.result_json) as StaffPasswordResetResult; }
    catch { receiptIntegrity(); }
    if (
      result.userId !== userId ||
      result.state !== "PASSWORD_RESET_REQUIRED" ||
      !result.staffMemberId ||
      !Number.isInteger(result.credentialVersion) ||
      result.temporaryPassword !== undefined
    ) receiptIntegrity();
    return result;
  }

  private async isFounder(userId: CanonicalId<"access_user">): Promise<boolean> {
    const at = this.clock().toISOString();
    const row = await this.db.prepare(`SELECT 1 present
      FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id

      WHERE a.user_id=? AND a.status='active' AND r.status='active' AND r.role_key='founder'
        AND a.scope_type='GLOBAL' AND a.scope_id IS NULL
        AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?)
      LIMIT 1`).bind(userId,at,at).first<{present:number}>();
    return Boolean(row);
  }
}

function protectedTarget(message: string): never {
  throw new DomainError({ code: ErrorCode.AccessProtectedFounder, message, category: "forbidden", httpStatus: 403 });
}
function invalidTarget(): never {
  throw new DomainError({ code: ErrorCode.Conflict, message: "Reset target must be an active password-authenticated Staff-linked Access User", category: "conflict", httpStatus: 409 });
}
function idempotencyConflict(): never {
  throw new DomainError({ code: ErrorCode.WorkforceStaffOnboardingIdempotencyConflict, message: "Idempotency key was already used for a different password reset", category: "conflict", httpStatus: 409 });
}
function receiptIntegrity(): never {
  throw new DomainError({ code: ErrorCode.WorkforceStaffOnboardingReceiptIntegrity, message: "Stored password reset receipt failed integrity validation", category: "internal", httpStatus: 500 });
}
function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 });
}
function conflict(message: string): never {
  throw new DomainError({ code: ErrorCode.Conflict, message, category: "conflict", httpStatus: 409 });
}
