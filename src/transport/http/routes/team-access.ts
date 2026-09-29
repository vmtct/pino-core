import type { RequestContext } from "../../../app/request-context";
import { AccessService } from "../../../modules/access-control/application/access-service";
import { StaffPasswordService } from "../../../modules/access-control/application/staff-password-service";
import { preflightAccessRuntime } from "../../../modules/access-control/application/access-runtime-preflight";
import { ensureFounderBootstrap } from "../../../modules/access-control/application/bootstrap";
import type { AccessPrincipal, AccessResourceContext, TeamSurface } from "../../../modules/access-control/domain/types";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import { WorkforceStaffMemberAccessProofProvider } from "../../../modules/workforce/application/staff-member-access-proof-provider";

interface TeamAccessEnv {
  PINO_BOOTSTRAP_FOUNDER_EMAIL?: string;
  STAFF_PASSWORD_PEPPER?: string;
}

export async function teamAccess(request: Request, env: Env, context: RequestContext): Promise<Response> {
  const config = env as Env & TeamAccessEnv;
  const surface = resolveSurface(request, env.APP_ENV);
  await ensureFounderBootstrap(env.DB, context, config.PINO_BOOTSTRAP_FOUNDER_EMAIL);
  await preflightAccessRuntime(env.DB, context);

  const service = new AccessService(env.DB);
  const localToken = requiredBearerToken(request.headers.get("authorization"));
  const principal = await new StaffPasswordService(
    env.DB,
    requiredConfig(config.STAFF_PASSWORD_PEPPER, "STAFF_PASSWORD_PEPPER"),
  ).resolve(localToken);
  const url = new URL(request.url);
  const resource = parseResourceContext(url);

  const staffMemberProof = await authorizeTeamSurfaceWithWorkforceProof(service, env.DB, principal, surface, resource);

  const path = url.pathname.replace(/^\/v1\/team\/access\/?/, "");
  if (request.method === "GET" && (path === "" || path === "context")) {
    const projection = await service.getEntitlementProjection(principal, resource, staffMemberProof);
    const staffProfile = principal.staffMemberId
      ? await env.DB.prepare(`SELECT display_label displayName,status,department,role_label roleLabel,employment_type employmentType,email profileEmail,mobile,legal_address legalAddress FROM workforce_staff_members WHERE id=?`)
          .bind(principal.staffMemberId)
          .first<{ displayName: string; status: string; department: string | null; roleLabel: string | null; employmentType: string | null; profileEmail: string | null; mobile: string | null; legalAddress: string | null }>()
      : null;
    return json({ data: {
      userId: principal.userId,
      staffMemberId: principal.staffMemberId,
      displayName: staffProfile?.displayName ?? null,
      email: principal.email,
      surface,
      entitlement: projection,
      staffProfile: staffProfile ?? null,
    } });
  }

  if (surface !== "BO") forbidden("Access administration is available only in BO");

  // Access admin collections and role definitions are not canonically scoped resources in v1.
  // Never let caller-supplied query context widen these reads. Until a scoped projection contract
  // exists, authorize them against empty resource context so only a matching GLOBAL grant can pass.
  const globalAdminResource: AccessResourceContext = {};
  if (request.method === "GET" && path === "users") return json({ data: await service.listUsers(principal, globalAdminResource) });
  if (request.method === "GET" && path === "roles") return json({ data: await service.listRoles(principal, globalAdminResource) });
  if (request.method === "GET" && path === "permissions") return json({ data: await service.listPermissionRegistry(principal, globalAdminResource) });
  if (request.method === "GET" && path === "audit") {
    const limit = Number(url.searchParams.get("limit") ?? "100");
    return json({ data: await service.listAudit(principal, globalAdminResource, Number.isFinite(limit) ? limit : 100) });
  }

  if (request.method === "POST" && path === "roles") {
    const body = await objectBody(request);
    const id = await service.createRole(context, principal, {
      roleKey: stringField(body.roleKey),
      displayName: stringField(body.displayName),
      ...(body.description === undefined ? {} : { description: nullableString(body.description) }),
      ...(body.permissionKeys === undefined ? {} : { permissionKeys: stringArray(body.permissionKeys) }),
    });
    return json({ data: { id } }, 201);
  }

  const roleMatch = /^roles\/([0-9a-f-]{36})$/.exec(path);
  if (roleMatch && request.method === "GET") {
    return json({ data: await service.getRole(principal, parseCanonicalId<"access_role">(roleMatch[1]!), globalAdminResource) });
  }
  if (roleMatch && request.method === "PATCH") {
    const body = await objectBody(request);
    await service.updateRole(context, principal, parseCanonicalId<"access_role">(roleMatch[1]!), {
      ...(body.displayName === undefined ? {} : { displayName: stringField(body.displayName) }),
      ...(body.description === undefined ? {} : { description: nullableString(body.description) }),
      ...(body.permissionKeys === undefined ? {} : { permissionKeys: stringArray(body.permissionKeys) }),
      ...(body.expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt: stringField(body.expectedUpdatedAt) }),
    });
    return json({ data: { id: roleMatch[1] } });
  }

  const duplicateMatch = /^roles\/([0-9a-f-]{36})\/duplicate$/.exec(path);
  if (duplicateMatch && request.method === "POST") {
    const body = await objectBody(request);
    const id = await service.duplicateRole(context, principal, parseCanonicalId<"access_role">(duplicateMatch[1]!), {
      roleKey: stringField(body.roleKey),
      displayName: stringField(body.displayName),
      ...(body.description === undefined ? {} : { description: nullableString(body.description) }),
    });
    return json({ data: { id } }, 201);
  }

  const archiveMatch = /^roles\/([0-9a-f-]{36})\/archive$/.exec(path);
  if (archiveMatch && request.method === "POST") {
    await service.archiveRole(context, principal, parseCanonicalId<"access_role">(archiveMatch[1]!));
    return json({ data: { id: archiveMatch[1], status: "archived" } });
  }

  if (request.method === "POST" && path === "assignments") {
    const body = await objectBody(request);
    const scopeType = scopeTypeField(body.scopeType);
    const scopeId = scopeType === "GLOBAL" ? null : parseCanonicalId(stringField(body.scopeId));
    const id = await service.assignRole(context, principal, {
      userId: parseCanonicalId<"access_user">(stringField(body.userId)),
      roleId: parseCanonicalId<"access_role">(stringField(body.roleId)),
      scopeType,
      scopeId,
      ...(body.effectiveFrom === undefined ? {} : { effectiveFrom: stringField(body.effectiveFrom) }),
      ...(body.effectiveUntil === undefined ? {} : { effectiveUntil: nullableString(body.effectiveUntil) }),
    });
    return json({ data: { id } }, 201);
  }

  const removeAssignmentMatch = /^assignments\/([0-9a-f-]{36})\/remove$/.exec(path);
  if (removeAssignmentMatch && request.method === "POST") {
    await service.removeRoleAssignment(context, principal, parseCanonicalId<"access_role_assignment">(removeAssignmentMatch[1]!));
    return json({ data: { id: removeAssignmentMatch[1], status: "removed" } });
  }

  const userStatusMatch = /^users\/([0-9a-f-]{36})\/(activate|suspend)$/.exec(path);
  if (userStatusMatch && request.method === "POST") {
    const body = await objectBody(request);
    const status = userStatusMatch[2] === "activate" ? "active" : "suspended";
    await service.setUserStatus(context, principal, parseCanonicalId<"access_user">(userStatusMatch[1]!), status, body.reason === undefined ? undefined : stringField(body.reason));
    return json({ data: { id: userStatusMatch[1], status } });
  }

  throw new DomainError({ code: ErrorCode.NotFound, message: "Team Access operation not found", category: "not_found", httpStatus: 404 });
}

