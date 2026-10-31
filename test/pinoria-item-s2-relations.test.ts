import { describe, expect, it } from "vitest";
import { assertAcyclicVariantLink, assertPublishableSetMembers, type ItemRelation, type ItemSlot } from "../src/modules/pinoria/domain/pinoria-item-s2-relations";

const item = (id: string, slot: ItemSlot = "HAIR", extra: Partial<ItemRelation> = {}): ItemRelation => ({
  id, type: "WEARABLE", status: "PUBLISHED", slot, assetKey: "pinoria/item/uploads/" + id + ".png",
  variantOfItemId: null, ...extra,
});

describe("PAP-1226 S2 Item variant graph", () => {
  const rows = [item("a", "HAIR", { variantOfItemId: "b" }), item("b", "FACE", { variantOfItemId: "c" }), item("c")];
  const get = (id: string) => Promise.resolve(rows.find(x => x.id === id) ?? null);
  it("allows an unlinked Item or a valid concrete chain", async () => {
    await expect(assertAcyclicVariantLink("d", null, get)).resolves.toBeUndefined();
    await expect(assertAcyclicVariantLink("d", "a", get)).resolves.toBeUndefined();
  });
  it("rejects direct self references and nonexistent targets", async () => {
    await expect(assertAcyclicVariantLink("a", "a", get)).rejects.toMatchObject({ kind: "INVALID" });
    await expect(assertAcyclicVariantLink("d", "missing", get)).rejects.toMatchObject({ kind: "INVALID" });
  });
  it("rejects both proposed cycles and already corrupted cycles", async () => {
    await expect(assertAcyclicVariantLink("c", "a", get)).rejects.toMatchObject({ kind: "CONFLICT" });
    const corrupt = (id: string) => Promise.resolve(item(id, "HAIR", { variantOfItemId: id === "x" ? "y" : "x" }));
    await expect(assertAcyclicVariantLink("z", "x", corrupt)).rejects.toMatchObject({ kind: "CONFLICT" });
  });
});

describe("PAP-1226 S2 publishable SET membership", () => {
  const valid = [item("hair"), item("face", "FACE"), item("outfit", "OUTFIT")];
  it("allows three published distinct starter slots with real assets", () => {
    expect(() => assertPublishableSetMembers(valid, true)).not.toThrow();
    expect(() => assertPublishableSetMembers([valid[0]!], false)).not.toThrow();
  });
  it("rejects empty, duplicate Item and duplicate slot memberships", () => {
    expect(() => assertPublishableSetMembers([], false)).toThrow();
    expect(() => assertPublishableSetMembers([valid[0]!, valid[0]!], false)).toThrow();
    expect(() => assertPublishableSetMembers([valid[0]!, item("extra", "HAIR")], false)).toThrow();
  });
  it("rejects nested SET, missing assets, unpublishable members and >8 slots", () => {
    expect(() => assertPublishableSetMembers([item("set", "HAIR", { type: "SET" })], false)).toThrow();
    expect(() => assertPublishableSetMembers([item("missing", "HAIR", { assetKey: null })], false)).toThrow();
    expect(() => assertPublishableSetMembers([item("draft", "HAIR", { status: "DRAFT" })], false)).toThrow();
    expect(() => assertPublishableSetMembers([...valid, ...Array.from({length: 6}, (_, i) => item("more" + i, "BACK"))], false)).toThrow();
  });
  it("enforces Hair+Face+Outfit for starter eligibility", () => {
    expect(() => assertPublishableSetMembers(valid.slice(0, 2), true)).toThrow();
    expect(() => assertPublishableSetMembers([item("hair")], true)).toThrow();
  });
});
