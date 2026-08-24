import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const createdAt = "2026-08-01T00:00:00.000Z";

interface Fixture {
  user: CanonicalId<"access_user">;
  center: CanonicalId<"center">;
  path: CanonicalId<"path_program">;
  syllabus: CanonicalId<"syllabus">;
  session: CanonicalId<"session">;
  listing: CanonicalId<"open_studio_listing">;
}

describe("F1C1 public Open Studio discovery", () => {
  it("shows only PUBLISHED Listings through an explicit minimized DTO without read mutations", async () => {
    const published = await fixture("published");
    const draft = await fixture("draft", { status: "DRAFT" });
    const closed = await fixture("closed", { status: "CLOSED" });
    const cancelled = await fixture("cancelled", { status: "CANCELLED" });
    const before = await counts(["audit_events", "command_receipts"]);

    const response = await SELF.fetch("https://core.test/v1/open-studio/listings");
    const body = await response.json<{ data: Array<Record<string, unknown>> }>();

    expect(response.status).toBe(200);
    expect(body.data.map(({ id }) => id)).toContain(published.listing);
    expect(body.data.map(({ id }) => id)).not.toEqual(expect.arrayContaining([draft.listing, closed.listing, cancelled.listing]));
    const dto = body.data.find(({ id }) => id === published.listing)!;
    expect(Object.keys(dto).sort()).toEqual([
      "bookable", "bookingWindow", "center", "experienceType", "id", "path", "session", "specialtyModuleId", "syllabus",
    ]);
    expect(dto).not.toHaveProperty("policyVersionId");
    expect(dto).not.toHaveProperty("capacity");
    expect(await counts(["audit_events", "command_receipts"])).toEqual(before);
  });

  it("applies PUBLISHED-only visibility to detail and uses canonical not-found behavior", async () => {
    const published = await fixture("detail");
    const hidden = await fixture("hidden", { status: "DRAFT" });
    const visible = await SELF.fetch(`https://core.test/v1/open-studio/listings/${published.listing}`);
    const invisible = await SELF.fetch(`https://core.test/v1/open-studio/listings/${hidden.listing}`);
    expect(visible.status).toBe(200);
    expect((await visible.json<{ data: { id: string } }>()).data.id).toBe(published.listing);
    expect(invisible.status).toBe(404);
    await expect(invisible.json()).resolves.toMatchObject({ error: { code: "PLATFORM_NOT_FOUND" } });
  });
});

