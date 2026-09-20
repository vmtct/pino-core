import { getPlatformProxy } from "wrangler";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

interface ProbeEnv { DB: D1Database }
interface BootstrapRow { founder_user_id: string; normalized_email: string }
interface TargetRow { user_id: string; staff_member_id: string | null; user_status: string; staff_status: string | null }
interface RoleRow { id: string; updated_at: string }
interface CenterRow { id: string; status: "active" | "inactive" }
interface TemplateRow { id: string; status: "ACTIVE" | "INACTIVE"; start_local_time: string; end_local_time: string }
interface AssignmentScopeRow { id: string; scope_type: string; scope_id: string | null }

const TARGET_EMAIL = (process.env.PINO_STAGING_STAFF_EMAIL ?? "").trim().toLowerCase();
const ROLE_KEY = "workforce-exception-staging-manager";
const CENTER_KEY = "staging-workforce-exception-probe";
const TEMPLATE_CODE = "staging-workforce-exception-active";
const PERMISSIONS = [
  "team.bo.access",
  "workforce.assignment.assign",
  "staff.timekeeping.record_self",
] as const;
const context = createRequestContext("staging");
const platform = await getPlatformProxy<ProbeEnv>({
  configPath: "ops/wrangler.workforce-planning-staging.jsonc",
  remoteBindings: true,
  persist: false,
  envFiles: [],
});

try {
  const db = platform.env.DB;
  assert(db, "STAGING_DB_BINDING_UNAVAILABLE");
  assert(TARGET_EMAIL, "STAGING_STAFF_EMAIL_REQUIRED");
  await ensurePermissionRegistry(db, context);
  const access = new AccessService(db);
  const bootstrap = await db.prepare(`SELECT founder_user_id,normalized_email FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'`).first<BootstrapRow>();
  assert(bootstrap, "STAGING_FOUNDER_BOOTSTRAP_MISSING");
  const founder: AccessPrincipal = {
    userId: parseCanonicalId<"access_user">(bootstrap.founder_user_id),
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: "workforce-exception-staging-fixture",
    email: bootstrap.normalized_email,
  };
  const target = await db.prepare(`SELECT u.id user_id,u.staff_member_id,u.status user_status,w.status staff_status FROM access_staff_password_credentials p JOIN access_users u ON u.id=p.user_id LEFT JOIN workforce_staff_members w ON w.id=u.staff_member_id WHERE p.login_identifier=?`).bind(TARGET_EMAIL).first<TargetRow>();
  assert(target && target.user_status === "active" && target.staff_member_id && target.staff_status === "active", "STAGING_EXCEPTION_ACTOR_UNAVAILABLE");
  const userId = parseCanonicalId<"access_user">(target.user_id);
  const staffMemberId = parseCanonicalId<"staff_member">(target.staff_member_id);

  const centerId = await ensureCenter(db);
  const roleId = await ensureRole(db, access, founder);
  await ensureCenterScopedRole(db, access, founder, userId, roleId, centerId);
  const fixture = await ensureRuntimeState(db, userId, staffMemberId, centerId);
  console.log(JSON.stringify({ status: "PASS", targetEmail: TARGET_EMAIL, managerUserId: userId, staffMemberId, roleId, centerId, ...fixture }));
} finally {
  await platform.dispose();
}

async function ensureCenter(db: D1Database): Promise<CanonicalId<"center">> {
  const at = new Date().toISOString();
  let center = await db.prepare(`SELECT id,status FROM centers WHERE center_key=?`).bind(CENTER_KEY).first<CenterRow>();
  if (!center) {
    const id = createCanonicalId<"center">();
    await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(id, CENTER_KEY, "Staging Workforce Exception Probe", at, at).run();
    center = { id, status: "active" };
  } else if (center.status !== "active") {
    await db.prepare(`UPDATE centers SET status='active',updated_at=? WHERE id=?`).bind(at, center.id).run();
  }
  return parseCanonicalId<"center">(center.id);
}

