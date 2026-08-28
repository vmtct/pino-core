import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { PathProgramService } from "../src/modules/catalog/application/path-program-service";
import { SyllabusService } from "../src/modules/catalog/application/syllabus-service";
import { LearningSpaceService } from "../src/modules/delivery/application/learning-space-service";
import { RunningClassService } from "../src/modules/delivery/application/running-class-service";
import { SessionPrimarySyllabusResolver } from "../src/modules/delivery/application/session-primary-syllabus-resolver";
import { SessionService } from "../src/modules/delivery/application/session-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const context = () => createRequestContext("development");
const paths = new PathProgramService(db);
const syllabi = new SyllabusService(db);
const spaces = new LearningSpaceService(db);
const classes = new RunningClassService(db);
const sessions = new SessionService(db);
const resolver = new SessionPrimarySyllabusResolver(db);

describe("Syllabus delivery window authority", () => {
  it("enforces same-Path, non-overlapping, immutable delivery windows", async () => {
    const f = await fixture("guards");
    const otherPath = await paths.create(context(), { code: unique("other"), displayName: "Other" });
    const otherSyllabus = await syllabi.create(context(), { pathProgramId: otherPath.id, title: "Other" });
    const at = new Date().toISOString();
    await expect(windowInsert(f.pathId, otherSyllabus.id, "2026-08-24", "2026-08-31", at).run())
      .rejects.toThrow(/SYLLABUS_DELIVERY_PATH_MISMATCH/);

    const firstId = createCanonicalId<"syllabus_delivery_window">();
    await windowInsert(f.pathId, f.syllabusId, "2026-08-24", "2026-08-31", at, firstId).run();
    await expect(windowInsert(f.pathId, f.syllabusId, "2026-08-30", "2026-09-02", at).run())
      .rejects.toThrow(/SYLLABUS_DELIVERY_WINDOW_OVERLAP/);
    await expect(db.prepare(`UPDATE syllabus_delivery_windows SET starts_on_local_date='2026-08-25' WHERE id=?`).bind(firstId).run())
      .rejects.toThrow(/SYLLABUS_DELIVERY_WINDOW_IMMUTABLE/);
    await expect(db.prepare(`DELETE FROM syllabus_delivery_windows WHERE id=?`).bind(firstId).run())
      .rejects.toThrow(/SYLLABUS_DELIVERY_WINDOW_IMMUTABLE/);
  });

  it("resolves exact half-open windows and leaves the OFF gap unresolved", async () => {
    const f = await fixture("resolve");
    const second = await syllabi.create(context(), { pathProgramId: f.pathId, title: "Sequence 02" });
    const at = new Date().toISOString();
    await windowInsert(f.pathId, f.syllabusId, "2026-08-24", "2026-08-31", at).run();
    await windowInsert(f.pathId, second.id, "2026-09-07", "2026-09-14", at).run();

    expect(await resolver.resolve(f.pathId, "2026-08-30")).toBe(f.syllabusId);
    expect(await resolver.resolve(f.pathId, "2026-08-31")).toBeNull();
    expect(await resolver.resolve(f.pathId, "2026-09-06")).toBeNull();
    expect(await resolver.resolve(f.pathId, "2026-09-07")).toBe(second.id);
    expect(await resolver.resolve(f.pathId, "2026-09-14")).toBeNull();
  });

  it("auto-resolves a recurring Session while preserving explicit null and existing Session truth", async () => {
    const auto = await fixture("auto");
    const at = new Date().toISOString();
    await windowInsert(auto.pathId, auto.syllabusId, "2026-09-01", "2026-09-30", at).run();
    const made = await sessions.materializeRecurring(context(), materialize(auto, "2026-09-02", "a", "b"));
    expect(made.session?.primarySyllabusId).toBe(auto.syllabusId);

    const explicitNull = await fixture("explicit-null");
    await windowInsert(explicitNull.pathId, explicitNull.syllabusId, "2026-09-01", "2026-09-30", at).run();
    const noPrimary = await sessions.materializeRecurring(context(), {
      ...materialize(explicitNull, "2026-09-02", "c", "d"),
      primarySyllabusId: null,
    });
    expect(noPrimary.session?.primarySyllabusId).toBeNull();

    const existing = await fixture("existing");
    const before = await sessions.materializeRecurring(context(), materialize(existing, "2026-09-02", "e", "f"));
    expect(before.session?.primarySyllabusId).toBeNull();
    await windowInsert(existing.pathId, existing.syllabusId, "2026-09-01", "2026-09-30", at).run();
    const replay = await sessions.materializeRecurring(context(), materialize(existing, "2026-09-02", "1", "2"));
    expect(replay).toMatchObject({ outcome: "EXISTING", session: { id: before.session?.id, primarySyllabusId: null } });
  });
});

interface Fixture {
  centerId: ReturnType<typeof createCanonicalId<"center">>;
  userId: ReturnType<typeof createCanonicalId<"access_user">>;
  pathId: ReturnType<typeof createCanonicalId<"path_program">>;
  classId: ReturnType<typeof createCanonicalId<"running_class">>;
  syllabusId: ReturnType<typeof createCanonicalId<"syllabus">>;
}

async function fixture(prefix: string): Promise<Fixture> {
  const centerId = createCanonicalId<"center">();
  const userId = createCanonicalId<"access_user">();
  const at = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId, unique(prefix), prefix, at, at),
    db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(userId, at, at),
  ]);
  const path = await paths.create(context(), { code: unique(`${prefix}-path`), displayName: prefix });
  const space = await spaces.create(context(), { centerId, code: unique(`${prefix}-space`), displayName: "Studio", optimalConcurrentCapacity: 8, hardConcurrentCapacity: 12 });
  const runningClass = await classes.create(context(), { centerId, pathProgramId: path.id, learningSpaceId: space.id, operationalName: "Class", weekdayIso: 3, windowStartsLocal: "09:00", windowEndsLocal: "11:00", deliveryTopology: "FIXED_COHORT", defaultParticipationMinutes: null, optimalConcurrentCapacity: 8, hardConcurrentCapacity: 12 });
  const syllabus = await syllabi.create(context(), { pathProgramId: path.id, title: "Sequence 01" });
  return { centerId, userId, pathId: path.id, classId: runningClass.id, syllabusId: syllabus.id };
}

function windowInsert(pathId: string, syllabusId: string, start: string, end: string, at: string, id = createCanonicalId<"syllabus_delivery_window">()) {
  return db.prepare(
    `INSERT INTO syllabus_delivery_windows(id,path_program_id,syllabus_id,starts_on_local_date,ends_before_local_date,provenance_json,status,version,created_at,updated_at)
     VALUES(?,?,?,?,?,'{}','ACTIVE',1,?,?)`,
  ).bind(id, pathId, syllabusId, start, end, at, at);
}

function materialize(f: Fixture, localDate: string, key: string, fingerprint: string) {
  return {
    runningClassId: f.classId,
    localDate,
    asOfEffectiveInstant: "2026-09-01T00:00:00.000Z",
    createdByUserId: f.userId,
    idempotencyKeyHash: key.repeat(64).slice(0, 64),
    requestFingerprint: fingerprint.repeat(64).slice(0, 64),
  };
}

function unique(prefix: string) {
  return `${prefix}-${createCanonicalId().slice(-8)}`.toLowerCase();
}
