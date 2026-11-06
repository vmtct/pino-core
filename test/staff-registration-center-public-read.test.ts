// PAP-1406 / PAP-220 — Center token preflight is read-only and never Global.
import { describe, expect, it } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import {
  deriveCenterRegistrationToken,
  digestCenterRegistrationToken,
  importCenterRegistrationSigningKey,
} from "../src/app/staff-registration-center-contract";
import { readStaffCenterRegistrationPublicLink } from "../src/app/staff-registration-center-public-read";

interface PersistedLink { center_id: string; token_sha256: string; enabled: number }
function fakeD1(rows: Map<string, PersistedLink>) {
  const calls: Array<{ sql: string; bound: unknown[] }> = [];
  const db = {
    prepare(sql: string) {
      return {
        bind(...bound: unknown[]) {
          calls.push({ sql, bound });
          return { first: () => Promise.resolve(rows.get(String(bound[0])) ?? null) };
        },
      };
    },
  } as unknown as D1Database;
  return { db, calls };
}

async function tokenForCenter(centerId: ReturnType<typeof createCanonicalId<"center">>) {
  const keyString = btoa(String.fromCharCode(...new Uint8Array(32).fill(41)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  const key = await importCenterRegistrationSigningKey(keyString);
  return deriveCenterRegistrationToken(centerId, key);
}

describe("PAP-1406 Center-only public link preflight", () => {
  it("returns only authenticated Center and read-only acceptance marker", async () => {
    const centerId = createCanonicalId<"center">();
    const token = await tokenForCenter(centerId);
    const hash = await digestCenterRegistrationToken(token);
    const { db, calls } = fakeD1(new Map([[hash, { center_id: centerId, token_sha256: hash, enabled: 1 }]]));
    const result = await readStaffCenterRegistrationPublicLink(db, token);
    expect(result).toEqual({ centerId, acceptingApplications: true });
    expect(Object.keys(result).sort()).toEqual(["acceptingApplications", "centerId"]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.sql).toMatch(/SELECT center_id, token_sha256, enabled/);
    expect(calls[0]!.sql).not.toMatch(/INSERT|UPDATE|DELETE|access_users|staff_registration_requests/i);
    expect(calls[0]!.bound).toEqual([hash]);
    expect(JSON.stringify(calls)).not.toContain(token);
  });

  it("fails closed for unknown and disabled Center tokens", async () => {
    const centerId = createCanonicalId<"center">();
    const token = await tokenForCenter(centerId);
    const hash = await digestCenterRegistrationToken(token);
    await expect(readStaffCenterRegistrationPublicLink(fakeD1(new Map()).db, token)).rejects.toThrow();
    await expect(readStaffCenterRegistrationPublicLink(
      fakeD1(new Map([[hash, { center_id: centerId, token_sha256: hash, enabled: 0 }]])).db, token,
    )).rejects.toThrow();
  });

  it("rejects malformed bearer before D1 and never accepts supplied Center object", async () => {
    const { db, calls } = fakeD1(new Map());
    for (const forged of [null, "", "short", { centerId: createCanonicalId<"center">() }]) {
      await expect(readStaffCenterRegistrationPublicLink(db, forged)).rejects.toThrow();
    }
    expect(calls).toHaveLength(0);
  });
});
