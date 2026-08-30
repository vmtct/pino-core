import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ParentPinService } from "../src/modules/identity/application/parent-pin-service";
import { resetStagingParentPinFixture } from "../src/transport/integrations/staging-parent-pin-fixture-transport";

const parentUserId = "019d2000-0002-7000-8000-000000000001";
const pepper = "staging-parent-pin-fixture-test-pepper-0001";
const stagingEnv = { DB: env.DB, APP_ENV: "staging", PARENT_PIN_PEPPER: pepper } as Env;

describe("staging Parent PIN fixture", () => {
  beforeEach(async () => {
    await env.DB.prepare(`INSERT OR IGNORE INTO parent_users(id,display_name,status,created_at,updated_at,version)
      VALUES(?, 'Mori Parent · Cross-App','ACTIVE','2026-08-29T12:00:00.000Z','2026-08-29T12:00:00.000Z',1)`).bind(parentUserId).run();
    await env.DB.prepare(`INSERT OR IGNORE INTO parent_contact_identifiers(id,parent_user_id,identifier_type,normalized_value,is_primary,verified_at,created_at,retired_at)
      VALUES('019d2000-0014-7000-8000-000000000001',?,'PHONE','+84900000123',1,NULL,'2026-08-29T12:00:00.000Z',NULL)`).bind(parentUserId).run();
  });
  it("resets through canonical Access and produces a usable temporary PIN", async () => {
    const first = await resetStagingParentPinFixture(stagingEnv, { parentUserId });
    expect(first.phone).toBe("0900000123");
    expect(first.temporaryPin).toMatch(/^\d{6}$/);
    expect(first.credentialVersion).toBeGreaterThan(0);

    const login = await new ParentPinService(env.DB, pepper).login(
      createRequestContext("staging"),
      { identifierType: "PHONE", identifierValue: first.phone, pin: first.temporaryPin },
    );
    expect(login.authState).toBe("PIN_CHANGE_REQUIRED");

    const second = await resetStagingParentPinFixture(stagingEnv, { parentUserId });
    expect(second.credentialVersion).toBe(first.credentialVersion + 1);
  });

  it("ignores unrelated global registry drift while preserving canonical fixture permissions", async () => {
    await env.DB.prepare(`INSERT OR IGNORE INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at)
      VALUES('019d2000-0030-7000-8000-000000000001','unrelated.staging.drift','test','Unrelated drift','Synthetic unrelated drift','read','BO','["GLOBAL"]',NULL,'2026-08-29T12:00:00.000Z','2026-08-29T12:00:00.000Z')`).run();
    await expect(resetStagingParentPinFixture(stagingEnv, { parentUserId })).resolves.toMatchObject({ phone: "0900000123" });
  });

  it("fails closed when a required fixture permission drifts", async () => {
    await env.DB.prepare(`INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at)
      VALUES('019d2000-0031-7000-8000-000000000001','team.bo.access','team','Drifted label','Enter the PINO Team Back Office surface. Feature actions still require their own permission.','read','BO','["GLOBAL","CENTER","PATH","RUNNING_CLASS"]',NULL,'2026-08-29T12:00:00.000Z','2026-08-29T12:00:00.000Z')
      ON CONFLICT(permission_key) DO UPDATE SET display_label='Drifted label'`).run();
    await expect(resetStagingParentPinFixture(stagingEnv, { parentUserId }))
      .rejects.toThrow("STAGING_PARENT_PIN_FIXTURE_PERMISSIONS");
  });

  it("fails closed outside staging", async () => {
    await expect(resetStagingParentPinFixture(
      { ...stagingEnv, APP_ENV: "production" } as Env,
      { parentUserId },
    )).rejects.toMatchObject({ httpStatus: 404 });
  });
});
