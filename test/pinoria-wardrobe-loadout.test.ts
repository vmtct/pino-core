import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {PinoriaHouseService} from "../src/modules/pinoria/application/pinoria-house-service";
import {PinoriaPresenceService} from "../src/modules/pinoria/application/pinoria-presence-service";
import {PinoriaWardrobeService} from "../src/modules/pinoria/application/pinoria-wardrobe-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";

const db=env.DB,at="2026-08-31T13:00:00.000Z",context={...createRequestContext("development"),actor:{actorType:"user" as const,actorId:createCanonicalId<"access_user">(),subject:"wardrobe-test",email:"wardrobe@test.invalid"}};
const centerId=createCanonicalId<"center">(),presetId="019c0000-0001-7000-8000-000000000001";
const variants={hair:createCanonicalId<"pinoria_wearable_variant">(),face:createCanonicalId<"pinoria_wearable_variant">(),headwear:createCanonicalId<"pinoria_wearable_variant">(),outfit:createCanonicalId<"pinoria_wearable_variant">(),back:createCanonicalId<"pinoria_wearable_variant">(),unownedBack:createCanonicalId<"pinoria_wearable_variant">(),unconfigured:createCanonicalId<"pinoria_wearable_variant">(),rare:createCanonicalId<"pinoria_wearable_variant">(),mythic:createCanonicalId<"pinoria_wearable_variant">(),auraBack:createCanonicalId<"pinoria_wearable_variant">(),auraGround:createCanonicalId<"pinoria_wearable_variant">(),pathMark:createCanonicalId<"pinoria_wearable_variant">()};

beforeAll(async()=>{
  await db.batch([
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(context.actor.actorId,at,at),
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'wardrobe-test-center','Wardrobe Test Center','Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId,at,at),
    ...wearable(variants.hair,"wardrobe-hair","HEAD/HAIR","COMMON"),
    ...wearable(variants.face,"wardrobe-face","FACE","COMMON"),
    ...wearable(variants.headwear,"wardrobe-headwear","HEADWEAR","COMMON"),
    ...wearable(variants.outfit,"wardrobe-outfit","OUTFIT","COMMON"),
    ...wearable(variants.back,"wardrobe-back","BACK","COMMON"),
    ...wearable(variants.unownedBack,"wardrobe-unowned-back","BACK","COMMON"),
    ...wearable(variants.unconfigured,"wardrobe-unconfigured","HEADWEAR","COMMON",false),
    ...wearable(variants.rare,"wardrobe-rare","HEADWEAR","RARE"),
    ...wearable(variants.mythic,"wardrobe-mythic","HEADWEAR","MYTHIC"),
    ...wearable(variants.auraBack,"wardrobe-aura-back","AURA_BACK","COMMON"),
    ...wearable(variants.auraGround,"wardrobe-aura-ground","AURA_GROUND","COMMON"),
    ...wearable(variants.pathMark,"wardrobe-path-mark","PATH_MARK","COMMON"),
  ]);
});

