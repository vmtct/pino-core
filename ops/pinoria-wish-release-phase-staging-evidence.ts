import { getPlatformProxy } from "wrangler";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { FounderWishCatalogService } from "../src/modules/wish/application/founder-wish-catalog-service";
import { FounderPinoriaWardCatalogService } from "../src/modules/pinoria/application/founder-pinoria-ward-catalog-service";
import { FounderWishBannerService } from "../src/modules/wish/application/founder-wish-banner-service";
import { FounderWishReleasePhaseService } from "../src/modules/wish/application/founder-wish-release-phase-service";
import { EnergySeedLedgerService } from "../src/modules/wish/application/energy-seed-ledger-service";
import { parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeTosLearningAsPrincipal } from "../src/transport/tos/tos-transport";

interface ProbeEnv { DB: D1Database }
interface BootstrapRow { founder_user_id:string; normalized_email:string }
interface OperatorRow { user_id:string; staff_member_id:string|null; user_status:string; staff_status:string|null; normalized_email:string }
interface RoleRow { id:string; status:string }
interface AssignmentRow { id:string; scope_type:string; scope_id:string|null }
interface PermissionRow { permission_key:string }
interface PityRow { mythic_since_last_hit:number; rare_since_last_hit:number; featured_guarantee:number; version:number }
interface CatalogItem { id:string; key:string; status:string; version:number; bearerId?:string; setId?:string|null; slot?:string; rarity?:string }
interface CatalogProjection { bearers:CatalogItem[]; sets:CatalogItem[]; wearables:CatalogItem[] }
const CENTER_ID="019d1000-0001-7000-8000-000000000001";
const TARGET_EMAIL=(process.env.PINO_STAGING_STAFF_EMAIL??"").trim().toLowerCase();
assert(TARGET_EMAIL,"STAGING_STAFF_EMAIL_REQUIRED");
const FAMILY="LIMITED_WARDROBE",RULES="pinoria-wish-v1-draft";
const PHASE_KEY="wish-0058-staging-evidence";
const STARTS_AT="2026-08-30T00:00:00.000Z",ENDS_AT="2026-09-02T00:00:00.000Z";
const ROLE_KEY="pinoria-wish-0058-staging";
const ROLE_PERMISSIONS=["pinoria.wish.draw","pinoria.wish.view"] as const;
const STUDENT_ID=parseCanonicalId<"student_profile">("01a05300-0058-7000-8000-000000000101");
const CHARACTER_ID="01a05300-0058-7000-8000-000000000102";
const context=createRequestContext("staging");
const platform=await getPlatformProxy<ProbeEnv>({
  configPath:"ops/wrangler.pinoria-wish-release-phase-staging.jsonc",
  remoteBindings:true,persist:false,envFiles:[],
});

