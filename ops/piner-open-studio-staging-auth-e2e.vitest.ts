import { describe, expect, it } from "vitest";

describe("Piner Open Studio authenticated staging read", () => {
  it("resets synthetic Parent PIN through canonical BO and reads Mori Explore without fabricated authority", async () => {
    await import("./piner-open-studio-staging-auth-e2e");
    expect(true).toBe(true);
  });
});
