import { getPlatformProxy } from "wrangler";
import { createRequestContext } from "../src/app/request-context";
import { ensureRitualStagingOperator } from "./pinoria-companion-ritual-staging-operator";
import { AccessService } from "../src/modules/access-control/application/access-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import type { BoAccessRequest, BoAccessResponse } from "../src/transport/bo/bo-transport";

interface ProbeEnv {
  DB: D1Database;
  BO_ACCESS: { executeWithStaffPassword(request: BoAccessRequest, token: string): Promise<BoAccessResponse> };
  STAFF_PASSWORD: { login(input: { email: string; password: string }): Promise<{ token: string; userId: string; staffMemberId: string | null; email: string }> };
}
interface BootstrapRow { founder_user_id: string; normalized_email: string }
interface RoleRow { id: string; status: string }
interface PermissionRow { permission_key: string }
interface AssignmentRow { id: string; scope_type: string; scope_id: string | null }

const TARGET_EMAIL=(process.env.PINO_STAGING_STAFF_EMAIL??"").trim().toLowerCase();
const TARGET_PASSWORD=process.env.PINO_STAGING_STAFF_PASSWORD??"";
assert(TARGET_EMAIL,"STAGING_STAFF_EMAIL_REQUIRED");
const CENTER_ID = "019d1000-0001-7000-8000-000000000001";
const ROLE_KEY = "pinoria-companion-ritual-staging";
const ROLE_PERMISSION = "pinoria.companion.ritual";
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
  const permission = await db.prepare(`
    SELECT permission_key FROM access_permissions WHERE permission_key=?
  `).bind(ROLE_PERMISSION).first<PermissionRow>();
  assert(permission?.permission_key === ROLE_PERMISSION, "STAGING_RITUAL_PERMISSION_MISSING");
  const bootstrap = await db.prepare(`
    SELECT founder_user_id, normalized_email
    FROM access_bootstrap_state
    WHERE bootstrap_key = 'founder-v1'
  `).first<BootstrapRow>();
  assert(bootstrap, "STAGING_FOUNDER_BOOTSTRAP_MISSING");

  const founder: AccessPrincipal = {
    userId: parseCanonicalId<"access_user">(bootstrap.founder_user_id),
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: "pinoria-ritual-staging-access-reconciler",
    email: bootstrap.normalized_email,
  };
  // New materialization must use the Core-hosted approval path; never export the PII key.
  // Older runners without an explicitly supplied Founder source can only reconcile an existing operator.
  const existingOperator = await db.prepare(`SELECT u.id FROM access_users u
    JOIN access_staff_password_credentials p ON p.user_id=u.id WHERE p.login_identifier=?`).bind(TARGET_EMAIL).first<{ id: string }>();
  let approveRegistration: Parameters<typeof ensureRitualStagingOperator>[0]["approveRegistration"];
  if (!existingOperator) {
    const email = (process.env.PINO_STAGING_FOUNDER_EMAIL ?? "").trim().toLowerCase();
    const password = process.env.PINO_STAGING_FOUNDER_PASSWORD ?? "";
    assert(email === bootstrap.normalized_email && password.length >= 10, "STAGING_CANONICAL_FOUNDER_AUTH_SOURCE_REQUIRED");
    const { BO_ACCESS: bo, STAFF_PASSWORD: passwords } = platform.env;
    assert(bo && passwords, "STAGING_CANONICAL_APPROVAL_BINDING_REQUIRED");
    const login = await passwords.login({ email, password });
    assert(login.userId === founder.userId && login.email === email && login.staffMemberId === null && login.token, "STAGING_FOUNDER_AUTH_DRIFT");
    assert((await bo.executeWithStaffPassword({ method: "GET", path: "ho/admission" }, login.token)).status === 200, "STAGING_FOUNDER_ADMISSION_FAILED");
    approveRegistration = async (ctx, actor, requestId, input) => {
      assert(ctx.environment === "staging" && actor.userId === founder.userId && !input.centerReview && !input.existingStaffMemberId, "STAGING_CANONICAL_APPROVAL_SCOPE_DRIFT");
      const approved = await bo.executeWithStaffPassword({ method: "POST", path: `workforce/staff-registration-requests/${requestId}/approve`, idempotencyKey: input.idempotencyKey, body: { assignments: input.assignments, pinoriaIdentity: input.pinoriaIdentity } }, login.token);
      assert(approved.status === 201, "STAGING_CANONICAL_REGISTRATION_APPROVAL_FAILED");
      return approved.body;
    };
  }
  const access = new AccessService(db);

  let roleId: CanonicalId<"access_role">;
  const existingRole = await db.prepare(`
    SELECT id,status FROM access_roles WHERE role_key=?
  `).bind(ROLE_KEY).first<RoleRow>();
  if (!existingRole) {
    roleId = await access.createRole(context, founder, {
      roleKey: ROLE_KEY,
      displayName: "Pinoria Companion Ritual Staging",
      description: "Staging-only Companion Ritual permission for the password-backed TOS operator",
      permissionKeys: [ROLE_PERMISSION],
    });
  } else {
    assert(existingRole.status === "active", "STAGING_RITUAL_ROLE_INACTIVE");
    roleId = parseCanonicalId<"access_role">(existingRole.id);
    const permissions = await db.prepare(`
      SELECT p.permission_key FROM access_role_permissions rp
      JOIN access_permissions p ON p.id=rp.permission_id
      WHERE rp.role_id=? ORDER BY p.permission_key
    `).bind(roleId).all<PermissionRow>();
    assert(permissions.results.length === 1 && permissions.results[0]?.permission_key === ROLE_PERMISSION,
      "STAGING_RITUAL_ROLE_PERMISSION_DRIFT");
  }

  const { target, operatorTransition } = await ensureRitualStagingOperator({
    db, context, founder, roleId,
    centerId: parseCanonicalId<"center">(CENTER_ID),
    email: TARGET_EMAIL,
    password: TARGET_PASSWORD,
    teamStagingUrl: process.env.TEAM_STAGING_URL ?? "",
    ...(approveRegistration ? { approveRegistration } : {}),
  });

  const userId = parseCanonicalId<"access_user">(target.user_id);
  const assignments = await db.prepare(`
    SELECT id,scope_type,scope_id FROM access_role_assignments
    WHERE user_id=? AND role_id=? AND status='active'
    ORDER BY created_at,id
  `).bind(userId, roleId).all<AssignmentRow>();
  assert(assignments.results.length <= 1, "STAGING_RITUAL_ASSIGNMENT_DUPLICATE");
  let assignmentId: CanonicalId<"access_role_assignment">;
  const existingAssignment = assignments.results[0];
  if (existingAssignment) {
    assert(existingAssignment.scope_type === "CENTER" && existingAssignment.scope_id === CENTER_ID,
      "STAGING_RITUAL_ASSIGNMENT_SCOPE_DRIFT");
    assignmentId = parseCanonicalId<"access_role_assignment">(existingAssignment.id);
  } else {
    assignmentId = await access.assignRole(context, founder, {
      userId,
      roleId,
      scopeType: "CENTER",
      scopeId: parseCanonicalId<"center">(CENTER_ID),
    });
  }

  console.log(JSON.stringify({
    status: "PASS",
    operatorTransition,
    centerId: CENTER_ID,
    roleId,
    assignmentId,
    permissionKey: ROLE_PERMISSION,
  }));
} finally {
  await platform.dispose();
}

function assert(value: unknown, code: string): asserts value {
  if (!value) throw new Error(code);
}
