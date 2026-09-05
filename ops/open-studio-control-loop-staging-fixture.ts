import { getPlatformProxy } from "wrangler";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import type { BoAccessRequest, BoAccessResponse } from "../src/transport/bo/bo-transport";

interface ProbeEnv {
  DB: D1Database;
  BO_ACCESS: { executeWithStaffPassword(request: BoAccessRequest, token: string): Promise<BoAccessResponse> };
  STAFF_PASSWORD: { login(input: { email: string; password: string }): Promise<{ token: string }> };
}
interface BootstrapRow { founder_user_id: string; normalized_email: string }
interface RoleRow { id: string; status: string }
interface UserRow { user_id: string; staff_member_id: string | null; status: string }
interface PermissionRow { permission_key: string }
interface AssignmentRow { id: string; scope_type: string; scope_id: string | null }

export const OPEN_STUDIO_BO_PROBE_EMAIL=(process.env.PINO_STAGING_STAFF_EMAIL??"").trim().toLowerCase();
const OPEN_STUDIO_BO_PROBE_PASSWORD=process.env.PINO_STAGING_STAFF_PASSWORD??"";
const ROLE_KEY = "open-studio-control-loop-staging-probe";
const PERMISSIONS = [
  "team.bo.access",
  "bo.operations.view",
  "open_studio.manage",
  "learning.policy.manage",
  "student.profile.view",
  "membership.subscription.view",
  "session.participation.manage",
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
  const bo = platform.env.BO_ACCESS;
  const passwords = platform.env.STAFF_PASSWORD;
  assert(db && bo && passwords && typeof bo.executeWithStaffPassword === "function" && typeof passwords.login === "function", "STAGING_BINDING_UNAVAILABLE");
  assert(OPEN_STUDIO_BO_PROBE_EMAIL && OPEN_STUDIO_BO_PROBE_PASSWORD, "STAGING_STAFF_PASSWORD_REQUIRED");
  await ensurePermissionRegistry(db, context);
  const bootstrap = await db.prepare(`
    SELECT founder_user_id, normalized_email
    FROM access_bootstrap_state
    WHERE bootstrap_key='founder-v1'
  `).first<BootstrapRow>();
  assert(bootstrap, "STAGING_FOUNDER_BOOTSTRAP_MISSING");
  const founder: AccessPrincipal = {
    userId: parseCanonicalId<"access_user">(bootstrap.founder_user_id),
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: "open-studio-control-loop-staging-fixture-operator",
    email: bootstrap.normalized_email,
  };
  const access = new AccessService(db);
  const roleId = await ensureRole(db, access, founder);
  const userId = await ensureUser(db, access);
  const session = await passwords.login({ email: OPEN_STUDIO_BO_PROBE_EMAIL, password: OPEN_STUDIO_BO_PROBE_PASSWORD });
  const assignmentId = await ensureAssignment(db, access, founder, userId, roleId);

  await expectOk(bo, session.token, { method: "GET", path: "context" }, "BO_CONTEXT");
  await expectOk(bo, session.token, { method: "GET", path: "centers" }, "BO_CENTERS");
  await expectOk(bo, session.token, { method: "GET", path: "learners", body: { limit: 1 } }, "BO_LEARNERS");
  await expectOk(bo, session.token, { method: "GET", path: "open-studio/operations" }, "OPEN_STUDIO_OPERATIONS");
  await expectOk(bo, session.token, { method: "GET", path: "open-studio/listing-catalog", body: { effectiveAt: new Date().toISOString() } }, "OPEN_STUDIO_LISTING_CATALOG");
  await expectOk(bo, session.token, { method: "GET", path: "open-studio/learners", body: { limit: 1 } }, "OPEN_STUDIO_LEARNERS");
  await expectOk(bo, session.token, {
    method: "GET",
    path: "policies/open_studio/monthly_path_pass.v1/stream",
    body: { targetType: "GLOBAL", targetId: null },
  }, "OPEN_STUDIO_POLICY_STREAM");

  console.log(JSON.stringify({
    status: "PASS",
    email: OPEN_STUDIO_BO_PROBE_EMAIL,
    authentication: "local_password",
    roleId,
    assignmentId,
    permissions: [...PERMISSIONS],
    probes: ["context", "centers", "learners", "open-studio/operations", "open-studio policy stream"],
  }));
} finally {
  await platform.dispose();
}

