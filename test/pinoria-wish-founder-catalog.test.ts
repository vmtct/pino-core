import{env}from"cloudflare:test";
import{describe,expect,it}from"vitest";
import type{FounderActorContext}from"../src/app/request-context";
import{executeFounderRequest,type FounderRequest}from"../src/transport/founder/founder-transport";
import{createCanonicalId}from"../src/platform/ids/canonical-id";

type Status="DRAFT"|"ACTIVE"|"ARCHIVED";
type Meta=Record<string,unknown>;
type Bearer={id:string;key:string;displayName:string;title:string;loreText:string;regionKey:string;heroAssetKey:string;metadata:Meta;status:Status;version:number};
type SetRow={id:string;key:string;bearerId:string;displayName:string;descriptionText:string;metadata:Meta;status:Status;version:number};
type Wearable={id:string;key:string;displayName:string;slot:"HEAD/HAIR"|"FACE"|"HEADWEAR"|"OUTFIT"|"BACK";rarity:"COMMON"|"RARE"|"MYTHIC";setId:string|null;metadata:Meta;status:Status;version:number};
type Variant={id:string;key:string;wearableId:string;displayName:string;metadata:Meta;status:Status;version:number};
type WardItem={id:string;displayName:string;status:Status;version:number;defaultVariantId:string|null};
type WardVariant={id:string;wearableId:string;displayName:string;renderMode:"LAYER";assetKey:string|null;status:Status;version:number};
type Catalog={bearers:Bearer[];sets:SetRow[];wearables:Wearable[];variants:Variant[]};
type Banner={id:string};
type Validation={valid:boolean;snapshot:{presentation:{signatureSet:{pieces:unknown[]};experience?:{profileKey:string;themeKey:string}};definition:{rarePool:Array<{variantIds:string[]}>}}};

const actor:FounderActorContext={actorType:"founder",subject:"catalog-founder",email:"founder@pino.invalid"};
const call=(request:FounderRequest)=>executeFounderRequest(env,request,actor);
const data=<T>(response:Awaited<ReturnType<typeof executeFounderRequest>>):T=>(response.body as{data:T}).data;

