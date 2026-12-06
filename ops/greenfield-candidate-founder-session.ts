// PAP-1017 · Production Preflight. Internal operator for an already admitted
// protected caller. No network listener, credential lookup, or release authority.
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderLocalPasswordBootstrap } from "../src/modules/access-control/application/bootstrap";
import { prepareStaffPasswordMaterial, StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";
import { verifyCleanCandidateConfig, verifyCleanCandidateSchema } from "./greenfield-clean-candidate-runtime";
import { GREENFIELD_CENTER_AUDIT, GREENFIELD_CENTER_SCOPE } from "./greenfield-initial-center-bootstrap-plan";

type CandidateConfig = ReturnType<typeof verifyCleanCandidateConfig>;
type CandidateSession = { env: { DB: D1Database }; dispose: () => Promise<void> };
type Phase = "admission" | "open" | "candidate-readback" | "prewrite-admission" |
  "founder-login" | "founder-readback" | "logout" | "dispose";

interface FounderCandidateInput {
  config: unknown;
  migrations: readonly string[];
  centerId: string;
  founder: { email: string; password: string; pepper: string };
  open: (config: CandidateConfig) => Promise<CandidateSession>;
  // Must independently recheck the approved request and live provider
  // perimeter. Called before opening and immediately before the first write.
  recheckAdmission: () => Promise<void>;
}

function requireEvidence(value: unknown): asserts value {
  if (!value) throw Error("CANDIDATE_FOUNDER_EVIDENCE_REQUIRED");
}

async function verifyInitialCandidate(db: D1Database, centerId: string) {
  const state = await db.prepare([
    "SELECT (SELECT COUNT(*) FROM centers) centers,",
    "(SELECT COUNT(*) FROM centers WHERE id=? AND status='active') expected_center,",
    "(SELECT COUNT(*) FROM command_receipts WHERE command_scope=?) receipts,",
    "(SELECT COUNT(*) FROM command_receipts WHERE command_scope=? AND subject_id=?) expected_receipt,",
    "(SELECT COUNT(*) FROM audit_events WHERE action=?) audits,",
    "(SELECT COUNT(*) FROM audit_events WHERE action=? AND subject_id=? AND environment='production' AND outcome='succeeded') expected_audit,",
    "(SELECT COUNT(*) FROM access_bootstrap_state) bootstrap,",
    "(SELECT COUNT(*) FROM access_users) users,",
    "(SELECT COUNT(*) FROM access_roles) roles,",
    "(SELECT COUNT(*) FROM access_role_assignments) assignments,",
    "(SELECT COUNT(*) FROM access_permissions) permissions,",
    "(SELECT COUNT(*) FROM access_staff_password_credentials) credentials,",
    "(SELECT COUNT(*) FROM access_staff_sessions) sessions",
  ].join(" ")).bind(centerId, GREENFIELD_CENTER_SCOPE, GREENFIELD_CENTER_SCOPE, centerId,
    GREENFIELD_CENTER_AUDIT, GREENFIELD_CENTER_AUDIT, centerId).first<Record<string, number>>();
  requireEvidence(state && state.centers === 1 && state.expected_center === 1 &&
    state.receipts === 1 && state.expected_receipt === 1 && state.audits === 1 &&
    state.expected_audit === 1 && state.bootstrap === 0 && state.users === 0 &&
    state.roles === 0 && state.assignments === 0 && state.permissions === 0 &&
    state.credentials === 0 && state.sessions === 0);
}

async function readFounderState(db: D1Database, userId: string) {
  const role = await db.prepare([
    "SELECT COUNT(*) n FROM access_bootstrap_state b",
    "JOIN access_roles r ON r.id=b.founder_role_id",
    "JOIN access_role_assignments a ON a.role_id=r.id AND a.user_id=b.founder_user_id",
    "JOIN access_staff_password_credentials c ON c.user_id=b.founder_user_id",
    "WHERE b.bootstrap_key='founder-v1' AND b.founder_user_id=?",
    "AND r.role_key='founder' AND r.role_type='system' AND r.status='active'",
    "AND a.status='active' AND a.scope_type='GLOBAL' AND a.scope_id IS NULL",
  ].join(" ")).bind(userId).first<number>("n");
  requireEvidence(role === 1);
  const permissions = await db.prepare("SELECT permission_key FROM access_permissions ORDER BY permission_key")
    .all<{ permission_key: string }>();
  const expected = PERMISSION_REGISTRY.map(permission => permission.key).sort();
  requireEvidence(permissions.success &&
    JSON.stringify(permissions.results.map(permission => permission.permission_key)) === JSON.stringify(expected));
  return expected.length;
}

const noRelease = { releaseAuthorized: false, reopenAuthorized: false, rollbackAuthorized: false } as const;

export async function executeCandidateFounderLogin(input: FounderCandidateInput) {
  let phase: Phase = "admission";
  let runtime: CandidateSession | undefined;
  let sessionClosed = false;
  let writeAttempted = false;
  let proof: { centerId: string; permissionCount: number } | undefined;
  let failure: Phase | undefined;

  try {
    const config = verifyCleanCandidateConfig(input.config);
    const centerId = parseCanonicalId<"center">(input.centerId);
    const { email, password, pepper } = input.founder;
    await prepareStaffPasswordMaterial(email, password, pepper);
    await input.recheckAdmission();
    phase = "open";
    runtime = await input.open(config);
    phase = "candidate-readback";
    requireEvidence(Object.keys(runtime.env).length === 1 && runtime.env.DB);
    const { DB: db } = runtime.env;
    await verifyCleanCandidateSchema(db, input.migrations);
    await verifyInitialCandidate(db, centerId);
    phase = "prewrite-admission";
    await input.recheckAdmission();
    // The second read detects candidate-side drift during the perimeter check.
    phase = "candidate-readback";
    await verifyInitialCandidate(db, centerId);

    phase = "founder-login";
    writeAttempted = true;
    const context = createRequestContext("production");
    const bootstrap = await ensureFounderLocalPasswordBootstrap(db, context, email, password, pepper);
    requireEvidence(bootstrap.created && bootstrap.passwordCredentialCreated);
    const auth = new StaffPasswordService(db, pepper);
    const login = await auth.login(context, { loginIdentifier: email, password });
    let permissionCount: number;
    let revoked = false;
    try {
      phase = "founder-readback";
      const { principal } = await auth.status(login.token);
      requireEvidence(principal.userId === bootstrap.founderUserId && principal.staffMemberId === null &&
        principal.externalProvider === "local_password" && principal.email === bootstrap.normalizedEmail);
      const access = new AccessService(db);
      await access.authorizeFounderHo(principal);
      requireEvidence(await access.hasFounderCenterAuthority(principal, centerId));
      permissionCount = await readFounderState(db, principal.userId);
    } finally {
      try {
        await auth.revoke(login.token);
        revoked = true;
      } catch {
        phase = "logout";
      }
    }
    phase = "logout";
    requireEvidence(revoked);
    const activeSessions = await db.prepare(
      "SELECT COUNT(*) n FROM access_staff_sessions WHERE user_id=? AND revoked_at IS NULL",
    ).bind(bootstrap.founderUserId).first<number>("n");
    requireEvidence(activeSessions === 0);
    proof = { centerId, permissionCount };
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

  if (!proof || !sessionClosed || failure) {
    return {
      status: "HOLD" as const, phase: failure ?? phase, writeAttempted,
      outcomeUncertain: writeAttempted, sessionClosed, ...noRelease,
    };
  }
  return {
    status: "CANDIDATE_FOUNDER_LOGIN_VERIFIED" as const, ...proof,
    writeAttempted, outcomeUncertain: false, sessionClosed, ...noRelease,
  };
}