async function ensureRole(db: D1Database, access: AccessService, founder: AccessPrincipal): Promise<CanonicalId<"access_role">> {
  const existing = await db.prepare(`SELECT id,status FROM access_roles WHERE role_key=?`).bind(ROLE_KEY).first<RoleRow>();
  if (!existing) return access.createRole(context, founder, {
    roleKey: ROLE_KEY,
    displayName: "Open Studio Control Loop Staging Probe",
    description: "Synthetic staging-only BO authority for Open Studio Control Loop verification",
    permissionKeys: [...PERMISSIONS],
  });
  assert(existing.status === "active", "OPEN_STUDIO_BO_ROLE_INACTIVE");
  const rows = await db.prepare(`
    SELECT p.permission_key FROM access_role_permissions rp
    JOIN access_permissions p ON p.id=rp.permission_id
    WHERE rp.role_id=? ORDER BY p.permission_key
  `).bind(existing.id).all<PermissionRow>();
  assert(JSON.stringify(rows.results.map((row) => row.permission_key).sort()) === JSON.stringify([...PERMISSIONS].sort()), "OPEN_STUDIO_BO_ROLE_PERMISSION_DRIFT");
  return parseCanonicalId<"access_role">(existing.id);
}

async function ensureUser(db: D1Database, access: AccessService): Promise<CanonicalId<"access_user">> {
  const row = await db.prepare(`SELECT u.id user_id,u.staff_member_id,u.status FROM access_staff_password_credentials p JOIN access_users u ON u.id=p.user_id WHERE p.login_identifier=?`).bind(OPEN_STUDIO_BO_PROBE_EMAIL).first<UserRow>();
  assert(row && row.status === "active", "OPEN_STUDIO_BO_PASSWORD_USER_UNAVAILABLE");
  const userId=parseCanonicalId<"access_user">(row.user_id);
  await access.validatePrincipal({ userId, staffMemberId: row.staff_member_id ? parseCanonicalId<"staff_member">(row.staff_member_id) : null, externalProvider: "local_password", externalSubject: `local-password:${userId}`, email: OPEN_STUDIO_BO_PROBE_EMAIL });
  return userId;
}

async function ensureAssignment(
  db: D1Database,
  access: AccessService,
  founder: AccessPrincipal,
  userId: CanonicalId<"access_user">,
  roleId: CanonicalId<"access_role">,
): Promise<CanonicalId<"access_role_assignment">> {
  const rows = await db.prepare(`
    SELECT id,scope_type,scope_id FROM access_role_assignments
    WHERE user_id=? AND role_id=? AND status='active'
    ORDER BY created_at,id
  `).bind(userId, roleId).all<AssignmentRow>();
  assert(rows.results.length <= 1, "OPEN_STUDIO_BO_ASSIGNMENT_DUPLICATE");
  const existing = rows.results[0];
  if (existing) {
    assert(existing.scope_type === "GLOBAL" && existing.scope_id === null, "OPEN_STUDIO_BO_ASSIGNMENT_SCOPE_DRIFT");
    return parseCanonicalId<"access_role_assignment">(existing.id);
  }
  return access.assignRole(context, founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
}
async function expectOk(
  bo: ProbeEnv["BO_ACCESS"],
  token: string,
  request: BoAccessRequest,
  label: string,
): Promise<void> {
  const response = await bo.executeWithStaffPassword(request, token);
  assert(response.status === 200, `${label}_FAILED_${response.status}`);
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
