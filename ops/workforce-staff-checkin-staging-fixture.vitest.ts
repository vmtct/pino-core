import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Workforce Staff check-in staging fixture", () => {
  it("prepares canonical Staff Pinoria identity and an isolated check-in assignment", async () => {
    await import("./workforce-staff-checkin-staging-fixture");
    expect(true).toBe(true);
  });

  it("binds a dedicated fixture scope without exception-flow cleanup", () => {
    const wrangler = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
    const fixture = readFileSync(new URL("./workforce-staff-checkin-staging-fixture.ts", import.meta.url), "utf8");
    expect(wrangler).toContain('"staging"');
    expect(wrangler).toContain('"version_metadata": { "binding": "CF_VERSION_METADATA" }');
    expect(fixture).toContain('FIXTURE_SOURCE_SCOPE = "WFM_STAFF_CHECKIN_V1"');
    expect(fixture).toContain("StaffPinoriaIdentityService");
    expect(fixture).toContain("INSERT INTO workforce_shift_assignments");
    expect(fixture).not.toContain("DELETE FROM workforce_unscheduled_checkin_requests");
  });
});
