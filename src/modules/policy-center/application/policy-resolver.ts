import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import type { PolicyDefinition, PolicyTarget, ResolvedPolicy } from "../domain/policy";
import type { CenterId } from "../../center/domain/center";

interface EffectiveRow { stream_id: string; id: string; version: number; effective_from: string; effective_until: string | null; payload_json: string }

export class PolicyResolver {
  constructor(private readonly db: D1Database) {}

  async resolve<T>(definition: PolicyDefinition<T>, target: PolicyTarget, effectiveAt: string): Promise<ResolvedPolicy<T>> {
    const at = canonicalInstant(effectiveAt);
    const rows = await this.db.prepare(`
      SELECT v.stream_id,v.id,v.version,v.effective_from,v.effective_until,v.payload_json
      FROM policy_streams s JOIN policy_versions v ON v.stream_id=s.id
      WHERE s.domain=? AND s.policy_key=? AND s.target_type=? AND s.target_id IS ?
        AND v.stored_state='PUBLISHED' AND v.effective_from<=?
        AND (v.effective_until IS NULL OR v.effective_until>?)
      ORDER BY v.effective_from DESC,v.id
      LIMIT 2
    `).bind(definition.domain, definition.key, target.type, target.id, at, at).all<EffectiveRow>();
    if (rows.results.length === 0) unavailable("No effective policy version exists");
    if (rows.results.length !== 1) unavailable("Effective policy version is ambiguous");
    const row = rows.results[0]!;
    let raw: unknown;
    try { raw = JSON.parse(row.payload_json); } catch (cause) { unavailable("Policy payload is invalid", cause); }
    let value: T;
    try { value = definition.validate(raw); } catch (cause) { unavailable("Policy payload failed its owning domain schema", cause); }
    return { streamId: parseCanonicalId<"policy_stream">(row.stream_id), versionId: parseCanonicalId<"policy_version">(row.id), version: row.version, effectiveFrom: row.effective_from, effectiveUntil: row.effective_until, value };
  }

  async resolveWithGlobalFallback<T>(definition:PolicyDefinition<T>,centerId:CenterId|null,effectiveAt:string):Promise<ResolvedPolicy<T>>{
    if(centerId){const center=await this.find(definition,{type:"CENTER",id:centerId},effectiveAt);if(center)return center;}
    const global=await this.find(definition,{type:"GLOBAL",id:null},effectiveAt);if(!global)unavailable("No effective Center or GLOBAL policy version exists");return global;
  }

  async resolveVersion<T>(definition:PolicyDefinition<T>,versionId:string):Promise<ResolvedPolicy<T>>{const row=await this.db.prepare(`SELECT v.stream_id,v.id,v.version,v.effective_from,v.effective_until,v.payload_json FROM policy_streams s JOIN policy_versions v ON v.stream_id=s.id WHERE v.id=? AND s.domain=? AND s.policy_key=? AND v.stored_state='PUBLISHED'`).bind(versionId,definition.domain,definition.key).first<EffectiveRow>();if(!row)unavailable("Historical policy version is unavailable");return map(definition,row);}

  private async find<T>(definition:PolicyDefinition<T>,target:PolicyTarget,effectiveAt:string):Promise<ResolvedPolicy<T>|null>{const at=canonicalInstant(effectiveAt),rows=await this.db.prepare(`SELECT v.stream_id,v.id,v.version,v.effective_from,v.effective_until,v.payload_json FROM policy_streams s JOIN policy_versions v ON v.stream_id=s.id WHERE s.domain=? AND s.policy_key=? AND s.target_type=? AND s.target_id IS ? AND v.stored_state='PUBLISHED' AND v.effective_from<=? AND (v.effective_until IS NULL OR v.effective_until>?) ORDER BY v.effective_from DESC,v.id LIMIT 2`).bind(definition.domain,definition.key,target.type,target.id,at,at).all<EffectiveRow>();if(rows.results.length===0)return null;if(rows.results.length!==1)unavailable("Effective policy version is ambiguous");return map(definition,rows.results[0]!);}
}

function map<T>(definition:PolicyDefinition<T>,row:EffectiveRow):ResolvedPolicy<T>{let raw:unknown;try{raw=JSON.parse(row.payload_json);}catch(cause){unavailable("Policy payload is invalid",cause);}let value:T;try{value=definition.validate(raw);}catch(cause){unavailable("Policy payload failed its owning domain schema",cause);}return{streamId:parseCanonicalId<"policy_stream">(row.stream_id),versionId:parseCanonicalId<"policy_version">(row.id),version:row.version,effectiveFrom:row.effective_from,effectiveUntil:row.effective_until,value};}

function canonicalInstant(value: string): string { const parsed = Date.parse(value); if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) invalid(); return value; }
function invalid(): never { throw new DomainError({ code: ErrorCode.PolicyInvalidInput, message: "effectiveAt must be a canonical UTC instant", category: "validation", httpStatus: 400 }); }
function unavailable(message: string, cause?: unknown): never { throw new DomainError({ code: ErrorCode.PolicyResolutionUnavailable, message, category: "infrastructure", httpStatus: 503, retryable: false, ...(cause === undefined ? {} : { cause }) }); }
