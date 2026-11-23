import "./helpers/enable-legacy-person-actor-fixture-views";
import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { PathProgramService } from "../src/modules/catalog/application/path-program-service";
import { PianoCatalogService } from "../src/modules/catalog/application/piano-catalog-service";
import type { AccessibleStudentSummary, ParentPrincipal } from "../src/modules/identity/domain/parent-auth";
import { MemberJourneyService } from "../src/modules/learner-journey/application/member-journey-service";
import { PianoProgressService } from "../src/modules/learning-progress/application/piano-progress-service";
import { SubscriptionService } from "../src/modules/membership/application/subscription-service";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { toErrorResponse } from "../src/platform/errors/error-response";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { memberJourney, type MemberJourneyRouteDependencies } from "../src/transport/http/routes/member-journey";
import { executeParentMemberHttpRequest } from "../src/transport/member/member-http-transport";

const db = env.DB;
const at = "2026-09-10T10:00:00.000Z";
const context = () => createRequestContext("development");
const paths = new PathProgramService(db, () => new Date(at));
const catalog = new PianoCatalogService(db, () => new Date(at));
const piano = new PianoProgressService(db, catalog, () => new Date(at));
const membership = new SubscriptionService(db, () => new Date(at));
const journey = new MemberJourneyService({ paths, membership, pianoCatalog: catalog, pianoProgress: piano });
describe("Learner Journey PianoHouse F0 projection", () => {
  it("returns source-native PianoHouse progress with definition provenance and no global level", async () => {
    const student = await makeStudent("Journey Piano");
    const pianohouse = await pathByCode("pianohouse");
    await activateSubscription(student.id, pianohouse.id, "a");
    const profile = (await catalog.profiles()).find((value) => value.code === "HANH_TRINH_V1")!;
    const item = await catalog.createItem(context(), {
      pathProgramId: pianohouse.id,
      code: unique("journey-piece"),
      title: "Always With Me",
      repertoireClass: "HANH_TRINH",
      progressionProfileId: profile.id,
      status: "PUBLISHED",
    });
    const progress = await piano.startRepertoireProgress(context(), {
      studentProfileId: student.id,
      pianoRepertoireItemId: item.id,
      startedAt: at,
      idempotencyKeyHash: hash("1"),
      requestFingerprint: hash("2"),
    });
    const staff = await makeStaff("Journey assessor");
    await piano.achieveMilestone(context(), {
      studentRepertoireProgressId: progress.id,
      progressionMilestoneId: profile.milestones[0]!.id,
      achievedAt: "2026-09-10T10:30:00.000Z",
      assessedByStaffId: staff,
      idempotencyKeyHash: hash("3"),
      requestFingerprint: hash("4"),
    });

    const result = await journey.readForStudent(student, at);
    expect(result).toMatchObject({
      state: "READY",
      student,
      paths: [{ path: { id: pianohouse.id, key: "pianohouse" }, support: "SUPPORTED" }],
      journeys: [{
        journeyId: progress.id,
        definition: { owner: "PIANO_PROGRESSION_PROFILE", id: profile.id, version: profile.version },
        grammar: "REPERTOIRE_PIECE",
        focus: { id: item.id, label: "Always With Me" },
        progress: { achievedMilestoneCount: 1, totalMilestoneCount: 10, currentMilestone: { number: 2 } },
        lastRecognizedAt: "2026-09-10T10:30:00.000Z",
      }],
    });
    const serialized = JSON.stringify(result);
    for (const forbidden of ["globalLevel", "percentage", "assessmentNote", "assessedByStaffId"]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it("distinguishes supported-empty from unsupported-only and never borrows another Path grammar", async () => {
    const emptyPiano = await makeStudent("Empty Piano");
    const pianohouse = await pathByCode("pianohouse");
    await activateSubscription(emptyPiano.id, pianohouse.id, "b");
    expect(await journey.readForStudent(emptyPiano, at)).toMatchObject({
      state: "NO_ACTIVE_JOURNEY",
      paths: [{ path: { key: "pianohouse" }, support: "SUPPORTED", journeys: [] }],
      journeys: [],
    });

    const artOnly = await makeStudent("Art only");
    const artchitect = await pathByCode("artchitect");
    await activateSubscription(artOnly.id, artchitect.id, "c");
    expect(await journey.readForStudent(artOnly, at)).toMatchObject({
      state: "NO_SUPPORTED_PATH",
      paths: [{ path: { key: "artchitect" }, support: "UNSUPPORTED", unsupportedReason: "ADAPTER_NOT_IMPLEMENTED", journeys: [] }],
      journeys: [],
    });
  });
  it("keeps stopped progress and progress without current commercial Path out of the current Journey", async () => {
    const pianohouse = await pathByCode("pianohouse");
    const profile = (await catalog.profiles()).find((value) => value.code === "KHOI_HANH_V1")!;
    const item = await catalog.createItem(context(), {
      pathProgramId: pianohouse.id,
      code: unique("stopped-piece"),
      title: "Starter",
      repertoireClass: "KHOI_HANH",
      progressionProfileId: profile.id,
    });
    const stoppedStudent = await makeStudent("Stopped Piano");
    await activateSubscription(stoppedStudent.id, pianohouse.id, "d");
    const current = await piano.startRepertoireProgress(context(), {
      studentProfileId: stoppedStudent.id, pianoRepertoireItemId: item.id, startedAt: at,
      idempotencyKeyHash: hash("5"), requestFingerprint: hash("6"),
    });
    const staff = await makeStaff("Stop staff");
    await piano.stopRepertoireProgress(context(), current.id, {
      stoppedAt: "2026-09-10T11:00:00.000Z", stoppedByStaffId: staff, reason: "Pause piece", expectedVersion: 1,
    });
    expect(await journey.readForStudent(stoppedStudent, at)).toMatchObject({ state: "NO_ACTIVE_JOURNEY", journeys: [] });

    const noSubscription = await makeStudent("No Subscription");
    await piano.startRepertoireProgress(context(), {
      studentProfileId: noSubscription.id, pianoRepertoireItemId: item.id, startedAt: at,
      idempotencyKeyHash: hash("7"), requestFingerprint: hash("8"),
    });
    expect(await journey.readForStudent(noSubscription, at)).toMatchObject({ state: "NO_ACTIVE_JOURNEY", paths: [], journeys: [] });

    const draftStudent = await makeStudent("Draft Piano");
    await activateSubscription(draftStudent.id, pianohouse.id, "0");
    await piano.startRepertoireProgress(context(), { studentProfileId: draftStudent.id, pianoRepertoireItemId: item.id, startedAt: at, idempotencyKeyHash: hash("0"), requestFingerprint: hash("b") });
    expect(await journey.readForStudent(draftStudent, at)).toMatchObject({ state: "NO_ACTIVE_JOURNEY", journeys: [] });
  });
  it("keeps mixed Path support explicit and removes completed Piano pieces from current Journey", async () => {
    const student = await makeStudent("Mixed Paths");
    const pianohouse = await pathByCode("pianohouse");
    const artchitect = await pathByCode("artchitect");
    await activateSubscription(student.id, pianohouse.id, "e");
    await activateSubscription(student.id, artchitect.id, "f");
    const profile = (await catalog.profiles()).find((value) => value.code === "KHOI_HANH_V1")!;
    const item = await catalog.createItem(context(), { pathProgramId: pianohouse.id, code: unique("mixed-piece"), title: "Mixed Piece", repertoireClass: "KHOI_HANH", progressionProfileId: profile.id, status: "PUBLISHED" });
    const progress = await piano.startRepertoireProgress(context(), { studentProfileId: student.id, pianoRepertoireItemId: item.id, startedAt: at, idempotencyKeyHash: hash("9"), requestFingerprint: hash("a") });
    const initial = await journey.readForStudent(student, at);
    expect(initial.state).toBe("READY");
    expect(initial.paths.map((value) => [value.path.key, value.support])).toEqual([["artchitect", "UNSUPPORTED"], ["pianohouse", "SUPPORTED"]]);
    const staff = await makeStaff("Completion staff");
    for (const [index, milestone] of profile.milestones.entries()) await piano.achieveMilestone(context(), { studentRepertoireProgressId: progress.id, progressionMilestoneId: milestone.id, achievedAt: new Date(Date.parse(at) + (index + 1) * 60000).toISOString(), assessedByStaffId: staff, idempotencyKeyHash: hash(index === 0 ? "b" : "c"), requestFingerprint: hash(index === 0 ? "d" : "e") });
    const completed = await journey.readForStudent(student, at);
    expect(completed).toMatchObject({ state: "NO_ACTIVE_JOURNEY", journeys: [] });
    const artchitectProjection = completed.paths.find((value) => value.path.key === "artchitect");
    expect(artchitectProjection).toMatchObject({ support: "UNSUPPORTED", unsupportedReason: "ADAPTER_NOT_IMPLEMENTED", journeys: [] });
  });

});

describe("private member Journey authorization boundary", () => {
  it("re-authorizes the requested Student before reading and emits a no-store member DTO", async () => {
    const student = { id: createCanonicalId<"student_profile">(), displayName: "Authorized" };
    const dependencies = routeDependencies(student);
    const response = await callJourney(student.id, dependencies);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(dependencies.resolver.requireStudent).toHaveBeenCalledOnce();
    expect(dependencies.journey.readForStudent).toHaveBeenCalledWith(student, at);
    expect(await data(response)).toMatchObject({ state: "NO_ACTIVE_JOURNEY", student });
  });

  it("denies an unrelated Student before the Journey reader and rejects malformed ids", async () => {
    const student = { id: createCanonicalId<"student_profile">(), displayName: "Allowed" };
    const unrelated = createCanonicalId<"student_profile">();
    const dependencies = routeDependencies(student);
    vi.mocked(dependencies.resolver.requireStudent).mockImplementation((_principal, requested) => {
      if (requested !== student.id) denied();
      return Promise.resolve(student);
    });
    expect((await callJourney(unrelated, dependencies)).status).toBe(403);
    expect(dependencies.journey.readForStudent).not.toHaveBeenCalled();

    expect((await callJourney("not-a-canonical-id", dependencies)).status).toBe(400);
    expect(dependencies.journey.readForStudent).not.toHaveBeenCalled();
  });
  it("keeps the service-binding control plane private and rejects anonymous Journey reads", async () => {
    const student = createCanonicalId<"student_profile">();
    const response = await executeParentMemberHttpRequest(
      env,
      new Request(`https://member-core.internal/v1/member/students/${student}/journey`),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("x-request-id")).toBeTruthy();
  });
});

function routeDependencies(student: AccessibleStudentSummary): MemberJourneyRouteDependencies {
  const member = authenticatedMember();
  return {
    resolver: {
      resolve: vi.fn(() => Promise.resolve(member)),
      requireStudent: vi.fn(() => Promise.resolve(student)),
    },
    journey: {
      readForStudent: vi.fn((value: AccessibleStudentSummary) => Promise.resolve({
        state: "NO_ACTIVE_JOURNEY" as const,
        student: value,
        paths: [],
        journeys: [],
        asOf: at,
      })),
    },
    clock: () => new Date(at),
  };
}
function authenticatedMember() {
  const principal: ParentPrincipal = {
    principalType: "PARENT_USER",
    parentUserId: createCanonicalId<"parent_user">(),
    sessionId: createCanonicalId<"parent_auth_session">(),
  };
  return { principal, context: context() };
}

async function callJourney(studentId: string, dependencies: MemberJourneyRouteDependencies): Promise<Response> {
  const request = new Request(`https://member-core.internal/v1/member/students/${studentId}/journey`, {
    headers: { authorization: `Bearer ${"a".repeat(43)}` },
  });
  const requestContext = context();
  try {
    return await memberJourney(request, env, requestContext, dependencies) ?? new Response(null, { status: 404 });
  } catch (error) {
    return toErrorResponse(error, requestContext.requestId);
  }
}

async function data(response: Response) {
  return (await response.json<{ data: unknown }>()).data;
}

async function makeStudent(displayName: string): Promise<AccessibleStudentSummary> {
  const id = createCanonicalId<"student_profile">();
  await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,6,'YEAR_MONTH','ACTIVE',?,?,1)`)
    .bind(id, displayName, at, at).run();
  return { id, displayName };
}
async function makeStaff(displayName: string): Promise<CanonicalId<"staff_member">> {
  const id = createCanonicalId<"staff_member">();
  await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`)
    .bind(id, displayName, at, at).run();
  return id;
}

async function pathByCode(code: string) {
  const row = await db.prepare(`SELECT id FROM path_programs WHERE code=?`).bind(code).first<{ id: string }>();
  if (!row) throw new Error(`Missing canonical Path ${code}`);
  const path = await paths.get(parseCanonicalId<"path_program">(row.id));
  if (!path) throw new Error(`Missing canonical Path ${code}`);
  return path;
}

async function activateSubscription(
  studentProfileId: CanonicalId<"student_profile">,
  pathProgramId: CanonicalId<"path_program">,
  seed: string,
) {
  const user = createCanonicalId<"access_user">();
  await db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(user, at, at).run();
  return membership.createAndActivate(context(), {
    studentProfileId,
    pathProgramId,
    serviceStartsOn: "2026-09-01",
    weeklyCommitment: 2,
    purchasedUnits: 12,
    createdByUserId: user,
    idempotencyKeyHash: hash(seed),
    requestFingerprint: hash(seed === "f" ? "e" : "f"),
  });
}
function denied(): never {
  throw new DomainError({
    code: ErrorCode.ParentStudentAccessDenied,
    message: "Parent is not authorized for the requested Student",
    category: "forbidden",
    httpStatus: 403,
  });
}

function hash(value: string): string {
  if (!/^[0-9a-f]$/.test(value)) throw new Error("Test hash seed must be hexadecimal");
  return value.repeat(64);
}

function unique(prefix: string): string {
  return `${prefix}-${createCanonicalId().slice(-8)}`.toLowerCase();
}
