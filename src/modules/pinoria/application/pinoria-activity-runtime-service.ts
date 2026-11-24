import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {PinoriaWishQueryService} from "../../wish/application/pinoria-wish-query-service";
import {hashPinoriaActivitySnapshot,parsePinoriaActivitySnapshot,type PinoriaActivityHandlerKey,type PinoriaActivitySnapshot} from "./founder-pinoria-activity-service";
import {PinoriaCompanionHatchService} from "./pinoria-companion-hatch-service";
import {PinoriaCompanionRitualService} from "./pinoria-companion-ritual-service";

interface RuntimeRow{id:string;definition_snapshot_json:string;definition_hash:string;}
type ActionKey="DRAW_ONE"|"DRAW_FIVE"|"HATCH"|"ADVANCE_COMPANION_MATERIALIZATION";
export type PinoriaActivityExecution=
  |{handlerKey:"WISH_DRAW";activityId:CanonicalId<"pinoria_activity_definition">;visitId:CanonicalId<"student_visit">;bannerId:CanonicalId<"pinoria_wish_banner">;count:1|5}
  |{handlerKey:"EGG_HATCH";activityId:CanonicalId<"pinoria_activity_definition">;visitId:CanonicalId<"student_visit">;speciesId:CanonicalId<"pinoria_companion_species">}
  |{handlerKey:"COMPANION_RITUAL";activityId:CanonicalId<"pinoria_activity_definition">;visitId:CanonicalId<"student_visit">;speciesId:CanonicalId<"pinoria_companion_species">;presentationProfileKey:string};

