import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { WishRevealProjection } from "../domain/wish-reveal";

interface RevealRow{
  id:string;
  center_id:string;
  payload_json:string;
  published_at:string|null;
  completed_at:string|null;
}

export interface ClaimedWishReveal{
  reveal:WishRevealProjection;
  claimedAt:string;
}

export class PinoriaWishTvRevealService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}

  async claim(centerId:CanonicalId<"center">):Promise<ClaimedWishReveal|null>{
    const current=await this.active(centerId);
    if(current)return project(current);
    const next=await this.db.prepare(`
      SELECT id,center_id,payload_json,published_at,completed_at
      FROM pinoria_wish_outbox_events
      WHERE center_id=? AND event_type='WISH_REVEAL_READY'
        AND published_at IS NULL AND completed_at IS NULL
      ORDER BY sequence LIMIT 1
    `).bind(centerId).first<RevealRow>();
    if(!next)return null;
    const claimedAt=this.clock().toISOString();
    try{
      const result=await this.db.prepare(`
        UPDATE pinoria_wish_outbox_events SET published_at=?
        WHERE id=? AND center_id=? AND published_at IS NULL AND completed_at IS NULL
      `).bind(claimedAt,next.id,centerId).run();
      if(Number(result.meta.changes??0)!==1)return this.claim(centerId);
    }catch(error){
      if(String(error).includes("UNIQUE constraint failed"))return this.claim(centerId);
      throw error;
    }
    const claimed=await this.active(centerId);
    if(!claimed)revealConflict("Claimed Wish reveal is unavailable");
    return project(claimed);
  }
  async complete(
    centerId:CanonicalId<"center">,
    revealId:CanonicalId<"pinoria_wish_outbox_event">,
  ){
    const completedAt=this.clock().toISOString();
    const result=await this.db.prepare(`
      UPDATE pinoria_wish_outbox_events SET completed_at=?
      WHERE id=? AND center_id=? AND published_at IS NOT NULL AND completed_at IS NULL
    `).bind(completedAt,revealId,centerId).run();
    if(Number(result.meta.changes??0)===1)return{revealId,completedAt};
    const row=await this.db.prepare(`
      SELECT id,center_id,payload_json,published_at,completed_at
      FROM pinoria_wish_outbox_events WHERE id=? AND center_id=?
    `).bind(revealId,centerId).first<RevealRow>();
    if(row?.completed_at)return{revealId,completedAt:row.completed_at};
    revealConflict("Wish reveal is not active for this Center");
  }

  private active(centerId:CanonicalId<"center">){
    return this.db.prepare(`
      SELECT id,center_id,payload_json,published_at,completed_at
      FROM pinoria_wish_outbox_events
      WHERE center_id=? AND published_at IS NOT NULL AND completed_at IS NULL
      ORDER BY sequence LIMIT 1
    `).bind(centerId).first<RevealRow>();
  }
}
function project(row:RevealRow):ClaimedWishReveal{
  if(!row.published_at)revealConflict("Wish reveal was not claimed");
  const reveal=parseReveal(row.payload_json);
  if(reveal.revealId!==row.id||reveal.centerId!==row.center_id)revealConflict("Wish reveal projection does not match its relay envelope");
  return{reveal,claimedAt:row.published_at};
}

function parseReveal(value:string):WishRevealProjection{
  let parsed:unknown;
  try{parsed=JSON.parse(value);}catch{revealConflict("Wish reveal projection is invalid");}
  if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))revealConflict("Wish reveal projection is invalid");
  const reveal=parsed as Partial<WishRevealProjection>;
  if(reveal.schemaVersion!==1||typeof reveal.revealId!=="string"||typeof reveal.drawId!=="string"
    ||typeof reveal.centerId!=="string"||typeof reveal.visitId!=="string"||!reveal.subject||!reveal.banner||!Array.isArray(reveal.pulls)){
    revealConflict("Wish reveal projection is invalid");
  }
  return reveal as WishRevealProjection;
}

function revealConflict(message:string):never{
  throw new DomainError({code:ErrorCode.PinoriaWishStateConflict,message,category:"conflict",httpStatus:409});
}
