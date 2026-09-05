import type { RequestContext } from "./request-context";
import { AccessService } from "../modules/access-control/application/access-service";
import { normalizeStaffAccessEmail } from "../modules/access-control/application/staff-access-provisioning";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { deriveBootstrapStaffPin, prepareStaffPinResetCredential } from "../modules/access-control/application/staff-pin-service";
import { readStaffPinCredentialStateCompat } from "../modules/access-control/application/staff-pin-schema";
import {
  prepareActiveStaffMemberCommitGuard,
  prepareStaffRecordCreation,
  requireActiveStaffMember,
} from "../modules/workforce/application/staff-record-creation";
import type { StaffProfileInput } from "../modules/workforce/application/staff-records-service";
import { createAuditEvent } from "../platform/audit/audit-factory";
import { AuditRepository } from "../platform/audit/audit-repository";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { createCanonicalId, isCanonicalId, parseCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";
import { D1AtomicWriter, type AtomicWriter } from "../platform/persistence/atomic-writer";
import { commandReplayEvidence } from "../transport/command-replay-evidence";

export type StaffOnboardingCommand =
  | { commandType: "ONBOARD_STAFF_RECORD_ONLY"; idempotencyKey: string; staff: { displayLabel: string } & StaffProfileInput }
  | { commandType: "RESET_STAFF_PIN"; idempotencyKey: string; userId: CanonicalId<"access_user"> };

export interface StaffOnboardingResult {
  commandType: StaffOnboardingCommand["commandType"];
  staffMemberId: CanonicalId<"staff_member">;
  userId?: CanonicalId<"access_user">;
  assignmentIds: CanonicalId<"access_role_assignment">[];
  accessState: "NOT_PROVISIONED" | "PIN_RESET_REQUIRED";
  staffPinState?: "ROTATION_REQUIRED" | "ACTIVE";
  initialPin?: string;
}
interface ReceiptRow {
  idempotency_key_hash: string;
  request_fingerprint: string;
  command_type: string;
  status: string;
  result_json: string;
  created_by_user_id: string;
}

interface StaffPinResetReceiptRow {
  command_scope: string;
  request_fingerprint: string;
  subject_id: string;
  result_json: string;
}

const STAFF_PIN_RESET_RECEIPT_SCOPE = "workforce.staff-pin.reset";

export class StaffOnboardingService {
  private readonly access: AccessService;

  constructor(
    private readonly db: D1Database,
    private readonly writer: AtomicWriter = new D1AtomicWriter(db),
    private readonly staffPinPepper?: string,
  ) {
    this.access = new AccessService(db);
  }

  async execute(context: RequestContext, principal: AccessPrincipal, command: StaffOnboardingCommand): Promise<StaffOnboardingResult> {
    validateCommandShape(command);
    await this.access.authorizeSurface(principal, "BO", {});
    if (command.commandType === "RESET_STAFF_PIN") await this.access.authorize(principal, "access.user.manage", {});
    else await this.access.authorize(principal, "staff.record.create", {});
    const evidence = await commandReplayEvidence({
      method: "POST",
      path: command.commandType === "RESET_STAFF_PIN" ? `access/users/${command.userId}/staff-pin/reset` : "workforce/staff-onboarding",
      idempotencyKey: command.idempotencyKey,
      body: { actorUserId: principal.userId, ...canonicalFingerprintBody(command) },
    });

    if (command.commandType === "RESET_STAFF_PIN") {
      const receipt = await this.findStaffPinResetReceipt(evidence.idempotencyKeyHash);
      if (receipt) return this.replayStaffPinResetReceipt(receipt, evidence.requestFingerprint, command.userId);
    } else {
      const receipt = await this.findReceipt(evidence.idempotencyKeyHash);
      if (receipt) return this.replayReceipt(receipt, evidence.requestFingerprint, principal.userId);
    }

    const at = new Date().toISOString();
    let resetTarget: { staffMemberId: CanonicalId<"staff_member">; normalizedEmail: string } | null = null;
    if (command.commandType === "RESET_STAFF_PIN") {
      const founderTarget = await this.db.prepare(`SELECT 1 present FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id
        WHERE a.user_id=? AND a.status='active' AND r.status='active' AND r.role_key='founder'
          AND a.scope_type='GLOBAL' AND a.scope_id IS NULL LIMIT 1`)
        .bind(command.userId).first<{ present: number }>();
      if (founderTarget) fail(ErrorCode.AccessProtectedFounder, "Founder Staff PIN reset is protected", 403, "forbidden");

      const rows = await this.db.prepare(`SELECT u.status userStatus,u.staff_member_id staffMemberId,p.login_identifier normalizedEmail
        FROM access_users u JOIN access_staff_password_credentials p ON p.user_id=u.id WHERE u.id=?`)
        .bind(command.userId).all<{ userStatus: string; staffMemberId: string | null; normalizedEmail: string }>();
      const row = rows.results.length === 1 ? rows.results[0] : null;
      if (!row || row.userStatus !== "active" || !row.staffMemberId) retiredTarget();
      resetTarget = { staffMemberId: parseCanonicalId<"staff_member">(row.staffMemberId), normalizedEmail: normalizeStaffAccessEmail(row.normalizedEmail) };
      try { await requireActiveStaffMember(this.db, resetTarget.staffMemberId); }
      catch (cause) {
        if (String(cause).includes("INACTIVE")) fail(ErrorCode.WorkforceStaffMemberInactive, "StaffMember is inactive", 409, "conflict");
        fail(ErrorCode.WorkforceStaffMemberNotFound, "StaffMember not found", 404, "not_found");
      }
    }

    const staffMemberId = command.commandType === "RESET_STAFF_PIN" ? resetTarget!.staffMemberId : createCanonicalId<"staff_member">();
    const statements: D1PreparedStatement[] = [];
    if (command.commandType === "ONBOARD_STAFF_RECORD_ONLY") {
      statements.push(...prepareStaffRecordCreation(this.db, context, principal, command.staff, staffMemberId, at).statements);
    }

    let result: StaffOnboardingResult;
    if (command.commandType === "ONBOARD_STAFF_RECORD_ONLY") {
      result = { commandType: command.commandType, staffMemberId, assignmentIds: [], accessState: "NOT_PROVISIONED" };
    } else {
      const pepper = this.staffPinPepper ?? "";
      const initialPin = await deriveBootstrapStaffPin(command.userId, command.idempotencyKey, pepper);
      const credential = await prepareStaffPinResetCredential(
        this.db, command.userId, staffMemberId, resetTarget!.normalizedEmail, initialPin, pepper, at,
      );
      statements.push(prepareActiveStaffMemberCommitGuard(this.db, staffMemberId), ...credential.statements);
      statements.push(new AuditRepository(this.db).prepareAppend(createAuditEvent(
        context,
        "ACCESS_STAFF_PIN_RESET",
        "access_user",
        command.userId,
        { loginIdentifierHash: credential.loginIdentifierHash, credentialVersion: credential.credentialVersion },
        { type: "user", id: principal.userId },
        at,
      )));
      result = {
        commandType: command.commandType,
        staffMemberId,
        userId: command.userId,
        assignmentIds: [],
        accessState: "PIN_RESET_REQUIRED",
        staffPinState: "ROTATION_REQUIRED",
        initialPin: credential.temporaryPin,
      };
    }
    const aggregateContext: RequestContext = { requestId: context.requestId, environment: context.environment };
    statements.push(new AuditRepository(this.db).prepareAppend(createAuditEvent(
      aggregateContext,
      command.commandType === "RESET_STAFF_PIN" ? "WORKFORCE_STAFF_PIN_RESET" : "WORKFORCE_STAFF_ONBOARDED",
      "staff_member",
      staffMemberId,
      {
        commandType: command.commandType,
        userId: result.userId ?? null,
        assignmentIds: result.assignmentIds,
        idempotencyKeyHash: evidence.idempotencyKeyHash,
        requestId: context.requestId,
      },
      { type: "user", id: principal.userId },
      at,
    )));

    if (command.commandType === "RESET_STAFF_PIN") {
      statements.push(this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`)
        .bind(createCanonicalId(), STAFF_PIN_RESET_RECEIPT_SCOPE, evidence.idempotencyKeyHash, evidence.requestFingerprint, command.userId, JSON.stringify(storedResult(result)), at));
    } else {
      statements.push(this.db.prepare(`INSERT INTO workforce_staff_onboarding_commands(id,idempotency_key_hash,request_fingerprint,command_type,status,result_json,created_at,created_by_user_id,request_id) VALUES(?,?,?,?,'success',?,?,?,?)`)
        .bind(createCanonicalId<"workforce_staff_onboarding_command">(), evidence.idempotencyKeyHash, evidence.requestFingerprint, command.commandType, JSON.stringify(storedResult(result)), at, principal.userId, context.requestId));
    }

    try {
      await this.writer.commit(statements);
      return result;
    } catch (cause) {
      if (command.commandType === "RESET_STAFF_PIN") {
        const raced = await this.findStaffPinResetReceipt(evidence.idempotencyKeyHash);
        if (raced) return this.replayStaffPinResetReceipt(raced, evidence.requestFingerprint, command.userId);
      } else {
        const raced = await this.findReceipt(evidence.idempotencyKeyHash);
        if (raced) return this.replayReceipt(raced, evidence.requestFingerprint, principal.userId);
      }
      const message = String(cause).toLowerCase();
      if (message.includes("unique") || message.includes("constraint") || message.includes("foreign key")) {
        fail(ErrorCode.WorkforceStaffOnboardingConflict, "Staff onboarding conflicts with canonical state", 409, "conflict", cause);
      }
      fail(ErrorCode.DatabaseUnavailable, "Staff onboarding persistence is unavailable", 503, "infrastructure", cause);
    }
  }
  private async findStaffPinResetReceipt(idempotencyKeyHash: string): Promise<StaffPinResetReceiptRow | null> {
    return this.db.prepare(`SELECT command_scope,request_fingerprint,subject_id,result_json FROM command_receipts
      WHERE command_scope=? AND idempotency_key_hash=?`)
      .bind(STAFF_PIN_RESET_RECEIPT_SCOPE, idempotencyKeyHash).first<StaffPinResetReceiptRow>();
  }

  private async replayStaffPinResetReceipt(
    receipt: StaffPinResetReceiptRow,
    fingerprint: string,
    userId: CanonicalId<"access_user">,
  ): Promise<StaffOnboardingResult> {
    if (receipt.request_fingerprint !== fingerprint || receipt.subject_id !== userId || receipt.command_scope !== STAFF_PIN_RESET_RECEIPT_SCOPE) {
      idempotencyConflict();
    }
    let result: StaffOnboardingResult;
    try { result = parseStoredResult(receipt.result_json); } catch { receiptIntegrity(); }
    if (result.commandType !== "RESET_STAFF_PIN" || result.userId !== userId || result.accessState !== "PIN_RESET_REQUIRED" || result.assignmentIds.length !== 0) {
      receiptIntegrity();
    }
    const graph = await this.db.prepare(`SELECT u.staff_member_id staffMemberId,p.user_id credentialUserId FROM access_users u JOIN access_staff_password_credentials p ON p.user_id=u.id WHERE u.id=?`)
      .bind(userId).first<{ staffMemberId: string | null; credentialUserId: string }>();
    if (!graph || graph.staffMemberId !== result.staffMemberId || graph.credentialUserId !== userId) receiptIntegrity();
    const credentialState = await readStaffPinCredentialStateCompat(this.db, userId);
    if (!credentialState) receiptIntegrity();
    return { ...result, staffPinState: credentialState };
  }

  private async findReceipt(idempotencyKeyHash: string): Promise<ReceiptRow | null> {
    return this.db.prepare(`SELECT idempotency_key_hash,request_fingerprint,command_type,status,result_json,created_by_user_id FROM workforce_staff_onboarding_commands WHERE idempotency_key_hash=?`)
      .bind(idempotencyKeyHash).first<ReceiptRow>();
  }
  private async replayReceipt(
    receipt: ReceiptRow,
    fingerprint: string,
    actorUserId: CanonicalId<"access_user">,
  ): Promise<StaffOnboardingResult> {
    if (receipt.request_fingerprint !== fingerprint || receipt.command_type !== "ONBOARD_STAFF_RECORD_ONLY" || receipt.created_by_user_id !== actorUserId) {
      idempotencyConflict();
    }
    if (receipt.status !== "success") receiptIntegrity();
    let result: StaffOnboardingResult;
    try { result = parseStoredResult(receipt.result_json); } catch { receiptIntegrity(); }
    if (result.commandType !== "ONBOARD_STAFF_RECORD_ONLY" || result.accessState !== "NOT_PROVISIONED" || result.userId || result.assignmentIds.length !== 0) {
      receiptIntegrity();
    }
    const staff = await this.db.prepare(`SELECT status FROM workforce_staff_members WHERE id=?`)
      .bind(result.staffMemberId).first<{ status: string }>();
    if (!staff) receiptIntegrity();
    return result;
  }
}

function canonicalFingerprintBody(command: StaffOnboardingCommand): Readonly<Record<string, unknown>> {
  if (command.commandType === "RESET_STAFF_PIN") return { commandType: command.commandType, userId: command.userId };
  return { commandType: command.commandType, staff: command.staff };
}

function validateCommandShape(command: StaffOnboardingCommand): void {
  if (!command || typeof command !== "object") invalid("Staff onboarding command is required");
  const rawType = (command as unknown as { commandType?: unknown }).commandType;
  if (rawType === "ONBOARD_STAFF_WITH_ACCESS" || rawType === "PROVISION_ACCESS_FOR_STAFF") directProvisioningRetired();
  if (rawType !== "ONBOARD_STAFF_RECORD_ONLY" && rawType !== "RESET_STAFF_PIN") invalid("Unsupported staff onboarding command");
  if (typeof command.idempotencyKey !== "string" || !command.idempotencyKey.trim()) invalid("Idempotency-Key is required");
  if (command.commandType === "RESET_STAFF_PIN") {
    if (!isCanonicalId(command.userId)) invalid("A canonical Access User ID is required");
  } else if (!command.staff || typeof command.staff !== "object") {
    invalid("Staff input is required");
  }
}
function parseStoredResult(value: string): StaffOnboardingResult {
  const result = JSON.parse(value) as Partial<StaffOnboardingResult>;
  if (!result || (result.commandType !== "ONBOARD_STAFF_RECORD_ONLY" && result.commandType !== "RESET_STAFF_PIN")) throw new Error();
  if (!result.staffMemberId || !isCanonicalId(result.staffMemberId)) throw new Error();
  if (!Array.isArray(result.assignmentIds) || result.assignmentIds.some((id) => typeof id !== "string" || !isCanonicalId(id))) throw new Error();
  if (result.userId !== undefined && !isCanonicalId(result.userId)) throw new Error();
  if (result.accessState !== "NOT_PROVISIONED" && result.accessState !== "PIN_RESET_REQUIRED") throw new Error();
  if (result.staffPinState !== undefined && result.staffPinState !== "ROTATION_REQUIRED" && result.staffPinState !== "ACTIVE") throw new Error();
  if (result.initialPin !== undefined) throw new Error();
  return result as StaffOnboardingResult;
}

function storedResult(result: StaffOnboardingResult): Omit<StaffOnboardingResult, "initialPin"> {
  const stored: StaffOnboardingResult = { ...result };
  delete stored.initialPin;
  return stored;
}

function directProvisioningRetired(): never {
  fail(ErrorCode.WorkforceStaffOnboardingConflict, "Direct Access provisioning is retired in greenfield local-auth; use Staff registration and password approval", 409, "conflict");
}
function retiredTarget(): never {
  fail(ErrorCode.WorkforceStaffOnboardingConflict, "Reset target must be an active password-authenticated Staff-linked Access User", 409, "conflict");
}
function idempotencyConflict(): never {
  fail(ErrorCode.WorkforceStaffOnboardingIdempotencyConflict, "Idempotency key was already used for a different command", 409, "conflict");
}
function receiptIntegrity(): never {
  fail(ErrorCode.WorkforceStaffOnboardingReceiptIntegrity, "Stored onboarding receipt failed integrity validation", 500, "internal");
}
function invalid(message: string): never { fail(ErrorCode.InvalidInput, message, 400, "validation"); }
function fail(
  code: (typeof ErrorCode)[keyof typeof ErrorCode],
  message: string,
  httpStatus: number,
  category: "validation" | "not_found" | "conflict" | "forbidden" | "infrastructure" | "internal",
  cause?: unknown,
): never {
  throw new DomainError({ code, message, httpStatus, category, cause });
}
