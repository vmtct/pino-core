import { dispatchCustomAttributeCutover } from "./custom-attribute-cutover-control-plane";
import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { CutoverBinding } from "../../modules/access-control/application/custom-attribute-cutover/admission";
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
  db?: D1Database,
  bindings?: CutoverBinding,
): Promise<BoAccessAdminDispatchResult | null> {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  if (!path.startsWith("access/")) return null;

  await access.authorizeSurface(principal, "BO", {});
  const cutover=await dispatchCustomAttributeCutover(db,context,access,principal,request,path,bindings);
  if(cutover)return cutover;
  const globalAdminResource = {};
  // PAP-2065: fixed reviewed revision-2 expansion, no caller-selected role or keys.
  if (request.method === "POST" && path === "access/founder-manager-policy/expand") {
    await access.authorizeFounderHo(principal);
    const body=objectBody(request.body);
    if(Object.keys(body).length!==2||body.policy!=="PAP-2065-OPERATIONAL-V2-PLT-ATTR-2090"||body.expectedRevision!==1) {
      invalid("Exact revision-two policy and revision one required");
    }
    // PAP-2065 revision 2 remains deferred. PAP-2098 cutover must not activate it.
    throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Revision two requires separate reviewed admission",category:"forbidden",httpStatus:403});
  }
  // PAP-2025: fixed, reviewed Staging policy, never generic self-role assignment.
  if (request.method === "POST" && (path === "access/founder-manager-policy/admit" || path === "access/founder-manager-policy/revoke")) {
    await access.authorizeFounderHo(principal);
    const body = objectBody(request.body);
    const admit = path.endsWith("/admit");
    const expectedPolicy = "PAP-2025-STUDENT-OPERATIONAL-V1";
    if (Object.keys(body).length !== 2 || body.policy !== expectedPolicy ||
        typeof body.expectedRevision !== "number" || !Number.isSafeInteger(body.expectedRevision)) {
      invalid("Exact policy and expected revision required");
    }
    const data = admit
      ? await access.admitFounderManagerStudentPolicy(context, principal, body.expectedRevision)
      : await access.revokeFounderManagerStudentPolicy(context, principal, body.expectedRevision);
    return {status:admit ? 201 : 200,body:{data}};
  }

  if (request.method === "GET" && path === "access/roles") {
    return { status: 200, body: { data: await access.listRoles(principal, globalAdminResource) } };
  }
  if (request.method === "GET" && path === "access/permissions") {
    return { status: 200, body: { data: await access.listPermissionRegistry(principal, globalAdminResource) } };
  }
  if (request.method === "GET" && path === "access/audit") {
    const body = request.body === undefined ? {} : objectBody(request.body);
    const limit = body.limit === undefined ? 100 : integerField(body.limit, 1, 250);
    const offset = body.offset === undefined ? 0 : integerField(body.offset, 0, 1_000_000);
    const query = body.query === undefined ? undefined : boundedStringField(body.query, 120, "Audit query");
    const outcome = body.outcome === undefined ? undefined : boundedStringField(body.outcome, 80, "Audit outcome");
    const page = await access.listAuditPage(principal, globalAdminResource, {
      limit, offset,
      ...(query ? { query } : {}),
      ...(outcome ? { outcome } : {}),
    });
    return {
      status: 200,
      body: {
        data: page.events,
        page: {
          limit: page.limit,
          offset: page.offset,
          total: page.total,
          page: Math.floor(page.offset / page.limit) + 1,
          pageCount: Math.ceil(page.total / page.limit),
          hasPrevious: page.offset > 0,
          hasNext: page.offset + page.events.length < page.total,
        },
      },
    };
  }

  const roleMatch = /^access\/roles\/([0-9a-f-]{36})$/.exec(path);
  if (request.method === "GET" && roleMatch) {
    return { status: 200, body: { data: await access.getRole(principal, parseCanonicalId<"access_role">(roleMatch[1]!), globalAdminResource) } };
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

  const roleDuplicateMatch = /^access\/roles\/([0-9a-f-]{36})\/duplicate$/.exec(path);
  if (request.method === "POST" && roleDuplicateMatch) {
    const body = objectBody(request.body);
    const id = await access.duplicateRole(context, principal, parseCanonicalId<"access_role">(roleDuplicateMatch[1]!), {
      roleKey: stringField(body.roleKey),
      displayName: stringField(body.displayName),
      ...(body.description === undefined ? {} : { description: nullableString(body.description) }),
    });
    return { status: 201, body: { data: { id } } };
  }

  const roleUpdateMatch = /^access\/roles\/([0-9a-f-]{36})\/update$/.exec(path);
  if (request.method === "POST" && roleUpdateMatch) {
    const body = objectBody(request.body);
    await access.updateRole(context, principal, parseCanonicalId<"access_role">(roleUpdateMatch[1]!), {
      ...(body.displayName === undefined ? {} : { displayName: stringField(body.displayName) }),
      ...(body.description === undefined ? {} : { description: nullableString(body.description) }),
      ...(body.permissionKeys === undefined ? {} : { permissionKeys: stringArray(body.permissionKeys) }),
      ...(body.expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt: stringField(body.expectedUpdatedAt) }),
    });
    return { status: 200, body: { data: { id: roleUpdateMatch[1] } } };
  }

  const roleArchiveMatch = /^access\/roles\/([0-9a-f-]{36})\/archive$/.exec(path);
  if (request.method === "POST" && roleArchiveMatch) {
    await access.archiveRole(context, principal, parseCanonicalId<"access_role">(roleArchiveMatch[1]!));
    return { status: 200, body: { data: { id: roleArchiveMatch[1], status: "archived" } } };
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

function boundedStringField(value: unknown, maxLength: number, label: string): string {
  const normalized = stringField(value);
  if (normalized.length > maxLength) invalid(`${label} must be at most ${maxLength} characters`);
  return normalized;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) invalid("Expected an array of strings");
  return value as string[];
}

function integerField(value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) invalid(`Expected integer between ${min} and ${max}`);
  return value;
}

function scopeTypeField(value: unknown): AccessScopeType {
  if (value === "GLOBAL" || value === "CENTER" || value === "PATH" || value === "RUNNING_CLASS") return value;
  invalid("Invalid access scope type");
}

function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 });
}
