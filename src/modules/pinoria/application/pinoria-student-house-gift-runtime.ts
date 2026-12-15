/** PAP-2768/PAP-650 M2 internal runtime composition.
 * Only trusted server-side ports supply proof.
 * TV is read-only; a Station acceptance never waits for ownership settlement. */
import type { RequestContext } from "../../../app/request-context";
import { createRequestContext } from "../../../app/request-context";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { PinoriaDressingAvatarReadService, type VerifiedDressingGift } from "./pinoria-dressing-avatar-read-service";
import { PinoriaTvProjectionPolicyService } from "./pinoria-tv-projection-policy-service";
import { PinoriaTvLogicalVisibilityService } from "./pinoria-tv-logical-visibility-service";
import { readHouseAmbientInstance } from "./pinoria-tv-published-policy-read";
import { StudentHouseGiftStore, giftOfferToken, type GiftScope, type GiftAction, type GiftJobReceipt, type VerifiedGiftOffers } from "./pinoria-student-house-gift-store";

type ScopeInput=Omit<GiftScope,"selfId">;
type Actor={context:RequestContext;actorId:CanonicalId<"access_user">;staffId:CanonicalId<"staff_member">;authorize:(scope:ScopeInput)=>Promise<void>};
type PolicyWitness={guard:D1PreparedStatement};
export type GiftRuntimePorts={
 policy(scope:ScopeInput):Promise<PolicyWitness>;
 verify(scope:GiftScope,authorize:()=>Promise<void>,includeImages:boolean):Promise<VerifiedDressingGift|null>;
};
type TerminalFailure="CLOSED"|"STALE"|"AUTHORITY_LOST"|"MEDIA_UNAVAILABLE"|"NOT_READY";
type WorkerOutcome={visitId:GiftScope["visitId"];result:"COMMITTED"|"TERMINAL"|"FAILED"|"RETRY";failureCode?:TerminalFailure};
const denied=():never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Gift Station authority denied",category:"forbidden",httpStatus:403});};
const conflict=(message:string):never=>{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});};
function environment(context:RequestContext){if(context.environment!=="staging"&&context.environment!=="development")denied();}
function actorCheck(actor:Actor){
 environment(actor.context);
 if(actor.context.actor?.actorType!=="user"||actor.context.actor.actorId!==actor.actorId||actor.context.actor.support)denied();
}
function closedOrDenied(e:unknown){return e instanceof DomainError&&(e.httpStatus===403||e.httpStatus===404);}
function knownConflict(e:unknown){return e instanceof DomainError&&e.httpStatus===409;}
function sameProof(a:VerifiedGiftOffers,candidates:string,rendered:string){return JSON.stringify(a.candidates)===candidates&&JSON.stringify(a.rendered)===rendered;}
export class StudentHouseGiftRuntime {
 private readonly store:StudentHouseGiftStore;
 constructor(db:D1Database,private readonly ports:GiftRuntimePorts,clock:()=>Date=()=>new Date()){this.store=new StudentHouseGiftStore(db,clock);}
 private async station(input:ScopeInput,actor:Actor){
  actorCheck(actor);await actor.authorize(input);
  return this.store.stationScope(input,actor.actorId,actor.staffId);
 }
 async read(input:ScopeInput,actor:Actor){
  const scope=await this.station(input,actor);await this.ports.policy(scope);
  const existing=await this.store.stationStatus(scope,actor.actorId,actor.staffId);
  if(existing)return {scope,phase:"RESOLVED" as const,receipt:existing};
  const authorize=async()=>{const current=await this.station(input,actor);if(current.selfId!==scope.selfId)denied();await this.ports.policy(scope);};
  const verified=await this.ports.verify(scope,authorize,true);
  if(!verified)return conflict("Gift catalog changed; refresh Station");
  const token=await giftOfferToken(scope,verified.offers);
  const late=await this.store.stationStatus(scope,actor.actorId,actor.staffId);
  if(late)return {scope,phase:"RESOLVED" as const,receipt:late};
  return {scope,phase:"CHOICE" as const,offerToken:token,items:verified.items};
 }
 async accept(input:ScopeInput&GiftAction&{offerToken:string;idempotencyKey:string},actor:Actor):Promise<GiftJobReceipt>{
  const scope=await this.station(input,actor);await this.ports.policy(scope);
  if(!/^[0-9a-f]{64}$/.test(input.offerToken))return conflict("Gift offer token required");
  const action:GiftAction=input.action==="SELECT"?{action:"SELECT",itemId:input.itemId}:{action:"SKIP"};
  const command={...scope,...action,context:actor.context,actorId:actor.actorId,staffId:actor.staffId,idempotencyKey:input.idempotencyKey,offerToken:input.offerToken};
  const replay=await this.store.stationReplay(command);if(replay)return replay;
  const authorize=async()=>{const current=await this.station(input,actor);if(current.selfId!==scope.selfId)denied();await this.ports.policy(scope);};
  const verified=await this.ports.verify(scope,authorize,false);
  const actual=verified?await giftOfferToken(scope,verified.offers):null;
  if(!verified||actual!==input.offerToken){
   const raced=await this.store.stationReplay(command);if(raced)return raced;
   return conflict("Displayed Gift offer changed; refresh Station");
  }
  await authorize();
  const witness=await this.ports.policy(scope);
  return this.store.accept({...command,offers:verified.offers},witness.guard);
 }
 /** Bounded durable scan: call from trusted scheduled maintenance or internal
  * post-accept processing, never from a client-supplied queue/actor. */
 async runPending(context:RequestContext,limit=4,acceptedVisit?:GiftScope["visitId"]):Promise<readonly WorkerOutcome[]>{
  environment(context);if(context.actor!==undefined)denied();
  const jobs=await this.store.pending(limit,acceptedVisit),results:WorkerOutcome[]=[];
  for(const j of jobs){
   const visitId=j.visit_id;
   const failed=async(code:TerminalFailure):Promise<WorkerOutcome>=>{
    const terminal=await this.store.fail(context,visitId,code);
    return terminal.state==="FAILED"?{visitId,result:"FAILED",failureCode:terminal.failureCode??code}:{visitId,result:"TERMINAL"};
   };
   try{
    const pre=await this.store.checkPending(visitId);
    if(pre==="TERMINAL"){results.push({visitId,result:"TERMINAL"});continue;}
    if(pre!=="READY"){results.push(await failed(pre));continue;}
    const scope:GiftScope={visitId,centerId:j.center_id,selfId:j.self_id,visitVersion:j.visit_version,policyRef:j.policy_ref};
    const authorize=async()=>{if(await this.store.checkPending(visitId)!=="READY")denied();await this.ports.policy(scope);};
    const verified=await this.ports.verify(scope,authorize,false);
    if(!verified){results.push({visitId,result:"RETRY"});continue;}
    if(!sameProof(verified.offers,j.candidate_manifest,j.offer_manifest)){
     const selected=verified.offers.rendered.some(x=>x.itemId===j.item_id&&x.revision===j.item_revision);
     results.push(await failed(selected?"STALE":"MEDIA_UNAVAILABLE"));continue;
    }
    await authorize();
    const witness=await this.ports.policy(scope);
    const result=await this.store.settle(context,visitId,verified.offers,witness.guard);
    results.push({visitId,result:result.state==="COMMITTED"?"COMMITTED":"TERMINAL"});
   }catch(error){
    // Deterministic loss is terminal; transient provider/CAS faults retain
    // durable PENDING and never mark a partial grant as success.
    try{
     const after=await this.store.checkPending(visitId);
     if(after==="TERMINAL"){results.push({visitId,result:"TERMINAL"});continue;}
     if(after!=="READY"){results.push(await failed(after));continue;}
     if(closedOrDenied(error)){results.push(await failed("AUTHORITY_LOST"));continue;}
     if(knownConflict(error)){results.push({visitId,result:"RETRY"});continue;}
    }catch{ /* no unsafe fallback mutation */ }
    results.push({visitId,result:"RETRY"});
   }
  }
  return results;
 }
}
export function createStudentHouseGiftRuntime(env:Pick<Env,"APP_ENV"|"DB"|"MEDIA">){
 environment(createRequestContext(env.APP_ENV));
 const policies=new PinoriaTvProjectionPolicyService(env.DB);
 const visibility=new PinoriaTvLogicalVisibilityService(env.DB);
 const supplier=new PinoriaDressingAvatarReadService(env.DB,env.MEDIA);
 const policy=async(scope:ScopeInput):Promise<PolicyWitness>=>{
  const origin={kind:"DEFAULT"} as const;
  const initial=await visibility.get("tvp1-default"),head=await policies.head(origin);
  const p=await readHouseAmbientInstance(policies,visibility,scope.policyRef,scope.centerId);
  const final=await visibility.get("tvp1-default"),latest=await policies.head(origin);
  const arrival=p.configuration.events.ARRIVAL;
  if(!arrival.enabled||(p.configuration.quietMode&&arrival.suppressInQuietMode))denied();
  if(initial.revision!==final.revision||(head?.revision??0)!==(latest?.revision??0)||(head?.active_version_id??null)!==(latest?.active_version_id??null)||
     final.scope!=="CENTER"||!final.assignedCenterIds.includes(scope.centerId))return conflict("Gift TV policy changed");
  const guard=env.DB.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM pinoria_tv_logical_visibility v,json_each(v.assigned_center_ids_json) c WHERE v.policy_ref='tvp1-default' AND v.visibility_scope='CENTER' AND v.revision=? AND c.value=?) AND COALESCE((SELECT revision FROM pinoria_tv_config_heads WHERE scope_key='DEFAULT' AND config_kind='PROJECTION_POLICY'),0)=? AND (SELECT active_version_id FROM pinoria_tv_config_heads WHERE scope_key='DEFAULT' AND config_kind='PROJECTION_POLICY') IS ? THEN 1 ELSE abs(-9223372036854775808) END AS gift_policy_guard").bind(final.revision,scope.centerId,latest?.revision??0,latest?.active_version_id??null);
  return {guard};
 };
 return new StudentHouseGiftRuntime(env.DB,{policy,verify:(scope,authorize,includeImages)=>supplier.verifyGiftOffers({centerId:scope.centerId,visitId:scope.visitId},authorize,includeImages)});
}