export async function authorizeTeamSurfaceWithWorkforceProof(
  service: AccessService,
  db: D1Database,
  principal: AccessPrincipal,
  surface: TeamSurface,
  resource: AccessResourceContext,
) {
  const proof = surface === "TOS" && principal.staffMemberId
    ? await new WorkforceStaffMemberAccessProofProvider(db).getProof(principal.staffMemberId)
    : null;
  await service.authorizeSurface(principal, surface, resource, proof);
  return proof;
}

function resolveSurface(request: Request, environment: string): TeamSurface {
  const host = new URL(request.url).hostname.toLowerCase();
  if (host === "tos.pinohouse.art") return "TOS";
  if (host === "bo.pinohouse.art") return "BO";
  if (environment !== "production") {
    const local = request.headers.get("x-pino-team-surface")?.toUpperCase();
    if (local === "TOS" || local === "BO") return local;
  }
  throw new DomainError({ code: ErrorCode.AccessSurfaceDenied, message: "Request host is not an approved PINO Team surface", category: "forbidden", httpStatus: 403 });
}

function parseResourceContext(url: URL): AccessResourceContext {
  const context: AccessResourceContext = {};
  const centerId = url.searchParams.get("centerId");
  const pathId = url.searchParams.get("pathId");
  const runningClassId = url.searchParams.get("runningClassId");
  const targetStaffMemberId = url.searchParams.get("targetStaffMemberId");
  if (centerId) context.centerId = parseCanonicalId<"center">(centerId);
  if (pathId) context.pathId = parseCanonicalId<"path_program">(pathId);
  if (runningClassId) context.runningClassId = parseCanonicalId<"running_class">(runningClassId);
  if (targetStaffMemberId) context.targetStaffMemberId = parseCanonicalId<"staff_member">(targetStaffMemberId);
  return context;
}

function requiredBearerToken(header: string | null): string {
  const match = /^Bearer\s+([^\s]+)$/i.exec(header?.trim() ?? "");
  if (!match) throw new DomainError({ code: ErrorCode.AccessStaffPasswordSessionInvalid, message: "Staff session is invalid or expired", category: "unauthorized", httpStatus: 401 });
  return match[1]!;
}
function requiredConfig(value: string | undefined, name: string): string {
  if (!value?.trim()) throw new DomainError({ code: ErrorCode.DatabaseUnavailable, message: `${name} is not configured`, category: "infrastructure", httpStatus: 503 });
  return value.trim();
}
async function objectBody(request: Request): Promise<Record<string, unknown>> {
  let value: unknown;
  try { value = await request.json(); } catch { invalid("Request body must be valid JSON"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Request body must be an object");
  return value as Record<string, unknown>;
}
function stringField(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) invalid("Required string is missing");
  return value.trim();
}
function nullableString(value: unknown): string | null { return value === null ? null : stringField(value); }
function stringArray(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) invalid("Expected an array of strings");
  return value as string[];
}
function scopeTypeField(value: unknown): "GLOBAL" | "CENTER" | "PATH" | "RUNNING_CLASS" {
  if (value === "GLOBAL" || value === "CENTER" || value === "PATH" || value === "RUNNING_CLASS") return value;
  invalid("Invalid access scope type");
}
function invalid(message: string): never { throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 }); }
function forbidden(message: string): never { throw new DomainError({ code: ErrorCode.AccessSurfaceDenied, message, category: "forbidden", httpStatus: 403 }); }
function json(body: unknown, status = 200): Response { return Response.json(body, { status, headers: { "cache-control": "no-store" } }); }
