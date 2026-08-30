import type { RequestContext } from "./request-context";
import { AccessService } from "../modules/access-control/application/access-service";
import {
  normalizeStaffAccessEmail,
  prepareStaffAccessProvisioning,
  staffAccessScopeResource,
  type StaffAccessAssignmentInput,
} from "../modules/access-control/application/staff-access-provisioning";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { deriveBootstrapStaffPin, prepareNewStaffPinCredential } from "../modules/access-control/application/staff-pin-service";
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
import { createCanonicalId, isCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";
import { D1AtomicWriter } from "../platform/persistence/atomic-writer";
import type { AtomicWriter } from "../platform/persistence/atomic-writer";
import { commandReplayEvidence } from "../transport/command-replay-evidence";

export type StaffOnboardingCommand =
  | { commandType: "ONBOARD_STAFF_RECORD_ONLY"; idempotencyKey: string; staff: { displayLabel: string } & StaffProfileInput }
  | { commandType: "ONBOARD_STAFF_WITH_ACCESS"; idempotencyKey: string; staff: { displayLabel: string } & StaffProfileInput; email: string; assignments: StaffAccessAssignmentInput[] }
  | { commandType: "PROVISION_ACCESS_FOR_STAFF"; idempotencyKey: string; staffMemberId: CanonicalId<"staff_member">; email: string; assignments: StaffAccessAssignmentInput[] };

export interface StaffOnboardingResult {
  commandType: StaffOnboardingCommand["commandType"];
  staffMemberId: CanonicalId<"staff_member">;
  userId?: CanonicalId<"access_user">;
  externalIdentityId?: CanonicalId<"access_external_identity">;
  assignmentIds: CanonicalId<"access_role_assignment">[];
  accessState: "NOT_PROVISIONED" | "PROVISIONED_AWAITING_LOGIN";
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

export class StaffOnboardingService {
  private readonly access: AccessService;

  constructor(private readonly db: D1Database, private readonly writer: AtomicWriter = new D1AtomicWriter(db), private readonly staffPinPepper?: string) {
    this.access = new AccessService(db);
  }

  async execute(context: RequestContext, principal: AccessPrincipal, command: StaffOnboardingCommand): Promise<StaffOnboardingResult> {
    validateCommandShape(command);
    await this.access.authorizeSurface(principal, "BO", {});
    if (command.commandType !== "PROVISION_ACCESS_FOR_STAFF") await this.access.authorize(principal, "staff.record.create", {});
    if (command.commandType !== "ONBOARD_STAFF_RECORD_ONLY") {
      if (command.assignments.length === 0) roleRequired();
      await this.access.authorize(principal, "access.user.manage", {});
      for (const assignment of command.assignments) {
        await this.access.authorize(principal, "access.role.assign", staffAccessScopeResource(assignment.scopeType, assignment.scopeId));
      }
    }

    const fingerprintBody = canonicalFingerprintBody(command);
    const evidence = await commandReplayEvidence({
      method: "POST",
      path: "workforce/staff-onboarding",
      idempotencyKey: command.idempotencyKey,
      body: { actorUserId: principal.userId, ...fingerprintBody },
    });
    const receipt = await this.findReceipt(evidence.idempotencyKeyHash);
    if (receipt) return this.replayReceipt(receipt, evidence.requestFingerprint, command.commandType, principal.userId, command.idempotencyKey);

    const at = new Date().toISOString();
    const staffMemberId = command.commandType === "PROVISION_ACCESS_FOR_STAFF" ? command.staffMemberId : createCanonicalId<"staff_member">();
    if (command.commandType === "PROVISION_ACCESS_FOR_STAFF") {
      try { await requireActiveStaffMember(this.db, staffMemberId); }
      catch (cause) {
        if (String(cause).includes("INACTIVE")) fail(ErrorCode.WorkforceStaffMemberInactive, "StaffMember is inactive", 409, "conflict");
        fail(ErrorCode.WorkforceStaffMemberNotFound, "StaffMember not found", 404, "not_found");
      }
    }

    const statements: D1PreparedStatement[] = [];
    if (command.commandType !== "PROVISION_ACCESS_FOR_STAFF") {
      statements.push(...prepareStaffRecordCreation(this.db, context, principal, command.staff, staffMemberId, at).statements);
    }

    let result: StaffOnboardingResult;
    if (command.commandType === "ONBOARD_STAFF_RECORD_ONLY") {
      result = { commandType: command.commandType, staffMemberId, assignmentIds: [], accessState: "NOT_PROVISIONED" };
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
    const aggregateAction = command.commandType === "PROVISION_ACCESS_FOR_STAFF" ? "WORKFORCE_STAFF_ACCESS_PROVISIONED" : "WORKFORCE_STAFF_ONBOARDED";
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
    statements.push(this.db.prepare(`INSERT INTO workforce_staff_onboarding_commands(id,idempotency_key_hash,request_fingerprint,command_type,status,result_json,created_at,created_by_user_id,request_id) VALUES(?,?,?,?,'success',?,?,?,?)`)
      .bind(createCanonicalId<"workforce_staff_onboarding_command">(), evidence.idempotencyKeyHash, evidence.requestFingerprint, command.commandType, JSON.stringify(storedResult(result)), at, principal.userId, context.requestId));

    try {
      await this.writer.commit(statements);
      return result;
    } catch (cause) {
      const raced = await this.findReceipt(evidence.idempotencyKeyHash);
      if (raced) return this.replayReceipt(raced, evidence.requestFingerprint, command.commandType, principal.userId, command.idempotencyKey);
      const message = String(cause).toLowerCase();
      if (message.includes("unique") || message.includes("constraint") || message.includes("foreign key")) {
        fail(ErrorCode.WorkforceStaffOnboardingConflict, "Staff onboarding conflicts with canonical state", 409, "conflict", cause);
      }
      fail(ErrorCode.DatabaseUnavailable, "Staff onboarding persistence is unavailable", 503, "infrastructure", cause);
    }
  }

  private async findReceipt(idempotencyKeyHash: string): Promise<ReceiptRow | null> {
    return this.db.prepare(`SELECT idempotency_key_hash,request_fingerprint,command_type,status,result_json,created_by_user_id FROM workforce_staff_onboarding_commands WHERE idempotency_key_hash=?`)
      .bind(idempotencyKeyHash).first<ReceiptRow>();
  }

  private async replayReceipt(receipt: ReceiptRow, fingerprint: string, commandType: StaffOnboardingCommand["commandType"], actorUserId: CanonicalId<"access_user">, idempotencyKey: string): Promise<StaffOnboardingResult> {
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
      const pin = await this.db.prepare(`SELECT credential_state credentialState FROM access_staff_pin_credentials WHERE user_id=?`)
        .bind(result.userId).first<{ credentialState: "ROTATION_REQUIRED" | "ACTIVE" }>();
      if (!pin) receiptIntegrity();
      if (pin.credentialState === "ROTATION_REQUIRED") {
        const initialPin = await deriveBootstrapStaffPin(result.userId, idempotencyKey, this.staffPinPepper ?? "");
        return { ...result, staffPinState: "ROTATION_REQUIRED", initialPin };
      }
      return { ...result, staffPinState: "ACTIVE" };
    }
    return result;
  }
}

function canonicalFingerprintBody(command: StaffOnboardingCommand): Readonly<Record<string, unknown>> {
  if (command.commandType === "ONBOARD_STAFF_RECORD_ONLY") return { commandType: command.commandType, staff: command.staff };
  if (command.commandType === "PROVISION_ACCESS_FOR_STAFF") return { commandType: command.commandType, staffMemberId: command.staffMemberId, email: normalizeStaffAccessEmail(command.email), assignments: command.assignments };
  return { commandType: command.commandType, staff: command.staff, email: normalizeStaffAccessEmail(command.email), assignments: command.assignments };
}

function validateCommandShape(command: StaffOnboardingCommand): void {
  if (!command || typeof command !== "object") invalid("Staff onboarding command is required");
  if (!(["ONBOARD_STAFF_RECORD_ONLY", "ONBOARD_STAFF_WITH_ACCESS", "PROVISION_ACCESS_FOR_STAFF"] as const).includes(command.commandType)) invalid("Unsupported staff onboarding command");
  if (typeof command.idempotencyKey !== "string" || !command.idempotencyKey.trim()) invalid("Idempotency-Key is required");
  if (command.commandType === "PROVISION_ACCESS_FOR_STAFF") {
    if (!isCanonicalId(command.staffMemberId)) invalid("A canonical StaffMember ID is required");
  } else if (!command.staff || typeof command.staff !== "object") invalid("Staff input is required");
  if (command.commandType !== "ONBOARD_STAFF_RECORD_ONLY" && !Array.isArray(command.assignments)) invalid("Role assignments are required");
}

function parseStoredResult(value: string): StaffOnboardingResult {
  const result = JSON.parse(value) as Partial<StaffOnboardingResult>;
  if (!result || !(["ONBOARD_STAFF_RECORD_ONLY", "ONBOARD_STAFF_WITH_ACCESS", "PROVISION_ACCESS_FOR_STAFF"] as const).includes(result.commandType!)) throw new Error();
  if (!result.staffMemberId || !isCanonicalId(result.staffMemberId) || !Array.isArray(result.assignmentIds) || result.assignmentIds.some((id) => typeof id !== "string" || !isCanonicalId(id))) throw new Error();
  if (result.userId !== undefined && !isCanonicalId(result.userId)) throw new Error();
  if (result.externalIdentityId !== undefined && !isCanonicalId(result.externalIdentityId)) throw new Error();
  if (result.accessState !== "NOT_PROVISIONED" && result.accessState !== "PROVISIONED_AWAITING_LOGIN") throw new Error();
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
