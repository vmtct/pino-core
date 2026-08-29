import type { CanonicalId } from "../../../../platform/ids/canonical-id";
import { initialWishState } from "../../domain/wish-engine";
import type {
  BearerResonanceLevel,
  WearablePoolEntry,
  WishBannerDefinition,
  WishDrawResult,
  WishState,
} from "../../domain/wish-types";

export interface WishRuntimeVersions {
  wallet: number;
  pity: number;
  resonance: number;
  wardrobe: number;
}

export interface LoadedWishRuntime {
  state: WishState;
  versions: WishRuntimeVersions;
  walletBalance: number;
}

export interface PersistedWishDrawResult {
  drawId: CanonicalId<"pinoria_wish_draw">;
  bannerId: CanonicalId<"pinoria_wish_banner">;
  seedSpent: number;
  balanceAfter: number;
  draw: WishDrawResult;
}

interface BannerRow {
  id: string;
  family_key: string;
  bearer_id: string;
  signature_set_id: string;
  rules_version: string;
}

interface PoolRow {
  wearable_id: string;
  slot: "HEADWEAR" | "WINGS" | "OUTFIT";
  pool_kind: "OFF_BANNER" | "RARE_POOL" | "COMMON_POOL";
  weight: number;
}

interface StateVersionRow {
  version: number;
}

interface WalletRow extends StateVersionRow {
  balance: number;
}

interface PityRow extends StateVersionRow {
  mythic_since_last_hit: number;
  rare_since_last_hit: number;
  featured_guarantee: number;
}

interface ResonanceRow extends StateVersionRow {
  resonance_level: BearerResonanceLevel;
}

export class WishRuntimeRepository {
  constructor(private readonly db: D1Database) {}

  async loadBanner(
    bannerId: CanonicalId<"pinoria_wish_banner">,
    at: string,
  ): Promise<{ definition: WishBannerDefinition; rulesVersion: string } | null> {
    const banner = await this.db.prepare(`
      SELECT id,family_key,bearer_id,signature_set_id,rules_version
      FROM pinoria_wish_banners
      WHERE id=? AND status='ACTIVE' AND starts_at<=? AND ?<ends_at
    `).bind(bannerId, at, at).first<BannerRow>();
    if (!banner) return null;

    const pieces = (await this.db.prepare(`
      SELECT id,slot FROM pinoria_wearable_items
      WHERE set_id=? AND status='ACTIVE'
      ORDER BY slot,id
    `).bind(banner.signature_set_id).all<{ id: string; slot: "HEADWEAR" | "WINGS" | "OUTFIT" }>()).results;
    const headwear = pieces.find((item) => item.slot === "HEADWEAR");
    const wings = pieces.find((item) => item.slot === "WINGS");
    const outfit = pieces.find((item) => item.slot === "OUTFIT");
    if (!headwear || !wings || !outfit || pieces.length !== 3) {
      throw new Error("PINORIA_WISH_SIGNATURE_SET_INVALID");
    }

    const poolRows = (await this.db.prepare(`
      SELECT p.wearable_id,w.slot,p.pool_kind,p.weight
      FROM pinoria_wish_banner_pool_entries p
      JOIN pinoria_wearable_items w ON w.id=p.wearable_id
      WHERE p.banner_id=? AND w.status='ACTIVE'
      ORDER BY p.pool_kind,p.id
    `).bind(banner.id).all<PoolRow>()).results;

    const entries = await Promise.all(poolRows.map(async (row): Promise<[PoolRow, WearablePoolEntry]> => {
      const variants = (await this.db.prepare(`
        SELECT id FROM pinoria_wearable_variants
        WHERE wearable_id=? AND status='ACTIVE' ORDER BY id
      `).bind(row.wearable_id).all<{ id: string }>()).results;
      return [row, {
        wearableId: row.wearable_id,
        slot: row.slot,
        variantIds: variants.map((variant) => variant.id),
        weight: row.weight,
      }];
    }));

    const unlockRows = (await this.db.prepare(`
      SELECT resonance_level,entitlement_key
      FROM pinoria_bearer_resonance_unlocks
      WHERE bearer_id=? ORDER BY resonance_level,entitlement_key
    `).bind(banner.bearer_id).all<{ resonance_level: number; entitlement_key: string }>()).results;

    const resonanceUnlockIds: WishBannerDefinition["resonanceUnlockIds"] = {};
    for (const row of unlockRows) {
      const level = persistedResonanceLevel(row.resonance_level);
      if (level === -1) throw new Error("PINORIA_WISH_RESONANCE_UNLOCK_INVALID");
      const current = resonanceUnlockIds[level] ?? [];
      resonanceUnlockIds[level] = [...current, row.entitlement_key];
    }

    const byPool = (kind: PoolRow["pool_kind"]) => entries
      .filter(([row]) => row.pool_kind === kind)
      .map(([, entry]) => entry);
    return {
      rulesVersion: banner.rules_version,
      definition: {
        id: banner.id,
        familyId: banner.family_key,
        bearerId: banner.bearer_id,
        signatureSet: {
          headwearId: headwear.id,
          wingsId: wings.id,
          outfitId: outfit.id,
        },
        offBannerMythicPool: byPool("OFF_BANNER"),
        rarePool: byPool("RARE_POOL"),
        commonPool: byPool("COMMON_POOL"),
        resonanceUnlockIds,
      },
    };
  }

