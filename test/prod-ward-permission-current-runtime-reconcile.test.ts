import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import {
  CURRENT_DESCRIPTION, STALE_DESCRIPTION,
  auditPayload, classify, classifyReleaseFence, intentPayload, preflightPayload, releaseFencePayload, updatePayload
} from "../ops/prod-ward-permission-current-runtime-reconcile";

const SHA_A="0123456789abcdef0123456789abcdef01234567";
const SHA_B="1123456789abcdef0123456789abcdef01234567";
const VERSION="80898c37-e23f-4e31-a5d7-7989b6b83894";

async function releaseFenceState(){
  const row=await env.DB.prepare(releaseFencePayload().sql).first<Record<string,unknown>>();
  expect(row).toBeTruthy();
  return classifyReleaseFence(row as never);
}

async function state(coreSha:string){
  const row=await env.DB.prepare(preflightPayload(coreSha,VERSION).sql).first<Record<string,unknown>>();
  expect(row).toBeTruthy();
  return classify(row as never);
}

describe("production Ward current-runtime metadata reconcile",()=>{
  it("binds intent, CAS, retry recovery and final receipt to one exact authority epoch",async()=>{
    await ensurePermissionRegistry(env.DB,createRequestContext("development"));
    await env.DB.prepare("UPDATE access_permissions SET description=? WHERE permission_key='pinoria.wardrobe.view'")
      .bind(STALE_DESCRIPTION).run();
    expect(await state(SHA_A)).toBe("READY");
    expect(await releaseFenceState()).toBe("BLOCKED");

    const intent=await env.DB.prepare(intentPayload("2026-09-20T16:15:00.000Z",SHA_A,VERSION).sql).run();
    expect(Number(intent.meta.changes)).toBe(1);
    expect(await state(SHA_A)).toBe("READY_INTENT");
    expect(await releaseFenceState()).toBe("BLOCKED");

    expect(await state(SHA_B)).toBe("BLOCKED");
    const wrongEpochUpdate=await env.DB.prepare(updatePayload("2026-09-20T16:16:00.000Z",SHA_B,VERSION).sql).run();
    expect(Number(wrongEpochUpdate.meta.changes)).toBe(0);

    const rightEpochUpdate=await env.DB.prepare(updatePayload("2026-09-20T16:17:00.000Z",SHA_A,VERSION).sql).run();
    expect(Number(rightEpochUpdate.meta.changes)).toBe(1);
    expect(await state(SHA_A)).toBe("AUDIT_PENDING");
    expect(await releaseFenceState()).toBe("BLOCKED");
    expect(await state(SHA_B)).toBe("BLOCKED");

    const wrongEpochAudit=await env.DB.prepare(auditPayload("2026-09-20T16:18:00.000Z",SHA_B,VERSION).sql).run();
    expect(Number(wrongEpochAudit.meta.changes)).toBe(0);

    const rightEpochAudit=await env.DB.prepare(auditPayload("2026-09-20T16:19:00.000Z",SHA_A,VERSION).sql).run();
    expect(Number(rightEpochAudit.meta.changes)).toBe(1);
    expect(await state(SHA_A)).toBe("COMPLETE");
    expect(await releaseFenceState()).toBe("SAFE");
    expect(await state(SHA_B)).toBe("BLOCKED");

    const final=await env.DB.prepare("SELECT description FROM access_permissions WHERE permission_key='pinoria.wardrobe.view'").first<{description:string}>();
    expect(final?.description).toBe(CURRENT_DESCRIPTION);
    await expect(ensurePermissionRegistry(env.DB,createRequestContext("development"))).resolves.toBeUndefined();
  });
});
