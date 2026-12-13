/** PAP-1650 / PNR-TV: private, authenticated Staff TOS published-only TV Policy read. */
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import type { StaffMemberAccessProof } from "../../modules/workforce/domain/staff-member";
import { PinoriaPresenceService } from "../../modules/pinoria/application/pinoria-presence-service";
import { PinoriaTvProjectionPolicyService } from "../../modules/pinoria/application/pinoria-tv-projection-policy-service";
import { PinoriaTvLogicalVisibilityService } from "../../modules/pinoria/application/pinoria-tv-logical-visibility-service";
import { parseHouseAmbientInstanceRef } from "../../modules/pinoria/domain/house-ambient-instance-ref";
import { readHouseAmbientInstance, readPublishedTvPolicy, type PublishedPolicyReader } from "../../modules/pinoria/application/pinoria-tv-published-policy-read";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../platform/ids/canonical-id";
import type { TosLearningRequest } from "./tos-transport";

const invalid = (message: string): never => { throw new DomainError({
  code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400,
}); };
const forbidden = (): never => { throw new DomainError({
  code: ErrorCode.AccessPermissionDenied, message: "Active Staff identity required for published TV Policy", category: "forbidden", httpStatus: 403,
}); };
export async function dispatchTosTvPublishedPolicyRead(
  env: Env,
  access: Pick<AccessService, "authorizeSurface" | "authorize">,
  principal: AccessPrincipal,
  request: TosLearningRequest,
  proof: StaffMemberAccessProof | null,
  injected?: { reader: PublishedPolicyReader; activeCenter: (centerId: CanonicalId<"center">) => Promise<boolean> },
): Promise<{ status: number; body: unknown } | null> {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  const snapshot = path === "pinoria/tv-policies/house-ambient/snapshot";
  const events = path === "pinoria/tv-policies/house-ambient/events";
  if (!snapshot && !events && path !== "pinoria/tv-policies/published") return null;
  if (request.method.toUpperCase() !== "GET") throw new DomainError({
    code: ErrorCode.MethodNotAllowed, message: "Published TV Policy is read only", category: "validation", httpStatus: 405,
  });
  const body = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) return invalid("Selected Center and Policy ref required");
  const query = body as Record<string, unknown>;
  if (Object.keys(query).length !== (events ? 3 : 2) || typeof query.centerId !== "string" || typeof query.policyRef !== "string")
    return invalid("Only selected Center and Policy ref are accepted");
  const after = query.after;
  if (events && (typeof after !== "number" || !Number.isSafeInteger(after) || after < 0))
    return invalid("A nonnegative event cursor is required");
  if ((snapshot || events) && !parseHouseAmbientInstanceRef(query.policyRef))
    return invalid("House Ambient instance ref required");
  const centerId = parseCanonicalId<"center">(query.centerId);
  if (!principal.staffMemberId || !proof?.active || proof.staffMemberId !== principal.staffMemberId) return forbidden();
  await access.authorizeSurface(principal, "TOS", { centerId }, proof);
  await access.authorize(principal, "pinoria.tv.published.view", { centerId });
  const activeCenter = injected?.activeCenter ?? (async (id: CanonicalId<"center">) =>
    !!(await env.DB.prepare("SELECT 1 AS present FROM centers WHERE id=? AND status='active' LIMIT 1").bind(id).first()));
  if (!(await activeCenter(centerId))) return forbidden();
  const reader = injected?.reader ?? new PinoriaTvProjectionPolicyService(env.DB);
  const policy = parseHouseAmbientInstanceRef(query.policyRef)
    ? await readHouseAmbientInstance(reader, new PinoriaTvLogicalVisibilityService(env.DB), query.policyRef, centerId)
    : await readPublishedTvPolicy(reader, query.policyRef, centerId, false);
  if (snapshot || events) {
    const presence = new PinoriaPresenceService(env.DB);
    const data = snapshot ? await presence.snapshot(centerId,env.APP_ENV) : await presence.events(centerId, after as number, 100);
    return { status: 200, body: { data } };
  }
  return { status: 200, body: { data: policy } };
}
