import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import {
  STALE_SCOPES_JSON,CURRENT_SCOPES_JSON,auditPayload,classify,intentPayload,preflightPayload,updatePayload
} from "../ops/prod-ward-catalog-scope-current-runtime-reconcile";

const SHA_A="0123456789abcdef0123456789abcdef01234567";
const SHA_B="1123456789abcdef0123456789abcdef01234567";
const VERSION="fb714b8c-0778-4172-9bc5-2ed9c58e4056";

async function state(coreSha:string){
  const row=await env.DB.prepare(preflightPayload(coreSha,VERSION).sql).first<Record<string,unknown>>();
  expect(row).toBeTruthy();
  return classify(row as never);
}

describe("production Ward catalog scope current-runtime reconcile",()=>{
  it("repairs only the exact GLOBAL -> GLOBAL+CENTER scope with authority-bound receipts",async()=>{
    await ensurePermissionRegistry(env.DB,createRequestContext("development"));
    await env.DB.prepare("UPDATE access_permissions SET allowed_scopes_json=? WHERE permission_key='pinoria.ward.catalog.view'").bind(STALE_SCOPES_JSON).run();
    await expect(ensurePermissionRegistry(env.DB,createRequestContext("development"))).rejects.toThrow(/Canonical permission registry drift detected/);
    expect(await state(SHA_A)).toBe("READY");

    const intent=await env.DB.prepare(intentPayload("2026-10-05T11:30:00.000Z",SHA_A,VERSION).sql).run();
    expect(Number(intent.meta.changes)).toBe(1);
    expect(await state(SHA_A)).toBe("READY_INTENT");
    expect(await state(SHA_B)).toBe("BLOCKED");

    const wrong=await env.DB.prepare(updatePayload("2026-10-05T11:31:00.000Z",SHA_B,VERSION).sql).run();
    expect(Number(wrong.meta.changes)).toBe(0);
    const update=await env.DB.prepare(updatePayload("2026-10-05T11:31:30.000Z",SHA_A,VERSION).sql).run();
    expect(Number(update.meta.changes)).toBe(1);
    expect(await state(SHA_A)).toBe("AUDIT_PENDING");

    const audit=await env.DB.prepare(auditPayload("2026-10-05T11:32:00.000Z",SHA_A,VERSION).sql).run();
    expect(Number(audit.meta.changes)).toBe(1);
    expect(await state(SHA_A)).toBe("COMPLETE");

    const row=await env.DB.prepare("SELECT allowed_scopes_json FROM access_permissions WHERE permission_key='pinoria.ward.catalog.view'").first<{allowed_scopes_json:string}>();
    expect(row?.allowed_scopes_json).toBe(CURRENT_SCOPES_JSON);
    await expect(ensurePermissionRegistry(env.DB,createRequestContext("development"))).resolves.toBeUndefined();
  });

  it("fails closed on unrelated scope drift",async()=>{
    await ensurePermissionRegistry(env.DB,createRequestContext("development"));
    await env.DB.prepare("UPDATE access_permissions SET allowed_scopes_json='[\"CENTER\"]' WHERE permission_key='pinoria.ward.catalog.view'").run();
    expect(await state(SHA_A)).toBe("BLOCKED");
  });
});
