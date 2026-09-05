import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { executeFounderRequest } from "../src/transport/founder/founder-transport";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const actor = { actorType: "founder" as const, subject: "founder-mirror-test" };

describe("Founder Mirror projection", () => {
  it("keeps mirror routes private from public HTTP", async () => {
    const response = await SELF.fetch("https://core.test/mirror/personas?kind=learner");
    expect(response.status).toBe(404);
  });

  it("projects searchable learner and staff identities without private records", async () => {
    const learnerId = createCanonicalId<"student_profile">();
    const staffId = createCanonicalId<"staff_member">();
    const at = "2026-09-04T12:00:00.000Z";
    await env.DB.prepare(`INSERT INTO student_profiles
      (id,display_name,birth_year,birth_month,birth_day,birth_precision,status,source_registration_id,created_at,updated_at,version)
      VALUES(?1,'Mirror Learner',NULL,NULL,NULL,'UNKNOWN','ACTIVE',NULL,?2,?2,1)`).bind(learnerId, at).run();
    await env.DB.prepare(`INSERT INTO workforce_staff_members
      (id,display_label,status,created_at,updated_at)
      VALUES(?1,'Mirror Staff','active',?2,?2)`).bind(staffId, at).run();

    const learners = await executeFounderRequest(env, {
      method: "GET", path: "mirror/personas", body: { kind: "learner", query: "Mirror" },
    }, actor);
    const staff = await executeFounderRequest(env, {
      method: "GET", path: "mirror/personas", body: { kind: "staff", query: "Mirror" },
    }, actor);

    expect(learners.status).toBe(200);
    expect(staff.status).toBe(200);
    expect(learners.body).toMatchObject({ data: [{ id: learnerId, kind: "learner", displayName: "Mirror Learner" }] });
    expect(staff.body).toMatchObject({ data: [{ id: staffId, kind: "staff", displayName: "Mirror Staff" }] });
    expect(JSON.stringify(learners.body)).not.toContain("birth_year");
  });

  it("hydrates learner operational aggregates without exposing PII", async () => {
    const learnerId = createCanonicalId<"student_profile">();
    const at = "2026-09-04T12:30:00.000Z";
    await env.DB.prepare(`INSERT INTO student_profiles
      (id,display_name,birth_year,birth_month,birth_day,birth_precision,status,source_registration_id,created_at,updated_at,version)
      VALUES(?1,'Snapshot Learner',NULL,NULL,NULL,'UNKNOWN','ACTIVE',NULL,?2,?2,1)`).bind(learnerId, at).run();
    const response = await executeFounderRequest(env, {
      method: "GET", path: `mirror/personas/learner/${learnerId}`,
    }, actor);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      data: { id: learnerId, kind: "learner", displayName: "Snapshot Learner", aggregates: { visitCount: 0, companions: 0, energySeeds: 0 } },
    });
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain("birth");
    expect(serialized).not.toContain("guardian");

    const pinoria = await executeFounderRequest(env, {
      method: "GET", path: `mirror/personas/learner/${learnerId}/pinoria`,
    }, actor);
    expect(pinoria.status).toBe(200);
    expect(pinoria.body).toMatchObject({
      data: { fruitBalance: 0, waterSigil: null, operationContext: { visitState: "NONE", openVisit: null }, companions: [] },
    });
  });
});
