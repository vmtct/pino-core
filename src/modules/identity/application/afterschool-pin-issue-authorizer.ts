// PAP-1885 — Parent-linked Afterschool User & PIN, Epic PAP-1832 PNR-IDENTITY.
// S1-D security-integral read/authorization gate; authenticated BO RPC only.
import type { RequestContext } from "../../../app/request-context";
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { normalizeParentContact } from "../domain/parent-user";
import { AfterschoolAccountEligibilityService } from "./afterschool-account-eligibility-service";

type ParentId = CanonicalId<"parent_user">;
type CenterId = CanonicalId<"center">;

function unauthorized(): never {
  throw new DomainError({
    code: ErrorCode.Unauthorized,
    message: "Verified BO staff identity required",
    category: "unauthorized",
    httpStatus: 401,
  });
}
function notFound(): never {
  throw new DomainError({
    code: ErrorCode.NotFound,
    message: "Parent not found in selected authorized Center",
    category: "not_found",
    httpStatus: 404,
  });
}
function conflict(operation: "issue" | "reset"): never {
  throw new DomainError({
    code: ErrorCode.Conflict,
    message: operation === "reset" ? "Afterschool Parent is not eligible for PIN reset" : "Afterschool Parent is not eligible for first PIN issuance",
    category: "conflict",
    httpStatus: 409,
  });
}

/**
 * Checks a real principal and an explicit verified telephone confirmation
 * before a separately implemented atomic first-PIN write. No token, phone,
 * credential or audit is returned; it is NOT a write permit, HTTP endpoint or
 * role entitlement. S1-C2 must recheck Center/contact within the atomic
 * credential INSERT to eliminate the time-of-check/time-of-use window.
 *
 * The dedicated issue-only CENTER right is checked against live BO grants;
 * Manager requires a bounded Center assignment and Founder has effective
 * superpower. Legacy GLOBAL PIN management remains a separate operation.
 */
export class AfterschoolPinIssueAuthorizer {
  constructor(private readonly db: D1Database, private readonly access: AccessService) {}

  async preflight(input: {
    context: RequestContext;
    principal: AccessPrincipal;
    parentId: ParentId;
    selectedCenterId: CenterId;
    confirmedPhone: string;
    effectiveAt?: string;
  }, operation: "issue" | "reset" = "issue"): Promise<{ parentId: ParentId; selectedCenterId: CenterId }> {
    const { context, principal } = input;
    if (context.actor?.actorType !== "user" || context.actor.actorId !== principal.userId) unauthorized();
    const selectedCenterId = parseCanonicalId<"center">(input.selectedCenterId);
    const parentId = parseCanonicalId<"parent_user">(input.parentId);

    await this.access.authorizeSurface(principal, "BO", { centerId: selectedCenterId });
    await this.access.authorize(principal, "identity.parent_directory.view", { centerId: selectedCenterId });
    // PAP-2185: both commands honor verified Founder authority for the active
    // selected Center. Other principals need the distinct Center-scoped right.
    // The membership, verified contact and atomic credential guards still apply.
    if (!(await this.access.hasFounderCenterAuthority(principal, selectedCenterId))) {
      const permission = operation === "reset" ? "identity.afterschool_pin.reset" : "identity.afterschool_pin.issue";
      await this.access.authorize(principal, permission, { centerId: selectedCenterId });
    }

    // Only a server-authorized single Center can be supplied to the internal
    // PAP-1768 read service; never accept client-controlled authorizedCenterIds.
    const eligibility = await new AfterschoolAccountEligibilityService(this.db).read({
      parentId, selectedCenterId, authorizedCenterIds: [selectedCenterId],
      ...(input.effectiveAt ? { now: input.effectiveAt } : {}),
    });
    if (!eligibility) notFound();
    const expectedState = operation === "reset" ? "ALREADY_EXISTS" : "READY_FOR_SEPARATELY_AUTHORIZED_CREATE";
    if (eligibility.state !== expectedState) conflict(operation);

    let normalized: string;
    try { normalized = normalizeParentContact("PHONE", input.confirmedPhone); }
    catch { conflict(operation); }

    // Full PHONE equality confirms an independently checked Parent contact.
    // No cleartext phone is returned to the caller or placed in an audit event.
    const rows = (await this.db.prepare(
      "SELECT parent_user_id FROM parent_contact_identifiers " +
      "WHERE identifier_type='PHONE' AND normalized_value=? AND retired_at IS NULL LIMIT 2",
    ).bind(normalized).all<{ parent_user_id: string }>()).results;
    const verified = await this.db.prepare(
      "SELECT 1 present FROM parent_contact_identifiers " +
      "WHERE parent_user_id=? AND identifier_type='PHONE' AND normalized_value=? " +
      "AND is_primary=1 AND retired_at IS NULL AND verified_at IS NOT NULL LIMIT 1",
    ).bind(parentId, normalized).first<{ present: number }>();
    if (!verified || rows.length !== 1 || rows[0]!.parent_user_id !== parentId) conflict(operation);
    return { parentId, selectedCenterId };
  }
}
