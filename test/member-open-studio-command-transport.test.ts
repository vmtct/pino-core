import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import type { ParentPrincipal } from "../src/modules/identity/domain/parent-auth";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { toErrorResponse } from "../src/platform/errors/error-response";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { memberOpenStudioCommands, type MemberOpenStudioCommandDependencies } from "../src/transport/http/routes/member-open-studio-commands";

const at = "2026-09-10T10:00:00.000Z";
const parentId = createCanonicalId<"parent_user">();
const parentSessionId = createCanonicalId<"parent_auth_session">();
const sponsorA = createCanonicalId<"student_profile">();
const sponsorB = createCanonicalId<"student_profile">();
const siblingId = createCanonicalId<"student_profile">();
const unrelatedStudent = createCanonicalId<"student_profile">();
const passId = createCanonicalId<"open_studio_pass">();
const listingId = createCanonicalId<"open_studio_listing">();
const claimId = createCanonicalId<"open_studio_pass_claim">();
const reservationId = createCanonicalId<"booking">();
const sessionId = createCanonicalId<"session">();
const bearerToken = "a".repeat(43);

describe("F1C4B MEMBER Open Studio eligibility transport", () => {
  it("authorizes the sponsor and returns the exact bounded pure eligibility decision", async () => {
    const dependencies = fixture();
    const response = await call(
      `/v1/member/students/${sponsorA}/open-studio/claim-eligibility?passId=${passId}&listingId=${listingId}&participantMode=OWNER`,
      dependencies,
      { headers: bearer() },
    );
    expect(response.status).toBe(200);
    expect(await data(response)).toEqual({ passId, listingId, participantMode: "OWNER", eligible: true, reasons: [] });
    expect(dependencies.resolver.requireStudent).toHaveBeenCalledWith(expect.objectContaining({ parentUserId: parentId }), sponsorA, at);
    expect(dependencies.commands.evaluateMemberClaimEligibility).toHaveBeenCalledWith({
      parentUserId: parentId, sponsorStudentId: sponsorA, passId, listingId, participantMode: "OWNER", siblingStudentId: null, effectiveAt: at,
    });
    for (const command of ["admitOwner", "admitExistingSibling", "admitPrecanonicalSibling", "admitGuest", "cancelMemberOpenStudioReservation"] as const) {
      expect(dependencies.commands[command]).not.toHaveBeenCalled();
    }
  });

  it("accepts only exact target query context and passes an existing sibling to canonical authority", async () => {
    const dependencies = fixture();
    const exact = await call(
      `/v1/member/students/${sponsorA}/open-studio/claim-eligibility?passId=${passId}&listingId=${listingId}&participantMode=SIBLING&siblingStudentId=${siblingId}`,
      dependencies,
      { headers: bearer() },
    );
    const extra = await call(
      `/v1/member/students/${sponsorA}/open-studio/claim-eligibility?passId=${passId}&listingId=${listingId}&participantMode=OWNER&policyVersion=2`,
      dependencies,
      { headers: bearer() },
    );
    const incompatible = await call(
      `/v1/member/students/${sponsorA}/open-studio/claim-eligibility?passId=${passId}&listingId=${listingId}&participantMode=GUEST&siblingStudentId=${siblingId}`,
      dependencies,
      { headers: bearer() },
    );
    expect([exact.status, extra.status, incompatible.status]).toEqual([200, 400, 400]);
    expect(dependencies.commands.evaluateMemberClaimEligibility).toHaveBeenCalledWith(expect.objectContaining({ participantMode: "SIBLING", siblingStudentId: siblingId }));
  });
});

