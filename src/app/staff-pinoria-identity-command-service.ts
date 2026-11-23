import type { RequestContext } from "./request-context";
import { AuditRepository } from "../platform/audit/audit-repository";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";
import { D1AtomicWriter } from "../platform/persistence/atomic-writer";
import { PersonIdentityService } from "../modules/identity/application/person-identity-service";
import { identityAudit, identityNotFound } from "../modules/identity/application/identity-support";
import type { PersonId } from "../modules/identity/domain/person";
import { PinoriaSelfService } from "../modules/pinoria/application/pinoria-self-service";
import { StaffMemberService } from "../modules/workforce/application/staff-member-service";

type Mode = "CREATE_STAFF_ONLY_PERSON" | "LINK_EXISTING_STUDENT";
type Replay = { idempotencyKeyHash: string; requestFingerprint: string };
type Result = {
  staffMemberId: CanonicalId<"staff_member">;
  personId: PersonId;
  pinoriaSelfId: CanonicalId<"pinoria_self">;
  characterId: CanonicalId<"pinoria_character"> | null;
};
const SCOPE = "pinoria.staff-identity.resolve";

export class StaffPinoriaIdentityCommandService {
  private readonly people: PersonIdentityService;
  private readonly selfs: PinoriaSelfService;
  private readonly staff: StaffMemberService;
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {
    this.people = new PersonIdentityService(db, clock);
    this.selfs = new PinoriaSelfService(db, clock);
    this.staff = new StaffMemberService(db);
  }

  async execute(
    context: RequestContext,
    staffMemberId: CanonicalId<"staff_member">,
    mode: Mode,
    studentProfileId: CanonicalId<"student_profile"> | null,
    replay: Replay,
  ): Promise<Result> {
    const proof = await this.staff.getAccessProof(staffMemberId);
    if (!proof.active) forbidden();
    const prior = await this.receipt(replay.idempotencyKeyHash);
    if (prior) return this.replay(prior, replay);

    const at = this.clock().toISOString();
    const statements: D1PreparedStatement[] = [];
    const currentStaffLink = await this.people.staffLink(staffMemberId);
    let personId: PersonId;

    if (mode === "LINK_EXISTING_STUDENT") {
      if (!studentProfileId) identityNotFound("Student Profile");
      const existingStudentPerson = await this.people.personForStudent(studentProfileId);
      if (existingStudentPerson) {
        personId = existingStudentPerson.id;
      } else {
        const exists = await this.db.prepare("SELECT 1 ok FROM student_profile_identity_view WHERE id=?")
          .bind(studentProfileId).first<{ ok: number }>();
        if (!exists) identityNotFound("Student Profile");
        personId = createCanonicalId<"person">(this.clock().valueOf());
        statements.push(
          this.db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(personId, at, at),
          this.db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(studentProfileId, personId, at),
        );
        statements.push(
          this.audit(context, "identity.person_created", "person", personId, { sourceType: "STUDENT_PROFILE", sourceId: studentProfileId }, at),
          this.audit(context, "identity.student_person_linked", "person", personId, { studentProfileId, linkSource: "STUDENT_PINORIA_PROVISIONING" }, at),
        );
      }
      if (currentStaffLink && currentStaffLink.personId !== personId) identityConflict();
      if (!currentStaffLink) {
        statements.push(
          this.db.prepare("INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)").bind(staffMemberId, personId, at),
          this.audit(context, "identity.staff_person_linked", "person", personId, { staffMemberId, linkSource: "EXPLICIT_PERSON_RECONCILIATION" }, at),
        );
      }
    } else {
      if (currentStaffLink) {
        personId = currentStaffLink.personId;
      } else {
        personId = createCanonicalId<"person">(this.clock().valueOf());
        statements.push(
          this.db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(personId, at, at),
          this.db.prepare("INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'STAFF_PINORIA_PROVISIONING',?)").bind(staffMemberId, personId, at),
          this.audit(context, "identity.person_created", "person", personId, { sourceType: "STAFF_MEMBER", sourceId: staffMemberId }, at),
          this.audit(context, "identity.staff_person_linked", "person", personId, { staffMemberId, linkSource: "STAFF_PINORIA_PROVISIONING" }, at),
        );
      }
    }

    const currentSelf = await this.selfs.forPerson(personId);
    if (currentSelf?.status === "ARCHIVED") identityConflict("Pinoria Self is archived");
    const pinoriaSelfId = currentSelf?.id ?? createCanonicalId<"pinoria_self">(this.clock().valueOf());
    if (!currentSelf) {
      statements.push(
        this.db.prepare("INSERT INTO pinoria_selfs(id,person_id,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)").bind(pinoriaSelfId, personId, at, at),
        this.audit(context, "PINORIA_SELF_PROVISIONED", "pinoria_self", pinoriaSelfId, { personId }, at),
      );
    }
    const characterId = currentSelf ? await this.selfs.characterId(pinoriaSelfId) : null;
    const result: Result = { staffMemberId, personId, pinoriaSelfId, characterId };
    statements.push(
      this.db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)")
        .bind(createCanonicalId<"command_receipt">(), SCOPE, replay.idempotencyKeyHash, replay.requestFingerprint, staffMemberId, JSON.stringify(result), at),
    );

    try {
      await new D1AtomicWriter(this.db).commit(statements);
      return result;
    } catch (cause) {
      const raced = await this.receipt(replay.idempotencyKeyHash);
      if (raced) return this.replay(raced, replay);
      const message = String(cause);
      if (message.includes("command_receipts")) replayConflict();
      if (message.includes("UNIQUE") || message.includes("PERSON_RELATIONSHIP_IMMUTABLE")) identityConflict();
      throw cause;
    }
  }

  private audit(context: RequestContext, action: string, subjectType: string, subjectId: CanonicalId, payload: Record<string, unknown>, at: string) {
    return new AuditRepository(this.db).prepareAppend(identityAudit(context, action, subjectType, subjectId, payload, at));
  }
  private receipt(keyHash: string) {
    return this.db.prepare("SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?")
      .bind(SCOPE, keyHash).first<{ request_fingerprint: string; result_json: string }>();
  }
  private replay(row: { request_fingerprint: string; result_json: string }, replay: Replay): Result {
    if (row.request_fingerprint !== replay.requestFingerprint) replayConflict();
    return JSON.parse(row.result_json) as Result;
  }
}

function replayConflict(): never {
  throw new DomainError({ code: ErrorCode.WorkforceStaffOnboardingIdempotencyConflict, message: "Idempotency key was already used for a different command", category: "conflict", httpStatus: 409 });
}
function identityConflict(message = "StaffMember is already linked to another Person"): never {
  throw new DomainError({ code: ErrorCode.Conflict, message, category: "conflict", httpStatus: 409 });
}
function forbidden(): never {
  throw new DomainError({ code: ErrorCode.WorkforceStaffMemberInactive, message: "StaffMember is inactive", category: "forbidden", httpStatus: 403 });
}
