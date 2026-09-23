import { writeFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import type { BoAccessRequest, BoAccessResponse } from "../src/transport/bo/bo-transport";
import { parseParentPinIssue } from "./piner-open-studio-live-staging-guards";

interface ProbeEnv {
  DB: D1Database;
  BO_ACCESS: { executeWithStaffPassword(request: BoAccessRequest, token: string): Promise<BoAccessResponse> };
  STAFF_PASSWORD: { login(input: { email: string; password: string }): Promise<{ token: string }> };
}
interface BootstrapRow { founder_user_id: string; normalized_email: string }
interface UserRow { user_id: string; staff_member_id: string | null; status: string }
interface RoleRow { id: string; status: string }
interface PermissionRow { permission_key: string }
interface AssignmentRow { id: string; scope_type: string; scope_id: string | null }

const operatorEmail = (process.env.PINO_STAGING_STAFF_EMAIL ?? "").trim().toLowerCase();
const operatorPassword = process.env.PINO_STAGING_STAFF_PASSWORD ?? "";
const authFile = (process.env.PINER_STAGING_AUTH_FILE ?? "").trim();
const ROLE_KEY = "piner-open-studio-live-staging-probe";
const ROLE_PERMISSIONS = ["team.bo.access", "identity.parent_pin.manage"] as const;
const context = createRequestContext("staging");

const platform = await getPlatformProxy<ProbeEnv>({
  configPath: "ops/wrangler.workforce-onboarding-staging.jsonc",
  remoteBindings: true,
  persist: false,
  envFiles: [],
});

assert(operatorEmail.length > 0, "PINER_STAGING_OPERATOR_EMAIL_REQUIRED");
assert(authFile.length > 0, "PINER_STAGING_AUTH_FILE_REQUIRED");

try {
  const db = platform.env.DB;
  const bo = platform.env.BO_ACCESS;
  const passwords = platform.env.STAFF_PASSWORD;
  assert(db && bo && passwords, "PINER_STAGING_BINDING_UNAVAILABLE");
  await ensurePermissionRegistry(db, context);

  const bootstrap = await db.prepare(
    "SELECT founder_user_id,normalized_email FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'",
  ).first<BootstrapRow>();
  assert(bootstrap, "PINER_STAGING_FOUNDER_BOOTSTRAP_MISSING");
  const founder: AccessPrincipal = {
    userId: parseCanonicalId<"access_user">(bootstrap.founder_user_id),
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: "piner-open-studio-live-staging-fixture",
    email: bootstrap.normalized_email,
  };

  const access = new AccessService(db);
  const roleId = await ensureRole(db, access, founder);
  const userId = await ensureOperator(db, access);
  await ensureAssignment(db, access, founder, userId, roleId);

  const staffSession = await passwords.login({ email: operatorEmail, password: operatorPassword });

  const fixture = await seedJourney(db, founder.userId);
  const pinResponse = await bo.executeWithStaffPassword({
    method: "POST",
    path: `identity/parents/${fixture.parentUserId}/pin/issue-initial`,
    body: {},
  }, staffSession.token);
  const pin = parseParentPinIssue(pinResponse);

  writeFileSync(authFile, JSON.stringify({
    phone: fixture.phone,
    temporaryPin: pin.temporaryPin,
    studentId: fixture.studentId,
    passId: fixture.passId,
    listingId: fixture.listingId,
  }), { encoding: "utf8", mode: 0o600 });

  console.log(JSON.stringify({
    status: "PASS",
    studentId: fixture.studentId,
    parentUserId: fixture.parentUserId,
    passId: fixture.passId,
    listingId: fixture.listingId,
    pinCredentialVersion: pin.credentialVersion,
    pinExpiresAt: pin.expiresAt,
  }));
 } finally {
  await platform.dispose();
}

async function ensureRole(
  db: D1Database,
  access: AccessService,
  founder: AccessPrincipal,
): Promise<CanonicalId<"access_role">> {
  const existing = await db.prepare("SELECT id,status FROM access_roles WHERE role_key=?")
    .bind(ROLE_KEY).first<RoleRow>();
  if (!existing) return access.createRole(context, founder, {
    roleKey: ROLE_KEY,
    displayName: "Piner Open Studio Live Staging Probe",
    description: "Synthetic staging-only Parent PIN authority for live Piner Open Studio evidence",
    permissionKeys: [...ROLE_PERMISSIONS],
  });
  assert(existing.status === "active", "PINER_STAGING_ROLE_INACTIVE");
  const rows = await db.prepare(`SELECT p.permission_key FROM access_role_permissions rp
    JOIN access_permissions p ON p.id=rp.permission_id WHERE rp.role_id=? ORDER BY p.permission_key`)
    .bind(existing.id).all<PermissionRow>();
  assert(JSON.stringify(rows.results.map(row => row.permission_key).sort()) === JSON.stringify([...ROLE_PERMISSIONS].sort()),
    "PINER_STAGING_ROLE_PERMISSION_DRIFT");
  return parseCanonicalId<"access_role">(existing.id);
}

async function ensureOperator(db: D1Database, access: AccessService): Promise<CanonicalId<"access_user">> {
  const row = await db.prepare(`SELECT u.id user_id,u.staff_member_id,u.status
    FROM access_staff_password_credentials p JOIN access_users u ON u.id=p.user_id
    WHERE p.login_identifier=?`).bind(operatorEmail).first<UserRow>();
  assert(row && row.status === "active", "PINER_STAGING_OPERATOR_UNAVAILABLE");
  const userId = parseCanonicalId<"access_user">(row.user_id);
  await access.validatePrincipal({
    userId,
    staffMemberId: row.staff_member_id ? parseCanonicalId<"staff_member">(row.staff_member_id) : null,
    externalProvider: "local_password",
    externalSubject: `local-password:${userId}`,
    email: operatorEmail,
  });
  return userId;
}

async function ensureAssignment(
  db: D1Database,
  access: AccessService,
  founder: AccessPrincipal,
  userId: CanonicalId<"access_user">,
  roleId: CanonicalId<"access_role">,
): Promise<void> {
  const rows = await db.prepare(`SELECT id,scope_type,scope_id FROM access_role_assignments
    WHERE user_id=? AND role_id=? AND status='active' ORDER BY created_at,id`)
    .bind(userId, roleId).all<AssignmentRow>();
  assert(rows.results.length <= 1, "PINER_STAGING_ROLE_ASSIGNMENT_DUPLICATE");
  if (rows.results[0]) {
    assert(rows.results[0].scope_type === "GLOBAL" && rows.results[0].scope_id === null,
      "PINER_STAGING_ROLE_ASSIGNMENT_DRIFT");
    return;
  }
  await access.assignRole(context, founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
}

async function seedJourney(db: D1Database, founderUserId: CanonicalId<"access_user">) {
  const atDate = new Date();
  const at = atDate.toISOString();
  const pastStart = new Date(atDate.getTime() - 86_400_000);
  const pastEnd = new Date(pastStart.getTime() + 5_400_000);
  const futureStart = new Date(atDate.getTime() + 172_800_000);
  const futureEnd = new Date(futureStart.getTime() + 5_400_000);
  const validityStart = new Date(atDate.getTime() - 3_600_000).toISOString();
  const validityEnd = new Date(atDate.getTime() + 30 * 86_400_000).toISOString();

  const centerId = createCanonicalId<"center">();
  const pathId = createCanonicalId<"path_program">();
  const syllabusId = createCanonicalId<"syllabus">();
  const studentId = createCanonicalId<"student_profile">();
  const parentUserId = createCanonicalId<"parent_user">();
  const contactId = createCanonicalId();
  const guardianId = createCanonicalId();
  const historySessionId = createCanonicalId<"session">();
  const historyParticipationId = createCanonicalId();
  const historyAttendanceId = createCanonicalId();
  const houseMembershipId = createCanonicalId<"house_membership">();
  const futureSessionId = createCanonicalId<"session">();
  const listingId = createCanonicalId<"open_studio_listing">();
  const monthlyStreamId = createCanonicalId<"policy_stream">();
  const monthlyPolicyVersion = createCanonicalId<"policy_version">();
  const cancellationStreamId = createCanonicalId<"policy_stream">();
  const cancellationPolicyVersion = createCanonicalId<"policy_version">();
  const passId = createCanonicalId<"open_studio_pass">();
  const phone = `+8491${String(Date.now()).slice(-7)}`;
  const suffix = studentId.slice(-8);
  const periodKey = hcmMonth(atDate);

  await db.batch([
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at)
      VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId, `piner-live-${suffix}`, "Piner Live Staging", at, at),
    db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version)
      VALUES(?,?,?,'ACTIVE',?,?,1)`).bind(pathId, `piner-live-${suffix}`, "Piner Live Staging", at, at),
    db.prepare(`INSERT INTO syllabi(id,path_program_id,title,publication_status,sort_order,version,created_at,updated_at)
      VALUES(?,?,?,'PUBLISHED',0,1,?,?)`).bind(syllabusId, pathId, "Open Studio Live Staging", at, at),
    db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version)
      VALUES(?,?,2018,6,'YEAR_MONTH','ACTIVE',?,?,1)`).bind(studentId, "Piner Live Staging", at, at),
    db.prepare(`INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version)
      VALUES(?,?,'ACTIVE',?,?,1)`).bind(parentUserId, "Piner Live Staging Parent", at, at),
    db.prepare(`INSERT INTO parent_contact_identifiers(id,parent_user_id,identifier_type,normalized_value,is_primary,verified_at,created_at,retired_at)
      VALUES(?,?,'PHONE',?,1,?,?,NULL)`).bind(contactId, parentUserId, phone, at, at),
    db.prepare(`INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version)
      VALUES(?,?,?,'PARENT',1,'ACTIVE',?,?,?,1)`).bind(guardianId, studentId, parentUserId, validityStart, at, at),
    sessionInsert(historySessionId, centerId, pathId, founderUserId, pastStart, pastEnd, at),
    sessionInsert(futureSessionId, centerId, pathId, founderUserId, futureStart, futureEnd, at),
  ]);

  await db.batch([
    db.prepare(`INSERT INTO session_participations(id,student_profile_id,session_id,participation_basis,commercial_consequence,
      authorized_by_user_id,authorization_reason,settled_at,created_at)
      VALUES(?,?,?,'AUTHORIZED_EXCEPTION','NO_SERVICE_UNIT',?,'Synthetic staging membership',?,?)`)
      .bind(historyParticipationId, studentId, historySessionId, founderUserId, pastEnd.toISOString(), at),
    db.prepare(`INSERT INTO attendance_records(id,session_participation_id,status,recorded_at,recorded_by_user_id,created_at,updated_at,version)
      VALUES(?,?,'PRESENT',?,?,?,?,1)`).bind(historyAttendanceId, historyParticipationId, pastEnd.toISOString(), founderUserId, at, at),
    db.prepare(`INSERT INTO house_memberships(id,student_id,joined_at,source_attendance_id,created_at)
      VALUES(?,?,?,?,?)`).bind(houseMembershipId, studentId, pastEnd.toISOString(), historyAttendanceId, at),
    db.prepare(`INSERT INTO open_studio_listings(id,session_id,syllabus_id,experience_type,status,published_at,created_at,updated_at,version)
      VALUES(?,?,?,'KHAM_PHA','PUBLISHED',?,?,?,2)`).bind(listingId, futureSessionId, syllabusId, at, at, at),
  ]);

  const monthlyPayload = JSON.stringify({
    quantityPerPath: 1,
    periodKind: "CALENDAR_MONTH",
    carryForwardPeriods: 1,
    allowedParticipantModes: ["OWNER"],
    allowedExperienceTypes: ["KHAM_PHA"],
  });
  const cancellationPayload = JSON.stringify({ passReleaseCutoffMinutesBeforeStart: 60 });
  await db.batch([
    policyStreamInsert(monthlyStreamId, "monthly_path_pass.v1", centerId, founderUserId, at),
    policyVersionInsert(monthlyPolicyVersion, monthlyStreamId, monthlyPayload, founderUserId, validityStart, at),
    policyStreamInsert(cancellationStreamId, "cancellation.v1", centerId, founderUserId, at),
    policyVersionInsert(cancellationPolicyVersion, cancellationStreamId, cancellationPayload, founderUserId, validityStart, at),
    db.prepare(`INSERT INTO open_studio_passes(id,pass_class,house_membership_id,owner_student_profile_id,path_program_id,
      issuance_center_id,issuance_period_key,issuance_ordinal,issued_at,valid_from,valid_until_exclusive,issuance_policy_version_id,created_at)
      VALUES(?,'MONTHLY_PATH',?,?,?,?,?,1,?,?,?,?,?)`)
      .bind(passId, houseMembershipId, studentId, pathId, centerId, periodKey, at, validityStart, validityEnd, monthlyPolicyVersion, at),
  ]);

  return { phone, studentId, parentUserId, passId, listingId };
}

