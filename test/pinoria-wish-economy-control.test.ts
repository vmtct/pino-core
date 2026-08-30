import {env} from "cloudflare:test";
import {describe,expect,it} from "vitest";
import type {FounderActorContext} from "../src/app/request-context";
import {loadWishRules} from "../src/modules/wish/application/wish-rules-registry";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {executeFounderRequest,type FounderRequest} from "../src/transport/founder/founder-transport";

const db=env.DB,actor:FounderActorContext={actorType:"founder",subject:"wish-economy-test",email:"founder@pino.invalid"};
const definition={
  rareBaseRate:0.2,rareHardPity:4,mythicBaseRate:0.03,mythicSoftPity:7,mythicHardPity:10,
  mythicRateByPity:[{pity:7,rate:0.12},{pity:8,rate:0.28},{pity:9,rate:0.6},{pity:10,rate:1}],
  featuredMythicRate:0.55,perfectMemoryRate:0.1,echoByRarity:{COMMON:1,RARE:4,MYTHIC:15},
};

describe("Pinoria Wish economy control",()=>{
  it("seeds the current baseline as an immutable published rule",async()=>{
    const response=await call({method:"GET",path:"pinoria/wish/rules"});
    expect(response.status).toBe(200);
    const rules=data<Array<{key:string;status:string;definitionHash:string|null}>>(response);
    expect(rules).toContainEqual(expect.objectContaining({key:"pinoria-wish-v1-draft",status:"PUBLISHED",definitionHash:"6c98d87f4eac7399acb7372252900afc5e30aacb158eb341f615e3ab725e739d"}));
    const loaded=await loadWishRules(db,"pinoria-wish-v1-draft");
    expect(loaded).toMatchObject({rareHardPity:5,mythicSoftPity:12,mythicHardPity:16,featuredMythicRate:0.5});
  });

  it("drafts, simulates and publishes a new immutable economy version",async()=>{
    const created=await call({method:"POST",path:"pinoria/wish/rules",body:{key:"pinoria-wish-economy-test-a",displayName:"Economy Test A",definition}});
    expect(created.status).toBe(201);
    const draft=data<{id:CanonicalId<"pinoria_wish_rule">;status:string;version:number}>(created);
    expect(draft).toMatchObject({status:"DRAFT",version:1});
    const simulation=data<{simulation:{pullCount:number;counts:{mythic:number};effectiveRates:{mythic:number};mythicPityHistogram:Record<string,number>}}>(await call({method:"POST",path:`pinoria/wish/rules/${draft.id}/simulate`,body:{pullCount:20_000,seed:42}}));
    expect(simulation.simulation.pullCount).toBe(20_000);
    expect(simulation.simulation.counts.mythic).toBeGreaterThan(0);
    expect(simulation.simulation.effectiveRates.mythic).toBeGreaterThan(0.03);
    expect(Math.max(...Object.keys(simulation.simulation.mythicPityHistogram).map(Number))).toBeLessThanOrEqual(10);
    const published=await call({method:"POST",path:`pinoria/wish/rules/${draft.id}/publish`,body:{expectedVersion:1}});
    expect(data<Record<string,unknown>>(published)).toMatchObject({status:"PUBLISHED",version:2});
    const persisted=await loadWishRules(db,"pinoria-wish-economy-test-a");
    expect(persisted).toMatchObject({rareHardPity:4,mythicHardPity:10,featuredMythicRate:0.55});
    const update=await call({method:"PATCH",path:`pinoria/wish/rules/${draft.id}`,body:{expectedVersion:2,displayName:"mutated",definition}});
    expect(update).toMatchObject({status:409,body:{error:{code:"PINORIA_WISH_RULE_INVALID_STATE"}}});
    await expect(db.prepare(`UPDATE pinoria_wish_rule_versions SET definition_json='{}',version=version+1 WHERE id=?`).bind(draft.id).run()).rejects.toThrow(/PINORIA_WISH_RULE_IMMUTABLE/);
  });

  it("blocks rule retirement while a published release phase references it",async()=>{
    const draft=data<{id:CanonicalId<"pinoria_wish_rule">}>(await call({method:"POST",path:"pinoria/wish/rules",body:{key:"pinoria-wish-economy-phase-guard",displayName:"Economy Phase Guard",definition}}));
    const published=data<{version:number}>(await call({method:"POST",path:`pinoria/wish/rules/${draft.id}/publish`,body:{expectedVersion:1}}));
    expect(published.version).toBe(2);
    const phase=data<{id:CanonicalId<"pinoria_wish_release_phase">;version:number}>(await call({method:"POST",path:"pinoria/wish/release-phases",body:{phaseKey:"economy-phase-guard",familyKey:"PHASE_GUARD_TEST",startsAt:"2026-09-01T00:00:00.000Z",endsAt:"2026-09-15T00:00:00.000Z",rulesVersion:"pinoria-wish-economy-phase-guard",maxFeaturedSlots:1}}));
    expect(phase.version).toBe(1);
    const phasePublished=await call({method:"POST",path:`pinoria/wish/release-phases/${phase.id}/publish`,body:{expectedVersion:1}});
    expect(data<Record<string,unknown>>(phasePublished)).toMatchObject({status:"PUBLISHED",version:2});
    const retire=await call({method:"POST",path:`pinoria/wish/rules/${draft.id}/retire`,body:{expectedVersion:2}});
    expect(retire).toMatchObject({status:409,body:{error:{code:"PINORIA_WISH_RULE_IN_USE"}}});
  });
  it("allows banners to bind only published rules and blocks retirement while referenced",async()=>{
    const draft=data<{id:CanonicalId<"pinoria_wish_rule">}>(await call({method:"POST",path:"pinoria/wish/rules",body:{key:"pinoria-wish-economy-test-b",displayName:"Economy Test B",definition}}));
    await seedCatalog("economy-b");
    const unpublished=await call({method:"POST",path:"pinoria/wish/banners",body:bannerBody("economy-unpublished","pinoria-wish-economy-test-b")});
    expect(unpublished).toMatchObject({status:409,body:{error:{code:"PINORIA_WISH_RULES_UNSUPPORTED"}}});
    const published=data<{version:number}>(await call({method:"POST",path:`pinoria/wish/rules/${draft.id}/publish`,body:{expectedVersion:1}}));
    expect(published.version).toBe(2);
    const banner=await call({method:"POST",path:"pinoria/wish/banners",body:bannerBody("economy-published","pinoria-wish-economy-test-b")});
    expect(banner.status).toBe(201);
    const retire=await call({method:"POST",path:`pinoria/wish/rules/${draft.id}/retire`,body:{expectedVersion:2}});
    expect(retire).toMatchObject({status:409,body:{error:{code:"PINORIA_WISH_RULE_IN_USE"}}});
  });
});

