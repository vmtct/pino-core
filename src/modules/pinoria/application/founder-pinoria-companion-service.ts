import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {assertCurrentRuntimeCompatibility,parseCompanionCatalogV1} from "./pinoria-companion-progression-rules";

export type CompanionSpeciesStatus="DRAFT"|"ACTIVE"|"ARCHIVED";
export interface CompanionSpeciesInput{key:string;displayName:string;eggAssetKey:string;companionAssetKey:string;sigilAssetKey:string|null;presentationProfileKey:string;metadata:Record<string,unknown>;}
interface SpeciesRow{id:string;species_key:string;display_name:string;egg_asset_key:string;companion_asset_key:string;sigil_asset_key:string|null;presentation_profile_key:string;metadata_json:string;status:CompanionSpeciesStatus;created_at:string;updated_at:string;version:number;}

export class FounderPinoriaCompanionService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
  async listSpecies(){const rows=(await this.db.prepare(`${selectSpecies()} ORDER BY created_at DESC,id DESC`).all<SpeciesRow>()).results;return rows.map(projectSpecies);}
  async createSpecies(context:RequestContext,input:CompanionSpeciesInput){validate(input);const id=createCanonicalId<"pinoria_companion_species">(),at=this.clock().toISOString();
    try{await this.db.batch([this.db.prepare(`INSERT INTO pinoria_companion_species(id,species_key,display_name,egg_asset_key,companion_asset_key,sigil_asset_key,presentation_profile_key,metadata_json,status,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,'DRAFT',?,?,1)`).bind(id,input.key,input.displayName,input.eggAssetKey,input.companionAssetKey,input.sigilAssetKey,input.presentationProfileKey,JSON.stringify(input.metadata),at,at),new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_COMPANION_SPECIES_DRAFT_CREATED","pinoria_companion_species",id,{speciesKey:input.key},undefined,at))]);}catch(error){mapWrite(error);}return this.getSpecies(id);}
  async updateSpecies(context:RequestContext,id:CanonicalId<"pinoria_companion_species">,expectedVersion:number,input:CompanionSpeciesInput){validate(input);const row=await this.requireSpecies(id,expectedVersion,"DRAFT"),at=this.clock().toISOString();
    const update=this.db.prepare(`UPDATE pinoria_companion_species SET species_key=?,display_name=?,egg_asset_key=?,companion_asset_key=?,sigil_asset_key=?,presentation_profile_key=?,metadata_json=?,updated_at=?,version=version+1 WHERE id=? AND status='DRAFT' AND version=?`).bind(input.key,input.displayName,input.eggAssetKey,input.companionAssetKey,input.sigilAssetKey,input.presentationProfileKey,JSON.stringify(input.metadata),at,id,expectedVersion);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_COMPANION_SPECIES_DRAFT_EDITED","pinoria_companion_species",id,{expectedVersion,nextVersion:expectedVersion+1,previousKey:row.species_key},undefined,at));
    try{await this.db.batch([update,audit]);}catch(error){mapWrite(error);}return this.getSpecies(id);
  }
  async setSpeciesStatus(context:RequestContext,id:CanonicalId<"pinoria_companion_species">,expectedVersion:number,status:"ACTIVE"|"ARCHIVED"){
    const required=status==="ACTIVE"?"DRAFT":"ACTIVE",row=await this.requireSpecies(id,expectedVersion,required),at=this.clock().toISOString();
    if(status==="ACTIVE")assertCurrentRuntimeCompatibility(JSON.parse(row.metadata_json) as Record<string,unknown>);
    if(status==="ARCHIVED"){
      const openEgg=await this.db.prepare(`SELECT id FROM pinoria_companion_eggs WHERE species_id=? AND status<>'HATCHED' LIMIT 1`).bind(id).first<{id:string}>();if(openEgg)conflict("Companion species has an open Egg");
      const activeActivity=await this.db.prepare(`SELECT id FROM pinoria_activity_definitions WHERE handler_key IN ('EGG_HATCH','COMPANION_RITUAL') AND status IN ('SCHEDULED','ACTIVE') AND json_extract(definition_snapshot_json,'$.config.speciesId')=? LIMIT 1`).bind(id).first<{id:string}>();if(activeActivity)conflict("Companion species is referenced by a published Companion activity");
    }
    const update=this.db.prepare(`UPDATE pinoria_companion_species SET status=?,updated_at=?,version=version+1 WHERE id=? AND status=? AND version=?`).bind(status,at,id,required,expectedVersion);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,status==="ACTIVE"?"PINORIA_COMPANION_SPECIES_ACTIVATED":"PINORIA_COMPANION_SPECIES_ARCHIVED","pinoria_companion_species",id,{speciesKey:row.species_key},undefined,at));
    try{await this.db.batch([update,audit]);}catch(error){mapWrite(error);}return this.getSpecies(id);
  }
  async grantEgg(context:RequestContext,input:{studentProfileId:CanonicalId<"student_profile">;speciesId:CanonicalId<"pinoria_companion_species">;readyAt:string;sourceKey:string}){
    if(!input.sourceKey.trim()||input.sourceKey.trim().length>120)invalid("Egg source key is invalid");const readyMs=Date.parse(input.readyAt);if(!Number.isFinite(readyMs)||new Date(readyMs).toISOString()!==input.readyAt)invalid("Egg readyAt must be canonical UTC");
    const student=await this.db.prepare(`SELECT id FROM student_profiles WHERE id=? AND status='ACTIVE'`).bind(input.studentProfileId).first<{id:string}>();if(!student)notFound("Active learner not found");
    const species=await this.db.prepare(`${selectSpecies()} WHERE id=? AND status='ACTIVE'`).bind(input.speciesId).first<SpeciesRow>();if(!species)invalid("Companion species is not active");
    const owned=await this.db.prepare(`SELECT id FROM pinoria_companions WHERE student_profile_id=? AND species_id=? AND status='ACTIVE'`).bind(input.studentProfileId,input.speciesId).first<{id:string}>();if(owned)conflict("Learner already owns this Companion species");
    const id=createCanonicalId<"pinoria_companion_egg">(),at=this.clock().toISOString(),status=readyMs<=this.clock().getTime()?"READY":"INCUBATING";
    const insert=this.db.prepare(`INSERT INTO pinoria_companion_eggs(id,student_profile_id,species_id,status,granted_at,ready_at,source_key,version) VALUES(?,?,?,?,?,?,?,1)`).bind(id,input.studentProfileId,input.speciesId,status,at,input.readyAt,input.sourceKey.trim());
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_COMPANION_EGG_GRANTED","pinoria_companion_egg",id,{studentProfileId:input.studentProfileId,speciesId:input.speciesId,readyAt:input.readyAt,sourceKey:input.sourceKey.trim()},undefined,at));
    try{await this.db.batch([insert,audit]);}catch(error){mapWrite(error);}return{id,studentProfileId:input.studentProfileId,speciesId:input.speciesId,status,grantedAt:at,readyAt:input.readyAt,sourceKey:input.sourceKey.trim(),version:1};
  }
  async getSpecies(id:CanonicalId<"pinoria_companion_species">){const row=await this.db.prepare(`${selectSpecies()} WHERE id=?`).bind(id).first<SpeciesRow>();if(!row)notFound("Companion species not found");return projectSpecies(row);}
  private async requireSpecies(id:CanonicalId<"pinoria_companion_species">,version:number,status:CompanionSpeciesStatus){const row=await this.db.prepare(`${selectSpecies()} WHERE id=?`).bind(id).first<SpeciesRow>();if(!row)notFound("Companion species not found");if(row.version!==version)conflict("Companion species version conflict");if(row.status!==status)conflict(`Companion species must be ${status}`);return row;}
}
function projectSpecies(row:SpeciesRow){return{id:parseCanonicalId<"pinoria_companion_species">(row.id),key:row.species_key,displayName:row.display_name,eggAssetKey:row.egg_asset_key,companionAssetKey:row.companion_asset_key,sigilAssetKey:row.sigil_asset_key,presentationProfileKey:row.presentation_profile_key,metadata:JSON.parse(row.metadata_json) as Record<string,unknown>,status:row.status,version:row.version,createdAt:row.created_at,updatedAt:row.updated_at};}
function selectSpecies(){return`SELECT id,species_key,display_name,egg_asset_key,companion_asset_key,sigil_asset_key,presentation_profile_key,metadata_json,status,created_at,updated_at,version FROM pinoria_companion_species`;}
function validate(input:CompanionSpeciesInput){parseCompanionCatalogV1(input.metadata);for(const [label,value,max] of [["Species key",input.key,120],["Display name",input.displayName,160],["Egg asset",input.eggAssetKey,240],["Companion asset",input.companionAssetKey,240],["Presentation profile",input.presentationProfileKey,120]] as const)if(!value.trim()||value.trim().length>max)invalid(`${label} is invalid`);if(input.key!==input.key.toLowerCase())invalid("Species key must be lowercase");if(input.sigilAssetKey!==null&&(!input.sigilAssetKey.trim()||input.sigilAssetKey.length>240))invalid("Sigil asset is invalid");}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function notFound(message:string):never{throw new DomainError({code:ErrorCode.NotFound,message,category:"not_found",httpStatus:404});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
function mapWrite(error:unknown):never{const text=String(error);if(text.includes("UNIQUE constraint failed"))conflict("Companion state already exists");if(text.includes("FOREIGN KEY"))invalid("Companion reference is invalid");throw error;}
