import {env} from "cloudflare:test";
import {describe,expect,it} from "vitest";
import {createFounderRequestContext,type FounderActorContext} from "../src/app/request-context";
import {FounderPinoriaWardCatalogService} from "../src/modules/pinoria/application/founder-pinoria-ward-catalog-service";
import {FounderPinoriaWardSetService} from "../src/modules/pinoria/application/founder-pinoria-ward-set-service";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";

const actor:FounderActorContext={actorType:"founder",subject:"ward-f1-founder",email:"ward-f1@pino.invalid"};
const context=()=>createFounderRequestContext("development",actor);

describe("PNR-WARD/F1-SET",()=>{
  it("stores only member references + WEBM while fallback projection resolves live F0 layers",async()=>{
    const catalog=new FounderPinoriaWardCatalogService(env.DB);
    const item=await catalog.createItem(context(),{key:"f1-moon-hat",displayName:"F1 Moon Hat",descriptionText:"",itemType:"WEARABLE",wearableKind:"STANDARD",slot:"HEADWEAR",collectionKey:null,seasonKey:null,gender:"ALL",rarityStars:4,tags:[],metadata:{}});
    const variant=await catalog.createVariant(context(),{key:"f1-moon-gold",wearableId:parseCanonicalId<"pinoria_wearable_item">(item.id),displayName:"F1 Moon Gold",renderMode:"LAYER",assetKey:"ward/f1/moon.webp",posterAssetKey:null,renderMetadata:{zIndex:32,anchor:"HEAD"},assetRevision:"v1",assetChecksum:"abc",metadata:{}});
    const activeVariant=await catalog.updateVariant(context(),parseCanonicalId<"pinoria_wearable_variant">(variant.id),1,{displayName:variant.displayName,renderMode:"LAYER",assetKey:"ward/f1/moon.webp",posterAssetKey:null,renderMetadata:{zIndex:32,anchor:"HEAD"},assetRevision:"v1",assetChecksum:"abc",metadata:{},status:"ACTIVE"});
    await catalog.updateItem(context(),parseCanonicalId<"pinoria_wearable_item">(item.id),1,{displayName:item.displayName,descriptionText:"",itemType:"WEARABLE",wearableKind:"STANDARD",slot:"HEADWEAR",collectionKey:null,seasonKey:null,gender:"ALL",rarityStars:4,tags:[],metadata:{},status:"ACTIVE",defaultVariantId:parseCanonicalId<"pinoria_wearable_variant">(activeVariant.id)});
    const sets=new FounderPinoriaWardSetService(env.DB);
    const draft=await sets.createSet(context(),{key:"moon-palace-f1",displayName:"Moon Palace F1"});
    const withMembers=await sets.replaceMembers(context(),parseCanonicalId<"pinoria_ward_set">(draft.id),1,{variantIds:[parseCanonicalId<"pinoria_wearable_variant">(activeVariant.id)]});
    expect(withMembers).toMatchObject({status:"DRAFT",memberCount:1,version:2,webmAssetKey:null});
    expect(withMembers.members[0]).toMatchObject({variantId:activeVariant.id,itemName:"F1 Moon Hat",slot:"HEADWEAR",renderMode:"LAYER",assetKey:"ward/f1/moon.webp"});
    expect(withMembers.members[0]?.renderMetadata).toEqual({zIndex:32,anchor:"HEAD"});

    const active=await sets.updateSet(context(),parseCanonicalId<"pinoria_ward_set">(draft.id),2,{displayName:"Moon Palace F1",webmAssetKey:null,status:"ACTIVE"});
    expect(active).toMatchObject({status:"ACTIVE",version:3,webmAssetKey:null,memberCount:1});
    const withMotion=await sets.updateSet(context(),parseCanonicalId<"pinoria_ward_set">(draft.id),3,{displayName:"Moon Palace F1",webmAssetKey:"pinoria/ward/sets/moon-palace/full.webm",status:"ACTIVE"});
    expect(withMotion).toMatchObject({status:"ACTIVE",version:4,webmAssetKey:"pinoria/ward/sets/moon-palace/full.webm",memberCount:1});
    await expect(sets.updateSet(context(),parseCanonicalId<"pinoria_ward_set">(draft.id),4,{displayName:"Moon Palace F1",webmAssetKey:withMotion.webmAssetKey,status:"DRAFT"})).rejects.toMatchObject({httpStatus:400});
    await expect(sets.replaceMembers(context(),parseCanonicalId<"pinoria_ward_set">(draft.id),4,{variantIds:[]})).rejects.toMatchObject({httpStatus:409});
  });
});
