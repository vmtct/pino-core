/** PAP-3177 / WFM-DUTY. Pure rule layer; no authorization, DB writes or HTTP.
 * All scope, actor, config and source facts are trusted service projections.
 * Only the command's expected versions and manual answers come from clients.
 */
export type StationShiftScope = Readonly<{centerId:string;shiftTemplateId:string;workDate:string}>;
export type StationShiftPhase = "OPEN"|"CLOSE";
export type StationShiftStatus = "PENDING_OPEN"|"OPEN"|"CLOSED";
export const OPEN_FACTS=["ALL_DUE_CLASSES_OPEN","ALL_ASSIGNED_STAFF_CHECKED_IN"] as const;
export const CLOSE_FACTS=["ALL_CLASSES_CLOSED","ALL_LEARNERS_CHECKED_OUT","OTHER_STAFF_CHECKED_OUT"] as const;
export type StationFactKey=typeof OPEN_FACTS[number]|typeof CLOSE_FACTS[number];
export type StationChecklistItem=Readonly<{id:string;label:string;phase:StationShiftPhase}&(
  {kind:"FACT";factKey:StationFactKey}|{kind:"ATTESTATION"}
)>;
export type StationChecklistConfig=Readonly<{id:string;version:number;shiftTemplateId:string;items:readonly StationChecklistItem[]}>;
export type StationActor=Readonly<{userId:string;staffId:string;sessionId:string;responsibilityId:string;scope:StationShiftScope;activeLeader:boolean;openSession:boolean}>;
export type StationFact=Readonly<
  {key:StationFactKey;status:"AVAILABLE";total:number;satisfied:number}|
  {key:StationFactKey;status:"UNAVAILABLE"|"AMBIGUOUS"}
>;
export type StationObservation=Readonly<{scope:StationShiftScope;observedAt:string;facts:readonly StationFact[]}>;
export type StationShiftState=Readonly<
  {scope:StationShiftScope;version:0;status:"PENDING_OPEN"}|
  {scope:StationShiftScope;version:1;status:"OPEN";config:StationChecklistConfig;openedAt:string}|
  {scope:StationShiftScope;version:2;status:"CLOSED";config:StationChecklistConfig;openedAt:string;closedAt:string}
>;
export type StationCheck=Readonly<{itemId:string;label:string;kind:"FACT"|"ATTESTATION";status:"SATISFIED"|"PENDING"|"UNAVAILABLE";total?:number;satisfied?:number}>;
export type StationTransitionReceipt=Readonly<{phase:StationShiftPhase;scope:StationShiftScope;stateVersion:1|2;configId:string;configVersion:number;actor:StationActor;occurredAt:string;checks:readonly StationCheck[]}>;
export class StationShiftRuleError extends Error {
  readonly code:string;
  readonly checks:readonly StationCheck[];
  constructor(code:string,checks:readonly StationCheck[]=[]){super(code);this.name="StationShiftRuleError";this.code=code;this.checks=checks;}
}
function requireRule(condition:unknown,code:string):asserts condition{if(!condition)throw new StationShiftRuleError(code);}
const isArray=(value:unknown):boolean=>Array.isArray(value);
const positiveVersion=(v:number)=>Number.isSafeInteger(v)&&v>0;
const nonBlank=(s:string)=>typeof s==="string"&&s.trim().length>0;
const instant=(s:string)=>typeof s==="string"&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const sameScope=(a:StationShiftScope,b:StationShiftScope)=>a.centerId===b.centerId&&a.shiftTemplateId===b.shiftTemplateId&&a.workDate===b.workDate;

/** Config must include all invariant system checks and the uniform attestation.
 * Additional ordered manual requirements are allowed per phase.
 * Publication/scope selection/version CAS belong to the configuration service.
 */
export function validateStationChecklist(config:StationChecklistConfig,shiftTemplateId:string):void{
  requireRule(nonBlank(config.id)&&positiveVersion(config.version)&&config.shiftTemplateId===shiftTemplateId,"CONFIG_INVALID");
  requireRule(isArray(config.items)&&config.items.length<=100,"CONFIG_INVALID");
  const ids=new Set<string>(), facts=new Set<StationFactKey>();
  for(const item of config.items){
    requireRule(nonBlank(item.id)&&nonBlank(item.label)&&item.label.length<=200&&!ids.has(item.id),"CONFIG_ITEM_INVALID");
    requireRule(item.phase==="OPEN"||item.phase==="CLOSE","CONFIG_PHASE_INVALID");
    ids.add(item.id);
    if(item.kind==="FACT"){
      const expected:readonly StationFactKey[]=item.phase==="OPEN"?OPEN_FACTS:CLOSE_FACTS;
      requireRule(expected.includes(item.factKey)&&!facts.has(item.factKey),"CONFIG_FACT_INVALID");
      facts.add(item.factKey);
    }else requireRule(item.kind==="ATTESTATION","CONFIG_ITEM_INVALID");
  }
  requireRule([...OPEN_FACTS,...CLOSE_FACTS].every(key=>facts.has(key)),"CONFIG_REQUIRED_FACT_MISSING");
  requireRule(config.items.some(item=>item.id==="UNIFORM"&&item.phase==="OPEN"&&item.kind==="ATTESTATION"),"CONFIG_UNIFORM_MISSING");
}
function copyConfig(config:StationChecklistConfig):StationChecklistConfig{
  return {...config,items:config.items.map(item=>({...item}))};
}

