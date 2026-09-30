import type { RequestContext } from "./request-context";
import { AccessService } from "../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { prepareStaffRecordCreation } from "../modules/workforce/application/staff-record-creation";
import type { StaffProfileInput } from "../modules/workforce/application/staff-records-service";
import { createAuditEvent } from "../platform/audit/audit-factory";
import { AuditRepository } from "../platform/audit/audit-repository";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { createCanonicalId, isCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";
import { D1AtomicWriter, type AtomicWriter } from "../platform/persistence/atomic-writer";
import { commandReplayEvidence } from "../transport/command-replay-evidence";

export type StaffOnboardingCommand = {
  commandType: "ONBOARD_STAFF_RECORD_ONLY";
  idempotencyKey: string;
  staff: { displayLabel: string } & StaffProfileInput;
};

export interface StaffOnboardingResult {
  commandType: StaffOnboardingCommand["commandType"];
  staffMemberId: CanonicalId<"staff_member">;
  assignmentIds: CanonicalId<"access_role_assignment">[];
  accessState: "NOT_PROVISIONED";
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

  constructor(
    private readonly db: D1Database,
    private readonly writer: AtomicWriter = new D1AtomicWriter(db),
  ) {
    this.access = new AccessService(db);
  }

  async execute(
    context: RequestContext,
    principal: AccessPrincipal,
    command: StaffOnboardingCommand,
  ): Promise<StaffOnboardingResult> {
    validateCommandShape(command);
    await this.access.authorizeSurface(principal, "BO", {});
    await this.access.authorize(principal, "staff.record.create", {});

    const evidence = await commandReplayEvidence({
      method: "POST",
      path: "workforce/staff-onboarding",
      idempotencyKey: command.idempotencyKey,
      body: { actorUserId: principal.userId, ...canonicalFingerprintBody(command) },
    });
    const receipt = await this.findReceipt(evidence.idempotencyKeyHash);
    if (receipt) return this.replayReceipt(receipt, evidence.requestFingerprint, principal.userId);

    const at = new Date().toISOString();
    const staffMemberId = createCanonicalId<"staff_member">();
    const statements = [
      ...prepareStaffRecordCreation(this.db, context, principal, command.staff, staffMemberId, at).statements,
    ];
    const result: StaffOnboardingResult = {
      commandType: command.commandType,
      staffMemberId,
      assignmentIds: [],
      accessState: "NOT_PROVISIONED",
    };

    const aggregateContext: RequestContext = {
      requestId: context.requestId,
      environment: context.environment,
    };
    statements.push(
      new AuditRepository(this.db).prepareAppend(createAuditEvent(
        aggregateContext,
        "WORKFORCE_STAFF_ONBOARDED",
        "staff_member",
        staffMemberId,
        {
          commandType: command.commandType,
          userId: null,
          assignmentIds: result.assignmentIds,
          idempotencyKeyHash: evidence.idempotencyKeyHash,
          requestId: context.requestId,
        },
        { type: "user", id: principal.userId },
        at,
      )),
      this.db.prepare(`INSERT INTO workforce_staff_onboarding_commands(
        id,idempotency_key_hash,request_fingerprint,command_type,status,result_json,created_at,created_by_user_id,request_id
      ) VALUES(?,?,?,?,'success',?,?,?,?)`).bind(
        createCanonicalId<"workforce_staff_onboarding_command">(),
        evidence.idempotencyKeyHash,
        evidence.requestFingerprint,
        command.commandType,
        JSON.stringify(result),
        at,
        principal.userId,
        context.requestId,
      ),
    );

    try {
      await this.writer.commit(statements);
      return result;
    } catch (cause) {
      const raced = await this.findReceipt(evidence.idempotencyKeyHash);
      if (raced) return this.replayReceipt(raced, evidence.requestFingerprint, principal.userId);
      const message = String(cause).toLowerCase();
      if (message.includes("unique") || message.includes("constraint") || message.includes("foreign key")) {
        fail(
          ErrorCode.WorkforceStaffOnboardingConflict,
          "Staff onboarding conflicts with canonical state",
          409,
          "conflict",
          cause,
        );
      }
      fail(
        ErrorCode.DatabaseUnavailable,
        "Staff onboarding persistence is unavailable",
        503,
        "infrastructure",
        cause,
      );
    }
  }

  private async findReceipt(idempotencyKeyHash: string): Promise<ReceiptRow | null> {
    return this.db.prepare(`SELECT
      idempotency_key_hash,request_fingerprint,command_type,status,result_json,created_by_user_id
      FROM workforce_staff_onboarding_commands WHERE idempotency_key_hash=?`)
      .bind(idempotencyKeyHash)
      .first<ReceiptRow>();
  }

  private async replayReceipt(
    receipt: ReceiptRow,
    fingerprint: string,
    actorUserId: CanonicalId<"access_user">,
  ): Promise<StaffOnboardingResult> {
    if (
      receipt.request_fingerprint !== fingerprint ||
      receipt.command_type !== "ONBOARD_STAFF_RECORD_ONLY" ||
      receipt.created_by_user_id !== actorUserId
    ) {
      idempotencyConflict();
    }
    if (receipt.status !== "success") receiptIntegrity();

    let result: StaffOnboardingResult;
    try {
      result = parseStoredResult(receipt.result_json);
    } catch {
      receiptIntegrity();
    }
    const staff = await this.db.prepare(`SELECT status FROM workforce_staff_members WHERE id=?`)
      .bind(result.staffMemberId)
      .first<{ status: string }>();
    if (!staff) receiptIntegrity();
    return result;
  }
}

function canonicalFingerprintBody(command: StaffOnboardingCommand): Readonly<Record<string, unknown>> {
  return { commandType: command.commandType, staff: command.staff };
}

function validateCommandShape(command: StaffOnboardingCommand): void {
  if (!command || typeof command !== "object") invalid("Staff onboarding command is required");
  const raw = command as unknown as {
    commandType?: unknown;
    idempotencyKey?: unknown;
    staff?: unknown;
  };
  if (raw.commandType === "ONBOARD_STAFF_WITH_ACCESS" || raw.commandType === "PROVISION_ACCESS_FOR_STAFF") {
    directProvisioningRetired();
  }
  if (raw.commandType === "RESET_STAFF_PIN") staffPinRetired();
  if (raw.commandType !== "ONBOARD_STAFF_RECORD_ONLY") invalid("Unsupported staff onboarding command");
  if (typeof raw.idempotencyKey !== "string" || !raw.idempotencyKey.trim()) {
    invalid("Idempotency-Key is required");
  }
  if (!raw.staff || typeof raw.staff !== "object") invalid("Staff input is required");
}

function parseStoredResult(value: string): StaffOnboardingResult {
  const result = JSON.parse(value) as Partial<StaffOnboardingResult>;
  if (!result || result.commandType !== "ONBOARD_STAFF_RECORD_ONLY") throw new Error();
  if (!result.staffMemberId || !isCanonicalId(result.staffMemberId)) throw new Error();
  if (
    !Array.isArray(result.assignmentIds) ||
    result.assignmentIds.some((id) => typeof id !== "string" || !isCanonicalId(id))
  ) {
    throw new Error();
  }
  if (result.accessState !== "NOT_PROVISIONED") throw new Error();
  return result as StaffOnboardingResult;
}

function directProvisioningRetired(): never {
  fail(
    ErrorCode.WorkforceStaffOnboardingConflict,
    "Direct Access provisioning is retired in greenfield local-auth; use Staff registration and password approval",
    409,
    "conflict",
  );
}

function staffPinRetired(): never {
  fail(
    ErrorCode.WorkforceStaffOnboardingConflict,
    "Staff PIN reset is retired; use governed Staff password reset",
    409,
    "conflict",
  );
}

function idempotencyConflict(): never {
  fail(
    ErrorCode.WorkforceStaffOnboardingIdempotencyConflict,
    "Idempotency key was already used for a different command",
    409,
    "conflict",
  );
}

function receiptIntegrity(): never {
  fail(
    ErrorCode.WorkforceStaffOnboardingReceiptIntegrity,
    "Stored onboarding receipt failed integrity validation",
    500,
    "internal",
  );
}

function invalid(message: string): never {
  fail(ErrorCode.InvalidInput, message, 400, "validation");
}

function fail(
  code: (typeof ErrorCode)[keyof typeof ErrorCode],
  message: string,
  httpStatus: number,
  category: "validation" | "not_found" | "conflict" | "forbidden" | "infrastructure" | "internal",
  cause?: unknown,
): never {
  throw new DomainError({ code, message, httpStatus, category, cause });
}
