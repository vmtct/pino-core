import type { RequestContext } from "../app/request-context";
import { AccessService } from "../modules/access-control/application/access-service";
import { prepareNewStaffPasswordCredential, prepareStaffPasswordMaterial } from "../modules/access-control/application/staff-password-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { createAuditEvent } from "../platform/audit/audit-factory";
import { AuditRepository } from "../platform/audit/audit-repository";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { createCanonicalId } from "../platform/ids/canonical-id";
import { D1AtomicWriter } from "../platform/persistence/atomic-writer";

// PAP-1020: short-lived, strictly Staging-only Center isolation test principals.
// Do NOT add this route to Production APIs or broaden beyond the fixed two cases.
const ROLE_KEY = "pap1020-center-e2e-readonly";
const ROLE_PERMISSIONS = ["team.bo.access", "student.profile.view", "membership.subscription.view"] as const;
const ACTORS = [
  { email: "pap1020-manager-cantho@pino.invalid", centerKey: "can-tho", name: "PAP1020 STAGING CANTHO E2E" },
  { email: "pap1020-manager-other@pino.invalid", centerKey: "staging-delivery-syllabus", name: "PAP1020 STAGING OTHER CENTER E2E" },
] as const;

function deny(message: string): never {
  throw new DomainError({ code: ErrorCode.AccessSurfaceDenied, message, category: "forbidden", httpStatus: 403 });
}

/**
 * Use only from authenticated BO Staff onboarding dispatch. Never receives an actor,
 * Center ID, permission, role, or email from request input. No raw PII, identity
 * document, external notification or Production database write.
 */
