import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import type { VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";

const db = env.DB;
const context = () => createRequestContext("development");

describe("Founder access bootstrap", () => {
  it("fails closed on a clean database when founder email is missing or invalid", async () => {
    await expect(ensureFounderBootstrap(db, context(), undefined)).rejects.toMatchObject({
      code: "PLATFORM_INVALID_INPUT",
      httpStatus: 500,
    });
    await expect(ensureFounderBootstrap(db, context(), "not-an-email")).rejects.toMatchObject({
      code: "PLATFORM_INVALID_INPUT",
      httpStatus: 500,
    });

    const counts = await db.prepare(`
      SELECT
        (SELECT count(*) FROM access_users) users,
        (SELECT count(*) FROM access_roles) roles,
        (SELECT count(*) FROM access_bootstrap_state) bootstrapRows
    `).first<{ users: number; roles: number; bootstrapRows: number }>();
    expect(counts).toEqual({ users: 0, roles: 0, bootstrapRows: 0 });
  });

  it("pre-provisions one Founder identity and binds the first verified subject exactly once", async () => {
    const email = "first-founder@pino.invalid";
    const bootstrap = await ensureFounderBootstrap(db, context(), email);
    const before = await db.prepare(`
      SELECT provider_subject subject FROM access_user_external_identities WHERE user_id=?
    `).bind(bootstrap.founderUserId).first<{ subject: string | null }>();
    expect(before?.subject).toBeNull();

    const service = new AccessService(db);
    const first = await service.resolvePrincipal(identity("verified-subject-1", email));
    expect(first.userId).toBe(bootstrap.founderUserId);
    await expect(service.resolvePrincipal(identity("verified-subject-1", email))).resolves.toMatchObject({ userId: bootstrap.founderUserId });
    await expect(service.resolvePrincipal(identity("verified-subject-2", email))).rejects.toMatchObject({ code: "ACCESS_PRINCIPAL_UNKNOWN" });

    const after = await db.prepare(`
      SELECT provider_subject subject FROM access_user_external_identities WHERE user_id=?
    `).bind(bootstrap.founderUserId).first<{ subject: string | null }>();
    expect(after?.subject).toBe("verified-subject-1");
  });

  it("records bootstrap provenance without duplicating it on retry", async () => {
    const email = "audit-founder@pino.invalid";
    const first = await ensureFounderBootstrap(db, context(), email);
    const second = await ensureFounderBootstrap(db, context(), "changed-after-bootstrap@pino.invalid");
    expect(second.created).toBe(false);
    expect(second.founderUserId).toBe(first.founderUserId);
    expect(second.normalizedEmail).toBe(email);

    const events = await db.prepare(`
      SELECT action, count(*) count FROM audit_events WHERE action LIKE 'ACCESS_%' GROUP BY action ORDER BY action
    `).all<{ action: string; count: number }>();
    const byAction = new Map(events.results.map((row) => [row.action, Number(row.count)]));
    expect(byAction.get("ACCESS_PERMISSION_REGISTRY_CHANGED")).toBe(1);
    expect(byAction.get("ACCESS_ROLE_CREATED")).toBe(1);
    expect(byAction.get("ACCESS_ROLE_ASSIGNED")).toBe(1);
  });
});

function identity(subject: string, email: string): VerifiedAccessIdentity {
  return {
    provider: "cloudflare_access",
    subject,
    email,
    issuer: "https://test.cloudflareaccess.com",
    audience: ["test-aud"],
    expiresAt: 4_000_000_000,
  };
}
