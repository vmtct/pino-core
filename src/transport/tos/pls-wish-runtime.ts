// PAP-2031 / PNR-WISH — bounded actual TOS composition using canonical published rarity.
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal,StaffMemberAccessProof} from "../../modules/access-control/domain/types";
import {CanonicalPublishedItemRarity} from "../../modules/pinoria/application/pinoria-item-rarity";
import {PlsWishDrawSnapshotLoader} from "../../modules/wish/application/pls-wish-draw-snapshot-loader";
import {PlsWishAtomicDrawRepository} from "../../modules/wish/application/pls-wish-atomic-draw-repository";
import {PlsWishTosDrawAdmission} from "../../modules/wish/application/pls-wish-tos-draw-admission";
import {PlsWishTosReadProjection} from "../../modules/wish/application/pls-wish-tos-read-projection";
import {PlsWishRevealProjection} from "../../modules/wish/application/pls-wish-reveal-projection";
import {R2MediaStorage} from "../../modules/media/infrastructure/r2/r2-media-storage";
import {readReceptionWishCount,receptionWishDependencies} from "./reception-wish-count";
import {dispatchTosPlsWishCandidate} from "./pls-wish-candidate";
import type {TosLearningRequest} from "./tos-transport";
import {PinoriaPlsLedgerService} from "../../modules/pinoria/application/pinoria-pls-ledger-service";
import {dispatchNativePersonWishRuntimeCandidate} from "./person-pls-wish-runtime-candidate";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
const unavailable=()=>new DomainError({code:ErrorCode.Conflict,message:"Wish economy mode unavailable",category:"conflict",httpStatus:409});
export async function dispatchTosPlsWishRuntime(env:Pick<Env,"DB"|"MEDIA">,context:RequestContext,access:AccessService,principal:AccessPrincipal,proof:StaffMemberAccessProof|null,request:TosLearningRequest){
 const path=request.path.replace(/^\/+|\/+$/g,"");
 const legacy=["quote","draw","reveal","reception-count"].some(op=>path==="pinoria/pls-wish/"+op);
 const native=["eligibility","quote","draw","reveal","reception-count"].some(op=>path==="pinoria/person-pls-wish/"+op);
 if(!legacy&&!native)return null;
 const ledger=new PinoriaPlsLedgerService(env.DB),mode=await ledger.cutoverMode();
 if(mode==="DRAIN")throw unavailable();
 if(mode==="PERSON"){
  if(native)return dispatchNativePersonWishRuntimeCandidate(env,context,access,principal,proof,request);
  if(path==="pinoria/pls-wish/reception-count")return dispatchNativePersonWishRuntimeCandidate(env,context,access,principal,proof,{...request,path:"pinoria/person-pls-wish/reception-count"});
  throw unavailable();
 }
 if(native)throw unavailable();
 if(path==="pinoria/pls-wish/reception-count"){
  const result=await readReceptionWishCount(receptionWishDependencies(env.DB,access),context,principal,proof,request);
  if(await ledger.cutoverMode()!==mode)throw unavailable();
  return result;
 }
 const db=env.DB,loader=new PlsWishDrawSnapshotLoader(db,new CanonicalPublishedItemRarity(db));
 // Exact environment-specific MEDIA binding from wrangler.jsonc; no fallback from staging to production.
 const bucket=context.environment==="staging"?"pino-media-staging":context.environment==="development"?"pino-media":"";
 const result=await dispatchTosPlsWishCandidate({db,access,draw:new PlsWishTosDrawAdmission(db,access,new PlsWishAtomicDrawRepository(db),loader),quote:new PlsWishTosReadProjection(db,access,loader),reveal:new PlsWishRevealProjection(db,new R2MediaStorage(env.MEDIA),bucket)},context,principal,proof,request);
 if(request.method.toUpperCase()==="GET"&&await ledger.cutoverMode()!==mode)throw unavailable();
 return result;
}