export class PinoriaActivityRuntimeService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
  async available(centerId:CanonicalId<"center">,studentProfileId:CanonicalId<"student_profile">){
    await this.requireStudent(studentProfileId);const visitId=await this.openVisit(studentProfileId,centerId),at=this.clock().toISOString();
    const rows=(await this.db.prepare(`SELECT id,definition_snapshot_json,definition_hash FROM pinoria_activity_definitions WHERE status='ACTIVE' AND starts_at<=? AND ?<ends_at AND (center_id IS NULL OR center_id=?) ORDER BY starts_at,id`).bind(at,at,centerId).all<RuntimeRow>()).results;
    const projected=[];for(const row of rows)projected.push(await this.project(row,centerId,studentProfileId,visitId));return projected;
  }
  async handler(activityId:CanonicalId<"pinoria_activity_definition">,centerId:CanonicalId<"center">):Promise<PinoriaActivityHandlerKey>{const row=await this.runtimeRow(activityId,centerId);return(await verified(row)).activity.handlerKey;}
  async resolveExecution(activityId:CanonicalId<"pinoria_activity_definition">,centerId:CanonicalId<"center">,studentProfileId:CanonicalId<"student_profile">,actionKey:ActionKey,selectionKey:string|null=null):Promise<PinoriaActivityExecution>{
    await this.requireStudent(studentProfileId);const visitId=await this.openVisit(studentProfileId,centerId);if(!visitId)openVisitRequired();
    const snapshot=await verified(await this.runtimeRow(activityId,centerId));
    if(snapshot.activity.handlerKey==="WISH_DRAW"){
      const banners=await this.activeBanners(snapshot);if(!banners.length)bannerUnavailable();
      const banner=selectionKey?banners.find((candidate)=>wishSelectionKey(candidate.id)===selectionKey):banners[0];if(!banner)invalidSelection();
      const count=actionKey==="DRAW_ONE"?1:actionKey==="DRAW_FIVE"?5:invalidAction();
      const state=await new PinoriaWishQueryService(this.db,this.clock).getState(studentProfileId,banner.id);if(count===1&&!state.canDrawOne)insufficientSeeds();if(count===5&&!state.canDrawFive)insufficientSeeds();
      return{handlerKey:"WISH_DRAW",activityId,visitId,bannerId:banner.id,count};
    }
    if(selectionKey!==null)invalidSelection();
    const speciesId=parseCanonicalId<"pinoria_companion_species">(snapshot.config.speciesId??"");
    if(snapshot.activity.handlerKey==="EGG_HATCH"){
      if(actionKey!=="HATCH")invalidAction();
      const availability=await new PinoriaCompanionHatchService(this.db,this.clock).availability(studentProfileId,centerId,speciesId);if(!availability.eligible)throw new DomainError({code:ErrorCode.Conflict,message:availability.reason?.message??"Companion hatch is unavailable",category:"conflict",httpStatus:409});
      return{handlerKey:"EGG_HATCH",activityId,visitId,speciesId};
    }
    if(actionKey!=="ADVANCE_COMPANION_MATERIALIZATION")invalidAction();
    const availability=await new PinoriaCompanionRitualService(this.db,this.clock).availability(studentProfileId,centerId,speciesId);if(!availability.eligible)throw new DomainError({code:ErrorCode.Conflict,message:availability.reason?.message??"Companion ritual is unavailable",category:"conflict",httpStatus:409});
    return{handlerKey:"COMPANION_RITUAL",activityId,visitId,speciesId,presentationProfileKey:snapshot.activity.presentationProfileKey};
  }
  private async project(row:RuntimeRow,centerId:CanonicalId<"center">,studentProfileId:CanonicalId<"student_profile">,visitId:CanonicalId<"student_visit">|null){
    const snapshot=await verified(row),base={activityId:parseCanonicalId<"pinoria_activity_definition">(row.id),key:snapshot.activity.key,handlerKey:snapshot.activity.handlerKey,staffName:snapshot.activity.staffName,learnerName:snapshot.activity.learnerName,iconAssetKey:snapshot.activity.iconAssetKey,presentationProfileKey:snapshot.activity.presentationProfileKey};
    if(!visitId)return{...base,eligible:false,reason:{code:"OPEN_VISIT_REQUIRED",message:"Học viên chưa check-in tại PINO House."},actions:[],context:null};
    if(snapshot.activity.handlerKey==="EGG_HATCH"){
      const speciesId=parseCanonicalId<"pinoria_companion_species">(snapshot.config.speciesId??""),availability=await new PinoriaCompanionHatchService(this.db,this.clock).availability(studentProfileId,centerId,speciesId);
      return{...base,eligible:availability.eligible,reason:availability.reason,actions:[{key:"HATCH",label:"Ấp nở",enabled:availability.eligible,cost:0,reason:availability.reason}],context:{egg:availability.egg,species:availability.species}};
    }
    if(snapshot.activity.handlerKey==="COMPANION_RITUAL"){
      const speciesId=parseCanonicalId<"pinoria_companion_species">(snapshot.config.speciesId??""),availability=await new PinoriaCompanionRitualService(this.db,this.clock).availability(studentProfileId,centerId,speciesId);
      return{...base,eligible:availability.eligible,reason:availability.reason,actions:[{key:"ADVANCE_COMPANION_MATERIALIZATION",label:"Tiến hóa Companion",enabled:availability.eligible,cost:0,reason:availability.reason}],context:{companion:availability.companion,progression:availability.progression,species:availability.species}};
    }
    const banners=await this.activeBanners(snapshot);if(!banners.length)return{...base,eligible:false,reason:{code:"NO_ACTIVE_BANNER",message:"Không có banner Wish đang hoạt động."},actions:[],context:null};
    const query=new PinoriaWishQueryService(this.db,this.clock);
    const choices=await Promise.all(banners.map(async(banner)=>{const state=await query.getState(studentProfileId,banner.id);return{selectionKey:wishSelectionKey(banner.id),banner,energySeedBalance:state.energySeedBalance,pity:state.pity,bearer:state.bearer,signatureSet:state.signatureSet};}));
    const primary=choices[0]!;const canDrawOne=primary.energySeedBalance>=1,canDrawFive=primary.energySeedBalance>=5;
    return{...base,eligible:canDrawOne,reason:canDrawOne?null:{code:"INSUFFICIENT_ENERGY_SEED",message:"Không đủ Hạt Năng Lượng."},actions:[wishAction("DRAW_ONE","Gieo ×1",canDrawOne,1,primary.energySeedBalance),wishAction("DRAW_FIVE","Gieo ×5",canDrawFive,5,primary.energySeedBalance)],context:{banner:primary.banner,energySeedBalance:primary.energySeedBalance,pity:primary.pity,bearer:primary.bearer,signatureSet:primary.signatureSet,choices}};
  }
  private async activeBanners(snapshot:PinoriaActivitySnapshot){const familyKey=snapshot.config.familyKey;if(!familyKey)return[];return new PinoriaWishQueryService(this.db,this.clock).listActiveBanners(familyKey);}
  private runtimeRow(activityId:CanonicalId<"pinoria_activity_definition">,centerId:CanonicalId<"center">){const at=this.clock().toISOString();return this.db.prepare(`SELECT id,definition_snapshot_json,definition_hash FROM pinoria_activity_definitions WHERE id=? AND status='ACTIVE' AND starts_at<=? AND ?<ends_at AND (center_id IS NULL OR center_id=?)`).bind(activityId,at,at,centerId).first<RuntimeRow>().then(row=>row??activityUnavailable());}
  private async requireStudent(id:CanonicalId<"student_profile">){const row=await this.db.prepare(`SELECT id FROM student_profile_identity_view WHERE id=? AND status='ACTIVE'`).bind(id).first<{id:string}>();if(!row)throw new DomainError({code:ErrorCode.NotFound,message:"Active learner not found",category:"not_found",httpStatus:404});}
  private async openVisit(studentProfileId:CanonicalId<"student_profile">,centerId:CanonicalId<"center">){const row=await this.db.prepare(`SELECT id FROM student_visits WHERE student_profile_id=? AND center_id=? AND checked_out_at IS NULL ORDER BY checked_in_at DESC,id DESC LIMIT 1`).bind(studentProfileId,centerId).first<{id:string}>();return row?parseCanonicalId<"student_visit">(row.id):null;}
}