function sessionInsert(
  id: CanonicalId<"session">,
  centerId: CanonicalId<"center">,
  pathId: CanonicalId<"path_program">,
  founderUserId: CanonicalId<"access_user">,
  start: Date,
  end: Date,
  createdAt: string,
): D1PreparedStatement {
  const localDate = hcmDate(start);
  const startLocal = `${localDate}T${hcmTime(start)}`;
  const endLocal = `${hcmDate(end)}T${hcmTime(end)}`;
  return platform.env.DB.prepare(`INSERT INTO sessions(id,center_id,path_program_id,local_date,scheduled_starts_local,scheduled_ends_local,
    scheduled_starts_at,scheduled_ends_at,time_zone,calendar_provenance_json,status,version,created_by_user_id,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,'Asia/Ho_Chi_Minh','[]','SCHEDULED',1,?,?,?)`)
    .bind(id, centerId, pathId, localDate, startLocal, endLocal, start.toISOString(), end.toISOString(), founderUserId, createdAt, createdAt);
}

function policyStreamInsert(
  id: CanonicalId<"policy_stream">,
  key: string,
  centerId: CanonicalId<"center">,
  founderUserId: CanonicalId<"access_user">,
  at: string,
): D1PreparedStatement {
  return platform.env.DB.prepare(`INSERT INTO policy_streams(id,domain,policy_key,target_type,target_id,revision,created_at,created_by_user_id)
    VALUES(?,'open_studio',?,'CENTER',?,1,?,?)`).bind(id, key, centerId, at, founderUserId);
}

function policyVersionInsert(
  id: CanonicalId<"policy_version">,
  streamId: CanonicalId<"policy_stream">,
  payload: string,
  founderUserId: CanonicalId<"access_user">,
  effectiveFrom: string,
  at: string,
): D1PreparedStatement {
  return platform.env.DB.prepare(`INSERT INTO policy_versions(id,stream_id,version,stored_state,effective_from,effective_until,payload_json,
    created_by_user_id,created_at,change_reason,publish_mutation_id)
    VALUES(?,?,1,'PUBLISHED',?,NULL,?,?,?,'Synthetic Piner Open Studio live staging evidence',?)`)
    .bind(id, streamId, effectiveFrom, payload, founderUserId, at, createCanonicalId());
}

function hcmDate(value: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(value);
}
function hcmTime(value: Date): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(value).map(part => [part.type, part.value]));
  return `${parts.hour}:${parts.minute}`;
}
function hcmMonth(value: Date): string {
  return hcmDate(value).slice(0, 7);
}
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
