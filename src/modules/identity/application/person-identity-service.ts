import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { ParentPersonLink, Person, PersonId, StaffPersonLink, StudentPersonLink } from "../domain/person";
import { identityAudit, identityNotFound } from "./identity-support";
import { normalizePersonMobile, prepareExplicitPersonRoleLink, preparePersonBootstrap } from "./person-actor-bootstrap";

interface PersonRow { id: string; full_name: string | null; gender: Person["gender"]; birth_year: number | null; birth_month: number | null; birth_day: number | null; birth_precision: Person["birthPrecision"]; mobile: string | null; created_at: string; updated_at: string; version: number }
interface StudentLinkRow { student_profile_id: string; person_id: string; link_source: StudentPersonLink["linkSource"]; created_at: string }
interface ParentLinkRow { parent_user_id: string; person_id: string; link_source: ParentPersonLink["linkSource"]; created_at: string }
interface StaffLinkRow { staff_member_id: string; person_id: string; link_source: StaffPersonLink["linkSource"]; created_at: string }

export class PersonIdentityService {
  constructor(private readonly db: D1Database, private readonly clock: () => Date = () => new Date()) {}

  async get(id: PersonId): Promise<Person | null> {
    const row = await this.db.prepare(`SELECT id,full_name,gender,birth_year,birth_month,birth_day,birth_precision,mobile,created_at,updated_at,version FROM persons WHERE id=?`).bind(id).first<PersonRow>();
    return row ? mapPerson(row) : null;
  }

  async personForStudent(studentProfileId: CanonicalId<"student_profile">): Promise<Person | null> {
    const link = await this.studentLink(studentProfileId);
    return link ? this.get(link.personId) : null;
  }

  async personForParent(parentUserId: CanonicalId<"parent_user">): Promise<Person | null> {
    const row = await this.db.prepare(`SELECT p.id,p.full_name,p.gender,p.birth_year,p.birth_month,p.birth_day,p.birth_precision,p.mobile,p.created_at,p.updated_at,p.version FROM person_parent_user_links l JOIN persons p ON p.id=l.person_id WHERE l.parent_user_id=?`).bind(parentUserId).first<PersonRow>();
    return row ? mapPerson(row) : null;
  }

  async personForStaff(staffMemberId: CanonicalId<"staff_member">): Promise<Person | null> {
    const row = await this.db.prepare(`SELECT p.id,p.full_name,p.gender,p.birth_year,p.birth_month,p.birth_day,p.birth_precision,p.mobile,p.created_at,p.updated_at,p.version FROM person_staff_member_links l JOIN persons p ON p.id=l.person_id WHERE l.staff_member_id=?`).bind(staffMemberId).first<PersonRow>();
    return row ? mapPerson(row) : null;
  }

  async studentLink(studentProfileId: CanonicalId<"student_profile">): Promise<StudentPersonLink | null> {
    const row = await this.db.prepare(`SELECT student_profile_id,person_id,link_source,created_at FROM person_student_profile_links WHERE student_profile_id=?
      UNION ALL
      SELECT student_profile_id,person_id,link_source,created_at FROM person_student_profile_explicit_links WHERE student_profile_id=?
      LIMIT 1`).bind(studentProfileId,studentProfileId).first<StudentLinkRow>();
    return row ? { studentProfileId: parseCanonicalId<"student_profile">(row.student_profile_id), personId: parseCanonicalId<"person">(row.person_id), linkSource: row.link_source, createdAt: row.created_at } : null;
  }

  async parentLink(parentUserId: CanonicalId<"parent_user">): Promise<ParentPersonLink | null> {
    const row = await this.db.prepare(`SELECT parent_user_id,person_id,link_source,created_at FROM person_parent_user_links WHERE parent_user_id=?`).bind(parentUserId).first<ParentLinkRow>();
    return row ? { parentUserId: parseCanonicalId<"parent_user">(row.parent_user_id), personId: parseCanonicalId<"person">(row.person_id), linkSource: row.link_source, createdAt: row.created_at } : null;
  }

  async staffLink(staffMemberId: CanonicalId<"staff_member">): Promise<StaffPersonLink | null> {
    const row = await this.db.prepare(`SELECT staff_member_id,person_id,link_source,created_at FROM person_staff_member_links WHERE staff_member_id=?`).bind(staffMemberId).first<StaffLinkRow>();
    return row ? { staffMemberId: parseCanonicalId<"staff_member">(row.staff_member_id), personId: parseCanonicalId<"person">(row.person_id), linkSource: row.link_source, createdAt: row.created_at } : null;
  }

