import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext, type RequestContext } from "../src/app/request-context";
import { ParentPinService } from "../src/modules/identity/application/parent-pin-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const pepper = "PAP1885-test-only-secret-parent-pepper-32bytes";
const now = "2026-11-12T08:00:00.000Z";
let nextPhone = 70_000_000;

function staffContext(): RequestContext {
  return { ...createRequestContext("development"), actor: {
    actorType: "user", actorId: createCanonicalId<"access_user">(), subject: "pap1885-verified-operator",
  } };
}

async function parent(): Promise<CanonicalId<"parent_user">> {
  const account = await new ParentUserService(db).create(
    createRequestContext("development"),
    { displayName: "Afterschool test Parent", contacts: [
      { identifierType: "PHONE", value: `+849${nextPhone++}`, isPrimary: true },
    ] },
  );
  // Existing S1-A regression must now create a genuinely verified primary
  // contact, because S1-C atomically rejects unverified phone at INSERT time.
  await db.prepare(
    "UPDATE parent_contact_identifiers SET verified_at=created_at " +
    "WHERE parent_user_id=? AND identifier_type='PHONE' AND is_primary=1 AND retired_at IS NULL",
  ).bind(account.id).run();
  return account.id;
}

async function credential(id: string) {
  return db.prepare(
    "SELECT credential_version,pin_hash,status,must_change,issued_at FROM parent_pin_credentials WHERE parent_user_id=?",
  ).bind(id).first<{
    credential_version: number; pin_hash: string; status: string; must_change: number; issued_at: string;
  }>();
}

async function issueAuditCount(id: string): Promise<number> {
  const row = await db.prepare(
    "SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='identity.parent_pin_issued'",
  ).bind(id).first<{ count: number }>();
  return row?.count ?? 0;
}

describe("PAP-1885 Afterschool first PIN strict one-User contract (not a BO route)", () => {
  it("issues once with 72h TTL and returns 409 on replay without changing credential or audit", async () => {
    const id = await parent();
    const pin = new ParentPinService(db, pepper);
    const issued = await pin.issueAfterschoolInitialParentPin(staffContext(), id, now);
    expect(issued.temporaryPin).toMatch(/^\d{6}$/);
    expect(issued.expiresAt).toBe("2026-11-15T08:00:00.000Z");
    const original = await credential(id);
    expect(original).toMatchObject({ credential_version: 1, status: "ACTIVE", must_change: 1 });
    await expect(pin.issueAfterschoolInitialParentPin(staffContext(), id, now))
      .rejects.toMatchObject({ code: "PLATFORM_CONFLICT", httpStatus: 409 });
    expect(await credential(id)).toEqual(original);
    expect(await issueAuditCount(id)).toBe(1);
  });

  it("returns 409 for REVOKED existing credentials and does not silently reissue", async () => {
    const id = await parent();
    const pin = new ParentPinService(db, pepper);
    await pin.issueInitialParentPin(staffContext(), id, now);
    await db.prepare("UPDATE parent_pin_credentials SET status='REVOKED' WHERE parent_user_id=?")
      .bind(id).run();
    const before = await credential(id);
    await expect(pin.issueAfterschoolInitialParentPin(staffContext(), id, now))
      .rejects.toMatchObject({ code: "PLATFORM_CONFLICT", httpStatus: 409 });
    expect(await credential(id)).toEqual(before);
    expect(await issueAuditCount(id)).toBe(1);
  });

  it("allows exactly one of two racing creates and records one credential and audit", async () => {
    const id = await parent();
    const pin = new ParentPinService(db, pepper);
    const results = await Promise.allSettled([
      pin.issueAfterschoolInitialParentPin(staffContext(), id, now),
      pin.issueAfterschoolInitialParentPin(staffContext(), id, now),
    ]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find(result => result.status === "rejected");
    expect(rejected).toMatchObject({ status: "rejected", reason: { code: "PLATFORM_CONFLICT", httpStatus: 409 } });
    expect(await credential(id)).toMatchObject({ credential_version: 1, status: "ACTIVE" });
    expect(await issueAuditCount(id)).toBe(1);
  });

  it("denies anonymous create and refuses inactive Parent without a credential", async () => {
    const id = await parent();
    const pin = new ParentPinService(db, pepper);
    await expect(pin.issueAfterschoolInitialParentPin(createRequestContext("development"), id, now))
      .rejects.toMatchObject({ code: "IDENTITY_UNAUTHORIZED", httpStatus: 401 });
    await db.prepare("UPDATE parent_users SET status='INACTIVE' WHERE id=?").bind(id).run();
    await expect(pin.issueAfterschoolInitialParentPin(staffContext(), id, now))
      .rejects.toMatchObject({ httpStatus: 404 });
    expect(await credential(id)).toBeNull();
    expect(await issueAuditCount(id)).toBe(0);
  });
});

describe("PAP-1885 Center-scoped PIN reset persistence", () => {
  it("requires an existing credential, matching verified phone and active Center membership", async () => {
    const id = await parent();
    const centerId = createCanonicalId<"center">();
    const service = new ParentPinService(db, pepper);
    const contact = await db.prepare(
      "SELECT normalized_value FROM parent_contact_identifiers WHERE parent_user_id=? AND identifier_type='PHONE'",
    ).bind(id).first<{ normalized_value: string }>();
    const phone = contact!.normalized_value;
    await db.prepare(
      "INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)",
    ).bind(centerId, centerId, "Reset test Center", now, now).run();
    await expect(service.resetAfterschoolParentPinForCenter(staffContext(), id, centerId, phone, now))
      .rejects.toMatchObject({ httpStatus: 404 });
    const initial = await service.issueAfterschoolInitialParentPin(staffContext(), id, now);
    await service.login(createRequestContext("development"), {
      identifierType: "PHONE", identifierValue: phone, pin: initial.temporaryPin, effectiveAt: now,
    });
    const session = () => db.prepare(
      "SELECT revoked_at, revocation_reason FROM parent_pin_change_sessions WHERE parent_user_id=?",
    ).bind(id).first();
    expect(await session()).toEqual({ revoked_at: null, revocation_reason: null });
    const original = await credential(id);
    await expect(service.resetAfterschoolParentPinForCenter(staffContext(), id, centerId, phone, now))
      .rejects.toMatchObject({ httpStatus: 404 });
    await db.prepare(
      "INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at) VALUES(?,?,'ACTIVE','BO_STANDALONE_CREATE',?,?)",
    ).bind(id, centerId, id, now).run();
    await expect(service.resetAfterschoolParentPinForCenter(staffContext(), id, centerId, "+84900000000", now))
      .rejects.toMatchObject({ httpStatus: 404 });
    expect(await credential(id)).toEqual(original);
    expect(await session()).toEqual({ revoked_at: null, revocation_reason: null });
    const reset = await service.resetAfterschoolParentPinForCenter(staffContext(), id, centerId, phone, now);
    expect(reset.credentialVersion).toBe(2);
    expect(await session()).toEqual({ revoked_at: now, revocation_reason: "PARENT_PIN_RESET" });
    expect(await credential(id)).toMatchObject({ credential_version: 2, must_change: 1 });
  });
});
