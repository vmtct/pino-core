import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { WearablePoolEntry, WishBannerDefinition } from "../domain/wish-types";
import type { WishBannerSnapshot, WishBannerSnapshotItem } from "../domain/wish-banner-snapshot";
import { parseWishBannerExperienceJson } from "../domain/wish-presentation-config";
import { loadWishRules } from "./wish-rules-registry";
import {isUsableWardRender,type WardRenderMode} from "../../pinoria/domain/ward-render-contract";

interface BannerRow {
  id:string; banner_key:string; family_key:string; bearer_id:string; signature_set_id:string; rules_version:string;
  starts_at:string; ends_at:string; display_name:string|null; story_hook:string|null; hero_asset_key:string|null; region_key:string|null; presentation_json:string;
  bearer_key:string; bearer_name:string; bearer_title:string; bearer_status:string;
  set_key:string; set_name:string; set_status:string;
}
interface ItemRow {
  id:string; wearable_key:string; display_name:string; slot:WishBannerSnapshotItem["slot"];
  rarity:WishBannerSnapshotItem["rarity"]; set_id:string|null; status:string; metadata_json:string;
}
interface PoolRow extends ItemRow {
  pool_kind:"OFF_BANNER"|"RARE_POOL"|"COMMON_POOL";
  weight:number;
}

export async function buildWishBannerSnapshot(
  db:D1Database,
  bannerId:CanonicalId<"pinoria_wish_banner">,
):Promise<WishBannerSnapshot> {
  const row=await loadBannerRow(db,bannerId);
  if(!row) invalid("Wish banner draft was not found");
  await loadWishRules(db,row.rules_version);
  validatePresentation(row);
  if(row.bearer_status!=="ACTIVE")invalid("Wish bearer must be ACTIVE before publishing");
  if(row.set_status!=="ACTIVE")invalid("Wish signature set must be ACTIVE before publishing");

  const pieces=(await db.prepare(`
    SELECT id,wearable_key,display_name,slot,rarity,set_id,status,metadata_json
    FROM pinoria_wearable_items WHERE set_id=? ORDER BY slot,id
  `).bind(row.signature_set_id).all<ItemRow>()).results.filter((item)=>item.status==="ACTIVE");
  const headwear=pieces.find((item)=>item.slot==="HEADWEAR");
  const wings=pieces.find((item)=>item.slot==="BACK");
  const outfit=pieces.find((item)=>item.slot==="OUTFIT");
  if(pieces.length!==3||!headwear||!wings||!outfit||pieces.some((item)=>item.rarity!=="MYTHIC")){
    invalid("Published signature set must contain exactly three ACTIVE MYTHIC pieces, one per slot");
  }

  const pools=(await db.prepare(`
    SELECT w.id,w.wearable_key,w.display_name,w.slot,w.rarity,w.set_id,w.status,w.metadata_json,p.pool_kind,p.weight
    FROM pinoria_wish_banner_pool_entries p JOIN pinoria_wearable_items w ON w.id=p.wearable_id
    WHERE p.banner_id=? ORDER BY p.pool_kind,p.id
  `).bind(row.id).all<PoolRow>()).results;
  validatePools(row,pools,pieces);
  const entries=await Promise.all(pools.map(async(pool):Promise<[PoolRow,WearablePoolEntry]>=>{
    const variants=(await db.prepare(`
      SELECT id,render_mode renderMode,asset_key assetKey,poster_asset_key posterAssetKey,render_metadata_json renderMetadataJson,asset_revision assetRevision,asset_checksum assetChecksum
      FROM pinoria_wearable_variants WHERE wearable_id=? AND status='ACTIVE' ORDER BY id
    `).bind(pool.id).all<{id:string;renderMode:WardRenderMode;assetKey:string|null;posterAssetKey:string|null;renderMetadataJson:string;assetRevision:string|null;assetChecksum:string|null}>()).results
      .filter((variant)=>usableVariant(variant));
    if(variants.length===0)invalid("Wish pool item must have at least one ACTIVE render-valid Ward variant");
    return [pool,{wearableId:pool.id,slot:pool.slot,variantIds:variants.map((variant)=>variant.id),weight:pool.weight}];
  }));
  const unlockRows=(await db.prepare(`
    SELECT resonance_level,entitlement_key FROM pinoria_bearer_resonance_unlocks
    WHERE bearer_id=? ORDER BY resonance_level,entitlement_key
  `).bind(row.bearer_id).all<{resonance_level:number;entitlement_key:string}>()).results;
  const resonanceUnlockIds:WishBannerDefinition["resonanceUnlockIds"]={};
  for(const unlock of unlockRows){
    if(!Number.isInteger(unlock.resonance_level)||unlock.resonance_level<0||unlock.resonance_level>6)invalid("Bearer resonance unlock level is invalid");
    const level=unlock.resonance_level as 0|1|2|3|4|5|6;
    resonanceUnlockIds[level]=[...(resonanceUnlockIds[level]??[]),unlock.entitlement_key];
  }
  const byPool=(kind:PoolRow["pool_kind"])=>entries.filter(([pool])=>pool.pool_kind===kind).map(([,entry])=>entry);
  const definition:WishBannerDefinition={
    id:row.id,familyId:row.family_key,bearerId:row.bearer_id,
    signatureSet:{headwearId:headwear.id,backId:wings.id,outfitId:outfit.id},
    offBannerMythicPool:byPool("OFF_BANNER"),rarePool:byPool("RARE_POOL"),commonPool:byPool("COMMON_POOL"),
    resonanceUnlockIds,
  };
  const presentationItem=(item:ItemRow):WishBannerSnapshotItem=>({
    id:item.id,key:item.wearable_key,displayName:item.display_name,slot:item.slot,rarity:item.rarity,
    layerAssetKey:readLayerAssetKey(item.metadata_json),
  });
  const presentPool=(kind:PoolRow["pool_kind"])=>pools.filter((item)=>item.pool_kind===kind).map(presentationItem);
  const experience=parseWishBannerExperienceJson(row.presentation_json);
  return {
    schemaVersion:1,
    rulesVersion:row.rules_version,
    definition,
    presentation:{
      ...(experience?{experience}:{}),
      banner:{
        key:row.banner_key,displayName:row.display_name!,storyHook:row.story_hook!,heroAssetKey:row.hero_asset_key!,
        regionKey:row.region_key!,startsAt:row.starts_at,endsAt:row.ends_at,
      },
      bearer:{key:row.bearer_key,displayName:row.bearer_name,title:row.bearer_title},
      signatureSet:{id:row.signature_set_id,key:row.set_key,displayName:row.set_name,pieces:pieces.map(presentationItem)},
      pools:{offBannerMythic:presentPool("OFF_BANNER"),rare:presentPool("RARE_POOL"),common:presentPool("COMMON_POOL")},
    },
  };
}