describe("F1C4B MEMBER Open Studio admission transport", () => {
  it("maps OWNER without accepting a participant, actor, membership, Claim, capacity, Policy, or Center override", async () => {
    const dependencies = fixture();
    const response = await admission(sponsorA, dependencies, { passId, listingId, participantMode: "OWNER" }, "owner-key");
    expect(response.status).toBe(201);
    expect(await data(response)).toEqual({
      claimId, reservation: { id: reservationId, type: "BOOKING", status: "CONFIRMED" }, claimStatus: "RESERVED",
      listingId, session: { id: sessionId }, participantMode: "OWNER",
    });
    const [ownerContext, ownerInput] = vi.mocked(dependencies.commands.admitOwner).mock.calls[0]!;
    expect(ownerContext.actor).toMatchObject({ actorType: "parent_user", actorId: parentId });
    expect(ownerInput).toMatchObject({ parentUserId: parentId, sponsorStudentId: sponsorA, passId, listingId });
    expect(ownerInput.idempotencyKeyHash).toMatch(/^[0-9a-f]{64}$/);
    for (const forbidden of ["participantStudentId", "parentUserId", "membershipId", "claimId", "capacityOverride", "policyVersionId", "centerId"]) {
      const rejected = await admission(sponsorA, fixture(), { passId, listingId, participantMode: "OWNER", [forbidden]: sponsorB }, `bad-${forbidden}`);
      expect(rejected.status).toBe(400);
    }
  });

  it("selects existing and pre-canonical SIBLING authority with exact Registration identity", async () => {
    const existing = fixture();
    const existingResponse = await admission(sponsorA, existing, {
      passId, listingId, participantMode: "SIBLING",
      sibling: { kind: "EXISTING_STUDENT", studentId: siblingId, registration: registration("Known sibling", "FULL_DATE") },
    }, "known-sibling");
    const precanonical = fixture();
    const preResponse = await admission(sponsorA, precanonical, {
      passId, listingId, participantMode: "SIBLING",
      sibling: { kind: "REGISTRATION", registration: registration("Future sibling", "YEAR_MONTH") },
    }, "future-sibling");
    expect([existingResponse.status, preResponse.status]).toEqual([201, 201]);
    const existingInput = vi.mocked(existing.commands.admitExistingSibling).mock.calls[0]![1];
    const preInput = vi.mocked(precanonical.commands.admitPrecanonicalSibling).mock.calls[0]![1];
    expect(existingInput).toMatchObject({ siblingStudentId: siblingId, registrationDetails: { birthPrecision: "FULL_DATE", birthDay: 12 } });
    expect(preInput).toMatchObject({ registrationDetails: { birthPrecision: "YEAR_MONTH", birthDay: null } });
  });

  it("selects Registration-only GUEST authority and rejects ambiguous participant bags or fake DOB precision", async () => {
    const dependencies = fixture();
    const guest = await admission(sponsorA, dependencies, {
      passId, listingId, participantMode: "GUEST", guest: { kind: "REGISTRATION", registration: registration("Guest", "YEAR_MONTH") },
    }, "guest-key");
    const ambiguous = await admission(sponsorA, fixture(), {
      passId, listingId, participantMode: "GUEST", sibling: { kind: "REGISTRATION", registration: registration("Guest", "YEAR_MONTH") },
    }, "ambiguous");
    const fakeDay = await admission(sponsorA, fixture(), {
      passId, listingId, participantMode: "SIBLING",
      sibling: { kind: "REGISTRATION", registration: { ...registration("Sibling", "YEAR_MONTH"), birthDay: 1 } },
    }, "fake-day");
    expect([guest.status, ambiguous.status, fakeDay.status]).toEqual([201, 400, 400]);
    expect(vi.mocked(dependencies.commands.admitGuest).mock.calls[0]![1].registrationDetails.displayName).toBe("Guest");
  });

  it("requires standard idempotency and passes the same key hash on exact replay without transport receipts", async () => {
    const dependencies = fixture();
    const body = { passId, listingId, participantMode: "OWNER" };
    const missing = await admission(sponsorA, dependencies, body);
    const first = await admission(sponsorA, dependencies, body, "same-key");
    const second = await admission(sponsorA, dependencies, body, "same-key");
    expect([missing.status, first.status, second.status]).toEqual([400, 201, 201]);
    const hashes = vi.mocked(dependencies.commands.admitOwner).mock.calls.map(([, input]) => input.idempotencyKeyHash);
    expect(hashes).toHaveLength(2);
    expect(hashes[0]).toBe(hashes[1]);
  });
});