  async loadRuntime(
    studentId: CanonicalId<"student_profile">,
    banner: WishBannerDefinition,
  ): Promise<LoadedWishRuntime | null> {
    const wallet = await this.db.prepare(`
      SELECT balance,version FROM pinoria_resource_wallets
      WHERE student_profile_id=? AND resource_type='ENERGY_SEED'
    `).bind(studentId).first<WalletRow>();
    if (!wallet) return null;

    const [pity, resonance, wardrobe, owned, variants] = await Promise.all([
      this.db.prepare(`
        SELECT mythic_since_last_hit,rare_since_last_hit,featured_guarantee,version
        FROM pinoria_wish_pity WHERE student_profile_id=? AND family_key=?
      `).bind(studentId, banner.familyId).first<PityRow>(),
      this.db.prepare(`
        SELECT resonance_level,version FROM pinoria_bearer_resonance
        WHERE student_profile_id=? AND bearer_id=?
      `).bind(studentId, banner.bearerId).first<ResonanceRow>(),
      this.db.prepare(`SELECT version FROM pinoria_wardrobe_state WHERE student_profile_id=?`)
        .bind(studentId).first<StateVersionRow>(),
      this.db.prepare(`SELECT wearable_id FROM pinoria_student_wearables WHERE student_profile_id=? ORDER BY wearable_id`)
        .bind(studentId).all<{ wearable_id: string }>(),
      this.db.prepare(`SELECT variant_id FROM pinoria_student_wearable_variants WHERE student_profile_id=? ORDER BY variant_id`)
        .bind(studentId).all<{ variant_id: string }>(),
    ]);

    const base = initialWishState(banner.familyId, banner.bearerId);
    return {
      walletBalance: wallet.balance,
      versions: {
        wallet: wallet.version,
        pity: pity?.version ?? 0,
        resonance: resonance?.version ?? 0,
        wardrobe: wardrobe?.version ?? 0,
      },
      state: {
        pity: pity ? {
          bannerFamilyId: banner.familyId,
          mythicSinceLastHit: pity.mythic_since_last_hit,
          rareSinceLastHit: pity.rare_since_last_hit,
          featuredGuarantee: pity.featured_guarantee === 1,
        } : base.pity,
        collection: {
          bearerId: banner.bearerId,
          ownedWearableIds: owned.results.map((row) => row.wearable_id),
          unlockedVariantIds: variants.results.map((row) => row.variant_id),
          resonanceLevel: resonance?.resonance_level ?? -1,
        },
      },
    };
  }

  async replay(
    scope: string,
    idempotencyKeyHash: string,
  ): Promise<{ requestFingerprint: string; result: PersistedWishDrawResult } | null> {
    const row = await this.db.prepare(`
      SELECT request_fingerprint,result_json FROM command_receipts
      WHERE command_scope=? AND idempotency_key_hash=?
    `).bind(scope, idempotencyKeyHash).first<{ request_fingerprint: string; result_json: string }>();
    if (!row) return null;
    return { requestFingerprint: row.request_fingerprint, result: JSON.parse(row.result_json) as PersistedWishDrawResult };
  }
}

function persistedResonanceLevel(value: number): BearerResonanceLevel {
  if (value === -1 || value === 0 || value === 1 || value === 2 || value === 3 || value === 4 || value === 5 || value === 6) {
    return value;
  }
  throw new Error("PINORIA_WISH_RESONANCE_LEVEL_INVALID");
}
