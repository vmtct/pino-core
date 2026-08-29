import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import type { AccessibleStudentSummary, ParentPrincipal } from "../src/modules/identity/domain/parent-auth";
import type { MemberJourneyProjection, PianoHouseJourneySummary } from "../src/modules/learner-journey/domain/member-journey";
import { MemberHomeService, PINER_HOME_F0_RESOLVER_VERSION } from "../src/modules/piner-home/application/member-home-service";
import type { HomeExploreCandidate, HomeRecoveryCandidate, HomeRetainedValueCandidate, HomeTouchpointCandidate } from "../src/modules/piner-home/domain/member-home";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { toErrorResponse } from "../src/platform/errors/error-response";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { memberHome, type MemberHomeRouteDependencies } from "../src/transport/http/routes/member-home";
import { executeParentMemberHttpRequest } from "../src/transport/member/member-http-transport";

const at = "2026-09-10T10:00:00.000Z";
const student: AccessibleStudentSummary = { id: createCanonicalId<"student_profile">(), displayName: "Home Learner" };
const pathId = createCanonicalId<"path_program">();

function home(overrides: Partial<{
  recovery: HomeRecoveryCandidate[] | Error;
  touchpoints: HomeTouchpointCandidate[] | Error;
  journey: MemberJourneyProjection | Error;
  explore: HomeExploreCandidate[] | Error;
  retained: HomeRetainedValueCandidate[] | Error;
}> = {}) {
  const read = <T>(value: T | Error | undefined, fallback: T) => () => {
    if (value instanceof Error) return Promise.reject(value);
    return Promise.resolve(value ?? fallback);
  };
  return new MemberHomeService({
    recovery: { forStudent: read(overrides.recovery, []) },
    touchpoints: { forStudent: read(overrides.touchpoints, []) },
    journey: { readForStudent: read(overrides.journey, emptyJourney()) },
    explore: { forStudent: read(overrides.explore, []) },
    retained: { forStudent: read(overrides.retained, []) },
  });
}

function pianoJourney(): PianoHouseJourneySummary {
  return {
    journeyId: createCanonicalId<"student_repertoire_progress">(),
    path: { id: pathId, key: "pianohouse", displayName: "PianoHouse" },
    definition: { owner: "PIANO_PROGRESSION_PROFILE", id: createCanonicalId<"piano_progression_profile">(), version: 1 },
    track: null,
    grammar: "REPERTOIRE_PIECE",
    focus: { id: createCanonicalId<"piano_repertoire_item">(), label: "Always With Me", note: null },
    progress: {
      kind: "REPERTOIRE_PIECE",
      repertoireItem: { id: createCanonicalId<"piano_repertoire_item">(), title: "Always With Me", repertoireClass: "HANH_TRINH" },
      achievedMilestoneCount: 3,
      totalMilestoneCount: 10,
      currentMilestone: { number: 4, code: "L4", label: "Hai tay" },
    },
    lastRecognizedAt: "2026-09-09T10:00:00.000Z",
  };
}

function journeyProjection(journey = pianoJourney()): MemberJourneyProjection {
  return {
    state: "READY",
    student,
    paths: [{ path: journey.path, support: "SUPPORTED", unsupportedReason: null, journeys: [journey] }],
    journeys: [journey],
    asOf: at,
  };
}
function emptyJourney(): MemberJourneyProjection {
  return { state: "NO_ACTIVE_JOURNEY", student, paths: [], journeys: [], asOf: at };
}
function infra(): DomainError {
  return new DomainError({ code: ErrorCode.Internal, message: "source unavailable", category: "infrastructure", httpStatus: 503 });
}
function touchpoint(start: string, commitment: HomeTouchpointCandidate["commitment"] = "CONFIRMED"): HomeTouchpointCandidate {
  return {
    sessionId: createCanonicalId<"session">(), sourceKind: "BOOKING", sourceId: createCanonicalId<"booking">(), commitment,
    scheduledStartsAt: start, scheduledEndsAt: new Date(Date.parse(start) + 90 * 60 * 1000).toISOString(), pathProgramId: pathId,
  };
}