let bearerId:CanonicalId<"pinoria_wish_bearer">,setId:CanonicalId<"pinoria_wearable_set">;
let offId:CanonicalId<"pinoria_wearable_item">,rareId:CanonicalId<"pinoria_wearable_item">,commonId:CanonicalId<"pinoria_wearable_item">;
async function seedCatalog(prefix:string){
  const at="2026-08-30T01:00:00.000Z";bearerId=createCanonicalId<"pinoria_wish_bearer">();setId=createCanonicalId<"pinoria_wearable_set">();
  const head=createCanonicalId<"pinoria_wearable_item">(),wings=createCanonicalId<"pinoria_wearable_item">(),outfit=createCanonicalId<"pinoria_wearable_item">();offId=createCanonicalId<"pinoria_wearable_item">();rareId=createCanonicalId<"pinoria_wearable_item">();commonId=createCanonicalId<"pinoria_wearable_item">();
  await db.batch([
    db.prepare(`INSERT INTO pinoria_wish_bearers(id,bearer_key,display_name,title,status,created_at,updated_at,version) VALUES(?,?,?,'Keeper','ACTIVE',?,?,1)`).bind(bearerId,`${prefix}-bearer`,`${prefix} Bearer`,at,at),
    db.prepare(`INSERT INTO pinoria_wearable_sets(id,set_key,bearer_id,display_name,status,created_at,updated_at,version) VALUES(?,?,?,?,'ACTIVE',?,?,1)`).bind(setId,`${prefix}-set`,bearerId,`${prefix} Set`,at,at),
    wearable(head,`${prefix}-head`,"HEADWEAR","MYTHIC",setId,at),wearable(wings,`${prefix}-wings`,"WINGS","MYTHIC",setId,at),wearable(outfit,`${prefix}-outfit`,"OUTFIT","MYTHIC",setId,at),
    wearable(offId,`${prefix}-off`,"HEADWEAR","MYTHIC",null,at),wearable(rareId,`${prefix}-rare`,"OUTFIT","RARE",null,at),wearable(commonId,`${prefix}-common`,"WINGS","COMMON",null,at),
  ]);
}
function wearable(id:string,key:string,slot:string,rarity:string,set:string|null,at:string){return db.prepare(`INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,slot,rarity,set_id,status,created_at,updated_at,version) VALUES(?,?,?, ?,?,?, 'ACTIVE',?,?,1)`).bind(id,key,key,slot,rarity,set,at,at);}
function bannerBody(key:string,rulesVersion:string){return{bannerKey:key,familyKey:"ECONOMY_TEST",bearerId,signatureSetId:setId,rulesVersion,startsAt:"2026-08-01T00:00:00.000Z",endsAt:"2026-10-01T00:00:00.000Z",displayName:key,storyHook:"Economy test",heroAssetKey:"pinoria/test/hero",regionKey:"test",presentation:{profileKey:"wish-reveal-v1",themeKey:"test",backgroundAssetKey:null,vfxProfileKey:null,musicAssetKey:null},pools:{offBannerMythic:[{wearableId:offId}],rare:[{wearableId:rareId}],common:[{wearableId:commonId}]}};}
async function call(request:FounderRequest){return executeFounderRequest(env,request,actor);}
function data<T>(response:Awaited<ReturnType<typeof executeFounderRequest>>):T{return(response.body as{data:T}).data;}
