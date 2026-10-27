import { getPlatformProxy } from "wrangler";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { StaffRecordsService } from "../src/modules/workforce/application/staff-records-service";
import { WorkforceShiftOperationsService } from "../src/modules/workforce/application/shift-operations-service";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { parseRhythmKey } from "../src/modules/operating-cycle/domain/operating-cycle";
import type { WorkforcePlanningRequest, WorkforcePlanningResponse } from "../src/transport/workforce/workforce-planning-transport";

interface ProbeEnv {
  DB: D1Database;
  PLANNING: { executePlanningWithStaffPassword(request: WorkforcePlanningRequest, token: string): Promise<WorkforcePlanningResponse> };
  STAFF_PASSWORD: { login(input: { email: string; password: string }): Promise<{ token: string }> };
}
interface BootstrapRow { founder_user_id: string; normalized_email: string }
interface RoleRow { id: string; updated_at: string }
interface UserRow { user_id: string; staff_member_id: string | null; status: string; staff_status: string | null }
interface WeekRow { id: string; center_id: string; start_date: string; end_date: string; rhythm_key: string }
interface CenterRow { id: string; status: "active" | "inactive" }
interface TermRow { id: string; start_date: string; end_date: string }
interface StaffRow { id: string; status: "active" | "inactive" }
interface TemplateRow { id: string; status: "ACTIVE" | "INACTIVE" }

export const PLANNER_PROBE_EMAIL=(process.env.PINO_STAGING_STAFF_EMAIL??"").trim().toLowerCase();
const PLANNER_PROBE_PASSWORD=process.env.PINO_STAGING_STAFF_PASSWORD??"";
const ROLE_KEY = "workforce-planning-staging-probe";
const STAFF_LABEL = "Staging Workforce Planner Probe";
const TEMPLATE_CODE = "staging-workforce-planner";
const CENTER_KEY = "staging-workforce-planning-probe";
const TERM_CODE = "staging-workforce-planning-probe";
const WEEK_CODE = "staging-workforce-planning-probe-week";
const RHYTHM_KEY = parseRhythmKey("STAGING_WORKFORCE_PLANNING_PROBE_WEEK");
const WEEK_START = "2026-08-24";
const WEEK_END = "2026-08-30";
const PERMISSIONS = [
  "bo.operations.view",
  "team.bo.access",
  "workforce.assignment.assign",
  "workforce.plan.view",
  "access.role.view",
  "access.user.view",
  "staff.record.view",
  "staff.record.create",
  "access.user.manage",
  "access.role.assign",
];
const context = createRequestContext("staging");
const platform = await getPlatformProxy<ProbeEnv>({
  configPath: "ops/wrangler.workforce-planning-staging.jsonc",
  remoteBindings: true,
  persist: false,
  envFiles: [],
});

try {
  const db = platform.env.DB;
  const planning = platform.env.PLANNING;
  const passwords = platform.env.STAFF_PASSWORD;
  assert(db && planning && passwords && typeof planning.executePlanningWithStaffPassword === "function" && typeof passwords.login === "function", "STAGING_BINDING_UNAVAILABLE");
  assert(PLANNER_PROBE_EMAIL && PLANNER_PROBE_PASSWORD, "STAGING_STAFF_PASSWORD_REQUIRED");
  await assertStagingRhythmKeys(db);
  await ensurePermissionRegistry(db, context);
  const access = new AccessService(db);

  const bootstrap = await db.prepare(`SELECT founder_user_id,normalized_email FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'`).first<BootstrapRow>();
  assert(bootstrap, "STAGING_FOUNDER_BOOTSTRAP_MISSING");
  const founder: AccessPrincipal = {
    userId: parseCanonicalId<"access_user">(bootstrap.founder_user_id), staffMemberId: null,
    externalProvider: "local_password", externalSubject: "staging-workforce-planning-fixture-operator",
    email: bootstrap.normalized_email,
  };

  const roleId = await ensurePlannerRole(db, access, founder);
  const operator = await ensurePlannerUser(db, access, founder, roleId);
  const login = await passwords.login({email:PLANNER_PROBE_EMAIL,password:PLANNER_PROBE_PASSWORD});
  const week = await ensureSyntheticWeek(db);
  const staffId = await ensureProbeStaff(db, access, founder);
  const templateId = await ensureProbeTemplate(db, access, founder, week.center_id);
  const response = await planning.executePlanningWithStaffPassword({
    method: "GET", path: "weekly", body: { centerId: week.center_id, termWeekId: week.id },
  }, login.token);
  assert(response.status === 200, `PLANNER_PROJECTION_FAILED_${response.status}`);
  const projection = record(record(response.body).data);
  const staff = array(projection.staff);
  const templates = array(projection.templates);
  assert(staff.some((item) => record(item).id === staffId && record(item).displayLabel === STAFF_LABEL), "PROBE_STAFF_NOT_PROJECTED");
  assert(templates.some((item) => record(item).id === templateId && record(item).code === TEMPLATE_CODE), "PROBE_TEMPLATE_NOT_PROJECTED");

  console.log(JSON.stringify({
    status: "PASS", email: PLANNER_PROBE_EMAIL, authentication: "local_password", operatorUserId: operator.userId,
    centerId: week.center_id, termWeekId: week.id, workDate: week.start_date,
    staffMemberId: staffId, shiftTemplateId: templateId,
  }));
} finally {
  await platform.dispose();
}

