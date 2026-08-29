import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal, AccessScopeType } from "../../modules/access-control/domain/types";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

export interface BoAccessAdminDispatchResult {
  status: number;
  body: unknown;
}

/**
 * Private BO access-administration transport.
 *
 * This deliberately reuses AccessService rather than mutating access tables in the
 * transport. Collection reads are authorized against GLOBAL resource context, matching
 * the public Team Access contract: caller supplied scope must never widen access-admin
 * authority. Assignment scope is taken only from the assignment command itself.
 */
export async function dispatchBoAccessAdminControlPlane(
  context: RequestContext,
  access: AccessService,
  principal: AccessPrincipal,
  request: BoAccessRequest,
): Promise<BoAccessAdminDispatchResult | null> {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  if (!path.startsWith("access/")) return null;

  await access.authorizeSurface(principal, "BO", {});
  const globalAdminResource = {};

  if (request.method === "GET" && path === "access/roles") {
    return { status: 200, body: { data: await access.listRoles(principal, globalAdminResource) } };
  }
  if (request.method === "GET" && path === "access/permissions") {
    return { status: 200, body: { data: await access.listPermissionRegistry(principal, globalAdminResource) } };
  }

  if (request.method === "POST" && path === "access/roles") {
    const body = objectBody(request.body);
    const id = await access.createRole(context, principal, {
      roleKey: stringField(body.roleKey),
      displayName: stringField(body.displayName),
      ...(body.description === undefined ? {} : { description: nullableString(body.description) }),
      ...(body.permissionKeys === undefined ? {} : { permissionKeys: stringArray(body.permissionKeys) }),
    });
    return { status: 201, body: { data: { id } } };
  }

  if (request.method === "POST" && path === "access/assignments") {
    const body = objectBody(request.body);
    const scopeType = scopeTypeField(body.scopeType);
    const scopeId = scopeType === "GLOBAL" ? null : parseCanonicalId(stringField(body.scopeId));
    const id = await access.assignRole(context, principal, {
      userId: parseCanonicalId<"access_user">(stringField(body.userId)),
      roleId: parseCanonicalId<"access_role">(stringField(body.roleId)),
      scopeType,
      scopeId,
      ...(body.effectiveFrom === undefined ? {} : { effectiveFrom: stringField(body.effectiveFrom) }),
      ...(body.effectiveUntil === undefined ? {} : { effectiveUntil: nullableString(body.effectiveUntil) }),
    });
    return { status: 201, body: { data: { id } } };
  }

  if (request.method === "POST" && path === "access/assignments/remove") {
    const body = objectBody(request.body);
    const assignmentId = parseCanonicalId<"access_role_assignment">(stringField(body.assignmentId));
    await access.removeRoleAssignment(context, principal, assignmentId);
    return { status: 200, body: { data: { assignmentId, status: "removed" } } };
  }

  if (request.method === "POST" && path === "access/users/status") {
    const body = objectBody(request.body);
    const status = stringField(body.status);
    if (status !== "active" && status !== "suspended") invalid("Access user status must be active or suspended");
    await access.setUserStatus(
      context,
      principal,
      parseCanonicalId<"access_user">(stringField(body.userId)),
      status,
      body.reason === undefined ? undefined : stringField(body.reason),
    );
    return { status: 200, body: { data: { status } } };
  }

  throw new DomainError({
    code: ErrorCode.NotFound,
    message: "BO Access administration operation not found",
    category: "not_found",
    httpStatus: 404,
  });
}

function objectBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Request body must be an object");
  return value as Record<string, unknown>;
}

function stringField(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) invalid("Required string is missing");
  return value.trim();
}

function nullableString(value: unknown): string | null {
  return value === null ? null : stringField(value);
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) invalid("Expected an array of strings");
  return value as string[];
}

function scopeTypeField(value: unknown): AccessScopeType {
  if (value === "GLOBAL" || value === "CENTER" || value === "PATH" || value === "RUNNING_CLASS") return value;
  invalid("Invalid access scope type");
}

function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 });
}