async function loadBannerRow(db:D1Database,bannerId:CanonicalId<"pinoria_wish_banner">):Promise<BannerRow|null>{
  return db.prepare(`SELECT b.id,b.banner_key,b.family_key,b.bearer_id,b.signature_set_id,b.rules_version,
    b.starts_at,b.ends_at,b.display_name,b.story_hook,b.hero_asset_key,b.region_key,b.presentation_json,
    br.bearer_key,br.display_name bearer_name,br.title bearer_title,br.status bearer_status,
    s.set_key,s.display_name set_name,s.status set_status
    FROM pinoria_wish_banners b JOIN pinoria_wish_bearers br ON br.id=b.bearer_id
    JOIN pinoria_wearable_sets s ON s.id=b.signature_set_id WHERE b.id=?`)
    .bind(bannerId).first<BannerRow>();
}
function validatePresentation(row:BannerRow):void {
  const fields=[row.display_name,row.story_hook,row.hero_asset_key,row.region_key];
  if(fields.some((value)=>typeof value!=="string"||!value.trim()))invalid("Wish banner presentation is incomplete");
  const start=Date.parse(row.starts_at),end=Date.parse(row.ends_at);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)invalid("Wish banner schedule is invalid");
  if(!row.family_key.trim())invalid("Wish banner family is required");
}

function validatePools(row:BannerRow,pools:PoolRow[],pieces:ItemRow[]):void {
  const signatureIds=new Set(pieces.map((item)=>item.id));
  const kinds:PoolRow["pool_kind"][]=["OFF_BANNER","RARE_POOL","COMMON_POOL"];
  for(const kind of kinds)if(!pools.some((item)=>item.pool_kind===kind))invalid(`Wish ${kind} must contain at least one item`);
  for(const item of pools){
    if(item.status!=="ACTIVE")invalid(`Wish pool item ${item.wearable_key} must be ACTIVE`);
    if(signatureIds.has(item.id)||item.set_id===row.signature_set_id)invalid("Signature set pieces cannot appear in off-banner pools");
    if(!Number.isFinite(item.weight)||item.weight<=0)invalid("Wish pool weight must be positive");
    if(item.pool_kind==="OFF_BANNER"&&item.rarity!=="MYTHIC")invalid("Off-banner pool must contain MYTHIC wearables");
    if(item.pool_kind==="RARE_POOL"&&item.rarity!=="RARE")invalid("Rare pool must contain RARE wearables");
    if(item.pool_kind==="COMMON_POOL"&&item.rarity!=="COMMON")invalid("Common pool must contain COMMON wearables");
  }
}

function readLayerAssetKey(value:string):string|null{
  const parsed=JSON.parse(value) as unknown;
  if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))return null;
  const candidate=(parsed as Record<string,unknown>).layerAssetKey;
  return typeof candidate==="string"&&candidate.trim()?candidate.trim():null;
}

function usableVariant(variant:{renderMode:WardRenderMode;assetKey:string|null;posterAssetKey:string|null;renderMetadataJson:string;assetRevision:string|null;assetChecksum:string|null}){
  try{
    const renderMetadata=JSON.parse(variant.renderMetadataJson) as Record<string,unknown>;
    return isUsableWardRender({renderMode:variant.renderMode,assetKey:variant.assetKey,posterAssetKey:variant.posterAssetKey,renderMetadata,assetRevision:variant.assetRevision,assetChecksum:variant.assetChecksum});
  }catch{return false;}
}

function invalid(message:string):never {
  throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});
}
