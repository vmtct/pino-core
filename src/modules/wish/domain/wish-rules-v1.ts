import type {WearablePoolEntry, WishBannerDefinition, WishRules} from "./wish-types";

export const PINORIA_WISH_RULES_V1: WishRules = {
  version: "pinoria-wish-v1-draft",
  rareBaseRate: 0.18,
  rareHardPity: 5,
  mythicBaseRate: 0.02,
  mythicSoftPity: 12,
  mythicHardPity: 16,
  mythicRateByPity: [
    {pity: 12, rate: 0.08},
    {pity: 13, rate: 0.16},
    {pity: 14, rate: 0.30},
    {pity: 15, rate: 0.55},
    {pity: 16, rate: 1},
  ],
  featuredMythicRate: 0.5,
  perfectMemoryRate: 0.15,
  echoByRarity: {COMMON: 1, RARE: 3, MYTHIC: 12},
};

const offBannerMythicPool: readonly WearablePoolEntry[] = [
  wearable("evergreen-moonpetal-circlet", "HEADWEAR", "moonpetal-silver"),
  wearable("evergreen-windglass-wings", "WINGS", "windglass-dawn"),
  wearable("evergreen-dawnweave-tunic", "OUTFIT", "dawnweave-ivory"),
  wearable("evergreen-starfern-halo", "HEADWEAR", "starfern-moss"),
  wearable("evergreen-lanternbloom-cloak", "OUTFIT", "lanternbloom-night"),
];

const rarePool: readonly WearablePoolEntry[] = [
  wearable("rare-soft-leaf-beret", "HEADWEAR", "soft-leaf-autumn"),
  wearable("rare-sunset-ribbon", "HEADWEAR", "sunset-ribbon-rose"),
  wearable("rare-little-comet-cape", "OUTFIT", "little-comet-blue"),
  wearable("rare-dewdrop-mantle", "OUTFIT", "dewdrop-mint"),
  wearable("rare-petal-floaters", "WINGS", "petal-floaters-dawn"),
  wearable("rare-feather-sprout-wings", "WINGS", "feather-sprout-gold"),
];

const commonPool: readonly WearablePoolEntry[] = [
  wearable("common-cloud-pin", "HEADWEAR", "cloud-pin-cream"),
  wearable("common-tiny-laurel-clip", "HEADWEAR", "laurel-clip-sage"),
  wearable("common-soft-bronze-ribbon", "HEADWEAR", "bronze-ribbon-pale"),
  wearable("common-small-glow-veil", "WINGS", "glow-veil-mist"),
  wearable("common-mist-hem", "OUTFIT", "mist-hem-jade"),
  wearable("common-moss-trim", "OUTFIT", "moss-trim-gold"),
];
export const AERIN_WISH_BANNER_V1: WishBannerDefinition = {
  id: "aerin-sky-garden-v1",
  familyId: "LIMITED_WARDROBE",
  bearerId: "aerin",
  signatureSet: {
    headwearId: "aerin-crown-of-mist",
    wingsId: "aerin-skyveil-wings",
    outfitId: "aerin-keeper-robe",
  },
  offBannerMythicPool,
  rarePool,
  commonPool,
  resonanceUnlockIds: {
    0: ["codex:aerin:fragment-01"],
    1: ["codex:aerin:fragment-02"],
    2: ["codex:aerin:fragment-03", "title:aerin:skykeeper-complete"],
    3: ["palette:aerin:echo"],
    4: ["treatment:aerin:living-detail"],
    5: ["entrance:aerin:signature-presence"],
    6: ["treatment:aerin:awakened", "codex:aerin:fragment-final"],
  },
};

function wearable(
  wearableId: string,
  slot: WearablePoolEntry["slot"],
  variantId: string,
): WearablePoolEntry {
  return {
    wearableId,
    slot,
    variantIds: [variantId],
  };
}
