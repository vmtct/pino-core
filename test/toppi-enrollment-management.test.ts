import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext, type RequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal, VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { CenterService } from "../src/modules/center/application/center-service";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { GuardianRelationshipService } from "../src/modules/identity/application/guardian-relationship-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { IdentityToppiLearnerEligibilityReader } from "../src/modules/identity/application/toppi-learner-eligibility-reader";
import { ToppiEnrollmentService } from "../src/modules/toppi/application/toppi-enrollment-service";
import {
  deriveToppiInstructionalBand,
  deriveToppiProgramStage,
  successorToppiLevel,
  type ToppiDeliverySlot,
  type ToppiEnrollmentProjection,
} from "../src/modules/toppi/domain/toppi-enrollment";
import { D1ToppiEnrollmentRepository } from "../src/modules/toppi/infrastructure/d1/toppi-enrollment-repository";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { commandReplayEvidence } from "../src/transport/command-replay-evidence";
import { executeBoAccessRequest } from "../src/transport/bo/bo-transport";

const db = env.DB;
const fixedNow = new Date("2026-08-28T08:00:00.000Z");
const effectiveAt = fixedNow.toISOString();
const localDate = "2026-08-28";
const centerRepository = new D1CenterRepository(db);
const centers = new CenterService(centerRepository);
const repository = new D1ToppiEnrollmentRepository(db, undefined, () => fixedNow);
const service = new ToppiEnrollmentService(repository, new IdentityToppiLearnerEligibilityReader(db), centers, () => fixedNow);
const context = (): RequestContext => createRequestContext("development");

let centerId: CanonicalId<"center">;
let actorUserId: CanonicalId<"access_user">;
let founder: AccessPrincipal;
let access: AccessService;

