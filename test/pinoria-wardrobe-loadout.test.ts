import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {PinoriaHouseService} from "../src/modules/pinoria/application/pinoria-house-service";
import {PinoriaWardrobeService} from "../src/modules/pinoria/application/pinoria-wardrobe-service";
import {FounderWishCatalogService} from "../src/modules/wish/application/founder-wish-catalog-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";

const db=env.DB,at="2026-08-31T13:00:00.000Z",context={...createRequestContext("development"),actor:{actorType:"user" as const,actorId:createCanonicalId<"access_user">(),subject:"wardrobe-test",email:"wardrobe@test.invalid"}};
const centerId=createCanonicalId<"center">(),presetId="019c0000-0001-7000-8000-000000000001";
const variants={head:createCanonicalId<"pinoria_wearable_variant">(),body:createCanonicalId<"pinoria_wearable_variant">(),back:createCanonicalId<"pinoria_wearable_variant">(),unconfigured:createCanonicalId<"pinoria_wearable_variant">(),rare:createCanonicalId<"pinoria_wearable_variant">(),mythic:createCanonicalId<"pinoria_wearable_variant">()};

beforeAll(async()=>{
  await db.batch([
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(context.actor.actorId,at,at),
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'wardrobe-test-center','Wardrobe Test Center','Asia/Ho_Chi_Minh','active',?,?)`).bind(centerId,at,at),
    ...wearable(variants.head,"wardrobe-head","HEADWEAR","COMMON"),
    ...wearable(variants.body,"wardrobe-body","OUTFIT","COMMON"),
    ...wearable(variants.back,"wardrobe-back","WINGS","COMMON"),
    ...wearable(variants.unconfigured,"wardrobe-unconfigured","HEADWEAR","COMMON",false),
    ...wearable(variants.rare,"wardrobe-rare","HEADWEAR","RARE"),
    ...wearable(variants.mythic,"wardrobe-mythic","HEADWEAR","MYTHIC"),
  ]);
});

function wearable(variantId:CanonicalId<"pinoria_wearable_variant">,key:string,slot:string,rarity:string,grantable=true){
  const wearableId=createCanonicalId<"pinoria_wearable_item">();
  return[
    db.prepare(`INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,slot,rarity,set_id,status,created_at,updated_at,version) VALUES(?,?,?,?,?,NULL,'ACTIVE',?,?,1)`).bind(wearableId,key,key,slot,rarity,at,at),
    db.prepare(`INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,created_at,updated_at,metadata_json) VALUES(?,?,?,?,'ACTIVE',?,?,?)`).bind(variantId,wearableId,`${key}-v1`,`${key} v1`,at,at,JSON.stringify({wardrobeMvpGrantable:grantable})),
  ];
}
let sequence=1;
function evidence(){return{idempotencyKeyHash:(sequence++).toString(16).padStart(64,"0"),requestFingerprint:(sequence++).toString(16).padStart(64,"0")};}
async function learner(name:string){
  const studentProfileId=createCanonicalId<"student_profile">();
  await db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_day,birth_precision,status,source_registration_id,created_at,updated_at,version) VALUES(?,?,2018,NULL,NULL,'YEAR_ONLY','ACTIVE',NULL,?,?,1)`).bind(studentProfileId,name,at,at).run();
  await new PinoriaHouseService(db).checkIn(context,{...evidence(),studentProfileId,centerId,presetId:presetId as CanonicalId<"pinoria_character_preset">,checkedInAt:at,actorUserId:context.actor.actorId});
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
    const first=await grant(service,studentProfileId,variants.head,command);
    expect(first.alreadyOwned).toBe(false);
    expect((await service.inventory(studentProfileId)).ownedVariants.map(item=>item.id)).toContain(variants.head);
    expect((await db.prepare(`SELECT version FROM pinoria_wardrobe_state WHERE student_profile_id=?`).bind(studentProfileId).first<{version:number}>())?.version).toBe(1);
    expect(await grant(service,studentProfileId,variants.head,command)).toEqual(first);
    const duplicate=await grant(service,studentProfileId,variants.head,evidence());
    expect(duplicate.alreadyOwned).toBe(true);
    expect((await db.prepare(`SELECT version FROM pinoria_wardrobe_state WHERE student_profile_id=?`).bind(studentProfileId).first<{version:number}>())?.version).toBe(1);
    await expect(service.grant(context,{...command,requestFingerprint:"f".repeat(64),studentProfileId,variantId:variants.head,provenance:"STAFF_GRANT",sourceReference:"changed",grantedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_IDEMPOTENCY_CONFLICT"});
    await expect(grant(service,studentProfileId,variants.unconfigured,evidence())).rejects.toMatchObject({code:"PINORIA_WARDROBE_GRANT_NOT_ALLOWED"});
    await expect(grant(service,studentProfileId,variants.rare,evidence())).rejects.toMatchObject({code:"PINORIA_WARDROBE_GRANT_NOT_ALLOWED"});
    await expect(grant(service,studentProfileId,variants.mythic,evidence())).rejects.toMatchObject({code:"PINORIA_WARDROBE_GRANT_NOT_ALLOWED"});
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
    await expect(catalogService.apply(context,{...evidence(),studentProfileId:catalogLearner,expectedVersion:0,headVariantId:catalogVariant,bodyVariantId:null,backVariantId:null,appliedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_CATALOG_UNAVAILABLE"});
    expect((await stableService.projection(catalogLearner))?.version).toBe(0);

    const learnerRace=await learner("Wardrobe Loadout Learner Race"),learnerVariant=createCanonicalId<"pinoria_wearable_variant">();
    await db.batch([...wearable(learnerVariant,"wardrobe-loadout-learner-race","HEADWEAR","COMMON")]);
    const learnerStable=new PinoriaWardrobeService(db);await grant(learnerStable,learnerRace,learnerVariant);
    const learnerService=new PinoriaWardrobeService(beforeFirstBatch(async()=>{await db.prepare(`UPDATE student_profiles SET status='INACTIVE' WHERE id=?`).bind(learnerRace).run();}));
    await expect(learnerService.apply(context,{...evidence(),studentProfileId:learnerRace,expectedVersion:0,headVariantId:learnerVariant,bodyVariantId:null,backVariantId:null,appliedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_LEARNER_UNAVAILABLE"});
    expect((await learnerStable.projection(learnerRace))?.version).toBe(0);
  });
});
describe("Pinoria Wardrobe catalog integrity",()=>{
  it("blocks catalog edits that would invalidate an equipped loadout",async()=>{
    const service=new PinoriaWardrobeService(db),catalog=new FounderWishCatalogService(db),studentProfileId=await learner("Wardrobe Catalog Guard Learner");
    const headVariant=createCanonicalId<"pinoria_wearable_variant">(),backVariant=createCanonicalId<"pinoria_wearable_variant">();
    await db.batch([...wearable(headVariant,"wardrobe-catalog-head","HEADWEAR","COMMON"),...wearable(backVariant,"wardrobe-catalog-back","WINGS","COMMON")]);
    await grant(service,studentProfileId,headVariant);await grant(service,studentProfileId,backVariant);
    await service.apply(context,{...evidence(),studentProfileId,expectedVersion:0,headVariantId:headVariant,bodyVariantId:null,backVariantId:backVariant,appliedByUserId:context.actor.actorId});
    const head=await db.prepare(`SELECT w.id,w.display_name,w.rarity,w.set_id,w.metadata_json,w.version FROM pinoria_wearable_items w JOIN pinoria_wearable_variants v ON v.wearable_id=w.id WHERE v.id=?`).bind(headVariant).first<{id:string;display_name:string;rarity:"COMMON";set_id:string|null;metadata_json:string;version:number}>();
    if(!head)throw new Error("missing equipped wearable");
    await expect(catalog.updateWearable(context,head.id as CanonicalId<"pinoria_wearable_item">,head.version,{displayName:head.display_name,slot:"OUTFIT",rarity:head.rarity,setId:head.set_id as CanonicalId<"pinoria_wearable_set">|null,metadata:{wardrobeMvpGrantable:true},status:"ACTIVE"})).rejects.toMatchObject({code:"PINORIA_WISH_CATALOG_IN_USE"});
    const back=await db.prepare(`SELECT display_name,metadata_json,version FROM pinoria_wearable_variants WHERE id=?`).bind(backVariant).first<{display_name:string;metadata_json:string;version:number}>();
    if(!back)throw new Error("missing equipped variant");
    await expect(catalog.updateVariant(context,backVariant,back.version,{displayName:back.display_name,metadata:{wardrobeMvpGrantable:true},status:"ARCHIVED"})).rejects.toMatchObject({code:"PINORIA_WISH_CATALOG_IN_USE"});
    expect(await service.projection(studentProfileId)).toMatchObject({version:1,slots:{HEAD:headVariant,BODY:null,BACK:backVariant}});
  });
});

describe("Pinoria Wardrobe loadout",()=>{
  it("enforces ownership, slot compatibility, optimistic versioning and exact House projection",async()=>{
    const service=new PinoriaWardrobeService(db),studentProfileId=await learner("Wardrobe Loadout Learner");
    await grant(service,studentProfileId,variants.head);await grant(service,studentProfileId,variants.body);
    const house=new PinoriaHouseService(db),beforeApply=await house.snapshot(centerId),command=evidence();
    const applied=await service.apply(context,{...command,studentProfileId,expectedVersion:0,headVariantId:variants.head,bodyVariantId:variants.body,backVariantId:null,appliedByUserId:context.actor.actorId});
    expect(applied.version).toBe(1);expect(applied.slots).toEqual({HEAD:variants.head,BODY:variants.body,BACK:null});
    await expect(house.events(centerId,beforeApply.cursor)).rejects.toMatchObject({code:"PLATFORM_CONFLICT",details:{reason:"PINORIA_HOUSE_RECONCILE_REQUIRED"}});
    expect(await service.apply(context,{...command,studentProfileId,expectedVersion:0,headVariantId:variants.head,bodyVariantId:variants.body,backVariantId:null,appliedByUserId:context.actor.actorId})).toEqual(applied);

    const snapshot=await house.snapshot(centerId),presence=snapshot.learners.find(item=>item.studentProfileId===studentProfileId);
    expect(snapshot.cursor).toBeGreaterThan(beforeApply.cursor);
    expect(presence?.character.loadout).toEqual({version:1,slots:{HEAD:variants.head,BODY:variants.body,BACK:null}});
    if(!presence)throw new Error("missing Wardrobe presence");
    await house.checkOut(context,{...evidence(),studentProfileId,centerId,expectedVersion:presence.visit.version,checkedOutAt:"2026-08-31T13:10:00.000Z",actorUserId:context.actor.actorId,reason:"Wardrobe projection regression"});
    const afterDeparture=await house.snapshot(centerId);
    await house.checkIn(context,{...evidence(),studentProfileId,centerId,checkedInAt:"2026-08-31T13:20:00.000Z",actorUserId:context.actor.actorId});
    const arrival=await house.events(centerId,afterDeparture.cursor);
    expect(arrival.events).toHaveLength(1);
    expect(arrival.events[0]).toMatchObject({type:"ARRIVAL",payload:{loadout:{version:1,slots:{HEAD:variants.head,BODY:variants.body,BACK:null}}}});
    await expect(service.apply(context,{...evidence(),studentProfileId,expectedVersion:0,headVariantId:variants.head,bodyVariantId:variants.body,backVariantId:null,appliedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_STALE_VERSION"});
    await expect(service.apply(context,{...evidence(),studentProfileId,expectedVersion:1,headVariantId:variants.head,bodyVariantId:variants.head,backVariantId:null,appliedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_SLOT_MISMATCH"});
    await expect(service.apply(context,{...evidence(),studentProfileId,expectedVersion:1,headVariantId:variants.head,bodyVariantId:variants.body,backVariantId:variants.back,appliedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_UNOWNED_VARIANT"});
    await expect(service.apply(context,{...command,requestFingerprint:"e".repeat(64),studentProfileId,expectedVersion:1,headVariantId:null,bodyVariantId:null,backVariantId:null,appliedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_IDEMPOTENCY_CONFLICT"});

    const cleared=await service.apply(context,{...evidence(),studentProfileId,expectedVersion:1,headVariantId:null,bodyVariantId:null,backVariantId:null,appliedByUserId:context.actor.actorId});
    expect(cleared).toMatchObject({version:2,slots:{HEAD:null,BODY:null,BACK:null}});
  });
});
