// PAP-2029: private native runtime composition; never mounted by this module.
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal,StaffMemberAccessProof} from "../../modules/access-control/domain/types";
import {CanonicalPublishedItemRarity} from "../../modules/pinoria/application/pinoria-item-rarity";
import {NativeWishEligibilityCandidate} from "../../modules/wish/application/person-wish-native-eligibility-candidate";
import {NativeWishQuoteCandidate} from "../../modules/wish/application/person-wish-native-quote-candidate";
import {NativeWishSnapshotCandidate} from "../../modules/wish/application/person-wish-native-snapshot-candidate";
import {NativeWishDrawAdmissionCandidate} from "../../modules/wish/application/person-wish-native-draw-admission-candidate";
import {NativeWishDrawRepositoryCandidate} from "../../modules/wish/application/person-wish-native-draw-repository-candidate";
import {NativeWishRevealCandidate} from "../../modules/wish/application/person-wish-native-reveal-candidate";
import {NativeWishReceptionCountCandidate} from "../../modules/wish/application/person-wish-native-reception-count-candidate";
import {R2MediaStorage} from "../../modules/media/infrastructure/r2/r2-media-storage";
import {readReceptionWishCount,receptionWishDependencies} from "./reception-wish-count";
import {dispatchNativePersonWishCandidate} from "./person-pls-wish-candidate";
import type {TosLearningRequest} from "./tos-transport";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
export async function dispatchNativePersonWishRuntimeCandidate(env:Pick<Env,"DB"|"MEDIA">,context:RequestContext,access:AccessService,principal:AccessPrincipal,proof:StaffMemberAccessProof|null,request:TosLearningRequest,clock:()=>Date=()=>new Date()){
 const path=request.path.replace(/^\/+|\/+$/g,""),prefix="pinoria/person-pls-wish/";
 if(!["eligibility","quote","draw","reveal","reception-count"].some(op=>path===prefix+op))return null;
 if(context.environment!=="staging"&&context.environment!=="development")throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Wish unavailable",category:"forbidden",httpStatus:403});
 const db=env.DB;
 if(path===prefix+"reception-count")return readReceptionWishCount({...receptionWishDependencies(db,access),count:new NativeWishReceptionCountCandidate(db,context.environment)},context,principal,proof,request);
 const eligibility=new NativeWishEligibilityCandidate(db,access),loader=new NativeWishSnapshotCandidate(db,new CanonicalPublishedItemRarity(db),clock);
 return dispatchNativePersonWishCandidate({eligibility,quote:new NativeWishQuoteCandidate(db,eligibility,loader,clock),draw:new NativeWishDrawAdmissionCandidate(db,access,new NativeWishDrawRepositoryCandidate(db,clock),loader),reveal:new NativeWishRevealCandidate(db,access,new R2MediaStorage(env.MEDIA))},context,principal,proof,request);
}
