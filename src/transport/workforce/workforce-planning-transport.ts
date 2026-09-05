import { createRequestContext } from "../../app/request-context";
import { AccessService } from "../../modules/access-control/application/access-service";
import { preflightAccessRuntime } from "../../modules/access-control/application/access-runtime-preflight";
import type { AccessPrincipal, VerifiedAccessIdentity } from "../../modules/access-control/domain/types";
import { StaffPasswordService } from "../../modules/access-control/application/staff-password-service";
import { CenterService } from "../../modules/center/application/center-service";
import { D1CenterRepository } from "../../modules/center/infrastructure/d1/center-repository";
import { OperatingCycleService } from "../../modules/operating-cycle/application/operating-cycle-service";
import { D1OperatingCycleRepository } from "../../modules/operating-cycle/infrastructure/d1/operating-cycle-repository";
import { PolicyResolver } from "../../modules/policy-center/application/policy-resolver";
import { PolicyCenterAvailabilityGate } from "../../modules/workforce/application/policy-center-adapters";
import { WorkforceShiftOperationsService } from "../../modules/workforce/application/shift-operations-service";
import { WorkforceStaffMemberAccessProofProvider } from "../../modules/workforce/application/staff-member-access-proof-provider";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";

export interface WorkforcePlanningRequest {
  method: string;
  path: string;
  body?: unknown;
  idempotencyKey?: string;
}

export interface WorkforcePlanningResponse {
  status: number;
  body: unknown;
  requestId: string;
}

export async function executeWorkforcePlanningRequest(env: Env, request: WorkforcePlanningRequest, identity: VerifiedAccessIdentity): Promise<WorkforcePlanningResponse> {
  return executePlanningWithPrincipal(env, request, access => access.resolvePrincipal(identity));
}

export async function executeWorkforcePlanningAsPrincipal(env: Env, request: WorkforcePlanningRequest, principal: AccessPrincipal): Promise<WorkforcePlanningResponse> {
  return executePlanningWithPrincipal(env, request, access => access.validatePrincipal(principal));
}

export async function executeWorkforcePlanningPasswordRequest(
  env: Env, request: WorkforcePlanningRequest, token: string,
): Promise<WorkforcePlanningResponse> {
  return executePlanningWithPrincipal(env, request, async () => new StaffPasswordService(env.DB, env.STAFF_PASSWORD_PEPPER ?? "").resolve(token));
}

async function executePlanningWithPrincipal(
  env: Env, request: WorkforcePlanningRequest, resolve: (access: AccessService) => Promise<AccessPrincipal>,
): Promise<WorkforcePlanningResponse> {
  const context = createRequestContext(env.APP_ENV);
  try {
    await preflightAccessRuntime(env.DB, context);
    const access = new AccessService(env.DB);
    const principal = await resolve(access);
    const shifts = shiftService(env, access);
    const method = request.method.toUpperCase();
    const path = request.path.replace(/^\/+|\/+$/g, "");
    const input = objectBody(request.body);

    if (path === "weekly" && method === "GET") {
      return {
        status: 200,
        body: {
          data: await shifts.getWeeklyPlanningProjection(principal, {
            centerId: parseCanonicalId<"center">(stringField(input.centerId)),
            termWeekId: parseCanonicalId<"term-week">(stringField(input.termWeekId)),
          }),
        },
        requestId: context.requestId,
      };
    }

    if (path === "assignment" && method === "POST") {
      const replay = await replayEvidence(request, input);
      const assignment = await shifts.createAssignment(context, principal, {
        ...replay,
        staffMemberId: parseCanonicalId<"staff_member">(stringField(input.staffMemberId)),
        centerId: parseCanonicalId<"center">(stringField(input.centerId)),
        workDate: stringField(input.workDate),
        shiftTemplateId: parseCanonicalId<"shift_template">(stringField(input.shiftTemplateId)),
        ...(input.termWeekId === undefined || input.termWeekId === null
          ? {}
          : { termWeekId: parseCanonicalId<"term-week">(stringField(input.termWeekId)) }),
        ...(input.replacesAssignmentId === undefined || input.replacesAssignmentId === null
          ? {}
          : { replacesAssignmentId: parseCanonicalId<"shift_assignment">(stringField(input.replacesAssignmentId)) }),
      });
      return { status: 201, body: { data: assignment }, requestId: context.requestId };
    }

    if (path === "assignment/cancel" && method === "POST") {
      const replay = await replayEvidence(request, input);
      const assignment = await shifts.cancelAssignment(
        context,
        principal,
        parseCanonicalId<"shift_assignment">(stringField(input.assignmentId)),
        stringField(input.reason),
        replay,
      );
      return { status: 200, body: { data: assignment }, requestId: context.requestId };
    }

    throw new DomainError({
      code: ErrorCode.NotFound,
      message: "Workforce planning operation not found",
      category: "not_found",
      httpStatus: 404,
    });
  } catch (error) {
    const failure = error instanceof DomainError
      ? error
      : new DomainError({
          code: ErrorCode.Internal,
          message: "Workforce planning operation failed",
          category: "internal",
          httpStatus: 500,
          cause: error,
        });
    return {
      status: failure.httpStatus,
      body: {
        error: {
          code: failure.code,
          message: failure.message,
          details: failure.details,
          requestId: context.requestId,
        },
      },
      requestId: context.requestId,
    };
  }
}

function shiftService(env: Env, access: AccessService) {
  const centers = new CenterService(new D1CenterRepository(env.DB));
  const cycles = new OperatingCycleService(new D1OperatingCycleRepository(env.DB), centers);
  return new WorkforceShiftOperationsService(
    env.DB,
    access,
    cycles,
    new PolicyCenterAvailabilityGate(new PolicyResolver(env.DB)),
    activeStaff(env.DB),
  );
}

function activeStaff(db: D1Database) {
  const provider = new WorkforceStaffMemberAccessProofProvider(db);
  return {
    getAccessProof: async (id: Parameters<typeof provider.getProof>[0]) => {
      const proof = await provider.getProof(id);
      if (!proof) {
        throw new DomainError({
          code: ErrorCode.WorkforceStaffMemberNotFound,
          message: "StaffMember was not found",
          category: "not_found",
          httpStatus: 404,
        });
      }
      return proof;
    },
  };
}

function objectBody(value: unknown): Record<string, unknown> {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Request body must be an object");
  return value as Record<string, unknown>;
}

function stringField(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) invalid("Required string is missing");
  return value.trim();
}

async function replayEvidence(request: WorkforcePlanningRequest, body: Record<string, unknown>) {
  const key = request.idempotencyKey;
  if (typeof key !== "string" || !key.trim()) invalid("Idempotency-Key is required");
  const normalizedPath = request.path.replace(/^\/+|\/+$/g, "");
  return {
    idempotencyKeyHash: await sha256(key.trim()),
    requestFingerprint: await sha256(JSON.stringify({ method: request.method.toUpperCase(), path: normalizedPath, body })),
  };
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function invalid(message: string): never {
  throw new DomainError({
    code: ErrorCode.InvalidInput,
    message,
    category: "validation",
    httpStatus: 400,
  });
}
