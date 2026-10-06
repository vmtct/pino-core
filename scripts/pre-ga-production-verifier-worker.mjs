const FIXTURE_LABEL = "PRE_GA_VERIFICATION_STAFF";
const ROLE_KEY = "pre-ga-verification-staff";
const ROLE_PERMISSIONS = ["staff.profile.view_self", "staff.schedule.view_self"];

export default {
  async fetch(request, env) {
    if (request.method !== "POST") return Response.json({ error: "NOT_FOUND" }, { status: 404 });
    const path = new URL(request.url).pathname;
    if (!["/prepare", "/run", "/recover"].includes(path)) return Response.json({ error: "NOT_FOUND" }, { status: 404 });
    let input;
    try { input = await request.json(); } catch { return Response.json({ error: "INVALID_INPUT" }, { status: 400 }); }
    try {
      const valid = validateInput(input, path === "/recover");
      const result = path === "/prepare" ? await prepare(env, valid) : path === "/recover" ? await recover(env, valid) : await verify(env, valid);
      return Response.json({ data: result }, { status: 200, headers: { "cache-control": "no-store" } });
    } catch (cause) {
      console.error("PRE_GA_VERIFY_FAIL", cause instanceof Error ? cause.message : "unknown");
      return Response.json({ error: "PRE_GA_VERIFY_FAIL" }, { status: 500, headers: { "cache-control": "no-store" } });
    }
  },
};

export { FIXTURE_LABEL, ROLE_KEY, ROLE_PERMISSIONS };

async function prepare(env, input) {
  const founder = await login(env, "bo.pinohouse.art", input.founderEmail, input.founderPassword);
  const context = await requireExactData(env, "bo.pinohouse.art", "/api/bo/context", { headers: cookie(founder.cookie) });
  assertFounderBoContext(founder.data, context, input.founderEmail);
  const intake = await boData(env, founder.cookie, "workforce/staff-registration-settings");
  return {
    intakeEnabled: Boolean(intake.enabled),
    syntheticEmail: `pre-ga-verification-${safeToken(input.runId)}@pino.invalid`,
    founderUserId: founder.data.userId,
    founderEmail: input.founderEmail.toLowerCase(),
    boContextVerified: true,
  };
}

async function recover(env, input) {
  const founder = await login(env, "bo.pinohouse.art", input.founderEmail, input.founderPassword);
  await requireOk(env, "bo.pinohouse.art", "/api/bo/context", { headers: cookie(founder.cookie) });
  await cleanupPriorFixtures(env, founder.cookie);
  const current = await boData(env, founder.cookie, "workforce/staff-registration-settings");
  if (Boolean(current.enabled) !== Boolean(input.baselineIntakeEnabled)) {
    await boData(env, founder.cookie, "workforce/staff-registration-settings", { method: "POST", body: { enabled: Boolean(input.baselineIntakeEnabled) } });
  }
  const after = await boData(env, founder.cookie, "workforce/staff-registration-settings");
  if (Boolean(after.enabled) !== Boolean(input.baselineIntakeEnabled)) throw new Error("INTAKE_BASELINE_RESTORE_FAILED");
  return { recovered: true, intakeEnabled: Boolean(after.enabled) };
}

