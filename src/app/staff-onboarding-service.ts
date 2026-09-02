import type { RequestContext } from "./request-context";
import { AccessService } from "../modules/access-control/application/access-service";
import {
  normalizeStaffAccessEmail,
  prepareStaffAccessProvisioning,
  staffAccessScopeResource,
  type StaffAccessAssignmentInput,
} from "../modules/access-control/application/staff-access-provisioning";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { deriveBootstrapStaffPin, prepareNewStaffPinCredential, prepareStaffPinResetCredential } from "../modules/access-control/application/staff-pin-service";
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
import { D1AtomicWriter } from "../platform/persistence/atomic-writer";
import type { AtomicWriter } from "../platform/persistence/atomic-writer";
import { commandReplayEvidence } from "../transport/command-replay-evidence";

export type StaffOnboardingCommand =
  | { commandType: "ONBOARD_STAFF_RECORD_ONLY"; idempotencyKey: string; staff: { displayLabel: string } & StaffProfileInput }
  | { commandType: "ONBOARD_STAFF_WITH_ACCESS"; idempotencyKey: string; staff: { displayLabel: string } & StaffProfileInput; email: string; assignments: StaffAccessAssignmentInput[] }
  | { commandType: "PROVISION_ACCESS_FOR_STAFF"; idempotencyKey: string; staffMemberId: CanonicalId<"staff_member">; email: string; assignments: StaffAccessAssignmentInput[] }
  | { commandType: "RESET_STAFF_PIN"; idempotencyKey: string; userId: CanonicalId<"access_user"> };

export interface StaffOnboardingResult {
  commandType: StaffOnboardingCommand["commandType"];
  staffMemberId: CanonicalId<"staff_member">;
  userId?: CanonicalId<"access_user">;
  externalIdentityId?: CanonicalId<"access_external_identity">;
  assignmentIds: CanonicalId<"access_role_assignment">[];
  accessState: "NOT_PROVISIONED" | "PROVISIONED_AWAITING_LOGIN" | "PIN_RESET_REQUIRED";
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

export class StaffOnboardingService {
  private readonly access: AccessService;

  constructor(private readonly db: D1Database, private readonly writer: AtomicWriter = new D1AtomicWriter(db), private readonly staffPinPepper?: string) {
    this.access = new AccessService(db);
  }

