import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {parseCanonicalId} from "../../../platform/ids/canonical-id";
import type {PolicyDefinition,PolicyTarget} from "../domain/policy";
import {PolicyResolver} from "./policy-resolver";

interface StreamRow{id:string;domain:string;policy_key:string;target_type:"GLOBAL"|"CENTER";target_id:string|null;revision:number;created_at:string}
interface VersionRow{id:string;stream_id:string;version:number;stored_state:"DRAFT"|"PUBLISHED";effective_from:string|null;effective_until:string|null;payload_json:string;created_at:string;change_reason:string}

export class PolicyQueryService{
  private readonly resolver:PolicyResolver;
  constructor(private readonly db:D1Database){this.resolver=new PolicyResolver(db);}
  resolve<T>(definition:PolicyDefinition<T>,target:PolicyTarget,effectiveAt:string){return this.resolver.resolve(definition,target,effectiveAt);}
  async inspect<T>(definition:PolicyDefinition<T>,target:PolicyTarget){const stream=await this.db.prepare(`SELECT id,domain,policy_key,target_type,target_id,revision,created_at FROM policy_streams WHERE domain=? AND policy_key=? AND target_type=? AND target_id IS ?`).bind(definition.domain,definition.key,target.type,target.id).first<StreamRow>();if(!stream)return null;const versions=(await this.db.prepare(`SELECT id,stream_id,version,stored_state,effective_from,effective_until,payload_json,created_at,change_reason FROM policy_versions WHERE stream_id=? ORDER BY version`).bind(stream.id).all<VersionRow>()).results;return{stream:{id:parseCanonicalId<"policy_stream">(stream.id),domain:stream.domain,policyKey:stream.policy_key,targetType:stream.target_type,targetId:stream.target_id,revision:stream.revision,createdAt:stream.created_at},versions:versions.map(row=>{let value:unknown;try{value=definition.validate(JSON.parse(row.payload_json));}catch(cause){throw new DomainError({code:ErrorCode.PolicyResolutionUnavailable,message:"Stored Policy payload is invalid",category:"infrastructure",httpStatus:503,cause});}return{id:parseCanonicalId<"policy_version">(row.id),version:row.version,storedState:row.stored_state,effectiveFrom:row.effective_from,effectiveUntil:row.effective_until,value,createdAt:row.created_at,changeReason:row.change_reason};})};}
}
