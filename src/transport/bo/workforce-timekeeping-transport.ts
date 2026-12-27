import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { TimekeepingCorrectionService } from "../../modules/workforce/application/timekeeping-correction-service";
import { TimekeepingManagerCloseService } from "../../modules/workforce/application/timekeeping-manager-close-service";
import {
  WorkforceTimekeepingManagerReadService,
  type ManagerTimekeepingQuery,
} from "../../modules/workforce/application/timekeeping-manager-read-service";
import type { TimekeepingCorrectionId } from "../../modules/workforce/domain/timekeeping-correction";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId,type CanonicalId } from "../../platform/ids/canonical-id";
import {BoTimekeepingPhotoReader} from "../../modules/workforce/application/bo-timekeeping-photo-reader";
import {BoTimekeepingEvidenceList} from "../../modules/workforce/application/bo-timekeeping-evidence-list";
import {dispatchBoTimekeepingEvidenceListCandidate} from "./workforce-timekeeping-evidence-list-candidate";
import {dispatchBoTimekeepingPhotoCandidate} from "./workforce-timekeeping-photo-candidate";
import { commandReplayEvidence } from "../command-replay-evidence";
import type { BoAccessRequest } from "./bo-transport";

interface Result { status: number; body: { data: unknown } }

export async function dispatchWorkforceTimekeepingTransport(
  env: Env,
  context: RequestContext,
  access: AccessService,
  principal: AccessPrincipal,
  request: BoAccessRequest,
): Promise<Result | null> {
  // PAP-1432 / PAP-2495: separate, staging-only sensitive evidence read boundary.
  const evidencePath = request.path.split("?")[0]!;
  if (evidencePath === "workforce/timekeeping/photo-evidence" ||
      /^workforce\/timekeeping\/[0-9a-f-]{36}\/photo\/[0-9a-f-]{36}\/(status|media)$/.test(evidencePath)) {
    if ((context.environment !== "staging" && context.environment !== "development") ||
        principal.externalProvider !== "local_password" ||
        (context.actor?.actorType === "user" && context.actor.support)) {
      throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Photo evidence access denied",category:"forbidden",httpStatus:403});
    }
    const authorizeCenter = async (p: AccessPrincipal, centerId: CanonicalId<"center">) => {
      await access.authorizeSurface(p,"BO",{centerId});
      await access.authorize(p,"staff.timekeeping.view",{centerId});
      // PAP-3008: only the protected GLOBAL Founder has implicit photo review
      // authority at an active Center. Revalidate it on every sensitive read.
      if (context.environment === "staging" && await access.hasFounderCenterAuthority(p, centerId)) return;
      if (!p.staffMemberId) {
        throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Photo evidence access denied",category:"forbidden",httpStatus:403});
      }
      await access.authorize(p,"staff.timekeeping.photo.view",{centerId});
    };
    if (evidencePath === "workforce/timekeeping/photo-evidence") {
      return dispatchBoTimekeepingEvidenceListCandidate(principal,request,new BoTimekeepingEvidenceList(env.DB,new WorkforceTimekeepingManagerReadService(env.DB,access),authorizeCenter));
    }
    return dispatchBoTimekeepingPhotoCandidate(context,principal,request,phase=>new BoTimekeepingPhotoReader(env.DB,env.STAFF_DOCUMENTS,access,(p,scope)=>authorizeCenter(p,scope.centerId),()=>new Date(),phase));
  }
  const parsed = parsePath(request.path);
  const method = request.method.toUpperCase();
  if (parsed.path === "workforce/timekeeping/centers" && method === "GET") {
    const data = await new WorkforceTimekeepingManagerReadService(env.DB, access).listCenters(principal);
    return { status: 200, body: { data } };
  }
  if (parsed.path === "workforce/timekeeping" && method === "GET") {
    const body = objectBody(request.body);
    const centerId = parseCanonicalId<"center">(requiredString(value(body, parsed.query, "centerId")));
    const input: ManagerTimekeepingQuery = {
      centerId,
      ...optionalStringField(body, parsed.query, "workDate"),
      ...optionalStringField(body, parsed.query, "startDate"),
      ...optionalStringField(body, parsed.query, "endDate"),
      ...optionalStaff(body, parsed.query),
      ...optionalStatus(body, parsed.query),
      ...optionalLimit(body, parsed.query),
      ...optionalOffset(body, parsed.query),
      ...optionalStringField(body, parsed.query, "cursor"),
    };
    const page = await new WorkforceTimekeepingManagerReadService(env.DB, access).list(principal, input);
    if (parsed.query.get("history") === "founder") {
      await access.authorizeFounderHo(principal);
      const start = input.workDate ?? input.startDate;
      const end = input.workDate ?? input.endDate;
      if (start && end && !input.cursor && !input.offset && !input.staffMemberId && !input.status) {
        const entries = await env.DB.batch([
          env.DB.prepare(`SELECT id,staff_member_id,work_date,reason,status,requested_at,requested_by_user_id,
            approved_at,approved_by_user_id,declined_at,declined_by_user_id,decline_reason,generated_assignment_id,updated_at
            FROM workforce_unscheduled_checkin_requests WHERE center_id=? AND work_date BETWEEN ? AND ?
            ORDER BY requested_at,id`).bind(centerId,start,end),
          env.DB.prepare(`SELECT e.id,e.timekeeping_session_id,e.staff_member_id,s.work_date,e.reason,e.status,
            e.requested_at,e.requested_by_user_id,e.approved_at,e.approved_by_user_id
            FROM workforce_staff_duty_checkout_exceptions e JOIN workforce_timekeeping_sessions s
            ON s.id=e.timekeeping_session_id AND s.center_id=e.center_id AND s.staff_member_id=e.staff_member_id
            WHERE s.center_id=? AND s.work_date BETWEEN ? AND ? ORDER BY e.requested_at,e.id`).bind(centerId,start,end),
          env.DB.prepare(`SELECT c.id,c.timekeeping_session_id,s.staff_member_id,s.work_date,c.correction_type,c.reason,
            c.corrected_check_in_at,c.corrected_check_out_at,c.created_by_user_id,c.created_at,c.supersedes_correction_id
            FROM workforce_timekeeping_corrections c JOIN workforce_timekeeping_sessions s ON s.id=c.timekeeping_session_id
            WHERE s.center_id=? AND s.work_date BETWEEN ? AND ? ORDER BY c.created_at,c.id`).bind(centerId,start,end),
        ]);
        return {status:200,body:{data:{...page,history:{checkIn:entries[0]!.results,checkOut:entries[1]!.results,corrections:entries[2]!.results}}}};
      }
    }
    return { status: 200, body: { data: page } };
  }
  const missedMatch = /^workforce\/timekeeping\/([0-9a-f-]{36})\/resolve-missed-checkout$/.exec(parsed.path);
  if (missedMatch && method === "POST") {
    const sessionId = missedMatch[1]!;
    const body = objectBody(request.body);
    const replay = await commandReplayEvidence({method,path:parsed.path,idempotencyKey:request.idempotencyKey,body:{sessionId,checkOutAt:requiredString(body.checkOutAt),reason:requiredString(body.reason),actorUserId:principal.userId}});
    const result = await new TimekeepingManagerCloseService(env.DB, access).resolve(context, principal, {sessionId:parseCanonicalId<"timekeeping_session">(sessionId),checkOutAt:requiredString(body.checkOutAt),reason:requiredString(body.reason),...replay});
    return { status: 200, body: { data: result } };
  }
  const correctionMatch = /^workforce\/timekeeping\/([0-9a-f-]{36})\/corrections$/.exec(parsed.path);
  if (correctionMatch && method === "POST") {
    const sessionId = correctionMatch[1]!;
    const body = objectBody(request.body);
    const correctionType = correctionTypeValue(body.correctionType);
    const service = new TimekeepingCorrectionService(env.DB, access);
    const replay = await commandReplayEvidence({
      method,
      path: parsed.path,
      idempotencyKey: request.idempotencyKey,
      body: {
        sessionId,
        correctionType,
        correctedAt: requiredString(body.correctedAt),
        reason: requiredString(body.reason),
        expectedLatestCorrectionId: expectedCorrectionId(body.expectedLatestCorrectionId),
        actorUserId: principal.userId,
      },
    });
    const result = await service.create(context, principal, {
      sessionId: parseCanonicalId<"timekeeping_session">(sessionId),
      correctionType,
      correctedAt: requiredString(body.correctedAt),
      reason: requiredString(body.reason),
      expectedLatestCorrectionId: expectedCorrectionId(body.expectedLatestCorrectionId),
      ...replay,
    });
    return { status: 201, body: { data: result } };
  }
  if (parsed.path.startsWith("workforce/timekeeping")) return null;
  return null;
}

