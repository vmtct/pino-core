import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { StaffPinoriaIdentityService } from "../src/app/staff-pinoria-identity-service";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { PersonIdentityService } from "../src/modules/identity/application/person-identity-service";
import { PinoriaSelfService } from "../src/modules/pinoria/application/pinoria-self-service";
import { PinoriaWardrobeService } from "../src/modules/pinoria/application/pinoria-wardrobe-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

const db = env.DB;
const at = "2026-09-08T10:00:00.000Z";
let access: AccessService;
let founder: AccessPrincipal;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "bo-staff-pinoria-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  access = new AccessService(db);
  founder = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${bootstrap.founderUserId}`, email: bootstrap.normalizedEmail };
});

describe("PNR-SELF F1 BO Staff Pinoria read", () => {
  it("resolves Staff Pinoria identity only through the governed staff-onboarding command surface", async () => {
    const principal = await provisionBo(["team.bo.access", "staff.record.view", "staff.record.update"]);
    const studentProfileId = await seedStudent("Former learner onboarding");
    const staffMemberId = await seedStaff("Former learner onboarding Staff");
    const people = new PersonIdentityService(db, () => new Date(at));
    const learnerPerson = await people.ensureForStudent(createRequestContext("development"), studentProfileId);
    const key = `resolve-pinoria-${crypto.randomUUID()}`;
    const response = await executeBoAccessAsPrincipal(env, {
      method: "POST",
      path: "workforce/staff-onboarding",
      idempotencyKey: key,
      body: { commandType: "RESOLVE_PINORIA_IDENTITY", staffMemberId, mode: "LINK_EXISTING_STUDENT", studentProfileId },
    }, principal);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ data: { staffMemberId, personId: learnerPerson.id } });
    const replay = await executeBoAccessAsPrincipal(env, {
      method: "POST",
      path: "workforce/staff-onboarding",
      idempotencyKey: key,
      body: { commandType: "RESOLVE_PINORIA_IDENTITY", staffMemberId, mode: "LINK_EXISTING_STUDENT", studentProfileId },
    }, principal);
    expect(replay.body).toEqual(response.body);
  });

  it("atomically arbitrates concurrent same-key identity commands before identity mutation", async () => {
    const principal = await provisionBo(["team.bo.access", "staff.record.view", "staff.record.update"]);
    const staffA = await seedStaff("Atomic identity A");
    const staffB = await seedStaff("Atomic identity B");
    const key = `resolve-pinoria-race-${crypto.randomUUID()}`;
    const command = (staffMemberId: CanonicalId<"staff_member">) => executeBoAccessAsPrincipal(env, {
      method: "POST",
      path: "workforce/staff-onboarding",
      idempotencyKey: key,
      body: { commandType: "RESOLVE_PINORIA_IDENTITY", staffMemberId, mode: "CREATE_STAFF_ONLY_PERSON" },
    }, principal);

    const results = await Promise.all([command(staffA), command(staffB)]);
    expect(results.map((item) => item.status).sort()).toEqual([200, 409]);
    expect(await count(`SELECT COUNT(*) total FROM person_staff_member_links WHERE staff_member_id IN (?,?)`, staffA, staffB)).toBe(1);
    expect(await count(`SELECT COUNT(*) total FROM command_receipts WHERE command_scope='pinoria.staff-identity.resolve'`)).toBeGreaterThanOrEqual(1);
  });

  it("keeps the BO Staff Pinoria surface read-only", async () => {
    const principal = await provisionBo(["team.bo.access", "staff.record.view", "staff.record.update"]);
    const staffMemberId = await seedStaff("Read only Staff");
    const response = await executeBoAccessAsPrincipal(env, {
      method: "POST",
      path: `workforce/staff-records/${staffMemberId}/pinoria`,
      body: {},
    }, principal);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ error: { code: "PLATFORM_INVALID_INPUT", message: "Staff Pinoria read requires GET" } });
    expect(await count(`SELECT COUNT(*) total FROM person_staff_member_links WHERE staff_member_id=?`, staffMemberId)).toBe(0);
  });

  it("returns an explicit empty Pinoria projection without provisioning identity", async () => {
    const principal = await provisionBo(["team.bo.access", "staff.record.view"]);
    const staffMemberId = await seedStaff("Unlinked Staff");
    const response = await executeBoAccessAsPrincipal(env, { method: "GET", path: `workforce/staff-records/${staffMemberId}/pinoria` }, principal);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: {
      staffMemberId, personId: null, pinoriaSelfId: null, selfStatus: null, character: null,
      presence: { state: "OFF_HOUSE", centerId: null, timekeepingSessionId: null, checkedInAt: null },
    } });
    expect(await count(`SELECT COUNT(*) total FROM person_staff_member_links WHERE staff_member_id=?`, staffMemberId)).toBe(0);
  });

  it("projects reconciled Self, learner character/loadout, and open Staff presence without private profile fields", async () => {
    const principal = await provisionBo(["team.bo.access", "staff.record.view"]);
    const studentProfileId = await seedStudent("Former learner actor");
    const people = new PersonIdentityService(db, () => new Date(at));
    const person = await people.ensureForStudent(createRequestContext("development"), studentProfileId);
    const self = await new PinoriaSelfService(db, () => new Date(at)).ensureForPerson(createRequestContext("development"), person.id);
    const preset = await db.prepare(`SELECT id,config_json FROM pinoria_character_presets WHERE status='ACTIVE' ORDER BY sort_order LIMIT 1`).first<{ id: string; config_json: string }>();
    expect(preset).not.toBeNull();
    const characterId = createCanonicalId<"pinoria_character">();
    await db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,pinoria_self_id,source_preset_id,config_json,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,1)`).bind(characterId, studentProfileId, self.id, preset!.id, preset!.config_json, at, at).run();

    const staffMemberId = await seedStaff("Former learner Staff", "secret-contact");
    await new StaffPinoriaIdentityService(db, () => new Date(at)).linkToStudentPerson(createRequestContext("development"), staffMemberId, studentProfileId);
    const wearableId = createCanonicalId<"pinoria_wearable">();
    const variantId = createCanonicalId<"pinoria_wearable_variant">();
    await db.prepare(`INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,item_type,wearable_kind,slot,rarity,status,created_at,updated_at,version) VALUES(?,?,?,'WEARABLE','STANDARD','BACK','COMMON','DRAFT',?,?,1)`).bind(wearableId, `f1-${wearableId.slice(-8)}`, "F1 wearable", at, at).run();
    await db.prepare(`INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,metadata_json,created_at,updated_at) VALUES(?,?,?,?,'ACTIVE','{"wardrobeMvpGrantable":true}',?,?)`).bind(variantId, wearableId, `f1-${variantId.slice(-8)}`, "F1 variant", at, at).run();
    await db.prepare(`UPDATE pinoria_wearable_items SET default_variant_id=?,status='ACTIVE',updated_at=? WHERE id=?`).bind(variantId, at, wearableId).run();
    const wardrobe = new PinoriaWardrobeService(db, () => new Date(at));
    await wardrobe.grant(createRequestContext("development"), {
      studentProfileId, variantId, provenance: "MVP_SEED", sourceReference: "F1 read fixture", grantedByUserId: principal.userId,
      idempotencyKeyHash: "1".repeat(64), requestFingerprint: "2".repeat(64),
    });
    await wardrobe.apply(createRequestContext("development"), {
      studentProfileId, expectedVersion: 0, appliedByUserId: principal.userId,
      slots: { "HEAD/HAIR": null, FACE: null, HEADWEAR: null, OUTFIT: null, BACK: variantId, AURA_BACK: null, AURA_GROUND: null, PATH_MARK: null },
      idempotencyKeyHash: "3".repeat(64), requestFingerprint: "4".repeat(64),
    });

    const centerId = createCanonicalId<"center">();
    await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId, `f1-${centerId.slice(-8)}`, "F1 Center", at, at).run();
    const timekeepingSessionId = createCanonicalId<"workforce_timekeeping_session">();
    await db.prepare(`INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at) VALUES(?,?,?,NULL,'2026-09-08','OPEN',?,NULL,NULL,?,?)`).bind(timekeepingSessionId, staffMemberId, centerId, at, at, at).run();

    const response = await executeBoAccessAsPrincipal(env, { method: "GET", path: `workforce/staff-records/${staffMemberId}/pinoria` }, principal);
    expect(response.status).toBe(200);
    const data = (response.body as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({
      staffMemberId, personId: person.id, pinoriaSelfId: self.id, selfStatus: "ACTIVE",
      character: { id: characterId, loadout: { version: 1, slots: { BACK: variantId } } },
      presence: { state: "PRESENT", centerId, timekeepingSessionId, checkedInAt: at },
    });
    expect(JSON.stringify(data)).not.toContain("secret-contact");
    expect(JSON.stringify(data)).not.toContain("secret-mobile");
  });

  it("denies BO reads without staff.record.view", async () => {
    const principal = await provisionBo(["team.bo.access"]);
    const staffMemberId = await seedStaff("Denied Staff");
    const response = await executeBoAccessAsPrincipal(env, { method: "GET", path: `workforce/staff-records/${staffMemberId}/pinoria` }, principal);
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ error: { code: "ACCESS_PERMISSION_DENIED" } });
  });

  it("preserves the canonical Staff not-found boundary", async () => {
    const principal = await provisionBo(["team.bo.access", "staff.record.view"]);
    const response = await executeBoAccessAsPrincipal(env, { method: "GET", path: `workforce/staff-records/${createCanonicalId<"staff_member">()}/pinoria` }, principal);
    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ error: { code: "WORKFORCE_STAFF_MEMBER_NOT_FOUND" } });
  });
});

