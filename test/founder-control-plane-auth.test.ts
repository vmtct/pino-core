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

    // PAP-1219: the real Founder service entrypoint (not just a mocked dispatcher)
    // admits the same Diary IDs across Centers, with a server-side Center filter.
    const firstDiaryId = createCanonicalId<"learning_path_diary">();
    const secondDiaryId = createCanonicalId<"learning_path_diary">();
    const firstCenterId = createCanonicalId<"center">();
    const secondCenterId = createCanonicalId<"center">();
    const insert = db.prepare(`
      INSERT INTO learning_path_diaries(
        id, center_id, student_id, teaching_context_key, path_key,
        registered_at, registered_by_user_id, created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?)
    `);
    await insert.bind(firstDiaryId, firstCenterId, createCanonicalId<"student">(),
      "class:2026-10-30", "ART", at, founder.founderUserId, at, at).run();
    await insert.bind(secondDiaryId, secondCenterId, createCanonicalId<"student">(),
      "class:2026-10-30", "ART", at, founder.founderUserId, at, at).run();
    const all = await plane.execute({method: "GET", path: "learning/path-diaries", body: {limit: 100}},
      identity("cf-founder-bridge", founder.normalizedEmail));
    expect(all.status).toBe(200);
    const global = all.body as {data:{diaries:Array<{id:string;centerId:string}>}};
    expect(global.data.diaries.some((diary) => diary.id === firstDiaryId && diary.centerId === firstCenterId)).toBe(true);
    expect(global.data.diaries.some((diary) => diary.id === secondDiaryId && diary.centerId === secondCenterId)).toBe(true);
    const scoped = await plane.execute({method: "GET", path: "learning/path-diaries",
      body: {centerId: secondCenterId, localDate:"2026-10-30"}},
      identity("cf-founder-bridge", founder.normalizedEmail));
    expect(scoped.status).toBe(200);
    const filtered = scoped.body as {data:{diaries:Array<{id:string;centerId:string}>}};
    expect(filtered.data.diaries.some((diary) => diary.id === secondDiaryId)).toBe(true);
    expect(filtered.data.diaries.some((diary) => diary.id === firstDiaryId)).toBe(false);
    const detail = await plane.execute({method:"GET",path:`learning/path-diaries/${firstDiaryId}`},
      identity("cf-founder-bridge", founder.normalizedEmail));
    expect((detail.body as {data:{id:string;centerId:string}}).data).toMatchObject({
      id:firstDiaryId,centerId:firstCenterId,
    });
    // PAP-1219: invalid reads and write attempts must remain typed HTTP responses,
    // never an uncaught Worker service exception or a second Diary writer.
    const badFilter = await plane.execute({method: "GET", path: "learning/path-diaries",
      body: {localDate: "2026-02-30"}}, identity("cf-founder-bridge", founder.normalizedEmail));
    expect(badFilter.status).toBe(400);
    expect((badFilter.body as {error:{requestId:string}}).error.requestId).toBe(badFilter.requestId);
    const write = await plane.execute({method: "POST", path: "learning/path-diaries", body: {}},
      identity("cf-founder-bridge", founder.normalizedEmail));
    expect(write.status).toBe(405);
    const missing = await plane.execute({method: "GET",
      path: `learning/path-diaries/${createCanonicalId<"learning_path_diary">()}`},
      identity("cf-founder-bridge", founder.normalizedEmail));
    expect(missing.status).toBe(404);
  }, 30000);

  it("denies a verified Cloudflare identity without canonical Founder authority", async () => {
    const userId = createCanonicalId<"access_user">();
    const email = "non-founder-bridge@pino.invalid";
    await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId, at, at).run();
    await bindExternalIdentity(userId, "cf-non-founder-bridge", email);
    const plane = new FounderControlPlane(createExecutionContext(), env);
    await expect(plane.execute({ method: "GET", path: "pinoria/companions/species" }, identity("cf-non-founder-bridge", email)))
      .rejects.toThrow("FOUNDER_AUTH_REQUIRED");
    await expect(plane.execute({method: "GET", path: "learning/path-diaries", body: {}}, identity("cf-non-founder-bridge", email)))
      .rejects.toThrow("FOUNDER_AUTH_REQUIRED");
  });
});