async function verify(env, input) {
  const founder = await login(env, "bo.pinohouse.art", input.founderEmail, input.founderPassword);
  await requireOk(env, "bo.pinohouse.art", "/api/bo/context", { headers: cookie(founder.cookie) });
  await cleanupPriorFixtures(env, founder.cookie);
  const roleId = await ensureVerificationRole(env, founder.cookie);
  const intake = await boData(env, founder.cookie, "workforce/staff-registration-settings");
  let intakeChanged = false;
  let approved = null;
  try {
    if (!intake.enabled) {
      await boData(env, founder.cookie, "workforce/staff-registration-settings", { method: "POST", body: { enabled: true } });
      intakeChanged = true;
    }
    const email = `pre-ga-verification-${safeToken(input.runId)}@pino.invalid`;
    await submitRegistration(env, input, email);
    const pending = await boData(env, founder.cookie, "workforce/staff-registration-requests");
    const matches = pending.filter((row) => row.email === email && row.displayLabel === FIXTURE_LABEL);
    if (matches.length !== 1) throw new Error(`SYNTHETIC_PENDING_COUNT:${matches.length}`);
    approved = await boData(env, founder.cookie, `workforce/staff-registration-requests/${matches[0].id}/approve`, {
      method: "POST",
      idempotencyKey: `pre-ga-verify-${safeToken(input.runId)}`,
      body: { assignments: [{ roleId, scopeType: "GLOBAL", scopeId: null }] },
    });
    if (intakeChanged) {
      await boData(env, founder.cookie, "workforce/staff-registration-settings", { method: "POST", body: { enabled: false } });
      intakeChanged = false;
    }
    const staff = await login(env, "tos.pinohouse.art", email, input.staffPassword);
    const evidence = await verifyStaffFlows(env, input, founder, staff, approved, roleId, matches[0].id);
    await requireOk(env, "tos.pinohouse.art", "/api/staff-auth/logout", { method: "POST", headers: cookie(staff.cookie) });
    await suspendFixture(env, founder.cookie, approved.userId, approved.staffMemberId);
    const stale = await env.TEAM.fetch(new Request("https://tos.pinohouse.art/api/workforce/context", { headers: cookie(staff.cookie) }));
    if (stale.status === 200) throw new Error("TERMINAL_STAFF_SESSION_STILL_AUTHORIZED");
    return { ...evidence, fixtureTerminalState: "SUSPENDED", priorSessionRejected: true };
  } catch (cause) {
    let cleanupFailure = null;
    if (intakeChanged) {
      try { await boData(env, founder.cookie, "workforce/staff-registration-settings", { method: "POST", body: { enabled: Boolean(intake.enabled) } }); }
      catch (restoreCause) { cleanupFailure = restoreCause; }
    }
    try { await cleanupPriorFixtures(env, founder.cookie); }
    catch (cleanupCause) { cleanupFailure ??= cleanupCause; }
    if (cleanupFailure) throw new AggregateError([cause, cleanupFailure], "PRE_GA_VERIFY_CLEANUP_FAILED");
    throw cause;
  }
}

async function cleanupPriorFixtures(env, founderCookie) {
  const [staffRecords, users, pendingRequests] = await Promise.all([
    boData(env, founderCookie, "workforce/staff-records"),
    boData(env, founderCookie, "access/users"),
    boData(env, founderCookie, "workforce/staff-registration-requests"),
  ]);
  for (const request of pendingRequests.filter((row) => row.displayLabel === FIXTURE_LABEL)) {
    await boData(env, founderCookie, `workforce/staff-registration-requests/${request.id}/reject`, {
      method: "POST", idempotencyKey: `pre-ga-cleanup-${request.id}`, body: { reason: "Superseded synthetic PRE_GA verification attempt" },
    });
  }
  const prior = staffRecords.filter((row) => row.displayLabel === FIXTURE_LABEL && row.status === "active");
  for (const staff of prior) {
    const linked = users.filter((user) => user.staffMemberId === staff.id && user.status === "active");
    if (linked.length > 1) throw new Error(`SYNTHETIC_ACCESS_LINK_COUNT:${linked.length}`);
    if (linked[0]) await suspendFixture(env, founderCookie, linked[0].id, staff.id);
    else await boData(env, founderCookie, `workforce/staff-records/${staff.id}/status`, { method: "POST", body: { status: "inactive" } });
  }
}

async function suspendFixture(env, founderCookie, userId, staffMemberId) {
  await boData(env, founderCookie, "access/users/status", { method: "POST", body: { userId, status: "suspended" } });
  await boData(env, founderCookie, `workforce/staff-records/${staffMemberId}/status`, { method: "POST", body: { status: "inactive" } });
}
async function ensureVerificationRole(env, founderCookie) {
  const roles = await boData(env, founderCookie, "access/roles");
  const matches = roles.filter((role) => role.roleKey === ROLE_KEY);
  if (matches.length > 1) throw new Error(`VERIFICATION_ROLE_COUNT:${matches.length}`);
  let roleId;
  if (matches.length === 0) {
    const created = await boData(env, founderCookie, "access/roles", {
      method: "POST",
      body: {
        roleKey: ROLE_KEY,
        displayName: "PRE_GA Verification Staff",
        description: "Bounded disposable production verification role",
        permissionKeys: ROLE_PERMISSIONS,
      },
    });
    roleId = created.id;
  } else {
    if (matches[0].status !== "active") throw new Error("VERIFICATION_ROLE_ARCHIVED");
    roleId = matches[0].id;
  }
  const detail = await boData(env, founderCookie, `access/roles/${roleId}`);
  const actual = [...detail.permissionKeys].sort();
  const expected = [...ROLE_PERMISSIONS].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error("VERIFICATION_ROLE_PERMISSION_DRIFT");
  return roleId;
}

