import { env } from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { WorkforceInternalTrainingService, type InternalTrainingAuthorizer } from "../src/modules/workforce/application/internal-training-service";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
let learnerStaffId: CanonicalId<"staff_member">;
let managerStaffId: CanonicalId<"staff_member">;
let learnerUserId: CanonicalId<"access_user">;
let managerUserId: CanonicalId<"access_user">;
let learner: AccessPrincipal;
let manager: AccessPrincipal;
let granted = new Set<string>();
let clockTick = 0;
let replayTick = 0;

const authorizer: InternalTrainingAuthorizer = {
  authorize: (_principal, permission) => granted.has(permission) ? Promise.resolve() : Promise.reject(denied()),
};

function clock() {
  return new Date(Date.UTC(2026, 8, 2, 14, 0, clockTick++));
}
function service() {
  return new WorkforceInternalTrainingService(db, authorizer, clock);
}

function ctx() {
  return createRequestContext("development");
}

function replay(seed?: number) {
  const n = seed ?? ++replayTick;
  const key = n.toString(16).padStart(64, "0");
  const fingerprint = (n + 10_000).toString(16).padStart(64, "0");
  return { idempotencyKeyHash: key, requestFingerprint: fingerprint };
}

const draft = {
  title: "Classroom Diary & Closing",
  summary: "Close a class with the correct evidence boundary.",
  track: "MENTOR",
  lessons: [
    { key: "diary", title: "Classroom Diary", kind: "READ" as const, estimatedMinutes: 8 },
    { key: "closing", title: "Closing checklist", kind: "CHECKLIST" as const, estimatedMinutes: 8 },
  ],
  assessmentThreshold: 80,
  requiresSignoff: true,
  qualificationCode: "CLASSROOM_OPERATOR",
};
describe("WFM-TRAIN internal training authority", () => {
  beforeAll(async () => {
    learnerStaffId = await insertStaff("Training Learner");
    managerStaffId = await insertStaff("Training Manager");
    learnerUserId = await insertUser(learnerStaffId);
    managerUserId = await insertUser(managerStaffId);
    learner = principal(learnerUserId, learnerStaffId, "learner@pino.test");
    manager = principal(managerUserId, managerStaffId, "manager@pino.test");
  });

  beforeEach(() => {
    granted = new Set([
      "workforce.training.view",
      "workforce.training.manage",
      "workforce.training.signoff",
      "workforce.training.view_self",
      "workforce.training.progress_self",
    ]);
  });

  it("publishes immutable exact versions and opens the next draft without rewriting history", async () => {
    const svc = service();
    const module = await svc.createDraft(ctx(), manager, { moduleKey: uniqueKey(), draft, replay: replay() });
    const v1 = module.versions[0]!;
    const published = await svc.publish(ctx(), manager, v1.id, { expectedRevision: v1.revision, replay: replay() });
    expect(published.status).toBe("PUBLISHED");
    await expect(svc.saveDraft(ctx(), manager, v1.id, { expectedRevision: v1.revision, draft, replay: replay() })).rejects.toMatchObject({ code: "WORKFORCE_TRAINING_IMMUTABLE" });
    const v2 = await svc.createNextDraft(ctx(), manager, module.id, { replay: replay() });
    expect(v2.versionNumber).toBe(2);
    expect(v2.status).toBe("DRAFT");
    expect(v2.title).toBe(published.title);
    expect((await svc.listCatalog(manager)).find((item) => item.id === module.id)?.versions.map((item) => item.status)).toEqual(["DRAFT", "PUBLISHED"]);
  });

  it("keeps assignments bound to the published version and requires real supervisory sign-off", async () => {
    const svc = service();
    const module = await svc.createDraft(ctx(), manager, { moduleKey: uniqueKey(), draft, replay: replay() });
    const version = await svc.publish(ctx(), manager, module.versions[0]!.id, { expectedRevision: 1, replay: replay() });
    const assigned = await svc.assign(ctx(), manager, { staffMemberId: learnerStaffId, moduleVersionId: version.id, reason: "Mentor readiness", replay: replay() });
    expect(assigned.assignment.moduleVersionId).toBe(version.id);
    expect((await svc.listSelf(learner)).assignments[0]?.assignment.id).toBe(assigned.assignment.id);

    await svc.completeLesson(ctx(), learner, assigned.assignment.id, { lessonKey: "diary", replay: replay() });
    await svc.completeLesson(ctx(), learner, assigned.assignment.id, { lessonKey: "closing", replay: replay() });
    const pending = await svc.submitAssessment(ctx(), learner, assigned.assignment.id, { score: 90, replay: replay() });
    expect(pending.assignment.status).toBe("COMPLETION_PENDING");
    await expect(svc.signOff(ctx(), learner, assigned.assignment.id, { replay: replay() })).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
    const completed = await svc.signOff(ctx(), manager, assigned.assignment.id, { note: "Observed closing flow", replay: replay() });
    expect(completed.assignment.status).toBe("COMPLETED");
    expect(completed.qualification?.qualificationCode).toBe("CLASSROOM_OPERATOR");
    expect(completed.signOff?.signedOffByUserId).toBe(managerUserId);

    const qualification = completed.qualification!;
    const revoked = await svc.revokeQualification(ctx(), manager, qualification.id, { reason: "Needs retraining", replay: replay() });
    expect(revoked.status).toBe("REVOKED");
    expect((await svc.listSelf(learner)).qualifications.find((item) => item.id === qualification.id)?.status).toBe("REVOKED");
  });

  it("replays the same command and rejects changed payload reuse", async () => {
    const svc = service();
    const evidence = replay();
    const first = await svc.createDraft(ctx(), manager, { moduleKey: uniqueKey(), draft, replay: evidence });
    const replayed = await svc.createDraft(ctx(), manager, { moduleKey: "ignored-on-replay", draft, replay: evidence });
    expect(replayed.id).toBe(first.id);

    const changed = { ...evidence, requestFingerprint: "f".repeat(64) };
    await expect(svc.createDraft(ctx(), manager, { moduleKey: uniqueKey(), draft, replay: changed })).rejects.toMatchObject({ code: "WORKFORCE_TRAINING_IDEMPOTENCY_CONFLICT" });
  });
  it("retires the module without mutating historical assignments and freezes any open draft", async () => {
    const svc = service();
    const module = await svc.createDraft(ctx(), manager, { moduleKey: uniqueKey(), draft, replay: replay() });
    const published = await svc.publish(ctx(), manager, module.versions[0]!.id, { expectedRevision: 1, replay: replay() });
    const assigned = await svc.assign(ctx(), manager, { staffMemberId: learnerStaffId, moduleVersionId: published.id, reason: "Historical assignment", replay: replay() });
    const draft2 = await svc.createNextDraft(ctx(), manager, module.id, { replay: replay() });
    const retired = await svc.retireModule(ctx(), manager, module.id, { reason: "Superseded SOP", replay: replay() });
    expect(retired.status).toBe("RETIRED");
    expect((await svc.listStaffAssignments(manager, learnerStaffId))[0]?.assignment.id).toBe(assigned.assignment.id);
    await expect(svc.saveDraft(ctx(), manager, draft2.id, { expectedRevision: draft2.revision, draft, replay: replay() })).rejects.toMatchObject({ code: "WORKFORCE_TRAINING_INVALID_STATE" });
    await expect(svc.assign(ctx(), manager, { staffMemberId: managerStaffId, moduleVersionId: published.id, reason: "Should fail", replay: replay() })).rejects.toMatchObject({ code: "WORKFORCE_TRAINING_INVALID_STATE" });
  });

  it("heals post-receipt completion and converges identical concurrent progress replay", async () => {
    const svc = service();
    const noSignoff = { ...draft, assessmentThreshold: null, requiresSignoff: false, qualificationCode: "REPLAY_HEAL_READY" };
    const module = await svc.createDraft(ctx(), manager, { moduleKey: uniqueKey(), draft: noSignoff, replay: replay() });
    const version = await svc.publish(ctx(), manager, module.versions[0]!.id, { expectedRevision: 1, replay: replay() });
    const assigned = await svc.assign(ctx(), manager, { staffMemberId: learnerStaffId, moduleVersionId: version.id, reason: "Replay healing", replay: replay() });
    await svc.completeLesson(ctx(), learner, assigned.assignment.id, { lessonKey: "diary", replay: replay() });
    const evidence = replay();
    const crashedAt = clock().toISOString();
    await db.batch([
      db.prepare(`INSERT INTO workforce_training_lesson_completions(assignment_id,lesson_key,completed_by_user_id,completed_at) VALUES(?,?,?,?)`).bind(assigned.assignment.id,"closing",learnerUserId,crashedAt),
      db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`).bind(createCanonicalId(),"workforce.training.lesson.complete",evidence.idempotencyKeyHash,evidence.requestFingerprint,assigned.assignment.id,JSON.stringify({assignmentId:assigned.assignment.id}),crashedAt),
    ]);
    const healed = await svc.completeLesson(ctx(), learner, assigned.assignment.id, { lessonKey: "closing", replay: evidence });
    expect(healed.assignment.status).toBe("COMPLETED");expect(healed.qualification?.qualificationCode).toBe("REPLAY_HEAL_READY");

    const secondModule = await svc.createDraft(ctx(), manager, { moduleKey: uniqueKey(), draft: noSignoff, replay: replay() });
    const secondVersion = await svc.publish(ctx(), manager, secondModule.versions[0]!.id, { expectedRevision: 1, replay: replay() });
    const second = await svc.assign(ctx(), manager, { staffMemberId: learnerStaffId, moduleVersionId: secondVersion.id, reason: "Identical replay race", replay: replay() });
    await svc.completeLesson(ctx(), learner, second.assignment.id, { lessonKey: "diary", replay: replay() });
    const same = replay();
    const [a,b] = await Promise.all([
      svc.completeLesson(ctx(), learner, second.assignment.id, { lessonKey: "closing", replay: same }),
      svc.completeLesson(ctx(), learner, second.assignment.id, { lessonKey: "closing", replay: same }),
    ]);
    expect(a.assignment.status).toBe("COMPLETED");expect(b.assignment.id).toBe(a.assignment.id);
  });

  it("never replays lesson or assessment recovery across Staff ownership", async () => {
    const svc = service();
    const module = await svc.createDraft(ctx(), manager, { moduleKey: uniqueKey(), draft, replay: replay() });
    const version = await svc.publish(ctx(), manager, module.versions[0]!.id, { expectedRevision: 1, replay: replay() });
    const assigned = await svc.assign(ctx(), manager, { staffMemberId: learnerStaffId, moduleVersionId: version.id, reason: "Replay ownership", replay: replay() });
    const lessonEvidence = replay();
    await svc.completeLesson(ctx(), learner, assigned.assignment.id, { lessonKey: "diary", replay: lessonEvidence });
    await expect(svc.completeLesson(ctx(), manager, assigned.assignment.id, { lessonKey: "diary", replay: lessonEvidence })).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
    await svc.completeLesson(ctx(), learner, assigned.assignment.id, { lessonKey: "closing", replay: replay() });
    const assessmentEvidence = replay();
    await svc.submitAssessment(ctx(), learner, assigned.assignment.id, { score: 90, replay: assessmentEvidence });
    await expect(svc.submitAssessment(ctx(), manager, assigned.assignment.id, { score: 90, replay: assessmentEvidence })).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
  });

  it("converges duplicate final completion to one qualification", async () => {
    const svc = service();
    const noSignoff = { ...draft, assessmentThreshold: null, requiresSignoff: false, qualificationCode: "HOUSE_READY" };
    const module = await svc.createDraft(ctx(), manager, { moduleKey: uniqueKey(), draft: noSignoff, replay: replay() });
    const version = await svc.publish(ctx(), manager, module.versions[0]!.id, { expectedRevision: 1, replay: replay() });
    const assigned = await svc.assign(ctx(), manager, { staffMemberId: learnerStaffId, moduleVersionId: version.id, reason: "House readiness", replay: replay() });
    await svc.completeLesson(ctx(), learner, assigned.assignment.id, { lessonKey: "diary", replay: replay() });
    const [a, b] = await Promise.all([
      svc.completeLesson(ctx(), learner, assigned.assignment.id, { lessonKey: "closing", replay: replay() }),
      svc.completeLesson(ctx(), learner, assigned.assignment.id, { lessonKey: "closing", replay: replay() }),
    ]);
    expect(a.assignment.status).toBe("COMPLETED");
    expect(b.assignment.status).toBe("COMPLETED");
    const count = await db.prepare(`SELECT COUNT(*) count FROM workforce_staff_qualifications WHERE source_assignment_id=?`).bind(assigned.assignment.id).first<{ count:number }>();
    expect(count?.count).toBe(1);
    const audits = await db.prepare(`SELECT COUNT(*) count FROM audit_events WHERE action='WORKFORCE_TRAINING_COMPLETED' AND subject_id=?`).bind(assigned.assignment.id).first<{ count:number }>();
    expect(audits?.count).toBe(1);
  });
  it("browses assignments with bounded server-side filters, stable paging and view authority", async () => {
    const svc = service();
    const moduleKey = uniqueKey();
    const module = await svc.createDraft(ctx(), manager, { moduleKey, draft: { ...draft, title: `Browse ${moduleKey}` }, replay: replay() });
    const version = await svc.publish(ctx(), manager, module.versions[0]!.id, { expectedRevision: 1, replay: replay() });
    const learnerAssignment = await svc.assign(ctx(), manager, { staffMemberId: learnerStaffId, moduleVersionId: version.id, reason: "Browse learner", replay: replay() });
    const managerAssignment = await svc.assign(ctx(), manager, { staffMemberId: managerStaffId, moduleVersionId: version.id, reason: "Browse manager", replay: replay() });

    const first = await svc.listAssignments(manager, { query: moduleKey, limit: 1, offset: 0, sort: "staff", direction: "asc", status: "ASSIGNED" });
    expect(first.page).toMatchObject({ limit: 1, offset: 0, total: 2, page: 1, pageCount: 2, hasPrevious: false, hasNext: true });
    expect(first.items[0]?.version.title).toBe(`Browse ${moduleKey}`);
    expect(first.items[0]?.staffDisplayLabel).toBeTruthy();
    const second = await svc.listAssignments(manager, { query: moduleKey, limit: 1, offset: 1, sort: "staff", direction: "asc" });
    expect(second.page).toMatchObject({ total: 2, page: 2, pageCount: 2, hasPrevious: true, hasNext: false });
    expect(new Set([first.items[0]?.assignment.id, second.items[0]?.assignment.id])).toEqual(new Set([learnerAssignment.assignment.id, managerAssignment.assignment.id]));
    await expect(svc.listAssignments(manager, { limit: 101 })).rejects.toMatchObject({ code: "WORKFORCE_TRAINING_INVALID_INPUT" });
    await expect(svc.listAssignments(manager, { offset: 1_000_001 })).rejects.toMatchObject({ code: "WORKFORCE_TRAINING_INVALID_INPUT" });
    granted.delete("workforce.training.view");
    await expect(svc.listAssignments(manager, { query: moduleKey })).rejects.toMatchObject({ code: ErrorCode.AccessPermissionDenied });
  });
});

async function insertStaff(label: string): Promise<CanonicalId<"staff_member">> {
  const id = createCanonicalId<"staff_member">();
  const at = "2026-09-02T00:00:00.000Z";
  await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(id,label,at,at).run();
  return id;
}

async function insertUser(staffMemberId: CanonicalId<"staff_member">): Promise<CanonicalId<"access_user">> {
  const id = createCanonicalId<"access_user">();
  const at = "2026-09-02T00:00:00.000Z";
  await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(id,staffMemberId,at,at).run();
  return id;
}
function principal(userId: CanonicalId<"access_user">, staffMemberId: CanonicalId<"staff_member">, email: string): AccessPrincipal {
  return { userId, staffMemberId, externalProvider: "local_password", externalSubject: userId, email };
}

function uniqueKey() {
  return `training-${createCanonicalId().slice(-12)}`;
}

function denied() {
  return new DomainError({
    code: ErrorCode.AccessPermissionDenied,
    message: "Denied",
    category: "forbidden",
    httpStatus: 403,
  });
}
