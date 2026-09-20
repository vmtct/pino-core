import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { PinoriaEffectCatalogService } from "../src/modules/pinoria/application/pinoria-effect-catalog-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

const db = env.DB;
let access: AccessService;
let founder: AccessPrincipal;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "effect-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  access = new AccessService(db);
  founder = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: "effect-founder", email: bootstrap.normalizedEmail };
});

describe("PNR-EFX/F0-CODE-CATALOG", () => {
  it("publishes stable code-defined Effect identity without behavior configuration", () => {
    const service = new PinoriaEffectCatalogService();
    const catalog = service.catalog();
    expect(catalog.map((entry) => entry.key)).toEqual(["RAINBOW", "GIANT", "TINY", "GHOST"]);
    const rainbow = service.get("RAINBOW");
    expect(rainbow).not.toBeNull();
    expect(rainbow?.implementationVersion).toBe(1);
    expect(rainbow?.rarity).toBe("LEGENDARY");
    expect(rainbow?.capabilities).toContain("COMPOSITION");
    expect(rainbow?.capabilities).toContain("FULL_AVATAR");
    expect(rainbow?.capabilities).toContain("HOUSE_MINI");
    expect(service.get("UNKNOWN")).toBeNull();
    expect(catalog.every((entry) => !Object.hasOwn(entry, "scale") && !Object.hasOwn(entry, "walkSpeed") && !Object.hasOwn(entry, "plsMultiplier"))).toBe(true);
  });

  it("requires explicit BO Effect catalog read permission", async () => {
    const denied = await createBoPrincipal("effect-denied", ["team.bo.access"]);
    const deniedResponse = await executeBoAccessAsPrincipal(env, { method: "GET", path: "pinoria/effects/catalog" }, denied);
    expect(deniedResponse).toMatchObject({ status: 403, body: { error: { code: "ACCESS_PERMISSION_DENIED" } } });

    const allowed = await createBoPrincipal("effect-allowed", ["team.bo.access", "pinoria.effect.catalog.view"]);
    const allowedResponse = await executeBoAccessAsPrincipal(env, { method: "GET", path: "pinoria/effects/catalog" }, allowed);
    expect(allowedResponse.status).toBe(200);
    expect((allowedResponse.body as { data: Array<{ key: string }> }).data.map((entry) => entry.key)).toEqual(["RAINBOW", "GIANT", "TINY", "GHOST"]);
  });
});

async function createBoPrincipal(label: string, permissionKeys: string[]): Promise<AccessPrincipal> {
  const userId = createCanonicalId<"access_user">();
  const at = new Date().toISOString();
  await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId, at, at).run();
  const roleId = await access.createRole(createRequestContext("development"), founder, { roleKey: `${label}-${userId.slice(-6)}`, displayName: label, permissionKeys });
  await access.assignRole(createRequestContext("development"), founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
  return { userId, staffMemberId: null, externalProvider: "local_password", externalSubject: label, email: `${label}@pino.invalid` };
}
