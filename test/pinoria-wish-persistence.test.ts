import { env } from "cloudflare:test";
import { canonicalStudentFixtureStatements } from "./helpers/canonical-person-actor-fixtures";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { EnergySeedLedgerService } from "../src/modules/wish/application/energy-seed-ledger-service";
import { FounderWishBannerService } from "../src/modules/wish/application/founder-wish-banner-service";
import { PinoriaWishService } from "../src/modules/wish/application/pinoria-wish-service";
import { PinoriaTvPresentationService } from "../src/modules/pinoria/application/pinoria-tv-presentation-service";
import type { WishEntropy } from "../src/modules/wish/domain/wish-types";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const at = "2026-08-29T00:00:00.000Z";
const context = createRequestContext("development");
const bearerId = createCanonicalId<"pinoria_wish_bearer">();
const setId = createCanonicalId<"pinoria_wearable_set">();
const bannerId = createCanonicalId<"pinoria_wish_banner">();
const centerId = createCanonicalId<"center">();
const visitByStudent = new Map<string,CanonicalId<"student_visit">>();
const presetId = "019c0000-0001-7000-8000-000000000001";
const signature = {
  headwear: createCanonicalId<"pinoria_wearable_item">(),
  wings: createCanonicalId<"pinoria_wearable_item">(),
  outfit: createCanonicalId<"pinoria_wearable_item">(),
};
const pool = {
  mythic: createCanonicalId<"pinoria_wearable_item">(),
  rare: createCanonicalId<"pinoria_wearable_item">(),
  common: createCanonicalId<"pinoria_wearable_item">(),
  commonVariant: createCanonicalId<"pinoria_wearable_variant">(),
};