try{
  const db=platform.env.DB;assert(db,"STAGING_DB_BINDING_UNAVAILABLE");
  await preflight(db);
  const founder=await founderPrincipal(db);
  const operator=await ensureOperatorAccess(db,founder);
  const catalog=new FounderWishCatalogService(db),ward=new FounderPinoriaWardCatalogService(db);
  const first=await ensureSignatureCatalog(catalog,ward,"aerin",1);
  const second=await ensureSignatureCatalog(catalog,ward,"luno",2);
  const pools=await ensurePools(catalog,ward);
  const phase=await ensurePhase(db);
  const wish=new FounderWishBannerService(db);
  const bannerOne=await ensureBanner(wish,phase.id,first,pools,1,"NEW");
  const bannerTwo=await ensureBanner(wish,phase.id,second,pools,2,"RERUN");
  const phaseDetail=await new FounderWishReleasePhaseService(db).get(phase.id);
  assert(phaseDetail.slots.length===2,"STAGING_PHASE_SLOT_COUNT_INVALID");
  assert(phaseDetail.slots.every(slot=>slot.status==="ACTIVE"),"STAGING_PHASE_SLOT_NOT_ACTIVE");
  await ensureLearner(db);
  await new EnergySeedLedgerService(db).grant(context,{
    studentProfileId:STUDENT_ID,amount:6,reason:"ADMIN_COMPENSATION",
    referenceType:"PINORIA_WISH_0058_STAGING",referenceId:"shared-pity-v1",
  });

  const runtimeEnv={...platform.env,APP_ENV:"staging"} as unknown as Env;
  const active=await tos(runtimeEnv,operator.principal,"GET","pinoria/wish/banners/active",{centerId:CENTER_ID,familyKey:FAMILY});
  assert(active.status===200,"STAGING_TOS_ACTIVE_BANNERS_FAILED");
  const banners=data<Array<{id:string;rulesVersion:string;releasePhase:{key:string;featuredSlot:number;releaseRole:string};guarantees:unknown}>>(active);
  assert(banners.length===2,"STAGING_TOS_ACTIVE_BANNER_COUNT_INVALID");
  assert(banners.map(item=>item.releasePhase.featuredSlot).join(",")==="1,2","STAGING_TOS_SLOT_ORDER_INVALID");
  assert(banners.every(item=>item.releasePhase.key===PHASE_KEY&&item.rulesVersion===RULES),"STAGING_TOS_PHASE_RULE_DRIFT");

  const beforeOne=await wishState(runtimeEnv,operator.principal,bannerOne.id);
  const beforeTwo=await wishState(runtimeEnv,operator.principal,bannerTwo.id);
  assert(JSON.stringify(beforeOne.pity)===JSON.stringify(beforeTwo.pity),"STAGING_SHARED_PITY_PRE_DRAW_MISMATCH");
  const draw=await tos(runtimeEnv,operator.principal,"POST","pinoria/wish/draw",{
    centerId:CENTER_ID,studentProfileId:STUDENT_ID,bannerId:bannerOne.id,count:1,
  },"wish-0058-staging-shared-pity-draw-v1");
  const replay=await tos(runtimeEnv,operator.principal,"POST","pinoria/wish/draw",{
    centerId:CENTER_ID,studentProfileId:STUDENT_ID,bannerId:bannerOne.id,count:1,
  },"wish-0058-staging-shared-pity-draw-v1");
  assert(draw.status===201&&replay.status===201,"STAGING_TOS_DRAW_FAILED");
  assert(JSON.stringify(draw.body)===JSON.stringify(replay.body),"STAGING_CORE_DRAW_REPLAY_DRIFT");
  const drawData=data<{drawId:string;energySeedBalanceAfter:number}>(draw);
  const pityRows=(await db.prepare(`SELECT mythic_since_last_hit,rare_since_last_hit,featured_guarantee,version
    FROM pinoria_wish_pity WHERE student_profile_id=? AND family_key=?`).bind(STUDENT_ID,FAMILY).all<PityRow>()).results;
  assert(pityRows.length===1,"STAGING_FAMILY_PITY_ROW_COUNT_INVALID");
  const pity=pityRows[0]!;
  const afterOne=await wishState(runtimeEnv,operator.principal,bannerOne.id);
  const afterTwo=await wishState(runtimeEnv,operator.principal,bannerTwo.id);
  assert(JSON.stringify(afterOne.pity)===JSON.stringify(afterTwo.pity),"STAGING_SHARED_PITY_POST_DRAW_MISMATCH");
  assert(afterOne.pity.mythicSinceLastHit===pity.mythic_since_last_hit,"STAGING_MYTHIC_PITY_PROJECTION_DRIFT");
  assert(afterOne.pity.rareSinceLastHit===pity.rare_since_last_hit,"STAGING_RARE_PITY_PROJECTION_DRIFT");
  assert(afterOne.pity.featuredGuarantee===(pity.featured_guarantee===1),"STAGING_FEATURED_GUARANTEE_DRIFT");
  const drawCount=await db.prepare(`SELECT count(*) total FROM pinoria_wish_draws WHERE student_profile_id=? AND banner_id=?`).bind(STUDENT_ID,bannerOne.id).first<{total:number}>();
  assert(drawCount?.total===1,"STAGING_DRAW_REPLAY_NOT_IDEMPOTENT");
  console.log(JSON.stringify({status:"PASS",phaseId:phase.id,phaseKey:PHASE_KEY,
    bannerIds:[bannerOne.id,bannerTwo.id],featuredSlots:[1,2],rulesVersion:RULES,
    studentProfileId:STUDENT_ID,drawId:drawData.drawId,energySeedBalanceAfter:drawData.energySeedBalanceAfter,
    pity:{...pity,featured_guarantee:pity.featured_guarantee===1}}));
}finally{await platform.dispose();}
async function preflight(db:D1Database){
  const latest=await db.prepare(`SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1`).first<{name:string}>();
  assert(latest?.name==="0076_remove_access_external_identities.sql","STAGING_MIGRATION_HEAD_NOT_0076");
  const wishMigration=await db.prepare(`SELECT count(*) total FROM d1_migrations WHERE name='0058_pinoria_wish_release_phase.sql'`).first<{total:number}>();
  assert(wishMigration?.total===1,"STAGING_WISH_0058_MIGRATION_MISSING");
  const fk=(await db.prepare(`PRAGMA foreign_key_check`).all()).results;
  assert(fk.length===0,"STAGING_FOREIGN_KEY_CHECK_FAILED");
  const operatorGate=await db.prepare(`SELECT u.status user_status,w.status staff_status
    FROM access_users u JOIN access_staff_password_credentials p ON p.user_id=u.id
    LEFT JOIN workforce_staff_members w ON w.id=u.staff_member_id
    WHERE p.login_identifier=?`).bind(TARGET_EMAIL)
    .first<{user_status:string;staff_status:string|null}>();
  assert(operatorGate?.user_status==="active"&&operatorGate.staff_status==="active","STAGING_TOS_OPERATOR_INACTIVE");
  const rule=await db.prepare(`SELECT status,definition_hash FROM pinoria_wish_rule_versions WHERE rules_key=?`).bind(RULES).first<{status:string;definition_hash:string|null}>();
  assert(rule?.status==="PUBLISHED"&&!!rule.definition_hash,"STAGING_WISH_RULE_UNAVAILABLE");
  const target=await db.prepare(`SELECT id,family_key,starts_at,ends_at,rules_version,status,max_featured_slots FROM pinoria_wish_release_phases WHERE phase_key=?`).bind(PHASE_KEY).first<Record<string,unknown>>();
  if(target){
    assert(target.family_key===FAMILY&&target.starts_at===STARTS_AT&&target.ends_at===ENDS_AT&&target.rules_version===RULES,"STAGING_TARGET_PHASE_DRIFT");
    assert(target.status!=="RETIRED"&&target.max_featured_slots===2,"STAGING_TARGET_PHASE_UNUSABLE");
  }
  const targetId=typeof target?.id==="string"?target.id:"";
  const conflict=await db.prepare(`SELECT phase_key FROM pinoria_wish_release_phases
    WHERE phase_key<>? AND family_key=? AND status='PUBLISHED' AND ?<ends_at AND starts_at<? LIMIT 1`)
    .bind(PHASE_KEY,FAMILY,STARTS_AT,ENDS_AT).first<{phase_key:string}>();
  assert(!conflict,`STAGING_PHASE_CONFLICT_${conflict?.phase_key??"UNKNOWN"}`);
  const bannerConflict=await db.prepare(`SELECT banner_key FROM pinoria_wish_banners
    WHERE family_key=? AND status IN ('SCHEDULED','ACTIVE') AND ?<ends_at AND starts_at<?
      AND (?='' OR release_phase_id IS NULL OR release_phase_id<>?) LIMIT 1`)
    .bind(FAMILY,STARTS_AT,ENDS_AT,targetId,targetId).first<{banner_key:string}>();
  assert(!bannerConflict,`STAGING_BANNER_CONFLICT_${bannerConflict?.banner_key??"UNKNOWN"}`);
}
async function founderPrincipal(db:D1Database):Promise<AccessPrincipal>{
  const row=await db.prepare(`SELECT founder_user_id,normalized_email FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'`).first<BootstrapRow>();
  assert(row,"STAGING_FOUNDER_BOOTSTRAP_MISSING");
  return{userId:parseCanonicalId<"access_user">(row.founder_user_id),staffMemberId:null,
    externalProvider:"local_password",externalSubject:`local-password:${row.founder_user_id}`,email:row.normalized_email};
}