async function verified(row:RuntimeRow){const snapshot=parsePinoriaActivitySnapshot(row.definition_snapshot_json);if(await hashPinoriaActivitySnapshot(snapshot)!==row.definition_hash)throw new DomainError({code:ErrorCode.Conflict,message:"Pinoria activity snapshot hash mismatch",category:"conflict",httpStatus:409});return snapshot;}
function wishAction(key:"DRAW_ONE"|"DRAW_FIVE",label:string,enabled:boolean,cost:number,balance:number){return{key,label,enabled,cost,reason:enabled?null:{code:"INSUFFICIENT_ENERGY_SEED",message:`Thiếu ${Math.max(cost-balance,0)} Hạt Năng Lượng.`}};}
function activityUnavailable():never{throw new DomainError({code:ErrorCode.NotFound,message:"Pinoria activity is not active",category:"not_found",httpStatus:404});}
function bannerUnavailable():never{throw new DomainError({code:ErrorCode.NotFound,message:"No active Wish banner for this activity",category:"not_found",httpStatus:404});}
function openVisitRequired():never{throw new DomainError({code:ErrorCode.Conflict,message:"An OPEN Visit is required for Pinoria activities",category:"conflict",httpStatus:409});}
function insufficientSeeds():never{throw new DomainError({code:ErrorCode.Conflict,message:"Not enough Energy Seed for this action",category:"conflict",httpStatus:409});}
function wishSelectionKey(bannerId:string){return`WISH_BANNER:${bannerId}`;}
function invalidSelection():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Unsupported Pinoria activity selection",category:"validation",httpStatus:400});}
function invalidAction():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Unsupported Pinoria activity action",category:"validation",httpStatus:400});}
