import {env} from "cloudflare:test";
import {describe,expect,it} from "vitest";
import type {FounderActorContext} from "../src/app/request-context";
import {executeFounderRequest,type FounderRequest} from "../src/transport/founder/founder-transport";

type Status="DRAFT"|"ACTIVE"|"ARCHIVED";
type Item={id:string;key:string;displayName:string;itemType:string;wearableKind:string|null;slot:string|null;gender:string;rarityStars:number;status:Status;version:number;defaultVariantId:string|null;variantCount:number;wishBannerCount:number;ownerCount:number};
type Variant={id:string;wearableId:string;key:string;displayName:string;renderMode:string;assetKey:string|null;posterAssetKey:string|null;status:Status;version:number};
type Catalog={items:Item[];variants:Variant[]};

const actor:FounderActorContext={actorType:"founder",subject:"ward-f0-founder",email:"ward-f0@pino.invalid"};
const call=(request:FounderRequest)=>executeFounderRequest(env,request,actor);
const data=<T>(response:Awaited<ReturnType<typeof executeFounderRequest>>):T=>(response.body as {data:T}).data;

describe("PNR-WARD/F0-CATALOG",()=>{
  it("owns canonical item and variant lifecycle with render validation",async()=>{
    const draftResponse=await call({method:"POST",path:"pinoria/ward/catalog/items",body:{key:"moon-hat-f0",displayName:"Moon Hat",descriptionText:"Canonical wearable",itemType:"WEARABLE",wearableKind:"STANDARD",slot:"HEADWEAR",collectionKey:"mid-autumn-2026",seasonKey:"autumn-2026",gender:"ALL",rarityStars:4,tags:["moon","seasonal"],metadata:{source:"f0-test"}}});
    const draft=data<Item>(draftResponse);
    expect(draft).toMatchObject({key:"moon-hat-f0",slot:"HEADWEAR",gender:"ALL",rarityStars:4,status:"DRAFT",version:1,variantCount:0});

    const invalidRarity=await call({method:"POST",path:"pinoria/ward/catalog/items",body:{key:"bad-stars-f0",displayName:"Bad",descriptionText:"",itemType:"WEARABLE",wearableKind:"STANDARD",slot:"FACE",collectionKey:null,seasonKey:null,gender:"ALL",rarityStars:6,tags:[]}});
    expect(invalidRarity).toMatchObject({status:400});
    const variantDraft=data<Variant>(await call({method:"POST",path:"pinoria/ward/catalog/variants",body:{key:"moon-gold-f0",wearableId:draft.id,displayName:"Moon Gold",renderMode:"LAYER",assetKey:"pinoria/ward/moon-gold/v001/layer.webp",posterAssetKey:null,renderMetadata:{anchor:"CENTER_HEAD",zIndex:32},assetRevision:"v001",assetChecksum:"abc123",metadata:{}}}));
    expect(variantDraft).toMatchObject({status:"DRAFT",renderMode:"LAYER",version:1,wearableId:draft.id});

    const activateWithoutDefault=await call({method:"PATCH",path:`pinoria/ward/catalog/items/${draft.id}`,body:{expectedVersion:1,displayName:draft.displayName,descriptionText:"Canonical wearable",itemType:"WEARABLE",wearableKind:"STANDARD",slot:"HEADWEAR",collectionKey:"mid-autumn-2026",seasonKey:"autumn-2026",gender:"ALL",rarityStars:4,tags:["moon","seasonal"],metadata:{},status:"ACTIVE",defaultVariantId:null}});
    expect(activateWithoutDefault).toMatchObject({status:400});

    const activeVariant=data<Variant>(await call({method:"PATCH",path:`pinoria/ward/catalog/variants/${variantDraft.id}`,body:{expectedVersion:1,displayName:variantDraft.displayName,renderMode:"LAYER",assetKey:variantDraft.assetKey,posterAssetKey:null,renderMetadata:{anchor:"CENTER_HEAD",zIndex:32},assetRevision:"v001",assetChecksum:"abc123",metadata:{},status:"ACTIVE"}}));
    expect(activeVariant).toMatchObject({status:"ACTIVE",version:2});

    const activeItem=data<Item>(await call({method:"PATCH",path:`pinoria/ward/catalog/items/${draft.id}`,body:{expectedVersion:1,displayName:draft.displayName,descriptionText:"Canonical wearable",itemType:"WEARABLE",wearableKind:"STANDARD",slot:"HEADWEAR",collectionKey:"mid-autumn-2026",seasonKey:"autumn-2026",gender:"ALL",rarityStars:4,tags:["moon","seasonal"],metadata:{},status:"ACTIVE",defaultVariantId:activeVariant.id}}));
    expect(activeItem).toMatchObject({status:"ACTIVE",version:2,defaultVariantId:activeVariant.id});

    const archiveDefault=await call({method:"PATCH",path:`pinoria/ward/catalog/variants/${activeVariant.id}`,body:{expectedVersion:2,displayName:activeVariant.displayName,renderMode:"LAYER",assetKey:activeVariant.assetKey,posterAssetKey:null,renderMetadata:{anchor:"CENTER_HEAD",zIndex:32},assetRevision:"v001",assetChecksum:"abc123",metadata:{},status:"ARCHIVED"}});
    expect(archiveDefault).toMatchObject({status:409,body:{error:{code:"PINORIA_WISH_CATALOG_IN_USE"}}});

    const badRenderDraft=await call({method:"POST",path:"pinoria/ward/catalog/variants",body:{key:"bad-render-f0",wearableId:draft.id,displayName:"Bad Render",renderMode:"LAYER",assetKey:"pinoria/ward/bad/v001/layer.webp",posterAssetKey:null,renderMetadata:{anchor:"CENTER_HEAD",zIndex:"front",scale:0},assetRevision:"v001",assetChecksum:"bad123",metadata:{}}});
    expect(badRenderDraft).toMatchObject({status:400,body:{error:{code:"PLATFORM_INVALID_INPUT"}}});

    const demotion=await call({method:"PATCH",path:`pinoria/ward/catalog/items/${draft.id}`,body:{expectedVersion:2,displayName:draft.displayName,descriptionText:"Canonical wearable",itemType:"WEARABLE",wearableKind:"STANDARD",slot:"HEADWEAR",collectionKey:"mid-autumn-2026",seasonKey:"autumn-2026",gender:"ALL",rarityStars:4,tags:["moon","seasonal"],metadata:{},status:"DRAFT",defaultVariantId:activeVariant.id}});
    expect(demotion).toMatchObject({status:400});
    const webmDraft=data<Variant>(await call({method:"POST",path:"pinoria/ward/catalog/variants",body:{key:"moon-motion-f0",wearableId:draft.id,displayName:"Moon Motion",renderMode:"WEBM",assetKey:"pinoria/ward/moon-motion/v001/char.webm",posterAssetKey:null,renderMetadata:{loop:true},assetRevision:"v001",assetChecksum:"def456",metadata:{}}}));
    const invalidWebm=await call({method:"PATCH",path:`pinoria/ward/catalog/variants/${webmDraft.id}`,body:{expectedVersion:1,displayName:webmDraft.displayName,renderMode:"WEBM",assetKey:webmDraft.assetKey,posterAssetKey:null,renderMetadata:{loop:true},assetRevision:"v001",assetChecksum:"def456",metadata:{},status:"ACTIVE"}});
    expect(invalidWebm).toMatchObject({status:400});

    const stale=await call({method:"PATCH",path:`pinoria/ward/catalog/items/${draft.id}`,body:{expectedVersion:1,displayName:draft.displayName,descriptionText:"stale",itemType:"WEARABLE",wearableKind:"STANDARD",slot:"HEADWEAR",collectionKey:null,seasonKey:null,gender:"MALE",rarityStars:2,tags:[],metadata:{},status:"ACTIVE",defaultVariantId:activeVariant.id}});
    expect(stale).toMatchObject({status:409,body:{error:{code:"PINORIA_WARDROBE_STALE_VERSION"}}});

    const catalog=data<Catalog>(await call({method:"GET",path:"pinoria/ward/catalog"}));
    expect(catalog.items.find(item=>item.id===draft.id)).toMatchObject({gender:"ALL",rarityStars:4,status:"ACTIVE",variantCount:2});
    expect(catalog.variants.find(item=>item.id===activeVariant.id)).toMatchObject({renderMode:"LAYER",status:"ACTIVE"});

    const audits=await env.DB.prepare(`SELECT action FROM audit_events WHERE subject_id IN (?,?) ORDER BY occurred_at`).bind(draft.id,activeVariant.id).all<{action:string}>();
    expect(audits.results.map(row=>row.action)).toEqual(expect.arrayContaining(["PINORIA_WARD_CATALOG_ITEM_CREATED","PINORIA_WARD_CATALOG_ITEM_EDITED","PINORIA_WARD_CATALOG_VARIANT_CREATED","PINORIA_WARD_CATALOG_VARIANT_EDITED"]));
  });
});
