import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import "./helpers/enable-legacy-person-actor-fixture-views";
import {createRequestContext} from "../src/app/request-context";
import {EnergySeedLedgerService} from "../src/modules/wish/application/energy-seed-ledger-service";
import {FounderWishBannerService} from "../src/modules/wish/application/founder-wish-banner-service";
import {PinoriaWishService} from "../src/modules/wish/application/pinoria-wish-service";
import {PinoriaWishTvRevealService} from "../src/modules/wish/application/pinoria-wish-tv-reveal-service";
import type {WishEntropy} from "../src/modules/wish/domain/wish-types";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";

const db=env.DB;
const at="2026-08-29T00:00:00.000Z";
const claimAt="2026-08-29T00:05:00.000Z";
const context=createRequestContext("development");
const centerId=createCanonicalId<"center">();
const bearerId=createCanonicalId<"pinoria_wish_bearer">();
const setId=createCanonicalId<"pinoria_wearable_set">();
const bannerId=createCanonicalId<"pinoria_wish_banner">();
const commonId=createCanonicalId<"pinoria_wearable_item">();
const presetId="019c0000-0001-7000-8000-000000000001";

class SequenceEntropy implements WishEntropy{
  #index=0;
  constructor(private readonly values:readonly number[]){}
  next(){return this.values[this.#index++]??0.99;}
}
beforeAll(async()=>{
  const signature=[
    [createCanonicalId<"pinoria_wearable_item">(),"tv-crown","Crown of Mist","HEADWEAR"],
    [createCanonicalId<"pinoria_wearable_item">(),"tv-wings","Skyveil Wings","BACK"],
    [createCanonicalId<"pinoria_wearable_item">(),"tv-robe","Keeper Robe","OUTFIT"],
  ] as const;
  const off=createCanonicalId<"pinoria_wearable_item">();
  const rare=createCanonicalId<"pinoria_wearable_item">();
  await db.batch([
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'wish-tv-center','Wish TV Center','Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId,at,at),
    db.prepare(`INSERT INTO pinoria_wish_bearers(id,bearer_key,display_name,title,status,created_at,updated_at,version) VALUES(?,'aerin-tv','Aerin','Skykeeper','ACTIVE',?,?,1)`).bind(bearerId,at,at),
    db.prepare(`INSERT INTO pinoria_wearable_sets(id,set_key,bearer_id,display_name,status,created_at,updated_at,version) VALUES(?,'aerin-tv-set',?,'Skykeeper Set','ACTIVE',?,?,1)`).bind(setId,bearerId,at,at),
    ...signature.map(([id,key,name,slot])=>wearable(id,key,name,slot,"MYTHIC",setId)),
    wearable(off,"tv-off","Windglass Wings","BACK","MYTHIC",null),
    wearable(rare,"tv-rare","Dewdrop Mantle","OUTFIT","RARE",null),
    wearable(commonId,"tv-common","Cloud Pin Frozen","HEADWEAR","COMMON",null,{layerAssetKey:"pinoria/wish/cloud-pin/v001"}),
  ]);
  await db.batch([
    renderVariant(off,"tv-off-render-v1","Windglass Wings Render"),
    renderVariant(rare,"tv-rare-render-v1","Dewdrop Mantle Render"),
    renderVariant(commonId,"tv-common-render-v1","Cloud Pin Render"),
    db.prepare(`INSERT INTO pinoria_wish_banners(id,banner_key,family_key,bearer_id,signature_set_id,rules_version,status,starts_at,ends_at,created_at,updated_at,version,display_name,story_hook,hero_asset_key,region_key,presentation_json) VALUES(?,'aerin-tv-banner','LIMITED_WARDROBE',?,?,'pinoria-wish-v1-draft','DRAFT','2026-08-01T00:00:00.000Z','2026-10-01T00:00:00.000Z',?,?,1,'Dư Âm của Aerin','Aerin vẫn nhớ lối về.','pinoria/wish/aerin/hero/v001','sky-garden',?)`).bind(bannerId,bearerId,setId,at,at,JSON.stringify({profileKey:"wish-reveal-v1",themeKey:"aerin-sky",backgroundAssetKey:"pinoria/wish/aerin/background/v001",vfxProfileKey:"sky-memory-v1",musicAssetKey:"pinoria/wish/aerin/music/v001"})),
    poolEntry(off,"OFF_BANNER"),poolEntry(rare,"RARE_POOL"),poolEntry(commonId,"COMMON_POOL"),
    db.prepare(`INSERT INTO pinoria_bearer_resonance_unlocks(bearer_id,resonance_level,entitlement_key) VALUES(?,0,'codex:aerin-tv:fragment-01')`).bind(bearerId),
  ]);
  const founder=new FounderWishBannerService(db,()=>new Date(at));
  await founder.schedule(context,bannerId,1);
  await founder.activate(context,bannerId,2);
});

function wearable(id:string,key:string,name:string,slot:string,rarity:string,setIdValue:string|null,metadata:Record<string,unknown>={}){
  return db.prepare(`INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,slot,rarity,set_id,metadata_json,status,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,'ACTIVE',?,?,1)`).bind(id,key,name,slot,rarity,setIdValue,JSON.stringify(metadata),at,at);
}
function poolEntry(wearableId:string,kind:string){
  return db.prepare(`INSERT INTO pinoria_wish_banner_pool_entries(id,banner_id,wearable_id,pool_kind,weight) VALUES(?,?,?,?,1)`).bind(createCanonicalId<"pinoria_wish_pool_entry">(),bannerId,wearableId,kind);
}
function renderVariant(wearableId:string,key:string,name:string){
  return db.prepare(`INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,created_at,updated_at,metadata_json,render_mode,asset_key,poster_asset_key,render_metadata_json,asset_revision,asset_checksum) VALUES(?,?,?,?,'ACTIVE',?,?,'{}','LAYER',?,NULL,?,?,?)`).bind(
    createCanonicalId<"pinoria_wearable_variant">(),wearableId,key,name,at,at,`pinoria/test/${key}.png`,JSON.stringify({anchor:"CENTER",zIndex:20}),"test-v1",`sha256-${key}`,
  );
}
async function learner(label:string){
  const studentProfileId=createCanonicalId<"student_profile">();
  const characterId=createCanonicalId<"pinoria_character">();
  const visitId=createCanonicalId<"student_visit">();
  await db.batch([
    db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(studentProfileId,label,at,at),
    db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)`).bind(characterId,studentProfileId,presetId,JSON.stringify({hair:"frozen-hair",face:"frozen-face",outfit:"frozen-outfit"}),at,at),
    db.prepare(`INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)`).bind(visitId,studentProfileId,centerId,at,at,at),
  ]);
  return{studentProfileId,characterId,visitId,label};
}

async function drawCommon(label:string,key:string){
  const subject=await learner(label);
  await new EnergySeedLedgerService(db,()=>new Date(at)).grant(context,{studentProfileId:subject.studentProfileId,amount:1,reason:"ATTENDANCE",referenceType:"TEST_ATTENDANCE",referenceId:`tv:${key}`});
  const result=await new PinoriaWishService(db,()=>new SequenceEntropy([0.99,0.99,0]),()=>new Date(at)).draw(context,{
    studentProfileId:subject.studentProfileId,centerId,visitId:subject.visitId,bannerId,count:1,
    idempotencyKeyHash:key.repeat(64),requestFingerprint:(key==="a"?"b":"c").repeat(64),
  });
  return{...subject,result};
}
describe("Pinoria Wish TV reveal relay",()=>{
  it("freezes learner, character, banner, and item presentation without private economy or RNG",async()=>{
    const drawn=await drawCommon("Frozen Learner","a");
    await db.batch([
      db.prepare(`UPDATE student_profiles SET display_name='Changed Learner',updated_at=?,version=version+1 WHERE id=?`).bind(claimAt,drawn.studentProfileId),
      db.prepare(`UPDATE pinoria_characters SET config_json=?,updated_at=?,version=version+1 WHERE id=?`).bind(JSON.stringify({hair:"changed-hair",face:"changed-face",outfit:"changed-outfit"}),claimAt,drawn.characterId),
      db.prepare(`UPDATE pinoria_wearable_items SET display_name='Changed Cloud Pin',updated_at=?,version=version+1 WHERE id=?`).bind(claimAt,commonId),
    ]);
    const relay=new PinoriaWishTvRevealService(db,()=>new Date(claimAt));
    const first=await relay.claim(centerId),reconnect=await relay.claim(centerId);
    expect(first).not.toBeNull();expect(reconnect).toEqual(first);
    expect(first?.reveal).toMatchObject({centerId,visitId:drawn.visitId,subject:{studentProfileId:drawn.studentProfileId,displayName:"Frozen Learner",character:{id:drawn.characterId,config:{hair:"frozen-hair"}}},banner:{displayName:"Dư Âm của Aerin",experience:{profileKey:"wish-reveal-v1",themeKey:"aerin-sky",vfxProfileKey:"sky-memory-v1"},bearer:{displayName:"Aerin"}}});
    expect(first?.reveal.pulls).toHaveLength(1);
    expect(first?.reveal.pulls[0]).toMatchObject({rarity:"COMMON",revealKind:"WEARABLE",wearables:[{id:commonId,displayName:"Cloud Pin Frozen",layerAssetKey:"pinoria/wish/cloud-pin/v001"}]});
    const serialized=JSON.stringify(first?.reveal);
    for(const forbidden of ["energySeed","balance","pity","rarityRoll","featuredRoll","rewardRoll","audit","echo"]){
      expect(serialized.toLowerCase()).not.toContain(forbidden.toLowerCase());
    }
    const completed=await relay.complete(centerId,first!.reveal.revealId as CanonicalId<"pinoria_wish_outbox_event">);
    const replay=await relay.complete(centerId,first!.reveal.revealId as CanonicalId<"pinoria_wish_outbox_event">);
    expect(replay).toEqual(completed);
    expect(await relay.claim(centerId)).toBeNull();
  });

  it("keeps exactly one active reveal per Center and advances FIFO only after completion",async()=>{
    const firstDraw=await drawCommon("Queue One","d");
    const secondDraw=await drawCommon("Queue Two","e");
    const relay=new PinoriaWishTvRevealService(db,()=>new Date(claimAt));
    const [claimA,claimB]=await Promise.all([relay.claim(centerId),relay.claim(centerId)]);
    expect(claimA?.reveal.revealId).toBe(claimB?.reveal.revealId);
    expect(claimA?.reveal.drawId).toBe(firstDraw.result.drawId);
    expect(claimA?.reveal.drawId).not.toBe(secondDraw.result.drawId);
    await relay.complete(centerId,claimA!.reveal.revealId as CanonicalId<"pinoria_wish_outbox_event">);
    const next=await relay.claim(centerId);
    expect(next?.reveal.drawId).toBe(secondDraw.result.drawId);
    expect(next?.reveal.subject.displayName).toBe("Queue Two");
    await relay.complete(centerId,next!.reveal.revealId as CanonicalId<"pinoria_wish_outbox_event">);
    expect(await relay.claim(centerId)).toBeNull();
  });
});
