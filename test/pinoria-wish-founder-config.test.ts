import {env,SELF} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import type {FounderActorContext} from "../src/app/request-context";
import {PinoriaWishQueryService} from "../src/modules/wish/application/pinoria-wish-query-service";
import {WishRuntimeRepository} from "../src/modules/wish/infrastructure/d1/wish-runtime-repository";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {executeFounderRequest,type FounderRequest} from "../src/transport/founder/founder-transport";

const db=env.DB,actor:FounderActorContext={actorType:"founder",subject:"wish-founder-test",email:"founder@pino.invalid"};
const at="2026-08-29T02:30:00.000Z";
let bearerId:CanonicalId<"pinoria_wish_bearer">,setId:CanonicalId<"pinoria_wearable_set">;
let signature:CanonicalId<"pinoria_wearable_item">[],off:CanonicalId<"pinoria_wearable_item">;
let rare:CanonicalId<"pinoria_wearable_item">,common:CanonicalId<"pinoria_wearable_item">;
const seedVariants=new Map<string,CanonicalId<"pinoria_wearable_variant">>();

beforeAll(async()=>{
  bearerId=createCanonicalId<"pinoria_wish_bearer">();setId=createCanonicalId<"pinoria_wearable_set">();
  signature=[createCanonicalId<"pinoria_wearable_item">(),createCanonicalId<"pinoria_wearable_item">(),createCanonicalId<"pinoria_wearable_item">()];
  off=createCanonicalId<"pinoria_wearable_item">();rare=createCanonicalId<"pinoria_wearable_item">();common=createCanonicalId<"pinoria_wearable_item">();
  await seedCatalog();
});
describe("Founder Pinoria Wish banner publishing",()=>{
  it("keeps Founder Wish config off public fetch",async()=>{
    expect((await SELF.fetch("https://core.test/internal/founder/pinoria/wish/banners")).status).toBe(404);
  });

  it("projects the BO Wish catalog without requiring hard-coded IDs",async()=>{
    const response=await call({method:"GET",path:"pinoria/wish/catalog"});
    expect(response.status).toBe(200);
    const catalog=data<{bearers:Array<{id:string;key:string}>;sets:Array<{id:string;bearerId:string}>;wearables:Array<{id:string;rarity:string;metadata:unknown}>}>(response);
    expect(catalog.bearers).toContainEqual(expect.objectContaining({id:bearerId,key:"aerin-founder"}));
    expect(catalog.sets).toContainEqual(expect.objectContaining({id:setId,bearerId}));
    expect(catalog.wearables.map((item)=>item.id)).toEqual(expect.arrayContaining([...signature,off,rare,common]));
  });

  it("creates, validates, snapshots, activates, and retires a banner",async()=>{
    const created=await call({method:"POST",path:"pinoria/wish/banners",body:draftBody("aerin-founder-main","LIMITED_WARDROBE")});
    expect(created.status).toBe(201);
    const draft=data<{id:CanonicalId<"pinoria_wish_banner">;status:string;version:number}>(created);
    expect(draft).toMatchObject({status:"DRAFT",version:1});
    const {bannerKey:ignoredBannerKey,...editable}=draftBody("ignored","LIMITED_WARDROBE");
    void ignoredBannerKey;
    const edited=await call({method:"PATCH",path:`pinoria/wish/banners/${draft.id}`,body:{...editable,expectedVersion:1,storyHook:"Aerin remembers the way home."}});
    expect(data<Record<string,unknown>>(edited)).toMatchObject({key:"aerin-founder-main",status:"DRAFT",version:2,storyHook:"Aerin remembers the way home."});

    const validation=await call({method:"GET",path:`pinoria/wish/banners/${draft.id}/validation`});
    expect(validation.status).toBe(200);
    expect(data<Record<string,unknown>>(validation)).toMatchObject({valid:true,rules:{rareHardPity:5,mythicSoftPity:12,mythicHardPity:16,featuredMythicRate:0.5,perfectMemoryRate:0.15}});

    const scheduled=await call({method:"POST",path:`pinoria/wish/banners/${draft.id}/schedule`,body:{expectedVersion:2}});
    expect(data<Record<string,unknown>>(scheduled)).toMatchObject({status:"SCHEDULED",version:3});
    const scheduledDetail=data<{definitionHash:string;snapshot:{presentation:{experience:{profileKey:string;themeKey:string;backgroundAssetKey:string|null;vfxProfileKey:string|null;musicAssetKey:string|null};pools:{common:Array<{displayName:string}>}}}}>(await call({method:"GET",path:`pinoria/wish/banners/${draft.id}`}));
    expect(scheduledDetail.definitionHash).toMatch(/^[0-9a-f]{64}$/);
    expect(scheduledDetail.snapshot.presentation.pools.common[0]?.displayName).toBe("Cloud Pin");
    expect(scheduledDetail.snapshot.presentation.experience).toMatchObject({profileKey:"wish-reveal-v1",themeKey:"aerin-sky",vfxProfileKey:"sky-memory-v1"});
    await expect(db.prepare(`INSERT INTO pinoria_wish_banner_pool_entries(id,banner_id,wearable_id,pool_kind,weight) VALUES(?,?,?,?,1)`)
      .bind(createCanonicalId<"pinoria_wish_pool_entry">(),draft.id,common,"COMMON_POOL").run()).rejects.toThrow(/PUBLISHED_POOL_IMMUTABLE/);

    const lateVariant=createCanonicalId<"pinoria_wearable_variant">();
    await db.batch([
      db.prepare(`UPDATE pinoria_wearable_items SET display_name='MUTATED LIVE NAME',updated_at=?,version=version+1 WHERE id=?`).bind(at,common),
      db.prepare(`INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,created_at,updated_at) VALUES(?,?,'late-variant','Late Variant','ACTIVE',?,?)`).bind(lateVariant,common,at,at),
    ]);

    const activated=await call({method:"POST",path:`pinoria/wish/banners/${draft.id}/activate`,body:{expectedVersion:3}});
    expect(data<Record<string,unknown>>(activated)).toMatchObject({status:"ACTIVE",version:4,definitionHash:scheduledDetail.definitionHash});
    const learnerBanner=(await new PinoriaWishQueryService(db).listActiveBanners())[0];
    expect(learnerBanner?.pool.common[0]?.displayName).toBe("Cloud Pin");
    const runtime=await new WishRuntimeRepository(db).loadBanner(draft.id,at);
    expect(runtime?.definition.commonPool[0]?.variantIds).toEqual([seedVariants.get(common)]);
    expect(runtime?.definition.commonPool[0]?.variantIds).not.toContain(lateVariant);

    const retired=await call({method:"POST",path:`pinoria/wish/banners/${draft.id}/retire`,body:{expectedVersion:4}});
    expect(data<Record<string,unknown>>(retired)).toMatchObject({status:"RETIRED",version:5});
    expect(await new PinoriaWishQueryService(db).listActiveBanners()).toEqual([]);
    const lifecycle=await db.prepare(`SELECT action,expected_version FROM pinoria_wish_banner_lifecycle_events WHERE banner_id=? ORDER BY created_at,id`).bind(draft.id).all<{action:string;expected_version:number}>();
    expect(lifecycle.results.map((row)=>row.action)).toEqual(["EDIT","SCHEDULE","ACTIVATE","RETIRE"]);
    const audits=await db.prepare(`SELECT action FROM audit_events WHERE subject_id=? AND action LIKE 'PINORIA_WISH_BANNER_%' ORDER BY occurred_at,id`).bind(draft.id).all<{action:string}>();
    expect(audits.results.map((row)=>row.action)).toEqual(expect.arrayContaining(["PINORIA_WISH_BANNER_DRAFT_CREATED","PINORIA_WISH_BANNER_DRAFT_EDITED","PINORIA_WISH_BANNER_SCHEDULED","PINORIA_WISH_BANNER_ACTIVATED","PINORIA_WISH_BANNER_RETIRED"]));
  });

  it("configures generic Pinoria activities with immutable published snapshots",async()=>{
    const body={key:"wish-activity-founder",handlerKey:"WISH_DRAW",staffName:"Gieo Hạt Năng Lượng",learnerName:"Dư Âm của Aerin",iconAssetKey:null,centerId:null,presentationProfileKey:"wish-reveal-v1",config:{familyKey:"LIMITED_WARDROBE"},startsAt:"2026-08-01T00:00:00.000Z",endsAt:"2099-10-01T00:00:00.000Z"};
    const created=await call({method:"POST",path:"pinoria/activities",body});expect(created.status).toBe(201);
    const draft=data<{id:CanonicalId<"pinoria_activity_definition">;status:string;version:number}>(created);expect(draft).toMatchObject({status:"DRAFT",version:1});
    const edited=await call({method:"PATCH",path:`pinoria/activities/${draft.id}`,body:{...body,expectedVersion:1,staffName:"Gieo Hạt"}});expect(data<Record<string,unknown>>(edited)).toMatchObject({status:"DRAFT",version:2,staffName:"Gieo Hạt"});
    const validation=await call({method:"GET",path:`pinoria/activities/${draft.id}/validation`});expect(data<Record<string,unknown>>(validation)).toMatchObject({valid:true,snapshot:{config:{familyKey:"LIMITED_WARDROBE"}}});
    const scheduled=await call({method:"POST",path:`pinoria/activities/${draft.id}/schedule`,body:{expectedVersion:2}});
    const scheduledData=data<{status:string;version:number;definitionHash:string;snapshot:{activity:{presentationProfileKey:string}}}>(scheduled);
    expect(scheduledData).toMatchObject({status:"SCHEDULED",version:3,snapshot:{activity:{presentationProfileKey:"wish-reveal-v1"}}});expect(scheduledData.definitionHash).toMatch(/^[0-9a-f]{64}$/);
    await expect(db.prepare(`UPDATE pinoria_activity_definitions SET staff_name='MUTATED',version=version+1 WHERE id=?`).bind(draft.id).run()).rejects.toThrow("PINORIA_ACTIVITY_SCHEDULED_IMMUTABLE");
    const activated=await call({method:"POST",path:`pinoria/activities/${draft.id}/activate`,body:{expectedVersion:3}});expect(data<Record<string,unknown>>(activated)).toMatchObject({status:"ACTIVE",version:4});
    const retired=await call({method:"POST",path:`pinoria/activities/${draft.id}/retire`,body:{expectedVersion:4}});expect(data<Record<string,unknown>>(retired)).toMatchObject({status:"RETIRED",version:5});
    const lifecycle=await db.prepare(`SELECT action FROM pinoria_activity_lifecycle_events WHERE activity_id=? ORDER BY created_at,id`).bind(draft.id).all<{action:string}>();expect(lifecycle.results.map(row=>row.action)).toEqual(["EDIT","SCHEDULE","ACTIVATE","RETIRE"]);
    const audits=await db.prepare(`SELECT action FROM audit_events WHERE subject_id=? AND action LIKE 'PINORIA_ACTIVITY_%' ORDER BY occurred_at,id`).bind(draft.id).all<{action:string}>();expect(audits.results.map(row=>row.action)).toEqual(expect.arrayContaining(["PINORIA_ACTIVITY_DRAFT_CREATED","PINORIA_ACTIVITY_DRAFT_EDITED","PINORIA_ACTIVITY_SCHEDULED","PINORIA_ACTIVITY_ACTIVATED","PINORIA_ACTIVITY_RETIRED"]));
  });
  it("publishes two featured banners in one canonical release phase and rejects phase violations",async()=>{
    const phaseCreated=await call({method:"POST",path:"pinoria/wish/release-phases",body:{phaseKey:"mid-autumn-founder-phase",familyKey:"LIMITED_WARDROBE",startsAt:"2026-08-01T00:00:00.000Z",endsAt:"2099-10-01T00:00:00.000Z",rulesVersion:"pinoria-wish-v1-draft",maxFeaturedSlots:2}});
    expect(phaseCreated.status).toBe(201);
    const phase=data<{id:CanonicalId<"pinoria_wish_release_phase">;status:string;version:number;rulesHash:string;maxFeaturedSlots:number}>(phaseCreated);
    expect(phase).toMatchObject({status:"DRAFT",version:1,maxFeaturedSlots:2});
    expect(phase.rulesHash).toMatch(/^[0-9a-f]{64}$/);
    const validation=await call({method:"GET",path:`pinoria/wish/release-phases/${phase.id}/validation`});
    expect(data<Record<string,unknown>>(validation)).toMatchObject({valid:true,issues:[]});
    const published=await call({method:"POST",path:`pinoria/wish/release-phases/${phase.id}/publish`,body:{expectedVersion:1}});
    expect(data<Record<string,unknown>>(published)).toMatchObject({status:"PUBLISHED",version:2});

    const overlapping=data<{id:CanonicalId<"pinoria_wish_release_phase">}>(await call({method:"POST",path:"pinoria/wish/release-phases",body:{phaseKey:"mid-autumn-founder-overlap",familyKey:"LIMITED_WARDROBE",startsAt:"2026-09-01T00:00:00.000Z",endsAt:"2026-10-15T00:00:00.000Z",rulesVersion:"pinoria-wish-v1-draft",maxFeaturedSlots:2}}));
    const overlapPublish=await call({method:"POST",path:`pinoria/wish/release-phases/${overlapping.id}/publish`,body:{expectedVersion:1}});
    expect(overlapPublish).toMatchObject({status:409,body:{error:{code:"PINORIA_WISH_RELEASE_PHASE_WINDOW_OVERLAP"}}});

    const mismatched=data<{id:CanonicalId<"pinoria_wish_banner">}>(await call({method:"POST",path:"pinoria/wish/banners",body:draftBody("mid-autumn-mismatched-window","LIMITED_WARDROBE")}));
    await db.prepare(`UPDATE pinoria_wish_banners SET release_phase_id=?,featured_slot=1,release_role='NEW',ends_at='2026-09-30T00:00:00.000Z' WHERE id=?`).bind(phase.id,mismatched.id).run();
    const mismatchSchedule=await call({method:"POST",path:`pinoria/wish/banners/${mismatched.id}/schedule`,body:{expectedVersion:1}});
    expect(mismatchSchedule).toMatchObject({status:409,body:{error:{code:"PINORIA_WISH_BANNER_INVALID_STATE"}}});
    await db.prepare(`UPDATE pinoria_wish_banners SET release_phase_id=NULL,featured_slot=NULL,release_role=NULL WHERE id=?`).bind(mismatched.id).run();

    const first=data<{id:CanonicalId<"pinoria_wish_banner">}>(await call({method:"POST",path:"pinoria/wish/banners",body:{...draftBody("mid-autumn-slot-1","TEMP_FAMILY_A"),startsAt:"2026-07-01T00:00:00.000Z",endsAt:"2026-07-15T00:00:00.000Z"}}));
    const second=data<{id:CanonicalId<"pinoria_wish_banner">}>(await call({method:"POST",path:"pinoria/wish/banners",body:{...draftBody("mid-autumn-slot-2","TEMP_FAMILY_B"),startsAt:"2026-07-15T00:00:00.000Z",endsAt:"2026-07-30T00:00:00.000Z"}}));
    const firstAssigned=await call({method:"POST",path:`pinoria/wish/release-phases/${phase.id}/assign`,body:{bannerId:first.id,expectedBannerVersion:1,featuredSlot:1,releaseRole:"NEW"}});
    expect(firstAssigned.status).toBe(200);
    expect(data<{slots:Array<Record<string,unknown>>}>(firstAssigned).slots).toContainEqual(expect.objectContaining({bannerId:first.id,featuredSlot:1,releaseRole:"NEW",status:"DRAFT"}));
    const secondAssigned=await call({method:"POST",path:`pinoria/wish/release-phases/${phase.id}/assign`,body:{bannerId:second.id,expectedBannerVersion:1,featuredSlot:2,releaseRole:"RERUN"}});
    expect(data<{slots:Array<Record<string,unknown>>}>(secondAssigned).slots).toEqual(expect.arrayContaining([
      expect.objectContaining({bannerId:first.id,featuredSlot:1}),
      expect.objectContaining({bannerId:second.id,featuredSlot:2,releaseRole:"RERUN"}),
    ]));

    const third=data<{id:CanonicalId<"pinoria_wish_banner">}>(await call({method:"POST",path:"pinoria/wish/banners",body:draftBody("mid-autumn-slot-3","TEMP_FAMILY_C")}));
    const slotThree=await call({method:"POST",path:`pinoria/wish/release-phases/${phase.id}/assign`,body:{bannerId:third.id,expectedBannerVersion:1,featuredSlot:3,releaseRole:"SEASONAL"}});
    expect(slotThree).toMatchObject({status:409,body:{error:{code:"PINORIA_WISH_RELEASE_PHASE_SLOT_OCCUPIED"}}});
    const duplicate=data<{id:CanonicalId<"pinoria_wish_banner">}>(await call({method:"POST",path:"pinoria/wish/banners",body:draftBody("mid-autumn-slot-2-duplicate","TEMP_FAMILY_D")}));
    const duplicateSlot=await call({method:"POST",path:`pinoria/wish/release-phases/${phase.id}/assign`,body:{bannerId:duplicate.id,expectedBannerVersion:1,featuredSlot:2,releaseRole:"SEASONAL"}});
    expect(duplicateSlot).toMatchObject({status:409,body:{error:{code:"PINORIA_WISH_RELEASE_PHASE_SLOT_OCCUPIED"}}});

    for(const banner of [first,second]){
      const scheduled=await call({method:"POST",path:`pinoria/wish/banners/${banner.id}/schedule`,body:{expectedVersion:2}});
      expect(data<Record<string,unknown>>(scheduled)).toMatchObject({status:"SCHEDULED",version:3,releasePhaseId:phase.id});
      const activated=await call({method:"POST",path:`pinoria/wish/banners/${banner.id}/activate`,body:{expectedVersion:3}});
      expect(data<Record<string,unknown>>(activated)).toMatchObject({status:"ACTIVE",version:4,releasePhaseId:phase.id});
    }
    const active=await new PinoriaWishQueryService(db).listActiveBanners("LIMITED_WARDROBE");
    expect(active.map((banner)=>banner.id)).toEqual([first.id,second.id]);
    expect(active.map((banner)=>banner.releasePhase)).toEqual([
      {key:"mid-autumn-founder-phase",featuredSlot:1,releaseRole:"NEW"},
      {key:"mid-autumn-founder-phase",featuredSlot:2,releaseRole:"RERUN"},
    ]);

    for(const banner of [first,second]){
      const retired=await call({method:"POST",path:`pinoria/wish/banners/${banner.id}/retire`,body:{expectedVersion:4}});
      expect(data<Record<string,unknown>>(retired)).toMatchObject({status:"RETIRED",version:5});
    }
    const retiredPhase=await call({method:"POST",path:`pinoria/wish/release-phases/${phase.id}/retire`,body:{expectedVersion:2}});
    expect(data<Record<string,unknown>>(retiredPhase)).toMatchObject({status:"RETIRED",version:3});
  });
  it("rejects stale lifecycle commands and overlapping published windows",async()=>{
    const first=data<{id:CanonicalId<"pinoria_wish_banner">}>(await call({method:"POST",path:"pinoria/wish/banners",body:draftBody("aerin-founder-overlap-a","OVERLAP_TEST")}));
    expect((await call({method:"POST",path:`pinoria/wish/banners/${first.id}/schedule`,body:{expectedVersion:1}})).status).toBe(200);
    const stale=await call({method:"POST",path:`pinoria/wish/banners/${first.id}/activate`,body:{expectedVersion:1}});
    expect(stale).toMatchObject({status:409,body:{error:{code:"PINORIA_WISH_BANNER_STALE_VERSION"}}});

    const second=data<{id:CanonicalId<"pinoria_wish_banner">}>(await call({method:"POST",path:"pinoria/wish/banners",body:draftBody("aerin-founder-overlap-b","OVERLAP_TEST")}));
    const overlap=await call({method:"POST",path:`pinoria/wish/banners/${second.id}/schedule`,body:{expectedVersion:1}});
    expect(overlap).toMatchObject({status:409,body:{error:{code:"PINORIA_WISH_BANNER_WINDOW_OVERLAP"}}});
  });
});
function draftBody(bannerKey:string,familyKey:string){
  return {
    bannerKey,familyKey,bearerId,signatureSetId:setId,rulesVersion:"pinoria-wish-v1-draft",
    startsAt:"2026-08-01T00:00:00.000Z",endsAt:"2099-10-01T00:00:00.000Z",
    displayName:"Dư Âm của Aerin",storyHook:"Aerin vẫn nhớ lối về.",heroAssetKey:"pinoria/wish/aerin/hero/v001",regionKey:"sky-garden",
    presentation:{profileKey:"wish-reveal-v1",themeKey:"aerin-sky",backgroundAssetKey:"pinoria/wish/aerin/background/v001",vfxProfileKey:"sky-memory-v1",musicAssetKey:"pinoria/wish/aerin/music/v001"},
    pools:{offBannerMythic:[{wearableId:off}],rare:[{wearableId:rare}],common:[{wearableId:common}]},
  };
}

