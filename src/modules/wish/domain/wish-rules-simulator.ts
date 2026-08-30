import { initialWishState, WishEngine } from "./wish-engine";
import { SeededWishEntropy } from "./seeded-wish-entropy";
import type { WishBannerDefinition, WishRules, WishState } from "./wish-types";

const SIM_BANNER:WishBannerDefinition={
  id:"economy-simulation",familyId:"ECONOMY_SIM",bearerId:"simulation-bearer",
  signatureSet:{headwearId:"signature-head",wingsId:"signature-wings",outfitId:"signature-outfit"},
  offBannerMythicPool:[{wearableId:"off-mythic",slot:"HEADWEAR",variantIds:[]}],
  rarePool:[{wearableId:"rare-item",slot:"OUTFIT",variantIds:[]}],
  commonPool:[{wearableId:"common-item",slot:"WINGS",variantIds:[]}],
  resonanceUnlockIds:{},
};

export interface WishRulesSimulation {
  pullCount:number;seed:number;
  counts:{common:number;rare:number;mythic:number;featuredMythic:number;offBannerMythic:number;guaranteedFeatured:number;perfectMemory:number};
  effectiveRates:{common:number;rare:number;mythic:number;featuredWithinMythic:number;perfectMemoryWithinFeatured:number};
  economy:{meanPullsPerMythic:number|null;meanPullsPerFeatured:number|null};
  mythicPityHistogram:Record<string,number>;
}

export function simulateWishRules(rules:WishRules,pullCount=50_000,seed=20260830):WishRulesSimulation{
  if(!Number.isSafeInteger(pullCount)||pullCount<1||pullCount>200_000)throw new Error("Wish simulation pull count must be between 1 and 200000");
  const engine=new WishEngine(rules,new SeededWishEntropy(seed));
  let state:WishState=initialWishState(SIM_BANNER.familyId,SIM_BANNER.bearerId);
  const counts={common:0,rare:0,mythic:0,featuredMythic:0,offBannerMythic:0,guaranteedFeatured:0,perfectMemory:0};
  const mythicPityHistogram:Record<string,number>={};
  for(let remaining=pullCount;remaining>0;remaining-=Math.min(1000,remaining)){
    const result=engine.draw({banner:SIM_BANNER,state,count:Math.min(1000,remaining)});state=result.state;
    for(const pull of result.pulls){
      if(pull.rarity==="COMMON")counts.common+=1;
      else if(pull.rarity==="RARE")counts.rare+=1;
      else {counts.mythic+=1;mythicPityHistogram[String(pull.audit.pityPosition)]=(mythicPityHistogram[String(pull.audit.pityPosition)]??0)+1;}
      if(pull.source==="FEATURED")counts.featuredMythic+=1;
      if(pull.source==="OFF_BANNER")counts.offBannerMythic+=1;
      if(pull.source==="FEATURED"&&pull.pityBefore.featuredGuarantee)counts.guaranteedFeatured+=1;
      if(pull.perfectMemory)counts.perfectMemory+=1;
    }
  }
  return projectSimulation(pullCount,seed,counts,mythicPityHistogram);
}
function projectSimulation(
  pullCount:number,seed:number,counts:WishRulesSimulation["counts"],mythicPityHistogram:Record<string,number>,
):WishRulesSimulation{
  return {
    pullCount,seed,counts,
    effectiveRates:{
      common:ratio(counts.common,pullCount),rare:ratio(counts.rare,pullCount),mythic:ratio(counts.mythic,pullCount),
      featuredWithinMythic:ratio(counts.featuredMythic,counts.mythic),
      perfectMemoryWithinFeatured:ratio(counts.perfectMemory,counts.featuredMythic),
    },
    economy:{
      meanPullsPerMythic:counts.mythic?pullCount/counts.mythic:null,
      meanPullsPerFeatured:counts.featuredMythic?pullCount/counts.featuredMythic:null,
    },
    mythicPityHistogram,
  };
}
function ratio(value:number,total:number):number{return total?value/total:0;}