describe.sequential("Toppi Enrollment Management", () => {
  beforeAll(async () => {
    centerId = (await ensureInitialCenter(centerRepository, fixedNow)).id;
    const bootstrap = await ensureFounderBootstrap(db, context(), "toppi-founder@pino.invalid");
    await ensurePermissionRegistry(db, context());
    actorUserId = bootstrap.founderUserId;
    access = new AccessService(db);
    founder = {
      userId: bootstrap.founderUserId,
      staffMemberId: null,
      externalProvider: "cloudflare_access",
      externalSubject: "toppi-founder-subject",
      email: bootstrap.normalizedEmail,
    };
  });

  it("derives the two Program Stage ladders, instructional bands, and deterministic successor", () => {
    expect(deriveToppiProgramStage("CONFIDENT_COMMUNICATION", 3)).toBe("SPARK");
    expect(deriveToppiProgramStage("CONFIDENT_COMMUNICATION", 4)).toBe("CONNECT");
    expect(deriveToppiProgramStage("CONFIDENT_COMMUNICATION", 7)).toBe("PRESENT");
    expect(deriveToppiProgramStage("LANGUAGE_FOUNDATION", 3)).toBe("CORE");
    expect(deriveToppiProgramStage("LANGUAGE_FOUNDATION", 4)).toBe("EXPAND");
    expect(deriveToppiProgramStage("LANGUAGE_FOUNDATION", 7)).toBe("MASTER");
    expect(deriveToppiInstructionalBand(5)).toBe("FOUNDATION");
    expect(deriveToppiInstructionalBand(6)).toBe("DEVELOPMENT");
    expect(successorToppiLevel(9)).toBe(10);
    expect(successorToppiLevel(10)).toBeNull();
  });

  it("requires Identity-owned learner and active-guardian eligibility", async () => {
    const student = await createStudent("No Guardian");
    await expect(createEnrollment(student.id, "CONFIDENT_COMMUNICATION", 1, null, "ineligible"))
      .rejects.toMatchObject({ code: "TOPPI_GUARDIAN_REQUIRED" });

    const reader = new IdentityToppiLearnerEligibilityReader(db);
    await expect(reader.getEligibility(student.id, effectiveAt)).resolves.toMatchObject({ eligible: false, activeGuardianCount: 0 });
    await addGuardian(student.id, "Eligible Parent");
    await expect(reader.getEligibility(student.id, effectiveAt)).resolves.toMatchObject({ eligible: true, activeGuardianCount: 1, primaryGuardianDisplayName: "Eligible Parent" });
  });

  it("uses server command time for mutation eligibility instead of caller-supplied effectiveAt", async () => {
    const student = await createStudent("Future Guardian");
    const parent = await new ParentUserService(db, () => fixedNow).create(context(), { displayName: "Future Parent" });
    await new GuardianRelationshipService(db, () => fixedNow).create(context(), { studentId: student.id, parentUserId: parent.id, relationshipType: "PARENT", isPrimaryGuardian: true, effectiveFrom: "2026-09-10T00:00:00.000Z" });
    const operator = await provisionBoUser("toppi-server-time", ["team.bo.access", "toppi.enrollment.manage"], centerId);
    const response = await executeBoAccessRequest(env, {
      method: "POST", path: "toppi/enrollments", idempotencyKey: "server-time-eligibility",
      body: { studentProfileId: student.id, centerId, program: "CONFIDENT_COMMUNICATION", level: 1, effectiveAt: "2026-09-15T00:00:00.000Z" },
    }, operator.identity);
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ error: { code: "TOPPI_GUARDIAN_REQUIRED" } });
    expect(await scalar("SELECT count(*) value FROM toppi_enrollments WHERE student_profile_id=?", student.id)).toBe(0);
  });

  it("atomically creates one DRAFT Enrollment, exact 12-unit package, PURCHASED movement, placement, audit, and replay receipt", async () => {
    const student = await eligibleStudent("Twelve Units");
    const slot = await createSlot("Twelve Unit Slot", 3, "slot-twelve");
    const input = await enrollmentInput(student.id, "CONFIDENT_COMMUNICATION", 2, slot, "twelve-enrollment");

    const firstContext = context();
    const first = await service.createEnrollment(firstContext, input, localDate);
    const retry = await service.createEnrollment(context(), input, localDate);

    expect(retry.id).toBe(first.id);
    expect(first).toMatchObject({
      program: "CONFIDENT_COMMUNICATION",
      stage: "SPARK",
      instructionalBand: "FOUNDATION",
      level: 2,
      lifecycle: "DRAFT",
      package: { status: "DRAFT", standardUnits: 12, weeklyCommitment: 1, purchasedUnits: 12, consumedUnits: 0, remainingUnits: 12, unitProgress: 0 },
      currentPlacement: { slot: { id: slot.id, occupied: 1, available: 2 } },
    });
    expect(await scalar("SELECT count(*) value FROM toppi_enrollments WHERE id=?", first.id)).toBe(1);
    expect(await scalar("SELECT count(*) value FROM toppi_service_unit_movements WHERE level_package_id=? AND movement_type='PURCHASED' AND quantity_delta=12", first.package.id)).toBe(1);
    expect(await scalar("SELECT count(*) value FROM audit_events WHERE request_id=? AND action LIKE 'toppi.%'", firstContext.requestId)).toBe(4);
    expect(await scalar("SELECT count(*) value FROM command_receipts WHERE command_scope='toppi.enrollment.create' AND subject_id=?", first.id)).toBe(1);
  });

  it("prevents a duplicate open Student Program Level cycle while keeping Programs independent", async () => {
    const student = await eligibleStudent("Independent Programs");
    await createEnrollment(student.id, "CONFIDENT_COMMUNICATION", 3, null, "cycle-confident");
    await expect(createEnrollment(student.id, "CONFIDENT_COMMUNICATION", 3, null, "cycle-duplicate"))
      .rejects.toMatchObject({ code: "TOPPI_ACTIVE_CYCLE_EXISTS" });
    await expect(createEnrollment(student.id, "CONFIDENT_COMMUNICATION", 7, null, "cycle-skip"))
      .rejects.toMatchObject({ code: "TOPPI_ACTIVE_CYCLE_EXISTS" });
    await expect(createEnrollment(student.id, "LANGUAGE_FOUNDATION", 3, null, "cycle-language"))
      .resolves.toMatchObject({ program: "LANGUAGE_FOUNDATION", level: 3 });
  });

  it("enforces physical slot capacity in the atomic batch and leaves no partial Enrollment, units, audit, or receipt", async () => {
    const slot = await createSlot("Capacity One", 1, "slot-capacity");
    const firstStudent = await eligibleStudent("Capacity First");
    const secondStudent = await eligibleStudent("Capacity Blocked");
    await createEnrollment(firstStudent.id, "LANGUAGE_FOUNDATION", 1, slot, "capacity-first");
    const blockedContext = context();
    const evidence = await replay("POST", "toppi/enrollments", "capacity-blocked", { studentProfileId: secondStudent.id });

    await expect(service.createEnrollment(blockedContext, {
      ...evidence,
      actorUserId,
      studentProfileId: secondStudent.id,
      centerId,
      program: "LANGUAGE_FOUNDATION",
      level: 1,
      placement: { deliverySlotId: slot.id, effectiveFromLocalDate: localDate },
    }, localDate)).rejects.toMatchObject({ code: "TOPPI_SLOT_CAPACITY_BLOCKED" });

    expect(await scalar("SELECT count(*) value FROM toppi_enrollments WHERE student_profile_id=?", secondStudent.id)).toBe(0);
    expect(await scalar("SELECT count(*) value FROM audit_events WHERE request_id=?", blockedContext.requestId)).toBe(0);
    expect(await scalar("SELECT count(*) value FROM command_receipts WHERE idempotency_key_hash=?", evidence.idempotencyKeyHash)).toBe(0);
  });

  it("serializes concurrent placement attempts at capacity", async () => {
    const slot = await createSlot("Concurrent Capacity One", 1, "slot-concurrent-capacity");
    const [left, right] = await Promise.all([eligibleStudent("Concurrent Left"), eligibleStudent("Concurrent Right")]);
    const outcomes = await Promise.allSettled([
      createEnrollment(left.id, "CONFIDENT_COMMUNICATION", 1, slot, "concurrent-left"),
      createEnrollment(right.id, "CONFIDENT_COMMUNICATION", 1, slot, "concurrent-right"),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.find((outcome) => outcome.status === "rejected");
    expect(rejected).toMatchObject({ status: "rejected", reason: { code: "TOPPI_SLOT_CAPACITY_BLOCKED" } });
    expect((await repository.getSlot(slot.id, localDate))?.occupied).toBe(1);
  });

  it("transfers atomically, preserving the source when destination capacity is blocked and effective-dated lineage on success", async () => {
    const source = await createSlot("Transfer Source", 2, "transfer-source");
    const blockedDestination = await createSlot("Transfer Blocked", 1, "transfer-blocked");
    const openDestination = await createSlot("Transfer Open", 2, "transfer-open");
    const learner = await eligibleStudent("Transfer Learner");
    const occupyingLearner = await eligibleStudent("Destination Occupier");
    const enrollment = await createEnrollment(learner.id, "CONFIDENT_COMMUNICATION", 4, source, "transfer-enrollment");
    await createEnrollment(occupyingLearner.id, "LANGUAGE_FOUNDATION", 4, blockedDestination, "transfer-occupier");
    const sourcePlacement = enrollment.currentPlacement!;

    await expect(service.transferPlacement(context(), {
      ...(await replay("POST", `toppi/enrollments/${enrollment.id}/transfer`, "transfer-full", {})),
      actorUserId,
      enrollmentId: enrollment.id,
      sourcePlacementId: sourcePlacement.id,
      sourceExpectedRevision: sourcePlacement.revision,
      destinationSlotId: blockedDestination.id,
      transferLocalDate: "2026-09-04",
      reason: "Requested move",
    }, "2026-09-04")).rejects.toMatchObject({ code: "TOPPI_SLOT_CAPACITY_BLOCKED" });
    expect(await db.prepare("SELECT effective_until_exclusive_local_date ended FROM toppi_enrollment_placements WHERE id=?").bind(sourcePlacement.id).first<{ ended: string|null }>()).toEqual({ ended: null });

    const transferred = await service.transferPlacement(context(), {
      ...(await replay("POST", `toppi/enrollments/${enrollment.id}/transfer`, "transfer-success", {})),
      actorUserId,
      enrollmentId: enrollment.id,
      sourcePlacementId: sourcePlacement.id,
      sourceExpectedRevision: sourcePlacement.revision,
      destinationSlotId: openDestination.id,
      transferLocalDate: "2026-09-04",
      reason: "Requested move",
    }, "2026-09-04");
    expect(transferred.currentPlacement).toMatchObject({ slot: { id: openDestination.id }, effectiveFromLocalDate: "2026-09-04" });
    const transferredRetry = await service.transferPlacement(context(), {
      ...(await replay("POST", `toppi/enrollments/${enrollment.id}/transfer`, "transfer-success", {})), actorUserId,
      enrollmentId: enrollment.id, sourcePlacementId: sourcePlacement.id, sourceExpectedRevision: sourcePlacement.revision,
      destinationSlotId: openDestination.id, transferLocalDate: "2026-09-04", reason: "Requested move",
    }, "2026-09-04");
    expect(transferredRetry.currentPlacement?.id).toBe(transferred.currentPlacement?.id);
    expect(await scalar("SELECT count(*) value FROM audit_events WHERE action='toppi.placement_transferred' AND subject_id=?", enrollment.id)).toBe(1);
    expect(await db.prepare("SELECT json_extract(payload_json,'$.centerId') center_id,json_extract(payload_json,'$.studentProfileId') student_id,json_extract(payload_json,'$.program') program,json_extract(payload_json,'$.level') level_value FROM audit_events WHERE action='toppi.placement_transferred' AND subject_id=?").bind(enrollment.id).first()).toMatchObject({ center_id: centerId, student_id: learner.id, program: "CONFIDENT_COMMUNICATION", level_value: 4 });
    expect(await db.prepare("SELECT effective_until_exclusive_local_date ended, revision FROM toppi_enrollment_placements WHERE id=?").bind(sourcePlacement.id).first()).toMatchObject({ ended: "2026-09-04", revision: 2 });
    expect(await scalar("SELECT count(*) value FROM toppi_enrollment_placements WHERE predecessor_placement_id=? AND transition_kind='TRANSFER'", sourcePlacement.id)).toBe(1);
  });

  it("prepares an idempotent deterministic DRAFT successor with exactly 12 units and rejects renewal from Level 10", async () => {
    const student = await eligibleStudent("Renewal Learner");
    const levelNine = await createEnrollment(student.id, "CONFIDENT_COMMUNICATION", 9, null, "renew-level-nine");
    const activeNine = await activate(levelNine, "activate-nine");
    const activeNineRetry = await activate(levelNine, "activate-nine");
    expect(activeNineRetry).toMatchObject({ id: activeNine.id, lifecycle: "ACTIVE", revision: activeNine.revision });
    expect(await scalar("SELECT count(*) value FROM audit_events WHERE action='toppi.enrollment_activated' AND subject_id=?", activeNine.id)).toBe(1);
    expect(await db.prepare("SELECT json_extract(payload_json,'$.centerId') center_id,json_extract(payload_json,'$.studentProfileId') student_id,json_extract(payload_json,'$.program') program,json_extract(payload_json,'$.level') level_value FROM audit_events WHERE action='toppi.enrollment_activated' AND subject_id=?").bind(activeNine.id).first()).toMatchObject({ center_id: centerId, student_id: student.id, program: "CONFIDENT_COMMUNICATION", level_value: 9 });
    const evidence = await replay("POST", `toppi/enrollments/${activeNine.id}/renewal`, "renew-success", {});
    const renewalInput = { ...evidence, actorUserId, predecessorEnrollmentId: activeNine.id, predecessorExpectedRevision: activeNine.revision };

    const successor = await service.prepareRenewal(context(), renewalInput, localDate);
    const retry = await service.prepareRenewal(context(), renewalInput, localDate);
    expect(retry.id).toBe(successor.id);
    expect(successor).toMatchObject({ level: 10, lifecycle: "DRAFT", predecessorEnrollmentId: activeNine.id, package: { status: "DRAFT", purchasedUnits: 12, remainingUnits: 12 } });
    await expect(service.activateEnrollment(context(), {
      ...(await replay("POST", `toppi/enrollments/${successor.id}/activate`, "activate-successor-early", {})),
      actorUserId,
      enrollmentId: successor.id,
      expectedRevision: successor.revision,
      serviceStartsOnLocalDate: "2026-09-18",
    }, localDate)).rejects.toMatchObject({ code: "TOPPI_MANDATORY_BREAK_REQUIRED" });

    const other = await eligibleStudent("Level Ten Complete");
    const levelTen = await activate(await createEnrollment(other.id, "LANGUAGE_FOUNDATION", 10, null, "renew-level-ten"), "activate-ten");
    await expect(service.prepareRenewal(context(), {
      ...(await replay("POST", `toppi/enrollments/${levelTen.id}/renewal`, "renew-level-eleven", {})),
      actorUserId,
      predecessorEnrollmentId: levelTen.id,
      predecessorExpectedRevision: levelTen.revision,
    }, localDate)).rejects.toMatchObject({ code: "TOPPI_SUCCESSOR_INVALID" });
  });

  it("executes the governed private BO read and command route set", async () => {
    const operator = await provisionBoUser("toppi-route-operator", ["team.bo.access", "toppi.enrollment.view", "toppi.enrollment.manage"], centerId);
    const student = await eligibleStudent("BO Route Learner");
    const slotResponse = await executeBoAccessRequest(env, {
      method: "POST",
      path: "toppi/delivery-slots",
      idempotencyKey: "bo-route-slot",
      body: { centerId, displayName: "BO Route Slot", weekdayIso: 5, startsLocal: "18:30", endsLocal: "19:30", capacity: 2 },
    }, operator.identity);
    expect(slotResponse.status).toBe(201);
    const slot = (slotResponse.body as { data: ToppiDeliverySlot }).data;

    const students = await executeBoAccessRequest(env, { method: "GET", path: `toppi/students?centerId=${centerId}&query=BO%20Route&effectiveAt=${encodeURIComponent(effectiveAt)}` }, operator.identity);
    expect(students.status).toBe(200);
    expect((students.body as { data: Array<{ student: { id: string } }> }).data.map((item) => item.student.id)).toContain(student.id);

    const created = await executeBoAccessRequest(env, {
      method: "POST",
      path: "toppi/enrollments",
      idempotencyKey: "bo-route-enrollment",
      body: { studentProfileId: student.id, centerId, program: "CONFIDENT_COMMUNICATION", level: 1, deliverySlotId: slot.id, effectiveFromLocalDate: localDate },
    }, operator.identity);
    expect(created.status).toBe(201);
    const enrollment = (created.body as { data: ToppiEnrollmentProjection }).data;

    const detail = await executeBoAccessRequest(env, { method: "GET", path: `toppi/enrollments/${enrollment.id}?onLocalDate=${localDate}&effectiveAt=${encodeURIComponent(effectiveAt)}` }, operator.identity);
    expect(detail.status).toBe(200);
    expect((detail.body as { data: ToppiEnrollmentProjection }).data.id).toBe(enrollment.id);
    const listed = await executeBoAccessRequest(env, { method: "GET", path: `toppi/enrollments?centerId=${centerId}&onLocalDate=${localDate}` }, operator.identity);
    expect((listed.body as { data: ToppiEnrollmentProjection[] }).data.some((item) => item.id === enrollment.id)).toBe(true);

    const activated = await executeBoAccessRequest(env, {
      method: "POST",
      path: `toppi/enrollments/${enrollment.id}/activate`,
      idempotencyKey: "bo-route-activate",
      body: { expectedRevision: enrollment.revision, serviceStartsOnLocalDate: localDate },
    }, operator.identity);
    expect(activated.status).toBe(200);
    const active = (activated.body as { data: ToppiEnrollmentProjection }).data;

    const destinationResponse = await executeBoAccessRequest(env, {
      method: "POST",
      path: "toppi/delivery-slots",
      idempotencyKey: "bo-route-destination-slot",
      body: { centerId, displayName: "BO Route Destination", weekdayIso: 5, startsLocal: "19:30", endsLocal: "20:30", capacity: 2 },
    }, operator.identity);
    const destination = (destinationResponse.body as { data: ToppiDeliverySlot }).data;
    const transferred = await executeBoAccessRequest(env, {
      method: "POST",
      path: `toppi/enrollments/${active.id}/transfer`,
      idempotencyKey: "bo-route-transfer",
      body: { sourcePlacementId: active.currentPlacement!.id, sourceExpectedRevision: active.currentPlacement!.revision, destinationSlotId: destination.id, transferLocalDate: "2026-09-04", reason: "Route test", onLocalDate: "2026-09-04" },
    }, operator.identity);
    expect(transferred.status).toBe(200);
    expect((transferred.body as { data: ToppiEnrollmentProjection }).data.currentPlacement?.slot.id).toBe(destination.id);

    const renewal = await executeBoAccessRequest(env, {
      method: "POST",
      path: `toppi/enrollments/${active.id}/renewal`,
      idempotencyKey: "bo-route-renewal",
      body: { predecessorExpectedRevision: active.revision },
    }, operator.identity);
    expect(renewal.status).toBe(201);
    expect((renewal.body as { data: ToppiEnrollmentProjection }).data).toMatchObject({ level: 2, lifecycle: "DRAFT", predecessorEnrollmentId: active.id });

    const renewals = await executeBoAccessRequest(env, { method: "GET", path: `toppi/renewals?centerId=${centerId}&onLocalDate=${localDate}` }, operator.identity);
    expect(renewals.status).toBe(200);
    expect((renewals.body as { data: ToppiEnrollmentProjection[] }).data.some((item) => item.id === active.id)).toBe(true);
  });

  it("allowlists private BO routes and enforces both BO entry and Center-scoped feature permission", async () => {
    const permitted = await provisionBoUser("toppi-permitted", ["team.bo.access", "toppi.enrollment.view", "toppi.enrollment.manage"], centerId);
    const entryOnly = await provisionBoUser("toppi-entry-only", ["team.bo.access"], centerId);
    const wrongCenterId = await createOtherCenter();
    const wrongCenter = await provisionBoUser("toppi-wrong-center", ["team.bo.access", "toppi.enrollment.view"], wrongCenterId);

    const allowed = await executeBoAccessRequest(env, { method: "GET", path: `toppi/delivery-slots?centerId=${centerId}&onLocalDate=${localDate}` }, permitted.identity);
    expect(allowed.status).toBe(200);
    expect(Array.isArray((allowed.body as { data: unknown }).data)).toBe(true);
    const noFeature = await executeBoAccessRequest(env, { method: "GET", path: `toppi/enrollments?centerId=${centerId}` }, entryOnly.identity);
    expect(noFeature.status).toBe(403);
    expect(noFeature.body).toMatchObject({ error: { code: "TOPPI_FORBIDDEN" } });
    const scopeDenied = await executeBoAccessRequest(env, { method: "GET", path: `toppi/enrollments?centerId=${centerId}` }, wrongCenter.identity);
    expect(scopeDenied.status).toBe(403);
    expect(scopeDenied.body).toMatchObject({ error: { code: "ACCESS_SURFACE_DENIED" } });
    const unknown = await executeBoAccessRequest(env, { method: "DELETE", path: "toppi/not-allowlisted" }, permitted.identity);
    expect(unknown.status).toBe(404);
  });
});

