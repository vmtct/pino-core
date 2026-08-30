import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { hashWishRules, normalizeWishRules, parseWishRules, serializeWishRules } from "../domain/wish-rules-snapshot";
import { simulateWishRules } from "../domain/wish-rules-simulator";
import type { WishRules } from "../domain/wish-types";

export interface WishRuleDraftInput { key:string;displayName:string;definition:unknown }
export interface WishRuleEditInput { displayName:string;definition:unknown }
interface RuleRow {
  id:string;rules_key:string;display_name:string;status:"DRAFT"|"PUBLISHED"|"RETIRED";
  definition_json:string;definition_hash:string|null;created_at:string;updated_at:string;
  published_at:string|null;retired_at:string|null;version:number;
}

export class FounderWishRuleService {
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}

  async list(){
    const rows=(await this.db.prepare(`SELECT id,rules_key,display_name,status,definition_json,definition_hash,created_at,updated_at,published_at,retired_at,version FROM pinoria_wish_rule_versions ORDER BY created_at DESC,id DESC`).all<RuleRow>()).results;
    return rows.map(project);
  }
  async get(id:CanonicalId<"pinoria_wish_rule">){const row=await this.row(id);if(!row)notFound();return project(row);}

  async createDraft(context:RequestContext,input:WishRuleDraftInput){
    validateKey(input.key);validateName(input.displayName);
    const rules=normalizeOrInvalid(input.key,input.definition),id=createCanonicalId<"pinoria_wish_rule">(),at=this.clock().toISOString();
    const statement=this.db.prepare(`INSERT INTO pinoria_wish_rule_versions(id,rules_key,display_name,status,definition_json,definition_hash,created_at,updated_at,published_at,retired_at,version) VALUES(?,?,?,'DRAFT',?,NULL,?,?,NULL,NULL,1)`).bind(id,input.key,input.displayName,serializeWishRules(rules),at,at);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_WISH_RULE_DRAFT_CREATED","pinoria_wish_rule",id,{rulesKey:input.key},undefined,at));
    try{await this.db.batch([statement,audit]);}catch(error){if(String(error).includes("UNIQUE constraint failed: pinoria_wish_rule_versions.rules_key"))invalid("Wish rule key already exists");throw error;}
    return this.get(id);
  }

  async updateDraft(context:RequestContext,id:CanonicalId<"pinoria_wish_rule">,expectedVersion:number,input:WishRuleEditInput){
    const row=await this.require(id,expectedVersion,"DRAFT");validateName(input.displayName);
    const rules=normalizeOrInvalid(row.rules_key,input.definition),at=this.clock().toISOString();
    const lifecycle=this.lifecycle(id,"EDIT",expectedVersion,null,at);
    const update=this.db.prepare(`UPDATE pinoria_wish_rule_versions SET display_name=?,definition_json=?,updated_at=?,version=version+1 WHERE id=? AND status='DRAFT' AND version=?`).bind(input.displayName,serializeWishRules(rules),at,id,expectedVersion);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_WISH_RULE_DRAFT_EDITED","pinoria_wish_rule",id,{expectedVersion,nextVersion:expectedVersion+1},undefined,at));
    try{await this.db.batch([lifecycle,update,audit]);}catch(error){mapMutationError(error);}
    return this.get(id);
  }

  async simulate(id:CanonicalId<"pinoria_wish_rule">,pullCount=50_000,seed=20260830){
    const row=await this.row(id);if(!row)notFound();
    const rules=parseOrConflict(row.definition_json,row.rules_key);
    try{return {rule:project(row),simulation:simulateWishRules(rules,pullCount,seed)};}catch(error){invalid(error instanceof Error?error.message:"Wish simulation input is invalid");}
  }

  async publish(context:RequestContext,id:CanonicalId<"pinoria_wish_rule">,expectedVersion:number){
    const row=await this.require(id,expectedVersion,"DRAFT"),rules=parseOrConflict(row.definition_json,row.rules_key);
    const hash=await hashWishRules(rules),at=this.clock().toISOString();
    const lifecycle=this.lifecycle(id,"PUBLISH",expectedVersion,hash,at);
    const update=this.db.prepare(`UPDATE pinoria_wish_rule_versions SET status='PUBLISHED',definition_hash=?,published_at=?,updated_at=?,version=version+1 WHERE id=? AND status='DRAFT' AND version=?`).bind(hash,at,at,id,expectedVersion);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_WISH_RULE_PUBLISHED","pinoria_wish_rule",id,{rulesKey:row.rules_key,definitionHash:hash},undefined,at));
    try{await this.db.batch([lifecycle,update,audit]);}catch(error){mapMutationError(error);}
    return this.get(id);
  }

  async retire(context:RequestContext,id:CanonicalId<"pinoria_wish_rule">,expectedVersion:number){
    const row=await this.require(id,expectedVersion,"PUBLISHED");
    const referenced=await this.db.prepare(`SELECT id FROM pinoria_wish_banners WHERE rules_version=? AND status IN ('DRAFT','SCHEDULED','ACTIVE') LIMIT 1`).bind(row.rules_key).first<{id:string}>();
    if(referenced)inUse();
    const phaseReference=await this.db.prepare(`SELECT id FROM pinoria_wish_release_phases WHERE rules_version=? AND status='PUBLISHED' LIMIT 1`).bind(row.rules_key).first<{id:string}>();
    if(phaseReference)inUse();
    const at=this.clock().toISOString(),hash=requiredHash(row);
    const lifecycle=this.lifecycle(id,"RETIRE",expectedVersion,hash,at);
    const update=this.db.prepare(`UPDATE pinoria_wish_rule_versions SET status='RETIRED',retired_at=?,updated_at=?,version=version+1 WHERE id=? AND status='PUBLISHED' AND version=?`).bind(at,at,id,expectedVersion);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_WISH_RULE_RETIRED","pinoria_wish_rule",id,{rulesKey:row.rules_key,definitionHash:hash},undefined,at));
    try{await this.db.batch([lifecycle,update,audit]);}catch(error){mapMutationError(error);}
    return this.get(id);
  }

  private lifecycle(id:CanonicalId<"pinoria_wish_rule">,action:"EDIT"|"PUBLISH"|"RETIRE",expectedVersion:number,hash:string|null,at:string){
    return this.db.prepare(`INSERT INTO pinoria_wish_rule_lifecycle_events(id,rule_id,action,expected_version,definition_hash,created_at) VALUES(?,?,?,?,?,?)`).bind(createCanonicalId<"pinoria_wish_rule_lifecycle_event">(),id,action,expectedVersion,hash,at);
  }
  private async require(id:CanonicalId<"pinoria_wish_rule">,expectedVersion:number,status:RuleRow["status"]){
    const row=await this.row(id);if(!row)notFound();if(row.version!==expectedVersion)stale();if(row.status!==status)invalidState(`Wish rule must be ${status}`);return row;
  }
  private row(id:CanonicalId<"pinoria_wish_rule">){return this.db.prepare(`SELECT id,rules_key,display_name,status,definition_json,definition_hash,created_at,updated_at,published_at,retired_at,version FROM pinoria_wish_rule_versions WHERE id=?`).bind(id).first<RuleRow>();}
}

