// PAP-1017 · Production Preflight. Bounded generation for retained QA evidence.
// No arbitrary caller-chosen namespace; the existing standalone fixtures are retained.
export type CandidateFixtureGeneration = "retained-v2";
type Fixture = { login: string; role: string };
export const v1Fixtures: readonly Fixture[] = Object.freeze([
  { login: "pap1017-rehearsal-manager@pino.invalid", role: "pap1017-rehearsal-manager" },
  { login: "pap1017-rehearsal-staff@pino.invalid", role: "pap1017-rehearsal-staff" },
  { login: "pap1017-ho-tos-rehearsal@pino.invalid", role: "pap1017-ho-tos-rehearsal-staff" },
]);
export function candidateFixtureKey(key: string, generation?: CandidateFixtureGeneration) {
  if (generation !== undefined && generation !== "retained-v2") throw Error("CANDIDATE_FIXTURE_GENERATION_INVALID");
  return key + (generation === "retained-v2" ? "-v2" : "");
}
export const v2Fixtures: readonly Fixture[] = Object.freeze(v1Fixtures.map(fixture => ({
  login: candidateFixtureKey(fixture.login.split("@")[0]!, "retained-v2") + "@pino.invalid",
  role: candidateFixtureKey(fixture.role, "retained-v2"),
})));

function requireProof(value: unknown): asserts value {
  if (!value) throw Error("CANDIDATE_RETAINED_FIXTURES_DRIFT");
}

// This exact proof is used before each v2 write and after cleanup. It admits
// no other active identity, unrecognized retired identity, request or grant.
export async function verifyRetiredCandidateFixtures(db: D1Database, centerId: string, login: string, expected: readonly Fixture[]) {
  const counts = await db.prepare([
    "SELECT (SELECT COUNT(*) FROM centers) centers,",
    "(SELECT COUNT(*) FROM centers WHERE id=? AND status='active') approved_center,",
    "(SELECT COUNT(*) FROM access_bootstrap_state) bootstraps,",
    "(SELECT COUNT(*) FROM access_bootstrap_state b JOIN access_users u ON u.id=b.founder_user_id",
    "JOIN access_staff_password_credentials c ON c.user_id=u.id AND c.login_identifier=b.normalized_email",
    "JOIN access_roles r ON r.id=b.founder_role_id",
    "JOIN access_role_assignments a ON a.user_id=u.id AND a.role_id=r.id",
    "WHERE b.bootstrap_key='founder-v1' AND b.normalized_email=? AND u.status='active' AND u.staff_member_id IS NULL",
    "AND r.role_key='founder' AND r.role_type='system' AND r.status='active' AND a.status='active'",
    "AND a.scope_type='GLOBAL' AND a.scope_id IS NULL AND a.effective_until IS NULL) founder,",
    "(SELECT COUNT(*) FROM access_users) users,",
    "(SELECT COUNT(*) FROM access_staff_password_credentials) credentials,",
    "(SELECT COUNT(*) FROM access_roles) roles,",
    "(SELECT COUNT(*) FROM access_role_assignments) grants,",
    "(SELECT COUNT(*) FROM access_role_assignments WHERE status='active') active_grants,",
    "(SELECT COUNT(*) FROM workforce_staff_members) staff,",
    "(SELECT COUNT(*) FROM workforce_staff_members WHERE status='active') active_staff,",
    "(SELECT COUNT(*) FROM workforce_staff_registration_requests) requests,",
    "(SELECT COUNT(*) FROM access_staff_sessions WHERE revoked_at IS NULL) sessions,",
    "(SELECT COUNT(*) FROM access_user_external_identities) external_identities",
  ].join(" ")).bind(centerId, login).first<Record<string, number>>();
  const n = expected.length;
  requireProof(counts && counts.centers === 1 && counts.approved_center === 1 &&
    counts.bootstraps === 1 && counts.founder === 1 && counts.users === n+1 &&
    counts.credentials === n+1 && counts.roles === n+1 && counts.grants === n+1 &&
    counts.active_grants === 1 && counts.staff === n && counts.active_staff === 0 &&
    counts.requests === n && counts.sessions === 0 && counts.external_identities === 0);
  const rows = await db.prepare([
    "SELECT c.login_identifier login,r.role_key role,u.id userId,s.id staffId,a.id assignmentId,q.id requestId",
    "FROM access_users u JOIN access_staff_password_credentials c ON c.user_id=u.id",
    "JOIN workforce_staff_members s ON s.id=u.staff_member_id",
    "JOIN access_role_assignments a ON a.user_id=u.id JOIN access_roles r ON r.id=a.role_id",
    "JOIN workforce_staff_registration_requests q ON q.approved_access_user_id=u.id",
    "AND q.approved_staff_member_id=s.id AND q.email_normalized=c.login_identifier",
    "WHERE u.status='suspended' AND s.status='inactive' AND r.role_type='custom' AND r.status='archived'",
    "AND a.status='removed' AND a.scope_type='CENTER' AND a.scope_id=? AND q.status='APPROVED'",
  ].join(" ")).bind(centerId).all<Fixture & {userId:string;staffId:string;assignmentId:string;requestId:string}>();
  requireProof(rows.success && rows.meta.changes === 0 && rows.meta.rows_written === 0 &&
    rows.results.length === n && ["userId","staffId","assignmentId","requestId"].every(key =>
      new Set(rows.results.map(row => row[key as "userId"])).size === n) &&
    expected.every(f => rows.results.filter(row => row.login === f.login && row.role === f.role).length === 1));
}
