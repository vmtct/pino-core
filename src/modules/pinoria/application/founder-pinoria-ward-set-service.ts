import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";

export type WardSetStatus="DRAFT"|"ACTIVE"|"ARCHIVED";
export interface WardSetDraftInput{key:string;displayName:string;}
export interface WardSetEditInput{displayName:string;webmAssetKey:string|null;status:WardSetStatus;}
export interface WardSetMembersInput{variantIds:CanonicalId<"pinoria_wearable_variant">[];}

type SetRow={id:string;key:string;displayName:string;webmAssetKey:string|null;status:WardSetStatus;version:number;memberCount:number};
type MemberRow={setId:string;variantId:string;sortOrder:number;variantName:string;itemId:string;itemName:string;slot:string;renderMode:string;assetKey:string|null;renderMetadataJson:string;variantStatus:string};

export class FounderPinoriaWardSetService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}

  async catalog(){
    const [sets,members]=await Promise.all([this.setRows(),this.memberRows()]);
    return projectCatalog(sets,members);
  }
  async createSet(context:RequestContext,input:WardSetDraftInput){
    validateKey(input.key);validateName(input.displayName);
    const id=createCanonicalId<"pinoria_ward_set">(),at=this.clock().toISOString();
    const write=this.db.prepare(`INSERT INTO pinoria_ward_sets(id,set_key,display_name,webm_asset_key,status,created_at,updated_at,version) VALUES(?,?,?,NULL,'DRAFT',?,?,1)`).bind(id,input.key,input.displayName,at,at);
    await this.commit(context,"PINORIA_WARD_SET_CREATED","pinoria_ward_set",id,write,{key:input.key});
    return this.getSet(id);
  }

  async updateSet(context:RequestContext,id:CanonicalId<"pinoria_ward_set">,expectedVersion:number,input:WardSetEditInput){
    validateName(input.displayName);validateStatus(input.status);validateWebm(input.webmAssetKey);
    const current=await this.getSet(id);validateTransition(current.status,input.status);
    const at=this.clock().toISOString();
    const write=this.db.prepare(`UPDATE pinoria_ward_sets SET display_name=?,webm_asset_key=?,status=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND status<>'ARCHIVED'`).bind(input.displayName,input.webmAssetKey,input.status,at,id,expectedVersion);
    await this.commitVersioned(context,"PINORIA_WARD_SET_EDITED",id,write,expectedVersion,{status:input.status,webmAssetKey:input.webmAssetKey});
    return this.getSet(id);
  }
  async replaceMembers(context:RequestContext,id:CanonicalId<"pinoria_ward_set">,expectedVersion:number,input:WardSetMembersInput){
    const unique=[...new Set(input.variantIds)];
    if(unique.length!==input.variantIds.length)invalid("Set members must be unique");
    if(unique.length>12)invalid("Set has too many members");
    await this.getSet(id);
    const at=this.clock().toISOString();
    const guard=this.versionGuard(id,expectedVersion,at);
    const statements:D1PreparedStatement[]=[guard,this.db.prepare(`DELETE FROM pinoria_ward_set_members WHERE set_id=?`).bind(id)];
    unique.forEach((variantId,index)=>statements.push(this.db.prepare(`INSERT INTO pinoria_ward_set_members(set_id,variant_id,sort_order,created_at) VALUES(?,?,?,?)`).bind(id,variantId,index,at)));
    statements.push(this.db.prepare(`UPDATE pinoria_ward_sets SET updated_at=?,version=version+1 WHERE id=? AND version=? AND status='DRAFT'`).bind(at,id,expectedVersion));
    statements.push(new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_WARD_SET_MEMBERS_REPLACED","pinoria_ward_set",id,{expectedVersion,nextVersion:expectedVersion+1,variantIds:unique},undefined,at)));
    try{await this.db.batch(statements);}catch(error){mapWriteError(error);}
    return this.getSet(id);
  }
  private async getSet(id:CanonicalId<"pinoria_ward_set">){
    const sets=await this.setRows(id),members=await this.memberRows(id);
    const set=sets[0];if(!set)notFound();return projectCatalog(sets,members).sets[0]!;
  }
  private async setRows(id?:CanonicalId<"pinoria_ward_set">){
    const sql=`SELECT s.id,s.set_key key,s.display_name displayName,s.webm_asset_key webmAssetKey,s.status,s.version,(SELECT COUNT(*) FROM pinoria_ward_set_members m WHERE m.set_id=s.id) memberCount FROM pinoria_ward_sets s${id?" WHERE s.id=?":""} ORDER BY CASE s.status WHEN 'ACTIVE' THEN 0 WHEN 'DRAFT' THEN 1 ELSE 2 END,s.display_name,s.id`;
    const result=id?await this.db.prepare(sql).bind(id).all<SetRow>():await this.db.prepare(sql).all<SetRow>();return result.results;
  }
  private async memberRows(id?:CanonicalId<"pinoria_ward_set">){
    const sql=`SELECT m.set_id setId,m.variant_id variantId,m.sort_order sortOrder,v.display_name variantName,w.id itemId,w.display_name itemName,w.slot,v.render_mode renderMode,v.asset_key assetKey,v.render_metadata_json renderMetadataJson,v.status variantStatus FROM pinoria_ward_set_members m JOIN pinoria_wearable_variants v ON v.id=m.variant_id JOIN pinoria_wearable_items w ON w.id=v.wearable_id${id?" WHERE m.set_id=?":""} ORDER BY m.set_id,m.sort_order,m.variant_id`;
    const result=id?await this.db.prepare(sql).bind(id).all<MemberRow>():await this.db.prepare(sql).all<MemberRow>();return result.results;
  }
  private versionGuard(id:CanonicalId<"pinoria_ward_set">,expectedVersion:number,at:string){return this.db.prepare(`INSERT INTO pinoria_ward_set_lifecycle_events(id,set_id,expected_version,created_at) VALUES(?,?,?,?)`).bind(createCanonicalId<"pinoria_ward_set_lifecycle_event">(),id,expectedVersion,at);}
  private async commit(context:RequestContext,action:string,subjectType:string,subjectId:string,write:D1PreparedStatement,payload:Record<string,unknown>){const at=this.clock().toISOString();const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,action,subjectType,subjectId as never,payload,undefined,at));try{await this.db.batch([write,audit]);}catch(error){mapWriteError(error);}}
  private async commitVersioned(context:RequestContext,action:string,id:CanonicalId<"pinoria_ward_set">,write:D1PreparedStatement,expectedVersion:number,payload:Record<string,unknown>){const at=this.clock().toISOString();const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,action,"pinoria_ward_set",id,{...payload,expectedVersion,nextVersion:expectedVersion+1},undefined,at));try{await this.db.batch([this.versionGuard(id,expectedVersion,at),write,audit]);}catch(error){mapWriteError(error);}}
}