async function createStudent(displayName: string) {
  return new StudentProfileService(db, () => fixedNow).create(context(), { displayName, birthYear: 2017, birthMonth: null, birthDay: null, birthPrecision: "YEAR_ONLY" });
}

async function addGuardian(studentId: CanonicalId<"student_profile">, displayName: string) {
  const parent = await new ParentUserService(db, () => fixedNow).create(context(), { displayName });
  return new GuardianRelationshipService(db, () => fixedNow).create(context(), { studentId, parentUserId: parent.id, relationshipType: "PARENT", isPrimaryGuardian: true, effectiveFrom: "2026-01-01T00:00:00.000Z" });
}

async function eligibleStudent(displayName: string) {
  const student = await createStudent(displayName);
  await addGuardian(student.id, `${displayName} Parent`);
  return student;
}

async function createSlot(displayName: string, capacity: number, key: string): Promise<ToppiDeliverySlot> {
  return service.createSlot(context(), {
    ...(await replay("POST", "toppi/delivery-slots", key, { displayName, capacity })),
    actorUserId,
    centerId,
    displayName,
    weekdayIso: 5,
    startsLocal: "17:30",
    endsLocal: "18:30",
    capacity,
  }, localDate);
}

async function enrollmentInput(studentProfileId: CanonicalId<"student_profile">, program: "CONFIDENT_COMMUNICATION"|"LANGUAGE_FOUNDATION", level: 1|2|3|4|5|6|7|8|9|10, slot: ToppiDeliverySlot|null, key: string) {
  return {
    ...(await replay("POST", "toppi/enrollments", key, { studentProfileId, program, level, slotId: slot?.id ?? null })),
    actorUserId,
    studentProfileId,
    centerId,
    program,
    level,
    placement: slot ? { deliverySlotId: slot.id, effectiveFromLocalDate: localDate } : null,
  };
}

