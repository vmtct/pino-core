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

const TARGET_EMAIL=(process.env.PINO_STAGING_STAFF_EMAIL??"").trim().toLowerCase();
assert(TARGET_EMAIL,"STAGING_STAFF_EMAIL_REQUIRED");
const CENTER_ID = "019d1000-0001-7000-8000-000000000001";
const ROLE_KEY = "pinoria-companion-readiness-staging";
const ROLE_PERMISSIONS = [
  "pinoria.activity.view",
  "pinoria.companion.feed",
  "pinoria.competency.award",
  "pinoria.reward.grant",
  "session.attendance.submit",
  "session.evidence.submit",
  "session.participation.manage",
  "session.roster.view",
  "student.arrival.manage",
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
  assertExactPermissions(permissionRows.results, "STAGING_READINESS_PERMISSION_MISSING");

  const bootstrap = await db.prepare(`
    SELECT founder_user_id, normalized_email FROM access_bootstrap_state
    WHERE bootstrap_key='founder-v1'
  `).first<BootstrapRow>();
  assert(bootstrap, "STAGING_FOUNDER_BOOTSTRAP_MISSING");
  const founder: AccessPrincipal = {
    userId: parseCanonicalId<"access_user">(bootstrap.founder_user_id),
    staffMemberId: null,    externalProvider: "local_password",
    externalSubject: "pinoria-readiness-staging-access-reconciler",
    email: bootstrap.normalized_email,
  };
  const access = new AccessService(db);
  const target = await db.prepare(`
    SELECT u.id user_id,u.status user_status,u.staff_member_id,w.status staff_status
    FROM access_users u
    JOIN access_staff_password_credentials p ON p.user_id=u.id
    LEFT JOIN workforce_staff_members w ON w.id=u.staff_member_id
    WHERE p.login_identifier=?
  `).bind(TARGET_EMAIL).first<TargetRow>();
  assert(target, "STAGING_TOS_OPERATOR_MISSING");
  assert(target.user_status === "active", "STAGING_TOS_OPERATOR_INACTIVE");
  assert(target.staff_member_id && target.staff_status === "active", "STAGING_TOS_OPERATOR_STAFF_INACTIVE");

  let roleId: CanonicalId<"access_role">;
  const existingRole = await db.prepare(`SELECT id,status FROM access_roles WHERE role_key=?`)
    .bind(ROLE_KEY).first<RoleRow>();
  if (!existingRole) {
    roleId = await access.createRole(context, founder, {
      roleKey: ROLE_KEY,
      displayName: "Pinoria Companion Readiness Staging",
      description: "Staging-only learning evidence and Companion readiness permissions for the synthetic TOS operator",
      permissionKeys: [...ROLE_PERMISSIONS],
    });
  } else {    assert(existingRole.status === "active", "STAGING_READINESS_ROLE_INACTIVE");
    roleId = parseCanonicalId<"access_role">(existingRole.id);
    const permissions = await db.prepare(`
      SELECT p.permission_key FROM access_role_permissions rp
      JOIN access_permissions p ON p.id=rp.permission_id
      WHERE rp.role_id=? ORDER BY p.permission_key
    `).bind(roleId).all<PermissionRow>();
    assertExactPermissions(permissions.results, "STAGING_READINESS_ROLE_PERMISSION_DRIFT");
  }

  const userId = parseCanonicalId<"access_user">(target.user_id);
  const assignments = await db.prepare(`
    SELECT id,scope_type,scope_id FROM access_role_assignments
    WHERE user_id=? AND role_id=? AND status='active'
    ORDER BY created_at,id
  `).bind(userId, roleId).all<AssignmentRow>();
  assert(assignments.results.length <= 1, "STAGING_READINESS_ASSIGNMENT_DUPLICATE");
  let assignmentId: CanonicalId<"access_role_assignment">;
  const existingAssignment = assignments.results[0];
  if (existingAssignment) {
    assert(existingAssignment.scope_type === "CENTER" && existingAssignment.scope_id === CENTER_ID,
      "STAGING_READINESS_ASSIGNMENT_SCOPE_DRIFT");
    assignmentId = parseCanonicalId<"access_role_assignment">(existingAssignment.id);
  } else {
    assignmentId = await access.assignRole(context, founder, {
      userId, roleId, scopeType: "CENTER", scopeId: parseCanonicalId<"center">(CENTER_ID),
    });
  }
  console.log(JSON.stringify({
    status: "PASS",
    targetEmail: TARGET_EMAIL,
    centerId: CENTER_ID,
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
