// PAP-1406 / PAP-220: read-only D1 digest lookup; no Access or legacy intake.
import { describe, expect, it } from "vitest";
import { DomainError } from "../src/platform/errors/domain-error";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import {
  deriveCenterRegistrationToken,
  digestCenterRegistrationToken,
  importCenterRegistrationSigningKey,
} from "../src/app/staff-registration-center-contract";
import { StaffCenterRegistrationLinkResolver } from "../src/app/staff-registration-center-link-resolver";

interface StubRow { center_id: string; token_sha256: string; enabled: number }
function fixture(rows: Map<string, StubRow>) {
  const observations: { sql: string; bound: unknown[] }[] = [];
  const db = {
    prepare(sql: string) {
      return {
        bind(...params: unknown[]) {
          observations.push({ sql, bound: params });
          return { first: () => Promise.resolve(rows.get(String(params[0])) ?? null) };
        },
      };
    },
  } as unknown as D1Database;
  return { resolver: new StaffCenterRegistrationLinkResolver(db), observations };
}
async function minted(centerId: ReturnType<typeof createCanonicalId<"center">>) {
  const secret = btoa(String.fromCharCode(...new Uint8Array(32).fill(37)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  const key = await importCenterRegistrationSigningKey(secret);
  const token = await deriveCenterRegistrationToken(centerId, key);
  return { token, digest: await digestCenterRegistrationToken(token) };
}

describe("PAP-1406 Staff Center link D1 read resolver", () => {
  it("resolves only the active persisted Center by digest, never binding raw bearer", async () => {
    const centerId = createCanonicalId<"center">();
    const { token, digest } = await minted(centerId);
    const { resolver, observations } = fixture(new Map([[digest, {
      center_id: centerId, token_sha256: digest, enabled: 1,
    }]]));
    await expect(resolver.resolveActiveCenter(token)).resolves.toBe(centerId);
    expect(observations).toHaveLength(1);
    expect(observations[0]!.bound).toEqual([digest]);
    expect(observations[0]!.sql).toContain("WHERE token_sha256=?");
    expect(JSON.stringify(observations)).not.toContain(token);
  });

  it("rejects a token with no persisted Center link", async () => {
    const { token } = await minted(createCanonicalId<"center">());
    const { resolver } = fixture(new Map());
    await expect(resolver.resolveActiveCenter(token)).rejects.toThrow(DomainError);
  });

  it("denies disabled, forged cross-Center, corrupt Center and hash mismatch", async () => {
    const centerA = createCanonicalId<"center">();
    const centerB = createCanonicalId<"center">();
    const { token, digest } = await minted(centerA);
    for (const row of [
      { center_id: centerA, token_sha256: digest, enabled: 0 },
      { center_id: centerB, token_sha256: "f".repeat(64), enabled: 1 },
      { center_id: "malformed-center", token_sha256: digest, enabled: 1 },
      { center_id: centerA, token_sha256: "f".repeat(64), enabled: 1 },
      { center_id: centerA, token_sha256: digest, enabled: 2 },
    ]) {
      const { resolver } = fixture(new Map([[digest, row]]));
      await expect(resolver.resolveActiveCenter(token)).rejects.toThrow(DomainError);
    }
  });

  it("rejects malformed tokens before any D1 access", async () => {
    const { resolver, observations } = fixture(new Map());
    for (const value of ["not-a-token", "", null, { centerId: "forged" }]) {
      await expect(resolver.resolveActiveCenter(value)).rejects.toThrow(DomainError);
    }
    expect(observations).toHaveLength(0);
  });
});
