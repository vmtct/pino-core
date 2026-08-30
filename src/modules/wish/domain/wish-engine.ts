import type {
  BearerResonanceLevel,
  DrawWishInput,
  WearablePoolEntry,
  WishBannerDefinition,
  WishDrawResult,
  WishEchoDelta,
  WishEntropy,
  WishGrant,
  WishPityState,
  WishPullAudit,
  WishPullResult,
  WishRarity,
  WishRules,
  WishSetProgress,
  WishSource,
  WishState,
} from "./wish-types";

const EMPTY_ECHO: WishEchoDelta = {common: 0, rare: 0, mythic: 0};

export class WishEngine {
  constructor(
    private readonly rules: WishRules,
    private readonly entropy: WishEntropy,
  ) {
    validateRules(rules);
  }
  draw(input: DrawWishInput): WishDrawResult {
    validateDrawInput(input);
    if (input.state.pity.bannerFamilyId !== input.banner.familyId) {
      throw new Error("Wish pity state belongs to a different banner family");
    }
    if (input.state.collection.bearerId !== input.banner.bearerId) {
      throw new Error("Wish resonance state belongs to a different Original Bearer");
    }

    let state = cloneState(input.state);
    const pulls: WishPullResult[] = [];
    for (let pullIndex = 1; pullIndex <= input.count; pullIndex += 1) {
      const resolved = this.drawOne(input.banner, state, pullIndex);
      pulls.push(resolved.pull);
      state = resolved.state;
    }

    return {
      bannerId: input.banner.id,
      bannerFamilyId: input.banner.familyId,
      rulesVersion: this.rules.version,
      pulls,
      state,
    };
  }

  private drawOne(
    banner: WishBannerDefinition,
    state: WishState,
    pullIndex: number,
  ): {pull: WishPullResult; state: WishState} {
    const pityBefore = clonePity(state.pity);
    const collection = mutableCollection(state);
    const resonanceBefore = collection.resonanceLevel;
    const setProgressBefore = signatureProgress(banner, collection.ownedWearableIds);
    const rarityResolution = this.resolveRarity(pityBefore);
    let pityAfter = rarityResolution.pityAfter;
    let source: WishSource;
    let featured = false;
    let perfectMemory = false;
    let grants: WishGrant;

    if (rarityResolution.rarity === "MYTHIC") {
      const mythic = this.resolveMythic(banner, pityAfter, collection, rarityResolution.audit);
      pityAfter = mythic.pityAfter;
      source = mythic.source;
      featured = mythic.featured;
      perfectMemory = mythic.perfectMemory;
      grants = mythic.grants;
    } else {
      source = rarityResolution.rarity === "RARE" ? "RARE_POOL" : "COMMON_POOL";
      const pool = rarityResolution.rarity === "RARE" ? banner.rarePool : banner.commonPool;
      grants = this.resolveWearablePool(pool, rarityResolution.rarity, collection, rarityResolution.audit);
    }

    const nextState = immutableState(pityAfter, collection);
    const pull: WishPullResult = {
      pullIndex,
      rarity: rarityResolution.rarity,
      source,
      featured,
      perfectMemory,
      pityBefore,
      pityAfter: clonePity(pityAfter),
      resonanceBefore,
      resonanceAfter: collection.resonanceLevel,
      setProgressBefore,
      setProgressAfter: signatureProgress(banner, collection.ownedWearableIds),
      grants,
      audit: rarityResolution.audit,
    };
    return {pull, state: nextState};
  }

  private resolveRarity(pity: WishPityState): {
    rarity: WishRarity;
    pityAfter: WishPityState;
    audit: WishPullAudit;
  } {
    const pityPosition = pity.mythicSinceLastHit + 1;
    const rarePityPosition = pity.rareSinceLastHit + 1;
    const mythicRate = mythicRateAt(this.rules, pityPosition);
    const rarityRoll = nextEntropy(this.entropy);
    const mythic = pityPosition >= this.rules.mythicHardPity || rarityRoll < mythicRate;
    const audit: WishPullAudit = {
      pityPosition,
      rarePityPosition,
      rarityRoll,
      mythicRate,
    };

    if (mythic) {
      return {
        rarity: "MYTHIC",
        pityAfter: {
          ...pity,
          mythicSinceLastHit: 0,
          rareSinceLastHit: 0,
        },
        audit,
      };
    }

    const rareRoll = nextEntropy(this.entropy);
    audit.rareRoll = rareRoll;
    const rare = rarePityPosition >= this.rules.rareHardPity || rareRoll < this.rules.rareBaseRate;
    return {
      rarity: rare ? "RARE" : "COMMON",
      pityAfter: {
        ...pity,
        mythicSinceLastHit: pity.mythicSinceLastHit + 1,
        rareSinceLastHit: rare ? 0 : pity.rareSinceLastHit + 1,
      },
      audit,
    };
  }

