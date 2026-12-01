import { describe, expect, it, vi } from "vitest";
import { createPinerOwnProfileReader } from "../src/modules/identity/application/piner-own-profile-reader";
import type { ParentAuthService } from "../src/modules/identity/application/parent-auth-service";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";

const id = (n: number) => "018f0000-0000-7000-8000-" + String(n).padStart(12, "0");
const principal = { principalType: "PARENT_USER" as const, parentUserId: parseCanonicalId<"parent_user">(id(1)), sessionId: parseCanonicalId<"parent_auth_session">(id(2)) };
const summary = { parentUserId: principal.parentUserId, sessionId: principal.sessionId, issuedAt: "2026-12-01T00:00:00Z", expiresAt: "2026-12-01T00:02:00Z", selectedStudentId: parseCanonicalId<"student_profile">(id(9)) };
const row: { parentUserId: string; personId: string | null; personVersion: number | null; parentStatus: string; displayName: string | null } =
  { parentUserId: id(1), personId: id(3), personVersion: 2, parentStatus: "ACTIVE", displayName: "Synthetic Parent" };
const at = "2026-12-01T00:01:00Z";
function harness(before = [row], after = before, bearer = "a".repeat(43), clock = () => new Date(at)) {
  const validateParentSession = vi.fn().mockResolvedValue(principal);
  const getParentSessionSummary = vi.fn().mockResolvedValue(summary);
  const all = vi.fn().mockResolvedValueOnce({ results: before }).mockResolvedValueOnce({ results: after });
  const bind = vi.fn(() => ({ all })), prepare = vi.fn(() => ({ bind }));
  const auth = { validateParentSession, getParentSessionSummary } as unknown as Pick<ParentAuthService, "validateParentSession" | "getParentSessionSummary">;
  const load = createPinerOwnProfileReader({ prepare } as unknown as D1Database, auth, bearer, clock);
  return { load, bind, prepare, validateParentSession, getParentSessionSummary };
}
describe("PAP-2459 Piner own profile reader (unmounted)", () => {
  it("projects only own canonical name and unavailable code, not selected student or any identity/session IDs", async () => {
    const h = harness();
    expect(await h.load()).toEqual({ displayName: row.displayName, code: null });
    expect(h.bind.mock.calls).toEqual([[id(1)], [id(1)]]);
    expect(h.validateParentSession).toHaveBeenCalledTimes(2);
    const switched = harness();
    switched.getParentSessionSummary.mockResolvedValue({ ...summary, selectedStudentId: parseCanonicalId<"student_profile">(id(10)) });
    expect(await switched.load()).toEqual({ displayName: row.displayName, code: null });
  });
  it("preserves genuine missing demographic without inventing a name", async () => {
    expect(await harness([{ ...row, displayName: null }]).load()).toEqual({ displayName: null, code: null });
  });
  it("denies absent, ambiguous, foreign, inactive or invalid linked identity", async () => {
    for (const rows of [[], [row, row], [{ ...row, parentUserId: id(7) }], [{ ...row, parentStatus: "INACTIVE" }], [{ ...row, personId: null }], [{ ...row, personId: "bad" }], [{ ...row, personVersion: 0 }], [{ ...row, displayName: " " }]]) {
      expect(await harness(rows).load()).toBeNull();
    }
  });
  it("fails closed on changed linkage, version or name", async () => {
    for (const after of [[], [{ ...row, personId: id(8) }], [{ ...row, personVersion: 3 }], [{ ...row, displayName: "Changed" }]]) {
      expect(await harness([row], after).load()).toBeNull();
    }
  });
  it("denies malformed bearer and stale or mismatched session summary before any data lookup", async () => {
    const bad = harness([row], [row], "bad");
    expect(await bad.load()).toBeNull();
    expect(bad.validateParentSession).not.toHaveBeenCalled();
    for (const s of [{ ...summary, sessionId: id(8) }, { ...summary, parentUserId: id(8) }, { ...summary, expiresAt: at }, { ...summary, issuedAt: "invalid" }]) {
      const h = harness();
      h.getParentSessionSummary.mockResolvedValue(s);
      expect(await h.load()).toBeNull();
      expect(h.prepare).not.toHaveBeenCalled();
    }
  });
  it("rejects revocation during read and changed principal", async () => {
    const revoked = harness();
    revoked.validateParentSession.mockResolvedValueOnce(principal).mockRejectedValueOnce(new Error("revoked"));
    await expect(revoked.load()).rejects.toThrow("revoked");
    const changed = harness();
    changed.validateParentSession.mockResolvedValueOnce(principal).mockResolvedValueOnce({ ...principal, parentUserId: id(7) });
    expect(await changed.load()).toBeNull();
  });
  it("denies expiration before fresh read", async () => {
    let calls = 0;
    const h = harness([row], [row], "a".repeat(43), () => new Date(calls++ === 0 ? at : summary.expiresAt));
    expect(await h.load()).toBeNull();
    expect(h.prepare).toHaveBeenCalledTimes(1);
  });
});
