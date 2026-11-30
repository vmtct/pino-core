import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";
import { ensureRitualStagingOperator } from "./pinoria-companion-ritual-staging-operator";

const userId = parseCanonicalId<"access_user">("019d1000-0001-7000-8000-000000000011");
const centerId = parseCanonicalId<"center">("019d1000-0001-7000-8000-000000000012");
const roleId = parseCanonicalId<"access_role">("019d1000-0001-7000-8000-000000000013");
const row = {
  user_id: userId, center_id: centerId, role_id: roleId,
  staff_member_id: "019d1000-0001-7000-8000-000000000014",
  assignment_id: "019d1000-0001-7000-8000-000000000015",
  finalization_id: "019d1000-0001-7000-8000-000000000016",
};
const context = createRequestContext("staging");

function readOnlyDouble(rows: Record<string, unknown>[], success = true) {
  const all = vi.fn(() => Promise.resolve({ success, results: rows }));
  const bind = vi.fn(() => ({ all }));
  const prepare = vi.fn(() => ({ bind }));
  return { db: { prepare } as unknown as D1Database, prepare, bind, all };
}

describe("staging Ritual diagnostic after canonical two-stage registration", () => {
  it("reads one existing exact receipt-backed operator without a provisioning port", async () => {
    const fake = readOnlyDouble([row]);
    const result = await ensureRitualStagingOperator({ db: fake.db, context, userId, centerId, roleId });
    expect(result).toEqual({ target: row, operatorTransition: "EXISTING" });
    expect(fake.prepare).toHaveBeenCalledTimes(1);
    const sql = String(fake.prepare.mock.calls[0]);
    expect(sql.trim()).toMatch(/^SELECT/);
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|REPLACE)\b/i);
    for (const clause of ["w.status='active'", "u.status='active'", "ar.status='active'",
      "c.status='active'", "a.scope_type='CENTER'", "a.scope_id=?", "rr.decision='APPROVE'",
      "f.review_receipt_id", "r.consent_recorded_at IS NOT NULL",
      "r.approved_staff_member_id=w.id", "r.version=f.expected_version+1",
      "a.effective_until", "p.locked_until", "current_grant.role_id=ar.id",
      "ap.permission_key='pinoria.companion.ritual'", "LIMIT 2"]) expect(sql).toContain(clause);
    expect(sql).not.toMatch(/password_hash|password_salt|token_hash|pii_ciphertext/);
    expect(fake.bind).toHaveBeenCalledWith(roleId, centerId, userId);
    expect(fake.all).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["absent or ineligible", [], true],
    ["ambiguous", [row, row], true],
    ["foreign Center", [{ ...row, center_id: userId }], true],
    ["foreign operator", [{ ...row, user_id: centerId }], true],
    ["foreign role", [{ ...row, role_id: centerId }], true],
    ["missing receipt", [{ ...row, finalization_id: "" }], true],
    ["missing assignment", [{ ...row, assignment_id: "" }], true],
    ["read failure", [row], false],
  ] as const)("fails closed for %s without another command", async (_label, rows, success) => {
    const fake = readOnlyDouble([...rows], success);
    await expect(ensureRitualStagingOperator({ db: fake.db, context, userId, centerId, roleId }))
      .rejects.toThrow("STAGING_OPERATOR_CANONICAL_PREREQUISITE_REQUIRED");
    expect(fake.prepare).toHaveBeenCalledTimes(1);
  });

  it("requires staging context and explicit canonical scope before any read", async () => {
    const fake = readOnlyDouble([row]);
    await expect(ensureRitualStagingOperator({ db: fake.db, context: createRequestContext("production"), userId, centerId, roleId }))
      .rejects.toThrow("STAGING_OPERATOR_ENVIRONMENT_REQUIRED");
    await expect(ensureRitualStagingOperator({ db: fake.db, context, userId, centerId: "" as typeof centerId, roleId }))
      .rejects.toThrow("STAGING_OPERATOR_EXPLICIT_SCOPE_REQUIRED");
    expect(fake.prepare).not.toHaveBeenCalled();
  });

  it("actual migrated local D1 denies an absent operator without altering intake or receipts", async () => {
    const count = () => env.DB.prepare("SELECT (SELECT count(*) FROM workforce_staff_registration_requests) AS requests, (SELECT count(*) FROM workforce_staff_registration_review_receipts) AS reviews, (SELECT count(*) FROM workforce_staff_registration_finalizations) AS finalizations, (SELECT count(*) FROM access_role_assignments) AS grants").first();
    const before = await count();
    await expect(ensureRitualStagingOperator({ db: env.DB, context, userId, centerId, roleId }))
      .rejects.toThrow("STAGING_OPERATOR_CANONICAL_PREREQUISITE_REQUIRED");
    expect(await count()).toEqual(before);
  });
});
