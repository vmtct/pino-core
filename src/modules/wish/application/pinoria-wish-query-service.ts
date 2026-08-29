import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { initialWishState } from "../domain/wish-engine";
import type { WishPullResult, WishState } from "../domain/wish-types";
import {
  WishRuntimeRepository,
  type PersistedWishDrawResult,
} from "../infrastructure/d1/wish-runtime-repository";
import { resolveWishRules } from "./wish-rules-registry";

interface BannerPresentationRow {
  id: string;
  banner_key: string;
  family_key: string;
  rules_version: string;
  starts_at: string;
  ends_at: string;
  display_name: string;
  story_hook: string;
  hero_asset_key: string;
  region_key: string;
  bearer_id: string;
  bearer_key: string;
  bearer_name: string;
  bearer_title: string;
  signature_set_id: string;
  set_key: string;
  set_name: string;
}
interface WearablePresentationRow {
  id: string;
  wearable_key: string;
  display_name: string;
  slot: "HEADWEAR" | "WINGS" | "OUTFIT";
  rarity: "COMMON" | "RARE" | "MYTHIC";
  pool_kind: "OFF_BANNER" | "RARE_POOL" | "COMMON_POOL" | null;
}

interface HistoryRow {
  id: string;
  banner_id: string;
  banner_name: string | null;
  bearer_name: string;
  pull_count: number;
  seed_spent: number;
  result_json: string;
  created_at: string;
}

export class PinoriaWishQueryService {
  readonly #runtime: WishRuntimeRepository;

  constructor(
    private readonly db: D1Database,
    private readonly clock: () => Date = () => new Date(),
  ) {
    this.#runtime = new WishRuntimeRepository(db);
  }

  async listActiveBanners(familyKey = "LIMITED_WARDROBE") {
    const at = this.clock().toISOString();
    const rows = (await this.db.prepare(`${bannerSelect()}
      WHERE b.family_key=? AND b.status='ACTIVE' AND b.starts_at<=? AND ?<b.ends_at
      ORDER BY b.starts_at,b.id
    `).bind(familyKey,at,at).all<BannerPresentationRow>()).results;
    return Promise.all(rows.map((row)=>this.projectBanner(row)));
  }
  async getActiveBanner(bannerId: CanonicalId<"pinoria_wish_banner">) {
    const at = this.clock().toISOString();
    const row = await this.db.prepare(`${bannerSelect()}
      WHERE b.id=? AND b.status='ACTIVE' AND b.starts_at<=? AND ?<b.ends_at
    `).bind(bannerId,at,at).first<BannerPresentationRow>();
    if (!row) bannerUnavailable();
    return this.projectBanner(row);
  }

  async getState(
    studentProfileId: CanonicalId<"student_profile">,
    bannerId: CanonicalId<"pinoria_wish_banner">,
  ) {
    await this.requireStudent(studentProfileId);
    const at = this.clock().toISOString();
    const loaded = await this.#runtime.loadBanner(bannerId,at);
    if (!loaded) bannerUnavailable();
    const rules = resolveWishRules(loaded.rulesVersion);
    const runtime = await this.#runtime.loadRuntime(studentProfileId,loaded.definition);
    const state = runtime?.state ?? initialWishState(loaded.definition.familyId,loaded.definition.bearerId);
    const balance = runtime?.walletBalance ?? 0;
    const signatureIds = signaturePieceIds(loaded.definition.signatureSet);
    const owned = signatureIds.filter((id)=>state.collection.ownedWearableIds.includes(id));
    const entitlements = (await this.db.prepare(`
      SELECT entitlement_key FROM pinoria_student_bearer_entitlements
      WHERE student_profile_id=? AND bearer_id=? ORDER BY entitlement_key
    `).bind(studentProfileId,loaded.definition.bearerId).all<{entitlement_key:string}>()).results;

    return {
      studentProfileId,bannerId,
      energySeedBalance:balance,
      canDrawOne:balance>=1,canDrawFive:balance>=5,
      pity:pityProjection(state,rules),
      bearer:{id:loaded.definition.bearerId,resonanceLevel:state.collection.resonanceLevel},
      signatureSet:{ownedPieceIds:owned,progress:{owned:owned.length,total:3 as const}},
      unlockedEntitlementKeys:entitlements.map((row)=>row.entitlement_key),
    };
  }
  async getHistory(studentProfileId:CanonicalId<"student_profile">,limit=20) {
    await this.requireStudent(studentProfileId);
    const bounded=Math.min(Math.max(limit,1),50);
    const rows=(await this.db.prepare(`
      SELECT d.id,d.banner_id,b.display_name banner_name,br.display_name bearer_name,
        d.pull_count,d.seed_spent,d.result_json,d.created_at
      FROM pinoria_wish_draws d
      JOIN pinoria_wish_banners b ON b.id=d.banner_id
      JOIN pinoria_wish_bearers br ON br.id=b.bearer_id
      WHERE d.student_profile_id=?
      ORDER BY d.created_at DESC,d.id DESC LIMIT ?
    `).bind(studentProfileId,bounded).all<HistoryRow>()).results;
    return rows.map((row)=>{
      const raw=JSON.parse(row.result_json) as PersistedWishDrawResult;
      return {
        drawId:parseCanonicalId<"pinoria_wish_draw">(row.id),
        bannerId:parseCanonicalId<"pinoria_wish_banner">(row.banner_id),
        bannerName:row.banner_name,
        bearerName:row.bearer_name,
        pullCount:row.pull_count,
        seedSpent:row.seed_spent,
        createdAt:row.created_at,
        pulls:raw.draw.pulls.map(projectPull),
      };
    });
  }

