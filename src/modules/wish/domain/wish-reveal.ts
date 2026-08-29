import type { WishBannerExperience, WishBannerSnapshot, WishBannerSnapshotItem } from "./wish-banner-snapshot";
import type { WishDrawResult } from "./wish-types";

export interface WishRevealSubjectSnapshot {
  studentProfileId:string;
  displayName:string;
  character:{id:string;config:Record<string,string>};
}

export interface WishRevealPullProjection {
  pullIndex:number;
  rarity:"COMMON"|"RARE"|"MYTHIC";
  source:"FEATURED"|"OFF_BANNER"|"RARE_POOL"|"COMMON_POOL";
  revealKind:"PERFECT_MEMORY"|"FEATURED_MEMORY"|"WEARABLE"|"VARIANT"|"DUPLICATE";
  resonanceBefore:number;
  resonanceAfter:number;
  setProgressAfter:{owned:number;total:3};
  wearables:WishBannerSnapshotItem[];
  variantIds:string[];
  entitlementIds:string[];
}
export interface WishRevealProjection {
  schemaVersion:1;
  revealId:string;
  drawId:string;
  centerId:string;
  visitId:string;
  subject:WishRevealSubjectSnapshot;
  banner:{
    id:string;
    key:string;
    displayName:string;
    storyHook:string;
    heroAssetKey:string;
    regionKey:string;
    experience?:WishBannerExperience;
    bearer:{id:string;key:string;displayName:string;title:string};
    signatureSet:{id:string;key:string;displayName:string;pieces:WishBannerSnapshotItem[]};
  };
  pulls:WishRevealPullProjection[];
}
export function buildWishRevealProjection(input:{
  revealId:string;drawId:string;centerId:string;visitId:string;
  subject:WishRevealSubjectSnapshot;snapshot:WishBannerSnapshot;draw:WishDrawResult;
}):WishRevealProjection{
  const p=input.snapshot.presentation;
  const items=[...p.signatureSet.pieces,...p.pools.offBannerMythic,...p.pools.rare,...p.pools.common];
  const byId=new Map(items.map((item)=>[item.id,item]));
  return {
    schemaVersion:1,revealId:input.revealId,drawId:input.drawId,centerId:input.centerId,visitId:input.visitId,
    subject:input.subject,
    banner:{
      id:input.snapshot.definition.id,key:p.banner.key,displayName:p.banner.displayName,storyHook:p.banner.storyHook,
      heroAssetKey:p.banner.heroAssetKey,regionKey:p.banner.regionKey,...(p.experience?{experience:p.experience}:{}),
      bearer:{id:input.snapshot.definition.bearerId,...p.bearer},
      signatureSet:p.signatureSet,
    },
    pulls:input.draw.pulls.map((pull)=>({
      pullIndex:pull.pullIndex,rarity:pull.rarity,source:pull.source,revealKind:revealKind(pull),
      resonanceBefore:pull.resonanceBefore,resonanceAfter:pull.resonanceAfter,setProgressAfter:pull.setProgressAfter,
      wearables:pull.grants.wearableIds.map((id)=>requiredItem(byId,id)),
      variantIds:[...pull.grants.variantIds],entitlementIds:[...pull.grants.entitlementIds],
    })),
  };
}
function revealKind(pull:WishDrawResult["pulls"][number]):WishRevealPullProjection["revealKind"]{
  if(pull.perfectMemory)return "PERFECT_MEMORY";
  if(pull.featured)return "FEATURED_MEMORY";
  if(pull.grants.wearableIds.length>0)return "WEARABLE";
  if(pull.grants.variantIds.length>0)return "VARIANT";
  return "DUPLICATE";
}

function requiredItem(byId:Map<string,WishBannerSnapshotItem>,id:string):WishBannerSnapshotItem{
  const item=byId.get(id);
  if(!item)throw new Error("PINORIA_WISH_REVEAL_ITEM_NOT_IN_PUBLISHED_SNAPSHOT");
  return item;
}
