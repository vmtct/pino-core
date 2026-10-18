import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { BoStudentVisitReadService, type VisitQuery } from "../../modules/participation/application/bo-student-visit-read-service";
import { BoStudentVisitCommandService } from "../../modules/participation/application/bo-student-visit-command-service";
import { StudentVisitService } from "../../modules/participation/application/student-visit-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../platform/ids/canonical-id";
import { commandReplayEvidence } from "../command-replay-evidence";
import type { BoAccessRequest } from "./bo-transport";

interface Result { status: number; body: unknown }
export async function dispatchBoStudentVisitTransport(
  env: Env, context: RequestContext, access: AccessService, principal: AccessPrincipal, request: BoAccessRequest,
): Promise<Result | null> {
  const method = request.method.toUpperCase(), path = request.path.replace(/^\/+|\/+$/g,"");
  if (!path.startsWith("student-visits")) return null;
  const body = objectBody(request.body);
  const centerId = canonical<"center">(request.resource?.centerId ?? body.centerId);
  // Authenticate both the BO surface and the Visit-specific Center scope.
  await access.authorizeSurface(principal, "BO", { centerId });
  const detailPath = /^student-visits\/([0-9a-f-]{36})$/.exec(path);
  const commandPath = /^student-visits\/([0-9a-f-]{36})\/(check-out|correct)$/.exec(path);
  if (method === "GET" && (path === "student-visits" || detailPath)) {
    await access.authorize(principal, "student.visit.view", { centerId });
    const reader = new BoStudentVisitReadService(env.DB);
    if (detailPath) {
      const detail = await reader.detail(centerId,canonical<"student_visit">(detailPath[1]));
      if (!detail) notFound();
      return { status: 200, body:{ data:detail } };
    }
    const options: VisitQuery = {
      centerId,
      ...(body.studentProfileId === undefined ? {} : { studentProfileId: canonical<"student_profile">(body.studentProfileId) }),
      ...(body.query === undefined ? {} : { query: requiredText(body.query, 120) }),
      ...(body.status === undefined ? {} : { status: visitStatus(body.status) }),
      ...(body.startAt === undefined ? {} : { startAt:requiredText(body.startAt) }),
      ...(body.endBefore === undefined ? {} : { endBefore:requiredText(body.endBefore) }),
      ...(body.sort === undefined ? {} : { sort: visitSort(body.sort) }),
      ...(body.order === undefined ? {} : { order: visitOrder(body.order) }),
      ...(body.limit === undefined ? {} : { limit: integer(body.limit,1,100) }),
      ...(body.offset === undefined ? {} : { offset: integer(body.offset,0,100000) }),
    };
    return { status:200, body:{data:await reader.list(options)} };
  }
  // Manual BO first-Visit admission requires a proved Student-Center authority contract.
  // Reuse of the broad TOS Arrival permission alone is explicitly forbidden by PAP-738.
  if (method === "POST" && path === "student-visits/check-in") {
    await access.authorize(principal, "student.visit.manage", { centerId });
    return { status: 501, body:{error:{code:"STUDENT_VISIT_BO_CHECK_IN_NOT_READY",message:"Manual BO check-in requires a verified Student-Center enrollment policy; continue to use TOS Arrival."}} };
  }
  if (method === "POST" && commandPath) {
    await access.authorize(principal, "student.visit.manage", { centerId });
    const id = canonical<"student_visit">(commandPath[1]);
    const current = await new StudentVisitService(env.DB).get(id);
    // A foreign-Center ID must never reveal its metadata or be used for mutation.
    if (!current || current.centerId !== centerId) notFound();
    const action = commandPath[2] as "check-out" | "correct";
    const input = {
      expectedVersion: integer(body.expectedVersion,1,2147483647),
      reason: requiredText(body.reason,500),
      checkedOutAt: action === "check-out" ? requiredText(body.checkedOutAt) : nullableText(body.checkedOutAt),
      ...(action === "correct" ? {
        checkedInAt: requiredText(body.checkedInAt),
        checkInReason: nullableText(body.checkInReason),
        checkoutReason: nullableText(body.checkoutReason),
      } : {}),
    };
    if (action === "correct" && input.reason.length < 8) invalid("Correction reason must be at least eight characters");
    if (action === "correct" && (current.checkedOutAt === null) !== (input.checkedOutAt === null)) invalid("Correction cannot open or close a Visit");
    const evidence = await commandReplayEvidence({
      method, path, idempotencyKey: request.idempotencyKey,
      body: { ...input,centerId,visitId:id,actorUserId:principal.userId },
    });
    const result = await new BoStudentVisitCommandService(env.DB).execute(context,principal.userId,current,action,{ ...evidence, ...input });
    return { status:200, body:{data:result} };
  }
  return { status:404, body:{error:{code:"PLATFORM_NOT_FOUND",message:"Student Visit BO operation not found"}} };
}
function objectBody(value:unknown):Record<string,unknown> {
  if(value===undefined) return {};
  if(!value || typeof value!=="object" || Array.isArray(value)) invalid("Expected an object body");
  return value as Record<string,unknown>;
}
function canonical<T extends string>(value:unknown):CanonicalId<T> {
  try { return parseCanonicalId<T>(requiredText(value)); } catch { invalid("A valid canonical ID is required"); }
}
function requiredText(value:unknown, max=500):string {
  if(typeof value!=="string" || !value.trim() || value.trim().length>max) invalid("Missing or invalid input");
  return value.trim();
}
function nullableText(value:unknown):string|null {
  return value===null || value===undefined ? null : requiredText(value);
}
function integer(value:unknown, min:number, max:number):number {
  if(typeof value!=="number" || !Number.isSafeInteger(value) || value<min || value>max) invalid("Invalid integer");
  return value;
}
function visitStatus(value:unknown):"OPEN"|"CLOSED" {
  if(value==="OPEN" || value==="CLOSED")return value;
  return invalid("Invalid Visit status");
}
function visitSort(value:unknown):"checkIn"|"checkOut"|"student"|"status" {
  if(value==="checkIn" || value==="checkOut" || value==="student" || value==="status")return value;
  return invalid("Invalid Visit sort");
}
function visitOrder(value:unknown):"asc"|"desc" {
  if(value==="asc" || value==="desc")return value;
  return invalid("Invalid Visit direction");
}
function invalid(message:string):never {
  throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});
}
function notFound():never {
  throw new DomainError({code:ErrorCode.NotFound,message:"Student Visit not found",category:"not_found",httpStatus:404});
}