describe("Founder Pinoria Wish catalog configuration",()=>{
 it("builds publishable Aerin content while WISH wearable writes stay retired",async()=>{
  const bearer=data<Bearer>(await call({method:"POST",path:"pinoria/wish/catalog/bearers",body:{key:"aerin-bo",displayName:"Aerin",title:"Người Giữ Trời",loreText:"Aerin giữ ký ức của khu vườn trên mây.",regionKey:"sky-garden",heroAssetKey:"pinoria/wish/aerin/hero/v001",metadata:{codexKey:"aerin"}}}));
  expect(bearer).toMatchObject({key:"aerin-bo",status:"DRAFT",version:1,regionKey:"sky-garden"});
  const prematureSet=data<SetRow>(await call({method:"POST",path:"pinoria/wish/catalog/sets",body:{key:"aerin-bo-set",bearerId:bearer.id,displayName:"Dư Âm của Aerin",descriptionText:"Bộ trang phục của Người Giữ Trời."}}));
  const blocked=await call({method:"PATCH",path:`pinoria/wish/catalog/sets/${prematureSet.id}`,body:{expectedVersion:1,bearerId:bearer.id,displayName:prematureSet.displayName,descriptionText:prematureSet.descriptionText,metadata:{},status:"ACTIVE"}});
  expect(blocked.status).toBe(400);
  const activeBearer=data<Bearer>(await call({method:"PATCH",path:`pinoria/wish/catalog/bearers/${bearer.id}`,body:{expectedVersion:1,displayName:bearer.displayName,title:bearer.title,loreText:bearer.loreText,regionKey:bearer.regionKey,heroAssetKey:bearer.heroAssetKey,metadata:bearer.metadata,status:"ACTIVE"}}));
  expect(activeBearer).toMatchObject({status:"ACTIVE",version:2});
  const activeSet=data<SetRow>(await call({method:"PATCH",path:`pinoria/wish/catalog/sets/${prematureSet.id}`,body:{expectedVersion:1,bearerId:bearer.id,displayName:prematureSet.displayName,descriptionText:prematureSet.descriptionText,metadata:{collectionEffectKey:"aerin-complete"},status:"ACTIVE"}}));
  expect(activeSet).toMatchObject({status:"ACTIVE",version:2});
  const makeWearable=async(key:string,name:string,slot:"HEAD/HAIR"|"FACE"|"HEADWEAR"|"OUTFIT"|"BACK",rarity:"COMMON"|"RARE"|"MYTHIC",setId:string|null)=>{
    const rarityStars=rarity==="MYTHIC"?5:rarity==="RARE"?3:1,assetKey=`pinoria/assets/${key}/v001/layer.png`,checksum=`checksum-${key}`;
    const draft=data<WardItem>(await call({method:"POST",path:"pinoria/ward/catalog/items",body:{key,displayName:name,descriptionText:`Ward ${name}`,itemType:"WEARABLE",wearableKind:"STANDARD",slot,collectionKey:null,seasonKey:null,gender:"ALL",rarityStars,tags:[],metadata:{layerAssetKey:assetKey,flavorText:`Lore ${name}`}}}));
    const variantDraft=data<WardVariant>(await call({method:"POST",path:"pinoria/ward/catalog/variants",body:{key:`${key}-default`,wearableId:draft.id,displayName:`${name} Default`,renderMode:"LAYER",assetKey,posterAssetKey:null,renderMetadata:{anchor:"CENTER",zIndex:10},assetRevision:"v001",assetChecksum:checksum,metadata:{layerAssetKey:assetKey}}}));
    const activeVariant=data<WardVariant>(await call({method:"PATCH",path:`pinoria/ward/catalog/variants/${variantDraft.id}`,body:{expectedVersion:1,displayName:variantDraft.displayName,renderMode:"LAYER",assetKey,posterAssetKey:null,renderMetadata:{anchor:"CENTER",zIndex:10},assetRevision:"v001",assetChecksum:checksum,metadata:{layerAssetKey:assetKey},status:"ACTIVE"}}));
    const activeItem=data<WardItem>(await call({method:"PATCH",path:`pinoria/ward/catalog/items/${draft.id}`,body:{expectedVersion:1,displayName:name,descriptionText:`Ward ${name}`,itemType:"WEARABLE",wearableKind:"STANDARD",slot,collectionKey:null,seasonKey:null,gender:"ALL",rarityStars,tags:[],metadata:{layerAssetKey:assetKey,flavorText:`Lore ${name}`},status:"ACTIVE",defaultVariantId:activeVariant.id}}));
    const projection=await call({method:"PATCH",path:`pinoria/wish/catalog/wearables/${activeItem.id}/projection`,body:{rarity,setId}});
    expect(projection).toMatchObject({status:200,body:{data:{wearableId:activeItem.id,rarity,setId}}});
    return{item:{id:activeItem.id,key,displayName:name,slot,rarity,setId,metadata:{layerAssetKey:assetKey,flavorText:`Lore ${name}`},status:"ACTIVE" as Status,version:activeItem.version},variant:{id:activeVariant.id,key:`${key}-default`,wearableId:activeItem.id,displayName:activeVariant.displayName,metadata:{layerAssetKey:assetKey},status:"ACTIVE" as Status,version:activeVariant.version}};
  };
  const {item:head}=await makeWearable("aerin-bo-crown","Vương Miện Sương","HEADWEAR","MYTHIC",activeSet.id);
  const {item:wings}=await makeWearable("aerin-bo-wings","Cánh Màn Trời","BACK","MYTHIC",activeSet.id);
  const {item:outfit}=await makeWearable("aerin-bo-outfit","Áo Người Giữ Trời","OUTFIT","MYTHIC",activeSet.id);
  const {item:off}=await makeWearable("windglass-bo","Cánh Kính Gió","BACK","MYTHIC",null);
  const {item:rare,variant}=await makeWearable("dewdrop-bo","Áo Choàng Giọt Sương","OUTFIT","RARE",null);
  const {item:common}=await makeWearable("cloud-pin-bo","Trâm Mây","HEADWEAR","COMMON",null);
  const {item:hair}=await makeWearable("hair-bo","Tóc Mây","HEAD/HAIR","COMMON",null);
  const {item:face}=await makeWearable("face-bo","Gương Mặt Mây","FACE","COMMON",null);
  const legacyWearableMutation=await call({method:"POST",path:"pinoria/wish/catalog/wearables",body:{key:"legacy-wings-bo",displayName:"Legacy Wings",slot:"BACK",rarity:"COMMON",setId:null,metadata:{}}});
  const legacyVariantMutation=await call({method:"POST",path:"pinoria/wish/catalog/variants",body:{key:"legacy-variant-bo",wearableId:rare.id,displayName:"Legacy Variant",metadata:{}}});
  expect(legacyWearableMutation.status).toBe(404);
  expect(legacyVariantMutation.status).toBe(404);
  expect([head,wings,outfit].map(item=>item.status)).toEqual(["ACTIVE","ACTIVE","ACTIVE"]);
  const catalog=data<Catalog>(await call({method:"GET",path:"pinoria/wish/catalog"}));
  expect(catalog.bearers.find(item=>item.id===bearer.id)).toMatchObject({loreText:bearer.loreText,metadata:{codexKey:"aerin"}});
  expect(catalog.sets.find(item=>item.id===activeSet.id)).toMatchObject({metadata:{collectionEffectKey:"aerin-complete"}});
  expect(catalog.variants.find(item=>item.id===variant.id)).toMatchObject({metadata:{layerAssetKey:"pinoria/assets/dewdrop-bo/v001/layer.png"}});
  expect(catalog.wearables.find(item=>item.id===hair.id)).toMatchObject({slot:"HEAD/HAIR"});
  expect(catalog.wearables.find(item=>item.id===face.id)).toMatchObject({slot:"FACE"});
  const stale=await call({method:"PATCH",path:`pinoria/wish/catalog/bearers/${bearer.id}`,body:{expectedVersion:1,displayName:bearer.displayName,title:bearer.title,loreText:bearer.loreText,regionKey:bearer.regionKey,heroAssetKey:bearer.heroAssetKey,metadata:bearer.metadata,status:"ACTIVE"}});
  expect(stale).toMatchObject({status:409,body:{error:{code:"PINORIA_WISH_BANNER_STALE_VERSION"}}});

  const banner=data<Banner>(await call({method:"POST",path:"pinoria/wish/banners",body:{bannerKey:"aerin-bo-banner",familyKey:"LIMITED_WARDROBE",bearerId:bearer.id,signatureSetId:activeSet.id,rulesVersion:"pinoria-wish-v1-draft",startsAt:"2026-08-01T00:00:00.000Z",endsAt:"2026-10-01T00:00:00.000Z",displayName:"Dư Âm của Aerin",storyHook:"Aerin vẫn nhớ lối về.",heroAssetKey:"pinoria/wish/aerin/hero/v001",regionKey:"sky-garden",presentation:{profileKey:"wish-reveal-v1",themeKey:"aerin-sky",backgroundAssetKey:null,vfxProfileKey:"sky-memory-v1",musicAssetKey:null},pools:{offBannerMythic:[{wearableId:off.id}],rare:[{wearableId:rare.id}],common:[{wearableId:common.id}]}}}));
  const validation=data<Validation>(await call({method:"GET",path:`pinoria/wish/banners/${banner.id}/validation`}));
  expect(validation).toMatchObject({valid:true});
  expect(validation.snapshot.presentation.signatureSet.pieces).toHaveLength(3);
  expect(validation.snapshot.presentation.experience).toMatchObject({profileKey:"wish-reveal-v1",themeKey:"aerin-sky"});
  expect(validation.snapshot.definition.rarePool[0]?.variantIds).toEqual([variant.id]);

  const invalidItem=createCanonicalId<"pinoria_wearable_item">(),invalidVariant=createCanonicalId<"pinoria_wearable_variant">(),now="2026-08-01T00:00:00.000Z";
  await env.DB.prepare(`INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,slot,rarity,status,created_at,updated_at,version) VALUES(?,'invalid-publish-bo','Invalid Publish','HEADWEAR','COMMON','DRAFT',?,?,1)`).bind(invalidItem,now,now).run();
  await env.DB.prepare(`INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,created_at,updated_at,metadata_json,version,render_mode,asset_key,render_metadata_json,asset_revision,asset_checksum) VALUES(?,?,'invalid-publish-bo-v1','Invalid Publish v1','ACTIVE',?,?,'{}',1,'LAYER',NULL,'{"anchor":"HEAD","zIndex":10}','v1','checksum')`).bind(invalidVariant,invalidItem,now,now).run();
  await env.DB.prepare(`UPDATE pinoria_wearable_items SET status='ACTIVE',default_variant_id=?,updated_at=?,version=version+1 WHERE id=?`).bind(invalidVariant,now,invalidItem).run();
  const invalidBanner=data<Banner>(await call({method:"POST",path:"pinoria/wish/banners",body:{bannerKey:"aerin-bo-invalid-render",familyKey:"LIMITED_WARDROBE",bearerId:bearer.id,signatureSetId:activeSet.id,rulesVersion:"pinoria-wish-v1-draft",startsAt:"2026-08-01T00:00:00.000Z",endsAt:"2026-10-01T00:00:00.000Z",displayName:"Invalid render guard",storyHook:"Guard test",heroAssetKey:"pinoria/wish/aerin/hero/v001",regionKey:"sky-garden",pools:{offBannerMythic:[{wearableId:off.id}],rare:[{wearableId:rare.id}],common:[{wearableId:invalidItem}]}}}));
  const invalidValidation=data<{valid:boolean;issues:string[]}>(await call({method:"GET",path:`pinoria/wish/banners/${invalidBanner.id}/validation`}));
  expect(invalidValidation.valid).toBe(false);
  expect(invalidValidation.issues).toContain("Wish pool item must have at least one ACTIVE render-valid Ward variant");
  const audits=await env.DB.prepare(`SELECT action FROM audit_events WHERE action LIKE 'PINORIA_%' AND subject_id IN (?,?,?,?)`).bind(bearer.id,activeSet.id,rare.id,variant.id).all<{action:string}>();
  expect(audits.results.map(row=>row.action)).toEqual(expect.arrayContaining(["PINORIA_WISH_BEARER_CREATED","PINORIA_WISH_BEARER_EDITED","PINORIA_WEARABLE_SET_CREATED","PINORIA_WISH_WEARABLE_PROJECTION_CONFIGURED"]));
 });
});
