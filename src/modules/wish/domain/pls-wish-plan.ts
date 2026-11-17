// PAP-2029 / PNR-WISH: pure preparation only. Core transaction must revalidate snapshots and commit all effects.
import type { WishEntropy } from "./wish-types";

export type PlsWishRarity = 3 | 4 | 5;
export interface PlsWishPolicy {
  readonly centerId: string;
  readonly revisionId: string;
  readonly cost: number;
  readonly rates: readonly [number, number, number]; // marginal probabilities, not percentages
  readonly hard4: number;
  readonly hard5: number;
  readonly soft5: number;
  readonly curve: readonly { position: number; rate: number }[];
  readonly featuredGuarantee: boolean;
}
export interface PlsWishItem {
  readonly itemId: string;
  readonly revisionId: string;
  readonly rarity: PlsWishRarity;
  readonly weight: number;
  readonly featured: boolean;
}
export interface PlsWishBanner {
  readonly revisionId: string;
  readonly centerId: string | null; // null = Global
  readonly familyId: string;
  readonly pool: readonly PlsWishItem[];
}
export interface PlsWishPity {
  readonly learnerId: string;
  readonly centerId: string;
  readonly familyId: string;
  readonly since4: number;
  readonly since5: number;
  readonly guarantee: boolean;
}
export interface PlsWishInput {
  readonly learnerId: string;
  readonly centerId: string;
  readonly policyRevisionId: string;
  readonly bannerRevisionId: string;
  readonly expectedCost: number;
  readonly balance: number;
  readonly count: number;
  readonly policy: PlsWishPolicy;
  readonly banner: PlsWishBanner;
  readonly pity: PlsWishPity;
  readonly ownedItemIds: readonly string[];
}
export interface PlsWishOutcome {
  readonly ordinal: number;
  readonly item: PlsWishItem;
  readonly duplicate: boolean;
  readonly pityBefore: PlsWishPity;
  readonly pityAfter: PlsWishPity;
}
const validId = (s: string): boolean => typeof s === "string" && s.trim().length > 0;
const prob = (n: number): boolean => Number.isFinite(n) && n >= 0 && n <= 1;
const positive = (n: number): boolean => Number.isSafeInteger(n) && n > 0;
const counter = (n: number): boolean => Number.isSafeInteger(n) && n >= 0 && n < Number.MAX_SAFE_INTEGER;
function ensure(condition: boolean, code: string): asserts condition {
  if (!condition) throw new Error(code);
}

// All callers must resolve these immutable snapshots and authoritative owned items server-side.
export function validatePlsWishPolicy(policy: PlsWishPolicy): void {
  ensure(validId(policy.centerId) && validId(policy.revisionId), "WISH_INVALID_IDENTITY");
  ensure(positive(policy.cost) && positive(policy.hard4) && positive(policy.hard5) && positive(policy.soft5) && policy.hard4 <= policy.hard5 && policy.soft5 < policy.hard5, "WISH_INVALID_POLICY");
  ensure(policy.rates.length === 3 && policy.rates.every(prob) && Math.abs(policy.rates.reduce((s, v) => s + v, 0) - 1) <= 1e-10, "WISH_INVALID_RATES");
  ensure(typeof policy.featuredGuarantee === "boolean", "WISH_INVALID_POLICY");
  ensure(policy.curve.length === policy.hard5 - policy.soft5 + 1, "WISH_INVALID_CURVE");
  let prior = policy.rates[2];
  for (const [i, step] of policy.curve.entries()) {
    ensure(step.position === policy.soft5 + i && prob(step.rate) && step.rate >= prior, "WISH_INVALID_CURVE");
    prior = step.rate;
  }
  ensure(prior === 1, "WISH_INVALID_CURVE");
}

