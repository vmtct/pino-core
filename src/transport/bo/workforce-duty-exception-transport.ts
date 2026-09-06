import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import { StaffPasswordService } from "../../modules/access-control/application/staff-password-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { CenterService } from "../../modules/center/application/center-service";
import { D1CenterRepository } from "../../modules/center/infrastructure/d1/center-repository";
import { StaffDutyLearningProjectionService } from "../../modules/participation/application/staff-duty-learning-projection-service";
import { WorkforceStaffDutyGateService } from "../../modules/workforce/application/staff-duty-gate-service";
import { WorkforceStaffDutyService } from "../../modules/workforce/application/staff-duty-orchestration-service";
import { LearningStaffDutyObligationSource, StaffDutyAcknowledgementObligationSource, WorkforceShiftBriefingSource } from "../../modules/workforce/application/staff-duty-source-adapters";
import { D1StaffDutyRepository } from "../../modules/workforce/infrastructure/d1/staff-duty-repository";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

export interface BoWorkforceDutyExceptionResult { status: number; body: unknown }

export async function dispatchBoWorkforceDutyExceptionTransport(
  env: Env,
  context: RequestContext,
  access: AccessService,
  principal: AccessPrincipal,
  request: BoAccessRequest,
): Promise<BoWorkforceDutyExceptionResult | null> {
  const method = request.method.toUpperCase();
  const path = request.path.replace(/^\/+|\/+$/g, "");
  if (!path.startsWith("workforce/duty/checkout-exceptions")) return null;

  const centerId = parseCanonicalId<"center">(requiredCenterId(request));
  await access.authorizeSurface(principal, "BO", { centerId });
  const duty = dutyService(env, access, principal);
  if (path === "workforce/duty/checkout-exceptions" && method === "GET") {
    const body = objectBody(request.body ?? {});
    const limit=optionalPositiveInteger(body.limit),cursor=optionalString(body.cursor);
    const page = await duty.listCheckoutExceptionReviews(principal, { centerId, ...(limit===undefined?{}:{limit}), cursor });
    return { status: 200, body: { data: page.items, page: { nextCursor: page.nextCursor } } };
  }

  const approval = /^workforce\/duty\/checkout-exceptions\/([0-9a-f-]{36})\/approve$/.exec(path);
  if (approval && method === "POST") {
    await access.authorize(principal, "workforce.duty_exception.approve", { centerId });
    const exceptionId = parseCanonicalId<"staff_duty_checkout_exception">(approval[1]!);
    const existing = await new D1StaffDutyRepository(env.DB).findById(exceptionId);
    if (!existing) notFound("Checkout exception was not found");
    if (existing.centerId !== centerId) conflict("Checkout exception Center context is stale");
    const body = objectBody(request.body);
    const verification = await new StaffPasswordService(env.DB, env.STAFF_PASSWORD_PEPPER ?? "")
      .verifyCurrentPassword(context, principal, stringField(body.password));
    const approved = await duty.approveCheckoutException(context, {
      exceptionId,
      expectedVersion: positiveInteger(body.expectedVersion),
      proof: { managerUserId: verification.userId, verifiedAt: verification.verifiedAt, proofRef: verification.proofRef },
    });
    return { status: 200, body: { data: approved } };
  }

  throw new DomainError({ code: ErrorCode.NotFound, message: "Workforce duty exception BO operation not found", category: "not_found", httpStatus: 404 });
}

function dutyService(env: Env, access: AccessService, manager: AccessPrincipal) {
  const repository = new D1StaffDutyRepository(env.DB);
  const briefings = new WorkforceShiftBriefingSource(env.DB);
  const learning = new LearningStaffDutyObligationSource(new StaffDutyLearningProjectionService(env.DB));
  const acknowledgements = new StaffDutyAcknowledgementObligationSource(briefings, repository);
  const gate = new WorkforceStaffDutyGateService([acknowledgements, learning], ["WORKFORCE", "LEARNING"]);
  return new WorkforceStaffDutyService(env.DB, access, briefings, gate, {
    authorize: async ({ proof, centerId, targetStaffMemberId }) => {
      if (proof.managerUserId !== manager.userId) forbidden("Manager approval identity does not match the authenticated BO principal");
      await access.authorize(manager, "workforce.duty_exception.approve", { centerId, targetStaffMemberId });
    },
  }, undefined, new CenterService(new D1CenterRepository(env.DB)));
}

function requiredCenterId(request: BoAccessRequest): string {
  const value = request.resource?.centerId;
  if (typeof value !== "string" || !value.trim()) invalid("Center scope is required");
  return value.trim();
}
function objectBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Request body must be an object");
  return value as Record<string, unknown>;
}
function stringField(value: unknown): string {
  if (typeof value !== "string" || !value) invalid("Required string is missing");
  return value;
}
function optionalString(value:unknown):string|null{if(value==null)return null;if(typeof value!=="string"||!value.trim())invalid("Expected a non-empty string");return value.trim();}
function optionalPositiveInteger(value:unknown):number|undefined{if(value==null)return undefined;return positiveInteger(value);}
function positiveInteger(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1) invalid("Expected a positive integer");
  return Number(value);
}
function invalid(message: string): never { throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 }); }
function forbidden(message: string): never { throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message, category: "forbidden", httpStatus: 403 }); }
function notFound(message: string): never { throw new DomainError({ code: ErrorCode.NotFound, message, category: "not_found", httpStatus: 404 }); }
function conflict(message: string): never { throw new DomainError({ code: ErrorCode.WorkforceTimekeepingConflict, message, category: "conflict", httpStatus: 409 }); }
