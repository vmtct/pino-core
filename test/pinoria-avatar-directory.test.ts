import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { avatarDirectoryInput, PinoriaAvatarDirectoryReadService, type AvatarDirectoryPage } from "../src/app/pinoria-avatar-directory-read-service";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";
import type { AccessPrincipal, AccessScopeType } from "../src/modules/access-control/domain/types";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal, executeBoAccessPasswordSession } from "../src/transport/bo/bo-transport";

const db = env.DB, at = "2026-10-25T00:00:00.000Z", context = createRequestContext("development");
const testEnv = { ...env, STAFF_PASSWORD_PEPPER: "pap984-local-fixture-secret-at-least-32-characters" };
const permission = "pinoria.avatar.directory.view";
let access: AccessService, founder: AccessPrincipal;
beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, context, "avatar-founder@pino.invalid");
  await ensurePermissionRegistry(db, context);
  access = new AccessService(db);
  founder = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: "avatar-founder", email: bootstrap.normalizedEmail };
});
const call = (actor: AccessPrincipal, body: unknown = {}) => executeBoAccessAsPrincipal(testEnv, { method: "GET", path: "pinoria/avatars", body }, actor);
function data(response: Awaited<ReturnType<typeof call>>): AvatarDirectoryPage {
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return (response.body as { data: AvatarDirectoryPage }).data;
}
async function person() {
  const id = createCanonicalId();
  await db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(id, at, at).run(); return id;
}
async function self(personId: string, status = "ACTIVE") {
  const id = createCanonicalId();
  await db.prepare("INSERT INTO pinoria_selfs(id,person_id,status,created_at,updated_at,version) VALUES(?,?,?,?,?,1)").bind(id, personId, status, at, at).run(); return id;
}
async function staff(name: string, personId: string | null = null, status = "active") {
  const id = createCanonicalId();
  await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,?,?,?)").bind(id, name, status, at, at).run();
  if (personId) await db.prepare("INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)").bind(id, personId, at).run();
  return id;
}
async function learner(name: string, personId: string | null = null, status = "ACTIVE") {
  const id = createCanonicalId();
  await db.prepare("INSERT INTO student_profiles(id,display_name,birth_precision,status,created_at,updated_at,version) VALUES(?,?,'UNKNOWN',?,?,?,1)").bind(id, name, status, at, at).run();
  if (personId) await db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(id, personId, at).run();
  return id;
}
async function character(selfId: string | null, learnerId: string | null = null, loadout = false) {
  const id = createCanonicalId();
  await db.prepare("INSERT INTO pinoria_characters(id,student_profile_id,pinoria_self_id,config_json,created_at,updated_at,version) VALUES(?,?,?,'{}',?,?,1)").bind(id, learnerId, selfId, at, at).run();
  if (loadout) await db.prepare("INSERT INTO pinoria_character_loadouts(character_id,student_profile_id,pinoria_self_id,last_command_key_hash,version,created_at,updated_at) VALUES(?,?,?, ?,1,?,?)").bind(id, learnerId, selfId, "a".repeat(64), at, at).run();
  return id;
}
async function user(keys = ["team.bo.access", permission], scopeType: AccessScopeType = "GLOBAL", scopeId: CanonicalId | null = null) {
  const id = createCanonicalId<"access_user">();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(id, at, at).run();
  const roleId = await access.createRole(context, founder, { roleKey: "avatar-" + id.slice(-12), displayName: "Avatar test actor", permissionKeys: keys });
  await access.assignRole(context, founder, { userId: id, roleId, scopeType, scopeId });
  return { userId: id, staffMemberId: null, externalProvider: "local_password", externalSubject: id, email: "actor@pino.invalid" } satisfies AccessPrincipal;
}

