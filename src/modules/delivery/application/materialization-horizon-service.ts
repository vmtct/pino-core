import type { RequestContext } from "../../../app/request-context";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { PolicyResolver } from "../../policy-center/application/policy-resolver";
import { canonicalLocalDate } from "../domain/calendar-exclusion";
import { DELIVERY_MATERIALIZATION_POLICY, type DeliveryMaterializationPolicy } from "../domain/materialization-policy";
import { isoWeekday } from "../domain/occurrence";
import type { RunningClassId } from "../domain/topology";
import { SessionService, type MaterializationResult } from "./session-service";

interface ClassRow{id:string;weekday_iso:number}
export interface MaterializationHorizonInput{centerId:CanonicalId<"center">;startsOnLocalDate:string;effectiveAt:string;createdByUserId:CanonicalId<"access_user">}
export interface MaterializationHorizonResult{policy:DeliveryMaterializationPolicy;attempted:number;materialized:number;existing:number;excluded:number;noOccurrence:number}

export class MaterializationHorizonService{
  constructor(private readonly db:D1Database,private readonly policies:PolicyResolver,private readonly sessions=new SessionService(db)){}
  async run(context:RequestContext,input:MaterializationHorizonInput):Promise<MaterializationHorizonResult>{const starts=canonicalLocalDate(input.startsOnLocalDate),policy=await this.resolvePolicy(input.centerId,input.effectiveAt),rows=await this.db.prepare(`SELECT rc.id,rc.weekday_iso FROM running_classes rc JOIN learning_spaces ls ON ls.id=rc.learning_space_id WHERE rc.center_id=? AND rc.status='ACTIVE' AND ls.status='ACTIVE' ORDER BY rc.id`).bind(input.centerId).all<ClassRow>(),summary={policy,attempted:0,materialized:0,existing:0,excluded:0,noOccurrence:0};for(const row of rows.results){for(let offset=0;offset<policy.horizonDays;offset++){const localDate=addDays(starts,offset);if(isoWeekday(localDate)!==row.weekday_iso)continue;const runningClassId=row.id as RunningClassId,key=await hash(`delivery.materialization.v1:${runningClassId}:${localDate}`),fingerprint=await hash(JSON.stringify({runningClassId,localDate})),result=await this.sessions.materializeRecurring(context,{runningClassId,localDate,asOfEffectiveInstant:input.effectiveAt,createdByUserId:input.createdByUserId,idempotencyKeyHash:key,requestFingerprint:fingerprint});summary.attempted++;count(summary,result);}}return summary;}
  private async resolvePolicy(centerId:CanonicalId<"center">,effectiveAt:string):Promise<DeliveryMaterializationPolicy>{try{return(await this.policies.resolve(DELIVERY_MATERIALIZATION_POLICY,{type:"CENTER",id:centerId},effectiveAt)).value;}catch(error){if(!(error instanceof DomainError)||error.code!==ErrorCode.PolicyResolutionUnavailable)throw error;return(await this.policies.resolve(DELIVERY_MATERIALIZATION_POLICY,{type:"GLOBAL",id:null},effectiveAt)).value;}}
}
function addDays(localDate:string,days:number):string{const date=new Date(`${localDate}T00:00:00.000Z`);date.setUTCDate(date.getUTCDate()+days);return date.toISOString().slice(0,10);}
async function hash(value:string):Promise<string>{const bytes=new TextEncoder().encode(value),digest=await crypto.subtle.digest("SHA-256",bytes);return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");}
function count(summary:MaterializationHorizonResult,result:MaterializationResult):void{if(result.outcome==="MATERIALIZED")summary.materialized++;else if(result.outcome==="EXISTING")summary.existing++;else if(result.outcome==="EXCLUDED")summary.excluded++;else summary.noOccurrence++;}