function projectCatalog(sets:SetRow[],members:MemberRow[]){return{sets:sets.map(set=>({...set,members:members.filter(member=>member.setId===set.id).map(member=>({variantId:member.variantId,sortOrder:member.sortOrder,variantName:member.variantName,itemId:member.itemId,itemName:member.itemName,slot:member.slot,renderMode:member.renderMode,assetKey:member.assetKey,renderMetadata:JSON.parse(member.renderMetadataJson) as Record<string,unknown>,variantStatus:member.variantStatus}))}))};}
function validateKey(value:string){if(!value||value!==value.trim()||value!==value.toLowerCase()||value.length>100)invalid("Ward set key is invalid");}
function validateName(value:string){if(!value?.trim()||value.trim().length>140)invalid("Ward set name is invalid");}
function validateStatus(value:WardSetStatus){if(!["DRAFT","ACTIVE","ARCHIVED"].includes(value))invalid("Ward set status is invalid");}
function validateTransition(current:WardSetStatus,next:WardSetStatus){if(current==="ARCHIVED")stale();if(current==="ACTIVE"&&next==="DRAFT")invalid("ACTIVE Ward set cannot return to DRAFT");}
function validateWebm(value:string|null){if(value!==null&&(!value.trim()||value.length>500))invalid("Ward set WEBM asset key is invalid");}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function notFound():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeCatalogUnavailable,message:"Ward set was not found",category:"not_found",httpStatus:404});}
function stale():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeStaleVersion,message:"Ward set version is stale or archived",category:"conflict",httpStatus:409});}
function mapWriteError(error:unknown):never{const text=String(error);if(text.includes("PINORIA_WARD_SET_STALE_OR_ARCHIVED")||text.includes("PINORIA_WARD_SET_NOT_DRAFT")||text.includes("PINORIA_WARD_SET_LIFECYCLE_INVALID"))stale();if(text.includes("PINORIA_WARD_SET_MEMBER_UNAVAILABLE"))invalid("Set member variant is unavailable");if(text.includes("PINORIA_WARD_SET_PUBLISH_INVALID"))invalid("ACTIVE Ward set requires ACTIVE members and a WEBM asset");if(text.includes("UNIQUE constraint failed"))invalid("Ward set key or member already exists");throw error;}
