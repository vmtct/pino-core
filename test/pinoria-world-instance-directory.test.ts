import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { PinoriaWorldService } from "../src/modules/pinoria/application/pinoria-world-service";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";

let founder: AccessPrincipal;
beforeAll(async () => {
  const boot = await ensureFounderBootstrap(env.DB, createRequestContext("development"), "world-directory-founder@pino.invalid");
  await ensurePermissionRegistry(env.DB, createRequestContext("development"));
  founder = { userId: boot.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: "world-directory-founder", email: boot.normalizedEmail };
});

describe("PAP-734 bounded Pinoria World instance directory", () => {
  it("returns stable empty directory with bounded page and total", async () => {
    const result = await new PinoriaWorldService(env.DB).instanceDirectory({ limit: 25, offset: 0 });
    expect(result).toMatchObject({items: [], total: 0, limit: 25, offset: 0});
  });

  it("rejects unbounded pages and arbitrary sort expressions", async () => {
    const service = new PinoriaWorldService(env.DB);
    await expect(service.instanceDirectory({limit: 101})).rejects.toMatchObject({httpStatus: 400});
    await expect(service.instanceDirectory({offset: -1})).rejects.toMatchObject({httpStatus: 400});
    await expect(service.instanceDirectory({sortKey: "wi.id;DROP TABLE student_profiles"})).rejects.toMatchObject({httpStatus: 400});
  });

  it("enforces local BO identity and instance-view ACL at transport", async () => {
    const success = await executeBoAccessAsPrincipal(env, {method:"GET",path:"pinoria/worlds/instances",body:{limit:25}}, founder);
    expect(success.status).toBe(200);
    expect((success.body as {data:{items:unknown[]}}).data.items).toBeInstanceOf(Array);
    const denied = await executeBoAccessAsPrincipal(env, {method:"GET",path:"pinoria/worlds/instances",body:{limit:25}},
      {...founder,externalProvider:"cloudflare_access",externalSubject:"not-local"});
    expect(denied.status).toBe(403);
  });
});
