// PAP-1354 / PAP-1097 S5: canonical Center-scoped Self Item Loadout.
import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { PinoriaSelfLoadoutService, PINORIA_SELF_LOADOUT_SLOTS, type ItemIdsBySlot, type PinoriaSelfLoadoutSlot } from "../../modules/pinoria/application/pinoria-self-loadout-service";
import { frozenHeadwear, scopedHeadwear, readAuthorizedSelfLoadoutMedia } from "./pinoria-self-loadout-media";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import { commandReplayEvidence } from "../command-replay-evidence";
import type { BoAccessRequest } from "./bo-transport";

export async function dispatchPinoriaSelfLoadoutTransport(
  env: Env, context: RequestContext, access: AccessService, principal: AccessPrincipal, request: BoAccessRequest,
) {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  const mediaMatch = /^pinoria\/selfs\/([0-9a-f-]{36})\/loadout\/media\/(AURA_GROUND|AURA_BACK|BACK|OUTFIT|HAIR|FACE|HEADWEAR|PATH_MARK)$/.exec(path);
  const match = mediaMatch ?? /^pinoria\/selfs\/([0-9a-f-]{36})\/loadout$/.exec(path);
  if (!match) return null;
  const method = request.method.toUpperCase();
  if ((mediaMatch && method !== "GET") || (method !== "GET" && method !== "POST")) {
    throw new DomainError({ code: ErrorCode.MethodNotAllowed, message: "GET or POST required", category: "validation", httpStatus: 405 });
  }
  if (!request.resource || Object.keys(request.resource).some(key => key !== "centerId") || !request.resource.centerId) invalid("Explicit Center scope is required");
  let selfId, centerId;
  try {
    selfId = parseCanonicalId<"pinoria_self">(match[1]!);
    centerId = parseCanonicalId<"center">(request.resource.centerId);
  } catch { invalid("Invalid Self or Center ID"); }
  const scope = { centerId };
  const permission = method === "GET" ? "pinoria.self.loadout.view" : "pinoria.self.loadout.manage";
  const authorize = async () => {
    await access.validatePrincipal(principal);
    await access.authorizeSurface(principal, "BO", scope);
    await access.authorize(principal, permission, scope);
  };
  await authorize();
  const service = new PinoriaSelfLoadoutService(env.DB);
  if (method === "GET") {
    if (mediaMatch) {
      // PAP-1428: media comes from the persisted equipped slot only; deny arbitrary R2 keys and keep HO private.
      const data = await readAuthorizedSelfLoadoutMedia(mediaMatch[2] as PinoriaSelfLoadoutSlot,
        async () => {
          const state=await service.read(selfId,centerId);
          if(request.body==null)return state;
          if(mediaMatch[2]!=="HEADWEAR")invalid("Unsupported media layer");
          const hat=await scopedHeadwear(env.DB,state.slots.HEADWEAR,request.body,state.version);
          return {...state,slots:{...state.slots,HEADWEAR:hat}};
        }, authorize, env.MEDIA);
      return { status: 200, body: { data } };
    }
    const state = await service.read(selfId, centerId);
    const hat=state.slots.HEADWEAR;
    const data=hat&&await frozenHeadwear(env.DB,hat)?{...state,slots:{...state.slots,HEADWEAR:{...hat,headwearPaired:true}}}:state;
    await authorize();
    return { status: 200, body: { data } };
  }
  if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) invalid("Body is required");
  const body = request.body as Record<string, unknown>;
  if (Object.keys(body).some(key => !["expectedVersion", "itemIdsBySlot", "reason"].includes(key))) invalid("Unexpected command property");
  if (!Number.isSafeInteger(body.expectedVersion) || Number(body.expectedVersion) < 0 || typeof body.reason !== "string" || !body.reason.trim() || body.reason.trim().length > 1000) invalid("Valid expectedVersion, itemIdsBySlot and reason are required");
  if (!body.itemIdsBySlot || typeof body.itemIdsBySlot !== "object" || Array.isArray(body.itemIdsBySlot)) invalid("itemIdsBySlot must be an object");
  const raw = body.itemIdsBySlot as Record<string, unknown>;
  const keys = Object.keys(raw).sort(), expectedKeys = [...PINORIA_SELF_LOADOUT_SLOTS].sort();
  if (keys.length !== expectedKeys.length || keys.some((key, index) => key !== expectedKeys[index])) invalid("Exactly the canonical eight slots are required");
  const itemIdsBySlot = {} as ItemIdsBySlot;
  for (const slot of PINORIA_SELF_LOADOUT_SLOTS) {
    const value = raw[slot];
    if (value === null) { itemIdsBySlot[slot] = null; continue; }
    if (typeof value !== "string") invalid("Each slot must contain a canonical Item ID or null");
    try { itemIdsBySlot[slot] = parseCanonicalId<"pinoria_item">(value); }
    catch { invalid("Invalid canonical Item ID"); }
  }
  const evidence = await commandReplayEvidence({
    method: "POST", path, idempotencyKey: request.idempotencyKey,
    body: { expectedVersion: body.expectedVersion, itemIdsBySlot, reason: body.reason.trim(), centerId },
  });
  await authorize();
  const data = await service.save({
    context, actorId: principal.userId, centerId, selfId,
    expectedVersion: Number(body.expectedVersion), itemIdsBySlot, reason: body.reason.trim(), evidence,
  });
  return { status: 200, body: { data } };
}
function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 });
}
