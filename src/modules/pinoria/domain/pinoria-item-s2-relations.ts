/** PAP-1226 / PAP-1097 S2: pure rules for the canonical Item graph.
 * This module does not create a second Variant or Set authority.
 * Callers must enforce D1 CAS, permissions and publish atomicity separately.
 */
export type ItemSlot = "HAIR" | "FACE" | "HEADWEAR" | "OUTFIT" | "BACK" | "AURA_BACK" | "AURA_GROUND" | "PATH_MARK";
export type ItemKind = "WEARABLE" | "ACCESSORY" | "SET";
export type ItemState = "DRAFT" | "PUBLISHED" | "UNPUBLISHED";
export interface ItemRelation {
  id: string;
  type: ItemKind;
  status: ItemState;
  slot: ItemSlot | null;
  assetKey: string | null;
  variantOfItemId: string | null;
}

export class ItemRelationError extends Error {
  constructor(readonly kind: "INVALID" | "CONFLICT", message: string) {
    super(message);
    this.name = "ItemRelationError";
  }
}

function invalid(message: string): never { throw new ItemRelationError("INVALID", message); }
function conflict(message: string): never { throw new ItemRelationError("CONFLICT", message); }

/** Walks the actual Item-to-Item chain, including the proposed edge.
 * Reject missing targets and pre-existing cycles instead of accepting bad data.
 */
export async function assertAcyclicVariantLink(
  itemId: string,
  proposedTargetId: string | null,
  getItem: (id: string) => Promise<ItemRelation | null>,
): Promise<void> {
  if (proposedTargetId === null) return;
  if (proposedTargetId === itemId) invalid("An Item cannot be its own variant");
  const visited = new Set<string>([itemId]);
  let next: string | null = proposedTargetId;
  while (next !== null) {
    if (visited.has(next)) conflict("Variant relations cannot contain cycles");
    visited.add(next);
    const item = await getItem(next);
    if (!item || item.id !== next) invalid("Variant target must be an existing concrete Item");
    next = item.variantOfItemId;
  }
}

/** Publish-time validation only: drafts may show truthful missing-media states.
 * A SET is an ordinary Item, not a nested inventory, equip slot or new catalog.
 */
export function assertPublishableSetMembers(members: ItemRelation[], starterEligible: boolean): void {
  if (members.length === 0 || members.length > 8) invalid("SET must contain 1 to 8 concrete members");
  const ids = new Set<string>();
  const slots = new Set<ItemSlot>();
  for (const member of members) {
    if (ids.has(member.id)) invalid("SET cannot contain the same Item twice");
    ids.add(member.id);
    if (member.type === "SET") invalid("Nested SET is not supported");
    if (member.status !== "PUBLISHED" || !member.assetKey) invalid("SET members require published Items with real assets");
    if (!member.slot) invalid("SET member must have a concrete equip slot");
    if (slots.has(member.slot)) invalid("SET cannot contain duplicate equip slots");
    slots.add(member.slot);
  }
  if (starterEligible && !(["HAIR", "FACE", "OUTFIT"] as const).every(slot => slots.has(slot))) {
    invalid("Starter SET requires published Hair, Face and Outfit");
  }
}
