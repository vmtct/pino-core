import { describe, expect, it } from "vitest";
import { PINORIA_WARDROBE_SLOTS } from "../src/modules/pinoria/application/pinoria-wardrobe-service";
import { isUsableWardRender } from "../src/modules/pinoria/domain/ward-render-contract";
import { allStagingWardRenderSpecs } from "../ops/pinoria-wardrobe-staging-render-spec";

describe("Pinoria Wardrobe staging render fixture", () => {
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