async function submitRegistration(env, input, email) {
  const form = new FormData();
  const fields = syntheticFields(input, email);
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  const png = new Uint8Array([137,80,78,71,13,10,26,10]);
  form.set("governmentIdFront", new File([png], "synthetic-front.png", { type: "image/png" }));
  form.set("governmentIdBack", new File([png], "synthetic-back.png", { type: "image/png" }));
  const response = await env.TEAM.fetch(new Request("https://join.pinohouse.art/api/staff-registration", { method: "POST", body: form }));
  if (response.status !== 202) throw new Error(`SYNTHETIC_REGISTRATION_HTTP:${response.status}`);
  const body = await response.json();
  if (body?.data?.status !== "PENDING") throw new Error("SYNTHETIC_REGISTRATION_NOT_PENDING");
}

function syntheticFields(input, email) {
  return {
    legalName: FIXTURE_LABEL,
    email,
    password: input.staffPassword,
    confirmPassword: input.staffPassword,
    mobile: "0900000000",
    dateOfBirth: "2000-01-01",
    currentAddress: "Synthetic PRE_GA fixture - not real PII",
    governmentIdNumber: "000000000001",
    bankName: "SYNTHETIC",
    bankAccountNumber: "000000000001",
    bankAccountHolder: "PRE GA VERIFICATION STAFF",
    bankBranch: "SYNTHETIC",
    confirmAccuracy: "yes",
  };
}

async function verifyStaffFlows(env, input, founder, staff, approved, roleId, registrationRequestId) {
  if (staff.data.userId !== approved.userId || staff.data.staffMemberId !== approved.staffMemberId) throw new Error("STAFF_LOGIN_IDENTITY_MISMATCH");
  const headers = cookie(staff.cookie);
  const context = await requireData(env, "tos.pinohouse.art", "/api/workforce/context", { headers });
  const profile = await requireData(env, "tos.pinohouse.art", "/api/workforce/profile", { headers });
  if (context.userId !== approved.userId || context.staffMemberId !== approved.staffMemberId) throw new Error("WORKFORCE_CONTEXT_IDENTITY_MISMATCH");
  if (profile.id !== approved.staffMemberId || profile.status !== "active") throw new Error("WORKFORCE_PROFILE_MISMATCH");
  const centers = context.centers.filter((center) => center.key === "can-tho" && center.timeZone === "Asia/Ho_Chi_Minh");
  if (centers.length !== 1) throw new Error(`CANONICAL_CENTER_COUNT:${centers.length}`);
  const endDate = plusDays(input.localDate, 6);
  const schedulePath = `/api/workforce/schedule?centerId=${encodeURIComponent(centers[0].id)}&startDate=${input.localDate}&endDate=${endDate}`;
  const schedule = await requireData(env, "tos.pinohouse.art", schedulePath, { headers });
  if (!Array.isArray(schedule)) throw new Error("WORKFORCE_SCHEDULE_NOT_ARRAY");
  return {
    founderUserId: founder.data.userId,
    verificationRoleId: roleId,
    registrationRequestId,
    staffMemberId: approved.staffMemberId,
    accessUserId: approved.userId,
    assignmentIds: approved.assignmentIds,
    centerId: centers[0].id,
    authenticationMethod: "local_password",
    boLocalAuthVerified: true,
    tosLocalAuthVerified: true,
    workforceContextVerified: true,
    workforceProfileVerified: true,
    workforceScheduleVerified: true,
  };
}

