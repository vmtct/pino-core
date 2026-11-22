import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {receipt,replay,validateReplay} from "../../participation/application/participation-support";

type Replay={idempotencyKeyHash:string;requestFingerprint:string};
interface EggRow{id:string;student_profile_id:string;species_id:string;status:string;ready_at:string;species_key:string;display_name:string;egg_asset_key:string;companion_asset_key:string;sigil_asset_key:string|null;presentation_profile_key:string;}
interface SubjectRow{display_name:string;character_id:string;config_json:string;}
export interface HatchResult{companionId:CanonicalId<"pinoria_companion">;eggId:CanonicalId<"pinoria_companion_egg">;presentationId:CanonicalId<"pinoria_tv_presentation_event">;projection:Record<string,unknown>;}

export class PinoriaCompanionHatchService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
  async availability(studentProfileId:CanonicalId<"student_profile">,centerId:CanonicalId<"center">,speciesId:CanonicalId<"pinoria_companion_species">){
    const visit=await this.openVisit(studentProfileId,centerId);if(!visit)return{eligible:false,reason:{code:"OPEN_VISIT_REQUIRED",message:"Học viên chưa check-in tại PINO House."},egg:null,species:null};
    const owned=await this.db.prepare(`SELECT id FROM pinoria_companions WHERE student_profile_id=? AND species_id=? AND status='ACTIVE'`).bind(studentProfileId,speciesId).first<{id:string}>();if(owned)return{eligible:false,reason:{code:"COMPANION_ALREADY_OWNED",message:"Học viên đã sở hữu Companion này."},egg:null,species:null};
    const egg=await this.readyEgg(studentProfileId,speciesId);if(!egg)return{eligible:false,reason:{code:"NO_READY_EGG",message:"Chưa có Trứng sẵn sàng nở."},egg:null,species:null};
    return{eligible:true,reason:null,egg:{id:parseCanonicalId<"pinoria_companion_egg">(egg.id),readyAt:egg.ready_at,assetKey:egg.egg_asset_key},species:species(egg)};
  }
  async replayHatch(input:Replay):Promise<HatchResult|null>{validateReplay(input);return replay<HatchResult>(this.db,"pinoria.companion.hatch",input);}
  async hatch(context:RequestContext,input:Replay&{studentProfileId:CanonicalId<"student_profile">;centerId:CanonicalId<"center">;speciesId:CanonicalId<"pinoria_companion_species">}):Promise<HatchResult>{
    const prior=await this.replayHatch(input);if(prior)return prior;
    const visitId=await this.openVisit(input.studentProfileId,input.centerId);if(!visitId)conflict("An OPEN Visit is required to hatch a Companion");
    const egg=await this.readyEgg(input.studentProfileId,input.speciesId);if(!egg)conflict("No ready Egg exists for this Companion species");
    const subject=await this.subject(input.studentProfileId);if(!subject)conflict("Pinoria character is required before hatching");
    const companionId=createCanonicalId<"pinoria_companion">(),presentationId=createCanonicalId<"pinoria_tv_presentation_event">(),at=this.clock().toISOString();
    const projection={schemaVersion:1,presentationId,centerId:input.centerId,visitId,subject:{studentProfileId:input.studentProfileId,displayName:subject.display_name,character:{id:parseCanonicalId<"pinoria_character">(subject.character_id),config:JSON.parse(subject.config_json) as Record<string,unknown>}},egg:{id:parseCanonicalId<"pinoria_companion_egg">(egg.id),assetKey:egg.egg_asset_key},companion:{id:companionId,speciesId:input.speciesId,key:egg.species_key,displayName:egg.display_name,assetKey:egg.companion_asset_key,sigilAssetKey:egg.sigil_asset_key},experience:{profileKey:egg.presentation_profile_key}};
    const result:HatchResult={companionId,eggId:parseCanonicalId<"pinoria_companion_egg">(egg.id),presentationId,projection};
    const updateEgg=this.db.prepare(`UPDATE pinoria_companion_eggs SET status='HATCHED',hatched_at=?,hatch_visit_id=?,version=version+1 WHERE id=? AND student_profile_id=? AND species_id=? AND status IN ('INCUBATING','READY') AND ready_at<=?`).bind(at,visitId,egg.id,input.studentProfileId,input.speciesId,at);
    const insertCompanion=this.db.prepare(`INSERT INTO pinoria_companions(id,student_profile_id,species_id,hatched_from_egg_id,acquired_at,status) VALUES(?,?,?,?,?,'ACTIVE')`).bind(companionId,input.studentProfileId,input.speciesId,egg.id,at);
    const progression=this.db.prepare(`INSERT INTO pinoria_companion_progression(companion_id,materialization_level,state,stage_feed_count,readiness_rule_key,updated_at,version) VALUES(?,1,'GROWING',0,NULL,?,1)`).bind(companionId,at);
    const presentation=this.db.prepare(`INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at) SELECT ?,?,?,?,'EGG_HATCH',?,? WHERE EXISTS(SELECT 1 FROM pinoria_companion_eggs WHERE id=? AND status='HATCHED' AND hatch_visit_id=?)`).bind(presentationId,input.centerId,input.studentProfileId,visitId,JSON.stringify({kind:"EGG_HATCH",projection}),at,egg.id,visitId);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_COMPANION_HATCHED","pinoria_companion",companionId,{studentProfileId:input.studentProfileId,speciesId:input.speciesId,eggId:egg.id,visitId,presentationId},undefined,at));
    try{await this.db.batch([updateEgg,insertCompanion,progression,presentation,audit,receipt(this.db,"pinoria.companion.hatch",input,parseCanonicalId<"pinoria_companion_egg">(egg.id),result as unknown as Record<string,unknown>,at)]);}catch(error){const raced=await replay<HatchResult>(this.db,"pinoria.companion.hatch",input);if(raced)return raced;mapHatchError(error);}return result;
  }
  private openVisit(studentProfileId:CanonicalId<"student_profile">,centerId:CanonicalId<"center">){return this.db.prepare(`SELECT id FROM student_visits WHERE student_profile_id=? AND center_id=? AND checked_out_at IS NULL ORDER BY checked_in_at DESC,id DESC LIMIT 1`).bind(studentProfileId,centerId).first<{id:string}>().then(row=>row?parseCanonicalId<"student_visit">(row.id):null);}
  private readyEgg(studentProfileId:CanonicalId<"student_profile">,speciesId:CanonicalId<"pinoria_companion_species">){return this.db.prepare(`SELECT e.id,e.student_profile_id,e.species_id,e.status,e.ready_at,s.species_key,s.display_name,s.egg_asset_key,s.companion_asset_key,s.sigil_asset_key,s.presentation_profile_key FROM pinoria_companion_eggs e JOIN pinoria_companion_species s ON s.id=e.species_id AND s.status='ACTIVE' WHERE e.student_profile_id=? AND e.species_id=? AND e.status IN ('INCUBATING','READY') AND e.ready_at<=? ORDER BY e.ready_at,e.id LIMIT 1`).bind(studentProfileId,speciesId,this.clock().toISOString()).first<EggRow>();}
  private subject(studentProfileId:CanonicalId<"student_profile">){return this.db.prepare(`SELECT s.display_name,c.id character_id,c.config_json FROM student_profile_identity_view s JOIN pinoria_characters c ON c.student_profile_id=s.id WHERE s.id=? AND s.status='ACTIVE'`).bind(studentProfileId).first<SubjectRow>();}
}
function species(row:EggRow){return{id:parseCanonicalId<"pinoria_companion_species">(row.species_id),key:row.species_key,displayName:row.display_name,eggAssetKey:row.egg_asset_key,companionAssetKey:row.companion_asset_key,sigilAssetKey:row.sigil_asset_key,presentationProfileKey:row.presentation_profile_key};}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
function mapHatchError(error:unknown):never{const text=String(error);if(text.includes("UNIQUE constraint failed")||text.includes("command_receipts"))conflict("Companion hatch already completed or conflicted");if(text.includes("FOREIGN KEY"))conflict("Companion hatch references are no longer valid");throw error;}