async function seedStaff(label: string, email: string | null = null): Promise<CanonicalId<"staff_member">> {
  const id = createCanonicalId<"staff_member">();
  await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`).bind(id, label, email, at, at).run();
  return id;
}
async function seedStudent(name: string): Promise<CanonicalId<"student_profile">> {
  const id = createCanonicalId<"student_profile">();
  const personId = createCanonicalId<"person">();
  await db.batch([
    db.prepare(`INSERT INTO student_profiles(id,status,source_registration_id,created_at,updated_at,version) VALUES(?,'ACTIVE',NULL,?,?,1)`).bind(id, at, at),
    db.prepare(`INSERT INTO persons(id,full_name,created_at,updated_at,version) VALUES(?,?,?, ?,1)`).bind(personId, name, at, at),
    db.prepare(`INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)`).bind(id, personId, at),
  ]);
  return id;
}
async function provisionBo(permissionKeys: string[]): Promise<AccessPrincipal> {
  const userId = createCanonicalId<"access_user">();
  await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId, at, at).run();
  const roleId = await access.createRole(createRequestContext("development"), founder, {
    roleKey: `f1-${userId.slice(-8)}`,
    displayName: "F1 Staff Pinoria reader",
    permissionKeys,
  });
  await access.assignRole(createRequestContext("development"), founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
  return { userId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${userId}`, email: `f1-${userId.slice(-8)}@pino.invalid` };
}
async function count(sql: string, ...args: unknown[]): Promise<number> {
  return Number((await db.prepare(sql).bind(...args).first<{ total: number }>())?.total ?? 0);
}
