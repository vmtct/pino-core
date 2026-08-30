import {describe, expect, it} from "vitest";
import {WishEngine, initialWishState} from "../src/modules/wish/domain/wish-engine";
import {AERIN_WISH_BANNER_V1, PINORIA_WISH_RULES_V1} from "../src/modules/wish/domain/wish-rules-v1";
import type {WishEntropy, WishState} from "../src/modules/wish/domain/wish-types";

class SequenceEntropy implements WishEntropy {
  private index = 0;

  constructor(
    private readonly values: readonly number[],
    private readonly fallback = 0.99,
  ) {}

  next(): number {
    const value = this.values[this.index];
    this.index += 1;
    return value ?? this.fallback;
  }
}

function hardPity(state: WishState, featuredGuarantee = state.pity.featuredGuarantee): WishState {
  return {
    ...state,
    pity: {
      ...state.pity,
      mythicSinceLastHit: PINORIA_WISH_RULES_V1.mythicHardPity - 1,
      featuredGuarantee,
    },
  };
}

function featuredDraw(state: WishState, perfect = false): WishState {
  const entropy = new SequenceEntropy([0.99, perfect ? 0 : 0.99, 0]);
  const engine = new WishEngine(PINORIA_WISH_RULES_V1, entropy);
  return engine.draw({
    banner: AERIN_WISH_BANNER_V1,
    state: hardPity(state, true),
    count: 1,
  }).state;
}

