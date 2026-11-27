import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {PersonIdentityService} from "../../identity/application/person-identity-service";
import {StudentProfileService} from "../../identity/application/student-profile-service";
import {StudentVisitService} from "../../participation/application/student-visit-service";
import {PinoriaSelfService} from "./pinoria-self-service";
import {PinoriaPresenceService} from "./pinoria-presence-service";
import {receipt,replay,validateReplay} from "../../participation/application/participation-support";
import {ReceptionHandover,type PickupProof} from "./reception-handover";
import {PinoriaWardSessionService,type WardSessionProjection} from "./pinoria-ward-session-service";

type CharacterConfig={hair:string;face:string;outfit:string;back?:string};
interface PresetRow{id:string;preset_key:string;display_name:string;config_json:string;sort_order:number}
interface CharacterRow{id:string;student_profile_id:string|null;pinoria_self_id:string|null;source_preset_id:string|null;config_json:string;version:number}
interface LegacyPresenceRow{student_profile_id:string;display_name:string;visit_id:string;checked_in_at:string;visit_version:number;character_id:string|null;config_json:string|null}
interface PresenceRow{student_profile_id:string;display_name:string;visit_id:string;checked_in_at:string;visit_version:number;character_id:string|null;config_json:string|null;loadout_slots_json:string;loadout_version:number|null}
interface EventRow{sequence:number;id:string;center_id:string;event_type:"ARRIVAL"|"DEPARTURE";student_profile_id:string;visit_id:string;character_id:string;occurred_at:string;payload_json:string}
interface ProjectionStreamRow{sequence:number;stream_kind:"HOUSE_EVENT"|"RECONCILE_REQUIRED";id:string|null;center_id:string|null;event_type:"ARRIVAL"|"DEPARTURE"|null;student_profile_id:string|null;visit_id:string|null;character_id:string|null;occurred_at:string|null;payload_json:string|null}
interface HouseLoadoutProjection{version:number;slots:{"HEAD/HAIR":CanonicalId<"pinoria_wearable_variant">|null;FACE:CanonicalId<"pinoria_wearable_variant">|null;HEADWEAR:CanonicalId<"pinoria_wearable_variant">|null;OUTFIT:CanonicalId<"pinoria_wearable_variant">|null;BACK:CanonicalId<"pinoria_wearable_variant">|null;AURA_BACK:CanonicalId<"pinoria_wearable_variant">|null;AURA_GROUND:CanonicalId<"pinoria_wearable_variant">|null;PATH_MARK:CanonicalId<"pinoria_wearable_variant">|null}}
interface HouseSnapshotProjection{centerId:CanonicalId<"center">;cursor:number;learners:Array<{studentProfileId:CanonicalId<"student_profile">;displayName:string;visit:{id:CanonicalId<"student_visit">;checkedInAt:string;version:number};character:{id:CanonicalId<"pinoria_character">;config:CharacterConfig;loadout?:HouseLoadoutProjection}|null;wardSession?:WardSessionProjection}>}
export interface ReplayEvidence{idempotencyKeyHash:string;requestFingerprint:string}

