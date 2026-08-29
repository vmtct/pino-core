import{DomainError}from"../../../platform/errors/domain-error";
import{ErrorCode}from"../../../platform/errors/error-codes";
import type{WishBannerExperience}from"./wish-banner-snapshot";

export function normalizeWishBannerExperience(value:unknown):WishBannerExperience|null{
 if(value===undefined||value===null)return null;
 if(!value||typeof value!=="object"||Array.isArray(value))invalid();
 const input=value as Record<string,unknown>;
 if(Object.keys(input).length===0)return null;
 return{
  profileKey:required(input.profileKey,100),themeKey:required(input.themeKey,100),
  backgroundAssetKey:optional(input.backgroundAssetKey,220),
  vfxProfileKey:optional(input.vfxProfileKey,100),musicAssetKey:optional(input.musicAssetKey,220),
 };
}
export function serializeWishBannerExperience(value:unknown):string{return JSON.stringify(normalizeWishBannerExperience(value)??{});}
export function parseWishBannerExperienceJson(value:string):WishBannerExperience|null{
 let parsed:unknown;try{parsed=JSON.parse(value);}catch{invalid();}return normalizeWishBannerExperience(parsed);
}
function required(value:unknown,max:number){if(typeof value!=="string"||!value.trim()||value.trim().length>max)invalid();return value.trim();}
function optional(value:unknown,max:number):string|null{
 if(value===undefined||value===null||value==="")return null;
 if(typeof value!=="string"||!value.trim()||value.trim().length>max)invalid();return value.trim();
}
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Wish presentation profile is invalid",category:"validation",httpStatus:400});}