async function ensureOperatorAccess(db:D1Database,founder:AccessPrincipal){
  const row=await db.prepare(`SELECT u.id user_id,u.staff_member_id,u.status user_status,w.status staff_status,
    p.login_identifier normalized_email FROM access_users u
    JOIN access_staff_password_credentials p ON p.user_id=u.id
    LEFT JOIN workforce_staff_members w ON w.id=u.staff_member_id
    WHERE p.login_identifier=?`).bind(TARGET_EMAIL).first<OperatorRow>();
  assert(row&&row.user_status==="active"&&row.staff_member_id&&row.staff_status==="active","STAGING_TOS_OPERATOR_UNAVAILABLE");
  const access=new AccessService(db),role=await db.prepare(`SELECT id,status FROM access_roles WHERE role_key=?`).bind(ROLE_KEY).first<RoleRow>();
  let roleId:CanonicalId<"access_role">;
  if(!role)roleId=await access.createRole(context,founder,{roleKey:ROLE_KEY,displayName:"Pinoria Wish 0058 Staging",permissionKeys:[...ROLE_PERMISSIONS]});
  else{assert(role.status==="active","STAGING_WISH_ROLE_INACTIVE");roleId=parseCanonicalId<"access_role">(role.id);await assertRolePermissions(db,roleId);}
  const userId=parseCanonicalId<"access_user">(row.user_id),assignments=(await db.prepare(`SELECT id,scope_type,scope_id FROM access_role_assignments WHERE user_id=? AND role_id=? AND status='active'`).bind(userId,roleId).all<AssignmentRow>()).results;
  assert(assignments.length<=1,"STAGING_WISH_ROLE_ASSIGNMENT_DUPLICATE");
  if(assignments[0])assert(assignments[0].scope_type==="CENTER"&&assignments[0].scope_id===CENTER_ID,"STAGING_WISH_ROLE_SCOPE_DRIFT");
  else await access.assignRole(context,founder,{userId,roleId,scopeType:"CENTER",scopeId:parseCanonicalId<"center">(CENTER_ID)});
  const principal:AccessPrincipal={userId,staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),externalProvider:"local_password",externalSubject:`local-password:${userId}`,email:row.normalized_email};
  return{userId,principal};
}

