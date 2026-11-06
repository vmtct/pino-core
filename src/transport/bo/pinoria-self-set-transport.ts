import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { PinoriaSelfSetService } from "../../modules/pinoria/application/pinoria-self-set-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import { commandReplayEvidence } from "../command-replay-evidence";
import type { BoAccessRequest } from "./bo-transport";
export async function dispatchPinoriaSelfSetTransport(env: Env, context: RequestContext, access: AccessService, principal: AccessPrincipal, request: BoAccessRequest) {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  const match = /^pinoria\/selfs\/([0-9a-f-]{36})\/set(?:\/(apply|clear))?$/.exec(path);
  if (!match) return null;
  const method = request.method.toUpperCase();
  if (method !== (match[2] ? "POST" : "GET")) invalid("Method not allowed", 405);
  if (!request.resource?.centerId || Object.keys(request.resource).some(k => k !== "centerId")) invalid("Explicit Center required");
  let selfId, centerId;
  try { selfId = parseCanonicalId<"pinoria_self">(match[1]!); centerId = parseCanonicalId<"center">(request.resource.centerId); }
  catch { invalid("Invalid canonical Self or Center"); }
  const authorize = async () => {
    await access.validatePrincipal(principal);
    await access.authorizeSurface(principal, "BO", { centerId });
    await access.authorize(principal, method === "GET" ? "pinoria.self.loadout.view" : "pinoria.self.loadout.manage", { centerId });
  };
  await authorize();
  const service = new PinoriaSelfSetService(env.DB);
  if (method === "GET") { const data = await service.read(selfId, centerId); await authorize(); return { status: 200, body: { data } }; }
  if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) invalid("Body required");
  const body = request.body as Record<string, unknown>;
  const apply = match[2] === "apply";
  if (Object.keys(body).some(k => !["expectedVersion", "expectedSelfVersion", "reason", ...(apply ? ["setItemId"] : [])].includes(k)) || typeof body.reason !== "string") invalid("Invalid Set command");
  let setItemId: string | undefined;
  if (apply) { try { setItemId = parseCanonicalId<"pinoria_item">(body.setItemId as string); } catch { invalid("Canonical SET ID required"); } }
  const evidence = await commandReplayEvidence({ method: "POST", path, idempotencyKey: request.idempotencyKey, body: { ...body, centerId } });
  await authorize();
  const data = await service.execute({ context, actorId: principal.userId, selfId, centerId, ...(apply ? { mode: "APPLY_SET" as const, setItemId: setItemId! } : { mode: "CLEAR_SET" as const }),
    expectedVersion: body.expectedVersion as number, expectedSelfVersion: body.expectedSelfVersion as number, reason: body.reason, evidence });
  return { status: 200, body: { data } };
}
function invalid(message: string, httpStatus = 400): never { throw new DomainError({ code: httpStatus === 405 ? ErrorCode.MethodNotAllowed : ErrorCode.InvalidInput, category: "validation", httpStatus, message }); }
