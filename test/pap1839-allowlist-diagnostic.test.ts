import { describe, expect, it, vi } from "vitest";
import { inspectPAP1839Allowlist } from "../src/transport/operations/pap1839-allowlist-diagnostic";

const PHONE = "+84912345678";
const evidence = (matchingCount: number) => ({
  challenge_count: 2,
  contact_count: 1,
  matching_count: matchingCount,
  eligible_count: 2,
});

function fixture(row: unknown, appEnv = "staging", phone: string | null = PHONE) {
  const first = vi.fn().mockResolvedValue(row);
  const bind = vi.fn().mockReturnValue({ first });
  const prepare = vi.fn().mockReturnValue({ bind });
  const db = { prepare } as unknown as D1Database;
  return { env: { APP_ENV: appEnv, DB: db, PINER_ZBS_AUTH_TEST_PHONE: phone === null ? undefined : phone }, first, bind, prepare };
}

describe("PAP-1839 / PNR-IDENTITY private allowlist read-only diagnostic", () => {
  it.each([[2, "MATCH"], [0, "MISMATCH"]])(
    "returns status for %s matches without returning PII or writing",
    async (count, expected) => {
      const f = fixture(evidence(count));
      const result = await inspectPAP1839Allowlist(f.env);
      expect(result).toEqual({ status: expected });
      expect(JSON.stringify(result)).not.toContain(PHONE);
      expect(f.prepare).toHaveBeenCalledOnce();
      expect(f.bind).toHaveBeenCalledWith(PHONE, "2026-11-11T23:40:00.000Z", "2026-11-12T00:00:00.000Z");
      expect(f.first).toHaveBeenCalledOnce();
    },
  );

  it("fails closed for missing, ambiguous, or ineligible evidence", async () => {
    for (const row of [
      null,
      { ...evidence(0), challenge_count: 1 },
      { ...evidence(0), contact_count: 2 },
      { ...evidence(0), eligible_count: 1 },
      evidence(1),
    ]) {
      expect(await inspectPAP1839Allowlist(fixture(row).env)).toEqual({ status: "NO_EVIDENCE" });
    }
  });

  it("does not touch D1 in production or for invalid allowlist", async () => {
    for (const [appEnv, phone, status] of [
      ["production", PHONE, "NOT_AVAILABLE"],
      ["development", PHONE, "NOT_AVAILABLE"],
      ["staging", null, "INVALID_ALLOWLIST"],
      ["staging", "not-a-phone", "INVALID_ALLOWLIST"],
    ] as const) {
      const f = fixture(evidence(2), appEnv, phone);
      expect(await inspectPAP1839Allowlist(f.env)).toEqual({ status });
      expect(f.prepare).not.toHaveBeenCalled();
    }
  });
});
