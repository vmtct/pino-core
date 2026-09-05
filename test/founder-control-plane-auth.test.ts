import { createExecutionContext, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { FounderControlPlane } from "../src/index";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import type { VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const at = "2026-09-05T14:00:00.000Z";

function identity(subject: string, email: string): VerifiedAccessIdentity {
  return { provider: "cloudflare_access", subject, email, issuer: "https://pino.cloudflareaccess.com", audience: ["team"], expiresAt: 2_000_000_000 };
}

async function bindExternalIdentity(userId: string, subject: string, email: string) {
  await db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)`)
    .bind(createCanonicalId(), userId, subject, email, at, at).run();
}

describe("FounderControlPlane Cloudflare compatibility authorization", () => {
  it("resolves verified identity to the canonical active GLOBAL Founder before privileged execution", async () => {
    const founder = await ensureFounderBootstrap(db, createRequestContext("development"), "founder-bridge@pino.invalid");
    await bindExternalIdentity(founder.founderUserId, "cf-founder-bridge", founder.normalizedEmail);
    const plane = new FounderControlPlane(createExecutionContext(), env);
    const response = await plane.execute({ method: "GET", path: "pinoria/companions/species" }, identity("cf-founder-bridge", founder.normalizedEmail));
    expect(response.status).toBe(200);
  });

  it("denies a verified Cloudflare identity without canonical Founder authority", async () => {
    const userId = createCanonicalId<"access_user">();
    const email = "non-founder-bridge@pino.invalid";
    await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId, at, at).run();
    await bindExternalIdentity(userId, "cf-non-founder-bridge", email);
    const plane = new FounderControlPlane(createExecutionContext(), env);
    await expect(plane.execute({ method: "GET", path: "pinoria/companions/species" }, identity("cf-non-founder-bridge", email)))
      .rejects.toThrow("FOUNDER_AUTH_REQUIRED");
  });
});