  async execute(context: RequestContext, principal: AccessPrincipal, command: StaffOnboardingCommand): Promise<StaffOnboardingResult> {
    validateCommandShape(command);
    await this.access.authorizeSurface(principal, "BO", {});
    if (command.commandType !== "PROVISION_ACCESS_FOR_STAFF" && command.commandType !== "RESET_STAFF_PIN") await this.access.authorize(principal, "staff.record.create", {});
    if (command.commandType === "RESET_STAFF_PIN") {
      await this.access.authorize(principal, "access.user.manage", {});
    } else if (command.commandType !== "ONBOARD_STAFF_RECORD_ONLY") {
      if (command.assignments.length === 0) roleRequired();
      await this.access.authorize(principal, "access.user.manage", {});
      for (const assignment of command.assignments) {
        await this.access.authorize(principal, "access.role.assign", staffAccessScopeResource(assignment.scopeType, assignment.scopeId));
      }
    }

    const fingerprintBody = canonicalFingerprintBody(command);
    const evidence = await commandReplayEvidence({
      method: "POST",
      path: command.commandType === "RESET_STAFF_PIN" ? `access/users/${command.userId}/staff-pin/reset` : "workforce/staff-onboarding",
      idempotencyKey: command.idempotencyKey,
      body: { actorUserId: principal.userId, ...fingerprintBody },
    });
    if (command.commandType === "RESET_STAFF_PIN") {
      const receipt = await this.findStaffPinResetReceipt(evidence.idempotencyKeyHash);
      if (receipt) return this.replayStaffPinResetReceipt(receipt, evidence.requestFingerprint, command.userId);
    } else {
      const receipt = await this.findReceipt(evidence.idempotencyKeyHash);
      if (receipt) return this.replayReceipt(receipt, evidence.requestFingerprint, command.commandType, principal.userId);
    }

    const at = new Date().toISOString();
    if (command.commandType === "RESET_STAFF_PIN") {
      const founderTarget = await this.db.prepare(`SELECT 1 present FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id
        WHERE a.user_id=? AND a.status='active' AND r.status='active' AND r.role_key='founder'
          AND a.scope_type='GLOBAL' AND a.scope_id IS NULL AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?) LIMIT 1`)
        .bind(command.userId, at, at).first<{ present: number }>();
      if (founderTarget) fail(ErrorCode.AccessProtectedFounder, "Founder Staff PIN reset is protected", 403, "forbidden");
    }
    let resetTarget: { staffMemberId: CanonicalId<"staff_member">; externalIdentityId: CanonicalId<"access_external_identity">; normalizedEmail: string } | null = null;
    if (command.commandType === "RESET_STAFF_PIN") {
      const row = await this.db.prepare(`SELECT u.status userStatus,u.staff_member_id staffMemberId,i.id externalIdentityId,i.normalized_email normalizedEmail
        FROM access_users u JOIN access_user_external_identities i ON i.user_id=u.id AND i.provider='cloudflare_access' WHERE u.id=? LIMIT 1`)
        .bind(command.userId).first<{ userStatus: string; staffMemberId: string | null; externalIdentityId: string; normalizedEmail: string }>();
      if (!row || row.userStatus !== "active" || !row.staffMemberId) fail(ErrorCode.WorkforceStaffOnboardingConflict, "Reset target must be an active Staff-linked Access User", 409, "conflict");
      resetTarget = { staffMemberId: parseCanonicalId<"staff_member">(row.staffMemberId), externalIdentityId: parseCanonicalId<"access_external_identity">(row.externalIdentityId), normalizedEmail: normalizeStaffAccessEmail(row.normalizedEmail) };
      try { await requireActiveStaffMember(this.db, resetTarget.staffMemberId); }
      catch (cause) {
        if (String(cause).includes("INACTIVE")) fail(ErrorCode.WorkforceStaffMemberInactive, "StaffMember is inactive", 409, "conflict");
        fail(ErrorCode.WorkforceStaffMemberNotFound, "StaffMember not found", 404, "not_found");
      }
    }
    const staffMemberId = command.commandType === "PROVISION_ACCESS_FOR_STAFF" ? command.staffMemberId : command.commandType === "RESET_STAFF_PIN" ? resetTarget!.staffMemberId : createCanonicalId<"staff_member">();
    if (command.commandType === "PROVISION_ACCESS_FOR_STAFF") {
      try { await requireActiveStaffMember(this.db, staffMemberId); }
      catch (cause) {
        if (String(cause).includes("INACTIVE")) fail(ErrorCode.WorkforceStaffMemberInactive, "StaffMember is inactive", 409, "conflict");
        fail(ErrorCode.WorkforceStaffMemberNotFound, "StaffMember not found", 404, "not_found");
      }
    }

    const statements: D1PreparedStatement[] = [];
    if (command.commandType !== "PROVISION_ACCESS_FOR_STAFF" && command.commandType !== "RESET_STAFF_PIN") {
      statements.push(...prepareStaffRecordCreation(this.db, context, principal, command.staff, staffMemberId, at).statements);
    }

    let result: StaffOnboardingResult;
    let resetCredentialVersion: number | null = null;
    if (command.commandType === "ONBOARD_STAFF_RECORD_ONLY") {
      result = { commandType: command.commandType, staffMemberId, assignmentIds: [], accessState: "NOT_PROVISIONED" };
    } else if (command.commandType === "RESET_STAFF_PIN") {
      const pepper = this.staffPinPepper ?? "";
      const initialPin = await deriveBootstrapStaffPin(command.userId, command.idempotencyKey, pepper);
      const credential = await prepareStaffPinResetCredential(this.db, command.userId, resetTarget!.normalizedEmail, initialPin, pepper, at);
      resetCredentialVersion = credential.credentialVersion;
      statements.push(prepareActiveStaffMemberCommitGuard(this.db, staffMemberId), ...credential.statements);
      statements.push(new AuditRepository(this.db).prepareAppend(createAuditEvent(
        context, "ACCESS_STAFF_PIN_RESET", "access_user", command.userId,
        { loginIdentifierHash: credential.loginIdentifierHash, credentialVersion: credential.credentialVersion },
        { type: "user", id: principal.userId }, at,
      )));
      result = { commandType: command.commandType, staffMemberId, userId: command.userId, externalIdentityId: resetTarget!.externalIdentityId, assignmentIds: [], accessState: "PIN_RESET_REQUIRED", staffPinState: "ROTATION_REQUIRED", initialPin };
    } else {
      const ids = {
        userId: createCanonicalId<"access_user">(),
        externalIdentityId: createCanonicalId<"access_external_identity">(),
        assignmentIds: command.assignments.map(() => createCanonicalId<"access_role_assignment">()),
      };
      const access = await prepareStaffAccessProvisioning(this.db, context, principal, {
        staffMemberId,
        email: command.email,
        assignments: command.assignments,
      }, ids, at);
      // Workforce owns the commit-time Staff activity assertion; Access owns User/identity/
      // assignment persistence. Both are composed here into the same final atomic batch.
      statements.push(prepareActiveStaffMemberCommitGuard(this.db, staffMemberId));
      statements.push(...access.statements);
      const pepper = this.staffPinPepper ?? "";
      const initialPin = await deriveBootstrapStaffPin(ids.userId, command.idempotencyKey, pepper);
      const credential = await prepareNewStaffPinCredential(this.db, ids.userId, access.normalizedEmail, initialPin, pepper, at, "ROTATION_REQUIRED");
      statements.push(credential.statement);
      statements.push(new AuditRepository(this.db).prepareAppend(createAuditEvent(
        context,
        "ACCESS_STAFF_PIN_BOOTSTRAP_ISSUED",
        "access_user",
        ids.userId,
        { loginIdentifierHash: credential.loginIdentifierHash, credentialVersion: 1 },
        { type: "user", id: principal.userId },
        at,
      )));
      result = {
        commandType: command.commandType,
        staffMemberId,
        ...ids,
        accessState: "PROVISIONED_AWAITING_LOGIN",
        staffPinState: "ROTATION_REQUIRED",
        initialPin,
      };
    }

    const aggregateContext: RequestContext = { requestId: context.requestId, environment: context.environment };
    const aggregateAction = command.commandType === "PROVISION_ACCESS_FOR_STAFF" ? "WORKFORCE_STAFF_ACCESS_PROVISIONED" : command.commandType === "RESET_STAFF_PIN" ? "WORKFORCE_STAFF_PIN_RESET" : "WORKFORCE_STAFF_ONBOARDED";
    statements.push(new AuditRepository(this.db).prepareAppend(createAuditEvent(
      aggregateContext,
      aggregateAction,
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
      if (!resetCredentialVersion) receiptIntegrity();
      statements.push(this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`)
        .bind(createCanonicalId(), `workforce.staff-pin.reset.v${resetCredentialVersion}`, evidence.idempotencyKeyHash, evidence.requestFingerprint, command.userId, JSON.stringify(storedResult(result)), at));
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
        if (raced) return this.replayReceipt(raced, evidence.requestFingerprint, command.commandType, principal.userId);
      }
      const message = String(cause).toLowerCase();
      if (message.includes("unique") || message.includes("constraint") || message.includes("foreign key")) {
        fail(ErrorCode.WorkforceStaffOnboardingConflict, "Staff onboarding conflicts with canonical state", 409, "conflict", cause);
      }
      fail(ErrorCode.DatabaseUnavailable, "Staff onboarding persistence is unavailable", 503, "infrastructure", cause);
    }
  }

  private async findStaffPinResetReceipt(idempotencyKeyHash: string): Promise<StaffPinResetReceiptRow | null> {
    const rows = await this.db.prepare(`SELECT command_scope,request_fingerprint,subject_id,result_json FROM command_receipts
      WHERE command_scope LIKE 'workforce.staff-pin.reset.v%' AND idempotency_key_hash=? ORDER BY completed_at,id LIMIT 2`)
      .bind(idempotencyKeyHash).all<StaffPinResetReceiptRow>();
    if (rows.results.length > 1) receiptIntegrity();
    return rows.results[0] ?? null;
  }

  private async replayStaffPinResetReceipt(receipt: StaffPinResetReceiptRow, fingerprint: string, userId: CanonicalId<"access_user">): Promise<StaffOnboardingResult> {
    if (receipt.request_fingerprint !== fingerprint || receipt.subject_id !== userId || !/^workforce\.staff-pin\.reset\.v[1-9]\d*$/.test(receipt.command_scope)) {
      fail(ErrorCode.WorkforceStaffOnboardingIdempotencyConflict, "Idempotency key was already used for a different command", 409, "conflict");
    }
    let result: StaffOnboardingResult;
    try { result = parseStoredResult(receipt.result_json); } catch { receiptIntegrity(); }
    if (result.commandType !== "RESET_STAFF_PIN" || result.userId !== userId || result.accessState !== "PIN_RESET_REQUIRED" || result.assignmentIds.length !== 0 || !result.externalIdentityId) receiptIntegrity();
    const graph = await this.db.prepare(`SELECT u.staff_member_id staffMemberId,i.user_id identityUserId FROM access_users u JOIN access_user_external_identities i ON i.id=? AND i.provider='cloudflare_access' WHERE u.id=?`)
      .bind(result.externalIdentityId, userId).first<{ staffMemberId: string | null; identityUserId: string }>();
    if (!graph || graph.staffMemberId !== result.staffMemberId || graph.identityUserId !== userId) receiptIntegrity();
    const credentialState = await readStaffPinCredentialStateCompat(this.db, userId);
    if (!credentialState) receiptIntegrity();
    return { ...result, staffPinState: credentialState };
  }

  private async findReceipt(idempotencyKeyHash: string): Promise<ReceiptRow | null> {
    return this.db.prepare(`SELECT idempotency_key_hash,request_fingerprint,command_type,status,result_json,created_by_user_id FROM workforce_staff_onboarding_commands WHERE idempotency_key_hash=?`)
      .bind(idempotencyKeyHash).first<ReceiptRow>();
  }

  private async replayReceipt(receipt: ReceiptRow, fingerprint: string, commandType: StaffOnboardingCommand["commandType"], actorUserId: CanonicalId<"access_user">): Promise<StaffOnboardingResult> {
    if (receipt.request_fingerprint !== fingerprint || receipt.command_type !== commandType || receipt.created_by_user_id !== actorUserId) {
      fail(ErrorCode.WorkforceStaffOnboardingIdempotencyConflict, "Idempotency key was already used for a different command", 409, "conflict");
    }
    if (receipt.status !== "success") receiptIntegrity();
    let result: StaffOnboardingResult;
    try { result = parseStoredResult(receipt.result_json); } catch { receiptIntegrity(); }
    if (result.commandType !== commandType) receiptIntegrity();
    const staff = await this.db.prepare(`SELECT status FROM workforce_staff_members WHERE id=?`).bind(result.staffMemberId).first<{ status: string }>();
    if (!staff) receiptIntegrity();
    if (result.accessState === "NOT_PROVISIONED") {
      if (result.userId || result.externalIdentityId || result.assignmentIds.length !== 0) receiptIntegrity();
      return result;
    }
    if (!result.userId || !result.externalIdentityId || result.assignmentIds.length === 0) receiptIntegrity();
    const graph = await this.db.prepare(`SELECT u.staff_member_id staffMemberId,i.user_id identityUserId FROM access_users u JOIN access_user_external_identities i ON i.id=? AND i.provider='cloudflare_access' WHERE u.id=?`)
      .bind(result.externalIdentityId, result.userId).first<{ staffMemberId: string | null; identityUserId: string }>();
    if (!graph || graph.staffMemberId !== result.staffMemberId || graph.identityUserId !== result.userId) receiptIntegrity();
    const placeholders = result.assignmentIds.map(() => "?").join(",");
    const count = await this.db.prepare(`SELECT count(*) count FROM access_role_assignments WHERE user_id=? AND id IN (${placeholders})`)
      .bind(result.userId, ...result.assignmentIds).first<{ count: number }>();
    if (Number(count?.count ?? 0) !== result.assignmentIds.length) receiptIntegrity();
    if (result.staffPinState) {
      const credentialState = await readStaffPinCredentialStateCompat(this.db, result.userId);
      if (!credentialState) receiptIntegrity();
      if (credentialState === "ROTATION_REQUIRED") {
        return { ...result, staffPinState: "ROTATION_REQUIRED" };
      }
      return { ...result, staffPinState: "ACTIVE" };
    }
    return result;
  }
}

function canonicalFingerprintBody(command: StaffOnboardingCommand): Readonly<Record<string, unknown>> {
  if (command.commandType === "ONBOARD_STAFF_RECORD_ONLY") return { commandType: command.commandType, staff: command.staff };
  if (command.commandType === "RESET_STAFF_PIN") return { commandType: command.commandType, userId: command.userId };
  if (command.commandType === "PROVISION_ACCESS_FOR_STAFF") return { commandType: command.commandType, staffMemberId: command.staffMemberId, email: normalizeStaffAccessEmail(command.email), assignments: command.assignments };
  return { commandType: command.commandType, staff: command.staff, email: normalizeStaffAccessEmail(command.email), assignments: command.assignments };
}

function validateCommandShape(command: StaffOnboardingCommand): void {
  if (!command || typeof command !== "object") invalid("Staff onboarding command is required");
  if (!(["ONBOARD_STAFF_RECORD_ONLY", "ONBOARD_STAFF_WITH_ACCESS", "PROVISION_ACCESS_FOR_STAFF", "RESET_STAFF_PIN"] as const).includes(command.commandType)) invalid("Unsupported staff onboarding command");
  if (typeof command.idempotencyKey !== "string" || !command.idempotencyKey.trim()) invalid("Idempotency-Key is required");
  if (command.commandType === "PROVISION_ACCESS_FOR_STAFF") {
    if (!isCanonicalId(command.staffMemberId)) invalid("A canonical StaffMember ID is required");
  } else if (command.commandType === "RESET_STAFF_PIN") {
    if (!isCanonicalId(command.userId)) invalid("A canonical Access User ID is required");
  } else if (!command.staff || typeof command.staff !== "object") invalid("Staff input is required");
  if (command.commandType !== "ONBOARD_STAFF_RECORD_ONLY" && command.commandType !== "RESET_STAFF_PIN" && !Array.isArray(command.assignments)) invalid("Role assignments are required");
}

function parseStoredResult(value: string): StaffOnboardingResult {
  const result = JSON.parse(value) as Partial<StaffOnboardingResult>;
  if (!result || !(["ONBOARD_STAFF_RECORD_ONLY", "ONBOARD_STAFF_WITH_ACCESS", "PROVISION_ACCESS_FOR_STAFF", "RESET_STAFF_PIN"] as const).includes(result.commandType!)) throw new Error();
  if (!result.staffMemberId || !isCanonicalId(result.staffMemberId) || !Array.isArray(result.assignmentIds) || result.assignmentIds.some((id) => typeof id !== "string" || !isCanonicalId(id))) throw new Error();
  if (result.userId !== undefined && !isCanonicalId(result.userId)) throw new Error();
  if (result.externalIdentityId !== undefined && !isCanonicalId(result.externalIdentityId)) throw new Error();
  if (result.accessState !== "NOT_PROVISIONED" && result.accessState !== "PROVISIONED_AWAITING_LOGIN" && result.accessState !== "PIN_RESET_REQUIRED") throw new Error();
  if (result.staffPinState !== undefined && result.staffPinState !== "ROTATION_REQUIRED" && result.staffPinState !== "ACTIVE") throw new Error();
  if (result.initialPin !== undefined) throw new Error();
  return result as StaffOnboardingResult;
}

function storedResult(result: StaffOnboardingResult): Omit<StaffOnboardingResult, "initialPin"> {
  const stored: StaffOnboardingResult = { ...result };
  delete stored.initialPin;
  return stored;
}

function roleRequired(): never { fail(ErrorCode.WorkforceStaffAccessRoleRequired, "At least one explicit role is required", 400, "validation"); }
function receiptIntegrity(): never { fail(ErrorCode.WorkforceStaffOnboardingReceiptIntegrity, "Stored onboarding receipt failed integrity validation", 500, "internal"); }
function invalid(message: string): never { fail(ErrorCode.InvalidInput, message, 400, "validation"); }
function fail(code: (typeof ErrorCode)[keyof typeof ErrorCode], message: string, httpStatus: number, category: "validation" | "not_found" | "conflict" | "forbidden" | "infrastructure" | "internal", cause?: unknown): never {
  throw new DomainError({ code, message, httpStatus, category, cause });
}
