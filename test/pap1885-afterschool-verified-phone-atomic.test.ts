// PAP-1885 — Parent-linked Afterschool User & PIN, Epic PAP-1832 PNR-IDENTITY.
// S1-C atomic primary/non-retired PHONE guard at the credential INSERT.
// Local disposable D1 only; no HTTP route, grants or G4.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext, type RequestContext } from "../src/app/request-context";
import { ParentPinService } from "../src/modules/identity/application/parent-pin-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const pepper = "PAP1885-test-only-secret-parent-pepper-32bytes";
const at = "2026-11-12T08:00:00.000Z";
let phoneSequence = 80_000_000;
const issue = new ParentPinService(db, pepper);
const operator = (): RequestContext => ({
  ...createRequestContext("development"),
  actor: { actorType: "user", actorId: createCanonicalId<"access_user">(), subject: "verified-bo-operator" },
});
async function parent() {
  const record = await new ParentUserService(db).create(
    createRequestContext("development"), {
      displayName: "S1-C Parent",
      contacts: [{ identifierType: "PHONE", value: `+849${phoneSequence++}`, isPrimary: true }],
    },
  );
  return record.id;
}
async function verify(parentId: CanonicalId<"parent_user">) {
  await db.prepare(
    "UPDATE parent_contact_identifiers SET verified_at=created_at WHERE parent_user_id=? " +
    "AND identifier_type='PHONE' AND is_primary=1 AND retired_at IS NULL",
  ).bind(parentId).run();
}
async function credentialCount(parentId: CanonicalId<"parent_user">) {
  return (await db.prepare("SELECT count(*) n FROM parent_pin_credentials WHERE parent_user_id=?")
    .bind(parentId).first<{ n: number }>())?.n ?? 0;
}
async function issueAuditCount(parentId: CanonicalId<"parent_user">) {
  return (await db.prepare(
    "SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='identity.parent_pin_issued'",
  ).bind(parentId).first<{ n: number }>())?.n ?? 0;
}
const denied = { code: "PLATFORM_CONFLICT", httpStatus: 409 };

describe("PAP-1885 S1-C atomic primary PHONE eligibility at credential write", () => {
  it("issues a first PIN for an unverified Parent without changing verification state", async () => {
    const id = await parent();
    const created = await issue.issueAfterschoolInitialParentPin(operator(), id, at);
    expect(created.temporaryPin).toMatch(/^\d{6}$/);
    expect(created.expiresAt).toBe("2026-11-15T08:00:00.000Z");
    expect(await credentialCount(id)).toBe(1);
    expect(await issueAuditCount(id)).toBe(1);
    const primaryPhone = await db.prepare(
      "SELECT verified_at FROM parent_contact_identifiers WHERE parent_user_id=? " +
      "AND identifier_type='PHONE' AND is_primary=1 AND retired_at IS NULL",
    ).bind(id).first<{ verified_at: string | null }>();
    expect(primaryPhone?.verified_at ?? null).toBeNull();
  });

  it("rejects a verified phone that is no longer primary at write time, with zero audit", async () => {
    const id = await parent();
    await verify(id);
    await db.prepare(
      "UPDATE parent_contact_identifiers SET is_primary=0 WHERE parent_user_id=? AND identifier_type='PHONE'",
    ).bind(id).run();
    await expect(issue.issueAfterschoolInitialParentPin(operator(), id, at)).rejects.toMatchObject(denied);
    expect(await credentialCount(id)).toBe(0);
    expect(await issueAuditCount(id)).toBe(0);
  });

  it("rejects a verified phone retired between eligibility and strict command execution", async () => {
    const id = await parent();
    await verify(id);
    // This simulates a contact retirement after any read-only S1-B preflight.
    await db.prepare(
      "UPDATE parent_contact_identifiers SET retired_at=created_at,is_primary=0 " +
      "WHERE parent_user_id=? AND identifier_type='PHONE'",
    ).bind(id).run();
    await expect(issue.issueAfterschoolInitialParentPin(operator(), id, at)).rejects.toMatchObject(denied);
    expect(await credentialCount(id)).toBe(0);
    expect(await issueAuditCount(id)).toBe(0);
  });

  it("preserves the distinct legacy global ISSUE command for existing users", async () => {
    const id = await parent(); // deliberately unverified
    const created = await issue.issueInitialParentPin(operator(), id, at);
    expect(created.temporaryPin).toMatch(/^\d{6}$/);
    expect(await credentialCount(id)).toBe(1);
    // A separate Afterschool CREATE must never treat that legacy credential as new.
    await expect(issue.issueAfterschoolInitialParentPin(operator(), id, at)).rejects.toMatchObject(denied);
    expect(await issueAuditCount(id)).toBe(1);
  });
});
