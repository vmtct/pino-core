import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { avatarDirectoryInput, PinoriaAvatarDirectoryReadService, type AvatarDirectoryPage } from "../src/app/pinoria-avatar-directory-read-service";
import { createRequestContext } from "../src/app/request-context";
import { PinoriaSelfLoadoutService, type ItemIdsBySlot } from "../src/modules/pinoria/application/pinoria-self-loadout-service";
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
async function person(fullName?: string) {
  const id = createCanonicalId();
  await db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(id, at, at).run();
  if (fullName) await db.prepare("UPDATE persons SET full_name=? WHERE id=?").bind(fullName, id).run();
  return id;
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
async function learner(name: string, personId: string | null = null, status = "ACTIVE", fixturePersonLinked = personId === null) {
  const id = createCanonicalId<"student_profile">();
  await db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,?,?,?,1)").bind(id, status, at, at).run();
  const canonicalPersonId = personId ?? (fixturePersonLinked ? await person(name) : null);
  if (canonicalPersonId) await db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)").bind(id, canonicalPersonId, at).run();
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
  it("keeps unlinked Staff visible and excludes unlinked Students from the canonical Person directory", async () => {
    const name = "Unlinked " + createCanonicalId(), staffId = await staff(name), studentId = await learner(name, null, "ACTIVE", false);
    expect(await db.prepare("SELECT id,status FROM student_profiles WHERE id=?").bind(studentId).first()).toEqual({ id: studentId, status: "ACTIVE" });
    expect(await db.prepare("SELECT 1 FROM person_student_profile_links WHERE student_profile_id=?").bind(studentId).first()).toBeNull();
    expect(await db.prepare("SELECT 1 FROM student_profile_identity_view WHERE id=?").bind(studentId).first()).toBeNull();
    const page = data(await call(founder, { limit: 100 }));
    const items = page.items.filter(item => item.rowKey === `STAFF:${staffId}` || item.rowKey === `LEARNER:${studentId}`);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ rowKey: `STAFF:${staffId}`, staffMemberId: staffId, studentProfileId: null,
      personId: null, pinoriaSelfId: null, selfStatus: null, avatarStatus: "IDENTITY_UNLINKED", loadoutVersion: null, equippedCount: null });
    expect(items.map(item => item.rowKey)).not.toContain(`LEARNER:${studentId}`);
  });
  it("deduplicates only exact shared Person, retains both badges under role filters", async () => {
    const name = "Dual " + createCanonicalId(), p = await person(name);
    const staffId = await staff(name, p, "inactive"), learnerId = await learner(name, p);
    for (const subjectType of ["ALL", "STAFF", "LEARNER"]) {
      const page = data(await call(founder, { q: name, subjectType }));
      expect(page.items).toHaveLength(1);
      expect(page.items[0]).toMatchObject({ rowKey: `PERSON:${p}`, personId: p, staffMemberId: staffId, studentProfileId: learnerId, subjectTypes: ["STAFF", "LEARNER"], subjectStatus: "MIXED", subjectStatuses: { staff: "INACTIVE", learner: "ACTIVE" }, avatarStatus: "SELF_MISSING" });
    }
    await staff(name, await person(name));
    expect(data(await call(founder, { q: name })).items).toHaveLength(2);
  });