function parsePath(value: string): { path: string; query: URLSearchParams } {
  const normalized = value.replace(/^\/+/, "");
  const index = normalized.indexOf("?");
  return index < 0
    ? { path: normalized.replace(/\/+$/, ""), query: new URLSearchParams() }
    : { path: normalized.slice(0, index).replace(/\/+$/, ""), query: new URLSearchParams(normalized.slice(index + 1)) };
}

function value(body: Record<string, unknown>, query: URLSearchParams, key: string): unknown {
  return body[key] ?? query.get(key) ?? undefined;
}

function objectBody(value: unknown): Record<string, unknown> {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Request body must be an object");
  return value as Record<string, unknown>;
}

function requiredString(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) invalid("Required string is missing");
  return value.trim();
}

function optionalStringField(body: Record<string, unknown>, query: URLSearchParams, key: "workDate" | "startDate" | "endDate" | "cursor"): Partial<ManagerTimekeepingQuery> {
  const raw = value(body, query, key);
  return raw === undefined ? {} : { [key]: requiredString(raw) };
}

function optionalStaff(body: Record<string, unknown>, query: URLSearchParams): Partial<ManagerTimekeepingQuery> {
  const raw = value(body, query, "staffMemberId");
  return raw === undefined ? {} : { staffMemberId: parseCanonicalId<"staff_member">(requiredString(raw)) };
}