  private resolveMythic(
    banner: WishBannerDefinition,
    pity: WishPityState,
    collection: MutableCollection,
    audit: WishPullAudit,
  ): {
    source: WishSource;
    featured: boolean;
    perfectMemory: boolean;
    pityAfter: WishPityState;
    grants: WishGrant;
  } {
    const guaranteed = pity.featuredGuarantee;
    const featuredRoll = guaranteed ? undefined : nextEntropy(this.entropy);
    if (featuredRoll !== undefined) audit.featuredRoll = featuredRoll;
    const featured = guaranteed || featuredRoll! < this.rules.featuredMythicRate;

    if (!featured) {
      return {
        source: "OFF_BANNER",
        featured: false,
        perfectMemory: false,
        pityAfter: {...pity, featuredGuarantee: true},
        grants: this.resolveWearablePool(
          banner.offBannerMythicPool,
          "MYTHIC",
          collection,
          audit,
        ),
      };
    }

    const perfectMemoryRoll = nextEntropy(this.entropy);
    audit.perfectMemoryRoll = perfectMemoryRoll;
    const perfectMemory = perfectMemoryRoll < this.rules.perfectMemoryRate;
    const grants = this.resolveFeaturedMemory(banner, collection, perfectMemory, audit);
    return {
      source: "FEATURED",
      featured: true,
      perfectMemory,
      pityAfter: {...pity, featuredGuarantee: false},
      grants,
    };
  }

  private resolveFeaturedMemory(
    banner: WishBannerDefinition,
    collection: MutableCollection,
    perfectMemory: boolean,
    audit: WishPullAudit,
  ): WishGrant {
    const before = collection.resonanceLevel;
    const after = nextResonance(before);
    collection.resonanceLevel = after;
    const entitlementIds = before === after || after === -1
      ? []
      : [...(banner.resonanceUnlockIds[after] ?? [])];

    const missing = signaturePieceIds(banner)
      .filter((wearableId) => !collection.ownedWearableIds.has(wearableId));
    let wearableIds: string[] = [];
    if (missing.length > 0) {
      if (perfectMemory) {
        wearableIds = [...missing];
      } else {
        const picked = this.pickId(missing, audit);
        wearableIds = [picked];
      }
      wearableIds.forEach((wearableId) => collection.ownedWearableIds.add(wearableId));
    }

    const echo = cloneEcho(EMPTY_ECHO);
    if (before === 6) echo.mythic += this.rules.echoByRarity.MYTHIC;
    return {
      wearableIds,
      variantIds: [],
      entitlementIds,
      echo,
    };
  }

  private resolveWearablePool(
    pool: readonly WearablePoolEntry[],
    rarity: WishRarity,
    collection: MutableCollection,
    audit: WishPullAudit,
  ): WishGrant {
    if (pool.length === 0) throw new Error(`Wish ${rarity} pool is empty`);
    const entry = this.pickPoolEntry(pool, audit);
    if (!collection.ownedWearableIds.has(entry.wearableId)) {
      collection.ownedWearableIds.add(entry.wearableId);
      return {
        wearableIds: [entry.wearableId],
        variantIds: [],
        entitlementIds: [],
        echo: cloneEcho(EMPTY_ECHO),
      };
    }

    const variantId = entry.variantIds.find((id) => !collection.unlockedVariantIds.has(id));
    if (variantId) {
      collection.unlockedVariantIds.add(variantId);
      return {
        wearableIds: [],
        variantIds: [variantId],
        entitlementIds: [],
        echo: cloneEcho(EMPTY_ECHO),
      };
    }

    const echo = cloneEcho(EMPTY_ECHO);
    if (rarity === "COMMON") echo.common += this.rules.echoByRarity.COMMON;
    if (rarity === "RARE") echo.rare += this.rules.echoByRarity.RARE;
    if (rarity === "MYTHIC") echo.mythic += this.rules.echoByRarity.MYTHIC;
    return {
      wearableIds: [],
      variantIds: [],
      entitlementIds: [],
      echo,
    };
  }

