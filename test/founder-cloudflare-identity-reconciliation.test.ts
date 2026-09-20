import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { buildMutationSql } from "../ops/founder-cloudflare-identity-reconciliation";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";

const db = env.DB;

describe("Founder Cloudflare identity production reconciliation", () => {
  it("bridges canonical bootstrap email to Founder without changing role authority", async () => {
    const founder = await ensureFounderBootstrap(db, createRequestContext("development"), "founder-cloudflare-reconcile@pino.invalid");
    const before = await db.prepare(`
      SELECT COUNT(*) count FROM access_user_external_identities
      WHERE user_id=? AND provider='cloudflare_access'
    `).bind(founder.founderUserId).first<{ count: number }>();
    expect(before?.count).toBe(0);

    const occurredAt = new Date(Date.now() + 1_000).toISOString();
    await db.exec(buildMutationSql(
      founder.founderUserId,
      occurredAt,
      "0123456789abcdef0123456789abcdef01234567",
    ));

    const row = await db.prepare(`
      SELECT user_id,provider,provider_subject,normalized_email,bound_at
      FROM access_user_external_identities
      WHERE user_id=? AND provider='cloudflare_access'
    `).bind(founder.founderUserId).first<{
      user_id: string;
      provider: string;
      provider_subject: string | null;
      normalized_email: string;
      bound_at: string | null;
    }>();
    expect(row).toMatchObject({
      user_id: founder.founderUserId,
      provider: "cloudflare_access",
      provider_subject: null,
      normalized_email: founder.normalizedEmail,
      bound_at: null,
    });

    const audit = await db.prepare(`
      SELECT COUNT(*) count FROM audit_events
      WHERE action='ACCESS_FOUNDER_CLOUDFLARE_IDENTITY_RECONCILED'
        AND subject_id=? AND environment='production'
    `).bind(founder.founderUserId).first<{ count: number }>();
    expect(audit?.count).toBe(1);

    const access = new AccessService(db);
    const principal = await access.resolvePrincipal({
      provider: "cloudflare_access",
      subject: "cf-founder-production-reconcile",
      email: founder.normalizedEmail,
      issuer: "https://pino.cloudflareaccess.com",
      audience: ["bo"],
      expiresAt: 2_000_000_000,
    });
    expect(principal.userId).toBe(founder.founderUserId);
    await expect(access.authorizeSurfaceEntry(principal, "BO")).resolves.toBeUndefined();

    const rebound = await db.prepare(`
      SELECT provider_subject,bound_at FROM access_user_external_identities
      WHERE user_id=? AND provider='cloudflare_access'
    `).bind(founder.founderUserId).first<{ provider_subject: string | null; bound_at: string | null }>();
    expect(rebound?.provider_subject).toBe("cf-founder-production-reconcile");
    expect(rebound?.bound_at).toBeTruthy();
  });
});
