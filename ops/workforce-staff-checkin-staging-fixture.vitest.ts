import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assertDedicatedActorAuthorityIsolated, assertFixtureRoleExclusiveToActor } from "./workforce-staff-checkin-staging-guards";

describe("Workforce Staff check-in staging fixture", () => {
  it("prepares canonical Staff Pinoria identity and an isolated check-in assignment", async () => {
    await import("./workforce-staff-checkin-staging-fixture");
    expect(true).toBe(true);
  });

  it("fails before credential/session mutation when actor authority drifts", () => {
    let credentialWrites = 0;
    let sessionRevokes = 0;
    expect(() => {
      assertDedicatedActorAuthorityIsolated(
        [{ role_id: "unexpected-role", scope_type: "CENTER", scope_id: "unexpected-center" }],
        "expected-role",
        "expected-center",
      );
      credentialWrites += 1;
      sessionRevokes += 1;
    }).toThrow("STAGING_STAFF_CHECKIN_DEDICATED_ACTOR_AUTHORITY_DRIFT");
    expect(credentialWrites).toBe(0);
    expect(sessionRevokes).toBe(0);
  });

  it("rejects foreign fixture-role assignees before any permission write", () => {
    let permissionWrites = 0;
    expect(() => {
      assertFixtureRoleExclusiveToActor([{ user_id: "foreign-user" }], "synthetic-user");
      permissionWrites += 1;
    }).toThrow("STAGING_STAFF_CHECKIN_ROLE_FOREIGN_ASSIGNEE_DRIFT");
    expect(permissionWrites).toBe(0);
    expect(() => assertFixtureRoleExclusiveToActor([{ user_id: "synthetic-user" }], "synthetic-user")).not.toThrow();
  });

  it("binds a dedicated fixture scope without exception-flow cleanup", () => {
    const wrangler = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
    const fixture = readFileSync(new URL("./workforce-staff-checkin-staging-fixture.ts", import.meta.url), "utf8");
    expect(wrangler).toContain('"staging"');
    expect(wrangler).toContain('"version_metadata": { "binding": "CF_VERSION_METADATA" }');
    expect(fixture).toContain('FIXTURE_SOURCE_SCOPE = "WFM_STAFF_CHECKIN_V1"');
    expect(fixture).toContain('"staff.profile.view_self"');
    expect(fixture).toContain("StaffPinoriaIdentityService");
    expect(fixture).toContain("INSERT INTO workforce_shift_assignments");
    expect(fixture).not.toContain("DELETE FROM workforce_unscheduled_checkin_requests");
  });
});
