import type { CanonicalId } from "../../../../platform/ids/canonical-id";
import { initialWishState } from "../../domain/wish-engine";
import { hashWishBannerSnapshot, parseWishBannerSnapshot, type WishBannerSnapshot } from "../../domain/wish-banner-snapshot";
import type {
  BearerResonanceLevel,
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
  rules_version:string;
  definition_snapshot_json:string;
  definition_hash:string;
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
  ): Promise<{ definition: WishBannerDefinition; rulesVersion: string; snapshot: WishBannerSnapshot } | null> {
    const banner=await this.db.prepare(`
      SELECT rules_version,definition_snapshot_json,definition_hash FROM pinoria_wish_banners
      WHERE id=? AND status='ACTIVE' AND starts_at<=? AND ?<ends_at
        AND definition_snapshot_json IS NOT NULL AND definition_hash IS NOT NULL
    `).bind(bannerId,at,at).first<BannerRow>();
    if(!banner)return null;
    const snapshot=parseWishBannerSnapshot(banner.definition_snapshot_json);
    if(snapshot.definition.id!==bannerId)throw new Error("PINORIA_WISH_SNAPSHOT_BANNER_MISMATCH");
    if(snapshot.rulesVersion!==banner.rules_version)throw new Error("PINORIA_WISH_SNAPSHOT_RULES_MISMATCH");
    if(await hashWishBannerSnapshot(snapshot)!==banner.definition_hash)throw new Error("PINORIA_WISH_SNAPSHOT_HASH_MISMATCH");
    return {definition:snapshot.definition,rulesVersion:banner.rules_version,snapshot};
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
      this.db.prepare(`SELECT wearable_id FROM (SELECT wearable_id FROM pinoria_student_wearables WHERE student_profile_id=? UNION SELECT v.wearable_id FROM pinoria_manual_wearable_variant_grants g JOIN pinoria_wearable_variants v ON v.id=g.variant_id WHERE g.student_profile_id=? UNION SELECT v.wearable_id FROM person_student_profile_links l JOIN pinoria_selfs ps ON ps.person_id=l.person_id JOIN pinoria_self_ward_variant_ownership o ON o.pinoria_self_id=ps.id JOIN pinoria_wearable_variants v ON v.id=o.variant_id WHERE l.student_profile_id=?) ORDER BY wearable_id`)
        .bind(studentId, studentId, studentId).all<{ wearable_id: string }>(),
      this.db.prepare(`SELECT variant_id FROM (SELECT variant_id FROM pinoria_student_wearable_variants WHERE student_profile_id=? UNION SELECT variant_id FROM pinoria_manual_wearable_variant_grants WHERE student_profile_id=? UNION SELECT o.variant_id FROM person_student_profile_links l JOIN pinoria_selfs ps ON ps.person_id=l.person_id JOIN pinoria_self_ward_variant_ownership o ON o.pinoria_self_id=ps.id WHERE l.student_profile_id=?) ORDER BY variant_id`)
        .bind(studentId, studentId, studentId).all<{ variant_id: string }>(),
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
