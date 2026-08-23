import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { executeFounderRequest } from "../src/transport/founder/founder-transport";

describe("founder transport boundary", () => {
  it("does not expose the founder management transport through public fetch", async () => {
    for (const method of ["GET", "POST"]) {
      const response = await SELF.fetch("https://core.test/internal/founder/running-classes", { method });
      expect(response.status).toBe(404);
    }
  });

  it("makes the retired public Open Studio endpoint explicitly unavailable", async () => {
    const response=await SELF.fetch("https://core.test/v1/open-studio/sessions");
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "LEARNER_DELIVERY_REBASE_IN_PROGRESS" },
    });
  });

  it("makes the retired private Founder learner surface explicitly unavailable", async () => {
    const response = await executeFounderRequest(env, { method: "GET", path: "sessions" }, {
      actorType: "founder",
      subject: "a0-test-founder",
    });
    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      error: { code: "LEARNER_DELIVERY_REBASE_IN_PROGRESS" },
    });
  });
});
