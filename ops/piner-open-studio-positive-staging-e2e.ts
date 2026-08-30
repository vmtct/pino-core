import { createHash, randomInt } from "node:crypto";
import { getPlatformProxy } from "wrangler";
import { createRequestContext, type RequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal, VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import { PathProgramService } from "../src/modules/catalog/application/path-program-service";
import { SyllabusService } from "../src/modules/catalog/application/syllabus-service";
import { OpenStudioCatalogReader } from "../src/modules/catalog/application/open-studio-catalog-reader";
import { OpenStudioCenterReader } from "../src/modules/center/application/open-studio-center-reader";
import { SessionService } from "../src/modules/delivery/application/session-service";
import { OpenStudioSessionReader } from "../src/modules/delivery/application/open-studio-session-reader";
import { OpenStudioMembershipReader } from "../src/modules/membership/application/open-studio-membership-reader";
import { normalizeParentContact } from "../src/modules/identity/domain/parent-user";
import { OpenStudioCenterAuthorityService } from "../src/modules/open-studio/application/open-studio-center-authority-service";
import { OpenStudioListingService } from "../src/modules/open-studio/application/open-studio-listing-service";
import { OpenStudioPassService } from "../src/modules/open-studio/application/open-studio-pass-service";
import { OpenStudioClaimSettlementService } from "../src/modules/open-studio/application/open-studio-claim-settlement-service";
import { MONTHLY_PATH_PASS_POLICY, OPEN_STUDIO_CANCELLATION_POLICY } from "../src/modules/open-studio/domain/open-studio";
import { RegistrationService } from "../src/modules/participation/application/registration-service";
import { FirstAttendancePromotionService } from "../src/modules/participation/application/first-attendance-promotion-service";
import { SessionLearningOwnerService } from "../src/modules/participation/application/session-learning-owner-service";
import { PolicyService } from "../src/modules/policy-center/application/policy-service";
import { PolicyResolver } from "../src/modules/policy-center/application/policy-resolver";
import { parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import type { BoAccessRequest, BoAccessResponse } from "../src/transport/bo/bo-transport";
interface ProbeEnv {
  DB: D1Database;
  BO_ACCESS: { execute(request: BoAccessRequest, identity: VerifiedAccessIdentity): Promise<BoAccessResponse> };
}
interface BootstrapRow { founder_user_id: string; normalized_email: string }
interface ExistingRoleRow { id: string; status: string }
interface ExistingSiblingRow { student_id: string; house_membership_id: string }
interface PolicyRow { id: string; payload_json: string }
interface PolicyStreamRow { id: string; revision: number; draft_id: string | null; draft_payload: string | null }

const PARENT_ID = "019d2000-0002-7000-8000-000000000001";
const PHONE = "0900000123";
const SUBJECT = "toppi-parent-pin-staging-fixture";
const EMAIL = "toppi-parent-pin-fixture@staging.pino.invalid";
const CENTER_ID = "01a051d5-f4f5-7c42-84c2-fc01e228568e";
const STAFF_ID = "019d2000-0006-7000-8000-000000000001";
const PATH_CODE = "piner-open-studio-positive-e2e";
const SYLLABUS_TITLE = "Piner Open Studio Positive E2E";
const SIBLING_NAME = "Piner Open Studio E2E Sibling";
const POLICY_ROLE_KEY = "piner-open-studio-positive-e2e-policy";
const PREVIEW = "https://staging-piner-open-studio-e2e-20260830-pino-web.minhtri-van42.workers.dev";
const CORE_STAGING_SOURCE = "a5abc92713e52540ad32dcc0135bf5be277ac1c3";
const CORE_STAGING_VERSION = "d2d21397-e0df-4350-b83e-7135d491cb33";
const WEB_HARNESS_SOURCE = "ea0b5ec74f1101c2cbef6c64847bd63321f50883";
const identity: VerifiedAccessIdentity = {
  provider: "cloudflare_access", subject: SUBJECT, email: EMAIL,
  issuer: "https://staging-open-studio-e2e.pino.invalid", audience: ["pino-core-staging"],
  expiresAt: Math.floor(Date.now() / 1000) + 900,
};
const platform = await getPlatformProxy<ProbeEnv>({
  configPath: "ops/wrangler.workforce-onboarding-staging.jsonc",
  remoteBindings: true, persist: false, envFiles: [],
});

let policyAssignmentId: CanonicalId<"access_role_assignment"> | null = null;
let pinResetCompleted = false;
let listingId: CanonicalId<"open_studio_listing"> | null = null;
let listingSessionId: CanonicalId<"session"> | null = null;
let claimId: CanonicalId<"open_studio_pass_claim"> | null = null;
let actorUserId: CanonicalId<"access_user"> | null = null;
let cleanupError: Error | null = null;
let evidence: Record<string, string> | undefined;

try {
  const db = platform.env.DB;
  const bo = platform.env.BO_ACCESS;
  assert(db && bo && typeof bo.execute === "function", "STAGING_BINDING_UNAVAILABLE");
  await ensurePermissionRegistry(db, createRequestContext("staging"));
  const access = new AccessService(db);
  const founder = await founderPrincipal(db);
  const actor = await access.resolvePrincipal(identity);
  actorUserId = actor.userId;
  const context = accessContext(actor.userId);
  await assertStaticAuthority(db);
  const policyRoleId = await ensurePolicyRole(db, access, founder);
  policyAssignmentId = await ensurePolicyAssignment(db, access, founder, actor.userId, policyRoleId);
  const path = await ensurePath(db, context);
  const syllabus = await ensureSyllabus(db, context, path.id);
  const sibling = await ensureSiblingMembership(db, context, actor.userId, path.id, syllabus.id);

  const policies = new PolicyService(db, access);
  await ensurePolicy(db, policies, actor, MONTHLY_PATH_PASS_POLICY, {
    quantityPerPath: 1, periodKind: "CALENDAR_MONTH", carryForwardPeriods: 0,
    allowedParticipantModes: ["OWNER"], allowedExperienceTypes: ["KHAM_PHA"],
  });
  await ensurePolicy(db, policies, actor, OPEN_STUDIO_CANCELLATION_POLICY, {
    passReleaseCutoffMinutesBeforeStart: 60,
  });

  const centerAuthority = new OpenStudioCenterAuthorityService(db);
  const effectiveAt = new Date().toISOString();
  const existingCenter = await centerAuthority.resolveMemberPathCenter(sibling.houseMembershipId, path.id, effectiveAt);
  if (existingCenter) assert(existingCenter.centerId === parseCanonicalId<"center">(CENTER_ID), "MEMBER_PATH_CENTER_DRIFT");
  else await centerAuthority.assignMemberPathCenter(context, {
    houseMembershipId: sibling.houseMembershipId, pathProgramId: path.id,
    centerId: parseCanonicalId<"center">(CENTER_ID), effectiveFrom: effectiveAt,
    assignedByUserId: actor.userId, assignmentReason: "Synthetic Piner positive staging E2E",
    idempotencyKeyHash: hash("member-path-center"), requestFingerprint: hash("member-path-center-v1"),
  });
  const passes = new OpenStudioPassService(
    db, centerAuthority, new OpenStudioCenterReader(db), new OpenStudioMembershipReader(db), new PolicyResolver(db),
  );
  const issued = await passes.issueMonthlyPathPasses(context, {
    houseMembershipId: sibling.houseMembershipId, pathProgramId: path.id, effectiveAt: new Date().toISOString(),
    idempotencyKeyHash: hash("monthly-pass"), requestFingerprint: hash("monthly-pass-v1"),
  });
  assert(issued.length === 1 && issued[0]?.revokedAt === null, "MONTHLY_PASS_INVALID");
  const passId = issued[0].id;

  const sessions = new SessionService(db);
  const listingSession = await sessions.createStandalone(context, {
    centerId: parseCanonicalId<"center">(CENTER_ID), pathProgramId: path.id,
    localDate: "2026-08-31", windowStartsLocal: "18:00", windowEndsLocal: "19:00",
    primarySyllabusId: syllabus.id, createdByUserId: actor.userId,
  });
  listingSessionId = listingSession.id;
  const listings = new OpenStudioListingService(
    db, new OpenStudioCatalogReader(db), new OpenStudioSessionReader(db),
  );
  const draft = await listings.createListing(context, {
    sessionId: listingSession.id, syllabusId: syllabus.id, experienceType: "KHAM_PHA",
    idempotencyKeyHash: hash(`listing-${listingSession.id}`),
    requestFingerprint: hash(`listing-${listingSession.id}-v1`),
  });
  listingId = draft.id;
  const published = await listings.publishListing(context, draft.id, {
    expectedVersion: draft.version, publishedAt: new Date().toISOString(),
  });
  listingId = published.id;
  const buildInfo = await getJson(`${PREVIEW}/build-info.json`);
  assert(buildInfo.status === 200, "PINER_PREVIEW_UNAVAILABLE");
  assert(record(buildInfo.body).commit === WEB_HARNESS_SOURCE, "PINER_PREVIEW_SOURCE_DRIFT");

  const reset = await bo.execute({ method: "POST", path: `identity/parents/${PARENT_ID}/pin/reset`, body: {} }, identity);
  const resetData = requireData(reset, 201, "PARENT_PIN_RESET_FAILED");
  const temporaryPin = secretPin(resetData.temporaryPin, "TEMPORARY_PIN_INVALID");
  pinResetCompleted = true;

  const login = await postJson(`${PREVIEW}/api/piner/auth/login`, {
    identifierType: "PHONE", identifierValue: PHONE, pin: temporaryPin,
  });
  assert(login.status === 200, "PINER_LOGIN_FAILED");
  assert(record(requireEnvelopeData(login.body, "PINER_LOGIN_BODY_INVALID")).authState === "PIN_CHANGE_REQUIRED", "PINER_LOGIN_STATE_INVALID");
  const changeToken = cookie(login.headers, "__Host-piner_pin_change");
  const changed = await postJson(`${PREVIEW}/api/piner/auth/change-pin`, { newPin: freshPin(temporaryPin) }, {
    cookie: `__Host-piner_pin_change=${changeToken}`,
  });
  assert(changed.status === 200, "PINER_CHANGE_PIN_FAILED");
  assert(record(requireEnvelopeData(changed.body, "PINER_CHANGE_PIN_BODY_INVALID")).authState === "AUTHENTICATED", "PINER_CHANGE_PIN_STATE_INVALID");
  const sessionToken = cookie(changed.headers, "__Host-piner_session");
  const memberHeaders = { cookie: `__Host-piner_session=${sessionToken}` };
  const studentsRead = await getJson(`${PREVIEW}/api/piner/students`, memberHeaders);
  assert(studentsRead.status === 200, "PINER_STUDENT_LIST_FAILED");
  const studentsData = requireEnvelopeData(studentsRead.body, "PINER_STUDENT_LIST_BODY_INVALID");
  assert(Array.isArray(studentsData), "PINER_STUDENT_LIST_SHAPE_INVALID");
  assert(studentsData.some((item) => record(item).id === sibling.studentProfileId), "PINER_SYNTHETIC_SIBLING_MISSING");

  const exploreBefore = await getJson(`${PREVIEW}/api/piner/students/${sibling.studentProfileId}/open-studio`, memberHeaders);
  assert(exploreBefore.status === 200, "PINER_EXPLORE_BEFORE_FAILED");
  const beforeData = record(requireEnvelopeData(exploreBefore.body, "PINER_EXPLORE_BEFORE_BODY_INVALID"));
  const beforeOpportunities = array(beforeData.opportunities);
  assert(beforeOpportunities.some((item) => {
    const value = record(item);
    return value.passId === passId && value.listingId === listingId;
  }), "PINER_TARGET_OPPORTUNITY_MISSING");

  const reserve = await postJson(`${PREVIEW}/api/piner/students/${sibling.studentProfileId}/open-studio/admissions`, {
    passId, listingId, participantMode: "OWNER",
  }, {
    ...memberHeaders, "idempotency-key": `piner-positive-reserve-${listingSession.id}`,
  });
  assert(reserve.status === 201, "PINER_OWNER_RESERVE_FAILED");
  const reserveData = record(requireEnvelopeData(reserve.body, "PINER_OWNER_RESERVE_BODY_INVALID"));
  assert(reserveData.claimStatus === "RESERVED", "PINER_CLAIM_NOT_RESERVED");
  assert(record(reserveData.reservation).status === "CONFIRMED", "PINER_BOOKING_NOT_CONFIRMED");
  claimId = canonical<"open_studio_pass_claim">(reserveData.claimId, "PINER_CLAIM_ID_INVALID");
  const exploreReserved = await getJson(`${PREVIEW}/api/piner/students/${sibling.studentProfileId}/open-studio`, memberHeaders);
  assert(exploreReserved.status === 200, "PINER_EXPLORE_RESERVED_FAILED");
  const reservedData = record(requireEnvelopeData(exploreReserved.body, "PINER_EXPLORE_RESERVED_BODY_INVALID"));
  assert(!array(reservedData.opportunities).some((item) => record(item).listingId === listingId), "RESERVED_OPPORTUNITY_STILL_VISIBLE");
  assert(array(reservedData.reservations).some((item) => {
    const value = record(item);
    return value.claimId === claimId && record(value.reservation).status === "CONFIRMED";
  }), "PINER_RESERVED_PROJECTION_MISSING");

  const cancel = await postJson(`${PREVIEW}/api/piner/students/${sibling.studentProfileId}/open-studio/claims/${claimId}/cancel`, {
    reason: "Synthetic Parent cancelled positive Open Studio staging E2E reservation",
  }, {
    ...memberHeaders, "idempotency-key": `piner-positive-cancel-${claimId}`,
  });
  assert(cancel.status === 200, "PINER_OWNER_CANCEL_FAILED");
  const cancelData = record(requireEnvelopeData(cancel.body, "PINER_OWNER_CANCEL_BODY_INVALID"));
  assert(cancelData.claimStatus === "RELEASED", "PINER_CLAIM_NOT_RELEASED");
  assert(record(cancelData.reservation).status === "CANCELLED", "PINER_BOOKING_NOT_CANCELLED");

  const exploreReleased = await getJson(`${PREVIEW}/api/piner/students/${sibling.studentProfileId}/open-studio`, memberHeaders);
  assert(exploreReleased.status === 200, "PINER_EXPLORE_RELEASED_FAILED");
  const releasedData = record(requireEnvelopeData(exploreReleased.body, "PINER_EXPLORE_RELEASED_BODY_INVALID"));
  assert(array(releasedData.opportunities).some((item) => record(item).listingId === listingId), "RELEASED_PASS_NOT_REUSABLE");
  assert(!array(releasedData.reservations).some((item) => record(item).claimId === claimId), "RELEASED_RESERVATION_STILL_VISIBLE");
  const canonicalState = await db.prepare(`
    SELECT c.status claim_status,b.status booking_status,p.revoked_at,l.status listing_status
    FROM open_studio_pass_claims c
    JOIN bookings b ON b.id=c.booking_id
    JOIN open_studio_passes p ON p.id=c.open_studio_pass_id
    JOIN open_studio_listings l ON l.id=c.open_studio_listing_id
    WHERE c.id=?
  `).bind(claimId).first<{claim_status:string;booking_status:string;revoked_at:string|null;listing_status:string}>();
  assert(canonicalState?.claim_status === "RELEASED", "CANONICAL_CLAIM_RELEASE_MISSING");
  assert(canonicalState.booking_status === "CANCELLED", "CANONICAL_BOOKING_CANCEL_MISSING");
  assert(canonicalState.revoked_at === null, "CANONICAL_PASS_WAS_REVOKED");
  assert(canonicalState.listing_status === "PUBLISHED", "LISTING_CHANGED_DURING_PARENT_CANCEL");

  await listings.cancelListing(context, listingId, {
    expectedVersion: published.version, cancelledAt: new Date().toISOString(), reason: "Positive staging E2E completed",
  });
  await sessions.cancel(context, listingSession.id, {
    expectedVersion: listingSession.version, cancelledByUserId: actor.userId, reason: "Positive staging E2E completed",
  });

  const logout = await postJson(`${PREVIEW}/api/piner/logout`, undefined, {
    cookie: `__Host-piner_session=${sessionToken}`,
    "idempotency-key": `piner-positive-logout-${claimId}`,
  });
  assert(logout.status === 200 && record(requireEnvelopeData(logout.body, "PINER_LOGOUT_BODY_INVALID")).revoked === true, "PINER_LOGOUT_FAILED");

  evidence = {
    CORE_STAGING_SOURCE, CORE_STAGING_VERSION, PARENT_ID,
    STUDENT_ID: sibling.studentProfileId, HOUSE_MEMBERSHIP_ID: sibling.houseMembershipId,
    PATH_ID: path.id, SYLLABUS_ID: syllabus.id, PASS_ID: passId,
    LISTING_ID: listingId, SESSION_ID: listingSession.id, CLAIM_ID: claimId,
  };
} finally {
  const db = platform.env.DB;
  try {
    if (listingId && actorUserId) await cleanupListing(db, listingId, actorUserId);
  } catch (error) { cleanupError ??= asError(error); }
  try {
    if (listingSessionId && actorUserId) await cleanupSession(db, listingSessionId, actorUserId);
  } catch (error) { cleanupError ??= asError(error); }
  try {
    if (pinResetCompleted) {
      const cleanup = await platform.env.BO_ACCESS.execute({ method: "POST", path: `identity/parents/${PARENT_ID}/pin/reset`, body: {} }, identity);
      requireData(cleanup, 201, "PARENT_PIN_CLEANUP_RESET_FAILED");
    }
  } catch (error) { cleanupError ??= asError(error); }
  try {
    if (policyAssignmentId) {
      const access = new AccessService(db);
      const founder = await founderPrincipal(db);
      await access.removeRoleAssignment(createRequestContext("staging"), founder, policyAssignmentId);
      policyAssignmentId = null;
    }
  } catch (error) { cleanupError ??= asError(error); }
  await platform.dispose();
}
if (cleanupError) throw cleanupError;
assert(evidence, "POSITIVE_E2E_EVIDENCE_MISSING");
console.log("PINER_OPEN_STUDIO_POSITIVE_E2E=PASS");
for (const [key, value] of Object.entries(evidence)) console.log(`${key}=${value}`);
console.log("OWNER_RESERVE=BOOKING_CONFIRMED_CLAIM_RESERVED");
console.log("OWNER_CANCEL=BOOKING_CANCELLED_CLAIM_RELEASED");
console.log("PASS_REUSABLE_AFTER_CANCEL=PASS");
console.log("SYNTHETIC_LISTING_CLEANUP=CANCELLED");
console.log("SYNTHETIC_SESSION_CLEANUP=CANCELLED");
console.log("PARENT_PIN_CLEANUP=RESET_REQUIRED");
console.log("TEMP_POLICY_ASSIGNMENT_CLEANUP=REMOVED");
console.log("PRODUCTION_MUTATION=NONE");

async function founderPrincipal(db: D1Database): Promise<AccessPrincipal> {
  const row = await db.prepare(`SELECT founder_user_id,normalized_email FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'`).first<BootstrapRow>();
  assert(row, "STAGING_FOUNDER_BOOTSTRAP_MISSING");
  return {
    userId: parseCanonicalId<"access_user">(row.founder_user_id), staffMemberId: null,
    externalProvider: "cloudflare_access", externalSubject: "piner-open-studio-positive-e2e-founder",
    email: row.normalized_email,
  };
}

function accessContext(userId: CanonicalId<"access_user">): RequestContext {
  return {
    ...createRequestContext("staging"),
    actor: { actorType: "user", actorId: userId, subject: SUBJECT, email: EMAIL },
  };
}
async function assertStaticAuthority(db: D1Database): Promise<void> {
  const center = await db.prepare(`SELECT status,time_zone FROM centers WHERE id=?`).bind(CENTER_ID).first<{status:string;time_zone:string}>();
  assert(center?.status === "active" && center.time_zone === "Asia/Ho_Chi_Minh", "SYNTHETIC_CENTER_DRIFT");
  const staff = await db.prepare(`SELECT status FROM workforce_staff_members WHERE id=?`).bind(STAFF_ID).first<{status:string}>();
  assert(staff?.status === "active", "SYNTHETIC_LEARNING_OWNER_DRIFT");
  const parent = await db.prepare(`
    SELECT p.status,c.normalized_value
    FROM parent_users p JOIN parent_contact_identifiers c ON c.parent_user_id=p.id
    WHERE p.id=? AND c.identifier_type='PHONE' AND c.retired_at IS NULL
  `).bind(PARENT_ID).first<{status:string;normalized_value:string}>();
  assert(parent?.status === "ACTIVE" && parent.normalized_value === normalizeParentContact("PHONE", PHONE), "SYNTHETIC_PARENT_DRIFT");
}

async function ensurePolicyRole(db: D1Database, access: AccessService, founder: AccessPrincipal): Promise<CanonicalId<"access_role">> {
  const existing = await db.prepare(`SELECT id,status FROM access_roles WHERE role_key=?`).bind(POLICY_ROLE_KEY).first<ExistingRoleRow>();
  if (!existing) return access.createRole(createRequestContext("staging"), founder, {
    roleKey: POLICY_ROLE_KEY, displayName: "Piner Open Studio Positive E2E Policy",
    description: "Staging-only temporary policy authority for positive Piner Open Studio acceptance",
    permissionKeys: ["learning.policy.manage"],
  });
  assert(existing.status === "active", "POLICY_ROLE_INACTIVE");
  const permissions = await db.prepare(`
    SELECT p.permission_key FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id
    WHERE rp.role_id=? ORDER BY p.permission_key
  `).bind(existing.id).all<{permission_key:string}>();
  assert(permissions.results.length === 1 && permissions.results[0]?.permission_key === "learning.policy.manage", "POLICY_ROLE_PERMISSION_DRIFT");
  return parseCanonicalId<"access_role">(existing.id);
}
async function ensurePolicyAssignment(
  db: D1Database, access: AccessService, founder: AccessPrincipal,
  userId: CanonicalId<"access_user">, roleId: CanonicalId<"access_role">,
): Promise<CanonicalId<"access_role_assignment">> {
  const rows = await db.prepare(`
    SELECT id,scope_type,scope_id FROM access_role_assignments
    WHERE user_id=? AND role_id=? AND status='active' ORDER BY created_at,id
  `).bind(userId, roleId).all<{id:string;scope_type:string;scope_id:string|null}>();
  assert(rows.results.length <= 1, "POLICY_ASSIGNMENT_DUPLICATE");
  const existing = rows.results[0];
  if (existing) {
    assert(existing.scope_type === "GLOBAL" && existing.scope_id === null, "POLICY_ASSIGNMENT_SCOPE_DRIFT");
    return parseCanonicalId<"access_role_assignment">(existing.id);
  }
  return access.assignRole(createRequestContext("staging"), founder, {
    userId, roleId, scopeType: "GLOBAL", scopeId: null,
  });
}

async function ensurePath(db: D1Database, context: RequestContext) {
  const row = await db.prepare(`SELECT id,display_name,status FROM path_programs WHERE code=?`).bind(PATH_CODE).first<{id:string;display_name:string;status:string}>();
  const service = new PathProgramService(db);
  if (!row) return service.create(context, { code: PATH_CODE, displayName: SYLLABUS_TITLE, status: "ACTIVE" });
  assert(row.status === "ACTIVE" && row.display_name === SYLLABUS_TITLE, "SYNTHETIC_PATH_DRIFT");
  const value = await service.get(parseCanonicalId<"path_program">(row.id));
  assert(value, "SYNTHETIC_PATH_MISSING");
  return value;
}
async function ensureSyllabus(db: D1Database, context: RequestContext, pathProgramId: CanonicalId<"path_program">) {
  const row = await db.prepare(`SELECT id,path_program_id,publication_status FROM syllabi WHERE title=? ORDER BY id`).bind(SYLLABUS_TITLE).first<{id:string;path_program_id:string;publication_status:string}>();
  const service = new SyllabusService(db);
  if (!row) return service.create(context, {
    pathProgramId, title: SYLLABUS_TITLE, publicationStatus: "PUBLISHED", sortOrder: 0,
  });
  assert(row.path_program_id === pathProgramId && row.publication_status === "PUBLISHED", "SYNTHETIC_SYLLABUS_DRIFT");
  const value = await service.get(parseCanonicalId<"syllabus">(row.id));
  assert(value, "SYNTHETIC_SYLLABUS_MISSING");
  return value;
}

async function ensureSiblingMembership(
  db: D1Database, context: RequestContext, actorUserId: CanonicalId<"access_user">,
  pathProgramId: CanonicalId<"path_program">, syllabusId: CanonicalId<"syllabus">,
): Promise<{studentProfileId:CanonicalId<"student_profile">;houseMembershipId:CanonicalId<"house_membership">}> {
  const existing = await db.prepare(`
    SELECT s.id student_id,m.id house_membership_id
    FROM student_profiles s
    JOIN guardian_relationships g ON g.student_id=s.id AND g.parent_user_id=? AND g.status='ACTIVE'
    LEFT JOIN house_memberships m ON m.student_id=s.id
    WHERE s.display_name=? AND s.status='ACTIVE' ORDER BY s.id
  `).bind(PARENT_ID, SIBLING_NAME).all<ExistingSiblingRow>();
  assert(existing.results.length <= 1, "SYNTHETIC_SIBLING_DUPLICATE");
  if (existing.results[0]) {
    assert(existing.results[0].house_membership_id, "SYNTHETIC_SIBLING_MEMBERSHIP_MISSING");
    return { studentProfileId: parseCanonicalId(existing.results[0].student_id), houseMembershipId: parseCanonicalId(existing.results[0].house_membership_id) };
  }
  const sessions = new SessionService(db);
  const onboarding = await sessions.createStandalone(context, {
    centerId: parseCanonicalId<"center">(CENTER_ID), pathProgramId, localDate: "2026-08-30",
    windowStartsLocal: "16:00", windowEndsLocal: "19:00", primarySyllabusId: syllabusId,
    createdByUserId: actorUserId,
  });
  await new SessionLearningOwnerService(db).assign(context, onboarding.id, {
    staffMemberId: parseCanonicalId<"staff_member">(STAFF_ID), actorUserId,
    idempotencyKeyHash: hash(`owner-${onboarding.id}`), requestFingerprint: hash(`owner-${onboarding.id}-v1`),
  });
  const registrations = new RegistrationService(db);
  const registration = await registrations.create(context, {
    sessionId: onboarding.id, displayName: SIBLING_NAME,
    birthYear: 2018, birthMonth: 8, birthDay: null, birthPrecision: "YEAR_MONTH",
    guardianDisplayName: "Piner Staging Parent", contactType: "PHONE", contactValue: PHONE,
    sourceType: "STAFF_INTAKE",
    idempotencyKeyHash: hash(`registration-${onboarding.id}`), requestFingerprint: hash(`registration-${onboarding.id}-v1`),
  });
  const confirmed = await registrations.confirm(context, registration.id, {
    expectedVersion: registration.version, actorUserId,
    idempotencyKeyHash: hash(`confirm-${registration.id}`), requestFingerprint: hash(`confirm-${registration.id}-v1`),
  });
  const arrivedAt = new Date().toISOString();
  await registrations.recordArrival(context, registration.id, { expectedVersion: confirmed.registration.version, arrivedAt });
  const promotion = await new FirstAttendancePromotionService(db).promote(context, {
    registrationId: registration.id, resolution: { mode: "CREATE_NEW_STUDENT" },
    recordedAt: arrivedAt, recordedByUserId: actorUserId,
    diary: {
      syllabusId, learningOwnerStaffId: parseCanonicalId<"staff_member">(STAFF_ID),
      learningNote: "Synthetic positive Open Studio staging provenance",
      observation: "Canonical first-attendance fixture",
    },
    idempotencyKeyHash: hash(`promote-${registration.id}`), requestFingerprint: hash(`promote-${registration.id}-v1`),
  });
  assert(promotion.parentUserId === parseCanonicalId<"parent_user">(PARENT_ID), "SYNTHETIC_SIBLING_PARENT_MISMATCH");
  await sessions.deliver(context, onboarding.id, {
    expectedVersion: onboarding.version, deliveredByUserId: actorUserId,
  });
  return { studentProfileId: promotion.studentProfileId, houseMembershipId: promotion.houseMembershipId };
}

async function ensurePolicy<T>(
  db: D1Database, service: PolicyService, principal: AccessPrincipal,
  definition: {domain:string;key:string;validate(value:unknown):T}, value: unknown,
): Promise<CanonicalId<"policy_version">> {
  const validated = definition.validate(value);
  const expectedPayload = JSON.stringify(validated);
  const now = new Date().toISOString();
  const published = await db.prepare(`
    SELECT v.id,v.payload_json FROM policy_streams s JOIN policy_versions v ON v.stream_id=s.id
    WHERE s.domain=? AND s.policy_key=? AND s.target_type='CENTER' AND s.target_id=?
      AND v.stored_state='PUBLISHED' AND v.effective_from<=? AND (v.effective_until IS NULL OR ?<v.effective_until)
    ORDER BY v.effective_from DESC LIMIT 1
  `).bind(definition.domain, definition.key, CENTER_ID, now, now).first<PolicyRow>();
  if (published) {
    assert(JSON.stringify(JSON.parse(published.payload_json)) === expectedPayload, `POLICY_DRIFT_${definition.key}`);
    return parseCanonicalId<"policy_version">(published.id);
  }
  const stream = await db.prepare(`
    SELECT s.id,s.revision,d.id draft_id,d.payload_json draft_payload
    FROM policy_streams s LEFT JOIN policy_versions d ON d.stream_id=s.id AND d.stored_state='DRAFT'
    WHERE s.domain=? AND s.policy_key=? AND s.target_type='CENTER' AND s.target_id=?
  `).bind(definition.domain, definition.key, CENTER_ID).first<PolicyStreamRow>();
  const target = { type: "CENTER" as const, id: parseCanonicalId<"center">(CENTER_ID) };
  const context = accessContext(principal.userId);
  let versionId: CanonicalId<"policy_version">;
  let publishRevision: number;
  if (stream?.draft_id) {
    assert(stream.draft_payload !== null && JSON.stringify(JSON.parse(stream.draft_payload)) === expectedPayload, `POLICY_DRAFT_DRIFT_${definition.key}`);
    versionId = parseCanonicalId<"policy_version">(stream.draft_id);
    publishRevision = stream.revision;
  } else {
    const draft = await service.createDraft(context, principal, definition, target, {
      value: validated, changeReason: "Synthetic Piner positive staging E2E",
      expectedRevision: stream?.revision ?? 0,
    });
    versionId = draft.versionId;
    publishRevision = draft.revision;
  }
  await service.publish(context, principal, definition, versionId, {
    effectiveFrom: new Date(Date.now() - 1_000).toISOString(), expectedRevision: publishRevision,
  });
  return versionId;
}

async function cleanupListing(
  db: D1Database, id: CanonicalId<"open_studio_listing">, actorUserId: CanonicalId<"access_user">,
): Promise<void> {
  const row = await db.prepare(`SELECT status,version FROM open_studio_listings WHERE id=?`).bind(id).first<{status:string;version:number}>();
  if (!row || row.status === "CANCELLED" || row.status === "CLOSED") return;
  const context = accessContext(actorUserId);
  const reserved = await db.prepare(`SELECT count(*) total FROM open_studio_pass_claims WHERE open_studio_listing_id=? AND status='RESERVED'`).bind(id).first<{total:number}>();
  if (row.status === "PUBLISHED" && Number(reserved?.total ?? 0) > 0) {
    await new OpenStudioClaimSettlementService(db).cancelListingWithReservations(context, id, {
      expectedVersion: row.version, cancelledAt: new Date().toISOString(), cancelledByUserId: actorUserId,
      reason: "Positive staging E2E cleanup",
      idempotencyKeyHash: hash(`cleanup-listing-${id}`), requestFingerprint: hash(`cleanup-listing-${id}-v1`),
    });
    return;
  }
  const listings = new OpenStudioListingService(db, new OpenStudioCatalogReader(db), new OpenStudioSessionReader(db));
  await listings.cancelListing(context, id, {
    expectedVersion: row.version, cancelledAt: new Date().toISOString(), reason: "Positive staging E2E cleanup",
  });
}

async function cleanupSession(
  db: D1Database, id: CanonicalId<"session">, actorUserId: CanonicalId<"access_user">,
): Promise<void> {
  const row = await db.prepare(`SELECT status,version FROM sessions WHERE id=?`).bind(id).first<{status:string;version:number}>();
  if (!row || row.status !== "SCHEDULED") return;
  await new SessionService(db).cancel(accessContext(actorUserId), id, {
    expectedVersion: row.version, cancelledByUserId: actorUserId, reason: "Positive staging E2E cleanup",
  });
}
interface HttpResult { status: number; headers: Headers; body: unknown }

async function getJson(url: string, headers: Record<string, string> = {}): Promise<HttpResult> {
  return httpJson(url, { headers });
}
async function postJson(url: string, body?: unknown, headers: Record<string, string> = {}): Promise<HttpResult> {
  return httpJson(url, {
    method: "POST",
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function httpJson(url: string, init: RequestInit): Promise<HttpResult> {
  const response = await fetch(url, init);
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try { body = JSON.parse(text); } catch { throw new Error("PINER_RESPONSE_NOT_JSON"); }
  }
  return { status: response.status, headers: response.headers, body };
}

function requireData(response: BoAccessResponse, expectedStatus: number, code: string): Record<string, unknown> {
  assert(response.status === expectedStatus, code);
  const data = record(response.body).data;
  assert(data !== undefined, `${code}_DATA_MISSING`);
  return record(data);
}
function requireEnvelopeData(body: unknown, code: string): unknown {
  const data = record(body).data;
  assert(data !== undefined, code);
  return data;
}
function cookie(headers: Headers, name: string): string {
  const value = headers.get("set-cookie") ?? "";
  const match = new RegExp(`${name}=([A-Za-z0-9_-]{43})`).exec(value);
  assert(match, `${name.toUpperCase().replaceAll("-", "_")}_COOKIE_MISSING`);
  return match[1]!;
}
function secretPin(value: unknown, code: string): string {
  assert(typeof value === "string" && /^\d{6}$/.test(value), code);
  return value;
}
function freshPin(exclude: string): string {
  for (;;) {
    const value = randomInt(0, 1_000_000).toString().padStart(6, "0");
    if (value !== exclude) return value;
  }
}
function hash(value: string): string { return createHash("sha256").update(value).digest("hex"); }
function asError(value: unknown): Error { return value instanceof Error ? value : new Error(String(value)); }
function record(value: unknown): Record<string, unknown> {
  assert(value !== null && typeof value === "object" && !Array.isArray(value), "EXPECTED_OBJECT");
  return value as Record<string, unknown>;
}
function array(value: unknown): unknown[] { assert(Array.isArray(value), "EXPECTED_ARRAY"); return value; }
function canonical<T extends string>(value: unknown, code: string): CanonicalId<T> {
  assert(typeof value === "string", code);
  try { return parseCanonicalId<T>(value); } catch { throw new Error(code); }
}
function assert(condition: unknown, code: string): asserts condition { if (!condition) throw new Error(code); }
