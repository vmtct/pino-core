import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { StudentIntakeService } from "../src/modules/identity/application/student-intake-service";
import { LearnerLifecycleReadService } from "../src/modules/membership/application/learner-lifecycle-read-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const clock = () => new Date("2026-09-22T12:30:00.000Z");
const context = () => createRequestContext("development");
const service = new StudentIntakeService(db, clock);

async function intake(overrides: Partial<Parameters<StudentIntakeService["create"]>[1]> = {}) {
  return service.create(context(), {
    idempotencyKeyHash: "a".repeat(64),
    requestFingerprint: "b".repeat(64),
    displayName: "Student Intake One",
    birthYear: 2018,
    birthMonth: 6,
    birthDay: 12,
    birthPrecision: "FULL_DATE",
    guardianDisplayName: "Parent One",
    contactType: "PHONE",
    contactValue: "0901 234 567",
    relationshipType: "PARENT",
    effectiveFrom: "2026-09-22T12:30:00.000Z",
    ...overrides,
  });
}

describe("BO Student Intake", () => {
  it("atomically creates Student, Parent contact, primary Guardian and receipt", async () => {
    const result = await intake();
    expect(result.parentReused).toBe(false);
    expect(result.createdContactIdentifierId).not.toBeNull();
    const student = await db.prepare(`SELECT display_name,birth_precision,status FROM student_profile_identity_view WHERE id=?`).bind(result.studentProfileId).first();
    expect(student).toMatchObject({ display_name: "Student Intake One", birth_precision: "FULL_DATE", status: "ACTIVE" });
    const parent = await db.prepare(`SELECT display_name,status FROM parent_user_identity_view WHERE id=?`).bind(result.parentUserId).first();
    expect(parent).toMatchObject({ display_name: "Parent One", status: "ACTIVE" });
    const studentPerson = await db.prepare("SELECT person_id,link_source FROM person_student_profile_links WHERE student_profile_id=?").bind(result.studentProfileId).first<{person_id:string;link_source:string}>();
    const parentPerson = await db.prepare("SELECT person_id,link_source FROM person_parent_user_links WHERE parent_user_id=?").bind(result.parentUserId).first<{person_id:string;link_source:string}>();
    expect(studentPerson).toMatchObject({link_source:"STUDENT_PINORIA_PROVISIONING"});
    expect(parentPerson).toMatchObject({link_source:"PARENT_PINORIA_PROVISIONING"});
    expect(studentPerson?.person_id).not.toBe(parentPerson?.person_id);
    expect(Number((await db.prepare("SELECT count(*) count FROM persons WHERE id IN (?,?)").bind(studentPerson!.person_id,parentPerson!.person_id).first<{count:number}>())?.count??0)).toBe(2);
    expect(await db.prepare("SELECT count(*) count FROM pinoria_selfs WHERE person_id IN (?,?)").bind(studentPerson!.person_id,parentPerson!.person_id).first()).toMatchObject({count:0});
    const contact = await db.prepare(`SELECT identifier_type,normalized_value,is_primary FROM parent_contact_identifiers WHERE parent_user_id=? AND retired_at IS NULL`).bind(result.parentUserId).first();
    expect(contact).toMatchObject({ identifier_type: "PHONE", normalized_value: "+84901234567", is_primary: 1 });
    const guardian = await db.prepare(`SELECT student_id,parent_user_id,relationship_type,is_primary_guardian,status FROM guardian_relationships WHERE id=?`).bind(result.guardianRelationshipId).first();
    expect(guardian).toMatchObject({ student_id: result.studentProfileId, parent_user_id: result.parentUserId, relationship_type: "PARENT", is_primary_guardian: 1, status: "ACTIVE" });
    const receipt = await db.prepare(`SELECT result_json FROM command_receipts WHERE command_scope='identity.student_intake.create' AND idempotency_key_hash=?`).bind("a".repeat(64)).first<{result_json:string}>();
    expect(JSON.parse(receipt!.result_json)).toMatchObject(result);
  });

  it("reuses Parent by canonical contact but creates a distinct Student and Guardian", async () => {
    const first = await intake({ idempotencyKeyHash: "c".repeat(64), requestFingerprint: "d".repeat(64), contactValue: "parent.reuse@example.com", contactType: "EMAIL" });
    const second = await intake({ idempotencyKeyHash: "e".repeat(64), requestFingerprint: "f".repeat(64), displayName: "Student Intake Two", contactValue: "PARENT.REUSE@example.com", contactType: "EMAIL" });
    expect(first.parentReused).toBe(false);
    expect(first.createdContactIdentifierId).not.toBeNull();
    expect(second.parentReused).toBe(true);
    expect(second.createdContactIdentifierId).toBeNull();
    expect(second.parentUserId).toBe(first.parentUserId);
    expect(second.studentProfileId).not.toBe(first.studentProfileId);
    expect(second.guardianRelationshipId).not.toBe(first.guardianRelationshipId);
  });

  it("explicitly links a new Student to a selected existing Parent without requiring contact re-entry", async () => {
    const first = await intake({ idempotencyKeyHash: "e7".repeat(32), requestFingerprint: "e8".repeat(32), contactType: "EMAIL", contactValue: "selected.parent@example.com" });
    const linked = await service.create(context(), {
      idempotencyKeyHash: "e9".repeat(32),
      requestFingerprint: "ea".repeat(32),
      displayName: "Sibling Via Picker",
      birthYear: 2020,
      birthMonth: 3,
      birthDay: 7,
      birthPrecision: "FULL_DATE",
      existingParentUserId: first.parentUserId,
      relationshipType: "PARENT",
      effectiveFrom: "2026-09-22T12:30:00.000Z",
    });
    expect(linked).toMatchObject({ parentUserId: first.parentUserId, parentReused: true, createdContactIdentifierId: null });
    expect(await db.prepare(`SELECT parent_user_id,status FROM guardian_relationships WHERE id=?`).bind(linked.guardianRelationshipId).first()).toMatchObject({ parent_user_id: first.parentUserId, status: "ACTIVE" });
    expect(Number((await db.prepare(`SELECT count(*) count FROM parent_contact_identifiers WHERE parent_user_id=? AND retired_at IS NULL`).bind(first.parentUserId).first<{count:number}>())?.count ?? 0)).toBe(1);
  });

  it("fails closed when an explicitly selected Parent is inactive", async () => {
    const first = await intake({ idempotencyKeyHash: "eb".repeat(32), requestFingerprint: "ec".repeat(32), contactType: "EMAIL", contactValue: "inactive.selected@example.com" });
    await db.prepare(`UPDATE parent_users SET status='ARCHIVED',updated_at=?,version=version+1 WHERE id=?`).bind(clock().toISOString(), first.parentUserId).run();
    await expect(service.create(context(), {
      idempotencyKeyHash: "ed".repeat(32),
      requestFingerprint: "ee".repeat(32),
      displayName: "Blocked Sibling",
      birthYear: 2020,
      birthMonth: 4,
      birthDay: 8,
      birthPrecision: "FULL_DATE",
      existingParentUserId: first.parentUserId,
      relationshipType: "PARENT",
      effectiveFrom: "2026-09-22T12:30:00.000Z",
    })).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
  });

  it("replays the same idempotency request and rejects changed material input", async () => {
    const first = await intake({ idempotencyKeyHash: "f1".repeat(32), requestFingerprint: "f2".repeat(32), contactValue: "replay@example.com", contactType: "EMAIL" });
    const replay = await intake({ idempotencyKeyHash: "f1".repeat(32), requestFingerprint: "f2".repeat(32), contactValue: "replay@example.com", contactType: "EMAIL" });
    expect(replay).toEqual(first);
    await expect(intake({ idempotencyKeyHash: "f1".repeat(32), requestFingerprint: "f3".repeat(32), displayName: "Changed", contactValue: "replay@example.com", contactType: "EMAIL" })).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
  });


  it("voids a fresh intake into immutable identity history and replays exactly once", async () => {
    const created = await intake({
      idempotencyKeyHash: "b".repeat(64),
      requestFingerprint: "c".repeat(64),
      displayName: "Void Fresh Student",
      contactType: "EMAIL",
      contactValue: "void-fresh@example.com",
    });
    const command = {
      idempotencyKeyHash: "d".repeat(64),
      requestFingerprint: "e".repeat(64),
      studentProfileId: created.studentProfileId,
      expectedStudentVersion: 1,
      reason: "Erroneous intake",
    };
    const first = await service.voidIntake(context(), command);
    const replay = await service.voidIntake(context(), command);
    expect(replay).toEqual(first);
    expect(first).toMatchObject({ studentStatus: "ARCHIVED", guardianStatus: "ENDED", parentDisposition: "ARCHIVED", retiredContactCount: 1 });

    expect(await db.prepare(`SELECT status,version FROM student_profiles WHERE id=?`).bind(created.studentProfileId).first()).toMatchObject({ status: "ARCHIVED", version: 2 });
    expect(await db.prepare(`SELECT status,effective_until_exclusive,version FROM guardian_relationships WHERE id=?`).bind(created.guardianRelationshipId).first()).toMatchObject({ status: "ENDED", version: 2 });
    expect(await db.prepare(`SELECT status,version FROM parent_users WHERE id=?`).bind(created.parentUserId).first()).toMatchObject({ status: "ARCHIVED", version: 2 });
    expect(Number((await db.prepare(`SELECT count(*) count FROM parent_contact_identifiers WHERE parent_user_id=? AND retired_at IS NOT NULL`).bind(created.parentUserId).first<{count:number}>())?.count ?? 0)).toBe(1);
    expect(Number((await db.prepare(`SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='identity.student_intake_voided'`).bind(created.studentProfileId).first<{count:number}>())?.count ?? 0)).toBe(1);
    expect((await new LearnerLifecycleReadService(db).directory({ query: "void fresh" })).some((row) => row.id === created.studentProfileId)).toBe(false);
  });

  it("preserves an intake-created Parent when it has a surviving authentication dependency", async () => {
    const created = await intake({
      idempotencyKeyHash: "91".repeat(32),
      requestFingerprint: "92".repeat(32),
      displayName: "Dependent Parent Student",
      contactType: "EMAIL",
      contactValue: "dependent-parent@example.com",
    });
    const at = clock().toISOString();
    await db.prepare(`INSERT INTO parent_pin_credentials(parent_user_id,credential_version,pin_hash,pin_salt,pepper_version,must_change,status,issued_at,expires_at,changed_at,temporary_authenticated_at,failed_attempt_count,locked_until,updated_at)
      VALUES(?,1,?,?,1,0,'ACTIVE',?,NULL,?,NULL,0,NULL,?)`)
      .bind(created.parentUserId, "a".repeat(43), "b".repeat(22), at, at, at).run();

    const result = await service.voidIntake(context(), {
      idempotencyKeyHash: "93".repeat(32),
      requestFingerprint: "94".repeat(32),
      studentProfileId: created.studentProfileId,
      expectedStudentVersion: 1,
      reason: "Retire learner while preserving dependent Parent",
    });

    expect(result).toMatchObject({ studentStatus: "ARCHIVED", guardianStatus: "ENDED", parentDisposition: "PRESERVED_SHARED", retiredContactCount: 0 });
    expect(await db.prepare(`SELECT status,version FROM parent_users WHERE id=?`).bind(created.parentUserId).first()).toMatchObject({ status: "ACTIVE", version: 1 });
    expect(Number((await db.prepare(`SELECT count(*) count FROM parent_contact_identifiers WHERE parent_user_id=? AND retired_at IS NULL`).bind(created.parentUserId).first<{count:number}>())?.count ?? 0)).toBe(1);
  });

  it("does not let a concurrent same-key replay authorize stale Parent retirement", async () => {
    const created = await intake({
      idempotencyKeyHash: "9a".repeat(32),
      requestFingerprint: "9b".repeat(32),
      displayName: "Concurrent Replay Student",
      contactType: "EMAIL",
      contactValue: "concurrent-replay@example.com",
    });
    const command = {
      idempotencyKeyHash: "9c".repeat(32),
      requestFingerprint: "9d".repeat(32),
      studentProfileId: created.studentProfileId,
      expectedStudentVersion: 1,
      reason: "Concurrent neutralization",
    };
    const at = clock().toISOString();
    const originalBatch = db.batch.bind(db);
    const batchSpy = vi.spyOn(db, "batch").mockImplementationOnce(async (statements) => {
      await db.prepare(`INSERT INTO parent_pin_credentials(parent_user_id,credential_version,pin_hash,pin_salt,pepper_version,must_change,status,issued_at,expires_at,changed_at,temporary_authenticated_at,failed_attempt_count,locked_until,updated_at)
        VALUES(?,1,?,?,1,0,'ACTIVE',?,NULL,?,NULL,0,NULL,?)`)
        .bind(created.parentUserId, "c".repeat(43), "d".repeat(22), at, at, at).run();
      const raced = await new StudentIntakeService(db, clock).voidIntake(context(), command);
      expect(raced.parentDisposition).toBe("PRESERVED_SHARED");
      return originalBatch(statements);
    });

    const result = await new StudentIntakeService(db, clock).voidIntake(context(), command);
    batchSpy.mockRestore();

    expect(result).toMatchObject({ studentStatus: "ARCHIVED", guardianStatus: "ENDED", parentDisposition: "PRESERVED_SHARED", retiredContactCount: 0 });
    expect(await db.prepare(`SELECT status,version FROM parent_users WHERE id=?`).bind(created.parentUserId).first()).toMatchObject({ status: "ACTIVE", version: 1 });
    expect(Number((await db.prepare(`SELECT count(*) count FROM parent_contact_identifiers WHERE parent_user_id=? AND retired_at IS NULL`).bind(created.parentUserId).first<{count:number}>())?.count ?? 0)).toBe(1);
    expect(Number((await db.prepare(`SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='identity.student_intake_voided'`).bind(created.studentProfileId).first<{count:number}>())?.count ?? 0)).toBe(1);
    expect(Number((await db.prepare(`SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='identity.parent_user_updated'`).bind(created.parentUserId).first<{count:number}>())?.count ?? 0)).toBe(0);
  });

  it("preserves a newly-created Parent when contact ownership is no longer exact", async () => {
    const created = await intake({
      idempotencyKeyHash: "95".repeat(32),
      requestFingerprint: "96".repeat(32),
      displayName: "Contact Expanded Parent Student",
      contactType: "EMAIL",
      contactValue: "contact-expanded@example.com",
    });
    const extraContactId = createCanonicalId<"parent_contact_identifier">();
    await db.prepare(`INSERT INTO parent_contact_identifiers(id,parent_user_id,identifier_type,normalized_value,is_primary,verified_at,created_at,retired_at)
      VALUES(?,?, 'PHONE','+84909999999',0,NULL,?,NULL)`)
      .bind(extraContactId, created.parentUserId, clock().toISOString()).run();

    const result = await service.voidIntake(context(), {
      idempotencyKeyHash: "97".repeat(32),
      requestFingerprint: "98".repeat(32),
      studentProfileId: created.studentProfileId,
      expectedStudentVersion: 1,
      reason: "Retire learner without guessing Parent contact ownership",
    });

    expect(result).toMatchObject({ studentStatus: "ARCHIVED", guardianStatus: "ENDED", parentDisposition: "PRESERVED_SHARED", retiredContactCount: 0 });
    expect(await db.prepare(`SELECT status,version FROM parent_users WHERE id=?`).bind(created.parentUserId).first()).toMatchObject({ status: "ACTIVE", version: 1 });
    expect(Number((await db.prepare(`SELECT count(*) count FROM parent_contact_identifiers WHERE parent_user_id=? AND retired_at IS NULL`).bind(created.parentUserId).first<{count:number}>())?.count ?? 0)).toBe(2);
  });

  it("voids a Student that reused a Parent without mutating the shared Parent identity", async () => {
    const original = await intake({
      idempotencyKeyHash: "f".repeat(64),
      requestFingerprint: "0".repeat(64),
      displayName: "Shared Parent Original",
      contactType: "EMAIL",
      contactValue: "void-shared@example.com",
    });
    const reused = await intake({
      idempotencyKeyHash: "a1".repeat(32),
      requestFingerprint: "b1".repeat(32),
      displayName: "Shared Parent Void",
      contactType: "EMAIL",
      contactValue: "VOID-SHARED@example.com",
    });
    expect(reused.parentReused).toBe(true);
    const result = await service.voidIntake(context(), {
      idempotencyKeyHash: "c1".repeat(32),
      requestFingerprint: "d1".repeat(32),
      studentProfileId: reused.studentProfileId,
      expectedStudentVersion: 1,
      reason: "Duplicate intake",
    });
    expect(result.parentDisposition).toBe("REUSED_UNCHANGED");
    expect(await db.prepare(`SELECT status,version FROM parent_users WHERE id=?`).bind(original.parentUserId).first()).toMatchObject({ status: "ACTIVE", version: 1 });
    expect(Number((await db.prepare(`SELECT count(*) count FROM parent_contact_identifiers WHERE parent_user_id=? AND retired_at IS NULL`).bind(original.parentUserId).first<{count:number}>())?.count ?? 0)).toBe(1);
    expect(await db.prepare(`SELECT status FROM guardian_relationships WHERE id=?`).bind(original.guardianRelationshipId).first()).toMatchObject({ status: "ACTIVE" });
  });

  it("fails closed when the intake Student has an active commercial dependency", async () => {
    const created = await intake({
      idempotencyKeyHash: "e1".repeat(32),
      requestFingerprint: "f1".repeat(32),
      displayName: "Void Blocked Student",
      contactType: "EMAIL",
      contactValue: "void-blocked@example.com",
    });
    const pathId = createCanonicalId<"path_program">();
    const subscriptionId = createCanonicalId<"subscription">();
    const at = clock().toISOString();
    await db.batch([
      db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)`).bind(pathId, `void-${pathId.slice(-6)}`, "Void Guard Path", at, at),
      db.prepare(`INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,created_at,updated_at,version) VALUES(?,?,?,'DRAFT','2026-09-22',1,?,?,1)`).bind(subscriptionId, created.studentProfileId, pathId, at, at),
    ]);
    await expect(service.voidIntake(context(), {
      idempotencyKeyHash: "22".repeat(32),
      requestFingerprint: "33".repeat(32),
      studentProfileId: created.studentProfileId,
      expectedStudentVersion: 1,
      reason: "Should be blocked",
    })).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
    expect(await db.prepare(`SELECT status,version FROM student_profiles WHERE id=?`).bind(created.studentProfileId).first()).toMatchObject({ status: "ACTIVE", version: 1 });
    expect(await db.prepare(`SELECT status,version FROM guardian_relationships WHERE id=?`).bind(created.guardianRelationshipId).first()).toMatchObject({ status: "ACTIVE", version: 1 });
  });

  it("rejects void for a Student that did not originate from BO Student Intake", async () => {
    const studentId = createCanonicalId<"student_profile">();
    const at = clock().toISOString();
    const personId = createCanonicalId<"person">();
    await db.prepare("INSERT INTO student_profiles(id,status,source_registration_id,created_at,updated_at,version) VALUES(? ,'ACTIVE',NULL,?,?,1)").bind(studentId, at, at).run();
    await db.prepare("INSERT INTO persons(id,full_name,birth_precision,created_at,updated_at,version) VALUES(?,'Non Intake','UNKNOWN',?,?,1)").bind(personId, at, at).run();
    await db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(studentId, personId, at).run();
    await expect(service.voidIntake(context(), {
      idempotencyKeyHash: "44".repeat(32),
      requestFingerprint: "55".repeat(32),
      studentProfileId: studentId,
      expectedStudentVersion: 1,
      reason: "Not an intake",
    })).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
    expect(await db.prepare(`SELECT status,version FROM student_profiles WHERE id=?`).bind(studentId).first()).toMatchObject({ status: "ACTIVE", version: 1 });
  });

  it("fails closed if a reused Parent loses the active contact before the atomic batch", async () => {
    const first = await intake({ idempotencyKeyHash: "4".repeat(64), requestFingerprint: "5".repeat(64), contactValue: "race-contact@example.com", contactType: "EMAIL" });
    const originalBatch = db.batch.bind(db);
    const batchSpy = vi.spyOn(db, "batch").mockImplementationOnce(async (statements) => {
      await db.prepare(`UPDATE parent_contact_identifiers SET retired_at=? WHERE parent_user_id=? AND retired_at IS NULL`).bind(clock().toISOString(), first.parentUserId).run();
      return originalBatch(statements);
    });
    await expect(new StudentIntakeService(db, clock).create(context(), {
      idempotencyKeyHash: "6".repeat(64),
      requestFingerprint: "7".repeat(64),
      displayName: "Race Contact Student",
      birthYear: 2019,
      birthMonth: 4,
      birthDay: 2,
      birthPrecision: "FULL_DATE",
      guardianDisplayName: "Race Parent",
      contactType: "EMAIL",
      contactValue: "race-contact@example.com",
      relationshipType: "PARENT",
      effectiveFrom: "2026-09-22T12:30:00.000Z",
    })).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
    batchSpy.mockRestore();
    expect(await db.prepare(`SELECT id FROM student_profile_identity_view WHERE display_name='Race Contact Student'`).first()).toBeNull();
  });

  it("fails closed if a reused Parent becomes inactive before the atomic batch", async () => {
    const first = await intake({ idempotencyKeyHash: "8".repeat(64), requestFingerprint: "9".repeat(64), contactValue: "race-status@example.com", contactType: "EMAIL" });
    const originalBatch = db.batch.bind(db);
    const batchSpy = vi.spyOn(db, "batch").mockImplementationOnce(async (statements) => {
      await db.prepare(`UPDATE parent_users SET status='ARCHIVED',updated_at=?,version=version+1 WHERE id=?`).bind(clock().toISOString(), first.parentUserId).run();
      return originalBatch(statements);
    });
    await expect(new StudentIntakeService(db, clock).create(context(), {
      idempotencyKeyHash: "0".repeat(64),
      requestFingerprint: "a".repeat(64),
      displayName: "Race Status Student",
      birthYear: 2019,
      birthMonth: 5,
      birthDay: 3,
      birthPrecision: "FULL_DATE",
      guardianDisplayName: "Race Parent",
      contactType: "EMAIL",
      contactValue: "race-status@example.com",
      relationshipType: "PARENT",
      effectiveFrom: "2026-09-22T12:30:00.000Z",
    })).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
    batchSpy.mockRestore();
    expect(await db.prepare(`SELECT id FROM student_profile_identity_view WHERE display_name='Race Status Student'`).first()).toBeNull();
  });
});
