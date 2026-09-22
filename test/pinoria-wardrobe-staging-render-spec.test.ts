import { describe, expect, it } from "vitest";
import { PINORIA_WARDROBE_SLOTS } from "../src/modules/pinoria/application/pinoria-wardrobe-service";
import { isUsableWardRender } from "../src/modules/pinoria/domain/ward-render-contract";
import { allStagingWardRenderSpecs, PINORIA_WARDROBE_STAGING_V2_TIMELINE } from "../ops/pinoria-wardrobe-staging-render-spec";

describe("Pinoria Wardrobe staging render fixture", () => {
  it("uses a valid fixture-v1 to fixture-v2 visit transition timeline", () => {
    const timeline = PINORIA_WARDROBE_STAGING_V2_TIMELINE;
    expect(Date.parse(timeline.reconcileCheckoutAt)).toBeGreaterThan(Date.parse(timeline.fixtureV1CheckInAt));
    expect(Date.parse(timeline.checkInAt)).toBeGreaterThan(Date.parse(timeline.reconcileCheckoutAt));
  });

  it("defines render-valid deterministic media for every canonical Ward slot", () => {
    const specs = allStagingWardRenderSpecs();
    expect(specs.map((entry) => entry.slot)).toEqual(PINORIA_WARDROBE_SLOTS);
    expect(new Set(specs.map((entry) => entry.assetChecksum)).size).toBe(PINORIA_WARDROBE_SLOTS.length);
    for (const entry of specs) {
      expect(entry.assetKey.startsWith("draft/")).toBe(true);
      expect(entry.assetChecksum.startsWith("fixture-v2-seeded-")).toBe(true);
      expect(isUsableWardRender(entry)).toBe(true);
    }
  });
});
