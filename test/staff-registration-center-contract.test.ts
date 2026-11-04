import { describe, expect, it } from "vitest";
import { DomainError } from "../src/platform/errors/domain-error";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import {
  assertStaffOnlyPublicSubmission,
  digestCenterRegistrationToken,
  deriveCenterRegistrationToken,
  importCenterRegistrationSigningKey,
  parseCenterRegistrationToken,
  parseStaffOnlyApprovalPayload,
  requireActiveRegistrationCenter,
  requireAuthorizedStaffReviewCenter,
  resolveActiveRegistrationCenterFromToken,
} from "../src/app/staff-registration-center-contract";

describe("PAP-1406 Center registration contract, fail closed", () => {
  it("derives exactly one stable opaque link per Center without storing/revealing bearer plaintext", async () => {
    const secret = btoa(String.fromCharCode(...new Uint8Array(32).fill(17)))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    const key = await importCenterRegistrationSigningKey(secret);
    const a = createCanonicalId<"center">();
    const b = createCanonicalId<"center">();
    const first = await deriveCenterRegistrationToken(a, key);
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first).toBe(await deriveCenterRegistrationToken(a, key));
    expect(first).not.toBe(await deriveCenterRegistrationToken(b, key));
    expect(first).not.toContain(a);
    expect(parseCenterRegistrationToken(first)).toBe(first);
    const digest = await digestCenterRegistrationToken(first);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(digest).toBe(await digestCenterRegistrationToken(first));
    expect(digest).not.toContain(first);
  });

  it("rejects invalid/weak signing-key encoding and malformed Center input", async () => {
    for (const secret of ["", "weak", "abc", "a".repeat(44), "a".repeat(41) + "=="]) {
      await expect(importCenterRegistrationSigningKey(secret)).rejects.toThrow(DomainError);
    }
    const valid = btoa(String.fromCharCode(...new Uint8Array(32).fill(23)))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    const key = await importCenterRegistrationSigningKey(valid);
    await expect(deriveCenterRegistrationToken("invalid" as never, key)).rejects.toThrow(DomainError);
  });

  it.each(["", "Center-A", "a".repeat(42), "a".repeat(44), "a".repeat(41) + "==", "a".repeat(42) + "+", null, {}, []])(
    "rejects malformed/guessable public links",
    value => expect(() => parseCenterRegistrationToken(value)).toThrow(DomainError),
  );

  it("rejects applicant-selected Center, login password and Access fields", () => {
    const valid = { displayLabel: "Synthetic applicant", email: "demo@example.invalid" };
    expect(() => assertStaffOnlyPublicSubmission(valid)).not.toThrow();
    for (const field of ["centerId", "centerKey", "staffMemberId", "accessUserId", "password", "pin", "assignments", "roles", "access"]) {
      expect(() => assertStaffOnlyPublicSubmission({ ...valid, [field]: "injected" }), field).toThrow(DomainError);
    }
    expect(() => assertStaffOnlyPublicSubmission(null)).toThrow(DomainError);
    expect(() => assertStaffOnlyPublicSubmission([])).toThrow(DomainError);
  });

  it("only accepts Staff-only approval with an optional canonical existing Staff reference", () => {
    expect(parseStaffOnlyApprovalPayload({})).toEqual({});
    const staffId = createCanonicalId<"staff_member">();
    expect(parseStaffOnlyApprovalPayload({ existingStaffMemberId: staffId })).toEqual({ existingStaffMemberId: staffId });
    for (const injected of [
      { assignments: [] }, { roleIds: [] }, { pin: "1234" },
      { accessState: "PROVISIONED_PASSWORD_READY" }, { password: "x" },
      { existingStaffMemberId: staffId, access: {} },
      { existingStaffMemberId: "not-a-canonical-id" },
    ]) expect(() => parseStaffOnlyApprovalPayload(injected)).toThrow(DomainError);
  });

  it("requires exact Server-authorized Center, including cross-Center negative", () => {
    const first = createCanonicalId<"center">();
    const second = createCanonicalId<"center">();
    expect(requireAuthorizedStaffReviewCenter(first, [first])).toEqual(first);
    expect(() => requireAuthorizedStaffReviewCenter(second, [first])).toThrow(DomainError);
    expect(() => requireAuthorizedStaffReviewCenter(null, [first])).toThrow(DomainError);
    expect(() => requireAuthorizedStaffReviewCenter("invalid-uuid", [first])).toThrow(DomainError);
    expect(() => requireAuthorizedStaffReviewCenter(first, [])).toThrow(DomainError);
  });

  it("binds each public token to its exact active Core Center link digest", async () => {
    const secret = btoa(String.fromCharCode(...new Uint8Array(32).fill(29)))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    const key = await importCenterRegistrationSigningKey(secret);
    const centerId = createCanonicalId<"center">();
    const otherCenter = createCanonicalId<"center">();
    const bearer = await deriveCenterRegistrationToken(centerId, key);
    const otherBearer = await deriveCenterRegistrationToken(otherCenter, key);
    const link = { centerId, tokenSha256: await digestCenterRegistrationToken(bearer), enabled: true };
    await expect(resolveActiveRegistrationCenterFromToken(bearer, link)).resolves.toBe(centerId);
    await expect(resolveActiveRegistrationCenterFromToken(otherBearer, link)).rejects.toThrow(DomainError);
    await expect(resolveActiveRegistrationCenterFromToken(bearer, { ...link, enabled: false })).rejects.toThrow(DomainError);
    await expect(resolveActiveRegistrationCenterFromToken(bearer, null)).rejects.toThrow(DomainError);
    await expect(resolveActiveRegistrationCenterFromToken(bearer, { ...link, centerId: "invalid" as never })).rejects.toThrow(DomainError);
    await expect(resolveActiveRegistrationCenterFromToken(bearer, { ...link, tokenSha256: "a".repeat(64) })).rejects.toThrow(DomainError);
  });

  it("rejects closed/unresolved Center links while leaving historical application policy outside this gate", () => {
    const centerId = createCanonicalId<"center">();
    expect(requireActiveRegistrationCenter({ centerId, tokenSha256: "a".repeat(64), enabled: true })).toBe(centerId);
    expect(() => requireActiveRegistrationCenter({ centerId, tokenSha256: "a".repeat(64), enabled: false })).toThrow(DomainError);
    expect(() => requireActiveRegistrationCenter(null)).toThrow(DomainError);
  });
});
