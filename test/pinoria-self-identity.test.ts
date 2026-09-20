import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { StaffPinoriaIdentityService } from "../src/app/staff-pinoria-identity-service";
import { PersonIdentityService } from "../src/modules/identity/application/person-identity-service";
import { PinoriaHouseService } from "../src/modules/pinoria/application/pinoria-house-service";
import { PinoriaSelfService } from "../src/modules/pinoria/application/pinoria-self-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const at = "2026-09-07T00:00:00.000Z";
const clock = () => new Date(at);
const context = () => createRequestContext("development");

async function seedStaff(label: string, status: "active" | "inactive" = "active"): Promise<CanonicalId<"staff_member">> {
  const id = createCanonicalId<"staff_member">();
  await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,?,?,?)`).bind(id, label, status, at, at).run();
  return id;
}

async function seedStudent(name: string): Promise<CanonicalId<"student_profile">> {
  const id = createCanonicalId<"student_profile">();
  await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(id, name, at, at).run();
  return id;
}

async function count(sql: string, ...args: unknown[]): Promise<number> {
  const row = await db.prepare(sql).bind(...args).first<{ total: number }>();
  return Number(row?.total ?? 0);
}

describe("PNR-SELF F0 neutral Person and Pinoria Self", () => {
  it("creates one stable Person and one stable Self for a Staff-only identity", async () => {
    const staff = await seedStaff("Staff-only identity");
    const service = new StaffPinoriaIdentityService(db, clock);
    const first = await service.resolveOrCreate(context(), staff);
    const second = await service.resolveOrCreate(context(), staff);

    expect(second).toEqual(first);
    expect(first.characterId).toBeNull();
    expect(await count(`SELECT COUNT(*) total FROM person_staff_member_links WHERE staff_member_id=?`, staff)).toBe(1);
    expect(await count(`SELECT COUNT(*) total FROM pinoria_selfs WHERE person_id=?`, first.personId)).toBe(1);
    expect(await count(`SELECT COUNT(*) total FROM audit_events WHERE action='identity.person_created' AND subject_id=?`, first.personId)).toBe(1);
    expect(await count(`SELECT COUNT(*) total FROM audit_events WHERE action='PINORIA_SELF_PROVISIONED' AND subject_id=?`, first.pinoriaSelfId)).toBe(1);
  });

  it("converges concurrent first Staff resolution without duplicate Person or Self", async () => {
    const staff = await seedStaff("Concurrent identity");
    const service = new StaffPinoriaIdentityService(db, clock);
    const results = await Promise.all(Array.from({ length: 4 }, () => service.resolveOrCreate(context(), staff)));
    expect(new Set(results.map((result) => result.personId))).toHaveLength(1);
    expect(new Set(results.map((result) => result.pinoriaSelfId))).toHaveLength(1);
    expect(await count(`SELECT COUNT(*) total FROM person_staff_member_links WHERE staff_member_id=?`, staff)).toBe(1);
    expect(await count(`SELECT COUNT(*) total FROM pinoria_selfs WHERE person_id=?`, results[0]!.personId)).toBe(1);
  });

  it("never infers a learner/Staff identity match from the same display label", async () => {
    const student = await seedStudent("Same Human Label");
    const people = new PersonIdentityService(db, clock);
    const learnerPerson = await people.ensureForStudent(context(), student);
    const learnerSelf = await new PinoriaSelfService(db, clock).ensureForPerson(context(), learnerPerson.id);
    const staff = await seedStaff("Same Human Label");
    const staffIdentity = await new StaffPinoriaIdentityService(db, clock).resolveOrCreate(context(), staff);

    expect(staffIdentity.personId).not.toBe(learnerPerson.id);
    expect(staffIdentity.pinoriaSelfId).not.toBe(learnerSelf.id);
  });

  it("reuses the exact learner Person, Self, and character after explicit Staff reconciliation", async () => {
    const student = await seedStudent("Former learner");
    const people = new PersonIdentityService(db, clock);
    const learnerPerson = await people.ensureForStudent(context(), student);
    const learnerSelf = await new PinoriaSelfService(db, clock).ensureForPerson(context(), learnerPerson.id);
    const preset = await db.prepare(`SELECT id,config_json FROM pinoria_character_presets WHERE status='ACTIVE' ORDER BY sort_order LIMIT 1`).first<{ id: string; config_json: string }>();
    expect(preset).not.toBeNull();
    const character = createCanonicalId<"pinoria_character">();
    await db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,pinoria_self_id,source_preset_id,config_json,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,1)`).bind(character, student, learnerSelf.id, preset!.id, preset!.config_json, at, at).run();

    const staff = await seedStaff("Former learner Staff");
    const linked = await new StaffPinoriaIdentityService(db, clock).linkToStudentPerson(context(), staff, student);
    expect(linked.personId).toBe(learnerPerson.id);
    expect(linked.pinoriaSelfId).toBe(learnerSelf.id);
    expect(linked.characterId).toBe(character);
    expect((await people.staffLink(staff))?.linkSource).toBe("EXPLICIT_PERSON_RECONCILIATION");
  });

  it("fails closed when an already-linked StaffMember is explicitly reconciled to another Person", async () => {
    const studentA = await seedStudent("Identity A");
    const studentB = await seedStudent("Identity B");
    const people = new PersonIdentityService(db, clock);
    const personA = await people.ensureForStudent(context(), studentA);
    const personB = await people.ensureForStudent(context(), studentB);
    const staff = await seedStaff("Conflicting Staff");
    const service = new StaffPinoriaIdentityService(db, clock);
    await service.linkToExistingPerson(context(), staff, personA.id);
    await expect(service.linkToExistingPerson(context(), staff, personB.id)).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
    expect((await people.personForStaff(staff))?.id).toBe(personA.id);
  });

  it("rejects inactive Staff before creating Person/Self state", async () => {
    const staff = await seedStaff("Inactive Staff", "inactive");
    await expect(new StaffPinoriaIdentityService(db, clock).resolveOrCreate(context(), staff)).rejects.toMatchObject({ code: "WORKFORCE_STAFF_MEMBER_INACTIVE" });
    expect(await count(`SELECT COUNT(*) total FROM person_staff_member_links WHERE staff_member_id=?`, staff)).toBe(0);
  });

  it("anchors canonical learner character provisioning to the learner Pinoria Self", async () => {
    const student = await seedStudent("House self anchor");
    const center = createCanonicalId<"center">();
    const user = createCanonicalId<"access_user">();
    await db.batch([
      db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(center, `self-${center.slice(-8)}`, "Self Anchor Center", at, at),
      db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(user, at, at),
    ]);
    const house = new PinoriaHouseService(db, clock);
    await expect(house.checkIn(context(), { studentProfileId: student, centerId: center, presetId: null, checkedInAt: at, actorUserId: user, idempotencyKeyHash: "a".repeat(64), requestFingerprint: "b".repeat(64) })).rejects.toMatchObject({ details: { reason: "PINORIA_PRESET_REQUIRED" } });
    expect(await count(`SELECT COUNT(*) total FROM person_student_profile_links WHERE student_profile_id=?`, student)).toBe(0);

    const preset = (await house.listPresets())[0]!;
    const result = await house.checkIn(context(), { studentProfileId: student, centerId: center, presetId: preset.id, checkedInAt: at, actorUserId: user, idempotencyKeyHash: "c".repeat(64), requestFingerprint: "d".repeat(64) });
    const row = await db.prepare(`SELECT c.pinoria_self_id self_id,l.person_id person_id FROM pinoria_characters c JOIN person_student_profile_links l ON l.student_profile_id=c.student_profile_id JOIN pinoria_selfs ps ON ps.id=c.pinoria_self_id AND ps.person_id=l.person_id WHERE c.id=?`).bind(result.character.id).first<{ self_id: string; person_id: string }>();
    expect(row?.self_id).toBeTruthy();
    expect(row?.person_id).toBeTruthy();
  });
});
