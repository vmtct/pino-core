import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { D1AtomicWriter } from "../src/platform/persistence/atomic-writer";
import { prepareExplicitPersonRoleLink, preparePersonBootstrap } from "../src/modules/identity/application/person-actor-bootstrap";

const db = env.DB;
const at = "2026-11-20T01:00:00.000Z";
const context = () => createRequestContext("development");

describe("PAP-2210 canonical Person actor bootstrap", () => {
  it("atomically creates Person and role links for new Student and Parent without credentials or Self", async () => {
    const studentId = createCanonicalId<"student_profile">();
    const parentId = createCanonicalId<"parent_user">();
    const student = preparePersonBootstrap(db, context(), { kind: "STUDENT", actorId: studentId }, at);
    const parent = preparePersonBootstrap(db, context(), { kind: "PARENT", actorId: parentId }, at);
    await new D1AtomicWriter(db).commit([
      db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,1,'YEAR_MONTH','ACTIVE',?,?,1)").bind(studentId, "PAP2210 Student", at, at),
      db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)").bind(parentId, "PAP2210 Parent", at, at),
      ...student.statements,
      ...parent.statements,
    ]);

    expect(await db.prepare("SELECT person_id,link_source FROM person_student_profile_links WHERE student_profile_id=?").bind(studentId).first())
      .toMatchObject({ person_id: student.personId, link_source: "STUDENT_PINORIA_PROVISIONING" });
    expect(await db.prepare("SELECT person_id,link_source FROM person_parent_user_links WHERE parent_user_id=?").bind(parentId).first())
      .toMatchObject({ person_id: parent.personId, link_source: "PARENT_PINORIA_PROVISIONING" });
    expect(await db.prepare("SELECT count(*) count FROM persons WHERE id IN (?,?)").bind(student.personId, parent.personId).first())
      .toMatchObject({ count: 2 });
    expect(await db.prepare("SELECT count(*) count FROM pinoria_selfs WHERE person_id IN (?,?)").bind(student.personId, parent.personId).first())
      .toMatchObject({ count: 0 });
    expect(await db.prepare("SELECT count(*) count FROM parent_pin_credentials WHERE parent_user_id=?").bind(parentId).first())
      .toMatchObject({ count: 0 });
    expect(await db.prepare("SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='identity.person_created'").bind(parent.personId).first())
      .toMatchObject({ count: 1 });
  });

  it("allows one explicitly chosen Person to hold Student and Parent roles without merging actors", async () => {
    const personId = createCanonicalId<"person">();
    const studentId = createCanonicalId<"student_profile">();
    const parentId = createCanonicalId<"parent_user">();
    await new D1AtomicWriter(db).commit([
      db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(personId, at, at),
      db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,1,'YEAR_MONTH','ACTIVE',?,?,1)").bind(studentId, "PAP2210 Multi Student", at, at),
      db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)").bind(parentId, "PAP2210 Multi Parent", at, at),
      ...prepareExplicitPersonRoleLink(db, context(), { kind: "STUDENT", actorId: studentId }, personId, at),
      ...prepareExplicitPersonRoleLink(db, context(), { kind: "PARENT", actorId: parentId }, personId, at),
    ]);
    expect(await db.prepare("SELECT count(*) count FROM persons WHERE id=?").bind(personId).first()).toMatchObject({ count: 1 });
    expect(await db.prepare("SELECT count(*) count FROM person_student_profile_explicit_links WHERE person_id=?").bind(personId).first()).toMatchObject({ count: 1 });
    expect(await db.prepare("SELECT count(*) count FROM person_parent_user_links WHERE person_id=?").bind(personId).first()).toMatchObject({ count: 1 });
  });

  it("rolls back Person and actor rows if a role link cannot be committed", async () => {
    const personId = createCanonicalId<"person">();
    const missingParentId = createCanonicalId<"parent_user">();
    const plan = preparePersonBootstrap(db, context(), { kind: "PARENT", actorId: missingParentId }, at);
    expect(plan.personId).not.toBe(personId);
    await expect(new D1AtomicWriter(db).commit([
      db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(personId, at, at),
      ...plan.statements,
    ])).rejects.toBeDefined();
    expect(await db.prepare("SELECT count(*) count FROM persons WHERE id IN (?,?)").bind(personId, plan.personId).first())
      .toMatchObject({ count: 0 });
    expect(await db.prepare("SELECT count(*) count FROM person_parent_user_links WHERE parent_user_id=?").bind(missingParentId).first())
      .toMatchObject({ count: 0 });
  });

  it("makes Student and Parent role links immutable and unique", async () => {
    const personId = createCanonicalId<"person">();
    const studentId = createCanonicalId<"student_profile">();
    const parentId = createCanonicalId<"parent_user">();
    await new D1AtomicWriter(db).commit([
      db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(personId, at, at),
      db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,1,'YEAR_MONTH','ACTIVE',?,?,1)").bind(studentId, "PAP2210 Immutable Student", at, at),
      db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)").bind(parentId, "PAP2210 Immutable Parent", at, at),
      ...prepareExplicitPersonRoleLink(db, context(), { kind: "STUDENT", actorId: studentId }, personId, at),
      ...prepareExplicitPersonRoleLink(db, context(), { kind: "PARENT", actorId: parentId }, personId, at),
    ]);
    await expect(db.prepare("UPDATE person_parent_user_links SET person_id=? WHERE parent_user_id=?").bind(createCanonicalId<"person">(), parentId).run())
      .rejects.toThrow(/PERSON_RELATIONSHIP_IMMUTABLE/);
    await expect(db.prepare("DELETE FROM person_parent_user_links WHERE parent_user_id=?").bind(parentId).run())
      .rejects.toThrow(/PERSON_RELATIONSHIP_IMMUTABLE/);
    await expect(db.prepare("UPDATE person_student_profile_explicit_links SET person_id=? WHERE student_profile_id=?").bind(createCanonicalId<"person">(), studentId).run())
      .rejects.toThrow(/PERSON_RELATIONSHIP_IMMUTABLE/);
    await expect(db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(studentId,personId,at).run())
      .rejects.toThrow(/PERSON_RELATIONSHIP_ALREADY_LINKED/);
  });
});
