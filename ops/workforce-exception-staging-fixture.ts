import { getPlatformProxy } from "wrangler";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

interface ProbeEnv { DB: D1Database }
interface BootstrapRow { founder_user_id: string; normalized_email: string }
interface RoleRow { id: string; display_name: string; role_type: string; status: string; description: string | null }
interface CenterRow { id: string; display_name: string; time_zone: string; status: "active" | "inactive" }
interface OwnershipRow { canonical_id: string; entity_kind: string; metadata_json: string | null }
interface TemplateRow { id: string; status: "ACTIVE" | "INACTIVE"; start_local_time: string; end_local_time: string }
interface AssignmentScopeRow { id: string; role_id: string; scope_type: string; scope_id: string | null }
interface CredentialMaterialRow {
  user_id: string;
  password_hash: string;
  password_salt: string;
  kdf: "PBKDF2_SHA256";
  iterations: number;
  pepper_version: number;
}
interface DedicatedActorRow {
  user_id: string;
  staff_member_id: string | null;
  user_status: string;
  staff_status: string | null;
  staff_display_label: string | null;
  staff_email: string | null;
  staff_role_label: string | null;
  password_hash: string;
  password_salt: string;
  kdf: "PBKDF2_SHA256";
  iterations: number;
  pepper_version: number;
}

const SOURCE_EMAIL = (process.env.PINO_STAGING_STAFF_EMAIL ?? "").trim().toLowerCase();
export const WFM_EXCEPTION_EMAIL = "workforce-exception-staging-probe@pino.invalid";
const STAFF_LABEL = "Staging Workforce Exception Probe";
const STAFF_ROLE_LABEL = "STAGING_WFM_EXCEPTION_FIXTURE_V1";
const ROLE_KEY = "workforce-exception-staging-manager";
const CENTER_KEY = "staging-workforce-exception-probe";
const TEMPLATE_CODE = "staging-workforce-exception-active";
const FIXTURE_SOURCE_SYSTEM = "PINO_STAGING_FIXTURE";
const FIXTURE_SOURCE_SCOPE = "WFM_EXCEPTION_V1";
const CENTER_DISPLAY_NAME = "Staging Workforce Exception Probe";
const ROLE_DISPLAY_NAME = "Workforce Exception Staging Manager";
const ROLE_DESCRIPTION = "STAGING_WFM_EXCEPTION_FIXTURE_V1: Center-scoped authority for the WFM exception Golden Journey";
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
  assert(SOURCE_EMAIL, "STAGING_SOURCE_EMAIL_REQUIRED");
  assert(SOURCE_EMAIL !== WFM_EXCEPTION_EMAIL, "STAGING_EXCEPTION_SOURCE_TARGET_ALIAS");
  assertSafeMutationWindow();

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

  const centerId = await ensureCenter(db, founder.userId);
  const roleId = await ensureRole(db, founder.userId);
  const actor = await ensureDedicatedActor(db);
  await ensureDedicatedActorAuthority(db, access, founder, actor.userId, roleId, centerId);
  const fixture = await ensureRuntimeState(db, actor.userId, actor.staffMemberId, centerId);

  console.log(JSON.stringify({
    status: "PASS",
    targetEmail: WFM_EXCEPTION_EMAIL,
    managerUserId: actor.userId,
    staffMemberId: actor.staffMemberId,
    roleId,
    centerId,
    ...fixture,
  }));
} finally {
  await platform.dispose();
}

function currentHoChiMinhMinute(): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date()).map(part => [part.type, part.value]));
  return `${parts.hour}:${parts.minute}`;
}

function assertSafeMutationWindow() {
  const minute = currentHoChiMinhMinute();
  assert(!(minute >= "23:30" && minute <= "23:59"), "STAGING_EXCEPTION_UNSAFE_MUTATION_WINDOW");
}

async function readOwnership(db: D1Database, legacyId: string): Promise<OwnershipRow | null> {
  return db.prepare(`SELECT canonical_id,entity_kind,metadata_json FROM legacy_id_mappings WHERE source_system=? AND source_scope=? AND legacy_id=?`).bind(FIXTURE_SOURCE_SYSTEM, FIXTURE_SOURCE_SCOPE, legacyId).first<OwnershipRow>();
}

function ownershipMetadata(resource: "center" | "access_role") {
  return JSON.stringify({ fixture: FIXTURE_SOURCE_SCOPE, resource });
}