describe("F1C1 anonymous public acquisition", () => {
  it("confirms exactly one Registration with anonymous audit provenance and no identity or Pass promotion", async () => {
    const f = await fixture("success", { policy: policy() });
    const protectedBefore = await counts([
      "access_users", "student_profiles", "parent_users", "guardian_relationships", "house_memberships",
      "open_studio_passes", "open_studio_pass_claims", "session_participations", "attendance_records", "classroom_diaries",
    ]);
    const response = await acquire(f, "success-key");
    const body = await response.json<{ data: { registrationId: string; status: string; listing: { id: string }; session: { id: string } } }>();

    expect(response.status).toBe(201);
    expect(body.data).toMatchObject({ status: "CONFIRMED", listing: { id: f.listing }, session: { id: f.session } });
    expect(Object.keys(body.data).sort()).toEqual(["listing", "registrationId", "session", "status"]);
    expect(await db.prepare("SELECT source_type,status,confirmed_by_user_id,birth_day,birth_precision FROM registrations WHERE id=?")
      .bind(body.data.registrationId).first()).toEqual({
      source_type: "PUBLIC_ACQUISITION", status: "CONFIRMED", confirmed_by_user_id: null, birth_day: null, birth_precision: "YEAR_MONTH",
    });
    expect(await db.prepare("SELECT actor_type,actor_id,subject_type,subject_id FROM audit_events WHERE action='open_studio.public_acquisition_admitted' AND subject_id=?")
      .bind(body.data.registrationId).first()).toEqual({
      actor_type: "public_anonymous", actor_id: null, subject_type: "registration", subject_id: body.data.registrationId,
    });
    expect(await countWhere("command_receipts", "subject_id", body.data.registrationId)).toBe(1);
    expect(await counts(Object.keys(protectedBefore))).toEqual(protectedBefore);
  });

  it("preserves FULL_DATE exactly and rejects invalid DOB shapes without inventing a day", async () => {
    const full = await fixture("full-date", { policy: policy() });
    const accepted = await acquire(full, "full-date", { birthPrecision: "FULL_DATE", birthDay: 14, contactValue: "full@example.com" });
    const id = (await accepted.json<{ data: { registrationId: string } }>()).data.registrationId;
    expect(accepted.status).toBe(201);
    expect(await db.prepare("SELECT birth_year,birth_month,birth_day,birth_precision FROM registrations WHERE id=?").bind(id).first())
      .toEqual({ birth_year: 2018, birth_month: 6, birth_day: 14, birth_precision: "FULL_DATE" });

    const missingDay = await acquire(full, "missing-day", { birthPrecision: "FULL_DATE", birthDay: null, contactValue: "missing@example.com" });
    const fakeDay = await acquire(full, "fake-day", { birthPrecision: "YEAR_MONTH", birthDay: 1, contactValue: "fake@example.com" });
    const invalidPrecision = await acquire(full, "bad-precision", { birthPrecision: "APPROXIMATE", contactValue: "bad@example.com" });
    expect([missingDay.status, fakeDay.status, invalidPrecision.status]).toEqual([400, 400, 400]);
  });

  it("converges exact replay and rejects changed material input with the same key", async () => {
    const f = await fixture("replay", { policy: policy() });
    const first = await acquire(f, "same-key");
    const firstBody = await first.json<{ data: { registrationId: string } }>();
    const afterFirst = await counts(["registrations", "audit_events", "command_receipts"]);
    const replayed = await acquire(f, "same-key");
    const changed = await acquire(f, "same-key", { contactValue: "changed@example.com" });

    expect(first.status).toBe(201);
    expect(replayed.status).toBe(201);
    expect((await replayed.json<{ data: { registrationId: string } }>()).data.registrationId).toBe(firstBody.data.registrationId);
    expect(await counts(["registrations", "audit_events", "command_receipts"])).toEqual(afterFirst);
    expect(changed.status).toBe(409);
    await expect(changed.json()).resolves.toMatchObject({ error: { code: "PLATFORM_CONFLICT" } });
  });

  it("fails explicitly for missing, disabled, and disallowed Policy while allowing GLOBAL fallback", async () => {
    const missing = await fixture("missing-policy");
    const missingResult = await acquire(missing, "missing");
    expect(missingResult.status).toBe(503);
    const disabled = await fixture("disabled", { policy: policy({ enabled: false }) });
    const disallowed = await fixture("disallowed", { policy: policy({ allowedExperienceTypes: ["CAO_CAP"] }) });
    const fallback = await fixture("fallback");
    await seedPolicy(fallback.user, null, policy(), "GLOBAL");

    const results = await Promise.all([
      acquire(disabled, "disabled"), acquire(disallowed, "disallowed"), acquire(fallback, "fallback"),
    ]);
    expect(results.map(({ status }) => status)).toEqual([409, 409, 201]);
  });

  it("enforces normalized-contact and per-Session policy caps without identity disclosure", async () => {
    const contact = await fixture("contact-cap", { policy: policy({ maxActiveRegistrationsPerContact: 1 }) });
    expect((await acquire(contact, "contact-first", { contactValue: "Case@Example.COM" })).status).toBe(201);
    const contactDenied = await acquire(contact, "contact-second", { contactValue: "case@example.com" });
    expect(contactDenied.status).toBe(409);
    const contactError = await contactDenied.json<{ error: Record<string, unknown> }>();
    expect(contactError.error).toMatchObject({ code: "OPEN_STUDIO_PUBLIC_ACQUISITION_NOT_ALLOWED" });
    expect(JSON.stringify(contactError)).not.toContain("Parent");
    expect(JSON.stringify(contactError)).not.toContain("Student");

    const session = await fixture("session-cap", { policy: policy({ maxActiveRegistrationsPerSession: 1 }) });
    expect((await acquire(session, "session-first", { contactValue: "first@example.com" })).status).toBe(201);
    expect((await acquire(session, "session-second", { contactValue: "second@example.com" })).status).toBe(409);

    const window = await fixture("active-window", { policy: policy({ maxActiveRegistrationsPerContact: 1, activeWindowDays: 1 }) });
    const old = await acquire(window, "window-old", { contactValue: "window@example.com" });
    const oldId = (await old.json<{ data: { registrationId: string } }>()).data.registrationId;
    await db.prepare("UPDATE registrations SET created_at='2020-01-01T00:00:00.000Z',version=version+1 WHERE id=?").bind(oldId).run();
    expect((await acquire(window, "window-current", { contactValue: "window@example.com" })).status).toBe(201);
  });

  it("keeps final-seat admission atomic under concurrent anonymous requests", async () => {
    const f = await fixture("capacity", { policy: policy(), hardCapacity: 1 });
    const before = await counts(["audit_events", "command_receipts"]);
    const [left, right] = await Promise.all([
      acquire(f, "capacity-left", { contactValue: "left@example.com" }),
      acquire(f, "capacity-right", { contactValue: "right@example.com" }),
    ]);
    expect([left.status, right.status].sort()).toEqual([201, 409]);
    expect(await db.prepare("SELECT count(*) count FROM registrations WHERE session_id=? AND status='CONFIRMED'").bind(f.session).first())
      .toEqual({ count: 1 });
    const after = await counts(["audit_events", "command_receipts"]);
    expect(after.audit_events! - before.audit_events!).toBe(3);
    expect(after.command_receipts! - before.command_receipts!).toBe(1);
  });

  it("rejects caller authority fields and leaves private/member surfaces unavailable", async () => {
    const f = await fixture("boundary", { policy: policy() });
    const forged = await acquire(f, "forged", { actorUserId: f.user });
    expect(forged.status).toBe(400);
    for (const path of ["/v1/team/access", "/v1/open-studio/passes", "/v1/member-content"]) {
      const response = await SELF.fetch(`https://core.test${path}`);
      expect([403, 404, 503]).toContain(response.status);
    }
  });
});

