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
export async function dispatchTosPlsWishRuntime(env:Pick<Env,"DB"|"MEDIA">,context:RequestContext,access:AccessService,principal:AccessPrincipal,proof:StaffMemberAccessProof|null,request:TosLearningRequest){
 const path=request.path.replace(/^\/+|\/+$/g,"");
 if(path==="pinoria/pls-wish/reception-count")return readReceptionWishCount(receptionWishDependencies(env.DB,access),context,principal,proof,request);
 if(!["pinoria/pls-wish/quote","pinoria/pls-wish/draw","pinoria/pls-wish/reveal"].includes(path))return null;
 const db=env.DB,loader=new PlsWishDrawSnapshotLoader(db,new CanonicalPublishedItemRarity(db));
 // Exact environment-specific MEDIA binding from wrangler.jsonc; no fallback from staging to production.
 const bucket=context.environment==="staging"?"pino-media-staging":context.environment==="development"?"pino-media":"";
 return dispatchTosPlsWishCandidate({db,access,draw:new PlsWishTosDrawAdmission(db,access,new PlsWishAtomicDrawRepository(db),loader),quote:new PlsWishTosReadProjection(db,access,loader),reveal:new PlsWishRevealProjection(db,new R2MediaStorage(env.MEDIA),bucket)},context,principal,proof,request);
}
