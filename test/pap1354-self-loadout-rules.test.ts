import { describe, expect, it } from "vitest";
import {
  SELF_COMPOSITE_LAYER_ORDER,
  SELF_EQUIPMENT_SLOTS,
  assertBaseReady,
  validateBaseSlots,
  type SelfSlotSelections,
  type LoadoutItem,
} from "../src/modules/pinoria/domain/pinoria-self-loadout-rules";

const id = (n: number) => "01a194f0-9bd0-7896-89a0-" + String(n).padStart(12, "0");
const blank = (): SelfSlotSelections => ({
  HAIR: null, FACE: null, HEADWEAR: null, OUTFIT: null,
  BACK: null, AURA_BACK: null, AURA_GROUND: null, PATH_MARK: null,
});
const item = (n: number, slot: LoadoutItem["slot"], extra: Partial<LoadoutItem> = {}): LoadoutItem => ({
  id: id(n), slot, type: "WEARABLE", status: "PUBLISHED", owned: true,
  assetKey: "pinoria/item/uploads/" + id(n) + ".png",
  historicalPublishedAssetKey: null, ...extra,
});
const candidates = () => new Map([
  [id(1), item(1, "HAIR")],
  [id(2), item(2, "FACE", { type: "ACCESSORY" })],
  [id(3), item(3, "OUTFIT")],
  [id(4), item(4, "BACK")],
]);

describe("PAP-1354 / PAP-1097 S5 canonical base Loadout rules", () => {
  it("accepts owned published concrete Items in distinct compatible slots and derives READY", () => {
    const desired = { ...blank(), HAIR: id(1), FACE: id(2), OUTFIT: id(3) };
    const saved = validateBaseSlots(desired, blank(), candidates());
    expect(saved).toEqual(desired);
    expect(assertBaseReady(saved)).toBe(true);
    expect(assertBaseReady(blank())).toBe(false);
  });
  it("requires exactly eight known base slots; no Set or arbitrary Z-order field", () => {
    expect(() => validateBaseSlots({ ...blank(), SET: id(1) }, blank(), candidates())).toThrow();
    expect(() => validateBaseSlots({ HAIR: id(1) }, blank(), candidates())).toThrow();
    expect(() => validateBaseSlots({ ...blank(), HAIR: 12 }, blank(), candidates())).toThrow();
    expect(SELF_EQUIPMENT_SLOTS).toHaveLength(8);
  });
  it("rejects the same Item in two slots and slot-incompatible selections", () => {
    expect(() => validateBaseSlots({ ...blank(), HAIR: id(1), FACE: id(1) }, blank(), candidates())).toThrow();
    expect(() => validateBaseSlots({ ...blank(), HEADWEAR: id(1) }, blank(), candidates())).toThrow();
  });
  it("denies unowned, unpublished new, draft, nested Set and missing real asset", () => {
    for (const change of [
      { owned: false },
      { status: "UNPUBLISHED" as const },
      { status: "DRAFT" as const },
      { type: "SET" as const },
      { assetKey: null },
    ]) {
      const list = candidates();
      list.set(id(1), item(1, "HAIR", change));
      expect(() => validateBaseSlots({ ...blank(), HAIR: id(1) }, blank(), list)).toThrow();
    }
  });
  it("retains historically equipped unpublished Item only at its previous slot with stable published media", () => {
    const original = { ...blank(), HAIR: id(1) };
    const list = candidates();
    list.set(id(1), item(1, "HAIR", {
      status: "UNPUBLISHED", assetKey: null,
      historicalPublishedAssetKey: "pinoria/item/uploads/published-hair.png",
    }));
    expect(validateBaseSlots(original, original, list)).toEqual(original);
    expect(() => validateBaseSlots(original, blank(), list)).toThrow();
    list.set(id(1), item(1, "HAIR", { status: "UNPUBLISHED", assetKey: null, historicalPublishedAssetKey: null }));
    expect(() => validateBaseSlots(original, original, list)).toThrow();
    expect(validateBaseSlots(blank(), original, list)).toEqual(blank());
  });
  it("never equips revoked Item and rejects nonexistent Item or invalid identifier", () => {
    const list = candidates();
    list.set(id(1), item(1, "HAIR", { owned: false }));
    expect(() => validateBaseSlots({ ...blank(), HAIR: id(1) }, { ...blank(), HAIR: id(1) }, list)).toThrow();
    expect(() => validateBaseSlots({ ...blank(), HAIR: id(9) }, blank(), candidates())).toThrow();
    expect(() => validateBaseSlots({ ...blank(), HAIR: "fake-id" }, blank(), candidates())).toThrow();
  });
  it("has fixed rendering order with one base character stage and no per-Item Z editor", () => {
    expect(SELF_COMPOSITE_LAYER_ORDER).toEqual([
      "AURA_GROUND", "AURA_BACK", "BACK", "CHAR_BASE",
      "OUTFIT", "HAIR", "FACE", "HEADWEAR", "PATH_MARK",
    ]);
  });
});
