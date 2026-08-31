import { getPlatformProxy } from "wrangler";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal, VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import type { BoAccessRequest, BoAccessResponse } from "../src/transport/bo/bo-transport";
import type { StaffPinResponse } from "../src/transport/tos/staff-pin-transport";
import type { WorkforceRequest, WorkforceResponse } from "../src/transport/workforce/workforce-transport";

interface ProbeEnv {
  DB: D1Database;
  BO_ACCESS: {
    execute(request: BoAccessRequest, identity: VerifiedAccessIdentity): Promise<BoAccessResponse>;
  };
  STAFF_PIN: {
    login(input: { loginIdentifier: string; pin: string }): Promise<StaffPinResponse>;
    status(identity: VerifiedAccessIdentity): Promise<StaffPinResponse>;
    rotate(identity: VerifiedAccessIdentity, input: { currentPin: string; pin: string }): Promise<StaffPinResponse>;
  };
  WORKFORCE: {
    execute(request: WorkforceRequest, identity: VerifiedAccessIdentity): Promise<WorkforceResponse>;
    executeWithStaffPin(request: WorkforceRequest, token: string): Promise<WorkforceResponse>;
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
const TOS_ROLE_KEY = "workforce-tos-self-service-staging";
const PROBE_PERMISSIONS = [
  "team.bo.access",
  "access.role.view",
  "access.user.view",
  "staff.record.view",
  "staff.record.create",
  "access.user.manage",
  "access.role.assign",
] as const;
const TOS_PERMISSIONS = [
  "staff.profile.view_self",
  "staff.profile.update_self",
  "staff.schedule.view_self",
  "staff.timekeeping.view_self",
  "staff.timekeeping.record_self",
  "workforce.availability.submit",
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
const fixtureKey = `${shortSha}-${requiredRunKey(process.env.GITHUB_RUN_ID, process.env.GITHUB_RUN_ATTEMPT)}`;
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
  const staffPin = platform.env.STAFF_PIN;
  const workforce = platform.env.WORKFORCE;
  assert(
    db && bo && typeof bo.execute === "function"
      && staffPin && typeof staffPin.login === "function" && typeof staffPin.status === "function" && typeof staffPin.rotate === "function"
      && workforce && typeof workforce.execute === "function" && typeof workforce.executeWithStaffPin === "function",
    "STAGING_BINDING_UNAVAILABLE",
  );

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
  const tosRoleId = await ensureExactRole(db, access, founder, TOS_ROLE_KEY, "Workforce TOS Self-Service Staging", TOS_PERMISSIONS);
  const identity = await ensureProbeUser(db, access, founder, probeRoleId);
  const deniedIdentity = await ensureUnprivilegedUser(db, access, founder);

  const contextResponse = await bo.execute({ method: "GET", path: "context" }, identity);
  const contextData = requireDataRecord(contextResponse, 200, "BO_CONTEXT_FAILED");
  assert(contextData.staffMemberId === null, "PROBE_USER_UNEXPECTEDLY_LINKED");

  const roles = requireDataArray(await bo.execute({ method: "GET", path: "access/roles" }, identity), 200, "ROLE_READ_FAILED");
  const users = requireDataArray(await bo.execute({ method: "GET", path: "access/users" }, identity), 200, "USER_READ_FAILED");
  const staffBefore = requireDataArray(await bo.execute({ method: "GET", path: "workforce/staff-records" }, identity), 200, "STAFF_READ_FAILED");
  assertSafeStaffProjection(staffBefore);

  const recordOnlyLabel = `Staging record-only ${fixtureKey}`;
  const recordOnlyRequest: BoAccessRequest = {
    method: "POST",
    path: "workforce/staff-onboarding",
    idempotencyKey: `staging-${fixtureKey}-record-only`,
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
    idempotencyKey: `staging-${fixtureKey}-with-access`,
    body: {
      commandType: "ONBOARD_STAFF_WITH_ACCESS",
      staff: { displayLabel: `Staging with-access ${fixtureKey}`, department: "Staging", roleLabel: "Probe" },
      email: `workforce-with-access-${fixtureKey}@pino.invalid`,
      assignments: [{ roleId: tosRoleId, scopeType: "GLOBAL", scopeId: null }],
    },
  };
  const withAccess = requireDataRecord(await bo.execute(withAccessRequest, identity), 201, "WITH_ACCESS_FAILED");
  const initialPin = sixDigitPin(withAccess.initialPin, "WITH_ACCESS_INITIAL_PIN_INVALID");
  const withAccessReplay = requireDataRecord(await bo.execute(withAccessRequest, identity), 201, "WITH_ACCESS_REPLAY_FAILED");
  assert(!("initialPin" in withAccessReplay), "WITH_ACCESS_REPLAY_REDISCLOSED_PIN");
  const canonicalFirst = { ...withAccess };
  delete canonicalFirst.initialPin;
  assertSame(canonicalFirst, withAccessReplay, "WITH_ACCESS_REPLAY_MISMATCH");
  assert(withAccess.accessState === "PROVISIONED_AWAITING_LOGIN", "WITH_ACCESS_STATE_INVALID");
  assert(withAccess.staffPinState === "ROTATION_REQUIRED", "WITH_ACCESS_PIN_STATE_INVALID");
  assert(Array.isArray(withAccess.assignmentIds) && withAccess.assignmentIds.length === 1, "WITH_ACCESS_ASSIGNMENT_INVALID");
  const withAccessStaffId = canonicalString(withAccess.staffMemberId, "WITH_ACCESS_STAFF_ID_INVALID");
  const withAccessUserId = canonicalString(withAccess.userId, "WITH_ACCESS_USER_ID_INVALID");
  const withAccessEmail = `workforce-with-access-${fixtureKey}@pino.invalid`;
  const staffIdentity: VerifiedAccessIdentity = {
    provider: "cloudflare_access",
    subject: `workforce-with-access-${fixtureKey}`,
    email: withAccessEmail,
    issuer: "https://staging-probe.pino.invalid",
    audience: ["workforce-onboarding-staging-probe"],
    expiresAt: 4_102_444_800,
  };

  const pinStatusBefore = requireResponseDataRecord(await staffPin.status(staffIdentity), 200, "PIN_STATUS_BEFORE_FAILED");
  assert(pinStatusBefore.userId === withAccessUserId && pinStatusBefore.staffMemberId === withAccessStaffId, "PIN_STATUS_PRINCIPAL_MISMATCH");
  assert(pinStatusBefore.state === "ROTATION_REQUIRED", "PIN_STATUS_BEFORE_NOT_ROTATION_REQUIRED");
  const blockedProfile = await workforce.execute({ method: "GET", path: "profile" }, staffIdentity);
  assertResponseError(blockedProfile, 428, ErrorCode.AccessStaffPinRotationRequired, "ROTATION_REQUIRED_DID_NOT_BLOCK_WORKFORCE");
  const bootstrapLogin = await staffPin.login({ loginIdentifier: withAccessEmail, pin: initialPin });
  assertResponseError(bootstrapLogin, 428, ErrorCode.AccessStaffPinRotationRequired, "BOOTSTRAP_LOGIN_NOT_ROTATION_REQUIRED");

  const wrongPin = differentPin(initialPin);
  const officialPin = differentPin(initialPin, wrongPin);
  const wrongRotation = await staffPin.rotate(staffIdentity, { currentPin: wrongPin, pin: officialPin });
  assertResponseError(wrongRotation, 401, ErrorCode.AccessStaffPinInvalidCredentials, "WRONG_BOOTSTRAP_PIN_ACCEPTED");
  const rotation = requireResponseDataRecord(
    await staffPin.rotate(staffIdentity, { currentPin: initialPin, pin: officialPin }),
    200,
    "BOOTSTRAP_PIN_ROTATION_FAILED",
  );
  assert(rotation.state === "ACTIVE" && rotation.userId === withAccessUserId, "BOOTSTRAP_PIN_ROTATION_STATE_INVALID");
  const pinStatusAfter = requireResponseDataRecord(await staffPin.status(staffIdentity), 200, "PIN_STATUS_AFTER_FAILED");
  assert(pinStatusAfter.state === "ACTIVE", "PIN_STATUS_AFTER_NOT_ACTIVE");
  assertResponseError(
    await staffPin.login({ loginIdentifier: withAccessEmail, pin: initialPin }),
    401,
    ErrorCode.AccessStaffPinInvalidCredentials,
    "OLD_BOOTSTRAP_PIN_REPLAY_ACCEPTED",
  );
  assertResponseError(
    await staffPin.rotate(staffIdentity, { currentPin: initialPin, pin: differentPin(initialPin, officialPin) }),
    401,
    ErrorCode.AccessStaffPinInvalidCredentials,
    "OLD_BOOTSTRAP_PIN_ROTATION_REPLAY_ACCEPTED",
  );
  const login = requireResponseDataRecord(
    await staffPin.login({ loginIdentifier: withAccessEmail, pin: officialPin }),
    200,
    "OFFICIAL_PIN_LOGIN_FAILED",
  );
  assert(record(login.principal).staffMemberId === withAccessStaffId, "OFFICIAL_PIN_PRINCIPAL_MISMATCH");
  const token = requiredSecret(login.token, "OFFICIAL_PIN_TOKEN_INVALID");
  const pinProfile = requireResponseDataRecord(
    await workforce.executeWithStaffPin({ method: "GET", path: "profile" }, token),
    200,
    "OFFICIAL_PIN_PROFILE_FAILED",
  );
  assert(pinProfile.id === withAccessStaffId, "OFFICIAL_PIN_PROFILE_PRINCIPAL_MISMATCH");

  const injectedContext = requireResponseDataRecord(await workforce.execute({
    method: "GET",
    path: "context",
    body: { staffId: recordOnlyStaffId, mobile: "foreign", username: "foreign", t: "foreign" },
  }, staffIdentity), 200, "SELECTOR_INJECTION_CONTEXT_FAILED");
  assert(injectedContext.staffMemberId === withAccessStaffId, "BODY_SELECTOR_SWITCHED_PRINCIPAL");
  assertResponseError(
    await workforce.execute({ method: "GET", path: `context?staffId=${recordOnlyStaffId}&t=foreign` }, staffIdentity),
    404,
    ErrorCode.NotFound,
    "QUERY_SELECTOR_WAS_ACCEPTED",
  );
  const accessProfile = requireResponseDataRecord(
    await workforce.execute({ method: "GET", path: "profile", body: { staffId: recordOnlyStaffId } }, staffIdentity),
    200,
    "ACCESS_PROFILE_FAILED",
  );
  assert(accessProfile.id === withAccessStaffId, "PROFILE_SELECTOR_SWITCHED_PRINCIPAL");
  const updatedProfile = requireResponseDataRecord(await workforce.execute({
    method: "PATCH",
    path: "profile",
    body: { legalAddress: `Synthetic staging only ${fixtureKey}`, staffId: recordOnlyStaffId },
  }, staffIdentity), 200, "PROFILE_UPDATE_FAILED");
  assert(updatedProfile.id === withAccessStaffId && updatedProfile.legalAddress === `Synthetic staging only ${fixtureKey}`, "PROFILE_UPDATE_PRINCIPAL_MISMATCH");

  const centers = arrayValue(injectedContext.centers, "WORKFORCE_CONTEXT_CENTERS_INVALID");
  const center = centers.map(record).find((row) => row.key === "staging-workforce-planning-probe");
  assert(center, "WORKFORCE_STAGING_CENTER_MISSING");
  const centerId = canonicalString(center.id, "WORKFORCE_STAGING_CENTER_ID_INVALID");
  const weeks = arrayValue(injectedContext.termWeeks, "WORKFORCE_CONTEXT_TERM_WEEKS_INVALID").map(record);
  const termWeek = weeks.find((row) => row.centerId === centerId);
  assert(termWeek, "WORKFORCE_STAGING_TERM_WEEK_MISSING");
  const termWeekId = canonicalString(termWeek.id, "WORKFORCE_STAGING_TERM_WEEK_ID_INVALID");
  const workDate = requiredString(termWeek.startDate, "WORKFORCE_STAGING_TERM_WEEK_DATE_INVALID");
  requireResponseDataArray(await workforce.execute({
    method: "GET",
    path: "schedule",
    body: { centerId, startDate: workDate, endDate: requiredString(termWeek.endDate, "WORKFORCE_STAGING_TERM_WEEK_END_INVALID") },
  }, staffIdentity), 200, "SCHEDULE_READ_FAILED");
  const availabilityDraft = requireResponseDataRecord(await workforce.execute({
    method: "POST",
    path: "availability/draft",
    body: { termWeekId },
  }, staffIdentity), 201, "AVAILABILITY_DRAFT_FAILED");
  const submission = record(availabilityDraft.submission);
  const template = arrayValue(availabilityDraft.templates, "AVAILABILITY_TEMPLATES_INVALID").map(record)[0];
  assert(template, "AVAILABILITY_TEMPLATE_MISSING");
  const availability = requireResponseDataRecord(await workforce.execute({
    method: "PUT",
    path: "availability/items",
    body: {
      submissionId: canonicalString(submission.id, "AVAILABILITY_SUBMISSION_ID_INVALID"),
      expectedVersion: positiveInteger(submission.version, "AVAILABILITY_SUBMISSION_VERSION_INVALID"),
      items: [{ workDate, shiftTemplateId: canonicalString(template.id, "AVAILABILITY_TEMPLATE_ID_INVALID") }],
    },
  }, staffIdentity), 200, "AVAILABILITY_ITEMS_FAILED");
  requireResponseDataRecord(await workforce.execute({
    method: "POST",
    path: "availability/submit",
    body: {
      submissionId: canonicalString(availability.id, "AVAILABILITY_UPDATED_ID_INVALID"),
      expectedVersion: positiveInteger(availability.version, "AVAILABILITY_UPDATED_VERSION_INVALID"),
    },
  }, staffIdentity), 201, "AVAILABILITY_SUBMIT_FAILED");
  const currentBefore = requireResponseData(await workforce.execute({ method: "GET", path: "timekeeping/current" }, staffIdentity), 200, "TIMEKEEPING_CURRENT_BEFORE_FAILED");
  assert(currentBefore === null, "SYNTHETIC_STAFF_ALREADY_CLOCKED_IN");
  const checkedIn = requireResponseDataRecord(await workforce.execute({
    method: "POST",
    path: "timekeeping/check-in",
    body: { centerId, assignmentId: null },
  }, staffIdentity), 201, "TIMEKEEPING_CHECK_IN_FAILED");
  const checkedOut = requireResponseDataRecord(await workforce.execute({
    method: "POST",
    path: "timekeeping/check-out",
  }, staffIdentity), 201, "TIMEKEEPING_CHECK_OUT_FAILED");
  assert(checkedOut.id === checkedIn.id, "TIMEKEEPING_CHECK_OUT_SESSION_MISMATCH");
  const history = requireResponseDataArray(await workforce.execute({
    method: "GET",
    path: "timekeeping/history",
    body: { centerId, startDate: "2026-01-01", endDate: "2026-12-31" },
  }, staffIdentity), 200, "TIMEKEEPING_HISTORY_FAILED");
  assert(history.some((row) => row.id === checkedIn.id), "TIMEKEEPING_HISTORY_MISSING_SYNTHETIC_SESSION");
  await assertPinNotPersisted(db, withAccessUserId, withAccessStaffId, initialPin, officialPin);

  const duplicate = await bo.execute({
    ...withAccessRequest,
    idempotencyKey: `staging-${fixtureKey}-duplicate-normalized-email`,
    body: { ...record(withAccessRequest.body), email: withAccessEmail.toUpperCase() },
  }, identity);
  assertResponseError(duplicate, 409, ErrorCode.WorkforceStaffAccessEmailConflict, "NORMALIZED_DUPLICATE_EMAIL_NOT_REJECTED");
  const malformed = await bo.execute({
    ...withAccessRequest,
    idempotencyKey: `staging-${fixtureKey}-malformed-email`,
    body: { ...record(withAccessRequest.body), email: "not-an-email" },
  }, identity);
  assertResponseError(malformed, 400, ErrorCode.InvalidInput, "MALFORMED_EMAIL_NOT_REJECTED");
  const unauthorized = await bo.execute({
    ...withAccessRequest,
    idempotencyKey: `staging-${fixtureKey}-unauthorized-manager`,
    body: { ...record(withAccessRequest.body), email: `workforce-unauthorized-${fixtureKey}@pino.invalid` },
  }, deniedIdentity);
  assert(unauthorized.status === 403, "UNAUTHORIZED_MANAGER_NOT_DENIED");

  const provisionRequest: BoAccessRequest = {
    method: "POST",
    path: "workforce/staff-onboarding",
    idempotencyKey: `staging-${fixtureKey}-provision-existing`,
    body: {
      commandType: "PROVISION_ACCESS_FOR_STAFF",
      staffMemberId: recordOnlyStaffId,
      email: `workforce-provision-existing-${fixtureKey}@pino.invalid`,
      assignments: [{ roleId: tosRoleId, scopeType: "GLOBAL", scopeId: null }],
    },
  };
  const provision = requireDataRecord(await bo.execute(provisionRequest, identity), 201, "PROVISION_EXISTING_FAILED");
  sixDigitPin(provision.initialPin, "PROVISION_EXISTING_INITIAL_PIN_INVALID");
  const provisionReplay = requireDataRecord(await bo.execute(provisionRequest, identity), 201, "PROVISION_EXISTING_REPLAY_FAILED");
  assert(!("initialPin" in provisionReplay), "PROVISION_EXISTING_REPLAY_REDISCLOSED_PIN");
  const canonicalProvision = { ...provision };
  delete canonicalProvision.initialPin;
  assertSame(canonicalProvision, provisionReplay, "PROVISION_EXISTING_REPLAY_MISMATCH");
  assert(provision.staffMemberId === recordOnlyStaffId, "PROVISION_EXISTING_RECREATED_STAFF");
  assert(provision.accessState === "PROVISIONED_AWAITING_LOGIN", "PROVISION_EXISTING_STATE_INVALID");

  const rejectedLabel = `Staging zero-role ${fixtureKey}`;
  const zeroRole = await bo.execute({
    method: "POST",
    path: "workforce/staff-onboarding",
    idempotencyKey: `staging-${fixtureKey}-zero-role`,
    body: {
      commandType: "ONBOARD_STAFF_WITH_ACCESS",
      staff: { displayLabel: rejectedLabel, department: "Staging", roleLabel: "Probe" },
      email: `workforce-zero-role-${fixtureKey}@pino.invalid`,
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
    withAccessReplayRedacted: true,
    provisionExistingReplay: true,
    zeroRoleDeniedBeforeWrite: true,
    unauthorizedManagerDenied: true,
    duplicateAndMalformedEmailDenied: true,
    bootstrapPinDisclosedOnce: true,
    bootstrapPinNotPersisted: true,
    rotationRequiredBlockedWorkforce: true,
    wrongBootstrapPinDenied: true,
    bootstrapPinRotated: true,
    oldBootstrapPinReplayDenied: true,
    officialPinLogin: true,
    principalSelectorInjectionDenied: true,
    selfProfileAndUpdate: true,
    scheduleAndAvailability: true,
    timekeepingCheckInOutAndHistory: true,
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

async function ensureExactRole(
  db: D1Database,
  access: AccessService,
  founder: AccessPrincipal,
  roleKey: string,
  displayName: string,
  permissionKeys: readonly string[],
): Promise<CanonicalId<"access_role">> {
  const existing = await db.prepare(`SELECT id, status FROM access_roles WHERE role_key = ?`).bind(roleKey).first<RoleRow>();
  if (!existing) {
    return access.createRole(context, founder, {
      roleKey,
      displayName,
      description: "Staging-only exact self-service role for governed Workforce activation evidence",
      permissionKeys: [...permissionKeys],
    });
  }
  assert(existing.status === "active", "EXACT_ROLE_INACTIVE");
  const roleId = parseCanonicalId<"access_role">(existing.id);
  const granted = await db.prepare(`
    SELECT p.permission_key permissionKey
    FROM access_role_permissions rp
    JOIN access_permissions p ON p.id = rp.permission_id
    WHERE rp.role_id = ?
    ORDER BY p.permission_key
  `).bind(roleId).all<{ permissionKey: string }>();
  const actual = granted.results.map((row) => row.permissionKey).sort();
  const expected = [...permissionKeys].sort();
  assert(actual.length === expected.length && actual.every((key, index) => key === expected[index]), "EXACT_ROLE_PERMISSION_DRIFT");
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
  if (row) assert(row.status === "active", "PROBE_USER_INACTIVE");
  const userId: CanonicalId<"access_user"> = row
    ? parseCanonicalId<"access_user">(row.user_id)
    : await access.createUser(context, founder, { email: PROBE_EMAIL });
  if (!row) row = { user_id: userId, provider_subject: null, status: "active" };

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

async function ensureUnprivilegedUser(
  db: D1Database,
  access: AccessService,
  founder: AccessPrincipal,
): Promise<VerifiedAccessIdentity> {
  const email = "workforce-onboarding-denied-staging-probe@pino.invalid";
  const subject = "workforce-onboarding-denied-staging-probe-v1";
  const existing = await db.prepare(`
    SELECT i.user_id, i.provider_subject, u.status
    FROM access_user_external_identities i
    JOIN access_users u ON u.id = i.user_id
    WHERE i.provider = 'cloudflare_access' AND i.normalized_email = ?
  `).bind(email).first<ProbeUserRow>();
  if (existing) {
    assert(existing.status === "active", "DENIED_PROBE_USER_INACTIVE");
    assert(existing.provider_subject === null || existing.provider_subject === subject, "DENIED_PROBE_SUBJECT_CONFLICT");
    const assignments = await db.prepare(`SELECT count(*) count FROM access_role_assignments WHERE user_id=? AND status='active'`)
      .bind(existing.user_id).first<{ count: number }>();
    assert(Number(assignments?.count ?? 0) === 0, "DENIED_PROBE_USER_GAINED_ROLE");
  } else {
    await access.createUser(context, founder, { email });
  }
  const identity: VerifiedAccessIdentity = {
    provider: "cloudflare_access",
    subject,
    email,
    issuer: "https://staging-probe.pino.invalid",
    audience: ["workforce-onboarding-staging-probe"],
    expiresAt: 4_102_444_800,
  };
  await access.resolvePrincipal(identity);
  return identity;
}

async function assertPinNotPersisted(
  db: D1Database,
  userId: string,
  staffMemberId: string,
  bootstrapPin: string,
  officialPin: string,
): Promise<void> {
  const credential = await db.prepare(`
    SELECT login_identifier loginIdentifier,pin_hash pinHash,pin_salt pinSalt,credential_state credentialState
    FROM access_staff_pin_credentials WHERE user_id=?
  `).bind(userId).first<Record<string, unknown>>();
  assert(credential && credential.credentialState === "ACTIVE", "PIN_CREDENTIAL_STATE_NOT_ACTIVE");
  for (const pin of [bootstrapPin, officialPin]) {
    assert(credential.loginIdentifier !== pin && credential.pinHash !== pin && credential.pinSalt !== pin, "PLAINTEXT_PIN_PERSISTED_IN_CREDENTIAL");
  }
  const receipt = await db.prepare(`
    SELECT result_json resultJson FROM workforce_staff_onboarding_commands
    WHERE json_extract(result_json,'$.userId')=?
  `).bind(userId).first<{ resultJson: string }>();
  assert(receipt, "ONBOARDING_RECEIPT_MISSING");
  assert(!receipt.resultJson.includes(bootstrapPin) && !receipt.resultJson.includes(officialPin), "PLAINTEXT_PIN_PERSISTED_IN_RECEIPT");
  const audits = await db.prepare(`
    SELECT action,payload_json payloadJson FROM audit_events
    WHERE (subject_id=? AND action IN ('ACCESS_STAFF_PIN_BOOTSTRAP_ISSUED','ACCESS_STAFF_PIN_ROTATED','ACCESS_STAFF_PIN_LOGIN_SUCCEEDED'))
       OR (subject_id=? AND action='WORKFORCE_STAFF_ONBOARDED')
    ORDER BY occurred_at,id
  `).bind(userId, staffMemberId).all<{ action: string; payloadJson: string }>();
  const actions = audits.results.map((row) => row.action);
  for (const required of ["ACCESS_STAFF_PIN_BOOTSTRAP_ISSUED", "ACCESS_STAFF_PIN_ROTATED", "ACCESS_STAFF_PIN_LOGIN_SUCCEEDED", "WORKFORCE_STAFF_ONBOARDED"]) {
    assert(actions.includes(required), `AUDIT_EVENT_MISSING_${required}`);
  }
  for (const row of audits.results) {
    assert(!row.payloadJson.includes(bootstrapPin) && !row.payloadJson.includes(officialPin), "PLAINTEXT_PIN_PERSISTED_IN_AUDIT");
  }
}

function requireResponseDataRecord(
  response: { status: number; body: unknown },
  status: number,
  code: string,
): Record<string, unknown> {
  assert(response.status === status, code);
  return record(record(response.body).data);
}

function requireResponseDataArray(
  response: { status: number; body: unknown },
  status: number,
  code: string,
): Array<Record<string, unknown>> {
  const data = requireResponseData(response, status, code);
  assert(Array.isArray(data), `${code}_DATA_INVALID`);
  return data.map(record);
}

function requireResponseData(response: { status: number; body: unknown }, status: number, code: string): unknown {
  assert(response.status === status, code);
  return record(response.body).data;
}

function assertResponseError(
  response: { status: number; body: unknown },
  status: number,
  errorCode: string,
  code: string,
): void {
  assert(response.status === status, code);
  assert(record(record(response.body).error).code === errorCode, `${code}_ERROR_CODE_INVALID`);
}

function sixDigitPin(value: unknown, code: string): string {
  assert(typeof value === "string" && /^\d{6}$/.test(value), code);
  return value;
}

function differentPin(...excluded: string[]): string {
  const forbidden = new Set(excluded);
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(4));
    const value = ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0;
    const candidate = String(value % 1_000_000).padStart(6, "0");
    if (!forbidden.has(candidate)) return candidate;
  }
}

function requiredSecret(value: unknown, code: string): string {
  assert(typeof value === "string" && value.length >= 32, code);
  return value;
}

function requiredString(value: unknown, code: string): string {
  assert(typeof value === "string" && value.length > 0, code);
  return value;
}

function positiveInteger(value: unknown, code: string): number {
  assert(Number.isSafeInteger(value) && Number(value) >= 1, code);
  return Number(value);
}

function arrayValue(value: unknown, code: string): unknown[] {
  assert(Array.isArray(value), code);
  return value;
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

function requiredRunKey(runId: string | undefined, runAttempt: string | undefined): string {
  const id = runId?.trim() ?? "";
  const attempt = runAttempt?.trim() ?? "";
  assert(/^\d{1,20}$/.test(id) && /^[1-9]\d{0,5}$/.test(attempt), "GITHUB_RUN_KEY_INVALID");
  return `${id}-${attempt}`;
}

function assert(condition: unknown, code: string): asserts condition {
  if (!condition) throw Object.assign(new Error(code), { code });
}