describe("Pinoria Wish Engine v1", () => {
  it("guarantees a Mythic at hard pity", () => {
    const state = hardPity(initialWishState(AERIN_WISH_BANNER_V1.familyId, AERIN_WISH_BANNER_V1.bearerId), true);
    const engine = new WishEngine(PINORIA_WISH_RULES_V1, new SequenceEntropy([0.99, 0.99, 0]));
    const result = engine.draw({banner: AERIN_WISH_BANNER_V1, state, count: 1});

    expect(result.pulls[0]?.rarity).toBe("MYTHIC");
    expect(result.pulls[0]?.featured).toBe(true);
    expect(result.state.pity.mythicSinceLastHit).toBe(0);
  });
  it("guarantees Rare+ on the fifth non-Rare pull", () => {
    const state = initialWishState(AERIN_WISH_BANNER_V1.familyId, AERIN_WISH_BANNER_V1.bearerId);
    const forced = {
      ...state,
      pity: {...state.pity, rareSinceLastHit: PINORIA_WISH_RULES_V1.rareHardPity - 1},
    };
    const engine = new WishEngine(PINORIA_WISH_RULES_V1, new SequenceEntropy([0.99, 0.99, 0]));
    const result = engine.draw({banner: AERIN_WISH_BANNER_V1, state: forced, count: 1});

    expect(result.pulls[0]?.rarity).toBe("RARE");
    expect(result.state.pity.rareSinceLastHit).toBe(0);
  });

  it("turns a lost 50/50 into a guaranteed next featured Mythic", () => {
    const initial = hardPity(initialWishState(AERIN_WISH_BANNER_V1.familyId, AERIN_WISH_BANNER_V1.bearerId));
    const loseEngine = new WishEngine(PINORIA_WISH_RULES_V1, new SequenceEntropy([0.99, 0.9, 0]));
    const lost = loseEngine.draw({banner: AERIN_WISH_BANNER_V1, state: initial, count: 1});

    expect(lost.pulls[0]?.source).toBe("OFF_BANNER");
    expect(lost.state.pity.featuredGuarantee).toBe(true);

    const winEngine = new WishEngine(PINORIA_WISH_RULES_V1, new SequenceEntropy([0.99, 0.99, 0]));
    const won = winEngine.draw({banner: AERIN_WISH_BANNER_V1, state: hardPity(lost.state), count: 1});
    expect(won.pulls[0]?.source).toBe("FEATURED");
    expect(won.state.pity.featuredGuarantee).toBe(false);
  });
  it("executes multi-pull sequentially so pity can resolve inside the batch", () => {
    const state = initialWishState(AERIN_WISH_BANNER_V1.familyId, AERIN_WISH_BANNER_V1.bearerId);
    const nearHardPity: WishState = {
      ...state,
      pity: {...state.pity, mythicSinceLastHit: 14},
    };
    const entropy = new SequenceEntropy([
      0.99, 0.99, 0,
      0.99, 0.1, 0.99, 0,
    ]);
    const engine = new WishEngine(PINORIA_WISH_RULES_V1, entropy);
    const result = engine.draw({banner: AERIN_WISH_BANNER_V1, state: nearHardPity, count: 5});

    expect(result.pulls).toHaveLength(5);
    expect(result.pulls[0]?.rarity).not.toBe("MYTHIC");
    expect(result.pulls[1]?.rarity).toBe("MYTHIC");
    expect(result.pulls[1]?.audit.pityPosition).toBe(16);
  });

  it("completes the three-piece signature set by C2 at the latest", () => {
    let state = initialWishState(AERIN_WISH_BANNER_V1.familyId, AERIN_WISH_BANNER_V1.bearerId);
    state = featuredDraw(state);
    state = featuredDraw(state);
    state = featuredDraw(state);

    expect(state.collection.resonanceLevel).toBe(2);
    expect(state.collection.ownedWearableIds).toEqual(expect.arrayContaining([
      "aerin-crown-of-mist",
      "aerin-skyveil-wings",
      "aerin-keeper-robe",
    ]));
  });

  it("lets Perfect Memory complete the set without skipping resonance levels", () => {
    const initial = hardPity(initialWishState(AERIN_WISH_BANNER_V1.familyId, AERIN_WISH_BANNER_V1.bearerId), true);
    const engine = new WishEngine(PINORIA_WISH_RULES_V1, new SequenceEntropy([0.99, 0]));
    const result = engine.draw({banner: AERIN_WISH_BANNER_V1, state: initial, count: 1});
    const pull = result.pulls[0]!;

    expect(pull.perfectMemory).toBe(true);
    expect(pull.grants.wearableIds).toHaveLength(3);
    expect(pull.resonanceBefore).toBe(-1);
    expect(pull.resonanceAfter).toBe(0);
    expect(pull.setProgressAfter.owned).toBe(3);
  });

  it("unlocks a wearable variant before converting a duplicate to Echo", () => {
    const firstMythic = AERIN_WISH_BANNER_V1.offBannerMythicPool[0]!;
    const initial = initialWishState(AERIN_WISH_BANNER_V1.familyId, AERIN_WISH_BANNER_V1.bearerId);
    const owned: WishState = {
      ...initial,
      collection: {...initial.collection, ownedWearableIds: [firstMythic.wearableId]},
    };
    const firstEngine = new WishEngine(PINORIA_WISH_RULES_V1, new SequenceEntropy([0.99, 0.9, 0]));
    const first = firstEngine.draw({banner: AERIN_WISH_BANNER_V1, state: hardPity(owned, false), count: 1});

    expect(first.pulls[0]?.grants.variantIds).toEqual([firstMythic.variantIds[0]]);
    expect(first.pulls[0]?.grants.echo.mythic).toBe(0);

    const secondEngine = new WishEngine(PINORIA_WISH_RULES_V1, new SequenceEntropy([0.99, 0.9, 0]));
    const second = secondEngine.draw({
      banner: AERIN_WISH_BANNER_V1,
      state: hardPity(first.state, false),
      count: 1,
    });

    expect(second.pulls[0]?.grants.variantIds).toEqual([]);
    expect(second.pulls[0]?.grants.echo.mythic).toBe(PINORIA_WISH_RULES_V1.echoByRarity.MYTHIC);
  });

  it("converts featured hits beyond C6 to Mythic Echo without increasing resonance", () => {
    const initial = initialWishState(AERIN_WISH_BANNER_V1.familyId, AERIN_WISH_BANNER_V1.bearerId);
    const full: WishState = {
      ...initial,
      collection: {
        ...initial.collection,
        resonanceLevel: 6,
        ownedWearableIds: [
          "aerin-crown-of-mist",
          "aerin-skyveil-wings",
          "aerin-keeper-robe",
        ],
      },
    };
    const engine = new WishEngine(PINORIA_WISH_RULES_V1, new SequenceEntropy([0.99, 0.99]));
    const result = engine.draw({banner: AERIN_WISH_BANNER_V1, state: hardPity(full, true), count: 1});

    expect(result.pulls[0]?.resonanceAfter).toBe(6);
    expect(result.pulls[0]?.grants.echo.mythic).toBe(PINORIA_WISH_RULES_V1.echoByRarity.MYTHIC);
  });

  it("rejects pity state from another banner family", () => {
    const state = initialWishState("OTHER_FAMILY", AERIN_WISH_BANNER_V1.bearerId);
    const engine = new WishEngine(PINORIA_WISH_RULES_V1, new SequenceEntropy([]));
    expect(() => engine.draw({banner: AERIN_WISH_BANNER_V1, state, count: 1}))
      .toThrow("different banner family");
  });

  it("does not mutate the caller state", () => {
    const state = hardPity(initialWishState(AERIN_WISH_BANNER_V1.familyId, AERIN_WISH_BANNER_V1.bearerId), true);
    const snapshot = JSON.stringify(state);
    const engine = new WishEngine(PINORIA_WISH_RULES_V1, new SequenceEntropy([0.99, 0.99, 0]));
    engine.draw({banner: AERIN_WISH_BANNER_V1, state, count: 1});
    expect(JSON.stringify(state)).toBe(snapshot);
  });
  it("rejects resonance state from another Original Bearer", () => {
    const state = initialWishState(AERIN_WISH_BANNER_V1.familyId, "other-bearer");
    const engine = new WishEngine(PINORIA_WISH_RULES_V1, new SequenceEntropy([]));
    expect(() => engine.draw({banner: AERIN_WISH_BANNER_V1, state, count: 1}))
      .toThrow("different Original Bearer");
  });
  it("rejects incomplete, decreasing, or non-100% hard pity curves", () => {
    const entropy = new SequenceEntropy([]);
    expect(() => new WishEngine({...PINORIA_WISH_RULES_V1,mythicRateByPity:PINORIA_WISH_RULES_V1.mythicRateByPity.slice(0,-1)}, entropy))
      .toThrow("define every position");
    const decreasing=PINORIA_WISH_RULES_V1.mythicRateByPity.map(step=>step.pity===13?{...step,rate:0.01}:step);
    expect(() => new WishEngine({...PINORIA_WISH_RULES_V1,mythicRateByPity:decreasing}, entropy))
      .toThrow("non-decreasing");
    const noHard=PINORIA_WISH_RULES_V1.mythicRateByPity.map(step=>step.pity===16?{...step,rate:0.99}:step);
    expect(() => new WishEngine({...PINORIA_WISH_RULES_V1,mythicRateByPity:noHard}, entropy))
      .toThrow("hard pity rate must be 1");
  });
});