export type WishRarity = "COMMON" | "RARE" | "MYTHIC";
export type WishSource = "FEATURED" | "OFF_BANNER" | "RARE_POOL" | "COMMON_POOL";
export type WearableSlot = "HEAD/HAIR" | "FACE" | "HEADWEAR" | "OUTFIT" | "BACK";
export type BearerResonanceLevel = -1 | 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface WishEntropy {
  next(): number;
}

export interface WishRateStep {
  pity: number;
  rate: number;
}

export interface WishRules {
  version: string;
  rareBaseRate: number;
  rareHardPity: number;
  mythicBaseRate: number;
  mythicSoftPity: number;
  mythicHardPity: number;
  mythicRateByPity: readonly WishRateStep[];
  featuredMythicRate: number;
  perfectMemoryRate: number;
  echoByRarity: Readonly<Record<WishRarity, number>>;
}

export interface WearablePoolEntry {
  wearableId: string;
  slot: WearableSlot;
  variantIds: readonly string[];
  weight?: number;
}

export interface SignatureSetDefinition {
  headwearId: string;
  backId: string;
  outfitId: string;
}

export interface WishBannerDefinition {
  id: string;
  familyId: string;
  bearerId: string;
  signatureSet: SignatureSetDefinition;
  offBannerMythicPool: readonly WearablePoolEntry[];
  rarePool: readonly WearablePoolEntry[];
  commonPool: readonly WearablePoolEntry[];
  resonanceUnlockIds: Partial<Record<Exclude<BearerResonanceLevel, -1>, readonly string[]>>;
}
export interface WishPityState {
  bannerFamilyId: string;
  mythicSinceLastHit: number;
  rareSinceLastHit: number;
  featuredGuarantee: boolean;
}

export interface WishCollectionState {
  bearerId: string;
  ownedWearableIds: readonly string[];
  unlockedVariantIds: readonly string[];
  resonanceLevel: BearerResonanceLevel;
}

export interface WishState {
  pity: WishPityState;
  collection: WishCollectionState;
}

export interface WishEchoDelta {
  common: number;
  rare: number;
  mythic: number;
}

export interface WishGrant {
  wearableIds: readonly string[];
  variantIds: readonly string[];
  entitlementIds: readonly string[];
  echo: WishEchoDelta;
}

export interface WishSetProgress {
  owned: number;
  total: 3;
}

export interface WishPullAudit {
  pityPosition: number;
  rarePityPosition: number;
  rarityRoll: number;
  rareRoll?: number;
  featuredRoll?: number;
  perfectMemoryRoll?: number;
  rewardRoll?: number;
  mythicRate: number;
}

export interface WishPullResult {
  pullIndex: number;
  rarity: WishRarity;
  source: WishSource;
  featured: boolean;
  perfectMemory: boolean;
  pityBefore: WishPityState;
  pityAfter: WishPityState;
  resonanceBefore: BearerResonanceLevel;
  resonanceAfter: BearerResonanceLevel;
  setProgressBefore: WishSetProgress;
  setProgressAfter: WishSetProgress;
  grants: WishGrant;
  audit: WishPullAudit;
}

export interface WishDrawResult {
  bannerId: string;
  bannerFamilyId: string;
  rulesVersion: string;
  pulls: readonly WishPullResult[];
  state: WishState;
}

export interface DrawWishInput {
  banner: WishBannerDefinition;
  state: WishState;
  count: number;
}
