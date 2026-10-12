import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import { aiDataCapabilityVersions, listAiDataCapabilities, type AiDataCapabilityDescriptor } from "./ai-data-capability-registry";

export interface AiDataSnapshotScope {
  centerIds: string[];
  termIds: string[];
  termWeekIds: string[];
}

export interface AiDataSnapshotRequest {
  purpose: string;
  scope: Partial<AiDataSnapshotScope>;
}

export interface AiDataSnapshot {
  capturedAt: string;
  stateHash: string;
  purpose: string;
  scope: AiDataSnapshotScope;
  capabilityVersions: Record<string,string>;
  capabilities: AiDataCapabilityDescriptor[];
  data: {
    centers: Array<{id:string;key:string;displayName:string;timeZone:string;status:string;updatedAt:string}>;
    terms: Array<{id:string;centerId:string;code:string;displayName:string;startDate:string;endDate:string;updatedAt:string}>;
    termWeeks: Array<{id:string;termId:string;code:string;ordinal:number;startDate:string;endDate:string;rhythmKey:string;updatedAt:string}>;
  };
}

interface CenterRow{id:string;key:string;displayName:string;timeZone:string;status:string;updatedAt:string}
interface TermRow{id:string;centerId:string;code:string;displayName:string;startDate:string;endDate:string;updatedAt:string}
interface TermWeekRow{id:string;termId:string;code:string;ordinal:number;startDate:string;endDate:string;rhythmKey:string;updatedAt:string}

export class AiDataSnapshotService {
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}

  async capture(input:AiDataSnapshotRequest):Promise<AiDataSnapshot>{
    const purpose=text(input?.purpose,"purpose",500);
    const scope=scopeInput(input?.scope);
    const data=await this.read(scope);
    const capabilityVersions=aiDataCapabilityVersions();
    const capabilities=listAiDataCapabilities();
    const stateHash=await sha256(stableJson({scope,capabilityVersions,data}));
    return{capturedAt:this.clock().toISOString(),stateHash,purpose,scope,capabilityVersions,capabilities,data};
  }

  async currentStateHash(scope:AiDataSnapshotScope):Promise<string>{
    const canonical=scopeInput(scope),data=await this.read(canonical),capabilityVersions=aiDataCapabilityVersions();
    return sha256(stableJson({scope:canonical,capabilityVersions,data}));
  }

  async assertCurrent(snapshot:{stateHash:string;scope:AiDataSnapshotScope;capabilityVersions:Record<string,string>}):Promise<void>{
    if(!/^[0-9a-f]{64}$/.test(snapshot.stateHash))invalid("AI Data snapshot hash is invalid");
    const expectedVersions=aiDataCapabilityVersions();
    if(stableJson(snapshot.capabilityVersions)!==stableJson(expectedVersions))conflict("AI Data capability contract changed; take a fresh snapshot and re-plan");
    const current=await this.currentStateHash(snapshot.scope);
    if(current!==snapshot.stateHash)conflict("AI Data snapshot is stale; take a fresh snapshot and re-plan");
  }

  private async read(scope:AiDataSnapshotScope):Promise<AiDataSnapshot["data"]>{
    const centers=new Map<string,CenterRow>(),terms=new Map<string,TermRow>(),weeks=new Map<string,TermWeekRow>();
    for(const id of scope.centerIds){
      const row=await this.db.prepare(`SELECT id,center_key key,display_name displayName,time_zone timeZone,status,updated_at updatedAt FROM centers WHERE id=?`).bind(id).first<CenterRow>();
      if(!row)notFound(`Center not found in AI Data snapshot scope: ${id}`);centers.set(row.id,row);
      const rows=await this.db.prepare(`SELECT id,center_id centerId,code,display_name displayName,start_date startDate,end_date endDate,updated_at updatedAt FROM terms WHERE center_id=? ORDER BY start_date,code,id LIMIT 201`).bind(id).all<TermRow>();
      if(rows.results.length>200)invalid("AI Data snapshot exceeds 200 Terms; narrow the scope");
      for(const term of rows.results)terms.set(term.id,term);
    }
    for(const id of scope.termIds){
      const row=await this.db.prepare(`SELECT id,center_id centerId,code,display_name displayName,start_date startDate,end_date endDate,updated_at updatedAt FROM terms WHERE id=?`).bind(id).first<TermRow>();
      if(!row)notFound(`Term not found in AI Data snapshot scope: ${id}`);terms.set(row.id,row);
      if(!centers.has(row.centerId)){
        const center=await this.db.prepare(`SELECT id,center_key key,display_name displayName,time_zone timeZone,status,updated_at updatedAt FROM centers WHERE id=?`).bind(row.centerId).first<CenterRow>();
        if(center)centers.set(center.id,center);
      }
    }
    const termIds=[...terms.keys()];
    for(const termId of termIds){
      const rows=await this.db.prepare(`SELECT id,term_id termId,code,ordinal,start_date startDate,end_date endDate,rhythm_key rhythmKey,updated_at updatedAt FROM term_weeks WHERE term_id=? ORDER BY ordinal,code,id LIMIT 101`).bind(termId).all<TermWeekRow>();
      if(rows.results.length>100)invalid(`AI Data snapshot exceeds 100 TermWeeks for Term ${termId}; narrow the scope`);
      for(const week of rows.results)weeks.set(week.id,week);
    }
    for(const id of scope.termWeekIds){
      const row=await this.db.prepare(`SELECT id,term_id termId,code,ordinal,start_date startDate,end_date endDate,rhythm_key rhythmKey,updated_at updatedAt FROM term_weeks WHERE id=?`).bind(id).first<TermWeekRow>();
      if(!row)notFound(`TermWeek not found in AI Data snapshot scope: ${id}`);weeks.set(row.id,row);
      if(!terms.has(row.termId)){
        const term=await this.db.prepare(`SELECT id,center_id centerId,code,display_name displayName,start_date startDate,end_date endDate,updated_at updatedAt FROM terms WHERE id=?`).bind(row.termId).first<TermRow>();
        if(!term)notFound(`Term for TermWeek ${id} was not found`);terms.set(term.id,term);
        if(!centers.has(term.centerId)){
          const center=await this.db.prepare(`SELECT id,center_key key,display_name displayName,time_zone timeZone,status,updated_at updatedAt FROM centers WHERE id=?`).bind(term.centerId).first<CenterRow>();
          if(center)centers.set(center.id,center);
        }
      }
    }
    if(terms.size>200||weeks.size>500)invalid("AI Data snapshot is too broad; narrow the scope");
    return{
      centers:[...centers.values()].sort((a,b)=>a.id.localeCompare(b.id)),
      terms:[...terms.values()].sort((a,b)=>a.id.localeCompare(b.id)),
      termWeeks:[...weeks.values()].sort((a,b)=>a.id.localeCompare(b.id)),
    };
  }
}

