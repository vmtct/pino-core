import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { StudentIntakeService } from "../src/modules/identity/application/student-intake-service";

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
    const student = await db.prepare(`SELECT display_name,birth_precision,status FROM student_profiles WHERE id=?`).bind(result.studentProfileId).first();
    expect(student).toMatchObject({ display_name: "Student Intake One", birth_precision: "FULL_DATE", status: "ACTIVE" });
    const parent = await db.prepare(`SELECT display_name,status FROM parent_users WHERE id=?`).bind(result.parentUserId).first();
    expect(parent).toMatchObject({ display_name: "Parent One", status: "ACTIVE" });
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
    expect(second.parentReused).toBe(true);
    expect(second.parentUserId).toBe(first.parentUserId);
    expect(second.studentProfileId).not.toBe(first.studentProfileId);
    expect(second.guardianRelationshipId).not.toBe(first.guardianRelationshipId);
  });

  it("replays the same idempotency request and rejects changed material input", async () => {
    const first = await intake({ idempotencyKeyHash: "1".repeat(64), requestFingerprint: "2".repeat(64), contactValue: "replay@example.com", contactType: "EMAIL" });
    const replay = await intake({ idempotencyKeyHash: "1".repeat(64), requestFingerprint: "2".repeat(64), contactValue: "replay@example.com", contactType: "EMAIL" });
    expect(replay).toEqual(first);
    await expect(intake({ idempotencyKeyHash: "1".repeat(64), requestFingerprint: "3".repeat(64), displayName: "Changed", contactValue: "replay@example.com", contactType: "EMAIL" })).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
  });
});
