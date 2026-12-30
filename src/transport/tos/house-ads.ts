import { createRequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import type { FounderRequest, FounderResponse } from "../founder/founder-transport";
import type { StaffMemberAccessProof } from "../../modules/workforce/domain/staff-member";
import { PinoriaTvProjectionPolicyService } from "../../modules/pinoria/application/pinoria-tv-projection-policy-service";
import { PinoriaTvLogicalVisibilityService } from "../../modules/pinoria/application/pinoria-tv-logical-visibility-service";
import { readHouseAmbientInstance } from "../../modules/pinoria/application/pinoria-tv-published-policy-read";
import { parseHouseAmbientInstanceRef } from "../../modules/pinoria/domain/house-ambient-instance-ref";
import { HouseAdStore, bodyOf } from "../../modules/pinoria/application/house-ad-store";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";

// No implicit default. Admission requires explicit Staging Center IDs.
function denied(): never {
  throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"TV ads unavailable",category:"forbidden",httpStatus:403});
}
export async function dispatchHouseAds(env:Env, request:FounderRequest, principal:AccessPrincipal,
  access:Pick<AccessService,"authorizeFounderHo"|"hasFounderCenterAuthority"|"authorizeSurface"|"authorize">,
  caller: {surface:"HO"} | {surface:"TOS";proof:StaffMemberAccessProof|null;support:boolean}
):Promise<FounderResponse|null> {
  const match = /^pinoria\/tv-ads\/house\/(head|publish|publish-playlist|upload-chunk|withdraw|rollback|next|media|start|finish)$/.exec(request.path.replace(/^\/+|\/+$/g, ""));
  if (!match) return null;
  const action = match[1]!;
  const admin = ["head","publish","publish-playlist","upload-chunk","withdraw","rollback"].includes(action);
  const method = ["head","next","media"].includes(action) ? "GET" : "POST";
  if (env.APP_ENV !== "staging" || admin !== (caller.surface === "HO") || request.method.toUpperCase() !== method) denied();
  const body = bodyOf(request.body);
  const instance = parseHouseAmbientInstanceRef(body.policyRef);
  if (!instance || typeof body.policyRef !== "string" || instance.centerId !== body.centerId) denied();
  const centerId = instance.centerId;
  const enabled = (env as Env & {TV_ADS_PILOT_CENTERS?:string}).TV_ADS_PILOT_CENTERS;
  if (!enabled?.split(",").includes(centerId)) denied();
  if (caller.surface === "HO") {
    await access.authorizeFounderHo(principal);
    await access.authorize(principal, action === "head" ? "pinoria.tv.config.view" : "pinoria.tv.config.publish",{centerId});
    if (!(await access.hasFounderCenterAuthority(principal,centerId))) denied();
  } else {
    if (caller.support || !principal.staffMemberId || !caller.proof?.active ||
        caller.proof.staffMemberId !== principal.staffMemberId) denied();
    await access.authorizeSurface(principal,"TOS",{centerId},caller.proof);
    await access.authorize(principal,"pinoria.tv.published.view",{centerId});
    if (action !== "next" && action !== "media") await access.authorize(principal,"pinoria.tv.ads.receipt",{centerId});
  }
  if (!await env.DB.prepare("SELECT 1 FROM centers WHERE id=? AND status='active' LIMIT 1").bind(centerId).first()) denied();
  const policy = await readHouseAmbientInstance(new PinoriaTvProjectionPolicyService(env.DB),
    new PinoriaTvLogicalVisibilityService(env.DB),body.policyRef,centerId);
  const store = new HouseAdStore(env.MEDIA,policy);
  const data = admin ? await store.manage(action,body,principal.userId)
    : action === "media" ? await store.mediaChunk(body)
      : await store.playback(action,body);
  return {status:200,body:{data},requestId:createRequestContext(env.APP_ENV).requestId};
}
