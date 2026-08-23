import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("health endpoints", () => {
  it("reports liveness and includes a UUIDv7 request ID", async () => {
    const response = await SELF.fetch("https://core.test/health/live");
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "ok" });
    expect(response.headers.get("x-request-id")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("reports readiness after migrations", async () => {
    const response = await SELF.fetch("https://core.test/health/ready");
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "ready" });
  });

  it("returns the structured error contract", async () => {
    const response = await SELF.fetch("https://core.test/missing");
    const body = await response.json<{ error: { code: string; requestId: string } }>();
    expect(response.status).toBe(404);
    expect(body.error.code).toBe("PLATFORM_NOT_FOUND");
    expect(body.error.requestId).toBe(response.headers.get("x-request-id"));
  });

  it.each([
    ["POST", "/v1/parent-auth/session"],
    ["GET", "/v1/open-studio/sessions"],
    ["POST", "/v1/bookings"],
    ["POST", "/v1/booking-decisions/evaluate"],
  ])("returns an explicit A0 boundary for %s %s", async (method, path) => {
    const response = await SELF.fetch(`https://core.test${path}`, { method });
    const body = await response.json<{ error: { code: string } }>();
    expect(response.status).toBe(503);
    expect(body.error.code).toBe("LEARNER_DELIVERY_REBASE_IN_PROGRESS");
  });
});
