import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { Person, PersonId, StaffPersonLink, StudentPersonLink } from "../domain/person";
import { identityAudit, identityNotFound } from "./identity-support";

interface PersonRow { id: string; created_at: string; updated_at: string; version: number }
interface StudentLinkRow { student_profile_id: string; person_id: string; link_source: StudentPersonLink["linkSource"]; created_at: string }
interface StaffLinkRow { staff_member_id: string; person_id: string; link_source: StaffPersonLink["linkSource"]; created_at: string }

export class PersonIdentityService {
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {}

  async get(id: PersonId): Promise<Person | null> {
    const row = await this.db.prepare(`SELECT id,created_at,updated_at,version FROM persons WHERE id=?`).bind(id).first<PersonRow>();
    return row ? mapPerson(row) : null;
  }

  async personForStudent(studentProfileId: CanonicalId<"student_profile">): Promise<Person | null> {
    const row = await this.db.prepare(`SELECT p.id,p.created_at,p.updated_at,p.version FROM person_student_profile_links l JOIN persons p ON p.id=l.person_id WHERE l.student_profile_id=?`).bind(studentProfileId).first<PersonRow>();
    return row ? mapPerson(row) : null;
  }

  async personForStaff(staffMemberId: CanonicalId<"staff_member">): Promise<Person | null> {
    const row = await this.db.prepare(`SELECT p.id,p.created_at,p.updated_at,p.version FROM person_staff_member_links l JOIN persons p ON p.id=l.person_id WHERE l.staff_member_id=?`).bind(staffMemberId).first<PersonRow>();
    return row ? mapPerson(row) : null;
  }

  async studentLink(studentProfileId: CanonicalId<"student_profile">): Promise<StudentPersonLink | null> {
    const row = await this.db.prepare(`SELECT student_profile_id,person_id,link_source,created_at FROM person_student_profile_links WHERE student_profile_id=?`).bind(studentProfileId).first<StudentLinkRow>();
    return row ? { studentProfileId: parseCanonicalId<"student_profile">(row.student_profile_id), personId: parseCanonicalId<"person">(row.person_id), linkSource: row.link_source, createdAt: row.created_at } : null;
  }

  async staffLink(staffMemberId: CanonicalId<"staff_member">): Promise<StaffPersonLink | null> {
    const row = await this.db.prepare(`SELECT staff_member_id,person_id,link_source,created_at FROM person_staff_member_links WHERE staff_member_id=?`).bind(staffMemberId).first<StaffLinkRow>();
    return row ? { staffMemberId: parseCanonicalId<"staff_member">(row.staff_member_id), personId: parseCanonicalId<"person">(row.person_id), linkSource: row.link_source, createdAt: row.created_at } : null;
  }

  async ensureForStudent(context: RequestContext, studentProfileId: CanonicalId<"student_profile">): Promise<Person> {
    const current = await this.personForStudent(studentProfileId);
    if (current) return current;
    const exists = await this.db.prepare(`SELECT 1 ok FROM student_profiles WHERE id=?`).bind(studentProfileId).first<{ ok: number }>();
    if (!exists) identityNotFound("Student Profile");
    const personId = createCanonicalId<"person">(this.clock().valueOf());
    const at = this.clock().toISOString();
    try {
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)`).bind(personId, at, at),
        this.db.prepare(`INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)`).bind(studentProfileId, personId, at),
        new AuditRepository(this.db).prepareAppend(identityAudit(context, "identity.person_created", "person", personId, { sourceType: "STUDENT_PROFILE", sourceId: studentProfileId }, at)),
        new AuditRepository(this.db).prepareAppend(identityAudit(context, "identity.student_person_linked", "person", personId, { studentProfileId, linkSource: "STUDENT_PINORIA_PROVISIONING" }, at)),
      ]);
      return (await this.get(personId))!;
    } catch (error) {
      const converged = await this.personForStudent(studentProfileId);
      if (converged) return converged;
      throw mapPersonWriteError(error);
    }
  }

  async createAndLinkStaff(context: RequestContext, staffMemberId: CanonicalId<"staff_member">): Promise<Person> {
    const current = await this.personForStaff(staffMemberId);
    if (current) return current;
    const personId = createCanonicalId<"person">(this.clock().valueOf());
    const at = this.clock().toISOString();
    try {
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)`).bind(personId, at, at),
        this.db.prepare(`INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'STAFF_PINORIA_PROVISIONING',?)`).bind(staffMemberId, personId, at),
        new AuditRepository(this.db).prepareAppend(identityAudit(context, "identity.person_created", "person", personId, { sourceType: "STAFF_MEMBER", sourceId: staffMemberId }, at)),
        new AuditRepository(this.db).prepareAppend(identityAudit(context, "identity.staff_person_linked", "person", personId, { staffMemberId, linkSource: "STAFF_PINORIA_PROVISIONING" }, at)),
      ]);
      return (await this.get(personId))!;
    } catch (error) {
      const converged = await this.personForStaff(staffMemberId);
      if (converged) return converged;
      throw mapPersonWriteError(error);
    }
  }

  async linkStaffToPerson(context: RequestContext, staffMemberId: CanonicalId<"staff_member">, personId: PersonId): Promise<Person> {
    const person = await this.get(personId);
    if (!person) identityNotFound("Person");
    const current = await this.staffLink(staffMemberId);
    if (current) {
      if (current.personId === personId) return person;
      identityConflict("StaffMember is already linked to another Person");
    }
    const at = this.clock().toISOString();
    try {
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)`).bind(staffMemberId, personId, at),
        new AuditRepository(this.db).prepareAppend(identityAudit(context, "identity.staff_person_linked", "person", personId, { staffMemberId, linkSource: "EXPLICIT_PERSON_RECONCILIATION" }, at)),
      ]);
      return person;
    } catch (error) {
      const converged = await this.staffLink(staffMemberId);
      if (converged?.personId === personId) return person;
      if (converged) identityConflict("StaffMember is already linked to another Person");
      throw mapPersonWriteError(error);
    }
  }
}

function mapPerson(row: PersonRow): Person {
  return { id: parseCanonicalId<"person">(row.id), createdAt: row.created_at, updatedAt: row.updated_at, version: row.version };
}

function mapPersonWriteError(error: unknown): Error {
  const message = String(error);
  if (message.includes("UNIQUE") || message.includes("PERSON_RELATIONSHIP_IMMUTABLE")) {
    return new DomainError({ code: ErrorCode.Conflict, message: "Person relationship conflicts with canonical identity", category: "conflict", httpStatus: 409, cause: error });
  }
  return error instanceof Error ? error : new Error(message);
}

function identityConflict(message: string): never {
  throw new DomainError({ code: ErrorCode.Conflict, message, category: "conflict", httpStatus: 409 });
}
