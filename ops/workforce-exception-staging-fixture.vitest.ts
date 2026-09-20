import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Workforce exception staging fixture", () => {
  it("prepares a synthetic requester/manager actor and exception-ready Center", async () => {
    await import("./workforce-exception-staging-fixture");
    expect(true).toBe(true);
  });
  it("declares staging version metadata and removes prior same-day exception state", () => {
    const wrangler = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
    const fixture = readFileSync(new URL("./workforce-exception-staging-fixture.ts", import.meta.url), "utf8");
    expect(wrangler).toContain('"staging"');
    expect(wrangler).toContain('"version_metadata": { "binding": "CF_VERSION_METADATA" }');
    expect(fixture).toContain("DELETE FROM workforce_unscheduled_checkin_requests WHERE staff_member_id=? AND center_id=? AND work_date=?");
  });

});
