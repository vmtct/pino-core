import assert from "node:assert/strict";
import { test } from "node:test";
import { projectHouseCharacterLayers } from "../src/transport/member/afterschool-house-character-layers.ts";

const assetKey = "pinoria/item/uploads/" + "a".repeat(64) + ".png";
const layer = (itemId, slot) => ({
  itemId, slot, itemRevision: 2, assetKey, positionX: 0.2, positionY: 0.4,
  scale: 1.25, rotationDegrees: null,
});
const owned = ({ itemId, slot, itemRevision, assetKey }) => ({
  itemId, slot, itemRevision, assetKey, itemStatus: "PUBLISHED", ownership: { status: "ACTIVE" },
});
const hair = layer("hair", "HAIR");
const back = layer("back", "BACK");
const setMembers = [layer("outfit", "OUTFIT"), layer("face", "FACE"), layer("overlay", "HAIR")];
const composition = {
  setItemId: null,
  members: [],
  base: { slots: { HAIR: hair, BACK: back, FACE: null }, renderStack: ["BACK", "CHAR_BASE", "HAIR", "FACE"] },
};
const inventory = { items: [hair, back, ...setMembers].map(owned) };

test("House avatar keeps canonical render order and excludes storage and revision metadata", () => {
  assert.deepEqual(projectHouseCharacterLayers(composition, inventory), {
    characterMode: "LOADOUT",
    characterLayers: [
      { itemId: "back", slot: "BACK", positionX: 0.2, positionY: 0.4, scale: 1.25, rotationDegrees: null },
      { itemId: "hair", slot: "HAIR", positionX: 0.2, positionY: 0.4, scale: 1.25, rotationDegrees: null },
    ],
  });
});

test("an active Set preserves saved member order and disappears when a member is unavailable", () => {
  const active = { ...composition, setItemId: "set", members: setMembers };
  const result = projectHouseCharacterLayers(active, inventory);
  assert.equal(result.characterMode, "SET");
  assert.deepEqual(result.characterLayers.map(item => item.itemId), ["outfit", "face", "overlay"]);
  assert.equal(projectHouseCharacterLayers(active, { items: inventory.items.slice(0, -1) }), null);
  assert.equal(projectHouseCharacterLayers({ ...active, members: [setMembers[0]] }, inventory), null);
});

test("House avatar omits revoked ownership, stale assets, and malformed transforms", () => {
  const stale = { ...owned(hair), itemRevision: 3 };
  const revoked = { ...owned(back), ownership: { status: "REVOKED" } };
  assert.equal(projectHouseCharacterLayers(composition, { items: [stale, revoked] }), null);
  const invalid = { ...composition, setItemId: "set", members: [{ ...setMembers[0], positionX: 2 }, ...setMembers.slice(1)] };
  assert.equal(projectHouseCharacterLayers(invalid, inventory), null);
});
