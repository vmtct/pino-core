import type { RequestContext } from "../../app/request-context";
import { StaffOnboardingService, type StaffOnboardingCommand } from "../../app/staff-onboarding-service";
import { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal, AccessScopeType } from "../../modules/access-control/domain/types";
import { StaffRecordsService, type StaffProfileInput } from "../../modules/workforce/application/staff-records-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

export async function dispatchStaffOnboardingTransport(
  env: Env,
  context: RequestContext,
  principal: AccessPrincipal,
  request: BoAccessRequest,
): Promise<{ status: number; body: { data: unknown } } | null> {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  const method = request.method.toUpperCase();
  if (path === "access/roles" || path === "access/users" || path === "workforce/staff-records") {
    if (method !== "GET") invalid("Staff onboarding support reads require GET");
    const access = new AccessService(env.DB);
    await access.authorizeSurface(principal, "BO", {});
    if (path === "access/roles") return { status: 200, body: { data: await access.listRoles(principal, {}) } };
    if (path === "access/users") return { status: 200, body: { data: await access.listUsers(principal, {}) } };
    const staff = new StaffRecordsService(env.DB, {
      authorize: access.authorize.bind(access),
      authorizeInternalDirectoryRead: async () => Promise.reject(new Error("BO_SUPPORT_READ_ONLY")),
    });
    return { status: 200, body: { data: await staff.listAdminBroad(principal) } };
  }
  if (path !== "workforce/staff-onboarding") return null;
  if (method !== "POST") invalid("Staff onboarding requires POST");
  const body = object(request.body);
  const commandType = string(body.commandType) as StaffOnboardingCommand["commandType"];
  const idempotencyKey = request.idempotencyKey?.trim();
  if (!idempotencyKey) invalid("Idempotency-Key is required");
  let command: StaffOnboardingCommand;
  if (commandType === "ONBOARD_STAFF_RECORD_ONLY") {
    command = { commandType, idempotencyKey, staff: staffInput(body.staff) };
  } else if (commandType === "ONBOARD_STAFF_WITH_ACCESS") {
    command = { commandType, idempotencyKey, staff: staffInput(body.staff), email: string(body.email), assignments: assignments(body.assignments), ...(body.pin === undefined ? {} : { pin: string(body.pin) }) };
  } else if (commandType === "PROVISION_ACCESS_FOR_STAFF") {
    command = { commandType, idempotencyKey, staffMemberId: parseId<"staff_member">(body.staffMemberId), email: string(body.email), assignments: assignments(body.assignments) };
  } else {
    invalid("Unsupported staff onboarding command");
  }
  const result = await new StaffOnboardingService(env.DB, undefined, env.STAFF_PIN_PEPPER).execute(context, principal, command);
  return { status: 201, body: { data: result } };
}

function staffInput(value: unknown): { displayLabel: string } & StaffProfileInput {
  const source = object(value);
  const result: Record<string, string | null> = { displayLabel: string(source.displayLabel) };
  const optionalFields = ["email", "mobile", "employmentType", "department", "roleLabel", "dateOfBirth", "gender", "governmentId", "governmentIdIssueDate", "governmentIdIssuePlace", "legalAddress", "startDate"] as const;
  for (const field of optionalFields) {
    if (source[field] === undefined) continue;
    if (source[field] === null) result[field] = null;
    else result[field] = string(source[field]);
  }
  return result as unknown as { displayLabel: string } & StaffProfileInput;
}

function assignments(value: unknown) {
  if (!Array.isArray(value)) invalid("Role assignments are required");
  return value.map((entry) => {
    const item = object(entry);
    const scopeType = string(item.scopeType) as AccessScopeType;
    if (!(["GLOBAL", "CENTER", "PATH", "RUNNING_CLASS"] as const).includes(scopeType)) invalid("Invalid role scope");
    return {
      roleId: parseId<"access_role">(item.roleId),
      scopeType,
      scopeId: item.scopeId === null ? null : parseId(item.scopeId),
      ...(item.effectiveFrom === undefined ? {} : { effectiveFrom: string(item.effectiveFrom) }),
      ...(item.effectiveUntil === undefined ? {} : { effectiveUntil: item.effectiveUntil === null ? null : string(item.effectiveUntil) }),
    };
  });
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("A JSON object is required");
  return value as Record<string, unknown>;
}
function string(value: unknown): string { if (typeof value !== "string") invalid("A string value is required"); return value; }
function parseId<TKind extends string>(value: unknown) { try { return parseCanonicalId<TKind>(string(value)); } catch { invalid("A canonical ID is required"); } }
function invalid(message: string): never { throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 }); }