  private pickPoolEntry(
    pool: readonly WearablePoolEntry[],
    audit: WishPullAudit,
  ): WearablePoolEntry {
    const weights = pool.map((entry) => entry.weight ?? 1);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    if (!(total > 0)) throw new Error("Wish pool weights must be positive");
    const roll = nextEntropy(this.entropy);
    audit.rewardRoll = roll;
    const threshold = roll * total;
    let cursor = 0;
    for (const entry of pool) {
      cursor += entry.weight ?? 1;
      if (threshold < cursor) return entry;
    }
    return pool[pool.length - 1]!;
  }

  private pickId(ids: readonly string[], audit: WishPullAudit): string {
    if (ids.length === 0) throw new Error("Cannot pick from an empty id list");
    const roll = nextEntropy(this.entropy);
    audit.rewardRoll = roll;
    return ids[Math.min(Math.floor(roll * ids.length), ids.length - 1)]!;
  }
}

interface MutableCollection {
  bearerId: string;
  ownedWearableIds: Set<string>;
  unlockedVariantIds: Set<string>;
  resonanceLevel: BearerResonanceLevel;
}

export function initialWishState(bannerFamilyId: string, bearerId: string): WishState {
  if (!bannerFamilyId.trim()) throw new Error("Wish banner family is required");
  if (!bearerId.trim()) throw new Error("Wish Original Bearer is required");
  return {
    pity: {
      bannerFamilyId,
      mythicSinceLastHit: 0,
      rareSinceLastHit: 0,
      featuredGuarantee: false,
    },
    collection: {
      bearerId,
      ownedWearableIds: [],
      unlockedVariantIds: [],
      resonanceLevel: -1,
    },
  };
}

function mutableCollection(state: WishState): MutableCollection {
  return {
    bearerId: state.collection.bearerId,
    ownedWearableIds: new Set(state.collection.ownedWearableIds),
    unlockedVariantIds: new Set(state.collection.unlockedVariantIds),
    resonanceLevel: state.collection.resonanceLevel,
  };
}

function immutableState(pity: WishPityState, collection: MutableCollection): WishState {
  return {
    pity: clonePity(pity),
    collection: {
      bearerId: collection.bearerId,
      ownedWearableIds: [...collection.ownedWearableIds],
      unlockedVariantIds: [...collection.unlockedVariantIds],
      resonanceLevel: collection.resonanceLevel,
    },
  };
}
function cloneState(state: WishState): WishState {
  return {
    pity: clonePity(state.pity),
    collection: {
      bearerId: state.collection.bearerId,
      ownedWearableIds: [...state.collection.ownedWearableIds],
      unlockedVariantIds: [...state.collection.unlockedVariantIds],
      resonanceLevel: state.collection.resonanceLevel,
    },
  };
}

function clonePity(pity: WishPityState): WishPityState {
  return {
    bannerFamilyId: pity.bannerFamilyId,
    mythicSinceLastHit: pity.mythicSinceLastHit,
    rareSinceLastHit: pity.rareSinceLastHit,
    featuredGuarantee: pity.featuredGuarantee,
  };
}

function signaturePieceIds(banner: WishBannerDefinition): readonly string[] {
  return [
    banner.signatureSet.headwearId,
    banner.signatureSet.wingsId,
    banner.signatureSet.outfitId,
  ];
}

function signatureProgress(banner: WishBannerDefinition, owned: Set<string>): WishSetProgress {
  const count = signaturePieceIds(banner).filter((wearableId) => owned.has(wearableId)).length;
  return {owned: count, total: 3};
}

function nextResonance(level: BearerResonanceLevel): BearerResonanceLevel {
  if (level >= 6) return 6;
  return (level + 1) as BearerResonanceLevel;
}

function mythicRateAt(rules: WishRules, pityPosition: number): number {
  if (pityPosition >= rules.mythicHardPity) return 1;
  const configured = rules.mythicRateByPity.find((step) => step.pity === pityPosition);
  return configured?.rate ?? rules.mythicBaseRate;
}

