import { getPlatformProxy } from "wrangler";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

interface ProbeEnv { DB: D1Database }
interface BootstrapRow { founder_user_id: string; normalized_email: string }
interface TargetRow { user_id: string; user_status: string; staff_member_id: string | null; staff_status: string | null }
interface RoleRow { id: string; status: string }
interface PermissionRow { permission_key: string }
interface AssignmentRow { id: string; scope_type: string; scope_id: string | null }

const CORE_SHA = requiredSha(process.env.CORE_SHA);
const FIXTURE_KEY = `${CORE_SHA.slice(0, 12)}-${requiredRunKey(process.env.GITHUB_RUN_ID, process.env.GITHUB_RUN_ATTEMPT)}`;
const TARGET_EMAIL = `workforce-with-access-${FIXTURE_KEY}@pino.invalid`;
const ROLE_KEY = "workforce-tos-self-service-staging";
const ROLE_PERMISSIONS = [
  "staff.profile.view_self",
  "staff.profile.update_self",
  "staff.schedule.view_self",
  "staff.timekeeping.view_self",
  "staff.timekeeping.record_self",
  "workforce.availability.submit",
] as const;
const context = createRequestContext("staging");
const platform = await getPlatformProxy<ProbeEnv>({
  configPath: "ops/wrangler.workforce-onboarding-staging.jsonc",
  remoteBindings: true,
  persist: false,
  envFiles: [],
});

try {
  const db = platform.env.DB;
  assert(db, "STAGING_DB_BINDING_UNAVAILABLE");
  const permissionRows = await db.prepare(`
    SELECT permission_key FROM access_permissions
    WHERE permission_key IN (${ROLE_PERMISSIONS.map(() => "?").join(",")})
    ORDER BY permission_key
  `).bind(...ROLE_PERMISSIONS).all<PermissionRow>();
  assertExactPermissions(permissionRows.results, "WORKFORCE_TOS_PERMISSION_MISSING");

  const bootstrap = await db.prepare(`
    SELECT founder_user_id, normalized_email FROM access_bootstrap_state
    WHERE bootstrap_key='founder-v1'
  `).first<BootstrapRow>();
  assert(bootstrap, "STAGING_FOUNDER_BOOTSTRAP_MISSING");
  const founder: AccessPrincipal = {
    userId: parseCanonicalId<"access_user">(bootstrap.founder_user_id),
    staffMemberId: null,
    externalProvider: "cloudflare_access",
    externalSubject: "workforce-tos-staging-access-reconciler",
    email: bootstrap.normalized_email,
  };
  const access = new AccessService(db);
  const target = await db.prepare(`
    SELECT u.id user_id,u.status user_status,u.staff_member_id,w.status staff_status
    FROM access_users u
    JOIN access_user_external_identities i ON i.user_id=u.id
    LEFT JOIN workforce_staff_members w ON w.id=u.staff_member_id
    WHERE i.provider='cloudflare_access' AND i.normalized_email=?
  `).bind(TARGET_EMAIL).first<TargetRow>();
  assert(target, "WORKFORCE_TOS_OPERATOR_MISSING");
  assert(target.user_status === "active", "WORKFORCE_TOS_OPERATOR_INACTIVE");
  assert(target.staff_member_id && target.staff_status === "active", "WORKFORCE_TOS_OPERATOR_STAFF_INACTIVE");

  let roleId: CanonicalId<"access_role">;
  const existingRole = await db.prepare(`SELECT id,status FROM access_roles WHERE role_key=?`)
    .bind(ROLE_KEY).first<RoleRow>();
  if (!existingRole) {
    roleId = await access.createRole(context, founder, {
      roleKey: ROLE_KEY,
      displayName: "Workforce TOS Self-Service Staging",
      description: "Staging-only self-service Workforce permissions for the synthetic TOS operator",
      permissionKeys: [...ROLE_PERMISSIONS],
    });
  } else {
    assert(existingRole.status === "active", "WORKFORCE_TOS_ROLE_INACTIVE");
    roleId = parseCanonicalId<"access_role">(existingRole.id);
    const permissions = await db.prepare(`
      SELECT p.permission_key FROM access_role_permissions rp
      JOIN access_permissions p ON p.id=rp.permission_id
      WHERE rp.role_id=? ORDER BY p.permission_key
    `).bind(roleId).all<PermissionRow>();
    assertExactPermissions(permissions.results, "WORKFORCE_TOS_ROLE_PERMISSION_DRIFT");
  }

  const userId = parseCanonicalId<"access_user">(target.user_id);
  const assignments = await db.prepare(`
    SELECT id,scope_type,scope_id FROM access_role_assignments
    WHERE user_id=? AND role_id=? AND status='active'
    ORDER BY created_at,id
  `).bind(userId, roleId).all<AssignmentRow>();
  assert(assignments.results.length <= 1, "WORKFORCE_TOS_ASSIGNMENT_DUPLICATE");
  let assignmentId: CanonicalId<"access_role_assignment">;
  const existingAssignment = assignments.results[0];
  if (existingAssignment) {
    assert(existingAssignment.scope_type === "GLOBAL" && existingAssignment.scope_id === null,
      "WORKFORCE_TOS_ASSIGNMENT_SCOPE_DRIFT");
    assignmentId = parseCanonicalId<"access_role_assignment">(existingAssignment.id);
  } else {
    assignmentId = await access.assignRole(context, founder, {
      userId, roleId, scopeType: "GLOBAL", scopeId: null,
    });
  }

  console.log(JSON.stringify({
    status: "PASS",
    targetEmail: TARGET_EMAIL,
    staffMemberId: target.staff_member_id,
    roleId,
    assignmentId,
    permissionKeys: ROLE_PERMISSIONS,
  }));
} finally {
  await platform.dispose();
}

function assertExactPermissions(rows: PermissionRow[], code: string) {
  const actual = rows.map((row) => row.permission_key).sort();
  const expected = [...ROLE_PERMISSIONS].sort();
  assert(actual.length === expected.length && actual.every((value, index) => value === expected[index]), code);
}

function assert(value: unknown, code: string): asserts value {
  if (!value) throw new Error(code);
}

function requiredSha(value: string | undefined): string {
  const normalized = value?.trim().toLowerCase() ?? "";
  assert(/^[0-9a-f]{40}$/.test(normalized), "CORE_SHA_INVALID");
  return normalized;
}

function requiredRunKey(runId: string | undefined, runAttempt: string | undefined): string {
  const id = runId?.trim() ?? "";
  const attempt = runAttempt?.trim() ?? "";
  assert(/^\d{1,20}$/.test(id) && /^[1-9]\d{0,5}$/.test(attempt), "GITHUB_RUN_KEY_INVALID");
  return `${id}-${attempt}`;
}
