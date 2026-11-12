// PAP-1721 / Epic PAP-1705 PNR-AVATAR-CRUD: exact existing synthetic learner -> Person, NO Avatar.
// Founder authorization 2026-11-09. Reuse PAP-1689's audited Core business writer, never raw D1 patch.
import { createD1RestDatabase } from "./d1-rest-database";
import { createRequestContext } from "../src/app/request-context";
import { PersonIdentityService } from "../src/modules/identity/application/person-identity-service";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";

const ACCOUNT = "952c3c8a236f8e4cbcf6ee10b86ad70c";
const STAGING_DB = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const CENTER = "01a0b29a-3acd-7a18-a0f2-cf6016548ab5";
const STUDENT = "01a1a61c-ab78-7ade-8a26-37c0aaef0332";
const NAME = "[QA PAP-1232] Student PAP-1370 E2E Renamed 20261105";
const ADMISSION = "PAP1721_EXISTING_QA_STUDENT_CREATE_PERSON_ONLY_STAGING";
const TABLES = ["student_profiles", "persons", "pinoria_selfs", "student_center_affiliations",
  "access_role_permissions", "access_role_assignments",
  "pinoria_self_item_ownership", "pinoria_self_starter_claims"] as const;
function assert(ok: unknown, label: string): asserts ok {
  if (!ok) throw new Error("PAP1721_" + label);
}
async function count(db: D1Database, sql: string, args: unknown[] = []): Promise<number> {
  const row = await db.prepare(sql).bind(...args).first<{ n: number }>();
  assert(row && Number.isSafeInteger(row.n), "COUNT_READ_INVALID");
  return row.n;
}
type Counts = { [K in (typeof TABLES)[number]]: number };
async function snapshot(db: D1Database): Promise<Counts> {
  const values = await Promise.all(TABLES.map(name => count(db, "SELECT COUNT(*) AS n FROM " + name)));
  return Object.fromEntries(TABLES.map((name, index) => [name, values[index]])) as Counts;
}
export async function run(): Promise<void> {
  assert(process.env.PINO_TARGET_ENV === "staging", "STAGING_ONLY");
  assert(process.env.PAP1721_FIXTURE_ADMISSION === ADMISSION, "EXPLICIT_FOUNDER_ADMISSION_REQUIRED");
  assert(process.env.GITHUB_ACTOR === "vmtct", "FOUNDER_GITHUB_ACTOR_REQUIRED");
  assert(/^[0-9a-f]{40}$/.test(process.env.CORE_SHA ?? ""), "EXACT_MAIN_SHA_REQUIRED");
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  assert(token, "STAGING_D1_TOKEN_MISSING");
  const db = createD1RestDatabase({ accountId: ACCOUNT, databaseId: STAGING_DB, token });
  const studentId = parseCanonicalId<"student_profile">(STUDENT);

  // All conditions are tied to one existing synthetic/affiliated Student; no real Person is touched.
  const student = await db.prepare(
    "SELECT id,display_name,status,version FROM student_profiles WHERE id=?",
  ).bind(STUDENT).first<{ id: string; display_name: string; status: string; version: number }>();
  assert(student?.id === STUDENT && student.status === "ACTIVE" &&
    student.display_name === NAME && student.version === 2, "EXACT_QA_STUDENT_PRECONDITION");
  const affiliation = await db.prepare(
    "SELECT a.center_id,a.source,a.source_reference,c.status AS center_status FROM student_center_affiliations a JOIN centers c ON c.id=a.center_id WHERE a.student_profile_id=?",
  ).bind(STUDENT).first<{ center_id: string; source: string; source_reference: string; center_status: string }>();
  assert(affiliation?.center_id === CENTER && affiliation.source === "INTAKE" &&
    affiliation.source_reference.startsWith("PAP-1181:PAP-1232:") &&
    affiliation.center_status === "active", "EXACT_QA_CENTER_AFFILIATION_REQUIRED");
  assert(await count(db, "SELECT COUNT(*) n FROM guardian_relationships g JOIN parent_users p ON p.id=g.parent_user_id JOIN parent_contact_identifiers c ON c.parent_user_id=p.id WHERE g.student_id=? AND g.status='ACTIVE' AND p.status='ACTIVE' AND c.identifier_type='EMAIL' AND c.normalized_value LIKE '%@example.invalid' AND c.retired_at IS NULL AND c.verified_at IS NULL", [STUDENT]) === 1,
    "QA_GUARDIAN_AND_INVALID_CONTACT_REQUIRED");
  assert(await count(db, "SELECT COUNT(*) n FROM person_student_profile_links WHERE student_profile_id=?", [STUDENT]) === 0,
    "EXACT_STUDENT_ALREADY_HAS_PERSON_NO_RETRY");
  assert(await count(db, "SELECT COUNT(*) n FROM pinoria_selfs WHERE person_id IN (SELECT person_id FROM person_student_profile_links WHERE student_profile_id=?)", [STUDENT]) === 0,
    "AVATAR_MUST_BE_ABSENT");
  const before = await snapshot(db);
  const context = createRequestContext("staging");
  const person = await new PersonIdentityService(db).ensureForStudent(context, studentId);
  const linked = await db.prepare(
    "SELECT l.person_id,a.center_id FROM person_student_profile_links l JOIN student_center_affiliations a ON a.student_profile_id=l.student_profile_id WHERE l.student_profile_id=?",
  ).bind(STUDENT).first<{ person_id: string; center_id: string }>();
  assert(linked?.person_id === person.id && linked.center_id === CENTER, "EXACT_PERSON_CENTER_READBACK");
  assert(await count(db, "SELECT COUNT(*) n FROM pinoria_selfs WHERE person_id=?", [person.id]) === 0,
    "PERSON_MUST_HAVE_NO_AVATAR");
  const after = await snapshot(db);
  assert(after.persons === before.persons + 1, "PERSON_DELTA_NOT_ONE");
  for (const name of ["student_profiles", "pinoria_selfs", "student_center_affiliations",
    "access_role_permissions", "access_role_assignments", "pinoria_self_item_ownership",
    "pinoria_self_starter_claims"] as const) {
    assert(after[name] === before[name], "UNAUTHORIZED_DELTA_" + name);
  }
  const auditCount = await count(db,
    "SELECT COUNT(*) AS n FROM audit_events WHERE request_id=? AND environment='staging' AND action IN ('identity.person_created','identity.student_person_linked')",
    [context.requestId]);
  assert(auditCount === 2, "CANONICAL_PERSON_AUDIT_PAIR_REQUIRED");
  console.log(JSON.stringify({ outcome: "PASS", epic: "PAP-1705 PNR-AVATAR-CRUD",
    jiraTask: "PAP-1721", operation: "EXISTING_QA_STUDENT_TO_PERSON_NO_AVATAR",
    coreSha: process.env.CORE_SHA, studentId, centerId: CENTER, personId: person.id,
    auditRequestId: context.requestId, auditCount, before, after,
    avatarAbsent: true, starterIssued: false, itemsIssued: false, productionMutation: false }));
}
if (process.argv[1]?.includes("pap1721-existing-qa-student-person-fixture")) {
  run().catch(error => {
    console.error(JSON.stringify({ jiraTask: "PAP-1721", outcome: "FAIL_SAFE_OR_PARTIAL_WRITE",
      detail: String(error).slice(0,430), instruction: "Inspect Staging D1/audit before any retry; never assume rollback." }));
    process.exitCode = 1;
  });
}