describe("Piner Home F0 deterministic resolver", () => {
  it("resolves Path continuation deterministically and keeps Priority 2 absent", async () => {
    const journey = pianoJourney();
    const service = home({ journey: journeyProjection(journey) });
    const first = await service.readForStudent(student, at);
    const second = await service.readForStudent(student, at);
    expect(second).toEqual(first);
    expect(first).toMatchObject({
      state: "READY",
      primaryAction: { kind: "CONTINUE_JOURNEY", reasonCode: "ACTIVE_PATH_CONTINUATION", target: { kind: "JOURNEY", journeyId: journey.journeyId } },
      journey: { journeyId: journey.journeyId, focusLabel: "Always With Me", currentMilestoneLabel: "Hai tay" },
      recentOutcome: null,
      resolverVersion: PINER_HOME_F0_RESOLVER_VERSION,
    });
  });

  it("promotes confirmed physical touchpoints only inside four hours", async () => {
    const inside = touchpoint("2026-09-10T13:00:00.000Z");
    const result = await home({ touchpoints: [inside], journey: journeyProjection() }).readForStudent(student, at);
    expect(result.primaryAction).toMatchObject({ kind: "PHYSICAL_TOUCHPOINT", target: { kind: "SESSION", sessionId: inside.sessionId } });
    expect(result.nextTouchpoint).toMatchObject({ sessionId: inside.sessionId, commitment: "CONFIRMED" });

    const outside = touchpoint("2026-09-10T15:00:00.000Z");
    const later = await home({ touchpoints: [outside], journey: journeyProjection() }).readForStudent(student, at);
    expect(later.primaryAction?.kind).toBe("CONTINUE_JOURNEY");
    expect(later.nextTouchpoint?.sessionId).toBe(outside.sessionId);
  });

  it("never promotes pending physical state as confirmed commitment", async () => {
    const pending = touchpoint("2026-09-10T11:00:00.000Z", "PENDING");
    const result = await home({ touchpoints: [pending], journey: journeyProjection() }).readForStudent(student, at);
    expect(result.primaryAction?.kind).toBe("CONTINUE_JOURNEY");
    expect(result.nextTouchpoint).toMatchObject({ sessionId: pending.sessionId, commitment: "PENDING" });
  });

  it("degrades instead of falling through when a registered higher source is unavailable", async () => {
    const result = await home({ touchpoints: infra(), journey: journeyProjection() }).readForStudent(student, at);
    expect(result.state).toBe("DEGRADED");
    expect(result.primaryAction).toBeNull();
    expect(result.journey?.focusLabel).toBe("Always With Me");
  });

  it("does not let an unavailable lower source block a safe higher-priority action", async () => {
    const result = await home({ journey: journeyProjection(), explore: infra() }).readForStudent(student, at);
    expect(result.state).toBe("READY");
    expect(result.primaryAction?.kind).toBe("CONTINUE_JOURNEY");
  });

  it("falls through from Journey to Explore and then retained value in canonical order", async () => {
    const explore: HomeExploreCandidate = {
      passId: createCanonicalId<"open_studio_pass">(), listingId: createCanonicalId<"open_studio_listing">(),
      sessionId: createCanonicalId<"session">(), pathProgramId: pathId, scheduledStartsAt: "2026-09-12T10:00:00.000Z",
    };
    const exploreResult = await home({ explore: [explore] }).readForStudent(student, at);
    expect(exploreResult.primaryAction).toMatchObject({ kind: "EXPLORE_RETURN", target: { kind: "OPEN_STUDIO", listingId: explore.listingId } });

    const retained: HomeRetainedValueCandidate = { pathProgramId: pathId, pathDisplayName: "PianoHouse", retainedItemCount: 2 };
    const retainedResult = await home({ retained: [retained] }).readForStudent(student, at);
    expect(retainedResult.primaryAction).toMatchObject({ kind: "VIEW_RETAINED_VALUE", target: { kind: "MEMBER_CONTENT_LIBRARY", pathProgramId: pathId } });
  });

  it("returns neutral only when every registered F0 source is complete and empty", async () => {
    const result = await home().readForStudent(student, at);
    expect(result).toMatchObject({ state: "NEUTRAL", primaryAction: null, nextTouchpoint: null, journey: null, recentOutcome: null });
  });

  it("allows recovery to outrank all lower sources", async () => {
    const recovery: HomeRecoveryCandidate = { reasonCode: "MEMBER_CONTEXT_RECOVERY", target: { kind: "MEMBER_CONTEXT", recovery: "RESOLVE_STUDENT" }, effectiveAt: at };
    const result = await home({ recovery: [recovery], touchpoints: infra(), journey: infra(), explore: infra(), retained: infra() }).readForStudent(student, at);
    expect(result.state).toBe("READY");
    expect(result.primaryAction).toMatchObject({ kind: "RECOVERY", reasonCode: "MEMBER_CONTEXT_RECOVERY" });
  });
});