function cloneEcho(echo: WishEchoDelta): WishEchoDelta {
  return {common: echo.common, rare: echo.rare, mythic: echo.mythic};
}

function nextEntropy(entropy: WishEntropy): number {
  const value = entropy.next();
  if (!Number.isFinite(value) || value < 0 || value >= 1) {
    throw new Error("Wish entropy must return a finite value in [0, 1)");
  }
  return value;
}

function validateDrawInput(input: DrawWishInput): void {
  if (!Number.isSafeInteger(input.count) || input.count < 1 || input.count > 1000) {
    throw new Error("Wish draw count must be an integer between 1 and 1000");
  }
  if (!input.banner.id.trim() || !input.banner.familyId.trim() || !input.banner.bearerId.trim()) {
    throw new Error("Wish banner identity is incomplete");
  }
  const signatureIds = signaturePieceIds(input.banner);
  if (new Set(signatureIds).size !== 3 || signatureIds.some((id) => !id.trim())) {
    throw new Error("Wish signature set must contain three distinct wearable ids");
  }
  validatePool(input.banner.offBannerMythicPool, "MYTHIC");
  validatePool(input.banner.rarePool, "RARE");
  validatePool(input.banner.commonPool, "COMMON");
  if (!Number.isSafeInteger(input.state.pity.mythicSinceLastHit)
    || input.state.pity.mythicSinceLastHit < 0
    || !Number.isSafeInteger(input.state.pity.rareSinceLastHit)
    || input.state.pity.rareSinceLastHit < 0) {
    throw new Error("Wish pity counters must be non-negative integers");
  }
}

function validatePool(pool: readonly WearablePoolEntry[], rarity: WishRarity): void {
  if (pool.length === 0) throw new Error(`Wish ${rarity} pool is empty`);
  for (const entry of pool) {
    if (!entry.wearableId.trim()) throw new Error(`Wish ${rarity} pool contains an empty wearable id`);
    if (entry.weight !== undefined && (!(entry.weight > 0) || !Number.isFinite(entry.weight))) {
      throw new Error(`Wish ${rarity} pool weight must be positive`);
    }
  }
}
function validateRules(rules: WishRules): void {
  if (!rules.version.trim()) throw new Error("Wish rules version is required");
  assertProbability(rules.rareBaseRate, "rareBaseRate");
  assertProbability(rules.mythicBaseRate, "mythicBaseRate");
  assertProbability(rules.featuredMythicRate, "featuredMythicRate");
  assertProbability(rules.perfectMemoryRate, "perfectMemoryRate");
  if (!Number.isSafeInteger(rules.rareHardPity) || rules.rareHardPity < 1) {
    throw new Error("Wish rare hard pity must be a positive integer");
  }
  if (!Number.isSafeInteger(rules.mythicSoftPity)
    || !Number.isSafeInteger(rules.mythicHardPity)
    || rules.mythicSoftPity < 1
    || rules.mythicSoftPity >= rules.mythicHardPity) {
    throw new Error("Wish mythic pity thresholds are invalid");
  }
  const expectedCurveLength = rules.mythicHardPity - rules.mythicSoftPity + 1;
  if (rules.mythicRateByPity.length !== expectedCurveLength) {
    throw new Error("Wish mythic pity curve must define every position from soft to hard pity");
  }
  let previousRate = rules.mythicBaseRate;
  for (const [index, step] of rules.mythicRateByPity.entries()) {
    const expectedPity = rules.mythicSoftPity + index;
    if (!Number.isSafeInteger(step.pity) || step.pity !== expectedPity) {
      throw new Error("Wish mythic pity curve must be contiguous and ordered");
    }
    assertProbability(step.rate, `mythicRateByPity[${step.pity}]`);
    if (step.rate < previousRate) throw new Error("Wish mythic pity curve must be non-decreasing");
    previousRate = step.rate;
  }
  if (rules.mythicRateByPity.at(-1)?.rate !== 1) throw new Error("Wish mythic hard pity rate must be 1");
  for (const rarity of ["COMMON", "RARE", "MYTHIC"] as const) {
    const value = rules.echoByRarity[rarity];
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Wish ${rarity} echo value is invalid`);
  }
}

function assertProbability(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`Wish ${label} must be between 0 and 1`);
  }
}
