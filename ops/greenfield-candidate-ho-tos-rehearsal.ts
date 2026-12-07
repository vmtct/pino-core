// PAP-1017 · Production Preflight. Internal candidate-only Core HO/TOS rehearsal.
import { asPublicAnonymousRequestContext, createRequestContext } from "../src/app/request-context";
import { StaffRegistrationService } from "../src/app/staff-registration-service";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { prepareStaffPasswordMaterial, StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";
import { StaffRecordsService } from "../src/modules/workforce/application/staff-records-service";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeHoWorldPasswordSession } from "../src/transport/ho/ho-world-control-plane";
import { executeTosLearningPasswordRequest } from "../src/transport/tos/tos-transport";
import { verifyCleanCandidateConfig, verifyCleanCandidateSchema } from "./greenfield-clean-candidate-runtime";

import { candidateFixtureKey, v1Fixtures, v2Fixtures, verifyRetiredCandidateFixtures, type CandidateFixtureGeneration } from "./greenfield-candidate-fixture-generation";

type CandidateConfig = ReturnType<typeof verifyCleanCandidateConfig>;
type CandidateSession = { env: { DB: D1Database }; dispose: () => Promise<void> };
type Fixture = { userId: CanonicalId<"access_user">; staffMemberId: CanonicalId<"staff_member"> };

interface CandidateHoTosInput {
  config: unknown;
  migrations: readonly string[];
  centerId: string;
  founder: { email: string; password: string; pepper: string; registrationKey: string };
  fixtureGeneration?: CandidateFixtureGeneration;
  recheckAdmission: () => Promise<void>;
  open: (config: CandidateConfig) => Promise<CandidateSession>;
}

const cleanupReason = "PAP-1017 synthetic candidate HO/TOS rehearsal complete";
const noRelease = { releaseAuthorized: false, reopenAuthorized: false, rollbackAuthorized: false } as const;

function requireProof(value: unknown): asserts value {
  if (!value) throw Error("CANDIDATE_HO_TOS_EVIDENCE_REQUIRED");
}

async function verifyStaffBoHandoff(db: D1Database, centerId: CanonicalId<"center">, login: string) {
  const counts = await db.prepare([
    "SELECT (SELECT COUNT(*) FROM centers) centers,",
    "(SELECT COUNT(*) FROM centers WHERE id=? AND status='active') approved_center,",
    "(SELECT COUNT(*) FROM access_bootstrap_state WHERE bootstrap_key='founder-v1' AND normalized_email=?) founder,",
    "(SELECT COUNT(*) FROM access_users) users,",
    "(SELECT COUNT(*) FROM access_users WHERE status='suspended') suspended_users,",
    "(SELECT COUNT(*) FROM access_roles) roles,",
    "(SELECT COUNT(*) FROM access_roles WHERE status='archived') archived_roles,",
    "(SELECT COUNT(*) FROM workforce_staff_members) staff,",
    "(SELECT COUNT(*) FROM workforce_staff_members WHERE status='active') active_staff,",
    "(SELECT COUNT(*) FROM workforce_staff_registration_requests) requests,",
    "(SELECT COUNT(*) FROM access_staff_sessions WHERE revoked_at IS NULL) sessions,",
    "(SELECT COUNT(*) FROM access_role_assignments a JOIN access_users u ON a.user_id=u.id",
    "WHERE a.status='active' AND u.status='suspended') suspended_grants",
  ].join(" ")).bind(centerId, login).first<Record<string, number>>();
  requireProof(counts && counts.centers === 1 && counts.approved_center === 1 && counts.founder === 1 &&
    counts.users === 3 && counts.suspended_users === 2 && counts.roles === 3 && counts.archived_roles === 2 &&
    counts.staff === 2 && counts.active_staff === 0 && counts.requests === 2 && counts.sessions === 0 &&
    counts.suspended_grants === 0);
}

