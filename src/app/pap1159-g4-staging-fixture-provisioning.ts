import type { RequestContext } from "./request-context";
import { AccessService } from "../modules/access-control/application/access-service";
import { prepareNewStaffPasswordCredential, prepareStaffPasswordMaterial } from "../modules/access-control/application/staff-password-service";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { createAuditEvent } from "../platform/audit/audit-factory";
import { AuditRepository } from "../platform/audit/audit-repository";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { createCanonicalId } from "../platform/ids/canonical-id";
import { D1AtomicWriter } from "../platform/persistence/atomic-writer";

// PAP-1159 — fixed, Staging-only, read-only, seven-day CI identities.
// NEVER assign protected system Founder, accept arbitrary roles or log passwords.
const FIXTURES = [
  {
    role: "founder",
    email: "pap1159-g4-founder@pino.invalid",
    name: "PAP1159 Staging Global Read",
    roleKey: "pap1159-g4-global-readonly",
    scope: "GLOBAL",
    permissions: ["team.bo.access", "bo.operations.view", "staff.record.view", "student.profile.view", "membership.subscription.view"],
  },
  {
    role: "manager",
    email: "pap1159-g4-manager@pino.invalid",
    name: "PAP1159 Staging Manager Read",
    roleKey: "pap1159-g4-manager-readonly",
    scope: "CENTER",
    permissions: ["team.bo.access"],
  },
] as const;

function deny(message: string): never {
  throw new DomainError({ code: ErrorCode.AccessSurfaceDenied, message, category: "forbidden", httpStatus: 403 });
}

