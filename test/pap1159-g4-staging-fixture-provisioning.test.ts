import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { provisionPap1159G4StagingFixtures } from "../src/app/pap1159-g4-staging-fixture-provisioning";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";

const db = env.DB;
const context = createRequestContext("staging");
const at = new Date().toISOString();
const actorId = createCanonicalId<"access_user">();
const principal: AccessPrincipal = {
  userId: actorId,
  staffMemberId: null,
  email: "pap1159-fixture-creator@pino.invalid",
  externalProvider: "local_password",
  externalSubject: "pap1159-creator",
};
const founderPassword = "G4-test-founder-a-long-isolated-passphrase";
const managerPassword = "G4-test-manager-another-long-passphrase";

async function authorizeActiveFounder() {
  await ensurePermissionRegistry(db, context);
  await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)")
    .bind(actorId, at, at).run();
  let role = await db.prepare("SELECT id FROM access_roles WHERE role_key='founder'")
    .first<{ id: string }>();
  if (!role) {
    const id = createCanonicalId<"access_role">();
    await db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'founder','Founder','system','active',?,?)")
      .bind(id, at, at).run();
    role = { id };
  }
  for (const key of ["team.bo.access", "staff.record.create", "access.user.manage", "access.role.assign"]) {
    const permission = await db.prepare("SELECT id FROM access_permissions WHERE permission_key=?")
      .bind(key).first<{ id: string }>();
    expect(permission).not.toBeNull();
    await db.prepare("INSERT OR IGNORE INTO access_role_permissions(role_id,permission_id,granted_at) VALUES(?,?,?)")
      .bind(role.id, permission!.id, at).run();
  }
  await db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES(?,?,?,'GLOBAL',NULL,?,'active',?)")
    .bind(createCanonicalId<"access_role_assignment">(), actorId, role.id, at, at).run();
  const exists = await db.prepare("SELECT 1 present FROM centers WHERE center_key='can-tho'")
    .first();
  if (!exists) {
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
      .bind(createCanonicalId<"center">(), "can-tho", "PAP1159 test Center", at, at).run();
  }
}

describe("PAP-1159 staging-only Founder/Manager G4 CI identities", () => {
  it("rejects Production before any database side effect", async () => {
    await expect(provisionPap1159G4StagingFixtures(
      { ...env, APP_ENV: "production" },
      context, principal, founderPassword, managerPassword,
    )).rejects.toThrow(/unavailable outside Staging/);
    const n = await db.prepare("SELECT COUNT(*) count FROM access_roles WHERE role_key LIKE 'pap1159-g4-%'")
      .first<{ count: number }>();
    expect(n?.count).toBe(0);
  });

  it("rejects weak, shared or missing Staging passwords before provisioning", async () => {
    const staging = { ...env, APP_ENV: "staging", STAFF_PASSWORD_PEPPER: "pap1159-fixture-long-isolated-test-pepper" } as Env;
    await expect(provisionPap1159G4StagingFixtures(
      staging, context, principal, "short", managerPassword,
    )).rejects.toThrow(/24 and 128/);
    await expect(provisionPap1159G4StagingFixtures(
      staging, context, principal, founderPassword, founderPassword,
    )).rejects.toThrow(/must differ/);
  });

  it("atomically issues only two different read-only roles with explicit expiry and no privileged Founder assignment", async () => {
    await authorizeActiveFounder();
    const staging = { ...env, APP_ENV: "staging", STAFF_PASSWORD_PEPPER: "pap1159-fixture-long-isolated-test-pepper" } as Env;
    const result = await provisionPap1159G4StagingFixtures(
      staging, context, principal, founderPassword, managerPassword,
    );
    expect(result.status).toBe("CREATED");
    expect(result.actors).toHaveLength(2);
    expect(result.actors[0]?.userId).not.toBe(result.actors[1]?.userId);
    expect(result.actors.map(a => a.role)).toEqual(["founder", "manager"]);
    expect(result.actors.map(a => a.scopeType)).toEqual(["GLOBAL", "CENTER"]);
    const expiry = Date.parse(result.actors[0]!.expiresAt) - Date.now();
    expect(expiry).toBeGreaterThan(6 * 24 * 60 * 60 * 1000);
    expect(expiry).toBeLessThan(8 * 24 * 60 * 60 * 1000);

    const grants = await db.prepare("SELECT r.role_key, a.scope_type, p.permission_key FROM access_role_assignments a JOIN access_roles r ON r.id=a.role_id JOIN access_role_permissions rp ON rp.role_id=r.id JOIN access_permissions p ON p.id=rp.permission_id WHERE r.role_key LIKE 'pap1159-g4-%' ORDER BY r.role_key, p.permission_key")
      .all<{ role_key: string; scope_type: string; permission_key: string }>();
    expect(grants.results).toHaveLength(6);
    const founder = grants.results.filter(x => x.role_key === "pap1159-g4-global-readonly");
    const manager = grants.results.filter(x => x.role_key === "pap1159-g4-manager-readonly");
    expect(founder.map(x => x.permission_key)).toEqual([
      "bo.operations.view", "membership.subscription.view", "staff.record.view",
      "student.profile.view", "team.bo.access",
    ]);
    expect(founder.every(x => x.scope_type === "GLOBAL")).toBe(true);
    expect(manager).toEqual([{
      role_key: "pap1159-g4-manager-readonly", scope_type: "CENTER", permission_key: "team.bo.access",
    }]);
    for (const actor of result.actors) {
      const record = await db.prepare("SELECT login_identifier,password_hash FROM access_staff_password_credentials WHERE user_id=?")
        .bind(actor.userId).first<{ login_identifier: string; password_hash: string }>();
      expect(record?.login_identifier).toBe(actor.email);
      expect(record?.password_hash).not.toBe(founderPassword);
      expect(record?.password_hash).not.toBe(managerPassword);
    }
    await expect(provisionPap1159G4StagingFixtures(
      staging, context, principal, founderPassword, managerPassword,
    )).rejects.toThrow(/role exists/);
  });
});