/** Read-only evaluation. Missing/ambiguous facts cannot become checks from client answers.
 * A source may prove an empty set (AVAILABLE, total=0); lack of source proof is not zero.
 */
export function evaluateStationChecklist(input:{
  config:StationChecklistConfig;scope:StationShiftScope;phase:StationShiftPhase;now:string;
  observation:StationObservation;checkedItemIds:readonly string[];
}):readonly StationCheck[]{
  const {config,scope,phase,now,observation,checkedItemIds}=input;
  validateStationChecklist(config,scope.shiftTemplateId);
  requireRule(phase==="OPEN"||phase==="CLOSE","INVALID_PHASE");
  requireRule(instant(now)&&instant(observation.observedAt)&&observation.observedAt===now&&sameScope(scope,observation.scope),"OBSERVATION_STALE_OR_WRONG_SCOPE");
  const items=config.items.filter(item=>item.phase===phase);
  const manualIds=new Set(items.filter(item=>item.kind==="ATTESTATION").map(item=>item.id));
  const answers=new Set(checkedItemIds);
  requireRule(answers.size===checkedItemIds.length&&checkedItemIds.every(id=>manualIds.has(id)),"INVALID_MANUAL_ANSWERS");
  const facts=new Map<StationFactKey,StationFact>();
  for(const fact of observation.facts){
    requireRule(!facts.has(fact.key),"AMBIGUOUS_SOURCE_FACT");
    facts.set(fact.key,fact);
  }
  return items.map(item=>{
    const base={itemId:item.id,label:item.label,kind:item.kind};
    if(item.kind==="ATTESTATION")return {...base,status:answers.has(item.id)?"SATISFIED":"PENDING"};
    const fact=facts.get(item.factKey);
    if(!fact||fact.status!=="AVAILABLE"||!Number.isSafeInteger(fact.total)||!Number.isSafeInteger(fact.satisfied)||fact.total<0||fact.satisfied<0||fact.satisfied>fact.total)
      return {...base,status:"UNAVAILABLE"};
    return {...base,status:fact.satisfied===fact.total?"SATISFIED":"PENDING",total:fact.total,satisfied:fact.satisfied};
  });
}

/** Produces an immutable transition plan, not a committed state.
 * The service must resolve actual authorization, CAS, atomic audit and replay.
 */
export function planStationTransition(input:{
  current:StationShiftState;phase:StationShiftPhase;actor:StationActor;now:string;
  activeConfig?:StationChecklistConfig;expectedStateVersion:number;expectedConfigId:string;expectedConfigVersion:number;
  observation:StationObservation;checkedItemIds:readonly string[];
}):Readonly<{next:StationShiftState;receipt:StationTransitionReceipt}>{
  const {current,phase,actor,now}=input;
  requireRule(actor.activeLeader===true&&actor.openSession===true&&sameScope(current.scope,actor.scope)&&
    [actor.userId,actor.staffId,actor.sessionId,actor.responsibilityId].every(nonBlank),"LEADER_CONTEXT_REQUIRED");
  requireRule(current.version===input.expectedStateVersion,"STALE_STATE");
  requireRule(instant(now),"INVALID_TIME");
  requireRule((phase==="OPEN"&&current.status==="PENDING_OPEN")||(phase==="CLOSE"&&current.status==="OPEN"),"INVALID_TRANSITION");
  const config=current.status==="PENDING_OPEN"?input.activeConfig:current.config;
  requireRule(config,"CONFIG_UNAVAILABLE");
  requireRule(config.id===input.expectedConfigId&&config.version===input.expectedConfigVersion,"STALE_CONFIG");
  if(current.status==="OPEN")requireRule(instant(current.openedAt)&&now>=current.openedAt,"INVALID_TIME");
  const checks=evaluateStationChecklist({config,scope:current.scope,phase,now,observation:input.observation,checkedItemIds:input.checkedItemIds});
  requireRule(checks.length>0,"CONFIG_INVALID");
  if(checks.some(check=>check.status!=="SATISFIED"))throw new StationShiftRuleError("CHECKLIST_NOT_READY",checks);
  const snapshot=copyConfig(config), scope={...current.scope};
  const next:StationShiftState=current.status==="PENDING_OPEN"
    ? {scope,version:1,status:"OPEN",config:snapshot,openedAt:now}
    : {scope,version:2,status:"CLOSED",config:snapshot,openedAt:current.openedAt,closedAt:now};
  const receipt:StationTransitionReceipt={phase,scope:{...scope},stateVersion:next.version,configId:snapshot.id,configVersion:snapshot.version,
    actor:{...actor,scope:{...actor.scope}},occurredAt:now,checks};
  return {next,receipt};
}
