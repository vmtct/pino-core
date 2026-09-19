import { createD1RestDatabase } from "./d1-rest-database";
import { createRequestContext } from "../src/app/request-context";
import { PinoriaHouseService } from "../src/modules/pinoria/application/pinoria-house-service";
import {
  PINORIA_WARDROBE_SLOTS,
  PinoriaWardrobeService,
  type PinoriaWardrobeSlot,
} from "../src/modules/pinoria/application/pinoria-wardrobe-service";
import { parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

interface BootstrapRow { founder_user_id:string }
interface CharacterRow { id:string; source_preset_id:string; config_json:string }
interface VisitRow { id:string; version:number }
interface VisitCountRow { count:number }
interface PresetRow { id:string; config_json:string }
interface CenterRow { id:string; status:string }
interface VariantCheckRow { id:string; wearable_id:string; variant_key:string; variant_name:string; slot:string; rarity:string; item_key:string; item_name:string; item_set_id:string|null; item_metadata_json:string; item_status:string; variant_status:string; metadata_json:string }

const CENTER_ID="019d1000-0001-7000-8000-000000000001";
const STUDENT_ID="019d2000-0001-7000-8000-000000000001";
const CHARACTER_ID="019d3000-0001-7000-8000-000000000001";
const ACCOUNT_ID="952c3c8a236f8e4cbcf6ee10b86ad70c";
const DATABASE_ID="a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const FIXTURE_VERSION="fixture-v1";
const NOW="2026-09-18T12:32:00.000Z";
const RECONCILE_CHECKOUT_AT="2026-09-18T12:31:00.000Z";
const context=createRequestContext("staging");
const specs=[
  spec("HEAD/HAIR","0010","0020"),
  spec("FACE","0011","0021"),
  spec("HEADWEAR","0012","0022"),
  spec("OUTFIT","0013","0023"),
  spec("BACK","0014","0024"),
  spec("AURA_BACK","0015","0025"),
  spec("AURA_GROUND","0016","0026"),
  spec("PATH_MARK","0017","0027"),
] as const;

const token=process.env.CLOUDFLARE_API_TOKEN?.trim();
assert(token,"CLOUDFLARE_API_TOKEN_UNAVAILABLE");
const db=createD1RestDatabase({accountId:ACCOUNT_ID,databaseId:DATABASE_ID,token});
  const actor=await db.prepare(
    `SELECT founder_user_id FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'`
  ).first<BootstrapRow>();
  assert(actor,"STAGING_FOUNDER_BOOTSTRAP_MISSING");
  const actorUserId=parseCanonicalId<"access_user">(actor.founder_user_id);
  const studentId=parseCanonicalId<"student_profile">(STUDENT_ID);
  const centerId=parseCanonicalId<"center">(CENTER_ID);
  await ensureCenter(db);

  const learner=await db.prepare(
    `SELECT id FROM student_profiles WHERE id=? AND status='ACTIVE'`
  ).bind(studentId).first<{id:string}>();
  assert(learner,"CROSS_APP_STAGING_LEARNER_REQUIRED");
  await ensureCharacter(db);
  await ensureCatalog(db);
  const wardrobe=new PinoriaWardrobeService(db,()=>new Date(NOW));
  for(const entry of specs){
    const input={
      studentProfileId:studentId,
      variantId:parseCanonicalId<"pinoria_wearable_variant">(entry.variantId),
      provenance:"MVP_SEED" as const,
      sourceReference:`${FIXTURE_VERSION}:${entry.slot}`,
      grantedByUserId:actorUserId,
    };
    await wardrobe.grant(context,{
      ...input,
      idempotencyKeyHash:await sha256(`wardrobe-grant:${entry.variantId}`),
      requestFingerprint:await sha256(JSON.stringify(input)),
    });
  }

  const desired=Object.fromEntries(
    specs.map(entry=>[entry.slot,parseCanonicalId<"pinoria_wearable_variant">(entry.variantId)])
  ) as Record<PinoriaWardrobeSlot,CanonicalId<"pinoria_wearable_variant">>;
  const current=await wardrobe.projection(studentId);
  const house=new PinoriaHouseService(db,()=>new Date(NOW));
  const openVisit=await db.prepare(
    `SELECT id,version FROM student_visits WHERE student_profile_id=? AND center_id=? AND checked_out_at IS NULL`
  ).bind(studentId,centerId).first<VisitRow>();
  if(!current||!sameSlots(current.slots,desired)){
    if(openVisit){
      const checkOutInput={
        studentProfileId:studentId,
        centerId,
        expectedVersion:openVisit.version,
        checkedOutAt:RECONCILE_CHECKOUT_AT,
        actorUserId,
        reason:"Staging fixture wardrobe taxonomy reconcile",
      };
      await house.checkOut(context,{
        ...checkOutInput,
        idempotencyKeyHash:await sha256(`pinoria-house-reconcile-checkout:${FIXTURE_VERSION}:${openVisit.id}`),
        requestFingerprint:await sha256(JSON.stringify(checkOutInput)),
      });
    }
    const expectedVersion=current?.version??0;
    const applyInput={studentProfileId:studentId,expectedVersion,slots:desired,appliedByUserId:actorUserId};
    await wardrobe.apply(context,{
      ...applyInput,
      idempotencyKeyHash:await sha256(`wardrobe-loadout:${FIXTURE_VERSION}:v${expectedVersion+1}`),
      requestFingerprint:await sha256(JSON.stringify(applyInput)),
    });
  }

  let visit=await db.prepare(
    `SELECT id,version FROM student_visits WHERE student_profile_id=? AND center_id=? AND checked_out_at IS NULL`
  ).bind(studentId,centerId).first<VisitRow>();
  if(!visit){
    const visitCount=await db.prepare(
      `SELECT COUNT(*) count FROM student_visits WHERE student_profile_id=? AND center_id=?`
    ).bind(studentId,centerId).first<VisitCountRow>();
    const generation=Number(visitCount?.count??0)+1;
    assert(Number.isSafeInteger(generation)&&generation>0,"PINORIA_VISIT_GENERATION_INVALID");
    const checked=await house.checkIn(context,{
      studentProfileId:studentId,centerId,presetId:null,checkedInAt:NOW,actorUserId,
      idempotencyKeyHash:await sha256(`pinoria-house-checkin:${FIXTURE_VERSION}:${studentId}:generation:${generation}`),
      requestFingerprint:await sha256(JSON.stringify({studentId,centerId,at:NOW,generation})),
    });
    visit={id:checked.visit.id,version:checked.visit.version};
  }

  const inventory=await wardrobe.inventory(studentId);
  const projection=await wardrobe.projection(studentId);
  assert(projection&&sameSlots(projection.slots,desired),"WARDROBE_LOADOUT_VERIFY_FAILED");
  const snapshot=await new PinoriaHouseService(db).snapshot(centerId);
  const present=snapshot.learners.find(row=>row.studentProfileId===studentId);
  assert(present,"PINORIA_HOUSE_PRESENCE_VERIFY_FAILED");
  assert(present.character.id===CHARACTER_ID,"PINORIA_CHARACTER_ID_DRIFT");
  assert(present.character.loadout&&sameSlots(present.character.loadout.slots,desired),"PINORIA_HOUSE_LOADOUT_VERIFY_FAILED");
  assert(inventory.ownedVariants.length>=PINORIA_WARDROBE_SLOTS.length,"WARDROBE_OWNERSHIP_VERIFY_FAILED");

  console.log(JSON.stringify({
    status:"PASS",fixtureVersion:FIXTURE_VERSION,centerId,studentProfileId:studentId,
    characterId:present.character.id,visitId:visit.id,loadoutVersion:projection.version,
    slots:projection.slots,ownedVariantCount:inventory.ownedVariants.length,
  }));

function spec(slot:PinoriaWardrobeSlot,itemSuffix:string,variantSuffix:string){
  return{
    slot,
    itemId:`019d3000-${itemSuffix}-7000-8000-000000000001`,
    variantId:`019d3000-${variantSuffix}-7000-8000-000000000001`,
    itemKey:`fixture-v1-${slot.toLowerCase().replaceAll("/","-")}`,
    variantKey:"fixture-v1",
  };
}
async function ensureCenter(db:D1Database){
  const existing=await db.prepare(
    `SELECT id,status FROM centers WHERE id=?`
  ).bind(CENTER_ID).first<CenterRow>();
  if(existing){
    assert(existing.status==="active","STAGING_CENTER_INACTIVE");
    return;
  }
  await db.prepare(
    `INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at)
     VALUES(?,?,'Pinoria Staging Fixture','Asia/Ho_Chi_Minh','active',?,?)`
  ).bind(CENTER_ID,"pinoria-staging-fixture",NOW,NOW).run();
}

async function ensureCharacter(db:D1Database){
  const preset=await db.prepare(
    `SELECT id,config_json FROM pinoria_character_presets WHERE status='ACTIVE' ORDER BY sort_order,id LIMIT 1`
  ).first<PresetRow>();
  assert(preset,"ACTIVE_PINORIA_PRESET_REQUIRED");
  const existing=await db.prepare(
    `SELECT id,source_preset_id,config_json FROM pinoria_characters WHERE student_profile_id=?`
  ).bind(STUDENT_ID).first<CharacterRow>();
  if(existing){
    assert(existing.id===CHARACTER_ID,"PINORIA_CHARACTER_ID_DRIFT");
    assert(existing.source_preset_id===preset.id,"PINORIA_CHARACTER_PRESET_DRIFT");
    assert(existing.config_json===preset.config_json,"PINORIA_CHARACTER_CONFIG_DRIFT");
    return;
  }
  await db.prepare(
    `INSERT INTO pinoria_characters(id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version)
     VALUES(?,?,?,?,?,?,1)`
  ).bind(CHARACTER_ID,STUDENT_ID,preset.id,preset.config_json,NOW,NOW).run();
}

async function ensureCatalog(db:D1Database){
  for(const entry of specs){
    await db.prepare(
      `INSERT OR IGNORE INTO pinoria_wearable_items(
        id,wearable_key,display_name,slot,rarity,set_id,metadata_json,status,created_at,updated_at,version
      ) VALUES(?,?,?,?,'COMMON',NULL,'{}','ACTIVE',?,?,1)`
    ).bind(entry.itemId,entry.itemKey,`Fixture v1 ${entry.slot}`,entry.slot,NOW,NOW).run();
    await db.prepare(
      `INSERT OR IGNORE INTO pinoria_wearable_variants(
        id,wearable_id,variant_key,display_name,status,created_at,updated_at,metadata_json,version
      ) VALUES(?,?,?,?,'ACTIVE',?,?,?,1)`
    ).bind(
      entry.variantId,entry.itemId,entry.variantKey,`Fixture v1 ${entry.slot}`,
      NOW,NOW,JSON.stringify({wardrobeMvpGrantable:true,fixtureVersion:FIXTURE_VERSION}),
    ).run();
    const row=await db.prepare(
      `SELECT v.id,v.wearable_id,v.variant_key,v.display_name variant_name,v.status variant_status,v.metadata_json,
              w.wearable_key item_key,w.display_name item_name,w.slot,w.rarity,w.set_id item_set_id,
              w.metadata_json item_metadata_json,w.status item_status
       FROM pinoria_wearable_variants v
       JOIN pinoria_wearable_items w ON w.id=v.wearable_id
       WHERE v.id=? AND w.id=?`
    ).bind(entry.variantId,entry.itemId).first<VariantCheckRow>();
    assert(row,"WARDROBE_CATALOG_ROW_MISSING");
    assert(row.wearable_id===entry.itemId&&row.variant_key===entry.variantKey&&row.variant_name===`Fixture v1 ${entry.slot}`,
      `WARDROBE_VARIANT_IDENTITY_DRIFT_${entry.slot}`);
    assert(row.item_key===entry.itemKey&&row.item_name===`Fixture v1 ${entry.slot}`&&row.slot===entry.slot,
      `WARDROBE_ITEM_IDENTITY_DRIFT_${entry.slot}`);
    assert(row.rarity==="COMMON"&&row.item_set_id===null&&row.item_status==="ACTIVE"&&row.variant_status==="ACTIVE",
      `WARDROBE_CATALOG_SEMANTIC_DRIFT_${entry.slot}`);
    assert(row.item_metadata_json==="{}",`WARDROBE_ITEM_METADATA_DRIFT_${entry.slot}`);
    const metadata=JSON.parse(row.metadata_json) as {wardrobeMvpGrantable?:unknown;fixtureVersion?:unknown};
    assert(metadata.wardrobeMvpGrantable===true&&metadata.fixtureVersion===FIXTURE_VERSION,
      `WARDROBE_VARIANT_METADATA_DRIFT_${entry.slot}`);
  }
}

function sameSlots(
  left:Record<PinoriaWardrobeSlot,CanonicalId<"pinoria_wearable_variant">|null>,
  right:Record<PinoriaWardrobeSlot,CanonicalId<"pinoria_wearable_variant">>,
){
  return PINORIA_WARDROBE_SLOTS.every(slot=>left[slot]===right[slot]);
}
async function sha256(value:string){
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
}
function assert(value:unknown,code:string):asserts value{
  if(!value)throw new Error(code);
}