async function ensureCenter(db: D1Database, founderUserId: CanonicalId<"access_user">): Promise<CanonicalId<"center">> {
  const legacyId = `center:${CENTER_KEY}`;
  const [center, ownership] = await Promise.all([
    db.prepare(`SELECT id,display_name,time_zone,status FROM centers WHERE center_key=?`).bind(CENTER_KEY).first<CenterRow>(),
    readOwnership(db, legacyId),
  ]);
  if (center || ownership) {
    assert(center && ownership, "STAGING_EXCEPTION_CENTER_OWNERSHIP_INCOMPLETE");
    assert(ownership.canonical_id === center.id && ownership.entity_kind === "center" && ownership.metadata_json === ownershipMetadata("center"), "STAGING_EXCEPTION_CENTER_OWNERSHIP_DRIFT");
    assert(center.display_name === CENTER_DISPLAY_NAME && center.time_zone === "Asia/Ho_Chi_Minh" && center.status === "active", "STAGING_EXCEPTION_CENTER_RESOURCE_DRIFT");
    return parseCanonicalId<"center">(center.id);
  }

  const at = new Date().toISOString();
  const id = createCanonicalId<"center">();
  const mappingId = createCanonicalId();
  assertSafeMutationWindow();
  await db.batch([
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(id, CENTER_KEY, CENTER_DISPLAY_NAME, at, at),
    db.prepare(`INSERT INTO legacy_id_mappings(id,source_system,source_scope,legacy_id,entity_kind,canonical_id,created_at,created_by,metadata_json) VALUES(?,?,?,?,?,?,?,?,?)`).bind(mappingId, FIXTURE_SOURCE_SYSTEM, FIXTURE_SOURCE_SCOPE, legacyId, "center", id, at, founderUserId, ownershipMetadata("center")),
  ]);
  return id;
}

async function ensureRole(db: D1Database, founderUserId: CanonicalId<"access_user">): Promise<CanonicalId<"access_role">> {
  const legacyId = `role:${ROLE_KEY}`;
  const [existing, ownership, permissionRows] = await Promise.all([
    db.prepare(`SELECT id,display_name,role_type,status,description FROM access_roles WHERE role_key=?`).bind(ROLE_KEY).first<RoleRow>(),
    readOwnership(db, legacyId),
    db.prepare(`SELECT id,permission_key FROM access_permissions WHERE permission_key IN (?,?,?) ORDER BY permission_key`).bind(...PERMISSIONS).all<{ id: string; permission_key: string }>(),
  ]);
  assert(permissionRows.results.length === PERMISSIONS.length, "STAGING_EXCEPTION_PERMISSION_REGISTRY_INCOMPLETE");

  if (existing || ownership) {
    assert(existing && ownership, "STAGING_EXCEPTION_ROLE_OWNERSHIP_INCOMPLETE");
    assert(ownership.canonical_id === existing.id && ownership.entity_kind === "access_role" && ownership.metadata_json === ownershipMetadata("access_role"), "STAGING_EXCEPTION_ROLE_OWNERSHIP_DRIFT");
    assert(existing.display_name === ROLE_DISPLAY_NAME && existing.role_type === "custom" && existing.status === "active" && existing.description === ROLE_DESCRIPTION, "STAGING_EXCEPTION_ROLE_RESOURCE_DRIFT");
    const rows = await db.prepare(`SELECT p.permission_key FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id WHERE rp.role_id=? ORDER BY p.permission_key`).bind(existing.id).all<{ permission_key: string }>();
    const actual = rows.results.map(row => row.permission_key).sort();
    const expected = [...PERMISSIONS].sort();
    assert(JSON.stringify(actual) === JSON.stringify(expected), "STAGING_EXCEPTION_ROLE_PERMISSION_DRIFT");
    return parseCanonicalId<"access_role">(existing.id);
  }

  const at = new Date().toISOString();
  const id = createCanonicalId<"access_role">();
  const mappingId = createCanonicalId();
  const permissionByKey = new Map(permissionRows.results.map(row => [row.permission_key, row.id]));
  assertSafeMutationWindow();
  await db.batch([
    db.prepare(`INSERT INTO access_roles(id,role_key,display_name,role_type,status,description,created_at,updated_at,archived_at) VALUES(?,?,?,'custom','active',?,?,?,NULL)`).bind(id, ROLE_KEY, ROLE_DISPLAY_NAME, ROLE_DESCRIPTION, at, at),
    ...PERMISSIONS.map(key => db.prepare(`INSERT INTO access_role_permissions(role_id,permission_id,granted_at) VALUES(?,?,?)`).bind(id, permissionByKey.get(key), at)),
    db.prepare(`INSERT INTO legacy_id_mappings(id,source_system,source_scope,legacy_id,entity_kind,canonical_id,created_at,created_by,metadata_json) VALUES(?,?,?,?,?,?,?,?,?)`).bind(mappingId, FIXTURE_SOURCE_SYSTEM, FIXTURE_SOURCE_SCOPE, legacyId, "access_role", id, at, founderUserId, ownershipMetadata("access_role")),
  ]);
  return id;
}