function wearable(variantId:CanonicalId<"pinoria_wearable_variant">,key:string,slot:string,rarity:string,grantable=true){
  const wearableId=createCanonicalId<"pinoria_wearable_item">();
  return[
    db.prepare(`INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,slot,rarity,set_id,status,created_at,updated_at,version) VALUES(?,?,?,?,?,NULL,'ACTIVE',?,?,1)`).bind(wearableId,key,key,slot,rarity,at,at),
    db.prepare(`INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,created_at,updated_at,metadata_json,render_mode,asset_key,poster_asset_key,render_metadata_json) VALUES(?,?,?,?,'ACTIVE',?,?,?,'LAYER',?,NULL,?)`).bind(variantId,wearableId,`${key}-v1`,`${key} v1`,at,at,JSON.stringify({wardrobeMvpGrantable:grantable}),`pinoria/ward/${key}.png`,JSON.stringify({zIndex:slot==="AURA_GROUND"?5:slot==="PATH_MARK"?6:slot==="AURA_BACK"?8:20})),
  ];
}
type VariantId=CanonicalId<"pinoria_wearable_variant">;
type SlotState={"HEAD/HAIR":VariantId|null;FACE:VariantId|null;HEADWEAR:VariantId|null;OUTFIT:VariantId|null;BACK:VariantId|null;AURA_BACK:VariantId|null;AURA_GROUND:VariantId|null;PATH_MARK:VariantId|null};
function loadoutSlots(overrides:Partial<SlotState>={}):SlotState{return{"HEAD/HAIR":null,FACE:null,HEADWEAR:null,OUTFIT:null,BACK:null,AURA_BACK:null,AURA_GROUND:null,PATH_MARK:null,...overrides};}
let sequence=1;
function evidence(){return{idempotencyKeyHash:(sequence++).toString(16).padStart(64,"0"),requestFingerprint:(sequence++).toString(16).padStart(64,"0")};}
async function learner(name:string){
  const studentProfileId=createCanonicalId<"student_profile">();
  await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_day,birth_precision,status,source_registration_id,created_at,updated_at,version) VALUES(?,?,2018,NULL,NULL,'YEAR_ONLY','ACTIVE',NULL,?,?,1)`).bind(studentProfileId,name,at,at).run();
  await db.prepare(`INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE','PAP-1249-wardrobe-test',?,?,1)`).bind(studentProfileId,centerId,at,context.actor.actorId).run();
  await new PinoriaHouseService(db).checkIn(context,{...evidence(),studentProfileId,centerId,presetId:null,checkedInAt:at,actorUserId:context.actor.actorId});
  const self=await db.prepare(`SELECT ps.id FROM person_student_profile_links l JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE l.student_profile_id=?`).bind(studentProfileId).first<{id:string}>();
  const preset=await db.prepare(`SELECT config_json FROM pinoria_character_presets WHERE id=?`).bind(presetId).first<{config_json:string}>();
  if(!self||!preset)throw new Error("missing learner Self or preset fixture");
  const characterId=createCanonicalId<"pinoria_character">();
  await db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,pinoria_self_id,source_preset_id,config_json,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,1)`).bind(characterId,studentProfileId,self.id,presetId,preset.config_json,at,at).run();
  return studentProfileId;
}

async function grant(service:PinoriaWardrobeService,studentProfileId:CanonicalId<"student_profile">,variantId:CanonicalId<"pinoria_wearable_variant">,key=evidence()){
  return service.grant(context,{...key,studentProfileId,variantId,provenance:"STAFF_GRANT",sourceReference:`wardrobe-test-${variantId}`,grantedByUserId:context.actor.actorId});
}

function beforeFirstBatch(before:()=>Promise<void>):D1Database{
  let pending=true;
  return {
    prepare:db.prepare.bind(db),
    batch:async(statements:D1PreparedStatement[])=>{if(pending){pending=false;await before();}return db.batch(statements);},
  } as unknown as D1Database;
}

describe("Pinoria Wardrobe ownership",()=>{
  it("grants bounded variants idempotently and advances Wish collection concurrency",async()=>{
    const service=new PinoriaWardrobeService(db),studentProfileId=await learner("Wardrobe Grant Learner"),command=evidence();
    const first=await grant(service,studentProfileId,variants.headwear,command);
    expect(first.alreadyOwned).toBe(false);
    expect((await service.inventory(studentProfileId)).ownedVariants.map(item=>item.id)).toContain(variants.headwear);
    expect((await db.prepare(`SELECT version FROM pinoria_wardrobe_state WHERE student_profile_id=?`).bind(studentProfileId).first<{version:number}>())?.version).toBe(1);
    expect(await grant(service,studentProfileId,variants.headwear,command)).toEqual(first);
    const duplicate=await grant(service,studentProfileId,variants.headwear,evidence());
    expect(duplicate.alreadyOwned).toBe(true);
    expect((await db.prepare(`SELECT version FROM pinoria_wardrobe_state WHERE student_profile_id=?`).bind(studentProfileId).first<{version:number}>())?.version).toBe(1);
    await expect(service.grant(context,{...command,requestFingerprint:"f".repeat(64),studentProfileId,variantId:variants.headwear,provenance:"STAFF_GRANT",sourceReference:"changed",grantedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_IDEMPOTENCY_CONFLICT"});
    await expect(grant(service,studentProfileId,variants.unconfigured,evidence())).rejects.toMatchObject({code:"PINORIA_WARDROBE_GRANT_NOT_ALLOWED"});
    await expect(grant(service,studentProfileId,variants.rare,evidence())).rejects.toMatchObject({code:"PINORIA_WARDROBE_GRANT_NOT_ALLOWED"});
    await expect(grant(service,studentProfileId,variants.mythic,evidence())).rejects.toMatchObject({code:"PINORIA_WARDROBE_GRANT_NOT_ALLOWED"});
  });
});

describe("Pinoria Wardrobe F2 ownership mutations",()=>{
  it("allows BO catalog-active grants while preserving bounded default grant policy",async()=>{
    const service=new PinoriaWardrobeService(db),studentProfileId=await learner("Wardrobe F2 Grant Learner");
    await expect(grant(service,studentProfileId,variants.rare,evidence())).rejects.toMatchObject({code:"PINORIA_WARDROBE_GRANT_NOT_ALLOWED"});
    const command=evidence(),result=await service.grant(context,{...command,studentProfileId,variantId:variants.rare,provenance:"STAFF_GRANT",sourceReference:"bo-f2-active-catalog",grantedByUserId:context.actor.actorId,grantPolicy:"CATALOG_ACTIVE"});
    expect(result.alreadyOwned).toBe(false);expect((await service.inventory(studentProfileId)).ownedVariants.map(item=>item.id)).toContain(variants.rare);
  });
  it("rejects a stale concurrent distinct revoke and advances wardrobe lineage exactly once",async()=>{
    const studentProfileId=await learner("Wardrobe F2 Concurrent Revoke Learner"),firstVariant=createCanonicalId<"pinoria_wearable_variant">(),secondVariant=createCanonicalId<"pinoria_wearable_variant">();
    await db.batch([...wearable(firstVariant,"wardrobe-revoke-race-first","FACE","COMMON"),...wearable(secondVariant,"wardrobe-revoke-race-second","OUTFIT","COMMON")]);
    const stable=new PinoriaWardrobeService(db);
    await grant(stable,studentProfileId,firstVariant);await grant(stable,studentProfileId,secondVariant);
    expect((await db.prepare(`SELECT version FROM pinoria_wardrobe_state WHERE student_profile_id=?`).bind(studentProfileId).first<{version:number}>())?.version).toBe(2);
    const winningCommand=evidence(),losingCommand=evidence();
    const staleService=new PinoriaWardrobeService(beforeFirstBatch(async()=>{
      await stable.revoke(context,{...winningCommand,studentProfileId,variantId:secondVariant,reason:"Concurrent winner",revokedByUserId:context.actor.actorId});
    }));
    await expect(staleService.revoke(context,{...losingCommand,studentProfileId,variantId:firstVariant,reason:"Concurrent stale loser",revokedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_STALE_VERSION"});
    expect((await db.prepare(`SELECT version FROM pinoria_wardrobe_state WHERE student_profile_id=?`).bind(studentProfileId).first<{version:number}>())?.version).toBe(3);
    expect((await db.prepare(`SELECT COUNT(*) count FROM pinoria_wearable_variant_revocations WHERE student_profile_id=?`).bind(studentProfileId).first<{count:number}>())?.count).toBe(1);
    expect((await stable.inventory(studentProfileId)).ownedVariants.map(item=>item.id)).toContain(firstVariant);
    expect((await stable.inventory(studentProfileId)).ownedVariants.map(item=>item.id)).not.toContain(secondVariant);
    expect((await db.prepare(`SELECT COUNT(*) count FROM command_receipts WHERE command_scope='pinoria.wardrobe.variant.revoke' AND idempotency_key_hash=?`).bind(losingCommand.idempotencyKeyHash).first<{count:number}>())?.count).toBe(0);
  });

  it("preserves acquisition history on revoke and requires unequip first",async()=>{
    const service=new PinoriaWardrobeService(db),studentProfileId=await learner("Wardrobe F2 Revoke Learner");await service.grant(context,{...evidence(),studentProfileId,variantId:variants.headwear,provenance:"STAFF_GRANT",sourceReference:"bo-f2-revoke",grantedByUserId:context.actor.actorId,grantPolicy:"CATALOG_ACTIVE"});
    await service.apply(context,{...evidence(),studentProfileId,expectedVersion:0,slots:loadoutSlots({HEADWEAR:variants.headwear}),appliedByUserId:context.actor.actorId});
    await expect(service.revoke(context,{...evidence(),studentProfileId,variantId:variants.headwear,reason:"Founder correction",revokedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_REVOCATION_CONFLICT"});
    await service.apply(context,{...evidence(),studentProfileId,expectedVersion:1,slots:loadoutSlots(),appliedByUserId:context.actor.actorId});
    const command=evidence(),revoked=await service.revoke(context,{...command,studentProfileId,variantId:variants.headwear,reason:"Founder correction",revokedByUserId:context.actor.actorId});
    expect(await service.revoke(context,{...command,studentProfileId,variantId:variants.headwear,reason:"Founder correction",revokedByUserId:context.actor.actorId})).toEqual(revoked);
    expect((await service.inventory(studentProfileId)).ownedVariants.map(item=>item.id)).not.toContain(variants.headwear);
    expect(await db.prepare(`SELECT COUNT(*) count FROM pinoria_manual_wearable_variant_grants WHERE student_profile_id=? AND variant_id=?`).bind(studentProfileId,variants.headwear).first<{count:number}>()).toMatchObject({count:1});
    await expect(service.apply(context,{...evidence(),studentProfileId,expectedVersion:2,slots:loadoutSlots({HEADWEAR:variants.headwear}),appliedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_UNOWNED_VARIANT"});
  });
});

describe("Pinoria Wardrobe commit-time constraints",()=>{
  it("rechecks grant policy and learner state inside the atomic write",async()=>{
    const policyLearner=await learner("Wardrobe Grant Policy Race"),policyVariant=createCanonicalId<"pinoria_wearable_variant">();
    await db.batch([...wearable(policyVariant,"wardrobe-grant-policy-race","HEADWEAR","COMMON")]);
    const policyService=new PinoriaWardrobeService(beforeFirstBatch(async()=>{await db.prepare(`UPDATE pinoria_wearable_variants SET metadata_json='{}' WHERE id=?`).bind(policyVariant).run();}));
    await expect(grant(policyService,policyLearner,policyVariant)).rejects.toMatchObject({code:"PINORIA_WARDROBE_GRANT_NOT_ALLOWED"});
    expect((await db.prepare(`SELECT COUNT(*) count FROM pinoria_manual_wearable_variant_grants WHERE student_profile_id=? AND variant_id=?`).bind(policyLearner,policyVariant).first<{count:number}>())?.count).toBe(0);

    const inactiveLearner=await learner("Wardrobe Grant Learner Race"),inactiveVariant=createCanonicalId<"pinoria_wearable_variant">();
    await db.batch([...wearable(inactiveVariant,"wardrobe-grant-learner-race","HEADWEAR","COMMON")]);
    const inactiveService=new PinoriaWardrobeService(beforeFirstBatch(async()=>{await db.prepare(`UPDATE student_profiles SET status='INACTIVE' WHERE id=?`).bind(inactiveLearner).run();}));
    await expect(grant(inactiveService,inactiveLearner,inactiveVariant)).rejects.toMatchObject({code:"PINORIA_WARDROBE_LEARNER_UNAVAILABLE"});
  });

  it("rechecks loadout catalog and learner state inside the atomic write",async()=>{
    const catalogLearner=await learner("Wardrobe Loadout Catalog Race"),catalogVariant=createCanonicalId<"pinoria_wearable_variant">();
    await db.batch([...wearable(catalogVariant,"wardrobe-loadout-catalog-race","HEADWEAR","COMMON")]);
    const stableService=new PinoriaWardrobeService(db);await grant(stableService,catalogLearner,catalogVariant);
    const catalogService=new PinoriaWardrobeService(beforeFirstBatch(async()=>{await db.prepare(`UPDATE pinoria_wearable_variants SET status='ARCHIVED' WHERE id=?`).bind(catalogVariant).run();}));
    await expect(catalogService.apply(context,{...evidence(),studentProfileId:catalogLearner,expectedVersion:0,slots:loadoutSlots({HEADWEAR:catalogVariant}),appliedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_CATALOG_UNAVAILABLE"});
    expect((await stableService.projection(catalogLearner))?.version).toBe(0);

    const learnerRace=await learner("Wardrobe Loadout Learner Race"),learnerVariant=createCanonicalId<"pinoria_wearable_variant">();
    await db.batch([...wearable(learnerVariant,"wardrobe-loadout-learner-race","HEADWEAR","COMMON")]);
    const learnerStable=new PinoriaWardrobeService(db);await grant(learnerStable,learnerRace,learnerVariant);
    const learnerService=new PinoriaWardrobeService(beforeFirstBatch(async()=>{await db.prepare(`UPDATE student_profiles SET status='INACTIVE' WHERE id=?`).bind(learnerRace).run();}));
    await expect(learnerService.apply(context,{...evidence(),studentProfileId:learnerRace,expectedVersion:0,slots:loadoutSlots({HEADWEAR:learnerVariant}),appliedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_LEARNER_UNAVAILABLE"});
    expect((await learnerStable.projection(learnerRace))?.version).toBe(0);
  });
});
describe("Pinoria Wardrobe catalog integrity",()=>{
  it("blocks catalog edits that would invalidate an equipped loadout",async()=>{
    const service=new PinoriaWardrobeService(db),studentProfileId=await learner("Wardrobe Catalog Guard Learner");
    const headVariant=createCanonicalId<"pinoria_wearable_variant">(),backVariant=createCanonicalId<"pinoria_wearable_variant">();
    await db.batch([...wearable(headVariant,"wardrobe-catalog-head","HEADWEAR","COMMON"),...wearable(backVariant,"wardrobe-catalog-back","BACK","COMMON")]);
    await grant(service,studentProfileId,headVariant);await grant(service,studentProfileId,backVariant);
    await service.apply(context,{...evidence(),studentProfileId,expectedVersion:0,slots:loadoutSlots({HEADWEAR:headVariant,BACK:backVariant}),appliedByUserId:context.actor.actorId});
    const head=await db.prepare(`SELECT w.id,w.display_name,w.rarity,w.set_id,w.metadata_json,w.version FROM pinoria_wearable_items w JOIN pinoria_wearable_variants v ON v.wearable_id=w.id WHERE v.id=?`).bind(headVariant).first<{id:string;display_name:string;rarity:"COMMON";set_id:string|null;metadata_json:string;version:number}>();
    if(!head)throw new Error("missing equipped wearable");
    await expect(db.prepare(`UPDATE pinoria_wearable_items SET slot='OUTFIT' WHERE id=?`).bind(head.id).run()).rejects.toThrow(/PINORIA_WARDROBE_CATALOG_IN_USE/);
    const back=await db.prepare(`SELECT display_name,metadata_json,version FROM pinoria_wearable_variants WHERE id=?`).bind(backVariant).first<{display_name:string;metadata_json:string;version:number}>();
    if(!back)throw new Error("missing equipped variant");
    await expect(db.prepare(`UPDATE pinoria_wearable_variants SET status='ARCHIVED' WHERE id=?`).bind(backVariant).run()).rejects.toThrow(/PINORIA_WARDROBE_CATALOG_IN_USE/);
    expect(await service.projection(studentProfileId)).toMatchObject({version:1,slots:loadoutSlots({HEADWEAR:headVariant,BACK:backVariant})});
  });
});

describe("Pinoria Wardrobe transitional WINGS compatibility",()=>{
  it("normalizes legacy WINGS catalog items to BACK and can equip them through the canonical BACK contract",async()=>{
    const service=new PinoriaWardrobeService(db),studentProfileId=await learner("Wardrobe Legacy Wings Learner"),legacyWings=createCanonicalId<"pinoria_wearable_variant">();
    await db.batch([...wearable(legacyWings,"wardrobe-legacy-wings","WINGS","COMMON")]);
    await grant(service,studentProfileId,legacyWings);
    const inventory=await service.inventory(studentProfileId);
    expect(inventory.ownedVariants.find(item=>item.id===legacyWings)?.slot).toBe("BACK");
    const applied=await service.apply(context,{...evidence(),studentProfileId,expectedVersion:0,slots:loadoutSlots({BACK:legacyWings}),appliedByUserId:context.actor.actorId});
    expect(applied.slots.BACK).toBe(legacyWings);
    const persisted=await db.prepare(`SELECT slot FROM pinoria_character_loadout_slots WHERE character_id=? AND variant_id=?`).bind(applied.characterId,legacyWings).first<{slot:string}>();
    expect(persisted?.slot).toBe("BACK");
    expect((await service.projection(studentProfileId))?.slots.BACK).toBe(legacyWings);
  });
});

describe("Pinoria Wardrobe loadout",()=>{
  it("enforces eight-slot ownership, persistence, optimistic versioning and exact House projection",async()=>{
    const service=new PinoriaWardrobeService(db),studentProfileId=await learner("Wardrobe Loadout Learner");
    for(const variant of [variants.hair,variants.face,variants.headwear,variants.outfit,variants.back,variants.auraBack,variants.auraGround,variants.pathMark])await grant(service,studentProfileId,variant);
    const selected=loadoutSlots({"HEAD/HAIR":variants.hair,FACE:variants.face,HEADWEAR:variants.headwear,OUTFIT:variants.outfit,BACK:variants.back,AURA_BACK:variants.auraBack,AURA_GROUND:variants.auraGround,PATH_MARK:variants.pathMark});
    const house=new PinoriaHouseService(db),beforeApply=await house.snapshot(centerId),command=evidence();
    const applied=await service.apply(context,{...command,studentProfileId,expectedVersion:0,slots:selected,appliedByUserId:context.actor.actorId});
    expect(applied).toMatchObject({version:1,slots:selected});
    const wardSetId=createCanonicalId<"pinoria_ward_set">();
    await db.prepare(`INSERT INTO pinoria_ward_sets(id,set_key,display_name,webm_asset_key,status,created_at,updated_at,version) VALUES(?,?,?,'pinoria/ward/sets/moonlight.webm','DRAFT',?,?,1)`).bind(wardSetId,`wardrobe-set-${studentProfileId}`,"Wardrobe Render Set",at,at).run();
    for(const [index,variantId] of [variants.hair,variants.headwear,variants.outfit,variants.back].entries())await db.prepare(`INSERT INTO pinoria_ward_set_members(set_id,variant_id,sort_order,created_at) VALUES(?,?,?,?)`).bind(wardSetId,variantId,index,at).run();
    await db.prepare(`UPDATE pinoria_ward_sets SET status='ACTIVE',version=version+1,updated_at=? WHERE id=?`).bind(at,wardSetId).run();
    expect(await service.renderProjection(studentProfileId)).toMatchObject({mode:"SET_WEBM",webmAssetKey:"pinoria/ward/sets/moonlight.webm",activeSetId:wardSetId,effectSlots:{AURA_BACK:variants.auraBack,AURA_GROUND:variants.auraGround,PATH_MARK:variants.pathMark},suppressedStandardSlots:["HEAD/HAIR","FACE","HEADWEAR","OUTFIT","BACK"]});
    const presenceActor=(await new PinoriaPresenceService(db).snapshot(centerId)).actors.find(item=>item.characterId===applied.characterId);
    expect(presenceActor?.wardRender).toMatchObject({mode:"SET_WEBM",webmAssetKey:"pinoria/ward/sets/moonlight.webm"});
    expect(presenceActor?.wardRender?.variants).toEqual(expect.arrayContaining([
      expect.objectContaining({slot:"OUTFIT",variantId:variants.outfit,renderMode:"LAYER",assetKey:"pinoria/ward/wardrobe-outfit.png"}),
      expect.objectContaining({slot:"AURA_BACK",variantId:variants.auraBack,assetKey:"pinoria/ward/wardrobe-aura-back.png"}),
      expect.objectContaining({slot:"AURA_GROUND",variantId:variants.auraGround,assetKey:"pinoria/ward/wardrobe-aura-ground.png"}),
      expect.objectContaining({slot:"PATH_MARK",variantId:variants.pathMark,assetKey:"pinoria/ward/wardrobe-path-mark.png"})
    ]));
    const rows=(await db.prepare(`SELECT slot,variant_id FROM pinoria_character_loadout_slots WHERE character_id=? ORDER BY slot`).bind(applied.characterId).all<{slot:string;variant_id:string}>()).results;
    expect(rows).toHaveLength(8);expect(Object.fromEntries(rows.map(row=>[row.slot,row.variant_id]))).toEqual(selected);
    const columns=(await db.prepare(`PRAGMA table_info(pinoria_character_loadouts)`).all<{name:string}>()).results.map(row=>row.name);
    expect(columns).not.toEqual(expect.arrayContaining(["head_variant_id","body_variant_id","back_variant_id"]));
    await expect(house.events(centerId,beforeApply.cursor)).rejects.toMatchObject({code:"PLATFORM_CONFLICT",details:{reason:"PINORIA_HOUSE_RECONCILE_REQUIRED"}});
    expect(await service.apply(context,{...command,studentProfileId,expectedVersion:0,slots:selected,appliedByUserId:context.actor.actorId})).toEqual(applied);
    const snapshot=await house.snapshot(centerId),presence=snapshot.learners.find(item=>item.studentProfileId===studentProfileId);
    expect(snapshot.cursor).toBeGreaterThan(beforeApply.cursor);expect(presence?.character?.loadout).toEqual({version:1,slots:selected});
    if(!presence||!presence.character)throw new Error("missing Wardrobe presence character");
    await house.checkOut(context,{...evidence(),studentProfileId,centerId,expectedVisitId:presence.visit.id,expectedVersion:presence.visit.version,checkedOutAt:"2026-08-31T13:10:00.000Z",actorUserId:context.actor.actorId,reason:"Wardrobe projection regression"});
    const afterDeparture=await house.snapshot(centerId);
    await house.checkIn(context,{...evidence(),studentProfileId,centerId,checkedInAt:"2026-08-31T13:20:00.000Z",actorUserId:context.actor.actorId});
    const arrival=await house.events(centerId,afterDeparture.cursor);expect(arrival.events).toHaveLength(1);
    expect(arrival.events[0]).toMatchObject({type:"ARRIVAL",payload:{loadout:{version:1,slots:selected}}});
    await expect(service.apply(context,{...evidence(),studentProfileId,expectedVersion:0,slots:selected,appliedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_STALE_VERSION"});
    await expect(service.apply(context,{...evidence(),studentProfileId,expectedVersion:1,slots:loadoutSlots({...selected,FACE:variants.headwear}),appliedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_SLOT_MISMATCH"});
    await expect(service.apply(context,{...evidence(),studentProfileId,expectedVersion:1,slots:loadoutSlots({...selected,BACK:variants.unownedBack}),appliedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_UNOWNED_VARIANT"});
    await expect(service.apply(context,{...command,requestFingerprint:"e".repeat(64),studentProfileId,expectedVersion:1,slots:loadoutSlots(),appliedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_IDEMPOTENCY_CONFLICT"});
    const cleared=await service.apply(context,{...evidence(),studentProfileId,expectedVersion:1,slots:loadoutSlots(),appliedByUserId:context.actor.actorId});
    expect(cleared).toMatchObject({version:2,slots:loadoutSlots()});
    expect((await db.prepare(`SELECT COUNT(*) count FROM pinoria_character_loadout_slots WHERE character_id=?`).bind(applied.characterId).first<{count:number}>())?.count).toBe(0);
    await expect(db.prepare(`INSERT INTO pinoria_character_loadout_slots(character_id,slot,variant_id,loadout_version) VALUES(?,?,?,?)`).bind(applied.characterId,'FACE',variants.face,2).run()).rejects.toThrow('PINORIA_WARDROBE_STATE_CONFLICT');
  });
});

describe("PAP-630 independent Accessories loadout",()=>{
  it("applies, replays, advances version, and rejects stale/unowned variants",async()=>{
    const service=new PinoriaWardrobeService(db),studentProfileId=await learner("Accessories Contract Learner");
    const accessoryId=createCanonicalId<"pinoria_wearable_item">(),variantId=createCanonicalId<"pinoria_wearable_variant">();
    await db.batch([
      db.prepare(`INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,item_type,wearable_kind,slot,rarity,set_id,status,created_at,updated_at,version) VALUES(?,?,?,'ACCESSORY',NULL,NULL,'COMMON',NULL,'ACTIVE',?,?,1)`).bind(accessoryId,"pap630-accessory","PAP630 accessory",at,at),
      db.prepare(`INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,created_at,updated_at,metadata_json,render_mode,asset_key,poster_asset_key,render_metadata_json) VALUES(?,?,?,?,'ACTIVE',?,?,?,'LAYER',?,NULL,?)`).bind(variantId,accessoryId,"pap630-accessory-v1","PAP630 accessory v1",at,at,"{}","pinoria/ward/pap630.png","{}"),
    ]);
    const empty=()=>Array.from({length:8},()=>null) as (VariantId|null)[];
    expect(await service.accessoryLoadout(studentProfileId)).toMatchObject({version:0,slots:empty()});
    await expect(service.applyAccessories(context,{...evidence(),studentProfileId,expectedVersion:0,slots:[variantId,...empty().slice(1)],appliedByUserId:context.actor.actorId})).rejects.toThrow();
    await db.prepare(`INSERT INTO pinoria_manual_wearable_variant_grants(student_profile_id,variant_id,acquisition_provenance,source_reference,granted_by_user_id,granted_at,wardrobe_version_before,grant_policy) VALUES(?,?,'STAFF_GRANT','pap630-test',?,?,0,'CATALOG_ACTIVE')`).bind(studentProfileId,variantId,context.actor.actorId,at).run();
    const command=evidence(),slots=[variantId,...empty().slice(1)];
    const first=await service.applyAccessories(context,{...command,studentProfileId,expectedVersion:0,slots,appliedByUserId:context.actor.actorId});
    expect(first).toMatchObject({version:1,slots});
    expect(await service.applyAccessories(context,{...command,studentProfileId,expectedVersion:0,slots,appliedByUserId:context.actor.actorId})).toEqual(first);
    expect(await service.accessoryLoadout(studentProfileId)).toMatchObject({version:1,slots});
    await expect(service.applyAccessories(context,{...evidence(),studentProfileId,expectedVersion:0,slots:empty(),appliedByUserId:context.actor.actorId})).rejects.toMatchObject({httpStatus:409});
    expect(await service.applyAccessories(context,{...evidence(),studentProfileId,expectedVersion:1,slots:empty(),appliedByUserId:context.actor.actorId})).toMatchObject({version:2,slots:empty()});
    // Losing optimistic writer must not persist a success audit event.
    const countAudit=async()=> (await db.prepare(`SELECT COUNT(*) AS n FROM audit_events WHERE action='PINORIA_ACCESSORY_LOADOUT_CHANGED' AND subject_id=?`).bind(studentProfileId).first<{n:number}>())?.n??0;
    const beforeAudit=await countAudit(),loser=evidence();
    await expect(db.batch([
      db.prepare(`UPDATE pinoria_accessory_loadouts SET version=version+1,last_command_key_hash=? WHERE student_profile_id=? AND version=1`).bind(loser.idempotencyKeyHash,studentProfileId),
      db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json) VALUES(?,?,?,?,?,?,?,?,?,'development','{}')`).bind(createCanonicalId<"audit_event">(),at,createCanonicalId<"request">(),"user",context.actor.actorId,"PINORIA_ACCESSORY_LOADOUT_CHANGED","student_profile",studentProfileId,"succeeded"),
      db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`).bind(createCanonicalId<"command_receipt">(),"pinoria.wardrobe.accessories.apply",loser.idempotencyKeyHash,loser.requestFingerprint,createCanonicalId<"command_receipt">(),JSON.stringify({studentProfileId,version:3,slots:empty()}),at),
    ])).rejects.toThrow(/PINORIA_ACCESSORY_STALE_VERSION/);
    expect(await countAudit()).toBe(beforeAudit);
    expect((await service.accessoryLoadout(studentProfileId)).version).toBe(2);
    // Exercise the actual service CAS race: both calls read version 2,
    // but another committed command wins immediately before this batch.
    const winner=evidence(),losing=evidence(),beforeServiceRace=await countAudit();
    const racedDb=beforeFirstBatch(async()=>{
      await service.applyAccessories(context,{...winner,studentProfileId,expectedVersion:2,slots:empty(),appliedByUserId:context.actor.actorId});
    });
    const racingService=new PinoriaWardrobeService(racedDb);
    await expect(racingService.applyAccessories(context,{...losing,studentProfileId,expectedVersion:2,slots:empty(),appliedByUserId:context.actor.actorId})).rejects.toMatchObject({httpStatus:409});
    expect((await service.accessoryLoadout(studentProfileId)).version).toBe(3);
    expect(await countAudit()).toBe(beforeServiceRace+1);
    // An archived learner cannot be updated after a successful preflight read.
    const archiveRace=evidence(),beforeArchiveAudit=await countAudit();
    const archivedDb=beforeFirstBatch(async()=>{
      await db.prepare(`UPDATE student_profiles SET status='ARCHIVED' WHERE id=?`).bind(studentProfileId).run();
    });
    const archivedService=new PinoriaWardrobeService(archivedDb);
    await expect(archivedService.applyAccessories(context,{...archiveRace,studentProfileId,expectedVersion:3,slots:empty(),appliedByUserId:context.actor.actorId})).rejects.toThrow();
    expect((await db.prepare(`SELECT version FROM pinoria_accessory_loadouts WHERE student_profile_id=?`).bind(studentProfileId).first<{version:number}>())?.version).toBe(3);
    expect(await countAudit()).toBe(beforeArchiveAudit);  });
});
