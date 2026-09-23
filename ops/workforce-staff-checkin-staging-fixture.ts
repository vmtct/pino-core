import { createD1RestDatabase } from "./d1-rest-database";
import { createPolicyDefinitionRegistry } from "../src/app/policy-definition-registry";
import { createRequestContext } from "../src/app/request-context";
import { StaffPinoriaIdentityService } from "../src/app/staff-pinoria-identity-service";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { PolicyService } from "../src/modules/policy-center/application/policy-service";
import { WORKFORCE_TIMEKEEPING_POLICY } from "../src/modules/workforce/domain/policy";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { commandReplayEvidence } from "../src/transport/command-replay-evidence";
import { assertDedicatedActorAuthorityIsolated, assertFixtureRoleExclusiveToActor } from "./workforce-staff-checkin-staging-guards";

interface BootstrapRow { founder_user_id: string; normalized_email: string }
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
interface CenterRow { id: string; display_name: string; time_zone: string; status: string }
interface OwnershipRow { canonical_id: string; entity_kind: string; metadata_json: string | null }
interface RoleRow { id: string; display_name: string; role_type: string; status: string; description: string | null }
interface RoleAssignmentRow { id: string; role_id: string; scope_type: string; scope_id: string | null }
interface TemplateRow { id: string; status: string; start_local_time: string; end_local_time: string }
interface AssignmentRow { id: string; shift_template_id: string }
interface PolicyStreamRow { id: string; revision: number }
interface PolicyVersionRow { id: string; stored_state: "DRAFT" | "PUBLISHED"; effective_from: string | null; effective_until: string | null; payload_json: string }
interface PermissionRow { id: string; permission_key: string }

const SOURCE_EMAIL = (process.env.PINO_STAGING_STAFF_EMAIL ?? "").trim().toLowerCase();
export const WFM_STAFF_CHECKIN_EMAIL = "workforce-staff-checkin-staging-probe@pino.invalid";
const STAFF_LABEL = "Staging Workforce Staff Check-In Probe";
const STAFF_ROLE_LABEL = "STAGING_WFM_STAFF_CHECKIN_FIXTURE_V1";
const ACCOUNT_ID = "952c3c8a236f8e4cbcf6ee10b86ad70c";
const DATABASE_ID = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const CENTER_KEY = "staging-workforce-staff-checkin-probe";
const CENTER_DISPLAY_NAME = "Staging Workforce Staff Check-In Probe";
const ROLE_KEY = "workforce-staff-checkin-staging-staff";
const ROLE_DISPLAY_NAME = "Workforce Staff Check-In Staging Staff";
const ROLE_DESCRIPTION = "STAGING_WFM_STAFF_CHECKIN_FIXTURE_V1: Center-scoped authority for GJ-WFM-STAFF-CHECKIN-01";
const TEMPLATE_CODE = "staging-workforce-staff-checkin-active";
const FIXTURE_SOURCE_SYSTEM = "PINO_STAGING_FIXTURE";
const FIXTURE_SOURCE_SCOPE = "WFM_STAFF_CHECKIN_V1";
const POLICY_EFFECTIVE_FROM = "2026-09-20T17:00:00.000Z";
const REQUIRED_PERMISSIONS = ["staff.profile.view_self", "staff.schedule.view_self", "staff.timekeeping.view_self", "staff.timekeeping.record_self"] as const;
const context = createRequestContext("staging");

const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
assert(token, "CLOUDFLARE_API_TOKEN_UNAVAILABLE");
assert(SOURCE_EMAIL, "STAGING_SOURCE_EMAIL_REQUIRED");
assertSafeMutationWindow();

