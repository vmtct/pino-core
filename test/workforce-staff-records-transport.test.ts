import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeWorkforceRequest } from "../src/transport/workforce/workforce-transport";

describe("Workforce Staff Records private transport", () => {
  it("uploads, lists, and privately reads the authenticated StaffMember's document", async () => {
    const context = createRequestContext("development");
    const founderEmail = "staff-doc-transport-founder@pino.invalid";
    await ensureFounderBootstrap(env.DB, context, founderEmail);
    await ensurePermissionRegistry(env.DB, context);
    const access = new AccessService(env.DB);
    const founder = await access.resolvePrincipal(identity("staff-doc-transport-founder", founderEmail));
    const userId = createCanonicalId<"access_user">();
    const staffMemberId = createCanonicalId<"staff_member">();
    const identityId = createCanonicalId<"access_external_identity">();
    const subject = `staff-doc-transport-${userId}`;
    const email = `staff-doc-${userId.slice(-8)}@pino.invalid`;
    const at = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`).bind(staffMemberId, "Document Transport Staff", email, at, at),
      env.DB.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId, staffMemberId, at, at),
      env.DB.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)`).bind(identityId, userId, subject, email, at, at),
    ]);
    const roleId = await access.createRole(context, founder, {
      roleKey: `staff-doc-transport-${userId.slice(-8)}`,
      displayName: "Staff document self service",
      permissionKeys: ["staff.profile.view_self", "staff.profile.update_self"],
    });
    await access.assignRole(context, founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
    const verified = identity(subject, email);

    const invalid = await executeWorkforceRequest(env, { method: "POST", path: "profile/documents", body: { body: new ArrayBuffer(0), mimeType: "image/jpeg", side: "front", extension: "jpg" } }, verified);
    expect(invalid.status).toBe(400);

    const bytes = new Uint8Array([10, 20, 30, 40]).buffer;
    const upload = await executeWorkforceRequest(env, { method: "POST", path: "profile/documents", body: { body: bytes, mimeType: "image/jpeg", side: "front", extension: "jpg" } }, verified);
    expect(upload.status).toBe(201);
    const metadata = (upload.body as { data: { id: string; side: string; mimeType: string; byteSize: number } }).data;
    expect(metadata).toMatchObject({ side: "front", mimeType: "image/jpeg", byteSize: 4 });
    expect(JSON.stringify(metadata)).not.toContain("objectKey");

    const list = await executeWorkforceRequest(env, { method: "GET", path: "profile/documents" }, verified);
    expect(list.status).toBe(200);
    expect((list.body as { data: Array<{ id: string }> }).data.map((entry) => entry.id)).toContain(metadata.id);

    const read = await executeWorkforceRequest(env, { method: "GET", path: `profile/documents/${metadata.id}` }, verified);
    expect(read.status).toBe(200);
    const delivery = (read.body as { data: { metadata: { id: string }; body: ArrayBuffer; headers: Record<string, string> } }).data;
    expect(delivery.metadata.id).toBe(metadata.id);
    expect([...new Uint8Array(delivery.body)]).toEqual([10, 20, 30, 40]);
    expect(delivery.headers["Cache-Control"]).toBe("private, no-store");

    const missing = await executeWorkforceRequest(env, { method: "GET", path: `profile/documents/${createCanonicalId<"staff_document">()}` }, verified);
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ error: { code: "WORKFORCE_STAFF_DOCUMENT_NOT_FOUND" } });

    const duplicate = await executeWorkforceRequest(env, { method: "POST", path: "profile/documents", body: { body: new Uint8Array([50]).buffer, mimeType: "image/jpeg", side: "front", extension: "jpg" } }, verified);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toMatchObject({ error: { code: "WORKFORCE_STAFF_CONFLICT" } });
  });
});

function identity(subject: string, email: string): VerifiedAccessIdentity {
  return { provider: "cloudflare_access", subject, email, issuer: "https://test.cloudflareaccess.com", audience: ["test-aud"], expiresAt: 4_000_000_000 };
}
