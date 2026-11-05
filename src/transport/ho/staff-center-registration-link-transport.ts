/**
 * PAP-1406 / PAP-220 — Founder-only HO Center Staff registration-link contract.
 * One stable secret-derived bearer per Center; never uses GLOBAL intake state.
 */
import type { FounderActorContext } from "../../app/request-context";
import { StaffCenterRegistrationFounderLinkReader } from "../../app/staff-registration-center-founder-link-reader";
import { StaffCenterRegistrationFounderLinkWriter } from "../../app/staff-registration-center-founder-link-writer";
import { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { isCanonicalId, parseCanonicalId } from "../../platform/ids/canonical-id";
import type { FounderRequest } from "../founder/founder-transport";

const ROOT = "workforce/staff-center-registration-links/";
type SecretBoundEnv = Env & { STAFF_CENTER_REGISTRATION_SIGNING_KEY?: string };

export async function dispatchFounderStaffCenterRegistrationLink(
  env: SecretBoundEnv,
  request: FounderRequest,
  actor: FounderActorContext,
): Promise<{ status: number; body: { data: unknown } } | null> {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  if (!path.startsWith(ROOT)) return null;
  const match = /^workforce\/staff-center-registration-links\/([0-9a-f-]{36})(?:\/(status))?$/.exec(path);
  if (!match || !match[1] || !isCanonicalId(match[1])) throw invalid("Invalid Staff link path");
  const method = request.method.toUpperCase();
  const isRead = method === "GET" && !match[2];
  const isWrite = method === "POST" && match[2] === "status";
  if (!isRead && !isWrite) throw methodDenied();

  // The FounderControlPlane has already authenticated the actor. Reauthorize
  // directly from the live GLOBAL Founder role before any Center or token read.
  if (actor.actorType !== "founder" || !isCanonicalId(actor.subject)) throw denied();
  const user = await env.DB.prepare("SELECT staff_member_id FROM access_users WHERE id=? LIMIT 1")
    .bind(actor.subject).first<{ staff_member_id: string | null }>();
  if (!user || (user.staff_member_id !== null && !isCanonicalId(user.staff_member_id))) throw denied();
  const principal: AccessPrincipal = {
    userId: parseCanonicalId<"access_user">(actor.subject),
    staffMemberId: user.staff_member_id ? parseCanonicalId<"staff_member">(user.staff_member_id) : null,
    email: actor.email ?? "", externalSubject: actor.subject, externalProvider: "support",
  };
  const access = new AccessService(env.DB);
  await access.authorizeFounderHo(principal);

  // Missing secrets always fail closed; NEVER use the PIN/PII secrets.
  const secret = env.STAFF_CENTER_REGISTRATION_SIGNING_KEY;
  if (typeof secret !== "string" || secret.length !== 43) throw unavailable();
  const centerId = match[1];
  if (isRead) {
    if (request.body !== undefined || request.idempotencyKey !== undefined) throw invalid("GET cannot include a body");
    return { status: 200, body: { data: await new StaffCenterRegistrationFounderLinkReader(env.DB, access, secret).get(principal, centerId) } };
  }

  const raw = request.body;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid("Invalid Staff link command");
  const body = raw as Record<string, unknown>;
  if (Object.keys(body).length !== 2 || !Object.hasOwn(body, "enabled") || !Object.hasOwn(body, "expectedVersion"))
    throw invalid("Only enabled and expectedVersion are supported");
  if (typeof body.enabled !== "boolean" || typeof body.expectedVersion !== "number" ||
    !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0 ||
    typeof request.idempotencyKey !== "string") throw invalid("Invalid Staff link command");
  const data = await new StaffCenterRegistrationFounderLinkWriter(env.DB, access, secret)
    .setEnabled(principal, centerId, {
      enabled: body.enabled, expectedVersion: body.expectedVersion,
      idempotencyKey: request.idempotencyKey,
    });
  return { status: 200, body: { data } };
}

function invalid(message: string): DomainError {
  return new DomainError({ code: ErrorCode.InvalidInput, message, httpStatus: 400, category: "validation" });
}
function denied(): DomainError {
  return new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "Founder HO required", httpStatus: 403, category: "forbidden" });
}
function methodDenied(): DomainError {
  return new DomainError({ code: ErrorCode.MethodNotAllowed, message: "Staff link method denied", httpStatus: 405, category: "validation" });
}
function unavailable(): DomainError {
  return new DomainError({ code: ErrorCode.DatabaseUnavailable, message: "Center Staff link signing key is not configured", httpStatus: 503, category: "infrastructure" });
}