async function login(env, host, email, password) {
  const response = await env.TEAM.fetch(new Request(`https://${host}/api/staff-auth/login`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }),
  }));
  if (response.status !== 200) throw new Error(`LOCAL_PASSWORD_LOGIN_HTTP:${response.status}`);
  const data = (await response.json())?.data;
  if (!data?.userId) throw new Error("LOCAL_PASSWORD_LOGIN_IDENTITY_MISSING");
  const setCookie = response.headers.get("set-cookie") ?? "";
  const session = setCookie.split(";")[0]?.trim();
  if (!session?.startsWith("pino_staff_password_session=")) throw new Error("LOCAL_PASSWORD_SESSION_COOKIE_MISSING");
  return { data, cookie: session };
}

async function boData(env, sessionCookie, path, options = {}) {
  const init = jsonInit(options, sessionCookie);
  return requireData(env, "bo.pinohouse.art", `/api/bo/${path}`, init);
}
async function requireData(env, host, path, init = {}) {
  const body = await requireOk(env, host, path, init);
  if (!(body && typeof body === "object" && "data" in body)) throw new Error(`MISSING_DATA:${path}`);
  return body.data;
}

async function requireExactData(env, host, path, init = {}) {
  const response = await env.TEAM.fetch(new Request(`https://${host}${path}`, init));
  const body = await response.json().catch(() => null);
  if (response.status !== 200) throw new Error(`TEAM_REQUEST_EXACT_HTTP:${response.status}:${path}`);
  if (!(body && typeof body === "object" && body.data && typeof body.data === "object")) throw new Error(`MISSING_DATA:${path}`);
  return body.data;
}

function assertFounderBoContext(founder, context, founderEmail) {
  if (context.userId !== founder.userId) throw new Error("BO_CONTEXT_USER_MISMATCH");
  if (typeof context.email !== "string" || context.email.trim().toLowerCase() !== founderEmail.trim().toLowerCase()) {
    throw new Error("BO_CONTEXT_EMAIL_MISMATCH");
  }
  if ((context.staffMemberId ?? null) !== (founder.staffMemberId ?? null)) throw new Error("BO_CONTEXT_STAFF_IDENTITY_MISMATCH");
  if (context.surface !== "BO" || context.entitled !== true) throw new Error("BO_CONTEXT_ENTITLEMENT_MISSING");
}

async function requireOk(env, host, path, init = {}) {
  const response = await env.TEAM.fetch(new Request(`https://${host}${path}`, init));
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`TEAM_REQUEST_HTTP:${response.status}:${path}`);
  return body;
}

function jsonInit(options, sessionCookie) {
  const headers = new Headers(options.headers ?? {});
  headers.set("cookie", sessionCookie);
  const init = { method: options.method ?? "GET", headers };
  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
    init.body = JSON.stringify(options.body);
  }
  if (options.idempotencyKey) headers.set("idempotency-key", options.idempotencyKey);
  return init;
}

function cookie(value) { return { cookie: value }; }
function validateInput(input, recovery = false) {
  if (!input || typeof input !== "object") throw new Error("INPUT_REQUIRED");
  const founderEmail = required(input.founderEmail, "founderEmail", 320);
  const founderPassword = required(input.founderPassword, "founderPassword", 128, false);
  const runId = required(input.runId, "runId", 80);
  if (founderPassword.length < 10) throw new Error("PASSWORD_TOO_SHORT");
  if (recovery) {
    if (typeof input.baselineIntakeEnabled !== "boolean") throw new Error("INVALID_BASELINE_INTAKE");
    return { founderEmail, founderPassword, runId, baselineIntakeEnabled: input.baselineIntakeEnabled };
  }
  const staffPassword = required(input.staffPassword, "staffPassword", 128, false);
  const localDate = required(input.localDate, "localDate", 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate)) throw new Error("INVALID_LOCAL_DATE");
  if (staffPassword.length < 12) throw new Error("PASSWORD_TOO_SHORT");
  return { founderEmail, founderPassword, staffPassword, runId, localDate };
}

function required(value, name, max, trim = true) {
  if (typeof value !== "string") throw new Error(`INVALID_${name}`);
  const normalized = trim ? value.trim() : value;
  if (!normalized || normalized.length > max) throw new Error(`INVALID_${name}`);
  return normalized;
}

function safeToken(value) {
  const token = String(value).toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  if (!token || token.length > 70) throw new Error("INVALID_RUN_TOKEN");
  return token;
}

function plusDays(localDate, count) {
  const date = new Date(`${localDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}
