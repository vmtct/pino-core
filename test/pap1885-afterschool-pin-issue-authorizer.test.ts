// PAP-1885 S1-C1 — founder-only BO PIN issue preflight, Epic PAP-1832 PNR-IDENTITY.
// No HTTP route and no actual credential issuance in this slice.
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { AfterschoolPinIssueAuthorizer } from "../src/modules/identity/application/afterschool-pin-issue-authorizer";
import { AfterschoolPinIssueCommand } from "../src/modules/identity/application/afterschool-pin-issue-command";
import { ParentPinService } from "../src/modules/identity/application/parent-pin-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const at = "2026-11-12T12:00:00.000Z";
let seq = 20_000_000;
type CenterId = CanonicalId<"center">;
let access: AccessService;
let authorizer: AfterschoolPinIssueAuthorizer;
let founder: AccessPrincipal;
let manager: AccessPrincipal;
let a: CenterId;
let b: CenterId;

function ctx(principal: AccessPrincipal) {
  return { ...createRequestContext("development"), actor: {
    actorType: "user" as const, actorId: principal.userId, subject: principal.externalSubject,
  } };
}
async function center(name: string) {
  const id = createCanonicalId<"center">();
  await db.prepare(
    "INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) " +
    "VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)",
  ).bind(id, "pap1885-issue-" + id, name, at, at).run();
  return id;
}
async function parent(centerId: CenterId) {
  const phone = `+849${seq++}`;
  const record = await new ParentUserService(db).create(createRequestContext("development"), {
    displayName: "PAP1885 local Parent", contacts: [{ identifierType: "PHONE", value: phone, isPrimary: true }],
  });
  await db.prepare(
    "INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at) " +
    "VALUES(?,?,'ACTIVE','BO_STANDALONE_CREATE',?,?)",
  ).bind(record.id, centerId, "pap1885-guard", at).run();
  return { id: record.id, phone };
}
async function verify(id: string) {
  await db.prepare(
    "UPDATE parent_contact_identifiers SET verified_at=created_at WHERE parent_user_id=? AND identifier_type='PHONE'",
  ).bind(id).run();
}
async function newManager() {
  const userId = createCanonicalId<"access_user">();
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)")
    .bind(userId, at, at).run();
  const roleId = await access.createRole(createRequestContext("development"), founder, {
    roleKey: "pap1885-manager-" + userId.slice(-8), displayName: "PAP1885 Local Manager",
    permissionKeys: ["team.bo.access", "identity.parent_directory.view"],
  });
  await access.assignRole(createRequestContext("development"), founder, {
    roleId, userId, scopeType: "CENTER", scopeId: a,
  });
  return { userId, staffMemberId: null, externalProvider: "local_password" as const,
    externalSubject: "pap1885-manager", email: "pap1885-manager@pino.invalid" };
}
beforeAll(async () => {
  const boot = await ensureFounderBootstrap(db, createRequestContext("development"), "pap1885-issue-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  access = new AccessService(db);
  founder = { userId: boot.founderUserId, staffMemberId: null, externalProvider: "local_password",
    externalSubject: "pap1885-issue-founder", email: boot.normalizedEmail };
  authorizer = new AfterschoolPinIssueAuthorizer(db, access);
  a = await center("PAP1885 Center A");
  b = await center("PAP1885 Center B");
  manager = await newManager();
});
const check = (principal: AccessPrincipal, parentId: CanonicalId<"parent_user">, selectedCenterId: CenterId, confirmedPhone: string) =>
  authorizer.preflight({ context: ctx(principal), principal, parentId, selectedCenterId, confirmedPhone });

describe("PAP-1885 S1-C1 integral guarded PIN issue preflight", () => {
  it("accepts Founder on active selected Center with independently confirmed verified primary PHONE", async () => {
    const p = await parent(a);
    await verify(p.id);
    expect(await check(founder, p.id, a, p.phone)).toEqual({ parentId: p.id, selectedCenterId: a });
    expect(await db.prepare("SELECT 1 present FROM parent_pin_credentials WHERE parent_user_id=?")
      .bind(p.id).first()).toBeNull();
  });

  it("denies a Manager on their own Center; role presence cannot escalate global PIN issue", async () => {
    const p = await parent(a);
    await verify(p.id);
    await expect(check(manager, p.id, a, p.phone)).rejects.toMatchObject({ httpStatus: 403 });
    expect(await db.prepare("SELECT 1 present FROM parent_pin_credentials WHERE parent_user_id=?")
      .bind(p.id).first()).toBeNull();
  });

  it("hides an unlinked Parent from a valid Founder selected Center", async () => {
    const p = await parent(a);
    await verify(p.id);
    await expect(check(founder, p.id, b, p.phone)).rejects.toMatchObject({ httpStatus: 404 });
  });

  it("denies unverified phone, mismatched phone and an actor/principal mismatch", async () => {
    const p = await parent(a);
    await expect(check(founder, p.id, a, p.phone)).rejects.toMatchObject({ httpStatus: 409 });
    await verify(p.id);
    await expect(check(founder, p.id, a, "+84999999999")).rejects.toMatchObject({ httpStatus: 409 });
    const wrongContext = { ...createRequestContext("development"), actor: {
      actorType: "user" as const, actorId: manager.userId, subject: "other",
    } };
    await expect(authorizer.preflight({ context: wrongContext, principal: founder,
      parentId: p.id, selectedCenterId: a, confirmedPhone: p.phone }))
      .rejects.toMatchObject({ httpStatus: 401 });
  });

  it("rejects any existing credential, even REVOKED, without resetting or audit", async () => {
    const p = await parent(a);
    await verify(p.id);
    await new ParentPinService(db, "pap1885-issue-local-test-pepper-32bytes-minimum")
      .issueAfterschoolInitialParentPin(ctx(founder), p.id, at);
    const before = await db.prepare("SELECT pin_hash,credential_version FROM parent_pin_credentials WHERE parent_user_id=?")
      .bind(p.id).first();
    await expect(check(founder, p.id, a, p.phone)).rejects.toMatchObject({ httpStatus: 409 });
    await db.prepare("UPDATE parent_pin_credentials SET status='REVOKED' WHERE parent_user_id=?").bind(p.id).run();
    await expect(check(founder, p.id, a, p.phone)).rejects.toMatchObject({ httpStatus: 409 });
    expect(await db.prepare("SELECT pin_hash,credential_version FROM parent_pin_credentials WHERE parent_user_id=?")
      .bind(p.id).first()).toEqual(before);
  });
});


describe("PAP-1885 S1-C3 Founder-only command and atomic Center guard", () => {
  const command = () => new AfterschoolPinIssueCommand(db, access, "pap1885-issue-local-test-pepper-32bytes-minimum");
  const count = async (id: string) => (await db.prepare(
    "SELECT count(*) n FROM parent_pin_credentials WHERE parent_user_id=?",
  ).bind(id).first<{ n: number }>())?.n ?? 0;
  const auditCount = async (id: string) => (await db.prepare(
    "SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='identity.parent_pin_issued'",
  ).bind(id).first<{ n: number }>())?.n ?? 0;

  it("issues once through a real Founder/selected-Center command without leaking PIN into audit", async () => {
    const p = await parent(a);
    await verify(p.id);
    const result = await command().issue({
      context: ctx(founder), principal: founder, parentId: p.id,
      selectedCenterId: a, confirmedPhone: p.phone, effectiveAt: at,
    });
    expect(result.temporaryPin).toMatch(/^\d{6}$/);
    expect(result.expiresAt).toBe("2026-11-15T12:00:00.000Z");
    expect(await count(p.id)).toBe(1);
    expect(await auditCount(p.id)).toBe(1);
    await expect(command().issue({
      context: ctx(founder), principal: founder, parentId: p.id,
      selectedCenterId: a, confirmedPhone: p.phone, effectiveAt: at,
    })).rejects.toMatchObject({ httpStatus: 409 });
    expect(await auditCount(p.id)).toBe(1);
  });

  it("denies Manager and foreign Center without creating credentials or audit", async () => {
    const p = await parent(a);
    await verify(p.id);
    await expect(command().issue({
      context: ctx(manager), principal: manager, parentId: p.id,
      selectedCenterId: a, confirmedPhone: p.phone, effectiveAt: at,
    })).rejects.toMatchObject({ httpStatus: 403 });
    await expect(command().issue({
      context: ctx(founder), principal: founder, parentId: p.id,
      selectedCenterId: b, confirmedPhone: p.phone, effectiveAt: at,
    })).rejects.toMatchObject({ httpStatus: 404 });
    expect(await count(p.id)).toBe(0);
    expect(await auditCount(p.id)).toBe(0);
  });

  it("atomic write rejects revoked direct Center affiliation after preflight", async () => {
    const p = await parent(a);
    await verify(p.id);
    await check(founder, p.id, a, p.phone);
    await db.prepare(
      "UPDATE parent_center_affiliations SET status='REVOKED',revoked_at=? WHERE parent_user_id=? AND center_id=?",
    ).bind(at, p.id, a).run();
    await expect(new ParentPinService(db, "pap1885-issue-local-test-pepper-32bytes-minimum")
      .issueAfterschoolInitialParentPinForCenter(ctx(founder), p.id, a, p.phone, at))
      .rejects.toMatchObject({ httpStatus: 404 });
    expect(await count(p.id)).toBe(0);
    expect(await auditCount(p.id)).toBe(0);
  });

  it("atomic write rejects inactive selected Center after preflight", async () => {
    const local = await center("PAP1885 temporarily active");
    const p = await parent(local);
    await verify(p.id);
    await check(founder, p.id, local, p.phone);
    await db.prepare("UPDATE centers SET status='inactive' WHERE id=?").bind(local).run();
    await expect(new ParentPinService(db, "pap1885-issue-local-test-pepper-32bytes-minimum")
      .issueAfterschoolInitialParentPinForCenter(ctx(founder), p.id, local, p.phone, at))
      .rejects.toMatchObject({ httpStatus: 404 });
    expect(await count(p.id)).toBe(0);
    expect(await auditCount(p.id)).toBe(0);
  });
});
