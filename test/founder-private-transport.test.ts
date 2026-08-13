import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("founder transport boundary", () => {
  it("does not expose the founder management transport through public fetch", async () => {
    for (const method of ["GET", "POST"]) {
      const response = await SELF.fetch("https://core.test/internal/founder/running-classes", { method });
      expect(response.status).toBe(404);
    }
  });

  it("keeps the public Open Studio endpoint available", async () => {
    expect((await SELF.fetch("https://core.test/v1/open-studio/sessions")).status).toBe(200);
  });
});
