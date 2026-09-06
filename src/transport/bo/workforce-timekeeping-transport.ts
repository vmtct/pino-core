import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import {
  WorkforceTimekeepingManagerReadService,
  type ManagerTimekeepingQuery,
  type ManagerTimekeepingStatus,
} from "../../modules/workforce/application/timekeeping-manager-read-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

interface Result { status: number; body: { data: unknown } }

export async function dispatchWorkforceTimekeepingTransport(
  env: Env,
  access: AccessService,
  principal: AccessPrincipal,
  request: BoAccessRequest,
): Promise<Result | null> {
  const parsed = parsePath(request.path);
  if (parsed.path !== "workforce/timekeeping") return null;
  if (request.method.toUpperCase() !== "GET") return null;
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
    ...optionalStringField(body, parsed.query, "cursor"),
  };
  const page = await new WorkforceTimekeepingManagerReadService(env.DB, access).list(principal, input);
  return { status: 200, body: { data: page } };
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
  return { status: status as ManagerTimekeepingStatus };
}

function optionalLimit(body: Record<string, unknown>, query: URLSearchParams): Partial<ManagerTimekeepingQuery> {
  const raw = value(body, query, "limit");
  if (raw === undefined) return {};
  const parsed = typeof raw === "number" ? raw : Number(requiredString(raw));
  if (!Number.isSafeInteger(parsed)) invalid("limit must be an integer");
  return { limit: parsed };
}

function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.WorkforceTimekeepingInvalidInput, message, category: "validation", httpStatus: 400 });
}
