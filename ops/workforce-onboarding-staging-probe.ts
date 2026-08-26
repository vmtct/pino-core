import { getPlatformProxy } from "wrangler";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal, VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import type { BoAccessRequest, BoAccessResponse } from "../src/transport/bo/bo-transport";

interface ProbeEnv {
  DB: D1Database;
  BO_ACCESS: {
    execute(request: BoAccessRequest, identity: VerifiedAccessIdentity): Promise<BoAccessResponse>;
  };
}

interface BootstrapRow {
  founder_user_id: string;
  normalized_email: string;
}

interface ProbeUserRow {
  user_id: string;
  provider_subject: string | null;
  status: string;
}

interface RoleRow {
  id: string;
  status: string;
}

const PROBE_EMAIL = "workforce-onboarding-staging-probe@pino.invalid";
const PROBE_SUBJECT = "workforce-onboarding-staging-probe-v1";
const PROBE_ROLE_KEY = "workforce-onboarding-staging-probe";
const PROBE_PERMISSIONS = [
  "team.bo.access",
  "access.role.view",
  "access.user.view",
  "staff.record.view",
  "staff.record.create",
  "access.user.manage",
  "access.role.assign",
] as const;
const FORBIDDEN_STAFF_KEYS = new Set([
  "email",
  "mobile",
  "dateOfBirth",
  "governmentId",
  "governmentIdIssueDate",
  "governmentIdIssuePlace",
  "legalAddress",
]);