const db = createD1RestDatabase({ accountId: ACCOUNT_ID, databaseId: DATABASE_ID, token });
await ensurePermissionRegistry(db, context);
const bootstrap = await db.prepare(`SELECT founder_user_id,normalized_email FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'`).first<BootstrapRow>();
assert(bootstrap, "STAGING_FOUNDER_BOOTSTRAP_MISSING");
const founder: AccessPrincipal = {
  userId: parseCanonicalId<"access_user">(bootstrap.founder_user_id),
  staffMemberId: null,
  externalProvider: "local_password",
  externalSubject: "workforce-staff-checkin-staging-fixture",
  email: bootstrap.normalized_email,
};
const centerId = await ensureCenter(db, founder.userId);
const actor = await ensureDedicatedActor(db, founder.userId);
const roleId = await ensureRole(db, founder.userId, actor.userId);
const access = new AccessService(db);
await ensureActorAuthority(db, access, founder, actor.userId, roleId, centerId);
await reconcileDedicatedActorCredentialMaterial(db, actor);
const identity = await new StaffPinoriaIdentityService(db).resolveOrCreate(context, actor.staffMemberId);
await ensureTimekeepingPolicy(db, access, founder, centerId);
const runtime = await ensureRuntimeState(db, founder.userId, actor.staffMemberId, centerId);
console.log(JSON.stringify({
  status: "PASS",
  targetEmail: WFM_STAFF_CHECKIN_EMAIL,
  userId: actor.userId,
  staffMemberId: actor.staffMemberId,
  personId: identity.personId,
  pinoriaSelfId: identity.pinoriaSelfId,
  centerId,
  roleId,
  ...runtime,
}));

function hcmDate(): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date()).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function hcmMinute(): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date()).map(part => [part.type, part.value]));
  return `${parts.hour}:${parts.minute}`;
}
function assertSafeMutationWindow() {
  const minute = hcmMinute();
  assert(!(minute >= "23:30" && minute <= "23:59"), "STAGING_STAFF_CHECKIN_UNSAFE_MUTATION_WINDOW");
}
function ownershipMetadata(resource: "center" | "access_role" | "access_user" | "staff_member") {
  return JSON.stringify({ fixture: FIXTURE_SOURCE_SCOPE, resource });
}
async function readOwnership(db: D1Database, legacyId: string): Promise<OwnershipRow | null> {
  return db.prepare(`SELECT canonical_id,entity_kind,metadata_json FROM legacy_id_mappings WHERE source_system=? AND source_scope=? AND legacy_id=?`)
    .bind(FIXTURE_SOURCE_SYSTEM, FIXTURE_SOURCE_SCOPE, legacyId).first<OwnershipRow>();
}

async function ensureCenter(db: D1Database, founderUserId: CanonicalId<"access_user">): Promise<CanonicalId<"center">> {
  const legacyId = `center:${CENTER_KEY}`;
  const [center, ownership] = await Promise.all([
    db.prepare(`SELECT id,display_name,time_zone,status FROM centers WHERE center_key=?`).bind(CENTER_KEY).first<CenterRow>(),
    readOwnership(db, legacyId),
  ]);
  if (center || ownership) {
    assert(center && ownership, "STAGING_STAFF_CHECKIN_CENTER_OWNERSHIP_INCOMPLETE");
    assert(ownership.canonical_id === center.id && ownership.entity_kind === "center" && ownership.metadata_json === ownershipMetadata("center"), "STAGING_STAFF_CHECKIN_CENTER_OWNERSHIP_DRIFT");
    assert(center.display_name === CENTER_DISPLAY_NAME && center.time_zone === "Asia/Ho_Chi_Minh" && center.status === "active", "STAGING_STAFF_CHECKIN_CENTER_DRIFT");
    return parseCanonicalId<"center">(center.id);
  }
  const id = createCanonicalId<"center">(), mappingId = createCanonicalId(), at = new Date().toISOString();
  assertSafeMutationWindow();
  await db.batch([
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(id, CENTER_KEY, CENTER_DISPLAY_NAME, at, at),
    db.prepare(`INSERT INTO legacy_id_mappings(id,source_system,source_scope,legacy_id,entity_kind,canonical_id,created_at,created_by,metadata_json) VALUES(?,?,?,?,?,?,?,?,?)`)
      .bind(mappingId, FIXTURE_SOURCE_SYSTEM, FIXTURE_SOURCE_SCOPE, legacyId, "center", id, at, founderUserId, ownershipMetadata("center")),
  ]);
  return id;
}

