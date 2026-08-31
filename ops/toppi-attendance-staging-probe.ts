import { getPlatformProxy } from "wrangler";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal, VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import { CenterService } from "../src/modules/center/application/center-service";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { GuardianRelationshipService } from "../src/modules/identity/application/guardian-relationship-service";
import { IdentityToppiLearnerEligibilityReader } from "../src/modules/identity/application/toppi-learner-eligibility-reader";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { ToppiEnrollmentService } from "../src/modules/toppi/application/toppi-enrollment-service";
import { D1ToppiEnrollmentRepository } from "../src/modules/toppi/infrastructure/d1/toppi-enrollment-repository";
import { commandReplayEvidence } from "../src/transport/command-replay-evidence";
import { parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import type { TosLearningRequest, TosLearningResponse } from "../src/transport/tos/tos-transport";

interface ProbeEnv {
  DB: D1Database;
  TOS: { execute(request: TosLearningRequest, identity: VerifiedAccessIdentity): Promise<TosLearningResponse> };
}
interface BootstrapRow { founder_user_id: string; normalized_email: string }
interface RoleRow { id: string; status: string }
interface PermissionRow { permission_key: string }
interface OperatorRow { user_id: string; user_status: string; staff_member_id: string | null; staff_status: string | null; provider_subject: string | null }
const CENTER_ID = parseCanonicalId<"center">("00000000-0000-7000-8000-000000000001");
const STAFF_ID = parseCanonicalId<"staff_member">("00000000-0003-7000-8000-000000000001");
const USER_ID = parseCanonicalId<"access_user">("00000000-0003-7000-8000-000000000002");
const IDENTITY_ID = "00000000-0003-7000-8000-000000000003";
const OPERATOR_SUBJECT = "toppi-staging-tos-operator-v2";
const OPERATOR_EMAIL = "toppi.tos.staging@pino.invalid";
const ROLE_KEY = "toppi-attendance-staging-probe";
const PERMISSIONS = ["toppi.attendance.view", "toppi.attendance.manage"] as const;
const CORE_SHA = requiredSha(process.env.CORE_SHA);
const RUN_KEY = requiredRunKey(process.env.GITHUB_RUN_ID, process.env.GITHUB_RUN_ATTEMPT);
const FIXTURE_KEY = `${CORE_SHA.slice(0, 12)}-${RUN_KEY}`;
const now = new Date();
const localNow = new Date(now.getTime() + 7 * 60 * 60 * 1000);
const LOCAL_DATE = localNow.toISOString().slice(0, 10);
const WEEKDAY_ISO = localNow.getUTCDay() || 7;
const context = createRequestContext("staging");
const platform = await getPlatformProxy<ProbeEnv>({
  configPath: "ops/wrangler.toppi-attendance-staging.jsonc",
  remoteBindings: true,
  persist: false,
  envFiles: [],
});

try {
  const db = platform.env.DB;
  const tos = platform.env.TOS;
  assert(db && tos && typeof tos.execute === "function", "STAGING_BINDING_UNAVAILABLE");
  await ensurePermissionRegistry(db, context);
  const bootstrap = await db.prepare(`SELECT founder_user_id,normalized_email FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'`).first<BootstrapRow>();
  assert(bootstrap, "STAGING_FOUNDER_BOOTSTRAP_MISSING");
  const founder: AccessPrincipal = {
    userId: parseCanonicalId<"access_user">(bootstrap.founder_user_id),
    staffMemberId: null,
    externalProvider: "cloudflare_access",
    externalSubject: "toppi-attendance-staging-fixture-operator",
    email: bootstrap.normalized_email,
  };
  const access = new AccessService(db);
  await ensureOperator(db, access, founder);
  const identity: VerifiedAccessIdentity = {
    provider: "cloudflare_access",
    subject: OPERATOR_SUBJECT,
    email: OPERATOR_EMAIL,
    issuer: "https://staging-probe.pino.invalid",
    audience: ["toppi-attendance-staging-probe"],
    expiresAt: 4_102_444_800,
  };
  const resolved = await access.resolvePrincipal(identity);
  assert(resolved.userId === USER_ID && resolved.staffMemberId === STAFF_ID, "TOPPI_TOS_PRINCIPAL_MISMATCH");

  const centers = new CenterService(new D1CenterRepository(db));
  await centers.requireActiveCenter(CENTER_ID);
  const enrollments = new ToppiEnrollmentService(
    new D1ToppiEnrollmentRepository(db),
    new IdentityToppiLearnerEligibilityReader(db),
    centers,
    () => now,
  );
  const student = await new StudentProfileService(db, () => now).create(context, {
    displayName: `Toppi staging learner ${FIXTURE_KEY}`,
    birthYear: 2017,
    birthMonth: null,
    birthDay: null,
    birthPrecision: "YEAR_ONLY",
  });
  const parent = await new ParentUserService(db, () => now).create(context, {
    displayName: `Toppi staging parent ${FIXTURE_KEY}`,
  });
  await new GuardianRelationshipService(db, () => now).create(context, {
    studentId: student.id,
    parentUserId: parent.id,
    relationshipType: "PARENT",
    isPrimaryGuardian: true,
    effectiveFrom: `${LOCAL_DATE}T00:00:00.000Z`,
  });

  const slot = await enrollments.createSlot(context, {
    ...(await replay("POST", "toppi/delivery-slots", `staging-slot-${FIXTURE_KEY}`, { fixtureKey: FIXTURE_KEY })),
    actorUserId: founder.userId,
    centerId: CENTER_ID,
    displayName: `Toppi staging slot ${FIXTURE_KEY}`,
    weekdayIso: WEEKDAY_ISO,
    startsLocal: "00:05",
    endsLocal: "23:55",
    capacity: 4,
  }, LOCAL_DATE);
  const draft = await enrollments.createEnrollment(context, {
    ...(await replay("POST", "toppi/enrollments", `staging-enrollment-${FIXTURE_KEY}`, { studentId: student.id, slotId: slot.id })),
    actorUserId: founder.userId,
    studentProfileId: student.id,
    centerId: CENTER_ID,
    program: "CONFIDENT_COMMUNICATION",
    level: 2,
    commercialReference: `STAGING-${FIXTURE_KEY}`,
    placement: { deliverySlotId: slot.id, effectiveFromLocalDate: LOCAL_DATE },
  }, LOCAL_DATE);
  const enrollment = await enrollments.activateEnrollment(context, {
    ...(await replay("POST", `toppi/enrollments/${draft.id}/activate`, `staging-activate-${FIXTURE_KEY}`, { serviceStartsOnLocalDate: LOCAL_DATE })),
    actorUserId: founder.userId,
    enrollmentId: draft.id,
    expectedRevision: draft.revision,
    serviceStartsOnLocalDate: LOCAL_DATE,
  }, LOCAL_DATE);

  const materializeRequest: TosLearningRequest = {
    method: "POST",
    path: "toppi/sessions/materialize-day",
    idempotencyKey: `staging-materialize-${FIXTURE_KEY}`,
    body: { centerId: CENTER_ID, localDate: LOCAL_DATE },
  };
  const materialized = requireDataRecord(await tos.execute(materializeRequest, identity), 201, "TOPPI_MATERIALIZE_FAILED");
  const sessions = requireArray(materialized.sessions, "TOPPI_MATERIALIZE_SESSIONS_INVALID");
  const session = sessions.map(record).find((row) => row.deliverySlotId === slot.id);
  assert(session, "TOPPI_MATERIALIZED_SESSION_MISSING");
  const sessionId = canonicalString(session.id, "TOPPI_SESSION_ID_INVALID");
  const replayedMaterialize = requireDataRecord(await tos.execute(materializeRequest, identity), 201, "TOPPI_MATERIALIZE_REPLAY_FAILED");
  const replaySessions = requireArray(replayedMaterialize.sessions, "TOPPI_MATERIALIZE_REPLAY_INVALID");
  assert(replaySessions.map(record).some((row) => row.id === sessionId), "TOPPI_MATERIALIZE_REPLAY_MISMATCH");

  const roster = requireDataRecord(await tos.execute({
    method: "GET",
    path: `toppi/sessions/${sessionId}/roster`,
  }, identity), 200, "TOPPI_ROSTER_FAILED");
  const entries = requireArray(roster.entries, "TOPPI_ROSTER_ENTRIES_INVALID").map(record);
  const entry = entries.find((row) => row.enrollmentId === enrollment.id);
  assert(entry, "TOPPI_ROSTER_ENROLLMENT_MISSING");
  assert(entry.settlementAllowed === true, "TOPPI_ROSTER_SETTLEMENT_NOT_ALLOWED");
  assert(record(entry.student).displayName === student.displayName, "TOPPI_ROSTER_LEARNER_MISMATCH");

  const attendanceRequest: TosLearningRequest = {
    method: "POST",
    path: `toppi/sessions/${sessionId}/attendance`,
    idempotencyKey: `staging-attendance-${FIXTURE_KEY}`,
    body: { enrollmentId: enrollment.id, outcome: "PRESENT", recordedAt: new Date().toISOString() },
  };
  const settled = requireDataRecord(await tos.execute(attendanceRequest, identity), 201, "TOPPI_ATTENDANCE_FAILED");
  const attendance = record(settled.attendance);
  const attendanceId = canonicalString(attendance.id, "TOPPI_ATTENDANCE_ID_INVALID");
  assert(attendance.outcome === "PRESENT" && attendance.version === 1, "TOPPI_ATTENDANCE_STATE_INVALID");
  assert(record(settled.learnerUnit).ordinal === 1 && settled.remainingUnits === 11, "TOPPI_SETTLEMENT_UNIT_INVALID");
  const replayedAttendance = requireDataRecord(await tos.execute(attendanceRequest, identity), 201, "TOPPI_ATTENDANCE_REPLAY_FAILED");
  assert(record(replayedAttendance.attendance).id === attendanceId, "TOPPI_ATTENDANCE_REPLAY_MISMATCH");
  const beforeCorrection = await settlementCounts(db, enrollment.id);
  assert(beforeCorrection.attendance === 1 && beforeCorrection.learnerUnits === 1 && beforeCorrection.consume === 1, "TOPPI_SETTLEMENT_COUNT_INVALID");

  const corrected = requireDataRecord(await tos.execute({
    method: "POST",
    path: `toppi/attendance/${attendanceId}/correct`,
    idempotencyKey: `staging-correct-${FIXTURE_KEY}`,
    body: { expectedVersion: 1, outcome: "ABSENT", reason: `Staging correction ${FIXTURE_KEY}` },
  }, identity), 200, "TOPPI_CORRECTION_FAILED");
  assert(corrected.id === attendanceId && corrected.outcome === "ABSENT" && corrected.version === 2, "TOPPI_CORRECTION_STATE_INVALID");
  const afterCorrection = await settlementCounts(db, enrollment.id);
  assert(JSON.stringify(afterCorrection) === JSON.stringify(beforeCorrection), "TOPPI_CORRECTION_CHANGED_LEDGER");

  const terminalStudent = await new StudentProfileService(db, () => now).create(context, {
    displayName: `Toppi terminal learner ${FIXTURE_KEY}`,
    birthYear: 2016, birthMonth: null, birthDay: null, birthPrecision: "YEAR_ONLY",
  });
  const terminalParent = await new ParentUserService(db, () => now).create(context, { displayName: `Toppi terminal parent ${FIXTURE_KEY}` });
  await new GuardianRelationshipService(db, () => now).create(context, {
    studentId: terminalStudent.id, parentUserId: terminalParent.id, relationshipType: "PARENT", isPrimaryGuardian: true, effectiveFrom: `${LOCAL_DATE}T00:00:00.000Z`,
  });
  const terminalDraft = await enrollments.createEnrollment(context, {
    ...(await replay("POST", "toppi/enrollments", `staging-terminal-enrollment-${FIXTURE_KEY}`, { studentId: terminalStudent.id, slotId: slot.id })),
    actorUserId: founder.userId, studentProfileId: terminalStudent.id, centerId: CENTER_ID, program: "CONFIDENT_COMMUNICATION", level: 10,
    commercialReference: `STAGING-TERMINAL-${FIXTURE_KEY}`, placement: { deliverySlotId: slot.id, effectiveFromLocalDate: LOCAL_DATE },
  }, LOCAL_DATE);
  const terminalEnrollment = await enrollments.activateEnrollment(context, {
    ...(await replay("POST", `toppi/enrollments/${terminalDraft.id}/activate`, `staging-terminal-activate-${FIXTURE_KEY}`, { serviceStartsOnLocalDate: LOCAL_DATE })),
    actorUserId: founder.userId, enrollmentId: terminalDraft.id, expectedRevision: terminalDraft.revision, serviceStartsOnLocalDate: LOCAL_DATE,
  }, LOCAL_DATE);
  let terminalFinal: Record<string, unknown> | null = null;
  for (let index = 0; index < 12; index += 1) {
    const date = addLocalDays(LOCAL_DATE, index * 7);
    const materializedDay = requireDataRecord(await tos.execute({ method: "POST", path: "toppi/sessions/materialize-day", idempotencyKey: `staging-terminal-materialize-${FIXTURE_KEY}-${index + 1}`, body: { centerId: CENTER_ID, localDate: date } }, identity), 201, "TOPPI_TERMINAL_MATERIALIZE_FAILED");
    const terminalSession = requireArray(materializedDay.sessions, "TOPPI_TERMINAL_SESSIONS_INVALID").map(record).find((row) => row.deliverySlotId === slot.id);
    assert(terminalSession, "TOPPI_TERMINAL_SESSION_MISSING");
    const terminalSessionId = canonicalString(terminalSession.id, "TOPPI_TERMINAL_SESSION_ID_INVALID");
    terminalFinal = requireDataRecord(await tos.execute({ method: "POST", path: `toppi/sessions/${terminalSessionId}/attendance`, idempotencyKey: `staging-terminal-attendance-${FIXTURE_KEY}-${index + 1}`, body: { enrollmentId: terminalEnrollment.id, outcome: index % 2 === 0 ? "PRESENT" : "ABSENT", recordedAt: `${date}T10:00:00.000Z` } }, identity), 201, "TOPPI_TERMINAL_ATTENDANCE_FAILED");
    assert(record(terminalFinal.learnerUnit).ordinal === index + 1, "TOPPI_TERMINAL_ORDINAL_INVALID");
    assert(terminalFinal.remainingUnits === 11 - index, "TOPPI_TERMINAL_REMAINING_INVALID");
  }
  assert(terminalFinal, "TOPPI_TERMINAL_FINAL_MISSING");
  assert(terminalFinal.remainingUnits === 0 && terminalFinal.packageStatus === "COMPLETED" && terminalFinal.enrollmentLifecycle === "COMPLETED" && terminalFinal.programComplete === true, "TOPPI_TERMINAL_COMPLETION_INVALID");
  const terminalCounts = await settlementCounts(db, terminalEnrollment.id);
  const terminalState = await terminalCompletionState(db, terminalEnrollment.id);
  assert(terminalCounts.attendance === 12 && terminalCounts.learnerUnits === 12 && terminalCounts.consume === 12, "TOPPI_TERMINAL_COUNTS_INVALID");
  assert(terminalState.balance === 0 && terminalState.packageStatus === "COMPLETED" && terminalState.enrollmentLifecycle === "COMPLETED", "TOPPI_TERMINAL_DURABLE_STATE_INVALID");

  console.log(JSON.stringify({
    status: "PASS",
    coreSha: CORE_SHA,
    fixtureKey: FIXTURE_KEY,
    centerId: CENTER_ID,
    operatorUserId: USER_ID,
    staffMemberId: STAFF_ID,
    studentProfileId: student.id,
    enrollmentId: enrollment.id,
    sessionId,
    attendanceId,
    attendanceOutcome: corrected.outcome,
    attendanceVersion: corrected.version,
    settlement: afterCorrection,
    terminal: { enrollmentId: terminalEnrollment.id, settlement: terminalCounts, durable: terminalState },
  }));
} finally {
  await platform.dispose();
}
async function ensureOperator(db: D1Database, access: AccessService, founder: AccessPrincipal) {
  let operator = await db.prepare(`
    SELECT u.id user_id,u.status user_status,u.staff_member_id,w.status staff_status,i.provider_subject
    FROM access_users u
    JOIN access_user_external_identities i ON i.user_id=u.id
    LEFT JOIN workforce_staff_members w ON w.id=u.staff_member_id
    WHERE i.provider='cloudflare_access' AND i.normalized_email=?
  `).bind(OPERATOR_EMAIL).first<OperatorRow>();
  if (!operator) {
    const at = new Date().toISOString();
    await db.batch([
      db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,department,role_label,created_at,updated_at) VALUES(?,?,'active',?,'Staging','Toppi TOS Probe',?,?)`)
        .bind(STAFF_ID, "Toppi TOS Staging Probe", OPERATOR_EMAIL, at, at),
      db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`)
        .bind(USER_ID, STAFF_ID, at, at),
      db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)`)
        .bind(IDENTITY_ID, USER_ID, OPERATOR_SUBJECT, OPERATOR_EMAIL, at, at),
    ]);
    operator = { user_id: USER_ID, user_status: "active", staff_member_id: STAFF_ID, staff_status: "active", provider_subject: OPERATOR_SUBJECT };
  }
  assert(operator.user_id === USER_ID && operator.staff_member_id === STAFF_ID, "TOPPI_TOS_OPERATOR_ID_DRIFT");
  assert(operator.user_status === "active" && operator.staff_status === "active", "TOPPI_TOS_OPERATOR_INACTIVE");
  assert(operator.provider_subject === OPERATOR_SUBJECT, "TOPPI_TOS_OPERATOR_SUBJECT_DRIFT");

  const roleId = await ensureRole(db, access, founder);
  const assignments = await db.prepare(`SELECT scope_type,scope_id FROM access_role_assignments WHERE user_id=? AND role_id=? AND status='active'`)
    .bind(USER_ID, roleId).all<{ scope_type: string; scope_id: string | null }>();
  if (assignments.results.length === 0) {
    await access.assignRole(context, founder, { userId: USER_ID, roleId, scopeType: "CENTER", scopeId: CENTER_ID });
  } else {
    assert(assignments.results.length === 1, "TOPPI_TOS_ASSIGNMENT_DUPLICATE");
    assert(assignments.results[0]?.scope_type === "CENTER" && assignments.results[0]?.scope_id === CENTER_ID, "TOPPI_TOS_ASSIGNMENT_SCOPE_DRIFT");
  }
}

async function ensureRole(db: D1Database, access: AccessService, founder: AccessPrincipal): Promise<CanonicalId<"access_role">> {
  const existing = await db.prepare(`SELECT id,status FROM access_roles WHERE role_key=?`).bind(ROLE_KEY).first<RoleRow>();
  if (!existing) {
    return access.createRole(context, founder, {
      roleKey: ROLE_KEY,
      displayName: "Toppi Attendance Staging Probe",
      description: "Synthetic staging-only TOS authority for Toppi attendance settlement verification",
      permissionKeys: [...PERMISSIONS],
    });
  }
  assert(existing.status === "active", "TOPPI_TOS_ROLE_INACTIVE");
  const roleId = parseCanonicalId<"access_role">(existing.id);
  const rows = await db.prepare(`
    SELECT p.permission_key FROM access_role_permissions rp
    JOIN access_permissions p ON p.id=rp.permission_id
    WHERE rp.role_id=? ORDER BY p.permission_key
  `).bind(roleId).all<PermissionRow>();
  const actual = rows.results.map(row => row.permission_key).sort();
  const expected = [...PERMISSIONS].sort();
  assert(JSON.stringify(actual) === JSON.stringify(expected), "TOPPI_TOS_ROLE_PERMISSION_DRIFT");
  return roleId;
}
async function settlementCounts(db: D1Database, enrollmentId: CanonicalId<"toppi_enrollment">) {
  const row = await db.prepare(`
    SELECT
      (SELECT count(*) FROM toppi_attendance_records WHERE enrollment_id=?) attendance,
      (SELECT count(*) FROM toppi_learner_units WHERE enrollment_id=?) learner_units,
      (SELECT count(*) FROM toppi_service_unit_movements m JOIN toppi_level_packages p ON p.id=m.level_package_id WHERE p.enrollment_id=? AND m.movement_type='CONSUME') consume
  `).bind(enrollmentId, enrollmentId, enrollmentId).first<{ attendance: number; learner_units: number; consume: number }>();
  return {
    attendance: Number(row?.attendance ?? 0),
    learnerUnits: Number(row?.learner_units ?? 0),
    consume: Number(row?.consume ?? 0),
  };
}

async function terminalCompletionState(db: D1Database, enrollmentId: CanonicalId<"toppi_enrollment">) {
  const row = await db.prepare(`SELECT e.lifecycle enrollment_lifecycle,p.status package_status,COALESCE((SELECT sum(m.quantity_delta) FROM toppi_service_unit_movements m WHERE m.level_package_id=p.id),0) balance FROM toppi_enrollments e JOIN toppi_level_packages p ON p.enrollment_id=e.id WHERE e.id=?`).bind(enrollmentId).first<{ enrollment_lifecycle: string; package_status: string; balance: number }>();
  assert(row, "TOPPI_TERMINAL_STATE_MISSING");
  return { enrollmentLifecycle: row.enrollment_lifecycle, packageStatus: row.package_status, balance: Number(row.balance) };
}

function addLocalDays(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function replay(method: string, path: string, idempotencyKey: string, body: Record<string, unknown>) {
  return commandReplayEvidence({ method, path, idempotencyKey, body });
}

function requireDataRecord(response: TosLearningResponse, status: number, code: string): Record<string, unknown> {
  assert(response.status === status, `${code}_${response.status}_${JSON.stringify(response.body)}`);
  const body = record(response.body);
  return record(body.data);
}

function record(value: unknown): Record<string, unknown> {
  assert(value !== null && typeof value === "object" && !Array.isArray(value), "EXPECTED_OBJECT");
  return value as Record<string, unknown>;
}
function requireArray(value: unknown, code: string): unknown[] {
  assert(Array.isArray(value), code);
  return value;
}

function canonicalString(value: unknown, code: string): string {
  assert(typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value), code);
  return value;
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

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