async function ensurePlannerRole(db: D1Database, access: AccessService, founder: AccessPrincipal): Promise<CanonicalId<"access_role">> {
  const existing = await db.prepare(`SELECT id,updated_at FROM access_roles WHERE role_key=?`).bind(ROLE_KEY).first<RoleRow>();
  if (!existing) return access.createRole(context, founder, {
    roleKey: ROLE_KEY, displayName: "Workforce Planning Staging Probe",
    description: "Synthetic staging-only role for weekly Workforce planning verification", permissionKeys: PERMISSIONS,
  });
  const roleId = parseCanonicalId<"access_role">(existing.id);
  const rows = await db.prepare(`SELECT p.permission_key FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id WHERE rp.role_id=? ORDER BY p.permission_key`).bind(roleId).all<{ permission_key: string }>();
  const current = rows.results.map((row) => row.permission_key).sort();
  if (JSON.stringify(current) !== JSON.stringify([...PERMISSIONS].sort())) {
    await access.updateRole(context, founder, roleId, { permissionKeys: PERMISSIONS, expectedUpdatedAt: existing.updated_at });
  }
  return roleId;
}

async function ensurePlannerUser(db: D1Database, access: AccessService, founder: AccessPrincipal, roleId: CanonicalId<"access_role">) {
  const row=await db.prepare(`SELECT u.id user_id,u.staff_member_id,u.status,w.status staff_status FROM access_staff_password_credentials p JOIN access_users u ON u.id=p.user_id LEFT JOIN workforce_staff_members w ON w.id=u.staff_member_id WHERE p.login_identifier=?`).bind(PLANNER_PROBE_EMAIL).first<UserRow>();
  assert(row && row.status === "active" && row.staff_member_id && row.staff_status === "active", "PLANNER_PROBE_STAFF_UNAVAILABLE");
  const userId=parseCanonicalId<"access_user">(row.user_id),staffMemberId=parseCanonicalId<"staff_member">(row.staff_member_id);
  await access.validatePrincipal({userId,staffMemberId,externalProvider:"local_password",externalSubject:`local-password:${userId}`,email:PLANNER_PROBE_EMAIL});
  const assigned=await db.prepare(`SELECT id FROM access_role_assignments WHERE user_id=? AND role_id=? AND scope_type='GLOBAL' AND scope_id IS NULL AND status='active' LIMIT 1`).bind(userId,roleId).first<{id:string}>();
  if(!assigned) await access.assignRole(context,founder,{userId,roleId,scopeType:"GLOBAL",scopeId:null});
  return {userId,staffMemberId};
}
async function assertStagingRhythmKeys(db: D1Database): Promise<void> {
  // Read-only and pre-mutation: a malformed fixture must never poison the shared bootstrap.
  const rows = await db.prepare("SELECT id,rhythm_key FROM term_weeks ORDER BY id").all<{ id: string; rhythm_key: string }>();
  for (const row of rows.results) {
    try { parseRhythmKey(row.rhythm_key); }
    catch { throw new Error("STAGING_TERM_WEEK_RHYTHM_INVALID:" + row.id); }
  }
}

