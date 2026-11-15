// PAP-1885 — Parent-linked Afterschool User & PIN (Epic PAP-1832 PNR-IDENTITY).
// S1-D: privileged BO service-binding ONLY, never a public anonymous HTTP route.
// No global legacy PIN right, no PIN in URLs, audit or credentials readback.
import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { AfterschoolPinIssueCommand } from "../../modules/identity/application/afterschool-pin-issue-command";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 });
}
function unavailable(): never {
  throw new DomainError({
    code: ErrorCode.DatabaseUnavailable, message: "PIN issuance is unavailable",
    category: "infrastructure", httpStatus: 503,
  });
}

export async function dispatchAfterschoolPinIssueTransport(
  env: Env,
  context: RequestContext,
  access: AccessService,
  principal: AccessPrincipal,
  request: BoAccessRequest,
): Promise<{ status: number; body: { data: unknown } } | null> {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  const match = /^identity\/afterschool-users\/([0-9a-f-]{36})\/pin\/(issue-initial|reset)$/.exec(path);
  if (!match) return null;
  if (request.method.toUpperCase() !== "POST") invalid("Afterschool PIN command requires POST");
  const body = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).length !== 1 || !Object.hasOwn(body, "confirmedPhone"))
    invalid("Only confirmedPhone is accepted");
  const phone = (body as Record<string, unknown>).confirmedPhone;
  if (typeof phone !== "string" || phone.length < 8 || phone.length > 32)
    invalid("Independently confirmed full PHONE is required");
  const selectedRaw = request.resource?.centerId;
  if (typeof selectedRaw !== "string") invalid("Explicit selected BO Center required");
  const selectedCenterId = parseCanonicalId<"center">(selectedRaw);
  const parentId = parseCanonicalId<"parent_user">(match[1]!);
  const pinPepper = env.PARENT_PIN_PEPPER;
  if (!pinPepper || pinPepper.length < 16) unavailable();

  // The BO transport upstream resolves a real authenticated Staff session.
  // Command checks effective permission and Center/Parent/PHONE; INSERT
  // separately rechecks every mutable predicate in the same D1 statement.
  const command = new AfterschoolPinIssueCommand(env.DB, access, pinPepper);
  const input = { context, principal, parentId, selectedCenterId, confirmedPhone: phone };
  const resetting = match[2] === "reset";
  const created = resetting ? await command.reset(input) : await command.issue(input);
  // Temporary PIN is returned ONCE to the already-authorized caller and is
  // never exposed by a subsequent GET, query string, audit or logger.
  return { status: resetting ? 200 : 201, body: { data: {
    parentId, centerId: selectedCenterId, temporaryPin: created.temporaryPin,
    expiresAt: created.expiresAt, credentialVersion: created.credentialVersion,
  } } };
}
