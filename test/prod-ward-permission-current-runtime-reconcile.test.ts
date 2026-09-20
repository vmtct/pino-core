import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { CURRENT_DESCRIPTION, STALE_DESCRIPTION, updatePayload } from "../ops/prod-ward-permission-current-runtime-reconcile";

describe("production Ward current-runtime metadata reconcile",()=>{
  it("reconciles exact legacy description to the current serving eight-slot contract",async()=>{
    await ensurePermissionRegistry(env.DB,createRequestContext("development"));
    await env.DB.prepare("UPDATE access_permissions SET description=? WHERE permission_key='pinoria.wardrobe.view'")
      .bind(STALE_DESCRIPTION).run();

    const before=await env.DB.prepare("SELECT description FROM access_permissions WHERE permission_key='pinoria.wardrobe.view'").first<{description:string}>();
    expect(before?.description).toBe(STALE_DESCRIPTION);

    const payload=updatePayload(new Date().toISOString());
    const result=await env.DB.prepare(payload.sql).run();
    expect(Number(result.meta.changes)).toBe(1);
    const reconciled=await env.DB.prepare("SELECT description FROM access_permissions WHERE permission_key='pinoria.wardrobe.view'").first<{description:string}>();
    expect(reconciled?.description).toBe(CURRENT_DESCRIPTION);

    await expect(ensurePermissionRegistry(env.DB,createRequestContext("development"))).resolves.toBeUndefined();
    const final=await env.DB.prepare("SELECT description FROM access_permissions WHERE permission_key='pinoria.wardrobe.view'").first<{description:string}>();
    expect(final?.description).toBe(CURRENT_DESCRIPTION);
  });
});
