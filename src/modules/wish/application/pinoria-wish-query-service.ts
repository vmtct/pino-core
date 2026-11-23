import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { initialWishState } from "../domain/wish-engine";
import { hashWishBannerSnapshot, parseWishBannerSnapshot } from "../domain/wish-banner-snapshot";
import type { WishPullResult, WishRules, WishState } from "../domain/wish-types";
import {
  WishRuntimeRepository,
  type PersistedWishDrawResult,
} from "../infrastructure/d1/wish-runtime-repository";
import { loadWishRules } from "./wish-rules-registry";

interface BannerPresentationRow {
  id:string;rules_version:string;definition_snapshot_json:string;definition_hash:string;phase_key:string|null;featured_slot:number|null;release_role:string|null;
}
interface HistoryRow {
  id: string;
  banner_id: string;
  banner_name: string | null;
  definition_snapshot_json:string;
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
      ORDER BY COALESCE(b.featured_slot,99),b.starts_at,b.id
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
    const rules = await loadWishRules(this.db,loaded.rulesVersion);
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
      SELECT d.id,d.banner_id,b.display_name banner_name,b.definition_snapshot_json,
        d.pull_count,d.seed_spent,d.result_json,d.created_at
      FROM pinoria_wish_draws d
      JOIN pinoria_wish_banners b ON b.id=d.banner_id
      WHERE d.student_profile_id=?
      ORDER BY d.created_at DESC,d.id DESC LIMIT ?
    `).bind(studentProfileId,bounded).all<HistoryRow>()).results;
    return rows.map((row)=>{
      const raw=JSON.parse(row.result_json) as PersistedWishDrawResult;
      return {
        drawId:parseCanonicalId<"pinoria_wish_draw">(row.id),
        bannerId:parseCanonicalId<"pinoria_wish_banner">(row.banner_id),
        bannerName:row.banner_name,
        bearerName:parseWishBannerSnapshot(row.definition_snapshot_json).presentation.bearer.displayName,
        pullCount:row.pull_count,
        seedSpent:row.seed_spent,
        createdAt:row.created_at,
        pulls:raw.draw.pulls.map(projectPull),
      };
    });
  }

  private async requireStudent(studentProfileId:CanonicalId<"student_profile">) {
    const row=await this.db.prepare(`SELECT id FROM student_profile_identity_view WHERE id=? AND status='ACTIVE'`).bind(studentProfileId).first<{id:string}>();
    if(!row) throw new DomainError({code:ErrorCode.NotFound,message:"Active learner not found",category:"not_found",httpStatus:404});
  }

  private async projectBanner(row:BannerPresentationRow) {
    const snapshot=parseWishBannerSnapshot(row.definition_snapshot_json),rules=await loadWishRules(this.db,row.rules_version);
    if(await hashWishBannerSnapshot(snapshot)!==row.definition_hash)throw new DomainError({code:ErrorCode.PinoriaWishStateConflict,message:"Published Wish banner snapshot hash mismatch",category:"conflict",httpStatus:409});
    const p=snapshot.presentation;
    return {
      id:parseCanonicalId<"pinoria_wish_banner">(row.id),
      key:p.banner.key,displayName:p.banner.displayName,familyKey:snapshot.definition.familyId,
      releasePhase:row.phase_key?{key:row.phase_key,featuredSlot:row.featured_slot,releaseRole:row.release_role}:null,
      startsAt:p.banner.startsAt,endsAt:p.banner.endsAt,storyHook:p.banner.storyHook,
      heroAssetKey:p.banner.heroAssetKey,regionKey:p.banner.regionKey,
      bearer:{id:parseCanonicalId<"pinoria_wish_bearer">(snapshot.definition.bearerId),...p.bearer},
      signatureSet:{id:parseCanonicalId<"pinoria_wearable_set">(p.signatureSet.id),key:p.signatureSet.key,displayName:p.signatureSet.displayName,pieces:p.signatureSet.pieces},
      pool:{offBannerMythic:p.pools.offBannerMythic,rare:p.pools.rare,common:p.pools.common},
      guarantees:{rareBaseRate:rules.rareBaseRate,rareWithin:rules.rareHardPity,mythicBaseRate:rules.mythicBaseRate,mythicSoftPityStartsAt:rules.mythicSoftPity,mythicWithin:rules.mythicHardPity,mythicRateByPity:rules.mythicRateByPity,featuredMythicRate:rules.featuredMythicRate,perfectMemoryRate:rules.perfectMemoryRate},
      rulesVersion:rules.version,definitionHash:row.definition_hash,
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

function pityProjection(state:WishState,rules:WishRules) {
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
function bannerSelect(){
  return `SELECT b.id,b.rules_version,b.definition_snapshot_json,b.definition_hash,p.phase_key,b.featured_slot,b.release_role FROM pinoria_wish_banners b LEFT JOIN pinoria_wish_release_phases p ON p.id=b.release_phase_id`;
}

function signaturePieceIds(set:{headwearId:string;backId:string;outfitId:string}) {
  return [set.headwearId,set.backId,set.outfitId];
}

function bannerUnavailable():never {
  throw new DomainError({
    code:ErrorCode.PinoriaWishBannerUnavailable,
    message:"Wish banner is not active",
    category:"not_found",
    httpStatus:404,
  });
}