it("derives missing, archived and unconfigured Self without trusting legacy Character", async () => {
    const name = "States " + createCanonicalId();
    const missing = await person(name); await staff(name, missing);
    const archived = await person(name); await staff(name, archived); await self(archived, "ARCHIVED");
    const active = await person(name); await learner(name, active); const activeSelf = await self(active);
    const legacyId = createCanonicalId();
    await db.prepare("INSERT INTO pinoria_characters(id,student_profile_id,pinoria_self_id,config_json,created_at,updated_at,version) VALUES(?,NULL,?,'{}',?,?,1)")
      .bind(legacyId, activeSelf, at, at).run();
    const page = data(await call(founder, { q: name }));
    expect(page.items).toHaveLength(3);
    expect(page.items.find(item => item.personId === missing)).toMatchObject({
      avatarStatus: "SELF_MISSING", ownedCount: null, createdAt: null, createdBy: null, updatedAt: null, updatedBy: null,
    });
    expect(page.items.find(item => item.personId === archived)?.avatarStatus).toBe("NEEDS_REPAIR");
    expect(page.items.find(item => item.personId === active)).toMatchObject({
      pinoriaSelfId: activeSelf, avatarStatus: "NOT_STARTED", loadoutVersion: 0, equippedCount: 0,
      ownedCount: 0, createdAt: at, createdBy: null, updatedAt: at, updatedBy: null,
    });
    for (const status of ["SELF_MISSING", "NEEDS_REPAIR", "NOT_STARTED"]) {
      expect(data(await call(founder, { q: name, avatarStatus: status })).items).toHaveLength(1);
    }
    // A legacy Character cannot synthesize canonical S5 READY without saved base Items.
    expect(data(await call(founder, { q: name, avatarStatus: "READY" })).items).toEqual([]);
  });
  it("PAP-1467 projects canonical saved Loadout slots, version and READY state without row multiplication", async () => {
    const name = "S5 Projection " + createCanonicalId(), p = await person(name);
    await staff(name, p);
    const sid = await self(p);
    const read = async () => data(await call(founder, { q:name })).items.find(x=>x.pinoriaSelfId===sid)!;
    expect(await read()).toMatchObject({avatarStatus:"NOT_STARTED",loadoutVersion:0,equippedCount:0});
    const center = createCanonicalId<"center">();
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
      .bind(center,"pap1467-"+center.slice(-12),"Projection Center",at,at).run();
    const learnerId = await learner(name,p);
    await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'INTAKE','pap1467-projection',?)")
      .bind(learnerId,center,at).run();
    const service = new PinoriaSelfLoadoutService(db);
    const chosen: ItemIdsBySlot = { AURA_GROUND:null,AURA_BACK:null,BACK:null,OUTFIT:null,HAIR:null,FACE:null,HEADWEAR:null,PATH_MARK:null };
    for (const [index,slot] of (["HAIR","FACE","OUTFIT","HEADWEAR"] as const).entries()) {
      const id=createCanonicalId<"pinoria_item">(), key="pap1467-"+id, asset="pinoria/item/uploads/"+id+".png", sha="a".repeat(64);
      await db.prepare(
        "INSERT INTO pinoria_items(id,item_key,display_name,item_type,slot,status,asset_key,asset_mime_type,asset_byte_size,asset_sha256,"+
        "position_x,position_y,scale,rotation_degrees,revision,created_by_user_id,created_at,updated_at,published_at) "+
        "VALUES(?,?,?,'WEARABLE',?,'PUBLISHED',?,'image/png',64,?,0,0,1,NULL,1,?,?,?,?)")
        .bind(id,key,"S5 "+slot,slot,asset,sha,founder.userId,at,at,at).run();
      await db.prepare(
        "INSERT INTO pinoria_self_item_ownership(self_id,item_id,status,revision,provenance,last_actor_user_id,last_reason,first_granted_at,revoked_at,updated_at) "+
        "VALUES(?,?,'ACTIVE',1,'BO_MANUAL',?,'PAP-1467 authorized local fixture',?,NULL,?)")
        .bind(sid,id,founder.userId,at,at).run();
      chosen[slot] = id;
      const receipt = await service.save({
        context, actorId:founder.userId, centerId:center, selfId:sid as CanonicalId<"pinoria_self">,
        expectedVersion:index, itemIdsBySlot:{...chosen}, reason:"PAP-1467 local canonical SaveSlots",
        evidence:{idempotencyKeyHash:(index+1).toString(16).padStart(64,"0"),
          requestFingerprint:(index+1).toString(16).padStart(64,"a")},
      });
      expect(receipt.version).toBe(index+1);
      const expected=index<2?"IN_PROGRESS":"READY";
      expect(await read()).toMatchObject({avatarStatus:expected,loadoutVersion:index+1,equippedCount:index+1,ownedCount:index+1,createdAt:at,createdBy:null,updatedAt:at,updatedBy:null});
      expect(data(await call(founder,{q:name,avatarStatus:expected})).items).toHaveLength(1);
    }
    expect(data(await call(founder,{q:name,avatarStatus:"NOT_STARTED"})).items).toHaveLength(0);
    // PAP-1778: ownership is NOT equippedCount. A spare active Item counts,
    // but the same Item after canonical revocation does not.
    const spare = createCanonicalId<"pinoria_item">();
    await db.prepare(
      "INSERT INTO pinoria_items(id,item_key,display_name,item_type,slot,status,asset_key,asset_mime_type,asset_byte_size,asset_sha256,"+
      "position_x,position_y,scale,rotation_degrees,revision,created_by_user_id,created_at,updated_at,published_at) "+
      "VALUES(?,?,?,'WEARABLE','HEADWEAR','PUBLISHED',?,'image/png',64,?,0,0,1,NULL,1,?,?,?,?)"
    ).bind(spare,"pap1778-"+spare,"Un-equipped spare","pinoria/item/uploads/"+spare+".png","b".repeat(64),founder.userId,at,at,at).run();
    await db.prepare(
      "INSERT INTO pinoria_self_item_ownership(self_id,item_id,status,revision,provenance,last_actor_user_id,last_reason,first_granted_at,revoked_at,updated_at) "+
      "VALUES(?,?,'ACTIVE',1,'BO_MANUAL',?,'PAP-1778 spare fixture',?,NULL,?)"
    ).bind(sid,spare,founder.userId,at,at).run();
    expect(await read()).toMatchObject({ownedCount:5,equippedCount:4});
    await db.prepare(
      "UPDATE pinoria_self_item_ownership SET status='REVOKED',revision=revision+1,revoked_at=?,updated_at=? WHERE self_id=? AND item_id=?"
    ).bind(at,at,sid,spare).run();
    expect(await read()).toMatchObject({ownedCount:4,equippedCount:4});
    await db.prepare("UPDATE pinoria_selfs SET status='ARCHIVED' WHERE id=?").bind(sid).run();
    expect(await read()).toMatchObject({avatarStatus:"NEEDS_REPAIR",loadoutVersion:4,equippedCount:4});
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
it("does not leak legacy Character or invented slot data", async () => {
    const name = "Legacy " + createCanonicalId(), p = await person();
    await staff(name, p); const selfId = await self(p);
    const characterId = createCanonicalId();
    await db.prepare("INSERT INTO pinoria_characters(id,student_profile_id,pinoria_self_id,config_json,created_at,updated_at,version) VALUES(?,NULL,?,'{}',?,?,1)")
      .bind(characterId, selfId, at, at).run();
    const response = data(await call(founder, { q: name })).items[0]!;
    expect(response.avatarStatus).toBe("NOT_STARTED");
    expect(JSON.stringify(response)).not.toContain(characterId);
    expect(response.equippedCount).toBe(0);
  });
  it("searches only disclosed fields, treats SQL wildcards literally and projects no sensitive/config/preview data", async () => {
    const name = "Privacy " + createCanonicalId(), p = await person();
    await staff(name, p); await self(p);
    const page = data(await call(founder, { q: name }));
    expect(Object.keys(page.items[0]!).sort()).toEqual(["rowKey", "personId", "pinoriaSelfId", "nickname", "selfVersion", "selfStatus", "displayName", "subjectTypes", "staffMemberId", "studentProfileId", "subjectStatus", "subjectStatuses", "avatarStatus", "loadoutVersion", "equippedCount", "ownedCount", "createdAt", "createdBy", "updatedAt", "updatedBy"].sort());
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
    expect(PERMISSION_REGISTRY.find(p => p.key === permission)).toMatchObject({ surfaceApplicability: "BO", accessKind: "read", allowedScopes: ["GLOBAL", "CENTER"] });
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
    expect((await executeBoAccessAsPrincipal(testEnv, { method: "GET", path: "pinoria/avatars", resource: { centerId: scopeId } }, founder)).status).toBe(200);
    expect((await call(founder, { tenantId: scopeId })).status).toBe(400);
  });
  it("uses existing CENTER evidence without widening ACL or leaking the other role of a dual Person", async () => {
    const centerA = createCanonicalId<"center">(), centerB = createCanonicalId<"center">();
    for (const c of [centerA, centerB]) await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
      .bind(c,"avatar-" + c.slice(-12),"Avatar Center",at,at).run();
    const name = "Center Scope " + createCanonicalId(), p = await person(name);
    const staffId = await staff(name, p), learnerId = await learner(name, p);
    const staffUser = await user(["team.bo.access"], "CENTER", centerA);
    await db.prepare("UPDATE access_users SET staff_member_id=? WHERE id=?").bind(staffId, staffUser.userId).run();
    await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'INTAKE',?,?)")
      .bind(learnerId, centerB, "avatar-test", at).run();
    const actorA = await user(["team.bo.access", permission],"CENTER",centerA);
    const actorB = await user(["team.bo.access", permission],"CENTER",centerB);
    const scoped = (actor: AccessPrincipal, centerId: string) => executeBoAccessAsPrincipal(testEnv, { method:"GET", path:"pinoria/avatars", resource:{ centerId }, body:{ q:name } }, actor);
    expect((await call(actorA, { q:name })).status).toBe(403);
    const a = data(await scoped(actorA,centerA)).items;
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ personId:p, staffMemberId:staffId, studentProfileId:null, subjectTypes:["STAFF"] });
    const b = data(await scoped(actorB,centerB)).items;
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ personId:p, staffMemberId:null, studentProfileId:learnerId, subjectTypes:["LEARNER"] });
    expect((await scoped(actorA,centerB)).status).toBe(403);
    expect((await scoped(actorB,centerA)).status).toBe(403);
    expect((await scoped(founder,centerA)).status).toBe(200);
    await db.prepare("UPDATE access_role_assignments SET status='removed' WHERE user_id=?").bind(staffUser.userId).run();
    expect(data(await scoped(actorA,centerA)).items).toEqual([]);
    expect(data(await scoped(actorB,centerB)).items).toHaveLength(1);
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
  it("GET reads without writes; Create POST requires exact Center+body and unknown targets stay 404", async () => {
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
    // PAP-1624 Create is admitted only for a selected Center and valid canonical Person.
    expect((await executeBoAccessAsPrincipal(testEnv, { method: "POST", path: "pinoria/avatars" }, founder)).status).toBe(400);
    expect((await executeBoAccessAsPrincipal(testEnv, { method: "GET", path: "pinoria/avatars/" + createCanonicalId() }, founder)).status).toBe(404);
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


describe("PAP-1660 BO Create Self Nickname on actual D1", () => {
  it("persists normalized Nickname on canonical Self, with selected-Center ACL and idempotent 409", async () => {
    const centerId=createCanonicalId<"center">(), name="Nickname scoped " + centerId, personId=await person(name);
    const studentId=await learner(name,personId);
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
      .bind(centerId,"nickname-"+centerId.slice(-12),"Nickname test Center",at,at).run();
    await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'INTAKE',?,?)")
      .bind(studentId,centerId,"nickname-test",at).run();
    const create = (body: Record<string,unknown>) => executeBoAccessAsPrincipal(testEnv,{method:"POST",path:"pinoria/avatars",resource:{centerId},body},founder);
    const created=await create({personId,nickname:"  Mây Hồng  "});
    expect(created.status,JSON.stringify(created.body)).toBe(201);
    const self=(created.body as {data:{id:string,personId:string,nickname:string|null}}).data;
    expect(self).toMatchObject({personId,nickname:"Mây Hồng"});
    const read=await db.prepare("SELECT nickname FROM pinoria_selfs WHERE id=?").bind(self.id).first<{nickname:string|null}>();
    expect(read?.nickname).toBe("Mây Hồng");
    const directory=data(await call(founder,{q:name,limit:100}));
    expect(directory.items.find(x=>x.personId===personId)?.nickname).toBe("Mây Hồng");
    expect((await create({personId,nickname:"Another name"})).status).toBe(409);
    for(const nickname of ["  ", "x".repeat(41), "bad\nname", 12, null]){
      expect((await create({personId:createCanonicalId(),nickname})).status).toBe(400);
    }
    const totals=await db.prepare("SELECT COUNT(*) AS total FROM pinoria_selfs WHERE person_id=?").bind(personId).first<{total:number}>();
    expect(totals?.total).toBe(1);
    const equipped=await db.prepare("SELECT COUNT(*) AS total FROM pinoria_self_loadouts WHERE self_id=?").bind(self.id).first<{total:number}>();
    expect(equipped?.total).toBe(0);
  });
});
