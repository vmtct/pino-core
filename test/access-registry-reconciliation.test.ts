import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { permissionRegistryRevision, serializePermissionRegistry } from "../src/modules/access-control/application/permission-registry-revision";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";
import type { AccessPrincipal, VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessRequest } from "../src/transport/bo/bo-transport";
import { teamAccess } from "../src/transport/http/routes/team-access";
import { executeWorkforceRequest } from "../src/transport/workforce/workforce-transport";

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
let founderIdentity: VerifiedAccessIdentity;
let testUser: { principal: AccessPrincipal; identity: VerifiedAccessIdentity };
let revision: string;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "registry-founder@pino.invalid");
  const access = new AccessService(db);
  founderIdentity = identity("registry-founder-subject", bootstrap.normalizedEmail, "bo");
  founder = await access.resolvePrincipal(founderIdentity);
  testUser = await provisionStaffUser(access, founder);
  await reduceToObservedProductionRegistry();
  revision = await permissionRegistryRevision();
});

describe("canonical permission registry revision", () => {
  it("is deterministic across input ordering and changes with canonical metadata", async () => {
    const reversed = [...PERMISSION_REGISTRY].reverse();
    expect(revision).toBe("e45a4ad208852dae69f96b34ca044213faa5382d41daae170f2656af5938f6a6");
    expect(serializePermissionRegistry(reversed)).toBe(serializePermissionRegistry(PERMISSION_REGISTRY));
    expect(await permissionRegistryRevision(reversed)).toBe(await permissionRegistryRevision(PERMISSION_REGISTRY));

    const changed = PERMISSION_REGISTRY.map((definition) => definition.key === "bo.operations.view"
      ? { ...definition, description: `${definition.description} changed` }
      : definition);
    expect(await permissionRegistryRevision(changed)).not.toBe(revision);
  });
});