const coreSha = requiredSha(process.env.CORE_SHA);
const shortSha = coreSha.slice(0, 12);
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
  assert(db && bo && typeof bo.execute === "function", "STAGING_BINDING_UNAVAILABLE");

  await ensurePermissionRegistry(db, context);
  const bootstrap = await db.prepare(`
    SELECT founder_user_id, normalized_email
    FROM access_bootstrap_state
    WHERE bootstrap_key = 'founder-v1'
  `).first<BootstrapRow>();
  assert(bootstrap, "STAGING_FOUNDER_BOOTSTRAP_MISSING");

  const founder: AccessPrincipal = {
    userId: parseCanonicalId<"access_user">(bootstrap.founder_user_id),
    staffMemberId: null,
    externalProvider: "cloudflare_access",
    externalSubject: "staging-workforce-onboarding-operator",
    email: bootstrap.normalized_email,
  };
  const access = new AccessService(db);
  const probeRoleId = await ensureProbeRole(db, access, founder);
  const identity = await ensureProbeUser(db, access, founder, probeRoleId);

  const contextResponse = await bo.execute({ method: "GET", path: "context" }, identity);
  const contextData = requireDataRecord(contextResponse, 200, "BO_CONTEXT_FAILED");
  assert(contextData.staffMemberId === null, "PROBE_USER_UNEXPECTEDLY_LINKED");

  const roles = requireDataArray(await bo.execute({ method: "GET", path: "access/roles" }, identity), 200, "ROLE_READ_FAILED");
  const users = requireDataArray(await bo.execute({ method: "GET", path: "access/users" }, identity), 200, "USER_READ_FAILED");
  const staffBefore = requireDataArray(await bo.execute({ method: "GET", path: "workforce/staff-records" }, identity), 200, "STAFF_READ_FAILED");
  assertSafeStaffProjection(staffBefore);

  const recordOnlyLabel = `Staging record-only ${shortSha}`;
  const recordOnlyRequest: BoAccessRequest = {
    method: "POST",
    path: "workforce/staff-onboarding",
    idempotencyKey: `staging-${coreSha}-record-only`,
    body: {
      commandType: "ONBOARD_STAFF_RECORD_ONLY",
      staff: { displayLabel: recordOnlyLabel, department: "Staging", roleLabel: "Probe" },
    },
  };
  const recordOnly = requireDataRecord(await bo.execute(recordOnlyRequest, identity), 201, "RECORD_ONLY_FAILED");
  const recordOnlyReplay = requireDataRecord(await bo.execute(recordOnlyRequest, identity), 201, "RECORD_ONLY_REPLAY_FAILED");
  assertSame(recordOnly, recordOnlyReplay, "RECORD_ONLY_REPLAY_MISMATCH");
  const recordOnlyStaffId = canonicalString(recordOnly.staffMemberId, "RECORD_ONLY_STAFF_ID_INVALID");

  const withAccessRequest: BoAccessRequest = {
    method: "POST",
    path: "workforce/staff-onboarding",
    idempotencyKey: `staging-${coreSha}-with-access`,
    body: {
      commandType: "ONBOARD_STAFF_WITH_ACCESS",
      staff: { displayLabel: `Staging with-access ${shortSha}`, department: "Staging", roleLabel: "Probe" },
      email: `workforce-with-access-${shortSha}@pino.invalid`,
      assignments: [{ roleId: probeRoleId, scopeType: "GLOBAL", scopeId: null }],
    },
  };
  const withAccess = requireDataRecord(await bo.execute(withAccessRequest, identity), 201, "WITH_ACCESS_FAILED");
  const withAccessReplay = requireDataRecord(await bo.execute(withAccessRequest, identity), 201, "WITH_ACCESS_REPLAY_FAILED");
  assertSame(withAccess, withAccessReplay, "WITH_ACCESS_REPLAY_MISMATCH");
  assert(withAccess.accessState === "PROVISIONED_AWAITING_LOGIN", "WITH_ACCESS_STATE_INVALID");
  assert(Array.isArray(withAccess.assignmentIds) && withAccess.assignmentIds.length === 1, "WITH_ACCESS_ASSIGNMENT_INVALID");

  const provisionRequest: BoAccessRequest = {
    method: "POST",
    path: "workforce/staff-onboarding",
    idempotencyKey: `staging-${coreSha}-provision-existing`,
    body: {
      commandType: "PROVISION_ACCESS_FOR_STAFF",
      staffMemberId: recordOnlyStaffId,
      email: `workforce-provision-existing-${shortSha}@pino.invalid`,
      assignments: [{ roleId: probeRoleId, scopeType: "GLOBAL", scopeId: null }],
    },
  };
  const provision = requireDataRecord(await bo.execute(provisionRequest, identity), 201, "PROVISION_EXISTING_FAILED");
  const provisionReplay = requireDataRecord(await bo.execute(provisionRequest, identity), 201, "PROVISION_EXISTING_REPLAY_FAILED");
  assertSame(provision, provisionReplay, "PROVISION_EXISTING_REPLAY_MISMATCH");
  assert(provision.staffMemberId === recordOnlyStaffId, "PROVISION_EXISTING_RECREATED_STAFF");
  assert(provision.accessState === "PROVISIONED_AWAITING_LOGIN", "PROVISION_EXISTING_STATE_INVALID");

  const rejectedLabel = `Staging zero-role ${shortSha}`;
  const zeroRole = await bo.execute({
    method: "POST",
    path: "workforce/staff-onboarding",
    idempotencyKey: `staging-${coreSha}-zero-role`,
    body: {
      commandType: "ONBOARD_STAFF_WITH_ACCESS",
      staff: { displayLabel: rejectedLabel, department: "Staging", roleLabel: "Probe" },
      email: `workforce-zero-role-${shortSha}@pino.invalid`,
      assignments: [],
    },
  }, identity);
  assert(zeroRole.status === 400, "ZERO_ROLE_STATUS_INVALID");
  const zeroRoleError = record(zeroRole.body).error;
  assert(record(zeroRoleError).code === ErrorCode.WorkforceStaffAccessRoleRequired, "ZERO_ROLE_CODE_INVALID");
  const rejectedCount = await db.prepare(`SELECT count(*) count FROM workforce_staff_members WHERE display_label = ?`).bind(rejectedLabel).first<{ count: number }>();
  assert(Number(rejectedCount?.count ?? 0) === 0, "ZERO_ROLE_MUTATED_STAFF");

  const staffAfter = requireDataArray(await bo.execute({ method: "GET", path: "workforce/staff-records" }, identity), 200, "STAFF_READ_AFTER_FAILED");
  assertSafeStaffProjection(staffAfter);

  console.log(JSON.stringify({
    status: "PASS",
    coreSha,
    supportReads: { roles: roles.length, users: users.length, staffBefore: staffBefore.length, staffAfter: staffAfter.length },
    recordOnlyReplay: true,
    withAccessReplay: true,
    provisionExistingReplay: true,
    zeroRoleDeniedBeforeWrite: true,
    staffProjectionPiiSafe: true,
  }));
} finally {
  await platform.dispose();
}