function project(row:RuleRow){
  return {id:row.id,key:row.rules_key,displayName:row.display_name,status:row.status,definition:parseOrConflict(row.definition_json,row.rules_key),definitionHash:row.definition_hash,createdAt:row.created_at,updatedAt:row.updated_at,publishedAt:row.published_at,retiredAt:row.retired_at,version:row.version};
}
function normalizeOrInvalid(key:string,value:unknown):WishRules{try{return normalizeWishRules(key,value);}catch(error){invalid(error instanceof Error?error.message:"Wish rule definition is invalid");}}
function parseOrConflict(value:string,key:string):WishRules{try{return parseWishRules(value,key);}catch(error){throw new DomainError({code:ErrorCode.PinoriaWishStateConflict,message:error instanceof Error?error.message:"Wish rule snapshot is invalid",category:"conflict",httpStatus:409});}}
function validateKey(value:string){if(!/^[a-z0-9][a-z0-9-]{2,79}$/.test(value))invalid("Wish rule key must be lowercase kebab-case");}
function validateName(value:string){if(!value.trim()||value.trim().length>140)invalid("Wish rule display name is invalid");}
function requiredHash(row:RuleRow):string{if(!row.definition_hash)invalidState("Published Wish rule hash is missing");return row.definition_hash;}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function notFound():never{throw new DomainError({code:ErrorCode.NotFound,message:"Wish rule was not found",category:"not_found",httpStatus:404});}
function stale():never{throw new DomainError({code:ErrorCode.PinoriaWishRuleStaleVersion,message:"Wish rule version is stale",category:"conflict",httpStatus:409});}
function invalidState(message:string):never{throw new DomainError({code:ErrorCode.PinoriaWishRuleInvalidState,message,category:"conflict",httpStatus:409});}
function inUse():never{throw new DomainError({code:ErrorCode.PinoriaWishRuleInUse,message:"Wish rule is still referenced by a non-retired banner",category:"conflict",httpStatus:409});}
function mapMutationError(error:unknown):never{const text=String(error);if(text.includes("PINORIA_WISH_RULE_IMMUTABLE"))invalidState("Published Wish rule definitions are immutable");throw error;}
