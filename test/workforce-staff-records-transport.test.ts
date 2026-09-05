import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeWorkforceAsPrincipal } from "../src/transport/workforce/workforce-transport";

describe("Workforce Staff Records private transport", () => {
  it("uploads, lists, and privately reads the authenticated StaffMember's document", async () => {
    const context = createRequestContext("development");
    const founderEmail = "staff-doc-transport-founder@pino.invalid";
    const bootstrap = await ensureFounderBootstrap(env.DB, context, founderEmail);
    await ensurePermissionRegistry(env.DB, context);
    const access = new AccessService(env.DB);
    const founder: AccessPrincipal = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${bootstrap.founderUserId}`, email: bootstrap.normalizedEmail };
    const userId = createCanonicalId<"access_user">();
    const staffMemberId = createCanonicalId<"staff_member">();
    const email = `staff-doc-${userId.slice(-8)}@pino.invalid`;
    const at = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`).bind(staffMemberId, "Document Transport Staff", email, at, at),
      env.DB.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId, staffMemberId, at, at),
    ]);
    const roleId = await access.createRole(context, founder, {
      roleKey: `staff-doc-transport-${userId.slice(-8)}`,
      displayName: "Staff document self service",
      permissionKeys: ["staff.profile.view_self", "staff.profile.update_self"],
    });
    await access.assignRole(context, founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
    const principal: AccessPrincipal = { userId, staffMemberId, externalProvider: "local_password", externalSubject: `local-password:${userId}`, email };

    const invalid = await executeWorkforceAsPrincipal(env, { method: "POST", path: "profile/documents", body: { body: new ArrayBuffer(0), mimeType: "image/jpeg", side: "front", extension: "jpg" } }, principal);
    expect(invalid.status).toBe(400);

    const bytes = new Uint8Array([10, 20, 30, 40]).buffer;
    const upload = await executeWorkforceAsPrincipal(env, { method: "POST", path: "profile/documents", body: { body: bytes, mimeType: "image/jpeg", side: "front", extension: "jpg" } }, principal);
    expect(upload.status).toBe(201);
    const metadata = (upload.body as { data: { id: string; side: string; mimeType: string; byteSize: number } }).data;
    expect(metadata).toMatchObject({ side: "front", mimeType: "image/jpeg", byteSize: 4 });
    expect(JSON.stringify(metadata)).not.toContain("objectKey");

    const list = await executeWorkforceAsPrincipal(env, { method: "GET", path: "profile/documents" }, principal);
    expect(list.status).toBe(200);
    expect((list.body as { data: Array<{ id: string }> }).data.map((entry) => entry.id)).toContain(metadata.id);
    const read = await executeWorkforceAsPrincipal(env, { method: "GET", path: `profile/documents/${metadata.id}` }, principal);
    expect(read.status).toBe(200);
    const delivery = (read.body as { data: { metadata: { id: string }; body: ArrayBuffer; headers: Record<string, string> } }).data;
    expect(delivery.metadata.id).toBe(metadata.id);
    expect([...new Uint8Array(delivery.body)]).toEqual([10, 20, 30, 40]);
    expect(delivery.headers["Cache-Control"]).toBe("private, no-store");

    const missing = await executeWorkforceAsPrincipal(env, { method: "GET", path: `profile/documents/${createCanonicalId<"staff_document">()}` }, principal);
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ error: { code: "WORKFORCE_STAFF_DOCUMENT_NOT_FOUND" } });

    const duplicate = await executeWorkforceAsPrincipal(env, { method: "POST", path: "profile/documents", body: { body: new Uint8Array([50]).buffer, mimeType: "image/jpeg", side: "front", extension: "jpg" } }, principal);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toMatchObject({ error: { code: "WORKFORCE_STAFF_CONFLICT" } });
  });
});