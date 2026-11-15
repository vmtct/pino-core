/** PAP-1977 / PAP-1974: pure Starter planning; not an authorization or transaction. */
import { assertPublishableSetMembers, type ItemRelation } from "./pinoria-item-s2-relations";
import { validateBaseSlots, assertBaseReady, type SelfSlotSelections, type LoadoutItem } from "./pinoria-self-loadout-rules";

export type StarterMember = ItemRelation & LoadoutItem;
export type StarterSnapshot = {
  setItemId: string;
  membershipRevision: number;
  status: ItemRelation["status"];
  starterEligible: boolean;
  members: readonly StarterMember[];
};
export type StarterSlotPlan = {
  setItemId: string;
  membershipRevision: number;
  grantItemIds: string[];
  slots: SelfSlotSelections;
  activeSetItemId: null;
};
export class StarterPlanConflict extends Error {
  constructor(message: string) { super(message); this.name = "StarterPlanConflict"; }
}

/** Caller reads authoritative catalog, ownership and frozen equipment in the same
 * authorized transaction context and must recheck versions/receipt at commit.
 * Prospective ownership exists only in this plan, never as persisted evidence.
 */
export function planStarterSlots(
  snapshot: StarterSnapshot,
  expectedMembershipRevision: number,
  alreadyClaimed: boolean,
  current: Readonly<SelfSlotSelections>,
  currentItems: ReadonlyMap<string, LoadoutItem>,
): StarterSlotPlan {
  if (alreadyClaimed) throw new StarterPlanConflict("Starter already claimed");
  if (snapshot.status !== "PUBLISHED" || !snapshot.starterEligible ||
      !Number.isSafeInteger(expectedMembershipRevision) || expectedMembershipRevision < 1 ||
      snapshot.membershipRevision !== expectedMembershipRevision)
    throw new StarterPlanConflict("Published current Starter revision required");

  assertPublishableSetMembers([...snapshot.members], true);
  const proposed = { ...current };
  const candidates = new Map(currentItems);
  const grantItemIds: string[] = [];
  for (const member of snapshot.members) {
    if (!member.slot) throw new StarterPlanConflict("Starter requires concrete slots");
    // Existing active ownership is supplied by the authoritative currentItems projection.
    if (currentItems.get(member.id)?.owned !== true) grantItemIds.push(member.id);
    candidates.set(member.id, { ...member, owned: true });
    proposed[member.slot] = member.id;
  }
  const slots = validateBaseSlots(proposed, current, candidates);
  if (!assertBaseReady(slots)) throw new StarterPlanConflict("Starter must initialize READY");
  return { setItemId: snapshot.setItemId, membershipRevision: snapshot.membershipRevision,
    grantItemIds, slots, activeSetItemId: null };
}
