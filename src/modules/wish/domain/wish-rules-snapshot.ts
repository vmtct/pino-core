import { WishEngine } from "./wish-engine";
import type { WishRules } from "./wish-types";

export function normalizeWishRules(version:string,value:unknown):WishRules{
  const source=record(value);
  const curve=array(source.mythicRateByPity,"mythicRateByPity").map((entry,index)=>{
    const step=record(entry);
    return {pity:integer(step.pity,`mythicRateByPity[${index}].pity`),rate:number(step.rate,`mythicRateByPity[${index}].rate`)};
  });
  const echo=record(source.echoByRarity);
  const rules:WishRules={
    version,
    rareBaseRate:number(source.rareBaseRate,"rareBaseRate"),
    rareHardPity:integer(source.rareHardPity,"rareHardPity"),
    mythicBaseRate:number(source.mythicBaseRate,"mythicBaseRate"),
    mythicSoftPity:integer(source.mythicSoftPity,"mythicSoftPity"),
    mythicHardPity:integer(source.mythicHardPity,"mythicHardPity"),
    mythicRateByPity:curve,
    featuredMythicRate:number(source.featuredMythicRate,"featuredMythicRate"),
    perfectMemoryRate:number(source.perfectMemoryRate,"perfectMemoryRate"),
    echoByRarity:{COMMON:integer(echo.COMMON,"echoByRarity.COMMON",0),RARE:integer(echo.RARE,"echoByRarity.RARE",0),MYTHIC:integer(echo.MYTHIC,"echoByRarity.MYTHIC",0)},
  };
  new WishEngine(rules,{next:()=>0.5});
  return rules;
}

export function parseWishRules(value:string,expectedVersion?:string):WishRules{
  let parsed:unknown;
  try{parsed=JSON.parse(value);}catch{throw new Error("Wish rule definition JSON is invalid");}
  const source=record(parsed),version=string(source.version,"version");
  if(expectedVersion!==undefined&&version!==expectedVersion)throw new Error("Wish rule version does not match its registry key");
  return normalizeWishRules(version,source);
}
export function serializeWishRules(rules:WishRules):string{return JSON.stringify(rules);}

export async function hashWishRules(rules:WishRules):Promise<string>{
  const bytes=new TextEncoder().encode(serializeWishRules(rules));
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(digest),(byte)=>byte.toString(16).padStart(2,"0")).join("");
}

function record(value:unknown):Record<string,unknown>{
  if(!value||typeof value!=="object"||Array.isArray(value))throw new Error("Wish rule definition must be an object");
  return value as Record<string,unknown>;
}
function array(value:unknown,label:string):unknown[]{if(!Array.isArray(value)||value.length===0)throw new Error(`Wish ${label} must be a non-empty array`);return value;}
function string(value:unknown,label:string):string{if(typeof value!=="string"||!value.trim())throw new Error(`Wish ${label} must be a non-empty string`);return value.trim();}
function number(value:unknown,label:string):number{if(typeof value!=="number"||!Number.isFinite(value))throw new Error(`Wish ${label} must be finite`);return value;}
function integer(value:unknown,label:string,min=1):number{if(!Number.isSafeInteger(value)||Number(value)<min)throw new Error(`Wish ${label} must be an integer >= ${min}`);return Number(value);}
