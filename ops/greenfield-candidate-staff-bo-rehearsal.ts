// PAP-1017 · Production Preflight. Internal rehearsal only. The protected
// caller must verify the provider perimeter and exact Founder approval.
import { createRequestContext, asPublicAnonymousRequestContext } from "../src/app/request-context";
import { StaffRegistrationService } from "../src/app/staff-registration-service";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { prepareStaffPasswordMaterial, StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";
import { StaffRecordsService } from "../src/modules/workforce/application/staff-records-service";
import { parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessPasswordSession } from "../src/transport/bo/bo-transport";
import { verifyCleanCandidateConfig, verifyCleanCandidateSchema } from "./greenfield-clean-candidate-runtime";

import { probePrivateHoIngress, type PrivateHoTeamBinding } from "../scripts/production-authority/greenfield-private-ho-ingress-probe.mjs";

import { candidateFixtureKey, v1Fixtures, v2Fixtures, verifyRetiredCandidateFixtures, type CandidateFixtureGeneration } from "./greenfield-candidate-fixture-generation";

type Config = ReturnType<typeof verifyCleanCandidateConfig>;
type Session = { env: { DB: D1Database }; dispose: () => Promise<void> };
type StaffIds = { userId: CanonicalId<"access_user">; staffMemberId: CanonicalId<"staff_member"> };
interface RehearsalInput {
  config: unknown;
  migrations: readonly string[];
  centerId: string;
  founder: { email: string; password: string; pepper: string; registrationKey: string };
  privateHoTeam?: PrivateHoTeamBinding;
  fixtureGeneration?: CandidateFixtureGeneration;
  recheckAdmission: () => Promise<void>;
  open: (config: Config) => Promise<Session>;
}

function requireProof(value: unknown): asserts value {
  if (!value) throw Error("CANDIDATE_STAFF_BO_EVIDENCE_REQUIRED");
}

async function initialReadback(db: D1Database, centerId: string, email: string) {
  const state = await db.prepare([
    "SELECT (SELECT COUNT(*) FROM centers) centers,",
    "(SELECT COUNT(*) FROM centers WHERE id=? AND status='active') approved_center,",
    "(SELECT COUNT(*) FROM access_bootstrap_state WHERE bootstrap_key='founder-v1' AND normalized_email=?) founder,",
    "(SELECT COUNT(*) FROM access_users) users,",
    "(SELECT COUNT(*) FROM access_roles) roles,",
    "(SELECT COUNT(*) FROM workforce_staff_members) staff,",
    "(SELECT COUNT(*) FROM workforce_staff_registration_requests) requests,",
    "(SELECT COUNT(*) FROM access_staff_sessions WHERE revoked_at IS NULL) sessions",
  ].join(" ")).bind(centerId,email).first<Record<string, number>>();
  requireProof(state && state.centers === 1 && state.approved_center === 1 && state.founder === 1 &&
    state.users === 1 && state.roles === 1 && state.staff === 0 && state.requests === 0 && state.sessions === 0);
}

function approvedIds(value: unknown): StaffIds {
  requireProof(value && typeof value === "object" && "data" in value);
  const result = value.data;
  requireProof(result && typeof result === "object" && "status" in result && result.status === "APPROVED" &&
    "userId" in result && typeof result.userId === "string" && "staffMemberId" in result && typeof result.staffMemberId === "string");
  return { userId: parseCanonicalId<"access_user">(result.userId), staffMemberId: parseCanonicalId<"staff_member">(result.staffMemberId) };
}

const noRelease = { releaseAuthorized: false, reopenAuthorized: false, rollbackAuthorized: false } as const;
const cleanupReason = "PAP-1017 synthetic candidate rehearsal complete";

export async function executeCandidateStaffBoRehearsal(input: RehearsalInput) {
  let phase = "admission";
  let runtime: Session | undefined;
  let sessionClosed = false;
  let writeAttempted = false;
  let failure: string | undefined;
  let verified = false;
  let founderSessionRevoked = false;
  try {
    const config = verifyCleanCandidateConfig(input.config);
    candidateFixtureKey("", input.fixtureGeneration);
    const key = (base: string) => candidateFixtureKey(base, input.fixtureGeneration);
    const retained = input.fixtureGeneration === "retained-v2";
    const priorCount = retained ? v1Fixtures.length : 0;
    const centerId = parseCanonicalId<"center">(input.centerId);
    const { email, password, pepper, registrationKey } = input.founder;
    requireProof(typeof registrationKey === "string" && registrationKey.length >= 32);
    const material = await prepareStaffPasswordMaterial(email, password, pepper);
    await input.recheckAdmission();
    phase = "open";
    runtime = await input.open(config);
    requireProof(Object.keys(runtime.env).length === 1 && runtime.env.DB);
    const db = runtime.env.DB;
    phase = "candidate-readback";
    await verifyCleanCandidateSchema(db, input.migrations);
    if (retained) await verifyRetiredCandidateFixtures(db, centerId, material.loginIdentifier, v1Fixtures);
    else await initialReadback(db, centerId, material.loginIdentifier);
    const context = createRequestContext("production");
    const access = new AccessService(db);
    const auth = new StaffPasswordService(db, pepper);
    const registration = new StaffRegistrationService(db, pepper, registrationKey);
    const intake = await registration.intakeState();
    requireProof(!intake.enabled);
    phase = "prewrite-admission";
    await input.recheckAdmission();
    if (retained) await verifyRetiredCandidateFixtures(db, centerId, material.loginIdentifier, v1Fixtures);
    else await initialReadback(db, centerId, material.loginIdentifier);
    phase = "founder-login";
    writeAttempted = true;
    const founderLogin = await auth.login(context, { loginIdentifier: email, password });
    const founder = founderLogin.principal;
    const fixtures: StaffIds[] = [];
    const roles: CanonicalId<"access_role">[] = [];
    let intakeWriteAttempted = false;
    try {
      await access.authorizeFounderHo(founder);
      requireProof(founder.email === material.loginIdentifier && founder.staffMemberId === null &&
        await access.hasFounderCenterAuthority(founder, centerId));
      phase = "fixture-setup";
      const managerRole = await access.createRole(context, founder, {
        roleKey: key("pap1017-rehearsal-manager"), displayName: "PAP-1017 Rehearsal Manager",
        permissionKeys: ["team.bo.access", "staff.registration.view", "staff.registration.review", "staff.record.view"],
      });
      roles.push(managerRole);
      const staffRole = await access.createRole(context, founder, {
        roleKey: key("pap1017-rehearsal-staff"), displayName: "PAP-1017 Rehearsal Staff",
        permissionKeys: ["staff.schedule.view_self", "staff.profile.view_self"],
      });
      roles.push(staffRole);
      const managerEmail = key("pap1017-rehearsal-manager") + "@pino.invalid";
      const staffEmail = key("pap1017-rehearsal-staff") + "@pino.invalid";
      const managerPassword = crypto.randomUUID();
      const staffPassword = crypto.randomUUID();
      const submit = (login: string, fixturePassword: string, displayLabel: string) => registration.submitPublic(
        asPublicAnonymousRequestContext(context), {
          selectedCenterId: centerId, displayLabel, email: login, password: fixturePassword,
          gender: null, mobile: null, dateOfBirth: null, currentAddress: null, governmentIdNumber: null,
          bankName: null, bankAccountNumber: null, bankAccountHolder: null, bankBranch: null,
          governmentIdFront: null, governmentIdBack: null,
        },
      );
      const identity = { mode: "CREATE_STAFF_ONLY_PERSON" } as const;
      intakeWriteAttempted = true;
      await registration.setIntakeEnabled(context, founder, true);
      requireProof((await submit(managerEmail, managerPassword, "PAP-1017 Rehearsal Manager")).status === "PENDING");
      const managerRequest = (await registration.listPending(founder)).find(r => r.email === managerEmail);
      requireProof(managerRequest);
      const manager = await registration.approve(context, founder, managerRequest.id, {
        idempotencyKey: key("pap1017-rehearsal-manager"),
        assignments: [{ roleId: managerRole, scopeType: "CENTER", scopeId: centerId }],
        pinoriaIdentity: identity,
      });
      fixtures.push(approvedIds({ data: manager }));
      const managerLogin = await auth.login(context, { loginIdentifier: managerEmail, password: managerPassword });
      requireProof(managerLogin.principal.userId === manager.userId);
      phase = "staff-registration";
      requireProof((await submit(staffEmail, staffPassword, "PAP-1017 Rehearsal Staff")).status === "PENDING");
      const env = { DB: db, APP_ENV: "production", STAFF_PASSWORD_PEPPER: pepper, STAFF_REGISTRATION_PII_KEY: registrationKey } as Env;
      const bo = (request: Parameters<typeof executeBoAccessPasswordSession>[1]) => executeBoAccessPasswordSession(env, request, managerLogin.token);
      const resource = { centerId };
      const outside = "01a24af6-1111-7589-98fb-5197c33f3506";
      requireProof(outside !== centerId);
      requireProof((await bo({ method: "GET", path: "context", resource: { centerId: outside } })).status === 403);
      const queue = await bo({ method: "GET", path: "workforce/staff-registration-requests", resource });
      const data = (queue.body as { data?: Array<{ id: string; version: number }> }).data;
      requireProof(queue.status === 200 && data?.length === 1 && data[0]);
      const item = data[0];
      const requestId = parseCanonicalId<"workforce_staff_registration_request">(item.id);
      const approvedRequest = (await registration.listPending(founder)).find(r => r.email === staffEmail);
      requireProof(approvedRequest?.id === requestId);
      phase = "manager-bo-approval";
      const route = {
        method: "POST", path: "workforce/staff-registration-requests/" + requestId + "/approve", resource,
        idempotencyKey: key("pap1017-rehearsal-staff"),
        body: { expectedVersion: item.version, assignments: [{ roleId: staffRole, scopeType: "CENTER", scopeId: centerId }], pinoriaIdentity: identity },
      };
      const denied = await bo({ ...route, idempotencyKey: key("pap1017-rehearsal-denied-role"),
        body: { ...route.body, assignments: [{ roleId: managerRole, scopeType: "CENTER", scopeId: centerId }] } });
      requireProof(denied.status === 403);
      const approval = await bo(route);
      requireProof(approval.status === 201);
      const staff = approvedIds(approval.body);
      fixtures.push(staff);
      const replay = await bo(route);
      const replayIds = approvedIds(replay.body);
      requireProof(replay.status === 201 && replayIds.userId === staff.userId && replayIds.staffMemberId === staff.staffMemberId);
      const staffLogin = await auth.login(context, { loginIdentifier: staffEmail, password: staffPassword });
      requireProof(staffLogin.principal.userId === staff.userId && staffLogin.principal.staffMemberId === staff.staffMemberId);
      const count = await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE action='WORKFORCE_STAFF_REGISTRATION_APPROVED' AND subject_id=?")
        .bind(requestId).first<number>("n");
      requireProof(count === 1);
      const membership = await db.prepare("SELECT COUNT(*) n FROM workforce_staff_center_memberships WHERE staff_member_id=? AND center_id=? AND status='ACTIVE'")
        .bind(staff.staffMemberId, centerId).first<number>("n");
      requireProof(membership === 1);
      if (input.privateHoTeam) {
        phase = "private-ho-ingress";
        await input.recheckAdmission();
        await probePrivateHoIngress(input.privateHoTeam, {
          founderSession: founderLogin.token,
          managerSession: managerLogin.token,
          founderId: founder.userId,
          centerId,
        });
      }
      verified = true;
    } catch {
      failure = phase;
    } finally {
      try {
        const records = new StaffRecordsService(db, {
          authorize: access.authorize.bind(access),
          authorizeInternalDirectoryRead: () => Promise.reject(Error("CANDIDATE_INTERNAL_DIRECTORY_UNAVAILABLE")),
        });
        for (const fixture of fixtures) {
          await records.setStatus(context, founder, fixture.staffMemberId, "inactive");
          await access.setUserStatus(context, founder, fixture.userId, "suspended", cleanupReason);
          await auth.revokeAllForUser(fixture.userId, cleanupReason);
          const assignments = await db.prepare("SELECT id FROM access_role_assignments WHERE user_id=? AND status='active'")
            .bind(fixture.userId).all<{ id: string }>();
          requireProof(assignments.success);
          for (const assignment of assignments.results) await access.removeRoleAssignment(context, founder, parseCanonicalId<"access_role_assignment">(assignment.id));
        }
        for (const role of roles) await access.archiveRole(context, founder, role);
        const remaining = await db.prepare([
          "SELECT (SELECT COUNT(*) FROM workforce_staff_members WHERE status='active') active_staff,",
          "(SELECT COUNT(*) FROM access_users WHERE status='suspended') suspended_users,",
          "(SELECT COUNT(*) FROM access_roles WHERE status='archived') archived_roles,",
          "(SELECT COUNT(*) FROM access_role_assignments a JOIN access_users u ON a.user_id=u.id",
          "WHERE a.status='active' AND u.status='suspended') dangling_assignments",
        ].join(" ")).first<Record<string, number>>();
        requireProof(remaining && remaining.active_staff === 0 && remaining.suspended_users === priorCount + fixtures.length &&
          remaining.archived_roles === priorCount + roles.length && remaining.dangling_assignments === 0);
      } catch {
        failure = "fixture-cleanup";
      }
      try {
        if (intakeWriteAttempted) await registration.setIntakeEnabled(context, founder, intake.enabled);
        requireProof((await registration.intakeState()).enabled === intake.enabled);
      } catch {
        failure = "intake-restore";
      }
      try {
        await auth.revoke(founderLogin.token);
        const active = await db.prepare("SELECT COUNT(*) n FROM access_staff_sessions WHERE revoked_at IS NULL").first<number>("n");
        founderSessionRevoked = active === 0;
        if (verified && retained) await verifyRetiredCandidateFixtures(db, centerId, material.loginIdentifier, [...v1Fixtures, ...v2Fixtures.slice(0, 2)]);
      } catch {
        failure = "session-revocation";
      }
    }
  } catch {
    failure = phase;
  } finally {
    if (runtime) {
      try {
        await runtime.dispose();
        sessionClosed = true;
      } catch {
        failure = "dispose";
      }
    }
  }
  if (!verified || !founderSessionRevoked || !sessionClosed || failure) {
    return { status: "HOLD" as const, phase: failure ?? phase, writeAttempted,
      outcomeUncertain: writeAttempted, sessionClosed, ...noRelease };
  }
  return { status: "CANDIDATE_STAFF_BO_REHEARSAL_VERIFIED" as const, centerId: input.centerId,
    writeAttempted, outcomeUncertain: false, sessionClosed, fixtureRecordsRetained: true,
    ...(input.privateHoTeam ? { privateHoIngressVerified: true as const } : {}), ...noRelease };
}