export async function provisionPap1020StagingFixtures(
  env: Env,
  context: RequestContext,
  principal: AccessPrincipal,
  password: unknown,
): Promise<{ status: "CREATED"; actors: { email: string; centerKey: string; userId: string; expiresAt: string }[] }> {
  if (env.APP_ENV !== "staging") deny("PAP1020 fixture route is not available outside Staging");
  if (typeof password !== "string" || password.length < 10 || password.length > 128)
    deny("Staging fixture password is invalid");
  if (!env.STAFF_PASSWORD_PEPPER) deny("Staging local password configuration unavailable");

  const db = env.DB;
  const access = new AccessService(db);
  await access.authorizeSurface(principal, "BO", {});
  await access.authorize(principal, "staff.record.create", {});
  await access.authorize(principal, "access.user.manage", {});
  for (const scope of ACTORS) {
    const row = await db.prepare("SELECT id FROM centers WHERE center_key=? AND status='active'")
      .bind(scope.centerKey).first<{ id: string }>();
    if (!row) deny("PAP1020 fixture Center missing");
    await access.authorize(principal, "access.role.assign", { centerId: row.id as never });
  }

  const now = new Date();
  const at = now.toISOString();
  const founder = await db.prepare(`SELECT 1 present FROM access_role_assignments a
    JOIN access_roles r ON r.id=a.role_id
    WHERE a.user_id=? AND a.scope_type='GLOBAL' AND a.scope_id IS NULL
      AND a.status='active' AND r.status='active' AND r.role_key='founder'
      AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?) LIMIT 1`)
    .bind(principal.userId, at, at).first();
  if (!founder) deny("PAP1020 fixture provisioning requires an active Founder");

  const roleCollision = await db.prepare("SELECT 1 present FROM access_roles WHERE role_key=? LIMIT 1")
    .bind(ROLE_KEY).first();
  if (roleCollision) deny("PAP1020 fixture role already exists: reconcile rather than overwrite");
  for (const actor of ACTORS) {
    const collision = await db.prepare(`SELECT 1 present FROM access_staff_password_credentials WHERE login_identifier=?
      UNION SELECT 1 present FROM workforce_staff_members WHERE email=? LIMIT 1`)
      .bind(actor.email, actor.email).first();
    if (collision) deny("PAP1020 fixture actor already exists: reconcile rather than overwrite");
  }

  const permissions: string[] = [];
  for (const key of ROLE_PERMISSIONS) {
    const p = await db.prepare("SELECT id,access_kind,allowed_scopes_json FROM access_permissions WHERE permission_key=?")
      .bind(key).first<{ id: string; access_kind: string; allowed_scopes_json: string }>();
    const allowedScopes: unknown = p ? JSON.parse(p.allowed_scopes_json) as unknown : null;
    const centerAllowed = Array.isArray(allowedScopes) && allowedScopes.some((value: unknown) => value === "CENTER");
    if (!p || p.access_kind !== "read" || !centerAllowed)
      deny("PAP1020 read-only Center permission not available");
    permissions.push(p.id);
  }
  const centerIds = new Map<string, string>();
  for (const actor of ACTORS) {
    const center = await db.prepare("SELECT id FROM centers WHERE center_key=? AND status='active'")
      .bind(actor.centerKey).first<{ id: string }>();
    if (!center) deny("PAP1020 Center missing at preflight");
    centerIds.set(actor.centerKey, center.id);
  }

  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  const roleId = createCanonicalId<"access_role">();
  const statements: D1PreparedStatement[] = [];
  const audit = new AuditRepository(db);
  statements.push(db.prepare(`INSERT INTO access_roles
    (id,role_key,display_name,role_type,status,description,created_at,updated_at,archived_at)
    VALUES (?,?,'PAP1020 Center E2E Read Only','custom','active','STAGING PAP1020; isolated Center-scoped 24h QA, no mutation',?,?,NULL)`)
    .bind(roleId, ROLE_KEY, at, at));
  for (const permissionId of permissions) {
    statements.push(db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) VALUES(?,?,?)")
      .bind(roleId, permissionId, at));
  }

  const result: { email: string; centerKey: string; userId: string; expiresAt: string }[] = [];
  for (const actor of ACTORS) {
    const staffId = createCanonicalId<"staff_member">();
    const userId = createCanonicalId<"access_user">();
    const assignmentId = createCanonicalId<"access_role_assignment">();
    const material = await prepareStaffPasswordMaterial(actor.email, password, env.STAFF_PASSWORD_PEPPER);
    const centerId = centerIds.get(actor.centerKey)!;
    statements.push(
      db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,role_label,created_at,updated_at)
        VALUES(?,?,'active',?,'STAGING_PAP1020_E2E',?,?)`).bind(staffId, actor.name, actor.email, at, at),
      db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at)
        VALUES(?,?,'active',?,?)`).bind(userId, staffId, at, at),
      prepareNewStaffPasswordCredential(db, userId, material, at),
      db.prepare(`INSERT INTO access_role_assignments
        (id,user_id,role_id,scope_type,scope_id,effective_from,effective_until,status,created_at,created_by_user_id,removed_at,removed_by_user_id)
        VALUES (?,?,?,'CENTER',?,?,?,'active',?,?,NULL,NULL)`)
        .bind(assignmentId, userId, roleId, centerId, at, expiresAt, at, principal.userId),
      audit.prepareAppend(createAuditEvent(context, "ACCESS_USER_CREATED", "access_user", userId,
        { purpose: "PAP1020_STAGING_E2E", centerKey: actor.centerKey, expiresAt },
        { type: "user", id: principal.userId }, at)),
      audit.prepareAppend(createAuditEvent(context, "ACCESS_ROLE_ASSIGNED", "access_role_assignment", assignmentId,
        { purpose: "PAP1020_STAGING_E2E", userId, roleId, scopeType: "CENTER", scopeId: centerId, expiresAt },
        { type: "user", id: principal.userId }, at)),
    );
    result.push({ email: actor.email, centerKey: actor.centerKey, userId, expiresAt });
  }
  // Entire operation must be all-or-nothing; no registration or password materials
  // are reused, no credentials, secrets or test password are returned or audited.
  await new D1AtomicWriter(db).commit(statements);
  return { status: "CREATED", actors: result };
}
