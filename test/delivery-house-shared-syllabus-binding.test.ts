import "./helpers/enable-legacy-person-actor-fixture-views";
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { SessionService } from "../src/modules/delivery/application/session-service";
import { SessionSharedSyllabusBindingService } from "../src/modules/delivery/application/session-shared-syllabus-binding-service";
import type { LearningSyllabusVersionId } from "../src/modules/catalog/domain/shared-learning-syllabus";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const at = "2026-09-05T00:00:00.000Z";
const context = () => createRequestContext("development");
const binding = new SessionSharedSyllabusBindingService(db, () => new Date(at));
const sessions = new SessionService(db, undefined, () => new Date(at));

describe("PLT-DELIVERY F2 House shared Syllabus binding", () => {
  it("projects every compatible published version without inferring a current latest binding", async () => {
    const f = await fixture("projection");
    const shared = await learningSyllabus("HOUSE_PATH", f.pathId, "projection", ["PUBLISHED", "PUBLISHED", "DRAFT"]);
    const other = await fixture("projection-other");
    await learningSyllabus("HOUSE_PATH", other.pathId, "projection-other", ["PUBLISHED"]);

    const projected = await binding.project(f.sessionId);
    expect(projected).toMatchObject({
      sessionId: f.sessionId,
      pathProgramId: f.pathId,
      bindingState: "UNBOUND",
      learningSyllabusVersionId: null,
      current: null,
      hasParticipation: false,
    });
    expect(projected.candidates.map((value) => value.learningSyllabusVersionId)).toEqual([
      shared.versions[1]!,
      shared.versions[0]!,
    ]);
  });

  it("binds an exact direct-Path published version, preserves legacy primary Syllabus, audits once, and replays once", async () => {
    const f = await fixture("direct", true);
    const shared = await learningSyllabus("HOUSE_PATH", f.pathId, "direct", ["PUBLISHED"]);
    const input = bindInput(shared.versions[0]!, 1, "a", "b");
    const first = await binding.bind(context(), f.sessionId, input);
    const replay = await binding.bind(context(), f.sessionId, input);

    expect(replay).toEqual(first);
    expect(first).toMatchObject({
      sessionId: f.sessionId,
      previousLearningSyllabusVersionId: null,
      learningSyllabusVersionId: shared.versions[0]!,
      sessionVersion: 2,
      owner: { type: "HOUSE_PATH", id: f.pathId },
      correctionReason: null,
    });
    expect(await sessions.get(f.sessionId)).toMatchObject({
      learningSyllabusVersionId: shared.versions[0]!,
      primarySyllabusId: f.primarySyllabusId,
      version: 2,
    });
    expect(await count("audit_events", "subject_id", f.sessionId, "action", "delivery.session_shared_syllabus_bound")).toBe(1);
    expect(await count("command_receipts", "subject_id", f.sessionId, "command_scope", "delivery.session.shared_syllabus.bind")).toBe(1);

    await expect(binding.bind(context(), f.sessionId, { ...input, requestFingerprint: hex("c") })).rejects.toMatchObject({
      code: "SESSION_SYLLABUS_IDEMPOTENCY_CONFLICT",
    });
  });

  it("requires a bounded correction reason and keeps the originally bound historical version exact", async () => {
    const f = await fixture("correction");
    const shared = await learningSyllabus("HOUSE_PATH", f.pathId, "correction", ["PUBLISHED", "PUBLISHED"]);
    await binding.bind(context(), f.sessionId, bindInput(shared.versions[0]!, 1, "d", "e"));

    await expect(binding.bind(context(), f.sessionId, bindInput(shared.versions[1]!, 2, "f", "1"))).rejects.toMatchObject({
      code: "PLATFORM_INVALID_INPUT",
    });
    expect((await sessions.get(f.sessionId))?.learningSyllabusVersionId).toBe(shared.versions[0]!);

    const changed = await binding.bind(context(), f.sessionId, {
      ...bindInput(shared.versions[1]!, 2, "2", "3"),
      correctionReason: "Use the corrected lesson publication",
    });
    expect(changed).toMatchObject({
      previousLearningSyllabusVersionId: shared.versions[0]!,
      learningSyllabusVersionId: shared.versions[1]!,
      sessionVersion: 3,
      correctionReason: "Use the corrected lesson publication",
    });
  });

  it("binds canonical mapped House curriculum versions to either Little Piner Path", async () => {
    const ownerId = createCanonicalId<"learning_curriculum_owner">();
    const left = await fixture("lp-left");
    const right = await fixture("lp-right");
    await db.prepare(`INSERT INTO learning_curriculum_owners(id,code,lifecycle,created_at,updated_at) VALUES(?,?,'ACTIVE',?,?)`)
      .bind(ownerId, unique("lp-owner"), at, at).run();
    await db.batch([
      db.prepare(`INSERT INTO learning_curriculum_path_mappings(path_program_id,curriculum_owner_id,created_at) VALUES(?,?,?)`).bind(left.pathId, ownerId, at),
      db.prepare(`INSERT INTO learning_curriculum_path_mappings(path_program_id,curriculum_owner_id,created_at) VALUES(?,?,?)`).bind(right.pathId, ownerId, at),
    ]);
    const shared = await learningSyllabus("HOUSE_CURRICULUM", ownerId, "lp", ["PUBLISHED"]);

    const [leftResult, rightResult] = await Promise.all([
      binding.bind(context(), left.sessionId, bindInput(shared.versions[0]!, 1, "4", "5")),
      binding.bind(context(), right.sessionId, bindInput(shared.versions[0]!, 1, "6", "7")),
    ]);
    expect(leftResult.owner).toEqual({ type: "HOUSE_CURRICULUM", id: ownerId });
    expect(rightResult.owner).toEqual({ type: "HOUSE_CURRICULUM", id: ownerId });
  });

  it("fails closed for unknown, draft, archived, cross-Path, TOPPI_PROGRAM, and unmapped curriculum versions", async () => {
    const f = await fixture("invalid");
    const other = await fixture("invalid-other");
    const draft = await learningSyllabus("HOUSE_PATH", f.pathId, "draft", ["DRAFT"]);
    const cross = await learningSyllabus("HOUSE_PATH", other.pathId, "cross", ["PUBLISHED"]);
    const toppi = await learningSyllabus("TOPPI_PROGRAM", createCanonicalId<"toppi_program">(), "toppi", ["PUBLISHED"]);
    const ownerId = createCanonicalId<"learning_curriculum_owner">();
    await db.prepare(`INSERT INTO learning_curriculum_owners(id,code,lifecycle,created_at,updated_at) VALUES(?,?,'ACTIVE',?,?)`)
      .bind(ownerId, unique("unmapped-owner"), at, at).run();
    const unmapped = await learningSyllabus("HOUSE_CURRICULUM", ownerId, "unmapped", ["PUBLISHED"]);
    const archived = await learningSyllabus("HOUSE_PATH", f.pathId, "archived", ["PUBLISHED"]);
    await db.prepare(`UPDATE learning_syllabi SET lifecycle='ARCHIVED',revision=revision+1,archived_by_user_id=?,archived_at=?,archive_reason='Retired test syllabus' WHERE id=?`)
      .bind(f.userId, at, archived.syllabusId).run();

    await expect(binding.bind(context(), f.sessionId, bindInput(createCanonicalId<"learning_syllabus_version">(), 1, "8", "9"))).rejects.toMatchObject({ code: "SESSION_SYLLABUS_VERSION_NOT_FOUND" });
    await expect(binding.bind(context(), f.sessionId, bindInput(draft.versions[0]!, 1, "a", "c"))).rejects.toMatchObject({ code: "SESSION_SYLLABUS_VERSION_UNAVAILABLE" });
    await expect(binding.bind(context(), f.sessionId, bindInput(archived.versions[0]!, 1, "b", "d"))).rejects.toMatchObject({ code: "SESSION_SYLLABUS_VERSION_UNAVAILABLE" });
    await expect(binding.bind(context(), f.sessionId, bindInput(cross.versions[0]!, 1, "c", "e"))).rejects.toMatchObject({ code: "SESSION_SYLLABUS_OWNER_MISMATCH" });
    await expect(binding.bind(context(), f.sessionId, bindInput(toppi.versions[0]!, 1, "d", "f"))).rejects.toMatchObject({ code: "SESSION_SYLLABUS_OWNER_MISMATCH" });
    await expect(binding.bind(context(), f.sessionId, bindInput(unmapped.versions[0]!, 1, "e", "0"))).rejects.toMatchObject({ code: "SESSION_SYLLABUS_MAPPING_UNAVAILABLE" });
    expect((await sessions.get(f.sessionId))?.learningSyllabusVersionId).toBeNull();
  });

  it("freezes binding after Participation or after Session leaves SCHEDULED, including direct-D1 bypass attempts", async () => {
    const f = await fixture("freeze");
    const shared = await learningSyllabus("HOUSE_PATH", f.pathId, "freeze", ["PUBLISHED", "PUBLISHED"]);
    await binding.bind(context(), f.sessionId, bindInput(shared.versions[0]!, 1, "1", "2"));
    await participation(f);

    await expect(binding.bind(context(), f.sessionId, {
      ...bindInput(shared.versions[1]!, 2, "2", "4"),
      correctionReason: "Should be frozen",
    })).rejects.toMatchObject({ code: "SESSION_SYLLABUS_BINDING_FROZEN" });
    await expect(db.prepare(`UPDATE sessions SET learning_syllabus_version_id=? WHERE id=?`).bind(shared.versions[1]!, f.sessionId).run()).rejects.toThrow(/SESSION_SYLLABUS_BINDING_FROZEN/);

    const terminal = await fixture("terminal");
    const terminalShared = await learningSyllabus("HOUSE_PATH", terminal.pathId, "terminal", ["PUBLISHED", "PUBLISHED"]);
    await binding.bind(context(), terminal.sessionId, bindInput(terminalShared.versions[0]!, 1, "3", "4"));
    await sessions.deliver(context(), terminal.sessionId, { expectedVersion: 2, deliveredByUserId: terminal.userId });
    await expect(binding.bind(context(), terminal.sessionId, {
      ...bindInput(terminalShared.versions[1]!, 3, "5", "6"),
      correctionReason: "Too late",
    })).rejects.toMatchObject({ code: "SESSION_SYLLABUS_BINDING_FROZEN" });
    expect((await binding.project(terminal.sessionId)).bindingState).toBe("FROZEN");
  });

  it("serializes competing exact bindings so only one winner records receipt and audit", async () => {
    const f = await fixture("race");
    const shared = await learningSyllabus("HOUSE_PATH", f.pathId, "race", ["PUBLISHED", "PUBLISHED"]);
    const settled = await Promise.allSettled([
      binding.bind(context(), f.sessionId, bindInput(shared.versions[0]!, 1, "7", "8")),
      binding.bind(context(), f.sessionId, bindInput(shared.versions[1]!, 1, "9", "a")),
    ]);
    expect(settled.filter((value) => value.status === "fulfilled")).toHaveLength(1);
    expect(settled.filter((value) => value.status === "rejected")).toHaveLength(1);
    expect(await count("audit_events", "subject_id", f.sessionId, "action", "delivery.session_shared_syllabus_bound")).toBe(1);
    expect(await count("command_receipts", "subject_id", f.sessionId, "command_scope", "delivery.session.shared_syllabus.bind")).toBe(1);
    expect((await sessions.get(f.sessionId))?.version).toBe(2);
  });

  it("does not let a losing concurrent bind to the same exact version commit receipt or audit", async () => {
    const f = await fixture("same-target-race");
    const shared = await learningSyllabus("HOUSE_PATH", f.pathId, "same-target-race", ["PUBLISHED"]);
    const target = shared.versions[0]!;
    const settled = await Promise.allSettled([
      binding.bind(context(), f.sessionId, bindInput(target, 1, "d", "1")),
      binding.bind(context(), f.sessionId, bindInput(target, 1, "e", "2")),
    ]);

    expect(settled.filter((value) => value.status === "fulfilled")).toHaveLength(1);
    expect(settled.filter((value) => value.status === "rejected")).toHaveLength(1);
    expect(await count("audit_events", "subject_id", f.sessionId, "action", "delivery.session_shared_syllabus_bound")).toBe(1);
    expect(await count("command_receipts", "subject_id", f.sessionId, "command_scope", "delivery.session.shared_syllabus.bind")).toBe(1);
    expect(await sessions.get(f.sessionId)).toMatchObject({
      learningSyllabusVersionId: target,
      version: 2,
    });
  });

  it("enforces owner compatibility in D1 even when application validation is bypassed", async () => {
    const f = await fixture("d1-guard");
    const other = await fixture("d1-guard-other");
    const wrong = await learningSyllabus("HOUSE_PATH", other.pathId, "d1-wrong", ["PUBLISHED"]);
    await expect(db.prepare(`UPDATE sessions SET learning_syllabus_version_id=? WHERE id=?`).bind(wrong.versions[0]!, f.sessionId).run()).rejects.toThrow(/SESSION_SYLLABUS_BINDING_INVALID/);
    expect((await sessions.get(f.sessionId))?.learningSyllabusVersionId).toBeNull();

    const valid = await learningSyllabus("HOUSE_PATH", f.pathId, "d1-valid", ["PUBLISHED"]);
    await binding.bind(context(), f.sessionId, bindInput(valid.versions[0]!, 1, "b", "c"));
    await expect(db.prepare(`UPDATE sessions SET learning_syllabus_version_id=NULL WHERE id=?`).bind(f.sessionId).run()).rejects.toThrow(/SESSION_SYLLABUS_BINDING_INVALID/);
  });
});

