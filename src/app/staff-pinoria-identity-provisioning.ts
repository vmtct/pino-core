import type { RequestContext } from "./request-context";
import type { PersonGender } from "../modules/identity/domain/person";
import { AuditRepository } from "../platform/audit/audit-repository";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../platform/ids/canonical-id";
import { identityAudit, identityNotFound } from "../modules/identity/application/identity-support";
import { normalizePersonMobile } from "../modules/identity/application/person-actor-bootstrap";

export type StaffPinoriaIdentityChoice =
  | { mode: "CREATE_STAFF_ONLY_PERSON" }
  | { mode: "LINK_EXISTING_STUDENT"; studentProfileId: CanonicalId<"student_profile"> };

export interface PreparedStaffPinoriaIdentity {
  personId: CanonicalId<"person">;
  pinoriaSelfId: CanonicalId<"pinoria_self">;
  statements: D1PreparedStatement[];
}

interface StaffLinkRow { person_id: string }
interface StudentLinkRow { person_id: string }
interface SelfRow { id: string; status: "ACTIVE" | "ARCHIVED" }

export async function prepareStaffPinoriaIdentity(
  db: D1Database,
  context: RequestContext,
  staffMemberId: CanonicalId<"staff_member">,
  choice: StaffPinoriaIdentityChoice,
  at: string,
  staffProfile?: { fullName: string; mobile: string | null; gender?: PersonGender | null },
): Promise<PreparedStaffPinoriaIdentity> {
  const statements: D1PreparedStatement[] = [];
  const currentStaffLink = await db.prepare(
    "SELECT person_id FROM person_staff_member_links WHERE staff_member_id=?",
  ).bind(staffMemberId).first<StaffLinkRow>();

  let personId: CanonicalId<"person">;
  if (choice.mode === "LINK_EXISTING_STUDENT") {
    const studentExists = await db.prepare("SELECT 1 ok FROM student_profile_identity_view WHERE id=?")
      .bind(choice.studentProfileId).first<{ ok: number }>();
    if (!studentExists) identityNotFound("Student Profile");
    const currentStudentLink = await db.prepare(
      "SELECT person_id FROM person_student_profile_links WHERE student_profile_id=?",
    ).bind(choice.studentProfileId).first<StudentLinkRow>();

    if (currentStaffLink && currentStudentLink && currentStaffLink.person_id !== currentStudentLink.person_id) {
      conflict("StaffMember and Student Profile are already linked to different Persons");
    }
    if (currentStaffLink) {
      personId = parseCanonicalId<"person">(currentStaffLink.person_id);
    } else if (currentStudentLink) {
      personId = parseCanonicalId<"person">(currentStudentLink.person_id);
    } else {
      personId = createCanonicalId<"person">();
      statements.push(
        db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)")
          .bind(personId, at, at),
        db.prepare(
          "INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)",
        ).bind(choice.studentProfileId, personId, at),
        audit(db, context, "identity.person_created", personId, {
          sourceType: "STUDENT_PROFILE", sourceId: choice.studentProfileId,
        }, at),
        audit(db, context, "identity.student_person_linked", personId, {
          studentProfileId: choice.studentProfileId, linkSource: "STUDENT_PINORIA_PROVISIONING",
        }, at),
      );
    }
    if (currentStaffLink && !currentStudentLink) {
      statements.push(
        db.prepare(
          "INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)",
        ).bind(choice.studentProfileId, personId, at),
        audit(db, context, "identity.student_person_linked", personId, {
          studentProfileId: choice.studentProfileId, linkSource: "STUDENT_PINORIA_PROVISIONING",
        }, at),
      );
    }
    if (!currentStaffLink) {
      statements.push(
        db.prepare(
          "INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)",
        ).bind(staffMemberId, personId, at),
        audit(db, context, "identity.staff_person_linked", personId, {
          staffMemberId, linkSource: "EXPLICIT_PERSON_RECONCILIATION",
        }, at),
      );
    }
  } else if (currentStaffLink) {
    personId = parseCanonicalId<"person">(currentStaffLink.person_id);
  } else {
    const staffRow = await db.prepare("SELECT display_label FROM workforce_staff_members WHERE id=?")
      .bind(staffMemberId).first<{ display_label: string }>();
    const fullName = staffProfile?.fullName.trim() || staffRow?.display_label;
    if (!fullName) identityNotFound("Staff Member");
    personId = createCanonicalId<"person">();
    statements.push(
      db.prepare("INSERT INTO persons(id,full_name,mobile,gender,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)")
        .bind(personId, fullName, normalizePersonMobile(staffProfile?.mobile ?? null), staffProfile?.gender ?? null, at, at),
      db.prepare(
        "INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'STAFF_PINORIA_PROVISIONING',?)",
      ).bind(staffMemberId, personId, at),
      audit(db, context, "identity.person_created", personId, {
        sourceType: "STAFF_MEMBER", sourceId: staffMemberId,
      }, at),
      audit(db, context, "identity.staff_person_linked", personId, {
        staffMemberId, linkSource: "STAFF_PINORIA_PROVISIONING",
      }, at),
    );
  }

  const currentSelf = await db.prepare(
    "SELECT id,status FROM pinoria_selfs WHERE person_id=?",
  ).bind(personId).first<SelfRow>();
  if (currentSelf?.status === "ARCHIVED") conflict("Pinoria Self is archived");
  const pinoriaSelfId = currentSelf
    ? parseCanonicalId<"pinoria_self">(currentSelf.id)
    : createCanonicalId<"pinoria_self">();

  if (!currentSelf) {
    statements.push(
      db.prepare(
        "INSERT INTO pinoria_selfs(id,person_id,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)",
      ).bind(pinoriaSelfId, personId, at, at),
      new AuditRepository(db).prepareAppend(identityAudit(
        context,
        "PINORIA_SELF_PROVISIONED",
        "pinoria_self",
        pinoriaSelfId,
        { personId },
        at,
      )),
    );
  }

  return { personId, pinoriaSelfId, statements };
}

function audit(
  db: D1Database,
  context: RequestContext,
  action: string,
  personId: CanonicalId<"person">,
  payload: Record<string, unknown>,
  at: string,
): D1PreparedStatement {
  return new AuditRepository(db).prepareAppend(
    identityAudit(context, action, "person", personId, payload, at),
  );
}

function conflict(message: string): never {
  throw new DomainError({
    code: ErrorCode.Conflict,
    message,
    category: "conflict",
    httpStatus: 409,
  });
}