function optionalStatus(body: Record<string, unknown>, query: URLSearchParams): Partial<ManagerTimekeepingQuery> {
  const raw = value(body, query, "status");
  if (raw === undefined) return {};
  const status = requiredString(raw);
  if (status !== "OPEN" && status !== "CLOSED") invalid("status must be OPEN or CLOSED");
  return { status };
}

function optionalLimit(body: Record<string, unknown>, query: URLSearchParams): Partial<ManagerTimekeepingQuery> {
  const raw = value(body, query, "limit");
  if (raw === undefined) return {};
  const parsed = typeof raw === "number" ? raw : Number(requiredString(raw));
  if (!Number.isSafeInteger(parsed)) invalid("limit must be an integer");
  return { limit: parsed };
}

function optionalOffset(body: Record<string, unknown>, query: URLSearchParams): Partial<ManagerTimekeepingQuery> {
  const raw = value(body, query, "offset");
  if (raw === undefined) return {};
  const parsed = typeof raw === "number" ? raw : Number(requiredString(raw));
  if (!Number.isSafeInteger(parsed)) invalid("offset must be an integer");
  return { offset: parsed };
}

function correctionTypeValue(value: unknown): "CHECK_IN_AT" | "CHECK_OUT_AT" {
  const parsed = requiredString(value);
  if (parsed !== "CHECK_IN_AT" && parsed !== "CHECK_OUT_AT") invalid("correctionType must be CHECK_IN_AT or CHECK_OUT_AT in F2");
  return parsed;
}

function expectedCorrectionId(value: unknown): TimekeepingCorrectionId | null {
  if (value === undefined || value === null) return null;
  try { return parseCanonicalId<"timekeeping_correction">(requiredString(value)); }
  catch { invalid("expectedLatestCorrectionId is invalid"); }
}

function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.WorkforceTimekeepingInvalidInput, message, category: "validation", httpStatus: 400 });
}