// PAP-2094 / Epic PAP-1974 PNR-STARTER-SET G4.
// PAP-2094: one dedicated Staging QA learner + Center affiliations + Persons; NO Self.
// Only canonical Core business writers may insert data. Never target Production or patch legacy rows.
import { createD1RestDatabase } from "./d1-rest-database";
import { createRequestContext } from "../src/app/request-context";
import { StudentIntakeService } from "../src/modules/identity/application/student-intake-service";
import { StagingCenterAffiliationFixtureService } from "../src/modules/identity/application/staging-center-affiliation-fixture-service";
import { PersonIdentityService } from "../src/modules/identity/application/person-identity-service";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";

const ACCOUNT = "952c3c8a236f8e4cbcf6ee10b86ad70c";
const STAGING_DB = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const CENTER = "019d1000-0001-7000-8000-000000000001";
const FIXTURES = ["F"].map(suffix => ({
  student: "[QA PAP-1232] PAP-2094 Starter Second Center Create " + suffix,
  parent: "[QA PAP-1232] PAP-2094 Starter Second Center Guardian " + suffix,
  email: "pnr-starter-pap2094-" + suffix.toLowerCase() + "@example.invalid",
  suffix,
}));
const ADMISSION = "PAP2094_EXACT_SECOND_CENTER_ONE_QA_STUDENT_GUARDIAN_PERSON_STAGING_ONLY";
const TABLES = [
  "student_profiles", "persons", "person_student_profile_links", "pinoria_selfs", "student_center_affiliations",
  "parent_users", "guardian_relationships", "parent_contact_identifiers",
  "access_role_permissions", "access_role_assignments",
  "pinoria_self_item_ownership", "pinoria_self_starter_claims",
] as const;
function assert(ok: unknown, label: string): asserts ok {
  if (!ok) throw new Error("PAP2094_" + label);
}
async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, "0")).join("");
}
async function count(db: D1Database, sql: string, args: unknown[] = []): Promise<number> {
  const row = await db.prepare(sql).bind(...args).first<{ n: number }>();
  assert(row && Number.isSafeInteger(row.n), "READBACK_COUNT_INVALID");
  return row.n;
}
type Counts = { [K in (typeof TABLES)[number]]: number };
async function snapshot(db: D1Database): Promise<Counts> {
  const values = await Promise.all(TABLES.map(name => count(db, "SELECT COUNT(*) AS n FROM " + name)));
  return Object.fromEntries(TABLES.map((name, index) => [name, values[index]])) as Counts;
}
export async function run(): Promise<void> {
  assert(process.env.PINO_TARGET_ENV === "staging", "STAGING_ONLY");
  assert(process.env.PAP2094_FIXTURE_ADMISSION === ADMISSION, "EXACT_QA_ADMISSION_REQUIRED");
  assert(process.env.GITHUB_ACTOR === "vmtct", "FOUNDER_GITHUB_ACTOR_REQUIRED");
  assert(/^[0-9a-f]{40}$/.test(process.env.CORE_SHA ?? ""), "EXACT_MAIN_SHA_REQUIRED");
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  assert(token, "STAGING_D1_TOKEN_MISSING");
  const db = createD1RestDatabase({ accountId: ACCOUNT, databaseId: STAGING_DB, token });
  const centerId = parseCanonicalId<"center">(CENTER);
  // Require installed Avatar schema contract, tolerate unrelated later migrations.
  const installed = await db.prepare("SELECT name FROM d1_migrations WHERE name=?")
    .bind("0181_pinoria_starter_personal_slots.sql").first<{ name: string }>();
  assert(installed?.name === "0181_pinoria_starter_personal_slots.sql", "MIGRATION_0181_CONTRACT_REQUIRED");
  const center = await db.prepare("SELECT status,display_name FROM centers WHERE id=?").bind(CENTER)
    .first<{ status: string; display_name: string }>();
  assert(center?.status === "active" && center.display_name === "Pinoria Staging Fixture", "PINORIA_STAGING_FIXTURE_CENTER_REQUIRED");
  for (const f of FIXTURES) {
    assert(await count(db, "SELECT COUNT(*) AS n FROM student_profiles WHERE display_name=?", [f.student]) === 0,
      "EXACT_QA_STUDENT_ALREADY_EXISTS_NO_RETRY");
    assert(await count(db, "SELECT COUNT(*) AS n FROM parent_contact_identifiers WHERE identifier_type='EMAIL' AND normalized_value=?", [f.email]) === 0,
      "QA_PARENT_EMAIL_ALREADY_EXISTS_NO_RETRY");
  }
  const bootstrap = await db.prepare(
    "SELECT founder_user_id FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'",
  ).first<{ founder_user_id: string }>();
  assert(bootstrap?.founder_user_id, "FOUNDER_BOOTSTRAP_REQUIRED");
  const actorId = parseCanonicalId<"access_user">(bootstrap.founder_user_id);
  const receipts: unknown[] = [];
  for (const fixture of FIXTURES) {
    const before = await snapshot(db);
    const context = createRequestContext("staging");
    const now = new Date();
    const intake = await new StudentIntakeService(db).create(context, {
      displayName: fixture.student,
      birthYear: 2015, birthMonth: null, birthDay: null, birthPrecision: "YEAR_ONLY",
      relationshipType: "PARENT",
      effectiveFrom: new Date(now.getTime() - 1000).toISOString(),
      guardianDisplayName: fixture.parent, contactType: "EMAIL", contactValue: fixture.email,
      idempotencyKeyHash: await sha256("PAP-2094:intake:one-shot:v1:" + fixture.suffix),
      requestFingerprint: await sha256("PAP-2094:student+parent:" + fixture.student + ":" + fixture.email),
    });
    const studentId = intake.studentProfileId;
    const student = await db.prepare("SELECT version,status,display_name FROM student_profiles WHERE id=?")
      .bind(studentId).first<{ version: number; status: string; display_name: string }>();
    assert(student?.status === "ACTIVE" && student.display_name === fixture.student && student.version === 1,
      "BUSINESS_STUDENT_READBACK_FAILED");
    const affiliation = await new StagingCenterAffiliationFixtureService(db).create(context, {
      studentId, centerId, actorId, expectedStudentVersion: 1,
      idempotencyKeyHash: await sha256("PAP-2094:affiliation:" + studentId),
      requestFingerprint: await sha256("PAP-2094:" + studentId + ":" + CENTER),
    });
    assert(affiliation.centerId === centerId && !affiliation.reused, "CENTER_AFFILIATION_READBACK_FAILED");
    const person = await new PersonIdentityService(db).ensureForStudent(context, studentId);
    const linked = await db.prepare(
      "SELECT l.person_id, a.center_id FROM person_student_profile_links l JOIN student_center_affiliations a ON a.student_profile_id=l.student_profile_id WHERE l.student_profile_id=?",
    ).bind(studentId).first<{ person_id: string; center_id: string }>();
    assert(linked?.person_id === person.id && linked.center_id === CENTER, "PERSON_CENTER_LINK_FAILED");
    assert(await count(db, "SELECT COUNT(*) AS n FROM pinoria_selfs WHERE person_id=?", [person.id]) === 0,
      "SELF_MUST_BE_ABSENT");
    const after = await snapshot(db);
    assert(after.student_profiles === before.student_profiles + 1, "STUDENT_COUNT_DELTA");
    assert(after.persons === before.persons + 1, "PERSON_COUNT_DELTA");
    assert(after.person_student_profile_links === before.person_student_profile_links + 1, "PERSON_LINK_DELTA");
    assert(after.student_center_affiliations === before.student_center_affiliations + 1, "CENTER_COUNT_DELTA");
    for (const name of ["parent_users", "guardian_relationships", "parent_contact_identifiers"] as const) {
      assert(after[name] === before[name] + 1, "SYNTHETIC_GUARDIAN_DELTA_" + name);
    }
    for (const name of ["pinoria_selfs", "access_role_permissions", "access_role_assignments",
      "pinoria_self_item_ownership", "pinoria_self_starter_claims"] as const) {
      assert(after[name] === before[name], "UNAUTHORIZED_COUNT_DELTA_" + name);
    }
    const auditCount = await count(db,
      "SELECT COUNT(*) AS n FROM audit_events WHERE request_id=? AND environment='staging'",
      [context.requestId]);
    assert(auditCount >= 6, "BUSINESS_AUDIT_READBACK_MISSING");
    receipts.push({
      outcome: "PASS", epic: "PAP-1974 PNR-STARTER-SET", jiraTask: "PAP-2094",
      fixture: fixture.suffix, operation: "EXACT_ONE_STAGING_QA_STUDENT_CENTER_PERSON_WITHOUT_SELF",
      sourceSha: process.env.CORE_SHA, centerId,
      studentProfileId: studentId, personId: person.id,
      parentUserId: intake.parentUserId, auditRequestId: context.requestId, auditCount,
      before, after, selfAbsent: true, starterIssued: false, itemsIssued: false,
      productionMutation: false,
    });
  }
  assert(receipts.length === 1, "EXACT_ONE_RECEIPT_REQUIRED");
  console.log(JSON.stringify({outcome:"PASS", jiraTask:"PAP-2094", epic:"PAP-1974 Pinoria Starter Set", receipts, noAvatar:true, productionMutation:false}));

}
if (process.argv[1]?.includes("pap2094-one-person-staging-fixture")) {
  run().catch(error => {
    console.error(JSON.stringify({ jiraTask: "PAP-2094", outcome: "FAIL_SAFE_OR_PARTIAL_WRITE",
      detail: String(error).slice(0,480), instruction: "Inspect Staging D1 and audit before any retry; NEVER assume rollback." }));
    process.exitCode = 1;
  });
}
