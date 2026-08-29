import {WishEngine, initialWishState} from "../src/modules/wish/domain/wish-engine";
import {AERIN_WISH_BANNER_V1, PINORIA_WISH_RULES_V1} from "../src/modules/wish/domain/wish-rules-v1";
import {SeededWishEntropy} from "../src/modules/wish/domain/seeded-wish-entropy";
import type {BearerResonanceLevel} from "../src/modules/wish/domain/wish-types";

const learners = integerArg("learners", 100_000);
const pullsPerLearner = integerArg("pulls", 100);
const seed = integerArg("seed", 20_260_829);

const entropy = new SeededWishEntropy(seed);
const engine = new WishEngine(PINORIA_WISH_RULES_V1, entropy);
const milestones = {
  c0: [] as number[],
  fullSet: [] as number[],
  c2: [] as number[],
  c6: [] as number[],
};
const finalResonance = new Map<BearerResonanceLevel, number>();

let mythicHits = 0;
let featuredHits = 0;
let offBannerHits = 0;
let hardPityHits = 0;
let perfectMemories = 0;
let guaranteeFeaturedHits = 0;
let commonEchoConversions = 0;
let rareEchoConversions = 0;
let mythicEchoConversions = 0;
let totalPulls = 0;

for (let learnerIndex = 0; learnerIndex < learners; learnerIndex += 1) {
  const result = engine.draw({
    banner: AERIN_WISH_BANNER_V1,
    state: initialWishState(AERIN_WISH_BANNER_V1.familyId, AERIN_WISH_BANNER_V1.bearerId),
    count: pullsPerLearner,
  });
  totalPulls += result.pulls.length;

  let c0: number | undefined;
  let fullSet: number | undefined;
  let c2: number | undefined;
  let c6: number | undefined;

  for (const pull of result.pulls) {
    if (pull.rarity === "MYTHIC") {
      mythicHits += 1;
      if (pull.audit.pityPosition >= PINORIA_WISH_RULES_V1.mythicHardPity) hardPityHits += 1;
    }
    if (pull.source === "FEATURED") featuredHits += 1;
    if (pull.source === "OFF_BANNER") offBannerHits += 1;
    if (pull.perfectMemory) perfectMemories += 1;
    if (pull.featured && pull.pityBefore.featuredGuarantee) guaranteeFeaturedHits += 1;
    if (pull.grants.echo.common > 0) commonEchoConversions += 1;
    if (pull.grants.echo.rare > 0) rareEchoConversions += 1;
    if (pull.grants.echo.mythic > 0) mythicEchoConversions += 1;

    if (c0 === undefined && pull.resonanceAfter >= 0) c0 = pull.pullIndex;
    if (fullSet === undefined && pull.setProgressAfter.owned === 3) fullSet = pull.pullIndex;
    if (c2 === undefined && pull.resonanceAfter >= 2) c2 = pull.pullIndex;
    if (c6 === undefined && pull.resonanceAfter >= 6) c6 = pull.pullIndex;
  }

  if (c0 !== undefined) milestones.c0.push(c0);
  if (fullSet !== undefined) milestones.fullSet.push(fullSet);
  if (c2 !== undefined) milestones.c2.push(c2);
  if (c6 !== undefined) milestones.c6.push(c6);
  const finalLevel = result.state.collection.resonanceLevel;
  finalResonance.set(finalLevel, (finalResonance.get(finalLevel) ?? 0) + 1);
}

const report = {
  config: {learners, pullsPerLearner, seed, rulesVersion: PINORIA_WISH_RULES_V1.version},
  milestone: {
    c0: milestoneStats(milestones.c0, learners),
    fullSet: milestoneStats(milestones.fullSet, learners),
    c2: milestoneStats(milestones.c2, learners),
    c6: milestoneStats(milestones.c6, learners),
  },
  rates: {
    mythicPerPull: ratio(mythicHits, totalPulls),
    hardPityShareOfMythics: ratio(hardPityHits, mythicHits),
    featuredShareOfMythics: ratio(featuredHits, mythicHits),
    offBannerShareOfMythics: ratio(offBannerHits, mythicHits),
    perfectMemoryShareOfFeatured: ratio(perfectMemories, featuredHits),
    guaranteedShareOfFeatured: ratio(guaranteeFeaturedHits, featuredHits),
  },
  echoConversionsPerLearner: {
    common: commonEchoConversions / learners,
    rare: rareEchoConversions / learners,
    mythic: mythicEchoConversions / learners,
  },
  finalResonanceDistribution: Object.fromEntries(
    ([-1, 0, 1, 2, 3, 4, 5, 6] as BearerResonanceLevel[])
      .map((level) => [String(level), ratio(finalResonance.get(level) ?? 0, learners)]),
  ),
};

console.log(JSON.stringify(report, null, 2));
function milestoneStats(values: number[], population: number) {
  values.sort((a, b) => a - b);
  return {
    reachedRate: ratio(values.length, population),
    meanAmongReached: values.length ? round(values.reduce((sum, value) => sum + value, 0) / values.length) : null,
    p50: percentile(values, 0.5),
    p75: percentile(values, 0.75),
    p90: percentile(values, 0.9),
    p95: percentile(values, 0.95),
  };
}

function percentile(values: readonly number[], quantile: number): number | null {
  if (values.length === 0) return null;
  const index = Math.min(values.length - 1, Math.max(0, Math.ceil(values.length * quantile) - 1));
  return values[index] ?? null;
}

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : round(numerator / denominator);
}

function round(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}
function integerArg(name: string, fallback: number): number {
  const prefix = `--${name}=`;
  const raw = process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length);
  if (raw === undefined) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`--${name} must be a positive integer`);
  }
  return parsed;
}