  /**
   * Explicitly links an already-authorized Student actor to an existing Person.
   * Callers must verify identity and actor/Center access; no demographic matching occurs here.
   */
  async linkStudentToPerson(context: RequestContext, studentProfileId: CanonicalId<"student_profile">, personId: PersonId): Promise<Person> {
    const person = await this.get(personId);
    if (!person) identityNotFound("Person");
    const current = await this.studentLink(studentProfileId);
    if (current) {
      if (current.personId === personId) return person;
      identityConflict("Student is already linked to another Person");
    }
    const exists = await this.db.prepare("SELECT 1 ok FROM student_profiles WHERE id=?").bind(studentProfileId).first<{ok:number}>();
    if (!exists) identityNotFound("Student Profile");
    const at = this.clock().toISOString();
    try {
      await new D1AtomicWriter(this.db).commit(prepareExplicitPersonRoleLink(this.db, context, {kind:"STUDENT",actorId:studentProfileId}, personId, at));
      return person;
    } catch (error) {
      const converged = await this.studentLink(studentProfileId);
      if (converged?.personId === personId) return person;
      if (converged) identityConflict("Student is already linked to another Person");
      throw mapPersonWriteError(error);
    }
  }

  /**
   * Explicitly links an already-authorized Parent actor to an existing Person.
   * Legacy Parent contacts are never used to discover or merge identities.
   */
  async linkParentToPerson(context: RequestContext, parentUserId: CanonicalId<"parent_user">, personId: PersonId): Promise<Person> {
    const person = await this.get(personId);
    if (!person) identityNotFound("Person");
    const current = await this.parentLink(parentUserId);
    if (current) {
      if (current.personId === personId) return person;
      identityConflict("Parent is already linked to another Person");
    }
    const exists = await this.db.prepare("SELECT 1 ok FROM parent_users WHERE id=?").bind(parentUserId).first<{ok:number}>();
    if (!exists) identityNotFound("Parent User");
    const at = this.clock().toISOString();
    try {
      await new D1AtomicWriter(this.db).commit(prepareExplicitPersonRoleLink(this.db, context, {kind:"PARENT",actorId:parentUserId}, personId, at));
      return person;
    } catch (error) {
      const converged = await this.parentLink(parentUserId);
      if (converged?.personId === personId) return person;
      if (converged) identityConflict("Parent is already linked to another Person");
      throw mapPersonWriteError(error);
    }
  }

  async ensureForStudent(context: RequestContext, studentProfileId: CanonicalId<"student_profile">): Promise<Person> {
    const current = await this.personForStudent(studentProfileId);
    if (current) return current;
    const exists = await this.db.prepare(`SELECT 1 ok FROM student_profile_identity_view WHERE id=?`).bind(studentProfileId).first<{ ok: number }>();
    if (!exists) identityNotFound("Student Profile");
    const plan = preparePersonBootstrap(this.db, context, { kind: "STUDENT", actorId: studentProfileId }, this.clock().toISOString());
    try {
      await new D1AtomicWriter(this.db).commit(plan.statements);
      return (await this.get(plan.personId))!;
    } catch (error) {
      const converged = await this.personForStudent(studentProfileId);
      if (converged) return converged;
      throw mapPersonWriteError(error);
    }
  }

  async createAndLinkStaff(context: RequestContext, staffMemberId: CanonicalId<"staff_member">): Promise<Person> {
    const current = await this.personForStaff(staffMemberId);
    if (current) return current;
    const staff = await this.db.prepare("SELECT id FROM workforce_staff_members WHERE id=?").bind(staffMemberId).first<{id:string}>();
    if (!staff) identityNotFound("Staff Member");
    const at = this.clock().toISOString();
    const plan = preparePersonBootstrap(this.db, context, { kind: "STAFF", actorId: staffMemberId }, at);
    try {
      await new D1AtomicWriter(this.db).commit(plan.statements);
      return (await this.get(plan.personId))!;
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
  return { id: parseCanonicalId<"person">(row.id), fullName: row.full_name, gender: row.gender, birthYear: row.birth_year, birthMonth: row.birth_month, birthDay: row.birth_day, birthPrecision: row.birth_precision, mobile: row.mobile, createdAt: row.created_at, updatedAt: row.updated_at, version: row.version };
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
