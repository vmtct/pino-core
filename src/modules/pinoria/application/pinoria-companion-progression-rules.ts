import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";

export type CompanionProgressionRequirement=
  | {kind:"FEED_FRUIT";amount:number}
  | {kind:"CREDENTIAL";credentialKey:string};

export interface CompanionProgressionTransition{
  fromLevel:number;
  toLevel:number;
  requirements:CompanionProgressionRequirement[];
}

export interface CompanionCatalogV1{
  schemaVersion:1;
  stages:Array<{level:number;label:string;visualAssetKey:string}>;
  transitions:CompanionProgressionTransition[];
}

export interface ResolvedCompanionProgressionRule{
  fromLevel:number;
  toLevel:number;
  fruitRequired:number;
  credentialKeys:string[];
  ruleKey:string;
  source:"CATALOG_V1"|"LEGACY_FALLBACK";
}
export function parseCompanionCatalogV1(metadata:Record<string,unknown>):CompanionCatalogV1|null{
  const raw=(metadata as {catalogV1?:unknown}).catalogV1;
  if(!raw||typeof raw!=="object")return null;
  const value=raw as Partial<CompanionCatalogV1>;
  if(value.schemaVersion!==1||!Array.isArray(value.stages)||!Array.isArray(value.transitions))invalid("Companion catalogV1 is malformed");
  if(value.stages.length<1||value.stages.length>12)invalid("Companion catalog must contain 1-12 stages");
  value.stages.forEach((stage,index)=>{
    if(!stage||typeof stage!=="object")invalid("Companion stage is malformed");
    if(stage.level!==index+1)invalid("Companion stage levels must be contiguous from 1");
    if(typeof stage.label!=="string"||!stage.label.trim()||stage.label.trim().length>120)invalid("Companion stage label is invalid");
    if(typeof stage.visualAssetKey!=="string"||stage.visualAssetKey.trim().length>240)invalid("Companion stage visual asset is invalid");
  });
  if(value.transitions.length!==Math.max(0,value.stages.length-1))invalid("Companion catalog must define one transition per adjacent stage");
  value.transitions.forEach((transition,index)=>validateTransition(transition,index+1,index+2));
  return value as CompanionCatalogV1;
}

function validateTransition(transition:CompanionProgressionTransition,fromLevel:number,toLevel:number){
  if(!transition||transition.fromLevel!==fromLevel||transition.toLevel!==toLevel)invalid("Companion transitions must be adjacent and ordered");
  if(!Array.isArray(transition.requirements)||transition.requirements.length>8)invalid("Companion transition requirements are invalid");
  let fruitSeen=false;const credentials=new Set<string>();
  for(const requirement of transition.requirements){
    if(requirement.kind==="FEED_FRUIT"){
      if(fruitSeen||!Number.isInteger(requirement.amount)||requirement.amount<0||requirement.amount>99)invalid("Companion Fruit requirement is invalid");
      fruitSeen=true;continue;
    }
    if(requirement.kind==="CREDENTIAL"){
      const key=requirement.credentialKey?.trim();
      if(!key||key.length>120||credentials.has(key))invalid("Companion credential requirement is invalid");
      credentials.add(key);continue;
    }
    invalid("Companion progression requirement kind is unsupported");
  }
}
export function resolveCompanionProgressionRule(metadata:Record<string,unknown>,fromLevel:number):ResolvedCompanionProgressionRule|null{
  const catalog=parseCompanionCatalogV1(metadata);
  if(catalog){
    const transition=catalog.transitions.find(x=>x.fromLevel===fromLevel&&x.toLevel===fromLevel+1);
    if(!transition)return null;
    return projectRule(transition,"CATALOG_V1");
  }
  if(fromLevel===1)return{fromLevel:1,toLevel:2,fruitRequired:2,credentialKeys:[],ruleKey:"FEED_2",source:"LEGACY_FALLBACK"};
  if(fromLevel===2)return{fromLevel:2,toLevel:3,fruitRequired:5,credentialKeys:["WATER_SIGIL"],ruleKey:"FEED_5_AND_WATER_SIGIL",source:"LEGACY_FALLBACK"};
  return null;
}

export function assertCurrentRuntimeCompatibility(metadata:Record<string,unknown>){
  const catalog=parseCompanionCatalogV1(metadata);if(!catalog)return;
  for(const transition of catalog.transitions){
    if(transition.fromLevel>2)continue;
    const rule=projectRule(transition,"CATALOG_V1");
    const expected=transition.fromLevel===1
      ? {fruitRequired:2,credentialKeys:[] as string[],ruleKey:"FEED_2"}
      : {fruitRequired:5,credentialKeys:["WATER_SIGIL"],ruleKey:"FEED_5_AND_WATER_SIGIL"};
    if(rule.fruitRequired!==expected.fruitRequired||rule.ruleKey!==expected.ruleKey||rule.credentialKeys.join("|")!==expected.credentialKeys.join("|")){
      invalid(`Companion transition ${transition.fromLevel}->${transition.toLevel} is not supported by the current readiness runtime`);
    }
  }
}

function projectRule(transition:CompanionProgressionTransition,source:ResolvedCompanionProgressionRule["source"]):ResolvedCompanionProgressionRule{
  const fruit=transition.requirements.find(x=>x.kind==="FEED_FRUIT");
  const credentials=transition.requirements.filter((x):x is Extract<CompanionProgressionRequirement,{kind:"CREDENTIAL"}>=>x.kind==="CREDENTIAL").map(x=>x.credentialKey.trim()).sort();
  const fruitRequired=fruit?.kind==="FEED_FRUIT"?fruit.amount:0;
  return{fromLevel:transition.fromLevel,toLevel:transition.toLevel,fruitRequired,credentialKeys:credentials,ruleKey:ruleKey(fruitRequired,credentials),source};
}

function ruleKey(fruitRequired:number,credentials:string[]){
  if(fruitRequired===2&&credentials.length===0)return"FEED_2";
  if(fruitRequired===5&&credentials.length===1&&credentials[0]==="WATER_SIGIL")return"FEED_5_AND_WATER_SIGIL";
  return `CATALOG_V1:${fruitRequired}:${credentials.join("+")||"NONE"}`;
}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}

export function companionProgressionRuleSnapshot(rule:ResolvedCompanionProgressionRule){
  return{
    schemaVersion:1 as const,
    fromLevel:rule.fromLevel,
    toLevel:rule.toLevel,
    requirements:[
      ...(rule.fruitRequired>0?[{kind:"FEED_FRUIT" as const,amount:rule.fruitRequired}]:[]),
      ...rule.credentialKeys.map(credentialKey=>({kind:"CREDENTIAL" as const,credentialKey})),
    ],
  };
}

export function isCompanionProgressionRuleSatisfied(
  rule:ResolvedCompanionProgressionRule,
  stageFeedCount:number,
  credentialKeys:Iterable<string>,
){
  if(!Number.isInteger(stageFeedCount)||stageFeedCount<0)return false;
  if(stageFeedCount<rule.fruitRequired)return false;
  const awarded=new Set(credentialKeys);
  return rule.credentialKeys.every(key=>awarded.has(key));
}