describe("PAP-984 canonical directory on real LOCAL D1 schema", () => {
  it("includes unlinked Staff and Learners, with truthful null identity/count fields", async () => {
    const name = "Unlinked " + createCanonicalId(), staffId = await staff(name), studentId = await learner(name);
    const page = data(await call(founder, { q: name }));
    expect(page.items).toHaveLength(2);
    expect(new Set(page.items.map(item => item.rowKey))).toEqual(new Set([`STAFF:${staffId}`, `LEARNER:${studentId}`]));
    for (const item of page.items) expect(item).toMatchObject({ personId: null, pinoriaSelfId: null, selfStatus: null, characterId: null, avatarStatus: "IDENTITY_UNLINKED", loadoutVersion: null, equippedCount: null });
    expect(page.nextCursor).toBeNull();
  });
  it("deduplicates only exact shared Person, retains both badges under role filters", async () => {
    const name = "Dual " + createCanonicalId(), p = await person();
    const staffId = await staff(name, p, "inactive"), learnerId = await learner(name, p);
    for (const subjectType of ["ALL", "STAFF", "LEARNER"]) {
      const page = data(await call(founder, { q: name, subjectType }));
      expect(page.items).toHaveLength(1);
      expect(page.items[0]).toMatchObject({ rowKey: `PERSON:${p}`, personId: p, staffMemberId: staffId, studentProfileId: learnerId, subjectTypes: ["STAFF", "LEARNER"], subjectStatus: "MIXED", subjectStatuses: { staff: "INACTIVE", learner: "ACTIVE" }, avatarStatus: "SELF_MISSING" });
    }
    await staff(name, await person());
    expect(data(await call(founder, { q: name })).items).toHaveLength(2);
  });
  it("distinguishes missing Self, archived Self, missing Character, real Character and missing/empty loadout", async () => {
    const name = "States " + createCanonicalId();
    const missing = await person(); await staff(name, missing);
    const archived = await person(); await staff(name, archived); await self(archived, "ARCHIVED");
    const noCharacter = await person(); await learner(name, noCharacter); await self(noCharacter);
    const ready = await person(); await staff(name, ready); const readySelf = await self(ready); const readyCharacter = await character(readySelf);
    const empty = await person(); await learner(name, empty); const emptySelf = await self(empty); await character(emptySelf, null, true);
    const page = data(await call(founder, { q: name }));
    expect(page.items).toHaveLength(5);
    expect(page.items.find(item => item.personId === missing)?.avatarStatus).toBe("SELF_MISSING");
    expect(page.items.find(item => item.personId === archived)?.avatarStatus).toBe("SELF_ARCHIVED");
    expect(page.items.find(item => item.personId === noCharacter)?.avatarStatus).toBe("CHARACTER_MISSING");
    expect(page.items.find(item => item.personId === ready)).toMatchObject({ pinoriaSelfId: readySelf, characterId: readyCharacter, avatarStatus: "READY", loadoutVersion: null, equippedCount: null });
    expect(page.items.find(item => item.personId === empty)).toMatchObject({ avatarStatus: "READY", loadoutVersion: 1, equippedCount: 0 });
    for (const avatarStatus of ["SELF_MISSING", "SELF_ARCHIVED", "CHARACTER_MISSING", "READY"]) expect(data(await call(founder, { q: name, avatarStatus })).items.every(item => item.avatarStatus === avatarStatus)).toBe(true);
  });
  it("preserves inactive/archived lifecycle and supports explicit filtering", async () => {
    const name = "Lifecycle " + createCanonicalId();
    await staff(name, null, "inactive"); await learner(name, null, "ARCHIVED"); await learner(name);
    expect(data(await call(founder, { q: name })).items).toHaveLength(3);
    for (const subjectStatus of ["ACTIVE", "INACTIVE", "ARCHIVED"]) {
      const items = data(await call(founder, { q: name, subjectStatus })).items;
      expect(items).toHaveLength(1); expect(items[0]!.subjectStatus).toBe(subjectStatus);
    }
  });
  it("counts real equipped slots and keeps archived Self status even when a Character exists", async () => {
    const name = "Equipped " + createCanonicalId(), p = await person(); await staff(name, p);
    const selfId = await self(p), characterId = await character(selfId, null, true);
    const itemId = createCanonicalId(), variantId = createCanonicalId();
    await db.batch([
      db.prepare("INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,slot,rarity,status,created_at,updated_at) VALUES(?,?,'Test hat','HEADWEAR','COMMON','ACTIVE',?,?)").bind(itemId, itemId, at, at),
      db.prepare("INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,created_at,updated_at,asset_key) VALUES(?,?,'hat','Test hat','ACTIVE',?,?, 'pinoria/test/hat.png')").bind(variantId, itemId, at, at),
      db.prepare("INSERT INTO pinoria_self_wearable_variant_grants(pinoria_self_id,variant_id,acquisition_provenance,source_reference,granted_by_user_id,granted_at) VALUES(?,?,'STARTER_ONBOARDING','pap984 local fixture',?,?)").bind(selfId, variantId, founder.userId, at),
      db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,'pinoria.wardrobe.loadout.apply',?,?,?,?,?)").bind(createCanonicalId(), "a".repeat(64), "b".repeat(64), characterId, JSON.stringify({ version: 1, slots: { HEADWEAR: variantId } }), at),
      db.prepare("INSERT INTO pinoria_character_loadout_slots(character_id,slot,variant_id,loadout_version) VALUES(?,'HEADWEAR',?,1)").bind(characterId, variantId),
    ]);
    expect(data(await call(founder, { q: name })).items[0]).toMatchObject({ equippedCount: 1, loadoutVersion: 1, avatarStatus: "READY" });
    await db.prepare("UPDATE pinoria_selfs SET status='ARCHIVED',version=version+1 WHERE id=?").bind(selfId).run();
    expect(data(await call(founder, { q: name })).items[0]).toMatchObject({ characterId, equippedCount: 1, avatarStatus: "SELF_ARCHIVED" });
  });
  it("pages stable typed keys without duplicates/skips, even with equal names and changed display labels", async () => {
    const name = "Paging " + createCanonicalId();
    for (let i = 0; i < 7; i++) await staff(name, i % 2 ? await person() : null);
    const all = data(await call(founder, { q: name })).items.map(item => item.rowKey);
    const seen: string[] = []; let cursor: string | null = null;
    do {
      const page = data(await call(founder, { q: name, limit: 2, cursor }));
      seen.push(...page.items.map(item => item.rowKey)); cursor = page.nextCursor;
      if (seen.length === 2) await db.prepare("UPDATE workforce_staff_members SET display_label=? WHERE display_label=?").bind(name + " renamed", name).run();
      expect(page.items.length).toBeLessThanOrEqual(2);
      if (seen.length > 9) throw new Error("Pagination did not terminate");
    } while (cursor);
    expect(seen).toEqual([...all].sort()); expect(new Set(seen).size).toBe(7);
    expect(data(await call(founder, { q: name + " unmatched" }))).toEqual({ items: [], nextCursor: null });
  });
  it("returns 409 for legacy Character outside the Person→Self chain, never legacy fallback", async () => {
    const name = "Mismatch " + createCanonicalId(), p = await person(), studentId = await learner(name, p);
    const selfId = await self(p), characterId = await character(null, studentId);
    const response = await call(founder, { q: name }); expect(response.status).toBe(409);
    expect(response.body).not.toHaveProperty("data");
    // Restore this intentionally legacy fixture so later unfiltered ACL checks
    // do not encounter the conflict being tested here.
    await db.prepare("UPDATE pinoria_characters SET pinoria_self_id=? WHERE id=?").bind(selfId, characterId).run();
  });
  it("searches only disclosed fields, treats SQL wildcards literally and projects no sensitive/config/preview data", async () => {
    const name = "Privacy " + createCanonicalId(), p = await person();
    await staff(name, p); const s = await self(p); await character(s);
    const page = data(await call(founder, { q: name }));
    expect(Object.keys(page.items[0]!).sort()).toEqual(["rowKey", "personId", "pinoriaSelfId", "selfStatus", "characterId", "displayName", "subjectTypes", "staffMemberId", "studentProfileId", "subjectStatus", "subjectStatuses", "avatarStatus", "loadoutVersion", "equippedCount"].sort());
    expect(data(await call(founder, { q: "%_' OR 1=1 --" })).items).toEqual([]);
  });
  it("preserves exact Unicode name search while folding ASCII consistently with SQLite", async () => {
    const name = "Đặng Ánh " + createCanonicalId(), id = await staff(name);
    const page = data(await call(founder, { q: "  " + name.replace("nh", "NH") + "  " }));
    expect(page.items).toHaveLength(1); expect(page.items[0]!.staffMemberId).toBe(id);
    expect(avatarDirectoryInput({ q: "  Đặng ÁNH  " }).q).toBe("Đặng Ánh");
  });
});