async function ensureRole(
  db: D1Database,
  founderUserId: CanonicalId<"access_user">,
  actorUserId: CanonicalId<"access_user">,
): Promise<CanonicalId<"access_role">> {
  const legacyId = `role:${ROLE_KEY}`;
  const [role, ownership, permissionRows] = await Promise.all([
    db.prepare(`SELECT id,display_name,role_type,status,description FROM access_roles WHERE role_key=?`).bind(ROLE_KEY).first<RoleRow>(),
    readOwnership(db, legacyId),
    db.prepare(`SELECT id,permission_key FROM access_permissions WHERE permission_key IN (?,?,?,?) ORDER BY permission_key`)
      .bind(...REQUIRED_PERMISSIONS).all<PermissionRow>(),
  ]);
  const requiredKeys = new Set<string>(REQUIRED_PERMISSIONS);
  assert(permissionRows.results.length === REQUIRED_PERMISSIONS.length
    && permissionRows.results.every(row => requiredKeys.has(row.permission_key)), "STAGING_STAFF_CHECKIN_PERMISSION_MISSING");
  if (role || ownership) {
    assert(role && ownership, "STAGING_STAFF_CHECKIN_ROLE_OWNERSHIP_INCOMPLETE");
    assert(ownership.canonical_id === role.id && ownership.entity_kind === "access_role" && ownership.metadata_json === ownershipMetadata("access_role"), "STAGING_STAFF_CHECKIN_ROLE_OWNERSHIP_DRIFT");
    assert(role.display_name === ROLE_DISPLAY_NAME && role.role_type === "custom" && role.status === "active" && role.description === ROLE_DESCRIPTION, "STAGING_STAFF_CHECKIN_ROLE_DRIFT");
    const assignments = await db.prepare(`SELECT user_id FROM access_role_assignments WHERE role_id=? ORDER BY user_id,id`)
      .bind(role.id).all<{ user_id: string }>();
    assertFixtureRoleExclusiveToActor(assignments.results, actorUserId);
    const permissions = await db.prepare(`SELECT p.permission_key FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id WHERE rp.role_id=? ORDER BY p.permission_key`)
      .bind(role.id).all<{ permission_key: string }>();
    assert(permissions.results.every(row => requiredKeys.has(row.permission_key)), "STAGING_STAFF_CHECKIN_ROLE_PERMISSION_DRIFT");
    const currentKeys = new Set(permissions.results.map(row => row.permission_key));
    const missing = permissionRows.results.filter(row => !currentKeys.has(row.permission_key));
    if (missing.length) {
      const grantedAt = new Date().toISOString();
      assertSafeMutationWindow();
      await db.batch(missing.map(permission =>
        db.prepare(`INSERT INTO access_role_permissions(role_id,permission_id,granted_at) VALUES(?,?,?)`).bind(role.id, permission.id, grantedAt),
      ));
    }
    return parseCanonicalId<"access_role">(role.id);
  }
  const id = createCanonicalId<"access_role">(), mappingId = createCanonicalId(), at = new Date().toISOString();
  assertSafeMutationWindow();
  await db.batch([
    db.prepare(`INSERT INTO access_roles(id,role_key,display_name,role_type,status,description,created_at,updated_at,archived_at) VALUES(?,?,?,'custom','active',?,?,?,NULL)`)
      .bind(id, ROLE_KEY, ROLE_DISPLAY_NAME, ROLE_DESCRIPTION, at, at),
    ...permissionRows.results.map(permission =>
      db.prepare(`INSERT INTO access_role_permissions(role_id,permission_id,granted_at) VALUES(?,?,?)`).bind(id, permission.id, at),
    ),
    db.prepare(`INSERT INTO legacy_id_mappings(id,source_system,source_scope,legacy_id,entity_kind,canonical_id,created_at,created_by,metadata_json) VALUES(?,?,?,?,?,?,?,?,?)`)
      .bind(mappingId, FIXTURE_SOURCE_SYSTEM, FIXTURE_SOURCE_SCOPE, legacyId, "access_role", id, at, founderUserId, ownershipMetadata("access_role")),
  ]);
  return id;
}