type Fixture = {
  userId: CanonicalId<"access_user">;
  centerId: CanonicalId<"center">;
  pathId: CanonicalId<"path_program">;
  sessionId: CanonicalId<"session">;
  primarySyllabusId: CanonicalId<"syllabus"> | null;
};

async function fixture(prefix: string, withPrimary = false): Promise<Fixture> {
  const userId = createCanonicalId<"access_user">();
  const centerId = createCanonicalId<"center">();
  const pathId = createCanonicalId<"path_program">();
  const sessionId = createCanonicalId<"session">();
  const primarySyllabusId = withPrimary ? createCanonicalId<"syllabus">() : null;
  const statements = [
    db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(userId, at, at),
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId, unique(`${prefix}-center`), prefix, at, at),
    db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)`).bind(pathId, unique(`${prefix}-path`), prefix, at, at),
  ];
  if (primarySyllabusId) {
    statements.push(db.prepare(`INSERT INTO syllabi(id,path_program_id,title,publication_status,sort_order,version,created_at,updated_at) VALUES(?,?,?,'PUBLISHED',0,1,?,?)`).bind(primarySyllabusId, pathId, `${prefix} legacy`, at, at));
  }
  statements.push(db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,primary_syllabus_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,calendar_provenance_json,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,?,'2026-09-10','2026-09-10T09:00','2026-09-10T10:00','2026-09-10T02:00:00.000Z','2026-09-10T03:00:00.000Z','Asia/Ho_Chi_Minh','[]','SCHEDULED',1,?,?,?)`).bind(sessionId, centerId, pathId, primarySyllabusId, userId, at, at));
  await db.batch(statements);
  return { userId, centerId, pathId, sessionId, primarySyllabusId };
}