export async function provisionPap1159G4StagingFixtures(
  env: Env,
  context: RequestContext,
  principal: AccessPrincipal,
  founderPassword: unknown,
  managerPassword: unknown,
): Promise<{ status: "CREATED"; actors: { role: "founder" | "manager"; email: string; userId: string; expiresAt: string; scopeType: "GLOBAL" | "CENTER" }[] }> {
  if (env.APP_ENV !== "staging") deny("PAP1159 fixtures unavailable outside Staging");
  if (!env.STAFF_PASSWORD_PEPPER) deny("Staging staff password configuration unavailable");
  for (const password of [founderPassword, managerPassword]) {
    if (typeof password !== "string" || password.length < 24 || password.length > 128) {
      deny("PAP1159 credentials must be between 24 and 128 characters");
    }
  }
  if (founderPassword === managerPassword) deny("PAP1159 fixture passwords must differ");

  const db = env.DB;
  const access = new AccessService(db);
  await access.authorizeSurface(principal, "BO", {});
  await access.authorize(principal, "staff.record.create", {});
  await access.authorize(principal, "access.user.manage", {});
  await access.authorize(principal, "access.role.assign", {});

  const at = new Date().toISOString();
  const founderRole = await db.prepare(
    "SELECT 1 present FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id WHERE a.user_id=? AND a.scope_type='GLOBAL' AND a.scope_id IS NULL AND a.status='active' AND r.status='active' AND r.role_key='founder' AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?) LIMIT 1",
  ).bind(principal.userId, at, at).first();
  if (!founderRole) deny("Only an active global Founder may provision PAP1159 Staging fixtures");

  const center = await db.prepare(
    "SELECT id FROM centers WHERE center_key='can-tho' AND status='active'",
  ).first<{ id: string }>();
  if (!center) deny("Required PAP1159 test Center unavailable");
  await access.authorize(principal, "access.role.assign", { centerId: center.id as never });

  for (const actor of FIXTURES) {
    if (await db.prepare("SELECT 1 present FROM access_roles WHERE role_key=?").bind(actor.roleKey).first()) {
      deny("PAP1159 fixture role exists: reconcile, do not overwrite");
    }
    if (await db.prepare("SELECT 1 present FROM access_staff_password_credentials WHERE login_identifier=? UNION SELECT 1 present FROM workforce_staff_members WHERE email=? LIMIT 1")
      .bind(actor.email, actor.email).first()) {
      deny("PAP1159 fixture actor exists: reconcile, do not overwrite");
    }
  }

  const ids = new Map<string, string>();
  for (const actor of FIXTURES) {
    for (const key of actor.permissions) {
      if (ids.has(actor.scope + ":" + key)) continue;
      const row = await db.prepare(
        "SELECT id,access_kind,allowed_scopes_json FROM access_permissions WHERE permission_key=?",
      ).bind(key).first<{ id: string; access_kind: string; allowed_scopes_json: string }>();
      const scopes: unknown = row ? JSON.parse(row.allowed_scopes_json) as unknown : null;
      if (!row || row.access_kind !== "read" || !Array.isArray(scopes) || !scopes.includes(actor.scope)) {
        deny("PAP1159 fixed read-only permission unavailable: " + key);
      }
      ids.set(actor.scope + ":" + key, row.id);
    }
  }

  const expiresAt = new Date(Date.parse(at) + 7 * 24 * 60 * 60 * 1000).toISOString();
  const statements: D1PreparedStatement[] = [];
  const audit = new AuditRepository(db);
  const actors: { role: "founder" | "manager"; email: string; userId: string; expiresAt: string; scopeType: "GLOBAL" | "CENTER" }[] = [];
  for (const fixture of FIXTURES) {
    const roleId = createCanonicalId<"access_role">();
    const staffId = createCanonicalId<"staff_member">();
    const userId = createCanonicalId<"access_user">();
    const assignmentId = createCanonicalId<"access_role_assignment">();
    const scopeId = fixture.scope === "GLOBAL" ? null : center.id;
    const password = fixture.role === "founder" ? founderPassword as string : managerPassword as string;
    const material = await prepareStaffPasswordMaterial(fixture.email, password, env.STAFF_PASSWORD_PEPPER);

    statements.push(db.prepare(
      "INSERT INTO access_roles(id,role_key,display_name,role_type,status,description,created_at,updated_at,archived_at) VALUES (?,?,?,'custom','active','PAP1159 Staging-only 7-day read CI actor',?,?,NULL)",
    ).bind(roleId, fixture.roleKey, fixture.name, at, at));
    for (const key of fixture.permissions) {
      statements.push(db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) VALUES(?,?,?)")
        .bind(roleId, ids.get(fixture.scope + ":" + key)!, at));
    }
    statements.push(
      db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,email,role_label,created_at,updated_at) VALUES (?,?,'active',?,'STAGING_PAP1159_G4',?,?)")
        .bind(staffId, fixture.name, fixture.email, at, at),
      db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES (?,?,'active',?,?)")
        .bind(userId, staffId, at, at),
      prepareNewStaffPasswordCredential(db, userId, material, at),
      db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,effective_until,status,created_at,created_by_user_id,removed_at,removed_by_user_id) VALUES (?,?,?,?,?,?,?,'active',?,?,NULL,NULL)")
        .bind(assignmentId, userId, roleId, fixture.scope, scopeId, at, expiresAt, at, principal.userId),
      audit.prepareAppend(createAuditEvent(context, "ACCESS_USER_CREATED", "access_user", userId,
        { purpose: "PAP1159_STAGING_G4", role: fixture.role, expiresAt }, { type: "user", id: principal.userId }, at)),
      audit.prepareAppend(createAuditEvent(context, "ACCESS_ROLE_ASSIGNED", "access_role_assignment", assignmentId,
        { purpose: "PAP1159_STAGING_G4", userId, roleId, scopeType: fixture.scope, scopeId, expiresAt },
        { type: "user", id: principal.userId }, at)),
    );
    actors.push({ role: fixture.role, email: fixture.email, userId, expiresAt, scopeType: fixture.scope });
  }
  await new D1AtomicWriter(db).commit(statements);
  return { status: "CREATED", actors };
}
