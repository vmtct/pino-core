import { parseCanonicalId, type CanonicalId } from "../../../../platform/ids/canonical-id";
import { PERMISSION_REGISTRY, getPermissionDefinition, isPermissionApplicableToSurface } from "../../domain/permission-registry";
import type { AccessPrincipal, EffectiveGrant } from "../../domain/types";
import { readFounderManagerCenterGrants } from "./founder-manager-binding-reader";


interface IdentityRow {
  identity_id: string;
  user_id: string;
  staff_member_id: string | null;
  user_status: string;
  provider_subject: string | null;
  normalized_email: string;
}

interface GrantRow {
  role_id: string;
  role_key: string;
  role_type: "system" | "custom";
  scope_type: "GLOBAL" | "CENTER" | "PATH" | "RUNNING_CLASS";
  scope_id: string | null;
  permission_key: string | null;
}

export interface AccessRoleRecord {
  id: string;
  roleKey: string;
  displayName: string;
  roleType: "system" | "custom";
  status: "active" | "archived";
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export class AccessRepository {
  constructor(private readonly db: D1Database) {}

  async findIdentityBySubject(subject: string): Promise<IdentityRow | null> {
    return this.db.prepare(`
      SELECT i.id identity_id, i.user_id, u.staff_member_id, u.status user_status,
             i.provider_subject, i.normalized_email
      FROM access_user_external_identities i
      JOIN access_users u ON u.id = i.user_id
      WHERE i.provider = 'cloudflare_access' AND i.provider_subject = ?
    `).bind(subject).first<IdentityRow>();
  }

  async findIdentityByEmail(email: string): Promise<IdentityRow | null> {
    return this.db.prepare(`
      SELECT i.id identity_id, i.user_id, u.staff_member_id, u.status user_status,
             i.provider_subject, i.normalized_email
      FROM access_user_external_identities i
      JOIN access_users u ON u.id = i.user_id
      WHERE i.provider = 'cloudflare_access' AND i.normalized_email = ?
    `).bind(email).first<IdentityRow>();
  }

  async bindProviderSubject(identityId: CanonicalId, subject: string, boundAt: string): Promise<boolean> {
    const result = await this.db.prepare(`
      UPDATE access_user_external_identities
      SET provider_subject = ?, bound_at = ?
      WHERE id = ? AND provider_subject IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM access_user_external_identities
          WHERE provider = 'cloudflare_access' AND provider_subject = ? AND id <> ?
        )
    `).bind(subject, boundAt, identityId, subject, identityId).run();
    return Number(result.meta.changes ?? 0) === 1;
  }

  toPrincipal(row: IdentityRow, externalSubject: string): AccessPrincipal | null {
    if (row.user_status !== "active") return null;
    return {
      userId: parseCanonicalId<"access_user">(row.user_id),
      staffMemberId: row.staff_member_id ? parseCanonicalId<"staff_member">(row.staff_member_id) : null,
      externalProvider: "cloudflare_access",
      externalSubject,
      email: row.normalized_email,
    };
  }

  async getUserState(userId: CanonicalId<"access_user">): Promise<{ staffMemberId: string | null; status: string } | null> {
    return this.db.prepare(`SELECT staff_member_id staffMemberId,status FROM access_users WHERE id=?`)
      .bind(userId).first<{ staffMemberId: string | null; status: string }>();
  }
  async listEffectiveGrants(userId: CanonicalId<"access_user">, at: string): Promise<EffectiveGrant[]> {
    const rows = await this.db.prepare(`
      SELECT a.role_id, r.role_key, r.role_type, a.scope_type, a.scope_id,
             p.permission_key
      FROM access_role_assignments a
      JOIN access_roles r ON r.id = a.role_id
      LEFT JOIN access_role_permissions rp ON rp.role_id = r.id
      LEFT JOIN access_permissions p ON p.id = rp.permission_id
      WHERE a.user_id = ?
        AND a.status = 'active'
        AND r.status = 'active'
        AND a.effective_from <= ?
        AND (a.effective_until IS NULL OR a.effective_until > ?)
      ORDER BY r.role_key, a.id, p.permission_key
    `).bind(userId, at, at).all<GrantRow>();

    const grants: EffectiveGrant[] = [];
    const founderScopes = new Map<string, GrantRow>();
    for (const row of rows.results) {
      if (row.role_type === "system" && row.role_key === "founder") {
        founderScopes.set(`${row.role_id}:${row.scope_type}:${row.scope_id ?? ""}`, row);
        continue;
      }
      if (!row.permission_key) continue;
      const definition = getPermissionDefinition(row.permission_key);
      if (!definition) continue;
      grants.push(mapGrant(row, definition.key, definition.surfaceApplicability, definition.contextualPolicy));
    }

    for (const row of founderScopes.values()) {
      for (const definition of PERMISSION_REGISTRY) {
        grants.push(mapGrant(row, definition.key, definition.surfaceApplicability, definition.contextualPolicy));
      }
    }
    // Empty policy tables leave all existing authorization unchanged.
    if (founderScopes.size > 0) grants.push(...await readFounderManagerCenterGrants(this.db,userId,at));
    return grants;
  }

  async listUsers(): Promise<unknown[]> {
    const [rows, rolePermissions] = await Promise.all([
      this.db.prepare(`
        SELECT u.id, u.staff_member_id staffMemberId, u.status, u.created_at createdAt,
               u.updated_at updatedAt,
               COALESCE(
                 p.login_identifier,
                 (SELECT MIN(e.normalized_email) FROM access_user_external_identities e WHERE e.user_id=u.id)
               ) email,
               COALESCE((
                 SELECT json_group_array(json_object(
                   'assignmentId', a.id,
                   'roleId', r.id,
                   'roleKey', r.role_key,
                   'roleName', r.display_name,
                   'roleType', r.role_type,
                   'roleStatus', r.status,
                   'scopeType', a.scope_type,
                   'scopeId', a.scope_id,
                   'effectiveFrom', a.effective_from,
                   'effectiveUntil', a.effective_until
                 ))
                 FROM access_role_assignments a
                 JOIN access_roles r ON r.id = a.role_id
                 WHERE a.user_id = u.id AND a.status = 'active'
               ), '[]') assignmentsJson
        FROM access_users u
        LEFT JOIN access_staff_password_credentials p ON p.user_id = u.id
        ORDER BY p.login_identifier, u.id
      `).all<Record<string, unknown> & { assignmentsJson: string }>(),
      this.db.prepare(`
        SELECT rp.role_id roleId, p.permission_key permissionKey
        FROM access_role_permissions rp
        JOIN access_permissions p ON p.id = rp.permission_id
      `).all<{ roleId: string; permissionKey: string }>(),
    ]);
    const tosRoleIds = new Set(rolePermissions.results
      .filter((row) => {
        const definition = getPermissionDefinition(row.permissionKey);
        return definition ? isPermissionApplicableToSurface(definition, "TOS") : false;
      })
      .map((row) => row.roleId));
    return rows.results.map((row) => {
      const { assignmentsJson, ...user } = row;
      const raw = parseJsonUnknown(assignmentsJson);
      const rawAssignments: unknown[] = Array.isArray(raw) ? raw as unknown[] : [];
      const assignments: unknown[] = rawAssignments.map((assignment): unknown => {
        if (!assignment || typeof assignment !== "object" || Array.isArray(assignment)) return assignment;
        const record = assignment as Record<string, unknown>;
        const founder = record.roleType === "system" && record.roleKey === "founder";
        const roleId = typeof record.roleId === "string" ? record.roleId : null;
        return { ...record, tosApplicable: founder || (roleId !== null && tosRoleIds.has(roleId)) };
      });
      return { ...user, assignments };
    });
  }

  async listRoles(): Promise<unknown[]> {
    const rows = await this.db.prepare(`
      SELECT r.id, r.role_key roleKey, r.display_name displayName, r.role_type roleType,
             r.status, r.description, r.created_at createdAt, r.updated_at updatedAt,
             (SELECT COUNT(*) FROM access_role_permissions rp WHERE rp.role_id = r.id) permissionCount,
             (SELECT COUNT(*) FROM access_role_assignments ra WHERE ra.role_id = r.id AND ra.status = 'active') assignmentCount
      FROM access_roles r
      ORDER BY CASE r.role_type WHEN 'system' THEN 0 ELSE 1 END, r.display_name, r.id
    `).all();
    return rows.results;
  }

  async listRolePermissions(roleId: CanonicalId<"access_role">): Promise<string[]> {
    const rows = await this.db.prepare(`
      SELECT p.permission_key
      FROM access_role_permissions rp
      JOIN access_permissions p ON p.id = rp.permission_id
      WHERE rp.role_id = ?
      ORDER BY p.permission_key
    `).bind(roleId).all<{ permission_key: string }>();
    return rows.results.map((row) => row.permission_key).filter((key) => getPermissionDefinition(key) !== null);
  }

  async getRole(roleId: CanonicalId<"access_role">): Promise<AccessRoleRecord | null> {
    return this.db.prepare(`
      SELECT id, role_key roleKey, display_name displayName, role_type roleType, status,
             description, created_at createdAt, updated_at updatedAt
      FROM access_roles WHERE id = ?
    `).bind(roleId).first<AccessRoleRecord>();
  }

  async getRoleDetail(roleId: CanonicalId<"access_role">): Promise<(AccessRoleRecord & { permissionCount: number; assignmentCount: number; permissionKeys: string[] }) | null> {
    const role = await this.db.prepare(`
      SELECT r.id, r.role_key roleKey, r.display_name displayName, r.role_type roleType,
             r.status, r.description, r.created_at createdAt, r.updated_at updatedAt,
             (SELECT COUNT(*) FROM access_role_permissions rp WHERE rp.role_id = r.id) permissionCount,
             (SELECT COUNT(*) FROM access_role_assignments ra WHERE ra.role_id = r.id AND ra.status = 'active') assignmentCount
      FROM access_roles r WHERE r.id = ?
    `).bind(roleId).first<AccessRoleRecord & { permissionCount: number; assignmentCount: number }>();
    if (!role) return null;
    const permissionKeys = role.roleType === "system" && role.roleKey === "founder"
      ? PERMISSION_REGISTRY.map((definition) => definition.key)
      : await this.listRolePermissions(roleId);
    return { ...role, permissionKeys };
  }

  async listAccessAudit(limit: number): Promise<unknown[]> {
    const page = await this.listAccessAuditPage({ limit, offset: 0 });
    return page.events;
  }

  async listAccessAuditPage(input: { limit: number; offset: number; query?: string; outcome?: string }): Promise<{ events: unknown[]; total: number }> {
    const where = ["action LIKE 'ACCESS_%'"];
    const bindings: unknown[] = [];
    if (input.query) {
      where.push(`(
        instr(lower(action), lower(?)) > 0
        OR instr(lower(request_id), lower(?)) > 0
        OR instr(lower(coalesce(actor_id, '')), lower(?)) > 0
        OR instr(lower(subject_type), lower(?)) > 0
        OR instr(lower(coalesce(subject_id, '')), lower(?)) > 0
      )`);
      bindings.push(input.query, input.query, input.query, input.query, input.query);
    }
    if (input.outcome) {
      where.push("outcome = ?");
      bindings.push(input.outcome);
    }
    const predicate = where.join(" AND ");
    const count = await this.db.prepare(`SELECT COUNT(*) count FROM audit_events WHERE ${predicate}`)
      .bind(...bindings)
      .first<{ count: number }>();
    const rows = await this.db.prepare(`
      SELECT id, occurred_at occurredAt, request_id requestId, actor_type actorType,
             actor_id actorId, action, subject_type subjectType, subject_id subjectId,
             outcome, payload_json payloadJson
      FROM audit_events
      WHERE ${predicate}
      ORDER BY occurred_at DESC, id DESC
      LIMIT ? OFFSET ?
    `).bind(...bindings, input.limit, input.offset).all<Record<string, unknown> & { payloadJson: string }>();
    const events = rows.results.map((row) => {
      const { payloadJson, ...event } = row;
      return { ...event, payload: parseJsonUnknown(payloadJson) };
    });
    return { events, total: Number(count?.count ?? 0) };
  }

  async countOtherActiveFounderUsers(userId: CanonicalId<"access_user">): Promise<number> {
    const row = await this.db.prepare(`
      SELECT COUNT(DISTINCT a.user_id) count
      FROM access_role_assignments a
      JOIN access_roles r ON r.id = a.role_id
      JOIN access_users u ON u.id = a.user_id
      WHERE r.role_key = 'founder' AND a.status = 'active' AND u.status = 'active' AND a.user_id <> ?
    `).bind(userId).first<{ count: number }>();
    return Number(row?.count ?? 0);
  }
}

function mapGrant(
  row: GrantRow,
  permissionKey: string,
  surfaceApplicability: "TOS" | "BO" | "BOTH",
  contextualPolicy: string | null,
): EffectiveGrant {
  return {
    roleId: parseCanonicalId<"access_role">(row.role_id),
    roleKey: row.role_key,
    roleType: row.role_type,
    scopeType: row.scope_type,
    scopeId: row.scope_id ? parseCanonicalId(row.scope_id) : null,
    permissionKey,
    surfaceApplicability,
    contextualPolicy,
  };
}

function parseJsonUnknown(value: string): unknown {
  return JSON.parse(value);
}