async function ensureDedicatedActor(
  db: D1Database,
  founderUserId: CanonicalId<"access_user">,
): Promise<{ userId: CanonicalId<"access_user">; staffMemberId: CanonicalId<"staff_member">; source: CredentialMaterialRow; materialDrift: boolean }> {
  assert(SOURCE_EMAIL !== WFM_STAFF_CHECKIN_EMAIL, "STAGING_STAFF_CHECKIN_SOURCE_TARGET_ALIAS");
  const source = await db.prepare(`SELECT user_id,password_hash,password_salt,kdf,iterations,pepper_version FROM access_staff_password_credentials WHERE login_identifier=?`)
    .bind(SOURCE_EMAIL).first<CredentialMaterialRow>();
  assert(source, "STAGING_STAFF_CHECKIN_SOURCE_CREDENTIAL_UNAVAILABLE");
  const userLegacyId = `user:${WFM_STAFF_CHECKIN_EMAIL}`;
  const staffLegacyId = `staff:${WFM_STAFF_CHECKIN_EMAIL}`;
  let target = await db.prepare(`SELECT u.id user_id,u.staff_member_id,u.status user_status,w.status staff_status,w.display_label staff_display_label,w.email staff_email,w.role_label staff_role_label,p.password_hash,p.password_salt,p.kdf,p.iterations,p.pepper_version
    FROM access_staff_password_credentials p JOIN access_users u ON u.id=p.user_id LEFT JOIN workforce_staff_members w ON w.id=u.staff_member_id
    WHERE p.login_identifier=?`).bind(WFM_STAFF_CHECKIN_EMAIL).first<DedicatedActorRow>();
  const [userOwnership, staffOwnership] = await Promise.all([readOwnership(db, userLegacyId), readOwnership(db, staffLegacyId)]);

  if (!target) {
    assert(!userOwnership && !staffOwnership, "STAGING_STAFF_CHECKIN_DEDICATED_ACTOR_OWNERSHIP_ORPHANED");
    const at = new Date().toISOString();
    const staffMemberId = createCanonicalId<"staff_member">();
    const userId = createCanonicalId<"access_user">();
    assertSafeMutationWindow();
    await db.batch([
      db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,role_label,created_at,updated_at) VALUES(?,?,'active',?,?,?,?)`).bind(staffMemberId, STAFF_LABEL, WFM_STAFF_CHECKIN_EMAIL, STAFF_ROLE_LABEL, at, at),
      db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId, staffMemberId, at, at),
      db.prepare(`INSERT INTO access_staff_password_credentials(user_id,login_identifier,password_hash,password_salt,kdf,iterations,pepper_version,failed_attempt_count,locked_until,configured_at,updated_at,version) VALUES(?,?,?,?,?,?,?,0,NULL,?,?,1)`).bind(userId, WFM_STAFF_CHECKIN_EMAIL, source.password_hash, source.password_salt, source.kdf, source.iterations, source.pepper_version, at, at),
      db.prepare(`INSERT INTO legacy_id_mappings(id,source_system,source_scope,legacy_id,entity_kind,canonical_id,created_at,created_by,metadata_json) VALUES(?,?,?,?,?,?,?,?,?)`).bind(createCanonicalId(), FIXTURE_SOURCE_SYSTEM, FIXTURE_SOURCE_SCOPE, userLegacyId, "access_user", userId, at, founderUserId, ownershipMetadata("access_user")),
      db.prepare(`INSERT INTO legacy_id_mappings(id,source_system,source_scope,legacy_id,entity_kind,canonical_id,created_at,created_by,metadata_json) VALUES(?,?,?,?,?,?,?,?,?)`).bind(createCanonicalId(), FIXTURE_SOURCE_SYSTEM, FIXTURE_SOURCE_SCOPE, staffLegacyId, "staff_member", staffMemberId, at, founderUserId, ownershipMetadata("staff_member")),
    ]);
    target = {
      user_id: userId, staff_member_id: staffMemberId, user_status: "active", staff_status: "active",
      staff_display_label: STAFF_LABEL, staff_email: WFM_STAFF_CHECKIN_EMAIL, staff_role_label: STAFF_ROLE_LABEL,
      password_hash: source.password_hash, password_salt: source.password_salt, kdf: source.kdf,
      iterations: source.iterations, pepper_version: source.pepper_version,
    };
  } else {
    assert(target.staff_member_id && userOwnership && staffOwnership, "STAGING_STAFF_CHECKIN_DEDICATED_ACTOR_OWNERSHIP_INCOMPLETE");
    assert(userOwnership.canonical_id === target.user_id && userOwnership.entity_kind === "access_user" && userOwnership.metadata_json === ownershipMetadata("access_user"), "STAGING_STAFF_CHECKIN_DEDICATED_USER_OWNERSHIP_DRIFT");
    assert(staffOwnership.canonical_id === target.staff_member_id && staffOwnership.entity_kind === "staff_member" && staffOwnership.metadata_json === ownershipMetadata("staff_member"), "STAGING_STAFF_CHECKIN_DEDICATED_STAFF_OWNERSHIP_DRIFT");
  }

  assert(target.user_status === "active" && target.staff_member_id && target.staff_status === "active", "STAGING_STAFF_CHECKIN_DEDICATED_ACTOR_INVALID");
  assert(target.user_id !== source.user_id, "STAGING_STAFF_CHECKIN_SOURCE_TARGET_ALIAS");
  assert(target.staff_display_label === STAFF_LABEL && target.staff_email?.trim().toLowerCase() === WFM_STAFF_CHECKIN_EMAIL && target.staff_role_label === STAFF_ROLE_LABEL, "STAGING_STAFF_CHECKIN_DEDICATED_ACTOR_DRIFT");
  const userId = parseCanonicalId<"access_user">(target.user_id);
  const staffMemberId = parseCanonicalId<"staff_member">(target.staff_member_id);
  const materialDrift = target.password_hash !== source.password_hash || target.password_salt !== source.password_salt || target.kdf !== source.kdf || target.iterations !== source.iterations || target.pepper_version !== source.pepper_version;
  return { userId, staffMemberId, source, materialDrift };
}

async function ensureActorAuthority(
  db: D1Database, access: AccessService, founder: AccessPrincipal, userId: CanonicalId<"access_user">,
  roleId: CanonicalId<"access_role">, centerId: CanonicalId<"center">,
) {
  const active = await db.prepare(`SELECT id,role_id,scope_type,scope_id FROM access_role_assignments WHERE user_id=? AND status='active' ORDER BY created_at,id`)
    .bind(userId).all<RoleAssignmentRow>();
  assertDedicatedActorAuthorityIsolated(active.results, roleId, centerId);
  const exact = active.results.filter(row => row.role_id === roleId && row.scope_type === "CENTER" && row.scope_id === centerId);
  if (!exact.length) {
    assertSafeMutationWindow();
    await access.assignRole(context, founder, { userId, roleId, scopeType: "CENTER", scopeId: centerId });
  }
}

async function reconcileDedicatedActorCredentialMaterial(
  db: D1Database,
  actor: {
    userId: CanonicalId<"access_user">;
    staffMemberId: CanonicalId<"staff_member">;
    source: CredentialMaterialRow;
    materialDrift: boolean;
  },
) {
  if (!actor.materialDrift) return;
  const at = new Date().toISOString();
  assertSafeMutationWindow();
  await db.batch([
    db.prepare(`UPDATE access_staff_password_credentials SET password_hash=?,password_salt=?,kdf=?,iterations=?,pepper_version=?,failed_attempt_count=0,locked_until=NULL,updated_at=?,version=version+1 WHERE user_id=?`)
      .bind(actor.source.password_hash, actor.source.password_salt, actor.source.kdf, actor.source.iterations, actor.source.pepper_version, at, actor.userId),
    db.prepare(`UPDATE access_staff_sessions SET revoked_at=?,revocation_reason='staging credential material reconciled',version=version+1 WHERE user_id=? AND revoked_at IS NULL`)
      .bind(at, actor.userId),
  ]);
}

async function ensureTimekeepingPolicy(
  db: D1Database, access: AccessService, founder: AccessPrincipal, centerId: CanonicalId<"center">,
) {
  const service = new PolicyService(db, access, createPolicyDefinitionRegistry());
  const allowed = { allowedActions: ["CHECK_IN", "CHECK_OUT"] as Array<"CHECK_IN" | "CHECK_OUT"> };
  let stream = await db.prepare(`SELECT id,revision FROM policy_streams WHERE domain=? AND policy_key=? AND target_type='CENTER' AND target_id=?`)
    .bind(WORKFORCE_TIMEKEEPING_POLICY.domain, WORKFORCE_TIMEKEEPING_POLICY.key, centerId).first<PolicyStreamRow>();

  if (!stream) {
    const createBody = { value: allowed, changeReason: "Synthetic Staff Check-In Golden Journey allow policy", expectedRevision: 0 };
    await service.createDraft(context, founder, WORKFORCE_TIMEKEEPING_POLICY, { type: "CENTER", id: centerId }, {
      ...await commandReplayEvidence({ method: "POST", path: `ops/wfm-staff-checkin/${centerId}/policy/create`, idempotencyKey: `wfm-staff-checkin:${centerId}:policy-create-v1`, body: createBody }),
      ...createBody,
    });
    stream = await db.prepare(`SELECT id,revision FROM policy_streams WHERE domain=? AND policy_key=? AND target_type='CENTER' AND target_id=?`)
      .bind(WORKFORCE_TIMEKEEPING_POLICY.domain, WORKFORCE_TIMEKEEPING_POLICY.key, centerId).first<PolicyStreamRow>();
  }
  assert(stream, "STAGING_STAFF_CHECKIN_POLICY_STREAM_MISSING");

  let versions = await db.prepare(`SELECT id,stored_state,effective_from,effective_until,payload_json FROM policy_versions WHERE stream_id=? ORDER BY version,id`)
    .bind(stream.id).all<PolicyVersionRow>();
  assert(versions.results.length === 1, "STAGING_STAFF_CHECKIN_POLICY_VERSION_DRIFT");
  let version = versions.results[0]!;
  assert(JSON.stringify(JSON.parse(version.payload_json)) === JSON.stringify(allowed), "STAGING_STAFF_CHECKIN_POLICY_PAYLOAD_DRIFT");

  if (version.stored_state === "DRAFT") {
    assert(version.effective_from === null && version.effective_until === null, "STAGING_STAFF_CHECKIN_POLICY_DRAFT_DRIFT");
    const publishBody = { effectiveFrom: POLICY_EFFECTIVE_FROM, expectedRevision: stream.revision };
    assertSafeMutationWindow();
    await service.publish(context, founder, WORKFORCE_TIMEKEEPING_POLICY, parseCanonicalId<"policy_version">(version.id), {
      ...await commandReplayEvidence({ method: "POST", path: `ops/wfm-staff-checkin/${centerId}/policy/publish`, idempotencyKey: `wfm-staff-checkin:${centerId}:policy-publish-v1`, body: publishBody }),
      ...publishBody,
    });
    stream = await db.prepare(`SELECT id,revision FROM policy_streams WHERE id=?`).bind(stream.id).first<PolicyStreamRow>();
    assert(stream, "STAGING_STAFF_CHECKIN_POLICY_STREAM_MISSING_AFTER_PUBLISH");
    versions = await db.prepare(`SELECT id,stored_state,effective_from,effective_until,payload_json FROM policy_versions WHERE stream_id=? ORDER BY version,id`)
      .bind(stream.id).all<PolicyVersionRow>();
    assert(versions.results.length === 1, "STAGING_STAFF_CHECKIN_POLICY_VERSION_DRIFT_AFTER_PUBLISH");
    version = versions.results[0]!;
  }

  assert(version.stored_state === "PUBLISHED" && version.effective_from === POLICY_EFFECTIVE_FROM && version.effective_until === null, "STAGING_STAFF_CHECKIN_POLICY_STATE_DRIFT");
  assert(JSON.stringify(JSON.parse(version.payload_json)) === JSON.stringify(allowed), "STAGING_STAFF_CHECKIN_POLICY_PAYLOAD_DRIFT");
}

async function ensureRuntimeState(
  db: D1Database, founderUserId: CanonicalId<"access_user">, staffMemberId: CanonicalId<"staff_member">, centerId: CanonicalId<"center">,
) {
  const at = new Date().toISOString(), workDate = hcmDate(), start = "00:00", end = "23:59";
  let template = await db.prepare(`SELECT id,status,start_local_time,end_local_time FROM workforce_shift_templates WHERE center_id=? AND code=?`)
    .bind(centerId, TEMPLATE_CODE).first<TemplateRow>();
  if (template) {
    assert(template.start_local_time === start && template.end_local_time === end, "STAGING_STAFF_CHECKIN_TEMPLATE_DRIFT");
    if (template.status !== "ACTIVE") {
      assertSafeMutationWindow();
      await db.prepare(`UPDATE workforce_shift_templates SET status='ACTIVE',updated_at=? WHERE id=?`).bind(at, template.id).run();
      template.status = "ACTIVE";
    }
  } else {
    const id = createCanonicalId<"shift_template">();
    assertSafeMutationWindow();
    await db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,?,?,?,'ACTIVE',?,?)`)
      .bind(id, centerId, TEMPLATE_CODE, "Staging Staff Check-In Full-Day Window", start, end, at, at).run();
    template = { id, status: "ACTIVE", start_local_time: start, end_local_time: end };
  }
  const active = await db.prepare(`SELECT id,shift_template_id FROM workforce_shift_assignments WHERE staff_member_id=? AND center_id=? AND work_date=? AND status='ACTIVE' ORDER BY created_at,id`)
    .bind(staffMemberId, centerId, workDate).all<AssignmentRow>();
  assert(active.results.length <= 1, "STAGING_STAFF_CHECKIN_ASSIGNMENT_AMBIGUOUS");
  let assignmentId: CanonicalId<"shift_assignment">;
  if (active.results.length === 1) {
    assert(active.results[0]!.shift_template_id === template.id, "STAGING_STAFF_CHECKIN_ASSIGNMENT_DRIFT");
    assignmentId = parseCanonicalId<"shift_assignment">(active.results[0]!.id);
  } else {
    assignmentId = createCanonicalId<"shift_assignment">();
    assertSafeMutationWindow();
    await db.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at)
      VALUES(?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)`)
      .bind(assignmentId, staffMemberId, centerId, workDate, template.id, founderUserId, at, at, at).run();
  }
  const open = await db.prepare(`SELECT id,center_id FROM workforce_timekeeping_sessions WHERE staff_member_id=? AND status='OPEN'`).bind(staffMemberId).first<{ id: string; center_id: string }>();
  return {
    shiftTemplateId: parseCanonicalId<"shift_template">(template.id),
    assignmentId,
    workDate,
    openSessionId: open?.id ?? null,
    openSessionCenterId: open?.center_id ?? null,
  };
}

function assert(value: unknown, code: string): asserts value {
  if (!value) throw new Error(code);
}
