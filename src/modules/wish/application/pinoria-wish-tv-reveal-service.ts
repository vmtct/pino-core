import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {CanonicalId} from "../../../platform/ids/canonical-id";
import {PinoriaTvPresentationService} from "../../pinoria/application/pinoria-tv-presentation-service";
import type {WishRevealProjection} from "../domain/wish-reveal";

export interface ClaimedWishReveal{reveal:WishRevealProjection;claimedAt:string;}

export class PinoriaWishTvRevealService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
  async claim(centerId:CanonicalId<"center">):Promise<ClaimedWishReveal|null>{
    const claimed=await new PinoriaTvPresentationService(this.db,this.clock).claim(centerId,"WISH_REVEAL");
    if(!claimed)return null;
    const reveal=parseReveal(claimed.projection);
    if(reveal.revealId!==claimed.id||reveal.centerId!==centerId)revealConflict("Wish reveal projection does not match its relay envelope");
    return{reveal,claimedAt:claimed.claimedAt};
  }
  async complete(centerId:CanonicalId<"center">,revealId:CanonicalId<"pinoria_wish_outbox_event">){
    const result=await new PinoriaTvPresentationService(this.db,this.clock).complete(centerId,revealId,"WISH_REVEAL");
    return{revealId,completedAt:result.completedAt};
  }
}
function parseReveal(value:Record<string,unknown>):WishRevealProjection{
  const reveal=value as Partial<WishRevealProjection>;
  if(reveal.schemaVersion!==1||typeof reveal.revealId!=="string"||typeof reveal.drawId!=="string"
    ||typeof reveal.centerId!=="string"||typeof reveal.visitId!=="string"||!reveal.subject||!reveal.banner||!Array.isArray(reveal.pulls)){
    revealConflict("Wish reveal projection is invalid");
  }
  return reveal as WishRevealProjection;
}
function revealConflict(message:string):never{
  throw new DomainError({code:ErrorCode.PinoriaWishStateConflict,message,category:"conflict",httpStatus:409});
}
