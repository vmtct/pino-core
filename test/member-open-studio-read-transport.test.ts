import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import type { ParentPrincipal } from "../src/modules/identity/domain/parent-auth";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { toErrorResponse } from "../src/platform/errors/error-response";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { memberOpenStudio, type MemberOpenStudioRouteDependencies } from "../src/transport/http/routes/member-open-studio";

const at = "2026-09-10T10:00:00.000Z";
const parentId = createCanonicalId<"parent_user">();
const parentSessionId = createCanonicalId<"parent_auth_session">();
const studentId = createCanonicalId<"student_profile">();
const unrelatedStudentId = createCanonicalId<"student_profile">();
const passId = createCanonicalId<"open_studio_pass">();
const listingId = createCanonicalId<"open_studio_listing">();
const sessionId = createCanonicalId<"session">();
const pathId = createCanonicalId<"path_program">();
const syllabusId = createCanonicalId<"syllabus">();
const claimId = createCanonicalId<"open_studio_pass_claim">();
const bookingId = createCanonicalId<"booking">();
const bearerToken = "a".repeat(43);

const opportunity = {
  passId, listingId, experienceType: "KHAM_PHA" as const,
  session: { id: sessionId, localDate: "2026-09-12", scheduledStartsAt: "2026-09-12T10:00:00.000Z", scheduledEndsAt: "2026-09-12T11:30:00.000Z" },
  path: { id: pathId, code: "PIANO", displayName: "PianoHouse" },
  syllabus: { id: syllabusId, title: "Always With Me" },
};

const projection = {
  opportunities: [opportunity],
  reservations: [{
    ...opportunity,
    claimId,
    reservation: { id: bookingId, type: "BOOKING" as const, status: "CONFIRMED" },
    claimStatus: "RESERVED" as const,
  }],
};

describe("MEMBER Open Studio Explore read", () => {
  it("authorizes the active Student and returns only the bounded Explore projection", async () => {
    const dependencies = fixture();
    const response = await call(`/v1/member/students/${studentId}/open-studio`, dependencies);
    expect(response.status).toBe(200);
    expect(await data(response)).toEqual({
      student: { id: studentId, displayName: "Piner A" },
      ...projection,
      asOf: at,
    });
    expect(dependencies.explore.forStudent).toHaveBeenCalledWith(studentId, at);
  });

  it("fails closed for unrelated Student context before reading Explore", async () => {
    const dependencies = fixture();
    vi.mocked(dependencies.resolver.requireStudent).mockImplementation((_principal, requested) => {
      if (requested === unrelatedStudentId) denied();
      return Promise.resolve({ id: requested, displayName: "Piner A" });
    });
    const response = await call(`/v1/member/students/${unrelatedStudentId}/open-studio`, dependencies);
    expect(response.status).toBe(403);
    expect(dependencies.explore.forStudent).not.toHaveBeenCalled();
  });

  it("rejects query overrides and non-GET methods", async () => {
    const dependencies = fixture();
    const withQuery = await call(`/v1/member/students/${studentId}/open-studio?centerId=${pathId}`, dependencies);
    const posted = await call(`/v1/member/students/${studentId}/open-studio`, dependencies, { method: "POST", headers: bearer() });
    expect([withQuery.status, posted.status]).toEqual([400, 405]);
  });
});

function fixture(): MemberOpenStudioRouteDependencies {
  return {
    resolver: {
      resolve: vi.fn(() => Promise.resolve(member())),
      requireStudent: vi.fn((_principal: ParentPrincipal, requested: CanonicalId<"student_profile">) => Promise.resolve({ id: requested, displayName: "Piner A" })),
    },
    explore: { forStudent: vi.fn(() => Promise.resolve(projection)) },
    clock: () => new Date(at),
  };
}

function member() {
  return {
    principal: { principalType: "PARENT_USER" as const, parentUserId: parentId, sessionId: parentSessionId, issuedAt: at, expiresAt: "2026-10-01T00:00:00.000Z" },
    context: { ...createRequestContext("development"), actor: { actorType: "parent_user" as const, actorId: parentId, sessionId: parentSessionId } },
  };
}

async function call(path: string, dependencies: MemberOpenStudioRouteDependencies, init: RequestInit = { headers: bearer() }) {
  const context = createRequestContext("development");
  try {
    return (await memberOpenStudio(
      new Request(`https://core.test${path}`, init),
      { APP_ENV: "development" } as Env,
      context,
      dependencies,
    )) ?? new Response(null, { status: 404 });
  } catch (error) {
    return toErrorResponse(error, context.requestId);
  }
}
function bearer() { return { authorization: `Bearer ${bearerToken}` }; }
async function data(response: Response) { return (await response.json<{ data: unknown }>()).data; }
function denied(): never {
  throw new DomainError({
    code: ErrorCode.ParentStudentAccessDenied,
    message: "Parent is not authorized for the requested Student",
    category: "forbidden",
    httpStatus: 403,
  });
}