describe("PAP-984 BO authorization, scope and opaque cursors", () => {
  it("requires dedicated global feature permission AND global BO; generic views and invalid session never grant it", async () => {
    for (const keys of [["team.bo.access"], [permission], ["team.bo.access", "student.profile.view", "staff.record.view", "pinoria.ward.learner.view", "pinoria.ward.catalog.view"]]) {
      expect((await call(await user(keys))).status).toBe(403);
    }
    const actor = await user(); expect((await call(actor)).status).toBe(200);
    expect((await executeBoAccessPasswordSession(testEnv, { method: "GET", path: "pinoria/avatars" }, "invalid-session")).status).toBe(401);
    await db.prepare("UPDATE access_users SET status='suspended' WHERE id=?").bind(actor.userId).run();
    expect((await call(actor)).status).toBe(403);
    expect(PERMISSION_REGISTRY.find(p => p.key === permission)).toMatchObject({ surfaceApplicability: "BO", accessKind: "read", allowedScopes: ["GLOBAL"] });
  });
  it("fails closed for Center/Path/Class grants and mixed surface scope, with no foreign Center disclosure", async () => {
    const scopeId = createCanonicalId();
    for (const scope of ["CENTER", "PATH", "RUNNING_CLASS"] as const) {
      const actor = await user(["team.bo.access", "student.profile.view", "staff.record.view"], scope, scopeId);
      expect((await call(actor)).status).toBe(403);
    }
    const mixed = await user(["team.bo.access"], "CENTER", scopeId);
    const roleId = await access.createRole(context, founder, { roleKey: "avatar-mixed-" + createCanonicalId().slice(-12), displayName: "Global avatar scoped BO", permissionKeys: [permission] });
    await access.assignRole(context, founder, { userId: mixed.userId, roleId, scopeType: "GLOBAL", scopeId: null });
    expect((await call(mixed)).status).toBe(403);
    expect((await executeBoAccessAsPrincipal(testEnv, { method: "GET", path: "pinoria/avatars", resource: { centerId: scopeId } }, founder)).status).toBe(400);
    expect((await call(founder, { tenantId: scopeId })).status).toBe(400);
  });
  it("binds cursors to actor/environment/filters, rejects tampering and expires them", async () => {
    const name = "Cursor " + createCanonicalId(); await staff(name); await staff(name);
    const actor = await user(), cursor = data(await call(actor, { q: name, limit: 1 })).nextCursor!;
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/); expect(cursor).not.toContain("STAFF");
    const tampered = (cursor[0] === "x" ? "y" : "x") + cursor.slice(1);
    for (const patch of [{ q: name + " changed" }, { subjectType: "STAFF" }, { avatarStatus: "READY" }, { subjectStatus: "INACTIVE" }, { cursor: "bad" }, { cursor: tampered }]) {
      expect((await call(actor, { q: name, cursor, ...patch })).status).toBe(400);
    }
    expect((await call(await user(), { q: name, cursor })).status).toBe(400);
    const reader = new PinoriaAvatarDirectoryReadService(db, testEnv.STAFF_PASSWORD_PEPPER, "other-tenant-environment");
    await expect(reader.page(avatarDirectoryInput({ q: name, cursor }), actor.userId)).rejects.toMatchObject({ httpStatus: 400 });
    const spy = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 901_000);
    try { expect((await call(actor, { q: name, cursor })).status).toBe(400); } finally { spy.mockRestore(); }
  });
  it("reauthorizes before disclosure if grants are revoked during a read", async () => {
    const actor = await user();
    const reader = new PinoriaAvatarDirectoryReadService(db, testEnv.STAFF_PASSWORD_PEPPER, env.APP_ENV), original = reader.page.bind(reader);
    const spy = vi.spyOn(PinoriaAvatarDirectoryReadService.prototype, "page").mockImplementationOnce(async (...args) => {
      const page = await original(...args);
      await db.prepare("UPDATE access_users SET status='suspended' WHERE id=?").bind(actor.userId).run(); return page;
    });
    try { expect((await call(actor)).status).toBe(403); } finally { spy.mockRestore(); }
  });
  it("reads without any database writes; unknown methods/targets are 404 and query errors remain 500", async () => {
    // D1's local adapter maintains its own bookkeeping; enforce read-only at
    // the application binding, including authorization and registry preflight.
    const queries: string[] = [];
    const readonlyDb = { prepare(sql: string) {
      queries.push(sql);
      if (!/^\s*(SELECT|WITH)\b/i.test(sql) || /\b(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/i.test(sql)) throw new Error("Unexpected write");
      return db.prepare(sql);
    }, batch() { throw new Error("Unexpected batch"); }, exec() { throw new Error("Unexpected exec"); } } as unknown as D1Database;
    const response = await executeBoAccessAsPrincipal({ ...testEnv, DB: readonlyDb }, { method: "GET", path: "pinoria/avatars" }, founder);
    expect(response.status).toBe(200); expect(queries.length).toBeGreaterThan(1);
    for (const request of [{ method: "POST", path: "pinoria/avatars" }, { method: "GET", path: "pinoria/avatars/" + createCanonicalId() }]) {
      expect((await executeBoAccessAsPrincipal(testEnv, request, founder)).status).toBe(404);
    }
    const spy = vi.spyOn(PinoriaAvatarDirectoryReadService.prototype, "page").mockRejectedValueOnce(new Error("private-db-error"));
    try { const response = await call(founder); expect(response.status).toBe(500); expect(JSON.stringify(response.body)).not.toContain("private-db-error"); } finally { spy.mockRestore(); }
  });
});

describe("PAP-984 bounded request schema", () => {
  it("defaults to 25/max 100 and rejects invalid bounds, fields, malformed cursors and control input", () => {
    expect(avatarDirectoryInput(undefined)).toMatchObject({ limit: 25, cursor: null, q: "", subjectType: "ALL", avatarStatus: "ALL", subjectStatus: "ALL" });
    expect(avatarDirectoryInput({ limit: 100 }).limit).toBe(100);
    for (const value of [null, [], "", { limit: 0 }, { limit: -1 }, { limit: 101 }, { limit: 1.5 }, { limit: "25" }, { cursor: "" }, { cursor: "x".repeat(4097) }, { cursor: 2 }, { q: "x".repeat(121) }, { q: "\n" }, { q: null }, { actorId: createCanonicalId() }, { subjectType: "STUDENT" }, { avatarStatus: "fake" }, { subjectStatus: "fake" }]) {
      expect(() => avatarDirectoryInput(value), JSON.stringify(value)).toThrow();
    }
  });
});