async function ensureDedicatedActor(db: D1Database): Promise<{ userId: CanonicalId<"access_user">; staffMemberId: CanonicalId<"staff_member"> }> {
  const source = await db.prepare(`SELECT user_id,password_hash,password_salt,kdf,iterations,pepper_version FROM access_staff_password_credentials WHERE login_identifier=?`).bind(SOURCE_EMAIL).first<CredentialMaterialRow>();
  assert(source, "STAGING_SOURCE_CREDENTIAL_UNAVAILABLE");
  const at = new Date().toISOString();

  let target = await db.prepare(`SELECT u.id user_id,u.staff_member_id,u.status user_status,w.status staff_status,w.display_label staff_display_label,w.email staff_email,w.role_label staff_role_label,p.password_hash,p.password_salt,p.kdf,p.iterations,p.pepper_version
    FROM access_staff_password_credentials p
    JOIN access_users u ON u.id=p.user_id
    LEFT JOIN workforce_staff_members w ON w.id=u.staff_member_id
    WHERE p.login_identifier=?`).bind(WFM_EXCEPTION_EMAIL).first<DedicatedActorRow>();

  if (!target) {
    const staffMemberId = createCanonicalId<"staff_member">();
    const userId = createCanonicalId<"access_user">();
    assertSafeMutationWindow();
    await db.batch([
      db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,role_label,created_at,updated_at) VALUES(?,?,'active',?,?,?,?)`).bind(staffMemberId, STAFF_LABEL, WFM_EXCEPTION_EMAIL, STAFF_ROLE_LABEL, at, at),
      db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId, staffMemberId, at, at),
      db.prepare(`INSERT INTO access_staff_password_credentials(user_id,login_identifier,password_hash,password_salt,kdf,iterations,pepper_version,failed_attempt_count,locked_until,configured_at,updated_at,version)
        VALUES(?,?,?,?,?,?,?,0,NULL,?,?,1)`).bind(userId, WFM_EXCEPTION_EMAIL, source.password_hash, source.password_salt, source.kdf, source.iterations, source.pepper_version, at, at),
    ]);
    target = {
      user_id: userId,
      staff_member_id: staffMemberId,
      user_status: "active",
      staff_status: "active",
      staff_display_label: STAFF_LABEL,
      staff_email: WFM_EXCEPTION_EMAIL,
      staff_role_label: STAFF_ROLE_LABEL,
      password_hash: source.password_hash,
      password_salt: source.password_salt,
      kdf: source.kdf,
      iterations: source.iterations,
      pepper_version: source.pepper_version,
    };
  }

  assert(target.user_status === "active" && target.staff_member_id && target.staff_status === "active", "STAGING_EXCEPTION_DEDICATED_ACTOR_INVALID");
  assert(target.user_id !== source.user_id, "STAGING_EXCEPTION_SOURCE_TARGET_ALIAS");
  assert(target.staff_display_label === STAFF_LABEL && target.staff_email?.trim().toLowerCase() === WFM_EXCEPTION_EMAIL && target.staff_role_label === STAFF_ROLE_LABEL, "STAGING_EXCEPTION_DEDICATED_ACTOR_OWNERSHIP_DRIFT");
  const userId = parseCanonicalId<"access_user">(target.user_id);
  const staffMemberId = parseCanonicalId<"staff_member">(target.staff_member_id);

  const materialDrift =
    target.password_hash !== source.password_hash ||
    target.password_salt !== source.password_salt ||
    target.kdf !== source.kdf ||
    target.iterations !== source.iterations ||
    target.pepper_version !== source.pepper_version;

  if (materialDrift) {
    assertSafeMutationWindow();
    await db.batch([
      db.prepare(`UPDATE access_staff_password_credentials
        SET password_hash=?,password_salt=?,kdf=?,iterations=?,pepper_version=?,failed_attempt_count=0,locked_until=NULL,updated_at=?,version=version+1
        WHERE user_id=?`).bind(source.password_hash, source.password_salt, source.kdf, source.iterations, source.pepper_version, at, userId),
      db.prepare(`UPDATE access_staff_sessions
        SET revoked_at=?,revocation_reason='staging credential material reconciled',version=version+1
        WHERE user_id=? AND revoked_at IS NULL`).bind(at, userId),
    ]);
  }

  return { userId, staffMemberId };
}

async function ensureDedicatedActorAuthority(
  db: D1Database,
  access: AccessService,
  founder: AccessPrincipal,
  userId: CanonicalId<"access_user">,
  roleId: CanonicalId<"access_role">,
  centerId: CanonicalId<"center">,
) {
  const active = await db.prepare(`SELECT id,role_id,scope_type,scope_id FROM access_role_assignments WHERE user_id=? AND status='active' ORDER BY created_at,id`).bind(userId).all<AssignmentScopeRow>();
  const exact = active.results.filter(row => row.role_id === roleId && row.scope_type === "CENTER" && row.scope_id === centerId);
  const drift = active.results.filter(row => row.role_id !== roleId || row.scope_type !== "CENTER" || row.scope_id !== centerId);
  assert(drift.length === 0, "STAGING_EXCEPTION_DEDICATED_ACTOR_AUTHORITY_DRIFT");
  assert(exact.length <= 1, "STAGING_EXCEPTION_ROLE_ASSIGNMENT_AMBIGUOUS");
  if (!exact.length) {
    assertSafeMutationWindow();
    await access.assignRole(context, founder, { userId, roleId, scopeType: "CENTER", scopeId: centerId });
  }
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
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now).map(part => [part.type, part.value]));
  const workDate = `${parts.year}-${parts.month}-${parts.day}`;
  const startLocalTime = "00:00";
  const endLocalTime = "23:59";

  let template = await db.prepare(`SELECT id,status,start_local_time,end_local_time FROM workforce_shift_templates WHERE center_id=? AND code=?`).bind(centerId, TEMPLATE_CODE).first<TemplateRow>();
  if (template) {
    assert(template.start_local_time === startLocalTime && template.end_local_time === endLocalTime, "STAGING_EXCEPTION_TEMPLATE_IMMUTABLE_DRIFT");
    if (template.status !== "ACTIVE") {
      assertSafeMutationWindow();
      await db.prepare(`UPDATE workforce_shift_templates SET status='ACTIVE',updated_at=? WHERE id=?`).bind(at, template.id).run();
      template.status = "ACTIVE";
    }
  } else {
    const id = createCanonicalId<"shift_template">();
    assertSafeMutationWindow();
    await db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,?,?,?,'ACTIVE',?,?)`).bind(id, centerId, TEMPLATE_CODE, "Staging Exception Full-Day Window", startLocalTime, endLocalTime, at, at).run();
    template = { id, status: "ACTIVE", start_local_time: startLocalTime, end_local_time: endLocalTime };
  }

  assertSafeMutationWindow();
  await db.prepare(`UPDATE workforce_shift_assignments SET status='CANCELLED',cancelled_by_user_id=?,cancelled_at=?,cancellation_reason='staging fixture reconcile',cancellation_mutation_id=?,updated_at=? WHERE staff_member_id=? AND center_id=? AND work_date=? AND status='ACTIVE'`).bind(userId, at, createCanonicalId<"workforce_mutation">(), at, staffMemberId, centerId, workDate).run();
  // This actor/Center/date tuple is owned exclusively by this staging fixture.
  // Remove prior same-day exception state after cancelling its assignment so a replay
  // deterministically starts from NO_ELIGIBLE_ASSIGNMENT instead of stale APPROVED history.
  assertSafeMutationWindow();
  await db.prepare(`DELETE FROM workforce_unscheduled_checkin_requests WHERE staff_member_id=? AND center_id=? AND work_date=?`).bind(staffMemberId, centerId, workDate).run();

  return { shiftTemplateId: parseCanonicalId<"shift_template">(template.id), workDate, startLocalTime, endLocalTime };
}

function assert(value: unknown, code: string): asserts value {
  if (!value) throw new Error(code);
}