async function seedCatalog(){
  await db.batch([
    db.prepare(`INSERT INTO pinoria_wish_bearers(id,bearer_key,display_name,title,status,created_at,updated_at,version) VALUES(?,'aerin-founder','Aerin','Skykeeper','ACTIVE',?,?,1)`).bind(bearerId,at,at),
    db.prepare(`INSERT INTO pinoria_wearable_sets(id,set_key,bearer_id,display_name,status,created_at,updated_at,version) VALUES(?,'aerin-founder-set',?,'Aerin Founder Set','ACTIVE',?,?,1)`).bind(setId,bearerId,at,at),
    ...wishWearable(signature[0]!,"aerin-founder-head","Crown of Mist","HEADWEAR","MYTHIC",setId),
    ...wishWearable(signature[1]!,"aerin-founder-wings","Skyveil Wings","BACK","MYTHIC",setId),
    ...wishWearable(signature[2]!,"aerin-founder-outfit","Keeper Robe","OUTFIT","MYTHIC",setId),
    ...wishWearable(off,"founder-off","Windglass Wings","BACK","MYTHIC",null),
    ...wishWearable(rare,"founder-rare","Dewdrop Mantle","OUTFIT","RARE",null),
    ...wishWearable(common,"founder-common","Cloud Pin","HEADWEAR","COMMON",null),
  ]);
  await db.prepare(`INSERT INTO pinoria_bearer_resonance_unlocks(bearer_id,resonance_level,entitlement_key) VALUES(?,0,'codex:aerin:fragment-01')`).bind(bearerId).run();
}
function wishWearable(id:CanonicalId<"pinoria_wearable_item">,key:string,name:string,slot:string,rarity:string,set:string|null){
  const variantId=createCanonicalId<"pinoria_wearable_variant">();seedVariants.set(id,variantId);
  return [
    db.prepare(`INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,slot,rarity,set_id,status,created_at,updated_at,version) VALUES(?,?,?,?,?,?,'ACTIVE',?,?,1)`).bind(id,key,name,slot,rarity,set,at,at),
    db.prepare(`INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,created_at,updated_at,metadata_json,render_mode,asset_key,poster_asset_key,render_metadata_json,asset_revision,asset_checksum) VALUES(?,?,?,?,'ACTIVE',?,?,'{}','LAYER',?,NULL,?,?,?)`).bind(variantId,id,`${key}-render-v1`,`${name} Render`,at,at,`pinoria/test/${key}.png`,JSON.stringify({anchor:"CENTER",zIndex:20}),"test-v1",`sha256-${key}`),
  ];
}
async function call(request:FounderRequest){return executeFounderRequest(env,request,actor);}
function data<T>(response:Awaited<ReturnType<typeof executeFounderRequest>>):T{return(response.body as{data:T}).data;}