class SequenceEntropy implements WishEntropy {
  #index = 0;
  constructor(private readonly values: readonly number[]) {}
  next(): number {
    const value = this.values[this.#index] ?? 0.99;
    this.#index += 1;
    return value;
  }
}

beforeAll(async () => {
  await db.batch([
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'wish-test-center','Wish Test Center','Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId,at,at),
    db.prepare(`INSERT INTO pinoria_wish_bearers(id,bearer_key,display_name,title,status,created_at,updated_at,version)
      VALUES(?,'aerin-test','Aerin','Skykeeper','ACTIVE',?,?,1)`).bind(bearerId,at,at),
    db.prepare(`INSERT INTO pinoria_wearable_sets(id,set_key,bearer_id,display_name,status,created_at,updated_at,version)
      VALUES(?,'aerin-test-set',?,'Aerin Test Set','ACTIVE',?,?,1)`).bind(setId,bearerId,at,at),
    wearable(signature.headwear,"aerin-test-headwear","HEADWEAR","MYTHIC",setId),
    wearable(signature.wings,"aerin-test-wings","BACK","MYTHIC",setId),
    wearable(signature.outfit,"aerin-test-outfit","OUTFIT","MYTHIC",setId),
    wearable(pool.mythic,"wish-test-mythic","BACK","MYTHIC",null),
    wearable(pool.rare,"wish-test-rare","OUTFIT","RARE",null),
    wearable(pool.common,"wish-test-common","HEADWEAR","COMMON",null),
  ]);
  await db.batch([
    renderVariant(createCanonicalId<"pinoria_wearable_variant">(),pool.mythic,"wish-test-mythic-v1","Mythic Variant"),
    renderVariant(createCanonicalId<"pinoria_wearable_variant">(),pool.rare,"wish-test-rare-v1","Rare Variant"),
    renderVariant(pool.commonVariant,pool.common,"wish-test-common-v1","Common Variant"),
    db.prepare(`INSERT INTO pinoria_wish_banners(
      id,banner_key,family_key,bearer_id,signature_set_id,rules_version,status,starts_at,ends_at,
      created_at,updated_at,version,display_name,story_hook,hero_asset_key,region_key
    ) VALUES(?,'aerin-test-banner','LIMITED_WARDROBE',?,?,'pinoria-wish-v1-draft','DRAFT',?,?,?,?,1,?,?,?,?)`)
      .bind(bannerId,bearerId,setId,"2026-08-01T00:00:00.000Z","2026-10-01T00:00:00.000Z",at,at,
        "Dư Âm của Aerin","Aerin vẫn nhớ lối về.","pinoria/wish/aerin/hero/v001","sky-garden"),
    poolEntry(pool.mythic,"OFF_BANNER"),
    poolEntry(pool.rare,"RARE_POOL"),
    poolEntry(pool.common,"COMMON_POOL"),
    db.prepare(`INSERT INTO pinoria_bearer_resonance_unlocks(bearer_id,resonance_level,entitlement_key)
      VALUES(?,0,'codex:aerin-test:fragment-01')`).bind(bearerId),
  ]);
  const founderWish=new FounderWishBannerService(db,()=>new Date(at));
  await founderWish.schedule(context,bannerId,1);
  await founderWish.activate(context,bannerId,2);
});

function wearable(id:string,key:string,slot:string,rarity:string,set:string|null) {
  return db.prepare(`INSERT INTO pinoria_wearable_items(
    id,wearable_key,display_name,slot,rarity,set_id,status,created_at,updated_at,version
  ) VALUES(?,?,?,?,?,?,'ACTIVE',?,?,1)`).bind(id,key,key,slot,rarity,set,at,at);
}

function poolEntry(wearableId:string,kind:string) {
  return db.prepare(`INSERT INTO pinoria_wish_banner_pool_entries(id,banner_id,wearable_id,pool_kind,weight)
    VALUES(?,?,?,?,1)`).bind(createCanonicalId<"pinoria_wish_pool_entry">(),bannerId,wearableId,kind);
}

function renderVariant(id:string,wearableId:string,key:string,name:string) {
  return db.prepare(`INSERT INTO pinoria_wearable_variants(
    id,wearable_id,variant_key,display_name,status,created_at,updated_at,metadata_json,render_mode,asset_key,poster_asset_key,render_metadata_json,asset_revision,asset_checksum
  ) VALUES(?,?,?,?,'ACTIVE',?,?,'{}','LAYER',?,NULL,?,?,?)`).bind(
    id,wearableId,key,name,at,at,`pinoria/test/${key}.png`,JSON.stringify({anchor:"CENTER",zIndex:20}),"test-v1",`sha256-${key}`,
  );
}

async function student(label:string): Promise<CanonicalId<"student_profile">> {
  const id=createCanonicalId<"student_profile">();
  await db.batch(canonicalStudentFixtureStatements(db,{
    studentProfileId:id, fullName:label, birthYear:2018, birthPrecision:"YEAR_ONLY", createdAt:at,
  }).statements);
  const characterId=createCanonicalId<"pinoria_character">(),visitId=createCanonicalId<"student_visit">();
  await db.batch([
    db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)`).bind(characterId,id,presetId,JSON.stringify({hair:"hair",face:"face",outfit:"outfit"}),at,at),
    db.prepare(`INSERT INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,1)`).bind(visitId,id,centerId,at,at,at),
  ]);
  visitByStudent.set(id,visitId);
  return id;
}

function wish(values:readonly number[]) {
  return new PinoriaWishService(db,()=>new SequenceEntropy(values),()=>new Date(at));
}

function wishBeforeFirstBatch(values:readonly number[],before:()=>Promise<void>) {
  let pending=true;
  const racingDb={
    prepare:db.prepare.bind(db),
    batch:async(statements:D1PreparedStatement[])=>{if(pending){pending=false;await before();}return db.batch(statements);},
  } as unknown as D1Database;
  return new PinoriaWishService(racingDb,()=>new SequenceEntropy(values),()=>new Date(at));
}

async function grant(studentProfileId:CanonicalId<"student_profile">,amount:number,referenceId:string) {
  return new EnergySeedLedgerService(db,()=>new Date(at)).grant(context,{
    studentProfileId,amount,reason:"ATTENDANCE",referenceType:"TEST_ATTENDANCE",referenceId,
  });
}

function input(studentProfileId:CanonicalId<"student_profile">,key:string,fingerprint:string,count:1|5=1) {
  const visitId=visitByStudent.get(studentProfileId);if(!visitId)throw new Error("missing Wish test Visit");
  return {studentProfileId,centerId,visitId,bannerId,count,idempotencyKeyHash:key.repeat(64),requestFingerprint:fingerprint.repeat(64)};
}

describe("Pinoria Wish persistence",()=>{
  it("grants earned Energy Seeds idempotently by source reference",async()=>{
    const learner=await student("Wish Earn Learner");
    const seeds=new EnergySeedLedgerService(db,()=>new Date(at));
    const request={studentProfileId:learner,amount:3,reason:"ATTENDANCE" as const,referenceType:"ATTENDANCE",referenceId:"visit-1"};
    const first=await seeds.grant(context,request),replay=await seeds.grant(context,request);
    expect(replay).toEqual(first);
    expect(first.balanceAfter).toBe(3);
    const wallet=await db.prepare(`SELECT balance FROM pinoria_resource_wallets
      WHERE student_profile_id=? AND resource_type='ENERGY_SEED'`).bind(learner).first<{balance:number}>();
    const count=await db.prepare(`SELECT count(*) total FROM pinoria_resource_ledger
      WHERE student_profile_id=? AND reason='ATTENDANCE'`).bind(learner).first<{total:number}>();
    expect(wallet?.balance).toBe(3);expect(count?.total).toBe(1);
    await expect(seeds.grant(context,{...request,amount:4})).rejects.toMatchObject({code:"PINORIA_WISH_IDEMPOTENCY_CONFLICT"});
  });

  it("commits a draw atomically and replays without spending twice",async()=>{
    const learner=await student("Wish Replay Learner");
    await grant(learner,5,"replay-seeds");
    const command=input(learner,"a","b");
    const service=wish([0.99,0.99,0]);
    const first=await service.draw(context,command),replay=await service.draw(context,command);
    expect(replay.drawId).toBe(first.drawId);
    expect(first.balanceAfter).toBe(4);
    expect(first.draw.pulls[0]).toMatchObject({rarity:"COMMON",source:"COMMON_POOL"});

    const wallet=await db.prepare(`SELECT balance FROM pinoria_resource_wallets
      WHERE student_profile_id=? AND resource_type='ENERGY_SEED'`).bind(learner).first<{balance:number}>();
    const draws=await db.prepare(`SELECT count(*) total FROM pinoria_wish_draws WHERE student_profile_id=?`)
      .bind(learner).first<{total:number}>();
    const debits=await db.prepare(`SELECT count(*) total FROM pinoria_resource_ledger
      WHERE student_profile_id=? AND reason='WISH_DRAW'`).bind(learner).first<{total:number}>();
    expect(wallet?.balance).toBe(4);expect(draws?.total).toBe(1);expect(debits?.total).toBe(1);
  });

  it("rejects idempotency-key reuse with a different fingerprint",async()=>{
    const learner=await student("Wish Fingerprint Learner");
    await grant(learner,2,"fingerprint-seeds");
    const service=wish([0.99,0.99,0]);
    await service.draw(context,input(learner,"c","d"));
    await expect(service.draw(context,input(learner,"c","e")))
      .rejects.toMatchObject({code:"PINORIA_WISH_IDEMPOTENCY_CONFLICT"});
    const wallet=await db.prepare(`SELECT balance FROM pinoria_resource_wallets
      WHERE student_profile_id=? AND resource_type='ENERGY_SEED'`).bind(learner).first<{balance:number}>();
    expect(wallet?.balance).toBe(1);
  });

  it("persists featured C0 ownership and bearer entitlement",async()=>{
    const learner=await student("Wish Featured Learner");
    await grant(learner,1,"featured-seeds");
    const result=await wish([0,0,0.99,0]).draw(context,input(learner,"f","1"));
    expect(result.draw.pulls[0]).toMatchObject({rarity:"MYTHIC",source:"FEATURED",resonanceAfter:0});
    const resonance=await db.prepare(`SELECT resonance_level FROM pinoria_bearer_resonance
      WHERE student_profile_id=? AND bearer_id=?`).bind(learner,bearerId).first<{resonance_level:number}>();
    const owned=await db.prepare(`SELECT count(*) total FROM pinoria_student_wearables WHERE student_profile_id=?`)
      .bind(learner).first<{total:number}>();
    const entitlements=await db.prepare(`SELECT count(*) total FROM pinoria_student_bearer_entitlements WHERE student_profile_id=?`)
      .bind(learner).first<{total:number}>();
    expect(resonance?.resonance_level).toBe(0);expect(owned?.total).toBe(1);expect(entitlements?.total).toBe(1);
  });

  it("persists duplicate progression from wearable to variant to Echo",async()=>{
    const learner=await student("Wish Echo Learner");
    await grant(learner,3,"echo-seeds");
    await wish([0.99,0.99,0]).draw(context,input(learner,"2","3"));
    await wish([0.99,0.99,0]).draw(context,input(learner,"4","5"));
    const third=await wish([0.99,0.99,0]).draw(context,input(learner,"6","7"));
    expect(third.draw.pulls[0]?.grants.echo.common).toBe(1);

    const owned=await db.prepare(`SELECT count(*) total FROM pinoria_student_wearables
      WHERE student_profile_id=? AND wearable_id=?`).bind(learner,pool.common).first<{total:number}>();
    const variant=await db.prepare(`SELECT count(*) total FROM pinoria_student_wearable_variants
      WHERE student_profile_id=? AND variant_id=?`).bind(learner,pool.commonVariant).first<{total:number}>();
    const echo=await db.prepare(`SELECT balance FROM pinoria_resource_wallets
      WHERE student_profile_id=? AND resource_type='ECHO_COMMON'`).bind(learner).first<{balance:number}>();
    const echoLedger=await db.prepare(`SELECT count(*) total FROM pinoria_resource_ledger
      WHERE student_profile_id=? AND resource_type='ECHO_COMMON' AND reason='WISH_DUPLICATE'`)
      .bind(learner).first<{total:number}>();
    expect(owned?.total).toBe(1);expect(variant?.total).toBe(1);expect(echo?.balance).toBe(1);expect(echoLedger?.total).toBe(1);
  });

  it("treats a manually granted variant as existing wearable possession for duplicate conversion",async()=>{
    const learner=await student("Wish Manual Wardrobe Learner");
    const actor=createCanonicalId<"access_user">();
    await db.batch([
      db.prepare(`UPDATE pinoria_wearable_variants SET metadata_json='{"wardrobeMvpGrantable":true}' WHERE id=?`).bind(pool.commonVariant),
      db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(actor,at,at),
      db.prepare(`INSERT INTO pinoria_manual_wearable_variant_grants(student_profile_id,variant_id,acquisition_provenance,source_reference,granted_by_user_id,granted_at,wardrobe_version_before) VALUES(?,?,'STAFF_GRANT','wish-manual-reconcile',?,?,0)`).bind(learner,pool.commonVariant,actor,at),
      db.prepare(`INSERT INTO pinoria_wardrobe_state(student_profile_id,version,created_at,updated_at) VALUES(?,1,?,?)`).bind(learner,at,at),
    ]);
    await grant(learner,1,"manual-reconcile-seed");

    const result=await wish([0.99,0.99,0]).draw(context,input(learner,"e","8"));
    expect(result.draw.pulls[0]?.grants.echo.common).toBe(1);

    const wishWearable=await db.prepare(`SELECT count(*) total FROM pinoria_student_wearables WHERE student_profile_id=? AND wearable_id=?`)
      .bind(learner,pool.common).first<{total:number}>();
    const wishVariant=await db.prepare(`SELECT count(*) total FROM pinoria_student_wearable_variants WHERE student_profile_id=? AND variant_id=?`)
      .bind(learner,pool.commonVariant).first<{total:number}>();
    const manualVariant=await db.prepare(`SELECT count(*) total FROM pinoria_manual_wearable_variant_grants WHERE student_profile_id=? AND variant_id=?`)
      .bind(learner,pool.commonVariant).first<{total:number}>();
    const echo=await db.prepare(`SELECT balance FROM pinoria_resource_wallets WHERE student_profile_id=? AND resource_type='ECHO_COMMON'`)
      .bind(learner).first<{balance:number}>();
    expect(wishWearable?.total).toBe(0);
    expect(wishVariant?.total).toBe(0);
    expect(manualVariant?.total).toBe(1);
    expect(echo?.balance).toBe(1);
  });

  it("maps a concurrent manual-variant grant against Wish ownership to a stable state conflict",async()=>{
    const learner=await student("Wish Wardrobe Race Learner"),actor=createCanonicalId<"access_user">();
    await db.batch([
      db.prepare(`UPDATE pinoria_wearable_variants SET metadata_json='{"wardrobeMvpGrantable":true}' WHERE id=?`).bind(pool.commonVariant),
      db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(actor,at,at),
    ]);
    await grant(learner,2,"wardrobe-race-seed");
    await wish([0.99,0.99,0]).draw(context,input(learner,"0","9"));
    const service=wishBeforeFirstBatch([0.99,0.99,0],async()=>{
      await db.prepare(`INSERT INTO pinoria_manual_wearable_variant_grants(student_profile_id,variant_id,acquisition_provenance,source_reference,granted_by_user_id,granted_at,wardrobe_version_before) VALUES(?,?,'STAFF_GRANT','wish-race-grant',?,?,1)`).bind(learner,pool.commonVariant,actor,at).run();
    });
    await expect(service.draw(context,input(learner,"1","b"))).rejects.toMatchObject({code:"PINORIA_WISH_STATE_CONFLICT"});
    const wallet=await db.prepare(`SELECT balance FROM pinoria_resource_wallets WHERE student_profile_id=? AND resource_type='ENERGY_SEED'`).bind(learner).first<{balance:number}>();
    const draws=await db.prepare(`SELECT count(*) total FROM pinoria_wish_draws WHERE student_profile_id=?`).bind(learner).first<{total:number}>();
    expect(wallet?.balance).toBe(1);expect(draws?.total).toBe(1);
  });

  it("writes a reveal outbox projection without pity, RNG audit, or balances",async()=>{
    const learner=await student("Wish Outbox Learner");
    await grant(learner,1,"outbox-seeds");
    const result=await wish([0.99,0.99,0]).draw(context,input(learner,"8","9"));
    const outbox=await db.prepare(`SELECT payload_json FROM pinoria_wish_outbox_events WHERE draw_id=?`)
      .bind(result.drawId).first<{payload_json:string}>();
    expect(outbox?.payload_json).toContain('"rarity":"COMMON"');
    expect(outbox?.payload_json).not.toMatch(/pity|audit|balance|echo/i);
  });

  it("operator WISH close atomically completes the mirrored outbox, receipt, and audit",async()=>{
    const learner=await student("Wish Operator Close Learner");
    await grant(learner,1,"operator-close-seed");
    const drawn=await wish([0.99,0.99,0]).draw(context,{...input(learner,"e","f"),idempotencyKeyHash:crypto.randomUUID().replaceAll("-","").repeat(2)});
    const outbox=await db.prepare("SELECT id,published_at,completed_at FROM pinoria_wish_outbox_events WHERE draw_id=?")
      .bind(drawn.drawId).first<{id:string;published_at:string|null;completed_at:string|null}>();
    expect(outbox?.published_at).toBeNull();
    const operator=new PinoriaTvPresentationService(db,()=>new Date("2026-08-30T02:00:00.000Z"));
    let active=await operator.claim(centerId);
    for(let step=0;step<60&&active&&active.id!==outbox?.id;step++){
      await operator.complete(centerId,active.id);
      active=await operator.claim(centerId);
    }
    expect(active?.id).toBe(outbox?.id);
    const closed=await operator.closeWithReceipt(context,centerId,active!.id,active!.claimedAt,"1".repeat(64),"2".repeat(64));
    expect(closed.presentationId).toBe(active!.id);
    expect(await operator.closeWithReceipt(context,centerId,active!.id,active!.claimedAt,"1".repeat(64),"2".repeat(64))).toEqual(closed);
    const [tv,mirror]=await db.batch([
      db.prepare("SELECT completed_at FROM pinoria_tv_presentation_events WHERE id=?").bind(active!.id),
      db.prepare("SELECT completed_at,published_at FROM pinoria_wish_outbox_events WHERE id=?").bind(active!.id),
    ]);
    expect((tv!.results[0] as {completed_at:string}).completed_at).toBe(closed.completedAt);
    expect((mirror!.results[0] as {completed_at:string}).completed_at).toBe(closed.completedAt);
    expect((mirror!.results[0] as {published_at:string}).published_at).toBe(active!.claimedAt);
    const receipts=await db.prepare("SELECT COUNT(*) AS total FROM command_receipts WHERE command_scope='pinoria.presentation.close' AND subject_id=?").bind(active!.id).first<{total:number}>();
    expect(receipts?.total).toBe(1);
    const audits=await db.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE action='PINORIA_PRESENTATION_OPERATOR_CLOSED' AND subject_id=?").bind(centerId).first<{total:number}>();
    expect(audits?.total).toBeGreaterThan(0);
  });
  it("serializes concurrent draws against one Energy Seed",async()=>{
    const learner=await student("Wish Race Learner");
    await grant(learner,1,"race-seeds");
    const first=wish([0.99,0.99,0]).draw(context,input(learner,"a","0"));
    const second=wish([0.99,0.99,0]).draw(context,input(learner,"b","1"));
    const settled=await Promise.allSettled([first,second]);
    expect(settled.filter((item)=>item.status==="fulfilled")).toHaveLength(1);
    expect(settled.filter((item)=>item.status==="rejected")).toHaveLength(1);
    const wallet=await db.prepare(`SELECT balance FROM pinoria_resource_wallets
      WHERE student_profile_id=? AND resource_type='ENERGY_SEED'`).bind(learner).first<{balance:number}>();
    const draws=await db.prepare(`SELECT count(*) total FROM pinoria_wish_draws WHERE student_profile_id=?`)
      .bind(learner).first<{total:number}>();
    expect(wallet?.balance).toBe(0);expect(draws?.total).toBe(1);
  });

  it("persists Gieo x5 as five sequential pull results in one draw",async()=>{
    const learner=await student("Wish Five Learner");
    await grant(learner,5,"five-seeds");
    const result=await wish(new Array(20).fill(0.99)).draw(context,input(learner,"d","3",5));
    expect(result.draw.pulls).toHaveLength(5);expect(result.balanceAfter).toBe(0);
    const pulls=await db.prepare(`SELECT count(*) total FROM pinoria_wish_pull_results WHERE draw_id=?`)
      .bind(result.drawId).first<{total:number}>();
    const draws=await db.prepare(`SELECT count(*) total FROM pinoria_wish_draws WHERE id=?`)
      .bind(result.drawId).first<{total:number}>();
    expect(pulls?.total).toBe(5);expect(draws?.total).toBe(1);
  });
});
