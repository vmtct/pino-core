import { createExecutionContext, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { PublicWebCmsControlPlane } from "../src/index";

describe("PublicWebCmsControlPlane service-binding boundary", () => {
  it("serves canonical public CMS bundle GETs through the dedicated entrypoint", async () => {
    const plane = new PublicWebCmsControlPlane(createExecutionContext(), env);
    const response = await plane.fetch(new Request("https://pino-core.internal/v1/web-cms/bundles/PINOHOUSE?locale=en"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: { site: "PINOHOUSE", locale: "en", pages: [] },
    });
  });

  it("does not expose unrelated Core routes", async () => {
    const plane = new PublicWebCmsControlPlane(createExecutionContext(), env);
    const responses = await Promise.all([
      plane.fetch(new Request("https://pino-core.internal/health/ready")),
      plane.fetch(new Request("https://pino-core.internal/v1/open-studio/listings")),
      plane.fetch(new Request("https://pino-core.internal/v1/team/access")),
      plane.fetch(new Request("https://pino-core.internal/v1/web-cms/bundles/UNKNOWN?locale=en")),
    ]);
    expect(responses.map((response) => response.status)).toEqual([404, 404, 404, 404]);
  });

  it("admits only GET on the canonical bundle path", async () => {
    const plane = new PublicWebCmsControlPlane(createExecutionContext(), env);
    const [post, nested] = await Promise.all([
      plane.fetch(new Request("https://pino-core.internal/v1/web-cms/bundles/PINOHOUSE?locale=en", { method: "POST" })),
      plane.fetch(new Request("https://pino-core.internal/v1/web-cms/bundles/PINOHOUSE/history?locale=en")),
    ]);
    expect([post.status, nested.status]).toEqual([404, 404]);
  });
});