describe("private member Home authorization boundary", () => {
  it("re-authorizes the requested Student and emits a no-store DTO", async () => {
    const dependencies = routeDependencies(student);
    const response = await callHome(student.id, dependencies);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(dependencies.resolver.requireStudent).toHaveBeenCalledOnce();
    expect(dependencies.home.readForStudent).toHaveBeenCalledWith(student, at);
    expect(await data(response)).toMatchObject({ state: "NEUTRAL", student, recentOutcome: null });
  });

  it("denies unrelated or malformed Student ids before the Home reader", async () => {
    const unrelated = createCanonicalId<"student_profile">();
    const dependencies = routeDependencies(student);
    vi.mocked(dependencies.resolver.requireStudent).mockImplementation((_principal, requested) => {
      if (requested !== student.id) denied();
      return Promise.resolve(student);
    });
    expect((await callHome(unrelated, dependencies)).status).toBe(403);
    expect(dependencies.home.readForStudent).not.toHaveBeenCalled();
    expect((await callHome("not-a-canonical-id", dependencies)).status).toBe(400);
    expect(dependencies.home.readForStudent).not.toHaveBeenCalled();
  });

  it("keeps Home on the private control plane and rejects anonymous reads", async () => {
    const response = await executeParentMemberHttpRequest(env, new Request(`https://member-core.internal/v1/member/students/${student.id}/home`));
    expect(response.status).toBe(401);
    expect(response.headers.get("x-request-id")).toBeTruthy();
  });
});

function routeDependencies(accessible: AccessibleStudentSummary): MemberHomeRouteDependencies {
  const member = authenticatedMember();
  return {
    resolver: {
      resolve: vi.fn(() => Promise.resolve(member)),
      requireStudent: vi.fn(() => Promise.resolve(accessible)),
    },
    home: {
      readForStudent: vi.fn((value: AccessibleStudentSummary) => Promise.resolve({
        state: "NEUTRAL" as const,
        student: value,
        primaryAction: null,
        nextTouchpoint: null,
        journey: null,
        recentOutcome: null,
        asOf: at,
        resolverVersion: PINER_HOME_F0_RESOLVER_VERSION,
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
  return { principal, context: createRequestContext("development") };
}
async function callHome(studentId: string, dependencies: MemberHomeRouteDependencies): Promise<Response> {
  const request = new Request(`https://member-core.internal/v1/member/students/${studentId}/home`, { headers: { authorization: `Bearer ${"a".repeat(43)}` } });
  const context = createRequestContext("development");
  try { return await memberHome(request, env, context, dependencies) ?? new Response(null, { status: 404 }); }
  catch (error) { return toErrorResponse(error, context.requestId); }
}
async function data(response: Response) { return (await response.json<{ data: unknown }>()).data; }
function denied(): never {
  throw new DomainError({ code: ErrorCode.ParentStudentAccessDenied, message: "Parent is not authorized for the requested Student", category: "forbidden", httpStatus: 403 });
}
