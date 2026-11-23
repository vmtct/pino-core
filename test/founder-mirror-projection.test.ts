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
    await seedPersonBackedStudent(learnerId, "Mirror Learner", at);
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
    await seedPersonBackedStudent(learnerId, "Snapshot Learner", at);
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

  it("treats LIKE wildcards literally and rejects oversized search input", async () => {
    const at = "2026-09-04T13:00:00.000Z";
    const percentId = createCanonicalId<"student_profile">();
    const underscoreId = createCanonicalId<"student_profile">();
    const ordinaryId = createCanonicalId<"student_profile">();
    await seedPersonBackedStudent(percentId, "Literal % Mirror", at);
    await seedPersonBackedStudent(underscoreId, "Literal _ Mirror", at);
    await seedPersonBackedStudent(ordinaryId, "Literal X Mirror", at);

    const percent = await executeFounderRequest(env, { method: "GET", path: "mirror/personas", body: { kind: "learner", query: "%" } }, actor);
    const underscore = await executeFounderRequest(env, { method: "GET", path: "mirror/personas", body: { kind: "learner", query: "_" } }, actor);
    expect(percent).toMatchObject({ status: 200, body: { data: [{ id: percentId }] } });
    expect(underscore).toMatchObject({ status: 200, body: { data: [{ id: underscoreId }] } });

    const oversized = await executeFounderRequest(env, { method: "GET", path: "mirror/personas", body: { kind: "learner", query: "x".repeat(121) } }, actor);
    expect(oversized).toMatchObject({ status: 400, body: { error: { code: "PLATFORM_INVALID_INPUT" } } });
  });

  it("caps search at 100 rows with canonical-ID tie breaking", async () => {
    const at = "2026-09-04T13:10:00.000Z";
    const ids = Array.from({ length: 105 }, () => createCanonicalId<"student_profile">());
    for (let index = 0; index < ids.length; index += 30) {
      await env.DB.batch(ids.slice(index, index + 30).flatMap((id) => personBackedStudentStatements(id, "Cap Tie Mirror", at)));
    }
    const response = await executeFounderRequest(env, { method: "GET", path: "mirror/personas", body: { kind: "learner", query: "Cap Tie Mirror", limit: 1000 } }, actor);
    expect(response.status).toBe(200);
    const rows = (response.body as { data: Array<{ id: string }> }).data;
    expect(rows).toHaveLength(100);
    expect(rows.map((row) => row.id)).toEqual([...ids].sort().slice(0, 100));
  });

  it("rejects invalid persona selectors and canonical IDs", async () => {
    const invalidKind = await executeFounderRequest(env, { method: "GET", path: "mirror/personas", body: { kind: "robot", query: "Mirror" } }, actor);
    const invalidId = await executeFounderRequest(env, { method: "GET", path: "mirror/personas/learner/not-a-uuid" }, actor);
    const wrongUuidVersion = await executeFounderRequest(env, { method: "GET", path: "mirror/personas/staff/00000000-0000-4000-8000-000000000000" }, actor);
    const invalidPinoriaId = await executeFounderRequest(env, { method: "GET", path: "mirror/personas/learner/not-a-uuid/pinoria" }, actor);
    for (const response of [invalidKind, invalidId, wrongUuidVersion, invalidPinoriaId]) {
      expect(response).toMatchObject({ status: 400, body: { error: { code: "PLATFORM_INVALID_INPUT" } } });
    }
  });

  it("hydrates staff snapshots without exposing staff PII", async () => {
    const staffId = createCanonicalId<"staff_member">();
    const personId = createCanonicalId<"person">();
    const at = "2026-09-04T13:20:00.000Z";
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,government_id,legal_address,created_at,updated_at)
        VALUES(?,'Snapshot Mirror Staff','active','mirror-secret@pino.invalid','012345678901','Private address',?,?)`).bind(staffId, at, at),
      env.DB.prepare(`INSERT INTO persons(id,full_name,mobile,created_at,updated_at,version) VALUES(?,?,?, ?,?,1)`).bind(personId, "Snapshot Mirror Staff", "+84900000000", at, at),
      env.DB.prepare(`INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'STAFF_PINORIA_PROVISIONING',?)`).bind(staffId, personId, at),
    ]);
    const response = await executeFounderRequest(env, { method: "GET", path: `mirror/personas/staff/${staffId}` }, actor);
    expect(response).toMatchObject({ status: 200, body: { data: { id: staffId, kind: "staff", displayName: "Snapshot Mirror Staff", aggregates: { activeAssignments: 0 } } } });
    const serialized = JSON.stringify(response.body);
    for (const sensitive of ["mirror-secret@pino.invalid", "+84900000000", "012345678901", "Private address", "government_id", "mobile", "email"]) {
      expect(serialized).not.toContain(sensitive);
    }
  });

});

function personBackedStudentStatements(studentProfileId: string, fullName: string, at: string) {
  const personId = createCanonicalId<"person">();
  return [
    env.DB.prepare(`INSERT INTO student_profiles(id,status,source_registration_id,created_at,updated_at,version) VALUES(?,'ACTIVE',NULL,?,?,1)`).bind(studentProfileId, at, at),
    env.DB.prepare(`INSERT INTO persons(id,full_name,created_at,updated_at,version) VALUES(?,?,?, ?,1)`).bind(personId, fullName, at, at),
    env.DB.prepare(`INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)`).bind(studentProfileId, personId, at),
  ];
}

async function seedPersonBackedStudent(studentProfileId: string, fullName: string, at: string): Promise<void> {
  await env.DB.batch(personBackedStudentStatements(studentProfileId, fullName, at));
}
