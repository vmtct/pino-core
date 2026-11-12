/** PAP-1650 / PNR-TV: private Founder HO selected-Center published TV read (no drafts). */
import { createRequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { PinoriaTvProjectionPolicyService } from "../../modules/pinoria/application/pinoria-tv-projection-policy-service";
import { readPublishedTvPolicy, type PublishedPolicyReader } from "../../modules/pinoria/application/pinoria-tv-published-policy-read";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { FounderRequest, FounderResponse } from "./founder-transport";

const invalid = (message: string): never => { throw new DomainError({
  code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400,
}); };
export async function dispatchFounderTvPublishedPolicyRead(
  env: Env,
  request: FounderRequest,
  principal: AccessPrincipal,
  access: Pick<AccessService, "authorizeFounderHo" | "hasFounderCenterAuthority">,
  injected?: { reader: PublishedPolicyReader },
): Promise<FounderResponse | null> {
  const match = /^pinoria\/tv-policies\/published\/([^/]+)$/.exec(request.path.replace(/^\/+|\/+$/g, ""));
  if (!match) return null;
  if (request.method.toUpperCase() !== "GET") throw new DomainError({
    code: ErrorCode.MethodNotAllowed, message: "Published TV Policy is read only", category: "validation", httpStatus: 405,
  });
  const body = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) return invalid("Selected Center required");
  const query = body as Record<string, unknown>;
  if (Object.keys(query).length !== 1 || typeof query.selectedCenterId !== "string")
    return invalid("Only selected Center is accepted");
  const centerId = parseCanonicalId<"center">(query.selectedCenterId);
  await access.authorizeFounderHo(principal);
  if (!(await access.hasFounderCenterAuthority(principal, centerId))) throw new DomainError({
    code: ErrorCode.AccessPermissionDenied, message: "Founder lacks effective selected-Center authority",
    category: "forbidden", httpStatus: 403,
  });
  const reader = injected?.reader ?? new PinoriaTvProjectionPolicyService(env.DB);
  const policy = await readPublishedTvPolicy(reader, match[1]!, centerId, true);
  return { status: 200, body: { data: policy }, requestId: createRequestContext(env.APP_ENV).requestId };
}