function scopeInput(value:Partial<AiDataSnapshotScope>|undefined):AiDataSnapshotScope{
  if(!value||typeof value!=="object")invalid("AI Data snapshot scope is required");
  const centerIds=ids(value.centerIds,"center",10),termIds=ids(value.termIds,"term",50),termWeekIds=ids(value.termWeekIds,"term-week",100);
  if(centerIds.length+termIds.length+termWeekIds.length===0)invalid("AI Data snapshot scope must select at least one Center, Term or TermWeek");
  return{centerIds,termIds,termWeekIds};
}
function ids(value:unknown,kind:"center"|"term"|"term-week",max:number):string[]{
  if(value===undefined)return[];if(!Array.isArray(value)||value.length>max)invalid(`AI Data snapshot ${kind} selector must contain at most ${max} ids`);
  const parsed=value.map(item=>{if(typeof item!=="string")invalid(`AI Data snapshot ${kind} id must be a string`);return parseCanonicalId(item);});
  return[...new Set(parsed)].sort();
}
function text(value:unknown,name:string,max:number):string{if(typeof value!=="string")invalid(`${name} must be a string`);const normalized=value.trim();if(!normalized||normalized.length>max)invalid(`${name} must contain 1-${max} characters`);return normalized;}
async function sha256(value:string):Promise<string>{const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return[...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,"0")).join("");}
function stableJson(value:unknown):string{return JSON.stringify(stableValue(value));}
function stableValue(value:unknown):unknown{if(Array.isArray(value))return value.map(stableValue);if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value as Record<string,unknown>).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,stableValue(item)]));return value;}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
function notFound(message:string):never{throw new DomainError({code:ErrorCode.NotFound,message,category:"not_found",httpStatus:404});}
