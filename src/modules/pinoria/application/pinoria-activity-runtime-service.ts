import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {PinoriaWishQueryService} from "../../wish/application/pinoria-wish-query-service";
import {hashPinoriaActivitySnapshot,parsePinoriaActivitySnapshot,type PinoriaActivitySnapshot} from "./founder-pinoria-activity-service";

interface RuntimeRow{id:string;definition_snapshot_json:string;definition_hash:string;}
type ActionKey="DRAW_ONE"|"DRAW_FIVE";
export interface PinoriaActivityExecution{
  handlerKey:"WISH_DRAW";activityId:CanonicalId<"pinoria_activity_definition">;
  visitId:CanonicalId<"student_visit">;bannerId:CanonicalId<"pinoria_wish_banner">;count:1|5;
}

export class PinoriaActivityRuntimeService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
  async available(centerId:CanonicalId<"center">,studentProfileId:CanonicalId<"student_profile">){
    await this.requireStudent(studentProfileId);const visitId=await this.openVisit(studentProfileId,centerId),at=this.clock().toISOString();
    const rows=(await this.db.prepare(`SELECT id,definition_snapshot_json,definition_hash FROM pinoria_activity_definitions WHERE status='ACTIVE' AND starts_at<=? AND ?<ends_at AND (center_id IS NULL OR center_id=?) ORDER BY starts_at,id`).bind(at,at,centerId).all<RuntimeRow>()).results;
    const projected=[];
    for(const row of rows)projected.push(await this.project(row,studentProfileId,visitId));
    return projected;
  }
  async resolveExecution(activityId:CanonicalId<"pinoria_activity_definition">,centerId:CanonicalId<"center">,studentProfileId:CanonicalId<"student_profile">,actionKey:ActionKey):Promise<PinoriaActivityExecution>{
    await this.requireStudent(studentProfileId);const visitId=await this.openVisit(studentProfileId,centerId);if(!visitId)openVisitRequired();
    const at=this.clock().toISOString(),row=await this.db.prepare(`SELECT id,definition_snapshot_json,definition_hash FROM pinoria_activity_definitions WHERE id=? AND status='ACTIVE' AND starts_at<=? AND ?<ends_at AND (center_id IS NULL OR center_id=?)`).bind(activityId,at,at,centerId).first<RuntimeRow>();
    if(!row)activityUnavailable();const snapshot=await verified(row),banner=await this.activeBanner(snapshot);
    if(!banner)bannerUnavailable();const count=actionKey==="DRAW_ONE"?1:actionKey==="DRAW_FIVE"?5:invalidAction();
    const state=await new PinoriaWishQueryService(this.db,this.clock).getState(studentProfileId,banner.id);
    if(count===1&&!state.canDrawOne)insufficientSeeds();if(count===5&&!state.canDrawFive)insufficientSeeds();
    return{handlerKey:"WISH_DRAW",activityId,visitId,bannerId:banner.id,count};
  }
  private async project(row:RuntimeRow,studentProfileId:CanonicalId<"student_profile">,visitId:CanonicalId<"student_visit">|null){
    const snapshot=await verified(row),banner=await this.activeBanner(snapshot),base={activityId:parseCanonicalId<"pinoria_activity_definition">(row.id),key:snapshot.activity.key,handlerKey:snapshot.activity.handlerKey,staffName:snapshot.activity.staffName,learnerName:snapshot.activity.learnerName,iconAssetKey:snapshot.activity.iconAssetKey,presentationProfileKey:snapshot.activity.presentationProfileKey};
    if(!visitId)return{...base,eligible:false,reason:{code:"OPEN_VISIT_REQUIRED",message:"Học viên chưa check-in tại PINO House."},actions:[],context:null};
    if(!banner)return{...base,eligible:false,reason:{code:"NO_ACTIVE_BANNER",message:"Không có banner Wish đang hoạt động."},actions:[],context:null};
    const state=await new PinoriaWishQueryService(this.db,this.clock).getState(studentProfileId,banner.id);
    return{...base,eligible:state.canDrawOne,reason:state.canDrawOne?null:{code:"INSUFFICIENT_ENERGY_SEED",message:"Không đủ Hạt Năng Lượng."},actions:[action("DRAW_ONE","Gieo ×1",state.canDrawOne,1,state.energySeedBalance),action("DRAW_FIVE","Gieo ×5",state.canDrawFive,5,state.energySeedBalance)],context:{banner,energySeedBalance:state.energySeedBalance,bearer:state.bearer,signatureSet:state.signatureSet}};
  }
  private async activeBanner(snapshot:PinoriaActivitySnapshot){const banners=await new PinoriaWishQueryService(this.db,this.clock).listActiveBanners(snapshot.config.familyKey);return banners[0]??null;}
  private async requireStudent(id:CanonicalId<"student_profile">){const row=await this.db.prepare(`SELECT id FROM student_profiles WHERE id=? AND status='ACTIVE'`).bind(id).first<{id:string}>();if(!row)throw new DomainError({code:ErrorCode.NotFound,message:"Active learner not found",category:"not_found",httpStatus:404});}
  private async openVisit(studentProfileId:CanonicalId<"student_profile">,centerId:CanonicalId<"center">){const row=await this.db.prepare(`SELECT id FROM student_visits WHERE student_profile_id=? AND center_id=? AND checked_out_at IS NULL ORDER BY checked_in_at DESC,id DESC LIMIT 1`).bind(studentProfileId,centerId).first<{id:string}>();return row?parseCanonicalId<"student_visit">(row.id):null;}
}

async function verified(row:RuntimeRow){const snapshot=parsePinoriaActivitySnapshot(row.definition_snapshot_json);if(await hashPinoriaActivitySnapshot(snapshot)!==row.definition_hash)throw new DomainError({code:ErrorCode.Conflict,message:"Pinoria activity snapshot hash mismatch",category:"conflict",httpStatus:409});return snapshot;}
function action(key:ActionKey,label:string,enabled:boolean,cost:number,balance:number){return{key,label,enabled,cost,reason:enabled?null:{code:"INSUFFICIENT_ENERGY_SEED",message:`Thiếu ${Math.max(cost-balance,0)} Hạt Năng Lượng.`}};}
function activityUnavailable():never{throw new DomainError({code:ErrorCode.NotFound,message:"Pinoria activity is not active",category:"not_found",httpStatus:404});}
function bannerUnavailable():never{throw new DomainError({code:ErrorCode.NotFound,message:"No active Wish banner for this activity",category:"not_found",httpStatus:404});}
function openVisitRequired():never{throw new DomainError({code:ErrorCode.Conflict,message:"An OPEN Visit is required for Pinoria activities",category:"conflict",httpStatus:409});}
function insufficientSeeds():never{throw new DomainError({code:ErrorCode.Conflict,message:"Not enough Energy Seed for this action",category:"conflict",httpStatus:409});}
function invalidAction():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Unsupported Pinoria activity action",category:"validation",httpStatus:400});}
