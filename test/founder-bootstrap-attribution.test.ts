import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderLocalPasswordBootstrap } from "../src/modules/access-control/application/bootstrap";

const db = env.DB;
const pepper = "founder-attribution-test-pepper-000000000000000000000";

describe("Founder bootstrap attribution", () => {
  it("does not let concurrent callers both claim the same creation", async () => {
    const results = await Promise.all(Array.from({ length: 3 }, () => ensureFounderLocalPasswordBootstrap(
      db,
      createRequestContext("development"),
      "concurrent-founder@pino.invalid",
      "ConcurrentFounder123!",
      pepper,
    )));
    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect(results.filter((result) => result.passwordCredentialCreated).length).toBeLessThanOrEqual(1);
    expect(results.filter((result) => result.created && result.passwordCredentialCreated).length).toBeLessThanOrEqual(1);
  });
});