async function ensureSyntheticWeek(db: D1Database): Promise<WeekRow> {
  const at = new Date().toISOString();
  let center = await db.prepare(`SELECT id,status FROM centers WHERE center_key=?`).bind(CENTER_KEY).first<CenterRow>();
  if (!center) {
    const id = createCanonicalId<"center">();
    await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`)
      .bind(id, CENTER_KEY, "Staging Workforce Planning Probe", at, at).run();
    center = { id, status: "active" };
  } else if (center.status !== "active") {
    await db.prepare(`UPDATE centers SET status='active',updated_at=? WHERE id=?`).bind(at, center.id).run();
    center.status = "active";
  }

  let term = await db.prepare(`SELECT id,start_date,end_date FROM terms WHERE center_id=? AND code=?`).bind(center.id, TERM_CODE).first<TermRow>();
  if (!term) {
    const id = createCanonicalId<"term">();
    await db.prepare(`INSERT INTO terms(id,center_id,code,display_name,start_date,end_date,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)`)
      .bind(id, center.id, TERM_CODE, "Staging Workforce Planning Probe", WEEK_START, WEEK_END, at, at).run();
    term = { id, start_date: WEEK_START, end_date: WEEK_END };
  }
  assert(term.start_date === WEEK_START && term.end_date === WEEK_END, "STAGING_SYNTHETIC_TERM_DRIFT");

  let week = await db.prepare(`SELECT tw.id,t.center_id,tw.start_date,tw.end_date,tw.rhythm_key FROM term_weeks tw JOIN terms t ON t.id=tw.term_id WHERE tw.term_id=? AND tw.code=?`)
    .bind(term.id, WEEK_CODE).first<WeekRow>();
  if (!week) {
    const id = createCanonicalId<"term-week">();
    await db.prepare(`INSERT INTO term_weeks(id,term_id,code,ordinal,start_date,end_date,rhythm_key,created_at,updated_at) VALUES(?,?,?,1,?,?,?,?,?)`)
      .bind(id, term.id, WEEK_CODE, WEEK_START, WEEK_END, RHYTHM_KEY, at, at).run();
    week = { id, center_id: center.id, start_date: WEEK_START, end_date: WEEK_END, rhythm_key: RHYTHM_KEY };
  }
  assert(week.center_id === center.id && week.start_date === WEEK_START && week.end_date === WEEK_END && week.rhythm_key === RHYTHM_KEY, "STAGING_SYNTHETIC_WEEK_DRIFT");
  return week;
}

async function ensureProbeStaff(db: D1Database, access: AccessService, founder: AccessPrincipal): Promise<CanonicalId<"staff_member">> {
  const existing = await db.prepare(`SELECT id,status FROM workforce_staff_members WHERE display_label=? ORDER BY id LIMIT 1`).bind(STAFF_LABEL).first<StaffRow>();
  if (existing) {
    const id = parseCanonicalId<"staff_member">(existing.id);
    if (existing.status !== "active") await new StaffRecordsService(db, staffAuthorizer(access)).setStatus(context, founder, id, "active");
    return id;
  }
  return new StaffRecordsService(db, staffAuthorizer(access)).create(context, founder, { displayLabel: STAFF_LABEL, department: "Staging", roleLabel: "Planner Probe" });
}

function staffAuthorizer(access: AccessService) {
  return { authorize: access.authorize.bind(access), authorizeInternalDirectoryRead: () => Promise.reject(new Error("NOT_USED")) };
}
async function ensureProbeTemplate(db: D1Database, access: AccessService, founder: AccessPrincipal, centerId: string): Promise<CanonicalId<"shift_template">> {
  const existing = await db.prepare(`SELECT id,status FROM workforce_shift_templates WHERE center_id=? AND code=?`).bind(centerId, TEMPLATE_CODE).first<TemplateRow>();
  const shifts = new WorkforceShiftOperationsService(
    db, access,
    { getTermWeekContext: () => Promise.resolve(null) },
    { decide: () => Promise.resolve({ allowed: true }) },
    { getAccessProof: (id) => Promise.resolve({ staffMemberId: id, active: true }) },
  );
  if (existing) {
    const id = parseCanonicalId<"shift_template">(existing.id);
    if (existing.status !== "ACTIVE") await shifts.setShiftTemplateStatus(founder, parseCanonicalId<"center">(centerId), id, "ACTIVE");
    return id;
  }
  const created = await shifts.createShiftTemplate(founder, {
    centerId: parseCanonicalId<"center">(centerId), code: TEMPLATE_CODE,
    displayLabel: "Staging Planner 17:30-21:00", startLocalTime: "17:30", endLocalTime: "21:00",
  });
  return created.id;
}

function record(value: unknown): Record<string, unknown> {
  assert(value !== null && typeof value === "object" && !Array.isArray(value), "EXPECTED_OBJECT");
  return value as Record<string, unknown>;
}
function array(value: unknown): unknown[] { assert(Array.isArray(value), "EXPECTED_ARRAY"); return value; }
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