async function createEnrollment(studentId: CanonicalId<"student_profile">, program: "CONFIDENT_COMMUNICATION"|"LANGUAGE_FOUNDATION", level: 1|2|3|4|5|6|7|8|9|10, slot: ToppiDeliverySlot|null, key: string): Promise<ToppiEnrollmentProjection> {
  return service.createEnrollment(context(), await enrollmentInput(studentId, program, level, slot, key), localDate);
}

async function activate(enrollment: ToppiEnrollmentProjection, key: string): Promise<ToppiEnrollmentProjection> {
  return service.activateEnrollment(context(), {
    ...(await replay("POST", `toppi/enrollments/${enrollment.id}/activate`, key, {})),
    actorUserId,
    enrollmentId: enrollment.id,
    expectedRevision: enrollment.revision,
    serviceStartsOnLocalDate: localDate,
  }, localDate);
}

function replay(method: string, path: string, idempotencyKey: string, body: Record<string, unknown>) {
  return commandReplayEvidence({ method, path, idempotencyKey, body });
}

async function scalar(sql: string, ...args: unknown[]): Promise<number> {
  const row = await db.prepare(sql).bind(...args).first<{ value: number }>();
  return Number(row?.value ?? 0);
}

async function provisionBoUser(prefix: string, permissionKeys: string[], scopeId: CanonicalId<"center">) {
  const userId = createCanonicalId<"access_user">();
  const identityId = createCanonicalId<"access_external_identity">();
  const subject = `${prefix}-${userId}`;
  const email = `${prefix}-${userId.slice(-8)}@pino.invalid`;
  await db.batch([
    db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").bind(userId, effectiveAt, effectiveAt),
    db.prepare("INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)")
      .bind(identityId, userId, subject, email, effectiveAt, effectiveAt),
  ]);
  const roleId = await access.createRole(context(), founder, { roleKey: `${prefix}-${userId.slice(-8)}`, displayName: prefix, permissionKeys });
  await access.assignRole(context(), founder, { userId, roleId, scopeType: "CENTER", scopeId });
  return { identity: verifiedIdentity(subject, email) };
}

function verifiedIdentity(subject: string, email: string): VerifiedAccessIdentity {
  return { provider: "cloudflare_access", subject, email, issuer: "https://pino.cloudflareaccess.com", audience: ["bo"], expiresAt: 4_102_444_800 };
}

async function createOtherCenter(): Promise<CanonicalId<"center">> {
  const id = createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'toppi-other','Toppi Other','Asia/Ho_Chi_Minh','active',?,?)").bind(id, effectiveAt, effectiveAt).run();
  return id;
}