describe("production-baseline private Access reconciliation", () => {
<<<<<<< ours
  it("reconciles 6 to 74 exactly once through BO context without privilege drift", async () => {
=======
  it("reconciles 6 to 76 exactly once through BO context without privilege drift", async () => {
>>>>>>> theirs
    const before = await accessSnapshot();
    expect(before.permissionKeys).toEqual([...retainedProductionKeys].sort());
    expect(before.permissionKeys).toHaveLength(6);

    const responses = await Promise.all([
      executeBoAccessRequest(env, { method: "GET", path: "context" }, founderIdentity),
      executeBoAccessRequest(env, { method: "GET", path: "context" }, founderIdentity),
      executeBoAccessRequest(env, { method: "GET", path: "context" }, founderIdentity),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);

    const after = await accessSnapshot();
    expect(after.permissionKeys).toEqual(PERMISSION_REGISTRY.map((definition) => definition.key).sort());
<<<<<<< ours
    expect(after.permissionKeys).toHaveLength(74);
=======
    expect(after.permissionKeys).toHaveLength(76);
>>>>>>> theirs
    expect(after.roles).toEqual(before.roles);
    expect(after.assignments).toEqual(before.assignments);
    expect(after.rolePermissions).toEqual(before.rolePermissions);
    expect(after.domainCounts).toEqual(before.domainCounts);
    expect(after.registryAudits).toBe(before.registryAudits + 1);

    const evidence = await registryEvidence();
    expect(evidence).toMatchObject({
      registry_revision: revision,
<<<<<<< ours
      source_definition_count: 74,
      previous_persisted_count: 6,
      new_persisted_count: 74,
=======
      source_definition_count: 76,
      previous_persisted_count: 6,
      new_persisted_count: 76,
>>>>>>> theirs
      addedKeys: expectedAddedKeys,
      auditAddedKeys: expectedAddedKeys,
      auditMode: "additive-sync",
    });

    const access = new AccessService(db);
    const founderProjection = await access.getEntitlementProjection(founder, {});
    expect(founderProjection.permissionKeys).toEqual(PERMISSION_REGISTRY.map((definition) => definition.key).sort());
    for (const definition of PERMISSION_REGISTRY.filter((item) => item.contextualPolicy === null)) {
      await expect(access.authorize(founder, definition.key, {})).resolves.toBeUndefined();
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

    const second = await executeBoAccessRequest(env, { method: "GET", path: "context" }, founderIdentity);
    expect(second.status).toBe(200);
    expect(await accessSnapshot()).toEqual(after);

    const sessions = await executeBoAccessRequest(env, { method: "GET", path: "sessions" }, founderIdentity);
    expect(sessions.status).toBe(503);
    expect(sessions.body).toMatchObject({ error: { code: "LEARNER_DELIVERY_REBASE_IN_PROGRESS" } });
    expect(await accessSnapshot()).toEqual(after);

    const workforce = await executeWorkforceRequest(env, { method: "GET", path: "context" }, testUser.identity);
    expect(workforce.status).toBe(200);
    expect(await accessSnapshot()).toEqual(after);
  });

  it("keeps HTTP Team Access on the same shared steady-state reconciliation", async () => {
    const before = await accessSnapshot();
    const issuer = "https://registry-http.cloudflareaccess.com";
    const pair = await crypto.subtle.generateKey({
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    }, true, ["sign", "verify"]);
    const jwk = { ...await crypto.subtle.exportKey("jwk", pair.publicKey), kid: "registry-http-key" };
    vi.stubGlobal("fetch", () => Promise.resolve(Response.json({ keys: [jwk] })));
    try {
      const token = await signToken(pair.privateKey, jwk.kid, {
        iss: issuer,
        sub: founder.externalSubject,
        email: founder.email,
        aud: "bo-aud",
        exp: Math.floor(Date.now() / 1000) + 3600,
      });
      const response = await teamAccess(new Request("https://bo.pinohouse.art/v1/team/access/context", {
        headers: { "Cf-Access-Jwt-Assertion": token },
      }), {
        DB: db,
        APP_ENV: "development",
        PINO_BOOTSTRAP_FOUNDER_EMAIL: founder.email,
        CF_ACCESS_TEAM_DOMAIN: issuer,
        CF_ACCESS_TOS_AUD: "tos-aud",
        CF_ACCESS_BO_AUD: "bo-aud",
      } as unknown as Env, createRequestContext("development"));
      expect(response.status).toBe(200);
      expect(await accessSnapshot()).toEqual(before);
    } finally {
      vi.unstubAllGlobals();
    }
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
  const identityId = createCanonicalId<"access_external_identity">();
  const subject = `registry-test-user-${userId}`;
  const email = `registry-test-${userId.slice(-8)}@pino.invalid`;
  const at = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`)
      .bind(staffMemberId, "Registry Test User", at, at),
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`)
      .bind(userId, staffMemberId, at, at),
    db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)`)
      .bind(identityId, userId, subject, email, at, at),
  ]);
  const roleId = await access.createRole(createRequestContext("development"), actor, {
    roleKey: "registry-test-user",
    displayName: "Registry Test User",
    permissionKeys: ["staff.profile.view_self"],
  });
  await access.assignRole(createRequestContext("development"), actor, {
    userId,
    roleId,
    scopeType: "GLOBAL",
    scopeId: null,
  });
  return {
    principal: principal(userId, staffMemberId, subject, email),
    identity: identity(subject, email, "tos"),
  };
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

function identity(subject: string, email: string, audience: "bo" | "tos"): VerifiedAccessIdentity {
  return {
    provider: "cloudflare_access",
    subject,
    email,
    issuer: "https://registry.cloudflareaccess.com",
    audience: [audience],
    expiresAt: 4_102_444_800,
  };
}

function principal(
  userId: CanonicalId<"access_user">,
  staffMemberId: CanonicalId<"staff_member">,
  subject: string,
  email: string,
): AccessPrincipal {
  return { userId, staffMemberId, externalProvider: "cloudflare_access", externalSubject: subject, email };
}

async function signToken(key: CryptoKey, kid: string, payload: Record<string, unknown>): Promise<string> {
  const header = encode({ alg: "RS256", kid, typ: "JWT" });
  const body = encode(payload);
  const input = `${header}.${body}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(input));
  return `${input}.${base64Url(signature)}`;
}

function encode(value: unknown): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

function base64Url(value: ArrayBuffer | Uint8Array): string {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
