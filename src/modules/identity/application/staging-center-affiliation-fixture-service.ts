import type { RequestContext } from "../../../app/request-context";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { identityAudit } from "./identity-support";

type StudentId = CanonicalId<"student_profile">;
type CenterId = CanonicalId<"center">;
type UserId = CanonicalId<"access_user">;
interface Input {
  studentId: StudentId;
  centerId: CenterId;
  actorId: UserId;
  expectedStudentVersion: number;
  idempotencyKeyHash: string;
  requestFingerprint: string;
}
interface Result {
  studentId: StudentId;
  centerId: CenterId;
  sourceReference: string;
  version: number;
  reused: boolean;
}
function fail(message: string, status = 409): never {
  throw new DomainError({
    code: status === 403 ? ErrorCode.AccessPermissionDenied : status === 400 ? ErrorCode.InvalidInput : ErrorCode.Conflict,
    category: status === 403 ? "forbidden" : status === 400 ? "validation" : "conflict",
    message, httpStatus: status,
  });
}
const hexHash = (value: string) => /^[0-9a-f]{64}$/.test(value);
const scope = "identity.staging_affiliation";

export class StagingCenterAffiliationFixtureService {
  constructor(private readonly db: D1Database) {}
  private async replay(input: Input): Promise<Result | null> {
    const row = await this.db.prepare(
      "SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?"
    ).bind(scope, input.idempotencyKeyHash).first<{request_fingerprint: string;result_json: string}>();
    if (!row) return null;
    if (row.request_fingerprint !== input.requestFingerprint)
      fail("Fixture idempotency key reused for another command");
    const result = JSON.parse(row.result_json) as Result;
    return { ...result, reused: true };
  }

  async create(context: RequestContext, input: Input): Promise<Result> {
    if (context.environment !== "staging") fail("Fixture writer is Staging only", 403);
    if (!Number.isSafeInteger(input.expectedStudentVersion) || input.expectedStudentVersion < 1 ||
        !hexHash(input.idempotencyKeyHash) || !hexHash(input.requestFingerprint))
      fail("Invalid fixture command", 400);
    const existing = await this.replay(input);
    if (existing) return existing;

    const at = new Date().toISOString();
    // Unique to this exact request; another command cannot impersonate its audit
    // by reusing a Student or guessing the command's idempotency key.
    const sourceReference = "PAP-1181:PAP-1232:" + context.requestId;
    const result: Result = {
      studentId: input.studentId, centerId: input.centerId,
      sourceReference, version: 1, reused: false,
    };
    const event = identityAudit(context, "identity.staging_center_affiliation_fixture_created", "student_profile",
      input.studentId, { centerId: input.centerId, sourceReference, jira: "PAP-1181" }, at);

    // The entire QA-only eligibility predicate executes *inside* the atomic
    // INSERT, not merely in a preflight SELECT vulnerable to an intervening write.
    const insert = this.db.prepare(`
      INSERT INTO student_center_affiliations
        (student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version)
      SELECT s.id,?,'INTAKE',?,?,?,1
        FROM student_profile_identity_view s JOIN centers c ON c.id=?
       WHERE s.id=? AND s.version=? AND s.status='ACTIVE' AND c.status='active'
         AND s.display_name LIKE '[QA PAP-1232]%'
         AND EXISTS (SELECT 1 FROM command_receipts cr
                     WHERE cr.command_scope='identity.student_intake.create' AND cr.subject_id=s.id)
         AND EXISTS (
           SELECT 1 FROM guardian_relationships g
           JOIN parent_user_identity_view p ON p.id=g.parent_user_id AND p.status='ACTIVE'
           JOIN parent_contact_identifiers ci ON ci.parent_user_id=p.id
           WHERE g.student_id=s.id AND g.status='ACTIVE'
             AND g.effective_from<=? AND (g.effective_until_exclusive IS NULL OR g.effective_until_exclusive>?)
             AND p.display_name LIKE '[QA PAP-1232]%'
             AND ci.identifier_type='EMAIL' AND ci.normalized_value LIKE '%@example.invalid'
             AND ci.verified_at IS NULL AND ci.retired_at IS NULL
         )
         AND NOT EXISTS (SELECT 1 FROM subscriptions sb WHERE sb.student_profile_id=s.id)
         AND NOT EXISTS (SELECT 1 FROM student_visits v WHERE v.student_profile_id=s.id)
         AND NOT EXISTS (SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=s.id)
    `).bind(input.centerId, sourceReference, at, input.actorId, input.centerId,
      input.studentId, input.expectedStudentVersion, at, at);
    const guard = "SELECT 1 FROM student_center_affiliations WHERE student_profile_id=? AND center_id=? AND source='INTAKE' AND source_reference=? AND assigned_at=? AND assigned_by_user_id=?";
    const proof = [input.studentId, input.centerId, sourceReference, at, input.actorId];
    // An invalid JSON sentinel aborts and rolls back the entire D1 batch when
    // the CAS INSERT did not create this precise request's affiliation.
    const audit = this.db.prepare(`
      INSERT INTO audit_events
        (id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
      SELECT ?,?,?,?,?,?,?,?,?,?,CASE WHEN EXISTS (${guard}) THEN ? ELSE '!' END,?
    `).bind(event.id, event.occurredAt, event.requestId, event.actorType, event.actorId,
      event.action, event.subjectType, event.subjectId, event.outcome, event.environment,
      ...proof, JSON.stringify(event.payload), event.schemaVersion);
    const receipt = this.db.prepare(`
      INSERT INTO command_receipts
        (id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
      SELECT ?,?,?,?,?,CASE WHEN EXISTS (${guard}) THEN ? ELSE '!' END,?
    `).bind(createCanonicalId<"command_receipt">(), scope, input.idempotencyKeyHash,
      input.requestFingerprint, input.studentId, ...proof, JSON.stringify(result), at);
    try {
      const changes = await new D1AtomicWriter(this.db).commit([insert, audit, receipt]);
      if (changes[0]?.meta?.changes !== 1 || changes[1]?.meta?.changes !== 1 || changes[2]?.meta?.changes !== 1)
        fail("Fixture creation and audit are not atomic");
      return result;
    } catch {
      const raced = await this.replay(input);
      if (raced) return raced;
      fail("Fixture eligibility or expected version rejected; no affiliation committed");
    }
  }
}
