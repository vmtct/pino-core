import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {receipt,replay,validateReplay} from "../../participation/application/participation-support";
import {resolveCompanionProgressionRule} from "./pinoria-companion-progression-rules";

type Replay={idempotencyKeyHash:string;requestFingerprint:string};
interface CompanionRow{
  companion_id:string;student_profile_id:string;species_id:string;companion_status:string;
  materialization_level:number;progression_state:string;stage_feed_count:number;readiness_rule_key:string|null;readiness_rule_snapshot_json:string|null;progression_version:number;
  species_key:string;display_name:string;companion_asset_key:string;sigil_asset_key:string|null;species_metadata_json:string;
}
interface SubjectRow{display_name:string;character_id:string;config_json:string;}
export interface CompanionRitualResult{
  companionId:CanonicalId<"pinoria_companion">;
  materializationEventId:CanonicalId<"pinoria_companion_materialization_event">;
  presentationId:CanonicalId<"pinoria_tv_presentation_event">;
  fromLevel:number;toLevel:number;projection:Record<string,unknown>;
}

export class PinoriaCompanionRitualService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}

  async availability(studentProfileId:CanonicalId<"student_profile">,centerId:CanonicalId<"center">,speciesId:CanonicalId<"pinoria_companion_species">){
    const visitId=await this.openVisit(studentProfileId,centerId);
    if(!visitId)return unavailable("OPEN_VISIT_REQUIRED","Học viên chưa check-in tại PINO House.");
    const row=await this.companion(studentProfileId,speciesId);
    if(!row)return unavailable("COMPANION_NOT_OWNED","Học viên chưa sở hữu Companion này.");
    const resolved=resolveCompanionProgressionRule(JSON.parse(row.species_metadata_json) as Record<string,unknown>,row.materialization_level);if(!resolved)return unavailable("NEXT_MATERIALIZATION_RULE_UNDEFINED","Quy tắc tiến hóa tiếp theo chưa được định nghĩa.",row);
    const rule=resolved.ruleKey;
    if(row.progression_state!=="READY_FOR_RITUAL")return unavailable("COMPANION_NOT_READY_FOR_RITUAL","Companion chưa sẵn sàng cho Nghi thức Tiến hóa.",row);
    if(row.readiness_rule_key!==rule)return unavailable("COMPANION_READINESS_RULE_MISMATCH","Trạng thái sẵn sàng không khớp quy tắc tiến hóa hiện tại.",row);
    return{eligible:true,reason:null,companion:projectCompanion(row),progression:projectProgression(row),species:projectSpecies(row),visitId};
  }

  async replayAdvance(input:Replay):Promise<CompanionRitualResult|null>{
    validateReplay(input);return replay<CompanionRitualResult>(this.db,"pinoria.companion.materialization.advance",input);
  }

  async advance(context:RequestContext,input:Replay&{
    studentProfileId:CanonicalId<"student_profile">;centerId:CanonicalId<"center">;
    speciesId:CanonicalId<"pinoria_companion_species">;presentationProfileKey:string;
  }):Promise<CompanionRitualResult>{
    const prior=await this.replayAdvance(input);if(prior)return prior;
    const visitId=await this.openVisit(input.studentProfileId,input.centerId);if(!visitId)conflict("An OPEN Visit is required for Companion ritual");
    const row=await this.companion(input.studentProfileId,input.speciesId);if(!row)conflict("Learner does not own this Companion species");
    const resolved=resolveCompanionProgressionRule(JSON.parse(row.species_metadata_json) as Record<string,unknown>,row.materialization_level);if(!resolved)conflict("Next Companion materialization rule is undefined");
    const readinessRule=resolved.ruleKey;
    if(row.progression_state!=="READY_FOR_RITUAL")conflict("Companion is not ready for ritual");
    if(row.readiness_rule_key!==readinessRule)conflict("Companion readiness rule does not match current materialization level");
    const subject=await this.subject(input.studentProfileId);if(!subject)conflict("Pinoria character is required before Companion ritual");
    if(!input.presentationProfileKey.trim()||input.presentationProfileKey.trim().length>120)conflict("Companion ritual presentation profile is invalid");

    const fromLevel=row.materialization_level,toLevel=fromLevel+1,at=this.clock().toISOString();
    const materializationEventId=createCanonicalId<"pinoria_companion_materialization_event">();
    const presentationId=createCanonicalId<"pinoria_tv_presentation_event">();
    const companionId=parseCanonicalId<"pinoria_companion">(row.companion_id);
    const projection={
      schemaVersion:1,presentationId,centerId:input.centerId,visitId,
      subject:{studentProfileId:input.studentProfileId,displayName:subject.display_name,character:{id:parseCanonicalId<"pinoria_character">(subject.character_id),config:JSON.parse(subject.config_json) as Record<string,unknown>}},
      companion:{id:companionId,speciesId:input.speciesId,key:row.species_key,displayName:row.display_name,assetKey:row.companion_asset_key,sigilAssetKey:row.sigil_asset_key,fromLevel,toLevel},
      experience:{profileKey:input.presentationProfileKey.trim()},
    };
    const result:CompanionRitualResult={companionId,materializationEventId,presentationId,fromLevel,toLevel,projection};
    const update=this.db.prepare(`UPDATE pinoria_companion_progression SET materialization_level=?,state='GROWING',stage_feed_count=0,readiness_rule_key=NULL,readiness_rule_snapshot_json=NULL,updated_at=?,version=version+1 WHERE companion_id=? AND version=? AND materialization_level=? AND state='READY_FOR_RITUAL' AND readiness_rule_key=?`).bind(toLevel,at,row.companion_id,row.progression_version,fromLevel,readinessRule);
    const presentation=this.db.prepare(`INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at) SELECT ?,?,?,?,'COMPANION_RITUAL',?,? WHERE EXISTS(SELECT 1 FROM pinoria_companion_progression WHERE companion_id=? AND materialization_level=? AND state='GROWING')`).bind(presentationId,input.centerId,input.studentProfileId,visitId,JSON.stringify({kind:"COMPANION_RITUAL",projection}),at,row.companion_id,toLevel);
    const history=this.db.prepare(`INSERT INTO pinoria_companion_materialization_events(id,companion_id,visit_id,from_level,to_level,readiness_rule_key,readiness_rule_snapshot_json,presentation_id,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM pinoria_tv_presentation_events WHERE id=? AND event_kind='COMPANION_RITUAL')`).bind(materializationEventId,row.companion_id,visitId,fromLevel,toLevel,readinessRule,row.readiness_rule_snapshot_json,presentationId,at,presentationId);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_COMPANION_MATERIALIZATION_ADVANCED","pinoria_companion",companionId,{studentProfileId:input.studentProfileId,speciesId:input.speciesId,visitId,fromLevel,toLevel,readinessRule,presentationId,materializationEventId},undefined,at));
    try{
      await this.db.batch([update,presentation,history,audit,receipt(this.db,"pinoria.companion.materialization.advance",input,companionId,result as unknown as Record<string,unknown>,at)]);
    }catch(error){
      const raced=await replay<CompanionRitualResult>(this.db,"pinoria.companion.materialization.advance",input);if(raced)return raced;mapAdvanceError(error);
    }
    return result;
  }

  private openVisit(studentProfileId:CanonicalId<"student_profile">,centerId:CanonicalId<"center">){
    return this.db.prepare(`SELECT id FROM student_visits WHERE student_profile_id=? AND center_id=? AND checked_out_at IS NULL ORDER BY checked_in_at DESC,id DESC LIMIT 1`).bind(studentProfileId,centerId).first<{id:string}>().then(row=>row?parseCanonicalId<"student_visit">(row.id):null);
  }
  private companion(studentProfileId:CanonicalId<"student_profile">,speciesId:CanonicalId<"pinoria_companion_species">){
    return this.db.prepare(`SELECT c.id companion_id,c.student_profile_id,c.species_id,c.status companion_status,p.materialization_level,p.state progression_state,p.stage_feed_count,p.readiness_rule_key,p.readiness_rule_snapshot_json,p.version progression_version,s.species_key,s.display_name,s.companion_asset_key,s.sigil_asset_key,s.metadata_json species_metadata_json FROM pinoria_companions c JOIN pinoria_companion_progression p ON p.companion_id=c.id JOIN pinoria_companion_species s ON s.id=c.species_id AND s.status='ACTIVE' WHERE c.student_profile_id=? AND c.species_id=? AND c.status='ACTIVE'`).bind(studentProfileId,speciesId).first<CompanionRow>();
  }
  private subject(studentProfileId:CanonicalId<"student_profile">){
    return this.db.prepare(`SELECT s.display_name,c.id character_id,c.config_json FROM student_profile_identity_view s JOIN pinoria_characters c ON c.student_profile_id=s.id WHERE s.id=? AND s.status='ACTIVE'`).bind(studentProfileId).first<SubjectRow>();
  }
}

function projectCompanion(row:CompanionRow){return{id:parseCanonicalId<"pinoria_companion">(row.companion_id),speciesId:parseCanonicalId<"pinoria_companion_species">(row.species_id),status:row.companion_status};}
function projectProgression(row:CompanionRow){return{materializationLevel:row.materialization_level,state:row.progression_state,stageFeedCount:row.stage_feed_count,readinessRuleKey:row.readiness_rule_key,version:row.progression_version};}
function projectSpecies(row:CompanionRow){return{id:parseCanonicalId<"pinoria_companion_species">(row.species_id),key:row.species_key,displayName:row.display_name,companionAssetKey:row.companion_asset_key,sigilAssetKey:row.sigil_asset_key};}
function unavailable(code:string,message:string,row?:CompanionRow){return{eligible:false,reason:{code,message},companion:row?projectCompanion(row):null,progression:row?projectProgression(row):null,species:row?projectSpecies(row):null,visitId:null};}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
function mapAdvanceError(error:unknown):never{const text=String(error);if(text.includes("UNIQUE constraint failed")||text.includes("command_receipts"))conflict("Companion ritual already completed or conflicted");if(text.includes("FOREIGN KEY"))conflict("Companion ritual references are no longer valid");throw error;}