async function ensureRole(db: D1Database, access: AccessService, founder: AccessPrincipal): Promise<CanonicalId<"access_role">> {
  const existing = await db.prepare(`SELECT id,updated_at FROM access_roles WHERE role_key=?`).bind(ROLE_KEY).first<RoleRow>();
  if (!existing) return access.createRole(context, founder, {
    roleKey: ROLE_KEY,
    displayName: "Workforce Exception Staging Manager",
    description: "Staging-only Center-scoped authority for the WFM exception Golden Journey",
    permissionKeys: [...PERMISSIONS],
  });
  const roleId = parseCanonicalId<"access_role">(existing.id);
  const rows = await db.prepare(`SELECT p.permission_key FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id WHERE rp.role_id=? ORDER BY p.permission_key`).bind(roleId).all<{ permission_key: string }>();
  const actual = rows.results.map(row => row.permission_key).sort();
  const expected = [...PERMISSIONS].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    await access.updateRole(context, founder, roleId, { permissionKeys: [...PERMISSIONS], expectedUpdatedAt: existing.updated_at });
  }
  return roleId;
}

async function ensureCenterScopedRole(
  db: D1Database,
  access: AccessService,
  founder: AccessPrincipal,
  userId: CanonicalId<"access_user">,
  roleId: CanonicalId<"access_role">,
  centerId: CanonicalId<"center">,
) {
  const active = await db.prepare(`SELECT id,scope_type,scope_id FROM access_role_assignments WHERE user_id=? AND role_id=? AND status='active' ORDER BY assigned_at,id`).bind(userId, roleId).all<AssignmentScopeRow>();
  const exact = active.results.filter(row => row.scope_type === "CENTER" && row.scope_id === centerId);
  const drift = active.results.filter(row => row.scope_type !== "CENTER" || row.scope_id !== centerId);
  assert(drift.length === 0, "STAGING_EXCEPTION_ROLE_SCOPE_DRIFT");
  assert(exact.length <= 1, "STAGING_EXCEPTION_ROLE_ASSIGNMENT_AMBIGUOUS");
  if (!exact.length) await access.assignRole(context, founder, { userId, roleId, scopeType: "CENTER", scopeId: centerId });
}

async function ensureRuntimeState(
  db: D1Database,
  userId: CanonicalId<"access_user">,
  staffMemberId: CanonicalId<"staff_member">,
  centerId: CanonicalId<"center">,
) {
  const now = new Date();
  const at = now.toISOString();
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit", hourCycle: "h23",
  }).formatToParts(now).map(part => [part.type, part.value]));
  const workDate = `${parts.year}-${parts.month}-${parts.day}`;
  const startLocalTime = "00:00";
  const endLocalTime = "23:59";

  let template = await db.prepare(`SELECT id,status,start_local_time,end_local_time FROM workforce_shift_templates WHERE center_id=? AND code=?`).bind(centerId, TEMPLATE_CODE).first<TemplateRow>();
  if (template) {
    assert(template.start_local_time === startLocalTime && template.end_local_time === endLocalTime, "STAGING_EXCEPTION_TEMPLATE_IMMUTABLE_DRIFT");
    if (template.status !== "ACTIVE") {
      await db.prepare(`UPDATE workforce_shift_templates SET status='ACTIVE',updated_at=? WHERE id=?`).bind(at, template.id).run();
      template.status = "ACTIVE";
    }
  } else {
    const id = createCanonicalId<"shift_template">();
    await db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,?,?,?,'ACTIVE',?,?)`).bind(id, centerId, TEMPLATE_CODE, "Staging Exception Full-Day Window", startLocalTime, endLocalTime, at, at).run();
    template = { id, status: "ACTIVE", start_local_time: startLocalTime, end_local_time: endLocalTime };
  }
  await db.prepare(`UPDATE workforce_shift_assignments SET status='CANCELLED',cancelled_by_user_id=?,cancelled_at=?,cancellation_reason='staging fixture reconcile',cancellation_mutation_id=?,updated_at=? WHERE staff_member_id=? AND center_id=? AND work_date=? AND status='ACTIVE'`).bind(userId, at, createCanonicalId<"workforce_mutation">(), at, staffMemberId, centerId, workDate).run();
  await db.prepare(`UPDATE workforce_unscheduled_checkin_requests SET status='CANCELLED',last_mutation_id=?,updated_at=? WHERE staff_member_id=? AND center_id=? AND work_date=? AND status='REQUESTED'`).bind(createCanonicalId<"workforce_mutation">(), at, staffMemberId, centerId, workDate).run();

  return { shiftTemplateId: parseCanonicalId<"shift_template">(template.id), workDate, startLocalTime, endLocalTime };
}

function assert(value: unknown, code: string): asserts value {
  if (!value) throw new Error(code);
}
