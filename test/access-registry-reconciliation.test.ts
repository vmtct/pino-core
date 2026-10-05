import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderLocalPasswordBootstrap } from "../src/modules/access-control/application/bootstrap";
import { permissionRegistryRevision, serializePermissionRegistry } from "../src/modules/access-control/application/permission-registry-revision";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

const db = env.DB;
const retainedProductionKeys = [
  "staff.profile.view_self",
  "staff.profile.update_self",
  "staff.schedule.view_self",
  "workforce.availability.submit",
  "staff.timekeeping.view_self",
  "staff.timekeeping.record_self",
] as const;
let founder: AccessPrincipal;
let revision: string;

beforeAll(async () => {
  const bootstrap = await ensureFounderLocalPasswordBootstrap(
    db,
    createRequestContext("development"),
    "registry-v2-founder@pino.invalid",
    "registry-v2-founder-password",
    "registry-v2-test-pepper-at-least-thirty-two-characters",
  );
  founder = {
    userId: bootstrap.founderUserId,
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: `local-password:${bootstrap.founderUserId}`,
    email: bootstrap.normalizedEmail,
  };
  await reduceToObservedProductionRegistry();
  revision = await permissionRegistryRevision();
});

describe("Access Registry Control Plane v2", () => {
  it("keeps the code registry revision deterministic", async () => {
    const reversed = [...PERMISSION_REGISTRY].reverse();
    expect(serializePermissionRegistry(reversed)).toBe(serializePermissionRegistry(PERMISSION_REGISTRY));
    expect(await permissionRegistryRevision(reversed)).toBe(revision);
    const changed = PERMISSION_REGISTRY.map((definition) => definition.key === "bo.operations.view"
      ? { ...definition, description: `${definition.description} changed` }
      : definition);
    expect(await permissionRegistryRevision(changed)).not.toBe(revision);
  });

  it("never reconciles or mutates access_permissions from request traffic", async () => {
    const before = await registrySnapshot();
    expect(before.permissionKeys).toEqual([...retainedProductionKeys].sort());

    const bo = await executeBoAccessAsPrincipal(env, { method: "GET", path: "context" }, founder);
    expect(bo.status).toBe(200);
    expect(await registrySnapshot()).toEqual(before);
  });

  it("explicitly provisions missing permission identities append-only without role or assignment drift", async () => {
    const before = await registrySnapshot();
    await ensurePermissionRegistry(db, createRequestContext("development"));
    const after = await registrySnapshot();

    expect(after.permissionKeys).toEqual(PERMISSION_REGISTRY.map((definition) => definition.key).sort());
    expect(after.roles).toEqual(before.roles);
    expect(after.assignments).toEqual(before.assignments);
    expect(after.rolePermissions).toEqual(before.rolePermissions);
    expect(after.registryAudits).toBe(before.registryAudits + 1);

    const audit = await db.prepare(`
      SELECT payload_json FROM audit_events
      WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED'
      ORDER BY occurred_at DESC,id DESC LIMIT 1
    `).first<{ payload_json:string }>();
    expect(JSON.parse(audit!.payload_json)).toMatchObject({
      registryRevision: revision,
      authority: "CODE_SEMANTICS_D1_IDENTITY_ONLY_V2",
    });
  });

  it("treats persisted permission metadata as non-semantic historical snapshot", async () => {
    const key = "pinoria.companion.feed";
    const before = await db.prepare(`SELECT surface_applicability FROM access_permissions WHERE permission_key=?`).bind(key).first<{surface_applicability:string}>();
    await db.prepare(`UPDATE access_permissions SET surface_applicability='TOS' WHERE permission_key=?`).bind(key).run();
    await expect(ensurePermissionRegistry(db, createRequestContext("development"))).resolves.toBeUndefined();
    const stale = await db.prepare(`SELECT surface_applicability FROM access_permissions WHERE permission_key=?`).bind(key).first<{surface_applicability:string}>();
    expect(stale?.surface_applicability).toBe("TOS");

    const access = new AccessService(db);
    const founderProjection = await access.getEntitlementProjection(founder, {});
    expect(founderProjection.permissionKeys).toContain(key);
    await db.prepare(`UPDATE access_permissions SET surface_applicability=? WHERE permission_key=?`).bind(before!.surface_applicability,key).run();
  });

  it("tolerates unknown persisted tombstones and excludes them from effective grants", async () => {
    const permissionId = createCanonicalId<"access_permission">();
    const at = new Date().toISOString();
    await db.prepare(`INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(permissionId,"legacy.retired.permission","legacy","Retired","Retired tombstone","read","BOTH",'["GLOBAL"]',null,at,at).run();
    await expect(ensurePermissionRegistry(db, createRequestContext("development"))).resolves.toBeUndefined();
    const access = new AccessService(db);
    expect((await access.getEntitlementProjection(founder, {})).permissionKeys).not.toContain("legacy.retired.permission");
  });

  it("re-provisions a missing known identity even when the same source revision was already observed", async () => {
    await db.prepare(`DELETE FROM access_permissions WHERE permission_key='bo.operations.view'`).run();
    await ensurePermissionRegistry(db, createRequestContext("development"));
    const row = await db.prepare(`SELECT permission_key FROM access_permissions WHERE permission_key='bo.operations.view'`).first<{permission_key:string}>();
    expect(row?.permission_key).toBe("bo.operations.view");
  });
});

async function reduceToObservedProductionRegistry(): Promise<void> {
  const placeholders = retainedProductionKeys.map(() => "?").join(",");
  await db.prepare(`DELETE FROM access_permissions WHERE permission_key NOT IN (${placeholders})`).bind(...retainedProductionKeys).run();
}

async function registrySnapshot() {
  const [permissions, roles, assignments, rolePermissions, audits] = await Promise.all([
    db.prepare(`SELECT permission_key FROM access_permissions ORDER BY permission_key`).all<{permission_key:string}>(),
    db.prepare(`SELECT id,role_key,display_name,role_type,status,description,created_at,updated_at,archived_at FROM access_roles ORDER BY id`).all(),
    db.prepare(`SELECT * FROM access_role_assignments ORDER BY id`).all(),
    db.prepare(`SELECT role_id,permission_id,granted_at FROM access_role_permissions ORDER BY role_id,permission_id`).all(),
    db.prepare(`SELECT count(*) count FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED'`).first<{count:number}>(),
  ]);
  return {
    permissionKeys: permissions.results.map((row)=>row.permission_key),
    roles: roles.results,
    assignments: assignments.results,
    rolePermissions: rolePermissions.results,
    registryAudits: Number(audits?.count ?? 0),
  };
}