export async function executeCandidateHoTosRehearsal(input: CandidateHoTosInput) {
  let phase = "admission";
  let failure: string | undefined;
  let runtime: CandidateSession | undefined;
  let writeAttempted = false;
  let sessionClosed = false;
  let verified = false;
  try {
    const config = verifyCleanCandidateConfig(input.config);
    candidateFixtureKey("", input.fixtureGeneration);
    const key = (base: string) => candidateFixtureKey(base, input.fixtureGeneration);
    const retained = input.fixtureGeneration === "retained-v2";
    const priorCount = retained ? 5 : 2;
    const fixtureEmail = key("pap1017-ho-tos-rehearsal") + "@pino.invalid";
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
    if (retained) await verifyRetiredCandidateFixtures(db, centerId, material.loginIdentifier, [...v1Fixtures, ...v2Fixtures.slice(0, 2)]);
    else await verifyStaffBoHandoff(db, centerId, material.loginIdentifier);
    const context = createRequestContext("production");
    const access = new AccessService(db);
    const auth = new StaffPasswordService(db, pepper);
    const registration = new StaffRegistrationService(db, pepper, registrationKey);
    requireProof(!(await registration.intakeState()).enabled);
    phase = "prewrite-admission";
    await input.recheckAdmission();
    if (retained) await verifyRetiredCandidateFixtures(db, centerId, material.loginIdentifier, [...v1Fixtures, ...v2Fixtures.slice(0, 2)]);
    else await verifyStaffBoHandoff(db, centerId, material.loginIdentifier);
    requireProof(!(await registration.intakeState()).enabled);

    phase = "founder-login";
    writeAttempted = true;
    const founderLogin = await auth.login(context, { loginIdentifier: email, password });
    const founder = founderLogin.principal;
    let staffRole: CanonicalId<"access_role"> | undefined;
    let fixture: Fixture | undefined;
    let restoreIntake = false;
    try {
      await access.authorizeFounderHo(founder);
      requireProof(founder.email === material.loginIdentifier && founder.staffMemberId === null &&
        await access.hasFounderCenterAuthority(founder, centerId));

      phase = "fixture-setup";
      staffRole = await access.createRole(context, founder, {
        roleKey: key("pap1017-ho-tos-rehearsal-staff"),
        displayName: "PAP-1017 HO/TOS Rehearsal Staff",
        permissionKeys: ["staff.schedule.view_self", "student.arrival.manage"],
      });
      const fixturePassword = crypto.randomUUID();
      restoreIntake = true;
      await registration.setIntakeEnabled(context, founder, true);
      await registration.submitPublic(asPublicAnonymousRequestContext(context), {
        selectedCenterId: centerId, displayLabel: "PAP-1017 HO/TOS Rehearsal Staff",
        email: fixtureEmail, password: fixturePassword, gender: null, mobile: null, dateOfBirth: null,
        currentAddress: null, governmentIdNumber: null, bankName: null, bankAccountNumber: null,
        bankAccountHolder: null, bankBranch: null, governmentIdFront: null, governmentIdBack: null,
      });
      const request = (await registration.listPending(founder)).find(row => row.email === fixtureEmail);
      requireProof(request);
      const approved = await registration.approve(context, founder, request.id, {
        idempotencyKey: key("pap1017-ho-tos-rehearsal-staff"),
        assignments: [{ roleId: staffRole, scopeType: "CENTER", scopeId: centerId }],
        pinoriaIdentity: { mode: "CREATE_STAFF_ONLY_PERSON" },
      });
      fixture = {
        userId: parseCanonicalId<"access_user">(approved.userId),
        staffMemberId: parseCanonicalId<"staff_member">(approved.staffMemberId),
      };
      await registration.setIntakeEnabled(context, founder, false);
      restoreIntake = false;
      requireProof(!(await registration.intakeState()).enabled);

      phase = "private-surface-reads";
      const staffLogin = await auth.login(context, { loginIdentifier: fixtureEmail, password: fixturePassword });
      requireProof(staffLogin.principal.userId === fixture.userId && staffLogin.principal.staffMemberId === fixture.staffMemberId);
      const env = { DB: db, APP_ENV: "production", STAFF_PASSWORD_PEPPER: pepper } as Env;
      const ho = { method: "GET", path: "identity/persons?limit=1&q=pap1017-no-matching-person" };
      requireProof((await executeHoWorldPasswordSession(env, ho, founderLogin.token)).status === 200);
      requireProof((await executeHoWorldPasswordSession(env, ho, staffLogin.token)).status === 403);
      requireProof((await executeHoWorldPasswordSession(env, ho, "")).status === 401);
      const localDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
      const arrivalDesk = (selectedCenter: string) => ({
        method: "GET", path: "arrival-desk", body: { centerId: selectedCenter, localDate },
      });
      requireProof((await executeTosLearningPasswordRequest(env, arrivalDesk(centerId), staffLogin.token)).status === 200);
      requireProof((await executeTosLearningPasswordRequest(env, arrivalDesk(createCanonicalId<"center">()), staffLogin.token)).status === 403);
      requireProof((await executeTosLearningPasswordRequest(env, arrivalDesk(centerId), "")).status === 401);
      verified = true;
    } catch {
      failure = phase;
    } finally {
      if (restoreIntake) {
        try {
          await registration.setIntakeEnabled(context, founder, false);
          requireProof(!(await registration.intakeState()).enabled);
        } catch {
          failure = "intake-restore";
        }
      }
      try {
        if (fixture) {
          const records = new StaffRecordsService(db, {
            authorize: access.authorize.bind(access),
            authorizeInternalDirectoryRead: () => Promise.reject(Error("CANDIDATE_INTERNAL_DIRECTORY_UNAVAILABLE")),
          });
          await records.setStatus(context, founder, fixture.staffMemberId, "inactive");
          await access.setUserStatus(context, founder, fixture.userId, "suspended", cleanupReason);
          await auth.revokeAllForUser(fixture.userId, cleanupReason);
          const assignments = await db.prepare("SELECT id FROM access_role_assignments WHERE user_id=? AND status='active'")
            .bind(fixture.userId).all<{ id: string }>();
          requireProof(assignments.success);
          for (const assignment of assignments.results) {
            await access.removeRoleAssignment(context, founder, parseCanonicalId<"access_role_assignment">(assignment.id));
          }
        }
        if (staffRole) await access.archiveRole(context, founder, staffRole);
        const activeStaff = await db.prepare("SELECT COUNT(*) n FROM workforce_staff_members WHERE status='active'").first<number>("n");
        const suspendedUsers = await db.prepare("SELECT COUNT(*) n FROM access_users WHERE status='suspended'").first<number>("n");
        const archivedRoles = await db.prepare("SELECT COUNT(*) n FROM access_roles WHERE status='archived'").first<number>("n");
        requireProof(activeStaff === 0 && suspendedUsers === priorCount + Number(Boolean(fixture)) &&
          archivedRoles === priorCount + Number(Boolean(staffRole)));
      } catch {
        failure = "fixture-cleanup";
      }
      try {
        if (fixture) await auth.revokeAllForUser(fixture.userId, cleanupReason);
        await auth.revoke(founderLogin.token);
        const active = await db.prepare("SELECT COUNT(*) n FROM access_staff_sessions WHERE revoked_at IS NULL").first<number>("n");
        requireProof(active === 0);
        if (verified && retained) await verifyRetiredCandidateFixtures(db, centerId, material.loginIdentifier, [...v1Fixtures, ...v2Fixtures]);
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
  if (!verified || !sessionClosed || failure) {
    return { status: "HOLD" as const, phase: failure ?? phase, writeAttempted,
      outcomeUncertain: writeAttempted, sessionClosed, ...noRelease };
  }
  return { status: "CANDIDATE_CORE_HO_TOS_REHEARSAL_VERIFIED" as const, centerId: input.centerId,
    writeAttempted, outcomeUncertain: false, sessionClosed, fixtureRecordsRetained: true, ...noRelease };
}
