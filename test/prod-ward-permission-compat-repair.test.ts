import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { CURRENT_DESCRIPTION, LEGACY_DESCRIPTION, updatePayload } from "../ops/prod-ward-permission-compat-repair";

describe("production Ward permission compatibility repair",()=>{
  it("temporarily restores legacy metadata and current runtime later re-upgrades through approved transition",async()=>{
    await ensurePermissionRegistry(env.DB,createRequestContext("development"));
    const before=await env.DB.prepare("SELECT description FROM access_permissions WHERE permission_key='pinoria.wardrobe.view'").first<{description:string}>();
    expect(before?.description).toBe(CURRENT_DESCRIPTION);

    const payload=updatePayload(new Date().toISOString());
    const result=await env.DB.prepare(payload.sql).run();
    expect(Number(result.meta.changes)).toBe(1);
    const repaired=await env.DB.prepare("SELECT description FROM access_permissions WHERE permission_key='pinoria.wardrobe.view'").first<{description:string}>();
    expect(repaired?.description).toBe(LEGACY_DESCRIPTION);

    await expect(ensurePermissionRegistry(env.DB,createRequestContext("development"))).resolves.toBeUndefined();
    const upgraded=await env.DB.prepare("SELECT description FROM access_permissions WHERE permission_key='pinoria.wardrobe.view'").first<{description:string}>();
    expect(upgraded?.description).toBe(CURRENT_DESCRIPTION);
  });
});