export function validatePlsWishConfiguration(policy: PlsWishPolicy, banner: PlsWishBanner): void {
  validatePlsWishPolicy(policy);
  ensure(validId(banner.revisionId) && validId(banner.familyId), "WISH_INVALID_IDENTITY");
  ensure(banner.centerId === null || banner.centerId === policy.centerId, "WISH_CENTER_MISMATCH");
  const seen = new Set<string>();
  for (const item of banner.pool) {
    ensure(validId(item.itemId) && validId(item.revisionId) && [3, 4, 5].includes(item.rarity) && Number.isFinite(item.weight) && item.weight > 0 && typeof item.featured === "boolean" && !seen.has(item.itemId), "WISH_INVALID_POOL");
    seen.add(item.itemId);
  }
  // Require every reachable rarity (hard pity makes 4 and 5 reachable unless 5 always wins).
  const requirePool = (pool: readonly PlsWishItem[]): void => {
    ensure(pool.length > 0 && Number.isFinite(pool.reduce((s, x) => s + x.weight, 0)), "WISH_MISSING_POOL");
  };
  if (policy.rates[0] > 0 && policy.hard4 > 1 && policy.hard5 > 1) requirePool(banner.pool.filter(x => x.rarity === 3));
  if (policy.rates[2] < 1 && policy.hard4 < policy.hard5) requirePool(banner.pool.filter(x => x.rarity === 4));
  // Equal thresholds can still reach 4 through base rarity probability.
  if (policy.rates[1] > 0) requirePool(banner.pool.filter(x => x.rarity === 4));
  const mythics = banner.pool.filter(x => x.rarity === 5);
  requirePool(mythics);
  if (policy.featuredGuarantee) {
    requirePool(mythics.filter(x => x.featured));
    requirePool(mythics.filter(x => !x.featured));
  }
}

export function preparePlsWish(input: PlsWishInput, entropy: WishEntropy): { readonly debit: number; readonly balanceAfter: number; readonly outcomes: readonly PlsWishOutcome[]; readonly pityAfter: PlsWishPity; readonly newItemIds: readonly string[] } {
  const { policy, banner } = input;
  validatePlsWishConfiguration(policy, banner);
  ensure(validId(input.learnerId) && input.centerId === policy.centerId && input.pity.learnerId === input.learnerId && input.pity.centerId === input.centerId && input.pity.familyId === banner.familyId, "WISH_SCOPE_MISMATCH");
  ensure(input.policyRevisionId === policy.revisionId && input.bannerRevisionId === banner.revisionId && input.expectedCost === policy.cost, "WISH_STALE_CONFIG");
  ensure(positive(input.count) && input.count <= 10 && Number.isSafeInteger(input.balance) && input.balance >= 0, "WISH_INVALID_COUNT_OR_BALANCE");
  const debit = policy.cost * input.count;
  ensure(positive(debit) && debit <= input.balance, "WISH_INSUFFICIENT_PLS");
  ensure(counter(input.pity.since4) && counter(input.pity.since5) && input.pity.since4 <= input.pity.since5 && typeof input.pity.guarantee === "boolean", "WISH_INVALID_PITY");
  const next = (): number => { const x = entropy.next(); ensure(Number.isFinite(x) && x >= 0 && x < 1, "WISH_INVALID_ENTROPY"); return x; };
  const owned = new Set(input.ownedItemIds);
  const newItemIds: string[] = [];
  const outcomes: PlsWishOutcome[] = [];
  let pity = { ...input.pity };
  for (let ordinal = 1; ordinal <= input.count; ordinal++) {
    const pityBefore = { ...pity };
    const position = pity.since5 + 1;
    const rate5 = position >= policy.hard5 ? 1 : policy.curve.find(x => x.position === position)?.rate ?? policy.rates[2];
    const conditional4 = policy.rates[2] === 1 ? 0 : policy.rates[1] / (1 - policy.rates[2]);
    const rarity: PlsWishRarity = next() < rate5 ? 5 : pity.since4 + 1 >= policy.hard4 || next() < conditional4 ? 4 : 3;
    let pool = banner.pool.filter(x => x.rarity === rarity);
    pity = { ...pity, since4: rarity >= 4 ? 0 : pity.since4 + 1, since5: rarity === 5 ? 0 : pity.since5 + 1 };
    if (rarity === 5 && policy.featuredGuarantee) {
      const featured = pity.guarantee || next() < 0.5;
      pool = pool.filter(x => x.featured === featured);
      pity.guarantee = !featured;
    }
    // Disabled guarantee never silently consumes a pending guarantee from an earlier policy.
    const total = pool.reduce((s, x) => s + x.weight, 0);
    ensure(pool.length > 0 && Number.isFinite(total) && total > 0, "WISH_MISSING_POOL");
    const threshold = next() * total;
    let cumulative = 0;
    const selected = pool.find(x => { cumulative += x.weight; return threshold < cumulative; }) ?? pool.at(-1);
    ensure(selected !== undefined, "WISH_MISSING_POOL");
    const duplicate = owned.has(selected.itemId);
    if (!duplicate) { owned.add(selected.itemId); newItemIds.push(selected.itemId); }
    outcomes.push({ ordinal, item: { ...selected }, duplicate, pityBefore, pityAfter: { ...pity } });
  }
  return { debit, balanceAfter: input.balance - debit, outcomes, pityAfter: pity, newItemIds };
}
