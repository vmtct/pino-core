import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { WishBannerDefinition } from "./wish-types";

export interface WishBannerExperience {
  profileKey:string;themeKey:string;backgroundAssetKey:string|null;vfxProfileKey:string|null;musicAssetKey:string|null;
}
export interface WishBannerSnapshotItem {
  id:string;key:string;displayName:string;
  slot:"HEADWEAR"|"WINGS"|"OUTFIT";
  rarity:"COMMON"|"RARE"|"MYTHIC";
  layerAssetKey:string|null;
}
export interface WishBannerSnapshot {
  schemaVersion:1;
  rulesVersion:string;
  definition:WishBannerDefinition;
  presentation:{
    experience?:WishBannerExperience;
    banner:{key:string;displayName:string;storyHook:string;heroAssetKey:string;regionKey:string;startsAt:string;endsAt:string};
    bearer:{key:string;displayName:string;title:string};
    signatureSet:{id:string;key:string;displayName:string;pieces:WishBannerSnapshotItem[]};
    pools:{offBannerMythic:WishBannerSnapshotItem[];rare:WishBannerSnapshotItem[];common:WishBannerSnapshotItem[]};
  };
}

export function serializeWishBannerSnapshot(snapshot:WishBannerSnapshot):string{return JSON.stringify(snapshot);}
export function parseWishBannerSnapshot(value:string):WishBannerSnapshot{
  let parsed:unknown;
  try{parsed=JSON.parse(value);}catch{snapshotInvalid();}
  if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))snapshotInvalid();
  const candidate=parsed as Partial<WishBannerSnapshot>;
  if(candidate.schemaVersion!==1||typeof candidate.rulesVersion!=="string"||!candidate.rulesVersion||!candidate.definition||!candidate.presentation)snapshotInvalid();
  const definition=candidate.definition;
  if(typeof definition.id!=="string"||typeof definition.familyId!=="string"||typeof definition.bearerId!=="string")snapshotInvalid();
  if(!definition.signatureSet||!Array.isArray(definition.offBannerMythicPool)||!Array.isArray(definition.rarePool)||!Array.isArray(definition.commonPool))snapshotInvalid();
  if(definition.offBannerMythicPool.length===0||definition.rarePool.length===0||definition.commonPool.length===0)snapshotInvalid();
  return candidate as WishBannerSnapshot;
}

function snapshotInvalid():never{
  throw new DomainError({
    code:ErrorCode.PinoriaWishStateConflict,
    message:"Published Wish banner snapshot is invalid",
    category:"conflict",
    httpStatus:409,
  });
}

export async function hashWishBannerSnapshot(snapshot:WishBannerSnapshot):Promise<string>{
  const bytes=new TextEncoder().encode(serializeWishBannerSnapshot(snapshot));
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(digest),(byte)=>byte.toString(16).padStart(2,"0")).join("");
}