describe("F1C4B MEMBER Open Studio cancellation and surface isolation", () => {
  it("expresses cancellation only, derives the Parent from Bearer authority, and returns a bounded result", async () => {
    const dependencies = fixture();
    const response = await call(
      `/v1/member/students/${sponsorA}/open-studio/claims/${claimId}/cancel`,
      dependencies,
      post({ reason: "Plans changed" }, "cancel-key"),
    );
    expect(response.status).toBe(200);
    expect(await data(response)).toMatchObject({ claimId, claimStatus: "RELEASED", cancellationResult: "RELEASED_CANCELLED" });
    const [cancelContext, cancelInput] = vi.mocked(dependencies.commands.cancelMemberOpenStudioReservation).mock.calls[0]!;
    expect(cancelContext.actor).toMatchObject({ actorType: "parent_user", actorId: parentId });
    expect(cancelInput).toMatchObject({ parentUserId: parentId, claimId, reason: "Plans changed" });
    expect(cancelInput.idempotencyKeyHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("denies anonymous, Staff-header fallback, and unrelated sponsor routes before application authority", async () => {
    const dependencies = fixture();
    vi.mocked(dependencies.resolver.resolve).mockImplementation((request) => {
      if (request.headers.get("authorization") !== `Bearer ${bearerToken}`) unauthorized();
      return Promise.resolve(member());
    });
    vi.mocked(dependencies.resolver.requireStudent).mockImplementation((_principal, student) => {
      if (student === unrelatedStudent) denied();
      return Promise.resolve({ id: student, displayName: "Authorized" });
    });
    const path = `/v1/member/students/${sponsorA}/open-studio/admissions`;
    const anonymous = await call(path, dependencies, post({ passId, listingId, participantMode: "OWNER" }, "anon", false));
    const staff = await call(path, dependencies, { ...post({ passId, listingId, participantMode: "OWNER" }, "staff", false), headers: { "idempotency-key": "staff", "cf-access-jwt-assertion": "staff" } });
    const unrelated = await admission(unrelatedStudent, dependencies, { passId, listingId, participantMode: "OWNER" }, "unrelated");
    expect([anonymous.status, staff.status, unrelated.status]).toEqual([401, 401, 403]);
    expect(dependencies.commands.admitOwner).not.toHaveBeenCalled();
  });

  it("exposes no raw MEMBER Claim, Booking, Registration, Student, consume, or release operation", async () => {
    const dependencies = fixture();
    const paths = [
      "/v1/member/open-studio/claims", `/v1/member/open-studio/claims/${claimId}/release`, `/v1/member/open-studio/claims/${claimId}/consume`,
      "/v1/member/bookings", "/v1/member/registrations", "/v1/member/students",
    ];
    for (const path of paths) expect(await direct(path, dependencies, { method: "POST", headers: bearer() })).toBeNull();
  });
});

function fixture(): MemberOpenStudioCommandDependencies {
  const resolver = {
    resolve: vi.fn(() => Promise.resolve(member())),
    requireStudent: vi.fn((_principal: ParentPrincipal, student: CanonicalId<"student_profile">) => Promise.resolve({ id: student, displayName: "Authorized Student" })),
  };
  const success = (participantMode: "OWNER" | "SIBLING" | "GUEST" = "OWNER") => Promise.resolve({
    claimId, reservation: { id: reservationId, type: participantMode === "OWNER" ? "BOOKING" as const : "REGISTRATION" as const, status: "CONFIRMED" as const },
    status: "RESERVED" as const, listingId, sessionId, participantMode,
  });
  const commands = {
    evaluateMemberClaimEligibility: vi.fn((input: { participantMode: "OWNER" | "SIBLING" | "GUEST" }) => Promise.resolve({ participantMode: input.participantMode, eligible: true, reasons: [] })),
    admitOwner: vi.fn(() => success("OWNER")),
    admitExistingSibling: vi.fn(() => success("SIBLING")),
    admitPrecanonicalSibling: vi.fn(() => success("SIBLING")),
    admitGuest: vi.fn(() => success("GUEST")),
    cancelMemberOpenStudioReservation: vi.fn(() => Promise.resolve({
      claimId, reservation: { id: reservationId, type: "BOOKING" as const, status: "CANCELLED" }, status: "RELEASED" as const,
      listingId, sessionId, participantMode: "OWNER" as const, cancellationResult: "RELEASED_CANCELLED" as const,
    })),
  };
  return { resolver, commands, clock: () => new Date(at) };
}

function member() {
  return {
    principal: { principalType: "PARENT_USER" as const, parentUserId: parentId, sessionId: parentSessionId, issuedAt: at, expiresAt: "2026-10-01T00:00:00.000Z" },
    context: { ...createRequestContext("development"), actor: { actorType: "parent_user" as const, actorId: parentId, sessionId: parentSessionId } },
  };
}

function registration(displayName: string, precision: "YEAR_MONTH" | "FULL_DATE") {
  return {
    displayName, birthYear: 2018, birthMonth: 6, birthDay: precision === "FULL_DATE" ? 12 : null, birthPrecision: precision,
    guardianDisplayName: "Guardian", contactType: "PHONE", contactValue: "+84901234567",
  };
}

async function admission(studentId: CanonicalId<"student_profile">, dependencies: MemberOpenStudioCommandDependencies, body: Record<string, unknown>, key?: string) {
  return call(`/v1/member/students/${studentId}/open-studio/admissions`, dependencies, post(body, key));
}
async function direct(path: string, dependencies: MemberOpenStudioCommandDependencies, init: RequestInit) {
  return memberOpenStudioCommands(new Request(`https://core.test${path}`, init), env, createRequestContext("development"), dependencies);
}
async function call(path: string, dependencies: MemberOpenStudioCommandDependencies, init: RequestInit = {}) {
  const context = createRequestContext("development");
  try { return (await memberOpenStudioCommands(new Request(`https://core.test${path}`, init), env, context, dependencies)) ?? new Response(null, { status: 404 }); }
  catch (error) { return toErrorResponse(error, context.requestId); }
}
function post(body: Record<string, unknown>, key?: string, authenticated = true): RequestInit {
  return { method: "POST", headers: { "content-type": "application/json", ...(authenticated ? bearer() : {}), ...(key ? { "idempotency-key": key } : {}) }, body: JSON.stringify(body) };
}
function bearer() { return { authorization: `Bearer ${bearerToken}` }; }
async function data(response: Response) { return (await response.json<{ data: unknown }>()).data; }
function unauthorized(): never { throw new DomainError({ code: ErrorCode.ParentAuthSessionInvalid, message: "Member authentication is required", category: "unauthorized", httpStatus: 401 }); }
function denied(): never { throw new DomainError({ code: ErrorCode.ParentStudentAccessDenied, message: "Parent is not authorized for the requested Student", category: "forbidden", httpStatus: 403 }); }
