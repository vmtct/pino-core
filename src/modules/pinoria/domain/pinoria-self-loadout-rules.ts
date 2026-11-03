/** PAP-1354 / PAP-1097 S5. Pure eight-slot greenfield Self equipment rules.
 * The Core command layer owns CAS/actor/Center/audit; this is not an alternate writer.
 * S6 active Set overlay is a distinct persisted selection and is NEVER a base slot.
 */
import type { ItemSlot } from "./pinoria-item-s2-relations";

export const SELF_EQUIPMENT_SLOTS = [
  "HAIR", "FACE", "HEADWEAR", "OUTFIT", "BACK",
  "AURA_BACK", "AURA_GROUND", "PATH_MARK",
] as const satisfies readonly ItemSlot[];

/** Immutable render composition: the base character goes between back layers and outfit. */
export const SELF_COMPOSITE_LAYER_ORDER = [
  "AURA_GROUND", "AURA_BACK", "BACK", "CHAR_BASE",
  "OUTFIT", "HAIR", "FACE", "HEADWEAR", "PATH_MARK",
] as const;

export type SelfSlotSelections = Record<ItemSlot, string | null>;
export type LoadoutItem = {
  id: string;
  slot: ItemSlot | null;
  type: "WEARABLE" | "ACCESSORY" | "SET";
  status: "DRAFT" | "PUBLISHED" | "UNPUBLISHED";
  owned: boolean;
  /** Current real Item media, never a CSS/mock wearable. */
  assetKey: string | null;
  /** Immutable previously published media for unchanged historical equips. */
  historicalPublishedAssetKey: string | null;
};

export class SelfLoadoutError extends Error {
  constructor(readonly kind: "INVALID" | "INELIGIBLE", message: string) {
    super(message);
    this.name = "SelfLoadoutError";
  }
}
const invalid = (message: string): never => { throw new SelfLoadoutError("INVALID", message); };
const ineligible = (message: string): never => { throw new SelfLoadoutError("INELIGIBLE", message); };
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REAL_ASSET = /^pinoria\/item\/uploads\/.+/;

/** Validates a COMPLETE SaveSlots payload, not a sparse patch.
 * Unpublished historical Item can only stay in the SAME slot with a stable prior
 * published asset; changing the slot or re-equipping it later is prohibited.
 * Never mutates incoming/current selections or the separate active Set state.
 */
export function validateBaseSlots(
  proposed: unknown,
  current: Readonly<Partial<SelfSlotSelections>>,
  itemsById: ReadonlyMap<string, LoadoutItem>,
): SelfSlotSelections {
  if (!proposed || typeof proposed !== "object" || Array.isArray(proposed))
    return invalid("Exactly eight slot fields are required");
  const record = proposed as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== SELF_EQUIPMENT_SLOTS.length ||
      keys.some(key => !SELF_EQUIPMENT_SLOTS.some(slot => slot === key)) ||
      SELF_EQUIPMENT_SLOTS.some(slot => !Object.hasOwn(record, slot)))
    return invalid("Exactly the eight canonical slots are allowed; SET is not a base slot");

  const seen = new Set<string>();
  const normalized = {} as SelfSlotSelections;
  for (const slot of SELF_EQUIPMENT_SLOTS) {
    const value = record[slot];
    if (value === null) {
      normalized[slot] = null;
      continue;
    }
    if (typeof value !== "string" || !UUID_V7.test(value))
      return invalid("Every selected slot must contain a canonical Item ID or null");
    if (seen.has(value)) return invalid("One concrete Item cannot occupy multiple slots");
    seen.add(value);
    const item = itemsById.get(value);
    if (!item || item.id !== value || !item.owned)
      return ineligible("Equip requires one currently owned concrete Item");
    if (item.type === "SET" || item.slot !== slot)
      return ineligible("SET is an overlay, and each Item must match its fixed slot");

    const validNew = item.status === "PUBLISHED" &&
      typeof item.assetKey === "string" && REAL_ASSET.test(item.assetKey);
    const validHistorical = item.status === "UNPUBLISHED" &&
      current[slot] === value &&
      typeof item.historicalPublishedAssetKey === "string" &&
      REAL_ASSET.test(item.historicalPublishedAssetKey);
    if (!validNew && !validHistorical)
      return ineligible("New equips require published media; historical equips require frozen media");
    normalized[slot] = value;
  }
  return normalized;
}

/** Base-only readiness for S5; S6 chooses visible Set vs base composition. */
export function assertBaseReady(slots: Readonly<SelfSlotSelections>): boolean {
  return Boolean(slots.HAIR && slots.FACE && slots.OUTFIT);
}
