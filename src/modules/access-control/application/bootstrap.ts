import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { PERMISSION_REGISTRY } from "../domain/permission-registry";
import { prepareNewStaffPasswordCredential, prepareStaffPasswordMaterial } from "./staff-password-service";

export interface FounderBootstrapResult {
  founderUserId: CanonicalId<"access_user">;
  founderRoleId: CanonicalId<"access_role">;
  normalizedEmail: string;
  created: boolean;
}

interface BootstrapRow {
  founder_user_id: string;
  founder_role_id: string;
  normalized_email: string;
}

export async function ensureFounderBootstrap(
  db: D1Database,
  context: RequestContext,
  configuredEmail: string | undefined,
): Promise<FounderBootstrapResult> {
  const existing = await readBootstrap(db);
  if (existing) return mapBootstrap(existing, false);

  const normalizedEmail = normalizeBootstrapEmail(configuredEmail);
  const at = new Date().toISOString();
  const founderUserId = createCanonicalId<"access_user">();
  const founderRoleId = createCanonicalId<"access_role">();
  const assignmentId = createCanonicalId<"access_role_assignment">();
  const permissionRows = PERMISSION_REGISTRY.map((definition) => ({
    id: createCanonicalId<"access_permission">(),
    definition,
  }));

  const statements: D1PreparedStatement[] = [
    db.prepare(`
      INSERT INTO access_users (id, staff_member_id, status, created_at, updated_at)
      VALUES (?, NULL, 'active', ?, ?)
    `).bind(founderUserId, at, at),
    db.prepare(`
      INSERT INTO access_roles (
        id, role_key, display_name, role_type, status, description, created_at, updated_at, archived_at
      ) VALUES (?, 'founder', 'Founder', 'system', 'active', 'Protected full-access PINO Founder role', ?, ?, NULL)
    `).bind(founderRoleId, at, at),
    ...permissionRows.map(({ id, definition }) => db.prepare(`
      INSERT INTO access_permissions (
        id, permission_key, domain, display_label, description, access_kind,
        surface_applicability, allowed_scopes_json, contextual_policy, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      id,
      definition.key,
      definition.domain,
      definition.displayLabel,
      definition.description,
      definition.accessKind,
      definition.surfaceApplicability,
      JSON.stringify(definition.allowedScopes),
      definition.contextualPolicy,
      at,
      at,
    )),
    db.prepare(`
      INSERT INTO access_role_assignments (
        id, user_id, role_id, scope_type, scope_id, effective_from, effective_until,
        status, created_at, created_by_user_id, removed_at, removed_by_user_id
      ) VALUES (?, ?, ?, 'GLOBAL', NULL, ?, NULL, 'active', ?, ?, NULL, NULL)
    `).bind(assignmentId, founderUserId, founderRoleId, at, at, founderUserId),
    db.prepare(`
      INSERT INTO access_bootstrap_state (
        bootstrap_key, completed_at, founder_user_id, founder_role_id, normalized_email
      ) VALUES ('founder-v1', ?, ?, ?, ?)
    `).bind(at, founderUserId, founderRoleId, normalizedEmail),
  ];

  const audit = new AuditRepository(db);
  statements.push(
    audit.prepareAppend(createAuditEvent(
      context,
      "ACCESS_PERMISSION_REGISTRY_CHANGED",
      "access_permission_registry",
      null,
      { registeredKeys: PERMISSION_REGISTRY.map((definition) => definition.key), source: "founder-bootstrap-v1" },
      { type: "system", id: null },
      at,
    )),
    audit.prepareAppend(createAuditEvent(
      context,
      "ACCESS_ROLE_CREATED",
      "access_role",
      founderRoleId,
      { roleKey: "founder", roleType: "system", bootstrap: true },
      { type: "system", id: null },
      at,
    )),
    audit.prepareAppend(createAuditEvent(
      context,
      "ACCESS_ROLE_ASSIGNED",
      "access_role_assignment",
      assignmentId,
      { userId: founderUserId, roleId: founderRoleId, scopeType: "GLOBAL", bootstrap: true },
      { type: "system", id: null },
      at,
    )),
  );

  try {
    await new D1AtomicWriter(db).commit(statements);
    return { founderUserId, founderRoleId, normalizedEmail, created: true };
  } catch (error) {
    const raced = await readBootstrap(db);
    if (raced) return mapBootstrap(raced, false);
    throw new DomainError({
      code: ErrorCode.Conflict,
      message: "Founder bootstrap could not be completed safely",
      category: "conflict",
      httpStatus: 409,
      cause: error,
    });
  }
}

export async function ensureFounderLocalPasswordBootstrap(
  db: D1Database,
  context: RequestContext,
  configuredEmail: string | undefined,
  bootstrapPassword: string | undefined,
  passwordPepper: string | undefined,
): Promise<FounderBootstrapResult> {
  const bootstrap = await ensureFounderBootstrap(db, context, configuredEmail);
  const existing = await db.prepare(`SELECT 1 present FROM access_staff_password_credentials WHERE user_id=?`)
    .bind(bootstrap.founderUserId).first<{ present: number }>();
  if (existing) return bootstrap;
  if (!bootstrapPassword || !passwordPepper) {
    throw new DomainError({ code: ErrorCode.AccessStaffPasswordConfigurationUnavailable, message: "Founder local password bootstrap is unavailable", category: "infrastructure", httpStatus: 503 });
  }
  const material = await prepareStaffPasswordMaterial(bootstrap.normalizedEmail, bootstrapPassword, passwordPepper);
  const at = new Date().toISOString();
  try {
    await new D1AtomicWriter(db).commit([
      prepareNewStaffPasswordCredential(db, bootstrap.founderUserId, material, at),
      new AuditRepository(db).prepareAppend(createAuditEvent(context, "ACCESS_STAFF_PASSWORD_PROVISIONED", "access_user", bootstrap.founderUserId,
        { bootstrap: true, authenticationMethod: "LOCAL_PASSWORD" }, { type: "system", id: null }, at)),
    ]);
  } catch (cause) {
    const raced = await db.prepare(`SELECT 1 present FROM access_staff_password_credentials WHERE user_id=?`).bind(bootstrap.founderUserId).first<{ present: number }>();
    if (!raced) throw cause;
  }
  return bootstrap;
}
async function readBootstrap(db: D1Database): Promise<BootstrapRow | null> {
  return db.prepare(`
    SELECT founder_user_id, founder_role_id, normalized_email
    FROM access_bootstrap_state WHERE bootstrap_key = 'founder-v1'
  `).first<BootstrapRow>();
}

function mapBootstrap(row: BootstrapRow, created: boolean): FounderBootstrapResult {
  return {
    founderUserId: parseCanonicalId<"access_user">(row.founder_user_id),
    founderRoleId: parseCanonicalId<"access_role">(row.founder_role_id),
    normalizedEmail: row.normalized_email,
    created,
  };
}

function normalizeBootstrapEmail(value: string | undefined): string {
  const normalized = value?.trim().toLowerCase() ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 320) {
    throw new DomainError({
      code: ErrorCode.InvalidInput,
      message: "PINO_BOOTSTRAP_FOUNDER_EMAIL must be a valid email on a clean install",
      category: "validation",
      httpStatus: 500,
    });
  }
  return normalized;
}
