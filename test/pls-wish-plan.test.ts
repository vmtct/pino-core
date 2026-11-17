import { describe, expect, it } from "vitest";
import { preparePlsWish, validatePlsWishConfiguration, type PlsWishInput, type PlsWishPolicy } from "../src/modules/wish/domain/pls-wish-plan";

const policy: PlsWishPolicy = { centerId: "C", revisionId: "P1", cost: 100, rates: [0.8036, 0.1764, 0.02], hard4: 5, hard5: 16, soft5: 12, curve: [0.08, 0.16, 0.30, 0.55, 1].map((rate, i) => ({ position: 12+i, rate })), featuredGuarantee: true };
const input: PlsWishInput = { learnerId: "L", centerId: "C", policyRevisionId: "P1", bannerRevisionId: "B1", expectedCost: 100, balance: 1000, count: 1, policy, banner: { revisionId: "B1", centerId: null, familyId: "F", pool: [ { itemId: "a", revisionId: "a1", rarity: 3, weight: 1, featured: false }, { itemId: "b", revisionId: "b1", rarity: 4, weight: 1, featured: false }, { itemId: "c", revisionId: "c1", rarity: 5, weight: 1, featured: true }, { itemId: "d", revisionId: "d1", rarity: 5, weight: 1, featured: false }] }, pity: { learnerId: "L", centerId: "C", familyId: "F", since4: 0, since5: 0, guarantee: false }, ownedItemIds: [] };
const entropy = (...values: number[]) => ({ next: () => values.shift() ?? 0.99 });
describe("PAP-2029 PLS Wish pure plan", () => {
  it("uses sequential outcomes and no duplicate grants", () => {
    const x = preparePlsWish({ ...input, count: 10 }, entropy());
    expect(x.debit).toBe(1000); expect(x.balanceAfter).toBe(0);
    expect(x.outcomes.map(v => v.ordinal)).toEqual([1,2,3,4,5,6,7,8,9,10]);
    expect(x.outcomes.map(v => v.item.rarity)).toEqual([3,3,3,3,4,3,3,3,3,4]);
    expect(x.newItemIds).toEqual(["a", "b"]); expect(x.outcomes.filter(v => v.duplicate)).toHaveLength(8);
    expect(input.pity.since5).toBe(0); expect(input.ownedItemIds).toEqual([]);
  });
  it("hard 5 takes precedence, resets both and preserves next featured guarantee", () => {
    const x = preparePlsWish({ ...input, pity: { ...input.pity, since4: 4, since5: 15 } }, entropy());
    expect(x.outcomes[0]?.item.itemId).toBe("d"); expect(x.pityAfter).toMatchObject({since4:0,since5:0,guarantee:true});
    const y = preparePlsWish({ ...input, pity: x.pityAfter }, entropy(0,0.99));
    expect(y.outcomes[0]?.item.itemId).toBe("c"); expect(y.pityAfter.guarantee).toBe(false);
  });
  it("honors base conditional 4 and soft curve", () => {
    expect(preparePlsWish(input, entropy(0.03,0.179,0)).outcomes[0]?.item.rarity).toBe(4);
    expect(preparePlsWish(input, entropy(0.03,0.181,0)).outcomes[0]?.item.rarity).toBe(3);
    expect(preparePlsWish({ ...input, pity:{...input.pity,since5:11}}, entropy(0.079,0,0)).outcomes[0]?.item.rarity).toBe(5);
  });
  it("fails closed before entropy on stale config, missing buckets and insufficient funds", () => {
    const never = { next: () => { throw new Error("entropy called"); } };
    expect(() => preparePlsWish({...input, expectedCost:99}, never)).toThrow("WISH_STALE_CONFIG");
    expect(() => preparePlsWish({...input, balance:99}, never)).toThrow("WISH_INSUFFICIENT_PLS");
    expect(() => preparePlsWish({...input, banner:{...input.banner,pool:input.banner.pool.slice(0,3)}}, never)).toThrow("WISH_MISSING_POOL");
    expect(() => preparePlsWish({...input, pity:{...input.pity,centerId:"X"}}, never)).toThrow("WISH_SCOPE_MISMATCH");
    expect(() => preparePlsWish({...input, count:11}, never)).toThrow("WISH_INVALID_COUNT_OR_BALANCE");
  });
  it("rejects duplicate item, invalid weight and broken curve", () => {
    const badPool = [{...input.banner.pool[0]!, weight:0}, ...input.banner.pool.slice(1)];
    expect(() => validatePlsWishConfiguration(policy,{...input.banner,pool:badPool})).toThrow("WISH_INVALID_POOL");
    expect(() => validatePlsWishConfiguration(policy,{...input.banner,pool:[...input.banner.pool,input.banner.pool[0]!]})).toThrow("WISH_INVALID_POOL");
    expect(() => validatePlsWishConfiguration({...policy,curve:[...policy.curve.slice(0,4),{position:16,rate:0.99}]},input.banner)).toThrow("WISH_INVALID_CURVE");
  });
});