  private async requireStudent(studentProfileId:CanonicalId<"student_profile">) {
    const row=await this.db.prepare(`SELECT id FROM student_profiles WHERE id=? AND status='ACTIVE'`).bind(studentProfileId).first<{id:string}>();
    if(!row) throw new DomainError({code:ErrorCode.NotFound,message:"Active learner not found",category:"not_found",httpStatus:404});
  }

  private async projectBanner(row:BannerPresentationRow) {
    const rules=resolveWishRules(row.rules_version);
    const wearables=(await this.db.prepare(`
      SELECT w.id,w.wearable_key,w.display_name,w.slot,w.rarity,p.pool_kind
      FROM pinoria_wearable_items w
      LEFT JOIN pinoria_wish_banner_pool_entries p
        ON p.wearable_id=w.id AND p.banner_id=?
      WHERE w.status='ACTIVE' AND (w.set_id=? OR p.banner_id=?)
      ORDER BY CASE WHEN w.set_id=? THEN 0 ELSE 1 END,w.slot,w.display_name,w.id
    `).bind(row.id,row.signature_set_id,row.id,row.signature_set_id)
      .all<WearablePresentationRow>()).results;
    const item=(wearable:WearablePresentationRow)=>({
      id:parseCanonicalId<"pinoria_wearable_item">(wearable.id),
      key:wearable.wearable_key,
      displayName:wearable.display_name,
      slot:wearable.slot,
      rarity:wearable.rarity,
    });
    const signature=wearables.filter((wearable)=>wearable.pool_kind===null).map(item);
    const pool=(kind:Exclude<WearablePresentationRow["pool_kind"],null>)=>
      wearables.filter((wearable)=>wearable.pool_kind===kind).map(item);

    return {
      id:parseCanonicalId<"pinoria_wish_banner">(row.id),
      key:row.banner_key,
      displayName:row.display_name,
      familyKey:row.family_key,
      startsAt:row.starts_at,endsAt:row.ends_at,
      storyHook:row.story_hook,heroAssetKey:row.hero_asset_key,regionKey:row.region_key,
      bearer:{
        id:parseCanonicalId<"pinoria_wish_bearer">(row.bearer_id),
        key:row.bearer_key,displayName:row.bearer_name,title:row.bearer_title,
      },
      signatureSet:{
        id:parseCanonicalId<"pinoria_wearable_set">(row.signature_set_id),
        key:row.set_key,displayName:row.set_name,pieces:signature,
      },
      pool:{offBannerMythic:pool("OFF_BANNER"),rare:pool("RARE_POOL"),common:pool("COMMON_POOL")},
      guarantees:{
        rareWithin:rules.rareHardPity,
        mythicSoftPityStartsAt:rules.mythicSoftPity,
        mythicWithin:rules.mythicHardPity,
        featuredMythicRate:rules.featuredMythicRate,
        perfectMemoryRate:rules.perfectMemoryRate,
      },
      rulesVersion:rules.version,
    };
  }
}
export function projectWishDrawForStaff(result:PersistedWishDrawResult) {
  return {
    drawId:result.drawId,
    bannerId:result.bannerId,
    seedSpent:result.seedSpent,
    energySeedBalanceAfter:result.balanceAfter,
    rulesVersion:result.draw.rulesVersion,
    pulls:result.draw.pulls.map(projectPull),
  };
}

function projectPull(pull:WishPullResult) {
  return {
    pullIndex:pull.pullIndex,
    rarity:pull.rarity,
    source:pull.source,
    featured:pull.featured,
    perfectMemory:pull.perfectMemory,
    resonanceBefore:pull.resonanceBefore,
    resonanceAfter:pull.resonanceAfter,
    setProgressBefore:pull.setProgressBefore,
    setProgressAfter:pull.setProgressAfter,
    grants:{
      wearableIds:pull.grants.wearableIds,
      variantIds:pull.grants.variantIds,
      entitlementIds:pull.grants.entitlementIds,
      echo:pull.grants.echo,
    },
  };
}

function pityProjection(state:WishState,rules:ReturnType<typeof resolveWishRules>) {
  return {
    mythicSinceLastHit:state.pity.mythicSinceLastHit,
    nextMythicPityPosition:state.pity.mythicSinceLastHit+1,
    mythicSoftPityStartsAt:rules.mythicSoftPity,
    mythicGuaranteedWithin:rules.mythicHardPity,
    rareSinceLastHit:state.pity.rareSinceLastHit,
    nextRarePityPosition:state.pity.rareSinceLastHit+1,
    rareGuaranteedWithin:rules.rareHardPity,
    featuredGuarantee:state.pity.featuredGuarantee,
  };
}
function bannerSelect() {
  return `SELECT
    b.id,b.banner_key,b.family_key,b.rules_version,b.starts_at,b.ends_at,
    b.display_name,b.story_hook,b.hero_asset_key,b.region_key,
    br.id bearer_id,br.bearer_key,br.display_name bearer_name,br.title bearer_title,
    s.id signature_set_id,s.set_key,s.display_name set_name
    FROM pinoria_wish_banners b
    JOIN pinoria_wish_bearers br ON br.id=b.bearer_id
    JOIN pinoria_wearable_sets s ON s.id=b.signature_set_id`;
}

function signaturePieceIds(set:{headwearId:string;wingsId:string;outfitId:string}) {
  return [set.headwearId,set.wingsId,set.outfitId];
}

function bannerUnavailable():never {
  throw new DomainError({
    code:ErrorCode.PinoriaWishBannerUnavailable,
    message:"Wish banner is not active",
    category:"not_found",
    httpStatus:404,
  });
}