async function ensureProbeRole(
  db: D1Database,
  access: AccessService,
  founder: AccessPrincipal,
): Promise<CanonicalId<"access_role">> {
  const existing = await db.prepare(`SELECT id, status FROM access_roles WHERE role_key = ?`).bind(PROBE_ROLE_KEY).first<RoleRow>();
  let roleId: CanonicalId<"access_role">;
  if (!existing) {
    roleId = await access.createRole(context, founder, {
      roleKey: PROBE_ROLE_KEY,
      displayName: "Workforce Onboarding Staging Probe",
      description: "Synthetic staging-only role for the governed Workforce onboarding probe",
      permissionKeys: [...PROBE_PERMISSIONS],
    });
  } else {
    assert(existing.status === "active", "PROBE_ROLE_INACTIVE");
    roleId = parseCanonicalId<"access_role">(existing.id);
    const granted = await db.prepare(`
      SELECT p.permission_key permissionKey
      FROM access_role_permissions rp
      JOIN access_permissions p ON p.id = rp.permission_id
      WHERE rp.role_id = ?
    `).bind(roleId).all<{ permissionKey: string }>();
    const keys = new Set(granted.results.map((row) => row.permissionKey));
    assert(PROBE_PERMISSIONS.every((key) => keys.has(key)), "PROBE_ROLE_PERMISSION_DRIFT");
  }
  return roleId;
}

async function ensureProbeUser(
  db: D1Database,
  access: AccessService,
  founder: AccessPrincipal,
  roleId: CanonicalId<"access_role">,
): Promise<VerifiedAccessIdentity> {
  let row = await db.prepare(`
    SELECT i.user_id, i.provider_subject, u.status
    FROM access_user_external_identities i
    JOIN access_users u ON u.id = i.user_id
    WHERE i.provider = 'cloudflare_access' AND i.normalized_email = ?
  `).bind(PROBE_EMAIL).first<ProbeUserRow>();
  let userId: CanonicalId<"access_user">;
  if (!row) {
    userId = await access.createUser(context, founder, { email: PROBE_EMAIL });
    row = { user_id: userId, provider_subject: null, status: "active" };
  } else {
    assert(row.status === "active", "PROBE_USER_INACTIVE");
    userId = parseCanonicalId<"access_user">(row.user_id);
  }

  const identity: VerifiedAccessIdentity = {
    provider: "cloudflare_access",
    subject: PROBE_SUBJECT,
    email: PROBE_EMAIL,
    issuer: "https://staging-probe.pino.invalid",
    audience: ["workforce-onboarding-staging-probe"],
    expiresAt: 4_102_444_800,
  };
  if (row.provider_subject !== null) assert(row.provider_subject === PROBE_SUBJECT, "PROBE_SUBJECT_CONFLICT");
  await access.resolvePrincipal(identity);

  const assignment = await db.prepare(`
    SELECT id FROM access_role_assignments
    WHERE user_id = ? AND role_id = ? AND scope_type = 'GLOBAL' AND scope_id IS NULL AND status = 'active'
    LIMIT 1
  `).bind(userId, roleId).first<{ id: string }>();
  if (!assignment) await access.assignRole(context, founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
  return identity;
}

function requireDataArray(response: BoAccessResponse, status: number, code: string): Array<Record<string, unknown>> {
  assert(response.status === status, code);
  const data = record(response.body).data;
  assert(Array.isArray(data), `${code}_DATA_INVALID`);
  return data.map((entry) => record(entry));
}

function requireDataRecord(response: BoAccessResponse, status: number, code: string): Record<string, unknown> {
  assert(response.status === status, code);
  return record(record(response.body).data);
}

function assertSafeStaffProjection(rows: Array<Record<string, unknown>>): void {
  for (const row of rows) {
    for (const key of FORBIDDEN_STAFF_KEYS) assert(!(key in row), `STAFF_PROJECTION_EXPOSED_${key}`);
  }
}

function canonicalString(value: unknown, code: string): string {
  assert(typeof value === "string", code);
  parseCanonicalId(value);
  return value;
}

function record(value: unknown): Record<string, unknown> {
  assert(value !== null && typeof value === "object" && !Array.isArray(value), "OBJECT_EXPECTED");
  return value as Record<string, unknown>;
}

function assertSame(left: unknown, right: unknown, code: string): void {
  assert(JSON.stringify(left) === JSON.stringify(right), code);
}

function requiredSha(value: string | undefined): string {
  const normalized = value?.trim().toLowerCase() ?? "";
  assert(/^[0-9a-f]{40}$/.test(normalized), "CORE_SHA_INVALID");
  return normalized;
}

function assert(condition: unknown, code: string): asserts condition {
  if (!condition) throw Object.assign(new Error(code), { code });
}