async function assertRolePermissions(db:D1Database,roleId:CanonicalId<"access_role">){
  const rows=(await db.prepare(`SELECT p.permission_key FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id WHERE rp.role_id=? ORDER BY p.permission_key`).bind(roleId).all<PermissionRow>()).results;
  const actual=rows.map(row=>row.permission_key).sort(),expected=[...ROLE_PERMISSIONS].sort();
  assert(actual.length===expected.length&&actual.every((value,index)=>value===expected[index]),"STAGING_WISH_ROLE_PERMISSION_DRIFT");
}

async function ensureSignatureCatalog(catalog:FounderWishCatalogService,ward:FounderPinoriaWardCatalogService,prefix:string,index:number){
  const bearer=await ensureBearer(catalog,`${prefix}-wish-0058-staging`,`${prefix.toUpperCase()} 0058`,`Keeper ${index}`);
  const set=await ensureSet(catalog,`${prefix}-wish-0058-set`,bearer.id,`${prefix.toUpperCase()} Evidence Set`);
  const head=await ensureWearable(catalog,ward,`${prefix}-wish-0058-head`,`HEADWEAR`,`MYTHIC`,set.id);
  const wings=await ensureWearable(catalog,ward,`${prefix}-wish-0058-wings`,`BACK`,`MYTHIC`,set.id);
  const outfit=await ensureWearable(catalog,ward,`${prefix}-wish-0058-outfit`,`OUTFIT`,`MYTHIC`,set.id);
  return{bearerId:parseCanonicalId<"pinoria_wish_bearer">(bearer.id),setId:parseCanonicalId<"pinoria_wearable_set">(set.id),signature:[head,wings,outfit]};
}
async function ensureBearer(catalog:FounderWishCatalogService,key:string,displayName:string,title:string){
  const current=(await catalog.catalog() as unknown as CatalogProjection).bearers.find(item=>item.key===key);
  if(current){assert(current.status!=="ARCHIVED","STAGING_BEARER_ARCHIVED");return current.status==="ACTIVE"?current:catalog.updateBearer(context,parseCanonicalId<"pinoria_wish_bearer">(current.id),current.version,{displayName,title,loreText:"Synthetic Wish 0058 staging evidence.",regionKey:"staging",heroAssetKey:`pinoria/staging/${key}`,metadata:{fixture:"wish-0058"},status:"ACTIVE"}) as unknown as Promise<CatalogItem>;}
  const created=await catalog.createBearer(context,{key,displayName,title,loreText:"Synthetic Wish 0058 staging evidence.",regionKey:"staging",heroAssetKey:`pinoria/staging/${key}`,metadata:{fixture:"wish-0058"}}) as unknown as CatalogItem;
  return catalog.updateBearer(context,parseCanonicalId<"pinoria_wish_bearer">(created.id),created.version,{displayName,title,loreText:"Synthetic Wish 0058 staging evidence.",regionKey:"staging",heroAssetKey:`pinoria/staging/${key}`,metadata:{fixture:"wish-0058"},status:"ACTIVE"}) as unknown as Promise<CatalogItem>;
}
async function ensureSet(catalog:FounderWishCatalogService,key:string,bearerId:string,displayName:string){
  const current=(await catalog.catalog() as unknown as CatalogProjection).sets.find(item=>item.key===key);
  if(current){assert(current.bearerId===bearerId&&current.status!=="ARCHIVED","STAGING_SET_DRIFT");if(current.status==="ACTIVE")return current;return catalog.updateSet(context,parseCanonicalId<"pinoria_wearable_set">(current.id),current.version,{bearerId:parseCanonicalId<"pinoria_wish_bearer">(bearerId),displayName,descriptionText:"Synthetic Wish 0058 staging evidence set.",metadata:{fixture:"wish-0058"},status:"ACTIVE"}) as unknown as Promise<CatalogItem>;}
  const created=await catalog.createSet(context,{key,bearerId:parseCanonicalId<"pinoria_wish_bearer">(bearerId),displayName,descriptionText:"Synthetic Wish 0058 staging evidence set.",metadata:{fixture:"wish-0058"}}) as unknown as CatalogItem;
  return catalog.updateSet(context,parseCanonicalId<"pinoria_wearable_set">(created.id),created.version,{bearerId:parseCanonicalId<"pinoria_wish_bearer">(bearerId),displayName,descriptionText:"Synthetic Wish 0058 staging evidence set.",metadata:{fixture:"wish-0058"},status:"ACTIVE"}) as unknown as Promise<CatalogItem>;
}
async function ensureWearable(catalog:FounderWishCatalogService,ward:FounderPinoriaWardCatalogService,key:string,slot:"HEAD/HAIR"|"FACE"|"HEADWEAR"|"OUTFIT"|"BACK",rarity:"COMMON"|"RARE"|"MYTHIC",setId:string|null):Promise<CatalogItem>{
  const view=await ward.catalog();let item=view.items.find(candidate=>candidate.key===key);
  if(item){assert(item.status!=="ARCHIVED"&&item.itemType==="WEARABLE"&&item.wearableKind==="STANDARD"&&item.slot===slot,"STAGING_WARD_ITEM_DRIFT");}
  else item=await ward.createItem(context,{key,displayName:key,descriptionText:"Synthetic Wish 0058 staging evidence wearable.",itemType:"WEARABLE",wearableKind:"STANDARD",slot,collectionKey:"wish-0058-staging",seasonKey:null,gender:"ALL",rarityStars:rarity==="MYTHIC"?5:rarity==="RARE"?3:1,tags:["wish-0058","staging"],metadata:{fixture:"wish-0058"}});
  const refreshed=await ward.catalog();let variant=refreshed.variants.find(candidate=>candidate.wearableId===item!.id&&candidate.key===`${key}-default`);
  const render={displayName:`${key} default`,renderMode:"LAYER" as const,assetKey:`pinoria/staging/${key}.png`,posterAssetKey:null,renderMetadata:{anchor:"CENTER",zIndex:slot==="BACK"?10:slot==="OUTFIT"?20:30},assetRevision:"wish-0058-staging-v1",assetChecksum:`wish-0058-${key}`,metadata:{fixture:"wish-0058"}};
  if(!variant)variant=await ward.createVariant(context,{key:`${key}-default`,wearableId:parseCanonicalId<"pinoria_wearable_item">(item.id),...render});
  assert(variant.status!=="ARCHIVED","STAGING_WARD_VARIANT_ARCHIVED");
  if(variant.status!=="ACTIVE")variant=await ward.updateVariant(context,parseCanonicalId<"pinoria_wearable_variant">(variant.id),variant.version,{...render,status:"ACTIVE"});
  if(item.status!=="ACTIVE"||item.defaultVariantId!==variant.id)item=await ward.updateItem(context,parseCanonicalId<"pinoria_wearable_item">(item.id),item.version,{displayName:item.displayName,descriptionText:item.descriptionText,itemType:item.itemType,wearableKind:item.wearableKind,slot:item.slot,collectionKey:item.collectionKey,seasonKey:item.seasonKey,gender:item.gender,rarityStars:item.rarityStars,tags:item.tags,metadata:item.metadata,status:"ACTIVE",defaultVariantId:parseCanonicalId<"pinoria_wearable_variant">(variant.id)});
  await catalog.configureWearableProjection(context,parseCanonicalId<"pinoria_wearable_item">(item.id),{rarity,setId:setId?parseCanonicalId<"pinoria_wearable_set">(setId):null});
  return{id:item.id,key:item.key,status:item.status,version:item.version,slot,rarity,setId};
}
async function ensurePools(catalog:FounderWishCatalogService,ward:FounderPinoriaWardCatalogService){
  const off=await ensureWearable(catalog,ward,"wish-0058-staging-off-mythic","BACK","MYTHIC",null);
  const rare=await ensureWearable(catalog,ward,"wish-0058-staging-rare","OUTFIT","RARE",null);
  const common=await ensureWearable(catalog,ward,"wish-0058-staging-common","HEADWEAR","COMMON",null);
  return{
    offBannerMythic:[{wearableId:parseCanonicalId<"pinoria_wearable_item">(off.id)}],
    rare:[{wearableId:parseCanonicalId<"pinoria_wearable_item">(rare.id)}],
    common:[{wearableId:parseCanonicalId<"pinoria_wearable_item">(common.id)}],
  };
}