async function learningSyllabus(
  ownerType: "HOUSE_PATH" | "TOPPI_PROGRAM" | "HOUSE_CURRICULUM",
  ownerId: CanonicalId,
  prefix: string,
  states: Array<"DRAFT" | "PUBLISHED">,
): Promise<{ syllabusId: CanonicalId<"learning_syllabus">; versions: LearningSyllabusVersionId[] }> {
  const syllabusId = createCanonicalId<"learning_syllabus">();
  const actor = createCanonicalId<"access_user">();
  await db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(actor, at, at).run();
  await db.prepare(`INSERT INTO learning_syllabi(id,owner_type,owner_id,code,lifecycle,revision,created_by_user_id,created_at) VALUES(?,?,?,?, 'ACTIVE',1,?,?)`)
    .bind(syllabusId, ownerType, ownerId, unique(prefix), actor, at).run();
  const versions: LearningSyllabusVersionId[] = [];
  for (const [index, state] of states.entries()) {
    const versionId = createCanonicalId<"learning_syllabus_version">();
    versions.push(versionId);
    await db.prepare(`INSERT INTO learning_syllabus_versions(id,syllabus_id,version_number,state,title,tags_json,revision,created_by_user_id,created_at,updated_at,published_by_user_id,published_at) VALUES(?,?,?,?,?,'[]',1,?,?,?,?,?)`)
      .bind(versionId, syllabusId, index + 1, state, `${prefix} v${index + 1}`, actor, at, at, state === "PUBLISHED" ? actor : null, state === "PUBLISHED" ? at : null).run();
  }
  return { syllabusId, versions };
}

