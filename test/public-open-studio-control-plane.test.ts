import { createExecutionContext, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { PublicOpenStudioControlPlane } from "../src/index";

describe("PublicOpenStudioControlPlane service-binding boundary", () => {
  it("serves the canonical public listing route through the private entrypoint", async () => {
    const plane = new PublicOpenStudioControlPlane(createExecutionContext(), env);
    const response = await plane.fetch(new Request("https://pino-core.internal/v1/open-studio/listings"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ data: [] });
  });

  it("does not expose unrelated Core routes through the public service binding", async () => {
    const plane = new PublicOpenStudioControlPlane(createExecutionContext(), env);
    const [health, team, legacy] = await Promise.all([
      plane.fetch(new Request("https://pino-core.internal/health/ready")),
      plane.fetch(new Request("https://pino-core.internal/v1/team/access")),
      plane.fetch(new Request("https://pino-core.internal/v1/open-studio/sessions")),
    ]);
    expect([health.status, team.status, legacy.status]).toEqual([404, 404, 404]);
  });

  it("admits only POST on canonical public acquisitions", async () => {
    const plane = new PublicOpenStudioControlPlane(createExecutionContext(), env);
    const wrongMethod = await plane.fetch(new Request("https://pino-core.internal/v1/open-studio/public-acquisitions"));
    expect(wrongMethod.status).toBe(404);
  });
});