export class PinoriaHouseService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}

  async search(centerId:CanonicalId<"center">,query:string,limit=30){const value=query.trim();if(value.length<1||value.length>120)invalid("Search query is invalid");const bounded=Math.min(Math.max(limit,1),50),pattern=`%${value.replaceAll("\\","\\\\").replaceAll("%","\\%").replaceAll("_","\\_")}%`;const rows=(await this.db.prepare(`SELECT s.id,s.display_name,s.status,v.id visit_id,v.checked_in_at,v.version visit_version,c.id character_id FROM student_profile_identity_view s LEFT JOIN student_visits v ON v.student_profile_id=s.id AND v.center_id=? AND v.checked_out_at IS NULL LEFT JOIN pinoria_characters c ON c.student_profile_id=s.id WHERE s.status='ACTIVE' AND (EXISTS(SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=s.id AND a.center_id=?) OR EXISTS(SELECT 1 FROM subscriptions sb JOIN enrollments en ON en.subscription_id=sb.id JOIN running_classes rc ON rc.id=en.running_class_id WHERE sb.student_profile_id=s.id AND rc.center_id=?) OR EXISTS(SELECT 1 FROM student_visits sv WHERE sv.student_profile_id=s.id AND sv.center_id=?)) AND s.display_name LIKE ? ESCAPE '\\' COLLATE NOCASE ORDER BY CASE WHEN lower(s.display_name)=lower(?) THEN 0 ELSE 1 END,s.display_name,s.id LIMIT ?`).bind(centerId,centerId,centerId,centerId,pattern,value,bounded).all<{id:string;display_name:string;status:string;visit_id:string|null;checked_in_at:string|null;visit_version:number|null;character_id:string|null}>()).results;return rows.map(row=>({studentProfileId:parseCanonicalId<"student_profile">(row.id),displayName:row.display_name,hasCharacter:!!row.character_id,openVisit:row.visit_id?{id:parseCanonicalId<"student_visit">(row.visit_id),checkedInAt:row.checked_in_at!,version:row.visit_version!}:null}));}

  /** PAP-2138: bounded distinct physical check-in history; caller must authorize Center. */
  async recentLearners(centerId:CanonicalId<"center">) {
    const rows=(await this.db.prepare(`
      WITH recent AS (
        SELECT v.student_profile_id, MAX(v.checked_in_at) AS last_checked_in_at
        FROM student_visits v JOIN student_profile_identity_view s ON s.id=v.student_profile_id
        WHERE v.center_id=? AND s.status='ACTIVE'
        GROUP BY v.student_profile_id
        ORDER BY last_checked_in_at DESC,v.student_profile_id ASC LIMIT 3
      )
      SELECT s.id,s.display_name,open.id visit_id,open.checked_in_at,open.version visit_version,c.id character_id
      FROM recent r JOIN student_profile_identity_view s ON s.id=r.student_profile_id
      LEFT JOIN student_visits open ON open.student_profile_id=s.id AND open.center_id=? AND open.checked_out_at IS NULL
      LEFT JOIN pinoria_characters c ON c.student_profile_id=s.id
      ORDER BY r.last_checked_in_at DESC,s.id ASC
    `).bind(centerId,centerId).all<{id:string;display_name:string;visit_id:string|null;checked_in_at:string|null;visit_version:number|null;character_id:string|null}>()).results;
    return rows.map(row=>({studentProfileId:parseCanonicalId<"student_profile">(row.id),displayName:row.display_name,hasCharacter:!!row.character_id,openVisit:row.visit_id?{id:parseCanonicalId<"student_visit">(row.visit_id),checkedInAt:row.checked_in_at!,version:row.visit_version!}:null}));
  }

  async listPresets(){const rows=(await this.db.prepare(`SELECT id,preset_key,display_name,config_json,sort_order FROM pinoria_character_presets WHERE status='ACTIVE' ORDER BY sort_order`).all<PresetRow>()).results;return rows.map(preset);}

  private async studentInCenter(studentProfileId:CanonicalId<"student_profile">,centerId:CanonicalId<"center">){const row=await this.db.prepare(`SELECT 1 eligible FROM student_profile_identity_view s WHERE s.id=? AND (EXISTS(SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=s.id AND a.center_id=?) OR EXISTS(SELECT 1 FROM subscriptions sb JOIN enrollments en ON en.subscription_id=sb.id JOIN running_classes rc ON rc.id=en.running_class_id WHERE sb.student_profile_id=s.id AND rc.center_id=?) OR EXISTS(SELECT 1 FROM student_visits sv WHERE sv.student_profile_id=s.id AND sv.center_id=?)) LIMIT 1`).bind(studentProfileId,centerId,centerId,centerId).first<{eligible:number}>();return Boolean(row);}
  async checkIn(context:RequestContext,input:ReplayEvidence&{studentProfileId:CanonicalId<"student_profile">;centerId:CanonicalId<"center">;presetId?:CanonicalId<"pinoria_character_preset">|null;checkedInAt:string;actorUserId:CanonicalId<"access_user">}){
    validateReplay(input);const prior=await replay<{visitId:string;characterId:string|null}>(this.db,"pinoria.house.check-in",input);if(prior)return this.result(prior.visitId,prior.characterId);
    const student=await new StudentProfileService(this.db).get(input.studentProfileId);if(!student||student.status!=="ACTIVE")notFound("Active learner not found");if(!await this.studentInCenter(input.studentProfileId,input.centerId))notFound("Active learner not found at Center");
    const people=new PersonIdentityService(this.db,this.clock),person=await people.ensureForStudent(context,input.studentProfileId),pinoriaSelf=await new PinoriaSelfService(this.db,this.clock).ensureForPerson(context,person.id);
    const character=await this.characterFor(input.studentProfileId);
    if(character?.pinoria_self_id&&character.pinoria_self_id!==pinoriaSelf.id)conflict("Learner character is linked to another Pinoria Self");
    const linkExistingCharacter=!!character&&!character.pinoria_self_id;
    const projectionStream=await this.projectionStreamAvailable();
    const eventId=createCanonicalId<"pinoria_house_event">(),visits=new StudentVisitService(this.db,this.clock),visit=await visits.checkInStudent(context,{studentProfileId:input.studentProfileId,centerId:input.centerId,checkedInAt:input.checkedInAt,recordedByUserId:input.actorUserId,reason:"PINO Arrival Desk",additionalStatements:({visitId,checkedInAt,committedAt})=>[
      ...(linkExistingCharacter&&character?[this.db.prepare(`UPDATE pinoria_characters SET pinoria_self_id=?,updated_at=?,version=version+1 WHERE id=? AND student_profile_id=? AND pinoria_self_id IS NULL`).bind(pinoriaSelf.id,committedAt,character.id,input.studentProfileId),new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_CHARACTER_SELF_LINKED","pinoria_character",parseCanonicalId<"pinoria_character">(character.id),{studentProfileId:input.studentProfileId,personId:person.id,pinoriaSelfId:pinoriaSelf.id},{type:"user",id:input.actorUserId},committedAt))]:[]),
      this.legacyPresenceBridge(false),
      ...(character?this.houseEventStatements({eventId,centerId:input.centerId,eventType:"ARRIVAL",studentProfileId:input.studentProfileId,visitId,characterId:parseCanonicalId<"pinoria_character">(character.id),occurredAt:checkedInAt,displayName:student.displayName,configJson:character.config_json,createdAt:committedAt},projectionStream):[]),
      ...new PinoriaPresenceService(this.db).learnerTransitionStatements({eventId,eventType:"ARRIVAL",centerId:input.centerId,visitId,pinoriaSelfId:pinoriaSelf.id,occurredAt:checkedInAt,createdAt:committedAt}),
      this.legacyPresenceBridge(true),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_HOUSE_CHECKED_IN","student_visit",visitId,{studentProfileId:input.studentProfileId,centerId:input.centerId,characterId:character?.id??null,pinoriaSelfId:pinoriaSelf.id},{type:"user",id:input.actorUserId},committedAt)),
      receipt(this.db,"pinoria.house.check-in",input,visitId,{visitId,characterId:character?.id??null},committedAt),
    ]});
    return{visit,character:character?{id:parseCanonicalId<"pinoria_character">(character.id),config:JSON.parse(character.config_json) as CharacterConfig}:null};
  }

  async checkOut(context:RequestContext,input:ReplayEvidence&{studentProfileId:CanonicalId<"student_profile">;centerId:CanonicalId<"center">;expectedVisitId?:CanonicalId<"student_visit">;expectedVersion:number;checkedOutAt:string;actorUserId:CanonicalId<"access_user">;reason:string;pickupProof?:PickupProof}){
    // PAP-2431 rollout: the existing legacy physical departure remains compatible
    // until the verified Team caller is served. New guardian handover always requires Visit ID.
    validateReplay(input);if(input.pickupProof&&!input.expectedVisitId)invalid("Expected Visit ID is required");
    const pickup=input.pickupProof,handoverService=new ReceptionHandover(this.db);
    const handover=pickup?{relationshipId:pickup.relationshipId,identityVerified:true as const}:undefined;
    const prior=await replay<{visitId:string;characterId:string|null;handover?:{relationshipId:string;identityVerified:true}}>(this.db,"pinoria.house.check-out",input);if(prior){if((input.expectedVisitId&&prior.visitId!==input.expectedVisitId)||prior.handover?.relationshipId!==handover?.relationshipId||prior.handover?.identityVerified!==handover?.identityVerified)conflict("Checkout receipt does not match expected Visit and handover");return{...await this.result(prior.visitId,prior.characterId),...(prior.handover?{handover:prior.handover}:{})};}
    const current=await new StudentVisitService(this.db,this.clock).getOpen(input.studentProfileId,input.centerId);
    if(!current||(input.expectedVisitId&&current.id!==input.expectedVisitId)||current.version!==input.expectedVersion)conflict("Visit changed before checkout");
    const scope={centerId:input.centerId,studentProfileId:input.studentProfileId,visitId:current.id,visitVersion:input.expectedVersion};
    if(pickup){
      if(pickup.identityVerified!==true)invalid("Verified pickup proof is required");
      const options=await handoverService.options(scope,this.clock().toISOString());
      if(!options.some(o=>o.relationshipId===pickup.relationshipId&&o.relationshipVersion===pickup.relationshipVersion&&o.parentId===pickup.parentId&&o.personId===pickup.personId&&o.personVersion===pickup.personVersion))conflict("Pickup authority changed before checkout");
    }
    const character=await this.characterFor(input.studentProfileId),student=await new StudentProfileService(this.db).get(input.studentProfileId);if(!student)notFound("Learner not found");
    const people=new PersonIdentityService(this.db,this.clock),person=await people.ensureForStudent(context,input.studentProfileId),pinoriaSelf=await new PinoriaSelfService(this.db,this.clock).ensureForPerson(context,person.id);
    if(character?.pinoria_self_id&&character.pinoria_self_id!==pinoriaSelf.id)conflict("Learner character is linked to another Pinoria Self");
    const projectionStream=await this.projectionStreamAvailable();const eventId=createCanonicalId<"pinoria_house_event">(),visits=new StudentVisitService(this.db,this.clock),visit=await visits.checkOutStudent(context,{studentProfileId:input.studentProfileId,centerId:input.centerId,checkedOutAt:input.checkedOutAt,checkedOutByUserId:input.actorUserId,reason:input.reason,expectedVisitId:current.id,expectedVersion:input.expectedVersion,additionalStatements:({visit,checkedOutAt,committedAt})=>[
      this.legacyPresenceBridge(false),
      ...(character?this.houseEventStatements({eventId,centerId:input.centerId,eventType:"DEPARTURE",studentProfileId:input.studentProfileId,visitId:visit.id,characterId:parseCanonicalId<"pinoria_character">(character.id),occurredAt:checkedOutAt,displayName:student.displayName,configJson:character.config_json,createdAt:committedAt},projectionStream):[]),
      ...new PinoriaPresenceService(this.db).learnerTransitionStatements({eventId,eventType:"DEPARTURE",centerId:input.centerId,visitId:visit.id,pinoriaSelfId:pinoriaSelf.id,occurredAt:checkedOutAt,createdAt:committedAt}),
      this.legacyPresenceBridge(true),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_HOUSE_CHECKED_OUT","student_visit",visit.id,{studentProfileId:input.studentProfileId,centerId:input.centerId,characterId:character?.id??null,pinoriaSelfId:pinoriaSelf.id},{type:"user",id:input.actorUserId},committedAt)),
      ...(pickup?[handoverService.prepareAudit(context,scope,pickup,input.actorUserId,checkedOutAt,committedAt)]:[]),
      receipt(this.db,"pinoria.house.check-out",input,visit.id,{visitId:visit.id,characterId:character?.id??null,...(handover?{handover}:{})},committedAt),
    ]});return{visit,character:character?{id:parseCanonicalId<"pinoria_character">(character.id),config:JSON.parse(character.config_json) as CharacterConfig}:null,...(handover?{handover}:{})};
  }

  async snapshot(centerId:CanonicalId<"center">):Promise<HouseSnapshotProjection>{
    const projectionStream=await this.projectionStreamAvailable();
    const cursor=Number((await this.db.prepare(projectionStream?`SELECT COALESCE(MAX(sequence),0) cursor FROM pinoria_house_projection_stream WHERE center_id=?`:`SELECT COALESCE(MAX(sequence),0) cursor FROM pinoria_house_events WHERE center_id=?`).bind(centerId).first<{cursor:number}>())?.cursor??0);
    const loadoutSchema=await this.db.prepare(`SELECT 1 present FROM sqlite_master WHERE type='table' AND name='pinoria_character_loadouts'`).first<{present:number}>();
    if(!loadoutSchema){
      const rows=(await this.db.prepare(`SELECT v.student_profile_id,s.display_name,v.id visit_id,v.checked_in_at,v.version visit_version,c.id character_id,c.config_json FROM student_visits v JOIN student_profile_identity_view s ON s.id=v.student_profile_id LEFT JOIN pinoria_characters c ON c.student_profile_id=v.student_profile_id WHERE v.center_id=? AND v.checked_out_at IS NULL ORDER BY v.checked_in_at,v.id`).bind(centerId).all<LegacyPresenceRow>()).results;
      return{centerId,cursor,learners:rows.map(row=>({studentProfileId:parseCanonicalId<"student_profile">(row.student_profile_id),displayName:row.display_name,visit:{id:parseCanonicalId<"student_visit">(row.visit_id),checkedInAt:row.checked_in_at,version:row.visit_version},character:row.character_id&&row.config_json?{id:parseCanonicalId<"pinoria_character">(row.character_id),config:JSON.parse(row.config_json) as CharacterConfig}:null}))};
    }
    const wardSessionSchema=Boolean(await this.db.prepare(`SELECT 1 present FROM sqlite_master WHERE type='table' AND name='pinoria_ward_session_candidate_sets'`).first<{present:number}>()),wardSessions=wardSessionSchema?await new PinoriaWardSessionService(this.db,this.clock).currentForCenter(centerId):[],wardSessionByVisit=new Map(wardSessions.map(item=>[String(item.visitId),item]));
    const rows=(await this.db.prepare(`SELECT v.student_profile_id,s.display_name,v.id visit_id,v.checked_in_at,v.version visit_version,c.id character_id,c.config_json,COALESCE((SELECT json_group_object(ls.slot,ls.variant_id) FROM pinoria_character_loadout_slots ls WHERE ls.character_id=c.id),'{}') loadout_slots_json,l.version loadout_version FROM student_visits v JOIN student_profile_identity_view s ON s.id=v.student_profile_id LEFT JOIN pinoria_characters c ON c.student_profile_id=v.student_profile_id LEFT JOIN pinoria_character_loadouts l ON l.character_id=c.id WHERE v.center_id=? AND v.checked_out_at IS NULL ORDER BY v.checked_in_at,v.id`).bind(centerId).all<PresenceRow>()).results;
    return{centerId,cursor,learners:rows.map(row=>({studentProfileId:parseCanonicalId<"student_profile">(row.student_profile_id),displayName:row.display_name,visit:{id:parseCanonicalId<"student_visit">(row.visit_id),checkedInAt:row.checked_in_at,version:row.visit_version},character:row.character_id&&row.config_json?{id:parseCanonicalId<"pinoria_character">(row.character_id),config:JSON.parse(row.config_json) as CharacterConfig,loadout:{version:row.loadout_version??0,slots:houseSlots(row.loadout_slots_json)}}:null,...(wardSessionByVisit.get(row.visit_id)?{wardSession:wardSessionByVisit.get(row.visit_id)!}:{})}))};
  }

  async events(centerId:CanonicalId<"center">,after:number,limit=100){
    if(!Number.isSafeInteger(after)||after<0)invalid("Event cursor is invalid");
    const bounded=Math.min(Math.max(limit,1),200);
    if(!await this.projectionStreamAvailable()){
      const rows=(await this.db.prepare(`SELECT sequence,id,center_id,event_type,student_profile_id,visit_id,character_id,occurred_at,payload_json FROM pinoria_house_events WHERE center_id=? AND sequence>? ORDER BY sequence LIMIT ?`).bind(centerId,after,bounded).all<EventRow>()).results;
      return{centerId,after,cursor:rows.at(-1)?.sequence??after,events:rows.map(row=>event(row.sequence,row))};
    }
    const rows=(await this.db.prepare(`SELECT p.sequence,p.stream_kind,e.id,e.center_id,e.event_type,e.student_profile_id,e.visit_id,e.character_id,e.occurred_at,e.payload_json FROM pinoria_house_projection_stream p LEFT JOIN pinoria_house_events e ON e.id=p.house_event_id WHERE p.center_id=? AND p.sequence>? ORDER BY p.sequence LIMIT ?`).bind(centerId,after,bounded).all<ProjectionStreamRow>()).results;
    const reconcileIndex=rows.findIndex(row=>row.stream_kind==="RECONCILE_REQUIRED");
    if(reconcileIndex===0)reconcileRequired();
    const visibleRows=reconcileIndex<0?rows:rows.slice(0,reconcileIndex),visible=visibleRows.map(row=>projectionEvent(row));
    return{centerId,after,cursor:visibleRows.at(-1)?.sequence??after,events:visible};
  }
  private legacyPresenceBridge(enabled:boolean){return this.db.prepare(`UPDATE pinoria_presence_legacy_bridge SET enabled=? WHERE singleton=1`).bind(enabled?1:0);}
  private async projectionStreamAvailable(){return Boolean(await this.db.prepare(`SELECT 1 present FROM sqlite_master WHERE type='table' AND name='pinoria_house_projection_stream'`).first<{present:number}>());}
  private houseEventStatements(input:{eventId:CanonicalId<"pinoria_house_event">;centerId:CanonicalId<"center">;eventType:"ARRIVAL"|"DEPARTURE";studentProfileId:CanonicalId<"student_profile">;visitId:CanonicalId<"student_visit">;characterId:CanonicalId<"pinoria_character">;occurredAt:string;displayName:string;configJson:string;createdAt:string},projectionStream:boolean):D1PreparedStatement[]{
    const eventStatement=projectionStream
      ?this.db.prepare(`INSERT INTO pinoria_house_events(id,center_id,event_type,student_profile_id,visit_id,character_id,occurred_at,payload_json,created_at) SELECT ?,?,?,?,?,?,?,json_object('displayName',s.display_name,'character',json(c.config_json),'loadout',json_object('version',COALESCE(l.version,0),'slots',json(COALESCE((SELECT json_group_object(ls.slot,ls.variant_id) FROM pinoria_character_loadout_slots ls WHERE ls.character_id=c.id),'{}')))),? FROM pinoria_characters c JOIN student_profile_identity_view s ON s.id=? LEFT JOIN pinoria_character_loadouts l ON l.character_id=c.id WHERE c.id=?`).bind(input.eventId,input.centerId,input.eventType,input.studentProfileId,input.visitId,input.characterId,input.occurredAt,input.createdAt,input.studentProfileId,input.characterId)
      :this.db.prepare(`INSERT INTO pinoria_house_events(id,center_id,event_type,student_profile_id,visit_id,character_id,occurred_at,payload_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)`).bind(input.eventId,input.centerId,input.eventType,input.studentProfileId,input.visitId,input.characterId,input.occurredAt,JSON.stringify({displayName:input.displayName,character:parseConfig(input.configJson)}),input.createdAt);
    if(!projectionStream)return[eventStatement];
    return[eventStatement,this.db.prepare(`INSERT INTO pinoria_house_projection_stream(center_id,stream_kind,house_event_id,student_profile_id,visit_id,character_id,occurred_at,payload_json,created_at) SELECT center_id,'HOUSE_EVENT',id,student_profile_id,visit_id,character_id,occurred_at,payload_json,created_at FROM pinoria_house_events WHERE id=?`).bind(input.eventId)];
  }
  private characterFor(studentId:CanonicalId<"student_profile">){return this.db.prepare(`SELECT id,student_profile_id,pinoria_self_id,source_preset_id,config_json,version FROM pinoria_characters WHERE student_profile_id=?`).bind(studentId).first<CharacterRow>();}
  private async result(visitId:string,characterId:string|null){const visit=await new StudentVisitService(this.db,this.clock).get(parseCanonicalId<"student_visit">(visitId));if(!visit)conflict("Pinoria replay result is unavailable");if(!characterId)return{visit,character:null};const character=await this.db.prepare(`SELECT id,student_profile_id,pinoria_self_id,source_preset_id,config_json,version FROM pinoria_characters WHERE id=?`).bind(characterId).first<CharacterRow>();if(!character)conflict("Pinoria replay result is unavailable");return{visit,character:{id:parseCanonicalId<"pinoria_character">(character.id),config:JSON.parse(character.config_json) as CharacterConfig}};}
}

function preset(row:PresetRow){return{id:parseCanonicalId<"pinoria_character_preset">(row.id),key:row.preset_key,displayName:row.display_name,sortOrder:row.sort_order,config:JSON.parse(row.config_json) as CharacterConfig};}
function event(sequence:number,row:EventRow){return{sequence,id:parseCanonicalId<"pinoria_house_event">(row.id),type:row.event_type,studentProfileId:parseCanonicalId<"student_profile">(row.student_profile_id),visitId:parseCanonicalId<"student_visit">(row.visit_id),characterId:parseCanonicalId<"pinoria_character">(row.character_id),occurredAt:row.occurred_at,payload:parseJson(row.payload_json)};}
function projectionEvent(row:ProjectionStreamRow){if(!row.id||!row.center_id||!row.event_type||!row.student_profile_id||!row.visit_id||!row.character_id||!row.occurred_at||!row.payload_json)reconcileRequired();return event(row.sequence,{sequence:row.sequence,id:row.id,center_id:row.center_id,event_type:row.event_type,student_profile_id:row.student_profile_id,visit_id:row.visit_id,character_id:row.character_id,occurred_at:row.occurred_at,payload_json:row.payload_json});}
function houseSlots(value:string):HouseLoadoutProjection["slots"]{const raw=parseJson(value) as Partial<Record<keyof HouseLoadoutProjection["slots"]|"WINGS",string>>;const back=raw.BACK??raw.WINGS;const id=(key:keyof HouseLoadoutProjection["slots"])=>{const variantId=raw[key];return variantId?parseCanonicalId<"pinoria_wearable_variant">(variantId):null;};return{"HEAD/HAIR":id("HEAD/HAIR"),FACE:id("FACE"),HEADWEAR:id("HEADWEAR"),OUTFIT:id("OUTFIT"),BACK:back?parseCanonicalId<"pinoria_wearable_variant">(back):null,AURA_BACK:id("AURA_BACK"),AURA_GROUND:id("AURA_GROUND"),PATH_MARK:id("PATH_MARK")};}
function parseJson(value:string):unknown{return JSON.parse(value) as unknown;}
function parseConfig(value:string):CharacterConfig{return parseJson(value) as CharacterConfig;}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function notFound(message:string):never{throw new DomainError({code:ErrorCode.NotFound,message,category:"not_found",httpStatus:404});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
function reconcileRequired():never{throw new DomainError({code:ErrorCode.Conflict,message:"Pinoria House snapshot reconciliation is required",category:"conflict",httpStatus:409,details:{reason:"PINORIA_HOUSE_RECONCILE_REQUIRED"}});}
