// PAP-2062 Verified Primary Phone Fixture for Afterschool PIN / PAP-1832 Piner Identity.
import { createD1RestDatabase } from "./d1-rest-database";
import { createRequestContext } from "../src/app/request-context";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";

const student = "01a1e39e-334a-7f30-aaae-ad199de908e1";
const parent = "01a1cb3a-7036-7076-9259-5f73d94c0127";
const center = "01a0b29a-3acd-7a18-a0f2-cf6016548ab5";

async function run() {
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!token || process.env.PINO_TARGET_ENV !== "staging" ||
      process.env.PAP2062_FIXTURE_ADMISSION !== "VERIFY_PAP2062_QA_STU_PRIMARY_PHONE_ONLY") {
    throw new Error("STAGING_FIXTURE_ADMISSION_REQUIRED");
  }
  const db = createD1RestDatabase({
    accountId: "952c3c8a236f8e4cbcf6ee10b86ad70c",
    databaseId: "a1eb92f1-66b8-4f03-a01b-73dfec1480f4",
    token,
  });
  const context = createRequestContext("staging");
  const rows = await db.prepare(`
    SELECT c.id, c.verified_at
    FROM parent_contact_identifiers c
    JOIN parent_users p ON p.id=c.parent_user_id AND p.status='ACTIVE'
    JOIN guardian_relationships g ON g.parent_user_id=p.id
    JOIN student_profiles s ON s.id=g.student_id AND s.status='ACTIVE'
    JOIN student_center_affiliations a ON a.student_profile_id=s.id
    WHERE s.id=? AND s.display_name='QA Stu' AND p.id=? AND a.center_id=?
      AND g.status='ACTIVE' AND g.effective_from<=?
      AND (g.effective_until_exclusive IS NULL OR g.effective_until_exclusive>?)
      AND c.identifier_type='PHONE' AND c.is_primary=1 AND c.retired_at IS NULL
  `).bind(student, parent, center, new Date().toISOString(), new Date().toISOString())
    .all<{id: string; verified_at: string | null}>();
  if (rows.results.length !== 1) throw new Error("EXACT_QA_CONTACT_REQUIRED");
  const contact = rows.results[0]!;
  if (contact.verified_at) throw new Error("ALREADY_VERIFIED_CHECK_EXISTING_AUDIT");
  const service = new ParentUserService(db);
  const verified = await service.verifyContact(context, parseCanonicalId<"parent_contact_identifier">(contact.id));
  const audit = await db.prepare(`
    SELECT id FROM audit_events
    WHERE request_id=? AND action='identity.parent_contact_identifier_verified' AND subject_id=? AND environment='staging' AND outcome='succeeded'
  `).bind(context.requestId, contact.id).first<{id:string}>();
  if (!verified.verifiedAt || verified.parentUserId !== parent || !verified.isPrimary ||
      verified.retiredAt || !audit) throw new Error("VERIFICATION_READBACK_FAILED");
  console.log(JSON.stringify({task:"PAP-2062", student, parent, center, verified:true, auditId:audit.id, requestId:context.requestId}));
}

run().catch(() => {
  console.error("PAP-2062 stopped. Inspect the exact fixture and audit before retry.");
  process.exitCode = 1;
});