async function ensurePhase(db:D1Database){
  const service=new FounderWishReleasePhaseService(db);
  let phase=(await service.list()).find(item=>item.key===PHASE_KEY);
  if(!phase)phase=await service.createDraft(context,{phaseKey:PHASE_KEY,familyKey:FAMILY,startsAt:STARTS_AT,endsAt:ENDS_AT,rulesVersion:RULES,maxFeaturedSlots:2});
  assert(phase.familyKey===FAMILY&&phase.startsAt===STARTS_AT&&phase.endsAt===ENDS_AT&&phase.rulesVersion===RULES&&phase.maxFeaturedSlots===2,"STAGING_PHASE_PROJECTION_DRIFT");
  if(phase.status==="DRAFT")phase=await service.publish(context,parseCanonicalId<"pinoria_wish_release_phase">(phase.id),phase.version);
  assert(phase.status==="PUBLISHED","STAGING_PHASE_NOT_PUBLISHED");
  return{...phase,id:parseCanonicalId<"pinoria_wish_release_phase">(phase.id)};
}

async function ensureBanner(
  wish:FounderWishBannerService,phaseId:CanonicalId<"pinoria_wish_release_phase">,
  signature:{bearerId:CanonicalId<"pinoria_wish_bearer">;setId:CanonicalId<"pinoria_wearable_set">},
  pools:Awaited<ReturnType<typeof ensurePools>>,slot:1|2,releaseRole:"NEW"|"RERUN",
){
  const key=`wish-0058-staging-slot-${slot}`;
  let banner=(await wish.list()).find(item=>item.key===key);
  if(!banner)banner=await wish.createDraft(context,{bannerKey:key,familyKey:FAMILY,bearerId:signature.bearerId,signatureSetId:signature.setId,rulesVersion:RULES,startsAt:STARTS_AT,endsAt:ENDS_AT,displayName:`Wish 0058 Slot ${slot}`,storyHook:`Synthetic staging slot ${slot}`,heroAssetKey:`pinoria/staging/wish-0058-slot-${slot}`,regionKey:"staging",presentation:{profileKey:"wish-reveal-v1",themeKey:"wish-0058-staging",backgroundAssetKey:null,vfxProfileKey:null,musicAssetKey:null},pools});
  assert(banner.bearerId===signature.bearerId&&banner.signatureSetId===signature.setId,"STAGING_BANNER_CATALOG_DRIFT");
  assert(banner.status!=="RETIRED","STAGING_BANNER_RETIRED");
  if(banner.status==="DRAFT"&&!banner.releasePhaseId){
    await new FounderWishReleasePhaseService(platform.env.DB).assignBanner(context,phaseId,{bannerId:parseCanonicalId<"pinoria_wish_banner">(banner.id),expectedBannerVersion:banner.version,featuredSlot:slot,releaseRole});
    banner=await wish.get(parseCanonicalId<"pinoria_wish_banner">(banner.id));
  }
  assert(banner.releasePhaseId===phaseId&&banner.featuredSlot===slot&&banner.rulesVersion===RULES,"STAGING_BANNER_PHASE_ASSIGNMENT_DRIFT");
  if(banner.status==="DRAFT")banner=await wish.schedule(context,parseCanonicalId<"pinoria_wish_banner">(banner.id),banner.version);
  if(banner.status==="SCHEDULED")banner=await wish.activate(context,parseCanonicalId<"pinoria_wish_banner">(banner.id),banner.version);
  assert(banner.status==="ACTIVE","STAGING_BANNER_NOT_ACTIVE");
  return{...banner,id:parseCanonicalId<"pinoria_wish_banner">(banner.id)};
}

