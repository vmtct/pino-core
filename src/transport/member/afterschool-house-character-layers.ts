import type { PinoriaSelfItemOwnershipReadService } from "../../modules/pinoria/application/pinoria-self-item-ownership-read-service";
import type { PinoriaSelfSetService } from "../../modules/pinoria/application/pinoria-self-set-service";

type SelfComposition = Awaited<ReturnType<PinoriaSelfSetService["read"]>>;
type Inventory = Awaited<ReturnType<PinoriaSelfItemOwnershipReadService["owned"]>>;

export function projectHouseCharacterLayers(composition: SelfComposition, inventory: Inventory) {
  const mode = composition.setItemId === null ? "LOADOUT" : "SET";
  const visible = mode === "SET" ? composition.members : composition.base.renderStack.flatMap(slot => {
    return slot === "CHAR_BASE" ? [] : [composition.base.slots[slot]];
  });

  const layers = visible.flatMap(layer => {
    if (!layer) return [];
    const { itemId, slot, itemRevision, assetKey, positionX, positionY, scale, rotationDegrees } = layer;
    if (typeof itemId !== "string" || typeof assetKey !== "string" ||
        !/^pinoria\/item\/uploads\/[0-9a-f]{64}\.(png|webp)$/.test(assetKey) ||
        typeof positionX !== "number" || !Number.isFinite(positionX) || positionX < -1 || positionX > 1 ||
        typeof positionY !== "number" || !Number.isFinite(positionY) || positionY < -1 || positionY > 1 ||
        typeof scale !== "number" || !Number.isFinite(scale) || scale <= 0 || scale > 10 ||
        (rotationDegrees !== null && (typeof rotationDegrees !== "number" || !Number.isFinite(rotationDegrees) ||
          rotationDegrees < -360 || rotationDegrees > 360))) {
      return [];
    }

    // The existing member media route serves the current asset. Only project a matching snapshot.
    const owned = inventory.items.some(item => item.itemId === itemId && item.slot === slot &&
      item.itemRevision === itemRevision && item.assetKey === assetKey &&
      item.itemStatus === "PUBLISHED" && item.ownership.status === "ACTIVE");
    return owned ? [{ itemId, slot, positionX, positionY, scale, rotationDegrees }] : [];
  });

  if (mode === "SET") {
    const slots = new Set(layers.map(layer => layer.slot));
    if (layers.length !== visible.length || slots.size !== layers.length ||
        !["HAIR", "FACE", "OUTFIT"].every(slot => slots.has(slot))) return null;
  }
  return layers.length ? { characterMode: mode, characterLayers: layers } : null;
}
