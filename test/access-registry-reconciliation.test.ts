import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderLocalPasswordBootstrap } from "../src/modules/access-control/application/bootstrap";
import { permissionRegistryRevision, serializePermissionRegistry } from "../src/modules/access-control/application/permission-registry-revision";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";
import { teamAccess } from "../src/transport/http/routes/team-access";
import { executeWorkforceAsPrincipal } from "../src/transport/workforce/workforce-transport";
import { StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";

const db = env.DB;
const retainedProductionKeys = [
  "staff.profile.view_self",
  "staff.profile.update_self",
  "staff.schedule.view_self",
  "workforce.availability.submit",
  "staff.timekeeping.view_self",
  "staff.timekeeping.record_self",
] as const;
const expectedAddedKeys = PERMISSION_REGISTRY
  .map((definition) => definition.key)
  .filter((key) => !(retainedProductionKeys as readonly string[]).includes(key));
let founder: AccessPrincipal;
let testUser: { principal: AccessPrincipal };
let revision: string;

beforeAll(async () => {
  const bootstrap = await ensureFounderLocalPasswordBootstrap(db, createRequestContext("development"), "registry-founder@pino.invalid", "registry-founder-password", "registry-test-pepper-at-least-thirty-two-characters");
  const access = new AccessService(db);
  founder = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${bootstrap.founderUserId}`, email: bootstrap.normalizedEmail };
  testUser = await provisionStaffUser(access, founder);
  await reduceToObservedProductionRegistry();
  revision = await permissionRegistryRevision();
});
describe("canonical permission registry revision", () => {
  it("is deterministic across input ordering and changes with canonical metadata", async () => {
    const reversed = [...PERMISSION_REGISTRY].reverse();
    expect(revision).toBe("756cb475ed41e9224797062d14fe24ecf6de09afb4bdcc2ba79c4d43f25e4ccd");
    expect(serializePermissionRegistry(reversed)).toBe(serializePermissionRegistry(PERMISSION_REGISTRY));
    expect(await permissionRegistryRevision(reversed)).toBe(await permissionRegistryRevision(PERMISSION_REGISTRY));

    const changed = PERMISSION_REGISTRY.map((definition) => definition.key === "bo.operations.view"
      ? { ...definition, description: `${definition.description} changed` }
      : definition);
    expect(await permissionRegistryRevision(changed)).not.toBe(revision);
  });
});

describe("production-baseline private Access reconciliation", () => {
  it("reconciles 6 to 115 exactly once through BO context without privilege drift", async () => {
    const before = await accessSnapshot();
    expect(before.permissionKeys).toEqual([...retainedProductionKeys].sort());
    expect(before.permissionKeys).toHaveLength(6);

    const responses = await Promise.all([
      executeBoAccessAsPrincipal(env, { method: "GET", path: "context" }, founder),
      executeBoAccessAsPrincipal(env, { method: "GET", path: "context" }, founder),
      executeBoAccessAsPrincipal(env, { method: "GET", path: "context" }, founder),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);

    const after = await accessSnapshot();
    expect(after.permissionKeys).toEqual(PERMISSION_REGISTRY.map((definition) => definition.key).sort());
    expect(after.permissionKeys).toHaveLength(115);
    expect(after.roles).toEqual(before.roles);
    expect(after.assignments).toEqual(before.assignments);
    expect(after.rolePermissions).toEqual(before.rolePermissions);
    expect(after.domainCounts).toEqual(before.domainCounts);
    expect(after.registryAudits).toBe(before.registryAudits + 1);

    const evidence = await registryEvidence();
    expect(evidence).toMatchObject({
      registry_revision: revision,
      source_definition_count: 115,
      previous_persisted_count: 6,
      new_persisted_count: 115,
      addedKeys: expectedAddedKeys,
      auditAddedKeys: expectedAddedKeys,
      auditMode: "additive-sync",
    });

    const access = new AccessService(db);
    const founderProjection = await access.getEntitlementProjection(founder, {});
    expect(founderProjection.permissionKeys).toEqual(PERMISSION_REGISTRY.map((definition) => definition.key).sort());
    for (const definition of PERMISSION_REGISTRY.filter((item) => item.contextualPolicy === null && item.allowedScopes.includes("GLOBAL"))) {
      await expect(access.authorize(founder, definition.key, {})).resolves.toBeUndefined();
    }
    for (const definition of PERMISSION_REGISTRY.filter((item) => item.contextualPolicy === null && !item.allowedScopes.includes("GLOBAL"))) {
      await expect(access.authorize(founder, definition.key, {})).rejects.toMatchObject({
        code: "ACCESS_PERMISSION_DENIED",
        details: { reason: "SCOPE_MISMATCH" },
      });
    }
    for (const definition of PERMISSION_REGISTRY.filter((item) => item.contextualPolicy === "SELF_STAFF_ONLY")) {
      await expect(access.authorize(founder, definition.key, {})).rejects.toMatchObject({
        code: "ACCESS_PERMISSION_DENIED",
        details: { reason: "CONTEXTUAL_POLICY_DENIED" },
      });
    }
    await expect(access.authorize(testUser.principal, "bo.operations.view", {})).rejects.toMatchObject({
      code: "ACCESS_PERMISSION_DENIED",
    });
    await expect(access.authorize(testUser.principal, "acquisition.lead.manage", {})).rejects.toMatchObject({
      code: "ACCESS_PERMISSION_DENIED",
    });

    const second = await executeBoAccessAsPrincipal(env, { method: "GET", path: "context" }, founder);
    expect(second.status).toBe(200);
    expect(await accessSnapshot()).toEqual(after);

    const sessions = await executeBoAccessAsPrincipal(env, { method: "GET", path: "sessions" }, founder);
    expect(sessions.status).toBe(503);
    expect(sessions.body).toMatchObject({ error: { code: "LEARNER_DELIVERY_REBASE_IN_PROGRESS" } });
    expect(await accessSnapshot()).toEqual(after);

    const workforce = await executeWorkforceAsPrincipal(env, { method: "GET", path: "context" }, testUser.principal);
    expect(workforce.status).toBe(200);
    expect(await accessSnapshot()).toEqual(after);
  });

  it("keeps HTTP Team Access on the same shared steady-state reconciliation", async () => {
    const before = await accessSnapshot();
    const login = await new StaffPasswordService(db, "registry-test-pepper-at-least-thirty-two-characters").login(createRequestContext("development"), { loginIdentifier: "registry-founder@pino.invalid", password: "registry-founder-password" });
    const response = await teamAccess(new Request("https://bo.pinohouse.art/v1/team/access/context", {
      headers: { authorization: `Bearer ${login.token}`, "x-pino-team-surface": "BO" },
    }), { DB: db, APP_ENV: "development", STAFF_PASSWORD_PEPPER: "registry-test-pepper-at-least-thirty-two-characters" } as Env, createRequestContext("development"));
    expect(response.status).toBe(200);
    expect(await accessSnapshot()).toEqual(before);
  });
  it("converges concurrent approved Pinoria Feed metadata transitions with exactly one success audit", async () => {
    await db.prepare(`UPDATE access_permissions SET surface_applicability='TOS' WHERE permission_key='pinoria.companion.feed'`).run();
    const before = Number((await db.prepare(`SELECT count(*) count FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED' AND json_extract(payload_json,'$.mode')='approved-metadata-transition'`).first<{count:number}>())?.count ?? 0);
    await Promise.all(Array.from({length:3},()=>ensurePermissionRegistry(db, createRequestContext("development"))));
    const row = await db.prepare(`SELECT surface_applicability FROM access_permissions WHERE permission_key='pinoria.companion.feed'`).first<{ surface_applicability:string }>();
    expect(row?.surface_applicability).toBe("BOTH");
    const audits = await db.prepare(`SELECT payload_json FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED' AND json_extract(payload_json,'$.mode')='approved-metadata-transition' ORDER BY occurred_at,id`).all<{payload_json:string}>();
    expect(audits.results).toHaveLength(before+1);
    expect(JSON.parse(audits.results.at(-1)!.payload_json)).toMatchObject({ permissionKey:"pinoria.companion.feed", from:"TOS", to:"BOTH", mode:"approved-metadata-transition" });
  });

  it("converges concurrent approved Wardrobe five-slot to eight-slot description transitions", async () => {
    const legacy = "View learner-owned wearable variants and the current five-slot Pinoria loadout within Center scope.";
    await db.prepare(`UPDATE access_permissions SET description=? WHERE permission_key='pinoria.wardrobe.view'`).bind(legacy).run();
    const before = Number((await db.prepare(`SELECT count(*) count FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED' AND json_extract(payload_json,'$.mode')='approved-metadata-transition'`).first<{count:number}>())?.count ?? 0);
    await Promise.all(Array.from({length:3},()=>ensurePermissionRegistry(db, createRequestContext("development"))));
    const definition = PERMISSION_REGISTRY.find((item) => item.key === "pinoria.wardrobe.view")!;
    const row = await db.prepare(`SELECT description FROM access_permissions WHERE permission_key='pinoria.wardrobe.view'`).first<{description:string}>();
    expect(row?.description).toBe(definition.description);
    const audits = await db.prepare(`SELECT payload_json FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED' AND json_extract(payload_json,'$.mode')='approved-metadata-transition' ORDER BY occurred_at,id`).all<{payload_json:string}>();
    expect(audits.results).toHaveLength(before+1);
    expect(JSON.parse(audits.results.at(-1)!.payload_json)).toMatchObject({
      permissionKey:"pinoria.wardrobe.view",
      field:"description",
      from:legacy,
      to:definition.description,
      mode:"approved-metadata-transition",
    });
  });

  it("fails closed on metadata drift and on a claimed revision with missing rows", async () => {
    await db.prepare(`UPDATE access_permissions SET display_label='DRIFTED' WHERE permission_key='bo.operations.view'`).run();
    await expect(ensurePermissionRegistry(db, createRequestContext("development"))).rejects.toMatchObject({
      code: "ACCESS_BOOTSTRAP_CONFLICT",
    });
    const definition = PERMISSION_REGISTRY.find((item) => item.key === "bo.operations.view")!;
    await db.prepare(`UPDATE access_permissions SET display_label=? WHERE permission_key='bo.operations.view'`).bind(definition.displayLabel).run();

    await db.prepare(`DELETE FROM access_permissions WHERE permission_key='bo.operations.view'`).run();
    await expect(ensurePermissionRegistry(db, createRequestContext("development"))).rejects.toMatchObject({
      code: "ACCESS_BOOTSTRAP_CONFLICT",
    });
    const at = new Date().toISOString();
    await db.prepare(`INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(createCanonicalId<"access_permission">(), definition.key, definition.domain, definition.displayLabel, definition.description, definition.accessKind, definition.surfaceApplicability, JSON.stringify(definition.allowedScopes), definition.contextualPolicy, at, at).run();
    await expect(ensurePermissionRegistry(db, createRequestContext("development"))).resolves.toBeUndefined();
  });
});

async function reduceToObservedProductionRegistry(): Promise<void> {
  const placeholders = retainedProductionKeys.map(() => "?").join(",");
  await db.prepare(`DELETE FROM access_permissions WHERE permission_key NOT IN (${placeholders})`)
    .bind(...retainedProductionKeys).run();
}

async function provisionStaffUser(access: AccessService, actor: AccessPrincipal) {
  const userId = createCanonicalId<"access_user">();
  const staffMemberId = createCanonicalId<"staff_member">();
  const email = `registry-test-${userId.slice(-8)}@pino.invalid`;
  const at = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(staffMemberId, "Registry Test User", at, at),
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId, staffMemberId, at, at),
  ]);
  const roleId = await access.createRole(createRequestContext("development"), actor, {
    roleKey: "registry-test-user", displayName: "Registry Test User", permissionKeys: ["staff.profile.view_self"],
  });
  await access.assignRole(createRequestContext("development"), actor, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
  return { principal: principal(userId, staffMemberId, email) };
}
async function accessSnapshot() {
  const [permissions, roles, assignments, rolePermissions, audits, domainCounts] = await Promise.all([
    permissionKeys(),
    db.prepare(`SELECT id,role_key,display_name,role_type,status,description,created_at,updated_at,archived_at FROM access_roles ORDER BY id`).all(),
    db.prepare(`SELECT * FROM access_role_assignments ORDER BY id`).all(),
    db.prepare(`SELECT role_id,permission_id,granted_at FROM access_role_permissions ORDER BY role_id,permission_id`).all(),
    db.prepare(`SELECT count(*) count FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED'`).first<{ count: number }>(),
    db.prepare(`SELECT
      (SELECT count(*) FROM centers) centers,
      (SELECT count(*) FROM terms) terms,
      (SELECT count(*) FROM policy_streams) policy_streams,
      (SELECT count(*) FROM workforce_staff_members) workforce_staff_members,
      (SELECT count(*) FROM media_assets) media_assets`).first(),
  ]);
  return {
    permissionKeys: permissions,
    roles: roles.results,
    assignments: assignments.results,
    rolePermissions: rolePermissions.results,
    registryAudits: Number(audits?.count ?? 0),
    domainCounts,
  };
}

async function permissionKeys(): Promise<string[]> {
  const rows = await db.prepare(`SELECT permission_key FROM access_permissions ORDER BY permission_key`).all<{ permission_key: string }>();
  return rows.results.map((row) => row.permission_key);
}

async function registryEvidence() {
  const row = await db.prepare(`
    SELECT r.*,
      json_extract(a.payload_json,'$.addedKeys') audit_added_keys,
      json_extract(a.payload_json,'$.mode') audit_mode
    FROM access_permission_registry_revisions r
    JOIN audit_events a ON a.request_id=r.reconciled_request_id AND a.action='ACCESS_PERMISSION_REGISTRY_CHANGED'
    WHERE r.registry_revision=?
  `).bind(revision).first<Record<string, unknown> & { added_keys_json: string; audit_added_keys: string; audit_mode: string }>();
  if (!row) throw new Error("Registry reconciliation evidence is missing");
  return {
    ...row,
    addedKeys: JSON.parse(row.added_keys_json) as unknown,
    auditAddedKeys: JSON.parse(row.audit_added_keys) as unknown,
    auditMode: row.audit_mode,
  };
}

function principal(userId: CanonicalId<"access_user">, staffMemberId: CanonicalId<"staff_member">, email: string): AccessPrincipal {
  return { userId, staffMemberId, externalProvider: "local_password", externalSubject: `local-password:${userId}`, email };
}