function bindInput(versionId: LearningSyllabusVersionId, expectedSessionVersion: number, key: string, fingerprint: string) {
  return {
    learningSyllabusVersionId: versionId,
    expectedSessionVersion,
    actorUserId: createCanonicalId<"access_user">(),
    idempotencyKeyHash: hex(key),
    requestFingerprint: hex(fingerprint),
  };
}

async function participation(f: Fixture): Promise<void> {
  const studentId = createCanonicalId<"student_profile">();
  await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,6,'YEAR_MONTH','ACTIVE',?,?,1)`)
    .bind(studentId, "F2 learner", at, at).run();
  await db.prepare(`INSERT INTO session_participations(id,student_profile_id,session_id,participation_basis,commercial_consequence,authorized_by_user_id,authorization_reason,settled_at,created_at) VALUES(?,?,?,'AUTHORIZED_EXCEPTION','NO_SERVICE_UNIT',?,'F2 freeze fixture',?,?)`)
    .bind(createCanonicalId<"session_participation">(), studentId, f.sessionId, f.userId, at, at).run();
}

async function count(table: string, leftColumn: string, leftValue: string, rightColumn: string, rightValue: string): Promise<number> {
  const row = await db.prepare(`SELECT count(*) count FROM ${table} WHERE ${leftColumn}=? AND ${rightColumn}=?`).bind(leftValue, rightValue).first<{ count: number }>();
  return Number(row?.count ?? 0);
}

function hex(seed: string): string {
  const entropy = createCanonicalId().replaceAll("-", "");
  return `${seed.replace(/[^0-9a-f]/g, "a")}${entropy}`.repeat(3).slice(0, 64);
}

function unique(prefix: string): string {
  return `${prefix}-${createCanonicalId().slice(-8)}`.toLowerCase();
}