async function fixture(
  seed: string,
  options: { status?: "DRAFT" | "PUBLISHED" | "CLOSED" | "CANCELLED"; policy?: ReturnType<typeof policy>; hardCapacity?: number } = {},
): Promise<Fixture> {
  const user = createCanonicalId<"access_user">();
  const center = createCanonicalId<"center">();
  const path = createCanonicalId<"path_program">();
  const syllabus = createCanonicalId<"syllabus">();
  const session = createCanonicalId<"session">();
  const listing = createCanonicalId<"open_studio_listing">();
  const learningSpace = options.hardCapacity === undefined ? null : createCanonicalId<"learning_space">();
  const suffix = createCanonicalId().slice(-8);
  const status = options.status ?? "PUBLISHED";
  await db.batch([
    db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(user, createdAt, createdAt),
    db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
      .bind(center, `${seed}-${suffix}`.toLowerCase(), `Center ${seed}`, createdAt, createdAt),
    db.prepare("INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)")
      .bind(path, `${seed}-path-${suffix}`.toLowerCase(), `Path ${seed}`, createdAt, createdAt),
    ...(learningSpace ? [db.prepare("INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,?,'ACTIVE',1,?,?)")
      .bind(learningSpace, center, `${seed}-space-${suffix}`.toLowerCase(), `Space ${seed}`, options.hardCapacity, options.hardCapacity, createdAt, createdAt)] : []),
    db.prepare("INSERT INTO syllabi(id,path_program_id,title,publication_status,sort_order,version,created_at,updated_at) VALUES(?,?,?,'PUBLISHED',0,1,?,?)")
      .bind(syllabus, path, `Syllabus ${seed}`, createdAt, createdAt),
    db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,learning_space_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,calendar_provenance_json,status,version,created_by_user_id,created_at,updated_at,learning_space_optimal_concurrent_capacity,learning_space_hard_concurrent_capacity)
      VALUES(?,?,?,?,'2099-09-02','2099-09-02T18:00','2099-09-02T20:00','2099-09-02T11:00:00.000Z','2099-09-02T13:00:00.000Z','Asia/Ho_Chi_Minh','[]','SCHEDULED',1,?,?,?,?,?)`)
      .bind(session, center, path, learningSpace, user, createdAt, createdAt, options.hardCapacity ?? null, options.hardCapacity ?? null),
  ]);
  await db.prepare(`INSERT INTO open_studio_listings(id,session_id,syllabus_id,experience_type,status,published_at,closed_at,cancelled_at,created_at,updated_at,version)
    VALUES(?,?,?,'KHAM_PHA',?,?,?,?,?,?,?)`).bind(
      listing, session, syllabus, status,
      status === "DRAFT" ? null : createdAt,
      status === "CLOSED" ? createdAt : null,
      status === "CANCELLED" ? createdAt : null,
      createdAt, createdAt, status === "DRAFT" ? 1 : 2,
    ).run();
  if (options.policy) await seedPolicy(user, center, options.policy);
  return { user, center, path, syllabus, session, listing };
}

function policy(overrides: Partial<{ enabled: boolean; allowedExperienceTypes: string[]; maxActiveRegistrationsPerContact: number; maxActiveRegistrationsPerSession: number; activeWindowDays: number }> = {}) {
  return {
    enabled: true,
    allowedExperienceTypes: ["KHAM_PHA"],
    maxActiveRegistrationsPerContact: 10,
    maxActiveRegistrationsPerSession: 50,
    activeWindowDays: 30,
    ...overrides,
  };
}

async function seedPolicy(user: CanonicalId<"access_user">, center: CanonicalId<"center"> | null, value: ReturnType<typeof policy>, targetType = "CENTER") {
  const stream = createCanonicalId<"policy_stream">();
  await db.batch([
    db.prepare("INSERT INTO policy_streams(id,domain,policy_key,target_type,target_id,revision,created_at,created_by_user_id) VALUES(?,'open_studio','public_acquisition.v1',?,?,1,?,?)")
      .bind(stream, targetType, center, createdAt, user),
    db.prepare("INSERT INTO policy_versions(id,stream_id,version,stored_state,effective_from,payload_json,created_by_user_id,created_at,change_reason,publish_mutation_id) VALUES(?,?,1,'PUBLISHED','2020-01-01T00:00:00.000Z',?,?,?,'test',?)")
      .bind(createCanonicalId<"policy_version">(), stream, JSON.stringify(value), user, createdAt, createCanonicalId()),
  ]);
}

async function acquire(f: Fixture, key: string, overrides: Record<string, unknown> = {}): Promise<Response> {
  return await SELF.fetch("https://core.test/v1/open-studio/public-acquisitions", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify({
      listingId: f.listing,
      displayName: "Public learner",
      birthYear: 2018,
      birthMonth: 6,
      birthDay: null,
      birthPrecision: "YEAR_MONTH",
      guardianDisplayName: null,
      contactType: "EMAIL",
      contactValue: `${key}@example.com`,
      ...overrides,
    }),
  });
}

async function countWhere(table: string, column: string, value: string): Promise<number> {
  return Number((await db.prepare(`SELECT count(*) count FROM ${table} WHERE ${column}=?`).bind(value).first<{ count: number }>())?.count ?? 0);
}

async function counts(tables: string[]): Promise<Record<string, number>> {
  const result: Record<string, number> = {};
  for (const table of tables) {
    const row = await db.prepare(`SELECT count(*) count FROM ${table}`).first<{ count: number }>();
    result[table] = Number(row?.count ?? 0);
  }
  return result;
}
