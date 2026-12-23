import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { PinoriaSelfSetService } from "../../modules/pinoria/application/pinoria-self-set-service";
import { frozenHeadwear, scopedHeadwear, readAuthorizedSelfSetMemberMedia } from "./pinoria-self-loadout-media";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import { commandReplayEvidence } from "../command-replay-evidence";
import type { BoAccessRequest } from "./bo-transport";
export async function dispatchPinoriaSelfSetTransport(env: Env, context: RequestContext, access: AccessService, principal: AccessPrincipal, request: BoAccessRequest) {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  const mediaMatch = /^pinoria\/selfs\/([0-9a-f-]{36})\/set\/media\/([0-7])$/.exec(path);
  const match = mediaMatch ?? /^pinoria\/selfs\/([0-9a-f-]{36})\/set(?:\/(apply|clear|starter))?$/.exec(path);
  if (!match) return null;
  const method = request.method.toUpperCase();
  if (method !== (mediaMatch || !match[2] ? "GET" : "POST")) invalid("Method not allowed", 405);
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
  if (mediaMatch) {
    const data = await readAuthorizedSelfSetMemberMedia(Number(mediaMatch[2]),
      async () => {
        const state=await service.read(selfId,centerId);
        if(request.body==null)return state;
        const i=Number(mediaMatch[2]),members=[...state.members];
        members[i]=await scopedHeadwear(env.DB,members[i],request.body,state.version);
        return {...state,members};
      }, authorize, env.MEDIA);
    return { status: 200, body: { data } };
  }
  if (method === "GET") { const state=await service.read(selfId,centerId);
    const hat=state.members.find(m=>m.slot==="HEADWEAR");
    const data=hat&&await frozenHeadwear(env.DB,hat)?{...state,members:state.members.map(m=>m===hat?{...m,headwearPaired:true}:m)}:state;
    await authorize(); return { status: 200, body: { data } }; }
  if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) invalid("Body required");
  const body = request.body as Record<string, unknown>;
  const needsSetItem = match[2] === "apply" || match[2] === "starter";
  const starter = match[2] === "starter";
  const personal = starter ? {expectedMembershipRevision:Number(body.expectedMembershipRevision),expectedLoadoutVersion:Number(body.expectedLoadoutVersion)} : undefined;
  if (personal && (!Number.isSafeInteger(body.expectedMembershipRevision) || personal.expectedMembershipRevision<1 || !Number.isSafeInteger(body.expectedLoadoutVersion) || personal.expectedLoadoutVersion<0)) invalid("Exact Starter membership and Loadout revisions required");
  if (Object.keys(body).some(k => !["expectedVersion", "expectedSelfVersion", "reason", ...(needsSetItem ? ["setItemId"] : []), ...(starter ? ["expectedMembershipRevision","expectedLoadoutVersion"] : [])].includes(k)) || typeof body.reason !== "string") invalid("Invalid Set command");
  let setItemId: string | undefined;
  if (needsSetItem) { try { setItemId = parseCanonicalId<"pinoria_item">(body.setItemId as string); } catch { invalid("Canonical SET ID required"); } }
  const evidence = await commandReplayEvidence({ method: "POST", path, idempotencyKey: request.idempotencyKey, body: { ...body, centerId } });
  await authorize();
  const command = match[2] === "starter" ? { mode: "STARTER_SET" as const, setItemId: setItemId! } :
    match[2] === "apply" ? { mode: "APPLY_SET" as const, setItemId: setItemId! } : { mode: "CLEAR_SET" as const };
  const data = await service.execute({ context, actorId: principal.userId, selfId, centerId, ...command,
    expectedVersion: body.expectedVersion as number, expectedSelfVersion: body.expectedSelfVersion as number, reason: body.reason, evidence }, personal);
  return { status: 200, body: { data } };
}
function invalid(message: string, httpStatus = 400): never { throw new DomainError({ code: httpStatus === 405 ? ErrorCode.MethodNotAllowed : ErrorCode.InvalidInput, category: "validation", httpStatus, message }); }
