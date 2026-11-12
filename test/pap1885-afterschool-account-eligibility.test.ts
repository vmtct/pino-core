// PAP-1885 — Parent-linked Afterschool User & PIN, Epic PAP-1832 PNR-IDENTITY.
// S1-B preflight tests. No route, role grants, D1 permission admission or G4.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AfterschoolAccountEligibilityService } from "../src/modules/identity/application/afterschool-account-eligibility-service";
import { ParentPinService } from "../src/modules/identity/application/parent-pin-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const service = new AfterschoolAccountEligibilityService(db);
const at = "2026-11-12T08:00:00.000Z";
let phoneSequence = 60_000_000;
const staff = () => ({
  ...createRequestContext("development"),
  actor: { actorType: "user" as const, actorId: createCanonicalId<"access_user">(), subject: "verified-pino-staff" },
});

async function center(label: string) {
  const id = createCanonicalId<"center">();
  await db.prepare(
    "INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) " +
    "VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)",
  ).bind(id, `pap1885-${id}`, label, at, at).run();
  return id;
}
async function parent() {
  const phone = `+849${phoneSequence++}`;
  const result = await new ParentUserService(db).create(createRequestContext("development"), {
    displayName: "PAP-1885 Parent", contacts: [{ identifierType: "PHONE", value: phone, isPrimary: true }],
  });
  return result.id;
}
async function direct(parentId: string, centerId: string) {
  await db.prepare(
    "INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at,assigned_by_user_id) " +
    "VALUES(?,?,'ACTIVE','BO_STANDALONE_CREATE',?,?,NULL)",
  ).bind(parentId, centerId, "pap1885", at).run();
}
async function verifyPhone(parentId: string) {
  // ParentUserService inserts contacts at its own clock; match the creation
  // timestamp so the D1 verified_at >= created_at invariant is preserved.
  await db.prepare(
    "UPDATE parent_contact_identifiers SET verified_at=created_at WHERE parent_user_id=? AND identifier_type='PHONE' AND retired_at IS NULL",
  ).bind(parentId).run();
}

describe("PAP-1885 Afterschool Account S1-B scope/contact preflight (read-only)", () => {
  it("denies an ungranted selected Center and hides a foreign/unaffiliated Parent", async () => {
    const a = await center("PAP1885 A"), b = await center("PAP1885 B"), id = await parent();
    await direct(id, a);
    await verifyPhone(id);
    await expect(service.read({ parentId: id, selectedCenterId: b, authorizedCenterIds: [a], now: at }))
      .rejects.toMatchObject({ httpStatus: 403 });
    expect(await service.read({ parentId: id, selectedCenterId: b, authorizedCenterIds: [a, b], now: at }))
      .toBeNull();
    const inScope = await service.read({ parentId: id, selectedCenterId: a, authorizedCenterIds: [a], now: at });
    expect(inScope).toEqual({ parentId: id, selectedCenterId: a, state: "READY_FOR_SEPARATELY_AUTHORIZED_CREATE" });
    expect(JSON.stringify(inScope)).not.toContain("+849");
  });

  it("does not mark unverified, retired or nonprimary PHONE as ready", async () => {
    const a = await center("PAP1885 Contact"), id = await parent();
    await direct(id, a);
    const read = () => service.read({ parentId: id, selectedCenterId: a, authorizedCenterIds: [a], now: at });
    expect((await read())?.state).toBe("VERIFIED_PRIMARY_PHONE_REQUIRED");
    await verifyPhone(id);
    expect((await read())?.state).toBe("READY_FOR_SEPARATELY_AUTHORIZED_CREATE");
    await db.prepare("UPDATE parent_contact_identifiers SET is_primary=0 WHERE parent_user_id=? AND identifier_type='PHONE'").bind(id).run();
    expect((await read())?.state).toBe("VERIFIED_PRIMARY_PHONE_REQUIRED");
    await db.prepare("UPDATE parent_contact_identifiers SET is_primary=1,retired_at=created_at WHERE parent_user_id=? AND identifier_type='PHONE'").bind(id).run();
    expect((await read())?.state).toBe("VERIFIED_PRIMARY_PHONE_REQUIRED");
  });

  it("reports existing ACTIVE and REVOKED credential as ALREADY_EXISTS without reissue", async () => {
    const a = await center("PAP1885 Existing"), id = await parent();
    await direct(id, a);
    await verifyPhone(id);
    const pin = new ParentPinService(db, "pap1885-test-only-secret-pepper-min-32-bytes");
    await pin.issueAfterschoolInitialParentPin(staff(), id, at);
    const read = () => service.read({ parentId: id, selectedCenterId: a, authorizedCenterIds: [a], now: at });
    expect((await read())?.state).toBe("ALREADY_EXISTS");
    const before = await db.prepare("SELECT credential_version,pin_hash FROM parent_pin_credentials WHERE parent_user_id=?").bind(id).first();
    await db.prepare("UPDATE parent_pin_credentials SET status='REVOKED' WHERE parent_user_id=?").bind(id).run();
    expect((await read())?.state).toBe("ALREADY_EXISTS");
    const after = await db.prepare("SELECT credential_version,pin_hash FROM parent_pin_credentials WHERE parent_user_id=?").bind(id).first();
    expect(after).toEqual(before);
  });

  it("hides inactive Parent and keeps read-only preflight free of audit events", async () => {
    const a = await center("PAP1885 Inactive"), id = await parent();
    await direct(id, a);
    await verifyPhone(id);
    const count = async () => (await db.prepare(
      "SELECT count(*) n FROM audit_events WHERE subject_id=?",
    ).bind(id).first<{ n: number }>())?.n ?? 0;
    const before = await count();
    await service.read({ parentId: id, selectedCenterId: a, authorizedCenterIds: [a], now: at });
    expect(await count()).toBe(before);
    await db.prepare("UPDATE parent_users SET status='INACTIVE' WHERE id=?").bind(id).run();
    expect(await service.read({ parentId: id, selectedCenterId: a, authorizedCenterIds: [a], now: at }))
      .toBeNull();
  });
});
