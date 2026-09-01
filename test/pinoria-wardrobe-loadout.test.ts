import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {PinoriaHouseService} from "../src/modules/pinoria/application/pinoria-house-service";
import {PinoriaWardrobeService} from "../src/modules/pinoria/application/pinoria-wardrobe-service";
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

describe("Pinoria Wardrobe loadout",()=>{
  it("enforces ownership, slot compatibility, optimistic versioning and exact House projection",async()=>{
    const service=new PinoriaWardrobeService(db),studentProfileId=await learner("Wardrobe Loadout Learner");
    await grant(service,studentProfileId,variants.head);await grant(service,studentProfileId,variants.body);
    const command=evidence();
    const applied=await service.apply(context,{...command,studentProfileId,expectedVersion:0,headVariantId:variants.head,bodyVariantId:variants.body,backVariantId:null,appliedByUserId:context.actor.actorId});
    expect(applied.version).toBe(1);expect(applied.slots).toEqual({HEAD:variants.head,BODY:variants.body,BACK:null});
    expect(await service.apply(context,{...command,studentProfileId,expectedVersion:0,headVariantId:variants.head,bodyVariantId:variants.body,backVariantId:null,appliedByUserId:context.actor.actorId})).toEqual(applied);

    const snapshot=await new PinoriaHouseService(db).snapshot(centerId),presence=snapshot.learners.find(item=>item.studentProfileId===studentProfileId);
    expect(presence?.character.loadout).toEqual({version:1,slots:{HEAD:variants.head,BODY:variants.body,BACK:null}});
    await expect(service.apply(context,{...evidence(),studentProfileId,expectedVersion:0,headVariantId:variants.head,bodyVariantId:variants.body,backVariantId:null,appliedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_STALE_VERSION"});
    await expect(service.apply(context,{...evidence(),studentProfileId,expectedVersion:1,headVariantId:variants.head,bodyVariantId:variants.head,backVariantId:null,appliedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_SLOT_MISMATCH"});
    await expect(service.apply(context,{...evidence(),studentProfileId,expectedVersion:1,headVariantId:variants.head,bodyVariantId:variants.body,backVariantId:variants.back,appliedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_UNOWNED_VARIANT"});
    await expect(service.apply(context,{...command,requestFingerprint:"e".repeat(64),studentProfileId,expectedVersion:1,headVariantId:null,bodyVariantId:null,backVariantId:null,appliedByUserId:context.actor.actorId})).rejects.toMatchObject({code:"PINORIA_WARDROBE_IDEMPOTENCY_CONFLICT"});

    const cleared=await service.apply(context,{...evidence(),studentProfileId,expectedVersion:1,headVariantId:null,bodyVariantId:null,backVariantId:null,appliedByUserId:context.actor.actorId});
    expect(cleared).toMatchObject({version:2,slots:{HEAD:null,BODY:null,BACK:null}});
  });
});