async function ensureLearner(db:D1Database){
  const at="2026-08-30T13:00:00.000Z";
  await db.prepare(`INSERT OR IGNORE INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version)
    VALUES(?,'Wish 0058 Staging Learner',2018,'YEAR_ONLY','ACTIVE',?,?,1)`).bind(STUDENT_ID,at,at).run();
  const learner=await db.prepare(`SELECT status FROM student_profiles WHERE id=?`).bind(STUDENT_ID).first<{status:string}>();
  assert(learner?.status==="ACTIVE","STAGING_WISH_LEARNER_DRIFT");
  const preset=await db.prepare(`SELECT id FROM pinoria_character_presets WHERE id='019c0000-0001-7000-8000-000000000001' AND status='ACTIVE'`).first<{id:string}>();
  assert(preset,"STAGING_CHARACTER_PRESET_MISSING");
  await db.prepare(`INSERT OR IGNORE INTO pinoria_characters(id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version)
    VALUES(?,?,?, '{}',?,?,1)`).bind(CHARACTER_ID,STUDENT_ID,preset.id,at,at).run();
  const character=await db.prepare(`SELECT id FROM pinoria_characters WHERE student_profile_id=?`).bind(STUDENT_ID).first<{id:string}>();
  assert(character?.id===CHARACTER_ID,"STAGING_WISH_CHARACTER_DRIFT");
  const visitId="01a05300-0058-7000-8000-000000000103";
  await db.prepare(`INSERT OR IGNORE INTO student_visits(id,student_profile_id,center_id,checked_in_at,created_at,updated_at,version)
    VALUES(?,?,?,?,?,?,1)`).bind(visitId,STUDENT_ID,CENTER_ID,at,at,at).run();
  const open=await db.prepare(`SELECT id FROM student_visits WHERE student_profile_id=? AND center_id=? AND checked_out_at IS NULL ORDER BY checked_in_at DESC,id DESC LIMIT 1`).bind(STUDENT_ID,CENTER_ID).first<{id:string}>();
  assert(open?.id===visitId,"STAGING_WISH_OPEN_VISIT_DRIFT");
}

async function wishState(env:Env,principal:AccessPrincipal,bannerId:CanonicalId<"pinoria_wish_banner">){
  const response=await tos(env,principal,"GET","pinoria/wish/state",{centerId:CENTER_ID,studentProfileId:STUDENT_ID,bannerId});
  assert(response.status===200,"STAGING_TOS_WISH_STATE_FAILED");
  return data<{energySeedBalance:number;pity:{mythicSinceLastHit:number;rareSinceLastHit:number;featuredGuarantee:boolean}}>(response);
}

async function tos(env:Env,principal:AccessPrincipal,method:"GET"|"POST",path:string,body:Record<string,unknown>,idempotencyKey?:string){
  return executeTosLearningAsPrincipal(env,{method,path,body,...(idempotencyKey?{idempotencyKey}:{})},principal);
}
function data<T>(response:Awaited<ReturnType<typeof executeTosLearningAsPrincipal>>):T{
  const body=response.body as {data?:T;error?:unknown};
  assert(body&&body.data!==undefined,`STAGING_TOS_RESPONSE_MISSING_DATA_${JSON.stringify(body?.error??null)}`);
  return body.data;
}

function assert(condition:unknown,message:string):asserts condition{
  if(!condition)throw new Error(message);
}
